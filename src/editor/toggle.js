// Toggle block: a title line with a chevron that shows or hides the content under it.
//
// On disk it's an Obsidian foldable callout, so it folds the same way there:
//   > [!toggle]- Title      ("-" = collapsed, "+" = expanded)
//   > hidden content…

import { Node, mergeAttributes } from '@tiptap/core';
import { Fragment } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';

export const ToggleSummary = Node.create({
  name: 'toggleSummary',
  content: 'inline*',
  defining: true,
  selectable: false,
  parseHTML: () => [{ tag: 'div[data-toggle-summary]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-toggle-summary': '', class: 'toggle-summary' }), 0],
});

export const ToggleBody = Node.create({
  name: 'toggleBody',
  content: 'block+',
  defining: true,
  selectable: false,
  parseHTML: () => [{ tag: 'div[data-toggle-body]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-toggle-body': '', class: 'toggle-body' }), 0],
});

// Walk up from the selection to the nearest toggle; returns { node, pos, depth } or null.
function findToggle($pos) {
  for (let d = $pos.depth; d > 0; d--) {
    if ($pos.node(d).type.name === 'toggle') return { node: $pos.node(d), pos: $pos.before(d), depth: d };
  }
  return null;
}

// Containers a toggle can sit directly inside (a list item or the list itself can't hold one).
const HOLDS_TOGGLE = new Set(['doc', 'toggleBody', 'blockquote', 'tableCell', 'tableHeader']);

// Split the blocks around a text selection so it covers whole blocks: text before it stays as its
// own line above, text after it moves to its own line below (lists split into two lists, keeping
// their bullets). Spaces left dangling at the cut are dropped. Returns the selection's new
// [$from, $to] in tr.doc, or null if it already lines up with whole blocks or can't be split.
function splitAroundSelection(tr, selection) {
  const { $from, $to } = selection;
  let depth = $from.sharedDepth($to.pos);
  while (depth > 0 && !HOLDS_TOGGLE.has($from.node(depth).type.name)) depth--;
  if ($from.parent.type.spec.code || $to.parent.type.spec.code) return null;
  const text = (a, b) => tr.doc.textBetween(a, b, '\n', '\n');
  // Where to cut for one edge: step out of any block the point is already at the edge of, so a
  // cut never leaves an empty line or bullet behind. null = no cut needed.
  const cutAt = (pos, side) => {
    let $q = tr.doc.resolve(pos);
    while ($q.depth > depth && (side === 'end' ? $q.pos === $q.end() : $q.pos === $q.start())) {
      $q = tr.doc.resolve(side === 'end' ? $q.after() : $q.before());
    }
    return $q.depth > depth ? { pos: $q.pos, depth: $q.depth - depth } : null;
  };
  try {
    let from = $from.pos;
    let to = $to.pos;
    // Spaces at the edges of the selection stay outside it.
    while (to > from && tr.doc.resolve(to).parentOffset > 0 && /\s/.test(text(to - 1, to))) to--;
    while (from < to && tr.doc.resolve(from).parentOffset < tr.doc.resolve(from).parent.content.size && /\s/.test(text(from, from + 1))) from++;
    let changed = false;
    // End first, so cutting it doesn't move the start.
    {
      // Spaces right after the cut would start the next line: drop them.
      const $t = tr.doc.resolve(to);
      let end = to;
      while (end < $t.end() && /\s/.test(text(end, end + 1))) end++;
      const cut = cutAt(to, 'end');
      if (cut) {
        if (end > to) tr.delete(to, end);
        const c = cutAt(to, 'end');
        tr.split(c.pos, c.depth);
        changed = true;
      }
    }
    {
      const $f = tr.doc.resolve(from);
      let start = from;
      while (start > $f.start() && /\s/.test(text(start - 1, start))) start--;
      if (cutAt(from, 'start')) {
        if (start < from) {
          tr.delete(start, from);
          to -= from - start;
          from = start;
        }
        const c = cutAt(from, 'start');
        if (c) {
          const steps = tr.steps.length;
          tr.split(c.pos, c.depth);
          const map = tr.mapping.slice(steps);
          from = map.map(from, 1);
          to = map.map(to, -1);
        }
        changed = true;
      }
    }
    return changed ? [tr.doc.resolve(from), tr.doc.resolve(to)] : null;
  } catch {
    return null;
  }
}

