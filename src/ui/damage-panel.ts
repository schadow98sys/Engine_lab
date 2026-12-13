import type { AppController, DamageReport } from '../app/controller';
import { damageParts, type PartInfo } from '../sim/damage';
import type { SimSnapshot } from '../sim/engine-sim';
import { h, setText, toggleClass } from './dom';

/** channels in the mini log of the report (ids from log-channels) */
const MINI = [
  { id: 'rpm', label: 'Drehzahl', unit: 'rpm', d: 0, color: '#eef1f5' },
  { id: 'egt', label: 'EGT', unit: '°C', d: 0, color: '#ff9a4f' },
  { id: 'pmax', label: 'Spitzendruck', unit: 'bar', d: 0, color: '#ff6b5b' },
  { id: 'boost', label: 'Ladedruck', unit: 'bar', d: 2, color: '#4d96d4' },
  { id: 'damage', label: 'Belastung max', unit: '%', d: 0, color: '#f5c858' },
] as const;

const MINI_SECONDS = 15;

const STAGE_TEXT = ['', 'beschädigt', 'kaputt'];

interface PartRow {
  bar: HTMLElement;
  val: HTMLElement;
  state: HTMLElement;
  root: HTMLElement;
}

/**
 * Overlay over the main area:
 *  - report: opens on a damage event (what broke, why, last 15 s of the log)
 *  - status: all parts with their load, "Reparieren"
 */
export class DamagePanel {
  readonly root: HTMLElement;
  private readonly app: AppController;
  private readonly parts: PartInfo[];
  private readonly reportView: HTMLElement;
  private readonly statusView: HTMLElement;
  private readonly title: HTMLElement;
  private readonly events: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly rows: PartRow[] = [];
  private readonly statusNote: HTMLElement;
  private readonly enabledNote: HTMLElement;
  private report: DamageReport | null = null;
  private shownFrom = 0;

  constructor(app: AppController) {
    this.app = app;
    this.parts = damageParts(app.def);

    this.title = h('b.dmg-title');
    this.events = h('div.dmg-events');
    this.canvas = h('canvas.dmg-mini');
    const repairBtn = () => h('button.pill-btn.dmg-repair', { text: 'Reparieren', onclick: () => this.repair() });
    this.reportView = h('div.dmg-view', {},
      h('div.dmg-head', {}, this.title, h('span.head-spacer'),
        h('button.pill-btn', { text: 'Zustand', onclick: () => this.showStatus() }),
        h('button.pill-btn', { text: 'Im Log öffnen', onclick: () => this.openLog() }),
        repairBtn(),
        h('button.pill-btn', { text: 'Schließen', onclick: () => this.close() })),
      h('div.dmg-body', {}, this.events, h('div.dmg-mini-wrap', {}, h('div.dmg-mini-cap', { text: `Log: letzte ${MINI_SECONDS} s vor dem Schaden` }), this.canvas)),
    );

    const list = h('div.dmg-parts');
    for (const p of this.parts) {
      const bar = h('i');
      const val = h('span.dmg-val');
      const state = h('span.dmg-state');
      const root = h('div.dmg-part', {}, h('span.dmg-label', { text: p.label }), h('span.dmg-bar', {}, bar), val, state);
      this.rows.push({ bar, val, state, root });
      list.append(root);
    }
    this.statusNote = h('span.note');
    this.enabledNote = h('span.note.dmg-off');
    this.statusView = h('div.dmg-view', {},
      h('div.dmg-head', {}, h('b.dmg-title', { text: 'Motorzustand' }), this.statusNote, h('span.head-spacer'),
        repairBtn(),
        h('button.pill-btn', { text: 'Schließen', onclick: () => this.close() })),
      h('div.dmg-legend', {}, h('span', { text: 'Belastung: Ermüdung bzw. Überhitzung je Bauteil. Ab 50 % Warnung, 100 % beschädigt, 200 % kaputt.' }), this.enabledNote),
      list,
    );

    this.root = h('div.dmg-overlay.hidden', {}, h('div.panel.dmg-card', {}, this.reportView, this.statusView));
    app.onDamage = (r) => this.showReport(r);
  }

  get open(): boolean {
    return !this.root.classList.contains('hidden');
  }

