import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import Table from '@tiptap/extension-table';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TableRow from '@tiptap/extension-table-row';
import { createPortal } from 'react-dom';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { api } from '../api.js';
import { bridge } from '../bridge.js';
import { docToMarkdown, makeCtx, markdownToHtml } from '../markdown.js';
import { childDir } from '../paths.js';
import { LinkShortcut, PageLink, TrailingNode } from './extensions.js';
import Toolbar from './Toolbar.jsx';
import TableControls, { TableKeys } from './TableControls.jsx';
import { ImageGroup } from './ImageGroup.jsx';
import { IMG_MIME, blockDropPos, insertImageFiles, isImageFile, moveImageToBlock } from './images.js';
import { AtMention, SlashCommand, WikiMention } from './menus.jsx';

const SAVE_DELAY = 600;

const PageEditor = forwardRef(function PageEditor({ page, onStatus, onError, onNavigate, toolbarSlot }, ref) {
  const pathRef = useRef(page.path);
  pathRef.current = page.path;
  const editorRef = useRef(null);
  const dirty = useRef(false);
  const timer = useRef(null);
  const lastSaved = useRef(page.body);
  const chain = useRef(Promise.resolve());
  const wrapRef = useRef(null);

  const ctx = () => makeCtx(pathRef.current, bridge.pages, bridge.files);
  const initialHtml = useMemo(() => markdownToHtml(page.body, ctx()), []); // eslint-disable-line react-hooks/exhaustive-deps

  const flush = ({ keepalive = false } = {}) => {
    clearTimeout(timer.current);
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed || !dirty.current) return chain.current;
    dirty.current = false;
    const md = docToMarkdown(ed.getJSON(), ctx());
    const path = pathRef.current;
    if (md === lastSaved.current) {
      onStatus?.('saved');
      return chain.current;
    }
    chain.current = chain.current
      .then(async () => {
        onStatus?.('saving');
        await api.savePage(path, md, keepalive);
        lastSaved.current = md;
        onStatus?.('saved');
      })
      .catch((e) => {
        dirty.current = true;
        onStatus?.('error');
        onError?.(`Couldn't save: ${e.message}`);
      });
    return chain.current;
  };

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] }, dropcursor: { color: '#2383e2', width: 3 } }),
      Placeholder.configure({
        placeholder: ({ node }) => (node.type.name === 'heading' ? `Heading ${node.attrs.level}` : "Write, or type '/' for commands…"),
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Link.configure({ openOnClick: true, autolink: true, HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer' } }),
      LinkShortcut,
      Table.configure({ resizable: true, cellMinWidth: 60, lastColumnResizable: true }),
      TableKeys,
      TableRow,
      TableHeader,
      TableCell,
      PageLink,
      ImageGroup,
      TrailingNode,
      SlashCommand,
      AtMention,
      WikiMention,
    ],
    content: initialHtml,
    editorProps: {
      attributes: { class: 'ln-editor', spellcheck: 'true' },
      handlePaste: (_view, event) => {
        const files = [...(event.clipboardData?.files || [])].filter(isImageFile);
        if (!files.length) return false;
        event.preventDefault();
        insertImageFiles(editorRef.current, files).catch((e) => onError?.(`Couldn't add image: ${e.message}`));
        return true;
      },
      handleDrop: (view, event) => {
        const dt = event.dataTransfer;
        if (!dt) return false;
        if ([...dt.types].includes(IMG_MIME)) {
          event.preventDefault();
          try {
            moveImageToBlock(editorRef.current, JSON.parse(dt.getData(IMG_MIME)), blockDropPos(view, event));
          } catch {}
          return true;
        }
        const files = [...dt.files].filter(isImageFile);
        if (!files.length) return false;
        event.preventDefault();
        insertImageFiles(editorRef.current, files, blockDropPos(view, event)).catch((e) => onError?.(`Couldn't add image: ${e.message}`));
        return true;
      },
    },
    onCreate: ({ editor: ed }) => {
      editorRef.current = ed;
    },
    onUpdate: ({ transaction }) => {
      if (transaction.getMeta('ln-silent')) return;
      dirty.current = true;
      onStatus?.('dirty');
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, SAVE_DELAY);
    },
    onBlur: () => flush(),
  });
  editorRef.current = editor;

  // Save whatever is pending when leaving the page or closing the tab.
  useEffect(() => {
    const onUnload = () => flush({ keepalive: true });
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      flush();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useImperativeHandle(ref, () => ({
    flush: () => flush(),
    isDirty: () => dirty.current,
    focus: (where = 'start') => editorRef.current?.commands.focus(where),
    // Clicking below the content starts a fresh empty block, like Notion.
    focusEnd: () => {
      const ed = editorRef.current;
      if (!ed) return;
      const last = ed.state.doc.lastChild;
      if (!(last?.type.name === 'paragraph' && last.content.size === 0)) {
        ed.chain().insertContentAt(ed.state.doc.content.size, { type: 'paragraph' }).run();
      }
      ed.commands.focus('end');
      ed.view.focus(); // TipTap focuses on the next frame; focus now so no keystrokes are lost
    },
    // After a page is renamed, point links to it (and its sub-pages) at the new path.
    // The page itself moved (e.g. it became a folder page when it got its first sub-page).
    setPath: (p) => {
      pathRef.current = p;
    },
    remap: (from, to) => {
      const ed = editorRef.current;
      if (!ed) return;
      const fromNoExt = childDir(from);
      const toNoExt = childDir(to);
      const tr = ed.state.tr;
      ed.state.doc.descendants((node, pos) => {
        if (node.type.name !== 'pageLink' || !node.attrs.path) return;
        const p = node.attrs.path;
        let next = null;
        if (p === from) next = to;
        else if (p.startsWith(`${fromNoExt}/`)) next = toNoExt + p.slice(fromNoExt.length);
        if (next) tr.setNodeMarkup(pos, undefined, { ...node.attrs, path: next });
      });
      if (tr.docChanged) ed.view.dispatch(tr);
    },
    // A folder was renamed: re-point links to pages inside it.
    remapDir: (fromDir, toDir, note) => {
      const ed = editorRef.current;
      if (!ed) return;
      const tr = ed.state.tr;
      ed.state.doc.descendants((node, pos) => {
        if (node.type.name !== 'pageLink' || !node.attrs.path) return;
        const p = node.attrs.path;
        let next = null;
        if (note && p === note.from) next = note.to;
        else if (p.startsWith(`${fromDir}/`)) next = toDir + p.slice(fromDir.length);
        if (next) tr.setNodeMarkup(pos, undefined, { ...node.attrs, path: next });
      });
      if (tr.docChanged) ed.view.dispatch(tr);
    },
    appendPageLink: (path) => {
      const ed = editorRef.current;
      if (!ed) return;
      ed.chain()
        .insertContentAt(ed.state.doc.content.size, { type: 'paragraph', content: [{ type: 'pageLink', attrs: { path } }] })
        .run();
    },
  }));

  const onClick = (e) => {
    const a = e.target.closest?.('a.page-link');
    if (!a) return;
    e.preventDefault();
    const path = a.getAttribute('data-path');
    if (path) onNavigate(path);
  };

  return (
    <>
      {toolbarSlot && createPortal(<Toolbar editor={editor} onError={onError} />, toolbarSlot)}
      <div className="editor-wrap" ref={wrapRef}>
        <EditorContent editor={editor} onClick={onClick} />
        <TableControls editor={editor} wrapRef={wrapRef} />
      </div>
    </>
  );
});

export default PageEditor;
