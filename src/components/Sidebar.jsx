// Sidebar tree that mirrors the vault on disk:
//   📁 folders — click to expand/collapse; hover for "new page here", ⋯ for subfolder/rename/delete
//   📄 pages   — click to open; ⋯ for "add sub-page" / delete
// Rows are real links: ⌘-click / middle-click / ⇧-click / right-click open them in a new tab or
// window (a folder opens as a page listing its contents).
import { useEffect, useRef, useState } from 'react';
import { folderHash, isPlainClick, openInNewTab, openInNewWindow, pageHash } from '../nav.js';
import { findChain } from '../paths.js';

const STORAGE_KEY = 'local-notes:expanded';

function loadExpanded() {
  try {
    return new Set(JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'));
  } catch {
    return new Set();
  }
}

const Icon = {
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
  onSwitchVault,
  onSearch,
}) {
  const [expanded, setExpanded] = useState(loadExpanded);
  const [menu, setMenu] = useState(null); // path whose ⋯ menu is open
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
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [menu]);

  const newFolder = async (parent) => {
    const p = await onCreateFolder(parent);
    if (!p) return;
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

  const MenuButton = ({ path }) => (
    <button
      title="More"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        setMenu(menu === path ? null : path);
      }}
    >
      ⋯
    </button>
  );
  const Menu = ({ items }) => (
    <div className="tree-menu" onMouseDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      {items.map(([label, fn, danger], i) =>
        label === '-' ? (
          <div key={`sep${i}`} className="tree-menu-sep" />
        ) : (
        <button
          key={label}
          className={danger ? 'danger' : ''}
          onClick={() => {
            setMenu(null);
            fn();
          }}
        >
          {label}
        </button>
        ),
      )}
    </div>
  );

  const renderNode = (node, depth) => {
    const pad = { paddingLeft: 6 + depth * 14 };
    if (node.type === 'folder') {
      const open = expanded.has(node.path);
      return (
        <div key={node.path}>
          <div className={`tree-row is-folder${currentPath === `${node.path}/` ? ' active' : ''}`} style={pad}>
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
                title={node.path}
                draggable={false}
                onClick={(e) => {
                  if (!isPlainClick(e)) return; // browser opens it in a new tab/window
                  e.preventDefault();
                  toggle(node.path);
                }}
              >
                <span className={`tree-chevron${open ? ' open' : ''}`}>{Icon.chevron}</span>
                <span className="tree-icon">{open ? Icon.folderOpen : Icon.folder}</span>
                <span className="tree-title">{node.title}</span>
              </a>
            )}
            <span className="tree-actions">
              <MenuButton path={node.path} />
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
            {menu === node.path && (
              <Menu
                items={[
                  ['Open in new tab', () => openInNewTab(folderHash(node.path))],
                  ['Open in new window', () => openInNewWindow(folderHash(node.path))],
                  ['-'],
                  ['New page', () => newPage(node.path)],
                  ['New folder', () => newFolder(node.path)],
                  ['Rename', () => setRenaming(node.path)],
                  ['-'],
                  ['Delete folder', () => onDeleteFolder(node.path), true],
                ]}
              />
            )}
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
        <div className={`tree-row is-page${node.path === currentPath ? ' active' : ''}`} style={pad}>
          <a
            className="tree-link"
            href={pageHash(node.path)}
            title={node.path}
            draggable={false}
            onClick={(e) => {
              if (!isPlainClick(e)) return; // browser opens it in a new tab/window
              e.preventDefault();
              onOpen(node.path);
            }}
          >
            <span className="tree-chevron spacer" />
            <span className="tree-icon">{Icon.page}</span>
            <span className="tree-title">{node.title}</span>
          </a>
          <span className="tree-actions">
            <MenuButton path={node.path} />
          </span>
          {menu === node.path && (
            <Menu
              items={[
                ['Open in new tab', () => openInNewTab(pageHash(node.path))],
                ['Open in new window', () => openInNewWindow(pageHash(node.path))],
                ['-'],
                ['Add sub-page', () => onAddSubpage(node.path)],
                ['-'],
                ['Delete page', () => onDeletePage(node.path), true],
              ]}
            />
          )}
        </div>
      </div>
    );
  };

  return (
    <aside className="sidebar">
      <button className="vault-switch" onClick={onSwitchVault} title={`${vault.path}\nClick to open a different vault`}>
        <span className="vault-badge">{(vault.name[0] || 'V').toUpperCase()}</span>
        <span className="vault-name">{vault.name}</span>
        <svg viewBox="0 0 16 16" width="12" height="12" className="vault-caret">
          <path d="M5 6l3-3 3 3M5 10l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <button className="sidebar-search" onClick={onSearch} title="Search page names, properties and text">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <span>Search</span>
        <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘P' : 'Ctrl+P'}</kbd>
      </button>
      <div className="sidebar-section">
        <div className="sidebar-label">
          <span>Pages</span>
          <span className="sidebar-label-actions">
            <button title="New page" onClick={() => newPage(null)}>
              {Icon.newPage}
            </button>
            <button title="New folder" onClick={() => newFolder(null)}>
              {Icon.newFolder}
            </button>
          </span>
        </div>
        <div className="tree">
          {nodes.map((n) => renderNode(n, 0))}
          {!nodes.length && <div className="tree-empty">No pages yet</div>}
        </div>
      </div>
      <div className="sidebar-new">
        <button className="new-page" onClick={() => newPage(null)}>
          {Icon.newPage} New page
        </button>
        <button className="new-page" onClick={() => newFolder(null)}>
          {Icon.newFolder} New folder
        </button>
      </div>
    </aside>
  );
}
