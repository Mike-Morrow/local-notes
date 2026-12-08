// Embedded terminal (desktop app only): a panel along the bottom of the window running your shell
// in the vault folder. It carries the page it was opened on ($LOCAL_NOTES_FILE, and the context
// handed to Claude Code); that only changes when you open the terminal again from another page.

import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import { subscribe } from '../theme.js';

const native = typeof window !== 'undefined' ? window.localNotesNative?.terminal : null;

const HEIGHT_KEY = 'local-notes:terminal-height';
const MIN_H = 120;
const DEFAULT_H = 280;

// Which model Claude Code starts with. The alias always means that family's latest model; the
// choice applies to this launch only (your own Claude Code settings are left alone).
const MODELS = [
  { id: 'haiku', name: 'Haiku', note: 'Fast: formatting, cleanup, small edits' },
  { id: '', name: 'Claude’s default', note: 'Your usual Claude Code model' },
];

const LIGHT_ANSI = {
  black: '#24292f', red: '#cf222e', green: '#116329', yellow: '#7d4e00', blue: '#0969da', magenta: '#8250df', cyan: '#1b7c83', white: '#6e7781',
  brightBlack: '#57606a', brightRed: '#a40e26', brightGreen: '#1a7f37', brightYellow: '#633c01', brightBlue: '#218bff', brightMagenta: '#a475f9', brightCyan: '#3192aa', brightWhite: '#8c959f',
};
const DARK_ANSI = {
  black: '#3b3b3b', red: '#ff7b72', green: '#7ee787', yellow: '#e3b341', blue: '#79c0ff', magenta: '#d2a8ff', cyan: '#56d4dd', white: '#c9d1d9',
  brightBlack: '#8b949e', brightRed: '#ffa198', brightGreen: '#a5f0a5', brightYellow: '#f2cc60', brightBlue: '#a5d6ff', brightMagenta: '#e2c5ff', brightCyan: '#87e6ec', brightWhite: '#f0f6fc',
};

// Colors follow the app's appearance. The panel's own (slightly offset) background is used, so
// the terminal reads as a separate surface from the page.
// Mixed colors come back as e.g. color(srgb …), which xterm can't read: let a canvas resolve them.
function toRgb(color) {
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}

function themeFor(el) {
  const css = getComputedStyle(document.documentElement);
  const v = (k) => css.getPropertyValue(k).trim();
  const [r, g, b] = toRgb(getComputedStyle(el).backgroundColor || '#f4f4f2');
  const bg = `rgb(${r}, ${g}, ${b})`;
  const dark = 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
  return {
    background: bg,
    foreground: v('--text') || (dark ? '#e6e6e6' : '#37352f'),
    cursor: v('--accent') || '#2383e2',
    cursorAccent: bg,
    selectionBackground: v('--accent-soft') || 'rgba(35,131,226,.25)',
    ...(dark ? DARK_ANSI : LIGHT_ANSI),
  };
}

const icon = (d) => (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    {d}
  </svg>
);

/**
 * open      – whether the panel is showing
 * request   – { n, ctx } changes every time the terminal is toggled on; ctx = { key, target, kind, title }
 * onClose   – hide the panel
 */
