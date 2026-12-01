// An image block holds one or more images. Two or more = side by side, sharing one height.
// Images can be resized (edge handles), cropped in place (non-destructive), dragged
// between blocks to build rows, or dragged out of a row onto their own line.

import { Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import { NodeSelection } from '@tiptap/pm/state';
import { useEffect, useRef, useState } from 'react';
import { fileUrl } from '../paths.js';
import { GAP, IMG_MIME, columnWidth, equalize, isImageFile, uploadImage } from './images.js';

function imgFromEl(el) {
  let crop = null;
  try {
    crop = JSON.parse(el.getAttribute('data-crop') || 'null');
  } catch {}
  const w = parseInt(el.getAttribute('data-width') || el.getAttribute('width') || '', 10);
  return {
    src: el.getAttribute('src') || '',
    alt: el.getAttribute('alt') || '',
    width: Number.isFinite(w) && w > 0 ? w : null,
    crop,
    nw: null,
    nh: null,
  };
}

export const ImageGroup = Node.create({
  name: 'imageGroup',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      images: {
        default: [],
        parseHTML: (el) => {
          const d = el.getAttribute('data-images');
          if (!d) return null;
          try {
            return JSON.parse(d);
          } catch {
            return null;
          }
        },
        renderHTML: (attrs) => ({ 'data-images': JSON.stringify(attrs.images || []) }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-image-group]' }, { tag: 'img[src]', getAttrs: (el) => ({ images: [imgFromEl(el)] }) }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', { 'data-image-group': '', ...HTMLAttributes }];
  },

  // Which single image inside a row is selected ({ pos, index }); null = the whole block.
  addStorage() {
    return { selected: null };
  },

  addKeyboardShortcuts() {
    // With one image of a row selected, Backspace/Delete removes just that image.
    const del = () => {
      const { state } = this.editor;
      const sel = state.selection;
      const st = this.storage.selected;
      if (!(sel instanceof NodeSelection) || sel.node.type.name !== 'imageGroup' || !st || st.pos !== sel.from) return false;
      const imgs = sel.node.attrs.images;
      if (imgs.length < 2 || !imgs[st.index]) return false;
      const rest = imgs.filter((_, k) => k !== st.index);
      const images = rest.length === 1 ? [{ ...rest[0], width: null }] : equalize(rest, columnWidth(this.editor));
      this.storage.selected = null;
      this.editor.view.dispatch(state.tr.setNodeMarkup(sel.from, undefined, { ...sel.node.attrs, images }));
      return true;
    };
    return { Backspace: del, Delete: del };
  },

  addNodeView() {
    return ReactNodeViewRenderer(ImageGroupView, {
      stopEvent: ({ event }) => {
        if (/^(drag|drop)/.test(event.type)) return true;
        const t = event.target;
        if (!(t instanceof Element)) return false;
        // ProseMirror cancels mousedown on atom nodes, which stops the browser from ever
        // starting a native drag. Keep it out of image mousedowns; the view selects the block itself.
        if (event.type === 'mousedown' && t.closest('.ig-item')) return true;
        return !!t.closest('[data-ig-stop]');
      },
    });
  },
});

const Icon = {
  crop: (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 2v14a2 2 0 0 0 2 2h14" />
      <path d="M18 22V8a2 2 0 0 0-2-2H2" />
    </svg>
  ),
  trash: (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    </svg>
  ),
  unrow: (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="3" width="16" height="7" rx="1.5" />
      <rect x="4" y="14" width="16" height="7" rx="1.5" />
    </svg>
  ),
  open: (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    </svg>
  ),
};

