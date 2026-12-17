import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api, isElsewhere, setWindowVault, windowTarget } from './api.js';
import { bridge } from './bridge.js';
import ExportMenu from './components/ExportMenu.jsx';
import { exportPage, revealExport } from './export.js';
import Search from './components/Search.jsx';
import Sidebar from './components/Sidebar.jsx';
import VaultPicker from './components/VaultPicker.jsx';
import PinElsewhere from './components/PinElsewhere.jsx';
import PageEditor from './editor/Editor.jsx';
import { folderHash, folderOfRoute, isFolderRoute, isPlainClick, pageHash } from './nav.js';
import { dirname, findChain, flattenPages, hashFor, isFolderNote, pathFromHash, titleOf } from './paths.js';
import { decryptNote, encryptNote, isSecretBody, isUnlocked, lockSecrets, secretsAvailable } from './secrets.js';

// Is the user typing somewhere (editor, title, an input)? Then ⌘Z belongs to that field.
const isTyping = (el) => !!(el instanceof Element && el.closest('.ProseMirror, input, textarea, [contenteditable="true"]'));

// After opening a different vault, reload this window on it (other windows keep theirs), without
// the previous vault's page in the address.
const reloadFresh = (vaultPath) => {
  history.replaceState(null, '', `${window.location.pathname}${vaultPath ? `?v=${encodeURIComponent(vaultPath)}` : ''}`);
  window.location.reload();
};
import Appearance from './components/Appearance.jsx';
// Desktop app only, so the browser version never downloads it.
const terminalAvailable = typeof window !== 'undefined' && !!window.localNotesNative?.terminal;
// Desktop app: shrink the window below this (inner size) and it becomes a sticky note showing only the page.
const NOTE_W = 600;
const NOTE_H = 372; // ≈ a 400px-tall window minus the title bar
// Keep your place when the page reflows: resizing the window, switching in and out of note mode,
// or opening and closing the sidebar. The browser's own scroll anchoring guesses wrong when the
// layout changes a lot, so remember which line of text is at the top and put it back there.
const ANCHOR_SEL = '.ln-editor :is(p, h1, h2, h3, pre, hr, table, .ig, .media-block, .toggle)';
function useKeepScrollPlace(ref, key) {
  useEffect(() => {
    const scroller = ref.current;
    const page = scroller?.querySelector('.page');
    if (!scroller || !page) return;
    let place = null;
    const remember = () => {
      const top = scroller.getBoundingClientRect().top;
      if (scroller.scrollTop < 4) {
        place = { atTop: true };
        return;
      }
      for (const el of scroller.querySelectorAll(ANCHOR_SEL)) {
        const r = el.getBoundingClientRect();
        if (r.bottom > top && r.height) {
          // Where the top of the view falls within this block, as a fraction of its height.
          place = { el, frac: (top - r.top) / r.height };
          return;
        }
      }
      place = null;
    };
    const restore = () => {
      if (!place) return;
      if (place.atTop) {
        scroller.scrollTop = 0;
        return;
      }
      if (!place.el.isConnected) return;
      const r = place.el.getBoundingClientRect();
      const want = r.top + place.frac * r.height - scroller.getBoundingClientRect().top;
      if (Math.abs(want) > 1) scroller.scrollTop += want;
    };
    remember();
    scroller.addEventListener('scroll', remember, { passive: true });
    const ro = new ResizeObserver(restore);
    ro.observe(scroller);
    ro.observe(page);
    return () => {
      scroller.removeEventListener('scroll', remember);
      ro.disconnect();
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
}

const isNoteSize = () => !!window.localNotesNative?.setOnTop && (window.innerWidth < NOTE_W || window.innerHeight < NOTE_H);
const InboxSettings = lazy(() => import('./components/InboxSettings.jsx'));
const PageHistory = lazy(() => import('./components/PageHistory.jsx'));
const TerminalPanel = lazy(() => import('./components/TerminalPanel.jsx'));
import { applyAppearance, getAppearance, nextMode, subscribe as onAppearance } from './theme.js';

let pageKey = 0;

// Every page and folder under these nodes.
function flattenAll(nodes, out = []) {
  for (const n of nodes) {
    out.push(n);
    flattenAll(n.children || [], out);
  }
  return out;
}

function findNode(nodes, path) {
  for (const n of nodes) {
    if (n.path === path) return n;
    const hit = findNode(n.children || [], path);
    if (hit) return hit;
  }
  return null;
}

const SIDEBAR_W_KEY = 'local-notes:sidebar-width';
const SIDEBAR_DEFAULT = 248;
const SIDEBAR_MIN = 180;
const SIDEBAR_MAX = 520;

export default function App() {
  const [vault, setVault] = useState(undefined); // undefined = loading, null = none mounted
  const [tree, setTree] = useState(null);
  const [route, setRoute] = useState(pathFromHash); // "Folder/Page.md" or "Folder/" (folder view)
  const [page, setPage] = useState(null);
  const scrollerRef = useRef(null);
  const [status, setStatus] = useState('saved');
  const [toast, setToast] = useState(null);
  const [picker, setPicker] = useState(false);
  const [focusTitle, setFocusTitle] = useState(null);
  const [toolbarSlot, setToolbarSlot] = useState(null);
  const [conflict, setConflict] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [pinFor, setPinFor] = useState(null); // page being pinned to another vault: { file, title }
  // Sidebar can be hidden for focused writing (⌘\); remembered per device.
  // Embedded terminal (desktop app). Each toggle-on sends the current page as its context.
  const [termOpen, setTermOpen] = useState(false);
  const [termRequest, setTermRequest] = useState(null);
  const termOpenRef = useRef(false);
  termOpenRef.current = termOpen;
  const toggleTerminal = () => {
    if (!terminalAvailable) return;
    if (termOpenRef.current) {
      setTermOpen(false);
      editorRef.current?.focus?.();
      return;
    }
    const r = routeRef.current;
    const p = pageRef.current;
    const ctx = p
      ? { key: `page:${p.path}`, target: p.path, kind: 'page', title: p.title }
      : isFolderRoute(r)
        ? { key: `folder:${folderOfRoute(r)}`, target: folderOfRoute(r), kind: 'folder', title: titleOf(folderOfRoute(r)) }
        : { key: 'none', target: '', kind: 'none', title: 'Vault' };
    setTermOpen(true);
    setTermRequest({ n: Date.now(), ctx });
  };
  // "Bigger job? Open Claude Code" from the AI edit box: open the terminal if it isn't already.
  const toggleTerminalRef = useRef(toggleTerminal);
  toggleTerminalRef.current = toggleTerminal;
  useEffect(() => {
    const open = () => !termOpenRef.current && toggleTerminalRef.current();
    window.addEventListener('ln-open-terminal', open);
    return () => window.removeEventListener('ln-open-terminal', open);
  }, []);

  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try {
      return localStorage.getItem('local-notes:sidebar') !== 'closed';
    } catch {
      return true;
    }
  });
  const toggleSidebar = useCallback((force) => {
    setSidebarOpen((o) => {
      const next = typeof force === 'boolean' ? force : !o;
      try {
        localStorage.setItem('local-notes:sidebar', next ? 'open' : 'closed');
      } catch {}
      return next;
    });
  }, []);
  // The formatting toolbar under the top bar can be hidden (remembered). Shortcuts keep working.
  const [toolbarOn, setToolbarOn] = useState(() => {
    try {
      return localStorage.getItem('local-notes:toolbar') !== 'hidden';
    } catch {
      return true;
    }
  });
  const toggleToolbar = useCallback(() => {
    setToolbarOn((o) => {
      try {
        localStorage.setItem('local-notes:toolbar', o ? 'hidden' : 'shown');
      } catch {}
      return !o;
    });
  }, []);
  // Comments beside the page: shown or hidden (remembered), and how many are open on this page.
  const [commentsOn, setCommentsOn] = useState(() => {
    try {
      return localStorage.getItem('local-notes:comments') !== 'hidden';
    } catch {
      return true;
    }
  });
  const showComments = useCallback((on) => {
    setCommentsOn((o) => {
      const next = typeof on === 'boolean' ? on : !o;
      try {
        localStorage.setItem('local-notes:comments', next ? 'shown' : 'hidden');
      } catch {}
      return next;
    });
  }, []);
  const showCommentsOn = useCallback(() => showComments(true), [showComments]);
  // Sidebar width: drag its right edge. Hiding the sidebar (or double-clicking the edge) puts it back to the default.
  const [sidebarW, setSidebarW] = useState(() => {
    const w = Number(localStorage.getItem(SIDEBAR_W_KEY));
    return w >= SIDEBAR_MIN && w <= SIDEBAR_MAX ? w : SIDEBAR_DEFAULT;
  });
  const saveSidebarW = (w) => {
    try {
      if (w === SIDEBAR_DEFAULT) localStorage.removeItem(SIDEBAR_W_KEY);
      else localStorage.setItem(SIDEBAR_W_KEY, String(w));
    } catch {}
  };
  const resetSidebarW = useCallback(() => {
    setSidebarW(SIDEBAR_DEFAULT);
    saveSidebarW(SIDEBAR_DEFAULT);
  }, []);
  useEffect(() => {
    if (!sidebarOpen) resetSidebarW();
  }, [sidebarOpen, resetSidebarW]);
  const onSidebarResizeStart = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarW;
    let w = startW;
    const move = (ev) => {
      w = Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, startW + ev.clientX - startX)));
      setSidebarW(w);
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.classList.remove('resizing-sidebar');
      saveSidebarW(w);
    };
    document.body.classList.add('resizing-sidebar');
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  // Note mode (desktop): a small window shows just the page. The pin keeps it above other apps;
  // growing the window back to normal size leaves note mode and unpins it.
  const [noteMode, setNoteMode] = useState(isNoteSize);
  const [onTop, setOnTop] = useState(false);
  useEffect(() => {
    const check = () => setNoteMode(isNoteSize());
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);
  const toggleOnTop = async () => {
    try {
      setOnTop(await window.localNotesNative.setOnTop(!onTop));
    } catch {}
  };
  useEffect(() => {
    if (!noteMode && onTop) window.localNotesNative.setOnTop(false).then(setOnTop, () => {});
  }, [noteMode]); // eslint-disable-line react-hooks/exhaustive-deps
  useKeepScrollPlace(scrollerRef, page?.key);
  // Page history panel: { body } holds the page as it is now, to compare versions against.
  const [historyPanel, setHistoryPanel] = useState(null);
  // Secret notes can be hidden from lists (remembered). Opening one still needs Touch ID.
  const [showSecretNotes, setShowSecretNotes] = useState(() => {
    try {
      return localStorage.getItem('local-notes:secret-notes') !== 'hidden';
    } catch {
      return true;
    }
  });
  const toggleSecretNotes = useCallback(() => {
    setShowSecretNotes((o) => {
      try {
        localStorage.setItem('local-notes:secret-notes', o ? 'hidden' : 'shown');
      } catch {}
      return !o;
    });
  }, []);
  // Email inbox (desktop app): its settings dialog, and its status for the sidebar's "needs attention" notice.
  const [inboxOpen, setInboxOpen] = useState(false);
  const [inboxStatus, setInboxStatus] = useState(null);
  useEffect(() => {
    const inbox = window.localNotesNative?.inbox;
    if (!inbox) return;
    inbox.get().then((d) => setInboxStatus(d.status)).catch(() => {});
    return inbox.onStatus(setInboxStatus);
  }, []);
  const openHistory = async () => {
    if (!page || !editorRef.current) return;
    try {
      await editorRef.current.flush();
    } catch {}
    setHistoryPanel({ body: editorRef.current?.getBody() ?? page.body });
  };
  const restoreVersion = async (body) => {
    try {
      await api.snapshot(); // keep what's there now in the history before replacing it
    } catch {}
    editorRef.current?.setBody(body);
    setHistoryPanel(null);
    showError('Restored that version. ⌘Z undoes it.');
  };
  const [appearance, setAppearance] = useState(getAppearance);
  const changeAppearance = (next) => setAppearance(applyAppearance(next));
  useEffect(() => onAppearance(setAppearance), []); // e.g. the saved look arriving at startup
  const cycleTheme = () => setAppearance((a) => applyAppearance({ ...a, mode: nextMode(a.mode) }));

  const editorRef = useRef(null);
  const pageRef = useRef(null);
  pageRef.current = page;
  const treeRef = useRef(null);
  treeRef.current = tree;
  const routeRef = useRef(route);
  routeRef.current = route;

  const showError = useCallback((msg) => {
    setToast(msg);
    clearTimeout(showError.t);
    showError.t = setTimeout(() => setToast(null), 4500);
  }, []);
  bridge.toast = showError; // lets editor pieces (e.g. secret chips) show messages

  // After a save, mark the page (and its folders) as just edited, so a "Recent" sidebar keeps up
  // without reloading the whole tree.
  const statusRef = useRef('saved');
  const onEditorStatus = useCallback((st) => {
    const saved = statusRef.current === 'saving' && st === 'saved';
    statusRef.current = st;
    setStatus(st);
    const p = saved ? bridge.currentPath : null;
    if (!p) return;
    const now = Date.now();
    const touch = (list) => {
      let hit = false;
      const next = list.map((n) => {
        if (n.path === p) {
          hit = true;
          return { ...n, m: now };
        }
        if (n.type === 'folder' && p.startsWith(`${n.path}/`)) {
          const r = touch(n.children);
          if (r.hit) {
            hit = true;
            return { ...n, m: now, children: r.list };
          }
        }
        return n;
      });
      return { list: next, hit };
    };
    setTree((t) => (t ? { ...t, pages: touch(t.pages).list } : t));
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
        // A window opened without a vault in its address starts on the last-used one, then sticks to it.
        if (v && !v.single && !windowTarget.vault && !windowTarget.file) setWindowVault(v.path);
        setVault(v);
        bridge.vaultPath = v?.path || null;
        if (v) return loadTree();
      })
      .catch((e) => {
        setVault(null);
        showError(e.message);
      });
  }, [loadTree, showError]);

  // ---- routing: #/path/to/Page.md (page) or #/path/to/Folder/ (folder) ----
  useEffect(() => {
    const onHash = () => setRoute(pathFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Save pending edits before leaving a page, but never let a slow save block navigation.
  const autoPageFor = useRef(null); // vault that already got its first page
  const flushSoon = () => Promise.race([editorRef.current?.flush(), new Promise((r) => setTimeout(r, 2000))]);

  const navigate = useCallback(async (path, opts = {}) => {
    await flushSoon();
    if (opts.focusTitle) setFocusTitle(path);
    if (path) window.location.hash = hashFor(path);
    else {
      history.replaceState(null, '', window.location.pathname);
      setRoute(null);
    }
  }, []);
  const openFolder = useCallback(async (dir) => {
    await flushSoon();
    window.location.hash = folderHash(dir);
  }, []);

  // Replace the current route without adding a history entry (used when things move).
  const replaceRoute = (next) => {
    history.replaceState(null, '', next.endsWith('/') ? folderHash(folderOfRoute(next)) : hashFor(next));
    routeRef.current = next;
    setRoute(next);
  };

  useEffect(() => {
    if (!vault || !tree) return;
    if (!route) {
      // Reopen whatever page was open last in this vault; fall back to the first page.
      const last = vault.lastPage;
      const lastNode = last && (isElsewhere(last) ? (tree.pins || []).includes(last) : findNode(tree.pages, isFolderRoute(last) ? folderOfRoute(last) : last));
      const first = flattenPages(tree.pages)[0];
      if (lastNode) replaceRoute(last);
      else if (first) replaceRoute(first.path);
      else {
        setPage(null);
        // A brand-new, empty vault opens straight onto a blank page.
        if (!tree.pages.length && autoPageFor.current !== vault.path) {
          autoPageFor.current = vault.path;
          createPage(null);
        }
      }
      return;
    }
    if (vault.lastPage !== route) {
      vault.lastPage = route; // (kept on the vault object so a later tree reload doesn't jump back)
      api.saveLastPage(route).catch(() => {});
    }
    if (isFolderRoute(route)) {
      (async () => {
        await flushSoon();
        setPage(null);
        bridge.currentPath = null;
      })();
      return;
    }
    if (pageRef.current?.path === route) return;
    let cancelled = false;
    (async () => {
      await flushSoon();
      try {
        const p = await api.getPage(route);
        if (cancelled) return;
        // A missing page is only OK as the not-yet-written note of a folder that exists
        // (e.g. a folder made in Obsidian). Anything else is a stale address: leave it.
        const folderNote = isFolderNote(route) && findNode(tree.pages, dirname(route))?.type === 'folder';
        if (!p.exists && !folderNote) {
          showError(`“${titleOf(route)}” isn't in this vault.`);
          const first = flattenPages(tree.pages)[0];
          if (first) replaceRoute(first.path);
          else {
            history.replaceState(null, '', window.location.pathname);
            routeRef.current = null;
            setRoute(null);
            setPage(null);
          }
          return;
        }
        bridge.currentPath = p.path;
        setStatus('saved');
        setConflict(false);
        setPage({ ...p, key: ++pageKey });
      } catch (e) {
        if (!cancelled) showError(e.message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [vault, tree, route, showError]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- page bookkeeping ----
  // After our own operation rewrote the open page on disk, adopt the new version so the next
  // save isn't mistaken for a conflict.
  const refreshBase = async (path) => {
    const p = await api.getPage(path).catch(() => null);
    if (p) editorRef.current?.setBase(p.version);
  };

  // The open page's file moved (renamed, or became "Name/Name.md" when it got a sub-page).
  const movedOpenPage = useCallback((from, to) => {
    if (!to || from === to || pageRef.current?.path !== from) return;
    editorRef.current?.setPath(to);
    bridge.currentPath = to;
    pageRef.current = { ...pageRef.current, path: to, title: titleOf(to) };
    setPage((p) => ({ ...p, path: to, title: titleOf(to) }));
    replaceRoute(to);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const reloadPage = async () => {
    const cur = pageRef.current;
    if (!cur) return;
    const p = await api.getPage(cur.path).catch(() => null);
    if (p) {
      setConflict(false);
      setStatus('saved');
      setPage({ ...p, key: ++pageKey });
    }
  };

  // ---- live updates from other tabs and from outside the app (e.g. Obsidian) ----
  // Polls only while this tab is visible, so background tabs cost nothing.
  useEffect(() => {
    if (!vault) return;
    let since = null;
    let stopped = false;
    let timer;
    const apply = async (r) => {
      let treeChanged = r.reset;
      let pageChanged = r.reset;
      let deleted = false;
      for (const ev of r.events) {
        if (ev.tree) treeChanged = true;
        const cur = routeRef.current;
        for (const m of ev.moves) {
          const now = routeRef.current;
          if (!now) continue;
          let next = null;
          if (!m.prefix && now === m.from) next = m.to;
          else if (m.prefix && now.startsWith(m.from)) next = m.to + now.slice(m.from.length);
          if (!next) continue;
          if (isFolderRoute(now)) replaceRoute(next);
          else movedOpenPage(now, next);
        }
        const after = routeRef.current;
        if (after && ev.deleted.some((d) => (d.prefix ? after.startsWith(d.path) : after === d.path))) deleted = true;
        if (cur && !isFolderRoute(cur) && ev.paths.some((p) => p === cur || p === routeRef.current)) pageChanged = true;
        for (const p of ev.comments || []) window.dispatchEvent(new CustomEvent('ln-comments-changed', { detail: { path: p } }));
      }
      if (treeChanged || pageChanged || deleted) await loadTree().catch(() => {});
      if (deleted) {
        showError(isFolderRoute(routeRef.current) ? 'This folder was deleted in another tab.' : 'This page was deleted in another tab.');
        setPage(null);
        pageRef.current = null;
        navigate(null);
        return;
      }
      if (pageChanged && pageRef.current && !editorRef.current?.isDirty()) {
        const cur = pageRef.current;
        const p = await api.getPage(cur.path).catch(() => null);
        if (p && p.body !== cur.body) setPage({ ...p, key: ++pageKey });
        else if (p) editorRef.current?.setBase(p.version);
      }
    };
    const tick = async () => {
      clearTimeout(timer);
      if (stopped) return;
      if (!document.hidden) {
        try {
          // (A note from another vault that's open here is watched too.)
          const cur = pageRef.current?.path;
          const r = await api.changes(since, isElsewhere(cur) ? cur : null);
          if (since != null && (r.events.length || r.reset)) await apply(r);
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
  }, [vault, loadTree]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- page operations ----
  const createPage = useCallback(
    async (parent, { title = 'Untitled', open = true, folder = null } = {}) => {
      try {
        const parentIsOpen = parent && parent === pageRef.current?.path;
        if (parentIsOpen) await editorRef.current?.flush(); // save before the file may move
        const r = await api.createPage(parent, title, !!parent && !parentIsOpen, folder);
        if (parentIsOpen) {
          movedOpenPage(parent, r.parentPath);
          await refreshBase(r.parentPath);
        }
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
    [loadTree, navigate, showError, movedOpenPage], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // ---- secret notes ----
  // A secret note's file holds only ciphertext (page.body). Once unlocked, its Markdown is kept in
  // page.plain and that's what the editor shows; the editor encrypts again on every save.
  const secretPage = !!page && isSecretBody(page.body);
  const secretLocked = secretPage && page.plain == null;
  const knownPlain = useRef(null); // { path, md }: text we already have (just created or converted)

  const unlockSecret = useCallback(async ({ quiet = false } = {}) => {
    const cur = pageRef.current;
    if (!cur) return;
    const known = knownPlain.current?.path === cur.path ? knownPlain.current.md : null;
    knownPlain.current = null;
    if (known == null && quiet && !(await isUnlocked())) return;
    const fresh = await api.getPage(cur.path).catch(() => null);
    if (!fresh || pageRef.current?.path !== cur.path) return;
    if (!isSecretBody(fresh.body)) return setPage({ ...fresh, key: ++pageKey });
    const md = known ?? (await decryptNote(fresh.body));
    if (md == null || pageRef.current?.path !== cur.path) return;
    setPage({ ...fresh, plain: md, key: ++pageKey });
  }, []);

  // Opening a locked secret note: unlock without asking if it was unlocked a moment ago.
  useEffect(() => {
    if (secretLocked) unlockSecret({ quiet: true });
  }, [page?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const lockSecret = useCallback(async () => {
    await editorRef.current?.flush();
    lockSecrets();
    setPage((p) => (p && p.plain != null ? { ...p, plain: undefined, key: ++pageKey } : p));
  }, []);

  // Lock again after 5 minutes without typing or clicking.
  useEffect(() => {
    if (!secretPage || secretLocked) return;
    let last = Date.now();
    const touch = () => (last = Date.now());
    const evs = ['keydown', 'mousedown', 'wheel', 'touchstart'];
    evs.forEach((ev) => window.addEventListener(ev, touch, true));
    const t = setInterval(() => Date.now() - last > 5 * 60_000 && lockSecret(), 15_000);
    return () => {
      evs.forEach((ev) => window.removeEventListener(ev, touch, true));
      clearInterval(t);
    };
  }, [secretPage, secretLocked, lockSecret]);

  const createSecretNote = async (folder = null) => {
    if (!secretsAvailable) return showError('Secret notes need the Local Notes desktop app.');
    const path = await createPage(null, { folder, title: 'Untitled secret note', open: false });
    if (!path) return;
    try {
      await api.makeSecret(path, await encryptNote(''));
      await loadTree();
      knownPlain.current = { path, md: '' };
      await navigate(path, { focusTitle: true });
    } catch (e) {
      showError(`Couldn't make the secret note: ${e.message}`);
    }
  };

  const makeSecret = async (path) => {
    if (!secretsAvailable) return showError('Secret notes need the Local Notes desktop app.');
    const title = titleOf(path);
    const ok = window.confirm(
      `Make “${title}” a secret note?\n\nIts text will be encrypted and need Touch ID to open. Its comments, and the readable versions of it in page history, will be deleted.`,
    );
    if (!ok) return;
    try {
      const isOpen = pageRef.current?.path === path;
      if (isOpen) await editorRef.current?.flush();
      const p = await api.getPage(path);
      if (isSecretBody(p.body)) return;
      const r = await api.makeSecret(path, await encryptNote(p.body));
      await loadTree();
      if (isOpen) {
        knownPlain.current = { path, md: p.body };
        const fresh = await api.getPage(path);
        setStatus('saved');
        setPage({ ...fresh, key: ++pageKey });
      }
      showError(`“${title}” is now a secret note.${r.purged ? ` ${r.purged} readable version${r.purged === 1 ? '' : 's'} removed from page history.` : ''}`);
    } catch (e) {
      showError(`Couldn't make it a secret note: ${e.message}`);
    }
  };

  const makeRegular = async (path) => {
    try {
      const isOpen = pageRef.current?.path === path;
      if (isOpen) await editorRef.current?.flush();
      const p = await api.getPage(path);
      if (!isSecretBody(p.body)) return;
      const md = await decryptNote(p.body);
      if (md == null) return;
      await api.savePage(path, md, { force: true });
      await loadTree();
      if (isOpen) {
        const fresh = await api.getPage(path);
        setStatus('saved');
        setPage({ ...fresh, key: ++pageKey });
      }
      showError(`“${titleOf(path)}” is a regular page again.`);
    } catch (e) {
      showError(`Couldn't change it back: ${e.message}`);
    }
  };

  // Hidden secret notes: left out of the sidebar, pins, folder views, search and link suggestions.
  const secretPaths = useMemo(() => new Set(flattenPages(tree?.pages || []).filter((n) => n.secret).map((n) => n.path)), [tree]);
  const shownPages = useMemo(() => {
    if (showSecretNotes || !secretPaths.size) return tree?.pages || [];
    const strip = (nodes) => nodes.filter((n) => !n.secret).map((n) => (n.children?.length ? { ...n, children: strip(n.children) } : n));
    return strip(tree?.pages || []);
  }, [tree, showSecretNotes, secretPaths]);
  useEffect(() => {
    if (tree) bridge.pages = flattenPages(shownPages);
  }, [shownPages, tree]);
  bridge.secretPage = secretPage;

  bridge.navigate = navigate;
  bridge.flush = () => editorRef.current?.flush();
  bridge.createSubpage = async ({ title }) => {
    try {
      const parent = pageRef.current?.path || null;
      if (isElsewhere(parent)) throw new Error("This note lives in another vault, so sub-pages can't be added to it here.");
      if (parent) await editorRef.current?.flush();
      const r = await api.createPage(parent, title, false);
      if (parent && r.parentPath !== parent) {
        movedOpenPage(parent, r.parentPath);
        await refreshBase(r.parentPath);
      }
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
      movedOpenPage(cur.path, r.path);
      if (r.touched?.includes(r.path)) await refreshBase(r.path);
      return true;
    } catch (e) {
      showError(e.message);
      return false;
    }
  };

  // ---- pinned pages (shown first in the sidebar; drag to reorder) ----
  // A note can also be pinned in another vault (by its full path) and edited from there.
  const fullPathOf = (p) => (isElsewhere(p) ? p : vault?.single ? vault.file : `${vault?.path}/${p}`);
  const pinElsewhere = (p, title) => setPinFor({ file: fullPathOf(p), title: title || titleOf(p) });
  const pinElsewhereRef = useRef(pinElsewhere);
  pinElsewhereRef.current = pinElsewhere;
  // Open a note in a window on the vault it lives in.
  const openInItsVault = (file) => {
    const info = tree?.elsewhere?.[file];
    if (!info?.vaultPath) return showError('That note is not in one of your vaults.');
    const rel = file.slice(info.vaultPath.length + 1);
    window.open(`${window.location.origin}${window.location.pathname}?v=${encodeURIComponent(info.vaultPath)}${pageHash(rel)}`, '_blank', 'popup');
  };
  const setPins = async (pins) => {
    setTree((t) => (t ? { ...t, pins } : t)); // show the new order immediately
    try {
      await api.setPins(pins);
    } catch (e) {
      showError(e.message);
    }
    await loadTree().catch(() => {});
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
      const cur = routeRef.current;
      if (cur && cur.startsWith(`${path}/`)) {
        if (isFolderRoute(cur)) replaceRoute(r.path + cur.slice(path.length));
        else {
          const next = r.note && cur === r.note.from ? r.note.to : r.path + cur.slice(path.length);
          movedOpenPage(cur, next);
          if (r.touched?.includes(next)) await refreshBase(next);
        }
      }
      await loadTree();
      // Links in the open page that point into the renamed folder.
      editorRef.current?.remapDir(path, r.path, r.note);
      return true;
    } catch (e) {
      showError(e.message);
      return false;
    }
  };

  // ---- delete with undo ----
  // Deletes move things to the vault's .trash without asking; the notice (or ⌘Z outside the
  // editor) puts them back exactly where they were, pins included.
  const undoRef = useRef(null);
  const showUndo = (msg) => {
    setToast({ msg, action: { label: 'Undo', fn: () => undoDeleteRef.current() } });
    clearTimeout(showError.t);
    showError.t = setTimeout(() => setToast(null), 8000);
  };
  // Other parts of the app (e.g. comments) can offer an Undo the same way.
  bridge.undoToast = (msg, fn) => bridge.actionToast(msg, 'Undo', fn);
  bridge.actionToast = (msg, label, fn) => {
    setToast({
      msg,
      action: {
        label,
        fn: () => {
          setToast(null);
          fn();
        },
      },
    });
    clearTimeout(showError.t);
    showError.t = setTimeout(() => setToast(null), 8000);
  };
  const undoDelete = async () => {
    const u = undoRef.current;
    if (!u) return;
    undoRef.current = null;
    setToast(null);
    try {
      if (u.kind === 'dissolve') {
        await flushSoon();
        const r = await api.undissolveFolder(u.path, u.moves);
        await loadTree();
        const open = pageRef.current?.path;
        const back = (p) => {
          for (const m of u.moves) {
            if (p === m.to) return m.from;
            if (m.dir && p.startsWith(`${m.to}/`)) return m.from + p.slice(m.to.length);
          }
          return p;
        };
        if (open && back(open) !== open) movedOpenPage(open, back(open));
        if (r.touched?.includes(pageRef.current?.path)) await refreshBase(pageRef.current.path);
        return;
      }
      await api.restore(u.trashed, u.path);
      if (JSON.stringify(u.pins) !== JSON.stringify(treeRef.current?.pins || [])) await api.setPins(u.pins).catch(() => {});
      await loadTree();
      if (u.reopen) {
        if (isFolderRoute(u.reopen)) openFolder(folderOfRoute(u.reopen));
        else navigate(u.reopen);
      }
    } catch (e) {
      showError(`Couldn't undo: ${e.message}`);
    }
  };
  const undoDeleteRef = useRef(undoDelete);
  undoDeleteRef.current = undoDelete;

  // Deleting a folder with things in it asks first: delete everything, or just the folder (its
  // pages and folders move up a level).
  const [folderAsk, setFolderAsk] = useState(null); // { path, count }
  const deleteFolder = (path) => {
    const node = findNode(treeRef.current?.pages || [], path);
    const count = node ? flattenAll(node.children || []).length : 0;
    if (!count) return removeFolder(path);
    setFolderAsk({ path, count });
  };
  const keepFolderContents = async (path) => {
    try {
      const pins = treeRef.current?.pins || [];
      const cur = routeRef.current;
      if (cur && cur.startsWith(`${path}/`)) await flushSoon();
      const r = await api.deleteFolder(path, true);
      // Where the open page (or folder) went.
      const moved = (p) => {
        for (const m of r.moves) {
          if (p === m.from) return m.to;
          if (m.dir && p.startsWith(`${m.from}/`)) return m.to + p.slice(m.from.length);
        }
        return p;
      };
      undoRef.current = { kind: 'dissolve', path, moves: r.moves, pins, reopen: cur && cur.startsWith(`${path}/`) ? cur : null };
      showUndo(`Deleted the folder “${titleOf(path)}”. What was in it moved up a level`);
      await loadTree();
      if (cur && cur.startsWith(`${path}/`)) {
        const next = moved(isFolderRoute(cur) ? folderOfRoute(cur) : cur);
        if (pageRef.current) movedOpenPage(pageRef.current.path, next);
        else if (isFolderRoute(cur)) openFolder(next);
      }
      if (r.touched?.includes(pageRef.current?.path)) await refreshBase(pageRef.current.path);
    } catch (e) {
      showError(e.message);
    }
  };
  const removeFolder = async (path) => {
    try {
      const pins = treeRef.current?.pins || [];
      const cur = routeRef.current;
      const inside = cur && cur.startsWith(`${path}/`);
      if (inside) await flushSoon();
      const r = await api.deleteFolder(path);
      undoRef.current = r.trashed ? { path, trashed: r.trashed, pins, reopen: inside ? cur : null } : null;
      if (r.trashed) showUndo(`Moved the folder “${titleOf(path)}” to the trash`);
      if (inside) {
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
    try {
      const chain = findChain(treeRef.current?.pages || [], path).filter((n) => n.type !== 'folder');
      const parent = chain.length > 1 ? chain[chain.length - 2].path : null;
      const pins = treeRef.current?.pins || [];
      const isOpen = pageRef.current?.path === path;
      if (isOpen) await flushSoon(); // trash the latest version
      const r = await api.deletePage(path);
      undoRef.current = r.trashed ? { path, trashed: r.trashed, pins, reopen: isOpen ? path : null } : null;
      if (r.trashed) showUndo(`Moved “${titleOf(path)}” to the trash`);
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

  // Top-bar Export: the open page as PDF or HTML.
  const exportCurrent = async (format) => {
    const dom = document.querySelector('.page .ln-editor');
    if (!page || !dom) return;
    if (secretPage && !window.confirm("The exported file won't be encrypted: anyone who can open it can read this secret note. Export anyway?")) return;
    const title = document.querySelector('textarea.page-title')?.value.replace(/\s+/g, ' ').trim() || page.title;
    try {
      const r = await exportPage({ title, editorDom: dom, format });
      if (r?.ok && r.path) bridge.actionToast(`Exported “${r.path.split('/').pop()}”`, 'Show in Finder', () => revealExport(r.path));
      else if (r && !r.ok && !r.cancelled) showError(`Couldn't export: ${r.error || 'unknown error'}`);
    } catch (e) {
      showError(`Couldn't export: ${e.message}`);
    }
  };

  // Drag a page onto another in the sidebar: its text goes at the bottom of that page (under its
  // title and the time) and the dragged page goes to the trash. Opens the page to show where it
  // landed; Undo takes the text back out and restores the dragged page.
  const appendPage = async (from, into) => {
    try {
      const pins = treeRef.current?.pins || [];
      const cur = pageRef.current?.path;
      if (cur === from || cur === into) await flushSoon();
      const stamp = new Date().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
      const r = await api.appendPage(from, into, stamp);
      bridge.reveal = { path: into, title: r.title };
      if (cur === from) {
        setPage(null);
        pageRef.current = null;
      }
      if (cur === into) await reloadPage();
      await loadTree();
      if (cur !== into) navigate(into);
      bridge.undoToast(`Added “${r.title}” to the bottom of “${titleOf(into)}”`, async () => {
        try {
          if (pageRef.current?.path === into) await flushSoon();
          await api.unappendPage({ from, into, trashed: r.trashed, added: r.added });
          if (JSON.stringify(pins) !== JSON.stringify(treeRef.current?.pins || [])) await api.setPins(pins).catch(() => {});
          if (pageRef.current?.path === into) await reloadPage();
          await loadTree();
          if (cur === from) navigate(from);
        } catch (e) {
          showError(`Couldn't undo: ${e.message}`);
        }
      });
    } catch (e) {
      showError(e.message);
    }
  };

  // ⌘S saves immediately (instead of the browser's save dialog); ⌘P / ⇧⌘F open search.
  useEffect(() => {
    const onKey = (e) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        editorRef.current?.flush();
      } else if (mod && !e.altKey && (e.key.toLowerCase() === 'p' || (e.shiftKey && e.key.toLowerCase() === 'f'))) {
        e.preventDefault();
        setSearchOpen(true);
      } else if (mod && e.altKey && e.code === 'Backslash') {
        // ⌥⌘\ hides/shows the page lists (keeps titles private while screen sharing).
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('ln-sidebar', { detail: { action: 'toggle-lists' } }));
      } else if (mod && e.key === '\\') {
        e.preventDefault();
        toggleSidebar();
      } else if (mod && !e.shiftKey && e.key.toLowerCase() === 'z' && undoRef.current && !isTyping(e.target)) {
        // ⌘Z outside the editor/text fields undoes the last delete.
        e.preventDefault();
        undoDeleteRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ---- desktop app (Electron) menu bar ----
  // New pages/folders go in the folder you're looking at (or the top level).
  const contextFolder = () => {
    const r = routeRef.current;
    if (isFolderRoute(r)) return folderOfRoute(r);
    return pageRef.current ? dirname(pageRef.current.path) || null : null;
  };
  const menuRef = useRef(null);
  menuRef.current = (action) => {
    if (action && typeof action === 'object' && action.type === 'ai-edit') {
      // Right-click → Edit with AI…: only for highlighted text in the page itself.
      const at = action.x != null ? document.elementFromPoint(action.x, action.y) : null;
      if (at?.closest?.('.ProseMirror') || document.activeElement?.closest?.('.ProseMirror')) window.dispatchEvent(new CustomEvent('ln-ai-edit'));
      else showError('Edit with AI works on highlighted text in the page.');
      return;
    }
    if (action && typeof action === 'object' && action.type === 'comment') {
      const at = action.x != null ? document.elementFromPoint(action.x, action.y) : null;
      if (at?.closest?.('.ProseMirror') || document.activeElement?.closest?.('.ProseMirror')) window.dispatchEvent(new CustomEvent('ln-comment-new'));
      else showError('Comments work on highlighted text in the page.');
      return;
    }
    if (action && typeof action === 'object' && action.type === 'toggle') {
      const at = action.x != null ? document.elementFromPoint(action.x, action.y) : null;
      if (at?.closest?.('.ProseMirror') || document.activeElement?.closest?.('.ProseMirror')) window.dispatchEvent(new CustomEvent('ln-make-toggle'));
      return;
    }
    if (action && typeof action === 'object' && action.type === 'replace-word') {
      // Spelling suggestion picked from the right-click menu.
      const inEditor = document.activeElement?.closest?.('.ProseMirror');
      if (inEditor && editorRef.current?.replaceWord(action.misspelled, action.word, { x: action.x, y: action.y })) return;
      document.execCommand('insertText', false, action.word); // title or another text field
      return;
    }
    if (action === 'new-page') createPage(null, { folder: contextFolder() });
    else if (action === 'page-history') openHistory();
    else if (action === 'toggle-secret-notes') toggleSecretNotes();
    else if (action === 'new-secret-note') createSecretNote(contextFolder());
    else if (action === 'email-inbox' && window.localNotesNative?.inbox) setInboxOpen(true);
    else if (action === 'toggle-sidebar') toggleSidebar();
    else if (action === 'toggle-lists') window.dispatchEvent(new CustomEvent('ln-sidebar', { detail: { action: 'toggle-lists' } }));
    else if (action === 'new-folder') {
      toggleSidebar(true); // the new folder's name is typed in the sidebar
      window.dispatchEvent(new CustomEvent('ln-sidebar', { detail: { action: 'new-folder', parent: contextFolder() } }));
    }
    else if (action === 'open-vault') setPicker(true);
    else if (action === 'pin-elsewhere') {
      const p = pageRef.current;
      if (p) pinElsewhereRef.current(p.path, p.title);
      else showError('Open a page first, then pin it to another vault.');
    }
    else if (action === 'search') setSearchOpen(true);
    else if (action === 'undo') {
      if (undoRef.current && !isTyping(document.activeElement)) undoDeleteRef.current();
      else document.execCommand('undo');
    } else if (action === 'redo') document.execCommand('redo');
    else if (action === 'toggle-theme') cycleTheme();
    else if (action === 'toggle-terminal') toggleTerminal();
    else if (action === 'toggle-toolbar') toggleToolbar();
  };
  useEffect(() => window.localNotesNative?.onMenu((a) => menuRef.current(a)), []);
  // Lets the desktop app save open pages before it quits.
  useEffect(() => {
    window.__flushNotes = () => editorRef.current?.flush();
    // Email inbox: if its page is open here, the editor adds new entries itself (no "changed
    // elsewhere" clash, cursor stays put). Resolves false if this window can't take them.
    window.__inboxAppend = async (root, rel, md, atTop) => {
      if (!root || bridge.vaultPath !== root || pageRef.current?.path !== rel || !editorRef.current?.appendMarkdown) return false;
      return editorRef.current.appendMarkdown(md, atTop);
    };
  }, []);

  // Keep the browser tab's title in sync, so tabs are easy to tell apart.
  useEffect(() => {
    const name = page?.title || (isFolderRoute(route) ? titleOf(folderOfRoute(route)) : null);
    document.title = name ? `${name} · Local Notes` : 'Local Notes';
  }, [page?.title, route]);

  // ---- render ----
  if (vault === undefined) return <div className="loading" />;
  if (!vault) return <VaultPicker onOpened={reloadFresh} />;

  async function openVaultPath(path) {
    await flushSoon();
    try {
      const r = await api.openVault(path);
      reloadFresh(r.vault.path);
    } catch (e) {
      showError(e.message);
    }
  }

  const folderRoute = isFolderRoute(route) ? folderOfRoute(route) : null;
  const crumbPath = page?.path || folderRoute;
  const chain = crumbPath ? findChain(tree?.pages || [], crumbPath) : [];
  // A window on one loose file has no sidebar. A note from another vault (pinned here) is edited
  // in place, with a quiet note of where it lives.
  const single = !!vault.single;
  const sidebarShown = sidebarOpen && !single;
  const elsewhere = page && isElsewhere(page.path) ? { title: page.title, ...(tree?.elsewhere?.[page.path] || {}) } : null;

  return (
    <div className={`app${sidebarShown ? '' : ' sidebar-collapsed'}${single ? ' single-file' : ''}${noteMode ? ' note-mode' : ''}`} style={{ '--sidebar-w': `${sidebarW}px` }}>
      <Sidebar
        vault={vault}
        nodes={shownPages}
        currentPath={page?.path || route}
        onOpen={(p) => navigate(p)}
        onCreatePage={(folder) => createPage(null, { folder })}
        onCreateFolder={createFolder}
        onRenameFolder={renameFolder}
        onDeleteFolder={deleteFolder}
        onAddSubpage={(p) => createPage(p)}
        onDeletePage={deletePage}
        onAppendPage={appendPage}
        onSwitchVault={() => setPicker(true)}
        onSearch={() => setSearchOpen(true)}
        secretNotes={secretsAvailable ? { onNew: createSecretNote, onMakeSecret: makeSecret, onMakeRegular: makeRegular } : null}
        pins={(tree?.pins || []).filter((p) => showSecretNotes || !(secretPaths.has(p) || tree?.elsewhere?.[p]?.secret))}
        elsewhere={tree?.elsewhere || {}}
        onSetPins={setPins}
        onPinElsewhere={pinElsewhere}
        onOpenInItsVault={openInItsVault}
        onOpenVault={openVaultPath}
        notice={
          inboxStatus?.attention
            ? { label: 'Email inbox needs attention', title: inboxStatus.message, onClick: () => setInboxOpen(true) }
            : null
        }
      />
      {sidebarShown && (
        <div
          className="sidebar-resizer"
          onMouseDown={onSidebarResizeStart}
          onDoubleClick={resetSidebarW}
          title="Drag to resize · double-click to reset"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
        />
      )}
      <main className="main">
        {noteMode && (
          <button
            className={`note-pin${onTop ? ' on' : ''}`}
            onClick={toggleOnTop}
            title={onTop ? 'Stop keeping on top' : 'Keep on top of other windows'}
            aria-label="Keep on top"
            aria-pressed={onTop}
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill={onTop ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 17v5" />
              <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
            </svg>
          </button>
        )}
        <header className="topbar">
          {!single && (
          <button
            className="sidebar-toggle"
            onClick={() => toggleSidebar()}
            title={`${sidebarOpen ? 'Hide' : 'Show'} sidebar (${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+'}\\)`}
            aria-label={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
            aria-pressed={!sidebarOpen}
          >
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <path d="M9 4v16" />
              {sidebarOpen ? <path d="m15.5 10-2 2 2 2" /> : <path d="m13.5 10 2 2-2 2" />}
            </svg>
          </button>
          )}
          {single ? (
            <div className="crumbs">
              <span className="crumb-elsewhere" title={vault.file}>
                {LinkIcon}
                <span className="crumb-elsewhere-where">Not in a vault</span>
              </span>
              <span className="crumb-sep">/</span>
              <span className="crumb">{page?.title || vault.name}</span>
            </div>
          ) : elsewhere ? (
            <div className="crumbs">
              <span
                className="crumb-elsewhere"
                title={`This note lives ${elsewhere.vault ? `in the “${elsewhere.vault}” vault` : 'outside your vaults'}, not in “${vault.name}”. It's pinned here, and edits save to the original.\n${page.path}`}
              >
                {LinkIcon}
                <span className="crumb-elsewhere-where">{elsewhere.vault || 'Elsewhere'}</span>
              </span>
              <span className="crumb-sep">/</span>
              <span className="crumb">{page.title}</span>
            </div>
          ) : (
            <Breadcrumbs chain={chain} onOpen={navigate} onOpenFolder={openFolder} />
          )}
          <span className="topbar-spacer" />
          <span className={`save-status ${status}`}>
            {status === 'saving' || status === 'dirty'
              ? 'Saving…'
              : status === 'error'
                ? 'Not saved'
                : status === 'conflict'
                  ? 'Not saved — changed elsewhere'
                  : ''}
          </span>
          {page && (
            <button
              className={`topbar-icon${toolbarOn ? ' active' : ''}`}
              onClick={toggleToolbar}
              title={`${toolbarOn ? 'Hide' : 'Show'} formatting toolbar (${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌥⌘F' : 'Ctrl+Alt+F'})`}
              aria-label={toolbarOn ? 'Hide formatting toolbar' : 'Show formatting toolbar'}
              aria-pressed={toolbarOn}
            >
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 7V5h11v2" />
                <path d="M9.5 5v12" />
                <path d="M7.5 17h4" />
                <path d="M15 13h6M15 17h6" />
              </svg>
            </button>
          )}
          {page && secretPage && !secretLocked && (
            <button className="topbar-icon" onClick={lockSecret} title="Lock this secret note" aria-label="Lock secret note">
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="4" y="11" width="16" height="10" rx="2" />
                <path d="M8 11V7a4 4 0 0 1 8 0v4" />
              </svg>
            </button>
          )}
          {page && !secretPage && (
            <button
              className={`topbar-icon cmt-toggle${commentsOn ? ' active' : ''}`}
              onClick={() => showComments()}
              title={`${commentsOn ? 'Hide' : 'Show'} comments. To add one, highlight text and right-click → Comment (${/Mac|iPhone|iPad/.test(navigator.platform) ? '⇧⌘M' : 'Ctrl+Shift+M'})`}
              aria-label={commentsOn ? 'Hide comments' : 'Show comments'}
              aria-pressed={commentsOn}
            >
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
                {!commentsOn && <path d="M4 4l16 16" />}
              </svg>
            </button>
          )}
          {page && !secretLocked && <ExportMenu onExport={exportCurrent} />}
          {page && (
            <button className="topbar-icon" onClick={openHistory} title="Page history" aria-label="Page history">
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                <path d="M3 3v5h5" />
                <path d="M12 7v5l3 2" />
              </svg>
            </button>
          )}
          {terminalAvailable && (
            <button
              className={`topbar-icon${termOpen ? ' active' : ''}`}
              onClick={toggleTerminal}
              title={termOpen ? 'Hide terminal (⌃`)' : 'Open a terminal in this vault, for this page (⌃`)'}
              aria-label={termOpen ? 'Hide terminal' : 'Open terminal'}
              aria-pressed={termOpen}
            >
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2.5" y="4" width="19" height="16" rx="2" />
                <path d="m7 10 3 2.5L7 15" />
                <path d="M12.5 15H17" />
              </svg>
            </button>
          )}
          <Appearance value={appearance} onChange={changeAppearance} />
        </header>
        <div className={`toolbar-slot${toolbarOn ? '' : ' toolbar-hidden'}`} ref={setToolbarSlot} />
        <div className="scroller" ref={scrollerRef}>
          {page ? (
            <article className="page" key={page.key}>
              {conflict && (
                <div className="conflict-banner" role="alert">
                  <span>
                    <strong>This page was changed in another tab or app.</strong> Your latest edits haven't been saved.
                  </span>
                  <span className="conflict-actions">
                    <button
                      className="btn"
                      onClick={async () => {
                        await editorRef.current?.keepMine();
                        setConflict(false);
                      }}
                    >
                      Keep my version
                    </button>
                    <button className="btn" onClick={reloadPage}>
                      Load the other version
                    </button>
                  </span>
                </div>
              )}
              <PageTitle
                title={page.title}
                readOnly={single || !!elsewhere}
                autoFocus={focusTitle === page.path}
                onCommit={renamePage}
                onEnter={() => {
                  setFocusTitle(null);
                  editorRef.current?.focus('start');
                }}
              />
              {secretLocked ? (
                <SecretGate onUnlock={() => unlockSecret()} />
              ) : (
              <PageEditor
                ref={editorRef}
                page={secretPage ? { ...page, body: page.plain } : page}
                secret={secretPage}
                onStatus={onEditorStatus}
                onError={showError}
                onConflict={() => setConflict(true)}
                onNavigate={(p) => navigate(p)}
                toolbarSlot={toolbarSlot}
                commentsOn={commentsOn && !secretPage}
                onShowComments={showCommentsOn}
              />
              )}
              <div
                className="page-tail"
                onMouseDown={(e) => {
                  e.preventDefault();
                  editorRef.current?.focusEnd();
                }}
              />
            </article>
          ) : folderRoute != null ? (
            tree && (
              <FolderView
                node={findNode(shownPages, folderRoute)}
                onOpenPage={(p) => navigate(p)}
                onOpenFolder={openFolder}
                onCreatePage={() => createPage(null, { folder: folderRoute })}
                onCreateFolder={async () => {
                  const p = await createFolder(folderRoute);
                  if (p) openFolder(p);
                }}
                onRename={(name) => renameFolder(folderRoute, name)}
              />
            )
          ) : (
            tree && (
              <div className="empty">
                <p>{tree.pages.length ? 'Pick a page from the sidebar.' : 'This vault has no pages yet.'}</p>
                <div className="empty-actions">
                  <button className="btn primary" onClick={() => createPage(null)}>
                    New page
                  </button>
                  <button
                    className="btn"
                    onClick={async () => {
                      await createFolder(null);
                    }}
                  >
                    New folder
                  </button>
                </div>
              </div>
            )
          )}
        </div>
        {inboxOpen && (
          <Suspense fallback={null}>
            <InboxSettings
              currentVault={vault?.path || null}
              onOpenPage={(p) => {
                setInboxOpen(false);
                loadTree?.();
                navigate(p);
              }}
              onOpenVault={(p) => {
                setInboxOpen(false);
                openVaultPath(p);
              }}
              onClose={() => setInboxOpen(false)}
            />
          </Suspense>
        )}
        {historyPanel && page && (
          <Suspense fallback={null}>
            <PageHistory page={page} currentBody={historyPanel.body} onRestore={restoreVersion} onClose={() => setHistoryPanel(null)} onError={showError} />
          </Suspense>
        )}
        {terminalAvailable && (
          <Suspense fallback={null}>
            {termRequest && <TerminalPanel open={termOpen} request={termRequest} onClose={toggleTerminal} onError={showError} />}
          </Suspense>
        )}
      </main>
      {searchOpen && <Search hideSecret={!showSecretNotes} onClose={() => setSearchOpen(false)} onOpenPage={(p) => navigate(p)} onOpenFolder={openFolder} />}
      {folderAsk && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setFolderAsk(null)}>
          <div className="modal folder-ask" role="dialog" aria-label="Delete folder">
            <h2>Delete the folder “{titleOf(folderAsk.path)}”?</h2>
            <p className="muted">
              It has {folderAsk.count} {folderAsk.count === 1 ? 'item' : 'items'} in it. You can delete everything, or delete just the folder and
              move what's in it up into {dirname(folderAsk.path) ? `“${titleOf(dirname(folderAsk.path))}”` : 'the top level'}.
            </p>
            <div className="folder-ask-actions">
              <button className="btn" onClick={() => setFolderAsk(null)}>
                Cancel
              </button>
              <span className="spacer" />
              <button
                className="btn"
                autoFocus
                onClick={() => {
                  const p = folderAsk.path;
                  setFolderAsk(null);
                  keepFolderContents(p);
                }}
              >
                Delete folder, keep contents
              </button>
              <button
                className="btn danger"
                onClick={() => {
                  const p = folderAsk.path;
                  setFolderAsk(null);
                  removeFolder(p);
                }}
              >
                Delete folder and contents
              </button>
            </div>
          </div>
        </div>
      )}
      {pinFor && (
        <PinElsewhere
          file={pinFor.file}
          title={pinFor.title}
          currentVault={vault.single ? null : vault.path}
          onClose={() => setPinFor(null)}
          onDone={(v) => {
            setPinFor(null);
            showError(`Pinned in “${v.name}”.`);
          }}
        />
      )}
      {picker && <VaultPicker current={vault.path} onClose={() => setPicker(false)} onOpened={reloadFresh} />}
      {toast && (
        <div className="toast" onClick={() => setToast(null)}>
          {typeof toast === 'string' ? toast : toast.msg}
          {toast.action && (
            <button
              className="toast-action"
              onClick={(e) => {
                e.stopPropagation();
                toast.action.fn();
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Breadcrumbs({ chain, onOpen, onOpenFolder }) {
  return (
    <div className="crumbs">
      {chain.map((n, i) => (
        <span key={n.path} className="crumb-wrap">
          {i > 0 && <span className="crumb-sep">/</span>}
          <a
            className={`crumb${n.type === 'folder' ? ' folder' : ''}`}
            href={n.type === 'folder' ? folderHash(n.path) : pageHash(n.path)}
            title={n.type === 'folder' ? 'Folder' : n.title}
            onClick={(e) => {
              if (!isPlainClick(e)) return; // let the browser open a new tab/window
              e.preventDefault();
              if (n.type === 'folder') onOpenFolder(n.path);
              else onOpen(n.path);
            }}
          >
            {n.title}
          </a>
        </span>
      ))}
    </div>
  );
}

const FolderIcon = (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </svg>
);
const PageIcon = (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5M9 13h6M9 17h4" />
  </svg>
);

// A folder opened on its own (e.g. in a new tab): its contents as links.
function FolderView({ node, onOpenPage, onOpenFolder, onCreatePage, onCreateFolder, onRename }) {
  if (!node || node.type !== 'folder') {
    return (
      <div className="empty">
        <div className="empty-emoji">📁</div>
        <p>This folder doesn't exist anymore.</p>
      </div>
    );
  }
  const count = (n) => {
    const k = n.children.length;
    return k === 0 ? 'Empty' : `${k} item${k === 1 ? '' : 's'}`;
  };
  return (
    <article className="page folder-view">
      <div className="folder-kicker">{FolderIcon} Folder</div>
      <PageTitle title={node.title} onCommit={onRename} onEnter={() => {}} />
      <div className="folder-actions">
        <button className="btn" onClick={onCreatePage}>
          {PageIcon} New page
        </button>
        <button className="btn" onClick={onCreateFolder}>
          {FolderIcon} New folder
        </button>
      </div>
      <div className="folder-list">
        {node.children.map((c) => (
          <a
            key={c.path}
            className={`folder-item ${c.type === 'folder' ? 'is-folder' : 'is-page'}`}
            href={c.type === 'folder' ? folderHash(c.path) : pageHash(c.path)}
            onClick={(e) => {
              if (!isPlainClick(e)) return;
              e.preventDefault();
              if (c.type === 'folder') onOpenFolder(c.path);
              else onOpenPage(c.path);
            }}
          >
            <span className="folder-item-icon">{c.type === 'folder' ? FolderIcon : PageIcon}</span>
            <span className="folder-item-title">{c.title}</span>
            {c.type === 'folder' && <span className="folder-item-meta">{count(c)}</span>}
          </a>
        ))}
        {!node.children.length && <div className="folder-empty">This folder is empty.</div>}
      </div>
    </article>
  );
}

// Shows a page lives somewhere else (another vault, or a loose file): a small link arrow.
const LinkIcon = (
  <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M7 17 17 7" />
    <path d="M8 7h9v9" />
  </svg>
);

function PageTitle({ title, autoFocus, onCommit, onEnter, readOnly = false }) {
  const [value, setValue] = useState(title);
  const ref = useRef(null);
  const committed = useRef(title);

  useEffect(() => {
    setValue(title);
    committed.current = title;
  }, [title]);

  const fit = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  };
  useLayoutEffect(fit, [value]);
  // Re-fit when the layout around it changes (window width, note mode's smaller font, fonts loading).
  useEffect(() => {
    const el = ref.current;
    const ro = new ResizeObserver(() => fit());
    ro.observe(el.parentElement);
    window.addEventListener('resize', fit);
    document.fonts?.ready.then(fit);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', fit);
    };
  }, []);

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
      readOnly={readOnly}
      title={readOnly ? 'This file is renamed where it lives (in Finder or its own vault).' : undefined}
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

// A locked secret note: only its title shows until you unlock it.
function SecretGate({ onUnlock }) {
  const [busy, setBusy] = useState(false);
  const unlock = async () => {
    setBusy(true);
    try {
      await onUnlock();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="secret-gate">
      <div className="secret-gate-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="4" y="11" width="16" height="10" rx="2" />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </svg>
      </div>
      <p>This is a secret note. Its text is encrypted.</p>
      {secretsAvailable ? (
        <button className="btn primary" onClick={unlock} disabled={busy} autoFocus>
          {busy ? 'Unlocking…' : 'Unlock with Touch ID'}
        </button>
      ) : (
        <p className="muted">Open it in the Local Notes desktop app.</p>
      )}
    </div>
  );
}
