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
      const content = document.createElement('div');
      content.className = 'toggle-content';
      dom.append(btn, content);

      const sync = () => {
        dom.classList.toggle('open', !!current.attrs.open);
        btn.setAttribute('aria-expanded', String(!!current.attrs.open));
        btn.title = current.attrs.open ? 'Hide content' : 'Show content';
      };
      sync();

      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const pos = getPos();
        if (typeof pos !== 'number') return;
        const { state, view } = editor;
        const open = !current.attrs.open;
        const tr = state.tr.setNodeMarkup(pos, null, { ...current.attrs, open });
        // Don't leave the cursor inside content that's about to be hidden.
        if (!open) {
          const bodyStart = pos + 1 + current.firstChild.nodeSize;
          const { from } = state.selection;
          if (from > bodyStart && from < pos + current.nodeSize) {
            tr.setSelection(TextSelection.create(tr.doc, pos + 1 + current.firstChild.nodeSize - 1));
          }
        }
        view.dispatch(tr);
        if (editor.isEditable) view.focus();
      });

      return {
        dom,
        contentDOM: content,
        update: (n) => {
          if (n.type !== current.type) return false;
          current = n;
          sync();
          return true;
        },
        ignoreMutation: (m) => m.target === btn || btn.contains(m.target),
        stopEvent: (e) => btn.contains(e.target),
      };
    };
  },

  addCommands() {
    return {
      // Selected blocks go inside a new toggle; with just a cursor, the current line becomes its title.
      setToggle:
        () =>
        ({ state, dispatch }) => {
          const { schema, selection } = state;
          const { $from, $to, empty } = selection;
          const T = schema.nodes;
          // The range of whole blocks at the shallowest common level that can hold a toggle.
          let range = $from.blockRange($to);
          while (range && !range.parent.type.contentMatch.matchType(T.toggle) && range.depth > 0) {
            range = state.doc.resolve(range.start - 1).blockRange(state.doc.resolve(range.end + 1));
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
          const toggle = T.toggle.create({ open: true }, [summary, body]);
          if (dispatch) {
            const tr = state.tr.replaceWith(range.start, range.end, toggle);
            const caret = range.start + 2 + summary.content.size; // end of the title
            tr.setSelection(TextSelection.create(tr.doc, caret)).scrollIntoView();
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
