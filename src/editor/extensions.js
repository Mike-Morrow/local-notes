import { Extension, Node, wrappingInputRule } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { bridge } from '../bridge.js';
import { resolvePage, titleOf } from '../paths.js';

// Inline link to another page. Stored on disk as [[Page]]; shown as a page chip.
export const PageLink = Node.create({
  name: 'pageLink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    const attr = (name) => ({
      default: null,
      parseHTML: (el) => el.getAttribute(`data-${name}`) || null,
      renderHTML: (attrs) => (attrs[name] ? { [`data-${name}`]: attrs[name] } : {}),
    });
    return {
      path: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-path') || resolvePage(el.getAttribute('data-wikilink') || '', bridge.pages),
        renderHTML: (attrs) => (attrs.path ? { 'data-path': attrs.path } : {}),
      },
      target: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-wikilink') || null,
        renderHTML: (attrs) => ({ 'data-wikilink': attrs.target || '' }),
      },
      anchor: attr('anchor'),
      label: attr('label'),
      embed: attr('embed'),
    };
  },

  parseHTML() {
    return [{ tag: 'a[data-wikilink]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const { path, target, label } = node.attrs;
    const name = label || (path ? titleOf(path) : target) || 'Untitled';
    return [
      'a',
      {
        ...HTMLAttributes,
        class: `page-link${path ? '' : ' broken'}`,
        href: path ? `#/${path.split('/').map(encodeURIComponent).join('/')}` : '#',
        title: path ? `${path}\n⌘-click: open in new tab · ⇧-click: new window` : 'Page not found',
      },
      ['span', { class: 'page-link-icon' }, '📄'],
      ['span', { class: 'page-link-title' }, name],
    ];
  },

  renderText({ node }) {
    return node.attrs.label || (node.attrs.path ? titleOf(node.attrs.path) : node.attrs.target) || '';
  },
});

// ⌘K / Ctrl+K opens the toolbar's link popover.
export const LinkShortcut = Extension.create({
  name: 'linkShortcut',
  addKeyboardShortcuts() {
    return {
      'Mod-k': () => {
        window.dispatchEvent(new CustomEvent('ln-open-link'));
        return true;
      },
    };
  },
});

// Keep an empty paragraph at the end so you can always click below an image/list to type.
export const TrailingNode = Extension.create({
  name: 'trailingNode',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('trailingNode'),
        appendTransaction: (_trs, _old, state) => {
          const last = state.doc.lastChild;
          if (last && last.type.name === 'paragraph') return null;
          return state.tr.insert(state.doc.content.size, state.schema.nodes.paragraph.create()).setMeta('addToHistory', false);
        },
      }),
    ];
  },
});

// Tab in a list nests the item. A list nested inside another list is a bulleted list by default,
// even under a numbered list (the item can still be switched back with the toolbar).
export const NestedBullets = Extension.create({
  name: 'nestedBullets',
  priority: 200, // before the list item's own Tab
  addKeyboardShortcuts() {
    return {
      Tab: ({ editor }) => {
        if (!editor.isActive('listItem') || !editor.commands.sinkListItem('listItem')) return false;
        const { state } = editor;
        const { $from } = state.selection;
        for (let d = $from.depth; d > 0; d--) {
          const name = $from.node(d).type.name;
          if (name === 'bulletList' || name === 'taskList') break;
          if (name !== 'orderedList') continue;
          let nested = false;
          for (let k = d - 1; k > 0; k--) if ($from.node(k).type.name === 'listItem') nested = true;
          if (nested) editor.view.dispatch(state.tr.setNodeMarkup($from.before(d), state.schema.nodes.bulletList));
          break;
        }
        return true;
      },
    };
  },
});

// "1) " starts a numbered list, like "1. " does.
export const ParenListRule = Extension.create({
  name: 'parenListRule',
  addInputRules() {
    const type = this.editor.schema.nodes.orderedList;
    return [
      wrappingInputRule({
        find: /^(\d+)\)\s$/,
        type,
        getAttributes: (m) => ({ start: +m[1] }),
        joinPredicate: (m, node) => node.childCount + node.attrs.start === +m[1],
      }),
    ];
  },
});
