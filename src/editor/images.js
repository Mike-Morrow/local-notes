import { api } from '../api.js';
import { fileUrl } from '../paths.js';

export const IMG_MIME = 'application/x-local-notes-image';
export const GAP = 8;
export const isImageFile = (f) => f && f.type && f.type.startsWith('image/');

// Displayed aspect ratio (after crop).
export function aspect(im) {
  if (!im.nw || !im.nh) return 1.5;
  const c = im.crop || { w: 1, h: 1 };
  return (c.w * im.nw) / (c.h * im.nh);
}

// Size images in a row so they share the same height and fill `total` px.
export function equalize(images, total) {
  if (images.length < 2) return images;
  const ars = images.map(aspect);
  const sum = ars.reduce((a, b) => a + b, 0);
  const h = (total - GAP * (images.length - 1)) / sum;
  return images.map((im, i) => ({ ...im, width: Math.max(40, Math.round(ars[i] * h)) }));
}

export const columnWidth = (editor) => editor?.view?.dom?.clientWidth || 720;

function loadDims(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ nw: img.naturalWidth, nh: img.naturalHeight });
    img.onerror = reject;
    img.src = url;
  });
}

export async function uploadImage(file) {
  const { path } = await api.uploadAttachment(file);
  let dims = { nw: null, nh: null };
  try {
    const bmp = await createImageBitmap(file);
    dims = { nw: bmp.width, nh: bmp.height };
    bmp.close();
  } catch {
    dims = await loadDims(fileUrl(path)).catch(() => dims);
  }
  return { src: path, alt: '', width: null, crop: null, ...dims };
}

// Where a dropped block should go: before or after the top-level block under the cursor.
export function blockDropPos(view, event) {
  const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
  if (!hit) return view.state.doc.content.size;
  const $p = view.state.doc.resolve(hit.pos);
  if ($p.depth === 0) return hit.pos;
  const before = $p.before(1);
  const dom = view.nodeDOM(before);
  if (dom instanceof Element) {
    const r = dom.getBoundingClientRect();
    if (event.clientY < r.top + r.height / 2) return before;
  }
  return $p.after(1);
}

// Paste / drop / slash-command entry point.
export async function insertImageFiles(editor, files, pos = null) {
  const imgs = [];
  for (const f of files) imgs.push(await uploadImage(f));
  if (!imgs.length || editor.isDestroyed) return;
  const { state } = editor;
  const sel = state.selection;
  // With an image block selected, pasting adds the new images beside it.
  if (pos == null && sel.node?.type.name === 'imageGroup') {
    const st = editor.storage.imageGroup?.selected;
    const next = [...sel.node.attrs.images];
    const at = st && st.pos === sel.from ? st.index + 1 : next.length;
    next.splice(at, 0, ...imgs);
    const images = equalize(next, columnWidth(editor));
    editor.view.dispatch(state.tr.setNodeMarkup(sel.from, undefined, { ...sel.node.attrs, images }));
    return;
  }
  const content = imgs.map((im) => ({ type: 'imageGroup', attrs: { images: [im] } }));
  if (pos != null) editor.chain().insertContentAt(pos, content).focus().run();
  else editor.chain().focus().insertContent(content).run();
}

// Drag an image out of a row and drop it between blocks.
export function moveImageToBlock(editor, payload, insertAt) {
  const { state } = editor;
  const src = state.doc.nodeAt(payload.pos);
  if (!src || src.type.name !== 'imageGroup') return;
  const moved = src.attrs.images[payload.index];
  if (!moved) return;
  // Dropping a lone image right next to itself: nothing to do.
  if (src.attrs.images.length === 1 && (insertAt === payload.pos || insertAt === payload.pos + 1)) return;
  const rest = src.attrs.images.filter((_, i) => i !== payload.index);
  const tr = state.tr;
  if (!rest.length) tr.delete(payload.pos, payload.pos + 1);
  else
    tr.setNodeMarkup(payload.pos, undefined, {
      ...src.attrs,
      images: rest.length === 1 ? [{ ...rest[0], width: null }] : equalize(rest, columnWidth(editor)),
    });
  const at = tr.mapping.map(insertAt);
  tr.insert(at, state.schema.nodes.imageGroup.create({ images: [{ ...moved, width: null }] }));
  editor.view.dispatch(tr);
}

export function pickImageFiles() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.onchange = () => resolve([...input.files]);
    input.click();
  });
}
