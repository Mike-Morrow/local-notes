// Appearance: mode (system / light / dark), theme color (hue), intensity (how strongly the
// backgrounds take on that color) and warmth (cool ↔ warm). Stored per device in localStorage
// and applied as CSS variables; the defaults leave the stylesheet's original palette untouched.
import { api } from './api.js';

const KEY = 'local-notes:appearance';
const LEGACY_KEY = 'local-notes:theme';
export const MODES = ['system', 'light', 'dark'];
export const DEFAULTS = { mode: 'system', hue: 211, intensity: 0, warmth: 0 }; // hue 211 ≈ the original blue

const darkQuery = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
let current = DEFAULTS;
const listeners = new Set();
export const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

// Ready-made looks. "Default" follows the system's light/dark setting; the rest pick one.
export const PRESETS = [
  { id: 'default', name: 'Default', look: { mode: 'system', hue: 211, intensity: 0, warmth: 0 } },
  { id: 'paper', name: 'Paper', look: { mode: 'light', hue: 30, intensity: 15, warmth: 70 } },
  { id: 'sage', name: 'Sage', look: { mode: 'light', hue: 140, intensity: 55, warmth: 10 } },
  { id: 'lavender', name: 'Lavender', look: { mode: 'light', hue: 265, intensity: 55, warmth: 0 } },
  { id: 'ocean', name: 'Ocean', look: { mode: 'light', hue: 200, intensity: 45, warmth: -40 } },
  { id: 'graphite', name: 'Graphite', look: { mode: 'dark', hue: 211, intensity: 0, warmth: 0 } },
  { id: 'midnight', name: 'Midnight', look: { mode: 'dark', hue: 225, intensity: 55, warmth: -45 } },
  { id: 'forest', name: 'Forest', look: { mode: 'dark', hue: 150, intensity: 60, warmth: 0 } },
  { id: 'espresso', name: 'Espresso', look: { mode: 'dark', hue: 25, intensity: 35, warmth: 70 } },
  { id: 'plum', name: 'Plum', look: { mode: 'dark', hue: 300, intensity: 50, warmth: 10 } },
];
const sameLook = (a, b) => a.mode === b.mode && a.hue === b.hue && a.intensity === b.intensity && a.warmth === b.warmth;
export const presetFor = (a) => PRESETS.find((p) => sameLook(p.look, a)) || null;

const systemIsDark = () => !!darkQuery?.matches;
const isDarkLook = (a) => a.mode === 'dark' || (a.mode === 'system' && systemIsDark());

export const hasSavedAppearance = () => {
  try {
    return !!localStorage.getItem(KEY);
  } catch {
    return false;
  }
};

export function getAppearance() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (v && typeof v === 'object') return sanitize({ ...DEFAULTS, ...v });
  } catch {}
  let mode = DEFAULTS.mode;
  try {
    const t = localStorage.getItem(LEGACY_KEY); // from the earlier light/dark toggle
    if (MODES.includes(t)) mode = t;
  } catch {}
  return { ...DEFAULTS, mode };
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
function sanitize(a) {
  return {
    mode: MODES.includes(a.mode) ? a.mode : 'system',
    hue: clamp(Math.round(Number(a.hue) || 0), 0, 360),
    intensity: clamp(Math.round(Number(a.intensity) || 0), 0, 100),
    warmth: clamp(Math.round(Number(a.warmth) || 0), -100, 100),
  };
}

export const isDefault = (a) => a.hue === DEFAULTS.hue && a.intensity === 0 && a.warmth === 0;

// ---- color mixing ----
function hslToRgb(h, s, l) {
  s /= 100;
  l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [255 * f(0), 255 * f(8), 255 * f(4)];
}
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const css = (c) => `rgb(${c.map((v) => Math.round(v)).join(' ')})`;

// The stylesheet's original surfaces, which tints are mixed into.
const BASE = {
  light: { bg: '#ffffff', sidebar: '#f7f7f5', block: '#f7f6f3', popover: '#ffffff', text: '#37352f' },
  dark: { bg: '#191919', sidebar: '#202020', block: '#252525', popover: '#252525', text: '#d0d0d0' },
};

