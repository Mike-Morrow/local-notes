// Secret notes: a page whose whole body is encrypted by the desktop app (electron/secrets.js).
// On disk the body is one readable line plus the ciphertext, so Obsidian, page history and
// Claude Code only ever see this:
//
//   🔒 Secret note (encrypted by Local Notes)
//
//   v1:<base64>
//
// The title (file name) and front matter stay readable.

export const SECRET_HEADER = '🔒 Secret note (encrypted by Local Notes)';
const RE = /^🔒 Secret note[^\n]*\n\s*(v1:[A-Za-z0-9+/]+={0,2})\s*$/;

export const isSecretBody = (body) => RE.test(String(body ?? ''));
export const secretToken = (body) => RE.exec(String(body ?? ''))?.[1] ?? null;
export const secretBody = (token) => `${SECRET_HEADER}\n\n${token}\n`;
