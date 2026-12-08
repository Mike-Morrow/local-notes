// Video/audio players and file attachments.
//   ![[attachments/clip.mp4]]       → inline video player (audio files get an audio player)
//   [[attachments/report.pdf]]      → a clickable file chip that opens the file
// Both use Obsidian's own syntax, so the same files embed/link correctly in Obsidian.
import { Node } from '@tiptap/core';
import { basename, fileUrl } from '../paths.js';

const VIDEO_EXT = /\.(mp4|m4v|mov|webm|ogv)$/i;
const AUDIO_EXT = /\.(mp3|wav|m4a|aac|ogg|oga|flac|opus)$/i;
export const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;

export function mediaKind(nameOrFile) {
  const name = typeof nameOrFile === 'string' ? nameOrFile : nameOrFile?.name || '';
  const type = typeof nameOrFile === 'string' ? '' : nameOrFile?.type || '';
  if (type.startsWith('image/') || IMAGE_EXT.test(name)) return 'image';
  if (type.startsWith('video/') || VIDEO_EXT.test(name)) return 'video';
  if (type.startsWith('audio/') || AUDIO_EXT.test(name)) return 'audio';
  return 'file';
}

export const MediaBlock = Node.create({
  name: 'mediaBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return { src: { default: '' }, kind: { default: 'video' } };
  },

  parseHTML() {
    const getAttrs = (el) => ({ src: el.getAttribute('data-src') || '', kind: el.getAttribute('data-ln-media') || 'video' });
    return [
      { tag: 'span[data-ln-media]', getAttrs },
      { tag: 'div[data-ln-media]', getAttrs },
    ];
  },

  renderHTML({ node }) {
    return ['div', { 'data-ln-media': node.attrs.kind, 'data-src': node.attrs.src }];
  },

  renderText({ node }) {
    return basename(node.attrs.src);
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('div');
      dom.className = `media-block media-${node.attrs.kind}`;
      dom.contentEditable = 'false';

      const head = document.createElement('div');
      head.className = 'media-head';
      const name = document.createElement('span');
      name.className = 'media-name';
      name.textContent = `${node.attrs.kind === 'audio' ? '🎵' : '🎬'} ${basename(node.attrs.src)}`;
      const remove = document.createElement('button');
      remove.className = 'media-remove';
      remove.type = 'button';
      remove.textContent = 'Remove';
      remove.addEventListener('click', () => {
        const pos = getPos();
        editor.chain().focus().deleteRange({ from: pos, to: pos + node.nodeSize }).run();
      });
      head.append(name, remove);

      const player = document.createElement(node.attrs.kind === 'audio' ? 'audio' : 'video');
      player.controls = true;
      player.preload = 'metadata';
      player.src = fileUrl(node.attrs.src);
      dom.append(head, player);

      return {
        dom,
        // Let the player's own controls and the Remove button work.
        stopEvent: (e) => !!(e.target instanceof Element && e.target.closest('video, audio, button')),
        ignoreMutation: () => true,
      };
    };
  },
});

const isPdf = (src) => /\.pdf$/i.test(src || '');
const PREVIEW_H_KEY = 'local-notes:pdf-preview-height';

// A link to an attached file, shown as a chip. PDFs get a button to preview them right in the page
// (saved as Obsidian's ![[file.pdf]] embed, which Obsidian also shows inline; plain [[file.pdf]]
// stays a chip).
export const FileAttachment = Node.create({
  name: 'fileAttachment',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return { src: { default: '' }, name: { default: null }, preview: { default: false } };
  },

  parseHTML() {
    return [
      {
        tag: 'a[data-ln-file]',
        getAttrs: (el) => ({
          src: el.getAttribute('data-ln-file') || '',
          name: el.getAttribute('data-label') || null,
          preview: el.getAttribute('data-embed') === '1' && isPdf(el.getAttribute('data-ln-file')),
        }),
      },
    ];
  },

  renderHTML({ node }) {
    const label = node.attrs.name || basename(node.attrs.src);
    return [
      'a',
      {
        'data-ln-file': node.attrs.src,
        ...(node.attrs.name ? { 'data-label': node.attrs.name } : {}),
        ...(node.attrs.preview ? { 'data-embed': '1' } : {}),
        class: 'file-chip',
        href: fileUrl(node.attrs.src),
        target: '_blank',
        rel: 'noopener',
        title: `${node.attrs.src}\nClick to open`,
      },
      ['span', { class: 'file-chip-icon' }, '📎'],
      ['span', { class: 'file-chip-name' }, label],
    ];
  },

  addNodeView() {
    return ({ node, editor, getPos }) => {
      let current = node;
      const dom = document.createElement('span');
      dom.className = 'file-attachment';
      const chip = document.createElement('a');
      chip.className = 'file-chip';
      chip.target = '_blank';
      chip.rel = 'noopener';
      const icon = document.createElement('span');
      icon.className = 'file-chip-icon';
      icon.textContent = '📎';
      const name = document.createElement('span');
      name.className = 'file-chip-name';
      chip.append(icon, name);
      dom.append(chip);

      let btn = null;
      let frameBox = null;
      if (isPdf(node.attrs.src)) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'file-chip-preview';
        btn.contentEditable = 'false';
        btn.innerHTML =
          '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
        btn.addEventListener('mousedown', (e) => e.preventDefault());
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const pos = getPos();
          if (typeof pos !== 'number') return;
          editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, null, { ...current.attrs, preview: !current.attrs.preview }));
        });
        dom.append(btn);
      }

      const sync = () => {
        const { src, name: label, preview } = current.attrs;
        chip.href = fileUrl(src);
        chip.title = `${src}\nClick to open`;
        name.textContent = label || basename(src);
        if (!btn) return;
        btn.title = preview ? 'Hide preview' : 'Preview PDF';
        btn.setAttribute('aria-pressed', String(!!preview));
        dom.classList.toggle('previewing', !!preview);
        if (preview && !frameBox) {
          // A resizable box (drag its bottom-right corner) with the browser's own PDF viewer in it.
          frameBox = document.createElement('span');
          frameBox.className = 'pdf-preview';
          frameBox.contentEditable = 'false';
          const h = Number(localStorage.getItem(PREVIEW_H_KEY));
          if (h >= 160) frameBox.style.height = `${h}px`;
          const frame = document.createElement('iframe');
          frame.src = `${fileUrl(src)}#view=FitH`;
          frame.title = label || basename(src);
          frameBox.append(frame);
          new ResizeObserver(() => {
            if (frameBox.offsetHeight >= 160) {
              try {
                localStorage.setItem(PREVIEW_H_KEY, String(frameBox.offsetHeight));
              } catch {}
            }
          }).observe(frameBox);
          dom.append(frameBox);
        } else if (!preview && frameBox) {
          frameBox.remove();
          frameBox = null;
        }
      };
      sync();

      return {
        dom,
        update: (n) => {
          if (n.type !== current.type) return false;
          const srcChanged = n.attrs.src !== current.attrs.src;
          current = n;
          if (srcChanged && frameBox) {
            frameBox.remove();
            frameBox = null;
          }
          sync();
          return true;
        },
        ignoreMutation: () => true,
        stopEvent: (e) => !!(btn && btn.contains(e.target)) || !!(frameBox && frameBox.contains(e.target)),
      };
    };
  },

  renderText({ node }) {
    return node.attrs.name || basename(node.attrs.src);
  },
});
