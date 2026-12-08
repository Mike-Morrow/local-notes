// Secrets in notes — the page side. Values are encrypted and unlocked by the desktop app
// (electron/secrets.js); in a page a secret is written `🔒 Label::v1:<ciphertext>`.

import { bridge } from './bridge.js';

const native = typeof window !== 'undefined' ? window.localNotesNative?.secrets : null;
export const secretsAvailable = !!native;

export const SECRET_RE = /^🔒 ?([^`\n]*?)::(v1:[A-Za-z0-9+/]+={0,2})$/;
export const cleanLabel = (s) => String(s || '').replace(/[`\n\r]/g, ' ').replace(/::/g, ':').trim() || 'Secret';
export const secretMarkdown = (label, token) => `\`🔒 ${cleanLabel(label)}::${token}\``;

const say = (msg) => bridge.toast?.(msg);

async function call(fn, ...args) {
  if (!native) {
    say('Secrets can only be unlocked in the Local Notes desktop app.');
    return null;
  }
  const r = await native[fn](...args);
  if (r.ok) return r;
  if (!r.cancelled) say(r.error);
  return null;
}

export const encryptSecret = async (value) => (await call('encrypt', value))?.token ?? null;
export const revealSecret = async (token) => (await call('reveal', token))?.value ?? null;
export async function copySecret(token) {
  const r = await call('copy', token);
  if (r) say('Copied. The clipboard clears in 30 seconds.');
  return !!r;
}
