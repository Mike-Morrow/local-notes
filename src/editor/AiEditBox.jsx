// "Edit with AI…" (right-click on highlighted text): one instruction, and the change is applied
// to just that text straight away (⌘Z / page history undo it). Bigger jobs or a conversation → Claude
// Code in the terminal.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { bridge } from '../bridge.js';
import { makeCtx } from '../markdown.js';
import { applyResult, buildResult, prepare, setTarget, stillSame } from './aiEdit.js';

const native = typeof window !== 'undefined' ? window.localNotesNative?.ai : null;

export function openAiEdit() {
  window.dispatchEvent(new CustomEvent('ln-ai-edit'));
}

export default function AiEditBox({ editor }) {
  const [box, setBox] = useState(null); // { prep, phase: 'ask'|'working'|'error', instruction, error? }
  const [instruction, setInstruction] = useState('');
  const [pos, setPos] = useState(null);
  const ref = useRef(null);
  const inputRef = useRef(null);
  const reqRef = useRef(null);
  const ctx = () => makeCtx(bridge.currentPath || '', bridge.pages, bridge.files);

  const close = (refocus = true) => {
    if (reqRef.current) native?.cancel(reqRef.current);
    reqRef.current = null;
    if (editor && !editor.isDestroyed) {
      setTarget(editor, null);
      if (refocus) editor.commands.focus();
    }
    setBox(null);
  };

  // Open from the right-click menu.
  useEffect(() => {
    const onOpen = () => {
      if (!editor || editor.isDestroyed) return;
      if (!native) return bridge.toast?.('Edit with AI needs the Local Notes desktop app.');
      if (bridge.secretPage) return bridge.toast?.("Edit with AI isn't available in secret notes (their text never leaves this Mac).");
      const prep = prepare(editor, ctx());
      if (prep.error) return bridge.toast?.(prep.error);
      setTarget(editor, { from: prep.from, to: prep.to });
      setInstruction('');
      setBox({ prep, phase: 'ask' });
    };
    window.addEventListener('ln-ai-edit', onOpen);
    return () => window.removeEventListener('ln-ai-edit', onOpen);
  }, [editor]); // eslint-disable-line react-hooks/exhaustive-deps

  // Place the box under the highlighted text (or above it if there's no room), and follow scrolling.
  useLayoutEffect(() => {
    if (!box || !editor) return;
    const place = () => {
      let start;
      let end;
      try {
        start = editor.view.coordsAtPos(Math.min(box.prep.from, editor.state.doc.content.size));
        end = editor.view.coordsAtPos(Math.min(box.prep.to, editor.state.doc.content.size));
      } catch {
        return;
      }
      const w = Math.min(420, window.innerWidth - 24);
      const h = ref.current?.offsetHeight || 44;
      const left = Math.max(12, Math.min(start.left, window.innerWidth - w - 12));
      const below = end.bottom + 8;
      const top = below + h > window.innerHeight - 12 && start.top - h - 8 > 12 ? start.top - h - 8 : Math.min(below, window.innerHeight - h - 12);
      setPos({ left, top, width: w });
    };
    place();
    const scroller = editor.view.dom.closest('.scroller');
    scroller?.addEventListener('scroll', place);
    window.addEventListener('resize', place);
    return () => {
      scroller?.removeEventListener('scroll', place);
      window.removeEventListener('resize', place);
    };
  }, [box?.phase, box?.prep, editor]);

  useEffect(() => {
    if (box?.phase === 'ask' || box?.phase === 'error') setTimeout(() => inputRef.current?.focus(), 0);
  }, [box?.phase]);

  // Esc closes; clicking elsewhere closes (and cancels a request in flight).
  useEffect(() => {
    if (!box) return;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
    };
    const onDown = (e) => ref.current && !ref.current.contains(e.target) && close(false);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onDown, true);
    };
  }, [!!box]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!box || !pos) return null;

  const run = async (text = instruction) => {
    const what = text.trim();
    if (!what) return;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    reqRef.current = id;
    setInstruction(what);
    setBox((b) => ({ ...b, phase: 'working', instruction: what, error: null }));
    const r = await native.edit(id, { text: box.prep.text, instruction: what, legend: box.prep.legend });
    if (reqRef.current !== id) return; // cancelled or superseded
    reqRef.current = null;
    if (!r.ok) return setBox((b) => b && { ...b, phase: r.cancelled ? 'ask' : 'error', error: r.error });
    const built = buildResult(editor, box.prep, r.text, ctx());
    if (built.error) return setBox((b) => b && { ...b, phase: 'error', error: built.error });
    if (!stillSame(editor, box.prep)) {
      close();
      return bridge.toast?.('The highlighted text changed while the AI was working, so nothing was changed.');
    }
    if (r.text.trim() === box.prep.text.trim()) {
      close();
      return bridge.toast?.('No changes needed.');
    }
    // Apply straight away; ⌘Z or page history undoes it.
    applyResult(editor, built.slice);
    setTarget(editor, null);
    setBox(null);
    editor.commands.focus();
    bridge.toast?.('Edited with AI. ⌘Z to undo.');
  };

  const working = box.phase === 'working';
  const stop = () => {
    native.cancel(reqRef.current);
    reqRef.current = null;
    setBox((b) => ({ ...b, phase: 'ask' }));
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  return (
    <div ref={ref} className="ai-box" style={{ left: pos.left, top: pos.top, width: pos.width }} role="dialog" aria-label="Edit with AI">
      <form
        className="ai-ask"
        onSubmit={(e) => {
          e.preventDefault();
          if (!working) run();
        }}
      >
        <input
          ref={inputRef}
          value={instruction}
          placeholder="Edit with AI…"
          onChange={(e) => {
            setInstruction(e.target.value);
            if (box.phase === 'error') setBox((b) => ({ ...b, phase: 'ask' }));
          }}
          readOnly={working}
          maxLength={1000}
        />
        {working ? (
          <button type="button" className="ai-send working" onClick={stop} title="Stop" aria-label="Stop">
            <span className="ai-spinner" aria-hidden="true" />
          </button>
        ) : (
          <button type="submit" className="ai-send" disabled={!instruction.trim()} title="Send (Enter)" aria-label="Send">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 19V5M5 12l7-7 7 7" />
            </svg>
          </button>
        )}
      </form>
      {box.phase === 'error' && <div className="ai-warn">{box.error}</div>}
    </div>
  );
}
