// Email inbox (desktop app): emails sent to a Fastmail address are appended to one page in a vault
// (default "Running Inbox"), so an idea jotted on your phone is waiting here later.
//
// Fastmail holds the emails until this app runs. On launch, and instantly while it's running
// (Fastmail pushes a notice when mail arrives), the app fetches new emails sent to your alias from
// your own addresses, appends them to the page, then files each email in an "Imported" folder
// (or just marks it read). Pictures and text-file attachments come in too; other files are only
// named. Everything the user sets is in ~/.local-notes/inbox.json; the API token
// alone is kept encrypted by the macOS Keychain.
//
// Things going wrong are expected and handled quietly where possible:
//  - offline / Fastmail busy  → retry with growing gaps; nothing is lost (emails wait in Fastmail)
//  - token expired / revoked  → stop, show "needs attention" in the app and a notification, once
//  - vault folder missing     → leave the emails in Fastmail, retry later, tell the user once
//  - a single odd email       → note it, skip it, carry on with the rest
// An email is only marked imported after its text is safely in the page.

import { isSecretBody } from '../server/secretNote.js';
import { app, BrowserWindow, ipcMain, Notification, powerMonitor, safeStorage } from 'electron';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { ATTACHMENTS, buildFile, sanitizeTitle, splitFrontMatter } from '../server/vault.js';

const DIR = path.join(os.homedir(), '.local-notes');
const SETTINGS_FILE = path.join(DIR, 'inbox.json');
const TOKEN_FILE = path.join(DIR, 'inbox.token');
const CONFIG_FILE = path.join(DIR, 'config.json');
const MAIL = 'urn:ietf:params:jmap:mail';
const USING = ['urn:ietf:params:jmap:core', MAIL];
const IMPORTED_NAME = 'Imported to Local Notes';
const BACKOFF_MIN = [1, 2, 5, 10, 15, 30];
const SAFETY_POLL_MS = 3 * 60_000; // in case a push notice is missed
const MAX_BODY = 20_000;
const LEDGER_MAX = 3000;

// Tests (never the packaged app) can point at a fake Fastmail and skip the Keychain.
const TEST = !app.isPackaged;
const SESSION_URL = (TEST && process.env.LOCAL_NOTES_TEST_JMAP_URL) || 'https://api.fastmail.com/jmap/session';
const NO_KEYCHAIN = TEST && process.env.LOCAL_NOTES_TEST_NO_KEYCHAIN === '1';
const NO_NOTIFY = TEST && process.env.LOCAL_NOTES_TEST_NO_NOTIFY === '1';

const DEFAULTS = {
  enabled: false,
  alias: '',
  senders: [],
  vault: null, // folder path; null = the vault open when the inbox was set up
  page: 'Running Inbox',
  order: 'bottom', // newest entries at the 'bottom' or 'top'
  afterImport: 'move', // 'move' to the Imported folder, or 'read' (just mark read)
};

let settings = { ...DEFAULTS };
let state = { ledger: [], msgIds: [], importedCount: 0, lastCheckAt: null, lastImportAt: null, skipped: [], pages: {} }; // pages: { [vault]: { path, id } }
let status = { status: 'off', message: '', account: null, nextRetryAt: null };
let session = null; // cached Fastmail session
let failures = 0;
let retryTimer = null;
let pollTimer = null;
let running = null; // the check in progress
let again = false; // another check was asked for while one was running
let push = null; // { controller }
let notified = ''; // the attention message we last notified about
let getOpenVault = () => null;

// ---------- small helpers ----------

class AuthError extends Error {}
class NetError extends Error {}
class SetupError extends Error {} // the user needs to change a setting
class MissingText extends Error {}

const emailish = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || '').trim());
const lower = (s) => String(s || '').trim().toLowerCase();
const exists = (p) => fs.stat(p).then(() => true, () => false);
const isDir = (p) => fs.stat(p).then((s) => s.isDirectory(), () => false);

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}
async function writeJsonAtomic(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  await fs.rename(tmp, file);
}
const persist = () => writeJsonAtomic(SETTINGS_FILE, { settings, state }).catch((e) => console.warn('[inbox] could not save settings:', e.message));

async function saveToken(token) {
  await fs.mkdir(DIR, { recursive: true });
  const data = NO_KEYCHAIN ? Buffer.from(`plain:${token}`) : safeStorage.encryptString(token);
  await fs.writeFile(TOKEN_FILE, data, { mode: 0o600 });
}
async function loadToken() {
  try {
    const buf = await fs.readFile(TOKEN_FILE);
    if (NO_KEYCHAIN) return buf.toString().replace(/^plain:/, '');
    if (!safeStorage.isEncryptionAvailable()) return null;
    return safeStorage.decryptString(buf);
  } catch {
    return null;
  }
}

function vaultRoot() {
  return settings.vault || getOpenVault() || null;
}

// ---------- status, shown in the app ----------

const ATTENTION = new Set(['needs-token', 'setup', 'error']);

