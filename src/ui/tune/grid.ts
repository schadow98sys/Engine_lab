import type { AxisInfo, TableSpec } from '../../sim/maps/types';
import { h, setText, toggleClass } from '../dom';
import { heatCss, rangeOf } from './heat';

export interface GridTable {
  spec: TableSpec;
  x: readonly number[];
  y?: readonly number[];
  xInfo: AxisInfo;
  yInfo?: AxisInfo;
}

/**
 * Kennfeld als Zell-Grid (DOM). Zahlen in Monospace, Heatmap, Mehrfachauswahl per Finger
 * (Ziehen = Rechteck, „+Auswahl“ oder Shift/Ctrl = hinzufügen, Achse antippen = Zeile/Spalte),
 * pinker Live-Cursor zwischen den Zellen.
 */
export class TableGrid {
  readonly root: HTMLElement;
  private readonly cellsEl: HTMLElement;
  private readonly yAxisEl: HTMLElement;
  private readonly xAxisEl: HTMLElement;
  private readonly cursor: HTMLElement;
  private readonly curve: SVGSVGElement;
  private readonly unitEl: HTMLElement;
  private cells: HTMLElement[] = [];
  private table: GridTable | null = null;
  private values: readonly number[] = [];
  private preview: readonly number[] | null = null;
  private learnWeight: readonly number[] | null = null;
  mask: Uint8Array = new Uint8Array(0);
  /** additive selection mode (toggle button in the UI) */
  additive = false;
  onSelect: (() => void) | null = null;
  private dragStart: [number, number] | null = null;
  private baseMask: Uint8Array | null = null;

  constructor() {
    this.cellsEl = h('div.g-cells');
    this.yAxisEl = h('div.g-yaxis');
    this.xAxisEl = h('div.g-xaxis');
    this.cursor = h('div.g-cursor');
    this.unitEl = h('div.g-unit');
    this.curve = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.curve.classList.add('g-curve');
    this.cellsEl.append(this.cursor);
    this.root = h('div.tgrid', {}, this.yAxisEl, h('div.g-area', {}, this.curve, this.cellsEl), this.unitEl, this.xAxisEl);
    this.bindPointer();
  }

  get cols(): number {
    return this.table?.x.length ?? 0;
  }

  get rows(): number {
    return this.table?.y?.length ?? 1;
  }

  setTable(t: GridTable, values: readonly number[]): void {
    this.table = t;
    this.values = values;
    this.preview = null;
    const cols = t.x.length;
    const rows = t.y?.length ?? 1;
    toggleClass(this.root, 'one-d', !t.y);
    this.cellsEl.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
    this.cellsEl.style.gridTemplateRows = `repeat(${rows}, 1fr)`;
    for (const c of this.cells) c.remove();
    this.cells = [];
    // rows are drawn top = highest load (like the reference)
    for (let r = rows - 1; r >= 0; r--) {
      for (let c = 0; c < cols; c++) {
        const e = h('div.cell');
        e.dataset.i = String(r * cols + c);
        this.cells[r * cols + c] = e;
        this.cellsEl.insertBefore(e, this.cursor);
      }
    }
    this.yAxisEl.replaceChildren(...(t.y ? [...t.y].reverse().map((v, k) => h('span', { text: t.yInfo!.format(v), 'data-row': String(rows - 1 - k) })) : []));
    this.xAxisEl.replaceChildren(...t.x.map((v, c) => h('span', { text: t.xInfo.format(v), 'data-col': String(c) })));
    setText(this.unitEl, t.y ? `${t.yInfo!.unit} ↑  ${t.xInfo.unit} →` : `${t.xInfo.unit} →`);
    this.mask = new Uint8Array(cols * rows);
    this.render();
  }

  setValues(values: readonly number[]): void {
    this.values = values;
    this.render();
  }

  setPreview(values: readonly number[] | null): void {
    this.preview = values;
    this.render();
  }

  setLearnCoverage(weight: readonly number[] | null): void {
    this.learnWeight = weight;
    this.render();
  }

  setMask(mask: Uint8Array): void {
    this.mask = mask;
    this.renderSelection();
  }

  selectIndex(i: number): void {
    this.mask.fill(0);
    if (i >= 0 && i < this.mask.length) this.mask[i] = 1;
    this.renderSelection();
    this.onSelect?.();
  }

  get selectedCount(): number {
    let n = 0;
    for (const m of this.mask) n += m;
    return n;
  }

