import type { AppController, ScreenId } from '../app/controller';
import type { SimSnapshot } from '../sim/engine-sim';
import { h, setText, svg, toggleClass } from './dom';
import { BRAND_MARK, ICONS } from './icons';
import { MapMenu } from './map-menu';

interface NavDef {
  id: ScreenId;
  label: string;
  icon: string;
  /** phase in which the screen arrives; undefined = available now */
  phase?: number;
}

const NAV: NavDef[] = [
  { id: 'garage', label: 'Garage', icon: ICONS.garage, phase: 4 },
  { id: 'tune', label: 'Tune', icon: ICONS.tune },
  { id: 'dyno', label: 'Dyno', icon: ICONS.dyno },
  { id: 'logs', label: 'Logs', icon: ICONS.logs, phase: 3 },
  { id: 'sound', label: 'Sound Lab', icon: ICONS.sound, phase: 5 },
  { id: 'builder', label: 'Builder', icon: ICONS.builder, phase: 4 },
  { id: 'learn', label: 'Learn', icon: ICONS.learn, phase: 6 },
  { id: 'career', label: 'Career', icon: ICONS.career, phase: 6 },
  { id: 'settings', label: 'Settings', icon: ICONS.settings },
];

/** Warning light definitions. `na` = not simulated yet (shown dashed, never lit). */
const LIGHTS = [
  { id: 'KNOCK', na: '', title: 'Nageln zu hart: Spitzendruck > 185 bar oder Druckanstieg > 12 bar/°KW' },
  { id: 'LEAN', na: 'Ein Diesel läuft immer mager – die Lampe gibt es nur bei Benzinern', title: '' },
  { id: 'FUEL', na: '', title: 'Rauch (λ < 1,05) oder Pumpe-Düse-Element am Anschlag' },
  { id: 'BOOST', na: '', title: 'Überladen oder Ladedruck-Begrenzung greift' },
  { id: 'HOT', na: '', title: 'Abgas > 820 °C / Kühlmittel > 105 °C oder EGT-Schutz aktiv' },
  { id: 'LIMIT', na: '', title: 'Abregler oder eine Schutzfunktion nimmt Menge weg' },
] as const;

const RUN_TEXT: Record<SimSnapshot['runState'], string> = {
  off: 'OFF', glow: 'GLOW', ready: 'READY', crank: 'CRANK', run: 'RUN',
};

/** Left navigation, header and right control panel. */
export class Shell {
  readonly root: HTMLElement;
  readonly main: HTMLElement;
  private readonly app: AppController;
  private readonly navButtons = new Map<ScreenId, HTMLButtonElement>();
  private readonly lights = new Map<string, HTMLElement>();
  private readonly runEl: HTMLElement;
  private readonly xrayBtn: HTMLButtonElement;
  private readonly keyBtn: HTMLButtonElement;
  private readonly startBtn: HTMLButtonElement;
  private readonly thr: HTMLElement;
  private readonly thrFill: HTMLElement;
  private readonly thrHandle: HTMLElement;
  private readonly thrVal: HTMLElement;
  private readonly modeBtns = new Map<string, HTMLButtonElement>();
  private readonly plus: HTMLButtonElement;
  private readonly minus: HTMLButtonElement;
  private readonly targetVal: HTMLElement;
  private readonly targetUnit: HTMLElement;
  private overboostTime = 0;
  private knockTime = 0;
  private smokeTime = 0;
  readonly mapMenu: MapMenu;
  private lastT = 0;

