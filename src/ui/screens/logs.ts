import type { AppController } from '../../app/controller';
import { LogBuffer, logToCsv, type SavedLog } from '../../app/log-buffer';
import { deleteRecord, listRecords, loadSetting, putRecord, saveSetting } from '../../app/storage';
import type { LogChannel } from '../../sim/log-channels';
import { defaultLanes } from '../../sim/log-channels';
import type { AxisKind } from '../../sim/maps/types';
import { h, setText, toggleClass } from '../dom';

const ZOOMS = [5, 10, 22, 45, 90, 180, 300, 600];
const MAX_LANES = 7;
const MAX_SAVED = 20;
const LABEL_FONT = '600 11px "JetBrains Mono", monospace';
const AXIS_FONT = '400 10px "JetBrains Mono", monospace';

/**
 * LOGS: multi-channel data log like the reference. Canvas 2D, min/max decimation per pixel,
 * redraw only when visible and something changed (≤ 30 Hz).
 */
export class LogsScreen {
  readonly root: HTMLElement;
  private readonly app: AppController;
  private readonly ch: readonly LogChannel[];
  private readonly idx = new Map<string, number>();
  private lanes: string[][];
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly wrap: HTMLElement;
  private readonly infoEl: HTMLElement;
  private readonly liveBtn: HTMLButtonElement;
  private readonly cursorBox: HTMLElement;
  private readonly cursorTime: HTMLElement;
  private readonly tableMenu: HTMLElement;
  private readonly chanSheet: HTMLElement;
  private readonly chanList: HTMLElement;
  private readonly savedSheet: HTMLElement;
  private readonly savedList: HTMLElement;
  private readonly toastEl: HTMLElement;
  private toastUntil = 0;

  /** source: live ring buffer or a saved log */
  private saved: SavedLog | null = null;
  private savedBuf: LogBuffer | null = null;
  private live = true;
  private zoom = 2;
  private windowSec = ZOOMS[2];
  /** right edge time when paused */
  private viewEnd = 0;
  private cursorT: number | null = null;
  private drawnVersion = -1;
  private dirty = true;
  private lastDraw = 0;
  private w = 0;
  private hgt = 0;
  private dpr = 1;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private drag: { x0: number; end0: number; moved: boolean; pinch0: number; win0: number } | null = null;
  // per-draw scratch (no allocation per frame)
  private readonly lo: Float32Array;
  private readonly hi: Float32Array;

