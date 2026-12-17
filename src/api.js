// Identifies this browser tab, so the server can tell other tabs what this one changed.
// (Kept in memory, not sessionStorage, so a duplicated tab gets its own id.)
export const CLIENT_ID = crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2);

// Which vault this window works in (?v=<folder> in its address), or the one loose file it shows
// (?f=<file>). Each window can be on a different vault; every request says which.
const params = new URLSearchParams(window.location.search);
export const windowTarget = { vault: params.get('v'), file: params.get('f') };
// Stick to a vault (the address keeps it, so reloads and new tabs stay on it).
export function setWindowVault(path) {
  windowTarget.vault = path;
  windowTarget.file = null;
  const u = new URL(window.location.href);
  u.searchParams.delete('f');
  u.searchParams.set('v', path);
  history.replaceState(history.state, '', u.toString());
}
const targetHeaders = () =>
  windowTarget.file ? { 'X-File': encodeURIComponent(windowTarget.file) } : windowTarget.vault ? { 'X-Vault': encodeURIComponent(windowTarget.vault) } : {};
// For pictures (an <img> can't send headers): the same thing as a query string.
export const targetQuery = () =>
  windowTarget.file ? `?lnf=${encodeURIComponent(windowTarget.file)}` : windowTarget.vault ? `?lnv=${encodeURIComponent(windowTarget.vault)}` : '';
// A page from another vault (a pinned note) is named by its full path.
export const isElsewhere = (path) => typeof path === 'string' && path.startsWith('/');

async function req(method, url, body, { keepalive, vault } = {}) {
  const headers = { 'X-Client-Id': CLIENT_ID, ...(vault ? { 'X-Vault': encodeURIComponent(vault) } : targetHeaders()) };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    keepalive,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || res.statusText);
    err.status = res.status;
    throw err;
  }
  return data;
}
const q = (p) => encodeURIComponent(p);

export const api = {
  getVault: () => req('GET', '/api/vault'),
  saveLastPage: (route) => req('PUT', '/api/last-page', { route }),
  getPrefs: () => req('GET', '/api/prefs'),
  savePrefs: (prefs) => req('PUT', '/api/prefs', { prefs }),
  recentVaults: () => req('GET', '/api/vaults/recent'),
  forgetVault: (path) => req('DELETE', `/api/vaults/recent?path=${q(path)}`),
  openVault: (path, create = false) => req('POST', '/api/vault/open', { path, create }),
  listDir: (path) => req('GET', `/api/fs/list${path ? `?path=${q(path)}` : ''}`),
  tree: () => req('GET', '/api/tree'),
  search: (q) => req('GET', `/api/search?q=${q ? encodeURIComponent(q) : ''}`),
  changes: (since, watch = null) =>
    req('GET', `/api/changes?client=${CLIENT_ID}${since != null ? `&since=${since}` : ''}${watch ? `&watch=${q(watch)}` : ''}`),
  getPage: (path) => req('GET', `/api/page?path=${q(path)}`),
  savePage: (path, body, { keepalive = false, base = null, force = false } = {}) =>
    req('PUT', '/api/page', { path, body, base, force }, { keepalive }),
  createPage: (parent, title, linkInParent = false, folder = null) => req('POST', '/api/page', { parent, title, linkInParent, folder }),
  createFolder: (parent, name) => req('POST', '/api/folder', { parent, name }),
  setPins: (pins) => req('PUT', '/api/pins', { pins }),
  // Pin a page (by its full path) in another vault's sidebar.
  async pinIn(vault, file) {
    const { pins = [] } = await req('GET', '/api/tree', undefined, { vault });
    return req('PUT', '/api/pins', { pins: [...pins.filter((p) => p !== file), file] }, { vault });
  },
  restore: (trashed, path) => req('POST', '/api/restore', { trashed, path }),
  appendPage: (from, into, stamp) => req('POST', '/api/page/append', { from, into, stamp }),
  unappendPage: (u) => req('POST', '/api/page/unappend', u),
  renameFolder: (path, name) => req('POST', '/api/folder/rename', { path, name }),
  // keep: delete just the folder and move what's in it up a level.
  deleteFolder: (path, keep = false) => req('DELETE', `/api/folder?path=${q(path)}${keep ? '&keep=1' : ''}`),
  undissolveFolder: (path, moves) => req('POST', '/api/folder/undissolve', { path, moves }),
  renamePage: (path, title) => req('POST', '/api/page/rename', { path, title }),
  makeSecret: (path, body) => req('POST', '/api/page/secret', { path, body }),
  comments: (path) => req('GET', `/api/comments?path=${q(path)}`),
  commentOp: (path, op, data = {}) => req('POST', '/api/comments', { path, op, ...data }),
  pageHistory: (path) => req('GET', `/api/history?path=${q(path)}`),
  // (path routes a page from another vault to that vault's history.)
  historyVersion: (v, path) => req('GET', `/api/history/version?v=${q(v)}${isElsewhere(path) ? `&path=${q(path)}` : ''}`),
  snapshot: () => req('POST', '/api/history/snapshot', {}),
  deletePage: (path) => req('DELETE', `/api/page?path=${q(path)}`),
  // forPage: the page it's for; a page from another vault keeps its pictures in that vault.
  async uploadAttachment(file, forPage = null) {
    const res = await fetch('/api/attachments', {
      method: 'POST',
      headers: {
        ...targetHeaders(),
        ...(isElsewhere(forPage) ? { 'X-Page': encodeURIComponent(forPage) } : {}),
        'Content-Type': file.type || 'application/octet-stream',
        'X-Filename': encodeURIComponent(file.name || ''),
        'X-Client-Id': CLIENT_ID,
      },
      body: file,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || res.statusText);
    return data;
  },
};
