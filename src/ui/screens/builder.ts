import type { AppController } from '../../app/controller';
import { MAX_SLOTS, type GarageStore, type Slot } from '../../app/garage';
import { loadSetting, saveSetting } from '../../app/storage';
import { firingFor, suggestFiringOrder } from '../../data/engines/builder/firing';
import { gearboxRatingNm } from '../../data/engines/builder/generate';
import { TURBO_MAX_MM, TURBO_MIN_MM, turboPowerKw, valveTiming } from '../../data/engines/builder/model';
import {
  BUILD_SPEC_VERSION, LAYOUT_CYLINDERS, cranksFor, displacementL, isDieselSystem, tyreRadius,
  type BuildCal, type BuildSpec, type SlotBuild,
} from '../../data/engines/builder/spec';
import { GEARBOX_TEMPLATES, TEMPLATE_ENGINES, blankSpec, presetToSpec } from '../../data/engines/builder/templates';
import { analyze, canBuild, type Issue, type StepId } from '../../data/engines/builder/validate';
import type { InjectionSystem } from '../../data/engines/types';
import type { BuilderWorkerIn, BuilderWorkerOut } from '../../sim/builder-worker';
import BuilderWorker from '../../sim/builder-worker.ts?worker';
import { h, setText } from '../dom';

/**
 * BUILDER: build an engine from scratch in 8 steps. Every change re-runs the checks and the quick
 * estimate (no per-frame work). "Bauen" runs the test bench (Prüflauf) in its own worker, then the
 * engine goes into the garage as a slot.
 */

const STEPS: { id: StepId; label: string }[] = [
  { id: 'base', label: 'Grundmotor' },
  { id: 'head', label: 'Kopf' },
  { id: 'fuel', label: 'Einspritzung' },
  { id: 'charge', label: 'Aufladung' },
  { id: 'flow', label: 'Luft + Abgas' },
  { id: 'internals', label: 'Innereien' },
  { id: 'gearbox', label: 'Getriebe' },
  { id: 'build', label: 'Bauen' },
];

const PS_PER_KW = 1.35962;
const DRAFT_KEY = 'builderDraft';
const fmt = (v: number, d = 0): string => v.toFixed(d).replace('.', ',');
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));

interface Draft {
  spec: BuildSpec;
  editSlotId: string | null;
  cal: BuildCal | null;
}

interface SegOpt<T> {
  value: T;
  label: string;
  disabled?: boolean;
  title?: string;
}

const DIESEL_SYS: SegOpt<InjectionSystem>[] = [
  { value: 'pumpe-duese', label: 'Pumpe-Düse' },
  { value: 'distributor-pump', label: 'VP44' },
  { value: 'common-rail-solenoid', label: 'CR Magnet' },
  { value: 'common-rail-piezo', label: 'CR Piezo' },
];
const PETROL_SYS: SegOpt<InjectionSystem>[] = [
  { value: 'petrol-port', label: 'Saugrohr' },
  { value: 'petrol-direct', label: 'Direkt' },
];
const PRESSURE: Record<InjectionSystem, [number, number, number]> = {
  'pumpe-duese': [1500, 2200, 50],
  'distributor-pump': [1000, 1800, 50],
  'common-rail-solenoid': [1300, 2500, 50],
  'common-rail-piezo': [1600, 2700, 50],
  'petrol-port': [3, 6, 0.5],
  'petrol-direct': [100, 350, 10],
};

export class BuilderScreen {
  readonly root: HTMLElement;
  private readonly app: AppController;
  private readonly garage: GarageStore;
  private spec: BuildSpec;
  private editSlotId: string | null = null;
  private cal: BuildCal | null = null;
  private step: StepId = 'base';
  private readonly stepBtns = new Map<StepId, HTMLButtonElement>();
  private readonly body: HTMLElement;
  private readonly figs: HTMLElement;
  private readonly issuesEl: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly startSel: HTMLSelectElement;
  private readonly editInfo: HTMLElement;
  private readonly valueEls: (() => void)[] = [];
  private issues: Issue[] = [];
  private refreshTimer = 0;
  private saveTimer = 0;
  private worker: Worker | null = null;
  private progress = { frac: -1, text: '' };
  private msg = { text: '', err: false };
  private savedSlotId: string | null = null;
  private shown = false;
  private prevBtn!: HTMLButtonElement;
  private nextBtn!: HTMLButtonElement;

  constructor(app: AppController, garage: GarageStore) {
    this.app = app;
    this.garage = garage;
    this.spec = blankSpec('petrol');
    this.startSel = h('select.sel', { 'aria-label': 'Vorlage' },
      h('option', { value: '', text: 'Vorlage laden …' }),
      h('option', { value: 'blank-petrol', text: 'Leer: Benziner' }),
      h('option', { value: 'blank-diesel', text: 'Leer: Diesel' }),
      ...TEMPLATE_ENGINES.map((e) => h('option', { value: e.id, text: `Vorlage: ${e.displayName}` })),
    );
    this.startSel.addEventListener('change', () => {
      const v = this.startSel.value;
      this.startSel.value = '';
      if (!v) return;
      if (v === 'blank-petrol' || v === 'blank-diesel') this.load(blankSpec(v === 'blank-diesel' ? 'diesel' : 'petrol'), null);
      else {
        const e = TEMPLATE_ENGINES.find((x) => x.id === v);
        if (e) this.load(presetToSpec(e), null);
      }
    });
    this.editInfo = h('span.b-edit');
    const steps = h('div.b-steps');
    STEPS.forEach((s, i) => {
      const b = h('button.b-step', { 'data-step': s.id, onclick: () => this.go(s.id) }, h('i', { text: String(i + 1) }), h('span', { text: s.label }));
      this.stepBtns.set(s.id, b);
      steps.append(b);
    });
    this.body = h('div.b-body');
    this.figs = h('div.b-figs');
    this.canvas = h('canvas.b-curve', { width: 400, height: 150 });
    this.issuesEl = h('div.b-issues');
    this.root = h('div.screen.builder', {},
      h('div.b-left', {}, steps),
      h('div.b-mid', {},
        h('div.b-top', {}, this.startSel, this.editInfo),
        this.body,
        h('div.b-nav', {},
          this.prevBtn = h('button.btn', { text: '‹ Zurück', onclick: () => this.go(STEPS[Math.max(0, this.stepIndex() - 1)].id) }),
          h('span.head-spacer'),
          this.nextBtn = h('button.btn.primary', { text: 'Weiter ›', onclick: () => this.go(STEPS[Math.min(STEPS.length - 1, this.stepIndex() + 1)].id) }),
        ),
      ),
      h('div.b-side', {}, h('section.panel.b-sum', {}, this.figs, this.canvas), h('section.panel.b-iss', {}, this.issuesEl)),
    );
    app.onChange(() => {
      const on = app.screen === 'builder';
      if (on && !this.shown) this.renderStep();
      this.shown = on;
    });
    void this.restoreDraft();
  }