export default function TerminalPanel({ open, request, onClose, onError }) {
  const hostRef = useRef(null);
  const termRef = useRef(null);
  const fitRef = useRef(null);
  const sessionRef = useRef(null); // { id, ctx, alive }
  const [session, setSession] = useState(null); // for the header
  const [modelMenu, setModelMenu] = useState(false);
  const modelRef = useRef(null);
  useEffect(() => {
    if (!modelMenu) return;
    const onDown = (e) => modelRef.current && !modelRef.current.contains(e.target) && setModelMenu(false);
    const onKey = (e) => e.key === 'Escape' && setModelMenu(false);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [modelMenu]);
  const [height, setHeight] = useState(() => {
    const h = Number(localStorage.getItem(HEIGHT_KEY));
    return h >= MIN_H ? h : DEFAULT_H;
  });
  // Hiding the terminal (or double-clicking its top edge) puts it back to the default height.
  const resetHeight = () => {
    setHeight(DEFAULT_H);
    try {
      localStorage.removeItem(HEIGHT_KEY);
    } catch {}
  };
  useEffect(() => {
    if (!open) resetHeight();
  }, [open]);

  // Create the terminal once; it stays mounted (just hidden) so scrollback survives toggling.
  useEffect(() => {
    if (!native || !hostRef.current) return;
    const term = new Terminal({
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--mono').trim() || 'Menlo, monospace',
      fontSize: 13,
      lineHeight: 1.2,
      cursorBlink: true,
      allowProposedApi: true,
      macOptionIsMeta: true,
      scrollback: 5000,
      theme: themeFor(hostRef.current.closest('.terminal-panel')),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon((e, uri) => window.open(uri, '_blank')));
    term.open(hostRef.current);
    termRef.current = term;
    fitRef.current = fit;

    // macOS Terminal-style shortcuts. Returning false stops xterm from also handling the key.
    const send = (seq) => {
      const s = sessionRef.current;
      if (s?.alive) native.write(s.id, seq);
    };
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true;
      const cmd = e.metaKey && !e.ctrlKey;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const only = (mods) => ['metaKey', 'altKey', 'shiftKey', 'ctrlKey'].every((m) => !!e[m] === mods.includes(m));
      const run = (fn) => {
        e.preventDefault();
        fn();
        return false;
      };
      if (cmd && only(['metaKey']) && key === 'k') return run(() => term.clear()); // clear screen + scrollback
      if (cmd && only(['metaKey']) && key === 'c' && term.hasSelection()) {
        // Copy the terminal's selection (with nothing selected, ⌘C does nothing — use ⌃C to interrupt).
        return run(() => navigator.clipboard.writeText(term.getSelection()).catch(() => {}));
      }
      if (cmd && only(['metaKey']) && key === 'a') return run(() => term.selectAll());
      if (cmd && only(['metaKey']) && key === 'ArrowLeft') return run(() => send('\x01')); // start of line
      if (cmd && only(['metaKey']) && key === 'ArrowRight') return run(() => send('\x05')); // end of line
      if (cmd && only(['metaKey']) && key === 'Backspace') return run(() => send('\x15')); // delete to line start
      if (only(['altKey']) && key === 'ArrowLeft') return run(() => send('\x1bb')); // word left
      if (only(['altKey']) && key === 'ArrowRight') return run(() => send('\x1bf')); // word right
      if (only(['altKey']) && key === 'Backspace') return run(() => send('\x17')); // delete word
      if (only(['shiftKey']) && key === 'Enter') return run(() => send('\x1b\r')); // new line (e.g. in Claude Code)
      if (cmd && only(['metaKey']) && key === 'ArrowUp') return run(() => term.scrollToTop());
      if (cmd && only(['metaKey']) && key === 'ArrowDown') return run(() => term.scrollToBottom());
      return true;
    });

    const offData = native.onData((id, data) => {
      if (sessionRef.current?.id === id) term.write(data);
    });
    const offExit = native.onExit((id) => {
      const s = sessionRef.current;
      if (s?.id !== id) return;
      s.alive = false;
      setSession({ ...s });
      term.write('\r\n\x1b[2m[Session ended — press Enter to start a new one]\x1b[0m\r\n');
    });
    term.onData((data) => {
      const s = sessionRef.current;
      if (s?.alive) native.write(s.id, data);
      else if (s && data === '\r') start(s.ctx);
    });
    term.onResize(({ cols, rows }) => {
      const s = sessionRef.current;
      if (s?.alive) native.resize(s.id, cols, rows);
    });

    const ro = new ResizeObserver(() => {
      if (hostRef.current?.offsetParent) fit.fit();
    });
    ro.observe(hostRef.current);
    const retheme = () => {
      term.options.theme = themeFor(hostRef.current.closest('.terminal-panel'));
    };
    const offTheme = subscribe(() => requestAnimationFrame(retheme));
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', retheme);
    return () => {
      offTheme();
      mq.removeEventListener('change', retheme);
      offData();
      offExit();
      ro.disconnect();
      if (sessionRef.current?.alive) native.kill(sessionRef.current.id);
      term.dispose();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async (ctx) => {
    const term = termRef.current;
    if (!term) return;
    const old = sessionRef.current;
    if (old?.alive) native.kill(old.id);
    sessionRef.current = null;
    term.reset();
    try {
      fitRef.current?.fit();
      const r = await native.start({ target: ctx.target, kind: ctx.kind, title: ctx.title, cols: term.cols, rows: term.rows });
      sessionRef.current = { id: r.id, ctx, alive: true, file: r.file };
      setSession({ ...sessionRef.current });
      native.resize(r.id, term.cols, term.rows);
    } catch (e) {
      onError?.(`Couldn't start the terminal: ${e.message}`);
    }
  };

  // Each time the terminal is toggled on: keep the session if it's for the same page,
  // otherwise start a new one carrying the current page.
  useEffect(() => {
    if (!request || !termRef.current) return;
    const s = sessionRef.current;
    if (!s || !s.alive || s.ctx.key !== request.ctx.key) start(request.ctx);
    requestAnimationFrame(() => {
      fitRef.current?.fit();
      termRef.current?.focus();
    });
  }, [request]); // eslint-disable-line react-hooks/exhaustive-deps

  // Drag the top edge to resize.
  const onResizeStart = (e) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = height;
    const max = () => window.innerHeight - 160;
    let h = startH;
    const move = (ev) => {
      h = Math.min(max(), Math.max(MIN_H, startH + (startY - ev.clientY)));
      setHeight(h);
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.classList.remove('resizing-terminal');
      try {
        localStorage.setItem(HEIGHT_KEY, String(Math.round(h)));
      } catch {}
    };
    document.body.classList.add('resizing-terminal');
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const startClaude = (m) => {
    const s = sessionRef.current;
    if (!s?.alive) return;
    // The page context travels in an environment variable, so nothing needs quoting here.
    // Model ids come from MODELS only, so they're safe to put on the command line.
    const flag = MODELS.some((x) => x.id === m) && m ? ` --model ${m}` : '';
    native.write(s.id, `claude${flag} --append-system-prompt "$LOCAL_NOTES_CONTEXT"\r`);
    termRef.current?.focus();
  };
  const pickModel = (m) => {
    setModelMenu(false);
    startClaude(m);
  };

  // End the session and everything running in it, and hide the panel. Opening the terminal again starts fresh.
  const killSession = () => {
    const s = sessionRef.current;
    sessionRef.current = null;
    setSession(null);
    if (s?.alive) native.kill(s.id);
    termRef.current?.reset();
    onClose();
  };

  if (!native) return null;
  const ctx = session?.ctx;
  return (
    <section className="terminal-panel" style={{ height, display: open ? undefined : 'none' }} aria-label="Terminal">
      <div className="terminal-resizer" onMouseDown={onResizeStart} onDoubleClick={resetHeight} title="Drag to resize · double-click to reset" />
      <header className="terminal-head">
        <span className="terminal-title">
          {icon(<><path d="m4 17 6-5-6-5" /><path d="M12 19h8" /></>)}
          Terminal
        </span>
        {ctx && (
          <span className="terminal-context" title={session?.file || 'Vault folder'}>
            {ctx.kind === 'none' ? 'Vault' : ctx.title}
          </span>
        )}
        <span className="topbar-spacer" />
        <div className="terminal-split" ref={modelRef}>
          <button
            className={`terminal-btn${modelMenu ? ' active' : ''}`}
            onClick={() => setModelMenu((o) => !o)}
            disabled={!session?.alive}
            title="Start Claude Code here (choose a model), told which page you opened the terminal from"
            aria-haspopup="menu"
            aria-expanded={modelMenu}
          >
            Claude Code
          </button>
          {modelMenu && (
            <div className="terminal-menu" role="menu">
              <div className="terminal-menu-head">Choose a model to start Claude Code</div>
              {MODELS.map((m) => (
                <button key={m.id || 'default'} role="menuitem" className="terminal-menu-item" onClick={() => pickModel(m.id)}>
                  <span>
                    <span className="terminal-menu-name">{m.name}</span>
                    <span className="terminal-menu-note">{m.note}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        <button
          className="terminal-btn icon kill"
          onClick={killSession}
          title="End terminal: quits Claude Code and anything else running in it, and closes the panel"
          aria-label="End terminal"
        >
          {icon(<path d="M18 6 6 18M6 6l12 12" />)}
        </button>
        <button className="terminal-btn icon" onClick={onClose} title="Hide terminal (⌃`)" aria-label="Hide terminal">
          {icon(<path d="m6 9 6 6 6-6" />)}
        </button>
      </header>
      <div className="terminal-host">
        <div className="terminal-mount" ref={hostRef} />
      </div>
    </section>
  );
}
