// "Edit with AI" for highlighted text: what's sent, and how the answer is put back.
//
// Scope is enforced here, not left to the AI:
//  - Only the highlighted passage is sent. Anything the AI shouldn't see or can't recreate —
//    secrets, images, files, links to pages — is swapped for a ⟦n⟧ marker first.
//  - The answer must keep every marker exactly once; otherwise it's refused.
//  - The answer only ever replaces the highlighted range (tracked as you type elsewhere), and only
//    if that text is unchanged since you asked.

import { Extension } from '@tiptap/core';
import { DOMParser as PMDOMParser, Fragment, Slice } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { docToMarkdown, markdownToHtml } from '../markdown.js';
import { titleOf } from '../paths.js';

const MARKER_RE = /⟦(\d+)⟧/g;

// Keeps the highlighted range visible (and tracked through other edits) while the AI box is open.
export const aiTargetKey = new PluginKey('aiTarget');
export const AiTarget = Extension.create({
  name: 'aiTarget',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: aiTargetKey,
        state: {
          init: () => null,
          apply(tr, value) {
            const meta = tr.getMeta(aiTargetKey);
            if (meta !== undefined) return meta;
            if (!value || !tr.docChanged) return value;
            return { from: tr.mapping.map(value.from, 1), to: tr.mapping.map(value.to, -1) };
          },
        },
        props: {
          decorations(state) {
            const v = aiTargetKey.getState(state);
            if (!v || v.to <= v.from) return null;
            return DecorationSet.create(state.doc, [Decoration.inline(v.from, v.to, { class: 'ai-target' })]);
          },
        },
      }),
    ];
  },
});

export const setTarget = (editor, range) => editor.view.dispatch(editor.state.tr.setMeta(aiTargetKey, range).setMeta('addToHistory', false));
export const getTarget = (editor) => aiTargetKey.getState(editor.state);

function describe(node) {
  const a = node.attrs || {};
  switch (node.type) {
    case 'pageLink':
      return `a link to the page “${a.label || (a.path ? titleOf(a.path) : a.target || 'another page')}”`;
    case 'secret':
      return 'a secret (its value is hidden)';
    case 'fileAttachment':
      return `an attached file${a.name || a.src ? ` (${a.name || String(a.src).split('/').pop()})` : ''}`;
    case 'mediaBlock':
      return `a ${a.kind || 'video'}`;
    case 'imageGroup':
      return 'an image';
    default:
      return 'an embedded item';
  }
}

// What a marker looks like in the preview.
function chipLabel(node) {
  const a = node.attrs || {};
  switch (node.type) {
    case 'pageLink':
      return `↗ ${a.label || (a.path ? titleOf(a.path) : a.target || 'page')}`;
    case 'secret':
      return `🔒 ${a.label || 'Secret'}`;
    case 'fileAttachment':
      return `📎 ${a.name || String(a.src || 'file').split('/').pop()}`;
    case 'mediaBlock':
      return `▶ ${a.kind || 'video'}`;
    case 'imageGroup':
      return '🖼 image';
    default:
      return '◆ item';
  }
}

/**
 * The highlighted passage, ready to send.
 * Returns { error } or { from, to, text, legend, items, original, lead, trail }.
 */
export function prepare(editor, ctx) {
  const { state } = editor;
  const sel = state.selection;
  if (!(sel instanceof TextSelection) || sel.empty) return { error: 'Highlight some text first.' };
  const { from, to } = sel;
  const doc = state.doc;
  const $from = doc.resolve(from);
  const $to = doc.resolve(to);
  const inline = $from.parent === $to.parent && $from.parent.isTextblock;
  const schema = state.schema;

  const items = [];
  const isAtom = (t) => t !== 'hardBreak' && t !== 'text' && !!schema.nodes[t]?.spec.atom;
  const mapContent = (list) =>
    (list || []).map((n) => {
      if (isAtom(n.type)) {
        items.push(n);
        const marker = { type: 'text', text: `⟦${items.length}⟧` };
        return schema.nodes[n.type].isInline ? marker : { type: 'paragraph', content: [marker] };
      }
      return n.content ? { ...n, content: mapContent(n.content) } : n;
    });

  let blocks;
  if (inline) {
    const content = $from.parent.slice($from.parentOffset, $to.parentOffset).content.toJSON() || [];
    blocks = [{ type: 'paragraph', content: mapContent(content) }];
  } else {
    blocks = mapContent(doc.slice(from, to).content.toJSON() || []);
  }
  const plain = doc.textBetween(from, to, '\n', '￼');
  if (/⟦\d+⟧/.test(plain)) return { error: 'The highlighted text contains ⟦n⟧ markers, which this feature uses itself.' };
  const text = docToMarkdown({ type: 'doc', content: blocks }, ctx).replace(/\n+$/, '');
  if (!text.trim() && !items.length) return { error: 'Highlight some text first.' };
  return {
    from,
    to,
    inline,
    text,
    items,
    legend: items.map((n, i) => ({ marker: `⟦${i + 1}⟧`, what: describe(n) })),
    labels: items.map(chipLabel),
    original: JSON.stringify(doc.slice(from, to).toJSON()),
    // Spaces at the edges of an in-line highlight are kept, so words don't run together.
    lead: inline ? /^\s*/.exec(plain)[0] : '',
    trail: inline ? /\s*$/.exec(plain)[0] : '',
  };
}

