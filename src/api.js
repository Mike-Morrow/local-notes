async function req(method, url, body, { keepalive } = {}) {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
    keepalive,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}
const q = (p) => encodeURIComponent(p);

export const api = {
  getVault: () => req('GET', '/api/vault'),
  recentVaults: () => req('GET', '/api/vaults/recent'),
  openVault: (path, create = false) => req('POST', '/api/vault/open', { path, create }),
  listDir: (path) => req('GET', `/api/fs/list${path ? `?path=${q(path)}` : ''}`),
  tree: () => req('GET', '/api/tree'),
  changes: (since) => req('GET', `/api/changes${since != null ? `?since=${since}` : ''}`),
  getPage: (path) => req('GET', `/api/page?path=${q(path)}`),
  savePage: (path, body, keepalive = false) => req('PUT', '/api/page', { path, body }, { keepalive }),
  createPage: (parent, title, linkInParent = false, folder = null) => req('POST', '/api/page', { parent, title, linkInParent, folder }),
  createFolder: (parent, name) => req('POST', '/api/folder', { parent, name }),
  renameFolder: (path, name) => req('POST', '/api/folder/rename', { path, name }),
  deleteFolder: (path) => req('DELETE', `/api/folder?path=${q(path)}`),
  renamePage: (path, title) => req('POST', '/api/page/rename', { path, title }),
  deletePage: (path) => req('DELETE', `/api/page?path=${q(path)}`),
  async uploadAttachment(file) {
    const res = await fetch('/api/attachments', {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name || '') },
      body: file,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || res.statusText);
    return data;
  },
};
