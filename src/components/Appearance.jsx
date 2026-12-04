// The small "Appearance" popover behind the button in the top-right corner:
// mode, theme color, intensity and warmth. Changes apply live.
import { useEffect, useRef, useState } from 'react';
import { DEFAULTS, PRESETS, isDefault, presetFor, previewColors } from '../theme.js';

const MODE_LABEL = { system: 'Auto', light: 'Light', dark: 'Dark' };
const MODE_ICON = {
  system: (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="4" width="20" height="13" rx="2" />
      <path d="M8 21h8M12 17v4" />
    </svg>
  ),
  light: (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </svg>
  ),
  dark: (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z" />
    </svg>
  ),
};

// A miniature window in the theme's colors.
function Swatch({ look }) {
  const c = previewColors(look);
  return (
    <span className="ap-swatch-preview" style={{ background: c.bg }}>
      <span className="ap-sw-side" style={{ background: c.sidebar }} />
      <span className="ap-sw-lines">
        <span style={{ background: c.text }} />
        <span style={{ background: c.text, opacity: 0.45 }} />
        <span className="ap-sw-accent" style={{ background: c.accent }} />
      </span>
    </span>
  );
}

export default function Appearance({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const active = presetFor(value);
  const [customize, setCustomize] = useState(false);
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

  const set = (patch) => onChange({ ...value, ...patch });
  const warmthLabel = value.warmth === 0 ? 'Neutral' : value.warmth > 0 ? `Warm ${value.warmth}` : `Cool ${-value.warmth}`;
  const intensityLabel = value.intensity === 0 ? 'Off' : `${value.intensity}%`;
  // Picking a color while the backgrounds are untinted turns the tint on, so it's visible.
  const pickHue = (hue) => set({ hue, intensity: value.intensity === 0 ? 45 : value.intensity });

  return (
    <div className="appearance" ref={ref}>
      <button
        className={`theme-toggle${open ? ' open' : ''}`}
        onClick={() => setOpen(!open)}
        title="Appearance"
        aria-label="Appearance"
        aria-expanded={open}
      >
        {MODE_ICON[value.mode]}
      </button>
      {open && (
        <div className="appearance-pop" role="dialog" aria-label="Appearance">
          <div className="ap-presets" role="radiogroup" aria-label="Themes">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                role="radio"
                aria-checked={active?.id === p.id}
                className={`ap-preset${active?.id === p.id ? ' on' : ''}`}
                title={p.name}
                onClick={() => onChange({ ...p.look })}
              >
                <Swatch look={p.look} />
                <span className="ap-preset-name">{p.name}</span>
              </button>
            ))}
          </div>
          <button className={`ap-customize${customize ? ' open' : ''}`} onClick={() => setCustomize(!customize)} aria-expanded={customize}>
            <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="m6 4 4 4-4 4" />
            </svg>
            Customize
            {!active && <span className="ap-custom-tag">Custom</span>}
          </button>
          {customize && (
          <>
          <div className="ap-modes" role="radiogroup" aria-label="Mode">
            {['system', 'light', 'dark'].map((m) => (
              <button key={m} role="radio" aria-checked={value.mode === m} className={value.mode === m ? 'on' : ''} onClick={() => set({ mode: m })}>
                {MODE_ICON[m]}
                <span>{MODE_LABEL[m]}</span>
              </button>
            ))}
          </div>
          <label className="ap-row">
            <span className="ap-label">
              Color <span className="ap-swatch" style={{ background: 'var(--accent)' }} />
            </span>
            <input
              type="range"
              className="ap-slider ap-hue"
              min="0"
              max="360"
              value={value.hue}
              onChange={(e) => pickHue(Number(e.target.value))}
              aria-label="Theme color"
            />
          </label>
          <label className="ap-row">
            <span className="ap-label">
              Intensity <span className="ap-value">{intensityLabel}</span>
            </span>
            <input
              type="range"
              className="ap-slider ap-intensity"
              min="0"
              max="100"
              step="5"
              value={value.intensity}
              style={{ '--ap-hue': value.hue }}
              onChange={(e) => set({ intensity: Number(e.target.value) })}
              aria-label="Color intensity"
            />
          </label>
          <label className="ap-row">
            <span className="ap-label">
              Warmth <span className="ap-value">{warmthLabel}</span>
            </span>
            <input
              type="range"
              className="ap-slider ap-warmth"
              min="-100"
              max="100"
              step="5"
              value={value.warmth}
              onChange={(e) => set({ warmth: Number(e.target.value) })}
              onDoubleClick={() => set({ warmth: 0 })}
              aria-label="Warmth"
            />
          </label>
          <button
            className="ap-reset"
            disabled={isDefault(value)}
            onClick={() => set({ hue: DEFAULTS.hue, intensity: DEFAULTS.intensity, warmth: DEFAULTS.warmth })}
          >
            Reset colors
          </button>
          </>
          )}
        </div>
      )}
    </div>
  );
}