/**
 * Turn the AI's answer back into editor content, putting the protected items back.
 * Returns { error } or { slice }.
 */
export function buildResult(editor, prep, answer, ctx) {
  const schema = editor.state.schema;
  const used = new Map();
  for (const m of answer.matchAll(MARKER_RE)) used.set(m[1], (used.get(m[1]) || 0) + 1);
  for (const [n, count] of used) {
    const i = Number(n);
    if (i < 1 || i > prep.items.length) return { error: `The AI invented an item (⟦${n}⟧) that isn't in your text, so nothing was changed.` };
    if (count > 1) return { error: `The AI repeated ${prep.labels[i - 1]}, so nothing was changed.` };
  }
  const missing = prep.items.map((_, i) => i + 1).filter((i) => !used.has(String(i)));
  if (missing.length) {
    return { error: `The AI left out ${missing.map((i) => prep.labels[i - 1]).join(', ')}, so nothing was changed. Try again, or rephrase.` };
  }

  const el = document.createElement('div');
  el.innerHTML = answer.trim() ? markdownToHtml(answer, ctx) : '';
  const json = PMDOMParser.fromSchema(schema).parse(el).toJSON();
  let problem = null;

  const restore = (list) => {
    const out = [];
    for (const n of list || []) {
      if (n.type === 'text') {
        const parts = n.text.split(/(⟦\d+⟧)/);
        for (const part of parts) {
          const m = /^⟦(\d+)⟧$/.exec(part);
          if (!m) {
            if (part) out.push({ ...n, text: part });
            continue;
          }
          const item = prep.items[Number(m[1]) - 1];
          if (!schema.nodes[item.type].isInline) problem = `The AI moved ${prep.labels[Number(m[1]) - 1]} into the middle of a sentence, so nothing was changed.`;
          else out.push(item);
        }
        continue;
      }
      // A paragraph holding only a block item's marker becomes that item again.
      const only = n.type === 'paragraph' && n.content?.length === 1 && n.content[0].type === 'text' && /^\s*⟦(\d+)⟧\s*$/.exec(n.content[0].text);
      if (only) {
        const item = prep.items[Number(only[1]) - 1];
        if (!schema.nodes[item.type].isInline) {
          out.push(item);
          continue;
        }
      }
      out.push(n.content ? { ...n, content: restore(n.content) } : n);
    }
    return out;
  };
  let blocks = restore(json.content);
  if (problem) return { error: problem };
  // Drop the empty paragraph an empty answer parses to.
  blocks = blocks.filter((b, i, all) => !(all.length === 1 && b.type === 'paragraph' && !b.content?.length));

  if (prep.inline && blocks.length && blocks[0].type === 'paragraph' && prep.lead) {
    blocks[0] = { ...blocks[0], content: [{ type: 'text', text: prep.lead }, ...(blocks[0].content || [])] };
  }
  const last = blocks.length - 1;
  if (prep.inline && last >= 0 && blocks[last].type === 'paragraph' && prep.trail) {
    blocks[last] = { ...blocks[last], content: [...(blocks[last].content || []), { type: 'text', text: prep.trail }] };
  }

  let frag;
  try {
    frag = Fragment.fromJSON(schema, blocks);
  } catch (e) {
    return { error: `The AI's answer couldn't be used (${e.message}).` };
  }
  // Open at the edges like a paste, so the first and last lines join the text around the highlight.
  const openStart = frag.firstChild?.isTextblock ? 1 : 0;
  const openEnd = frag.lastChild?.isTextblock ? 1 : 0;
  return { slice: new Slice(frag, openStart, openEnd) };
}

// Is the highlighted text still exactly as it was when we asked?
export function stillSame(editor, prep) {
  const t = getTarget(editor);
  if (!t) return false;
  try {
    return JSON.stringify(editor.state.doc.slice(t.from, t.to).toJSON()) === prep.original;
  } catch {
    return false;
  }
}

// Replace the highlighted range (and nothing else) with the result. One undo step.
export function applyResult(editor, slice) {
  const t = getTarget(editor);
  if (!t) return false;
  const tr = editor.state.tr;
  if (slice.content.size) tr.replaceRange(t.from, t.to, slice);
  else tr.delete(t.from, t.to);
  tr.setMeta(aiTargetKey, null);
  editor.view.dispatch(tr.scrollIntoView());
  editor.commands.focus();
  return true;
}

// Markdown with markers shown as readable chips, for the preview.
export function readable(md, labels) {
  return md.replace(MARKER_RE, (m, n) => `[${labels[Number(n) - 1] || m}]`);
}
