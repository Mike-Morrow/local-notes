// Markdown <-> editor conversion.
//
// Files stay plain, Obsidian-friendly Markdown:
//   [[Page]] / [[Folder/Page|alias]]       -> page link chips
//   ![|420](../attachments/a.png)           -> image, 420px wide
//   ![](a.png) ![](b.png)                   -> several images in one paragraph = side-by-side row
//   ![](a.png)<!--ln:crop=x,y,w,h-->        -> non-destructive crop (fractions of the original)
//   - [ ] / - [x]                            -> to-dos
//   `🔒 Label::v1:…`                         -> secret chip (value encrypted; see src/secrets.js)
//   [[file.pdf]] / ![[file.pdf]]             -> file chip / chip with the PDF previewed below it
//   > [!toggle]- Title / > content           -> toggle block (an Obsidian foldable callout; + = open)

import MarkdownIt from 'markdown-it';
import { mediaKind } from './editor/media.js';
import { SECRET_RE, secretMarkdown } from './secrets.js';
import {
  basename,
  dirname,
  encodeMdPath,
  isExternal,
  linkTarget,
  relativePath,
  resolveFile,
  resolvePage,
  resolvePath,
  safeDecode,
} from './paths.js';

const esc = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const md = new MarkdownIt({ html: true, linkify: true, breaks: false });

md.renderer.rules.image = (tokens, idx) => {
  const t = tokens[idx];
  const src = t.attrGet('src') || '';
  const parts = (t.content || '').split('|');
  let alt = parts.shift() || '';
  let width = null;
  let crop = null;
  for (const raw of parts) {
    const s = raw.trim();
    let m;
    if ((m = s.match(/^(\d+)(?:x\d+)?$/))) width = Number(m[1]);
    else if ((m = s.match(/^crop=([\d.]+),([\d.]+),([\d.]+),([\d.]+)$/)))
      crop = { x: +m[1], y: +m[2], w: +m[3], h: +m[4] };
    else alt += `|${raw}`;
  }
  return `<img data-ln-src="${esc(src)}" alt="${esc(alt)}"${width ? ` data-width="${width}"` : ''}${
    crop ? ` data-crop="${esc(JSON.stringify(crop))}"` : ''
  }>`;
};

