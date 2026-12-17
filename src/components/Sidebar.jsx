// Sidebar tree that mirrors the vault on disk:
//   📁 folders — click to expand/collapse; hover for "new page here", ⋯ for subfolder/rename/delete
//   📄 pages   — click to open; ⋯ for "add sub-page" / delete
// Rows are real links: ⌘-click / middle-click / ⇧-click open them in a new tab or window (a folder
// opens as a page listing its contents). Right-click a row for its options. A clicked row is
// "selected": ⌫ / Delete moves it to the trash (undoable), ↑/↓ move the selection.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { folderHash, isPlainClick, openInNewTab, openInNewWindow, pageHash } from '../nav.js';
import { api } from '../api.js';
import { findChain } from '../paths.js';

const STORAGE_KEY = 'local-notes:expanded';

function loadExpanded() {
  try {
    return new Set(JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'));
  } catch {
    return new Set();
  }
}

// How the Pages list is ordered. Folders stay above pages, and a folder's own page stays first.
const SORT_KEY = 'local-notes:sort';
const SORTS = [
  ['recent', 'Last edited'],
  ['created', 'Date created'],
  ['name', 'Name (A–Z)'],
];
const byName = (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' });
const COMPARE = {
  recent: (a, b) => (b.m || 0) - (a.m || 0) || byName(a, b),
  created: (a, b) => (a.t || 0) - (b.t || 0) || byName(a, b),
  name: byName,
};
function sortTree(list, mode) {
  const cmp = COMPARE[mode] || COMPARE.recent;
  return [...list]
    .map((n) => (n.children?.length ? { ...n, children: sortTree(n.children, mode) } : n))
    .sort((a, b) => (a.type === 'folder' ? 0 : 1) - (b.type === 'folder' ? 0 : 1) || (b.own ? 1 : 0) - (a.own ? 1 : 0) || cmp(a, b));
}

const Icon = {
  sort: (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m3 16 4 4 4-4" />
      <path d="M7 20V4" />
      <path d="M11 4h10M11 8h7M11 12h4" />
    </svg>
  ),
  lock: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  ),
  page: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5M9 13h6M9 17h4" />
    </svg>
  ),
  folder: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  ),
  folderOpen: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 17V7a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v1" />
      <path d="M3 17l2.2-6.1A2 2 0 0 1 7.1 9.5H21l-2.6 7.8a2 2 0 0 1-1.9 1.4H5a2 2 0 0 1-2-1.7z" />
    </svg>
  ),
  newPage: (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5M12 11v6M9 14h6" />
    </svg>
  ),
  newFolder: (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <path d="M12 10v6M9 13h6" />
    </svg>
  ),
  plus: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  ),
  folderPlain: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  ),
  trash: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    </svg>
  ),
  pin: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 17v5M9 10.76V6h6v4.76l2.5 2.5V15h-11v-1.74z" />
      <path d="M8 3h8" />
    </svg>
  ),
  unpin: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 17v5M15 9.34V6h1a2 2 0 0 0 0-4H7.89M2 2l20 20M9 9v1.76l-2.5 2.5V15h11" />
    </svg>
  ),
  chevron: (
    <svg viewBox="0 0 16 16" width="12" height="12">
      <path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
};