export const Toggle = Node.create({
  name: 'toggle',
  group: 'block',
  content: 'toggleSummary toggleBody',
  defining: true,

  addAttributes() {
    return {
      open: {
        default: true,
        parseHTML: (el) => el.getAttribute('data-open') !== '0',
        renderHTML: (a) => ({ 'data-open': a.open ? '1' : '0' }),
      },
      // The callout type it was written with (kept so an Obsidian "[!info]-" stays "info").
      kind: {
        default: 'toggle',
        parseHTML: (el) => el.getAttribute('data-kind') || 'toggle',
        renderHTML: (a) => ({ 'data-kind': a.kind }),
      },
    };
  },

  parseHTML: () => [{ tag: 'div[data-toggle]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-toggle': '', class: 'toggle' }), 0],

  addNodeView() {
    return ({ node, editor, getPos }) => {
      let current = node;
      const dom = document.createElement('div');
      dom.className = 'toggle';
      dom.setAttribute('data-toggle', '');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toggle-chevron';
      btn.contentEditable = 'false';
      btn.innerHTML =
        '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><path d="M6 4.5v7l5-3.5z"/></svg>';
      const main = document.createElement('div');
      main.className = 'toggle-main';
      const content = document.createElement('div');
      content.className = 'toggle-content';
      // While closed: the start of the hidden content, faded, so it's clear there's more here.
      // Clicking it opens the section.
      const preview = document.createElement('div');
      preview.className = 'toggle-preview';
      preview.contentEditable = 'false';
      preview.setAttribute('data-export-skip', '');
      const previewText = document.createElement('span');
      previewText.className = 'toggle-preview-text';
      const more = document.createElement('span');
      more.className = 'toggle-preview-more';
      preview.append(previewText, more);
      main.append(content, preview);
      dom.append(btn, main);

      const sync = () => {
        const open = !!current.attrs.open;
        dom.classList.toggle('open', open);
        dom.classList.toggle('untitled', !current.firstChild.content.size);
        btn.setAttribute('aria-expanded', String(open));
        btn.title = open ? 'Collapse' : 'Expand';
        if (!open) {
          const body = current.child(1);
          const lines = [];
          body.descendants((n) => {
            if (n.isTextblock) {
              if (n.textContent.trim()) lines.push(n.textContent.trim());
              return false;
            }
            return true;
          });
          previewText.textContent = lines[0] || 'Empty';
          more.textContent = lines.length > 1 ? `+${lines.length - 1} more` : '';
          preview.title = 'Expand';
        }
      };
      sync();

      const setOpen = (open) => {
        const pos = getPos();
        if (typeof pos !== 'number') return;
        const { state, view } = editor;
        const tr = state.tr.setNodeMarkup(pos, null, { ...current.attrs, open });
        // Don't leave the cursor inside content that's about to be hidden.
        if (!open) {
          const bodyStart = pos + 1 + current.firstChild.nodeSize;
          const { from } = state.selection;
          if (from > bodyStart && from < pos + current.nodeSize) {
            tr.setSelection(TextSelection.create(tr.doc, pos + 1 + current.firstChild.nodeSize - 1));
          }
        }
        // No title: the title line is hidden while open, so put the cursor in the content.
        if (open && !current.firstChild.content.size) {
          const inner = pos + 1 + current.firstChild.nodeSize + 1;
          tr.setSelection(TextSelection.near(tr.doc.resolve(inner + 1)));
        }
        view.dispatch(tr);
        if (editor.isEditable) view.focus();
      };
      for (const el of [btn, preview]) el.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        setOpen(!current.attrs.open);
      });
      preview.addEventListener('click', (e) => {
        e.preventDefault();
        setOpen(true);
      });

      const ours = (t) => btn.contains(t) || preview.contains(t);
      return {
        dom,
        contentDOM: content,
        update: (n) => {
          if (n.type !== current.type) return false;
          current = n;
          sync();
          return true;
        },
        ignoreMutation: (m) => ours(m.target),
        stopEvent: (e) => ours(e.target),
      };
    };
  },

  addCommands() {
    return {
      // Highlighted text goes inside a new toggle: exactly what's highlighted. If it starts or ends
      // partway through a line, the line is split there, so the text before stays above the toggle
      // and the text after carries on below it. With just a cursor, the current line becomes its title.
      // { collapsed: true } (right-click → Add to Collapsible Section) starts it closed.
      setToggle:
        ({ collapsed = false } = {}) =>
        ({ state, dispatch }) => {
          const { schema, selection } = state;
          const T = schema.nodes;
          let tr = state.tr;
          let $from = selection.$from;
          let $to = selection.$to;
          const empty = selection.empty;
          if (!empty && selection instanceof TextSelection) {
            const cutTr = state.tr; // a separate transaction, dropped if the cut doesn't work out
            const cut = splitAroundSelection(cutTr, selection);
            if (cut) {
              tr = cutTr;
              [$from, $to] = cut;
            }
          }
          const doc = tr.doc;
          // The range of whole blocks at the shallowest common level that can hold a toggle.
          let range = $from.blockRange($to);
          while (range && !range.parent.type.contentMatch.matchType(T.toggle) && range.depth > 0) {
            range = doc.resolve(range.start - 1).blockRange(doc.resolve(range.end + 1));
          }
          if (!range) return false;
          const blocks = [];
          range.parent.forEach((child, _o, i) => i >= range.startIndex && i < range.endIndex && blocks.push(child));
          let summary;
          let body;
          const single = blocks.length === 1 && blocks[0].isTextblock;
          if (empty && single) {
            summary = T.toggleSummary.create(null, blocks[0].content);
            body = T.toggleBody.create(null, T.paragraph.create());
          } else {
            summary = T.toggleSummary.create();
            body = T.toggleBody.create(null, Fragment.from(blocks));
          }
          const toggle = T.toggle.create({ open: !collapsed }, [summary, body]);
          if (dispatch) {
            tr.replaceWith(range.start, range.end, toggle);
            if (collapsed) {
              // Closed right away: carry on below it.
              const after = range.start + toggle.nodeSize;
              if (!tr.doc.nodeAt(after)) tr.insert(after, T.paragraph.create());
              tr.setSelection(TextSelection.near(tr.doc.resolve(after + 1))).scrollIntoView();
            } else {
              const caret = range.start + 2 + summary.content.size; // end of the title
              tr.setSelection(TextSelection.create(tr.doc, caret)).scrollIntoView();
            }
            dispatch(tr);
          }
          return true;
        },
    };
  },

  addKeyboardShortcuts() {
    const inSummaryAt = (editor, where) => {
      const { $from, empty } = editor.state.selection;
      if (!empty || $from.parent.type.name !== 'toggleSummary') return null;
      if (where === 'start' && $from.parentOffset !== 0) return null;
      if (where === 'end' && $from.parentOffset !== $from.parent.content.size) return null;
      return findToggle($from);
    };
    return {
      'Mod-Alt-t': () => this.editor.commands.setToggle(),

      // Enter in the title: into the content when open, or a new line below when closed.
      Enter: ({ editor }) => {
        const { state, view } = editor;
        const { $from, empty } = state.selection;
        if (!empty) return false;
        if ($from.parent.type.name === 'toggleSummary') {
          const t = findToggle($from);
          if (!t) return false;
          const P = state.schema.nodes.paragraph;
          // Text after the cursor moves along to the new line.
          const rest = $from.parent.content.cut($from.parentOffset);
          let tr = state.tr.delete($from.pos, $from.end());
          const toggle = tr.doc.nodeAt(t.pos);
          const first = toggle.child(1).firstChild;
          if (toggle.attrs.open && first.type.name === 'paragraph' && !first.content.size && !rest.size) {
            // The content starts with an empty line already: just go there.
            tr.setSelection(TextSelection.create(tr.doc, t.pos + 1 + toggle.firstChild.nodeSize + 2));
          } else if (toggle.attrs.open) {
            const at = t.pos + 1 + toggle.firstChild.nodeSize + 1;
            tr = tr.insert(at, P.create(null, rest));
            tr.setSelection(TextSelection.create(tr.doc, at + 1));
          } else {
            const at = t.pos + toggle.nodeSize;
            tr = tr.insert(at, P.create(null, rest));
            tr.setSelection(TextSelection.create(tr.doc, at + 1));
          }
          view.dispatch(tr.scrollIntoView());
          return true;
        }
        // Enter on an empty last line inside the content steps out below the toggle.
        const para = $from.parent;
        if (para.type.name === 'paragraph' && !para.content.size && $from.depth >= 2) {
          const body = $from.node($from.depth - 1);
          if (body.type.name === 'toggleBody' && body.childCount > 1 && $from.index($from.depth - 1) === body.childCount - 1) {
            const t = findToggle($from);
            const after = t.pos + t.node.nodeSize;
            const tr = state.tr.delete($from.before(), $from.after());
            const at = tr.mapping.map(after);
            tr.insert(at, state.schema.nodes.paragraph.create());
            tr.setSelection(TextSelection.create(tr.doc, at + 1));
            view.dispatch(tr.scrollIntoView());
            return true;
          }
        }
        return false;
      },

      // Backspace at the start of the title turns the toggle back into plain blocks.
      Backspace: ({ editor }) => {
        const t = inSummaryAt(editor, 'start');
        if (!t) return false;
        const { state, view } = editor;
        const [summary, body] = [t.node.child(0), t.node.child(1)];
        const blocks = [state.schema.nodes.paragraph.create(null, summary.content)];
        body.forEach((b) => {
          if (!(b.type.name === 'paragraph' && !b.content.size && body.childCount === 1)) blocks.push(b);
        });
        const tr = state.tr.replaceWith(t.pos, t.pos + t.node.nodeSize, blocks);
        tr.setSelection(TextSelection.create(tr.doc, t.pos + 1));
        view.dispatch(tr);
        return true;
      },
    };
  },
});
