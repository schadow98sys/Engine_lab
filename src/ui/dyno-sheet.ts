import type { AppController } from '../app/controller';
import { MAX_COMPARE, runFactor, runPeaks } from '../app/runs';
import { NORM_LABEL, NORM_SHORT, type CorrectionNorm } from '../sim/correction';
import type { SimSnapshot } from '../sim/engine-sim';
import type { DynoRun } from '../sim/pull-recorder';
import { h, setText, toggleClass } from './dom';

type Tab = 'power' | 'mixture' | 'boost' | 'timing';

interface Series {
  key: keyof DynoRun & ('ps' | 'nm' | 'lambda' | 'lambdaMin' | 'smoke' | 'boost' | 'boostTarget' | 'soi' | 'mg');
  axis: 0 | 1;
  dash: number[];
  /** apply the power correction factor */
  corr: boolean;
}

const TABS: Record<Tab, { label: string; series: Series[]; axes: [string, string]; minMax: [[number, number], [number, number]] }> = {
  power: {
    label: 'Power',
    series: [{ key: 'ps', axis: 0, dash: [], corr: true }, { key: 'nm', axis: 1, dash: [5, 4], corr: true }],
    axes: ['PS', 'Nm'], minMax: [[0, 100], [0, 200]],
  },
  mixture: {
    label: 'Mixture',
    series: [{ key: 'lambda', axis: 0, dash: [], corr: false }, { key: 'lambdaMin', axis: 0, dash: [5, 4], corr: false }, { key: 'smoke', axis: 1, dash: [2, 3], corr: false }],
    axes: ['λ', '1/m'], minMax: [[1, 2], [0, 2]],
  },
  boost: {
    label: 'Boost',
    series: [{ key: 'boost', axis: 0, dash: [], corr: false }, { key: 'boostTarget', axis: 0, dash: [5, 4], corr: false }],
    axes: ['bar', ''], minMax: [[0, 1.5], [0, 1]],
  },
  timing: {
    label: 'Timing',
    series: [{ key: 'soi', axis: 0, dash: [], corr: false }, { key: 'mg', axis: 1, dash: [5, 4], corr: false }],
    axes: ['° v.OT', 'mg/H'], minMax: [[0, 20], [0, 60]],
  },
};

const LEGEND: Record<Tab, string> = {
  power: 'PS —   Nm - -',
  mixture: 'λ —   Rauchgrenze λ - -   Trübung 1/m ··',
  boost: 'Ladedruck bar —   Soll - -',
  timing: 'Spritzbeginn ° v.OT —   Menge mg/H - -',
};

const LIVE_CAP = 600;
const NORMS: CorrectionNorm[] = ['none', 'din', 'ewg', 'sae'];

/** Dyno sheet panel on the dyno screen (like the reference). Canvas 2D, redraw on change only. */
export class DynoSheet {
  readonly root: HTMLElement;
  private readonly app: AppController;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly plot: HTMLElement;
  private readonly peakEl: HTMLElement;
  private readonly normBtn: HTMLButtonElement;
  private readonly chips: HTMLElement;
  private readonly tabBtns = new Map<Tab, HTMLButtonElement>();
  private readonly recSheet: HTMLElement;
  private readonly recList: HTMLElement;
  private readonly expandBtn: HTMLButtonElement;
  private tab: Tab = 'power';
  private dirty = true;
  private lastDraw = 0;
  private w = 0;
  private hgt = 0;
  private dpr = 1;
  expanded = false;
  collapsed = false;
  // live pull (uncorrected), preallocated
  private readonly live = { rpm: new Float32Array(LIVE_CAP), ps: new Float32Array(LIVE_CAP), nm: new Float32Array(LIVE_CAP), lambda: new Float32Array(LIVE_CAP), lambdaMin: new Float32Array(LIVE_CAP), smoke: new Float32Array(LIVE_CAP), boost: new Float32Array(LIVE_CAP), boostTarget: new Float32Array(LIVE_CAP), soi: new Float32Array(LIVE_CAP), mg: new Float32Array(LIVE_CAP) };
  private liveN = 0;
  private liveActive = false;
  private lastLiveRpm = 0;
  onLayout: (() => void) | null = null;

