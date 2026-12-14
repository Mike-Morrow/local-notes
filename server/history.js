// Page history: a hidden git repository of the vault's Markdown pages.
//
// The repository lives outside the vault (~/.local-notes/history/<id>.git, with the vault as its
// work tree), so the vault folder itself is left alone and a vault that's already a git repo is
// unaffected. Only .md files are tracked (not attachments, and nothing in dot-folders like .trash).
// It uses isomorphic-git, a JavaScript git, so no git install is needed.
//
// A snapshot (commit) is taken when the vault opens, ~30s after edits stop (at most every 3 minutes
// during continuous editing), and when the app quits. Pages keep their history across renames,
// matched by the `id:` in their front matter.

import git from 'isomorphic-git';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { splitFrontMatter } from './vault.js';

const QUIET_MS = 30_000;
const MAX_WAIT_MS = 3 * 60_000;
const AUTHOR = { name: 'Local Notes', email: 'history@local-notes.invalid' };
const tracked = (f) => /\.md$/i.test(f) && !f.split('/').some((s) => s.startsWith('.') || s === 'node_modules');
const idOf = (text) => /^id:\s*["']?([^"'\s]+)/m.exec(splitFrontMatter(text).fm || '')?.[1] || null;

export class History {
  constructor(root, { baseDir = path.join(os.homedir(), '.local-notes', 'history') } = {}) {
    this.dir = root;
    const key = crypto.createHash('sha1').update(root).digest('hex').slice(0, 16);
    this.gitdir = path.join(baseDir, `${key}.git`);
    this.lock = Promise.resolve();
    this.timer = null;
    this.firstPending = 0;
    this.closed = false;
    this.ready = this.init().catch((e) => {
      console.warn('[local-notes] page history unavailable:', e.message);
      this.broken = true;
    });
  }

  get opts() {
    return { fs, dir: this.dir, gitdir: this.gitdir };
  }

  async init() {
    if (!fs.existsSync(path.join(this.gitdir, 'HEAD'))) {
      await fsp.mkdir(this.gitdir, { recursive: true });
      await git.init({ ...this.opts, defaultBranch: 'main' });
    }
    // Note which vault this history belongs to (handy if you ever look in the folder).
    await fsp.writeFile(path.join(this.gitdir, 'description'), `Local Notes page history for ${this.dir}\n`);
  }

  // Run one git job at a time.
  serial(fn) {
    const run = this.lock.then(fn, fn);
    this.lock = run.catch(() => {});
    return run;
  }

  // Something changed: snapshot once things go quiet (but don't wait forever).
  schedule() {
    if (this.closed || this.broken) return;
    const now = Date.now();
    if (!this.firstPending) this.firstPending = now;
    clearTimeout(this.timer);
    const wait = Math.max(0, Math.min(QUIET_MS, this.firstPending + MAX_WAIT_MS - now));
    this.timer = setTimeout(() => this.snapshot().catch((e) => console.warn('[local-notes] history snapshot failed:', e.message)), wait);
  }

  // Commit every changed page. Resolves to the new commit id, or null if nothing changed.
  async snapshot(message) {
    await this.ready;
    if (this.broken) return null;
    clearTimeout(this.timer);
    this.timer = null;
    this.firstPending = 0;
    return this.serial(async () => {
      const rows = await git.statusMatrix({ ...this.opts, filter: tracked });
      let added = 0;
      let removed = 0;
      for (const [file, head, work, stage] of rows) {
        if (work === 0) {
          if (head || stage) {
            await git.remove({ ...this.opts, filepath: file });
            removed++;
          }
        } else if (head !== work || stage !== work) {
          await git.add({ ...this.opts, filepath: file });
          added++;
        }
      }
      if (!added && !removed) return null;
      const n = added + removed;
      return git.commit({
        ...this.opts,
        author: AUTHOR,
        message: message || `${n} page${n === 1 ? '' : 's'} changed`,
      });
    });
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    if (this.timer || this.firstPending) await this.snapshot('Closed').catch(() => {});
    else await this.lock;
  }

  // ---- reading ----
  async treeEntries(treeOid, cache) {
    if (!cache.has(treeOid)) cache.set(treeOid, (await git.readTree({ ...this.opts, oid: treeOid })).tree);
    return cache.get(treeOid);
  }

  async blobAt(commitTree, filepath, cache) {
    let oid = commitTree;
    for (const part of filepath.split('/')) {
      const hit = (await this.treeEntries(oid, cache)).find((e) => e.path === part);
      if (!hit) return null;
      oid = hit.oid;
    }
    return oid;
  }

  async allPages(treeOid, cache, prefix = '', out = []) {
    for (const e of await this.treeEntries(treeOid, cache)) {
      const p = prefix ? `${prefix}/${e.path}` : e.path;
      if (e.type === 'tree') await this.allPages(e.oid, cache, p, out);
      else if (tracked(p)) out.push({ path: p, oid: e.oid });
    }
    return out;
  }

  async readText(blobOid) {
    const { blob } = await git.readBlob({ ...this.opts, oid: blobOid });
    return Buffer.from(blob).toString('utf8');
  }

  // Versions of one page, newest first: [{ version, time, path }]. `version` is the blob id.
  async pageHistory(rel, limit = 200) {
    await this.ready;
    if (this.broken) return [];
    let commits;
    try {
      commits = await git.log({ ...this.opts, depth: 5000 });
    } catch {
      return []; // no snapshots yet
    }
    const cache = new Map();
    let current = rel;
    let id = null;
    try {
      id = idOf(await fsp.readFile(path.join(this.dir, rel), 'utf8'));
    } catch {}
    const out = [];
    let newerTree = null;
    for (const c of commits) {
      const tree = c.commit.tree;
      let oid = await this.blobAt(tree, current, cache);
      if (!oid && id && newerTree) {
        // Renamed? Among pages that aren't at the same path in the newer snapshot, find the one
        // with this page's id.
        const newer = new Set((await this.allPages(newerTree, cache)).map((p) => p.path));
        for (const p of await this.allPages(tree, cache)) {
          if (newer.has(p.path)) continue;
          if (idOf(await this.readText(p.oid)) === id) {
            current = p.path;
            oid = p.oid;
            break;
          }
        }
      }
      if (!oid) break; // the page didn't exist before this point
      newerTree = tree;
      const time = c.commit.author.timestamp * 1000;
      const last = out[out.length - 1];
      if (last && last.version === oid) last.time = time; // same text: date it from when it first appeared
      else {
        if (out.length >= limit) break;
        out.push({ version: oid, time, path: current });
      }
    }
    return out;
  }

  // Remove every readable version of one page from history (it just became a secret note). The
  // snapshots are rewritten without those versions and their data is deleted, so the old text
  // can't be recovered from history. Encrypted versions are kept. Resolves to how many went.
  async purgeReadable(rel, isSecret) {
    await this.ready;
    if (this.broken) return 0;
    await this.snapshot('Made a secret note');
    return this.serial(async () => {
      let commits;
      try {
        commits = await git.log({ ...this.opts, depth: 1_000_000 });
      } catch {
        return 0;
      }
      let id = null;
      try {
        id = idOf(await fsp.readFile(path.join(this.dir, rel), 'utf8'));
      } catch {}
      const texts = new Map();
      const text = async (oid) => {
        if (!texts.has(oid)) texts.set(oid, await this.readText(oid));
        return texts.get(oid);
      };
      const removed = new Set();
      const drop = async (p, oid) => {
        if (p !== rel && !id) return false;
        const t = await text(oid);
        if (p !== rel && idOf(t) !== id) return false; // a different page
        return !isSecret(splitFrontMatter(t).body);
      };
      const memo = new Map();
      const rewrite = async (treeOid, prefix) => {
        const key = `${treeOid}:${prefix}`;
        if (memo.has(key)) return memo.get(key);
        const entries = (await git.readTree({ ...this.opts, oid: treeOid })).tree;
        let changed = false;
        const out = [];
        for (const e of entries) {
          const p = prefix ? `${prefix}/${e.path}` : e.path;
          if (e.type === 'tree') {
            const n = await rewrite(e.oid, p);
            if (n !== e.oid) changed = true;
            if (n) out.push({ ...e, oid: n });
          } else if (e.type === 'blob' && tracked(p) && (await drop(p, e.oid))) {
            removed.add(e.oid);
            changed = true;
          } else out.push(e);
        }
        const result = !changed ? treeOid : out.length ? await git.writeTree({ ...this.opts, tree: out }) : null;
        memo.set(key, result);
        return result;
      };
      const map = new Map();
      let rewritten = false;
      for (const c of [...commits].reverse()) {
        const tree = (await rewrite(c.commit.tree, '')) ?? (await git.writeTree({ ...this.opts, tree: [] }));
        const parent = c.commit.parent.map((p) => map.get(p) || p);
        if (tree === c.commit.tree && parent.every((p, i) => p === c.commit.parent[i])) {
          map.set(c.oid, c.oid);
          continue;
        }
        map.set(c.oid, await git.writeCommit({ ...this.opts, commit: { ...c.commit, tree, parent } }));
        rewritten = true;
      }
      if (!rewritten) return 0;
      const branch = (await git.currentBranch({ ...this.opts, fullname: true }).catch(() => null)) || 'refs/heads/main';
      await git.writeRef({ ...this.opts, ref: branch, value: map.get(commits[0].oid), force: true });

      // Delete the removed versions' data (unless identical text is still used elsewhere).
      const used = new Set();
      const seen = new Set();
      const walk = async (treeOid) => {
        if (seen.has(treeOid)) return;
        seen.add(treeOid);
        for (const e of (await git.readTree({ ...this.opts, oid: treeOid })).tree) {
          if (e.type === 'tree') await walk(e.oid);
          else used.add(e.oid);
        }
      };
      for (const oid of new Set(map.values())) await walk((await git.readCommit({ ...this.opts, oid })).commit.tree);
      for (const oid of removed) {
        if (used.has(oid)) continue;
        await fsp.rm(path.join(this.gitdir, 'objects', oid.slice(0, 2), oid.slice(2)), { force: true });
      }
      return removed.size;
    });
  }

  // The body (without front matter) of one version.
  async versionBody(version) {
    await this.ready;
    if (!/^[0-9a-f]{40}$/.test(String(version))) throw Object.assign(new Error('Bad version'), { status: 400 });
    return splitFrontMatter(await this.readText(version)).body;
  }
}
