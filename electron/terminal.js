// Embedded terminal for the desktop app (one per window).
//
// The shell runs here in the main process (node-pty) and talks to the window over IPC; nothing
// is exposed on the network. It starts in the vault folder and carries the page it was opened
// on — the page is fixed for the life of the session (it changes only when the terminal is
// opened again from a different page, which starts a fresh session).

import { app, ipcMain } from 'electron';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import pty from 'node-pty';
import { fileURLToPath } from 'node:url';

// `notes-comment` for the terminal: a small script run with the app's own runtime, so it works
// whether or not Node is installed. Written to <userData>/bin at startup.
let cliBin = null;
function installCli() {
  try {
    const dir = path.join(app.getPath('userData'), 'bin');
    fs.mkdirSync(dir, { recursive: true });
    const script = path.join(dir, 'notes-comment.cjs');
    fs.writeFileSync(script, fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'notes-comment.cjs'), 'utf8'));
    const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
    const wrapper = path.join(dir, 'notes-comment');
    fs.writeFileSync(wrapper, `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${q(process.execPath)} ${q(script)} "$@"\n`, { mode: 0o755 });
    fs.chmodSync(wrapper, 0o755);
    cliBin = dir;
  } catch (e) {
    console.warn('[local-notes] notes-comment unavailable:', e.message);
  }
}

const sessions = new Map(); // webContents.id -> { id, proc }
let nextId = 1;

function contextPrompt({ vault, file, kind, title }) {
  const where =
    kind === 'page'
      ? `while viewing the page "${title}" (file: ${file})`
      : kind === 'folder'
        ? `while viewing the folder "${title}" (${file})`
        : 'with no page open';
  return [
    `The user opened this terminal from the Local Notes app ${where}.`,
    `The working directory is their notes vault: ${vault}. It is an Obsidian-style vault of Markdown files.`,
    kind === 'page' ? 'When they say "this page", "this note" or "this file", they mean that file.' : '',
    'Each page starts with YAML front matter (id, created, updated) that the app manages: keep it intact.',
    'A folder\'s own note is Folder/Folder.md. Images and files live in attachments/. Links between pages are [[Page Title]].',
    'The app picks up changes to the files automatically.',
    'To leave comments on a page (e.g. when asked to review it or comment on it), do not edit the page: run',
    '`notes-comment add "<page.md>" --quote "<short phrase copied exactly from the page>" --text "<comment>"`, one comment per command.',
    'Comments appear beside the page in the app. `notes-comment list "<page.md>"` shows existing comments (the user\'s too, with replies and ids);',
    '`notes-comment reply <id> --text "…"` replies to one and `notes-comment resolve <id>` resolves one. `notes-comment --help` has details.',
  ]
    .filter(Boolean)
    .join(' ');
}

