// "@" / "[[" page-link menu.

import { Extension } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import { ReactRenderer } from '@tiptap/react';
import Suggestion from '@tiptap/suggestion';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { bridge } from '../bridge.js';
import { dirname } from '../paths.js';

const SuggestionList = forwardRef(function SuggestionList({ items, command }, ref) {
  const [sel, setSel] = useState(0);
  const listRef = useRef(null);
  useEffect(() => setSel(0), [items]);
  useEffect(() => {
    listRef.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  useImperativeHandle(
    ref,
    () => ({
      onKeyDown: (e) => {
        if (!items.length) return false;
        if (e.key === 'ArrowDown') {
          setSel((s) => (s + 1) % items.length);
          return true;
        }
        if (e.key === 'ArrowUp') {
          setSel((s) => (s + items.length - 1) % items.length);
          return true;
        }
        if (e.key === 'Enter' || e.key === 'Tab') {
          command(items[sel]);
          return true;
        }
        return false;
      },
    }),
    [items, sel, command],
  );

  if (!items.length) return <div className="suggest"><div className="suggest-empty">No results</div></div>;
  let lastSection = null;
  return (
    <div className="suggest" ref={listRef}>
      {items.map((it, i) => {
        const header = it.section && it.section !== lastSection ? it.section : null;
        lastSection = it.section;
        return (
          <div key={it.key || it.title}>
            {header && <div className="suggest-section">{header}</div>}
            <button
              className={`suggest-item${i === sel ? ' active' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                command(it);
              }}
              onMouseEnter={() => setSel(i)}
            >
              <span className="suggest-icon">{it.icon}</span>
              <span className="suggest-text">
                <span className="suggest-title">{it.title}</span>
                {it.hint && <span className="suggest-hint">{it.hint}</span>}
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );
});

function renderPopup() {
  let comp = null;
  const place = (rectFn) => {
    const rect = rectFn?.();
    if (!rect || !comp) return;
    const el = comp.element;
    const h = el.offsetHeight || 300;
    const below = rect.bottom + 6;
    const top = below + h > window.innerHeight - 8 ? Math.max(8, rect.top - h - 6) : below;
    el.style.top = `${top}px`;
    el.style.left = `${Math.min(rect.left, window.innerWidth - 336)}px`;
  };
  return {
    onStart: (props) => {
      comp = new ReactRenderer(SuggestionList, { props, editor: props.editor });
      comp.element.className = 'suggest-popup';
      document.body.appendChild(comp.element);
      requestAnimationFrame(() => place(props.clientRect));
    },
    onUpdate: (props) => {
      comp?.updateProps(props);
      requestAnimationFrame(() => place(props.clientRect));
    },
    onKeyDown: (props) => {
      if (props.event.key === 'Escape') {
        comp?.element.remove();
        return true;
      }
      return comp?.ref?.onKeyDown(props.event) ?? false;
    },
    onExit: () => {
      comp?.element.remove();
      comp?.destroy();
      comp = null;
    },
  };
}

function suggestionExtension(name, { char, allowSpaces = false, items }) {
  return Extension.create({
    name,
    addProseMirrorPlugins() {
      return [
        Suggestion({
          editor: this.editor,
          pluginKey: new PluginKey(name),
          char,
          allowSpaces,
          items: ({ query, editor }) => items(query, editor),
          command: ({ editor, range, props }) => props.run(editor, range),
          render: renderPopup,
        }),
      ];
    },
  });
}

// ---- "@" and "[[" page links ----
function pageItems(query) {
  const q = query.replace(/\]+$/, '').trim();
  const lower = q.toLowerCase();
  const matches = bridge.pages
    .filter((p) => p.path !== bridge.currentPath && (!lower || p.title.toLowerCase().includes(lower)))
    .slice(0, 8)
    .map((p) => ({
      key: p.path,
      section: 'Link to page',
      icon: '📄',
      title: p.title,
      hint: dirname(p.path) || undefined,
      run: (editor, range) =>
        editor.chain().focus().insertContentAt(range, [{ type: 'pageLink', attrs: { path: p.path } }, { type: 'text', text: ' ' }]).run(),
    }));
  matches.push({
    key: '__new',
    section: 'New',
    icon: '+',
    title: q ? `New “${q}” sub-page` : 'New sub-page',
    run: async (editor, range) => {
      editor.chain().focus().deleteRange(range).run();
      const path = await bridge.createSubpage({ title: q || 'Untitled' });
      if (path) editor.chain().focus().insertContent([{ type: 'pageLink', attrs: { path } }, { type: 'text', text: ' ' }]).run();
    },
  });
  return matches;
}

export const AtMention = suggestionExtension('atMention', { char: '@', allowSpaces: true, items: pageItems });
export const WikiMention = suggestionExtension('wikiMention', { char: '[[', allowSpaces: true, items: pageItems });
