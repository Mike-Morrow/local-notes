// Secret chip: 🔒 Label •••••• with reveal and copy buttons. The value stays encrypted in the page;
// revealing or copying asks for Touch ID / your password (desktop app). Click the label to edit.

import { Node } from '@tiptap/core';
import { copySecret, revealSecret } from '../secrets.js';

const REVEAL_MS = 20_000;
const svg = (d) =>
  `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const EYE = svg('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>');
const EYE_OFF = svg('<path d="M9.9 4.2A10 10 0 0 1 12 4c6.4 0 10 8 10 8a17 17 0 0 1-2.2 3.2M6.6 6.6A17 17 0 0 0 2 12s3.6 8 10 8a10 10 0 0 0 5.4-1.6"/><path d="m2 2 20 20"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>');
const COPY = svg('<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M4 16V5a2 2 0 0 1 2-2h11"/>');
const LOCK = svg('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>');

export const Secret = Node.create({
  name: 'secret',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      label: { default: 'Secret', parseHTML: (el) => el.getAttribute('data-label') || 'Secret' },
      token: { default: '', parseHTML: (el) => el.getAttribute('data-token') || '' },
    };
  },

  parseHTML: () => [{ tag: 'span[data-secret]' }],
  renderHTML: ({ node }) => ['span', { 'data-secret': '', 'data-label': node.attrs.label, 'data-token': node.attrs.token }, `🔒 ${node.attrs.label}`],
  renderText: ({ node }) => `🔒 ${node.attrs.label}`,

  addKeyboardShortcuts() {
    return {
      'Mod-Shift-l': () => {
        window.dispatchEvent(new CustomEvent('ln-secret-new'));
        return true;
      },
    };
  },

  addNodeView() {
    return ({ node, getPos }) => {
      let current = node;
      let hideTimer = null;
      const dom = document.createElement('span');
      dom.className = 'secret-chip';
      dom.contentEditable = 'false';
      const icon = document.createElement('span');
      icon.className = 'secret-icon';
      icon.innerHTML = LOCK;
      const label = document.createElement('button');
      label.type = 'button';
      label.className = 'secret-label';
      label.title = 'Edit secret';
      const value = document.createElement('span');
      value.className = 'secret-value';
      const btn = (cls, html, title) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `secret-btn ${cls}`;
        b.innerHTML = html;
        b.title = title;
        return b;
      };
      const eye = btn('reveal', EYE, 'Reveal (Touch ID)');
      const copy = btn('copy', COPY, 'Copy (Touch ID)');
      dom.append(icon, label, value, eye, copy);

      const hide = () => {
        clearTimeout(hideTimer);
        dom.classList.remove('revealed');
        value.textContent = '••••••';
        eye.innerHTML = EYE;
        eye.title = 'Reveal (Touch ID)';
      };
      const sync = () => {
        label.textContent = current.attrs.label;
        hide();
      };
      sync();

      for (const b of [label, eye, copy]) b.addEventListener('mousedown', (e) => e.preventDefault());
      eye.addEventListener('click', async () => {
        if (dom.classList.contains('revealed')) return hide();
        const v = await revealSecret(current.attrs.token);
        if (v == null) return;
        value.textContent = v;
        dom.classList.add('revealed');
        eye.innerHTML = EYE_OFF;
        eye.title = 'Hide';
        hideTimer = setTimeout(hide, REVEAL_MS);
      });
      copy.addEventListener('click', () => copySecret(current.attrs.token));
      label.addEventListener('click', () => {
        const pos = getPos();
        if (typeof pos === 'number') window.dispatchEvent(new CustomEvent('ln-secret-edit', { detail: { pos, ...current.attrs } }));
      });

      return {
        dom,
        update: (n) => {
          if (n.type !== current.type) return false;
          const changed = n.attrs.token !== current.attrs.token || n.attrs.label !== current.attrs.label;
          current = n;
          if (changed) sync();
          return true;
        },
        ignoreMutation: () => true,
        stopEvent: (e) => e.target instanceof Element && !!e.target.closest('button'),
        destroy: () => clearTimeout(hideTimer),
      };
    };
  },
});
