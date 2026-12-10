// Comments beside the page, like Notion: each card sits next to the text it's about. Add one by
// highlighting text → right-click → Comment (or ⇧⌘M); Claude Code adds them with `notes-comment`.
// Reply, resolve, delete; the ⋯ menu shows resolved ones or resolves/deletes them all.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { bridge } from '../bridge.js';
import { anchorFor, docText, findRange, getMarks, setMarks } from './comments.js';

const GAP = 8;
const TOP = 44; // below the rail's header
const NEW = '__new';

function ago(iso) {
  const t = new Date(iso).getTime();
  if (!t) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d ago`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

const Who = ({ author }) => (
  <span className={`cmt-who ${author === 'claude' ? 'claude' : 'you'}`}>
    <span className="cmt-avatar" aria-hidden="true">
      {author === 'claude' ? '✦' : 'Y'}
    </span>
    {author === 'claude' ? 'Claude' : 'You'}
  </span>
);

const Icon = ({ d, size = 15 }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);
const CHECK = 'M20 6 9 17l-5-5';
const TRASH = 'M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14';
const DOTS = 'M5 12h.01M12 12h.01M19 12h.01';
const UNDO = 'M3 7v6h6M3 13a9 9 0 1 0 3-7.7L3 8';

// Grows with its text; Enter sends, Shift+Enter is a new line, Esc cancels.
function Composer({ placeholder, autoFocus, onSend, onCancel, label = 'Send' }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (autoFocus) setTimeout(() => ref.current?.focus(), 0);
  }, [autoFocus]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);
  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    const ok = await onSend(t);
    setBusy(false);
    if (ok !== false) setText('');
  };
  return (
    <div className="cmt-compose">
      <textarea
        ref={ref}
        rows={1}
        value={text}
        placeholder={placeholder}
        maxLength={5000}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onCancel?.();
          }
        }}
      />
      <button className="cmt-send" disabled={!text.trim() || busy} onClick={send} title={`${label} (Enter)`} aria-label={label}>
        <Icon d="M12 19V5M5 12l7-7 7 7" size={14} />
      </button>
    </div>
  );
}

export default function CommentsRail({ editor, path, visible, onShow, onCount }) {
  const [comments, setComments] = useState([]);
  const [showResolved, setShowResolved] = useState(false);
  const [active, setActiveState] = useState(null);
  const [draft, setDraft] = useState(null); // { from, to, anchor }
  const [menu, setMenu] = useState(false);
  const [tops, setTops] = useState({});
  const [, setTick] = useState(0);
  const railRef = useRef(null);
  const cardRefs = useRef({});
  const pathRef = useRef(path);
  pathRef.current = path;
  const commentsRef = useRef(comments);
  commentsRef.current = comments;

  const setActive = useCallback(
    (id) => {
      setActiveState(id);
      setMarks(editor, { active: id });
    },
    [editor],
  );

  const load = useCallback(() => {
    api
      .comments(pathRef.current)
      .then((r) => setComments(r.comments || []))
      .catch(() => {});
  }, []);

  const op = async (name, data) => {
    try {
      const r = await api.commentOp(pathRef.current, name, data);
      setComments(r.comments || []);
      return r.result;
    } catch (e) {
      bridge.toast?.(`Couldn't update comments: ${e.message}`);
      return undefined;
    }
  };

  // Load, and reload when comments change elsewhere (Claude Code, another tab).
  useEffect(() => {
    load();
    const onChanged = (e) => e.detail?.path === pathRef.current && load();
    window.addEventListener('ln-comments-changed', onChanged);
    return () => window.removeEventListener('ln-comments-changed', onChanged);
  }, [path, load]);

  const shown = comments.filter((c) => !c.resolved || showResolved);
  const open = comments.filter((c) => !c.resolved).length;
  useEffect(() => onCount?.(open), [open, onCount]);

  // Find each comment's text in the page (keeping highlights already being tracked).
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (!visible) {
      setMarks(editor, { ranges: {}, active: null });
      return;
    }
    const prev = getMarks(editor).ranges;
    const dt = docText(editor.state.doc);
    const ranges = {};
    for (const c of shown) {
      const old = prev[c.id];
      if (old && old.to > old.from) ranges[c.id] = old;
      else {
        const r = findRange(dt, c);
        if (r) ranges[c.id] = r;
      }
    }
    if (draft) ranges[NEW] = prev[NEW] && prev[NEW].to > prev[NEW].from ? prev[NEW] : { from: draft.from, to: draft.to };
    setMarks(editor, { ranges, active });
    setTick((n) => n + 1);
  }, [comments, showResolved, visible, draft, editor]); // eslint-disable-line react-hooks/exhaustive-deps

  // Follow edits: re-place cards, and save where moved highlights are now.
  useEffect(() => {
    if (!editor) return;
    let raf = 0;
    let save = 0;
    const onTr = ({ transaction }) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setTick((n) => n + 1));
      if (!transaction.docChanged) return;
      clearTimeout(save);
      save = setTimeout(() => {
        if (editor.isDestroyed) return;
        const { ranges } = getMarks(editor);
        const dt = docText(editor.state.doc);
        const anchors = [];
        for (const c of commentsRef.current) {
          const r = ranges[c.id];
          if (!r || r.to <= r.from) continue;
          const a = anchorFor(dt, r.from, r.to);
          if (a && (a.quote !== c.quote || a.prefix !== c.prefix || a.suffix !== c.suffix)) anchors.push({ id: c.id, ...a });
        }
        if (anchors.length) api.commentOp(pathRef.current, 'reanchor', { anchors }).then((r) => setComments(r.comments || [])).catch(() => {});
      }, 1200);
    };
    editor.on('transaction', onTr);
    return () => {
      editor.off('transaction', onTr);
      cancelAnimationFrame(raf);
      clearTimeout(save);
    };
  }, [editor]);

  // Clicking highlighted text opens its comment; clicking other text closes it.
  useEffect(() => {
    if (!editor) return;
    const dom = editor.view.dom;
    const onClick = (e) => {
      const el = e.target.closest?.('[data-cmt]');
      const id = el?.getAttribute('data-cmt');
      setActive(id && id !== NEW ? id : null);
    };
    dom.addEventListener('click', onClick);
    return () => dom.removeEventListener('click', onClick);
  }, [editor, setActive]);

  // New comment on the highlighted text (right-click → Comment, or ⇧⌘M).
  useEffect(() => {
    const onNew = () => {
      if (!editor || editor.isDestroyed) return;
      const { from, to, empty } = editor.state.selection;
      if (empty) return bridge.toast?.('Highlight some text to comment on.');
      const anchor = anchorFor(docText(editor.state.doc), from, to);
      if (!anchor) return bridge.toast?.('Highlight some text to comment on.');
      if (!visible) onShow?.();
      setActive(null);
      setDraft({ from, to, anchor });
    };
    window.addEventListener('ln-comment-new', onNew);
    return () => window.removeEventListener('ln-comment-new', onNew);
  }, [editor, visible, onShow, setActive]);

  const placed = [];
  const detached = [];
  const { ranges } = getMarks(editor);
  for (const c of shown) {
    const r = ranges[c.id];
    if (r && r.to > r.from) placed.push(c);
    else detached.push(c);
  }
  const railOn = visible && (shown.length > 0 || !!draft);

  // Make room beside the text while there are comments to show.
  useLayoutEffect(() => {
    const page = editor && !editor.isDestroyed ? editor.view.dom.closest('.page') : null;
    page?.classList.toggle('has-comments', railOn);
    return () => page?.classList.remove('has-comments');
  }, [railOn, editor]);

  // Line each card up with its text, pushing cards down (or up, around the open one) so none overlap.
  useLayoutEffect(() => {
    const rail = railRef.current;
    if (!rail || !editor || editor.isDestroyed) return;
    const base = rail.getBoundingClientRect().top;
    const size = editor.state.doc.content.size;
    const items = [...placed.map((c) => c.id), ...(draft ? [NEW] : [])]
      .map((id) => {
        const r = ranges[id];
        let y = TOP;
        try {
          if (r) y = editor.view.coordsAtPos(Math.min(r.from, size)).top - base;
        } catch {}
        return { id, y: Math.max(TOP, y), h: cardRefs.current[id]?.offsetHeight || 64 };
      })
      .sort((a, b) => a.y - b.y);
    const next = {};
    const focus = draft ? NEW : active;
    const ai = items.findIndex((x) => x.id === focus);
    const pushDown = (from) => {
      let floor = from === 0 ? TOP : next[items[from - 1].id] + items[from - 1].h + GAP;
      for (let i = from; i < items.length; i++) {
        const t = Math.max(items[i].y, floor);
        next[items[i].id] = t;
        floor = t + items[i].h + GAP;
      }
    };
    if (ai < 0) pushDown(0);
    else {
      next[items[ai].id] = items[ai].y;
      let ceil = items[ai].y;
      let fits = true;
      for (let i = ai - 1; i >= 0; i--) {
        const t = Math.min(items[i].y, ceil - items[i].h - GAP);
        if (t < TOP) fits = false;
        next[items[i].id] = t;
        ceil = t;
      }
      if (!fits) pushDown(0);
      else if (ai + 1 < items.length) pushDown(ai + 1);
    }
    let bottom = TOP;
    for (const it of items) bottom = Math.max(bottom, next[it.id] + it.h);
    next.__detached = items.length ? bottom + 24 : TOP;
    const same = Object.keys(next).length === Object.keys(tops).length && Object.keys(next).every((k) => Math.abs(next[k] - tops[k]) < 0.5);
    if (!same) setTops(next);
  });

  // Re-place cards when the window resizes or a card changes height.
  useEffect(() => {
    if (!railOn) return;
    const bump = () => setTick((n) => n + 1);
    window.addEventListener('resize', bump);
    const ro = new ResizeObserver(bump);
    if (railRef.current) {
      ro.observe(railRef.current);
      for (const el of railRef.current.querySelectorAll('.cmt-card')) ro.observe(el);
    }
    return () => {
      window.removeEventListener('resize', bump);
      ro.disconnect();
    };
  });

  // Esc closes the open card; clicking outside the menu closes it.
  useEffect(() => {
    if (!menu) return;
    const onDown = (e) => !e.target.closest?.('.cmt-menu-wrap') && setMenu(false);
    window.addEventListener('mousedown', onDown, true);
    return () => window.removeEventListener('mousedown', onDown, true);
  }, [menu]);

  if (!railOn) return null;

  // Deleting doesn't ask; the notice offers Undo, which puts them back exactly as they were.
  async function removeComments(list, msg, all = false) {
    const saved = list.map((c) => ({ ...c, replies: [...(c.replies || [])] }));
    const page = pathRef.current;
    if (saved.some((c) => c.id === active)) setActive(null);
    const done = all ? await op('clear', { which: 'all' }) : await op('delete', { id: saved[0].id });
    if (done === undefined) return;
    bridge.undoToast?.(msg, () =>
      api
        .commentOp(page, 'restore', { comments: saved })
        .then((r) => page === pathRef.current && setComments(r.comments || []))
        .catch((e) => bridge.toast?.(`Couldn't undo: ${e.message}`)),
    );
  }
  async function removeReply(c, r) {
    const page = pathRef.current;
    if ((await op('delete', { id: c.id, replyId: r.id })) === undefined) return;
    bridge.undoToast?.('Reply deleted.', () =>
      api
        .commentOp(page, 'restore', { id: c.id, reply: r })
        .then((res) => page === pathRef.current && setComments(res.comments || []))
        .catch((e) => bridge.toast?.(`Couldn't undo: ${e.message}`)),
    );
  }

  const addDraft = async (text) => {
    const r = getMarks(editor).ranges[NEW];
    const dt = docText(editor.state.doc);
    const anchor = (r && r.to > r.from && anchorFor(dt, r.from, r.to)) || draft.anchor;
    const c = await op('add', { ...anchor, text, author: 'you' });
    if (!c) return false;
    setDraft(null);
    setActive(c.id);
    return true;
  };

  const card = (c, style, isDetached) => {
    const isActive = active === c.id;
    return (
      <div
        key={c.id}
        ref={(el) => (cardRefs.current[c.id] = el)}
        className={`cmt-card${isActive ? ' active' : ''}${c.resolved ? ' resolved' : ''}`}
        style={style}
        onMouseDown={(e) => {
          if (!isActive && !e.target.closest('button, textarea')) setActive(c.id);
        }}
      >
        <div className="cmt-head">
          <Who author={c.author} />
          <span className="cmt-time">{ago(c.created)}</span>
          <span className="cmt-actions">
            <button
              className="cmt-icon"
              title={c.resolved ? 'Reopen' : 'Resolve'}
              aria-label={c.resolved ? 'Reopen' : 'Resolve'}
              onClick={() => (op(c.resolved ? 'unresolve' : 'resolve', { id: c.id }), isActive && setActive(null))}
            >
              <Icon d={c.resolved ? UNDO : CHECK} />
            </button>
            <button className="cmt-icon danger" title="Delete" aria-label="Delete comment" onClick={() => removeComments([c], 'Comment deleted.')}>
              <Icon d={TRASH} />
            </button>
          </span>
        </div>
        {isDetached && <div className="cmt-quote">“{c.quote}”</div>}
        <div className="cmt-text">{c.text}</div>
        {(c.replies || []).map((r) => (
          <div key={r.id} className="cmt-reply">
            <div className="cmt-head">
              <Who author={r.author} />
              <span className="cmt-time">{ago(r.created)}</span>
              <span className="cmt-actions">
                <button className="cmt-icon danger" title="Delete reply" aria-label="Delete reply" onClick={() => removeReply(c, r)}>
                  <Icon d="M18 6 6 18M6 6l12 12" size={13} />
                </button>
              </span>
            </div>
            <div className="cmt-text">{r.text}</div>
          </div>
        ))}
        {isActive && !c.resolved && (
          <Composer
            key={`reply-${c.id}`}
            placeholder="Reply…"
            autoFocus
            label="Reply"
            onSend={async (text) => (await op('reply', { id: c.id, text, author: 'you' })) !== undefined}
            onCancel={() => (setActive(null), editor.commands.focus())}
          />
        )}
      </div>
    );
  };

  return (
    <aside className="cmt-rail" ref={railRef} aria-label="Comments">
      <div className="cmt-rail-head">
        <span className="cmt-count">
          {open} comment{open === 1 ? '' : 's'}
          {showResolved && comments.length > open ? ` · ${comments.length - open} resolved` : ''}
        </span>
        <span className="cmt-menu-wrap">
          <button className="cmt-icon" onClick={() => setMenu((m) => !m)} title="More" aria-label="Comment options" aria-expanded={menu}>
            <Icon d={DOTS} size={17} />
          </button>
          {menu && (
            <div className="cmt-menu" role="menu">
              <button role="menuitemcheckbox" aria-checked={showResolved} onClick={() => (setShowResolved((v) => !v), setMenu(false))}>
                {showResolved ? 'Hide resolved' : 'Show resolved'}
              </button>
              <button disabled={!open} onClick={() => (op('resolve-all'), setActive(null), setMenu(false))}>
                Resolve all
              </button>
              <button
                className="danger"
                disabled={!comments.length}
                onClick={() => {
                  setMenu(false);
                  removeComments(comments, comments.length === 1 ? 'Comment deleted.' : `${comments.length} comments deleted.`, true);
                }}
              >
                Delete all comments
              </button>
            </div>
          )}
        </span>
      </div>
      {placed.map((c) => card(c, { top: tops[c.id] ?? TOP }))}
      {draft && (
        <div ref={(el) => (cardRefs.current[NEW] = el)} className="cmt-card active new" style={{ top: tops[NEW] ?? TOP }}>
          <Composer placeholder="Add a comment…" autoFocus label="Comment" onSend={addDraft} onCancel={() => (setDraft(null), editor.commands.focus())} />
        </div>
      )}
      {detached.length > 0 && (
        <div className="cmt-detached" style={{ top: tops.__detached ?? TOP }}>
          <div className="cmt-detached-head">Text no longer on the page</div>
          {detached.map((c) => card(c, null, true))}
        </div>
      )}
    </aside>
  );
}