  private showReport(r: DamageReport): void {
    // collect every event of a cascade into one report (e.g. pistons one after another)
    if (!this.open || this.reportView.classList.contains('hidden')) this.shownFrom = this.app.damageReports.indexOf(r);
    // the mini log follows the failure; a later minor event does not move it away
    const fresh = !this.open || this.reportView.classList.contains('hidden');
    if (fresh || r.ev.fatal || !this.report?.ev.fatal) this.report = r;
    // failure first, then newest first
    const list = this.app.damageReports.slice(Math.max(0, this.shownFrom)).sort((a, b) => Number(b.ev.fatal) - Number(a.ev.fatal) || b.at - a.at || b.logT - a.logT);
    const fatal = list.some((x) => x.ev.fatal);
    setText(this.title, fatal ? 'Motorschaden' : list.length > 1 ? `${list.length} Schäden` : 'Schaden');
    toggleClass(this.title, 'fatal', fatal);
    this.events.replaceChildren(...list.map((x) => h('div.dmg-ev', {},
      h('div.dmg-ev-t', {}, h('i', { class: x.ev.stage >= 2 ? 'red' : 'amber' }), x.ev.title),
      h('div.dmg-ev-r', { text: x.ev.reason }),
      x.ev.fatal ? h('div.dmg-ev-f', { text: 'Motor steht. Ohne Reparatur springt er nicht mehr an.' }) : null)));
    this.reportView.classList.remove('hidden');
    this.statusView.classList.add('hidden');
    this.root.classList.remove('hidden');
    // the log needs a moment until the samples around the event have arrived
    requestAnimationFrame(() => this.drawMini());
    setTimeout(() => this.drawMini(), 400);
  }

  showStatus(): void {
    this.reportView.classList.add('hidden');
    this.statusView.classList.remove('hidden');
    this.root.classList.remove('hidden');
    const s = this.app.snap;
    if (s) this.update(s);
  }

  close(): void {
    this.root.classList.add('hidden');
  }

  private repair(): void {
    this.app.repair();
    this.close();
  }

  private openLog(): void {
    const r = this.report;
    this.close();
    if (r) this.app.openLogsAt(r.logT);
  }

  /** live part bars while the status view is open */
  update(s: SimSnapshot): void {
    if (!this.open || this.statusView.classList.contains('hidden')) return;
    for (let i = 0; i < this.rows.length; i++) {
      const row = this.rows[i];
      const load = s.damageLoad[i] ?? 0;
      const st = s.damageStage[i] ?? 0;
      const pct = Math.round(load * 100);
      row.bar.style.width = `${Math.min(100, load * 50)}%`;
      setText(row.val, `${pct} %`);
      setText(row.state, st ? STAGE_TEXT[st] : load >= 0.5 ? 'Warnung' : 'ok');
      toggleClass(row.root, 'warn', st === 0 && load >= 0.5);
      toggleClass(row.root, 'dmg', st === 1);
      toggleClass(row.root, 'broken', st >= 2);
    }
    setText(this.statusNote, s.seized ? `Totalausfall: ${this.app.failureText || 'Motor blockiert'}` : '');
    setText(this.enabledNote, s.damageEnabled ? '' : 'Schäden sind in den Settings aus: Belastung zählt, aber nichts geht kaputt.');
  }

  private drawMini(): void {
    const r = this.report;
    const cv = this.canvas;
    const w = cv.clientWidth;
    const hh = cv.clientHeight;
    if (!r || w < 10 || hh < 10) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(hh * dpr);
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, hh);
    const b = this.app.log;
    const t1 = Math.min(b.tLast, r.logT + 1);
    const t0 = t1 - MINI_SECONDS - 1;
    if (b.count < 2) return;
    const i0 = b.indexAt(t0);
    const i1 = b.indexAt(t1);
    const lanes = MINI.length;
    const laneH = hh / lanes;
    const labelW = 112;
    const pw = w - labelW - 4;
    const ievent = b.indexAt(r.logT);
    g.font = '10px Inter, system-ui, sans-serif';
    for (let k = 0; k < lanes; k++) {
      const m = MINI[k];
      const c = this.app.logChannels.findIndex((x) => x.id === m.id);
      if (c < 0) continue;
      const y0 = k * laneH;
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = i0; i <= i1; i++) {
        const v = b.get(c, i);
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (hi - lo < 1e-6) hi = lo + 1;
      g.strokeStyle = 'rgba(255,255,255,0.06)';
      g.beginPath();
      g.moveTo(labelW, y0 + laneH - 0.5);
      g.lineTo(w, y0 + laneH - 0.5);
      g.stroke();
      g.fillStyle = '#7d8794';
      g.fillText(m.label, 4, y0 + 12);
      g.fillStyle = m.color;
      g.font = '600 11px "JetBrains Mono", monospace';
      g.fillText(`${b.get(c, ievent).toFixed(m.d)} ${m.unit}`, 4, y0 + 25);
      g.font = '10px Inter, system-ui, sans-serif';
      g.strokeStyle = m.color;
      g.lineWidth = 1.3;
      g.beginPath();
      for (let i = i0; i <= i1; i++) {
        const x = labelW + ((b.timeAt(i) - t0) / (t1 - t0)) * pw;
        const y = y0 + laneH - 4 - ((b.get(c, i) - lo) / (hi - lo)) * (laneH - 8);
        if (i === i0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }
    const xe = labelW + ((r.logT - t0) / (t1 - t0)) * pw;
    g.strokeStyle = '#ff6b5b';
    g.setLineDash([3, 3]);
    g.beginPath();
    g.moveTo(xe, 0);
    g.lineTo(xe, hh);
    g.stroke();
    g.setLineDash([]);
  }
}