function publicStatus() {
  return {
    ...status,
    attention: settings.enabled && ATTENTION.has(status.status),
    enabled: settings.enabled,
    lastCheckAt: state.lastCheckAt,
    lastImportAt: state.lastImportAt,
    importedCount: state.importedCount,
    skipped: state.skipped.slice(0, 5),
    vault: vaultRoot(),
    pagePath: state.pages[vaultRoot()]?.path || null,
  };
}

function broadcast() {
  const s = publicStatus();
  for (const w of BrowserWindow.getAllWindows()) if (!w.webContents.isDestroyed()) w.webContents.send('inbox:status', s);
}

function setStatus(next, message = '', extra = {}) {
  status = { ...status, status: next, message, nextRetryAt: null, ...extra };
  // Tell the user once when something needs them (not for passing trouble like being offline).
  if (settings.enabled && ATTENTION.has(next) && message !== notified) {
    notified = message;
    if (NO_NOTIFY) global.__inboxNotified = [...(global.__inboxNotified || []), message];
    else if (Notification.isSupported()) {
      const n = new Notification({ title: 'Local Notes email inbox', body: message });
      n.on('click', () => {
        const w = BrowserWindow.getAllWindows()[0];
        if (w) {
          w.show();
          w.webContents.send('menu', 'email-inbox');
        }
      });
      n.show();
    }
  }
  if (!ATTENTION.has(next)) notified = '';
  broadcast();
}

// ---------- Fastmail (JMAP) ----------

async function jfetch(url, { token, method = 'GET', body, timeout = 30_000 } = {}) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new NetError("Can't reach Fastmail. Will try again shortly.");
  }
  if (res.status === 401 || res.status === 403) {
    throw new AuthError('Fastmail no longer accepts the API token (it may have expired or been revoked). Paste a new one.');
  }
  if (res.status === 429 || res.status >= 500) throw new NetError(`Fastmail is busy right now (${res.status}). Will try again shortly.`);
  if (!res.ok) throw new Error(`Fastmail returned an error (${res.status}).`);
  try {
    return await res.json();
  } catch {
    throw new NetError('Fastmail sent an unreadable reply. Will try again shortly.');
  }
}

async function getSession(token) {
  if (session && session.token === token && Date.now() - session.at < 60 * 60_000) return session;
  const s = await jfetch(SESSION_URL, { token });
  const accountId = s?.primaryAccounts?.[MAIL];
  if (!accountId || !s.apiUrl) throw new SetupError("This API token doesn't have access to Mail. Create a new token with Mail access.");
  session = { token, at: Date.now(), accountId, apiUrl: s.apiUrl, eventSourceUrl: s.eventSourceUrl, downloadUrl: s.downloadUrl, username: s.username || null };
  return session;
}

async function jmap(s, calls) {
  const r = await jfetch(s.apiUrl, { token: s.token, method: 'POST', body: { using: USING, methodCalls: calls } });
  const out = {};
  for (const [name, args, tag] of r.methodResponses || []) {
    if (name === 'error') {
      if (['forbidden', 'accountNotFound', 'accountNotSupportedByMethod'].includes(args?.type)) {
        throw new SetupError("This API token can't read this mailbox. Create a new token with Mail access.");
      }
      throw new Error(`Fastmail couldn't do that (${args?.type || 'unknown error'}).`);
    }
    out[tag] = args;
  }
  return out;
}

async function mailboxes(s) {
  const { m } = await jmap(s, [['Mailbox/get', { accountId: s.accountId, ids: null, properties: ['id', 'name', 'role', 'parentId'] }, 'm']]);
  const list = m.list || [];
  const byRole = (role) => list.find((b) => b.role === role)?.id;
  let imported = list.find((b) => !b.parentId && b.name === IMPORTED_NAME)?.id;
  if (!imported && settings.afterImport === 'move') {
    const { c } = await jmap(s, [['Mailbox/set', { accountId: s.accountId, create: { new: { name: IMPORTED_NAME, parentId: null } } }, 'c']]);
    imported = c.created?.new?.id;
    if (!imported) throw new Error(`Couldn't create the "${IMPORTED_NAME}" folder in Fastmail.`);
  }
  // Sent and Drafts hold your own copies of what you sent (an email to yourself is also in Sent).
  return { imported, skip: [imported, byRole('trash'), byRole('junk'), byRole('sent'), byRole('drafts')].filter(Boolean) };
}

// ---------- turning an email into a page entry ----------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });

// Good enough for what phones and mail apps send: paragraphs, line breaks, lists and links.
export function htmlToMarkdown(html) {
  let s = String(html);
  s = s.replace(/<(script|style|head|title)\b[\s\S]*?<\/\1>/gi, '');
  s = s.replace(/<blockquote\b[\s\S]*?<\/blockquote>/gi, ''); // quoted replies
  s = s.replace(/<div[^>]*class=["'][^"']*(gmail_quote|gmail_signature)[^"']*["'][\s\S]*$/i, '');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (m, href, inner) => {
    const text = decode(inner.replace(/<[^>]+>/g, '')).trim();
    const url = decode(href);
    if (!/^(https?|mailto):/i.test(url)) return text;
    return !text || text === url || text === url.replace(/^mailto:/i, '') ? url : `[${text}](${url})`;
  });
  s = s.replace(/<li\b[^>]*>/gi, '\n- ');
  s = s.replace(/<\/?(p|div|h[1-6]|ul|ol|li|tr|table|section|article)\b[^>]*>/gi, '\n');
  s = s.replace(/<[^>]+>/g, '');
  s = decode(s);
  return s
    .split('\n')
    .map((l) => l.replace(/[ \t ]+/g, ' ').trimEnd())
    .join('\n');
}

