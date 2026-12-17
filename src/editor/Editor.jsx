import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import Table from '@tiptap/extension-table';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TableRow from '@tiptap/extension-table-row';
import { createPortal } from 'react-dom';
import { TextSelection } from '@tiptap/pm/state';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { api } from '../api.js';
import { bridge } from '../bridge.js';
import { docToMarkdown, makeCtx, markdownToHtml } from '../markdown.js';
import { openInNewTab, openInNewWindow, pageHash } from '../nav.js';
import { childDir } from '../paths.js';
import { KeepTabInEditor, LinkShortcut, ListBackspace, NestedBullets, PageLink, ParenListRule, StrikeShortcut, TrailingNode } from './extensions.js';
import Toolbar from './Toolbar.jsx';
import TableControls, { TableKeys } from './TableControls.jsx';
import { ImageGroup } from './ImageGroup.jsx';
import { IMG_MIME, blockDropPos, insertFiles, moveImageToBlock } from './images.js';
import { FileAttachment, MediaBlock } from './media.js';
import { Toggle, ToggleBody, ToggleSummary } from './toggle.js';
import AiEditBox from './AiEditBox.jsx';
import FindBar from './FindBar.jsx';
import { FindInPage } from './find.js';
import { AiTarget } from './aiEdit.js';
import { CommentMarks } from './comments.js';
import { encryptNote } from '../secrets.js';
import CommentsRail from './CommentsRail.jsx';
import { AtMention, WikiMention } from './menus.jsx';

const SAVE_DELAY = 600;