// CSS variables for a look; empty when it's the default, so the stylesheet's palette is used.
function variables(a, dark) {
  const vars = {};
  if (a.hue !== DEFAULTS.hue || a.intensity > 0) {
    vars['--accent'] = dark ? `hsl(${a.hue} 70% 62%)` : `hsl(${a.hue} 72% 46%)`;
    vars['--accent-soft'] = dark ? `hsl(${a.hue} 70% 62% / 0.24)` : `hsl(${a.hue} 72% 46% / 0.16)`;
  }
  if (a.intensity > 0 || a.warmth !== 0) {
    const b = BASE[dark ? 'dark' : 'light'];
    const tint = hslToRgb(a.hue, dark ? 55 : 75, dark ? 45 : 55);
    const temp = a.warmth > 0 ? hslToRgb(34, 95, 52) : hslToRgb(212, 85, 55);
    const ti = a.intensity / 100;
    const wi = Math.abs(a.warmth) / 100;
    // How much of the color each surface takes at full strength (sidebar a little more).
    const amount = dark
      ? { bg: 0.16, sidebar: 0.2, block: 0.2, popover: 0.18, text: 0.1 }
      : { bg: 0.14, sidebar: 0.22, block: 0.2, popover: 0.1, text: 0.18 };
    const surface = (key) => {
      let c = hex(b[key]);
      c = mix(c, tint, amount[key] * ti);
      c = mix(c, temp, amount[key] * 0.75 * wi);
      return css(c);
    };
    vars['--bg'] = surface('bg');
    vars['--sidebar'] = surface('sidebar');
    vars['--block-bg'] = surface('block');
    vars['--popover'] = surface('popover');
    if (!dark) vars['--text'] = surface('text');
  }
  return vars;
}

// Colors for a theme swatch (without applying anything).
export function previewColors(look) {
  const a = sanitize(look);
  const dark = isDarkLook(a);
  const v = variables(a, dark);
  const b = BASE[dark ? 'dark' : 'light'];
  return {
    bg: v['--bg'] || b.bg,
    sidebar: v['--sidebar'] || b.sidebar,
    accent: v['--accent'] || (dark ? '#2383e2' : '#2383e2'),
    text: v['--text'] || (dark ? 'rgba(255,255,255,0.81)' : b.text),
  };
}

const MANAGED = ['--accent', '--accent-soft', '--bg', '--sidebar', '--block-bg', '--popover', '--text'];

let saveTimer;
// Apply a look and remember it (this device's storage + the app's settings file, so the
// desktop and browser versions share it and it survives anything clearing local storage).
export function applyAppearance(next, { sync = true } = {}) {
  current = sanitize(next);
  const root = document.documentElement;
  if (current.mode === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', current.mode);
  const vars = variables(current, isDarkLook(current));
  for (const k of MANAGED) {
    if (vars[k]) root.style.setProperty(k, vars[k]);
    else root.style.removeProperty(k);
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {}
  window.localNotesNative?.setTheme?.(current.mode); // desktop app: window frame matches
  if (sync) {
    clearTimeout(saveTimer);
    const snapshot = current;
    saveTimer = setTimeout(() => api.savePrefs({ appearance: snapshot }).catch(() => {}), 400);
  }
  listeners.forEach((fn) => fn(current));
  return current;
}

// On startup: if this device has nothing stored (first launch, cleared storage, a new port),
// pick up the look saved in the app's settings.
export async function restoreSavedAppearance(hadSaved) {
  if (hadSaved) {
    api.savePrefs({ appearance: current }).catch(() => {}); // keep the settings file current
    return;
  }
  try {
    const { prefs } = await api.getPrefs();
    if (prefs?.appearance) applyAppearance(prefs.appearance, { sync: false });
  } catch {}
}

// Follow the Mac's appearance changes while in "system" mode.
darkQuery?.addEventListener?.('change', () => current.mode === 'system' && applyAppearance(current, { sync: false }));

export const nextMode = (mode) => MODES[(MODES.indexOf(mode) + 1) % MODES.length];
