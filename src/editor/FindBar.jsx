// ⌘F / Ctrl+F: a small find bar over the top-right of the page. Enter / ⌘G = next match,
// ⇧Enter / ⇧⌘G = previous, Esc closes and leaves the current match selected.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { findState, setFind } from './find.js';

export default function FindBar({ editor }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [, setTick] = useState(0); // re-render when matches change
  const [pos, setPos] = useState(null);
  const inputRef = useRef(null);
  const openRef = useRef(false);
  openRef.current = open;

  // Keep the bar pinned to the top-right corner of the scrolling page area.
  const place = () => {
    const sc = editor?.view.dom.closest('.scroller');
    if (!sc) return;
    const r = sc.getBoundingClientRect();
    setPos({ top: r.top + 10, right: window.innerWidth - r.right + 18 });
  };
  useLayoutEffect(() => {
    if (!open) return;
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Follow edits made while the bar is open (matches move or disappear).
  useEffect(() => {
    if (!editor) return;
    const on = () => openRef.current && setTick((t) => t + 1);
    editor.on('transaction', on);
    return () => editor.off('transaction', on);
  }, [editor]);

  const step = (dir) => {
    const s = findState(editor);
    if (!s?.matches.length) return;
    setFind(editor, { current: s.current + dir });
    reveal();
  };
  const reveal = () =>
    requestAnimationFrame(() => editor.view.dom.querySelector('.find-hit.current')?.scrollIntoView({ block: 'center', behavior: 'smooth' }));

  const close = (select = true) => {
    const s = findState(editor);
    const m = s?.matches[s.current];
    setFind(editor, { query: '' });
    setOpen(false);
    if (select && m) editor.chain().setTextSelection({ from: m.from, to: m.to }).focus().run();
    else editor.commands.focus();
  };

  useEffect(() => {
    if (!editor) return;
    const onKey = (e) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'f' && !e.shiftKey) {
        e.preventDefault();
        const { from, to, empty } = editor.state.selection;
        const picked = empty ? '' : editor.state.doc.textBetween(from, to, ' ');
        const q = picked && picked.length < 200 && !picked.includes('\n') ? picked : null;
        setOpen(true);
        if (q != null) {
          setQuery(q);
          setFind(editor, { query: q });
          reveal();
        } else if (query) setFind(editor, { query });
        requestAnimationFrame(() => {
          inputRef.current?.focus();
          inputRef.current?.select();
        });
      } else if (k === 'g' && openRef.current) {
        e.preventDefault();
        step(e.shiftKey ? -1 : 1);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [editor, query]); // eslint-disable-line react-hooks/exhaustive-deps

  // Clear the highlights if the page closes with the bar open.
  useEffect(() => () => editor && !editor.isDestroyed && openRef.current && setFind(editor, { query: '' }), [editor]);

  if (!open || !editor || !pos) return null;
  const s = findState(editor);
  const n = s?.matches.length || 0;
  return (
    <div className="find-bar" style={{ top: pos.top, right: pos.right }} role="search">
      <input
        ref={inputRef}
        value={query}
        placeholder="Find in page"
        spellCheck={false}
        onChange={(e) => {
          setQuery(e.target.value);
          setFind(editor, { query: e.target.value });
          reveal();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            step(e.shiftKey ? -1 : 1);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            close(true);
          }
        }}
      />
      <span className={`find-count${query && !n ? ' none' : ''}`}>{query ? (n ? `${s.current + 1} of ${n}` : 'No matches') : ''}</span>
      <button title="Previous match (⇧Enter)" aria-label="Previous match" disabled={!n} onClick={() => step(-1)}>
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="m4 10 4-4 4 4" />
        </svg>
      </button>
      <button title="Next match (Enter)" aria-label="Next match" disabled={!n} onClick={() => step(1)}>
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      <button title="Close (Esc)" aria-label="Close find" onClick={() => close(false)}>
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="m4 4 8 8M12 4l-8 8" />
        </svg>
      </button>
    </div>
  );
}