const PageEditor = forwardRef(function PageEditor({ page, secret = false, onStatus, onError, onNavigate, onConflict, toolbarSlot, commentsOn, onShowComments, onCommentCount }, ref) {
  const pathRef = useRef(page.path);
  pathRef.current = page.path;
  const editorRef = useRef(null);
  const dirty = useRef(false);
  const timer = useRef(null);
  const lastSaved = useRef(page.body);
  const chain = useRef(Promise.resolve());
  const wrapRef = useRef(null);
  const base = useRef(page.version || null); // version of the file this editor started from
  const conflict = useRef(false); // saving paused until the user resolves a conflict
  const saveFailed = useRef(false);
  const secretRef = useRef(secret); // a secret note: encrypted before every save
  secretRef.current = secret;

  const ctx = () => makeCtx(pathRef.current, bridge.pages, bridge.files);
  const initialHtml = useMemo(() => markdownToHtml(page.body, ctx()), []); // eslint-disable-line react-hooks/exhaustive-deps

  const flush = ({ keepalive = false, force = false } = {}) => {
    clearTimeout(timer.current);
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed || !dirty.current || (conflict.current && !force)) return chain.current;
    dirty.current = false;
    const md = docToMarkdown(ed.getJSON(), ctx());
    const path = pathRef.current;
    if (md === lastSaved.current && !force) {
      onStatus?.('saved');
      return chain.current;
    }
    chain.current = chain.current
      .then(async () => {
        onStatus?.('saving');
        // A secret note is only ever written encrypted; if that fails, nothing is written.
        const body = secretRef.current ? await encryptNote(md) : md;
        const r = await api.savePage(path, body, { keepalive, base: base.current, force });
        if (r?.version) base.current = r.version;
        lastSaved.current = md;
        conflict.current = false;
        saveFailed.current = false;
        onStatus?.('saved');
      })
      .catch((e) => {
        dirty.current = true;
        saveFailed.current = true;
        if (e.status === 409) {
          // Changed in another tab or app since we loaded it: don't overwrite, ask.
          conflict.current = true;
          onStatus?.('conflict');
          onConflict?.();
          return;
        }
        onStatus?.('error');
        onError?.(`Couldn't save: ${e.message}`);
      });
    return chain.current;
  };

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] }, dropcursor: { color: 'var(--accent)', width: 3 } }),
      NestedBullets,
      ListBackspace,
      KeepTabInEditor,
      StrikeShortcut,
      ParenListRule,
      FindInPage,
      Placeholder.configure({
        includeChildren: true,
        placeholder: ({ node, pos, editor: ed }) => {
          if (node.type.name === 'heading') return `Heading ${node.attrs.level}`;
          if (node.type.name === 'toggleSummary') return 'Toggle title';
          const parent = ed.state.doc.resolve(pos).parent.type.name;
          if (parent === 'doc') return 'Write something… (type @ to link a page)';
          return parent === 'toggleBody' ? 'Hidden content' : '';
        },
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
      MediaBlock,
      FileAttachment,
      AiTarget,
      CommentMarks,
      Toggle,
      ToggleSummary,
      ToggleBody,
      TrailingNode,
      AtMention,
      WikiMention,
    ],
    content: initialHtml,
    editorProps: {
      attributes: { class: 'ln-editor', spellcheck: 'true' },
      handlePaste: (_view, event) => {
        const files = [...(event.clipboardData?.files || [])];
        if (!files.length) return false;
        event.preventDefault();
        insertFiles(editorRef.current, files).catch((e) => onError?.(`Couldn't add file: ${e.message}`));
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
        const files = [...dt.files];
        if (!files.length) return false;
        event.preventDefault();
        insertFiles(editorRef.current, files, blockDropPos(view, event)).catch((e) => onError?.(`Couldn't add file: ${e.message}`));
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

  // A page was just dragged into this one: scroll to where it landed and flash it.
  useEffect(() => {
    const r = bridge.reveal;
    if (!editor || !r || r.path !== page.path) return;
    const t = setTimeout(() => {
      if (editor.isDestroyed || bridge.reveal !== r) return;
      bridge.reveal = null;
      const { doc } = editor.state;
      let at = -1;
      doc.forEach((n, pos) => {
        if (n.type.name === 'heading' && n.textContent.trim() === r.title.trim()) at = pos;
      });
      if (at < 0) return;
      const els = [];
      doc.forEach((n, pos) => {
        if (pos < at || (n.isTextblock && !n.content.size)) return;
        const el = editor.view.nodeDOM(pos);
        if (el?.classList) els.push(el);
      });
      const host = editor.view.dom.closest('.page');
      if (!els.length || !host) return;
      els[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
      // An overlay rather than classes on the text: ProseMirror would undo those.
      const h = host.getBoundingClientRect();
      const top = Math.min(...els.map((el) => el.getBoundingClientRect().top));
      const bottom = Math.max(...els.map((el) => el.getBoundingClientRect().bottom));
      const left = Math.min(...els.map((el) => el.getBoundingClientRect().left));
      const right = Math.max(...els.map((el) => el.getBoundingClientRect().right));
      const flash = document.createElement('div');
      flash.className = 'just-appended';
      Object.assign(flash.style, { top: `${top - h.top - 6}px`, left: `${left - h.left - 10}px`, width: `${right - left + 20}px`, height: `${bottom - top + 12}px` });
      host.appendChild(flash);
      setTimeout(() => flash.remove(), 2700);
    }, 60);
    return () => clearTimeout(t);
  }, [editor, page.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Right-click → Add to Collapsible Section: the highlighted lines go into a closed toggle.
  useEffect(() => {
    const make = () => {
      const ed = editorRef.current;
      if (!ed || ed.isDestroyed || ed.state.selection.empty) return;
      if (!ed.chain().focus().setToggle({ collapsed: true }).run()) onError?.("Couldn't make a collapsible section here.");
    };
    window.addEventListener('ln-make-toggle', make);
    return () => window.removeEventListener('ln-make-toggle', make);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Click below the text: start a fresh empty line at the end, like Notion.
  const focusEndRef = useRef(null);
  focusEndRef.current = () => {
    const ed = editorRef.current;
    if (!ed) return;
    const last = ed.state.doc.lastChild;
    if (!(last?.type.name === 'paragraph' && last.content.size === 0)) {
      ed.chain().insertContentAt(ed.state.doc.content.size, { type: 'paragraph' }).run();
    }
    ed.commands.focus('end');
    ed.view.focus(); // TipTap focuses on the next frame; focus now so no keystrokes are lost
  };

  // Select text by dragging from the empty space around it (side margins, below the text,
  // above it), like Notion. A press there anchors at the nearest point in the text and the
  // drag extends the selection; a plain click below the text still starts a new line.
  useEffect(() => {
    const wrap = wrapRef.current;
    const scroller = wrap?.closest('.scroller');
    if (!scroller) return;
    const SKIP = '.cmt-rail, textarea, input, button, a, select, .tc, .ig, .media-block, .conflict-banner, .tb-popover, .suggest-popup, .folder-view';
    // A drag that starts in the text and leaves it (into the margins or below the last line):
    // the browser picks odd end points out there (part of a line, skipping the last paragraph,
    // or nothing at all), so while the pointer is outside the text, set the end point ourselves.
    const onTextDown = (e, ed) => {
      if (e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target.closest?.('table, .ig, .media-block, [contenteditable="false"], a')) return;
      const dom = ed.view.dom;
      const hit = ed.view.posAtCoords({ left: e.clientX, top: e.clientY });
      if (!hit) return;
      const { selection } = ed.state;
      if (!selection.empty && hit.pos >= selection.from && hit.pos <= selection.to) return; // dragging selected text
      const anchor = hit.pos;
      let frame = null;
      let lastX = e.clientX;
      let lastY = e.clientY;
      const fix = () => {
        frame = null;
        if (ed.isDestroyed) return;
        const r = dom.getBoundingClientRect();
        const outside = lastX < r.left || lastX > r.right || lastY < r.top || lastY > r.bottom;
        if (!outside) return;
        let head;
        if (lastY > r.bottom) head = TextSelection.atEnd(ed.state.doc).from;
        else if (lastY < r.top) head = TextSelection.atStart(ed.state.doc).from;
        else {
          const p = ed.view.posAtCoords({ left: Math.min(Math.max(lastX, r.left + 2), r.right - 2), top: lastY });
          if (!p) return;
          head = p.pos;
        }
        const { doc } = ed.state;
        if (anchor > doc.content.size) return;
        const sel = TextSelection.between(doc.resolve(anchor), doc.resolve(head));
        if (!sel.eq(ed.state.selection)) ed.view.dispatch(ed.state.tr.setSelection(sel));
      };
      // After the browser's own update for this move, so ours is the one that sticks.
      const move = (ev) => {
        lastX = ev.clientX;
        lastY = ev.clientY;
        if (!frame) frame = requestAnimationFrame(fix);
      };
      const up = (ev) => {
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', up);
        if (frame) cancelAnimationFrame(frame);
        lastX = ev.clientX;
        lastY = ev.clientY;
        requestAnimationFrame(fix);
      };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    };
    const onDown = (e) => {
      const ed = editorRef.current;
      if (e.button !== 0 || e.detail > 1 || !ed || ed.isDestroyed) return;
      const dom = ed.view.dom;
      if (dom.contains(e.target)) return onTextDown(e, ed);
      if (e.target.closest?.(SKIP)) return;
      const inTail = !!e.target.closest?.('.page-tail');
      e.preventDefault();
      e.stopPropagation();
      const docEnd = () => TextSelection.atEnd(ed.state.doc).from;
      // Nearest text position to a point, clamped into the text column.
      const posAt = (cx, cy) => {
        const r = dom.getBoundingClientRect();
        if (cy < r.top) return TextSelection.atStart(ed.state.doc).from;
        if (cy > r.bottom) return docEnd();
        const hit = ed.view.posAtCoords({ left: Math.min(Math.max(cx, r.left + 2), r.right - 2), top: cy });
        return hit ? hit.pos : docEnd();
      };
      const select = (anchor, head) => {
        const { doc } = ed.state;
        const sel = TextSelection.between(doc.resolve(anchor), doc.resolve(head));
        ed.view.dispatch(ed.state.tr.setSelection(sel));
      };
      const anchor = posAt(e.clientX, e.clientY);
      let moved = false;
      let lastY = e.clientY;
      let lastX = e.clientX;
      let scrollTimer = null;
      ed.view.focus();
      if (!inTail) select(anchor, anchor);
      const extend = () => select(anchor, posAt(lastX, lastY));
      const autoscroll = () => {
        const r = scroller.getBoundingClientRect();
        const step = lastY > r.bottom - 30 ? 14 : lastY < r.top + 30 ? -14 : 0;
        if (step) {
          scroller.scrollTop += step;
          extend();
        }
        scrollTimer = step ? requestAnimationFrame(autoscroll) : null;
      };
      const move = (ev) => {
        if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return;
        moved = true;
        lastX = ev.clientX;
        lastY = ev.clientY;
        extend();
        if (!scrollTimer) autoscroll();
      };
      const up = () => {
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', up);
        if (scrollTimer) cancelAnimationFrame(scrollTimer);
        if (!moved && inTail) focusEndRef.current?.(); // click below the text: new line at the end
      };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    };
    scroller.addEventListener('mousedown', onDown);
    return () => scroller.removeEventListener('mousedown', onDown);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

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
    setBase: (v) => {
      base.current = v;
    },
    // "Keep my version": overwrite the file with what's in this editor.
    keepMine: () => {
      dirty.current = true;
      return flush({ force: true });
    },
    focus: (where = 'start') => editorRef.current?.commands.focus(where),
    // Page history: the page as Markdown now, and replacing it with an older version. The
    // replacement is a normal edit, so it saves and ⌘Z undoes it.
    getBody: () => (editorRef.current ? docToMarkdown(editorRef.current.getJSON(), ctx()) : null),
    setBody: (md) => {
      const ed = editorRef.current;
      if (!ed) return;
      ed.chain().setContent(markdownToHtml(md, ctx()), true).focus('start').run();
    },
    // Email inbox: add entries to the open page without disturbing the cursor, then save at once.
    // Resolves true only once they're safely in the file.
    appendMarkdown: async (md, atTop = false) => {
      const ed = editorRef.current;
      if (!ed || ed.isDestroyed || conflict.current) return false;
      const html = markdownToHtml(md, ctx());
      const doc = ed.state.doc;
      const empty = !doc.textContent.trim() && doc.childCount <= 1 && !doc.firstChild?.isAtom;
      if (empty) ed.chain().setContent(html, true).run();
      else if (atTop) ed.chain().insertContentAt(0, `${html}<hr>`, { updateSelection: false }).run();
      else ed.chain().insertContentAt(doc.content.size, `<hr>${html}`, { updateSelection: false }).run();
      dirty.current = true;
      await flush();
      return !saveFailed.current && !conflict.current;
    },
    // Clicking below the content starts a fresh empty block, like Notion.
    focusEnd: () => focusEndRef.current?.(),
    // After a page is renamed, point links to it (and its sub-pages) at the new path.
    // Spelling fix from the right-click menu: replace the misspelled word at (or next to) the
    // cursor. Goes through the editor, so it saves and can be undone like any edit.
    replaceWord: (misspelled, replacement, at) => {
      const ed = editorRef.current;
      if (!ed || !misspelled) return false;
      let pos = ed.state.selection.from;
      if (at) {
        const hit = ed.view.posAtCoords({ left: at.x, top: at.y });
        if (hit) pos = hit.pos;
      }
      const $p = ed.state.doc.resolve(pos);
      const parent = $p.parent;
      if (!parent.isTextblock) return false;
      // One character per position (inline chips count as one), so offsets map to positions.
      const text = parent.textBetween(0, parent.content.size, undefined, '\ufffc');
      const isWordChar = (c) => /[\p{L}\p{N}'’-]/u.test(c);
      let s = $p.parentOffset;
      let e = $p.parentOffset;
      while (s > 0 && isWordChar(text[s - 1])) s--;
      while (e < text.length && isWordChar(text[e])) e++;
      if (text.slice(s, e) !== misspelled) {
        // Not exactly under the cursor: use the nearest occurrence in this paragraph.
        let best = -1;
        for (let i = text.indexOf(misspelled); i >= 0; i = text.indexOf(misspelled, i + 1)) {
          if (best < 0 || Math.abs(i - $p.parentOffset) < Math.abs(best - $p.parentOffset)) best = i;
        }
        if (best < 0) return false;
        s = best;
        e = best + misspelled.length;
      }
      const start = $p.start();
      ed.chain().focus().insertContentAt({ from: start + s, to: start + e }, replacement).run();
      return true;
    },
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

  // Page chips: click opens the page here; ⌘/Ctrl-click opens a new tab, ⇧-click a new window,
  // middle-click a new tab (links inside an editable area don't do this on their own).
  const openChip = (e, mode) => {
    const a = e.target.closest?.('a.page-link');
    if (!a) return false;
    e.preventDefault();
    const path = a.getAttribute('data-path');
    if (!path) return true;
    if (mode === 'tab') openInNewTab(pageHash(path));
    else if (mode === 'window') openInNewWindow(pageHash(path));
    else onNavigate(path);
    return true;
  };
  const onClick = (e) => {
    // File chips open the file (a new tab in the browser; the default app on the desktop).
    const file = e.target.closest?.('a.file-chip');
    if (file) {
      e.preventDefault();
      window.open(file.getAttribute('href'), '_blank');
      return;
    }
    const mode = e.metaKey || e.ctrlKey ? 'tab' : e.shiftKey ? 'window' : null;
    openChip(e, mode);
  };
  const onAuxClick = (e) => {
    if (e.button === 1) openChip(e, 'tab');
  };

  return (
    <>
      {toolbarSlot && createPortal(<Toolbar editor={editor} onError={onError} secret={secret} />, toolbarSlot)}
      <div className="editor-wrap" ref={wrapRef}>
        <EditorContent editor={editor} onClick={onClick} onAuxClick={onAuxClick} />
        <TableControls editor={editor} wrapRef={wrapRef} />
      </div>
      <AiEditBox editor={editor} />
      <FindBar editor={editor} />
      {secret ? <SecretNoComments /> : <CommentsRail editor={editor} path={page.path} visible={commentsOn} onShow={onShowComments} onCount={onCommentCount} />}
    </>
  );
});

// Secret notes have no comments (they'd store the note's text unencrypted).
function SecretNoComments() {
  useEffect(() => {
    const say = () => bridge.toast?.("Comments aren't available in secret notes.");
    window.addEventListener('ln-comment-new', say);
    return () => window.removeEventListener('ln-comment-new', say);
  }, []);
  return null;
}

export default PageEditor;
