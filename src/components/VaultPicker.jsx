import { useEffect, useState } from 'react';
import { api } from '../api.js';

// Choose (mount) a folder as the vault: browse to an existing folder, or create a new one.
export default function VaultPicker({ current, onClose, onOpened }) {
  const [listing, setListing] = useState(null);
  const [recent, setRecent] = useState([]);
  const [newName, setNewName] = useState('');
  const [typed, setTyped] = useState('');
  const [error, setError] = useState(null);

  const go = (p) =>
    api
      .listDir(p)
      .then((l) => {
        setListing(l);
        setTyped(l.path);
        setError(null);
      })
      .catch((e) => setError(e.message));

  useEffect(() => {
    api.recentVaults().then((r) => setRecent(r.recent)).catch(() => {});
    go(current ? current.replace(/\/[^/]+$/, '') : null);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const open = async (path, create = false) => {
    try {
      const r = await api.openVault(path, create);
      onOpened(r.vault.path);
    } catch (e) {
      setError(e.message);
    }
  };

  const crumbs = listing ? listing.path.split('/').filter(Boolean) : [];
  const folderName = listing ? listing.path.split('/').pop() || '/' : '';

  return (
    <div className="modal-backdrop" onMouseDown={onClose ? (e) => e.target === e.currentTarget && onClose() : undefined}>
      <div className="modal vault-picker">
        <div className="modal-head">
          <div>
            <h2>{current ? 'Open another vault' : 'Welcome to Local Notes'}</h2>
            <p className="muted">
              A vault is just a folder of Markdown files. Pick an existing folder (an Obsidian vault works too) or make a new one.
            </p>
          </div>
          {onClose && (
            <button className="icon-btn" onClick={onClose} aria-label="Close">
              ✕
            </button>
          )}
        </div>

        {recent.length > 0 && (
          <div className="vp-recent">
            <div className="vp-label">Recent</div>
            {recent.map((r) => (
              <button key={r.path} className={`vp-recent-item${r.path === current ? ' current' : ''}`} onClick={() => open(r.path)}>
                <span className="vault-badge small">{(r.name[0] || 'V').toUpperCase()}</span>
                <span className="vp-recent-name">{r.name}</span>
                <span className="vp-recent-path">{r.path}</span>
              </button>
            ))}
          </div>
        )}

        {window.localNotesNative?.pickFolder && (
          <div className="vp-native">
            <button
              className="btn primary"
              onClick={async () => {
                const p = await window.localNotesNative.pickFolder();
                if (p) open(p);
              }}
            >
              Choose a folder…
            </button>
            <span className="muted">or browse below</span>
          </div>
        )}

        <div className="vp-label">Browse</div>
        <form
          className="vp-pathbar"
          onSubmit={(e) => {
            e.preventDefault();
            go(typed);
          }}
        >
          <input value={typed} onChange={(e) => setTyped(e.target.value)} spellCheck={false} aria-label="Folder path" />
        </form>
        {listing && (
          <>
            <div className="vp-crumbs">
              <button onClick={() => go('/')}>/</button>
              {crumbs.map((c, i) => (
                <span key={i}>
                  <button onClick={() => go(`/${crumbs.slice(0, i + 1).join('/')}`)}>{c}</button>
                  {i < crumbs.length - 1 && <span className="crumb-sep">/</span>}
                </span>
              ))}
              <span className="spacer" />
              <button onClick={() => go(listing.home)}>Home</button>
            </div>
            <div className="vp-list">
              {listing.parent && (
                <button className="vp-dir" onClick={() => go(listing.parent)}>
                  <span>↩</span> ..
                </button>
              )}
              {listing.dirs.map((d) => (
                <button key={d.path} className="vp-dir" onClick={() => go(d.path)}>
                  <span>📁</span> {d.name}
                </button>
              ))}
              {!listing.dirs.length && <div className="muted vp-none">No sub-folders</div>}
            </div>
            <div className="vp-actions">
              <button className="btn primary" onClick={() => open(listing.path)}>
                Open “{folderName}” as vault
                {listing.isVault && <span className="vp-tag">Obsidian vault</span>}
              </button>
              <form
                className="vp-new"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (newName.trim()) open(`${listing.path.replace(/\/$/, '')}/${newName.trim()}`, true);
                }}
              >
                <input placeholder="New vault name" value={newName} onChange={(e) => setNewName(e.target.value)} />
                <button className="btn" disabled={!newName.trim()}>
                  Create here
                </button>
              </form>
            </div>
          </>
        )}
        {error && <div className="vp-error">{error}</div>}
      </div>
    </div>
  );
}