  constructor(app: AppController) {
    this.app = app;
    this.ch = app.logChannels;
    this.ch.forEach((c, i) => this.idx.set(c.id, i));
    this.lanes = defaultLanes(app.def.fuel, app.def.aspiration).map((l) => [...l]);
    this.lo = new Float32Array(this.ch.length);
    this.hi = new Float32Array(this.ch.length);

    const zin = h('button.tb', { text: '+', title: 'Hineinzoomen', onclick: () => this.setZoom(this.zoom - 1) });
    const zout = h('button.tb', { text: '−', title: 'Herauszoomen', onclick: () => this.setZoom(this.zoom + 1) });
    const all = h('button.pill-btn', { text: 'All', title: 'Ganzen Puffer zeigen', onclick: () => this.showAll() });
    this.liveBtn = h('button.pill-btn.live-btn', { text: 'Live', title: 'Live / Pause', onclick: () => this.toggleLive() });
    const clear = h('button.pill-btn', { text: 'Clear', title: 'Live-Puffer leeren', onclick: () => this.clear() });
    this.infoEl = h('span.lg-info');
    const chan = h('button.pill-btn', { text: 'Kanäle', onclick: () => this.openChannels() });
    const savedBtn = h('button.pill-btn', { text: 'Logs', title: 'Gespeicherte Logs', onclick: () => void this.openSaved() });
    const save = h('button.pill-btn', { text: 'Speichern', title: 'Gezeigten Ausschnitt speichern (live: ganzer Puffer)', onclick: () => void this.save() });
    const csv = h('button.pill-btn', { text: 'CSV', title: 'Gezeigten Ausschnitt als CSV (Excel, Semikolon, Dezimalkomma)', onclick: () => this.exportCsv(this.currentSlice()) });
    const head = h('div.lg-head', {}, h('span.lg-title', { text: 'Data log' }), zin, zout, all, this.liveBtn, clear, h('span.head-spacer'), this.infoEl, chan, savedBtn, save, csv);

    this.canvas = h('canvas.lg-canvas');
    this.ctx = this.canvas.getContext('2d')!;
    this.cursorTime = h('span');
    this.tableMenu = h('div.lg-menu.hidden');
    for (const s of app.maps.specs) {
      this.tableMenu.append(h('button', { text: s.title, onclick: () => this.jump(s.id) }));
    }
    this.cursorBox = h('div.lg-cursor.hidden', {},
      this.cursorTime,
      h('button.tb.accent', { text: '→ Tune', title: 'Tabelle öffnen und die Zelle markieren, die hier aktiv war', onclick: (e: Event) => { e.stopPropagation(); this.tableMenu.classList.toggle('hidden'); } }),
      h('button.tb', { text: '×', title: 'Cursor weg', onclick: (e: Event) => { e.stopPropagation(); this.setCursor(null); } }),
      this.tableMenu);
    this.wrap = h('div.lg-wrap.panel', {}, this.canvas, this.cursorBox);
    this.bindPointer();

    this.chanList = h('div.lg-chips');
    this.chanSheet = h('div.lg-sheet.panel.hidden', {},
      h('div.lg-sheet-head', {}, h('b', { text: 'Kanäle' }), h('span.note', { text: 'Antippen = ein/aus. Je Spur 2 Kanäle, max. 7 Spuren.' }), h('span.head-spacer'),
        h('button.pill-btn', { text: 'Standard', onclick: () => { this.lanes = defaultLanes(app.def.fuel, app.def.aspiration).map((l) => [...l]); this.lanesChanged(); } }),
        h('button.pill-btn', { text: 'Fertig', onclick: () => this.chanSheet.classList.add('hidden') })),
      this.chanList);
    this.savedList = h('div.lg-saved');
    this.savedSheet = h('div.lg-sheet.panel.hidden', {},
      h('div.lg-sheet-head', {}, h('b', { text: 'Gespeicherte Logs' }), h('span.note', { text: `max. ${MAX_SAVED}, je max. 10 min` }), h('span.head-spacer'),
        h('button.pill-btn', { text: 'Schließen', onclick: () => this.savedSheet.classList.add('hidden') })),
      this.savedList);
    this.toastEl = h('div.t-toast.panel');

    this.root = h('section.screen.logs', { 'data-screen': 'logs' }, head, this.wrap, this.chanSheet, this.savedSheet, this.toastEl);
    app.logsLive = () => this.goLive();
    app.logsAt = (t) => this.showAt(t);
    new ResizeObserver(() => this.resize()).observe(this.wrap);
    void loadSetting<string[][]>(`logLanes:${app.def.id}`).then((l) => {
      if (l && Array.isArray(l)) {
        this.lanes = l.map((x) => x.filter((id) => this.idx.has(id))).filter((x) => x.length).slice(0, MAX_LANES);
        this.dirty = true;
      }
    });
    this.syncButtons();
  }

  // ------------------------------------------------------------ state

  private get buf(): LogBuffer {
    return this.savedBuf ?? this.app.log;
  }

  private get end(): number {
    return this.live && !this.saved ? this.buf.tLast : this.viewEnd;
  }

  private setZoom(z: number): void {
    this.zoom = Math.max(0, Math.min(ZOOMS.length - 1, z));
    this.windowSec = ZOOMS[this.zoom];
    this.clampView();
    this.dirty = true;
  }

  private showAll(): void {
    const b = this.buf;
    if (b.count < 2) return;
    this.windowSec = Math.max(5, b.count * b.dt);
    this.zoom = ZOOMS.findIndex((z) => z >= this.windowSec);
    if (this.zoom < 0) this.zoom = ZOOMS.length - 1;
    this.viewEnd = b.tLast;
    this.dirty = true;
  }

  private toggleLive(): void {
    if (this.saved) {
      this.goLive();
      return;
    }
    if (this.live) {
      this.live = false;
      this.viewEnd = this.buf.tLast;
    } else {
      this.live = true;
    }
    this.syncButtons();
    this.dirty = true;
  }

  private goLive(): void {
    this.saved = null;
    this.savedBuf = null;
    this.live = true;
    this.setCursor(null);
    this.syncButtons();
    this.dirty = true;
  }

