// Substack-style formatting toolbar, pinned under the top bar.
// Every button mirrors an existing keyboard shortcut (shown in its tooltip).

import { useEffect, useRef, useState } from 'react';
import { bridge } from '../bridge.js';
import { dirname } from '../paths.js';
import { insertFiles, pickFiles } from './images.js';
import { docToMarkdown, makeCtx } from '../markdown.js';
import { secretsAvailable } from '../secrets.js';
import { openNewSecret } from './SecretDialog.jsx';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = isMac ? '⌘' : 'Ctrl+';
const ALT = isMac ? '⌥' : 'Alt+';
const SHIFT = isMac ? '⇧' : 'Shift+';

const svg = (children) => (
  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
);
const I = {
  undo: svg(<><path d="M3 7v6h6" /><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13" /></>),
  redo: svg(<><path d="M21 7v6h-6" /><path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7" /></>),
  code: svg(<><path d="m16 18 6-6-6-6" /><path d="m8 6-6 6 6 6" /></>),
  comment: svg(<><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" /><path d="M13 9v6M10 12h6" /></>),
  secret: svg(<><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>),
  link: svg(<><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></>),
  quote: svg(<><path d="M3 21c3 0 7-1 7-8V5c0-1.25-.76-2-2-2H4c-1.25 0-2 .75-2 1.97V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 0-1 1.03V20c0 1 0 1 1 1z" /><path d="M15 21c3 0 7-1 7-8V5c0-1.25-.76-2-2-2h-4c-1.25 0-2 .75-2 1.97V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z" /></>),
  bullet: svg(<><path d="M8 6h13M8 12h13M8 18h13" /><path d="M3 6h.01M3 12h.01M3 18h.01" /></>),
  ordered: svg(<><path d="M10 6h11M10 12h11M10 18h11" /><path d="M4 6h1v4M4 10h2M6 18H4c0-1 2-2 2-3s-1-1.5-2-1" /></>),
  check: svg(<><path d="m3 17 2 2 4-4" /><path d="m3 7 2 2 4-4" /><path d="M13 6h8M13 12h8M13 18h8" /></>),
  codeBlock: svg(<><rect x="3" y="3" width="18" height="18" rx="2" /><path d="m10 9-3 3 3 3" /><path d="m14 15 3-3-3-3" /></>),
  toggle: svg(<><path d="m4 6 3 3 3-3" /><path d="M13 7.5h8" /><path d="M7 14h14M7 19h10" opacity=".55" /></>),
  divider: svg(<><path d="M3 12h18" /><path d="M8 6h8M8 18h8" opacity=".4" /></>),
  image: svg(<><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="9" cy="9" r="2" /><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21" /></>),
  table: svg(<><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18M3 15h18M9 3v18" /></>),
  pageLink: svg(<><path d="M14 2v4a2 2 0 0 0 2 2h4" /><path d="M4 11V4a2 2 0 0 1 2-2h9l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h7" /><path d="m10 18 3-3-3-3" /></>),
  media: svg(<><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" /></>),
  copyMd: svg(<><rect x="8" y="8" width="13" height="13" rx="2" /><path d="M4 16V5a2 2 0 0 1 2-2h11" /><path d="M11 18v-6l2 2.5 2-2.5v6" /></>),
  copyPath: svg(<><path d="M4 20h16a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1h-8l-2-3H4a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1z" /><path d="m10 16 4-6" /></>),
  done: svg(<path d="M20 6 9 17l-5-5" />),
  chevron: (
    <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="m4 6 4 4 4-4" />
    </svg>
  ),
};

function useOutsideClose(open, close) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => ref.current && !ref.current.contains(e.target) && close();
    const onKey = (e) => e.key === 'Escape' && close();
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, close]);
  return ref;
}

function Btn({ icon, label, text, shortcut, active, disabled, onClick, className = '' }) {
  return (
    <button
      type="button"
      className={`tb-btn${active ? ' active' : ''}${text ? ' tb-labelled' : ''} ${className}`}
      title={shortcut ? `${label} (${shortcut})` : label}
      aria-label={label}
      aria-pressed={active || undefined}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()} // keep the editor's selection
      onClick={onClick}
    >
      {icon}
      {text && <span className="tb-text">{text}</span>}
    </button>
  );
}

// Copies text and shows a checkmark for a moment so you know it worked.
function CopyBtn({ icon, label, getText, onError }) {
  const [done, setDone] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <Btn
      icon={done ? I.done : icon}
      label={done ? 'Copied' : label}
      className={done ? 'tb-copied' : ''}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(getText());
          setDone(true);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => setDone(false), 1400);
        } catch (e) {
          onError?.(`Couldn't copy: ${e.message}`);
        }
      }}
    />
  );
}

