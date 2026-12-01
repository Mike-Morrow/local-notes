// Notion-style table controls drawn over the editor:
//   • grip above the hovered column / left of the hovered row → select it + menu (insert / delete)
//   • "+" bars on the right and bottom edges → add a column / row at the end
//   • trash button → delete the whole table
// Column widths are changed by dragging cell borders (prosemirror-tables column resizing).

import { Extension } from '@tiptap/core';
import { Fragment } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { CellSelection, cellAround } from '@tiptap/pm/tables';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

// Backspace / Delete on selected rows, columns or the whole table removes them
// (by default they'd only clear the cell contents).
export const TableKeys = Extension.create({
  name: 'tableKeys',
  addKeyboardShortcuts() {
    const del = () => {
      const sel = this.editor.state.selection;
      if (!(sel instanceof CellSelection)) return false;
      const rows = sel.isRowSelection();
      const cols = sel.isColSelection();
      if (rows && cols) return this.editor.commands.deleteTable();
      if (rows) return this.editor.commands.deleteRow();
      if (cols) return this.editor.commands.deleteColumn();
      return false;
    };
    return { Backspace: del, Delete: del, 'Mod-Backspace': del };
  },
});

const grip = (
  <svg viewBox="0 0 10 16" width="8" height="13" fill="currentColor">
    <circle cx="2.5" cy="3" r="1.4" /><circle cx="7.5" cy="3" r="1.4" />
    <circle cx="2.5" cy="8" r="1.4" /><circle cx="7.5" cy="8" r="1.4" />
    <circle cx="2.5" cy="13" r="1.4" /><circle cx="7.5" cy="13" r="1.4" />
  </svg>
);
const trash = (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
  </svg>
);

const tableTrash = (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="3" width="13" height="13" rx="1.5" />
    <path d="M3 8h13M8 3v13" />
    <path d="m15 15 6 6M21 15l-6 6" />
  </svg>
);

const tableOf = (el) => (el?.nodeName === 'TABLE' ? el : el?.querySelector?.('table'));