  private render(): void {
    const t = this.table;
    if (!t) return;
    const shown = this.preview ?? this.values;
    const [lo, hi] = rangeOf(shown);
    const d = t.spec.decimals;
    for (let i = 0; i < this.cells.length; i++) {
      const e = this.cells[i];
      const v = shown[i];
      setText(e, v.toFixed(d));
      const bg = heatCss((v - lo) / (hi - lo));
      if (e.style.backgroundColor !== bg) e.style.backgroundColor = bg;
      const changed = this.preview !== null && Math.abs(this.preview[i] - this.values[i]) > 1e-9;
      toggleClass(e, 'changed', changed);
      toggleClass(e, 'learned', this.learnWeight !== null && this.learnWeight[i] >= 0.5);
    }
    this.renderCurve(shown, lo, hi);
    this.renderSelection();
  }

  private renderCurve(v: readonly number[], lo: number, hi: number): void {
    const t = this.table;
    if (!t || t.y) {
      this.curve.replaceChildren();
      return;
    }
    const n = v.length;
    const pts = v.map((val, i) => `${((i + 0.5) / n) * 100},${92 - ((val - lo) / (hi - lo)) * 80}`).join(' ');
    this.curve.setAttribute('viewBox', '0 0 100 100');
    this.curve.setAttribute('preserveAspectRatio', 'none');
    this.curve.innerHTML = `<polyline points="${pts}" fill="none" stroke="#ff7a4f" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`;
  }

  private renderSelection(): void {
    for (let i = 0; i < this.cells.length; i++) toggleClass(this.cells[i], 'sel', this.mask[i] === 1);
  }

  /** live cursor at fractional grid position (col, row), or hidden */
  setCursor(col: number | null, row = 0): void {
    if (col === null || !this.table) {
      toggleClass(this.cursor, 'on', false);
      return;
    }
    toggleClass(this.cursor, 'on', true);
    const cols = this.cols;
    const rows = this.rows;
    const x = ((col + 0.5) / cols) * 100;
    const y = rows > 1 ? (1 - (row + 0.5) / rows) * 100 : 50;
    this.cursor.style.left = `${x}%`;
    this.cursor.style.top = `${y}%`;
  }

  private cellAt(ev: PointerEvent): [number, number] | null {
    const r = this.cellsEl.getBoundingClientRect();
    const cols = this.cols;
    const rows = this.rows;
    if (!cols) return null;
    const c = Math.floor(((ev.clientX - r.left) / r.width) * cols);
    const rr = rows - 1 - Math.floor(((ev.clientY - r.top) / r.height) * rows);
    return [Math.min(cols - 1, Math.max(0, c)), Math.min(rows - 1, Math.max(0, rr))];
  }

  private paintRect(a: [number, number], b: [number, number]): void {
    const cols = this.cols;
    const m = this.baseMask ? Uint8Array.from(this.baseMask) : new Uint8Array(this.mask.length);
    const c0 = Math.min(a[0], b[0]);
    const c1 = Math.max(a[0], b[0]);
    const r0 = Math.min(a[1], b[1]);
    const r1 = Math.max(a[1], b[1]);
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) m[r * cols + c] = 1;
    this.mask = m;
    this.renderSelection();
  }

  private bindPointer(): void {
    const el = this.cellsEl;
    el.addEventListener('pointerdown', (ev) => {
      const p = this.cellAt(ev);
      if (!p) return;
      ev.preventDefault();
      el.setPointerCapture(ev.pointerId);
      const add = this.additive || ev.shiftKey || ev.ctrlKey || ev.metaKey;
      this.baseMask = add ? Uint8Array.from(this.mask) : null;
      this.dragStart = p;
      this.paintRect(p, p);
    });
    el.addEventListener('pointermove', (ev) => {
      if (!this.dragStart) return;
      const p = this.cellAt(ev);
      if (p) this.paintRect(this.dragStart, p);
    });
    const end = () => {
      if (!this.dragStart) return;
      this.dragStart = null;
      this.baseMask = null;
      this.onSelect?.();
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    // axis labels select a whole row / column
    const axisSelect = (ev: Event, row: boolean) => {
      const target = ev.target as HTMLElement;
      const k = Number(target.dataset[row ? 'row' : 'col']);
      if (!Number.isFinite(k) || !this.table) return;
      const add = this.additive || (ev as PointerEvent).shiftKey || (ev as PointerEvent).ctrlKey;
      const m = add ? this.mask : new Uint8Array(this.mask.length);
      const cols = this.cols;
      if (row) for (let c = 0; c < cols; c++) m[k * cols + c] = 1;
      else for (let r = 0; r < this.rows; r++) m[r * cols + k] = 1;
      this.mask = m;
      this.renderSelection();
      this.onSelect?.();
    };
    this.yAxisEl.addEventListener('click', (ev) => axisSelect(ev, true));
    this.xAxisEl.addEventListener('click', (ev) => axisSelect(ev, false));
  }
}
