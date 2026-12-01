import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { bridge } from './bridge.js';
import Sidebar from './components/Sidebar.jsx';
import VaultPicker from './components/VaultPicker.jsx';
import PageEditor from './editor/Editor.jsx';
import { findChain, flattenPages, hashFor, pathFromHash, titleOf } from './paths.js';

let pageKey = 0;

export default function App() {
  const [vault, setVault] = useState(undefined); // undefined = loading, null = none mounted
  const [tree, setTree] = useState(null);
  const [currentPath, setCurrentPath] = useState(pathFromHash);
  const [page, setPage] = useState(null);
  const [status, setStatus] = useState('saved');
  const [toast, setToast] = useState(null);
  const [picker, setPicker] = useState(false);
  const [focusTitle, setFocusTitle] = useState(null);
  const [toolbarSlot, setToolbarSlot] = useState(null);

  const editorRef = useRef(null);
  const pageRef = useRef(null);
  pageRef.current = page;
  const treeRef = useRef(null);
  treeRef.current = tree;

  const showError = useCallback((msg) => {
    setToast(msg);
    clearTimeout(showError.t);
    showError.t = setTimeout(() => setToast(null), 4000);
  }, []);

  const loadTree = useCallback(async () => {
    const t = await api.tree();
    bridge.pages = flattenPages(t.pages);
    bridge.files = t.files;
    setTree(t);
    return t;
  }, []);

  // ---- vault ----
  useEffect(() => {
    api
      .getVault()
      .then(({ vault: v }) => {
        setVault(v);
        if (v) return loadTree();
      })
      .catch((e) => {
        setVault(null);
        showError(e.message);
      });
  }, [loadTree, showError]);

  // ---- routing (#/path/to/Page.md) ----
  useEffect(() => {
    const onHash = () => setCurrentPath(pathFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Save pending edits before leaving a page, but never let a slow save block navigation.
  const flushSoon = () => Promise.race([editorRef.current?.flush(), new Promise((r) => setTimeout(r, 2000))]);

  const navigate = useCallback(async (path, opts = {}) => {
    await flushSoon();
    if (opts.focusTitle) setFocusTitle(path);
    if (path) window.location.hash = hashFor(path);
    else {
      history.replaceState(null, '', window.location.pathname);
      setCurrentPath(null);
    }
  }, []);

  useEffect(() => {
    if (!vault || !tree) return;
    if (!currentPath) {
      const first = flattenPages(tree.pages)[0];
      if (first) {
        history.replaceState(null, '', hashFor(first.path));
        setCurrentPath(first.path);
      } else setPage(null);
      return;
    }
    if (pageRef.current?.path === currentPath) return;
    let cancelled = false;
    (async () => {
      await flushSoon();
      try {
        const p = await api.getPage(currentPath);
        if (!cancelled) {
          bridge.currentPath = p.path;
          setStatus('saved');
          setPage({ ...p, key: ++pageKey });
        }
      } catch (e) {
        if (!cancelled) showError(e.message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [vault, tree, currentPath, showError]);

  // ---- live updates when files change outside the app (e.g. edited in Obsidian) ----
  // Polls only while this tab is visible, so background tabs cost nothing.
  useEffect(() => {
    if (!vault) return;
    let since = null;
    let stopped = false;
    let timer;
    const tick = async () => {
      clearTimeout(timer);
      if (stopped) return;
      if (!document.hidden) {
        try {
          const r = await api.changes(since);
          if (r.vault !== vault.path) {
            // Another tab opened a different vault.
            window.location.hash = '';
            window.location.reload();
            return;
          }
          if (since != null && (r.paths.length || r.reset)) {
            await loadTree().catch(() => {});
            const cur = pageRef.current;
            if (cur && (r.reset || r.paths.includes(cur.path)) && !editorRef.current?.isDirty()) {
              const p = await api.getPage(cur.path).catch(() => null);
              if (p && p.body !== cur.body) setPage({ ...p, key: ++pageKey });
            }
          }
          since = r.seq;
        } catch {}
      }
      if (!stopped) timer = setTimeout(tick, 1500);
    };
    const onVisible = () => !document.hidden && tick();
    tick();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [vault, loadTree]);

  // ---- page operations ----
  // A page's file moved while it's open (it became "Name/Name.md" when it got its first sub-page).
  const movedOpenPage = useCallback((from, to) => {
    if (!to || from === to || pageRef.current?.path !== from) return;
    editorRef.current?.setPath(to);
    bridge.currentPath = to;
    pageRef.current = { ...pageRef.current, path: to };
    setPage((p) => ({ ...p, path: to }));
    history.replaceState(null, '', hashFor(to));
    setCurrentPath(to);
  }, []);

  const createPage = useCallback(
    async (parent, { title = 'Untitled', open = true, folder = null } = {}) => {
      try {
        const parentIsOpen = parent && parent === pageRef.current?.path;
        if (parentIsOpen) await editorRef.current?.flush(); // save before the file may move
        const r = await api.createPage(parent, title, !!parent && !parentIsOpen, folder);
        if (parentIsOpen) movedOpenPage(parent, r.parentPath);
        await loadTree();
        if (parentIsOpen) {
          editorRef.current?.appendPageLink(r.path);
          await editorRef.current?.flush();
        }
        if (open) await navigate(r.path, { focusTitle: true });
        return r.path;
      } catch (e) {
        showError(e.message);
        return null;
      }
    },
    [loadTree, navigate, showError, movedOpenPage],
  );

  bridge.navigate = navigate;
  bridge.flush = () => editorRef.current?.flush();
  bridge.createSubpage = async ({ title }) => {
    try {
      const parent = pageRef.current?.path || null;
      if (parent) await editorRef.current?.flush();
      const r = await api.createPage(parent, title, false);
      if (parent) movedOpenPage(parent, r.parentPath);
      await loadTree();
      return r.path;
    } catch (e) {
      showError(e.message);
      return null;
    }
  };

  const renamePage = async (title) => {
    const cur = pageRef.current;
    if (!cur || title === cur.title) return true;
    try {
      await editorRef.current?.flush();
      const r = await api.renamePage(cur.path, title);
      await loadTree();
      editorRef.current?.remap(cur.path, r.path);
      bridge.currentPath = r.path;
      setPage((p) => ({ ...p, path: r.path, title: r.title }));
      history.replaceState(null, '', hashFor(r.path));
      setCurrentPath(r.path);
      return true;
    } catch (e) {
      showError(e.message);
      return false;
    }
  };

  // ---- folders ----
  const createFolder = async (parent) => {
    try {
      const r = await api.createFolder(parent, 'Untitled folder');
      await loadTree();
      return r.path;
    } catch (e) {
      showError(e.message);
      return null;
    }
  };

  const renameFolder = async (path, name) => {
    try {
      await editorRef.current?.flush();
      const r = await api.renameFolder(path, name);
      const cur = pageRef.current?.path;
      if (cur && cur.startsWith(`${path}/`)) {
        const next = r.note && cur === r.note.from ? r.note.to : r.path + cur.slice(path.length);
        movedOpenPage(cur, next);
      }
      await loadTree();
      // Links in the open page that point into the renamed folder.
      editorRef.current?.remapDir(path, r.path, r.note);
    } catch (e) {
      showError(e.message);
    }
  };

  const deleteFolder = async (path) => {
    if (!window.confirm(`Move the folder “${titleOf(path)}” and everything in it to the vault trash?`)) return;
    try {
      await api.deleteFolder(path);
      const cur = pageRef.current?.path;
      if (cur && cur.startsWith(`${path}/`)) {
        setPage(null);
        pageRef.current = null;
        await loadTree();
        navigate(null);
      } else await loadTree();
    } catch (e) {
      showError(e.message);
    }
  };

  const deletePage = async (path) => {
    if (!window.confirm(`Move the page “${titleOf(path)}” to the vault trash?`)) return;
    try {
      const chain = findChain(treeRef.current?.pages || [], path).filter((n) => n.type !== 'folder');
      const parent = chain.length > 1 ? chain[chain.length - 2].path : null;
      await api.deletePage(path);
      const cur = pageRef.current?.path;
      if (cur && cur === path) {
        setPage(null);
        pageRef.current = null;
        const t = await loadTree();
        const parentExists = parent && flattenPages(t.pages).some((p) => p.path === parent);
        navigate(parentExists ? parent : null);
      } else await loadTree();
    } catch (e) {
      showError(e.message);
    }
  };

  // Cmd/Ctrl+S saves immediately instead of opening the browser's save dialog.
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        editorRef.current?.flush();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ---- render ----
  if (vault === undefined) return <div className="loading" />;
  if (!vault) return <VaultPicker onOpened={() => window.location.reload()} />;

  return (
    <div className="app">
      <Sidebar
        vault={vault}
        nodes={tree?.pages || []}
        currentPath={page?.path || currentPath}
        onOpen={(p) => navigate(p)}
        onCreatePage={(folder) => createPage(null, { folder })}
        onCreateFolder={createFolder}
        onRenameFolder={renameFolder}
        onDeleteFolder={deleteFolder}
        onAddSubpage={(p) => createPage(p)}
        onDeletePage={deletePage}
        onSwitchVault={() => setPicker(true)}
      />
      <main className="main">
        <header className="topbar">
          <Breadcrumbs chain={page ? findChain(tree?.pages || [], page.path) : []} onOpen={navigate} />
          <span className={`save-status ${status}`}>
            {status === 'saving' || status === 'dirty' ? 'Saving…' : status === 'error' ? 'Not saved' : ''}
          </span>
        </header>
        <div className="toolbar-slot" ref={setToolbarSlot} />
        <div className="scroller">
          {page ? (
            <article className="page" key={page.key}>
              <PageTitle
                title={page.title}
                autoFocus={focusTitle === page.path}
                onCommit={renamePage}
                onEnter={() => {
                  setFocusTitle(null);
                  editorRef.current?.focus('start');
                }}
              />
              <PageEditor
                ref={editorRef}
                page={page}
                onStatus={setStatus}
                onError={showError}
                onNavigate={(p) => navigate(p)}
                toolbarSlot={toolbarSlot}
              />
              <div className="page-tail" onMouseDown={(e) => { e.preventDefault(); editorRef.current?.focusEnd(); }} />
            </article>
          ) : (
            tree && (
              <div className="empty">
                <div className="empty-emoji">📝</div>
                <p>{tree.pages.length ? 'Pick a page from the sidebar.' : 'This vault has no pages yet.'}</p>
                <div className="empty-actions">
                  <button className="btn primary" onClick={() => createPage(null)}>
                    New page
                  </button>
                  <button className="btn" onClick={async () => { await createFolder(null); }}>
                    New folder
                  </button>
                </div>
              </div>
            )
          )}
        </div>
      </main>
      {picker && <VaultPicker current={vault.path} onClose={() => setPicker(false)} onOpened={() => window.location.reload()} />}
      {toast && <div className="toast" onClick={() => setToast(null)}>{toast}</div>}
    </div>
  );
}

function Breadcrumbs({ chain, onOpen }) {
  return (
    <div className="crumbs">
      {chain.map((n, i) => (
        <span key={n.path} className="crumb-wrap">
          {i > 0 && <span className="crumb-sep">/</span>}
          {n.type === 'folder' ? (
            <span className="crumb folder" title="Folder">
              {n.title}
            </span>
          ) : (
            <button className="crumb" onClick={() => onOpen(n.path)}>
              {n.title}
            </button>
          )}
        </span>
      ))}
    </div>
  );
}

function PageTitle({ title, autoFocus, onCommit, onEnter }) {
  const [value, setValue] = useState(title);
  const ref = useRef(null);
  const committed = useRef(title);

  useEffect(() => {
    setValue(title);
    committed.current = title;
  }, [title]);

  useLayoutEffect(() => {
    const el = ref.current;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);

  useEffect(() => {
    if (autoFocus) {
      ref.current.focus();
      ref.current.select();
    }
  }, [autoFocus]);

  const commit = () => {
    const v = value.replace(/\s+/g, ' ').trim();
    if (!v) {
      setValue(title);
      return;
    }
    if (v === committed.current) return;
    committed.current = v;
    Promise.resolve(onCommit(v)).then((ok) => {
      if (ok === false) {
        committed.current = title;
        setValue(title);
      }
    });
  };

  return (
    <textarea
      ref={ref}
      className="page-title"
      rows={1}
      value={value}
      placeholder="Untitled"
      spellCheck={false}
      onChange={(e) => setValue(e.target.value.replace(/\n/g, ''))}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === 'ArrowDown') {
          e.preventDefault();
          commit();
          onEnter();
        } else if (e.key === 'Escape') {
          setValue(title);
          e.currentTarget.blur();
        }
      }}
    />
  );
}
