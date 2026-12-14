import type { AppController } from '../../app/controller';
import { applyLearn, applyOp, fixFromPull, type Op, type Proposal } from '../../app/tune-ops';
import { AFR_STOICH_DIESEL } from '../../sim/constants';
import type { SimSnapshot } from '../../sim/engine-sim';
import { durationForMg } from '../../sim/engine/injection';
import { AXES } from '../../sim/maps/axes';
import { axisPos, LiveTable } from '../../sim/maps/lookup';
import type { AxisKind, TableSpec, TileId } from '../../sim/maps/types';
import type { SoiSearchResult } from '../../sim/tools';
import { h, setText, toggleClass } from '../dom';
import { TableGrid } from '../tune/grid';
import { Keypad } from '../tune/keypad';
import { TableSurface } from '../tune/surface';

interface TileView {
  root: HTMLElement;
  label: HTMLElement;
  val: HTMLElement;
  unit: HTMLElement;
  sub: HTMLElement;
}

const TILE_LABEL: Record<TileId, string> = {
  rpm: 'RPM', boost: 'BOOST', lambda: 'LAMBDA', soi: 'SOI', mg: 'MENGE', egt: 'EGT', vtg: 'VTG', egr: 'AGR',
  air: 'LUFT', pmax: 'P MAX', duration: 'DAUER', coolant: 'KÜHLM.', pedal: 'PEDAL', pilot: 'PILOT', rail: 'RAIL', charge: 'LADER 2',
  map: 'MAP', knock: 'KNOCK', duty: 'INJ DUTY', cltrim: 'CL TRIM', throttle: 'DROSSEL', wg: 'WG',
};

/** quick-tune lambda targets */
const QT_LAMBDA_DEMAND = 1.25;
const QT_LAMBDA_SMOKE = 1.2;

/**
 * Tune-Screen: Tabellenliste, Live-Kacheln, Grid/3D mit Live-Cursor, Werkzeuge,
 * Quick tune, Fix from pull, Apply learn. Alle Änderungen gehen über den MapManager
 * sofort an die Simulation.
 */
export class TuneScreen {
  readonly root: HTMLElement;
  private readonly app: AppController;
  private readonly listEl: HTMLElement;
  private readonly listItems = new Map<string, HTMLButtonElement>();
  private readonly titleEl: HTMLElement;
  private readonly unitEl: HTMLElement;
  private readonly helpEl: HTMLElement;
  private readonly tilesEl: HTMLElement;
  private tiles: { id: TileId; v: TileView }[] = [];
  private readonly grid = new TableGrid();
  private readonly surface = new TableSurface();
  private readonly viewEl: HTMLElement;
  private readonly keypad = new Keypad();
  private readonly toolbar: HTMLElement;
  private readonly previewBar: HTMLElement;
  private readonly previewText: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly btn: Record<string, HTMLButtonElement> = {};
  private mode: 'grid' | '3d' = 'grid';
  private follow = false;
  private spec: TableSpec;
  private live: LiveTable;
  private readonly idleLive: LiveTable;
  private proposal: { tableId: string; p: Proposal; label: string } | null = null;
  private toastUntil = 0;
  private lastNotice = 0;
  private qtPending: 'soi' | 'learn' | null = null;
  private lastFollowIdx = -1;

