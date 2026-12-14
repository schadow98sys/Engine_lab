import type { EngineDefinition, WarningLightId } from '../data/engines/types';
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
  phase?: string;
}

const NAV: NavDef[] = [
  { id: 'garage', label: 'Garage', icon: ICONS.garage },
  { id: 'tune', label: 'Tune', icon: ICONS.tune },
  { id: 'dyno', label: 'Dyno', icon: ICONS.dyno },
  { id: 'logs', label: 'Logs', icon: ICONS.logs },
  { id: 'service', label: 'Service', icon: ICONS.service, phase: '5' },
  { id: 'sound', label: 'Sound Lab', icon: ICONS.sound, phase: '6' },
  { id: 'builder', label: 'Builder', icon: ICONS.builder, phase: '4a.2' },
  { id: 'learn', label: 'Learn', icon: ICONS.learn, phase: '7' },
  { id: 'career', label: 'Career', icon: ICONS.career, phase: '7' },
  { id: 'settings', label: 'Settings', icon: ICONS.settings },
];

/** What each warning light watches (thresholds come from the engine data). */
function lightHelp(id: WarningLightId, w: EngineDefinition['warnings']): string {
  switch (id) {
    case 'GLOW': return 'Vorglühen beim Kaltstart';
    case 'SMOKE': return `Rauch (Trübung): gelb > ${w.smokeK[0]} 1/m (AU-Grenze), rot > ${w.smokeK[1]} 1/m`;
    case 'EGT': return `Abgastemperatur vor Turbo: gelb > ${w.egtC[0]} °C, rot > ${w.egtC[1]} °C`;
    case 'BOOST': return `Überladen (> ${w.overboostBar[0]} bar über Soll) oder Ladedruck-Begrenzung greift; rot = weit über der Begrenzung`;
    case 'PRESS': return `Spitzendruck gelb > ${w.pMaxBar[0]} / rot > ${w.pMaxBar[1]} bar, Druckanstieg gelb > ${w.pRiseBarPerDeg[0]} / rot > ${w.pRiseBarPerDeg[1]} bar/°KW`;
    case 'HOT': return `Kühlmittel gelb > ${w.coolantC[0]} / rot > ${w.coolantC[1]} °C, Öl gelb > ${w.oilC[0]} / rot > ${w.oilC[1]} °C`;
    case 'LIMIT': return 'Abregler/Drehzahlbegrenzer oder Schutzfunktion aktiv; rot = Turbo überdreht';
    case 'KNOCK': return 'Klopfregelung: gelb = nimmt mehr als 3° Zündung zurück, rot = am Anschlag (12°) oder starkes Klopfen';
    case 'LEAN': return 'Gemisch: gelb = magerer als Soll unter Last oder λ > 1,2, rot = λ > 1,0 unter Ladedruck';
    case 'FUEL': return 'Kraftstoffsystem: gelb = Düsen > 90 % Duty oder Raildruck bricht ein, rot = Düsen dauerhaft offen';
  }
}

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
  private readonly lightEls: HTMLElement[] = [];
  private readonly lightPop: HTMLElement;
  private readonly lightPopTitle: HTMLElement;
  private readonly lightPopNow: HTMLElement;
  private readonly lightPopHelp: HTMLElement;
  private popIndex = -1;
  readonly mapMenu: MapMenu;
  private readonly slotEl: HTMLButtonElement;
  private readonly slotNum: HTMLElement;
  // --- roller dyno (Phase 3b) ---
  private readonly standBtns = new Map<string, HTMLButtonElement>();
  private readonly dynoCol: HTMLElement;
  private readonly driveCol: HTMLElement;
  private readonly clutchCol: HTMLElement;
  private readonly clu: HTMLElement;
  private readonly cluFill: HTMLElement;
  private readonly cluHandle: HTMLElement;
  private readonly cluVal: HTMLElement;
  private readonly rollerBtns = new Map<string, HTMLButtonElement>();
  private readonly gearVal: HTMLElement;
  private readonly gearUp: HTMLButtonElement;
  private readonly gearDown: HTMLButtonElement;
  private readonly kmhVal: HTMLElement;
  private readonly kmhUnit: HTMLElement;
  private readonly kmhPlus: HTMLButtonElement;
  private readonly kmhMinus: HTMLButtonElement;
  private readonly toastEl: HTMLElement;
  private toastTimer = 0;
  private lastHintCount = 0;
  private lastStallCount = 0;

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
    const w = app.def.warnings;
    w.lights.forEach((id, i) => {
      const e = h('button.light', { text: id, title: lightHelp(id, w), onclick: (ev: Event) => { ev.stopPropagation(); this.togglePop(i, e); } });
      this.lights.set(id, e);
      this.lightEls.push(e);
      lights.append(e);
    });
    this.lightPopTitle = h('b');
    this.lightPopNow = h('div.lp-now');
    this.lightPopHelp = h('div.lp-help');
    this.lightPop = h('div.light-pop.hidden', { onclick: (ev: Event) => ev.stopPropagation() }, this.lightPopTitle, this.lightPopNow, this.lightPopHelp);
    document.addEventListener('pointerdown', (ev) => {
      if (this.popIndex >= 0 && !this.lightPop.contains(ev.target as Node) && !this.lightEls.includes(ev.target as HTMLElement)) this.closePop();
    });
    this.runEl = h('span.run', { text: 'OFF' });
    this.xrayBtn = h('button.pill-btn', { text: 'X-ray', onclick: () => app.toggleXray(), title: 'Motor durchsichtig: Kolben, Kurbelwelle, Ventile' });
    const viewBtn = h('button.pill-btn', { text: 'View', onclick: () => app.nextView(), title: 'Kameraposition wechseln' });
    this.mapMenu = new MapMenu(app);
    this.slotNum = h('span', { text: '1' });
    this.slotEl = h('button.slot', { title: 'Motor-Slot – tippen für die Garage', onclick: () => app.setScreen('garage') }, h('i'), this.slotNum);
    const head = h('header.head', {},
      h('span.engine-name', { text: app.def.displayName }),
      this.mapMenu.chip,
      h('span.sep-dot'),
      lights,
      this.lightPop,
      h('span.head-spacer'),
      this.slotEl,
      this.runEl,
      this.standSeg(),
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
    this.dynoCol = h('div.col.dyno-col', {}, h('div.col-label', { text: 'DYNO' }), seg, this.plus, h('div.target', {}, this.targetVal, this.targetUnit), this.minus);

    // --- roller: clutch pedal (manual shifting), roller mode, gear, speed target ---
    this.cluFill = h('div.thr-fill.clu-fill');
    this.cluHandle = h('div.thr-handle');
    this.clu = h('div.thr.clu', { title: 'Kupplungspedal: oben = getreten (offen), unten = losgelassen' }, this.cluFill, this.cluHandle);
    this.cluVal = h('div.col-value', { text: '0%' });
    this.bindClutch();
    this.clutchCol = h('div.col.clutch-col', {}, h('div.col-label', { text: 'KUPPL' }), this.cluVal, this.clu);
    const rseg = h('div.seg');
    for (const [m, label, title] of [
      ['road', 'Straße', 'Rolle simuliert das Auto: Masse, Luft- und Rollwiderstand'],
      ['hold', 'Hold', 'Rolle hält die Zielgeschwindigkeit'],
      ['pull', 'Pull', 'Messlauf im eingelegten Gang (N → 4.), danach Auslauf = Verlustmessung'],
    ] as const) {
      const b = h('button', { text: label, title, onclick: () => app.setRollerMode(m) });
      this.rollerBtns.set(m, b);
      rseg.append(b);
    }
    this.gearUp = h('button.step-btn.gear-btn', { text: '▲', title: 'Hochschalten (Taste e)', onclick: () => app.shift(1) });
    this.gearDown = h('button.step-btn.gear-btn', { text: '▼', title: 'Runterschalten (Taste q)', onclick: () => app.shift(-1) });
    this.gearVal = h('div.gear-val', { text: 'N', title: 'Gang (n = Neutral)' });
    this.kmhPlus = h('button.mini-btn', { text: '+', onclick: () => app.stepRollerTarget(5), title: 'Ziel +5 km/h' });
    this.kmhMinus = h('button.mini-btn', { text: '−', onclick: () => app.stepRollerTarget(-5), title: 'Ziel −5 km/h' });
    this.kmhVal = h('b', { text: '0' });
    this.kmhUnit = h('span', { text: 'km/h' });
    this.driveCol = h('div.col.drive-col', {}, h('div.col-label', { text: 'ROLLE' }), rseg,
      this.gearUp, this.gearVal, this.gearDown,
      h('div.kmh-row', {}, this.kmhMinus, h('div.target', {}, this.kmhVal, this.kmhUnit), this.kmhPlus));
    this.toastEl = h('div.shift-toast.hidden');

    const ctrl = h('aside.ctrl', {},
      this.keyBtn,
      h('div.start-wrap', {}, this.startBtn),
      this.clutchCol,
      h('div.col', {}, h('div.col-label', { text: 'THR' }), this.thrVal, this.thr),
      this.dynoCol,
      this.driveCol,
      quick,
    );

    this.main = h('main.main');
    this.root = h('div.shell', {}, nav, head, this.main, ctrl, this.mapMenu.pop, this.toastEl);
    toggleClass(this.root, 'has-dt', !!app.def.drivetrain);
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

  private standSeg(): HTMLElement {
    const wrap = h('div.stand-seg', { title: 'Prüfstand: Motor (Wirbelstrombremse an der Kurbelwelle) oder Rolle (Getriebe + Räder)' });
    if (!this.app.def.drivetrain) return wrap;
    for (const [st, label] of [['engine', 'Motor'], ['roller', 'Rolle']] as const) {
      const b = h('button', { text: label, onclick: () => this.app.setStand(st) });
      this.standBtns.set(st, b);
      wrap.append(b);
    }
    return wrap;
  }

  private bindClutch(): void {
    const el = this.clu;
    let active = false;
    const setFromEvent = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const v = 1 - (ev.clientY - r.top - 7) / Math.max(1, r.height - 14);
      this.app.setClutch(v);
      this.drawClutch(this.app.clutch);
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

  private drawClutch(p: number): void {
    const pct = Math.min(100, Math.max(0, p * 100));
    this.cluHandle.style.bottom = `calc(${pct / 100} * (100% - 14px) + 7px)`;
    this.cluFill.style.height = `calc(${pct / 100} * (100% - 14px) + 7px)`;
    setText(this.cluVal, `${Math.round(pct)}%`);
  }

  private toast(text: string): void {
    setText(this.toastEl, text);
    this.toastEl.classList.remove('hidden');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.add('hidden'), 2600);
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

  private togglePop(i: number, anchor: HTMLElement): void {
    if (this.popIndex === i) {
      this.closePop();
      return;
    }
    this.popIndex = i;
    const id = this.app.def.warnings.lights[i];
    setText(this.lightPopTitle, id);
    setText(this.lightPopHelp, lightHelp(id, this.app.def.warnings));
    const host = this.lightPop.parentElement!.getBoundingClientRect();
    const r = anchor.getBoundingClientRect();
    this.lightPop.style.left = `${Math.max(4, r.left - host.left - 20)}px`;
    this.lightPop.classList.remove('hidden');
    if (this.app.snap) this.fillPop(this.app.snap);
  }

  private closePop(): void {
    this.popIndex = -1;
    this.lightPop.classList.add('hidden');
  }

  private fillPop(s: SimSnapshot): void {
    const i = this.popIndex;
    const lvl = s.lights[i] ?? 0;
    const r = s.lightReasons[i];
    if (lvl > 0 && r) {
      const v = Math.abs(r.value) >= 100 ? r.value.toFixed(0) : r.value.toFixed(2);
      const lim = r.limit ? ` (Grenze ${Math.abs(r.limit) >= 100 ? r.limit.toFixed(0) : r.limit.toFixed(2)} ${r.unit})` : '';
      setText(this.lightPopNow, `${lvl === 2 ? 'ROT' : 'GELB'}: ${r.text} – ${v} ${r.unit}${lim}`);
    } else {
      setText(this.lightPopNow, 'Aus – alles im grünen Bereich');
    }
    toggleClass(this.lightPopNow, 'red', lvl === 2);
  }

  /** per-frame update from the latest snapshot */
  /** header slot chip: number of the loaded slot in the garage */
  setSlot(n: number, name: string): void {
    setText(this.slotNum, String(n));
    this.slotEl.title = `Slot ${n}: ${name} – tippen für die Garage`;
  }

  update(s: SimSnapshot): void {
    // lights (logic in the worker: src/sim/warnings.ts)
    for (let i = 0; i < this.lightEls.length; i++) {
      const e = this.lightEls[i];
      const lvl = s.lights[i] ?? 0;
      toggleClass(e, 'on', lvl > 0);
      toggleClass(e, 'red', lvl === 2);
      toggleClass(e, 'flash', lvl === 0 && s.lightFlash[i] === 1);
    }
    if (this.popIndex >= 0) this.fillPop(s);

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
    const roller = s.stand === 'roller';
    this.drawPedal(s.dynoMode === 'pull' || (roller && s.rollerPhase !== '') ? s.pedalEffective : this.app.pedal);

    // stand switch + roller controls
    for (const [st, b] of this.standBtns) toggleClass(b, 'on', st === s.stand);
    const manual = s.shiftMode === 'manual';
    toggleClass(this.root, 'roller', roller);
    toggleClass(this.root, 'manual', roller && manual);
    if (roller) {
      for (const [m, b] of this.rollerBtns) toggleClass(b, 'on', m === s.rollerMode);
      setText(this.gearVal, s.gear === 0 ? 'N' : String(s.gear));
      toggleClass(this.gearVal, 'dmg', s.damagedGear > 0 && s.damagedGear === s.gear);
      this.gearUp.disabled = s.gear >= (this.app.def.drivetrain?.gears.length ?? 5) || s.rollerPhase !== '';
      this.gearDown.disabled = s.gear <= 0 || s.rollerPhase !== '';
      const hold = s.rollerMode === 'hold';
      this.kmhPlus.disabled = !hold;
      this.kmhMinus.disabled = !hold;
      if (s.rollerPhase !== '') {
        setText(this.kmhVal, s.speedKmh.toFixed(0));
        setText(this.kmhUnit, s.rollerPhase === 'coast' ? 'Auslauf' : s.rollerPhase === 'settle' ? 'Start' : 'Pull');
      } else if (hold) {
        setText(this.kmhVal, s.targetKmh.toFixed(0));
        setText(this.kmhUnit, 'Ziel km/h');
      } else {
        setText(this.kmhVal, s.speedKmh.toFixed(0));
        setText(this.kmhUnit, 'km/h');
      }
      if (manual) this.drawClutch(s.clutchPedal);
      if (s.shiftHintCount !== this.lastHintCount) {
        this.lastHintCount = s.shiftHintCount;
        if (s.shiftHint) this.toast(s.shiftHint);
      }
    } else {
      this.lastHintCount = s.shiftHintCount;
    }
    if (s.stallCount !== this.lastStallCount) {
      if (this.lastStallCount !== 0 || s.stallCount > 0) this.toast(roller ? (manual ? 'Abgewürgt! Kupplung treten, dann START' : 'Abgewürgt! Nochmal START') : 'Motor ausgegangen');
      this.lastStallCount = s.stallCount;
    }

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