// Ends the shell and everything running in it (Claude Code, servers, …): every process attached to
// the terminal gets a hangup, and anything still there a moment later is force-quit.
function kill(wcId) {
  const s = sessions.get(wcId);
  if (!s) return;
  sessions.delete(wcId);
  // List them before the shell goes (afterwards they're no longer attached to the terminal).
  const tty = String(s.proc.ptsName || s.proc._pty || '').replace(/^\/dev\//, '');
  let pids = [];
  if (/^ttys\d+$/.test(tty)) {
    try {
      pids = execFileSync('ps', ['-t', tty, '-o', 'pid='], { encoding: 'utf8', timeout: 2000 }).split(/\s+/).map(Number).filter((pid) => pid && pid !== process.pid);
    } catch {
      // nothing else running
    }
  }
  const signalAll = (sig) => {
    for (const pid of pids) {
      try {
        process.kill(pid, sig);
      } catch {
        // already gone
      }
    }
  };
  signalAll('SIGHUP');
  try {
    s.proc.kill();
  } catch {
    // already gone
  }
  if (pids.length) setTimeout(() => signalAll('SIGKILL'), 1500).unref?.();
}

export function setupTerminal({ getVault, getSingleFile, isAppUrl, getBaseUrl }) {
  installCli();
  const fromApp = (e) => isAppUrl(e.senderFrame?.url || e.sender.getURL());

  // Start (or restart) this window's terminal for a page. `target` is vault-relative.
  ipcMain.handle('term:start', (e, { target, kind, title, cols, rows } = {}) => {
    if (!fromApp(e)) throw new Error('Not allowed');
    const vault = getVault(e.sender);
    if (!vault) throw new Error('No vault is open');
    const root = path.resolve(vault);
    let file = root;
    if (typeof target === 'string' && target) {
      const abs = path.resolve(root, target);
      if (abs === root || abs.startsWith(root + path.sep)) file = abs;
    }
    const wc = e.sender;
    kill(wc.id);

    const shell = process.env.SHELL && fs.existsSync(process.env.SHELL) ? process.env.SHELL : '/bin/zsh';
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (k.startsWith('ELECTRON_') || k === 'NODE_OPTIONS') delete env[k];
    const pageKind = ['page', 'folder'].includes(kind) && file !== root ? kind : 'none';
    Object.assign(env, {
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
      TERM_PROGRAM: 'LocalNotes',
      LANG: env.LANG || 'en_US.UTF-8',
      LOCAL_NOTES_VAULT: root,
      LOCAL_NOTES_SINGLE: getSingleFile?.(e.sender) || '', // a window on one loose file (not a vault)
      LOCAL_NOTES_FILE: pageKind === 'none' ? '' : file,
      LOCAL_NOTES_PAGE: pageKind === 'none' ? '' : path.relative(root, file),
      LOCAL_NOTES_URL: getBaseUrl?.() || '',
      ...(cliBin ? { PATH: `${cliBin}:${env.PATH || '/usr/bin:/bin'}` } : {}),
      LOCAL_NOTES_CONTEXT: contextPrompt({ vault: root, file, kind: pageKind, title: String(title || '') }),
    });

    // A login shell, so PATH (and tools like `claude`) match your normal Terminal.
    const proc = pty.spawn(shell, ['-l'], {
      name: 'xterm-256color',
      cols: Math.max(2, cols | 0 || 80),
      rows: Math.max(2, rows | 0 || 24),
      cwd: root,
      env,
    });
    const id = nextId++;
    sessions.set(wc.id, { id, proc });
    proc.onData((data) => {
      if (!wc.isDestroyed()) wc.send('term:data', id, data);
    });
    proc.onExit(({ exitCode }) => {
      if (sessions.get(wc.id)?.id === id) sessions.delete(wc.id);
      if (!wc.isDestroyed()) wc.send('term:exit', id, exitCode);
    });

    // Close the shell with the window, or when the page reloads.
    if (!wc.__lnTermHooked) {
      wc.__lnTermHooked = true;
      wc.on('destroyed', () => kill(wc.id));
      wc.on('did-start-navigation', (d) => {
        if (d.isMainFrame && !d.isSameDocument) kill(wc.id);
      });
    }
    return { id, cwd: root, file: pageKind === 'none' ? null : file };
  });

  const own = (e, id) => {
    const s = sessions.get(e.sender.id);
    return s && s.id === id ? s : null;
  };
  ipcMain.on('term:write', (e, id, data) => {
    if (typeof data === 'string') own(e, id)?.proc.write(data);
  });
  ipcMain.on('term:resize', (e, id, cols, rows) => {
    const s = own(e, id);
    if (s && cols > 1 && rows > 1) {
      try {
        s.proc.resize(cols | 0, rows | 0);
      } catch {
        // the shell exited between messages
      }
    }
  });
  ipcMain.on('term:kill', (e, id) => {
    if (own(e, id)) kill(e.sender.id);
  });
}

export function killAllTerminals() {
  for (const id of [...sessions.keys()]) kill(id);
}

// For tests.
export const terminalCount = () => sessions.size;