  constructor(app: AppController) {
    this.app = app;
    const maps = app.maps;
    this.spec = maps.specs[0];
    this.live = this.liveFor(this.spec);
    this.idleLive = this.liveFor(maps.spec('idle.target'));

    // --- table list ---
    this.listEl = h('div.t-list');
    let group = '';
    for (const s of maps.specs) {
      if (s.group !== group) {
        group = s.group;
        this.listEl.append(h('div.t-group', { text: group }));
      }
      const b = h('button.t-item', { onclick: () => this.selectTable(s.id) }, h('span', { text: s.title }), h('i.t-mod', { title: 'geändert gegenüber Serie' }));
      this.listItems.set(s.id, b);
      this.listEl.append(b);
    }

    // --- title row ---
    this.titleEl = h('span.t-title');
    this.unitEl = h('span.t-unit');
    this.helpEl = h('div.t-help.panel');
    const helpBtn = h('button.t-q', { text: '?', title: 'Was macht diese Tabelle?', onclick: () => this.helpEl.classList.toggle('open') });
    this.helpEl.addEventListener('click', () => this.helpEl.classList.remove('open'));
    this.btn.add = h('button.pill-btn', { text: '+Auswahl', title: 'Weitere Zellen zur Auswahl hinzufügen (Desktop: Shift/Ctrl)', onclick: () => this.toggleAdditive() });
    this.btn.log = h('button.pill-btn', { text: 'Log', title: 'Data log öffnen (live)', onclick: () => app.openLogs() });
    this.btn.follow = h('button.pill-btn', { text: 'Follow', title: 'Auswahl folgt der Zelle, in der der Motor gerade läuft', onclick: () => this.toggleFollow() });
    this.btn.learn = h('button.pill-btn', { text: 'Learn map', onclick: () => this.toggleLearn() });
    this.btn.grid = h('button', { text: 'Grid', onclick: () => this.setMode('grid') });
    this.btn.d3 = h('button', { text: '3D', onclick: () => this.setMode('3d') });
    const titleRow = h('div.t-head', {},
      this.titleEl, this.unitEl, helpBtn, h('span.head-spacer'),
      this.btn.add, this.btn.log, this.btn.follow, this.btn.learn,
      h('div.seg.t-seg', {}, this.btn.grid, this.btn.d3));

    // --- tiles ---
    this.tilesEl = h('div.t-tiles');

    // --- view ---
    this.viewEl = h('div.t-view.panel', {}, this.grid.root, this.surface.root);
    this.grid.onSelect = () => this.onSelection();

    // --- toolbar ---
    const tb = (key: string, text: string, title: string, fn: () => void, cls = '') => {
      const b = h(`button.tb${cls ? '.' + cls : ''}` as 'button', { text, title, onclick: fn });
      this.btn[key] = b;
      return b;
    };
    this.toolbar = h('div.t-tools', {},
      tb('minus', '−', 'Auswahl um einen Schritt verringern', () => this.step(-1)),
      tb('plus', '+', 'Auswahl um einen Schritt erhöhen', () => this.step(1)),
      tb('pct', '%', 'Auswahl um x % ändern', () => void this.askPct()),
      tb('eq', '=', 'Auswahl auf einen Wert setzen', () => void this.askSet()),
      tb('interp', 'Interp', 'Inneres der Auswahl aus den Ecken interpolieren', () => this.op({ kind: 'interp' }, 'Interp'), 'wide'),
      tb('smooth', 'Smooth', 'Auswahl glätten', () => this.op({ kind: 'smooth' }, 'Smooth'), 'wide'),
      tb('undo', '↶', 'Rückgängig', () => this.undo()),
      tb('redo', '↷', 'Wiederholen', () => this.redo()),
      tb('quick', 'Quick tune', '', () => this.quickTune(), 'accent'),
      tb('fix', 'Fix from pull', '', () => this.fixPull(), 'accent'),
      tb('apply', 'Apply learn', '', () => this.applyLearn(), 'accent'),
    );
    this.previewText = h('span.pv-text');
    this.previewBar = h('div.t-preview', {},
      this.previewText,
      h('button.tb.accent', { text: 'Übernehmen', onclick: () => this.acceptProposal() }),
      h('button.tb', { text: 'Verwerfen', onclick: () => this.discardProposal() }));
    this.toastEl = h('div.t-toast.panel');

    const right = h('div.t-right', {}, titleRow, this.tilesEl, this.viewEl, this.toolbar, this.previewBar, this.helpEl, this.toastEl);
    this.root = h('section.screen.tune', {}, this.listEl, right, this.keypad.root);

    app.onLearnData = (d) => this.onLearnData(d);
    app.tuneJump = (id, axes) => this.openAt(id, axes);
    app.onSoiResult = (r) => this.onSoiResult(r);
    maps.onChange(() => this.onMapsChanged());
    app.onChange(() => this.syncButtons());
    window.addEventListener('keydown', (ev) => {
      if (app.screen !== 'tune' || this.keypad.isOpen) return;
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        if (ev.shiftKey) this.redo();
        else this.undo();
      }
    });
    this.selectTable(this.spec.id);
    this.setMode('grid');
  }

  private liveFor(spec: TableSpec): LiveTable {
    const t = this.app.def.ecu.tables[spec.id];
    return new LiveTable(t.x, t.y, this.app.maps.values(spec.id));
  }

  private selectTable(id: string): void {
    const maps = this.app.maps;
    this.discardProposal();
    this.spec = maps.spec(id);
    const t = this.app.def.ecu.tables[id];
    this.live = this.liveFor(this.spec);
    for (const [k, b] of this.listItems) toggleClass(b, 'on', k === id);
    setText(this.titleEl, this.spec.title);
    setText(this.unitEl, this.spec.unit);
    this.helpEl.textContent = this.spec.help;
    this.helpEl.classList.remove('open');
    this.grid.setTable({ spec: this.spec, x: t.x, y: t.y, xInfo: AXES[this.spec.xAxis], yInfo: this.spec.yAxis ? AXES[this.spec.yAxis] : undefined }, maps.values(id));
    this.surface.setTable(t.x.length, t.y?.length ?? 1, maps.values(id));
    this.buildTiles();
    this.lastFollowIdx = -1;
    this.grid.setLearnCoverage(null);
    this.syncButtons();
  }

  private buildTiles(): void {
    this.tiles = this.spec.tiles.map((id) => {
      const v: TileView = { root: h('div.tile.panel'), label: h('div.label', { text: TILE_LABEL[id] }), val: h('span.val'), unit: h('span.unit'), sub: h('div.t-sub') };
      v.root.append(v.label, h('div', {}, v.val, v.unit), v.sub);
      return { id, v };
    });
    this.tilesEl.replaceChildren(...this.tiles.map((t) => t.v.root));
  }

  private onMapsChanged(): void {
    const vals = this.app.maps.values(this.spec.id);
    this.live.set(vals);
    this.idleLive.set(this.app.maps.values('idle.target'));
    this.grid.setValues(vals);
    this.surface.setValues(vals);
    this.surface.setSelection(this.grid.mask);
    for (const [k, b] of this.listItems) toggleClass(b, 'mod', this.app.maps.isModified(k));
    this.syncButtons();
  }

  private setMode(m: 'grid' | '3d'): void {
    this.mode = m;
    toggleClass(this.btn.grid, 'on', m === 'grid');
    toggleClass(this.btn.d3, 'on', m === '3d');
    toggleClass(this.grid.root, 'hidden', m !== 'grid');
    toggleClass(this.surface.root, 'hidden', m !== '3d');
    this.surface.setVisible(m === '3d');
    this.surface.setSelection(this.grid.mask);
  }

  private toggleAdditive(): void {
    this.grid.additive = !this.grid.additive;
    toggleClass(this.btn.add, 'on', this.grid.additive);
  }

  private toggleFollow(): void {
    this.follow = !this.follow;
    this.lastFollowIdx = -1;
    toggleClass(this.btn.follow, 'on', this.follow);
  }

  private toggleLearn(): void {
    const on = !(this.app.snap?.learnOn ?? false);
    this.app.send({ type: 'learn', on });
    this.toast(on ? 'Lernen an: fahr stationäre Punkte im Dyno-Hold mit Ladedruck an. Danach „Apply learn“.' : 'Lernen aus. Die gesammelten Daten bleiben bis „Apply learn“.');
  }

  private onSelection(): void {
    this.surface.setSelection(this.grid.mask);
    if (this.follow && this.grid.selectedCount > 0) {
      // manual selection ends follow mode
      this.follow = false;
      toggleClass(this.btn.follow, 'on', false);
    }
    this.syncButtons();
  }

  private syncButtons(): void {
    const sel = this.grid.selectedCount > 0;
    const maps = this.app.maps;
    for (const k of ['minus', 'plus', 'pct', 'eq', 'smooth']) this.btn[k].disabled = !sel || !!this.proposal;
    this.btn.interp.disabled = this.grid.selectedCount < 3 || !!this.proposal;
    this.btn.undo.disabled = !maps.canUndo;
    this.btn.redo.disabled = !maps.canRedo;
    const spec = this.spec;
    const s = this.app.snap;
    this.btn.quick.disabled = !spec.quickTune || this.qtPending !== null;
    this.btn.quick.title = spec.quickTune ? quickTuneTitle(spec) : spec.quickTuneNone ?? 'Kein Quick tune für diese Tabelle.';
    this.btn.fix.disabled = !spec.fixFromPull || !this.app.lastPull;
    this.btn.fix.title = !spec.fixFromPull
      ? 'Fix from pull gibt es für Drehmoment- und Rauchbegrenzer.'
      : this.app.lastPull ? 'Letzten Dyno-Pull auswerten: Menge runter, wo λ < 1,20 oder EGT > 780 °C' : 'Erst einen Pull im Dyno fahren (Modus „Pull“).';
    this.btn.apply.disabled = !spec.learn || this.qtPending !== null;
    const lt = this.app.def.fuel === 'petrol' ? 'Wastegate' : 'VTG';
    this.btn.apply.title = spec.learn ? `Gelernte ${lt}-Stellungen in die Tabelle übernehmen` : `Lernen gibt es nur für die ${lt}-Vorsteuerung.`;
    this.btn.learn.disabled = !spec.learn;
    this.btn.learn.title = spec.learn ? 'Learn map: Regler-Stellungen im stationären Betrieb sammeln' : `Lernen gibt es nur für die ${lt}-Vorsteuerung.`;
    toggleClass(this.btn.learn, 'on', !!s?.learnOn);
    toggleClass(this.root, 'previewing', !!this.proposal);
  }

  // ---------------------------------------------------------------- editing

  private op(op: Op, label: string): void {
    if (this.grid.selectedCount === 0) return;
    const id = this.spec.id;
    const vals = applyOp(this.app.maps.values(id), { cols: this.grid.cols, rows: this.grid.rows }, this.grid.mask, op);
    this.app.maps.setTable(id, vals, label);
  }

  private step(dir: number): void {
    this.op({ kind: 'add', value: dir * this.spec.step }, dir > 0 ? '+' : '−');
  }

  private firstSelected(): number {
    return this.grid.mask.indexOf(1);
  }

  private async askPct(): Promise<void> {
    const v = await this.keypad.open('Auswahl ändern um', '%', '');
    if (v !== null && v !== 0) this.op({ kind: 'pct', value: v }, `${v} %`);
  }

  private async askSet(): Promise<void> {
    const i = this.firstSelected();
    const cur = i >= 0 ? this.app.maps.values(this.spec.id)[i] : 0;
    const v = await this.keypad.open(`Wert setzen (${this.spec.min} … ${this.spec.max})`, this.spec.unit, String(cur));
    if (v === null) return;
    if (v < this.spec.min || v > this.spec.max) this.toast(`Begrenzt auf ${this.spec.min} … ${this.spec.max} ${this.spec.unit}.`);
    this.op({ kind: 'set', value: v }, '=');
  }

  private undo(): void {
    const id = this.app.maps.undo();
    if (id && id !== this.spec.id) this.selectTable(id);
  }

  private redo(): void {
    const id = this.app.maps.redo();
    if (id && id !== this.spec.id) this.selectTable(id);
  }

  /** jump from the data log: open a table and select the cell that was active at that moment */
  openAt(tableId: string, axes: Record<AxisKind, number>): void {
    if (!this.app.def.ecu.tables[tableId]) return;
    this.selectTable(tableId);
    if (this.follow) this.toggleFollow();
    const t = this.app.def.ecu.tables[tableId];
    const c = Math.round(axisPos(t.x, axes[this.spec.xAxis]));
    const r = t.y && this.spec.yAxis ? Math.round(axisPos(t.y, axes[this.spec.yAxis])) : 0;
    this.grid.selectIndex(r * t.x.length + c);
  }

  // ---------------------------------------------------------------- tools

  private axisValue(kind: AxisKind, s: SimSnapshot): number {
    switch (kind) {
      case 'rpm': return s.rpm;
      case 'pedal': return s.pedalEffective;
      case 'mg': return s.mg;
      case 'air': return s.airMg;
      case 'coolant': return s.coolantC;
      case 'map': return s.mapBarAbs;
      case 'iat': return s.iatC;
      case 'dmap': return 0;
      case 'boost': return s.boostTargetBar + s.ambientMbar / 1000;
    }
  }

  /** index of the grid node nearest to the current operating point */
  private nearestNode(s: SimSnapshot): number {
    const t = this.app.def.ecu.tables[this.spec.id];
    const c = Math.round(axisPos(t.x, this.axisValue(this.spec.xAxis, s)));
    const r = t.y && this.spec.yAxis ? Math.round(axisPos(t.y, this.axisValue(this.spec.yAxis, s))) : 0;
    return r * t.x.length + c;
  }

  private setCell(idx: number, value: number, label: string): void {
    const vals = [...this.app.maps.values(this.spec.id)];
    const old = vals[idx];
    vals[idx] = value;
    this.app.maps.setTable(this.spec.id, vals, label);
    this.grid.selectIndex(idx);
    const d = this.spec.decimals;
    const nv = this.app.maps.values(this.spec.id)[idx];
    this.toast(`Quick tune: Zelle ${old.toFixed(d)} → ${nv.toFixed(d)} ${this.spec.unit}`);
  }

  private quickTune(): void {
    const s = this.app.snap;
    const spec = this.spec;
    if (!spec.quickTune) return;
    if (!s || s.runState !== 'run') {
      this.toast('Quick tune braucht einen laufenden Motor.');
      return;
    }
    const t = this.app.def.ecu.tables[spec.id];
    const idx = this.nearestNode(s);
    const c = idx % t.x.length;
    const r = Math.floor(idx / t.x.length);
    switch (spec.quickTune) {
      case 'lambda': {
        if (spec.id === 'fuel.smoke' && t.y) {
          this.setCell(idx, t.y[r] / (AFR_STOICH_DIESEL * QT_LAMBDA_SMOKE), 'Quick tune');
        } else {
          if (s.airMg < 50) {
            this.toast('Zu wenig Luftmasse gemessen.');
            return;
          }
          this.setCell(idx, s.airMg / (AFR_STOICH_DIESEL * QT_LAMBDA_DEMAND), 'Quick tune');
        }
        return;
      }
      case 'vtg-actual': {
        const target = s.boostTargetBar + 1.01325;
        if (target < 1.1) {
          this.toast(s.petrol ? 'Hier regelt das Wastegate nicht (kein Ladedruck-Soll). Gib mehr Gas.' : 'Hier regelt der VTG-Regler nicht (kein Ladedruck-Soll). Gib mehr Last.');
          return;
        }
        // petrol: the boost sensor sits before the throttle
        if (Math.abs((s.petrol ? s.chargeBarAbs : s.mapBarAbs) - target) > 0.08) {
          this.toast('Ladedruck ist noch nicht eingeregelt – kurz stationär halten und nochmal.');
          return;
        }
        this.setCell(idx, (1 - s.vtgPos) * 100, 'Quick tune');
        return;
      }
      case 'duration-match': {
        if (!t.y) return;
        this.setCell(idx, durationForMg(this.app.def.injection, t.x[c], t.y[r]), 'Quick tune');
        return;
      }
      case 've-lambda': {
        // fuel ∝ VE: scale the cell so that the measured lambda (incl. closed-loop trim) meets the target
        if (s.lambda > 20 || s.limiter === 'overrun' || s.limiter === 'rev') {
          this.toast('Kein gültiges Lambda (Schub oder Begrenzer). Gib etwas Gas.');
          return;
        }
        const old = this.app.maps.values(spec.id)[idx];
        const corr = (s.lambda / s.lambdaTarget) * (1 + s.clTrimPct / 100);
        if (Math.abs(corr - 1) < 0.005) {
          this.grid.selectIndex(idx);
          this.toast('VE passt schon (Abweichung unter 0,5 %).');
          return;
        }
        this.setCell(idx, old * corr, 'Quick tune');
        return;
      }
      case 'ign-mbt':
      case 'soi-mbt': {
        this.qtPending = 'soi';
        this.app.send({ type: 'soiSearch' });
        this.syncButtons();
        return;
      }
    }
  }

  private onSoiResult(r: SoiSearchResult): void {
    this.qtPending = null;
    this.syncButtons();
    if (!r.ok) {
      this.toast(r.message);
      return;
    }
    const petrol = this.app.def.fuel === 'petrol';
    const tid = petrol ? 'ign.base' : 'timing.soi';
    const spec = this.app.maps.spec(tid);
    const t = this.app.def.ecu.tables[tid];
    const c = Math.round(axisPos(t.x, r.rpm));
    const row = t.y ? Math.round(axisPos(t.y, petrol ? r.map : r.mg)) : 0;
    const idx = row * t.x.length + c;
    if (this.spec.id !== tid) this.selectTable(tid);
    const old = this.app.maps.values(tid)[idx];
    if (r.offset === 0) {
      this.grid.selectIndex(idx);
      this.toast(`${r.message} – Zelle passt schon.`);
      return;
    }
    this.setCell(idx, old + r.offset, petrol ? 'Quick tune Zündung' : 'Quick tune SOI');
    this.toast(`${r.message} → Zelle ${old.toFixed(spec.decimals)} → ${(old + r.offset).toFixed(spec.decimals)} °v.OT`);
  }

  private fixPull(): void {
    const pull = this.app.lastPull;
    if (!pull || !this.spec.fixFromPull) return;
    const p = fixFromPull(this.spec, this.app.def, this.app.maps.values(this.spec.id), pull);
    if (!p.changed) {
      this.toast(p.message);
      return;
    }
    this.showProposal(p, 'Fix from pull');
  }

  private applyLearn(): void {
    if (!this.spec.learn) return;
    this.qtPending = 'learn';
    this.app.send({ type: 'learnGet' });
    this.syncButtons();
  }

  private onLearnData(d: { tableId: string; sum: number[]; weight: number[] }): void {
    this.qtPending = null;
    if (this.spec.id !== d.tableId) this.selectTable(d.tableId);
    const p = applyLearn(this.app.maps.values(d.tableId), d.sum, d.weight);
    this.grid.setLearnCoverage(d.weight);
    this.syncButtons();
    if (!p.changed) {
      this.toast(p.message);
      return;
    }
    this.showProposal(p, 'Apply learn');
  }

  private showProposal(p: Proposal, label: string): void {
    this.proposal = { tableId: this.spec.id, p, label };
    const spec = this.app.maps.spec(this.spec.id);
    const pv = p.values.map((v) => Math.min(spec.max, Math.max(spec.min, v)));
    this.grid.setPreview(pv);
    this.surface.setValues(pv);
    setText(this.previewText, `${label}: ${p.message} Vorschau orange umrandet.`);
    this.syncButtons();
  }

  private acceptProposal(): void {
    const pr = this.proposal;
    if (!pr) return;
    this.proposal = null;
    this.grid.setPreview(null);
    this.app.maps.setTable(pr.tableId, pr.p.values, pr.label);
    if (pr.label === 'Apply learn') {
      this.app.send({ type: 'learnReset' });
      this.grid.setLearnCoverage(null);
    }
    this.toast(`${pr.label} übernommen.`);
    this.syncButtons();
  }

  private discardProposal(): void {
    if (!this.proposal) return;
    this.proposal = null;
    this.grid.setPreview(null);
    this.surface.setValues(this.app.maps.values(this.spec.id));
    this.syncButtons();
  }

  private toast(text: string): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('on');
    this.toastUntil = performance.now() + 3800;
  }

  // ---------------------------------------------------------------- per frame

  update(s: SimSnapshot, now: number, visible: boolean): void {
    if (!visible) return;
    const notice = this.app.maps.notice;
    if (notice && notice.t > this.lastNotice) {
      this.lastNotice = notice.t;
      this.toast(notice.text);
    }
    if (this.toastUntil && now > this.toastUntil) {
      this.toastUntil = 0;
      this.toastEl.classList.remove('on');
    }
    // live cursor
    const spec = this.spec;
    const t = this.app.def.ecu.tables[spec.id];
    const show = spec.xAxis === 'coolant' ? s.keyOn : s.runState === 'run' || s.runState === 'crank';
    if (show) {
      const xv = this.axisValue(spec.xAxis, s);
      const yv = spec.yAxis ? this.axisValue(spec.yAxis, s) : 0;
      const col = axisPos(t.x, xv);
      const row = t.y ? axisPos(t.y, yv) : 0;
      this.grid.setCursor(col, row);
      this.surface.setCursor(col, row, this.live.lookup(xv, yv));
      if (this.follow && !this.proposal) {
        const idx = Math.round(row) * t.x.length + Math.round(col);
        if (idx !== this.lastFollowIdx) {
          this.lastFollowIdx = idx;
          this.grid.mask.fill(0);
          this.grid.mask[idx] = 1;
          this.grid.setMask(this.grid.mask);
          this.surface.setSelection(this.grid.mask);
          this.syncButtons();
        }
      }
    } else {
      this.grid.setCursor(null);
      this.surface.setCursor(null, 0, 0);
    }
    for (const tile of this.tiles) this.updateTile(tile.id, tile.v, s);
    if (s.qtProgress >= 0) {
      this.toastEl.textContent = `Quick tune ${s.petrol ? 'Zündung' : 'Spritzbeginn'}: misst ${Math.round(s.qtProgress * 100)} % – Hold und Gas halten`;
      this.toastEl.classList.add('on');
      this.toastUntil = now + 800;
    }
    if (s.learnOn !== this.btn.learn.classList.contains('on')) toggleClass(this.btn.learn, 'on', s.learnOn);
    if (this.mode === '3d') this.surface.render();
  }

  private updateTile(id: TileId, v: TileView, s: SimSnapshot): void {
    let val = '–';
    let unit = '';
    let sub = '';
    let state: '' | 'warn' | 'crit' = '';
    const run = s.runState === 'run' || s.runState === 'crank';
    switch (id) {
      case 'rpm':
        val = String(Math.round(s.rpm));
        sub = `LL-Soll ${Math.round(this.idleLive.lookup(s.coolantC))}`;
        break;
      case 'pedal':
        val = String(Math.round(s.pedalEffective));
        unit = '%';
        break;
      case 'mg':
        val = s.mg.toFixed(1);
        unit = 'mg';
        sub = `Ist ${s.mgActual.toFixed(1)} ${limiterText(s.limiter)}`;
        if (s.injectorLimit) state = 'crit';
        break;
      case 'lambda':
        if (s.petrol) {
          if (run && s.lambda < 20) {
            val = s.lambda.toFixed(2);
            const boosted = s.mapBarAbs > 1.1;
            state = boosted && s.lambda > 1.0 ? 'crit' : boosted && s.lambda > s.lambdaTarget + 0.06 ? 'warn' : '';
          }
          sub = run && s.lambda < 20 ? `Soll ${s.lambdaTarget.toFixed(2)}` : s.overrunCut ? 'Schub: kein Sprit' : '–';
        } else if (run && s.lambda < 20) {
          val = s.lambda.toFixed(2);
          sub = `Grenze ${s.lambdaMin < 20 ? s.lambdaMin.toFixed(2) : '–'}`;
          state = s.lambda < 1.05 ? 'crit' : s.lambda < 1.2 ? 'warn' : '';
        } else sub = 'kein Diesel';
        unit = 'λ';
        break;
      case 'boost':
        if (s.petrol) {
          // petrol: boost = charge pressure before the throttle (what the wastegate controls)
          val = (s.chargeBarAbs - s.ambientMbar / 1000).toFixed(2);
          unit = 'bar';
          sub = `${s.chargeBarAbs.toFixed(2)} / ${(s.boostTargetBar + 1.01325).toFixed(2)} abs`;
          state = s.boostProtect ? 'crit' : s.chargeBarAbs - 1.01325 > s.boostTargetBar + 0.2 ? 'warn' : '';
          break;
        }
        val = s.boostBar.toFixed(2);
        unit = 'bar';
        sub = `${s.mapBarAbs.toFixed(2)} / ${(s.boostTargetBar + 1.01325).toFixed(2)} abs`;
        state = s.boostProtect ? 'crit' : s.boostBar > s.boostTargetBar + 0.25 ? 'warn' : '';
        break;
      case 'soi':
        if (s.petrol) {
          // spark actually fired = map value − knock retard
          val = (s.soiBtdc - s.knockRetardMax).toFixed(1);
          unit = '°';
          sub = s.knockRetardMax > 0.05 ? `Map ${s.soiBtdc.toFixed(1)} · KR −${s.knockRetardMax.toFixed(1)}` : 'v.OT';
          state = s.knockRetardMax > 3 ? 'warn' : '';
          break;
        }
        val = s.soiBtdc.toFixed(1);
        unit = '°';
        sub = 'v.OT';
        break;
      case 'egt': {
        const w = this.app.def.warnings.egtC;
        val = String(Math.round(s.egtC));
        unit = '°C';
        state = s.egtProtect || s.egtC > w[1] ? 'crit' : s.egtC > w[0] ? 'warn' : '';
        sub = s.egtProtect ? 'Schutz aktiv' : '';
        break;
      }
      case 'vtg':
        val = String(Math.round((1 - s.vtgPos) * 100));
        unit = '% zu';
        sub = `Vorst. ${Math.round(s.vtgPilotPct)} %`;
        break;
      case 'egr':
        val = String(Math.round(s.egrPct));
        unit = '%';
        break;
      case 'air':
        val = String(Math.round(s.airMg));
        unit = 'mg';
        sub = 'pro Hub';
        break;
      case 'pmax':
        val = run ? String(Math.round(s.pMaxBar)) : '–';
        unit = 'bar';
        sub = `${s.combRateMax.toFixed(1)} bar/°`;
        {
          const w = this.app.def.warnings;
          if (s.petrol) {
            sub = s.knockLevel > 0.02 ? `Klopfen ${s.knockLevel.toFixed(2)}` : 'kein Klopfen';
            state = s.pMaxBar > w.pMaxBar[1] || s.knockLevel > 0.35 ? 'crit' : s.pMaxBar > w.pMaxBar[0] || s.knockLevel > 0.1 ? 'warn' : '';
          } else {
            state = s.pMaxBar > w.pMaxBar[1] || s.combRateMax > w.pRiseBarPerDeg[1] ? 'crit' : s.pMaxBar > w.pMaxBar[0] || s.combRateMax > w.pRiseBarPerDeg[0] ? 'warn' : '';
          }
        }
        break;
      case 'duration':
        val = s.injDurationDeg.toFixed(1);
        unit = '°KW';
        sub = `Ist ${s.mgActual.toFixed(1)} mg`;
        break;
      case 'coolant':
        val = String(Math.round(s.coolantC));
        unit = '°C';
        break;
      case 'rail':
        val = String(Math.round(s.injPressureBar));
        unit = 'bar';
        sub = `Soll ${Math.round(s.railTargetBar)}`;
        state = s.railTargetBar > 0 && s.injPressureBar < s.railTargetBar - 300 ? 'warn' : '';
        break;
      case 'charge':
        val = this.app.def.turbo2 ? String(Math.round(s.turbo2Rpm / 1000)) : String(Math.round(s.eBoostRpm / 1000));
        unit = 'k/min';
        sub = `Reg ${Math.round(s.registerPct)} % · E ${Math.round(s.eBoostPct)} %`;
        break;
      case 'map':
        val = s.mapBarAbs.toFixed(2);
        unit = 'bar';
        sub = s.petrol ? `Saugrohr abs · Lader ${s.chargeBarAbs.toFixed(2)}` : 'Saugrohr abs';
        break;
      case 'knock':
        val = s.knockRetardMax.toFixed(1);
        unit = '°';
        sub = `Signal ${s.knockSignal.toFixed(2)} / ${s.knockThreshold.toFixed(2)}`;
        state = s.knockLevel > 0.35 || s.knockRetardMax >= 12 ? 'crit' : s.knockRetardMax > 3 ? 'warn' : '';
        break;
      case 'duty':
        val = String(Math.round(s.injDutyPct));
        unit = '%';
        sub = run ? `${s.pulseMs.toFixed(2)} ms · ${Math.round(s.injPressureBar)} bar` : '–';
        state = s.injDutyPct > 98 ? 'crit' : s.injDutyPct > 90 ? 'warn' : '';
        break;
      case 'cltrim':
        val = (s.clTrimPct >= 0 ? '+' : '') + s.clTrimPct.toFixed(1);
        unit = '%';
        sub = s.clActive ? 'Regelung aktiv' : 'offen (Steuerung)';
        state = Math.abs(s.clTrimPct) > 15 ? 'warn' : '';
        break;
      case 'throttle':
        val = s.throttlePct.toFixed(1);
        unit = '%';
        sub = s.revCut ? 'Begrenzer' : s.overrunCut ? 'Schubabschaltung' : `Pedal ${Math.round(s.pedalEffective)} %`;
        break;
      case 'wg':
        val = String(Math.round((1 - s.vtgPos) * 100));
        unit = '% zu';
        sub = `Vorst. ${Math.round(s.wgDutyPct)} %${s.bovOpen > 0.3 ? ' · SUV offen' : ''}`;
        break;
      case 'pilot':
        val = s.pilotSepDeg.toFixed(1);
        unit = '°KW';
        sub = s.pilotSepDeg > 0.2 ? 'vor Main' : 'aus';
        break;
    }
    setText(v.val, val);
    setText(v.unit, unit);
    setText(v.sub, sub);
    toggleClass(v.root, 'warn', state === 'warn');
    toggleClass(v.root, 'crit', state === 'crit');
  }
}

