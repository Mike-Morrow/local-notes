// Links and "open in new tab / window" helpers.
//
// Pages and folders are real <a href="#/..."> links, so the browser's own gestures work:
//   ⌘/Ctrl-click or middle-click → new tab · ⌘⇧-click → new tab, focused · ⇧-click → new window
//   right-click → the browser's "Open link in new tab / window" menu
// Routes: "#/Folder/Page.md" is a page, "#/Folder/Sub/" (trailing slash) is a folder.
import { hashFor } from './paths.js';

export const pageHash = (path) => hashFor(path);
export const folderHash = (path) => `${hashFor(path)}/`;
export const isFolderRoute = (route) => !!route && route.endsWith('/');
export const folderOfRoute = (route) => route.replace(/\/+$/, '');

// (Keeps ?v=… so the new tab or window stays on this window's vault.)
const absolute = (hash) => `${window.location.origin}${window.location.pathname}${window.location.search}${hash}`;

// A plain left click (no modifier keys) is handled by the app; anything else is left to the
// browser so it can open a new tab or window.
export const isPlainClick = (e) => !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

export function openInNewTab(hash) {
  window.open(absolute(hash), '_blank');
}

// Scripts can't open a full browser window, only a minimal app-style one, which suits a note.
// (⇧-click a link, or right-click → "Open link in new window", for a full browser window.)
export function openInNewWindow(hash) {
  const w = Math.min(1180, window.screen.availWidth - 80);
  const h = Math.min(900, window.screen.availHeight - 80);
  const left = window.screenX + 40;
  const top = window.screenY + 40;
  window.open(absolute(hash), '_blank', `popup,width=${w},height=${h},left=${left},top=${top}`);
}