  constructor(app: AppController) {
    this.app = app;
    // --- nav ---
    const nav = h('nav.nav', {},
      h('div.brand', {}, svg(BRAND_MARK), h('div.brand-name', { html: 'ENGINE<br>LAB' })));
    for (const n of NAV) {
      const b = h('button.nav-item', {
        title: n.phase ? `${n.label} kommt in Phase ${n.phase}` : n.label,
        disabled: n.phase !== undefined,
        'data-screen': n.id,
        onclick: () => app.setScreen(n.id),
      }, svg(n.icon), h('span', { text: n.label }), n.phase ? h('span.phase', { text: `P${n.phase}` }) : null);
      this.navButtons.set(n.id, b);
      nav.append(b);
    }

    // --- header ---
    const lights = h('div.lights');
    for (const l of LIGHTS) {
      const e = h('span.light', { text: l.id, title: l.na || l.title });
      if (l.na) e.classList.add('na');
      this.lights.set(l.id, e);
      lights.append(e);
    }
    this.runEl = h('span.run', { text: 'OFF' });
    this.xrayBtn = h('button.pill-btn', { text: 'X-ray', onclick: () => app.toggleXray(), title: 'Motor durchsichtig: Kolben, Kurbelwelle, Ventile' });
    const viewBtn = h('button.pill-btn', { text: 'View', onclick: () => app.nextView(), title: 'Kameraposition wechseln' });
    this.mapMenu = new MapMenu(app);
    const head = h('header.head', {},
      h('span.engine-name', { text: app.def.displayName }),
      this.mapMenu.chip,
      h('span.sep-dot'),
      lights,
      h('span.head-spacer'),
      h('span.slot', { title: 'Motor-Slot 1 (weitere Slots kommen mit der Garage in Phase 4)' }, h('i'), '1'),
      this.runEl,
      this.xrayBtn,
      viewBtn,
    );

    // --- right control panel ---
    this.keyBtn = h('button.key-btn', { onclick: () => app.toggleKey(), title: 'Zündung' }, h('i'), 'KEY');
    this.startBtn = h('button.start-btn', { text: 'START', onclick: () => app.startStop() });
    this.thrFill = h('div.thr-fill');
    this.thrHandle = h('div.thr-handle');
    this.thr = h('div.thr', { title: 'Gaspedal' }, this.thrFill, this.thrHandle);
    this.thrVal = h('div.col-value', { text: '0%' });
    this.bindSlider();
    const seg = h('div.seg');
    for (const [m, label] of [['free', 'Free'], ['hold', 'Hold'], ['pull', 'Pull']] as const) {
      const b = h('button', {
        text: label,
        onclick: () => app.setDynoMode(m),
        title: m === 'free' ? 'Bremse aus: Leerlauf und Gasstöße' : m === 'hold' ? 'Bremse hält die Zieldrehzahl' : 'Volllast-Hochlauf mit 300 rpm/s',
      });
      this.modeBtns.set(m, b);
      seg.append(b);
    }
    this.plus = h('button.step-btn', { text: '+', onclick: () => app.stepTarget(100), title: 'Zieldrehzahl +100' });
    this.minus = h('button.step-btn', { text: '−', onclick: () => app.stepTarget(-100), title: 'Zieldrehzahl −100' });
    this.targetVal = h('b', { text: '2000' });
    this.targetUnit = h('span', { text: 'rpm' });
    const quick = h('div.quick', {},
      h('button', { text: '0', onclick: () => app.setPedal(0) }),
      h('button', { text: '50', onclick: () => app.setPedal(50) }),
      h('button', { text: 'WOT', onclick: () => app.setPedal(100), title: 'Vollgas (wide open throttle)' }),
    );
    const ctrl = h('aside.ctrl', {},
      this.keyBtn,
      h('div.start-wrap', {}, this.startBtn),
      h('div.col', {}, h('div.col-label', { text: 'THR' }), this.thrVal, this.thr),
      h('div.col', {}, h('div.col-label', { text: 'DYNO' }), seg, this.plus, h('div.target', {}, this.targetVal, this.targetUnit), this.minus),
      quick,
    );

    this.main = h('main.main');
    this.root = h('div.shell', {}, nav, head, this.main, ctrl, this.mapMenu.pop);
    app.onChange(() => this.syncStatic());
    this.syncStatic();
  }