function limiterText(l: string): string {
  switch (l) {
    case 'driver': return 'Fahrer';
    case 'idle': return 'LL';
    case 'torque': return 'DM-Begr';
    case 'smoke': return 'Rauch';
    case 'governor': return 'Abregl';
    case 'cranking': return 'Start';
    case 'protect': return 'Schutz';
    case 'rev': return 'Begrenzer';
    case 'overrun': return 'Schub';
    default: return 'aus';
  }
}

function quickTuneTitle(spec: TableSpec): string {
  switch (spec.quickTune) {
    case 'lambda': return spec.id === 'fuel.smoke'
      ? `Zelle am Betriebspunkt auf λ ${QT_LAMBDA_SMOKE.toFixed(2)} für ihre Luftmasse setzen`
      : `Zelle am Betriebspunkt auf λ ${QT_LAMBDA_DEMAND.toFixed(2)} bei der gemessenen Luftmasse setzen`;
    case 'vtg-actual': return 'Zelle am Betriebspunkt auf die Stellung setzen, die der Regler gerade wirklich braucht';
    case 'duration-match': return 'Zelle so abgleichen, dass Ist-Menge = Wunsch-Menge';
    case 'soi-mbt': return 'Im Dyno-Hold 6 Spritzbeginne durchmessen (ca. 8 s) und den besten erlaubten nehmen';
    case 've-lambda': return 'VE-Zelle am Betriebspunkt so korrigieren, dass das gemessene λ (inkl. Regelung) dem Soll entspricht';
    case 'ign-mbt': return 'Im Dyno-Hold 6 Zündwinkel durchmessen (ca. 8 s) und den besten ohne Klopfen nehmen';
    default: return '';
  }
}