// Drop the parts of an email that aren't the idea: quoted replies, signatures, "Sent from my iPhone".
export function cleanText(text) {
  let s = String(text || '').replace(/\r\n?/g, '\n');
  s = s.replace(/\n-- ?\n[\s\S]*$/, ''); // signature delimiter
  s = s.replace(/\n+On [^\n]*(\n[^\n]*)?wrote:\s*\n[\s\S]*$/, ''); // "On <date>, <name> wrote:" + quote
  s = s.replace(/(\n>[^\n]*)+\s*$/, ''); // trailing quoted lines
  s = s.replace(/\n+(Sent from my (iPhone|iPad|Android|phone)|Sent from (Mail|Outlook|Fastmail)[^\n]*|Get Outlook for [^\n]*)\s*$/i, '');
  s = s.replace(/\n{3,}/g, '\n\n').trim();
  if (s.length > MAX_BODY) s = `${s.slice(0, MAX_BODY).trimEnd()}\n\n…(cut off — the full email is in Fastmail)`;
  return s;
}

function bodyOf(email) {
  const values = email.bodyValues || {};
  // Text parts but none of their text came back: don't add an empty entry — leave the email for a retry.
  const wanted = [...(email.textBody || []), ...(email.htmlBody || [])].filter((p) => /^text\//.test(p.type || ''));
  if (wanted.length && !wanted.some((p) => values[p.partId]?.value != null)) throw new MissingText();
  const parts = (list) => (list || []).map((p) => ({ type: p.type, value: values[p.partId]?.value })).filter((p) => p.value != null);
  const text = parts(email.textBody);
  if (text.length && text.every((p) => p.type !== 'text/html')) return text.map((p) => p.value).join('\n\n');
  const html = parts(email.htmlBody).filter((p) => p.type === 'text/html');
  if (html.length) return htmlToMarkdown(html.map((p) => p.value).join('\n'));
  return text.map((p) => (p.type === 'text/html' ? htmlToMarkdown(p.value) : p.value)).join('\n\n');
}

// Is it really from the sender it claims? Fastmail records its checks of incoming mail in
// Authentication-Results. Mail sent from inside Fastmail itself has none, and can't be forged
// from outside (outside mail always passes those checks).
export function senderVerified(results) {
  const ar = (Array.isArray(results) ? results : [results]).filter(Boolean).join('\n').toLowerCase();
  if (!ar.trim()) return true;
  if (/\bdmarc=pass\b/.test(ar)) return true;
  if (/\bdmarc=fail\b/.test(ar)) return false;
  return /\bdkim=pass\b/.test(ar) || /\bspf=pass\b/.test(ar);
}

function stamp(iso) {
  const d = new Date(iso || Date.now());
  const date = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase().replace(/\s/g, ' ');
  return `${date} · ${time}`;
}

// files: what bringInFiles made of the attachments.
export function entryFor(email, files = {}) {
  const subject = String(email.subject || '').replace(/\s+/g, ' ').trim();
  let body = cleanText(bodyOf(email));
  let texts = files.texts || [];
  // Texts sent from a phone to an email address (MMS) carry the message as "text_0.txt".
  const mms = texts.filter((t) => /^text_\d+\.txt$/i.test(t.name));
  // The carrier's own filler ("This picture message… was sent using Multimedia Messaging Service") isn't the message.
  if (mms.length && /sent using Multimedia Messaging Service/i.test(body)) body = '';
  if (!body && mms.length) {
    body = mms.map((t) => t.text.replace(/([^\n])\n(?=[^\n])/g, '$1  \n')).join('\n\n');
    texts = texts.filter((t) => !mms.includes(t));
  }
  const lines = [`**${stamp(email.sentAt || email.receivedAt)}**${subject ? ` — ${subject}` : ''}`];
  if (body) lines.push('', body);
  const images = files.images || [];
  // One picture at a comfortable size; several sit side by side in a row.
  if (images.length === 1) lines.push('', `![|480](${images[0]})`);
  else if (images.length) lines.push('', images.map((src) => `![](${src})`).join(' '));
  for (const t of texts) {
    lines.push('', `📄 **${t.name}**`, '');
    const plain = (x) => x.replace(/([^\n])\n(?=[^\n])/g, '$1  \n'); // keep a text file's line breaks
    lines.push(/\.(md|markdown)$/i.test(t.name) ? t.text : /\.(txt|text)$/i.test(t.name) || !t.name.includes('.') ? plain(t.text) : `\`\`\`\n${t.text.replace(/`{3,}/g, '``')}\n\`\`\``);
  }
  const left = files.other ?? (email.attachments || []).map((a) => a.name).filter(Boolean);
  if (left.length) lines.push('', `📎 ${left.join(', ')} _(left in the email in Fastmail)_`);
  return lines.join('\n');
}

