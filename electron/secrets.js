// Secrets in notes (desktop app).
//
// A secret is stored in the page as encrypted text: `🔒 Label::v1:<base64>`. Only the label is
// readable; the value is AES-256-GCM encrypted with a key that never leaves this Mac — it's kept
// in ~/.local-notes/secrets.key, itself encrypted by the macOS Keychain (Electron safeStorage).
// So page history, sync, Obsidian and Claude Code only ever see ciphertext.
//
// Revealing, copying or editing a secret asks macOS to confirm it's you (Touch ID, or your login
// password), then stays unlocked for a few minutes. Encrypting a new secret needs no prompt.

import { app, clipboard, ipcMain, safeStorage } from 'electron';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KEY_FILE = path.join(os.homedir(), '.local-notes', 'secrets.key');
const UNLOCK_MS = 5 * 60_000;
const CLIPBOARD_MS = 30_000;
const TOKEN_RE = /^v1:([A-Za-z0-9+/]+={0,2})$/;

let key = null;
let unlockedUntil = 0;
let authInFlight = null;

function getKey() {
  if (key) return key;
  // Automated tests use a throwaway key instead of the real Keychain (ignored when packaged).
  if (!app.isPackaged && /^[0-9a-f]{64}$/.test(process.env.LOCAL_NOTES_TEST_SECRETS_KEY || '')) {
    return (key = Buffer.from(process.env.LOCAL_NOTES_TEST_SECRETS_KEY, 'hex'));
  }
  if (!safeStorage.isEncryptionAvailable()) throw new Error('The macOS Keychain is not available');
  if (fs.existsSync(KEY_FILE)) {
    key = Buffer.from(safeStorage.decryptString(fs.readFileSync(KEY_FILE)), 'base64');
  } else {
    key = crypto.randomBytes(32);
    fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
    fs.writeFileSync(KEY_FILE, safeStorage.encryptString(key.toString('base64')), { mode: 0o600 });
  }
  if (key.length !== 32) throw new Error('The secrets key is damaged');
  return key;
}

function encrypt(value) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const ct = Buffer.concat([c.update(String(value), 'utf8'), c.final()]);
  return `v1:${Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64')}`;
}

function decrypt(token) {
  const m = TOKEN_RE.exec(String(token || ''));
  if (!m) throw new Error('Not a secret');
  const raw = Buffer.from(m[1], 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', getKey(), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  try {
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  } catch {
    throw new Error("This secret can't be unlocked on this Mac (it was made with a different key)");
  }
}

const helperPath = () =>
  app.isPackaged
    ? path.join(process.resourcesPath, 'auth-helper')
    : process.env.LOCAL_NOTES_TEST_AUTH_HELPER || path.join(__dirname, 'native', 'auth-helper'); // tests only; ignored when packaged

// Touch ID or the login password, via a tiny helper (Electron's own prompt is Touch ID only).
function confirmUser(reason) {
  if (Date.now() < unlockedUntil) return Promise.resolve();
  if (authInFlight) return authInFlight;
  authInFlight = new Promise((resolve, reject) => {
    execFile(helperPath(), [reason], { timeout: 120_000 }, (err) => {
      if (!err) {
        unlockedUntil = Date.now() + UNLOCK_MS;
        resolve();
      } else if (err.code === 2) reject(new Error('Touch ID and password confirmation are not available on this Mac'));
      else if (err.code === 'ENOENT') reject(new Error('The unlock helper is missing from this build'));
      else reject(Object.assign(new Error('Not unlocked'), { cancelled: true }));
    });
  }).finally(() => {
    authInFlight = null;
  });
  return authInFlight;
}

export function setupSecrets({ isAppUrl }) {
  const guard = (e) => {
    if (!isAppUrl(e.senderFrame?.url || e.sender.getURL())) throw new Error('Not allowed');
  };
  const wrap = (fn) => async (e, ...args) => {
    guard(e);
    try {
      return { ok: true, ...(await fn(...args)) };
    } catch (err) {
      return { ok: false, error: err.message, cancelled: !!err.cancelled };
    }
  };

  ipcMain.handle('secret:encrypt', wrap(async (value) => ({ token: encrypt(value) })));
  ipcMain.handle(
    'secret:reveal',
    wrap(async (token) => {
      await confirmUser('show a secret');
      return { value: decrypt(token) };
    }),
  );
  ipcMain.handle(
    'secret:copy',
    wrap(async (token) => {
      await confirmUser('copy a secret');
      const value = decrypt(token);
      clipboard.writeText(value);
      // Clear it again soon, unless something else has been copied since.
      setTimeout(() => {
        if (clipboard.readText() === value) clipboard.clear();
      }, CLIPBOARD_MS);
      return {};
    }),
  );
  ipcMain.handle('secret:lock', wrap(async () => {
    unlockedUntil = 0;
    return {};
  }));
  ipcMain.handle('secret:status', wrap(async () => ({ unlocked: Date.now() < unlockedUntil })));
}
