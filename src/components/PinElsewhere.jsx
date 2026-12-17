import { useEffect, useState } from 'react';
import { api } from '../api.js';

// "Pin to another vault": choose one of your recent vaults, and this note shows up pinned in that
// vault's sidebar. It stays where it is; editing it there edits this same file.
export default function PinElsewhere({ file, title, currentVault, onDone, onClose }) {
  const [recent, setRecent] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api
      .recentVaults()
      .then((r) => setRecent(r.recent.filter((v) => v.path !== currentVault && !file.startsWith(`${v.path}/`))))
      .catch((e) => setError(e.message));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const pin = async (v) => {
    try {
      await api.pinIn(v.path, file);
      onDone(v);
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal pin-elsewhere" role="dialog" aria-label="Pin to another vault">
        <div className="modal-head">
          <div>
            <h2>Pin “{title}” to another vault</h2>
            <p className="muted">It stays where it is. That vault shows it under Pinned, and edits there save to this same file.</p>
          </div>
        </div>
        {recent == null ? (
          <p className="muted">Loading…</p>
        ) : recent.length ? (
          <div className="vp-recent">
            {recent.map((v) => (
              <button key={v.path} className="vp-recent-item" onClick={() => pin(v)}>
                <span className="vault-badge small">{(v.name[0] || 'V').toUpperCase()}</span>
                <span className="vp-recent-name">{v.name}</span>
                <span className="vp-recent-path">{v.path}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="muted">No other vaults yet. Open another vault once (File › Open Vault…) and it will be listed here.</p>
        )}
        {error && <div className="vp-error">{error}</div>}
        <div className="vp-actions">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