// Apply fn only to text that is not inside fenced or inline code.
function mapOutsideCode(text, fn) {
  const out = [];
  let buf = [];
  let fence = null;
  const flush = () => {
    if (!buf.length) return;
    const parts = buf.join('\n').split(/(`+[^`\n]*?`+)/);
    out.push(parts.map((p, i) => (i % 2 ? p : fn(p))).join(''));
    buf = [];
  };
  for (const line of text.split('\n')) {
    const m = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fence) {
      out.push(line);
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !line.trim().slice(m[1].length).trim())
        fence = null;
      continue;
    }
    if (m) {
      flush();
      fence = m[1];
      out.push(line);
      continue;
    }
    buf.push(line);
  }
  flush();
  return out.join('\n');
}

// Foldable callouts (> [!kind]- Title, then "> " content lines) become toggle blocks. They're turned
// into HTML before markdown-it runs, with the content left as Markdown so it is parsed normally.
const TOGGLE_HEAD = /^ {0,3}> ?\[!([\w-]+)\]([+-])[ \t]*(.*)$/;
function foldToggles(text, ctx) {
  const lines = text.split('\n');
  const out = [];
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const f = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      out.push(line);
      continue;
    }
    if (f) {
      fence = f[1];
      out.push(line);
      continue;
    }
    const m = line.match(TOGGLE_HEAD);
    if (!m) {
      out.push(line);
      continue;
    }
    const body = [];
    while (i + 1 < lines.length && /^ {0,3}>/.test(lines[i + 1])) body.push(lines[++i].replace(/^ {0,3}> ?/, ''));
    const title = md.renderInline(mapOutsideCode(m[3], (s) => preprocess(s, ctx))).replace(/\[/g, '&#91;');
    out.push(
      `<div data-toggle data-kind="${esc(m[1].toLowerCase())}" data-open="${m[2] === '+' ? 1 : 0}"><div data-toggle-summary>${title}</div><div data-toggle-body>`,
      '',
      foldToggles(body.join('\n'), ctx),
      '',
      '</div></div>',
      '',
    );
  }
  return out.join('\n');
}

// A [[link]] / ![[embed]] target that names a non-Markdown file (attachment).
const isFileTarget = (t) => /\.[a-z0-9]{1,5}$/i.test(t.trim()) && !/\.md$/i.test(t.trim());
const resolveAttachment = (target, ctx) => {
  const t = target.trim().replace(/\\$/, '');
  if (t.includes('/') && ctx.files.includes(t)) return t;
  return resolveFile(t, ctx.files) || t;
};
const fileChipHtml = (src, label, embed) =>
  `<a data-ln-file="${esc(src)}"${label ? ` data-label="${esc(label)}"` : ''}${embed ? ' data-embed="1"' : ''}>${esc(label || basename(src))}</a>`;

function preprocess(s, ctx) {
  // Obsidian embeds: ![[image.png|300]] -> standard image; ![[clip.mp4]] -> player;
  // ![[report.pdf]] -> file chip; ![[Note]] -> embedded page link
  s = s.replace(/!\[\[([^\]|#\n]+)((?:#[^\]|\n]*)?)(?:\|([^\]\n]*))?\]\]/g, (m, target, anchor, opt) => {
    const kind = mediaKind(target.trim());
    if (kind === 'image') {
      const file = resolveFile(target, ctx.files);
      if (!file) return m;
      return `![${opt ? `|${opt}` : ''}](${encodeMdPath(`/${file}`)})`;
    }
    if (kind === 'video' || kind === 'audio') return `<span data-ln-media="${kind}" data-src="${esc(resolveAttachment(target, ctx))}"></span>`;
    if (isFileTarget(target)) return fileChipHtml(resolveAttachment(target, ctx), opt, true);
    return linkHtml(target, anchor, opt, true, ctx);
  });
  // Crop comments travel inside the alt text until the image renderer picks them up.
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]*)\)<!--\s*ln:crop=([\d.,]+)\s*-->/g, '![$1|crop=$3]($2)');
  // Wiki links
  s = s.replace(/\[\[([^\]|#\n]+)((?:#[^\]|\n]*)?)(?:\|([^\]\n]*))?\]\]/g, (m, target, anchor, alias) =>
    isFileTarget(target) ? fileChipHtml(resolveAttachment(target, ctx), alias) : linkHtml(target, anchor, alias, false, ctx),
  );
  return s;
}

function linkHtml(target, anchor, alias, embed, ctx) {
  // Inside tables Obsidian writes [[Page\|alias]] — drop the escaping backslash.
  const t = target.trim().replace(/\\$/, '');
  if (anchor) anchor = anchor.replace(/\\$/, '');
  const path = resolvePage(t, ctx.pages);
  const attrs = [
    `data-wikilink="${esc(t)}"`,
    `data-path="${esc(path || '')}"`,
    anchor ? `data-anchor="${esc(anchor.slice(1))}"` : '',
    alias ? `data-label="${esc(alias)}"` : '',
    embed ? 'data-embed="1"' : '',
  ].join(' ');
  return `<a ${attrs}>${esc(alias || basename(t))}</a>`;
}

function resolveImageSrc(raw, ctx) {
  const decoded = safeDecode(raw);
  if (isExternal(decoded)) return raw;
  if (decoded.startsWith('/')) return decoded.slice(1);
  const rel = resolvePath(ctx.pageDir, decoded);
  if (ctx.files.includes(rel)) return rel;
  const fromRoot = resolvePath('', decoded);
  if (ctx.files.includes(fromRoot)) return fromRoot;
  return rel;
}

function imgData(img) {
  let crop = null;
  try {
    crop = JSON.parse(img.getAttribute('data-crop') || 'null');
  } catch {}
  const w = Number(img.getAttribute('data-width'));
  return { src: img.getAttribute('src') || '', alt: img.getAttribute('alt') || '', width: w > 0 ? w : null, crop, nw: null, nh: null };
}

export function markdownToHtml(body, ctx) {
  const html = md.render(mapOutsideCode(foldToggles(body || '', ctx), (s) => preprocess(s, ctx)));
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');

  doc.querySelectorAll('img[data-ln-src]').forEach((img) => {
    img.setAttribute('src', resolveImageSrc(img.getAttribute('data-ln-src'), ctx));
    img.removeAttribute('data-ln-src');
  });

  // A paragraph made only of images becomes an image block (2+ images = side by side).
  doc.querySelectorAll('p').forEach((p) => {
    const kids = [...p.childNodes].filter((n) => !(n.nodeType === 3 && !n.textContent.trim()) && n.nodeName !== 'BR');
    if (kids.length && kids.every((n) => n.nodeName === 'IMG')) {
      const div = doc.createElement('div');
      div.setAttribute('data-image-group', '');
      div.setAttribute('data-images', JSON.stringify(kids.map(imgData)));
      p.replaceWith(div);
    }
  });

  // markdown-it leaves a newline at the end of code; dropping it (and any blank lines that built up
  // there from earlier saves) keeps code blocks from growing a line on every load.
  doc.querySelectorAll('pre > code').forEach((c) => {
    c.textContent = c.textContent.replace(/\n+$/, '');
  });

  // Secrets are inline code of the form `🔒 Label::v1:<ciphertext>`.
  doc.querySelectorAll('code').forEach((c) => {
    if (c.closest('pre')) return;
    const m = SECRET_RE.exec(c.textContent);
    if (!m) return;
    const span = doc.createElement('span');
    span.setAttribute('data-secret', '');
    span.setAttribute('data-label', m[1].trim() || 'Secret');
    span.setAttribute('data-token', m[2]);
    c.replaceWith(span);
  });

  // A toggle always has at least one (possibly empty) line of content.
  doc.querySelectorAll('div[data-toggle-body]').forEach((b) => {
    if (!b.children.length) b.innerHTML = '<p></p>';
  });

  // To-do lists
  doc.querySelectorAll('ul').forEach((ul) => {
    const items = [...ul.children].filter((c) => c.nodeName === 'LI');
    const firstTexts = items.map((li) => {
      let n = li.firstChild;
      if (n?.nodeName === 'P') n = n.firstChild;
      return n?.nodeType === 3 && /^\[( |x|X)\](\s|$)/.test(n.textContent) ? n : null;
    });
    if (!items.length || firstTexts.some((n) => !n)) return;
    ul.setAttribute('data-type', 'taskList');
    items.forEach((li, i) => {
      const n = firstTexts[i];
      li.setAttribute('data-type', 'taskItem');
      li.setAttribute('data-checked', /^\[[xX]\]/.test(n.textContent) ? 'true' : 'false');
      n.textContent = n.textContent.replace(/^\[( |x|X)\]\s?/, '');
    });
  });

  // Column widths saved after a table as <!--ln:cols=120,,200-->
  doc.querySelectorAll('table').forEach((table) => {
    let n = table.nextSibling;
    while (n && n.nodeType === 3 && !n.textContent.trim()) n = n.nextSibling;
    const m = n?.nodeType === 8 && n.textContent.match(/^\s*ln:cols=([\d,]*)\s*$/);
    if (!m) return;
    const widths = m[1].split(',').map((v) => parseInt(v, 10));
    for (const row of table.rows) [...row.cells].forEach((cell, i) => widths[i] > 0 && cell.setAttribute('colwidth', String(widths[i])));
    n.remove();
  });

  return doc.body.innerHTML;
}

// ---------------------------------------------------------------------------
// Editor JSON -> Markdown
// ---------------------------------------------------------------------------

const MARK_ORDER = ['link', 'bold', 'italic', 'strike', 'code'];

function escapeText(t) {
  return t
    .replace(/[\\`*[\]]/g, '\\$&')
    .replace(/~~/g, '\\~\\~')
    .replace(/<(?=[A-Za-z/!?])/g, '\\<')
    .replace(/(^|[^A-Za-z0-9])_|_(?=$|[^A-Za-z0-9])/g, (m) => m.replace('_', '\\_'));
}

