// Identifies this browser tab, so the server can tell other tabs what this one changed.
// (Kept in memory, not sessionStorage, so a duplicated tab gets its own id.)
export const CLIENT_ID = crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2);

async function req(method, url, body, { keepalive } = {}) {
  const headers = { 'X-Client-Id': CLIENT_ID };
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
  getPrefs: () => req('GET', '/api/prefs'),
  savePrefs: (prefs) => req('PUT', '/api/prefs', { prefs }),
  recentVaults: () => req('GET', '/api/vaults/recent'),
  forgetVault: (path) => req('DELETE', `/api/vaults/recent?path=${q(path)}`),
  openVault: (path, create = false) => req('POST', '/api/vault/open', { path, create }),
  listDir: (path) => req('GET', `/api/fs/list${path ? `?path=${q(path)}` : ''}`),
  tree: () => req('GET', '/api/tree'),
  search: (q) => req('GET', `/api/search?q=${q ? encodeURIComponent(q) : ''}`),
  changes: (since) => req('GET', `/api/changes?client=${CLIENT_ID}${since != null ? `&since=${since}` : ''}`),
  getPage: (path) => req('GET', `/api/page?path=${q(path)}`),
  savePage: (path, body, { keepalive = false, base = null, force = false } = {}) =>
    req('PUT', '/api/page', { path, body, base, force }, { keepalive }),
  createPage: (parent, title, linkInParent = false, folder = null) => req('POST', '/api/page', { parent, title, linkInParent, folder }),
  createFolder: (parent, name) => req('POST', '/api/folder', { parent, name }),
  setPins: (pins) => req('PUT', '/api/pins', { pins }),
  restore: (trashed, path) => req('POST', '/api/restore', { trashed, path }),
  appendPage: (from, into, stamp) => req('POST', '/api/page/append', { from, into, stamp }),
  unappendPage: (u) => req('POST', '/api/page/unappend', u),
  renameFolder: (path, name) => req('POST', '/api/folder/rename', { path, name }),
  deleteFolder: (path) => req('DELETE', `/api/folder?path=${q(path)}`),
  renamePage: (path, title) => req('POST', '/api/page/rename', { path, title }),
  makeSecret: (path, body) => req('POST', '/api/page/secret', { path, body }),
  comments: (path) => req('GET', `/api/comments?path=${q(path)}`),
  commentOp: (path, op, data = {}) => req('POST', '/api/comments', { path, op, ...data }),
  pageHistory: (path) => req('GET', `/api/history?path=${q(path)}`),
  historyVersion: (v) => req('GET', `/api/history/version?v=${q(v)}`),
  snapshot: () => req('POST', '/api/history/snapshot', {}),
  deletePage: (path) => req('DELETE', `/api/page?path=${q(path)}`),
  async uploadAttachment(file) {
    const res = await fetch('/api/attachments', {
      method: 'POST',
      headers: {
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