function ImageGroupView({ node, editor, getPos, selected }) {
  const images = node.attrs.images || [];
  const isRow = images.length > 1;
  const rowRef = useRef(null);
  const [cropIndex, setCropIndex] = useState(null);
  const [hint, setHint] = useState(null); // { index, side }
  const [live, setLive] = useState(null); // widths while resizing
  const [busy, setBusy] = useState(false);
  const [selIndex, setSelIndexState] = useState(null); // one image of a row selected
  const storage = editor.storage.imageGroup;
  const setSelIndex = (i) => {
    setSelIndexState(i);
    storage.selected = i == null ? null : { pos: getPos(), index: i };
  };
  useEffect(() => {
    if (selected) return;
    setSelIndexState(null);
    if (storage.selected && storage.selected.pos === getPos()) storage.selected = null;
  }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps
  const single = selected && isRow && selIndex != null && selIndex < images.length;
  const whole = selected && !single;
  const selectWhole = () => {
    editor.commands.setNodeSelection(getPos());
    editor.view.dom.focus({ preventScroll: true });
    setSelIndex(null);
  };

  const current = () => {
    const pos = getPos();
    return { pos, node: editor.state.doc.nodeAt(pos) };
  };

  const commit = (imgs, { silent = false } = {}) => {
    const { pos, node: cur } = current();
    if (!cur) return;
    const tr = editor.state.tr;
    if (!imgs.length) tr.delete(pos, pos + cur.nodeSize);
    else tr.setNodeMarkup(pos, undefined, { ...cur.attrs, images: imgs });
    if (silent) tr.setMeta('ln-silent', true).setMeta('addToHistory', false);
    editor.view.dispatch(tr);
  };

  // Remember natural sizes (in memory only — never written to the file).
  const onLoad = (i, nw, nh) => {
    const { node: cur } = current();
    const im = cur?.attrs.images[i];
    if (!im || (im.nw === nw && im.nh === nh)) return;
    commit(cur.attrs.images.map((x, k) => (k === i ? { ...x, nw, nh } : x)), { silent: true });
  };

  const rowTotal = (imgs) => {
    const el = rowRef.current;
    if (imgs.every((im) => im.width)) return imgs.reduce((s, im) => s + im.width, 0) + GAP * (imgs.length - 1);
    return el ? el.getBoundingClientRect().width : columnWidth(editor);
  };

  // ---- toolbar actions ----
  const remove = (i) => {
    const rest = images.filter((_, k) => k !== i);
    commit(rest.length === 1 ? [{ ...rest[0], width: null }] : rest.length ? equalize(rest, rowTotal(images)) : []);
  };

  const popOut = (i) => {
    const { pos, node: cur } = current();
    const rest = cur.attrs.images.filter((_, k) => k !== i);
    const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
      ...cur.attrs,
      images: rest.length === 1 ? [{ ...rest[0], width: null }] : equalize(rest, columnWidth(editor)),
    });
    tr.insert(pos + cur.nodeSize, editor.schema.nodes.imageGroup.create({ images: [{ ...cur.attrs.images[i], width: null }] }));
    editor.view.dispatch(tr);
  };

  const finishCrop = (i, rect) => {
    const full = rect.x < 0.001 && rect.y < 0.001 && rect.w > 0.999 && rect.h > 0.999;
    const crop = full ? null : rect;
    let next = images.map((im, k) => (k === i ? { ...im, crop } : im));
    if (isRow) next = equalize(next, rowTotal(images));
    setCropIndex(null);
    commit(next);
  };

  // ---- drag & drop between image blocks ----
  const onDragStart = (e, i) => {
    if (cropIndex != null) return e.preventDefault();
    e.dataTransfer.setData(IMG_MIME, JSON.stringify({ pos: getPos(), index: i }));
    e.dataTransfer.effectAllowed = 'move';
    const img = e.currentTarget.querySelector('img');
    if (img) e.dataTransfer.setDragImage(img, 20, 20);
  };

  const dragKind = (e) => {
    const types = [...e.dataTransfer.types];
    if (types.includes(IMG_MIME)) return 'image';
    if (types.includes('Files')) return 'files';
    return null;
  };

  const onDragOver = (e, i) => {
    if (!dragKind(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    const side = e.clientX < r.left + r.width / 2 ? 'left' : 'right';
    if (hint?.index !== i || hint?.side !== side) setHint({ index: i, side });
  };

  const onDrop = async (e, i) => {
    const kind = dragKind(e);
    if (!kind) return;
    e.preventDefault();
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    const at = e.clientX < r.left + r.width / 2 ? i : i + 1;
    setHint(null);

    if (kind === 'image') {
      let payload;
      try {
        payload = JSON.parse(e.dataTransfer.getData(IMG_MIME));
      } catch {
        return;
      }
      moveInto(payload, at);
      return;
    }
    const files = [...e.dataTransfer.files].filter(isImageFile);
    if (!files.length) return;
    setBusy(true);
    try {
      const added = [];
      for (const f of files) added.push(await uploadImage(f));
      const { node: cur } = current();
      const next = [...cur.attrs.images];
      next.splice(at, 0, ...added);
      commit(equalize(next, columnWidth(editor)));
    } finally {
      setBusy(false);
    }
  };

  const moveInto = (payload, at) => {
    const { state } = editor;
    const { pos: myPos, node: me } = current();
    const src = state.doc.nodeAt(payload.pos);
    if (!src || src.type.name !== 'imageGroup') return;
    const moved = src.attrs.images[payload.index];
    if (!moved) return;
    const tr = state.tr;
    if (payload.pos === myPos) {
      const imgs = [...me.attrs.images];
      imgs.splice(payload.index, 1);
      imgs.splice(at > payload.index ? at - 1 : at, 0, moved);
      tr.setNodeMarkup(myPos, undefined, { ...me.attrs, images: imgs });
    } else {
      const target = [...me.attrs.images];
      target.splice(at, 0, moved);
      tr.setNodeMarkup(myPos, undefined, { ...me.attrs, images: equalize(target, columnWidth(editor)) });
      const rest = src.attrs.images.filter((_, k) => k !== payload.index);
      if (!rest.length) tr.delete(payload.pos, payload.pos + src.nodeSize);
      else
        tr.setNodeMarkup(payload.pos, undefined, {
          ...src.attrs,
          images: rest.length === 1 ? [{ ...rest[0], width: null }] : equalize(rest, columnWidth(editor)),
        });
    }
    editor.view.dispatch(tr);
  };

  // ---- resizing (edge handles scale the whole block, keeping heights equal) ----
  const startResize = (e, side) => {
    e.preventDefault();
    e.stopPropagation();
    const row = rowRef.current;
    const items = [...row.querySelectorAll(':scope > .ig-item')];
    const widths = items.map((el) => el.getBoundingClientRect().width);
    const gaps = GAP * (items.length - 1);
    const startTotal = widths.reduce((a, b) => a + b, 0) + gaps;
    const maxTotal = row.parentElement.getBoundingClientRect().width;
    const startX = e.clientX;
    let latest = widths;
    const move = (ev) => {
      const dx = (ev.clientX - startX) * (side === 'right' ? 1 : -1);
      const total = Math.min(maxTotal, Math.max(80 * items.length + gaps, startTotal + dx * 2));
      const s = (total - gaps) / (startTotal - gaps);
      latest = widths.map((w) => Math.round(w * s));
      setLive(latest);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setLive(null);
      const { node: cur } = current();
      commit(cur.attrs.images.map((im, k) => ({ ...im, width: latest[k] })));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const anyNull = images.some((im) => !im.width);
  // Explicit row width: cropped images have no intrinsic width of their own to size the row by.
  const rowWidth = () => {
    const gaps = GAP * (images.length - 1);
    if (live) return live.reduce((a, b) => a + b, 0) + gaps;
    if (!anyNull) return images.reduce((a, im) => a + im.width, 0) + gaps;
    if (isRow) return '100%';
    const im = images[0];
    return im?.nw ? Math.round(im.nw * (im.crop?.w || 1)) : undefined;
  };
  const itemStyle = (im, i) => {
    const w = live ? live[i] : im.width;
    if (w) return { flex: `0 1 ${w}px` };
    if (!isRow) return im.nw ? { flex: `0 1 ${Math.round(im.nw * (im.crop?.w || 1))}px` } : { flex: '0 1 auto' };
    const ar = im.nw ? (im.crop?.w || 1) * im.nw / ((im.crop?.h || 1) * im.nh) : 1.5;
    return { flex: `${ar} 1 0px` };
  };

  return (
    <NodeViewWrapper className={`ig${whole ? ' ig-whole' : ''}${single ? ' ig-has-sel' : ''}${isRow ? ' ig-is-row' : ''}${busy ? ' ig-busy' : ''}`}>
      <div
        className="ig-row"
        ref={rowRef}
        style={{ gap: GAP, width: rowWidth() }}
      >
        {images.map((im, i) => (
          <div
            key={`${i}-${im.src}`}
            className={`ig-item${hint?.index === i ? ` ig-hint-${hint.side}` : ''}${cropIndex === i ? ' ig-cropping' : ''}${single && selIndex === i ? ' ig-item-selected' : ''}`}
            style={itemStyle(im, i)}
            draggable={cropIndex == null}
            onMouseDown={(e) => {
              if (e.button !== 0 || e.target.closest('[data-ig-stop]')) return;
              // Select the whole image block (for Delete / paste-beside) without blocking drag.
              const pos = getPos();
              const sel = editor.state.selection;
              if (!(sel.node && sel.from === pos)) editor.commands.setNodeSelection(pos);
              editor.view.dom.focus({ preventScroll: true });
              setSelIndex(isRow ? i : null);
            }}
            onDragStart={(e) => onDragStart(e, i)}
            onDragOver={(e) => onDragOver(e, i)}
            onDragLeave={() => setHint(null)}
            onDragEnd={() => setHint(null)}
            onDrop={(e) => onDrop(e, i)}
          >
            {cropIndex === i ? (
              <CropEditor img={im} onDone={(r) => finishCrop(i, r)} onCancel={() => setCropIndex(null)} />
            ) : (
              <>
                <CroppedImage img={im} onLoad={(nw, nh) => onLoad(i, nw, nh)} />
                <span className="ig-ring" />
                <div className="ig-toolbar" data-ig-stop>
                  <button title="Crop" onClick={() => setCropIndex(i)}>
                    {Icon.crop}
                  </button>
                  {isRow && (
                    <button title="Move to its own line" onClick={() => popOut(i)}>
                      {Icon.unrow}
                    </button>
                  )}
                  <button title="Open original" onClick={() => window.open(fileUrl(im.src), '_blank')}>
                    {Icon.open}
                  </button>
                  <button title="Delete image" onClick={() => remove(i)}>
                    {Icon.trash}
                  </button>
                </div>
              </>
            )}
          </div>
        ))}
        {isRow && cropIndex == null && (
          <button
            className={`ig-badge${whole ? ' active' : ''}`}
            data-ig-stop
            title="Select all images in this row"
            onClick={selectWhole}
          >
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="5" width="8" height="14" rx="1.5" />
              <rect x="13" y="5" width="8" height="14" rx="1.5" />
            </svg>
            {whole ? `All ${images.length} selected` : `${images.length} images`}
          </button>
        )}
        {cropIndex == null && (
          <>
            <div className="ig-handle ig-handle-left" data-ig-stop onPointerDown={(e) => startResize(e, 'left')} />
            <div className="ig-handle ig-handle-right" data-ig-stop onPointerDown={(e) => startResize(e, 'right')} />
          </>
        )}
      </div>
    </NodeViewWrapper>
  );
}

function CroppedImage({ img, onLoad }) {
  const url = fileUrl(img.src);
  const c = img.crop;
  const load = (e) => onLoad(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight);
  if (c && img.nw) {
    return (
      <div className="ig-crop" style={{ aspectRatio: `${c.w * img.nw} / ${c.h * img.nh}` }}>
        <img
          src={url}
          alt={img.alt}
          draggable={false}
          onLoad={load}
          style={{
            width: `${100 / c.w}%`,
            height: `${100 / c.h}%`,
            left: `${(-c.x / c.w) * 100}%`,
            top: `${(-c.y / c.h) * 100}%`,
          }}
        />
      </div>
    );
  }
  // Until we know the natural size, keep cropped images hidden to avoid a flash.
  return <img src={url} alt={img.alt} draggable={false} onLoad={load} style={c ? { visibility: 'hidden' } : undefined} />;
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const MIN = 0.04;

function applyDrag(r, mode, dx, dy) {
  let { x, y, w, h } = r;
  if (mode === 'move') return { x: clamp(x + dx, 0, 1 - w), y: clamp(y + dy, 0, 1 - h), w, h };
  if (mode.includes('w')) {
    const nx = clamp(x + dx, 0, x + w - MIN);
    w += x - nx;
    x = nx;
  }
  if (mode.includes('e')) w = clamp(w + dx, MIN, 1 - x);
  if (mode.includes('n')) {
    const ny = clamp(y + dy, 0, y + h - MIN);
    h += y - ny;
    y = ny;
  }
  if (mode.includes('s')) h = clamp(h + dy, MIN, 1 - y);
  return { x, y, w, h };
}

function CropEditor({ img, onDone, onCancel }) {
  const [r, setR] = useState(img.crop || { x: 0, y: 0, w: 1, h: 1 });
  const box = useRef(null);
  const drag = useRef(null);
  const rRef = useRef(r);
  rRef.current = r;

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        onDone(rRef.current);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onDone, onCancel]);

  const start = (mode) => (e) => {
    e.preventDefault();
    e.stopPropagation();
    const b = box.current.getBoundingClientRect();
    drag.current = { mode, x: e.clientX, y: e.clientY, r: rRef.current, bw: b.width, bh: b.height };
    const move = (ev) => {
      const d = drag.current;
      setR(applyDrag(d.r, d.mode, (ev.clientX - d.x) / d.bw, (ev.clientY - d.y) / d.bh));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const pct = (v) => `${v * 100}%`;
  return (
    <div className="crop-editor" data-ig-stop>
      <div className="crop-box" ref={box}>
        <img src={fileUrl(img.src)} alt="" draggable={false} />
        <div className="crop-rect" style={{ left: pct(r.x), top: pct(r.y), width: pct(r.w), height: pct(r.h) }} onPointerDown={start('move')}>
          <div className="crop-grid" />
          {['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((hd) => (
            <div key={hd} className={`crop-h crop-${hd}`} onPointerDown={start(hd)} />
          ))}
        </div>
      </div>
      <div className="crop-actions">
        <button onClick={() => setR({ x: 0, y: 0, w: 1, h: 1 })}>Reset</button>
        <span className="spacer" />
        <button onClick={onCancel}>Cancel</button>
        <button className="primary" onClick={() => onDone(r)}>
          Done
        </button>
      </div>
    </div>
  );
}
