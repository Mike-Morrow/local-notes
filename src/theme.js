// Light / dark / follow-the-system theme. Stored per device in localStorage.
const KEY = 'local-notes:theme';
export const THEMES = ['system', 'light', 'dark'];

export function getTheme() {
  try {
    const t = localStorage.getItem(KEY);
    return THEMES.includes(t) ? t : 'system';
  } catch {
    return 'system';
  }
}

export function applyTheme(mode) {
  const root = document.documentElement;
  if (mode === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', mode);
  try {
    localStorage.setItem(KEY, mode);
  } catch {}
  // Desktop app: make the window frame / title bar match.
  window.localNotesNative?.setTheme?.(mode);
}

export const nextTheme = (mode) => THEMES[(THEMES.indexOf(mode) + 1) % THEMES.length];
