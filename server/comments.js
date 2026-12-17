// Comments on pages: kept out of the Markdown, in <vault>/.local-notes/comments/<page id>.json
// (hidden from Obsidian, travels with the vault). Keyed by the page's front-matter id, so a page
// keeps its comments when it's renamed or moved.
//
// File: { version: 1, comments: [{ id, author: 'claude'|'you', text, created, quote, prefix, suffix,
//          resolved, resolvedAt?, replies: [{ id, author, text, created }] }] }

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import { CONTEXT, contextAround, occurrences, plain } from './anchor.js';
import { HttpError, buildFile, splitFrontMatter } from './vault.js';
import { isSecretBody } from './secretNote.js';

const MAX_TEXT = 5000;
const MAX_QUOTE = 600;
const AUTHORS = new Set(['claude', 'you']);
const newId = () => crypto.randomBytes(4).toString('hex');
const now = () => new Date().toISOString();

const cleanText = (t, what = 'Comment') => {
  const s = String(t ?? '').replace(/\r\n?/g, '\n').trim();
  if (!s) throw new HttpError(400, `${what} text is empty`);
  if (s.length > MAX_TEXT) throw new HttpError(400, `${what} is too long (max ${MAX_TEXT} characters)`);
  return s;
};
const author = (a) => (AUTHORS.has(a) ? a : 'you');

export class Comments {
  constructor(vault) {
    this.vault = vault;
    this.locks = new Map();
  }

  dir() {
    return path.join(this.vault.root, '.local-notes', 'comments');
  }