function RenameInput({ initial, onDone }) {
  const [v, setV] = useState(initial);
  const ref = useRef(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (value) => {
    if (done.current) return;
    done.current = true;
    onDone(value);
  };
  return (
    <input
      ref={ref}
      className="tree-rename"
      value={v}
      onChange={(e) => setV(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onBlur={() => finish(v)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(v);
        if (e.key === 'Escape') finish(null);
      }}
    />
  );
}

export default function Sidebar({
  vault,
  nodes,
  currentPath,
  onOpen,
  onCreatePage, // (folderPath | null)
  onCreateFolder, // (parentFolder | null) => Promise<newPath | null>
  onRenameFolder, // (path, name)
  onDeleteFolder, // (path)
  onAddSubpage, // (pagePath)
  onDeletePage, // (pagePath)
  onAppendPage, // (fromPath, intoPath) — page dragged onto another page
  onSwitchVault,
  onSearch,
  secretNotes, // { onNew, onMakeSecret, onMakeRegular } (null when unavailable)
  notice, // { label, title, onClick } — something needing the user's attention (e.g. the email inbox)
  pins = [], // pinned page paths, in order ("/full/path.md" for a note from another vault)
  elsewhere = {}, // pinned notes from other vaults: { [fullPath]: { title, vault, vaultPath, secret } }
  onSetPins, // (newOrder)
  onPinElsewhere, // (pagePath, title) — pin it in another vault too
  onOpenInItsVault, // (fullPath) — open a pinned note from another vault in a window on its vault
  onOpenVault, // (path) — switch to another vault
}) {
  const [expanded, setExpanded] = useState(loadExpanded);
  const [menu, setMenu] = useState(null); // right-click menu: { path, kind, x, y }
  const [sort, setSort] = useState(() => {
    const v = localStorage.getItem(SORT_KEY);
    return COMPARE[v] ? v : 'recent';
  });
  const chooseSort = (v) => {
    setSort(v);
    try {
      localStorage.setItem(SORT_KEY, v);
    } catch {}
  };
  const sortedNodes = useMemo(() => sortTree(nodes, sort), [nodes, sort]);
  const secretByPath = useMemo(() => {
    const out = new Set();
    const walk = (list) => list.forEach((n) => (n.secret && out.add(n.path), n.children && walk(n.children)));
    walk(nodes);
    for (const [p, info] of Object.entries(elsewhere)) if (info.secret) out.add(p);
    return out;
  }, [nodes, elsewhere]);
  // Quick vault switcher (click the vault name).
  const [switcher, setSwitcher] = useState(null); // null = closed, else the recent vaults
  const switcherRef = useRef(null);
  const openSwitcher = async () => {
    if (switcher) return setSwitcher(null);
    setSwitcher([]);
    try {
      setSwitcher((await api.recentVaults()).recent);
    } catch {
      setSwitcher([]);
    }
  };
  useEffect(() => {
    if (!switcher) return;
    const onDown = (e) => !switcherRef.current?.contains(e.target) && setSwitcher(null);
    const onKey = (e) => e.key === 'Escape' && setSwitcher(null);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [switcher]);
  // Collapsible "Pinned" / "Pages" lists — e.g. to hide your note titles while screen sharing.
  const [hidden, setHidden] = useState(() => {
    try {
      return { pinned: false, pages: false, ...JSON.parse(localStorage.getItem('local-notes:hidden-lists') || '{}') };
    } catch {
      return { pinned: false, pages: false };
    }
  });
  const saveHidden = (next) => {
    setHidden(next);
    try {
      localStorage.setItem('local-notes:hidden-lists', JSON.stringify(next));
    } catch {}
  };
  const toggleList = (key) => saveHidden({ ...hidden, [key]: !hidden[key] });
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  // ⌥⌘\ / View → Hide Page List: hide both lists, or show them if they're already hidden.
  useEffect(() => {
    const onEvent = (e) => {
      if (e.detail?.action !== 'toggle-lists') return;
      const h = hiddenRef.current;
      const hideAll = !(h.pinned && h.pages);
      saveHidden({ pinned: hideAll, pages: hideAll });
    };
    window.addEventListener('ln-sidebar', onEvent);
    return () => window.removeEventListener('ln-sidebar', onEvent);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const menuEl = useRef(null);
  const focusAfter = useRef(null); // row to select once the tree reloads
  const [renaming, setRenaming] = useState(null); // folder path being renamed

  const save = (set) => {
    setExpanded(set);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify([...set]));
    } catch {}
  };
  const expand = (...paths) => {
    const next = new Set(expanded);
    paths.forEach((p) => p && next.add(p));
    save(next);
  };
  const toggle = (p) => {
    const next = new Set(expanded);
    next.has(p) ? next.delete(p) : next.add(p);
    save(next);
  };

  // Always reveal the open page in the tree.
  useEffect(() => {
    if (!currentPath) return;
    const target = currentPath.endsWith('/') ? currentPath.slice(0, -1) : currentPath;
    const chain = findChain(nodes, target).slice(0, -1);
    if (chain.some((n) => !expanded.has(n.path))) expand(...chain.map((n) => n.path));
  }, [currentPath, nodes]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e) => e.key === 'Escape' && close();
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    document.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
      document.removeEventListener('scroll', close, true);
    };
  }, [menu]);

  // Keep the right-click menu on screen.
  useLayoutEffect(() => {
    const el = menuEl.current;
    if (!el || !menu) return;
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.max(8, Math.min(menu.x, window.innerWidth - r.width - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - r.height - 8))}px`;
  }, [menu]);

  // After a delete, select the row that took its place.
  useEffect(() => {
    if (!focusAfter.current) return;
    const el = document.querySelector(`.sidebar .tree-link[data-path="${CSS.escape(focusAfter.current)}"]`);
    focusAfter.current = null;
    el?.focus();
  }, [nodes, pins]);

  const openMenu = (e, path, kind) => {
    e.preventDefault();
    e.currentTarget.querySelector('.tree-link')?.focus();
    setMenu({ path, kind, x: e.clientX, y: e.clientY });
  };

  // Keyboard on a selected row.
  const onRowKey = (e, path, kind) => {
    const links = () => [...document.querySelectorAll('.sidebar .tree-link[data-path]')];
    if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      if (isOther(path)) return unpin(path); // a note from another vault: just take the pin away
      const all = links();
      const i = all.indexOf(e.currentTarget);
      const next = all.slice(i + 1).find((l) => !l.dataset.path.startsWith(`${path}/`) && l.dataset.path !== path) || all[i - 1];
      focusAfter.current = next?.dataset.path || null;
      if (kind === 'folder') onDeleteFolder(path);
      else onDeletePage(path);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const all = links();
      all[all.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
    } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      setMenu({ path, kind, x: r.left + 24, y: r.bottom });
    }
  };

  const newFolder = async (parent) => {
    const p = await onCreateFolder(parent);
    if (!p) return;
    if (hiddenRef.current.pages) saveHidden({ ...hiddenRef.current, pages: false }); // its name is typed in the list
    expand(parent, p);
    setRenaming(p);
  };
  // "File → New Folder" in the desktop app.
  const newFolderRef = useRef(null);
  newFolderRef.current = newFolder;
  useEffect(() => {
    const onEvent = (e) => e.detail?.action === 'new-folder' && newFolderRef.current(e.detail.parent || null);
    window.addEventListener('ln-sidebar', onEvent);
    return () => window.removeEventListener('ln-sidebar', onEvent);
  }, []);

  const newPage = (folder) => {
    if (folder) expand(folder);
    onCreatePage(folder);
  };

  // ---- pinned pages ----
  const titleByPath = new Map();
  (function walk(list) {
    for (const n of list) {
      if (n.type !== 'folder') titleByPath.set(n.path, n.title);
      walk(n.children || []);
    }
  })(nodes);
  for (const [p, info] of Object.entries(elsewhere)) titleByPath.set(p, info.title);
  const isOther = (p) => p.startsWith('/'); // lives in another vault
  const pinned = pins.filter((p) => titleByPath.has(p));
  const isPinned = (p) => pinned.includes(p);
  const pin = (p) => onSetPins([...pinned.filter((x) => x !== p), p]);
  const unpin = (p) => onSetPins(pinned.filter((x) => x !== p));
  const [dragPin, setDragPin] = useState(null); // { from, to } while reordering
  const PIN_MIME = 'application/x-local-notes-pin';
  const dropIndexFor = (e, i) => {
    const r = e.currentTarget.getBoundingClientRect();
    return e.clientY < r.top + r.height / 2 ? i : i + 1;
  };
  const movePin = (from, to) => {
    if (to === from || to === from + 1) return;
    const next = [...pinned];
    const [m] = next.splice(from, 1);
    next.splice(to > from ? to - 1 : to, 0, m);
    onSetPins(next);
  };

  // ---- drag a page onto another page: its text is added to the bottom of that page ----
  const PAGE_MIME = 'application/x-local-notes-page';
  const [dragPage, setDragPage] = useState(null); // { from, title } while dragging a page
  const [dropOn, setDropOn] = useState(null); // page path under the pointer
  const openTimer = useRef(null);
  const canDrop = (path) => !!dragPage && !!onAppendPage && path !== dragPage.from && !secretByPath.has(path) && !isOther(path);
  const startPageDrag = (e, path, title) => {
    e.dataTransfer.setData(PAGE_MIME, path);
    e.dataTransfer.effectAllowed = 'move';
    // A small card that follows the pointer, so it reads as "carrying this page".
    const ghost = document.createElement('div');
    ghost.className = 'page-drag-ghost';
    const t = document.createElement('div');
    t.className = 'page-drag-title';
    t.textContent = title;
    const sub = document.createElement('div');
    sub.className = 'page-drag-sub';
    sub.textContent = 'Drop on a page to add it to the bottom';
    ghost.append(t, sub);
    document.body.appendChild(ghost);
    e.dataTransfer.setDragImage(ghost, 14, 16);
    setTimeout(() => ghost.remove(), 0);
    setDragPage({ from: path, title });
  };
  const endPageDrag = () => {
    clearTimeout(openTimer.current?.id);
    openTimer.current = null;
    setDragPage(null);
    setDropOn(null);
  };
  // Handlers that make a page row a drop target. `fallback` handles other drags (pin reordering).
  const dropTarget = (path, fallback = {}) => ({
    onDragOver: (e) => {
      if (!dragPage) return fallback.onDragOver?.(e);
      if (!canDrop(path)) {
        if (dropOn === path) setDropOn(null);
        return;
      }
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (dropOn !== path) setDropOn(path);
    },
    onDragLeave: (e) => {
      if (dragPage && !e.currentTarget.contains(e.relatedTarget)) setDropOn((d) => (d === path ? null : d));
    },
    onDrop: (e) => {
      if (!dragPage) return fallback.onDrop?.(e);
      if (!canDrop(path)) return;
      e.preventDefault();
      const from = dragPage.from;
      endPageDrag();
      onAppendPage(from, path);
    },
  });
  // While dragging a page, hovering a closed folder opens it so its pages can be reached.
  const folderDragOver = (path, open) => (e) => {
    if (!dragPage || open) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'none';
    if (openTimer.current?.path === path) return;
    clearTimeout(openTimer.current?.id);
    openTimer.current = { path, id: setTimeout(() => expand(path), 600) };
  };

  const menuItems = (m) => {
    if (!m) return [];
    if (m.kind === 'sort') return SORTS.map(([v, label]) => [label, () => chooseSort(v), false, v === sort ? '✓' : '']);
    if (m.kind === 'folder')
      return [
        ['Open in new tab', () => openInNewTab(folderHash(m.path))],
        ['Open in new window', () => openInNewWindow(folderHash(m.path))],
        ['-'],
        ['New page', () => newPage(m.path)],
        ...(secretNotes?.onNew ? [['New secret note', () => secretNotes.onNew(m.path)]] : []),
        ['New folder', () => newFolder(m.path)],
        ['Rename', () => setRenaming(m.path)],
        ['-'],
        ['Delete folder', () => onDeleteFolder(m.path), true, '⌫'],
      ];
    if (isOther(m.path))
      return [
        ['Unpin', () => unpin(m.path)],
        ['-'],
        ['Open in new tab', () => openInNewTab(pageHash(m.path))],
        ['Open in new window', () => openInNewWindow(pageHash(m.path))],
        ...(elsewhere[m.path]?.vaultPath ? [[`Open in “${elsewhere[m.path].vault}”`, () => onOpenInItsVault?.(m.path)]] : []),
        ...(onPinElsewhere ? [['Pin to another vault…', () => onPinElsewhere(m.path, titleByPath.get(m.path))]] : []),
      ];
    return [
      isPinned(m.path) ? ['Unpin', () => unpin(m.path)] : ['Pin to top', () => pin(m.path)],
      ...(onPinElsewhere ? [['Pin to another vault…', () => onPinElsewhere(m.path, titleByPath.get(m.path))]] : []),
      ['-'],
      ['Open in new tab', () => openInNewTab(pageHash(m.path))],
      ['Open in new window', () => openInNewWindow(pageHash(m.path))],
      ...(m.kind === 'page' ? [['-'], ['Add sub-page', () => onAddSubpage(m.path)]] : []),
      ...(secretNotes?.onMakeSecret
        ? [
            ['-'],
            secretByPath.has(m.path)
              ? ['Make regular page', () => secretNotes.onMakeRegular(m.path)]
              : ['Make secret note', () => secretNotes.onMakeSecret(m.path)],
          ]
        : []),
      ['-'],
      ['Delete page', () => onDeletePage(m.path), true, '⌫'],
    ];
  };

  const SectionHeader = ({ id, label, children }) => (
    <div className="sidebar-label">
      <button
        className={`section-toggle${hidden[id] ? ' collapsed' : ''}`}
        onClick={() => toggleList(id)}
        aria-expanded={!hidden[id]}
        title={`${hidden[id] ? 'Show' : 'Hide'} ${label.toLowerCase()} (${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌥⌘\\' : 'Ctrl+Alt+\\'} for both)`}
      >
        <svg viewBox="0 0 16 16" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="m4 6 4 4 4-4" />
        </svg>
        <span>{label}</span>
        {hidden[id] && <span className="section-hidden">hidden</span>}
      </button>
      {children}
    </div>
  );

  const renderNode = (node, depth) => {
    const pad = { paddingLeft: 6 + depth * 14 };
    if (node.type === 'folder') {
      const open = expanded.has(node.path);
      return (
        <div key={node.path}>
          <div
            className={`tree-row is-folder${currentPath === `${node.path}/` ? ' active' : ''}${menu?.path === node.path ? ' menu-open' : ''}`}
            style={pad}
            onContextMenu={(e) => openMenu(e, node.path, 'folder')}
            onDragOver={folderDragOver(node.path, open)}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget) && openTimer.current?.path === node.path) {
                clearTimeout(openTimer.current.id);
                openTimer.current = null;
              }
            }}
          >
            {renaming === node.path ? (
              <span className="tree-link">
                <span className={`tree-chevron${open ? ' open' : ''}`}>{Icon.chevron}</span>
                <span className="tree-icon">{open ? Icon.folderOpen : Icon.folder}</span>
                <RenameInput
                  initial={node.title}
                  onDone={(v) => {
                    setRenaming(null);
                    if (v != null && v.trim() && v.trim() !== node.title) onRenameFolder(node.path, v.trim());
                  }}
                />
              </span>
            ) : (
              <a
                className="tree-link"
                href={folderHash(node.path)}
                data-path={node.path}
                title={node.path}
                draggable={false}
                onKeyDown={(e) => onRowKey(e, node.path, 'folder')}
                onClick={(e) => {
                  if (!isPlainClick(e)) return; // browser opens it in a new tab/window
                  e.preventDefault();
                  e.currentTarget.focus();
                  toggle(node.path);
                }}
              >
                <span className={`tree-chevron${open ? ' open' : ''}`}>{Icon.chevron}</span>
                <span className="tree-icon">{open ? Icon.folderOpen : Icon.folder}</span>
                <span className="tree-title">{node.title}</span>
              </a>
            )}
            <span className="tree-actions">
              <button
                title="New page in this folder"
                onClick={(e) => {
                  e.stopPropagation();
                  newPage(node.path);
                }}
              >
                +
              </button>
            </span>
          </div>
          {open && (
            <>
              {node.children.map((c) => renderNode(c, depth + 1))}
              {!node.children.length && (
                <div className="tree-empty" style={{ paddingLeft: 6 + (depth + 1) * 14 + 22 }}>
                  Empty folder
                </div>
              )}
            </>
          )}
        </div>
      );
    }
    return (
      <div key={node.path}>
        <div
          className={`tree-row is-page${node.path === currentPath ? ' active' : ''}${menu?.path === node.path && menu.kind === 'page' ? ' menu-open' : ''}${
            dragPage?.from === node.path ? ' dragging' : ''
          }${dropOn === node.path ? ' drop-into' : ''}`}
          style={pad}
          onContextMenu={(e) => openMenu(e, node.path, 'page')}
          draggable={!!onAppendPage && !node.own && !node.secret}
          onDragStart={(e) => startPageDrag(e, node.path, node.title)}
          onDragEnd={endPageDrag}
          {...dropTarget(node.path)}
        >
          <a
            className="tree-link"
            href={pageHash(node.path)}
            data-path={node.path}
            title={node.path}
            draggable={false}
            onKeyDown={(e) => onRowKey(e, node.path, 'page')}
            onClick={(e) => {
              if (!isPlainClick(e)) return; // browser opens it in a new tab/window
              e.preventDefault();
              e.currentTarget.focus();
              onOpen(node.path);
            }}
          >
            <span className="tree-chevron spacer" />
            <span className="tree-icon">{Icon.page}</span>
            <span className="tree-title">{node.title}</span>
            {node.secret && (
              <span className="tree-lock" title="Secret note" aria-label="Secret note">
                {Icon.lock}
              </span>
            )}
          </a>
          {dropOn === node.path && <span className="tree-drop-hint">Add to bottom</span>}
        </div>
      </div>
    );
  };

  return (
    <aside className="sidebar">
      <div className="vault-switcher" ref={switcherRef}>
        <button
          className={`vault-switch${switcher ? ' open' : ''}`}
          onClick={openSwitcher}
          title={`${vault.path}\nClick to switch vaults`}
          aria-expanded={!!switcher}
        >
          <span className="vault-badge">{(vault.name[0] || 'V').toUpperCase()}</span>
          <span className="vault-name">{vault.name}</span>
          <svg viewBox="0 0 16 16" width="12" height="12" className="vault-caret">
            <path d="M5 6l3-3 3 3M5 10l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        {switcher && (
          <div className="vault-menu" role="menu">
            <div className="vault-menu-label">Vaults</div>
            {switcher.map((v) => {
              const current = v.path === vault.path;
              return (
                <div key={v.path} className={`vault-item${current ? ' current' : ''}`} role="menuitem">
                  <button
                    className="vault-item-main"
                    title={v.path}
                    onClick={() => {
                      setSwitcher(null);
                      if (!current) onOpenVault(v.path);
                    }}
                  >
                    <span className="vault-badge small">{(v.name[0] || 'V').toUpperCase()}</span>
                    <span className="vault-item-text">
                      <span className="vault-item-name">{v.name}</span>
                      <span className="vault-item-path">{v.path.replace(/^\/Users\/[^/]+/, '~')}</span>
                    </span>
                    {current && (
                      <svg className="vault-check" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="m3.5 8.5 3 3 6-7" />
                      </svg>
                    )}
                  </button>
                  {!current && (
                    <button
                      className="vault-forget"
                      title="Remove from this list (the folder isn't touched)"
                      onClick={async () => {
                        await api.forgetVault(v.path).catch(() => {});
                        setSwitcher((list) => (list || []).filter((x) => x.path !== v.path));
                      }}
                    >
                      ×
                    </button>
                  )}
                </div>
              );
            })}
            {switcher.length === 0 && <div className="vault-menu-empty">Loading…</div>}
            <div className="tree-menu-sep" />
            <button
              className="vault-menu-action"
              onClick={() => {
                setSwitcher(null);
                onSwitchVault();
              }}
            >
              Open or create a vault…
            </button>
          </div>
        )}
      </div>
      <button className="sidebar-search" onClick={onSearch} title="Search page names, properties and text">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <span>Search</span>
        <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘P' : 'Ctrl+P'}</kbd>
      </button>
      {notice && (
        <button className="sidebar-search sidebar-notice" onClick={notice.onClick} title={notice.title}>
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
            <path d="M12 9v4M12 17h.01" />
          </svg>
          <span>{notice.label}</span>
        </button>
      )}
      <div className="sidebar-section">
        {pinned.length > 0 && (
          <div className="pinned">
            <SectionHeader id="pinned" label="Pinned" />
            {!hidden.pinned && (
            <div className="tree" onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setDragPin((d) => d && { ...d, to: null })}>
              {pinned.map((p, i) => (
                <div
                  key={p}
                  className={`tree-row is-page pinned-row${isOther(p) ? ' elsewhere' : ''}${p === currentPath ? ' active' : ''}${dragPin?.from === i ? ' dragging' : ''}${
                    dragPin && dragPin.to === i && dragPin.to !== dragPin.from && dragPin.to !== dragPin.from + 1 ? ' drop-before' : ''
                  }${dragPin && i === pinned.length - 1 && dragPin.to === pinned.length && dragPin.from !== i ? ' drop-after' : ''}${
                    dropOn === p ? ' drop-into' : ''
                  }`}
                  style={{ paddingLeft: 6 }}
                  draggable
                  title={
                    isOther(p)
                      ? `Lives ${elsewhere[p]?.vault ? `in the “${elsewhere[p].vault}” vault` : 'outside your vaults'}. Edits save to the original.\n${p}`
                      : 'Drag to reorder'
                  }
                  onDragStart={(e) => {
                    e.dataTransfer.setData(PIN_MIME, String(i));
                    e.dataTransfer.effectAllowed = 'move';
                    setDragPin({ from: i, to: null });
                  }}
                  {...dropTarget(p, {
                    onDragOver: (e) => {
                      if (!dragPin) return;
                      e.preventDefault();
                      const to = dropIndexFor(e, i);
                      if (to !== dragPin.to) setDragPin({ ...dragPin, to });
                    },
                    onDrop: (e) => {
                      if (!dragPin) return;
                      e.preventDefault();
                      movePin(dragPin.from, dropIndexFor(e, i));
                      setDragPin(null);
                    },
                  })}
                  onDragEnd={() => setDragPin(null)}
                  onContextMenu={(e) => openMenu(e, p, 'pin')}
                >
                  <a
                    className="tree-link"
                    href={pageHash(p)}
                    data-pin={p}
                    draggable={false}
                    onKeyDown={(e) => onRowKey(e, p, 'pin')}
                    onClick={(e) => {
                      if (!isPlainClick(e)) return;
                      e.preventDefault();
                      e.currentTarget.focus();
                      onOpen(p);
                    }}
                  >
                    <span className="tree-icon pin-icon">{Icon.pin}</span>
                    <span className="tree-title">{titleByPath.get(p)}</span>
                    {isOther(p) && (
                      <span className="tree-elsewhere" aria-label={`In ${elsewhere[p]?.vault || 'another folder'}`}>
                        <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M7 17 17 7" />
                          <path d="M8 7h9v9" />
                        </svg>
                        {elsewhere[p]?.vault || 'file'}
                      </span>
                    )}
                    {secretByPath.has(p) && (
                      <span className="tree-lock" title="Secret note" aria-label="Secret note">
                        {Icon.lock}
                      </span>
                    )}
                  </a>
                  {dropOn === p && <span className="tree-drop-hint">Add to bottom</span>}
                  <span className="tree-actions">
                    <button
                      title="Unpin"
                      onClick={(e) => {
                        e.stopPropagation();
                        unpin(p);
                      }}
                    >
                      {Icon.unpin}
                    </button>
                  </span>
                </div>
              ))}
            </div>
            )}
          </div>
        )}
        <SectionHeader id="pages" label="Pages">
          <span className="sidebar-label-actions">
            <button
              title={`Sort pages: ${SORTS.find(([v]) => v === sort)[1]}`}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setMenu({ kind: 'sort', x: r.left, y: r.bottom + 4 });
              }}
            >
              {Icon.sort}
            </button>
            <button title="New page" onClick={() => newPage(null)}>
              {Icon.plus}
            </button>
            <button title="New folder" onClick={() => newFolder(null)}>
              {Icon.folderPlain}
            </button>
          </span>
        </SectionHeader>
        {!hidden.pages && (
          <div className="tree">
            {sortedNodes.map((n) => renderNode(n, 0))}
            {!nodes.length && <div className="tree-empty">No pages yet</div>}
          </div>
        )}
      </div>
      {menu && (
        <div
          className="tree-menu context-menu"
          ref={menuEl}
          style={{ left: menu.x, top: menu.y }}
          role="menu"
          onMouseDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          {menuItems(menu).map(([label, fn, danger, hint], i) =>
            label === '-' ? (
              <div key={`sep${i}`} className="tree-menu-sep" />
            ) : (
              <button
                key={label}
                role="menuitem"
                className={danger ? 'danger' : ''}
                onClick={() => {
                  setMenu(null);
                  fn();
                }}
              >
                <span>{label}</span>
                {hint && <kbd>{hint}</kbd>}
              </button>
            ),
          )}
        </div>
      )}
      <div className="sidebar-new">
        <button className="new-page" onClick={() => newPage(null)}>
          {Icon.plus} New page
        </button>
        <button className="new-page" onClick={() => newFolder(null)}>
          {Icon.folderPlain} New folder
        </button>
        {secretNotes?.onNew && (
          <button className="new-page" onClick={() => secretNotes.onNew(null)}>
            {Icon.lock} New secret note
          </button>
        )}
      </div>
    </aside>
  );
}