  // ---------------------------------------------------------------- state

  private async restoreDraft(): Promise<void> {
    const d = await loadSetting<Draft>(DRAFT_KEY);
    if (d && d.spec && d.spec.v === BUILD_SPEC_VERSION) {
      this.spec = d.spec;
      this.editSlotId = d.editSlotId && this.garage.get(d.editSlotId) ? d.editSlotId : null;
      this.cal = d.cal ?? null;
    }
    this.renderStep();
  }

  private persistDraft(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void saveSetting(DRAFT_KEY, { spec: this.spec, editSlotId: this.editSlotId, cal: this.cal } satisfies Draft), 400);
  }

  /** open a spec (from a template, a blank start or a garage slot) */
  load(spec: BuildSpec, editSlotId: string | null, cal: BuildCal | null = null): void {
    this.spec = structuredClone(spec);
    this.editSlotId = editSlotId;
    this.cal = cal ? structuredClone(cal) : null;
    this.savedSlotId = null;
    this.msg = { text: '', err: false };
    this.step = 'base';
    this.persistDraft();
    this.renderStep();
  }

  /** garage: "Im Builder öffnen" */
  openSlot(slot: Slot): void {
    if (slot.build) this.load(slot.build.spec, slot.id, slot.build.cal);
    else {
      const e = TEMPLATE_ENGINES.find((x) => x.id === slot.baseId);
      if (e) this.load({ ...presetToSpec(e), name: `${slot.name} Umbau` }, null);
    }
    this.app.setScreen('builder');
  }

  private stepIndex(): number {
    return STEPS.findIndex((s) => s.id === this.step);
  }

  private go(id: StepId): void {
    this.step = id;
    this.renderStep();
  }

  /** a value changed: the old test run no longer belongs to this spec */
  private changed(structural = false): void {
    this.cal = null;
    this.savedSlotId = null;
    this.persistDraft();
    if (structural) this.renderStep();
    else {
      for (const f of this.valueEls) f();
      this.scheduleRefresh();
    }
  }

  // ---------------------------------------------------------------- normalisation

  private normalizeFuel(): void {
    const s = this.spec;
    const diesel = s.fuel === 'diesel';
    if (diesel !== isDieselSystem(s.injection.system)) {
      s.injection = diesel ? { system: 'common-rail-solenoid', maxBar: 2000, size: Math.round(40 * displacementL(s) / s.cylinders / 0.5) + 35 } : { system: 'petrol-direct', maxBar: 200, size: 1700 };
      s.compressionRatio = diesel ? 16.5 : 10;
      s.revLimit = diesel ? 4800 : 6800;
      s.internals.crankshaft = diesel ? 'forged' : 'cast';
      s.head.intake = diesel ? { durationDeg: 218, liftMm: 8, centerDeg: 101 } : { durationDeg: 235, liftMm: 10, centerDeg: 107 };
      s.head.exhaust = diesel ? { durationDeg: 236, liftMm: 8, centerDeg: 110 } : { durationDeg: 244, liftMm: 9.5, centerDeg: 110 };
      if (diesel && s.charge.type === 'na') s.charge.type = 'turbo';
    }
    if (!diesel) {
      if (s.charge.type === 'register') s.charge.type = 'turbo';
      s.charge.eBooster = false;
    }
    if (s.charge.type === 'na') s.charge.eBooster = false;
  }

  private normalizeLayout(): void {
    const s = this.spec;
    const allowed = LAYOUT_CYLINDERS[s.layout];
    if (!allowed.includes(s.cylinders)) s.cylinders = s.layout === 'V' ? 6 : 4;
    const cranks = cranksFor(s.layout, s.cylinders);
    if (!cranks.some((c) => c.id === s.crank)) s.crank = cranks[0].id;
    if (s.layout === 'V' && !(s.bankAngle >= 45 && s.bankAngle <= 120)) s.bankAngle = 90;
    this.fixFiring(true);
  }

  /** suggest an even firing order (and for V engines the split-pin offset that makes it even) */
  private fixFiring(force: boolean): void {
    const s = this.spec;
    if (!force && firingFor(s).ok) return;
    if (s.layout === 'V' && force) {
      let best = s.splitPinDeg;
      let bestAbs = Infinity;
      for (let sp = -60; sp <= 60; sp++) {
        const order = suggestFiringOrder({ ...s, splitPinDeg: sp });
        if (!order) continue;
        const f = firingFor({ ...s, splitPinDeg: sp, firingOrder: order });
        if (f.ok && f.even && Math.abs(sp) < bestAbs) {
          bestAbs = Math.abs(sp);
          best = sp;
        }
      }
      s.splitPinDeg = bestAbs < Infinity ? best : 0;
    }
    s.firingOrder = suggestFiringOrder(s) ?? Array.from({ length: s.cylinders }, (_, i) => i + 1);
  }

  private applyGearboxTemplate(id: string): void {
    const t = GEARBOX_TEMPLATES.find((x) => x.id === id);
    if (!t) return;
    const d = t.drivetrain;
    this.spec.drivetrain = {
      gearbox: id,
      gears: [...d.gears],
      finalDrive: d.finalDrive,
      tyre: d.tyre,
      massKg: d.massKg,
      cwA: Math.round(d.cwA * 1000) / 1000,
      drive: d.drive ?? 'fwd',
      mount: d.mount ?? (d.drive === 'fwd' || !d.drive ? 'transverse' : 'longitudinal'),
    };
  }

  // ---------------------------------------------------------------- controls

  private row(label: string, ctrl: HTMLElement, out?: HTMLElement, help?: string): HTMLElement {
    return h('div.b-row', { title: help ?? '' }, h('span.b-lab', { text: label }), ctrl, out ?? h('span'));
  }

  private slider(label: string, get: () => number, set: (v: number) => void, min: number, max: number, step: number, unit: string, dec = 0, help?: string, structural = false): HTMLElement {
    const input = h('input', { type: 'range', min, max, step, 'aria-label': label });
    const out = h('span.b-val');
    const sync = () => {
      input.value = String(get());
      out.replaceChildren(h('span', { text: fmt(get(), dec) }), h('span.unit', { text: unit }));
    };
    input.addEventListener('input', () => {
      set(Number(input.value));
      out.replaceChildren(h('span', { text: fmt(get(), dec) }), h('span.unit', { text: unit }));
      this.changed(structural);
    });
    this.valueEls.push(sync);
    sync();
    return this.row(label, input, out, help);
  }

  private seg<T extends string | number | boolean>(label: string, opts: SegOpt<T>[], get: () => T, set: (v: T) => void, structural = true, help?: string): HTMLElement {
    const wrap = h('div.b-seg');
    const btns = opts.map((o) => {
      const b = h('button', { text: o.label, disabled: !!o.disabled, title: o.title ?? '', onclick: () => { set(o.value); this.changed(structural); } });
      wrap.append(b);
      return b;
    });
    const sync = () => btns.forEach((b, i) => b.classList.toggle('on', opts[i].value === get()));
    this.valueEls.push(sync);
    sync();
    return this.row(label, wrap, undefined, help);
  }

  private text(label: string, get: () => string, set: (v: string) => boolean, width = 150, help?: string): HTMLElement {
    const input = h('input.b-text', { value: get(), 'aria-label': label, style: `width:${width}px` });
    const commit = () => {
      if (input.value === get()) return;
      const ok = set(input.value);
      input.classList.toggle('bad', !ok);
      if (ok) this.changed(false);
    };
    input.addEventListener('change', commit);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') commit();
    });
    this.valueEls.push(() => {
      if (document.activeElement !== input) input.value = get();
    });
    return this.row(label, input, undefined, help);
  }

  private note(text: string, cls = ''): HTMLElement {
    return h(`p.b-note${cls ? '.' + cls : ''}` as 'p', { text });
  }

  // ---------------------------------------------------------------- steps

  private renderStep(): void {
    this.valueEls.length = 0;
    const s = this.spec;
    const diesel = s.fuel === 'diesel';
    const out: HTMLElement[] = [];
    setText(this.editInfo, this.editSlotId ? `Umbau von „${this.garage.get(this.editSlotId)?.name ?? ''}“` : s.fromPreset ? `Neu, Basis ${TEMPLATE_ENGINES.find((e) => e.id === s.fromPreset)?.displayName ?? ''}` : 'Neuer Motor');
    switch (this.step) {
      case 'base': {
        out.push(this.seg('Kraftstoff', [{ value: 'petrol', label: 'Benzin' }, { value: 'diesel', label: 'Diesel' }], () => s.fuel, (v) => { s.fuel = v as BuildSpec['fuel']; this.normalizeFuel(); }));
        out.push(this.seg('Bauform', [
          { value: 'inline', label: 'Reihe' },
          { value: 'V', label: 'V' },
          { value: 'boxer', label: 'Boxer', disabled: true, title: 'kommt in Phase 4c' },
          { value: 'vr', label: 'VR/W', disabled: true, title: 'kommt in Phase 4c' },
          { value: 'wankel', label: 'Wankel', disabled: true, title: 'kommt in Phase 4c' },
        ], () => s.layout as string, (v) => { s.layout = v as BuildSpec['layout']; this.normalizeLayout(); }, true, 'Boxer, VR, W, Einzylinder und Wankel kommen mit Phase 4c'));
        out.push(this.seg('Zylinder', LAYOUT_CYLINDERS[s.layout].map((n) => ({ value: n, label: String(n) })), () => s.cylinders, (v) => { s.cylinders = v; this.normalizeLayout(); }));
        if (s.layout === 'V') {
          out.push(this.slider('Bankwinkel', () => s.bankAngle, (v) => { s.bankAngle = v; }, 45, 120, 1, '°', 0, 'Winkel zwischen den Zylinderbänken'));
        }
        out.push(this.slider('Bohrung', () => s.boreMm, (v) => { s.boreMm = v; }, 60, 110, 0.5, 'mm', 1));
        out.push(this.slider('Hub', () => s.strokeMm, (v) => { s.strokeMm = v; }, 50, 115, 0.5, 'mm', 1));
        out.push(this.slider('Pleuellänge', () => s.conrodMm, (v) => { s.conrodMm = v; }, 100, 220, 1, 'mm', 0, 'Mitte Pleuelauge bis Mitte Lager'));
        out.push(this.slider('Verdichtung', () => s.compressionRatio, (v) => { s.compressionRatio = v; }, diesel ? 13 : 7, diesel ? 25 : 15, 0.1, ':1', 1));
        out.push(this.seg('Kurbelwelle', cranksFor(s.layout, s.cylinders).map((c) => ({ value: c.id, label: c.label, title: c.hint })), () => s.crank, (v) => { s.crank = v; this.fixFiring(true); }));
        if (s.layout === 'V') {
          out.push(this.slider('Hubzapfenversatz', () => s.splitPinDeg, (v) => { s.splitPinDeg = v; }, -60, 60, 1, '°', 0, 'Versatz der Hubzapfen einer Kröpfung: macht die Zündabstände gleichmäßig'));
        }
        const fo = this.text('Zündfolge', () => s.firingOrder.join('-'), (v) => {
          const order = v.split(/[^0-9]+/).filter(Boolean).map(Number);
          if (order.length !== s.cylinders) return false;
          s.firingOrder = order;
          return true;
        }, 150);
        fo.lastElementChild!.replaceWith(h('button.pill-btn', { text: 'Vorschlag', onclick: () => { this.fixFiring(true); this.changed(true); } }));
        out.push(fo);
        const iv = h('p.b-note');
        this.valueEls.push(() => {
          const f = firingFor(s);
          setText(iv, f.ok ? `Zündabstände: ${f.intervals.map((x) => fmt(x)).join(' / ')}°${f.even ? ' (gleichmäßig)' : ''}` : f.error ?? '');
        });
        out.push(iv);
        break;
      }
      case 'head': {
        out.push(this.seg('Ventile/Zyl.', [2, 3, 4, 5].map((n) => ({ value: n, label: `${n}V` })), () => s.head.valves, (v) => {
          s.head.valves = v as 2 | 3 | 4 | 5;
          const k = { 2: [0.44, 0.38], 3: [0.36, 0.42], 4: [0.4, 0.34], 5: [0.33, 0.35] }[s.head.valves]!;
          s.head.intakeValveMm = Math.round(s.boreMm * k[0] * 2) / 2;
          s.head.exhaustValveMm = Math.round(s.boreMm * k[1] * 2) / 2;
        }));
        out.push(this.slider('Einlass Ø', () => s.head.intakeValveMm, (v) => { s.head.intakeValveMm = v; }, 20, 50, 0.5, 'mm', 1));
        out.push(this.slider('Auslass Ø', () => s.head.exhaustValveMm, (v) => { s.head.exhaustValveMm = v; }, 18, 45, 0.5, 'mm', 1));
        out.push(h('div.b-sub', { text: 'Einlassnocke' }));
        out.push(this.slider('Öffnungsdauer', () => s.head.intake.durationDeg, (v) => { s.head.intake.durationDeg = v; }, 190, 300, 1, '°', 0, 'länger = mehr Leistung oben, weniger unten'));
        out.push(this.slider('Hub', () => s.head.intake.liftMm, (v) => { s.head.intake.liftMm = v; }, 5, 15, 0.1, 'mm', 1));
        out.push(this.slider('Spreizung', () => s.head.intake.centerDeg, (v) => { s.head.intake.centerDeg = v; }, 90, 125, 0.5, '° n.OT', 1, 'Mitte der Nocke nach OT: später = Einlass schließt später'));
        out.push(h('div.b-sub', { text: 'Auslassnocke' }));
        out.push(this.slider('Öffnungsdauer', () => s.head.exhaust.durationDeg, (v) => { s.head.exhaust.durationDeg = v; }, 190, 300, 1, '°'));
        out.push(this.slider('Hub', () => s.head.exhaust.liftMm, (v) => { s.head.exhaust.liftMm = v; }, 5, 15, 0.1, 'mm', 1));
        out.push(this.slider('Spreizung', () => s.head.exhaust.centerDeg, (v) => { s.head.exhaust.centerDeg = v; }, 90, 125, 0.5, '° v.OT', 1));
        const vt = h('p.b-note');
        this.valueEls.push(() => {
          const t = valveTiming(s);
          setText(vt, `Steuerzeiten: E öffnet ${fmt(360 - t.ivo)}° v.OT, schließt ${fmt(t.ivc - 540)}° n.UT · A öffnet ${fmt(540 - 360 - t.evo)}° v.UT, schließt ${fmt(t.evc - 360)}° n.OT · Überschneidung ${fmt(Math.max(0, t.evc - t.ivo))}°`);
        });
        out.push(vt);
        out.push(this.seg('Nockenversteller', [{ value: false, label: 'ohne' }, { value: true, label: 'VVT Einlass' }], () => s.head.vvt, (v) => { s.head.vvt = v; }, false));
        out.push(this.seg('Steuertrieb', [{ value: 'belt', label: 'Zahnriemen' }, { value: 'chain', label: 'Kette' }], () => s.head.drive, (v) => { s.head.drive = v as 'belt' | 'chain'; }, false));
        out.push(this.seg('Ausgleichswellen', [{ value: false, label: 'nein' }, { value: true, label: 'ja' }], () => s.head.balanceShafts, (v) => { s.head.balanceShafts = v; }, false, 'Laufruhe gegen etwas Reibung'));
        break;
      }
      case 'fuel': {
        out.push(this.seg('System', diesel ? DIESEL_SYS : PETROL_SYS, () => s.injection.system, (v) => {
          s.injection.system = v;
          const [a, b] = PRESSURE[v];
          s.injection.maxBar = clamp(s.injection.maxBar, a, b);
          if (!diesel) s.injection.size = v === 'petrol-port' ? 450 : 1700;
          if (!diesel) s.injection.maxBar = v === 'petrol-port' ? 4 : 200;
        }));
        const [pa, pb, ps] = PRESSURE[s.injection.system];
        out.push(this.slider(diesel ? 'Max. Druck' : 'Kraftstoffdruck', () => s.injection.maxBar, (v) => { s.injection.maxBar = v; }, pa, pb, ps, 'bar', ps < 1 ? 1 : 0, diesel ? 'mehr Druck = feinere Zerstäubung, härteres Nageln' : undefined));
        if (diesel) out.push(this.slider('Max. Menge', () => s.injection.size, (v) => { s.injection.size = v; }, 30, 160, 1, 'mg/Hub', 0, 'Was Düsen/Pumpe pro Hub maximal liefern können'));
        else out.push(this.slider('Einspritzventil', () => s.injection.size, (v) => { s.injection.size = v; }, s.injection.system === 'petrol-port' ? 150 : 600, s.injection.system === 'petrol-port' ? 1600 : 4000, 10, 'ccm/min'));
        out.push(this.note(diesel
          ? 'Pumpe-Düse: hart und laut, viel Druck. VP44: weicher, keine Voreinspritzung. Common Rail: Druck unabhängig von der Drehzahl, Piezo schaltet am schnellsten.'
          : 'Saugrohr: Sprit vor dem Ventil, kühlt weniger. Direkteinspritzung: Sprit im Brennraum, kühlt die Ladung, verträgt mehr Ladedruck. Kraftstoff ist immer Super Plus (ROZ in den Settings).'));
        out.push(this.note('E85, Methanol und Vergaser kommen später (Teil B.2 / Phase 4c).', 'dim'));
        break;
      }
      case 'charge': {
        out.push(this.seg('Aufladung', [
          { value: 'na', label: 'Sauger' },
          { value: 'turbo', label: diesel ? 'VTG-Turbo' : 'Turbo' },
          { value: 'register', label: 'Register-Biturbo', disabled: !diesel, title: diesel ? '' : 'beim Benziner noch nicht (Steuerung fehlt)' },
        ], () => s.charge.type, (v) => { s.charge.type = v as BuildSpec['charge']['type']; this.normalizeFuel(); }));
        if (s.charge.type !== 'na') {
          const kw = h('p.b-note');
          out.push(this.slider('Verdichterrad', () => s.charge.compressorMm, (v) => { s.charge.compressorMm = v; }, TURBO_MIN_MM, TURBO_MAX_MM, 2, 'mm', 0, 'Größerer Lader: mehr Luft oben raus, aber später da'));
          if (s.charge.type === 'register') out.push(this.slider('2. Lader', () => s.charge.compressor2Mm, (v) => { s.charge.compressor2Mm = v; }, TURBO_MIN_MM, TURBO_MAX_MM, 2, 'mm'));
          this.valueEls.push(() => setText(kw, `Lader reicht für ca. ${fmt(turboPowerKw(s.charge.compressorMm) * (s.charge.type === 'register' ? 1 + (s.charge.compressor2Mm / s.charge.compressorMm) ** 2 : 1) * PS_PER_KW)} PS.`));
          out.push(kw);
          out.push(this.seg('Turbine', [{ value: 'S', label: 'klein' }, { value: 'M', label: 'mittel' }, { value: 'L', label: 'groß' }], () => s.charge.turbine, (v) => { s.charge.turbine = v as 'S' | 'M' | 'L'; }, false, 'Turbinengehäuse (A/R): klein spricht früh an, groß hat oben weniger Gegendruck'));
          out.push(this.slider('Ladedruck', () => s.charge.boostBar, (v) => { s.charge.boostBar = v; }, 0.2, diesel ? 2.5 : 2.0, 0.05, 'bar', 2, 'Ziel bei Volllast (Überdruck)'));
          out.push(this.seg('Ladeluftkühler', [{ value: 'none', label: 'ohne' }, { value: 'small', label: 'klein' }, { value: 'large', label: 'groß' }], () => s.charge.intercooler, (v) => { s.charge.intercooler = v as BuildSpec['charge']['intercooler']; }, false));
          out.push(this.seg('E-Verdichter', [{ value: false, label: 'nein' }, { value: true, label: 'ja (48 V)', disabled: !diesel, title: diesel ? '' : 'beim Benziner noch nicht' }], () => s.charge.eBooster, (v) => { s.charge.eBooster = v; }, false, 'Elektrisch angetriebener Verdichter gegen das Turboloch'));
        } else {
          out.push(this.note('Ohne Lader: Der Motor atmet nur, was der Luftdruck reinschiebt. Klingt freier, dreht williger, braucht Hubraum oder Drehzahl für Leistung.'));
        }
        out.push(this.note('Kompressor (Roots/Schraube/Radial) und Twin-Scroll kommen in Teil B.2.', 'dim'));
        break;
      }
      case 'flow': {
        out.push(this.slider('Saugrohrlänge', () => s.intake.runnerMm, (v) => { s.intake.runnerMm = v; }, 150, 800, 10, 'mm', 0, 'lang = Resonanz bei niedriger Drehzahl, kurz = oben raus'));
        const tune = h('p.b-note');
        this.valueEls.push(() => setText(tune, `Resonanz-Buckel bei ca. ${Math.round(1.75e6 / Math.max(120, s.intake.runnerMm) / 100) * 100} rpm.`));
        out.push(tune);
        if (!diesel) out.push(this.slider('Drosselklappe', () => s.intake.throttleMm, (v) => { s.intake.throttleMm = v; }, 40, 100, 1, 'mm'));
        out.push(this.slider('Krümmerlänge', () => s.exhaust.runnerMm, (v) => { s.exhaust.runnerMm = v; }, 150, 800, 10, 'mm', 0, 'bestimmt auch den Klang'));
        out.push(this.slider('Rohr Ø', () => s.exhaust.pipeMm, (v) => { s.exhaust.pipeMm = v; }, 40, 102, 1, 'mm'));
        out.push(this.seg('Schalldämpfer', [{ value: 'small', label: 'klein (laut)' }, { value: 'medium', label: 'mittel' }, { value: 'large', label: 'groß (leise)' }], () => s.exhaust.muffler, (v) => { s.exhaust.muffler = v as BuildSpec['exhaust']['muffler']; }, false));
        out.push(this.note('Ungleich lange Krümmer, Einzeldrosseln, Plenum, Kat/DPF und Schalldämpfer-Typen kommen in Teil B.2.', 'dim'));
        break;
      }
      case 'internals': {
        out.push(this.seg('Kolben', [{ value: 'cast', label: 'Guss' }, { value: 'forged', label: 'geschmiedet' }], () => s.internals.pistons, (v) => { s.internals.pistons = v as 'cast' | 'forged'; }, false, 'Geschmiedet: verträgt mehr Hitze und Klopfen'));
        out.push(this.seg('Pleuel', [{ value: 'stock', label: 'Serie' }, { value: 'reinforced', label: 'verstärkt' }, { value: 'forged', label: 'H-Schaft' }], () => s.internals.rods, (v) => { s.internals.rods = v as BuildSpec['internals']['rods']; }, false));
        out.push(this.seg('Kopfdichtung', [{ value: 'stock', label: 'Serie' }, { value: 'mls', label: 'Metall verstärkt' }], () => s.internals.gasket, (v) => { s.internals.gasket = v as 'stock' | 'mls'; }, false));
        out.push(this.seg('Kurbelwelle', [{ value: 'cast', label: 'Guss' }, { value: 'forged', label: 'geschmiedet' }], () => s.internals.crankshaft, (v) => { s.internals.crankshaft = v as 'cast' | 'forged'; }, false, 'Geschmiedet hält mehr Drehzahl aus'));
        out.push(this.seg('Ventilfedern', [{ value: 'stock', label: 'Serie' }, { value: 'stiff', label: 'straff' }], () => s.internals.springs, (v) => { s.internals.springs = v as 'stock' | 'stiff'; }, false));
        out.push(this.slider(diesel ? 'Abregeln bei' : 'Begrenzer', () => s.revLimit, (v) => { s.revLimit = v; }, diesel ? 3500 : 4500, diesel ? 6000 : 9000, 50, 'rpm'));
        out.push(this.slider('Leerlauf', () => s.idleRpm, (v) => { s.idleRpm = v; }, 600, 1100, 10, 'rpm'));
        const lim = h('div.b-lims');
        this.valueEls.push(() => {
          const st = analyze(s).figures.strength;
          lim.replaceChildren(
            h('div', {}, h('span.label', { text: 'Pleuel halten' }), h('b', { text: `${st.rodFatigueBar} bar · ${st.rodMaxRpm} rpm` })),
            h('div', {}, h('span.label', { text: 'Kopfdichtung' }), h('b', { text: `${st.gasketBar} bar · ${fmt(st.gasketBoostAbs, 1)} bar abs` })),
            h('div', {}, h('span.label', { text: 'Ventile flattern ab' }), h('b', { text: `${st.valveFloatRpm} rpm` })),
            h('div', {}, h('span.label', { text: 'Kolben schmelzen ab' }), h('b', { text: `${st.pistonOnsetC} °C Boden` })),
          );
        });
        out.push(lim);
        break;
      }
      case 'gearbox': {
        const sel = h('select.sel', { 'aria-label': 'Getriebe-Vorlage' }, ...GEARBOX_TEMPLATES.map((t) => h('option', { value: t.id, text: `${t.label} · ${gearboxRatingNm({ drivetrain: { ...s.drivetrain, gearbox: t.id } })} Nm` })));
        sel.value = s.drivetrain.gearbox;
        sel.addEventListener('change', () => { this.applyGearboxTemplate(sel.value); this.changed(true); });
        out.push(this.row('Vorlage', sel));
        out.push(this.text('Übersetzungen', () => s.drivetrain.gears.map((g) => fmt(g, 3)).join(' / '), (v) => {
          const g = v.split('/').map((x) => Number(x.trim().replace(',', '.'))).filter((x) => Number.isFinite(x) && x > 0);
          if (g.length < 4 || g.length > 8) return false;
          s.drivetrain.gears = g;
          return true;
        }, 230, 'Gänge 1 … n, mit / getrennt'));
        out.push(this.slider('Achse', () => s.drivetrain.finalDrive, (v) => { s.drivetrain.finalDrive = v; }, 2.5, 5.0, 0.01, ':1', 2));
        out.push(this.text('Reifen', () => s.drivetrain.tyre, (v) => {
          if (tyreRadius(v) === null) return false;
          s.drivetrain.tyre = v.trim().toUpperCase().replace(/\s*R\s*/, ' R');
          return true;
        }, 110));
        out.push(this.slider('Masse', () => s.drivetrain.massKg, (v) => { s.drivetrain.massKg = v; }, 700, 2700, 5, 'kg', 0, 'Leergewicht + Fahrer'));
        out.push(this.slider('cw · A', () => s.drivetrain.cwA, (v) => { s.drivetrain.cwA = v; }, 0.45, 1.3, 0.005, 'm²', 3));
        out.push(this.seg('Antrieb', [{ value: 'fwd', label: 'Front' }, { value: 'awd', label: 'Allrad' }, { value: 'rwd', label: 'Heck' }], () => s.drivetrain.drive, (v) => {
          s.drivetrain.drive = v as BuildSpec['drivetrain']['drive'];
          if (v === 'fwd') s.drivetrain.mount = 'transverse';
          if (v === 'rwd') s.drivetrain.mount = 'longitudinal';
        }));
        out.push(this.seg('Einbau', [
          { value: 'transverse', label: 'quer', disabled: s.drivetrain.drive === 'rwd' },
          { value: 'longitudinal', label: 'längs', disabled: s.drivetrain.drive === 'fwd' },
        ], () => s.drivetrain.mount, (v) => { s.drivetrain.mount = v as 'transverse' | 'longitudinal'; }, false));
        const nm = h('p.b-note');
        this.valueEls.push(() => setText(nm, `Getriebe-Nennmoment ${gearboxRatingNm(s)} Nm: Das Serien-Steuergerät begrenzt das Drehmoment darauf, mehr lässt die Kupplung rutschen.`));
        out.push(nm);
        break;
      }
      case 'build':
        out.push(...this.buildStep());
        break;
    }
    this.body.replaceChildren(...out);
    this.body.scrollTop = 0;
    for (const [id, b] of this.stepBtns) b.classList.toggle('on', id === this.step);
    this.prevBtn.disabled = this.stepIndex() === 0;
    this.nextBtn.disabled = this.stepIndex() === STEPS.length - 1;
    for (const f of this.valueEls) f();
    this.refresh();
  }

  private buildStep(): HTMLElement[] {
    const s = this.spec;
    const out: HTMLElement[] = [];
    const nameIn = this.text('Name', () => s.name, (v) => {
      const t = v.trim().slice(0, 32);
      if (!t) return false;
      s.name = t;
      return true;
    }, 180);
    out.push(nameIn);
    const reds = this.issues.filter((i) => i.level === 'red');
    const running = this.progress.frac >= 0;
    if (reds.length) out.push(this.note(`Noch ${reds.length} rote${reds.length === 1 ? 'r Punkt' : ' Punkte'}: So lässt sich der Motor nicht bauen (rechts erklärt).`, 'err'));
    out.push(h('div.b-actions', {},
      h('button.btn.primary', { text: running ? 'Prüflauf läuft …' : this.cal ? 'Prüflauf wiederholen' : 'Bauen + Prüflauf', disabled: running || !canBuild(this.issues), onclick: () => this.runBench() }),
    ));
    if (running) {
      out.push(h('div.b-prog', {}, h('div.b-prog-fill', { style: `width:${Math.round(this.progress.frac * 100)}%` })), this.note(this.progress.text));
    } else {
      out.push(this.note('Der Prüflauf fährt den Motor warm auf dem Motorprüfstand (in der Simulation, im Schnelldurchlauf) bei jeder Drehzahl unter Volllast. Wo eine Grenze überschritten wird, wird die Grund-Map vorsichtiger. Ergebnis: sicher, aber nicht optimal – Tunen ist deine Aufgabe.', 'dim'));
    }
    if (this.cal) {
      const c = this.cal;
      out.push(h('div.b-result', {},
        h('div', {}, h('span.label', { text: 'Gemessen' }), h('b.val', { text: `${Math.round(c.rated.powerKw * PS_PER_KW)} PS` }), h('span.unit', { text: `@ ${c.rated.powerRpm} rpm` })),
        h('div', {}, h('span.label', { text: 'Drehmoment' }), h('b.val', { text: `${c.rated.torqueNm} Nm` }), h('span.unit', { text: `@ ${c.rated.torqueRpm} rpm` })),
      ));
      if (c.notes.length) out.push(h('ul.b-notes', {}, ...c.notes.map((t) => h('li', { text: t }))));
      else out.push(this.note('Der Prüflauf musste nichts zurücknehmen.'));
      const edit = this.editSlotId ? this.garage.get(this.editSlotId) : null;
      const full = this.garage.slots.length >= MAX_SLOTS;
      out.push(h('div.b-actions', {},
        h('button.btn.primary', { text: 'Als neuen Slot speichern', disabled: full || !!this.savedSlotId, onclick: () => void this.save(false) }),
        edit ? h('button.btn.danger', { text: `„${edit.name}“ überschreiben`, disabled: !!this.savedSlotId, title: 'Neue Maps, Teile neu, Stunden und km bleiben', onclick: () => void this.save(true) }) : null,
        this.savedSlotId ? h('button.btn.primary', { text: 'Jetzt laden', onclick: () => void this.loadSaved() }) : null,
      ));
      if (edit) out.push(this.note('Überschreiben: Die Maps werden aus der neuen Serien-Map erzeugt (deine Änderungen sind weg), alle Teile sind neu, Betriebsstunden und km bleiben.', 'dim'));
    }
    if (this.msg.text) out.push(this.note(this.msg.text, this.msg.err ? 'err' : 'ok'));
    return out;
  }

  // ---------------------------------------------------------------- test run + saving

  private runBench(): void {
    if (this.progress.frac >= 0) return;
    this.worker?.terminate();
    const w = new BuilderWorker();
    this.worker = w;
    this.progress = { frac: 0, text: 'Motor wird gebaut …' };
    this.msg = { text: '', err: false };
    const spec = structuredClone(this.spec);
    w.onmessage = (ev: MessageEvent<BuilderWorkerOut>) => {
      const d = ev.data;
      if (d.type === 'progress') {
        this.progress = { frac: d.frac, text: d.text };
        if (this.step === 'build') {
          const fill = this.body.querySelector<HTMLElement>('.b-prog-fill');
          if (fill) fill.style.width = `${Math.round(d.frac * 100)}%`;
          const note = fill?.parentElement?.nextElementSibling;
          if (note) setText(note, d.text);
        }
        return;
      }
      w.terminate();
      this.worker = null;
      this.progress = { frac: -1, text: '' };
      if (d.type === 'done') {
        // only valid if nothing changed meanwhile
        if (JSON.stringify(spec) === JSON.stringify(this.spec)) {
          this.cal = d.cal;
          this.persistDraft();
        }
      } else this.msg = { text: `Prüflauf fehlgeschlagen: ${d.message}`, err: true };
      if (this.step === 'build') this.renderStep();
      else this.refresh();
    };
    w.onerror = () => {
      w.terminate();
      this.worker = null;
      this.progress = { frac: -1, text: '' };
      this.msg = { text: 'Prüflauf abgebrochen (Fehler im Worker).', err: true };
      this.renderStep();
    };
    w.postMessage({ type: 'run', spec } satisfies BuilderWorkerIn);
    this.renderStep();
  }

  private async save(overwrite: boolean): Promise<void> {
    if (!this.cal) return;
    const build: SlotBuild = { spec: structuredClone(this.spec), cal: structuredClone(this.cal) };
    try {
      if (overwrite && this.editSlotId) {
        if (this.editSlotId === this.app.def.id) await this.app.persistNow();
        await this.garage.rebuild(this.editSlotId, build);
        if (this.editSlotId === this.app.def.id) {
          // the loaded engine changed: reload with the new data (no saving of the old state on top)
          await this.garage.markLoaded(this.editSlotId);
          await this.app.audio.close();
          location.reload();
          return;
        }
        this.savedSlotId = this.editSlotId;
        this.msg = { text: 'Slot überschrieben.', err: false };
      } else {
        const slot = await this.garage.createBuilt(build, this.spec.name);
        this.savedSlotId = slot.id;
        this.editSlotId = slot.id;
        this.msg = { text: `„${slot.name}“ steht in der Garage (Slot ${this.garage.slots.indexOf(slot) + 1}).`, err: false };
      }
      this.persistDraft();
    } catch (e) {
      this.msg = { text: (e as Error).message, err: true };
    }
    this.renderStep();
  }

  private async loadSaved(): Promise<void> {
    if (!this.savedSlotId) return;
    await this.app.persistNow();
    await this.garage.markLoaded(this.savedSlotId);
    await this.app.audio.close();
    location.reload();
  }

  // ---------------------------------------------------------------- figures, curve, issues

  private scheduleRefresh(): void {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = window.setTimeout(() => this.refresh(), 60);
  }

  private refresh(): void {
    const { issues, figures: f } = analyze(this.spec, this.cal);
    this.issues = issues;
    const kv = (k: string, v: string, cls = '') => h('div.b-kv', {}, h('span.label', { text: k }), h(`b.val${cls ? '.' + cls : ''}` as 'b', { text: v }));
    const measured = !!this.cal;
    this.figs.replaceChildren(
      kv('Hubraum', `${fmt(f.displacementL, 2)} l`),
      kv('pro Zylinder', `${fmt(f.ccPerCyl)} cm³`),
      kv(measured ? 'Leistung (Prüflauf)' : 'Leistung (Schätzung)', `${measured ? '' : '~'}${f.powerPs} PS`, measured ? 'ok' : ''),
      kv(measured ? 'Drehmoment' : 'Drehmoment (Sch.)', `${measured ? '' : '~'}${f.torqueNm} Nm`, measured ? 'ok' : ''),
      kv('Zündabstand', f.firing.ok ? (f.firing.even ? `${fmt(f.firing.intervals[0])}° gleich` : 'ungleich') : '–', f.firing.ok ? '' : 'crit'),
      kv('Kolben-v max', `${fmt(f.pistonSpeedAtLimit, 1)} m/s`),
      kv('Spitzendruck ~', `${f.pMaxEstBar} bar`, f.pMaxEstBar > Math.min(f.strength.rodFatigueBar, f.strength.gasketBar) ? 'warn' : ''),
      kv('Getriebe', `${f.gearboxNm} Nm`),
    );
    this.drawCurve(f.curve, measured);
    // issues: current step first
    const order = (i: Issue) => (i.step === this.step ? 0 : 1) * 10 + (i.level === 'red' ? 0 : i.level === 'yellow' ? 1 : 2);
    const list = [...issues].sort((a, b) => order(a) - order(b));
    const stepLabel = (id: StepId) => STEPS.find((s) => s.id === id)!.label;
    this.issuesEl.replaceChildren(
      ...(list.length
        ? list.map((i) => h(`div.b-issue.${i.level}` as 'div', { onclick: () => { if (i.step !== this.step) this.go(i.step); } }, h('span.b-issue-step', { text: stepLabel(i.step) }), i.text))
        : [h('div.b-issue.info', { text: 'Alles im grünen Bereich.' })]),
    );
    for (const [id, b] of this.stepBtns) {
      b.classList.toggle('red', issues.some((i) => i.step === id && i.level === 'red'));
      b.classList.toggle('yellow', !issues.some((i) => i.step === id && i.level === 'red') && issues.some((i) => i.step === id && i.level === 'yellow'));
    }
  }

  private drawCurve(c: { rpm: number[]; nm: number[] }, measured: boolean): void {
    const cv = this.canvas;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const W = cv.width;
    const H = cv.height;
    ctx.clearRect(0, 0, W, H);
    if (c.rpm.length < 2) return;
    const ps = c.nm.map((n, i) => (n * c.rpm[i] * Math.PI) / 30 / 1000 * PS_PER_KW);
    const rMax = Math.max(...c.rpm, this.spec.revLimit);
    const nmMax = Math.max(50, ...c.nm) * 1.15;
    const psMax = Math.max(50, ...ps) * 1.15;
    const L = 30;
    const R = W - 30;
    const T = 10;
    const B = H - 22;
    const x = (r: number) => L + ((R - L) * r) / rMax;
    ctx.strokeStyle = '#1b212a';
    ctx.lineWidth = 1;
    ctx.font = '16px JetBrains Mono, monospace';
    ctx.fillStyle = '#7d8794';
    for (let r = 1000; r <= rMax; r += 1000) {
      ctx.beginPath();
      ctx.moveTo(x(r), T);
      ctx.lineTo(x(r), B);
      ctx.stroke();
      if (r % 2000 === 0) ctx.fillText(String(r / 1000) + 'k', x(r) - 8, H - 4);
    }
    const line = (vals: number[], max: number, color: string) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      ctx.setLineDash(measured ? [] : [8, 6]);
      ctx.beginPath();
      vals.forEach((v, i) => {
        const px = x(c.rpm[i]);
        const py = B - ((B - T) * v) / max;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.setLineDash([]);
    };
    line(c.nm, nmMax, '#ff7a4f');
    line(ps, psMax, '#4d96d4');
    ctx.fillStyle = '#ff7a4f';
    ctx.fillText('Nm', 2, T + 12);
    ctx.fillStyle = '#4d96d4';
    ctx.fillText('PS', R + 4, T + 12);
  }
}
