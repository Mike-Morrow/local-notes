// Vault-relative, POSIX-style path helpers.
import { targetQuery } from './api.js';
export const dirname = (p) => {
  const i = p.lastIndexOf('/');
  return i < 0 ? '' : p.slice(0, i);
};
export const basename = (p) => p.slice(p.lastIndexOf('/') + 1);
export const stripMd = (p) => p.replace(/\.md$/i, '');
export const titleOf = (p) => stripMd(basename(p));

export function normalize(p) {
  const out = [];
  for (const s of p.split('/')) {
    if (!s || s === '.') continue;
    if (s === '..') out.pop();
    else out.push(s);
  }
  // A full path (a note from another vault) stays a full path.
  return (p.startsWith('/') ? '/' : '') + out.join('/');
}
export const resolvePath = (dir, rel) => normalize(dir ? `${dir}/${rel}` : rel);

export function relativePath(fromDir, to) {
  const a = fromDir ? fromDir.split('/') : [];
  const b = to.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...Array(a.length - i).fill('..'), ...b.slice(i)].join('/');
}

export const encodeMdPath = (p) =>
  encodeURI(p).replace(/[()#?]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export const safeDecode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

export const isExternal = (src) => /^[a-z][a-z0-9+.-]*:/i.test(src);

// (Says which vault the window is on, since an <img> can't send the headers other requests do.)
export const fileUrl = (src) =>
  isExternal(src) ? src : `/vault-file/${src.split('/').map(encodeURIComponent).join('/')}${targetQuery()}`;

export const hashFor = (path) => `#/${path.split('/').map(encodeURIComponent).join('/')}`;
export const pathFromHash = () => {
  const h = window.location.hash.replace(/^#\/?/, '');
  return h ? h.split('/').map(safeDecode).join('/') : null;
};

// "Projects/Projects.md" is the page for the folder "Projects" (a page with sub-pages).
export const isFolderNote = (p) => {
  const d = dirname(p);
  return !!d && basename(d).toLowerCase() === titleOf(p).toLowerCase();
};
// Folder that holds a page's sub-pages.
export const childDir = (p) => (isFolderNote(p) ? dirname(p) : stripMd(p));

// The chain of pages from the top of the tree down to `path` (inclusive), or [].
export function findChain(nodes, path, trail = []) {
  for (const n of nodes) {
    const next = [...trail, n];
    if (n.path === path) return next;
    const hit = findChain(n.children, path, next);
    if (hit.length) return hit;
  }
  return [];
}

export function flattenPages(nodes, out = []) {
  for (const n of nodes) {
    if (n.type !== 'folder') out.push(n.secret ? { path: n.path, title: n.title, secret: true } : { path: n.path, title: n.title });
    flattenPages(n.children, out);
  }
  return out;
}

// Resolve an Obsidian link target ("Page", "Folder/Page", "Page.md") to a page path.
export function resolvePage(target, pages) {
  const clean = target.trim().replace(/\.md$/i, '').toLowerCase();
  if (!clean) return null;
  const matches = clean.includes('/')
    ? pages.filter((p) => {
        const s = stripMd(p.path).toLowerCase();
        return s === clean || s.endsWith(`/${clean}`);
      })
    : pages.filter((p) => p.title.toLowerCase() === clean);
  if (!matches.length) return null;
  return matches.sort((a, b) => a.path.length - b.path.length)[0].path;
}

export function resolveFile(target, files) {
  const t = target.trim().toLowerCase();
  const matches = t.includes('/')
    ? files.filter((f) => f.toLowerCase() === t || f.toLowerCase().endsWith(`/${t}`))
    : files.filter((f) => basename(f).toLowerCase() === t);
  return matches.sort((a, b) => a.length - b.length)[0] || null;
}

// Shortest unambiguous [[link]] target for a page, like Obsidian's default.
export function linkTarget(path, pages) {
  const name = titleOf(path).toLowerCase();
  const dupes = pages.filter((p) => p.title.toLowerCase() === name).length;
  return dupes > 1 ? stripMd(path) : titleOf(path);
}