// ---------- attachments ----------
// Pictures and text files come into the vault (pictures in the attachments folder, text right in
// the entry). Anything else stays in the email and is just named.

const IMAGE_FILE = /\.(png|jpe?g|gif|webp|bmp|avif|heic|heif)$/i;
const TEXT_FILE = /\.(txt|text|md|markdown|csv|tsv|json|log|ya?ml)$/i;
const TEXT_TYPE = /^text\/(plain|markdown|x-markdown|csv|tab-separated-values)\b/i;
const MAX_FILE = 30 * 1024 * 1024;
const isImagePart = (p) => /^image\/(?!svg)/i.test(p.type || '') || IMAGE_FILE.test(p.name || '');
const isTextFile = (p) => TEXT_TYPE.test(p.type || '') || TEXT_FILE.test(p.name || '');
const savedBlobs = new Map(); // blobId → vault path, so an email tried again doesn't save its pictures twice

async function download(s, part) {
  if (!s.downloadUrl) throw new Error('no download address');
  const enc = encodeURIComponent;
  const url = s.downloadUrl
    .replace('{accountId}', enc(s.accountId))
    .replace('{blobId}', enc(part.blobId))
    .replace('{name}', enc(part.name || 'file'))
    .replace('{type}', enc(part.type || 'application/octet-stream'));
  let res;
  try {
    res = await fetch(url, { headers: { Authorization: `Bearer ${s.token}` }, signal: AbortSignal.timeout(120_000) });
  } catch {
    throw new NetError("Can't reach Fastmail. Will try again shortly.");
  }
  if (res.status === 401 || res.status === 403) throw new AuthError('Fastmail no longer accepts the API token (it may have expired or been revoked). Paste a new one.');
  if (res.status === 429 || res.status >= 500) throw new NetError(`Fastmail is busy right now (${res.status}). Will try again shortly.`);
  if (!res.ok) throw new Error(`download failed (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

// iPhone photos can arrive as HEIC, which the editor can't show: turn them into JPEGs (macOS sips).
async function heicToJpeg(buf) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ln-inbox-'));
  try {
    const src = path.join(dir, 'in.heic');
    const out = path.join(dir, 'out.jpg');
    await fs.writeFile(src, buf);
    await new Promise((resolve, reject) => execFile('/usr/bin/sips', ['-s', 'format', 'jpeg', src, '--out', out], { timeout: 60_000 }, (e) => (e ? reject(e) : resolve())));
    return await fs.readFile(out);
  } finally {
    fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

const TYPE_EXT = { jpeg: 'jpg', pjpeg: 'jpg', png: 'png', gif: 'gif', webp: 'webp', bmp: 'bmp', avif: 'avif', heic: 'heic', heif: 'heif', 'heic-sequence': 'heic', 'heif-sequence': 'heif' };

async function saveImage(root, name, type, buf) {
  const fromType = TYPE_EXT[String(type || '').toLowerCase().replace(/^image\//, '').split(';')[0].trim()];
  let ext = (path.extname(name).slice(1) || fromType || 'jpg').toLowerCase();
  if (ext === 'heic' || ext === 'heif') {
    try {
      buf = await heicToJpeg(buf);
      ext = 'jpg';
    } catch (e) {
      console.warn('[inbox] could not convert a HEIC picture:', e.message);
    }
  }
  const d = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const fallback = `Email image ${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
  const raw = path.basename(name || '', path.extname(name || ''));
  const stem = (!/^(image|attachment|file)$/i.test(raw) && sanitizeTitle(raw)) || fallback;
  let file = `${stem}.${ext}`;
  for (let n = 1; await exists(path.join(root, ATTACHMENTS, file)); n++) file = `${stem} ${n}.${ext}`;
  await writeAtomic(path.join(root, ATTACHMENTS, file), buf);
  return `${ATTACHMENTS}/${file}`;
}

const mdPath = (p) => encodeURI(p).replace(/[()#?]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export async function bringInFiles(s, root, email, pageDir = () => '') {
  const out = { images: [], texts: [], other: [] };
  // Pictures can sit in the body parts (shown inline) as well as in the attachments list.
  const all = [...(email.attachments || []), ...(email.textBody || []), ...(email.htmlBody || [])];
  const seenBlob = new Set();
  const images = all.filter((p) => p.blobId && isImagePart(p) && !seenBlob.has(p.blobId) && seenBlob.add(p.blobId));
  for (const part of images) {
    const label = part.name || 'picture';
    if (part.size > MAX_FILE) {
      out.other.push(`${label} (too big to bring in)`);
      continue;
    }
    try {
      let rel = savedBlobs.get(part.blobId);
      if (!rel) {
        rel = await saveImage(root, part.name || '', part.type, await download(s, part));
        savedBlobs.set(part.blobId, rel);
      }
      out.images.push(mdPath(path.posix.relative(await pageDir(), rel)));
    } catch (e) {
      if (e instanceof NetError || e instanceof AuthError) throw e;
      out.other.push(`${label} (couldn't be downloaded)`);
    }
  }
  for (const part of email.attachments || []) {
    if (seenBlob.has(part.blobId)) continue;
    const label = part.name || 'attachment';
    if (!part.blobId || !isTextFile(part) || part.size > MAX_FILE) {
      out.other.push(label);
      continue;
    }
    try {
      let text = (await download(s, part)).toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
      if (text.length > MAX_BODY) text = `${text.slice(0, MAX_BODY).trimEnd()}\n…(cut off — the full file is in Fastmail)`;
      out.texts.push({ name: label, text: text || '_(empty file)_' });
    } catch (e) {
      if (e instanceof NetError || e instanceof AuthError) throw e;
      out.other.push(`${label} (couldn't be downloaded)`);
    }
  }
  return out;
}

// ---------- which emails to look at ----------

// Ids of emails that may be for the inbox, oldest first. Fastmail's search ("sent to the alias")
// can miss new mail for a while, especially mail with attachments, which takes longer to index.
// So also go through recent mail directly and check the address here.
async function candidateIds(s, boxes, alias, seen) {
  const notIn = boxes.skip.length ? [{ inMailboxOtherThan: boxes.skip }] : [];
  const sinceMs = Math.max(Date.now() - 14 * 86_400_000, (state.lastCheckAt ? Date.parse(state.lastCheckAt) : Date.now()) - 2 * 86_400_000);
  const found = new Map(); // id → receivedAt
  const collect = async (conditions) => {
    for (let position = 0, round = 0; round < 10; round++) {
      const r = await jmap(s, [
        ['Email/query', { accountId: s.accountId, filter: { operator: 'AND', conditions }, sort: [{ property: 'receivedAt', isAscending: false }], position, limit: 200 }, 'q'],
        ['Email/get', { accountId: s.accountId, '#ids': { resultOf: 'q', name: 'Email/query', path: '/ids' }, properties: ['id', 'to', 'cc', 'receivedAt'] }, 'g'],
      ]);
      for (const e of r.g.list || []) {
        if (seen.has(e.id)) continue;
        if (![...(e.to || []), ...(e.cc || [])].some((a) => lower(a.email) === alias)) continue;
        found.set(e.id, e.receivedAt || '');
      }
      const n = (r.q.ids || []).length;
      if (n < 200) break;
      position += n;
    }
  };
  await collect([{ operator: 'OR', conditions: [{ to: alias }, { cc: alias }] }, ...notIn]);
  await collect([{ after: new Date(sinceMs).toISOString().replace(/\.\d+Z$/, 'Z') }, ...notIn]);
  return [...found].sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)).map(([id]) => id);
}

// ---------- the page ----------

async function findById(root, id, rel = '') {
  const dir = path.join(root, rel);
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      const hit = await findById(root, id, r);
      if (hit) return hit;
    } else if (/\.md$/i.test(e.name)) {
      const head = (await fs.readFile(path.join(root, r), 'utf8').catch(() => '')).slice(0, 2000);
      if (new RegExp(`^id:[ \\t]*${id}[ \\t]*$`, 'm').test(splitFrontMatter(head).fm || '')) return r;
    }
  }
  return null;
}

