// Shared state the editor extensions need from the app (page index, callbacks).
// There's only ever one editor on screen, so a module-level object is enough.
export const bridge = {
  pages: [], // [{ path, title }]
  files: [], // vault-relative image paths
  currentPath: null,
  createSubpage: null, // async ({ title }) => path
  navigate: null, // (path, opts) => void
  flush: null, // async () => void
};
