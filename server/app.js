// The Local Notes server as a reusable module: the command line (server/index.js) and the
// desktop app (electron/main.js) both start it with startServer().
// It only listens on loopback and rejects requests from other hosts/origins.

import express from 'express';
import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Vault, SingleFileVault, HttpError } from './vault.js';
import { History } from './history.js';
import { Comments } from './comments.js';
import { isSecretBody } from './secretNote.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_DIR = path.join(os.homedir(), '.local-notes');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
const DEFAULT_DIST = path.join(__dirname, '..', 'dist');

/**
 * Start the server.
 * @param {object} opts
 * @param {number} [opts.port=4747]   0 picks a free port
 * @param {string[]} [opts.hosts]     loopback addresses to listen on
 * @param {string} [opts.vault]       folder to open (otherwise the last one used)
 * @param {boolean} [opts.createVault] create `vault` if it doesn't exist
 * @param {string} [opts.dist]        built web app to serve
 * @returns {Promise<{ port: number, url: string, vault: () => string|null, close: () => Promise<void> }>}
 */
export async function startServer({ port = 4747, hosts = ['127.0.0.1', '::1'], vault: vaultArg, createVault = false, dist = DEFAULT_DIST } = {}) {
  const DIST = dist;
  const expandHome = (p) => String(p || '').replace(/^~(?=$|\/)/, os.homedir());
  const isDir = async (p) => (await fs.stat(p).catch(() => null))?.isDirectory() ?? false;

  async function loadConfig() {
    try {
      return JSON.parse(await fs.readFile(CONFIG_FILE, 'utf8'));
    } catch {
      return { recent: [] };
    }
  }
  async function saveConfig(c) {
    await fs.mkdir(CONFIG_DIR, { recursive: true });
    const tmp = `${CONFIG_FILE}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(c, null, 2));
    await fs.rename(tmp, CONFIG_FILE);
  }



  // Change feed the browser polls. (A held-open connection per tab, like SSE, runs into
  // Chrome's 6-connections-per-site limit once a few tabs are open and freezes the app.)
  // Each event says which pages changed, moved or were deleted, and which browser tab caused
  // it (`origin`), so other tabs can follow along and the originating tab can ignore it.
  let changeSeq = 0;
  const changeLog = []; // [{ seq, origin, paths, moves: [{ from, to, prefix }], deleted: [{ path, prefix }], tree }]
  // Each event belongs to one vault (several can be open, one per window).
  function broadcast(root, paths) {
    changeSeq++;
    changeLog.push({ seq: changeSeq, vault: root, origin: null, paths, moves: [], deleted: [], comments: [], tree: true });
    if (changeLog.length > 500) changeLog.shift();
  }
  function notify(req, { paths = [], moves = [], deleted = [], comments = [], tree = false }) {
    changeSeq++;
    changeLog.push({ seq: changeSeq, vault: V().root, origin: req.get('x-client-id') || null, paths: paths.filter(Boolean), moves, deleted, comments, tree });
    if (changeLog.length > 500) changeLog.shift();
  }

  // ---- open vaults ----
  // Each window works in its own vault (it sends X-Vault), or on one loose file (X-File). Vaults stay
  // open once used, so switching back is instant and pins from other vaults can be edited anywhere.
  const vaults = new Map(); // folder → Vault
  const singles = new Map(); // file → SingleFileVault
  const current = new AsyncLocalStorage(); // { vault } for the request being handled

  function watchFor(root) {
    return (paths) => {
      broadcast(root, paths);
      vaults.get(root)?.history?.schedule(); // edits made outside the app (Obsidian, Claude Code…) count too
    };
  }
  async function openFolder(dir, { create = false } = {}) {
    if (!dir) throw new HttpError(400, 'No folder given');
    const abs = path.resolve(expandHome(dir));
    if (vaults.has(abs)) return vaults.get(abs);
    if (create) await fs.mkdir(abs, { recursive: true });
    if (!(await isDir(abs))) throw new HttpError(400, `Not a folder: ${abs}`);
    if (vaults.has(abs)) return vaults.get(abs);
    const v = new Vault(abs, watchFor(abs));
    vaults.set(abs, v);
    const moved = await v.migrateLegacy().catch((e) => {
      console.warn('[local-notes] could not reorganize pages:', e.message);
      return 0;
    });
    if (moved) console.log(`[local-notes] moved ${moved} page(s) inside their folders`);
    v.history = new History(abs, { baseDir: path.join(CONFIG_DIR, 'history') });
    v.comments = new Comments(v);
    v.history.snapshot('Opened').catch((e) => console.warn('[local-notes] history snapshot failed:', e.message));
    return v;
  }
  async function openSingle(file) {
    const abs = path.resolve(expandHome(file));
    if (singles.has(abs)) return singles.get(abs);
    if (!/\.md$/i.test(abs) || !(await fs.stat(abs).catch(() => null))?.isFile()) throw new HttpError(404, `Can't find ${abs}`);
    const v = new SingleFileVault(abs, (paths) => broadcast(`file:${abs}`, paths));
    v.key = `file:${abs}`;
    v.comments = new Comments(v);
    singles.set(abs, v);
    return v;
  }
  const keyOf = (v) => v.key || v.root;

  // The vault a Markdown file belongs to: an open or recently used vault that contains it, or else
  // the file on its own. → { vault, rel }
  async function vaultForFile(file) {
    const abs = path.resolve(expandHome(file));
    const roots = [...new Set([...vaults.keys(), ...(config.recent || [])])]
      .filter((r) => abs.startsWith(r + path.sep))
      .sort((a, b) => b.length - a.length);
    for (const r of roots) {
      if (!(await isDir(r))) continue;
      const v = await openFolder(r);
      return { vault: v, rel: v.rel(abs) };
    }
    const v = await openSingle(abs);
    return { vault: v, rel: v.file };
  }

  // A vault was chosen in a window: remember it as the one new windows start in.
  async function noteUsed(root) {
    config.lastVault = root;
    config.recent = [root, ...(config.recent || []).filter((p) => p !== root)].slice(0, 8);
    await saveConfig(config);
  }
  async function defaultVault() {
    if (config.lastVault && (await isDir(config.lastVault))) return openFolder(config.lastVault);
    return null;
  }

  const app = express();
  app.disable('x-powered-by');

  // Only allow this machine's browser to talk to the server (blocks DNS rebinding / CSRF).
  app.use((req, res, next) => {
    const host = (req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
    if (!['localhost', '127.0.0.1', '::1'].includes(host)) return res.status(403).send('Forbidden host');
    const origin = req.headers.origin;
    if (origin && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)) {
      return res.status(403).send('Forbidden origin');
    }
    next();
  });
  app.use(express.json({ limit: '25mb' }));
  // Any change made through the app (save, rename, delete…) schedules a history snapshot.
  // Which vault this request is about: the window's (X-Vault / X-File, or ?lnv= / ?lnf= for pictures),
  // or — for a page in another vault, like a pinned note — the vault that page lives in (given by
  // its full path). Any change made through the app (save, rename, delete…) schedules a history snapshot.
  const EXTERNAL_BLOCKED = /^\/(page\/(rename|secret|append|unappend)|restore|folder)/;
  app.use(['/api', '/vault-file'], async (req, res, next) => {
    try {
      // (Headers carry paths URI-encoded, since they may hold any character.)
      const hdr = (n) => (req.get(n) ? decodeURIComponent(req.get(n)) : null);
      const file = hdr('x-file') || req.query.lnf;
      const root = hdr('x-vault') || req.query.lnv;
      let v = file ? await openSingle(String(file)) : root ? await openFolder(String(root)) : await defaultVault();
      const p = req.query.path ?? req.body?.path ?? hdr('x-page');
      if (v && typeof p === 'string' && p.startsWith('/') && /\.md$/i.test(p)) {
        if (EXTERNAL_BLOCKED.test(req.path) || (req.method === 'DELETE' && req.path === '/page')) {
          throw new HttpError(409, 'This note lives in another vault. Open that vault to rename, move or delete it.');
        }
        const ext = await vaultForFile(p);
        v = ext.vault;
        if (req.query.path != null) req.query.path = ext.rel;
        else if (req.body?.path != null) req.body.path = ext.rel;
        // Answers name the page by its full path again; files saved for it (pictures) too.
        const json = res.json.bind(res);
        res.json = (data) => {
          if (data && typeof data.path === 'string' && !data.path.startsWith('/')) data = { ...data, path: path.join(v.root, data.path) };
          return json(data);
        };
      }
      if (v?.history && req.method !== 'GET' && req.path !== '/last-page') res.on('finish', () => res.statusCode < 400 && v.history.schedule());
      current.run({ vault: v }, next);
    } catch (e) {
      res.status(e.status || 500).json({ error: e.message });
    }
  });

  const h = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      const status = e.status || (e.code === 'ENOENT' ? 404 : e.code === 'EACCES' ? 403 : 500);
      if (status === 500) console.error(e);
      res.status(status).json({ error: e.message });
    }
  };
  const V = () => {
    const v = current.getStore()?.vault;
    if (!v) throw new HttpError(409, 'No vault is open');
    return v;
  };
  const cur = () => current.getStore()?.vault || null;

  // ---- vaults ----
  // ---- preferences (appearance) shared by the browser and desktop versions ----
  app.get('/api/prefs', (req, res) => res.json({ prefs: config.prefs || {} }));
  app.put(
    '/api/prefs',
    h(async (req, res) => {
      const incoming = req.body?.prefs;
      if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) throw new HttpError(400, 'Expected preferences');
      config.prefs = { ...(config.prefs || {}), ...incoming };
      await saveConfig(config);
      res.json({ prefs: config.prefs });
    }),
  );

  app.get('/api/vault', (req, res) => {
    const v = cur();
    if (!v) return res.json({ vault: null });
    res.json({
      vault: v.single
        ? { path: v.root, name: v.name, single: true, file: path.join(v.root, v.file), lastPage: v.file }
        : { path: v.root, name: v.name, lastPage: config.lastPages?.[v.root] || null },
    });
  });
  // The page (or folder) open last in each vault, so the app reopens where you left off.
  app.put(
    '/api/last-page',
    h(async (req, res) => {
      const route = req.body?.route;
      const vault = cur();
      if (!vault || vault.single || typeof route !== 'string' || !route || route.length > 2000) return res.json({ ok: false });
      if (config.lastPages?.[vault.root] !== route) {
        config.lastPages = { ...(config.lastPages || {}), [vault.root]: route };
        await saveConfig(config);
      }
      res.json({ ok: true });
    }),
  );

  app.get(
    '/api/vaults/recent',
    h(async (req, res) => {
      const recent = [];
      for (const p of config.recent || []) if (await isDir(p)) recent.push({ path: p, name: path.basename(p) });
      res.json({ recent });
    }),
  );

  // Forget a vault in the recent list (the folder itself is untouched).
  app.delete(
    '/api/vaults/recent',
    h(async (req, res) => {
      const p = String(req.query.path || '');
      config.recent = (config.recent || []).filter((r) => r !== p);
      await saveConfig(config);
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/vault/open',
    h(async (req, res) => {
      // Only the window that asked switches (it reloads itself on the new vault).
      const v = await openFolder(req.body.path, { create: !!req.body.create });
      await noteUsed(v.root);
      res.json({ vault: { path: v.root, name: v.name } });
    }),
  );

  // Folder browser used by the "Open vault" dialog.
  app.get(
    '/api/fs/list',
    h(async (req, res) => {
      const p = path.resolve(expandHome(req.query.path || os.homedir()));
      const entries = await fs.readdir(p, { withFileTypes: true });
      const dirs = entries
        .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
        .map((e) => ({ name: e.name, path: path.join(p, e.name) }))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
      const parent = path.dirname(p);
      res.json({
        path: p,
        parent: parent !== p ? parent : null,
        home: os.homedir(),
        dirs,
        isVault: await isDir(path.join(p, '.obsidian')),
      });
    }),
  );

  // ---- search ----
  app.get('/api/search', h(async (req, res) => res.json({ results: await V().search(String(req.query.q || '')) })));

  // ---- pages ----

  // ---- secret notes ----
  // Turn a page into a secret note. The desktop app encrypts the text; this saves it, removes the
  // page's comments (they quote its text) and its readable versions from page history.
  app.post(
    '/api/page/secret',
    h(async (req, res) => {
      const v = V();
      const { path: rel, body } = req.body || {};
      if (!isSecretBody(body)) throw new HttpError(400, 'That is not an encrypted secret note');
      const r = await v.savePage(rel, body, { force: true });
      await v.comments.clear(rel, 'all').catch(() => 0);
      const purged = v.history ? await v.history.purgeReadable(rel, isSecretBody) : 0;
      notify(req, { paths: [rel], comments: [rel], tree: true });
      res.json({ ...r, purged });
    }),
  );

  // ---- page history ----
  app.get(
    '/api/history',
    h(async (req, res) => {
      const v = V();
      const rel = String(req.query.path || '');
      v.pageAbs(rel); // validates the path
      if (!v.history) return res.json({ versions: [] });
      await v.history.snapshot(); // so the list ends with what's on disk now
      res.json({ versions: await v.history.pageHistory(rel) });
    }),
  );
  app.get('/api/history/version', h(async (req, res) => res.json({ body: await V().history.versionBody(req.query.v) })));
  app.post('/api/history/snapshot', h(async (req, res) => res.json({ commit: await V().history?.snapshot() })));

  app.get(
    '/api/tree',
    h(async (req, res) => {
      const t = await V().tree();
      // Pinned notes from other vaults: their title and where they live, for the sidebar.
      const elsewhere = {};
      for (const p of t.pins || []) {
        if (!p.startsWith('/')) continue;
        try {
          const { vault: v, rel } = await vaultForFile(p);
          elsewhere[p] = { title: path.basename(p, path.extname(p)), vault: v.single ? null : v.name, vaultPath: v.single ? null : v.root, secret: await v.isSecretPage(rel) };
        } catch {}
      }
      res.json({ ...t, elsewhere });
    }),
  );
  app.get('/api/page', h(async (req, res) => res.json(await V().readPage(req.query.path))));
  app.put(
    '/api/page',
    h(async (req, res) => {
      const { path: rel, body, base, force } = req.body;
      const r = await V().savePage(rel, body, { base, force: !!force });
      notify(req, { paths: [rel] });
      res.json(r);
    }),
  );
  app.post(
    '/api/page',
    h(async (req, res) => {
      const parent = req.body.parent || null;
      const r = await V().createPage(parent, req.body.title, !!req.body.linkInParent, req.body.folder || null);
      const moves = parent && r.parentPath && r.parentPath !== parent ? [{ from: parent, to: r.parentPath }] : [];
      notify(req, { paths: [r.path, ...r.touched], moves, tree: true });
      res.json(r);
    }),
  );
  app.post(
    '/api/page/rename',
    h(async (req, res) => {
      const r = await V().renamePage(req.body.path, req.body.title);
      const moves = [{ from: req.body.path, to: r.path }];
      if (r.dirMove) moves.push({ from: `${r.dirMove.from}/`, to: `${r.dirMove.to}/`, prefix: true });
      notify(req, { paths: r.touched, moves, tree: true });
      res.json(r);
    }),
  );
  app.delete(
    '/api/page',
    h(async (req, res) => {
      const r = await V().deletePage(req.query.path);
      notify(req, { deleted: [{ path: req.query.path }], tree: true });
      res.json({ ok: true, ...r });
    }),
  );

  // ---- drag a page onto another (append) ----
  app.post(
    '/api/page/append',
    h(async (req, res) => {
      const { from, into, stamp } = req.body;
      const r = await V().appendPage(from, into, stamp);
      notify(req, { paths: [into], deleted: [{ path: from }], tree: true });
      res.json(r);
    }),
  );
  app.post(
    '/api/page/unappend',
    h(async (req, res) => {
      const { from, into, trashed, added } = req.body;
      const r = await V().unappendPage(from, into, trashed, added);
      notify(req, { paths: [from, into], tree: true });
      res.json(r);
    }),
  );

  // ---- undo a delete ----
  app.post(
    '/api/restore',
    h(async (req, res) => {
      const r = await V().restoreFromTrash(req.body.trashed, req.body.path);
      notify(req, { paths: [r.path], tree: true });
      res.json(r);
    }),
  );

  // ---- pinned pages ----
  app.put(
    '/api/pins',
    h(async (req, res) => {
      const pins = await V().setPins(req.body.pins);
      notify(req, { tree: true });
      res.json({ pins });
    }),
  );

  // ---- folders ----
  app.post(
    '/api/folder',
    h(async (req, res) => {
      const r = await V().createFolder(req.body.parent || null, req.body.name);
      notify(req, { tree: true });
      res.json(r);
    }),
  );
  app.post(
    '/api/folder/rename',
    h(async (req, res) => {
      const r = await V().renameFolder(req.body.path, req.body.name);
      const moves = [];
      if (r.note) moves.push({ from: r.note.from, to: r.note.to });
      if (r.path !== req.body.path) moves.push({ from: `${req.body.path}/`, to: `${r.path}/`, prefix: true });
      notify(req, { paths: r.touched, moves, tree: true });
      res.json(r);
    }),
  );
  app.delete(
    '/api/folder',
    h(async (req, res) => {
      // keep=1: delete just the folder; what was in it moves up a level.
      if (req.query.keep === '1') {
        const r = await V().dissolveFolder(req.query.path);
        const moves = r.moves.map((m) => (m.dir ? { from: `${m.from}/`, to: `${m.to}/`, prefix: true } : { from: m.from, to: m.to }));
        notify(req, { paths: r.touched, moves, tree: true });
        return res.json({ ok: true, ...r });
      }
      const r = await V().deleteFolder(req.query.path);
      notify(req, { deleted: [{ path: `${req.query.path}/`, prefix: true }], tree: true });
      res.json({ ok: true, ...r });
    }),
  );

  app.post(
    '/api/folder/undissolve',
    h(async (req, res) => {
      const { path: dir, moves } = req.body || {};
      const r = await V().undissolveFolder(dir, moves);
      const back = (moves || []).map((m) => (m.dir ? { from: `${m.to}/`, to: `${m.from}/`, prefix: true } : { from: m.to, to: m.from }));
      notify(req, { paths: r.touched, moves: back, tree: true });
      res.json({ ok: true, ...r });
    }),
  );

  // ---- comments (kept beside the page, not in it) ----
  app.get('/api/comments', h(async (req, res) => res.json({ comments: await V().comments.list(String(req.query.path || '')) })));
  app.post(
    '/api/comments',
    h(async (req, res) => {
      const { path: rel, op, id, replyId, ...rest } = req.body || {};
      const C = V().comments;
      if (typeof rel !== 'string') throw new HttpError(400, 'No page given');
      let result;
      if (op === 'add') result = await C.add(rel, rest);
      else if (op === 'reply') result = await C.reply(rel, String(id), rest);
      else if (op === 'resolve' || op === 'unresolve') result = await C.resolve(rel, String(id), op === 'resolve');
      else if (op === 'delete') result = await C.remove(rel, String(id), replyId ? String(replyId) : null);
      else if (op === 'clear') result = await C.clear(rel, rest.which === 'resolved' ? 'resolved' : 'all');
      else if (op === 'resolve-all') result = await C.resolveAll(rel);
      else if (op === 'reanchor') result = await C.reanchor(rel, rest.anchors);
      else if (op === 'restore') result = await C.restore(rel, { ...rest, id });
      else throw new HttpError(400, 'Unknown comment action');
      notify(req, { comments: [rel] });
      res.json({ result, comments: await C.list(rel) });
    }),
  );

  // ---- attachments ----
  app.post(
    '/api/attachments',
    express.raw({ type: () => true, limit: '100mb' }),
    h(async (req, res) => {
      const name = decodeURIComponent(req.get('x-filename') || '');
      res.json({ path: await V().saveAttachment(req.body, name, req.get('content-type')) });
    }),
  );

  app.use('/vault-file', async (req, res) => {
    try {
      let vault = cur();
      let rel = decodeURIComponent(req.path.slice(1));
      // A picture in a note from another vault is addressed by its full path.
      if (rel.startsWith('/')) {
        const abs = path.resolve(rel);
        vault = [...vaults.values(), ...singles.values()].find((v) => abs.startsWith(v.root + path.sep));
        if (!vault) return res.status(404).end();
        rel = vault.rel(abs);
      }
      if (!vault) return res.status(404).end();
      const abs = vault.abs(rel);
      // An image that was just removed from a page (and is being shown again, e.g. after undo).
      if (!(await vault.exists(abs))) await vault.restoreFromPen(rel);
      res.sendFile(abs, { dotfiles: 'allow' }, (err) => {
        if (err && !res.headersSent) res.status(404).end();
      });
    } catch {
      res.status(400).end();
    }
  });

  // ---- live updates (files changed outside the app) ----
  app.get('/api/changes', (req, res) => {
    const since = Number(req.query.since);
    const client = req.query.client || null;
    const oldest = changeLog.length ? changeLog[0].seq - 1 : changeSeq;
    const known = Number.isFinite(since) && since <= changeSeq && since >= oldest;
    const v = cur();
    const key = v ? keyOf(v) : null;
    let events = known ? changeLog.filter((c) => c.seq > since && c.vault === key && (!client || c.origin !== client)) : [];
    // The open page lives in another vault (a pinned note): pass on changes to it, by its full path.
    const watch = typeof req.query.watch === 'string' && req.query.watch.startsWith('/') ? path.resolve(req.query.watch) : null;
    if (known && watch) {
      const other = [...vaults.values(), ...singles.values()].find((o) => watch.startsWith(o.root + path.sep) && keyOf(o) !== key);
      const rel = other?.rel(watch);
      if (other) {
        for (const c of changeLog) {
          if (c.seq > since && c.vault === keyOf(other) && c.origin !== client && c.paths.includes(rel)) {
            events.push({ ...c, paths: [watch], moves: [], deleted: [], comments: c.comments.includes(rel) ? [watch] : [], tree: false });
          }
        }
        events.sort((a, b) => a.seq - b.seq);
      }
    }
    res.json({ seq: changeSeq, events, reset: !known, vault: v ? (v.single ? `file:${path.join(v.root, v.file)}` : v.root) : null });
  });

  // ---- web app ----
  app.use(express.static(DIST));
  app.get('/', (req, res) => {
    res.status(503).send('The app has not been built yet. Run <code>npm start</code>.');
  });


  let config = await loadConfig();

  try {
    if (vaultArg) await noteUsed((await openFolder(vaultArg, { create: createVault })).root);
    else await defaultVault();
  } catch (e) {
    console.error(`[local-notes] could not open vault: ${e.message}`);
  }

  // Listen on each loopback address; the first one is required, the rest are best-effort.
  const servers = [];
  let actualPort = port;
  for (const [i, host] of hosts.entries()) {
    try {
      const server = await new Promise((resolve, reject) => {
        const s = app.listen(actualPort, host, () => resolve(s));
        s.once('error', reject);
      });
      actualPort = server.address().port;
      servers.push(server);
    } catch (e) {
      if (i === 0) {
        for (const v of [...vaults.values(), ...singles.values()]) v.close();
        throw e;
      }
    }
  }

  return {
    port: actualPort,
    url: `http://${hosts[0] === '::1' ? '[::1]' : hosts[0] === '127.0.0.1' ? 'localhost' : hosts[0]}:${actualPort}`,
    // Which recent or open vault holds this file: { root, rel }, or null for a loose file.
    locate: async (file) => {
      const abs = path.resolve(file);
      const roots = [...new Set([...vaults.keys(), ...(config.recent || [])])].filter((r) => abs.startsWith(r + path.sep)).sort((a, b) => b.length - a.length);
      for (const r of roots) if (await isDir(r)) return { root: r, rel: path.relative(r, abs).split(path.sep).join('/') };
      return null;
    },
    // The vault new windows start in (the one used last).
    vault: () => (config.lastVault && vaults.has(config.lastVault) ? config.lastVault : null),
    close: async () => {
      for (const v of vaults.values()) {
        await v.history?.close();
        v.close();
      }
      for (const v of singles.values()) v.close();
      await Promise.all(servers.map((s) => new Promise((r) => s.close(() => r()))));
    },
  };
}