  constructor(app: AppController) {
    this.app = app;
    const seg = h('div.seg.ds-tabs');
    for (const t of Object.keys(TABS) as Tab[]) {
      const b = h('button', { text: TABS[t].label, onclick: () => this.setTab(t) });
      this.tabBtns.set(t, b);
      seg.append(b);
    }
    this.peakEl = h('span.ds-peak');
    this.normBtn = h('button.ds-norm', { title: 'Korrekturnorm (antippen = wechseln, auch in Settings)', onclick: () => this.cycleNorm() });
    this.expandBtn = h('button.ds-icon', { text: '⤢', title: 'Groß / klein', onclick: () => this.setExpanded(!this.expanded) });
    const collapse = h('button.ds-icon', { text: '−', title: 'Einklappen / ausklappen', onclick: () => this.setCollapsed(!this.collapsed) });
    const recBtn = h('button.pill-btn.ds-recbtn', { text: 'Records', onclick: () => this.openRecords() });
    const head = h('div.ds-head', {}, h('span.ds-title', { text: 'Dyno sheet' }), seg, h('span.head-spacer'), this.peakEl, this.normBtn, recBtn, this.expandBtn, collapse);
    this.canvas = h('canvas');
    this.ctx = this.canvas.getContext('2d')!;
    this.plot = h('div.ds-plot', {}, this.canvas);
    this.chips = h('div.ds-chips');
    this.recList = h('div.ds-rec-list');
    this.recSheet = h('div.ds-rec.hidden', {},
      h('div.lg-sheet-head', {}, h('b', { text: 'Records' }), h('span.note', { text: `Häkchen = im Sheet vergleichen (max. ${MAX_COMPARE})` }), h('span.head-spacer'),
        h('button.pill-btn', { text: 'Schließen', onclick: () => this.recSheet.classList.add('hidden') })),
      this.recList);
    this.root = h('div.panel.dyno-sheet', {}, head, this.plot, this.chips, this.recSheet);
    new ResizeObserver(() => this.resize()).observe(this.plot);
    app.runs.onChange(() => {
      this.renderChips();
      if (!this.recSheet.classList.contains('hidden')) this.renderRecords();
      this.dirty = true;
    });
    app.onChange(() => {
      this.syncNorm();
      this.dirty = true;
    });
    this.setTab('power');
    this.syncNorm();
    this.renderChips();
  }

  private get norm(): CorrectionNorm {
    return this.app.testCell.norm;
  }

  private cycleNorm(): void {
    const i = NORMS.indexOf(this.norm);
    this.app.setTestCell({ norm: NORMS[(i + 1) % NORMS.length] });
  }

  private syncNorm(): void {
    setText(this.normBtn, NORM_SHORT[this.norm]);
    this.normBtn.title = `Korrektur: ${NORM_LABEL[this.norm]} – antippen = wechseln (auch in Settings)`;
  }

  private setTab(t: Tab): void {
    this.tab = t;
    for (const [k, b] of this.tabBtns) toggleClass(b, 'on', k === t);
    this.dirty = true;
  }

  setExpanded(on: boolean): void {
    this.expanded = on;
    if (on) this.collapsed = false;
    toggleClass(this.root, 'expanded', on);
    toggleClass(this.root, 'collapsed', this.collapsed);
    this.dirty = true;
    this.onLayout?.();
  }

  setCollapsed(on: boolean): void {
    this.collapsed = on;
    if (on) this.expanded = false;
    toggleClass(this.root, 'collapsed', on);
    toggleClass(this.root, 'expanded', this.expanded);
    this.dirty = true;
    this.onLayout?.();
  }

