// Local Notes server: serves the web app and reads/writes the mounted vault.
// It only listens on localhost and rejects requests from other hosts/origins.
//
//   node server/index.js [path/to/vault] [--open]

import express from 'express';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Vault, HttpError } from './vault.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 4747;
const CONFIG_DIR = path.join(os.homedir(), '.local-notes');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
const DIST = path.join(__dirname, '..', 'dist');

const args = process.argv.slice(2);
const shouldOpen = args.includes('--open');
const cliVault = args.find((a) => !a.startsWith('--'));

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
  await fs.writeFile(CONFIG_FILE, JSON.stringify(c, null, 2));
}

let config = await loadConfig();
let vault = null;

// Change feed the browser polls. (A held-open connection per tab, like SSE, runs into
// Chrome's 6-connections-per-site limit once a few tabs are open and freezes the app.)
let changeSeq = 0;
const changeLog = []; // [{ seq, paths }]
function broadcast(msg) {
  changeSeq++;
  if (msg.type === 'change') {
    changeLog.push({ seq: changeSeq, paths: msg.paths });
    if (changeLog.length > 200) changeLog.shift();
  }
}

async function mountVault(dir, { create = false } = {}) {
  if (!dir) throw new HttpError(400, 'No folder given');
  const abs = path.resolve(expandHome(dir));
  if (create) await fs.mkdir(abs, { recursive: true });
  if (!(await isDir(abs))) throw new HttpError(400, `Not a folder: ${abs}`);
  vault?.close();
  vault = new Vault(abs, (paths) => broadcast({ type: 'change', paths }));
  const moved = await vault.migrateLegacy().catch((e) => {
    console.warn('[local-notes] could not reorganize pages:', e.message);
    return 0;
  });
  if (moved) console.log(`[local-notes] moved ${moved} page(s) inside their folders`);
  config.lastVault = abs;
  config.recent = [abs, ...(config.recent || []).filter((p) => p !== abs)].slice(0, 8);
  await saveConfig(config);
  return vault;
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
  if (!vault) throw new HttpError(409, 'No vault is open');
  return vault;
};

// ---- vaults ----
app.get('/api/vault', (req, res) => {
  res.json({ vault: vault ? { path: vault.root, name: vault.name } : null });
});

app.get(
  '/api/vaults/recent',
  h(async (req, res) => {
    const recent = [];
    for (const p of config.recent || []) if (await isDir(p)) recent.push({ path: p, name: path.basename(p) });
    res.json({ recent });
  }),
);

app.post(
  '/api/vault/open',
  h(async (req, res) => {
    const v = await mountVault(req.body.path, { create: !!req.body.create });
    broadcast({ type: 'vault' });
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

// ---- pages ----
app.get('/api/tree', h(async (req, res) => res.json(await V().tree())));
app.get('/api/page', h(async (req, res) => res.json(await V().readPage(req.query.path))));
app.put(
  '/api/page',
  h(async (req, res) => {
    await V().savePage(req.body.path, req.body.body);
    res.json({ ok: true });
  }),
);
app.post(
  '/api/page',
  h(async (req, res) =>
    res.json(await V().createPage(req.body.parent || null, req.body.title, !!req.body.linkInParent, req.body.folder || null)),
  ),
);

// ---- folders ----
app.post('/api/folder', h(async (req, res) => res.json(await V().createFolder(req.body.parent || null, req.body.name))));
app.post('/api/folder/rename', h(async (req, res) => res.json(await V().renameFolder(req.body.path, req.body.name))));
app.delete(
  '/api/folder',
  h(async (req, res) => {
    await V().deleteFolder(req.query.path);
    res.json({ ok: true });
  }),
);
app.post('/api/page/rename', h(async (req, res) => res.json(await V().renamePage(req.body.path, req.body.title))));
app.delete(
  '/api/page',
  h(async (req, res) => {
    await V().deletePage(req.query.path);
    res.json({ ok: true });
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
  if (!vault) return res.status(404).end();
  try {
    const rel = decodeURIComponent(req.path.slice(1));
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
  const known = Number.isFinite(since) && since <= changeSeq;
  const paths = known ? [...new Set(changeLog.filter((c) => c.seq > since).flatMap((c) => c.paths))] : [];
  res.json({ seq: changeSeq, paths, reset: !known, vault: vault ? vault.root : null });
});

// ---- web app ----
app.use(express.static(DIST));
app.get('/', (req, res) => {
  res.status(503).send('The app has not been built yet. Run <code>npm start</code>.');
});

// ---- boot ----
try {
  if (cliVault) await mountVault(cliVault, { create: true });
  else if (config.lastVault && (await isDir(config.lastVault))) await mountVault(config.lastVault);
} catch (e) {
  console.error(`[local-notes] could not open vault: ${e.message}`);
}

const url = `http://localhost:${PORT}`;
let listening = 0;
for (const host of ['127.0.0.1', '::1']) {
  const server = app.listen(PORT, host, () => {
    if (++listening === 1) {
      console.log(`\n  Local Notes is running at ${url}`);
      console.log(vault ? `  Vault: ${vault.root}\n` : '  No vault open yet — choose one in the browser.\n');
      if (shouldOpen && process.platform === 'darwin') spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
    }
  });
  server.on('error', (e) => {
    if (host === '127.0.0.1') {
      console.error(`[local-notes] could not listen on ${host}:${PORT}: ${e.message}`);
      process.exit(1);
    }
    // IPv6 loopback unavailable — IPv4 is enough.
  });
}
