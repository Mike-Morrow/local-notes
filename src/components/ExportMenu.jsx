// Top-bar "Export" button: pick PDF or HTML.
import { useEffect, useRef, useState } from 'react';

export default function ExportMenu({ onExport }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => !ref.current?.contains(e.target) && setOpen(false);
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const pick = async (format) => {
    setOpen(false);
    setBusy(true);
    try {
      await onExport(format);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="export-menu" ref={ref}>
      <button
        className={`topbar-icon${open ? ' active' : ''}${busy ? ' busy' : ''}`}
        onClick={() => !busy && setOpen((o) => !o)}
        title={busy ? 'Exporting…' : 'Export this page as PDF or HTML'}
        aria-label="Export page"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3v12" />
          <path d="m7 8 5-5 5 5" />
          <path d="M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" />
        </svg>
      </button>
      {open && (
        <div className="export-pop" role="menu">
          <div className="export-label">Export page as</div>
          <button role="menuitem" onClick={() => pick('pdf')}>
            <span className="export-ext">PDF</span>
            <span className="export-desc">For sharing and printing</span>
          </button>
          <button role="menuitem" onClick={() => pick('html')}>
            <span className="export-ext">HTML</span>
            <span className="export-desc">Opens in any browser</span>
          </button>
        </div>
      )}
    </div>
  );
}
