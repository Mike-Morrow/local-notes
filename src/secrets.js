// Secret notes, the page side. The text is encrypted and unlocked by the desktop app
// (electron/secrets.js); the file format is in server/secretNote.js.

import { bridge } from './bridge.js';
import { isSecretBody, secretBody, secretToken } from '../server/secretNote.js';

export { isSecretBody };

const native = typeof window !== 'undefined' ? window.localNotesNative?.secrets : null;
export const secretsAvailable = !!native;

// Markdown → the encrypted page body. Throws if it can't be encrypted (never falls back to plain text).
export async function encryptNote(markdown) {
  if (!native) throw new Error('Secret notes can only be saved in the Local Notes desktop app');
  const r = await native.encrypt(String(markdown ?? ''));
  if (!r.ok || !r.token) throw new Error(r.error || "Couldn't encrypt the note");
  return secretBody(r.token);
}

// The encrypted page body → Markdown. Asks for Touch ID unless unlocked recently.
// Resolves to null if cancelled or it failed (a message is shown for failures).
export async function decryptNote(body) {
  if (!native) {
    bridge.toast?.('Secret notes can only be opened in the Local Notes desktop app.');
    return null;
  }
  const token = secretToken(body);
  if (!token) return null;
  const r = await native.reveal(token);
  if (r.ok) return r.value;
  if (!r.cancelled) bridge.toast?.(r.error);
  return null;
}

export const isUnlocked = async () => !!native && !!(await native.status())?.unlocked;
export const lockSecrets = () => native?.lock();