const idOf = (text) => /^id:[ \t]*(\S+)[ \t]*$/m.exec(splitFrontMatter(text).fm || '')?.[1] || null;

// The page to append to. Follows it if you rename or move it (by its id); makes it if it's gone.
async function resolvePage(root) {
  const known = state.pages[root];
  if (known?.path) {
    const text = await fs.readFile(path.join(root, known.path), 'utf8').catch(() => null);
    if (text != null && (!known.id || idOf(text) === known.id)) return known.path;
    if (known.id) {
      const moved = await findById(root, known.id);
      if (moved) return moved;
    }
  }
  const rel = `${sanitizeTitle(settings.page) || 'Running Inbox'}.md`;
  const abs = path.join(root, rel);
  if (!(await exists(abs))) await writeAtomic(abs, buildFile(null, ''));
  return rel;
}

async function writeAtomic(abs, data) {
  await fs.mkdir(path.dirname(abs), { recursive: true });
  const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.${process.pid}.inbox.tmp`);
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, abs);
}

// If the page is open in a window, let its editor add the entries (so someone typing there doesn't
// get a "changed elsewhere" warning). True once a window has saved them to the file.
async function appendInOpenEditor(root, rel, block, top) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (w.webContents.isDestroyed()) continue;
    const js = `window.__inboxAppend?.(${JSON.stringify(root)}, ${JSON.stringify(rel)}, ${JSON.stringify(block)}, ${top})`;
    const ok = await Promise.race([w.webContents.executeJavaScript(js, true).catch(() => false), new Promise((r) => setTimeout(() => r(false), 10_000))]);
    if (ok === true) return true;
  }
  return false;
}

async function appendEntries(root, entries) {
  const rel = await resolvePage(root);
  const abs = path.join(root, rel);
  const SEP = '\n\n---\n\n';
  const top = settings.order === 'top';
  const block = (top ? [...entries].reverse() : entries).join(SEP);
  if (isSecretBody(splitFrontMatter(await fs.readFile(abs, 'utf8')).body)) {
    throw new SetupError(`“${path.basename(rel, '.md')}” is a secret note, so email can't be added to it. Choose a different page in Email Inbox settings.`);
  }
  if (!(await appendInOpenEditor(root, rel, block, top))) {
    const { fm, body } = splitFrontMatter(await fs.readFile(abs, 'utf8'));
    const existing = body.trim();
    const next = !existing ? `${block}\n` : top ? `${block}${SEP}${body.replace(/^\s+/, '')}` : `${body.replace(/\s+$/, '')}${SEP}${block}\n`;
    await writeAtomic(abs, buildFile(fm, next));
  }
  const written = await fs.readFile(abs, 'utf8');
  state.pages = { ...state.pages, [root]: { path: rel, id: idOf(written) } };
  return rel;
}

