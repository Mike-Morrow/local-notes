// Add or edit a secret. New: from the toolbar's Secret button (⌘⇧L); any selected text becomes the
// value and is replaced by the secret. Edit: click a secret's label (asks for Touch ID first).

import { useEffect, useRef, useState } from 'react';
import { cleanLabel, encryptSecret, revealSecret, secretsAvailable } from '../secrets.js';
import { bridge } from '../bridge.js';

export function openNewSecret() {
  window.dispatchEvent(new CustomEvent('ln-secret-new'));
}

export default function SecretDialog({ editor }) {
  const [state, setState] = useState(null); // { mode: 'new'|'edit', pos?, from?, to?, label, value }
  const [busy, setBusy] = useState(false);
  const labelRef = useRef(null);

  useEffect(() => {
    const onNew = () => {
      if (!editor) return;
      if (!secretsAvailable) {
        bridge.toast?.('Secrets need the Local Notes desktop app.');
        return;
      }
      const { from, to, empty } = editor.state.selection;
      const text = empty ? '' : editor.state.doc.textBetween(from, to, '\n');
      setState({ mode: 'new', from, to, label: '', value: text });
    };
    const onEdit = async (e) => {
      const { pos, label, token } = e.detail;
      const value = await revealSecret(token);
      if (value == null) return;
      setState({ mode: 'edit', pos, label, value });
    };
    window.addEventListener('ln-secret-new', onNew);
    window.addEventListener('ln-secret-edit', onEdit);
    return () => {
      window.removeEventListener('ln-secret-new', onNew);
      window.removeEventListener('ln-secret-edit', onEdit);
    };
  }, [editor]);

  useEffect(() => {
    if (state) setTimeout(() => labelRef.current?.focus(), 0);
  }, [state?.mode, state?.pos, state?.from]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!state) return null;
  const close = () => {
    setState(null);
    editor?.commands.focus();
  };
  const save = async () => {
    if (!state.value) return;
    setBusy(true);
    const token = await encryptSecret(state.value);
    setBusy(false);
    if (!token) return;
    const attrs = { label: cleanLabel(state.label), token };
    if (state.mode === 'edit') {
      editor.chain().command(({ tr }) => {
        tr.setNodeMarkup(state.pos, null, attrs);
        return true;
      }).focus().run();
    } else {
      // Add a space after the chip unless one is already there, so typing can carry on.
      const next = editor.state.doc.textBetween(state.to, Math.min(state.to + 1, editor.state.doc.content.size), '\n');
      const content = [{ type: 'secret', attrs }, ...(/^\s/.test(next) ? [] : [{ type: 'text', text: ' ' }])];
      editor.chain().focus().insertContentAt({ from: state.from, to: state.to }, content).run();
    }
    setState(null);
  };
  const remove = () => {
    editor.chain().focus().deleteRange({ from: state.pos, to: state.pos + 1 }).run();
    setState(null);
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <form
        className="modal secret-dialog"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') close();
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save();
        }}
      >
        <h2>{state.mode === 'edit' ? 'Edit secret' : 'New secret'}</h2>
        <p className="muted">
          Stored encrypted in the page. Only this Mac can unlock it, with Touch ID or your password.
        </p>
        <label className="field">
          <span>Label</span>
          <input ref={labelRef} value={state.label} placeholder="e.g. AWS access key" onChange={(e) => setState({ ...state, label: e.target.value })} />
        </label>
        <label className="field">
          <span>Secret</span>
          <textarea
            className="secret-input"
            rows={Math.min(8, Math.max(2, state.value.split('\n').length))}
            value={state.value}
            spellCheck={false}
            autoComplete="off"
            placeholder="Password, API key, recovery codes…"
            onChange={(e) => setState({ ...state, value: e.target.value })}
          />
        </label>
        <div className="secret-actions">
          {state.mode === 'edit' && (
            <button type="button" className="btn danger-text" onClick={remove}>
              Delete
            </button>
          )}
          <span className="topbar-spacer" />
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy || !state.value}>
            {state.mode === 'edit' ? 'Save' : 'Add secret'}
          </button>
        </div>
      </form>
    </div>
  );
}