function escapeLineStart(s) {
  if (/^\d+[.)](\s|$)/.test(s)) return s.replace(/^(\d+)([.)])/, '$1\\$2');
  if (/^(#{1,6}(\s|$)|>|[-+*](\s|$)|`{3}|~{3}|={3,}\s*$|-{3,}\s*$)/.test(s)) return `\\${s}`;
  return s;
}

const sameMark = (a, b) => a.type === b.type && JSON.stringify(a.attrs || {}) === JSON.stringify(b.attrs || {});
const commonPrefix = (stack, marks) => {
  let i = 0;
  while (i < stack.length && i < marks.length && sameMark(stack[i].mark, marks[i])) i++;
  return i;
};

function openMark(mark, text) {
  switch (mark.type) {
    case 'bold':
      return { mark, open: '**', close: '**' };
    case 'italic':
      return { mark, open: '*', close: '*' };
    case 'strike':
      return { mark, open: '~~', close: '~~' };
    case 'code': {
      const longest = Math.max(0, ...(text.match(/`+/g) || []).map((r) => r.length));
      const d = '`'.repeat(longest + 1);
      const pad = longest ? ' ' : '';
      return { mark, open: d + pad, close: pad + d };
    }
    case 'link':
      return { mark, open: '[', close: `](${encodeURI(mark.attrs?.href || '').replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'))})` };
    default:
      return { mark, open: '', close: '' };
  }
}

function serializeInline(nodes = [], ctx) {
  let out = '';
  const stack = [];
  const items = nodes.map((n) => ({
    n,
    marks: (n.marks || []).filter((m) => MARK_ORDER.includes(m.type)).sort((a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type)),
  }));
  for (let i = 0; i < items.length; i++) {
    const { n } = items[i];
    let { marks } = items[i];
    let text = n.type === 'text' ? n.text : null;
    // Don't open new marks around pure whitespace.
    if (text != null && !text.trim() && !marks.some((m) => m.type === 'code')) marks = marks.slice(0, commonPrefix(stack, marks));
    const keep = commonPrefix(stack, marks);
    while (stack.length > keep) out += stack.pop().close;
    if (text != null && marks.length > keep) {
      const lead = text.match(/^\s*/)[0];
      out += lead;
      text = text.slice(lead.length);
    }
    for (let j = keep; j < marks.length; j++) {
      const m = openMark(marks[j], text || '');
      out += m.open;
      stack.push(m);
    }
    if (text != null) {
      const next = items[i + 1];
      const nextKeep = next ? commonPrefix(stack, next.marks) : 0;
      let trail = '';
      if (nextKeep < stack.length) {
        trail = text.match(/\s*$/)[0];
        text = text.slice(0, text.length - trail.length);
      }
      out += marks.some((m) => m.type === 'code') ? text : escapeText(text);
      if (trail) {
        while (stack.length > nextKeep) out += stack.pop().close;
        out += trail;
      }
    } else {
      out += serializeInlineNode(n, ctx);
    }
  }
  while (stack.length) out += stack.pop().close;
  return out;
}

function serializeInlineNode(n, ctx) {
  switch (n.type) {
    case 'hardBreak':
      return ctx.inTable ? '<br>' : '  \n';
    case 'secret':
      return secretMarkdown(n.attrs.label, n.attrs.token);
    case 'fileAttachment': {
      const { src, name, preview } = n.attrs;
      return `${preview ? '!' : ''}[[${src}${name && name !== basename(src) ? `|${name}` : ''}]]`;
    }
    case 'pageLink': {
      const { path, target, anchor, label, embed } = n.attrs;
      const t = path ? linkTarget(path, ctx.pages) : target || '';
      return `${embed ? '!' : ''}[[${t}${anchor ? `#${anchor}` : ''}${label ? `|${label}` : ''}]]`;
    }
    default:
      return n.content ? serializeInline(n.content, ctx) : '';
  }
}

const prefixLines = (s, prefix) =>
  s
    .split('\n')
    .map((l) => (l ? prefix + l : prefix.trimEnd()))
    .join('\n');

function serializeList(node, ctx, marker) {
  return (node.content || [])
    .map((item, i) => {
      const m = marker(i, item);
      const indent = ' '.repeat(/^[-*] /.test(m) ? 2 : m.length);
      const body = serializeBlocks(item.content || [], ctx, '\n');
      if (!body) return m.trimEnd();
      const [first, ...rest] = body.split('\n');
      return [m + first, ...rest.map((l) => (l ? indent + l : ''))].join('\n');
    })
    .join('\n');
}

function serializeImages(images, ctx) {
  return (images || [])
    .map((im) => {
      const p = isExternal(im.src) ? im.src : encodeMdPath(relativePath(ctx.pageDir, im.src));
      const alt = (im.alt || '').replace(/[[\]|]/g, '');
      const w = im.width ? `|${Math.round(im.width)}` : '';
      const c = im.crop;
      const crop = c ? `<!--ln:crop=${[c.x, c.y, c.w, c.h].map((v) => +v.toFixed(4)).join(',')}-->` : '';
      return `![${alt}${w}](${p})${crop}`;
    })
    .join(' ');
}

// Two lists in a row would merge into one when re-read, so alternate the bullet
// character (- / *) and the number delimiter (. / )) between neighbours.
function serializeBlock(node, ctx, prev) {
  const sameKind = (a, b) => {
    const k = (t) => (t === 'taskList' ? 'bulletList' : t);
    return a && k(a.type) === k(b.type);
  };
  const alt = sameKind(prev, node) && !(prev._alt);
  node._alt = alt;
  const bullet = alt ? '*' : '-';
  switch (node.type) {
    case 'paragraph':
      return escapeLineStart(serializeInline(node.content, ctx));
    case 'heading':
      return `${'#'.repeat(node.attrs.level)} ${serializeInline(node.content, ctx)}`;
    case 'blockquote':
      return prefixLines(serializeBlocks(node.content, ctx), '> ');
    case 'codeBlock': {
      const text = (node.content || []).map((c) => c.text).join('');
      const fence = text.includes('```') ? '~~~~' : '```';
      return `${fence}${node.attrs.language || ''}\n${text}\n${fence}`;
    }
    case 'toggle': {
      const [summary, body] = node.content || [];
      const title = serializeInline(summary?.content, ctx).replace(/\s*\n\s*/g, ' ');
      const head = `[!${node.attrs.kind || 'toggle'}]${node.attrs.open ? '+' : '-'}${title ? ` ${title}` : ''}`;
      const inner = serializeBlocks(body?.content, ctx);
      return prefixLines(inner ? `${head}\n${inner}` : head, '> ');
    }
    case 'horizontalRule':
      return '---';
    case 'bulletList':
      return serializeList(node, ctx, () => `${bullet} `);
    case 'orderedList': {
      const start = node.attrs.start ?? 1;
      return serializeList(node, ctx, (i) => `${start + i}${alt ? ')' : '.'} `);
    }
    case 'taskList':
      return serializeList(node, ctx, (i, item) => `${bullet} [${item.attrs.checked ? 'x' : ' '}] `);
    case 'imageGroup':
      return serializeImages(node.attrs.images, ctx);
    case 'mediaBlock':
      return isExternal(node.attrs.src) ? `![](${node.attrs.src})` : `![[${node.attrs.src}]]`;
    case 'table':
      return serializeTable(node, ctx);
    default:
      return node.content ? serializeBlocks(node.content, ctx) : '';
  }
}

// Tables are GitHub-style pipe tables, which Obsidian renders. Cells hold inline text only,
// so multiple lines become <br> and pipes are escaped. The first row is always the header.
function serializeCell(cell, ctx) {
  const tctx = { ...ctx, inTable: true };
  return (cell.content || [])
    .map((b) =>
      b.type === 'paragraph' || b.type === 'heading'
        ? serializeInline(b.content, tctx)
        : serializeBlock(b, tctx, null).replace(/\n/g, '<br>'),
    )
    .filter(Boolean)
    .join('<br>')
    .replace(/(^|[^\\])\|/g, '$1\\|')
    .replace(/(^|[^\\])\|/g, '$1\\|');
}

function serializeTable(node, ctx) {
  const rows = (node.content || []).map((row) => (row.content || []).map((cell) => serializeCell(cell, ctx)));
  if (!rows.length) return '';
  const cols = Math.max(...rows.map((r) => r.length));
  const line = (cells) => `| ${Array.from({ length: cols }, (_, i) => cells[i] || '').join(' | ')} |`;
  const md = [line(rows[0]), `| ${Array(cols).fill('---').join(' | ')} |`, ...rows.slice(1).map(line)].join('\n');
  // Column widths (from dragging borders) live in a hidden comment Obsidian ignores.
  const widths = Array.from({ length: cols }, (_, i) => node.content[0].content?.[i]?.attrs?.colwidth?.[0] || '');
  return widths.some(Boolean) ? `${md}\n\n<!--ln:cols=${widths.join(',')}-->` : md;
}

function serializeBlocks(nodes = [], ctx, sep = '\n\n') {
  const out = [];
  let prev = null;
  for (const n of nodes) {
    const s = serializeBlock(n, ctx, prev);
    if (s) {
      out.push(s);
      prev = n;
    }
  }
  return out.join(sep);
}

export function docToMarkdown(doc, ctx) {
  const body = serializeBlocks(doc.content || [], ctx).replace(/\s+$/, '');
  return body ? `${body}\n` : '';
}

export const makeCtx = (pagePath, pages, files) => ({ pageDir: dirname(pagePath), pages, files });