// The page as plain markdown, title first: no hidden front matter, no app-only comments (crop, column widths).
function pageMarkdown(editor) {
  const md = docToMarkdown(editor.getJSON(), makeCtx(bridge.currentPath || '', bridge.pages, bridge.files));
  const body = md.replace(/<!--\s*ln:[^>]*-->/g, '').replace(/\n{3,}/g, '\n\n').trim();
  // Lead with the page title (the big header above the text), unless the text already starts with it.
  const title = bridge.pages.find((p) => p.path === bridge.currentPath)?.title;
  if (!title || body.startsWith(`# ${title}\n`) || body === `# ${title}`) return body + '\n';
  return body ? `# ${title}\n\n${body}\n` : `# ${title}\n`;
}

function pageFilePath() {
  const rel = bridge.currentPath || '';
  const root = (bridge.vaultPath || '').replace(/\/+$/, '');
  return root ? `${root}/${rel}` : rel;
}

const Group = ({ label, children }) => (
  <div className="tb-group" role="group" aria-label={label}>
    {children}
  </div>
);

const STYLES = [
  { label: 'Normal text', short: `${MOD}${ALT}0`, isActive: (e) => e.isActive('paragraph'), run: (c) => c.setParagraph() },
  { label: 'Heading 1', short: `${MOD}${ALT}1`, cls: 'h1', isActive: (e) => e.isActive('heading', { level: 1 }), run: (c) => c.setHeading({ level: 1 }) },
  { label: 'Heading 2', short: `${MOD}${ALT}2`, cls: 'h2', isActive: (e) => e.isActive('heading', { level: 2 }), run: (c) => c.setHeading({ level: 2 }) },
  { label: 'Heading 3', short: `${MOD}${ALT}3`, cls: 'h3', isActive: (e) => e.isActive('heading', { level: 3 }), run: (c) => c.setHeading({ level: 3 }) },
];

