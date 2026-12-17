// Everything that touches the vault folder on disk lives here.
//
// Page layout ("folder notes", so the files match the sidebar in Obsidian too):
//   Ideas.md                     a page with no sub-pages
//   Projects/Projects.md         a page with sub-pages: its own text lives inside its folder…
//   Projects/Roadmap.md          …next to its sub-pages
// A folder without its own note (e.g. made in Obsidian) still shows as a page; typing in it
// creates <folder>/<folder>.md. Older "Projects.md beside Projects/" pairs are moved inside.
//
// Front matter (id / created / updated) is managed here and never sent to the browser.
// Images removed from a page go to a holding pen (.trash/attachments) and come back if the
// page references them again (e.g. after undo); the pen is emptied after 7 days.

import fs from 'node:fs/promises';
import fss from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import YAML from 'yaml';
import { isSecretBody } from './secretNote.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const IGNORE = new Set(['node_modules']);
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
// Any non-Markdown file can be an attachment (images, video, audio, PDFs, documents…).
const isAttachment = (name) => !/\.md$/i.test(name) && !name.startsWith('.');
export const ATTACHMENTS = 'attachments';
const posix = path.posix;

const MIME_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
};

// Characters that are illegal in file names or that break Obsidian [[links]].
export function sanitizeTitle(t) {
  return String(t ?? '')
    .replace(/[\\/:*?"<>|#^[\]\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 150)
    .trim();
}

const pad = (n) => String(n).padStart(2, '0');
function localStamp(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function compactStamp(d = new Date()) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

const FM_RE = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;

export function splitFrontMatter(text) {
  const m = FM_RE.exec(text);
  if (!m) return { fm: null, body: text };
  return { fm: m[1] ?? '', body: text.slice(m[0].length) };
}

// Rebuild a file from existing front matter plus a new body. The user's own front
// matter is kept byte-for-byte; we only add id/created and set the `updated:` line.
export function buildFile(fm, body, { touch = true } = {}) {
  const raw = fm ?? '';
  const doc = YAML.parseDocument(raw);
  const isMap = doc.contents == null || YAML.isMap(doc.contents);
  if (doc.errors.length || !isMap) return `---\n${raw}\n---\n${body}`; // never touch YAML we can't parse
  const has = (k) => doc.contents != null && doc.has(k);
  let lines = raw ? raw.split(/\r?\n/) : [];
  if (!has('id')) lines.push(`id: ${crypto.randomUUID()}`);
  if (!has('created')) lines.push(`created: ${localStamp()}`);
  if (touch) {
    const i = lines.findIndex((l) => /^updated:[ \t]*\S*[ \t]*$/.test(l));
    if (i >= 0) lines[i] = `updated: ${localStamp()}`;
    else if (!has('updated')) lines.push(`updated: ${localStamp()}`);
  }
  return `---\n${lines.join('\n')}\n---\n${body}`;
}

const stripMd = (p) => p.replace(/\.md$/i, '');
const dirOf = (p) => {
  const d = posix.dirname(p);
  return d === '.' ? '' : d;
};
const joinRel = (...parts) => parts.filter(Boolean).join('/');
const isExternal = (p) => /^[a-z][a-z0-9+.-]*:/i.test(p);
// "Projects/Projects.md" is the page for the folder "Projects".
export const isFolderNote = (rel) => {
  const d = dirOf(rel);
  return !!d && posix.basename(d).toLowerCase() === posix.basename(stripMd(rel)).toLowerCase();
};
// Folder that holds a page's sub-pages.
const childDirOf = (rel) => (isFolderNote(rel) ? dirOf(rel) : stripMd(rel));
const encodeMdPath = (p) => encodeURI(p).replace(/[()#?]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const safeDecode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
const normRel = (p) => {
  const n = posix.normalize(p).replace(/^\.\//, '');
  return n === '.' || n.startsWith('..') ? null : n;
};

const bodyVersion = (body) => crypto.createHash('sha1').update(String(body ?? '')).digest('hex').slice(0, 16);

const PEN = '.trash/attachments';
const PEN_DAYS = 7;

export class Vault {
  constructor(root, onChange) {
    this.root = root;
    this.name = path.basename(root);
    this.onChange = onChange;
    this.selfWrites = new Map();
    this.pending = new Set();
    this.penLock = Promise.resolve();
    this.startWatch();
    this.purgePen().catch(() => {});
    this.purgeTimer = setInterval(() => this.purgePen().catch(() => {}), 60 * 60 * 1000);
    this.purgeTimer.unref?.();
  }

  rel(abs) {
    return path.relative(this.root, abs).split(path.sep).join('/');
  }

  abs(rel) {
    const clean = String(rel ?? '').replace(/\\/g, '/').replace(/^\/+/, '');
    const p = path.resolve(this.root, clean);
    if (p !== this.root && !p.startsWith(this.root + path.sep)) {
      throw new HttpError(400, 'Path is outside the vault');
    }
    return p;
  }

  pageAbs(rel) {
    if (typeof rel !== 'string' || !/\.md$/i.test(rel)) throw new HttpError(400, 'Not a page path');
    return this.abs(rel);
  }

  async exists(abs) {
    try {
      await fs.access(abs);
      return true;
    } catch {
      return false;
    }
  }

  noteWrite(abs) {
    this.selfWrites.set(this.rel(abs), Date.now());
  }

  async writeAtomic(abs, data) {
    await fs.mkdir(path.dirname(abs), { recursive: true });
    const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.${process.pid}.tmp`);
    this.noteWrite(abs);
    await fs.writeFile(tmp, data);
    await fs.rename(tmp, abs);
  }

  async move(fromAbs, toAbs) {
    this.noteWrite(fromAbs);
    this.noteWrite(toAbs);
    await fs.mkdir(path.dirname(toAbs), { recursive: true });
    await fs.rename(fromAbs, toAbs);
  }

  // ---- watching for edits made outside the app (e.g. in Obsidian) ----
  startWatch() {
    try {
      this.watcher = fss.watch(this.root, { recursive: true }, (_ev, file) => {
        if (!file) return;
        const rel = String(file).split(path.sep).join('/');
        if (rel.split('/').some((s) => s.startsWith('.') || IGNORE.has(s))) return;
        const t = this.selfWrites.get(rel);
        if (t && Date.now() - t < 2000) return;
        this.pending.add(rel);
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          const paths = [...this.pending];
          this.pending.clear();
          this.onChange?.(paths);
        }, 300);
      });
    } catch (e) {
      console.warn('[local-notes] file watching unavailable:', e.message);
    }
  }

  close() {
    this.watcher?.close();
    clearTimeout(this.timer);
    clearInterval(this.purgeTimer);
  }

  // ---- tree ----
  async tree() {
    const files = [];
    const pages = await this.scanDir('', files);
    return { pages, files, pins: await this.existingPins() };
  }

  // ---- pinned pages ----
  // Stored inside the vault (hidden from Obsidian) so pins travel with the vault.
  pinsAbs() {
    return path.join(this.root, '.local-notes', 'pins.json');
  }

  async loadPins() {
    try {
      const v = JSON.parse(await fs.readFile(this.pinsAbs(), 'utf8'));
      return Array.isArray(v) ? v.filter((p) => typeof p === 'string') : [];
    } catch {
      return [];
    }
  }

  async savePins(list) {
    await fs.mkdir(path.dirname(this.pinsAbs()), { recursive: true });
    await fs.writeFile(this.pinsAbs(), JSON.stringify(list, null, 2));
  }

  // A pin is a page in this vault ("Work/Plan.md") or, for a note that lives in another vault
  // (or anywhere else), its full path ("/Users/…/Other vault/Plan.md").
  async existingPins() {
    const out = [];
    for (const p of await this.loadPins()) {
      if (/\.md$/i.test(p) && (await this.exists(p.startsWith('/') ? p : this.abs(p)))) out.push(p);
    }
    return out;
  }

  // Replace the pin list (also how pins are reordered).
  async setPins(list) {
    if (!Array.isArray(list)) throw new HttpError(400, 'Expected a list of pages');
    const clean = [];
    for (let p of list) {
      if (typeof p !== 'string' || !/\.md$/i.test(p)) continue;
      if (p.startsWith('/')) {
        p = path.resolve(p);
        if (p.startsWith(this.root + path.sep)) p = this.rel(p); // it's in this vault after all
      }
      if (clean.includes(p)) continue;
      if (await this.exists(p.startsWith('/') ? p : this.pageAbs(p))) clean.push(p);
    }
    await this.savePins(clean);
    return clean;
  }

  // Keep pins pointing at the right files after pages move or are deleted.
  // fn(path) returns the new path, the same path, or null to drop the pin.
  async remapPins(fn) {
    const pins = await this.loadPins();
    if (!pins.length) return;
    const next = [...new Set(pins.map(fn).filter(Boolean))];
    if (JSON.stringify(next) !== JSON.stringify(pins)) await this.savePins(next);
  }

  // Mirrors the disk: { type: 'folder', path: 'Projects', children } and
  // { type: 'page', path: 'Projects/Roadmap.md' }. Folders come first; a folder's own note
  // (Projects/Projects.md) is listed first inside it. The attachments folder is hidden.
  async scanDir(relDir, files) {
    let entries;
    try {
      entries = await fs.readdir(this.abs(relDir), { withFileTypes: true });
    } catch {
      return [];
    }
    const stats = async (rel) => {
      const st = await fs.stat(this.abs(rel)).catch(() => null);
      return st ? { t: st.birthtimeMs || st.ctimeMs, m: st.mtimeMs } : { t: 0, m: 0 };
    };
    const own = relDir ? posix.basename(relDir).toLowerCase() : null;
    const folders = [];
    const pages = [];
    for (const e of entries) {
      if (e.name.startsWith('.') || IGNORE.has(e.name)) continue;
      const rel = joinRel(relDir, e.name);
      if (e.isDirectory()) {
        const children = await this.scanDir(rel, files);
        if (!relDir && e.name === ATTACHMENTS) continue; // images only; not shown
        const st = await stats(rel);
        // A folder counts as last edited when anything inside it was.
        const m = children.reduce((max, c) => Math.max(max, c.m || 0), 0) || st.m;
        folders.push({ type: 'folder', title: e.name, path: rel, children, t: st.t, m });
      } else if (e.isFile()) {
        if (/\.md$/i.test(e.name)) {
          const title = e.name.slice(0, -3);
          const node = { type: 'page', title, path: rel, children: [], ...(await stats(rel)), own: title.toLowerCase() === own };
          if (await this.isSecretPage(rel)) node.secret = true;
          pages.push(node);
        } else if (isAttachment(e.name)) files.push(rel);
      }
    }
    // Default order (the sidebar re-sorts by its own setting): oldest first, so new items show up
    // at the bottom.
    const byTime = (a, b) => a.t - b.t || a.title.localeCompare(b.title, undefined, { numeric: true });
    folders.sort(byTime);
    pages.sort((a, b) => (b.own ? 1 : 0) - (a.own ? 1 : 0) || byTime(a, b));
    return [...folders, ...pages];
  }

  // Is this page a secret note? Only the start of the file is read.
  async isSecretPage(rel) {
    let fh;
    try {
      fh = await fs.open(this.abs(rel), 'r');
      const buf = Buffer.alloc(4096);
      const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
      const head = buf.subarray(0, bytesRead).toString('utf8');
      const { body } = splitFrontMatter(head);
      return body.startsWith('🔒 Secret note') && (bytesRead < buf.length ? isSecretBody(body) : true);
    } catch {
      return false;
    } finally {
      await fh?.close();
    }
  }

  async listMarkdown(relDir = '', out = []) {
    let entries;
    try {
      entries = await fs.readdir(this.abs(relDir), { withFileTypes: true });
    } catch {
      return out;
    }
    for (const e of entries) {
      if (e.name.startsWith('.') || IGNORE.has(e.name)) continue;
      const rel = joinRel(relDir, e.name);
      if (e.isDirectory()) await this.listMarkdown(rel, out);
      else if (/\.md$/i.test(e.name)) out.push(rel);
    }
    return out;
  }

  async listImages(relDir = '', out = []) {
    let entries;
    try {
      entries = await fs.readdir(this.abs(relDir), { withFileTypes: true });
    } catch {
      return out;
    }
    for (const e of entries) {
      if (e.name.startsWith('.') || IGNORE.has(e.name)) continue;
      const rel = joinRel(relDir, e.name);
      if (e.isDirectory()) await this.listImages(rel, out);
      else if (isAttachment(e.name)) out.push(rel);
    }
    return out;
  }

  // Move old-style "Name.md beside Name/" pages inside their folder. Runs when a vault opens.
  async migrateLegacy(relDir = '') {
    let moved = 0;
    let entries;
    try {
      entries = await fs.readdir(this.abs(relDir), { withFileTypes: true });
    } catch {
      return 0;
    }
    const names = new Set(entries.map((e) => e.name));
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || IGNORE.has(e.name)) continue;
      const drel = joinRel(relDir, e.name);
      moved += await this.migrateLegacy(drel);
      if (names.has(`${e.name}.md`) && !(await this.exists(this.abs(`${drel}/${e.name}.md`)))) {
        await this.makeFolderPage(joinRel(relDir, `${e.name}.md`));
        moved++;
      }
    }
    return moved;
  }

  // ---- pages ----
  async readPage(rel) {
    const abs = this.pageAbs(rel);
    let text = '';
    let exists = true;
    try {
      text = await fs.readFile(abs, 'utf8');
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      exists = false;
    }
    const { body } = splitFrontMatter(text);
    return { path: rel, title: posix.basename(rel).replace(/\.md$/i, ''), body, exists, version: bodyVersion(body) };
  }

  // `base` is the version the editor started from; if the file changed since (another tab,
  // Obsidian…), refuse with 409 instead of overwriting, unless `force` is set.
  async savePage(rel, body, { base = null, force = false } = {}) {
    const abs = this.pageAbs(rel);
    let fm = null;
    let oldBody = '';
    try {
      const prev = splitFrontMatter(await fs.readFile(abs, 'utf8'));
      fm = prev.fm;
      oldBody = prev.body;
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    const next = String(body ?? '');
    if (base && !force && bodyVersion(oldBody) !== base && oldBody !== next) {
      throw new HttpError(409, 'This page was changed somewhere else');
    }
    // A loose file (not in a vault) is saved exactly as written: no id or dates are added to it.
    const text = this.single ? (fm == null ? next : `---\n${fm}\n---\n${next}`) : buildFile(fm, next);
    await this.writeAtomic(abs, text);
    // A secret note's images and files are referenced inside its encrypted body, where we can't
    // see them, so never treat them as removed.
    if (isSecretBody(oldBody) || isSecretBody(next)) return { version: bodyVersion(next) };
    try {
      await this.syncImages(rel, oldBody, next);
    } catch (e) {
      console.warn('[local-notes] image cleanup skipped:', e.message);
    }
    return { version: bodyVersion(next) };
  }

  // The shortest [[link]] that still points at this page unambiguously (Obsidian's default).
  async linkTargetFor(rel) {
    const noExt = stripMd(rel);
    const name = posix.basename(noExt).toLowerCase();
    const all = await this.listMarkdown();
    const dupes = all.filter((p) => posix.basename(stripMd(p)).toLowerCase() === name);
    return dupes.length > 1 ? noExt : posix.basename(noExt);
  }

  // Turn a plain page "A.md" into a folder page "A/A.md" so it can hold sub-pages.
  async makeFolderPage(leafRel) {
    const folderRel = stripMd(leafRel);
    const noteRel = `${folderRel}/${posix.basename(folderRel)}.md`;
    await fs.mkdir(this.abs(folderRel), { recursive: true });
    const leafAbs = this.abs(leafRel);
    if (await this.exists(leafAbs)) {
      const text = await fs.readFile(leafAbs, 'utf8');
      // The file moves one folder deeper, so relative image/link paths need a "../".
      await this.writeAtomic(this.abs(noteRel), rebaseRelativeLinks(text, dirOf(leafRel), folderRel));
      this.noteWrite(leafAbs);
      await fs.unlink(leafAbs);
      this.lastTouched = await this.rewriteLinks(leafRel, noteRel, null, null);
      await this.remapPins((p) => (p === leafRel ? noteRel : p));
    }
    return noteRel;
  }

  async createPage(parent, title, linkInParent = false, folder = null) {
    const touched = [];
    let dir = '';
    let parentPath = parent || null;
    if (folder && !parent) {
      const st = await fs.stat(this.abs(folder)).catch(() => null);
      if (!st?.isDirectory()) throw new HttpError(404, 'Folder not found');
      dir = normRel(folder) || '';
    }
    if (parent) {
      this.pageAbs(parent);
      if (!isFolderNote(parent)) {
        this.lastTouched = [];
        parentPath = await this.makeFolderPage(parent);
        touched.push(parentPath, ...this.lastTouched);
      }
      dir = childDirOf(parentPath);
    }
    const base = sanitizeTitle(title) || 'Untitled';
    // A sub-page must not take the parent's own folder-note name.
    const own = parent && dir ? posix.basename(dir).toLowerCase() : null;
    let name = base;
    for (
      let n = 1;
      name.toLowerCase() === own ||
      (await this.exists(this.abs(joinRel(dir, `${name}.md`)))) ||
      (await this.exists(this.abs(joinRel(dir, name))));
      n++
    ) {
      name = `${base} ${n}`;
    }
    const rel = joinRel(dir, `${name}.md`);
    await this.writeAtomic(this.abs(rel), buildFile(null, ''));

    if (parentPath && linkInParent && !(await this.isSecretPage(parentPath))) {
      // (A secret note's text is encrypted, so no link is added to it.)
      const target = await this.linkTargetFor(rel);
      const p = await this.readPage(parentPath);
      const body = p.body.replace(/\s*$/, '');
      await this.savePage(parentPath, `${body ? `${body}\n\n` : ''}[[${target}]]\n`);
      touched.push(parentPath);
    }
    return { path: rel, title: name, parentPath, touched };
  }

  async renamePage(rel, title) {
    this.pageAbs(rel);
    const clean = sanitizeTitle(title);
    if (!clean) throw new HttpError(400, 'Title cannot be empty');
    const taken = async (dir, name) =>
      (await this.exists(this.abs(joinRel(dir, `${name}.md`)))) || (await this.exists(this.abs(joinRel(dir, name))));
    const conflict = () => new HttpError(409, `A page named “${clean}” already exists here`);

    if (isFolderNote(rel)) {
      const oldDir = dirOf(rel);
      const parentDir = dirOf(oldDir);
      const newDir = joinRel(parentDir, clean);
      const newRel = `${newDir}/${clean}.md`;
      if (newRel === rel) return { path: rel, title: clean };
      const caseOnly = newDir.toLowerCase() === oldDir.toLowerCase();
      if (!caseOnly && (await taken(parentDir, clean))) throw conflict();
      await this.move(this.abs(oldDir), this.abs(newDir));
      const inner = this.abs(`${newDir}/${posix.basename(oldDir)}.md`);
      if (await this.exists(inner)) await this.move(inner, this.abs(newRel));
      const touched = await this.rewriteLinks(rel, newRel, oldDir, newDir);
      await this.remapPins((p) => (p === rel ? newRel : p.startsWith(`${oldDir}/`) ? newDir + p.slice(oldDir.length) : p));
      return { path: newRel, title: clean, touched, dirMove: { from: oldDir, to: newDir } };
    }

    const dir = dirOf(rel);
    const newRel = joinRel(dir, `${clean}.md`);
    if (newRel === rel) return { path: rel, title: clean };
    const caseOnly = newRel.toLowerCase() === rel.toLowerCase();
    if (!caseOnly && (await taken(dir, clean))) throw conflict();
    if (await this.exists(this.abs(rel))) await this.move(this.abs(rel), this.abs(newRel));
    const legacyDir = stripMd(rel);
    const hasLegacy = await this.exists(this.abs(legacyDir));
    if (hasLegacy) await this.move(this.abs(legacyDir), this.abs(stripMd(newRel)));
    const touched = await this.rewriteLinks(rel, newRel, hasLegacy ? legacyDir : null, hasLegacy ? stripMd(newRel) : null);
    await this.remapPins((p) =>
      p === rel ? newRel : hasLegacy && p.startsWith(`${legacyDir}/`) ? stripMd(newRel) + p.slice(legacyDir.length) : p,
    );
    return { path: newRel, title: clean, touched, dirMove: hasLegacy ? { from: legacyDir, to: stripMd(newRel) } : null };
  }

  // Update [[links]] everywhere in the vault after a page (and its sub-pages) moved.
  async rewriteLinks(oldRel, newRel, oldDir, newDir) {
    const oldNoExt = stripMd(oldRel);
    const newNoExt = stripMd(newRel);
    const lowerOld = oldNoExt.toLowerCase();
    const lowerDir = oldDir ? oldDir.toLowerCase() : null;
    const oldName = posix.basename(oldNoExt).toLowerCase();
    const newName = posix.basename(newNoExt);
    const mapPlain = (t) => {
      const target = t.trim().replace(/\.md$/i, '');
      const l = target.toLowerCase();
      if (l === lowerOld) return newNoExt;
      if (lowerDir && l.startsWith(`${lowerDir}/`)) return newDir + target.slice(oldDir.length);
      if (!target.includes('/') && l === oldName) return newName;
      return null;
    };
    // "Page\" happens inside tables, where the alias pipe is escaped as [[Page\|alias]].
    const map = (t) => {
      const esc = t.trimEnd().endsWith('\\') ? '\\' : '';
      const r = mapPlain(esc ? t.trimEnd().slice(0, -1) : t);
      return r == null ? null : r + esc;
    };
    const re = /(!?\[\[)([^\]|#\n]+)((?:#[^\]|\n]*)?(?:\|[^\]\n]*)?\]\])/g;
    const changed = [];
    for (const rel of await this.listMarkdown()) {
      const abs = this.abs(rel);
      const text = await fs.readFile(abs, 'utf8');
      const next = text.replace(re, (m, open, t, rest) => {
        const n = map(t);
        return n == null ? m : open + n + rest;
      });
      if (next !== text) {
        await this.writeAtomic(abs, next);
        changed.push(rel);
      }
    }
    return changed;
  }

  // Deleted pages go to <vault>/.trash, same as Obsidian's "move to vault trash" option.
  // Only the note itself; folders are deleted separately.
  async deletePage(rel) {
    this.pageAbs(rel);
    const trash = path.join(this.root, '.trash');
    await fs.mkdir(trash, { recursive: true });
    const base = posix.basename(stripMd(rel));
    let trashed = null;
    if (await this.exists(this.abs(rel))) {
      trashed = await this.uniqueTrashName(`${base} ${compactStamp()}.md`);
      await this.move(this.abs(rel), this.abs(trashed));
    }
    await this.remapPins((p) => (p === rel ? null : p));
    return { trashed };
  }

  // Drag a page onto another: the dragged page's text goes at the bottom of the target under its
  // title and the time it was added, and the dragged page moves to the trash. Returns what undo needs.
  async appendPage(from, into, stamp) {
    if (!from || !into || from === into) throw new HttpError(400, 'Pick a different page to add it to');
    const src = await this.readPage(from);
    const dst = await this.readPage(into);
    if (!src.exists || !dst.exists) throw new HttpError(404, 'Page not found');
    if (isSecretBody(src.body) || isSecretBody(dst.body)) throw new HttpError(400, "Secret notes can't be combined with other pages");
    const title = src.title.replace(/[\\`*_[\]#<>]/g, '\\$&');
    const text = src.body.trim();
    const added = `### ${title}\n\n*Added ${String(stamp || new Date().toLocaleString()).replace(/[*_\n]/g, ' ')}*${text ? `\n\n${text}` : ''}\n`;
    const head = dst.body.replace(/\s+$/, '');
    const sep = head ? '\n\n---\n\n' : '';
    await this.savePage(into, head + sep + added, { force: true });
    const { trashed } = await this.deletePage(from);
    return { trashed, added: sep + added, title: src.title };
  }

  // Undo appendPage: take the added text back out of the target and restore the dragged page.
  async unappendPage(from, into, trashed, added) {
    const dst = await this.readPage(into);
    const body = dst.body;
    const a = String(added || '');
    let next = null;
    if (a && body.endsWith(a)) next = body.slice(0, -a.length);
    else if (a && body.replace(/\s+$/, '').endsWith(a.replace(/\s+$/, ''))) next = body.replace(/\s+$/, '').slice(0, -a.replace(/\s+$/, '').length);
    else {
      const core = a.replace(/^\s*---\s*/, '').trim();
      const i = core ? body.indexOf(core) : -1;
      if (i < 0 || body.indexOf(core, i + 1) >= 0) throw new HttpError(409, 'The added text was edited, so it was left in place');
      next = body.slice(0, i).replace(/\s*---\s*$/, '') + body.slice(i + core.length);
    }
    next = next.replace(/\s+$/, '') + (next.trim() ? '\n' : '');
    if (trashed) await this.restoreFromTrash(trashed, from);
    await this.savePage(into, next, { force: true });
    return { path: from };
  }

  async uniqueTrashName(name) {
    const ext = path.extname(name);
    const stem = name.slice(0, name.length - ext.length);
    let candidate = `.trash/${name}`;
    for (let n = 1; await this.exists(this.abs(candidate)); n++) candidate = `.trash/${stem} ${n}${ext}`;
    return candidate;
  }

  // Undo a delete: move a trashed page or folder back to where it was.
  async restoreFromTrash(trashed, dest) {
    const t = normRel(String(trashed || ''));
    const d = normRel(String(dest || ''));
    if (!t || !t.startsWith('.trash/') || !d || d.startsWith('.')) throw new HttpError(400, 'Nothing to restore');
    if (!(await this.exists(this.abs(t)))) throw new HttpError(404, 'It is no longer in the trash');
    if (await this.exists(this.abs(d))) throw new HttpError(409, `Something named “${posix.basename(d)}” is already there`);
    await this.move(this.abs(t), this.abs(d));
    return { path: d };
  }

  // ---- folders ----
  async folderAbs(rel) {
    const clean = normRel(String(rel || ''));
    if (!clean) throw new HttpError(400, 'Not a folder path');
    const abs = this.abs(clean);
    const st = await fs.stat(abs).catch(() => null);
    if (!st?.isDirectory()) throw new HttpError(404, 'Folder not found');
    return { clean, abs };
  }

  async createFolder(parent, name) {
    let dir = '';
    if (parent) dir = (await this.folderAbs(parent)).clean;
    const base = sanitizeTitle(name) || 'Untitled folder';
    let n = 0;
    let candidate = base;
    while ((await this.exists(this.abs(joinRel(dir, candidate)))) || (await this.exists(this.abs(joinRel(dir, `${candidate}.md`))))) {
      candidate = `${base} ${++n}`;
    }
    const rel = joinRel(dir, candidate);
    this.noteWrite(this.abs(rel));
    await fs.mkdir(this.abs(rel));
    return { path: rel, title: candidate };
  }

  // Renaming a folder also renames its own note (Folder/Folder.md) and rewrites links.
  async renameFolder(rel, name) {
    const { clean: oldDir } = await this.folderAbs(rel);
    const title = sanitizeTitle(name);
    if (!title) throw new HttpError(400, 'Name cannot be empty');
    const parentDir = dirOf(oldDir);
    const newDir = joinRel(parentDir, title);
    if (newDir === oldDir) return { path: oldDir, note: null };
    const caseOnly = newDir.toLowerCase() === oldDir.toLowerCase();
    if (!caseOnly && ((await this.exists(this.abs(newDir))) || (await this.exists(this.abs(`${newDir}.md`))))) {
      throw new HttpError(409, `“${title}” already exists here`);
    }
    await this.move(this.abs(oldDir), this.abs(newDir));
    const oldNote = `${oldDir}/${posix.basename(oldDir)}.md`;
    let newNote = `${newDir}/${posix.basename(oldDir)}.md`;
    let note = null;
    if (await this.exists(this.abs(newNote))) {
      const renamed = `${newDir}/${title}.md`;
      if (renamed !== newNote) await this.move(this.abs(newNote), this.abs(renamed));
      newNote = renamed;
      note = { from: oldNote, to: newNote };
    }
    const touched = await this.rewriteLinks(oldNote, newNote, oldDir, newDir);
    await this.remapPins((p) => (p === oldNote ? newNote : p.startsWith(`${oldDir}/`) ? newDir + p.slice(oldDir.length) : p));
    return { path: newDir, note, touched };
  }

  async deleteFolder(rel) {
    const { clean, abs } = await this.folderAbs(rel);
    const trash = path.join(this.root, '.trash');
    await fs.mkdir(trash, { recursive: true });
    const trashed = await this.uniqueTrashName(`${posix.basename(clean)} ${compactStamp()}`);
    await this.move(abs, this.abs(trashed));
    await this.remapPins((p) => (p.startsWith(`${clean}/`) ? null : p));
    return { trashed };
  }

  // "Delete folder, keep contents": everything in the folder moves up one level, then the empty folder
  // goes. Names already taken there get a number ("Notes 1.md"). Returns the moves, for undo.
  async dissolveFolder(rel) {
    const { clean: dir, abs } = await this.folderAbs(rel);
    const parent = dirOf(dir);
    const entries = (await fs.readdir(abs, { withFileTypes: true })).filter((e) => !e.name.startsWith('.'));
    const moves = [];
    const claimed = new Set();
    for (const e of entries) {
      const ext = e.isDirectory() ? '' : path.extname(e.name);
      const stem = e.isDirectory() ? e.name : e.name.slice(0, e.name.length - ext.length);
      let name = e.name;
      for (let n = 1; claimed.has(name.toLowerCase()) || (await this.exists(this.abs(joinRel(parent, name)))); n++) name = `${stem} ${n}${ext}`;
      claimed.add(name.toLowerCase());
      moves.push({ from: joinRel(dir, e.name), to: joinRel(parent, name), dir: e.isDirectory() });
    }
    const touched = await this.applyMoves(moves);
    // Only hidden things left (e.g. .DS_Store): the folder goes to the trash with them; otherwise it's just removed.
    let trashed = null;
    if ((await fs.readdir(abs)).length) {
      await fs.mkdir(path.join(this.root, '.trash'), { recursive: true });
      trashed = await this.uniqueTrashName(`${posix.basename(dir)} ${compactStamp()}`);
      await this.move(abs, this.abs(trashed));
    } else await fs.rmdir(abs);
    return { moves, touched, trashed };
  }

  // Undo dissolveFolder: put the folder back and move everything into it again.
  async undissolveFolder(dir, moves) {
    if (!Array.isArray(moves)) throw new HttpError(400, 'Nothing to undo');
    const clean = normRel(String(dir || ''));
    if (!clean) throw new HttpError(400, 'Not a folder path');
    await fs.mkdir(this.abs(clean), { recursive: true });
    const back = moves
      .filter((m) => m && typeof m.from === 'string' && typeof m.to === 'string' && m.from.startsWith(`${clean}/`))
      .map((m) => ({ from: m.to, to: m.from, dir: !!m.dir }));
    for (const m of back) if (await this.exists(this.abs(m.to))) throw new HttpError(409, `“${m.to}” already exists, so the folder can't be put back`);
    return { touched: await this.applyMoves(back.filter((m) => fss.existsSync(this.abs(m.from)))) };
  }

  // Move pages/folders and keep everything pointing at them: [[links]] elsewhere, relative links and
  // pictures inside moved pages, and pins. → the pages whose text changed.
  async applyMoves(moves) {
    for (const m of moves) await this.move(this.abs(m.from), this.abs(m.to));
    const touched = new Set();
    // Pages that moved to another folder: their relative links and pictures now start from there.
    for (const m of moves) {
      const pages = m.dir ? (await this.listMarkdown(m.to)) : /\.md$/i.test(m.to) ? [m.to] : [];
      for (const rel of pages) {
        const oldRel = m.dir ? m.from + rel.slice(m.to.length) : m.from;
        const abs = this.abs(rel);
        const text = await fs.readFile(abs, 'utf8');
        const next = rebaseRelativeLinks(text, dirOf(oldRel), dirOf(rel));
        if (next !== text) {
          await this.writeAtomic(abs, next);
          touched.add(rel);
        }
      }
    }
    for (const m of moves) {
      const changed = m.dir ? await this.rewriteLinks(`${m.from}/\u0000.md`, `${m.to}/\u0000.md`, m.from, m.to) : /\.md$/i.test(m.to) ? await this.rewriteLinks(m.from, m.to, null, null) : [];
      changed.forEach((r) => touched.add(r));
    }
    await this.remapPins((p) => {
      for (const m of moves) {
        if (p === m.from) return m.to;
        if (m.dir && p.startsWith(`${m.from}/`)) return m.to + p.slice(m.from.length);
      }
      return p;
    });
    return [...touched];
  }

  // ---- attachments ----
  async saveAttachment(buf, filename, mime) {
    if (!buf || !buf.length) throw new HttpError(400, 'Empty file');
    const ext = (path.extname(filename || '').slice(1) || MIME_EXT[mime] || 'png').toLowerCase();
    let stem = path.basename(filename || '', path.extname(filename || ''));
    const isImage = /^image\//.test(mime || '') || IMAGE_EXT.test(filename || '');
    const fallback = isImage ? `Pasted image ${compactStamp()}` : `Attachment ${compactStamp()}`;
    // Clipboard images arrive as "image.png" — use Obsidian's naming instead.
    stem = !stem || /^image$/i.test(stem) ? fallback : sanitizeTitle(stem) || fallback;
    let name = `${stem}.${ext}`;
    for (let n = 1; await this.exists(this.abs(`${ATTACHMENTS}/${name}`)); n++) name = `${stem} ${n}.${ext}`;
    const rel = `${ATTACHMENTS}/${name}`;
    await this.writeAtomic(this.abs(rel), buf);
    return rel;
  }

  // Vault paths of the images a page body references (both relative and vault-root readings
  // of each path, since Obsidian accepts either), plus the names used in ![[embeds]].
  imageRefs(body, pageRel) {
    const paths = new Set();
    const names = new Set();
    const pageDir = dirOf(pageRel);
    for (const m of body.matchAll(/!\[[^\]]*\]\((<[^>]*>|[^)\s]+)/g)) {
      const raw = safeDecode(m[1].replace(/^<|>$/g, ''));
      if (isExternal(raw) || raw.startsWith('#')) continue;
      if (raw.startsWith('/')) {
        const r = normRel(raw.slice(1));
        if (r) paths.add(r);
        continue;
      }
      for (const r of [normRel(joinRel(pageDir, raw)), normRel(raw)]) if (r) paths.add(r);
    }
    // ![[file.mp4]] embeds and [[attachments/report.pdf]] links to non-Markdown files.
    for (const m of body.matchAll(/!?\[\[([^\]|#\n]+)/g)) {
      const t = m[1].trim().replace(/\\$/, '');
      if (!/\.[a-z0-9]{1,5}$/i.test(t) || /\.md$/i.test(t)) continue;
      if (t.includes('/')) {
        const r = normRel(t);
        if (r) paths.add(r);
      } else names.add(t.toLowerCase());
    }
    return { paths, names };
  }

  async syncImages(rel, oldBody, newBody) {
    const before = this.imageRefs(oldBody, rel);
    const after = this.imageRefs(newBody, rel);

    // Referenced again (undo, or pasted onto another page) → bring it back from the pen.
    const pen = await this.loadPen();
    for (const p of after.paths) if (pen[p] && !(await this.exists(this.abs(p)))) await this.restoreFromPen(p);
    for (const [p] of Object.entries(pen)) {
      if (after.names.has(posix.basename(p).toLowerCase()) && !(await this.exists(this.abs(p)))) await this.restoreFromPen(p);
    }

    // Removed from this page.
    let removed = [...before.paths].filter((p) => !after.paths.has(p));
    const goneNames = [...before.names].filter((n) => !after.names.has(n));
    if (goneNames.length) {
      const images = await this.listImages();
      for (const n of goneNames) {
        const hit = images.filter((f) => posix.basename(f).toLowerCase() === n || f.toLowerCase().endsWith(`/${n}`));
        removed.push(...hit);
      }
    }
    removed = [...new Set(removed)].filter((p) => isAttachment(posix.basename(p)));
    if (!removed.length) return;

    // Only pen images no other page mentions (a conservative filename match).
    const others = (await this.listMarkdown()).filter((p) => p !== rel);
    const texts = await Promise.all(others.map((p) => fs.readFile(this.abs(p), 'utf8').catch(() => '')));
    texts.push(newBody);
    for (const p of removed) {
      if (!(await this.exists(this.abs(p)))) continue;
      const base = posix.basename(p);
      const needles = [base, encodeURI(base), encodeMdPath(base), base.replace(/ /g, '%20')];
      if (texts.some((t) => needles.some((n) => t.includes(n)))) continue;
      await this.penImage(p);
    }
  }

  // ---- search ----
  // Matches page names, folder names, front matter and page text. Every word in the query must
  // appear somewhere in the page; name matches rank first, then front matter, then text.
  async search(query, limit = 60) {
    const norm = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const terms = [...new Set(norm(query).split(/\s+/).filter(Boolean))];
    if (!terms.length) return [];
    const results = [];

    const walkDirs = async (relDir = '') => {
      let entries;
      try {
        entries = await fs.readdir(this.abs(relDir), { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.') || IGNORE.has(e.name) || (!relDir && e.name === ATTACHMENTS)) continue;
        const rel = joinRel(relDir, e.name);
        const n = norm(e.name);
        if (terms.every((t) => n.includes(t))) results.push({ type: 'folder', path: rel, title: e.name, where: ['name'], score: 900 + (n.startsWith(terms[0]) ? 50 : 0) });
        await walkDirs(rel);
      }
    };
    if (!this.single) await walkDirs(); // (a single-file window has no folders to find)

    for (const rel of await this.listMarkdown()) {
      const text = await this.readCached(rel);
      if (text == null) continue;
      const { fm, body } = splitFrontMatter(text);
      const title = posix.basename(stripMd(rel));
      const secret = isSecretBody(body);
      const clean = secret ? '' : searchableText(body); // a secret note: only its name is searchable
      const nTitle = norm(title);
      const nFm = norm(fm || '');
      const nBody = norm(clean);
      if (!terms.every((t) => nTitle.includes(t) || nFm.includes(t) || nBody.includes(t))) continue;
      const inTitle = terms.filter((t) => nTitle.includes(t)).length;
      const inFm = terms.filter((t) => nFm.includes(t)).length;
      const inBody = terms.filter((t) => nBody.includes(t)).length;
      const where = [inTitle && 'name', inFm && 'properties', inBody && 'content'].filter(Boolean);
      const hits = terms.reduce((c, t) => c + Math.min(20, nBody.split(t).length - 1), 0);
      const score = inTitle * 300 + (nTitle === terms.join(' ') ? 400 : nTitle.startsWith(terms[0]) ? 100 : 0) + inFm * 40 + inBody * 10 + hits;
      // A short excerpt around the first match: from the text, else the matching front-matter line.
      let snippet = '';
      const first = terms.map((t) => nBody.indexOf(t)).filter((i) => i >= 0).sort((a, b) => a - b)[0];
      if (first != null) {
        const start = Math.max(0, first - 60);
        snippet = (start > 0 ? '…' : '') + clean.slice(start, start + 180).trim() + (start + 180 < clean.length ? '…' : '');
      } else if (inFm) {
        snippet = (fm || '').split(/\r?\n/).find((l) => terms.some((t) => norm(l).includes(t))) || '';
      } else snippet = clean.slice(0, 140) + (clean.length > 140 ? '…' : '');
      results.push({ type: 'page', path: rel, title, where, snippet, score, ...(secret ? { secret: true } : {}) });
    }
    results.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, undefined, { numeric: true }));
    return results.slice(0, limit);
  }

  // Page text cached by modification time, so repeated searches are fast.
  async readCached(rel) {
    this.readCache ??= new Map();
    const abs = this.abs(rel);
    const st = await fs.stat(abs).catch(() => null);
    if (!st) return null;
    const hit = this.readCache.get(rel);
    if (hit && hit.mtime === st.mtimeMs) return hit.text;
    const text = await fs.readFile(abs, 'utf8').catch(() => null);
    if (text != null) this.readCache.set(rel, { mtime: st.mtimeMs, text });
    return text;
  }

  // ---- image holding pen ----
  withPen(fn) {
    const run = this.penLock.then(fn, fn);
    this.penLock = run.catch(() => {});
    return run;
  }

  async loadPen() {
    try {
      return JSON.parse(await fs.readFile(this.abs(`${PEN}/.pen.json`), 'utf8'));
    } catch {
      return {};
    }
  }

  async savePen(m) {
    await fs.mkdir(this.abs(PEN), { recursive: true });
    await fs.writeFile(this.abs(`${PEN}/.pen.json`), JSON.stringify(m, null, 2));
  }

  penImage(rel) {
    return this.withPen(async () => {
      const m = await this.loadPen();
      const file = `${Date.now()}-${posix.basename(rel)}`;
      await this.move(this.abs(rel), this.abs(`${PEN}/${file}`));
      m[rel] = { file, at: Date.now() };
      await this.savePen(m);
    });
  }

  // Put a penned image back where it was. Returns true if the file is (now) in place.
  restoreFromPen(rel) {
    return this.withPen(async () => {
      const m = await this.loadPen();
      const e = m[rel];
      if (!e) return false;
      const src = this.abs(`${PEN}/${e.file}`);
      if (!(await this.exists(this.abs(rel))) && (await this.exists(src))) await this.move(src, this.abs(rel));
      delete m[rel];
      await this.savePen(m);
      return this.exists(this.abs(rel));
    });
  }

  purgePen() {
    return this.withPen(async () => {
      const m = await this.loadPen();
      const cutoff = Date.now() - PEN_DAYS * 24 * 60 * 60 * 1000;
      let changed = false;
      for (const [rel, e] of Object.entries(m)) {
        if (e.at > cutoff) continue;
        await fs.unlink(this.abs(`${PEN}/${e.file}`)).catch(() => {});
        delete m[rel];
        changed = true;
      }
      if (changed) await this.savePen(m);
    });
  }
}

// Markdown → readable plain text for search and result snippets.
function searchableText(md) {
  return md
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/!\[\[[^\]]*\]\]/g, ' ')
    .replace(/\[\[([^\]|]+?)(?:\\?\|([^\]]*))?\]\]/g, (m, t, a) => a || posix.basename(t))
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]\s+\[[ xX]\]|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/^\|?\s*:?-{3,}.*$/gm, ' ')
    .replace(/[|*_`~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Re-point relative Markdown links/images after a file moves from one folder to another.
// A window showing one Markdown file that isn't in any vault (opened from Finder). The folder around
// it isn't treated as a vault: only this file is listed and watched, and pages can't be added,
// moved or deleted here. Pictures pasted into it go in an attachments folder beside it.
export class SingleFileVault extends Vault {
  constructor(file, onChange) {
    super(path.dirname(file), onChange);
    this.file = path.basename(file);
    this.name = this.file.replace(/\.md$/i, '');
    this.single = true;
    this.startWatch();
  }

  startWatch() {
    if (!this.file) return; // (the base constructor calls this before the file is known)
    try {
      this.watcher = fss.watch(this.root, (_ev, name) => {
        if (String(name || '') !== this.file) return;
        const t = this.selfWrites.get(this.file);
        if (t && Date.now() - t < 2000) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.onChange?.([this.file]), 300);
      });
    } catch (e) {
      console.warn('[local-notes] file watching unavailable:', e.message);
    }
  }

  async purgePen() {}
  // Never move pictures out of someone's folder (a repo's README images, say) when a link goes away.
  async syncImages() {}
  async listMarkdown() {
    return [this.file];
  }
  async listImages() {
    return [];
  }

  async tree() {
    const st = await fs.stat(path.join(this.root, this.file)).catch(() => null);
    const node = { type: 'page', title: this.name, path: this.file, children: [], t: st?.birthtimeMs || 0, m: st?.mtimeMs || 0 };
    if (await this.isSecretPage(this.file)) node.secret = true;
    return { pages: [node], files: [], pins: [] };
  }

  abs(rel) {
    const p = super.abs(rel);
    // Only this file (and the pictures beside it) belong to this window.
    const r = this.rel(p);
    if (/\.md$/i.test(r) && r !== this.file) throw new HttpError(400, 'This window only shows one file');
    return p;
  }
}
for (const m of ['createPage', 'createFolder', 'renamePage', 'deletePage', 'appendPage', 'unappendPage', 'renameFolder', 'deleteFolder', 'setPins', 'restoreFromTrash']) {
  SingleFileVault.prototype[m] = async function () {
    throw new HttpError(409, "This window shows a single file, so that isn't available here. Open a vault to organize pages.");
  };
}

export function rebaseRelativeLinks(text, fromDir, toDir) {
  if (fromDir === toDir) return text;
  return text.replace(/(!?\[[^\]]*\]\()(<[^>]*>|[^)\s]+)/g, (m, open, target) => {
    const raw = safeDecode(target.replace(/^<|>$/g, ''));
    if (isExternal(raw) || raw.startsWith('#') || raw.startsWith('/')) return m;
    const vaultPath = normRel(joinRel(fromDir, raw));
    if (!vaultPath) return m;
    return open + encodeMdPath(posix.relative(toDir || '.', vaultPath));
  });
}