  // The page's id, adding one to its front matter if it has none yet.
  async pageId(rel) {
    const abs = this.vault.pageAbs(rel);
    let text;
    try {
      text = await fs.readFile(abs, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') throw new HttpError(404, `No such page: ${rel}`);
      throw e;
    }
    const { fm, body } = splitFrontMatter(text);
    const read = (f) => {
      try {
        const v = YAML.parse(f ?? '')?.id;
        return v != null && /^[\w-]{6,80}$/.test(String(v)) ? String(v) : null;
      } catch {
        return null;
      }
    };
    let id = read(fm);
    // A loose file (not in a vault) is never rewritten just for comments: key them by its path.
    if (!id && this.vault.single) id = `file-${crypto.createHash('sha1').update(abs).digest('hex').slice(0, 24)}`;
    if (!id) {
      const next = buildFile(fm, body, { touch: false });
      id = read(splitFrontMatter(next).fm);
      if (!id) throw new HttpError(400, "This page's front matter can't be read, so it can't have comments");
      await this.vault.writeAtomic(abs, next);
    }
    return { id, body };
  }

  file(id) {
    return path.join(this.dir(), `${id}.json`);
  }

  async read(id) {
    try {
      const v = JSON.parse(await fs.readFile(this.file(id), 'utf8'));
      return Array.isArray(v?.comments) ? v.comments : [];
    } catch {
      return [];
    }
  }

  async write(id, comments) {
    if (!comments.length) {
      await fs.rm(this.file(id), { force: true });
      return;
    }
    await this.vault.writeAtomic(this.file(id), JSON.stringify({ version: 1, comments }, null, 2) + '\n');
  }

  // Run `fn(comments, body)` for a page with the page's comments locked; saves what it returns.
  async change(rel, fn) {
    const { id, body } = await this.pageId(rel);
    const prev = this.locks.get(id) || Promise.resolve();
    let release;
    const mine = new Promise((r) => (release = r));
    this.locks.set(id, prev.then(() => mine));
    await prev;
    try {
      const comments = await this.read(id);
      const result = await fn(comments, body);
      await this.write(id, comments);
      return result;
    } finally {
      release();
      if (this.locks.get(id) === mine) this.locks.delete(id);
    }
  }

  async list(rel) {
    let id;
    try {
      ({ id } = await this.pageId(rel));
    } catch (e) {
      if (e.status === 404) return [];
      throw e;
    }
    return this.read(id);
  }

  // `quote` must appear on the page exactly once (as plain text), unless prefix/suffix are given
  // (the editor sends them) to say which occurrence.
  async add(rel, { quote, prefix, suffix, text, author: who }) {
    const fromEditor = prefix != null || suffix != null; // the editor knows exactly where the text is
    const q = fromEditor ? squashed(quote) : plain(quote);
    if (!q) throw new HttpError(400, 'The quote is empty. Give a short phrase copied exactly from the page.');
    if (q.length > MAX_QUOTE) throw new HttpError(400, `The quote is too long (max ${MAX_QUOTE} characters). Quote a shorter phrase.`);
    const t = cleanText(text);
    return this.change(rel, (comments, body) => {
      if (isSecretBody(body)) throw new HttpError(400, "Comments aren't available on secret notes (their text is encrypted).");
      let ctx;
      if (fromEditor) {
        ctx = { prefix: String(prefix ?? '').slice(-CONTEXT), suffix: String(suffix ?? '').slice(0, CONTEXT) };
      } else {
        const page = plain(body);
        const hits = occurrences(page, q);
        if (!hits.length) throw new HttpError(400, `The quote isn't on the page: "${q}". Copy a short phrase exactly as it appears in the file (a few words from one paragraph).`);
        if (hits.length > 1) throw new HttpError(400, `The quote appears ${hits.length} times on the page: "${q}". Use a longer quote that only appears once.`);
        ctx = contextAround(page, hits[0], q.length);
      }
      const c = { id: newId(), author: author(who), text: t, created: now(), quote: q, ...ctx, resolved: false, replies: [] };
      comments.push(c);
      return c;
    });
  }

  find(comments, id) {
    const c = comments.find((x) => x.id === id);
    if (!c) throw new HttpError(404, `No comment with id ${id} on this page`);
    return c;
  }

  reply(rel, id, { text, author: who }) {
    const t = cleanText(text, 'Reply');
    return this.change(rel, (comments) => {
      const c = this.find(comments, id);
      const r = { id: newId(), author: author(who), text: t, created: now() };
      (c.replies ||= []).push(r);
      return r;
    });
  }

  resolve(rel, id, resolved = true) {
    return this.change(rel, (comments) => {
      const c = this.find(comments, id);
      c.resolved = !!resolved;
      if (resolved) c.resolvedAt = now();
      else delete c.resolvedAt;
      return c;
    });
  }

  remove(rel, id, replyId = null) {
    return this.change(rel, (comments) => {
      const i = comments.findIndex((x) => x.id === id);
      if (i < 0) throw new HttpError(404, `No comment with id ${id} on this page`);
      if (replyId) comments[i].replies = (comments[i].replies || []).filter((r) => r.id !== replyId);
      else comments.splice(i, 1);
      return true;
    });
  }

  // Undo a delete: put comments (or one reply) back exactly as they were.
  restore(rel, { comments: items, id, reply } = {}) {
    const byTime = (a, b) => String(a.created).localeCompare(String(b.created));
    const ok = (c) => c && typeof c.id === 'string' && typeof c.quote === 'string' && typeof c.text === 'string';
    return this.change(rel, (comments) => {
      if (reply) {
        const c = this.find(comments, String(id));
        if (ok({ ...reply, quote: '' }) && !(c.replies ||= []).some((r) => r.id === reply.id)) {
          c.replies.push({ id: reply.id, author: author(reply.author), text: cleanText(reply.text, 'Reply'), created: String(reply.created || now()) });
          c.replies.sort(byTime);
        }
        return true;
      }
      for (const c of Array.isArray(items) ? items : []) {
        if (!ok(c) || comments.some((x) => x.id === c.id)) continue;
        comments.push({
          id: c.id,
          author: author(c.author),
          text: cleanText(c.text),
          created: String(c.created || now()),
          quote: squashed(c.quote).slice(0, MAX_QUOTE),
          prefix: String(c.prefix ?? '').slice(-CONTEXT),
          suffix: String(c.suffix ?? '').slice(0, CONTEXT),
          resolved: !!c.resolved,
          ...(c.resolvedAt ? { resolvedAt: String(c.resolvedAt) } : {}),
          replies: (Array.isArray(c.replies) ? c.replies : [])
            .filter((r) => r && typeof r.id === 'string' && typeof r.text === 'string' && r.text.trim())
            .map((r) => ({ id: r.id, author: author(r.author), text: cleanText(r.text, 'Reply'), created: String(r.created || now()) })),
        });
      }
      comments.sort(byTime);
      return true;
    });
  }

  // `which`: 'all' | 'resolved'. Resolving everything: resolveAll.
  clear(rel, which = 'all') {
    return this.change(rel, (comments) => {
      const before = comments.length;
      const keep = which === 'resolved' ? comments.filter((c) => !c.resolved) : [];
      comments.splice(0, comments.length, ...keep);
      return before - keep.length;
    });
  }

  resolveAll(rel) {
    return this.change(rel, (comments) => {
      let n = 0;
      for (const c of comments) {
        if (c.resolved) continue;
        c.resolved = true;
        c.resolvedAt = now();
        n++;
      }
      return n;
    });
  }

  // The editor moved some highlights (text was edited around/inside them): save where they are now.
  reanchor(rel, anchors) {
    return this.change(rel, (comments) => {
      for (const a of Array.isArray(anchors) ? anchors : []) {
        const c = comments.find((x) => x.id === a?.id);
        const q = squashed(a?.quote);
        if (!c || !q || q.length > MAX_QUOTE) continue;
        c.quote = q;
        c.prefix = String(a.prefix ?? '').slice(-CONTEXT);
        c.suffix = String(a.suffix ?? '').slice(0, CONTEXT);
      }
      return true;
    });
  }
}

const squashed = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