export default function TableControls({ editor, wrapRef }) {
  const [hover, setHover] = useState(null); // { table, row, col }
  const [menu, setMenu] = useState(null); // { kind, index, table }
  const [preview, setPreview] = useState(null); // 'row' | 'col' while hovering a trash button
  const [drag, setDrag] = useState(null); // { kind, index, table, target } while dragging a grip
  const [, setTick] = useState(0);
  const menuRef = useRef(null);
  const rowGripRef = useRef(null);
  const colGripRef = useRef(null);

  // Place the menu next to its grip on whichever side has room inside the visible page
  // (it used to open upwards and could end up hidden under the toolbar).
  useLayoutEffect(() => {
    const m = menuRef.current;
    const wrap = wrapRef.current;
    const anchor = menu?.kind === 'row' ? rowGripRef.current : colGripRef.current;
    if (!m || !wrap || !anchor) return;
    const bounds = (wrap.closest('.scroller') || document.documentElement).getBoundingClientRect();
    const a = anchor.getBoundingClientRect();
    const w = wrap.getBoundingClientRect();
    const mw = m.offsetWidth;
    const mh = m.offsetHeight;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    let left;
    let top;
    if (menu.kind === 'col') {
      left = clamp(a.left + a.width / 2 - mw / 2, bounds.left + 8, bounds.right - mw - 8);
      const below = a.bottom + 6;
      const above = a.top - 6 - mh;
      top = below + mh > bounds.bottom - 8 && above >= bounds.top + 8 ? above : below;
    } else {
      left = a.left - 6 - mw >= bounds.left + 8 ? a.left - 6 - mw : a.right + 6;
      top = clamp(a.top - 4, bounds.top + 8, bounds.bottom - mh - 8);
    }
    m.style.left = `${left - w.left}px`;
    m.style.top = `${top - w.top}px`;
    m.style.visibility = 'visible';
  });
  const rerender = () => setTick((n) => n + 1);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || !editor) return;
    const near = (e, table) => {
      const r = table.getBoundingClientRect();
      return e.clientX > r.left - 44 && e.clientX < r.right + 52 && e.clientY > r.top - 40 && e.clientY < r.bottom + 48;
    };
    // Track on the whole document: the grips sit outside the editor column, so a
    // mouseleave on the editor would hide them before the pointer got there.
    const onMove = (e) => {
      if (e.target.closest?.('.tc')) return;
      const table = e.target.closest?.('table');
      if (table && editor.view.dom.contains(table)) {
        const cell = e.target.closest('td,th');
        setHover((h) => {
          const row = cell ? cell.parentElement.rowIndex : h?.table === table ? h.row : null;
          const col = cell ? cell.cellIndex : h?.table === table ? h.col : null;
          return h && h.table === table && h.row === row && h.col === col ? h : { table, row, col };
        });
      } else setHover((h) => (h && near(e, h.table) ? h : null));
    };
    document.addEventListener('mousemove', onMove);
    wrap.addEventListener('scroll', rerender, true);
    window.addEventListener('resize', rerender);
    editor.on('transaction', rerender);
    return () => {
      document.removeEventListener('mousemove', onMove);
      wrap.removeEventListener('scroll', rerender, true);
      window.removeEventListener('resize', rerender);
      editor.off('transaction', rerender);
    };
  }, [editor, wrapRef]);

  useEffect(() => {
    if (!menu) return;
    const close = (e) => !menuRef.current?.contains(e.target) && setMenu(null);
    const esc = (e) => e.key === 'Escape' && setMenu(null);
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [menu]);

  if (!editor || editor.isDestroyed || !wrapRef.current) return null;

  // The table to decorate: the hovered one, or the one containing the cursor.
  let table = hover?.table?.isConnected ? hover.table : null;
  if (!table && menu?.table?.isConnected) table = menu.table;
  if (!table) {
    const { $from } = editor.state.selection;
    for (let d = $from.depth; d > 0; d--) {
      if ($from.node(d).type.name === 'table') {
        table = tableOf(editor.view.nodeDOM($from.before(d)));
        break;
      }
    }
  }
  if (!table || !table.rows.length) return null;

  const w = wrapRef.current.getBoundingClientRect();
  const r = table.getBoundingClientRect();
  const clip = (table.closest('.tableWrapper') || table).getBoundingClientRect();
  const right = Math.min(r.right, clip.right);
  const left = Math.max(r.left, clip.left);
  const rel = (x, y) => ({ left: x - w.left, top: y - w.top });

  const cellEl = (row, col) => table.rows[row]?.cells[col];
  const $cellFor = (el) => {
    const pos = editor.view.posAtDOM(el, 0);
    return cellAround(editor.state.doc.resolve(pos));
  };
  const placeCursor = (el) => {
    const pos = editor.view.posAtDOM(el, 0);
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(pos))));
  };
  const run = (fn) => {
    fn(editor.chain().focus()).run();
    setMenu(null);
  };

  const addRowEnd = () => {
    const last = table.rows[table.rows.length - 1];
    placeCursor(last.cells[0]);
    editor.chain().focus().addRowAfter().run();
  };
  const addColEnd = () => {
    const first = table.rows[0];
    placeCursor(first.cells[first.cells.length - 1]);
    editor.chain().focus().addColumnAfter().run();
  };
  const selectLine = (kind, index, openMenu = true) => {
    const el = kind === 'row' ? cellEl(index, 0) : cellEl(0, index);
    if (!el) return;
    const $cell = $cellFor(el);
    if (!$cell) return;
    const sel = kind === 'row' ? CellSelection.rowSelection($cell) : CellSelection.colSelection($cell);
    editor.view.dispatch(editor.state.tr.setSelection(sel));
    editor.view.focus();
    setMenu(openMenu ? { kind, index, table } : null);
  };

  // ---- drag a grip to move its row / column ----
  const tableInfo = () => {
    const $p = editor.state.doc.resolve(editor.view.posAtDOM(table.rows[0].cells[0], 0));
    for (let d = $p.depth; d > 0; d--) if ($p.node(d).type.name === 'table') return { pos: $p.before(d), node: $p.node(d) };
    return null;
  };
  // Insertion index (0..n) for the pointer: before the row/column whose midpoint it's above/left of.
  const dropIndex = (kind, ev) => {
    const els = kind === 'row' ? [...table.rows] : [...table.rows[0].cells];
    for (let i = 0; i < els.length; i++) {
      const b = els[i].getBoundingClientRect();
      if (kind === 'row' ? ev.clientY < b.top + b.height / 2 : ev.clientX < b.left + b.width / 2) return i;
    }
    return els.length;
  };
  const moveLine = (kind, from, k) => {
    const info = tableInfo();
    if (!info) return;
    const { pos, node } = info;
    const to = k > from ? k - 1 : k;
    if (to === from) return;
    const rows = [];
    node.forEach((row) => rows.push(row));
    let spanned = false;
    node.descendants((n) => {
      if (n.attrs && (n.attrs.colspan > 1 || n.attrs.rowspan > 1)) spanned = true;
    });
    if (spanned) return; // merged cells can't be moved safely
    const { tableHeader, tableCell } = editor.schema.nodes;
    const cellsOf = (row) => {
      const out = [];
      row.forEach((c) => out.push(c));
      return out;
    };
    const hadHeader = rows[0].firstChild?.type === tableHeader;
    // Markdown tables always use the first row as the header, so keep header cells on top.
    const retype = (row, header) =>
      row.copy(Fragment.fromArray(cellsOf(row).map((c) => {
        const t = header ? tableHeader : tableCell;
        return c.type === t ? c : t.create(c.attrs, c.content, c.marks);
      })));
    let newRows;
    if (kind === 'row') {
      const arr = [...rows];
      const [m] = arr.splice(from, 1);
      arr.splice(to, 0, m);
      newRows = hadHeader ? arr.map((row, i) => retype(row, i === 0)) : arr;
    } else {
      newRows = rows.map((row) => {
        const cells = cellsOf(row);
        const [m] = cells.splice(from, 1);
        cells.splice(to, 0, m);
        return row.copy(Fragment.fromArray(cells));
      });
    }
    const newTable = node.copy(Fragment.fromArray(newRows));
    const tr = editor.state.tr.replaceWith(pos, pos + node.nodeSize, newTable);
    const cellPos = (ri, ci) => {
      let p = pos + 1;
      for (let i = 0; i < ri; i++) p += newTable.child(i).nodeSize;
      p += 1;
      for (let j = 0; j < ci; j++) p += newTable.child(ri).child(j).nodeSize;
      return p;
    };
    const $c = tr.doc.resolve(kind === 'row' ? cellPos(to, 0) : cellPos(0, to));
    tr.setSelection(kind === 'row' ? CellSelection.rowSelection($c) : CellSelection.colSelection($c));
    editor.view.dispatch(tr);
    editor.view.focus();
  };
  // A lifted copy of the row/column that follows the pointer while dragging.
  const makeGhost = (kind, index) => {
    const g = document.createElement('table');
    g.className = 'tc-ghost';
    const body = document.createElement('tbody');
    g.appendChild(body);
    const copy = (cell) => {
      const c = cell.cloneNode(true);
      const b = cell.getBoundingClientRect();
      c.classList.remove('selectedCell');
      c.querySelectorAll('.column-resize-handle').forEach((h) => h.remove());
      c.removeAttribute('contenteditable');
      c.style.width = `${b.width}px`;
      c.style.height = `${b.height}px`;
      return c;
    };
    if (kind === 'row') {
      const tr = document.createElement('tr');
      [...table.rows[index].cells].forEach((cell) => tr.appendChild(copy(cell)));
      body.appendChild(tr);
    } else {
      for (const row of table.rows) {
        const tr = document.createElement('tr');
        if (row.cells[index]) tr.appendChild(copy(row.cells[index]));
        body.appendChild(tr);
      }
    }
    document.body.appendChild(g);
    return g;
  };

  // Press + move = drag to reorder; press + release = click (opens the menu).
  const startGrip = (kind, index) => (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const sx = e.clientX;
    const sy = e.clientY;
    let dragging = false;
    let ghost = null;
    let origin = null;
    const tr0 = table.getBoundingClientRect();
    const move = (ev) => {
      if (!dragging && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 4) {
        dragging = true;
        ghost = makeGhost(kind, index);
        const src = kind === 'row' ? table.rows[index].getBoundingClientRect() : cellEl(0, index).getBoundingClientRect();
        origin = { left: src.left, top: kind === 'row' ? src.top : tr0.top };
        document.body.classList.add('tc-dragging');
      }
      if (!dragging) return;
      // The ghost slides along one axis, staying near the table.
      const gx = kind === 'col' ? Math.max(tr0.left - 40, Math.min(tr0.right - 20, origin.left + ev.clientX - sx)) : origin.left;
      const gy = kind === 'row' ? Math.max(tr0.top - 30, Math.min(tr0.bottom - 10, origin.top + ev.clientY - sy)) : origin.top;
      ghost.style.transform = `translate(${gx}px, ${gy}px)`;
      setDrag({ kind, index, table, target: dropIndex(kind, ev) });
    };
    const up = (ev) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('tc-dragging');
      ghost?.remove();
      if (!dragging) {
        selectLine(kind, index);
        return;
      }
      setDrag(null);
      moveLine(kind, index, dropIndex(kind, ev));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const rowCount = table.rows.length;
  const colCount = table.rows[0].cells.length;

  // Trash buttons act on the row/column holding the cursor, or the last one.
  const cursorCell = () => {
    const sel = editor.state.selection;
    if (sel.$anchorCell) {
      const el = editor.view.nodeDOM(sel.$anchorCell.pos);
      if (el && table.contains(el)) return el;
    }
    const $p = sel.$from;
    for (let d = $p.depth; d > 0; d--) {
      const n = $p.node(d).type.name;
      if (n === 'tableCell' || n === 'tableHeader') {
        const el = editor.view.nodeDOM($p.before(d));
        return el && table.contains(el) ? el : null;
      }
    }
    return null;
  };
  const cur = cursorCell();
  const targetRow = cur ? cur.parentElement.rowIndex : rowCount - 1;
  const targetCol = cur ? cur.cellIndex : colCount - 1;
  const deleteRowAt = (i) => {
    placeCursor(cellEl(i, 0));
    editor.chain().focus().deleteRow().run();
    setPreview(null);
  };
  const deleteColAt = (i) => {
    placeCursor(cellEl(0, i));
    editor.chain().focus().deleteColumn().run();
    setPreview(null);
  };
  const previewRect = (() => {
    if (preview === 'table') return r;
    if (preview === 'row' && table.rows[targetRow]) return table.rows[targetRow].getBoundingClientRect();
    if (preview === 'col' && cellEl(0, targetCol)) {
      const c = cellEl(0, targetCol).getBoundingClientRect();
      return { left: c.left, top: r.top, width: c.width, height: r.height };
    }
    return null;
  })();
  const BTN = 22;
  // Right edge, top to bottom: delete table · add column · delete column.
  const roomy = r.height >= 3 * BTN + 12;
  const colBarTop = roomy ? r.top + BTN + 4 : r.top;
  const colBarBottom = colCount > 1 ? r.bottom - BTN - 4 : r.bottom;
  const deleteTable = () => {
    placeCursor(cellEl(0, 0));
    editor.chain().focus().deleteTable().run();
    setPreview(null);
    setHover(null);
    setMenu(null);
  };
  const dragging = drag?.table === table ? drag : null;
  const showRow = dragging
    ? dragging.kind === 'row' ? dragging.index : null
    : menu?.table === table && menu.kind === 'row' ? menu.index : hover?.table === table ? hover.row : null;
  const showCol = dragging
    ? dragging.kind === 'col' ? dragging.index : null
    : menu?.table === table && menu.kind === 'col' ? menu.index : hover?.table === table ? hover.col : null;
  const sourceRect = (() => {
    if (!dragging) return null;
    if (dragging.kind === 'row') return table.rows[dragging.index]?.getBoundingClientRect() || null;
    const c = cellEl(0, dragging.index)?.getBoundingClientRect();
    return c ? { left: c.left, top: r.top, width: c.width, height: r.height } : null;
  })();
  const dropLine = (() => {
    if (!dragging || dragging.target == null) return null;
    const t = dragging.target;
    if (t === dragging.index || t === dragging.index + 1) return null; // no-op position
    if (dragging.kind === 'row') {
      const rows = [...table.rows];
      const y = t < rows.length ? rows[t].getBoundingClientRect().top : rows[rows.length - 1].getBoundingClientRect().bottom;
      return { ...rel(left - 4, y - 2), width: right - left + 8, height: 4 };
    }
    const cells = [...table.rows[0].cells];
    const x = t < cells.length ? cells[t].getBoundingClientRect().left : cells[cells.length - 1].getBoundingClientRect().right;
    return { ...rel(x - 2, r.top - 4), width: 4, height: r.height + 8 };
  })();
  const rowEl = showRow != null ? table.rows[showRow] : null;
  const colEl = showCol != null ? cellEl(0, showCol) : null;
  const stop = (e) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const rowRect = rowEl?.getBoundingClientRect();
  const colRect = colEl?.getBoundingClientRect();
  const menuOpen = menu?.table === table && (menu.kind === 'row' ? rowRect : colRect);

  return (
    <div className="tc">
      {rowRect && (
        <button
          ref={rowGripRef}
          className={`tc-grip tc-grip-row${(menu?.kind === 'row' && menu.table === table) || dragging?.kind === 'row' ? ' active' : ''}`}
          style={{ ...rel(left - 10, rowRect.top + rowRect.height / 2 - 12) }}
          title="Drag to move row · Click for options"
          onPointerDown={startGrip('row', showRow)}
        >
          {grip}
        </button>
      )}
      {colRect && colRect.right > left && colRect.left < right && (
        <button
          ref={colGripRef}
          className={`tc-grip tc-grip-col${(menu?.kind === 'col' && menu.table === table) || dragging?.kind === 'col' ? ' active' : ''}`}
          style={{ ...rel(colRect.left + colRect.width / 2 - 12, r.top - 9) }}
          title="Drag to move column · Click for options"
          onPointerDown={startGrip('col', showCol)}
        >
          <span style={{ transform: 'rotate(90deg)', display: 'grid' }}>{grip}</span>
        </button>
      )}
      {sourceRect && (
        <div className="tc-source" style={{ ...rel(sourceRect.left, sourceRect.top), width: sourceRect.width, height: sourceRect.height }} />
      )}
      {dropLine && <div className={`tc-drop-line ${dragging.kind}`} style={dropLine} />}
      {previewRect && (
        <div className="tc-preview" style={{ ...rel(previewRect.left, previewRect.top), width: previewRect.width, height: previewRect.height }} />
      )}
      <button
        className="tc-add tc-add-col"
        style={{ ...rel(right + 4, colBarTop), height: Math.max(BTN, colBarBottom - colBarTop) }}
        title="Add a column"
        onMouseDown={stop}
        onClick={addColEnd}
      >
        +
      </button>
      <button
        className="tc-trash tc-trash-table"
        style={rel(right + 2, roomy ? r.top : r.top - BTN - 4)}
        title="Delete table"
        onMouseDown={stop}
        onMouseEnter={() => setPreview('table')}
        onMouseLeave={() => setPreview(null)}
        onClick={deleteTable}
      >
        {tableTrash}
      </button>
      {colCount > 1 && (
        <button
          className="tc-trash"
          style={rel(right + 2, r.bottom - BTN)}
          title={cur ? `Delete column ${targetCol + 1} (where the cursor is)` : 'Delete the last column'}
          onMouseDown={stop}
          onMouseEnter={() => setPreview('col')}
          onMouseLeave={() => setPreview(null)}
          onClick={() => deleteColAt(targetCol)}
        >
          {trash}
        </button>
      )}
      <button
        className="tc-add tc-add-row"
        style={{ ...rel(left, r.bottom + 4), width: Math.max(BTN, right - left - (rowCount > 1 ? BTN + 4 : 0)) }}
        title="Add a row"
        onMouseDown={stop}
        onClick={addRowEnd}
      >
        +
      </button>
      {rowCount > 1 && (
        <button
          className="tc-trash"
          style={rel(right - BTN, r.bottom + 2)}
          title={cur ? `Delete row ${targetRow + 1} (where the cursor is)` : 'Delete the last row'}
          onMouseDown={stop}
          onMouseEnter={() => setPreview('row')}
          onMouseLeave={() => setPreview(null)}
          onClick={() => deleteRowAt(targetRow)}
        >
          {trash}
        </button>
      )}

      {menuOpen && (
        <div
          className="tc-menu"
          ref={menuRef}
          style={{ left: 0, top: 0, visibility: 'hidden' }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {menu.kind === 'row' ? (
            <>
              <button onClick={() => run((c) => c.addRowBefore())}>Insert row above</button>
              <button onClick={() => run((c) => c.addRowAfter())}>Insert row below</button>
              <div className="tb-menu-sep" />
              <button className="danger" disabled={rowCount <= 1} onClick={() => run((c) => c.deleteRow())}>
                Delete row
              </button>
            </>
          ) : (
            <>
              <button onClick={() => run((c) => c.addColumnBefore())}>Insert column left</button>
              <button onClick={() => run((c) => c.addColumnAfter())}>Insert column right</button>
              <div className="tb-menu-sep" />
              <button className="danger" disabled={colCount <= 1} onClick={() => run((c) => c.deleteColumn())}>
                Delete column
              </button>
            </>
          )}
          <button className="danger" onClick={() => run((c) => c.deleteTable())}>
            Delete table
          </button>
        </div>
      )}
    </div>
  );
}