// ---------- checking for new email ----------

function remember(id, msgId) {
  state.ledger.push(id);
  if (state.ledger.length > LEDGER_MAX) state.ledger.splice(0, state.ledger.length - LEDGER_MAX);
  if (msgId) {
    state.msgIds.push(msgId);
    if (state.msgIds.length > LEDGER_MAX) state.msgIds.splice(0, state.msgIds.length - LEDGER_MAX);
  }
}
// The same email can exist as more than one copy (e.g. one in the Inbox, one elsewhere); they share a Message-ID.
const msgIdOf = (e) => (Array.isArray(e.messageId) && e.messageId[0]) || null;
function noteSkipped(email, reason) {
  const from = email.from?.[0]?.email || 'unknown sender';
  state.skipped.unshift({ at: new Date().toISOString(), from, subject: email.subject || '', reason });
  state.skipped = state.skipped.slice(0, 20);
}

async function runCheck() {
  clearTimeout(retryTimer);
  if (!settings.enabled) return setStatus('off');
  const token = await loadToken();
  if (!token) return setStatus('needs-token', 'Paste a Fastmail API token to start collecting email.');
  if (!emailish(settings.alias)) return setStatus('setup', 'Set the email address to collect from.');
  if (!settings.senders.some(emailish)) return setStatus('setup', 'Add at least one address you send from.');
  const root = vaultRoot();
  if (!root || !(await isDir(root))) {
    // Emails just wait in Fastmail until the vault is back (e.g. an external drive).
    scheduleRetry(5 * 60_000);
    return setStatus('error', `Can't find the vault folder${root ? ` (${root})` : ''}. Emails will wait in Fastmail until it's back.`, {
      nextRetryAt: Date.now() + 5 * 60_000,
    });
  }

  setStatus('checking', 'Checking for new email…');
  const s = await getSession(token);
  status.account = s.username;
  const boxes = await mailboxes(s);
  const alias = lower(settings.alias);
  const allowed = new Set(settings.senders.map(lower).filter(emailish));
  // Emails passed over because of who sent them are looked at again whenever the sender list changes.
  const sendersKey = [...allowed].sort().join(',');
  if (state.otherSenders?.key !== sendersKey) state.otherSenders = { key: sendersKey, ids: [] };
  const seen = new Set([...state.ledger, ...state.otherSenders.ids]);
  const seenMsg = new Set(state.msgIds || []);
  let imported = 0;

  let dir = null; // the page's folder, for picture links (only looked up when an email has pictures)
  const pageDir = async () => (dir ??= path.posix.dirname(await resolvePage(root)));
  const ids = await candidateIds(s, boxes, alias, seen);
  for (let i = 0; i < ids.length; i += 25) {
    const r = await jmap(s, [
      [
        'Email/get',
        {
          accountId: s.accountId,
          ids: ids.slice(i, i + 25),
          // 'bodyValues' must be listed, or Fastmail leaves out the email's text.
          properties: ['id', 'subject', 'from', 'to', 'cc', 'sentAt', 'receivedAt', 'textBody', 'htmlBody', 'bodyValues', 'attachments', 'messageId', 'keywords', 'header:Authentication-Results:asText:all'],
          fetchTextBodyValues: true,
          fetchHTMLBodyValues: true,
          maxBodyValueBytes: 256_000,
        },
        'g',
      ],
    ]);
    const emails = (r.g.list || []).filter((e) => !seen.has(e.id));

    const entries = [];
    const take = [];
    const takeMsg = new Map();
    for (const e of emails) {
      seen.add(e.id);
      const from = lower(e.from?.[0]?.email);
      // Only mail actually addressed to the alias (the search above is a loose text match).
      const to = [...(e.to || []), ...(e.cc || [])].map((a) => lower(a.email));
      if (!to.includes(alias)) {
        remember(e.id);
        continue;
      }
      const mid = msgIdOf(e);
      if (mid && seenMsg.has(mid)) {
        remember(e.id); // another copy of an email that's already in the page
        continue;
      }
      if (!allowed.has(from)) {
        noteSkipped(e, 'Not from one of your addresses');
        // Not in the permanent ledger: if this sender is added later, the email comes in then.
        state.otherSenders.ids.push(e.id);
        if (state.otherSenders.ids.length > LEDGER_MAX) state.otherSenders.ids.splice(0, state.otherSenders.ids.length - LEDGER_MAX);
        continue;
      }
      if (!senderVerified(e['header:Authentication-Results:asText:all'])) {
        noteSkipped(e, "Fastmail couldn't confirm who sent it (possible spoof)");
        remember(e.id);
        continue;
      }
      try {
        const files = await bringInFiles(s, root, e, pageDir); // NetError → nothing added; tried again later
        entries.push(entryFor(e, files));
        take.push(e.id);
        if (mid) seenMsg.add(mid);
        takeMsg.set(e.id, mid);
      } catch (err) {
        if (err instanceof NetError || err instanceof AuthError) throw err;
        if (err instanceof MissingText) throw new Error("Fastmail didn't send the text of an email, so nothing was added.");
        noteSkipped(e, `Couldn't read it (${err.message})`);
        remember(e.id);
      }
    }

    if (entries.length) {
      await appendEntries(root, entries); // throws → nothing is marked imported; tried again later
      for (const id of take) remember(id, takeMsg.get(id));
      imported += take.length;
      state.importedCount += take.length;
      state.lastImportAt = new Date().toISOString();
      await persist();
      // File the emails away. If this fails, the ledger still stops them being added twice.
      const patch = settings.afterImport === 'move' && boxes.imported ? { mailboxIds: { [boxes.imported]: true }, 'keywords/$seen': true } : { 'keywords/$seen': true };
      await jmap(s, [['Email/set', { accountId: s.accountId, update: Object.fromEntries(take.map((id) => [id, patch])) }, 'u']]).catch((err) => {
        console.warn('[inbox] could not file imported emails:', err.message);
      });
    } else {
      await persist();
    }
  }

  failures = 0;
  state.lastCheckAt = new Date().toISOString();
  await persist();
  setStatus('ok', imported ? `Added ${imported} new ${imported === 1 ? 'note' : 'notes'}.` : 'Up to date.', { account: s.username });
  startPush(s);
}

