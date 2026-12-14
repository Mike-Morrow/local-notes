// Search across page names, folder names, front matter and page text (⌘P / Ctrl+P).
import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { folderHash, isPlainClick, openInNewTab, openInNewWindow, pageHash } from '../nav.js';
import { dirname } from '../paths.js';

const norm = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Wrap every occurrence of the query words in <mark>.
function Highlight({ text, terms }) {
  if (!terms.length || !text) return text || null;
  const n = norm(text);
  const marks = [];
  for (const t of terms) {
    for (let i = n.indexOf(t); i >= 0; i = n.indexOf(t, i + t.length)) marks.push([i, i + t.length]);
  }
  if (!marks.length) return text;
  marks.sort((a, b) => a[0] - b[0]);
  const out = [];
  let at = 0;
  for (const [s, e] of marks) {
    if (s < at) continue;
    if (s > at) out.push(text.slice(at, s));
    out.push(<mark key={s}>{text.slice(s, e)}</mark>);
    at = e;
  }
  out.push(text.slice(at));
  return out;
}

const WHERE = { name: 'Name', properties: 'Properties', content: 'Text' };

export default function Search({ onClose, onOpenPage, onOpenFolder, hideSecret = false }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [sel, setSel] = useState(0);
  const [loading, setLoading] = useState(false);
  const listRef = useRef(null);
  const seq = useRef(0);

  useEffect(() => {
    const query = q.trim();
    if (!query) {
      setResults([]);
      return;
    }
    const my = ++seq.current;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const r = await api.search(query);
        if (my === seq.current) {
          setResults(hideSecret ? r.results.filter((x) => !x.secret) : r.results);
          setSel(0);
        }
      } catch {
        if (my === seq.current) setResults([]);
      } finally {
        if (my === seq.current) setLoading(false);
      }
    }, 120);
    return () => clearTimeout(t);
  }, [q, hideSecret]);

  useEffect(() => {
    listRef.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const terms = [...new Set(norm(q).split(/\s+/).filter(Boolean))];
  const hashOf = (r) => (r.type === 'folder' ? folderHash(r.path) : pageHash(r.path));
  const open = (r, how = 'here') => {
    if (!r) return;
    if (how === 'tab') return openInNewTab(hashOf(r));
    if (how === 'window') return openInNewWindow(hashOf(r));
    onClose();
    if (r.type === 'folder') onOpenFolder(r.path);
    else onOpenPage(r.path);
  };

  return (
    <div className="modal-backdrop search-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="search" role="dialog" aria-label="Search">
        <div className="search-input">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            autoFocus
            placeholder="Search page names, properties and text…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSel((s) => Math.min(results.length - 1, s + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSel((s) => Math.max(0, s - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                open(results[sel], e.metaKey || e.ctrlKey ? 'tab' : e.shiftKey ? 'window' : 'here');
              }
            }}
          />
          {loading && <span className="search-spinner" />}
        </div>
        <div className="search-results" ref={listRef}>
          {results.map((r, i) => (
            <a
              key={`${r.type}:${r.path}`}
              href={hashOf(r)}
              className={`search-result${i === sel ? ' active' : ''}`}
              onMouseEnter={() => setSel(i)}
              onClick={(e) => {
                if (!isPlainClick(e)) return; // ⌘/⇧-click: browser opens a new tab/window
                e.preventDefault();
                open(r);
              }}
            >
              <span className="search-icon">{r.type === 'folder' ? '📁' : '📄'}</span>
              <span className="search-main">
                <span className="search-title">
                  <Highlight text={r.title} terms={terms} />
                  {dirname(r.path) && <span className="search-path">{dirname(r.path)}</span>}
                </span>
                {r.snippet && (
                  <span className="search-snippet">
                    <Highlight text={r.snippet} terms={terms} />
                  </span>
                )}
              </span>
              <span className="search-where">{r.where.map((w) => WHERE[w] || w).join(' · ')}</span>
            </a>
          ))}
          {q.trim() && !loading && !results.length && <div className="search-empty">No pages match “{q.trim()}”</div>}
          {!q.trim() && (
            <div className="search-empty">
              Type to search every page’s name, properties (front matter) and text.
              <div className="search-keys">
                <kbd>↑</kbd> <kbd>↓</kbd> to move · <kbd>Enter</kbd> to open · <kbd>⌘ Enter</kbd> new tab · <kbd>⇧ Enter</kbd> new window
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
