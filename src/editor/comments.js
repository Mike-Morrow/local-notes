// Comment highlights in the editor. Comments themselves live beside the page (see server/comments.js);
// here we find each comment's quote in the document, highlight it, and keep the highlight on the
// right words while the page is edited.

import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { contextAround, locate } from '../../server/anchor.js';

export const commentsKey = new PluginKey('comments');

// state: { ranges: { [id]: { from, to } }, active: id|null }
export const CommentMarks = Extension.create({
  name: 'commentMarks',
  addKeyboardShortcuts() {
    return {
      'Mod-Shift-m': () => {
        window.dispatchEvent(new CustomEvent('ln-comment-new'));
        return true;
      },
    };
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: commentsKey,
        state: {
          init: () => ({ ranges: {}, active: null }),
          apply(tr, value) {
            const meta = tr.getMeta(commentsKey);
            let v = meta ? { ...value, ...meta } : value;
            if (tr.docChanged && !meta?.ranges) {
              const ranges = {};
              for (const [id, r] of Object.entries(v.ranges)) {
                ranges[id] = { from: tr.mapping.map(r.from, 1), to: tr.mapping.map(r.to, -1) };
              }
              v = { ...v, ranges };
            }
            return v;
          },
        },
        props: {
          decorations(state) {
            const { ranges, active } = commentsKey.getState(state);
            const decos = [];
            for (const [id, r] of Object.entries(ranges)) {
              if (r.to <= r.from) continue;
              decos.push(Decoration.inline(r.from, r.to, { class: `cmt-hl${id === active ? ' active' : ''}`, 'data-cmt': id }));
            }
            return decos.length ? DecorationSet.create(state.doc, decos) : null;
          },
        },
      }),
    ];
  },
});

export const setMarks = (editor, patch) => {
  if (!editor || editor.isDestroyed) return;
  editor.view.dispatch(editor.state.tr.setMeta(commentsKey, patch).setMeta('addToHistory', false).setMeta('ln-silent', true));
};
export const getMarks = (editor) => (editor && !editor.isDestroyed ? commentsKey.getState(editor.state) : { ranges: {}, active: null });

// The document as plain text, the way server/anchor.js plain() sees Markdown: blocks joined by a
// space, chips (links, secrets, files) as a space, whitespace collapsed. `map[i]` is the document
// position of character i.
export function docText(doc) {
  let raw = '';
  const pos = [];
  const push = (ch, p) => {
    raw += ch;
    pos.push(p);
  };
  doc.descendants((node, p) => {
    if (node.isTextblock) {
      if (raw.length) push(' ', p);
      node.forEach((child, off) => {
        const start = p + 1 + off;
        if (child.isText) for (let i = 0; i < child.text.length; i++) push(child.text[i], start + i);
        else push(' ', start);
      });
      return false;
    }
    if (node.isAtom && node.isBlock) {
      if (raw.length) push(' ', p);
      return false;
    }
    return true;
  });
  let text = '';
  const map = [];
  for (let i = 0; i < raw.length; i++) {
    const ws = /\s/.test(raw[i]);
    if (ws && (!text.length || text[text.length - 1] === ' ')) continue;
    text += ws ? ' ' : raw[i];
    map.push(pos[i]);
  }
  if (text.endsWith(' ')) {
    text = text.slice(0, -1);
    map.pop();
  }
  return { text, map };
}

// Where a comment's quote is in the document, or null.
export function findRange(dt, c) {
  if (!c?.quote) return null;
  const i = locate(dt.text, c);
  if (i < 0) return null;
  return { from: dt.map[i], to: dt.map[i + c.quote.length - 1] + 1 };
}

// The anchor (quote + context) for a document range.
export function anchorFor(dt, from, to) {
  let i = 0;
  while (i < dt.map.length && dt.map[i] < from) i++;
  let j = i;
  while (j < dt.map.length && dt.map[j] < to) j++;
  let quote = dt.text.slice(i, j);
  const lead = quote.length - quote.trimStart().length;
  quote = quote.trim();
  if (!quote) return null;
  return { quote, ...contextAround(dt.text, i + lead, quote.length) };
}