function scheduleRetry(ms) {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => check(), ms);
  retryTimer.unref?.();
}

// Run a check now (or right after the one in progress).
export function check() {
  if (running) {
    again = true;
    return running;
  }
  running = runCheck()
    .catch((e) => {
      if (e instanceof AuthError) {
        session = null;
        stopPush();
        return setStatus('needs-token', e.message);
      }
      if (e instanceof SetupError) {
        session = null;
        stopPush();
        return setStatus('setup', e.message);
      }
      const delay = BACKOFF_MIN[Math.min(failures, BACKOFF_MIN.length - 1)] * 60_000;
      failures++;
      scheduleRetry(delay);
      if (e instanceof NetError) return setStatus('offline', e.message, { nextRetryAt: Date.now() + delay });
      console.warn('[inbox] check failed:', e);
      // Something unexpected (e.g. the page couldn't be written): keep retrying, and tell the user if it persists.
      return setStatus(failures >= 3 ? 'error' : 'offline', `${e.message || 'Something went wrong'} Will try again shortly.`, { nextRetryAt: Date.now() + delay });
    })
    .finally(() => {
      running = null;
      if (again) {
        again = false;
        check();
      }
    });
  return running;
}

// ---------- instant delivery while the app runs ----------

function stopPush() {
  push?.controller.abort();
  push = null;
}