  /** pause the live log and put the cursor at t (e.g. from the damage report) */
  private showAt(t: number): void {
    this.goLive();
    this.live = false;
    this.zoom = 2;
    this.windowSec = ZOOMS[this.zoom];
    this.viewEnd = Math.min(this.buf.tLast, t + 4);
    this.clampView();
    this.setCursor(Math.max(this.buf.tFirst, Math.min(this.buf.tLast, t)));
    this.syncButtons();
  }

  private clear(): void {
    if (this.saved) return;
    this.app.log.clear();
    this.setCursor(null);
    this.dirty = true;
  }

  private clampView(): void {
    const b = this.buf;
    if (b.count === 0) return;
    this.viewEnd = Math.min(b.tLast, Math.max(b.tFirst + Math.min(this.windowSec, b.count * b.dt), this.viewEnd));
  }

  private syncButtons(): void {
    toggleClass(this.liveBtn, 'on', this.live && !this.saved);
    setText(this.liveBtn, this.saved ? 'Zu Live' : 'Live');
  }

  private lanesChanged(): void {
    this.lanes = this.lanes.filter((l) => l.length);
    void saveSetting(`logLanes:${this.app.def.id}`, this.lanes);
    this.renderChannels();
    this.dirty = true;
  }

  // ------------------------------------------------------------ channels

  private openChannels(): void {
    this.savedSheet.classList.add('hidden');
    this.renderChannels();
    this.chanSheet.classList.toggle('hidden');
  }

  private renderChannels(): void {
    this.chanList.textContent = '';
    for (const c of this.ch) {
      const lane = this.lanes.findIndex((l) => l.includes(c.id));
      const b = h('button.lg-chip', { onclick: () => this.toggleChannel(c.id) },
        h('i', { style: `background:${c.color}` }), h('span', { text: c.label }), h('small', { text: lane >= 0 ? `Spur ${lane + 1}` : c.unit }));
      toggleClass(b, 'on', lane >= 0);
      this.chanList.append(b);
    }
  }

  private toggleChannel(id: string): void {
    const lane = this.lanes.findIndex((l) => l.includes(id));
    if (lane >= 0) {
      this.lanes[lane] = this.lanes[lane].filter((x) => x !== id);
    } else {
      const free = this.lanes.find((l) => l.length < 2);
      if (free) free.push(id);
      else if (this.lanes.length < MAX_LANES) this.lanes.push([id]);
      else {
        this.toast('Alle 7 Spuren sind voll – erst einen Kanal ausblenden.');
        return;
      }
    }
    this.lanesChanged();
  }

  // ------------------------------------------------------------ cursor + tune jump

  private setCursor(t: number | null): void {
    this.cursorT = t;
    this.tableMenu.classList.add('hidden');
    this.cursorBox.classList.toggle('hidden', t === null);
    this.dirty = true;
  }

  private jump(tableId: string): void {
    if (this.cursorT === null) return;
    const b = this.buf;
    const i = b.indexAt(this.cursorT);
    const v = (id: string) => {
      const k = this.idx.get(id);
      return k === undefined ? 0 : b.get(k, i);
    };
    // petrol logs have the manifold pressure itself, diesel logs the boost (rel)
    const map = this.idx.has('map') ? v('map') : v('boost') + 1.013;
    const axes: Record<AxisKind, number> = {
      rpm: v('rpm'), pedal: v('pedal'), mg: v('mg'), air: v('air'), coolant: v('coolant'), map,
      iat: v('iat'), dmap: 0, boost: v('boostTarget') + 1.013,
    };
    this.tableMenu.classList.add('hidden');
    this.app.openTuneAt(tableId, axes);
  }

  // ------------------------------------------------------------ save / csv

  private currentSlice(): SavedLog | null {
    const b = this.buf;
    if (b.count < 2) {
      this.toast('Noch keine Daten im Log.');
      return null;
    }
    if (this.saved) return this.saved;
    const whole = this.live && !this.saved;
    const t1 = whole ? b.tLast : this.end;
    const t0 = whole ? b.tFirst : t1 - this.windowSec;
    const sl = b.slice(t0, t1);
    return {
      id: `log-${Date.now()}`,
      name: `Log ${new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} · ${this.app.maps.active.name}`,
      createdAt: Date.now(),
      engineId: this.app.def.id,
      mapName: this.app.maps.active.name,
      channelIds: this.ch.map((c) => c.id),
      t0: sl.t0, dt: b.dt, n: sl.n, data: sl.data, events: sl.events,
    };
  }