function StyleMenu({ editor }) {
  const [open, setOpen] = useState(false);
  const ref = useOutsideClose(open, () => setOpen(false));
  const current = STYLES.find((s) => s.isActive(editor));
  return (
    <div className="tb-dropdown" ref={ref}>
      <button
        type="button"
        className="tb-btn tb-select"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen(!open)}
        title="Text style"
      >
        <span>{current?.label || (editor.isActive('codeBlock') ? 'Code' : 'Style')}</span>
        {I.chevron}
      </button>
      {open && (
        <div className="tb-menu">
          {STYLES.map((s) => (
            <button
              key={s.label}
              className={`tb-menu-item ${s.cls || ''}${s.isActive(editor) ? ' active' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                s.run(editor.chain().focus()).run();
                setOpen(false);
              }}
            >
              <span>{s.label}</span>
              <kbd>{s.short}</kbd>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function normalizeHref(raw) {
  const v = raw.trim();
  if (!v) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(v) || v.startsWith('#') || v.startsWith('/')) return v;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return `mailto:${v}`;
  return `https://${v}`;
}

function LinkButton({ editor }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const close = () => setOpen(false);
  const ref = useOutsideClose(open, close);

  const show = () => {
    setUrl(editor.getAttributes('link').href || '');
    setOpen(true);
  };

  // ⌘K anywhere in the editor opens this popover.
  useEffect(() => {
    window.addEventListener('ln-open-link', show);
    return () => window.removeEventListener('ln-open-link', show);
  });

  const apply = () => {
    const href = normalizeHref(url);
    const chain = editor.chain().focus();
    if (!href) chain.extendMarkRange('link').unsetLink().run();
    else if (editor.state.selection.empty && !editor.isActive('link'))
      chain
        .insertContent([
          { type: 'text', text: url.trim(), marks: [{ type: 'link', attrs: { href } }] },
          { type: 'text', text: ' ' },
        ])
        .run();
    else chain.extendMarkRange('link').setLink({ href }).run();
    close();
  };

  return (
    <div className="tb-dropdown" ref={ref}>
      <Btn icon={I.link} label="Link" shortcut={`${MOD}K`} active={editor.isActive('link') || open} onClick={() => (open ? close() : show())} />
      {open && (
        <form
          className="tb-popover"
          onSubmit={(e) => {
            e.preventDefault();
            apply();
          }}
        >
          <input
            autoFocus
            placeholder="Paste or type a link…"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => {
              // Handle Enter here (not via form submit) so the keypress can't leak into the editor.
              if (e.key === 'Enter') {
                e.preventDefault();
                apply();
              } else if (e.key === 'Escape') {
                close();
                editor.commands.focus();
              }
            }}
          />
          <button type="submit" className="tb-pop-btn primary">
            Apply
          </button>
          {editor.isActive('link') && (
            <button
              type="button"
              className="tb-pop-btn"
              onClick={() => {
                editor.chain().focus().extendMarkRange('link').unsetLink().run();
                close();
              }}
            >
              Remove
            </button>
          )}
        </form>
      )}
    </div>
  );
}

// Insert a link to another page: search your pages, or create a new sub-page.
// With text selected, the selected text becomes the link's label.
function PageLinkButton({ editor }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const close = () => setOpen(false);
  const ref = useOutsideClose(open, close);
  const listRef = useRef(null);

  const query = q.trim().toLowerCase();
  const pages = bridge.pages
    .filter((p) => p.path !== bridge.currentPath && (!query || p.title.toLowerCase().includes(query) || p.path.toLowerCase().includes(query)))
    .sort((a, b) => (query ? (b.title.toLowerCase().startsWith(query) ? 1 : 0) - (a.title.toLowerCase().startsWith(query) ? 1 : 0) : 0))
    .slice(0, 50);
  const items = [...pages.map((p) => ({ kind: 'page', ...p })), { kind: 'new', title: q.trim() || 'Untitled' }];
  useEffect(() => setSel(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const insert = (path) => {
    const { from, to, empty } = editor.state.selection;
    const label = empty ? null : editor.state.doc.textBetween(from, to, ' ').trim() || null;
    editor
      .chain()
      .focus()
      .insertContent([{ type: 'pageLink', attrs: { path, label } }, { type: 'text', text: ' ' }])
      .run();
  };
  const choose = async (it) => {
    close();
    if (it.kind === 'page') return insert(it.path);
    const path = await bridge.createSubpage({ title: it.title });
    if (path) insert(path);
  };

  return (
    <div className="tb-dropdown" ref={ref}>
      <Btn
        icon={I.pageLink}
        label="Link to page"
        shortcut="@"
        active={open}
        onClick={() => {
          setQ('');
          setOpen(!open);
        }}
      />
      {open && (
        <div className="tb-popover tb-pages">
          <input
            autoFocus
            placeholder="Search pages…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSel((s) => Math.min(items.length - 1, s + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSel((s) => Math.max(0, s - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                choose(items[sel]);
              } else if (e.key === 'Escape') {
                close();
                editor.commands.focus();
              }
            }}
          />
          <div className="tb-page-list" ref={listRef}>
            {items.map((it, i) => (
              <button
                key={it.kind === 'page' ? it.path : '__new'}
                className={`tb-page-item${i === sel ? ' active' : ''}${it.kind === 'new' ? ' new' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setSel(i)}
                onClick={() => choose(it)}
              >
                <span className="tb-page-icon">{it.kind === 'page' ? '📄' : '+'}</span>
                <span className="tb-page-text">
                  <span className="tb-page-title">{it.kind === 'page' ? it.title : `New sub-page “${it.title}”`}</span>
                  {it.kind === 'page' && dirname(it.path) && <span className="tb-page-path">{dirname(it.path)}</span>}
                </span>
              </button>
            ))}
            {!pages.length && query && <div className="tb-page-empty">No pages match “{q.trim()}”</div>}
          </div>
        </div>
      )}
    </div>
  );
}

const TABLE_ACTIONS = [
  { label: 'Add row above', run: (c) => c.addRowBefore() },
  { label: 'Add row below', run: (c) => c.addRowAfter() },
  { label: 'Add column left', run: (c) => c.addColumnBefore() },
  { label: 'Add column right', run: (c) => c.addColumnAfter() },
  { sep: true },
  { label: 'Delete row', run: (c) => c.deleteRow(), danger: true },
  { label: 'Delete column', run: (c) => c.deleteColumn(), danger: true },
  { label: 'Delete table', run: (c) => c.deleteTable(), danger: true },
];

function TableButton({ editor }) {
  const [open, setOpen] = useState(false);
  const ref = useOutsideClose(open, () => setOpen(false));
  const inTable = editor.isActive('table');
  if (!inTable) {
    return (
      <Btn
        icon={I.table}
        label="Insert table"
        text="Table"
        // Insert after the selection rather than replacing selected text.
        onClick={() =>
          editor.chain().focus().setTextSelection(editor.state.selection.to).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
        }
      />
    );
  }
  return (
    <div className="tb-dropdown" ref={ref}>
      <button
        type="button"
        className="tb-btn tb-select active"
        title="Table options"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen(!open)}
      >
        {I.table}
        {I.chevron}
      </button>
      {open && (
        <div className="tb-menu">
          {TABLE_ACTIONS.map((a, i) =>
            a.sep ? (
              <div key={i} className="tb-menu-sep" />
            ) : (
              <button
                key={a.label}
                className={`tb-menu-item${a.danger ? ' danger' : ''}`}
                disabled={!a.run(editor.can().chain().focus()).run()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  a.run(editor.chain().focus()).run();
                  setOpen(false);
                }}
              >
                {a.label}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}

export default function Toolbar({ editor, onError }) {
  if (!editor) return null;
  const c = () => editor.chain().focus();
  return (
    <div className="toolbar" role="toolbar" aria-label="Formatting">
      <Group label="History">
        <Btn icon={I.undo} label="Undo" shortcut={`${MOD}Z`} disabled={!editor.can().undo()} onClick={() => c().undo().run()} />
        <Btn icon={I.redo} label="Redo" shortcut={`${MOD}${SHIFT}Z`} disabled={!editor.can().redo()} onClick={() => c().redo().run()} />
      </Group>
      <Group label="Text style">
        <StyleMenu editor={editor} />
      </Group>
      <Group label="Formatting">
        <Btn icon={<b className="tb-glyph">B</b>} label="Bold" shortcut={`${MOD}B`} active={editor.isActive('bold')} onClick={() => c().toggleBold().run()} />
        <Btn icon={<i className="tb-glyph serif">I</i>} label="Italic" shortcut={`${MOD}I`} active={editor.isActive('italic')} onClick={() => c().toggleItalic().run()} />
        <Btn icon={<s className="tb-glyph">S</s>} label="Strikethrough" shortcut={`${MOD}${SHIFT}S`} active={editor.isActive('strike')} onClick={() => c().toggleStrike().run()} />
        <Btn icon={I.code} label="Inline code" shortcut={`${MOD}E`} active={editor.isActive('code')} onClick={() => c().toggleCode().run()} />
        <LinkButton editor={editor} />
        <PageLinkButton editor={editor} />
      </Group>
      <Group label="Blocks">
        <Btn icon={I.bullet} label="Bulleted list" shortcut={`${MOD}${SHIFT}8`} active={editor.isActive('bulletList')} onClick={() => c().toggleBulletList().run()} />
        <Btn icon={I.ordered} label="Numbered list" shortcut={`${MOD}${SHIFT}7`} active={editor.isActive('orderedList')} onClick={() => c().toggleOrderedList().run()} />
        <Btn icon={I.check} label="Checklist" shortcut={`${MOD}${SHIFT}9`} active={editor.isActive('taskList')} onClick={() => c().toggleTaskList().run()} />
        <Btn icon={I.quote} label="Block quote" shortcut={`${MOD}${SHIFT}B`} active={editor.isActive('blockquote')} onClick={() => c().toggleBlockquote().run()} />
        <Btn icon={I.codeBlock} label="Code block" shortcut={`${MOD}${ALT}C`} active={editor.isActive('codeBlock')} onClick={() => c().toggleCodeBlock().run()} />
        <Btn icon={I.toggle} label="Toggle (collapsible section)" shortcut={`${MOD}${ALT}T`} active={editor.isActive('toggle')} onClick={() => c().setToggle().run()} />
        <Btn icon={I.divider} label="Divider" onClick={() => c().setHorizontalRule().run()} />
      </Group>
      <Group label="Insert">
        <Btn
          icon={I.media}
          label="Upload image, video, audio, PDF or other file (or drag files into the page)"
          text="Upload"
          onClick={async () => {
            const files = await pickFiles();
            if (files.length) insertFiles(editor, files).catch((e) => onError?.(`Couldn't add file: ${e.message}`));
          }}
        />
        <TableButton editor={editor} />
        {secretsAvailable && (
          <Btn icon={I.secret} label="Secret (encrypted; select text first to turn it into one)" text="Secret" shortcut={`${MOD}${SHIFT}L`} onClick={openNewSecret} />
        )}
        <Btn
          icon={I.comment}
          label="Add a comment on the highlighted text"
          text="Comment"
          shortcut={`${MOD}${SHIFT}M`}
          onClick={() => window.dispatchEvent(new CustomEvent('ln-comment-new'))}
        />
      </Group>
      <Group label="Copy">
        <CopyBtn icon={I.copyMd} label="Copy page as markdown" getText={() => pageMarkdown(editor)} onError={onError} />
        <CopyBtn icon={I.copyPath} label="Copy file path" getText={pageFilePath} onError={onError} />
      </Group>
    </div>
  );
}
