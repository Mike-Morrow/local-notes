// Find in this page (⌘F / Ctrl+F): highlights every match of the query in the editor and marks
// the current one. Matches are case-insensitive and stay within one paragraph/heading/cell.
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export const findKey = new PluginKey('ln-find');

function search(doc, query) {
  const out = [];
  const q = query.toLowerCase();
  if (!q) return out;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    // The block's text, with the document position of each character.
    let text = '';
    const at = [];
    node.forEach((child, off) => {
      if (child.isText) {
        text += child.text;
        for (let i = 0; i < child.text.length; i++) at.push(pos + 1 + off + i);
      } else {
        text += '￼';
        at.push(pos + 1 + off);
      }
    });
    const lower = text.toLowerCase();
    for (let i = lower.indexOf(q); i >= 0; i = lower.indexOf(q, i + q.length)) {
      out.push({ from: at[i], to: at[i + q.length - 1] + 1 });
    }
    return false;
  });
  return out;
}

const decorate = (doc, matches, current) =>
  DecorationSet.create(
    doc,
    matches.map((m, i) => Decoration.inline(m.from, m.to, { class: i === current ? 'find-hit current' : 'find-hit' })),
  );

export const FindInPage = Extension.create({
  name: 'findInPage',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: findKey,
        state: {
          init: () => ({ query: '', matches: [], current: -1, deco: DecorationSet.empty }),
          apply(tr, prev, _old, state) {
            const meta = tr.getMeta(findKey);
            if (!meta && !tr.docChanged) return prev;
            const query = meta && 'query' in meta ? meta.query : prev.query;
            if (!query) return { query: '', matches: [], current: -1, deco: DecorationSet.empty };
            const matches = search(state.doc, query);
            let current = meta && 'current' in meta ? meta.current : prev.current;
            if (meta && 'query' in meta && !('current' in meta)) {
              // New query: the first match at or after the cursor.
              const from = state.selection.from;
              current = matches.findIndex((m) => m.to >= from);
              if (current < 0) current = matches.length ? 0 : -1;
            }
            if (matches.length) current = ((current % matches.length) + matches.length) % matches.length;
            else current = -1;
            return { query, matches, current, deco: decorate(state.doc, matches, current) };
          },
        },
        props: {
          decorations: (state) => findKey.getState(state).deco,
        },
      }),
    ];
  },
});

export const findState = (editor) => (editor ? findKey.getState(editor.state) : null);
export const setFind = (editor, data) => editor.view.dispatch(editor.state.tr.setMeta(findKey, data).setMeta('ln-silent', true));