  private async save(): Promise<void> {
    if (this.saved) {
      this.toast('Das ist schon ein gespeicherter Log.');
      return;
    }
    const log = this.currentSlice();
    if (!log) return;
    const list = await listRecords<SavedLog>('logs', this.app.def.id);
    if (list.length >= MAX_SAVED) {
      list.sort((a, b) => a.createdAt - b.createdAt);
      await deleteRecord('logs', list[0].id);
    }
    await putRecord('logs', log);
    this.toast(`Gespeichert: ${log.name} (${(log.n * log.dt).toFixed(0)} s)`);
  }

  private exportCsv(log: SavedLog | null): void {
    if (!log) return;
    const labels = log.channelIds.map((id) => {
      const c = this.ch[this.idx.get(id) ?? 0];
      return { label: c.label, unit: c.unit, decimals: c.decimals };
    });
    const csv = logToCsv(log, labels);
    const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })), download: `${log.name.replace(/[^\w\d-]+/g, '_')}.csv` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  private async openSaved(): Promise<void> {
    this.chanSheet.classList.add('hidden');
    const list = (await listRecords<SavedLog>('logs', this.app.def.id)).sort((a, b) => b.createdAt - a.createdAt);
    this.savedList.textContent = '';
    if (!list.length) this.savedList.append(h('p.note', { text: 'Noch nichts gespeichert. „Speichern“ sichert den gezeigten Ausschnitt.' }));
    for (const l of list) {
      let armed = false;
      const del = h('button.tb', { text: 'Löschen' });
      del.onclick = async () => {
        if (!armed) {
          armed = true;
          setText(del, 'Sicher?');
          return;
        }
        await deleteRecord('logs', l.id);
        void this.openSaved();
      };
      this.savedList.append(h('div.lg-row', {},
        h('span.lg-row-name', { text: l.name }),
        h('span.note', { text: `${new Date(l.createdAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })} · ${(l.n * l.dt).toFixed(0)} s` }),
        h('span.head-spacer'),
        h('button.tb.accent', { text: 'Öffnen', onclick: () => this.openLog(l) }),
        h('button.tb', { text: 'CSV', onclick: () => this.exportCsv(l) }),
        del));
    }
    this.savedSheet.classList.remove('hidden');
  }

  private openLog(l: SavedLog): void {
    // channel set may differ from today's list (older log): map by id
    const nc = this.ch.length;
    const data = new Float32Array(l.n * nc);
    const map = this.ch.map((c) => l.channelIds.indexOf(c.id));
    for (let i = 0; i < l.n; i++) for (let c = 0; c < nc; c++) data[i * nc + c] = map[c] >= 0 ? l.data[i * l.channelIds.length + map[c]] : NaN;
    this.saved = { ...l, channelIds: this.ch.map((c) => c.id), data };
    this.savedBuf = LogBuffer.fromSaved(this.saved);
    this.live = false;
    this.savedSheet.classList.add('hidden');
    this.setCursor(null);
    this.showAll();
    this.syncButtons();
  }

  private toast(text: string): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('on');
    this.toastUntil = performance.now() + 2600;
  }

  // ------------------------------------------------------------ input

  private bindPointer(): void {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (this.pointers.size === 1) {
        this.drag = { x0: e.offsetX, end0: this.end, moved: false, pinch0: 0, win0: this.windowSec };
      } else if (this.pointers.size === 2 && this.drag) {
        const [a, b] = [...this.pointers.values()];
        this.drag.pinch0 = Math.abs(a.x - b.x) || 1;
        this.drag.win0 = this.windowSec;
        this.drag.moved = true;
      }
    });
    c.addEventListener('pointermove', (e) => {
      if (!this.pointers.has(e.pointerId) || !this.drag) return;
      this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      const plotW = this.plotW();
      if (this.pointers.size >= 2) {
        const [a, b] = [...this.pointers.values()];
        const d = Math.abs(a.x - b.x) || 1;
        this.windowSec = Math.max(2, Math.min(600, (this.drag.win0 * this.drag.pinch0) / d));
        this.zoom = Math.max(0, ZOOMS.findIndex((z) => z >= this.windowSec));
        this.dirty = true;
        return;
      }
      const dx = e.offsetX - this.drag.x0;
      if (Math.abs(dx) > 6) this.drag.moved = true;
      if (this.drag.moved) {
        if (this.live && !this.saved) {
          this.live = false;
          this.syncButtons();
        }
        this.viewEnd = this.drag.end0 - (dx / plotW) * this.windowSec;
        this.clampView();
        this.dirty = true;
      }
    });
    const up = (e: PointerEvent) => {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.delete(e.pointerId);
      if (this.drag && !this.drag.moved && this.pointers.size === 0) {
        const t = this.timeAtX(e.offsetX);
        if (t !== null) this.setCursor(t);
      }
      if (this.pointers.size === 0) this.drag = null;
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.setZoom(this.zoom + (e.deltaY > 0 ? 1 : -1));
    }, { passive: false });
  }

  private plotX0(): number {
    return 8;
  }

  private plotW(): number {
    return Math.max(10, this.w - this.plotX0() - 8);
  }

  private timeAtX(x: number): number | null {
    const b = this.buf;
    if (b.count < 2) return null;
    const t = this.end - this.windowSec + ((x - this.plotX0()) / this.plotW()) * this.windowSec;
    return Math.max(b.tFirst, Math.min(b.tLast, t));
  }

  private resize(): void {
    const r = this.wrap.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = r.width;
    this.hgt = r.height;
    this.canvas.width = Math.round(r.width * this.dpr);
    this.canvas.height = Math.round(r.height * this.dpr);
    this.canvas.style.width = `${r.width}px`;
    this.canvas.style.height = `${r.height}px`;
    this.dirty = true;
  }

  // ------------------------------------------------------------ drawing

  update(now: number, visible: boolean): void {
    if (this.toastUntil && now > this.toastUntil) {
      this.toastUntil = 0;
      this.toastEl.classList.remove('on');
    }
    if (!visible) return;
    const b = this.buf;
    const changed = this.dirty || (this.live && !this.saved && b.version !== this.drawnVersion);
    if (!changed || now - this.lastDraw < 33) return;
    this.lastDraw = now;
    this.drawnVersion = b.version;
    this.dirty = false;
    this.draw();
  }

  private draw(): void {
    const g = this.ctx;
    const b = this.buf;
    const W = this.w;
    const H = this.hgt;
    if (W < 10 || H < 10) return;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const x0 = this.plotX0();
    const pw = this.plotW();
    const axisH = 18;
    const lanes = this.lanes.slice(0, MAX_LANES);
    const nl = Math.max(1, lanes.length);
    const laneH = (H - axisH - 6) / nl;
    const tEnd = this.end;
    const tStart = tEnd - this.windowSec;
    const shown = Math.min(this.windowSec, b.count * b.dt);
    setText(this.infoEl, `${shown.toFixed(shown < 10 ? 1 : 0)} s shown · ${this.saved ? this.saved.name : this.live ? 'live' : 'pause'}`);

    // grid lines (every "nice" seconds), time labels relative to the right edge / now
    const step = niceStep(this.windowSec / 5);
    g.font = AXIS_FONT;
    g.textAlign = 'center';
    g.textBaseline = 'top';
    const ref = this.saved ? b.tFirst : b.tLast;
    const first = Math.ceil((tStart - ref) / step) * step + ref;
    for (let t = first; t <= tEnd + 1e-6; t += step) {
      const x = x0 + ((t - tStart) / this.windowSec) * pw;
      g.strokeStyle = 'rgba(255,255,255,0.05)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(x, 4);
      g.lineTo(x, H - axisH);
      g.stroke();
      g.fillStyle = '#7d8794';
      const rel = t - ref;
      g.fillText(`${rel > 0 ? '+' : ''}${fmtTime(rel)}${rel === 0 ? '' : 's'}`, x, H - axisH + 4);
    }

    // events
    for (const e of b.events) {
      if (e.t < tStart || e.t > tEnd) continue;
      const x = x0 + ((e.t - tStart) / this.windowSec) * pw;
      g.strokeStyle = e.kind === 'red' || e.kind === 'damage' || e.kind === 'failure' ? 'rgba(255,90,80,0.55)' : 'rgba(143,208,245,0.35)';
      g.setLineDash([3, 3]);
      g.beginPath();
      g.moveTo(x, 4);
      g.lineTo(x, H - axisH);
      g.stroke();
      g.setLineDash([]);
    }

    const i0 = Math.max(0, Math.floor((tStart - b.tFirst) / b.dt));
    const i1 = Math.min(b.count - 1, Math.ceil((tEnd - b.tFirst) / b.dt));
    const cursorI = this.cursorT !== null ? b.indexAt(this.cursorT) : i1;

    for (let l = 0; l < lanes.length; l++) {
      const top = 4 + l * laneH;
      const bot = top + laneH - 4;
      g.fillStyle = 'rgba(255,255,255,0.025)';
      g.fillRect(x0, top, pw, laneH - 4);
      for (let k = 0; k < lanes[l].length; k++) {
        const ci = this.idx.get(lanes[l][k]);
        if (ci === undefined) continue;
        const c = this.ch[ci];
        // range: default, widened by the data in view
        let lo = c.min;
        let hi = c.max;
        for (let i = i0; i <= i1; i++) {
          const v = b.get(ci, i);
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        this.lo[ci] = lo;
        this.hi[ci] = hi;
        const sy = (bot - top - 18) / (hi - lo || 1);
        g.strokeStyle = c.color;
        g.lineWidth = 1.5;
        g.beginPath();
        if (i1 > i0) {
          const perPx = (i1 - i0) / pw;
          if (perPx <= 1.5) {
            let started = false;
            for (let i = i0; i <= i1; i++) {
              const v = b.get(ci, i);
              if (Number.isNaN(v)) continue;
              const x = x0 + ((b.timeAt(i) - tStart) / this.windowSec) * pw;
              if (!started) {
                g.moveTo(x, bot - (v - lo) * sy);
                started = true;
              } else g.lineTo(x, bot - (v - lo) * sy);
            }
          } else {
            // min/max per pixel column
            for (let px = 0; px < pw; px++) {
              const ia = i0 + Math.floor(px * perPx);
              const ib = Math.min(i1, i0 + Math.floor((px + 1) * perPx));
              let mn = Infinity;
              let mx = -Infinity;
              for (let i = ia; i <= ib; i++) {
                const v = b.get(ci, i);
                if (v < mn) mn = v;
                if (v > mx) mx = v;
              }
              if (mn === Infinity) continue;
              const x = x0 + px;
              if (px === 0) g.moveTo(x, bot - (mn - lo) * sy);
              g.lineTo(x, bot - (mn - lo) * sy);
              g.lineTo(x, bot - (mx - lo) * sy);
            }
          }
        }
        g.stroke();
        // label with value at cursor (or latest)
        const v = b.count ? b.get(ci, cursorI) : NaN;
        g.font = LABEL_FONT;
        g.textAlign = 'left';
        g.textBaseline = 'top';
        g.fillStyle = c.color;
        const txt = `${c.label} ${Number.isNaN(v) ? '–' : v.toFixed(c.decimals)} ${c.unit}`;
        g.fillText(txt, x0 + 6 + k * Math.max(170, pw * 0.3), top + 4);
      }
    }

    // cursor line + box
    if (this.cursorT !== null && b.count) {
      const x = x0 + ((this.cursorT - tStart) / this.windowSec) * pw;
      const inView = x >= x0 && x <= x0 + pw;
      if (inView) {
        g.strokeStyle = '#eef1f5';
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(x, 4);
        g.lineTo(x, H - axisH);
        g.stroke();
      }
      this.cursorBox.classList.toggle('hidden', !inView);
      this.cursorBox.style.left = `${Math.min(W - 150, Math.max(0, x + 6))}px`;
      setText(this.cursorTime, `${fmtTime(this.cursorT - ref)} s`);
    } else if (!this.live || this.saved) {
      // right edge marker when paused
    } else {
      g.strokeStyle = 'rgba(238,241,245,0.7)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(x0 + pw, 4);
      g.lineTo(x0 + pw, H - axisH);
      g.stroke();
    }
  }
}

function niceStep(x: number): number {
  for (const s of [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]) if (s >= x) return s;
  return 600;
}

function fmtTime(t: number): string {
  const a = Math.abs(t);
  if (a >= 60) {
    const m = Math.floor(a / 60);
    const s = Math.round(a - m * 60);
    return `${t < 0 ? '-' : ''}${m}:${String(s).padStart(2, '0')}`;
  }
  return `${t.toFixed(a < 10 && a % 1 !== 0 ? 1 : 0)}`;
}
