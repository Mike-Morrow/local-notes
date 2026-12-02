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

export const FileAttachment = Node.create({
  name: 'fileAttachment',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return { src: { default: '' }, name: { default: null } };
  },

  parseHTML() {
    return [
      {
        tag: 'a[data-ln-file]',
        getAttrs: (el) => ({ src: el.getAttribute('data-ln-file') || '', name: el.getAttribute('data-label') || null }),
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

  renderText({ node }) {
    return node.attrs.name || basename(node.attrs.src);
  },
});