  private bindSlider(): void {
    const el = this.thr;
    let active = false;
    const setFromEvent = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const v = 1 - (ev.clientY - r.top - 7) / Math.max(1, r.height - 14);
      this.app.setPedal(v * 100);
      this.drawPedal(this.app.pedal);
    };
    el.addEventListener('pointerdown', (ev) => {
      active = true;
      el.setPointerCapture(ev.pointerId);
      this.app.ensureAudio();
      setFromEvent(ev);
    });
    el.addEventListener('pointermove', (ev) => {
      if (active) setFromEvent(ev);
    });
    const end = () => {
      active = false;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  private drawPedal(p: number): void {
    const pct = Math.min(100, Math.max(0, p));
    this.thrHandle.style.bottom = `calc(${pct / 100} * (100% - 14px) + 7px)`;
    this.thrFill.style.height = `calc(${pct / 100} * (100% - 14px) + 7px)`;
    setText(this.thrVal, `${Math.round(pct)}%`);
  }

  private syncStatic(): void {
    const app = this.app;
    for (const [id, b] of this.navButtons) toggleClass(b, 'active', id === app.screen);
    toggleClass(this.xrayBtn, 'on', app.xray);
  }

  /** per-frame update from the latest snapshot */
  update(s: SimSnapshot): void {
    const dt = Math.max(0, Math.min(0.2, s.t - this.lastT));
    this.lastT = s.t;
    // lights
    const running = s.runState === 'run';
    const over = s.boostBar > s.boostTargetBar + 0.25 && s.boostBar > 0.3;
    this.overboostTime = over ? this.overboostTime + dt : 0;
    const boostOn = this.overboostTime > 0.3 || s.boostProtect;
    const hot = s.coolantC > 105 || s.egtC > 820 || s.egtProtect;
    const knock = running && (s.pMaxBar > 185 || s.combRateMax > 12);
    this.knockTime = knock ? this.knockTime + dt : 0;
    const smoke = running && s.mgActual > 1 && (s.lambda < 1.05 || s.injectorLimit);
    this.smokeTime = smoke ? this.smokeTime + dt : 0;
    toggleClass(this.lights.get('KNOCK')!, 'on', this.knockTime > 0.2);
    toggleClass(this.lights.get('KNOCK')!, 'red', running && (s.pMaxBar > 220 || s.combRateMax > 16));
    toggleClass(this.lights.get('FUEL')!, 'on', this.smokeTime > 0.3);
    toggleClass(this.lights.get('FUEL')!, 'red', running && s.lambda < 0.95);
    toggleClass(this.lights.get('BOOST')!, 'on', boostOn);
    toggleClass(this.lights.get('BOOST')!, 'red', s.boostProtect);
    toggleClass(this.lights.get('HOT')!, 'on', hot);
    toggleClass(this.lights.get('HOT')!, 'red', s.coolantC > 112 || s.egtC > 850);
    toggleClass(this.lights.get('LIMIT')!, 'on', running && (s.governorActive || s.limiter === 'protect'));

    // run state
    setText(this.runEl, RUN_TEXT[s.runState]);
    this.runEl.className = `run run-${s.runState}`;

    // key + start
    toggleClass(this.keyBtn, 'on', s.keyOn);
    const turning = s.runState === 'run' || s.runState === 'crank';
    setText(this.startBtn, turning ? 'STOP' : s.runState === 'glow' ? 'GLOW' : 'START');
    this.startBtn.className = `start-btn ${turning ? 'stop' : s.runState === 'glow' ? 'glow' : s.keyOn ? 'start' : ''}`;
    this.startBtn.disabled = !s.keyOn;
    this.startBtn.title = s.runState === 'glow' ? `Vorglühen noch ${s.glowRemaining.toFixed(1)} s – Start geht auch jetzt, dann orgelt er länger` : turning ? 'Motor abstellen' : 'Motor starten';

    // throttle: in pull mode the dyno forces WOT
    this.drawPedal(s.dynoMode === 'pull' ? s.pedalEffective : this.app.pedal);

    // dyno mode
    for (const [m, b] of this.modeBtns) toggleClass(b, 'on', m === s.dynoMode);
    const hold = s.dynoMode === 'hold';
    this.plus.disabled = !hold;
    this.minus.disabled = !hold;
    if (s.dynoMode === 'pull') {
      setText(this.targetVal, String(Math.round(s.pullRpm / 10) * 10));
      setText(this.targetUnit, 'pull rpm');
    } else {
      setText(this.targetVal, String(Math.round(s.dynoTargetRpm)));
      setText(this.targetUnit, hold ? 'rpm' : 'rpm (Hold)');
    }
  }
}
