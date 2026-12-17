// Export the open page as a PDF or a single self-contained HTML file. The page is copied as it
// looks in the editor (minus editing UI, comments and find highlights), with its images embedded,
// in the light theme. The desktop app saves through a native save dialog (and makes the PDF);
// in the browser, HTML downloads and PDF goes through the print dialog ("Save as PDF").
const native = typeof window !== 'undefined' ? window.localNotesNative : null;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// The app's own stylesheet, minus dark-mode rules (exports are always light).
function appCss() {
  const out = [];
  const keep = (rules) => {
    for (const r of rules) {
      if (r.conditionText && /prefers-color-scheme/.test(r.conditionText)) continue;
      out.push(r.cssText);
    }
  };
  for (const sheet of document.styleSheets) {
    try {
      keep(sheet.cssRules);
    } catch {
      /* not readable (another origin) */
    }
  }
  return out.join('\n');
}

const EXPORT_CSS = `
html, body, #root { height: auto !important; overflow: visible !important; }
body { background: #fff; margin: 0; }
.page { max-width: 760px; margin: 0 auto; padding: 56px 32px 64px; }
.page-title { margin-bottom: 18px; }
.ln-editor { outline: none; }
.ln-editor .toggle-summary { cursor: default; }
.ln-export-media { color: #777; font-size: 14px; margin: 8px 0; }
@media print {
  @page { margin: 16mm 15mm; }
  .page { max-width: none; padding: 0; }
  .ln-editor img { break-inside: avoid; }
  .ln-editor h1, .ln-editor h2, .ln-editor h3 { break-after: avoid; }
  .ln-editor pre, .ln-editor table, .ln-editor blockquote { break-inside: avoid; }
}
`;

const blobToDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

// A cleaned-up copy of the editor's content.
async function cleanContent(editorDom) {
  const clone = editorDom.cloneNode(true);
  // Checkbox state lives in the DOM property, not the attribute: copy it over.
  const srcBoxes = editorDom.querySelectorAll('input[type=checkbox]');
  clone.querySelectorAll('input[type=checkbox]').forEach((b, i) => {
    if (srcBoxes[i]?.checked) b.setAttribute('checked', '');
    else b.removeAttribute('checked');
    b.setAttribute('disabled', '');
  });
  const unwrap = (el) => el.replaceWith(...el.childNodes);
  clone.querySelectorAll('.cmt-hl, .find-hit').forEach(unwrap);
  clone.querySelectorAll('.just-appended, .ProseMirror-gapcursor, img.ProseMirror-separator, button, select, iframe, [data-export-skip]').forEach((el) => el.remove());
  clone.querySelectorAll('[data-ig-stop], .ig-ring').forEach((el) => el.remove());
  for (const el of [clone, ...clone.querySelectorAll('[contenteditable], [draggable], [tabindex], [spellcheck], [translate]')]) {
    for (const a of ['contenteditable', 'draggable', 'tabindex', 'spellcheck', 'translate']) el.removeAttribute(a);
  }
  clone.querySelectorAll('[data-placeholder]').forEach((el) => el.removeAttribute('data-placeholder'));
  clone.querySelectorAll('.is-empty, .is-editor-empty').forEach((el) => el.classList.remove('is-empty', 'is-editor-empty'));
  clone.querySelectorAll('.toggle').forEach((el) => el.classList.add('open'));
  clone.querySelectorAll('.ProseMirror-selectednode').forEach((el) => el.classList.remove('ProseMirror-selectednode'));
  // Video/audio can't come along: leave their names.
  clone.querySelectorAll('.media-block').forEach((el) => {
    const p = document.createElement('p');
    p.className = 'ln-export-media';
    p.textContent = el.querySelector('.media-name')?.textContent || '';
    el.replaceWith(p);
  });
  // Links to other pages and vault files don't work outside the app: keep their text.
  clone.querySelectorAll('a').forEach((a) => {
    const href = a.getAttribute('href') || '';
    if (/^(https?:|mailto:)/i.test(href)) return;
    const span = document.createElement('span');
    span.className = a.className;
    span.append(...a.childNodes);
    a.replaceWith(span);
  });
  // Embed images so the file stands alone.
  await Promise.all(
    [...clone.querySelectorAll('img')].map(async (img) => {
      img.removeAttribute('loading');
      const src = img.getAttribute('src') || '';
      if (!src || src.startsWith('data:')) return;
      try {
        const res = await fetch(new URL(src, location.href));
        if (!res.ok) throw new Error(res.statusText);
        img.setAttribute('src', await blobToDataUrl(await res.blob()));
      } catch {
        /* leave it: an external image still loads from its URL */
      }
    }),
  );
  return clone.outerHTML;
}

export async function buildExportHtml({ title, editorDom }) {
  const body = await cleanContent(editorDom);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Local Notes">
<title>${esc(title)}</title>
<style>
${appCss()}
${EXPORT_CSS}
</style>
</head>
<body>
<article class="page">
<h1 class="page-title">${esc(title)}</h1>
${body}
</article>
</body>
</html>
`;
}

const fileName = (title) => (String(title || 'Untitled').replace(/[/\\:*?"<>|]/g, '-').trim() || 'Untitled');

// Resolves to { ok: true, path } (desktop), { ok: true } (browser), or { ok: false, cancelled }.
export async function exportPage({ title, editorDom, format }) {
  const html = await buildExportHtml({ title, editorDom });
  const name = fileName(title);
  if (native?.exportPage) return native.exportPage({ format, name, html });
  if (format === 'html') {
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `${name}.html` });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return { ok: true };
  }
  // Browser PDF: print a hidden frame; the print dialog has "Save as PDF".
  const frame = Object.assign(document.createElement('iframe'), { style: 'position:fixed;width:0;height:0;border:0;right:0;bottom:0' });
  document.body.appendChild(frame);
  frame.srcdoc = html;
  await new Promise((r) => (frame.onload = r));
  frame.contentWindow.print();
  setTimeout(() => frame.remove(), 60_000);
  return { ok: true };
}

export const revealExport = (path) => native?.revealFile?.(path);
