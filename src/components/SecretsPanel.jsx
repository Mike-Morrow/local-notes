// All the secrets in the vault, with the page each lives on. Reveal and copy ask for Touch ID or
// your password (then stay unlocked for a few minutes); "Lock now" ends that early.

import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { copySecret, revealSecret } from '../secrets.js';
import { titleOf } from '../paths.js';

export default function SecretsPanel({ onOpenPage, onClose, onError }) {
  const [list, setList] = useState(null);
  const [q, setQ] = useState('');
  const [shown, setShown] = useState({}); // index -> revealed value

  useEffect(() => {
    api
      .secrets()
      .then((r) => setList(r.secrets))
      .catch((e) => {
        onError?.(`Couldn't list secrets: ${e.message}`);
        onClose();
      });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (list || [])
      .map((s, i) => ({ ...s, i, page: titleOf(s.path) }))
      .filter((s) => !needle || s.label.toLowerCase().includes(needle) || s.page.toLowerCase().includes(needle));
  }, [list, q]);

  const reveal = async (s) => {
    if (shown[s.i] != null) return setShown(({ [s.i]: _, ...rest }) => rest);
    const v = await revealSecret(s.token);
    if (v != null) setShown((m) => ({ ...m, [s.i]: v }));
  };
  const lock = async () => {
    await window.localNotesNative?.secrets?.lock();
    setShown({});
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal secrets-panel" role="dialog" aria-label="Secrets">
        <div className="secrets-head">
          <h2>Secrets</h2>
          <span className="topbar-spacer" />
          <button className="btn" onClick={lock} title="Ask for Touch ID again next time">
            Lock now
          </button>
          <button className="history-close" onClick={onClose} aria-label="Close" title="Close (Esc)">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        <input className="secrets-search" autoFocus placeholder="Filter by label or page…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="secrets-list">
          {!list && <div className="history-empty">Loading…</div>}
          {list?.length === 0 && (
            <div className="history-empty">No secrets yet. In a page, use the 🔒 toolbar button (⌘⇧L) to add one.</div>
          )}
          {list?.length > 0 && !rows.length && <div className="history-empty">No matches.</div>}
          {rows.map((s) => (
            <div key={s.i} className="secrets-row">
              <div className="secrets-info">
                <div className="secrets-label">🔒 {s.label}</div>
                <button className="secrets-page" onClick={() => onOpenPage(s.path)} title={s.path}>
                  {s.page}
                </button>
                {shown[s.i] != null && <pre className="secrets-value">{shown[s.i]}</pre>}
              </div>
              <button className="btn" onClick={() => reveal(s)}>
                {shown[s.i] != null ? 'Hide' : 'Reveal'}
              </button>
              <button className="btn" onClick={() => copySecret(s.token)}>
                Copy
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
