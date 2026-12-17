// Page history: earlier versions of the current page (from the vault's hidden history repo).
// Pick a version to see it as it was, or what has changed since; restore puts it back in the
// editor as a normal edit (so ⌘Z undoes it).

import { useEffect, useMemo, useState } from 'react';
import { diffWordsWithSpace } from 'diff';
import { api } from '../api.js';
import { bridge } from '../bridge.js';
import { makeCtx, markdownToHtml } from '../markdown.js';
import { fileUrl, isExternal } from '../paths.js';

function when(t) {
  const d = new Date(t);
  const now = new Date();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((day - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
  if (diffDays === 0) return `Today, ${time}`;
  if (diffDays === 1) return `Yesterday, ${time}`;
  const date = d.toLocaleDateString([], {
    weekday: diffDays < 7 ? 'long' : undefined,
    month: diffDays < 7 ? undefined : 'short',
    day: diffDays < 7 ? undefined : 'numeric',
    year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
  return `${date}, ${time}`;
}

// Read-only rendering of a version's Markdown, with images pointed at the vault.
function renderBody(body, pagePath) {
  const html = markdownToHtml(body, makeCtx(pagePath, bridge.pages, bridge.files));
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  doc.querySelectorAll('div[data-image-group]').forEach((div) => {
    let imgs = [];
    try {
      imgs = JSON.parse(div.getAttribute('data-images') || '[]');
    } catch {}
    div.replaceWith(
      ...imgs.map((im) => {
        const img = doc.createElement('img');
        img.src = isExternal(im.src) ? im.src : fileUrl(im.src);
        img.alt = im.alt || '';
        if (im.width) img.style.width = `${im.width}px`;
        return img;
      }),
    );
  });
  doc.querySelectorAll('a[data-wikilink]').forEach((a) => a.classList.add('page-link'));
  doc.querySelectorAll('a').forEach((a) => a.removeAttribute('href'));
  doc.querySelectorAll('div[data-toggle-summary]').forEach((s) => s.classList.add('history-toggle-title'));
  return doc.body.innerHTML;
}

export default function PageHistory({ page, currentBody, onRestore, onClose, onError }) {
  const [versions, setVersions] = useState(null);
  const [sel, setSel] = useState(0);
  const [bodies, setBodies] = useState({}); // version id -> body
  const [view, setView] = useState('version'); // 'version' | 'changes'

  useEffect(() => {
    let live = true;
    api
      .pageHistory(page.path)
      .then((r) => live && setVersions(r.versions))
      .catch((e) => {
        onError?.(`Couldn't load page history: ${e.message}`);
        onClose();
      });
    return () => {
      live = false;
    };
  }, [page.path]); // eslint-disable-line react-hooks/exhaustive-deps

  const v = versions?.[sel];
  useEffect(() => {
    if (!v || bodies[v.version] != null) return;
    api
      .historyVersion(v.version, page.path)
      .then((r) => setBodies((b) => ({ ...b, [v.version]: r.body })))
      .catch((e) => onError?.(`Couldn't load that version: ${e.message}`));
  }, [v]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      else if (versions?.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        setSel((i) => Math.max(0, Math.min(versions.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [versions, onClose]);

  const body = v ? bodies[v.version] : null;
  const html = useMemo(() => (body != null ? renderBody(body, page.path) : ''), [body, page.path]);
  const parts = useMemo(() => (body != null && view === 'changes' ? diffWordsWithSpace(body, currentBody) : null), [body, currentBody, view]);
  const isCurrent = body != null && body === currentBody;

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="history-modal" role="dialog" aria-label="Page history">
        <aside className="history-list">
          <div className="history-list-head">Page history</div>
          {!versions && <div className="history-empty">Loading…</div>}
          {versions?.length === 0 && <div className="history-empty">No history yet. Snapshots are taken as you edit.</div>}
          {versions?.map((ver, i) => (
            <button key={ver.version} className={`history-item${i === sel ? ' active' : ''}`} onClick={() => setSel(i)}>
              <span className="history-when">{i === 0 ? 'Current version' : when(ver.time)}</span>
              <span className="history-sub">
                {i === 0 ? when(ver.time) : ver.path !== page.path ? `as “${ver.path.replace(/^.*\//, '').replace(/\.md$/i, '')}”` : ''}
              </span>
            </button>
          ))}
        </aside>
        <section className="history-main">
          <header className="history-head">
            <div className="history-tabs" role="tablist">
              <button role="tab" aria-selected={view === 'version'} className={view === 'version' ? 'active' : ''} onClick={() => setView('version')}>
                This version
              </button>
              <button role="tab" aria-selected={view === 'changes'} className={view === 'changes' ? 'active' : ''} onClick={() => setView('changes')}>
                Changes since
              </button>
            </div>
            <span className="topbar-spacer" />
            <button className="btn primary" disabled={!v || body == null || isCurrent} onClick={() => onRestore(body)}>
              Restore this version
            </button>
            <button className="history-close" onClick={onClose} aria-label="Close" title="Close (Esc)">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </header>
          <div className="history-body">
            {body == null ? null : view === 'version' ? (
              <div className="ln-editor history-preview" dangerouslySetInnerHTML={{ __html: html }} />
            ) : isCurrent ? (
              <div className="history-empty">No changes — this is the same as the page now.</div>
            ) : (
              <pre className="history-diff">
                {parts.map((p, i) => (
                  <span key={i} className={p.added ? 'diff-add' : p.removed ? 'diff-del' : undefined}>
                    {p.value}
                  </span>
                ))}
              </pre>
            )}
          </div>
          {view === 'changes' && body != null && !isCurrent && (
            <footer className="history-legend">
              <span className="diff-del">removed since</span> <span className="diff-add">added since</span>
            </footer>
          )}
        </section>
      </div>
    </div>
  );
}