  private renderChips(): void {
    const runs = this.app.runs;
    this.chips.textContent = '';
    if (!runs.shown.length && !this.liveActive) {
      this.chips.append(h('span.note', { text: 'Noch kein Lauf: rechts „Pull“ drücken – der Lauf wird automatisch gespeichert.' }));
      return;
    }
    for (const id of runs.shown) {
      const r = runs.get(id);
      if (!r) continue;
      const p = runPeaks(r, this.norm);
      this.chips.append(h('button.ds-chip', { title: 'Antippen = aus dem Vergleich nehmen', onclick: () => runs.toggleShown(id) },
        h('i', { style: `background:${runs.colorOf(id)}` }),
        h('b', { text: `${p.ps.toFixed(0)} PS` }), h('span', { text: `${r.name} · ${r.mapName}` })));
    }
  }

  private openRecords(): void {
    this.renderRecords();
    this.recSheet.classList.toggle('hidden');
  }

  private renderRecords(): void {
    const runs = this.app.runs;
    this.recList.textContent = '';
    const recs = runs.records(this.norm);
    if (!recs.length) this.recList.append(h('p.note', { text: 'Noch keine Läufe gespeichert.' }));
    recs.forEach(({ run, peaks }, i) => {
      const on = runs.shown.includes(run.id);
      const name = h('span.ds-rec-name', { text: run.name, title: 'Antippen = umbenennen' });
      name.onclick = () => {
        const inp = h('input.ds-rename', { value: run.name, maxlength: 40 }) as HTMLInputElement;
        const done = () => runs.rename(run.id, inp.value);
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); });
        inp.addEventListener('blur', done);
        name.replaceWith(inp);
        inp.focus();
        inp.select();
      };
      let armed = false;
      const del = h('button.tb', { text: 'Löschen' });
      del.onclick = () => {
        if (!armed) {
          armed = true;
          setText(del, 'Sicher?');
          return;
        }
        runs.remove(run.id);
      };
      const check = h('button.ds-check', { title: 'Im Sheet zeigen', onclick: () => runs.toggleShown(run.id) }, on ? h('i', { style: `background:${runs.colorOf(run.id)}` }) : null);
      toggleClass(check, 'on', on);
      this.recList.append(h('div.ds-rec-row', {},
        h('span.ds-rank', { text: `${i + 1}.` }), check,
        h('b.ds-rec-ps', { text: `${peaks.ps.toFixed(1)} PS` }),
        h('span.ds-rec-nm', { text: `${peaks.nm.toFixed(0)} Nm` }),
        name,
        h('span.note', { text: `${run.mapName} · ${new Date(run.createdAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })} · ${run.ambient.pMbar.toFixed(0)} mbar ${run.ambient.tC.toFixed(0)} °C` }),
        h('span.head-spacer'),
        h('button.tb', { text: run.pinned ? '★' : '☆', title: 'Anpinnen (wird nie automatisch gelöscht)', onclick: () => runs.togglePin(run.id) }),
        del));
    });
  }

  private resize(): void {
    const r = this.plot.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = r.width;
    this.hgt = r.height;
    this.canvas.width = Math.max(1, Math.round(r.width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * this.dpr));
    this.canvas.style.width = `${r.width}px`;
    this.canvas.style.height = `${r.height}px`;
    this.dirty = true;
  }

  /** live pull trace + redraw (≤ 15 Hz while pulling, else only on change) */
  update(s: SimSnapshot, now: number, visible: boolean): void {
    const pulling = s.dynoMode === 'pull' && s.runState === 'run' && s.pedalEffective >= 99.5 && s.pullRamping;
    if (pulling && !this.liveActive) {
      this.liveActive = true;
      this.liveN = 0;
      this.lastLiveRpm = 0;
      this.renderChips();
    }
    if (this.liveActive && pulling && s.rpm > this.lastLiveRpm + 10 && this.liveN < LIVE_CAP) {
      const L = this.live;
      const i = this.liveN++;
      L.rpm[i] = s.rpm;
      L.ps[i] = s.powerPs;
      L.nm[i] = s.torqueNm;
      L.lambda[i] = Math.min(4, s.lambda);
      L.lambdaMin[i] = s.lambdaMin;
      L.smoke[i] = s.smokeK;
      L.boost[i] = s.boostBar;
      L.boostTarget[i] = s.boostTargetBar;
      L.soi[i] = s.soiBtdc;
      L.mg[i] = s.mgActual;
      this.lastLiveRpm = s.rpm;
      this.dirty = true;
    }
    if (this.liveActive && !pulling && s.dynoMode !== 'pull') {
      this.liveActive = false;
      this.liveN = 0;
      this.renderChips();
      this.dirty = true;
    }
    if (!visible || this.collapsed || !this.dirty || now - this.lastDraw < 66) return;
    this.lastDraw = now;
    this.dirty = false;
    this.draw();
  }

  private draw(): void {
    const g = this.ctx;
    const W = this.w;
    const H = this.hgt;
    if (W < 20 || H < 20) return;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const cfg = TABS[this.tab];
    const runs = this.app.runs;
    const shown = runs.shown.map((id) => runs.get(id)).filter((r): r is DynoRun => !!r);
    const norm = this.norm;

    // ranges
    let xmin = 1000;
    let xmax = 5000;
    let any = false;
    const lo: [number, number] = [cfg.minMax[0][0], cfg.minMax[1][0]];
    const hi: [number, number] = [cfg.minMax[0][1], cfg.minMax[1][1]];
    const scan = (rpm: ArrayLike<number>, n: number, get: (k: Series['key'], i: number) => number) => {
      for (let i = 0; i < n; i++) {
        if (!any) {
          xmin = rpm[i];
          xmax = rpm[i];
          any = true;
        }
        xmin = Math.min(xmin, rpm[i]);
        xmax = Math.max(xmax, rpm[i]);
        for (const se of cfg.series) {
          const v = get(se.key, i);
          if (v < lo[se.axis]) lo[se.axis] = v;
          if (v > hi[se.axis]) hi[se.axis] = v;
        }
      }
    };
    for (const r of shown) {
      const f = runFactor(r, norm);
      scan(r.rpm, r.rpm.length, (k, i) => r[k][i] * (cfg.series.find((s) => s.key === k)!.corr ? f : 1));
    }
    if (this.liveN) scan(this.live.rpm, this.liveN, (k, i) => this.live[k][i]);
    xmin = Math.floor(xmin / 500) * 500;
    xmax = Math.ceil(xmax / 500) * 500;
    if (xmax - xmin < 1000) xmax = xmin + 1000;
    for (const a of [0, 1] as const) {
      const st = niceStep((hi[a] - lo[a]) / 3);
      lo[a] = Math.floor(lo[a] / st) * st;
      hi[a] = Math.ceil(hi[a] / st) * st;
    }
    const hasRight = cfg.axes[1] !== '';
    const L = 40;
    const R = hasRight ? 40 : 12;
    const T = 16;
    const B = 18;
    const pw = W - L - R;
    const ph = H - T - B;
    const X = (rpm: number) => L + ((rpm - xmin) / (xmax - xmin)) * pw;
    const Y = (a: 0 | 1, v: number) => T + ph - ((v - lo[a]) / (hi[a] - lo[a] || 1)) * ph;

    // grid + axes
    g.font = '400 10px "JetBrains Mono", monospace';
    g.lineWidth = 1;
    const yst = niceStep((hi[0] - lo[0]) / 3);
    g.textBaseline = 'middle';
    for (let v = lo[0]; v <= hi[0] + 1e-9; v += yst) {
      const y = Y(0, v);
      g.strokeStyle = 'rgba(255,255,255,0.06)';
      g.beginPath();
      g.moveTo(L, y);
      g.lineTo(L + pw, y);
      g.stroke();
      g.fillStyle = '#7d8794';
      g.textAlign = 'right';
      g.fillText(fmt(v), L - 6, y);
    }
    if (hasRight) {
      const yst1 = niceStep((hi[1] - lo[1]) / 3);
      g.textAlign = 'left';
      for (let v = lo[1]; v <= hi[1] + 1e-9; v += yst1) g.fillText(fmt(v), L + pw + 6, Y(1, v));
    }
    g.textAlign = 'center';
    g.textBaseline = 'top';
    for (let r = xmin; r <= xmax; r += 500) {
      const x = X(r);
      g.strokeStyle = 'rgba(255,255,255,0.05)';
      g.beginPath();
      g.moveTo(x, T);
      g.lineTo(x, T + ph);
      g.stroke();
      if (r % 1000 === 0) {
        g.fillStyle = '#7d8794';
        g.fillText(`${r / 1000}k`, x, T + ph + 4);
      }
    }
    g.textAlign = 'left';
    g.fillStyle = '#7d8794';
    g.fillText(LEGEND[this.tab], L, 1);

    // runs (oldest shown first so the newest is on top)
    let peakText = '';
    for (let k = shown.length - 1; k >= 0; k--) {
      const r = shown[k];
      const f = runFactor(r, norm);
      const color = runs.colorOf(r.id);
      for (const se of cfg.series) {
        g.strokeStyle = color;
        g.globalAlpha = se.key === 'lambdaMin' || se.key === 'boostTarget' ? 0.6 : 1;
        g.lineWidth = 2;
        g.setLineDash(se.dash);
        g.beginPath();
        for (let i = 0; i < r.rpm.length; i++) {
          const v = r[se.key][i] * (se.corr ? f : 1);
          if (i === 0) g.moveTo(X(r.rpm[i]), Y(se.axis, v));
          else g.lineTo(X(r.rpm[i]), Y(se.axis, v));
        }
        g.stroke();
      }
      g.setLineDash([]);
      g.globalAlpha = 1;
      if (this.tab === 'power') {
        const p = runPeaks(r, norm);
        const primary = k === 0;
        this.peakDot(g, X(p.psRpm), Y(0, p.ps), color, primary ? `${p.ps.toFixed(1)} PS @ ${p.psRpm.toFixed(0)}` : '');
        this.peakDot(g, X(p.nmRpm), Y(1, p.nm), color, primary ? `${p.nm.toFixed(0)} Nm @ ${p.nmRpm.toFixed(0)}` : '');
        if (primary) peakText = `${p.ps.toFixed(0)} PS`;
      }
    }
    // live pull (uncorrected, white)
    if (this.liveN > 1) {
      for (const se of cfg.series) {
        g.strokeStyle = '#eef1f5';
        g.lineWidth = 1.5;
        g.setLineDash(se.dash);
        g.beginPath();
        for (let i = 0; i < this.liveN; i++) {
          const x = X(this.live.rpm[i]);
          const y = Y(se.axis, this.live[se.key][i]);
          if (i === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.stroke();
      }
      g.setLineDash([]);
      if (this.tab === 'power') {
        let mx = 0;
        for (let i = 0; i < this.liveN; i++) mx = Math.max(mx, this.live.ps[i]);
        peakText = `${mx.toFixed(0)} PS live`;
      }
    }
    if (this.tab !== 'power' && shown.length) peakText = `${runPeaks(shown[0], norm).ps.toFixed(0)} PS`;
    setText(this.peakEl, peakText);
  }

  private peakDot(g: CanvasRenderingContext2D, x: number, y: number, color: string, label: string): void {
    g.fillStyle = color;
    g.beginPath();
    g.arc(x, y, 3.5, 0, Math.PI * 2);
    g.fill();
    if (!label) return;
    g.font = '600 10px "JetBrains Mono", monospace';
    g.textBaseline = 'bottom';
    g.textAlign = x > this.w - 120 ? 'right' : 'left';
    g.fillStyle = '#eef1f5';
    g.fillText(label, x + (g.textAlign === 'right' ? -6 : 6), y - 3);
  }
}

function niceStep(x: number): number {
  const e = Math.pow(10, Math.floor(Math.log10(Math.max(1e-6, x))));
  const m = x / e;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * e;
}

function fmt(v: number): string {
  return Math.abs(v) >= 10 || v === 0 ? v.toFixed(0) : v.toFixed(1);
}
