// "Edit with AI" for highlighted text (desktop app).
//
// The editor sends just the highlighted passage (as Markdown, with secrets/images/links swapped for
// ⟦n⟧ placeholders) and your one-line instruction. This runs Claude Code headless with Haiku, using
// your existing Claude Code login, locked down: no tools at all, no MCP servers, no CLAUDE.md or
// plugins (safe mode), no saved session, in an empty temporary folder. It can only reply with text.
// The editor then decides what to do with that text — and only ever puts it back in place of the
// highlighted passage, after you've seen a preview.

import { app, ipcMain } from 'electron';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX_TEXT = 20_000;
const MAX_INSTRUCTION = 1_000;
const TIMEOUT_MS = 120_000;

const SYSTEM = [
  'You are a text-editing tool inside a notes app. You receive one passage of Markdown and one instruction.',
  'Apply the instruction to the passage and reply with ONLY the resulting passage, in Markdown.',
  'No preamble, no explanation, no notes, no surrounding code fence.',
  'Work only with the passage you were given: do not add content from elsewhere, and do not answer questions about other things.',
  'Markers like ⟦1⟧ stand for items you cannot see (images, files, links to other pages, secrets). Keep every marker exactly once, written exactly the same, in a sensible place. Never invent new markers.',
  'Keep the passage in the same language unless the instruction says otherwise.',
].join(' ');

const running = new Map(); // request id -> child process

function workDir() {
  const dir = path.join(os.tmpdir(), 'local-notes-ai');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// Where `claude` lives. Apps opened from the Dock get a minimal PATH, and login shells don't read
// ~/.zshrc (where installers usually add ~/.local/bin), so check the usual install spots first, then
// ask an interactive shell once. Cached after the first find.
let claudePath = null;
function findClaude() {
  if (claudePath && fs.existsSync(claudePath)) return claudePath;
  const home = os.homedir();
  const spots = [
    path.join(home, '.local/bin/claude'),
    path.join(home, '.claude/local/claude'),
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude',
    path.join(home, '.npm-global/bin/claude'),
    path.join(home, '.bun/bin/claude'),
  ];
  claudePath = spots.find((p) => fs.existsSync(p)) || null;
  if (!claudePath) {
    const shell = process.env.SHELL && fs.existsSync(process.env.SHELL) ? process.env.SHELL : '/bin/zsh';
    try {
      const out = execFileSync(shell, ['-ilc', 'command -v claude'], { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] });
      const hit = out.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('/')).pop();
      if (hit && fs.existsSync(hit)) claudePath = hit;
    } catch {
      // not found
    }
  }
  return claudePath;
}

function runClaude(id, prompt) {
  return new Promise((resolve, reject) => {
    const args = [
      '-p',
      '--model',
      'haiku',
      '--safe-mode',
      '--tools',
      '',
      '--strict-mcp-config',
      '--no-session-persistence',
      '--disable-slash-commands',
      '--output-format',
      'json',
      '--system-prompt',
      SYSTEM,
    ];
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (k.startsWith('ELECTRON_') || k === 'NODE_OPTIONS') delete env[k];
    // Tests (never the packaged app) can swap in a fake `claude`.
    const fake = !app.isPackaged && process.env.LOCAL_NOTES_TEST_AI_CMD;
    const bin = fake || findClaude();
    if (!bin) return reject(new Error('Couldn’t find Claude Code on this Mac. Install it (claude.com/claude-code), then try again.'));
    env.PATH = [path.dirname(bin), env.PATH || '/usr/bin:/bin'].join(':');
    const child = spawn(bin, args, { cwd: workDir(), env, stdio: ['pipe', 'pipe', 'pipe'] });
    running.set(id, child);
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), TIMEOUT_MS);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', () => {
      running.delete(id);
      claudePath = null;
      reject(new Error('Couldn’t start Claude Code. Check it’s installed, then try again.'));
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const cancelled = running.get(id) === null;
      running.delete(id);
      if (cancelled) return reject(Object.assign(new Error('Cancelled'), { cancelled: true }));
      if (signal) return reject(new Error('The AI took too long to answer. Try again.'));
      if (code === 127 || /command not found|not found: claude/.test(err)) {
        return reject(new Error('Claude Code isn’t installed, or isn’t on your PATH. Install it, then try again.'));
      }
      let data = null;
      try {
        data = JSON.parse(out);
      } catch {
        // fall through
      }
      if (!data) return reject(new Error(/log ?in|auth/i.test(err + out) ? 'Claude Code isn’t logged in. Run `claude` in the terminal once to log in.' : `The AI didn’t answer (${(err || out).trim().split('\n').pop() || `exit ${code}`}).`));
      if (data.is_error) {
        const msg = String(data.result || 'The AI returned an error.');
        if (/not logged in|\/login|authenticat/i.test(msg)) return reject(new Error('Claude Code isn’t logged in. Open the terminal, run `claude` once and log in, then try again.'));
        return reject(new Error(msg.slice(0, 300)));
      }
      resolve(String(data.result ?? ''));
    });
    child.stdin.end(prompt);
  });
}

// Models sometimes wrap the whole answer in a code fence; take it off (only when it wraps everything).
function unwrap(text) {
  const m = /^\s*```[a-z]*\n([\s\S]*?)\n```\s*$/i.exec(text);
  return (m ? m[1] : text).replace(/^\n+|\s+$/g, '');
}

export function setupAi({ isAppUrl }) {
  const guard = (e) => {
    if (!isAppUrl(e.senderFrame?.url || e.sender.getURL())) throw new Error('Not allowed');
  };

  ipcMain.handle('ai:edit', async (e, id, { text, instruction, legend = [] } = {}) => {
    guard(e);
    text = String(text ?? '');
    instruction = String(instruction ?? '').trim();
    if (!text.trim()) return { ok: false, error: 'Highlight some text first.' };
    if (!instruction) return { ok: false, error: 'Say what should change.' };
    if (text.length > MAX_TEXT) return { ok: false, error: 'That’s a lot of text for a quick edit. Highlight less, or use Claude Code in the terminal.' };
    if (instruction.length > MAX_INSTRUCTION) return { ok: false, error: 'That instruction is too long for a quick edit. Use Claude Code in the terminal.' };
    const items = (Array.isArray(legend) ? legend : []).slice(0, 200).map((l) => `${l.marker} = ${String(l.what).slice(0, 120)}`);
    const prompt = [
      `<instruction>\n${instruction}\n</instruction>`,
      items.length ? `<markers>\n${items.join('\n')}\n</markers>` : '',
      `<passage>\n${text}\n</passage>`,
    ]
      .filter(Boolean)
      .join('\n\n');
    try {
      return { ok: true, text: unwrap(await runClaude(String(id), prompt)) };
    } catch (err) {
      return { ok: false, error: err.message, cancelled: !!err.cancelled };
    }
  });

  ipcMain.handle('ai:cancel', (e, id) => {
    guard(e);
    const child = running.get(String(id));
    if (child) {
      running.set(String(id), null); // mark as cancelled
      child.kill('SIGTERM');
    }
    return true;
  });
}

export function cancelAllAi() {
  for (const child of running.values()) child?.kill('SIGTERM');
  running.clear();
}