function startPush(s) {
  if (push || !s.eventSourceUrl || !settings.enabled) return;
  const controller = new AbortController();
  push = { controller };
  const url = s.eventSourceUrl.replace('{types}', 'Email').replace('{closeafter}', 'no').replace('{ping}', '60');
  let debounce = null;
  let watchdog = null;
  const alive = () => {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => controller.abort(), 3 * 60_000); // pings stopped: reconnect
  };
  (async () => {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${s.token}`, Accept: 'text/event-stream' }, signal: controller.signal });
    if (res.status === 401 || res.status === 403) throw new AuthError('auth');
    if (!res.ok || !res.body) throw new Error(`push ${res.status}`);
    alive();
    const decoder = new TextDecoder();
    let buf = '';
    for await (const chunk of res.body) {
      alive();
      // Event streams may end lines with \r\n, \n or \r (Fastmail uses \r\n).
      buf += decoder.decode(chunk, { stream: true }).replace(/\r\n?/g, '\n');
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (/^event:\s*state/m.test(block) || /"Email"/.test(block)) {
          clearTimeout(debounce);
          debounce = setTimeout(() => check(), 1500);
        }
      }
    }
  })()
    .catch((e) => {
      if (e instanceof AuthError) check(); // the check reports it properly
    })
    .finally(() => {
      clearTimeout(watchdog);
      if (push?.controller === controller) {
        push = null;
        // Reconnect a little later (the safety poll covers the gap).
        if (settings.enabled) setTimeout(() => session && !push && startPush(session), 60_000).unref?.();
      }
    });
}

// ---------- settings from the app ----------

function cleanSettings(patch) {
  const next = { ...settings };
  if ('enabled' in patch) next.enabled = !!patch.enabled;
  if ('alias' in patch) next.alias = String(patch.alias || '').trim();
  if ('senders' in patch) next.senders = [...new Set((patch.senders || []).map((s) => String(s).trim()).filter(Boolean))].slice(0, 20);
  if ('vault' in patch) next.vault = patch.vault ? String(patch.vault) : null;
  if ('page' in patch) next.page = sanitizeTitle(patch.page) || 'Running Inbox';
  if ('order' in patch) next.order = patch.order === 'top' ? 'top' : 'bottom';
  if ('afterImport' in patch) next.afterImport = patch.afterImport === 'read' ? 'read' : 'move';
  return next;
}

async function knownVaults() {
  const c = await readJson(CONFIG_FILE, {});
  return [...new Set([settings.vault, getOpenVault(), ...(c.recent || [])].filter(Boolean))];
}

export async function setupInbox({ isAppUrl, getVault }) {
  getOpenVault = getVault;
  const saved = await readJson(SETTINGS_FILE, {});
  settings = { ...DEFAULTS, ...(saved.settings || {}) };
  state = { ...state, ...(saved.state || {}) };
  if (!state.pages || typeof state.pages !== 'object') state.pages = {};
  if (!Array.isArray(state.msgIds)) state.msgIds = [];
  // Early builds didn't fetch email text, so those entries came through empty. Forget which emails
  // were imported (in "move" mode the Imported folder already keeps them from coming in twice), so
  // moving them back to the Inbox brings them in again with their text.
  if ((state.ledgerVersion || 1) < 2) {
    if (settings.afterImport === 'move') state.ledger = [];
    state.ledgerVersion = 2;
    await persist();
  }
  // Earlier builds put emails from unlisted senders in the ledger for good, so adding the sender
  // later never brought them in. In "move" mode the Imported folder (and the Message-ID list) already
  // stop repeats, so the ledger can start over.
  if (state.ledgerVersion < 3) {
    if (settings.afterImport === 'move') state.ledger = [];
    state.ledgerVersion = 3;
    await persist();
  }

  const guard = (e) => {
    if (!isAppUrl(e.senderFrame?.url || e.sender.getURL())) throw new Error('Not allowed');
  };
  const view = async () => ({ settings, status: publicStatus(), vaults: await knownVaults(), hasToken: !!(await loadToken()) });

  ipcMain.handle('inbox:get', async (e) => {
    guard(e);
    return view();
  });
  ipcMain.handle('inbox:save', async (e, patch) => {
    guard(e);
    const before = settings;
    settings = cleanSettings(patch || {});
    // Pinning the vault the first time it's turned on, so switching vaults later doesn't move the inbox.
    if (settings.enabled && !settings.vault) settings.vault = getOpenVault();
    if (before.page !== settings.page) state.pages = {}; // a different page name: start using that page
    if (before.afterImport !== settings.afterImport) session = null;
    await persist();
    if (!settings.enabled) {
      stopPush();
      clearTimeout(retryTimer);
      setStatus('off');
    } else {
      failures = 0;
      check();
    }
    return view();
  });
  ipcMain.handle('inbox:set-token', async (e, raw) => {
    guard(e);
    const token = String(raw || '').trim();
    if (!token || /\s/.test(token)) return { ok: false, error: "That doesn't look like an API token." };
    try {
      session = null;
      const s = await getSession(token);
      await saveToken(token);
      stopPush();
      failures = 0;
      if (settings.enabled) check();
      return { ok: true, account: s.username, ...(await view()) };
    } catch (err) {
      session = null;
      if (err instanceof AuthError) return { ok: false, error: "Fastmail didn't accept that token. Check you copied all of it, and that it hasn't been revoked." };
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('inbox:clear-token', async (e) => {
    guard(e);
    await fs.rm(TOKEN_FILE, { force: true });
    session = null;
    stopPush();
    if (settings.enabled) setStatus('needs-token', 'Paste a Fastmail API token to start collecting email.');
    return view();
  });
  ipcMain.handle('inbox:check', async (e) => {
    guard(e);
    failures = 0;
    await check();
    return view();
  });

  // Catch up after the Mac wakes, and every so often in case a push notice was missed.
  powerMonitor.on('resume', () => setTimeout(() => settings.enabled && check(), 5000));
  pollTimer = setInterval(() => settings.enabled && !running && check(), SAFETY_POLL_MS);
  pollTimer.unref?.();
  if (settings.enabled) setTimeout(() => check(), 1500);
}

export function stopInbox() {
  stopPush();
  clearTimeout(retryTimer);
  clearInterval(pollTimer);
}
