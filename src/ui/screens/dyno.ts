import { isNA } from '../../data/engines/firing';
import type { AppController } from '../../app/controller';
import { DynoScene, type SceneState } from '../../render/dyno-scene';
import type { SimSnapshot } from '../../sim/engine-sim';
import { Gauge } from '../components/gauge';
import { DynoSheet } from '../dyno-sheet';
import { h, setText, toggleClass } from '../dom';

interface Tile {
  root: HTMLElement;
  val: HTMLElement;
  label: HTMLElement;
  unit: HTMLElement;
}

/** tiles that change meaning on the roller dyno: [engine label, unit, title] / [roller label, unit, title] */
const SWAP: Record<string, [[string, string, string], [string, string, string]]> = {
  timing: [['Timing', '° v.OT', 'Spritzbeginn der Haupteinspritzung'], ['Speed', 'km/h', 'Geschwindigkeit an der Rolle']],
  qty: [['Inj qty', 'mg/H', 'Einspritzmenge pro Hub'], ['Rad', 'PS', 'Leistung an den Rädern (gemessen an der Rolle, gemittelt)']],
  iat: [['IAT', '°C', 'Ladelufttemperatur nach Ladeluftkühler'], ['Kupplung', '°C', 'Temperatur der Kupplungsscheibe (ab ca. 250 °C Verschleiß)']],
};

/** petrol engines: the diesel-only tiles show spark, injector duty and knock instead (engine dyno) */
const PETROL: Record<string, [string, string, string]> = {
  timing: ['Zündung', '° v.OT', 'Zündwinkel, der wirklich zündet (Kennfeld minus Klopfregelung)'],
  qty: ['Inj duty', '%', 'Einschaltdauer der Einspritzdüsen'],
  smoke: ['Knock', '°', 'Zündrücknahme der Klopfregelung (größter Zylinder)'],
};
const DIESEL_SMOKE: [string, string, string] = ['Smoke', 'm⁻¹', 'Abgastrübung (k-Wert), ab ca. 1,5 m⁻¹ sichtbar schwarz'];

const LEFT_COL = 209 + 6;
const HINT = '<b>KEY</b> drücken, dann <b>START</b>.<br>Sound startet mit dem ersten Tipp.';

/** DYNO screen: gauges, wideband, tiles on the left, 3D dyno cell behind. */
export class DynoScreen {
  readonly root: HTMLElement;
  private readonly app: AppController;
  private scene: DynoScene | null = null;
  private readonly sceneHost: HTMLElement;
  private readonly tacho: Gauge;
  private readonly boost: Gauge;
  private readonly wbVal: HTMLElement;
  private readonly wbSub: HTMLElement;
  private readonly wbPtr: HTMLElement;
  private readonly wbTarget: HTMLElement;
  private readonly tiles: Record<string, Tile> = {};
  private readonly hint: HTMLElement;
  readonly sheet: DynoSheet;
  private visAngle = 0;
  /** set by main: tap on the condition tile */
  onCondition: (() => void) | null = null;
  private seizedShown = false;
  private readonly sceneState: SceneState = {
    turboRpm: 0,
    vtgOpen: 0.6,
    smoke: { running: false, smokeK: 0, oilSmoke: 0, waterSmoke: 0, flow: 0 },
    damageLoad: [],
    damageStage: [],
    roller: false,
    wheelOmega: 0,
  };
  private lastFrame = 0;
  private tileMode = '';
  private viewApplied = 0;

  constructor(app: AppController) {
    this.app = app;
    // tacho range follows the engine's full-load governor (amber = governor start, red = end)
    const gov = app.def.governor;
    this.tacho = new Gauge({
      size: 104, min: 0, max: Math.ceil((gov.endRpm + 150) / 1000), major: 1, minor: 0.5, label: (v) => String(v), title: 'RPM x1000',
      format: (v) => String(Math.round(v * 1000)), amberFrom: gov.startRpm / 1000, redFrom: gov.endRpm / 1000, valueFontSize: 14,
    });
    // naturally aspirated (Builder): the same gauge shows the manifold vacuum
    const na = isNA(app.def);
    this.boost = new Gauge({
      size: 80, min: -1, max: na ? 0.5 : 2.5, major: na ? 0.5 : 1, minor: na ? 0.25 : 0.5, label: (v) => String(v), title: na ? 'SAUGROHR bar' : 'BOOST bar',
      format: (v) => (Math.abs(v) < 0.005 ? 0 : v).toFixed(2), valueFontSize: 11,
    });
    const gauges = h('div.panel.gauges', {}, h('div.gauge', {}, this.tacho.root), h('div.gauge', {}, this.boost.root));

    this.wbVal = h('span.val.wb-val', { text: '—' });
    this.wbSub = h('span.wb-sub', { text: '' });
    this.wbPtr = h('div.wb-ptr');
    this.wbTarget = h('div.wb-target', { title: 'Rauchgrenze (λ min des Rauchbegrenzers)' });
    const wideband = h('div.panel.wideband', {},
      h('div.label', { text: 'Wideband λ' }),
      h('div.wb-row', {}, this.wbVal, this.wbSub),
      h('div.wb-bar', {}, h('span.l', { text: 'RICH' }), h('span.r', { text: 'LEAN' }), this.wbTarget, this.wbPtr),
    );

    const tileGrid = h('div.tiles');
    const mk = (key: string, label: string, unit: string, title: string) => {
      const val = h('span.val', { text: '—' });
      const lab = h('div.label', { text: label });
      const un = h('span.unit', { text: unit });
      const root = h('div.panel.tile', { title }, lab, h('div', {}, val, un));
      this.tiles[key] = { root, val, label: lab, unit: un };
      tileGrid.append(root);
    };
    mk('power', 'Power', 'PS', 'Leistung (zyklusgemittelt)');
    mk('torque', 'Torque', 'Nm', 'Drehmoment an der Kurbelwelle (zyklusgemittelt)');
    mk('timing', 'Timing', '° v.OT', 'Spritzbeginn der Haupteinspritzung');
    mk('qty', 'Inj qty', 'mg/H', 'Einspritzmenge pro Hub');
    mk('egt', 'EGT', '°C', 'Abgastemperatur vor Turbine');
    mk('iat', 'IAT', '°C', 'Ladelufttemperatur nach Ladeluftkühler');
    mk('coolant', 'Coolant', '°C', 'Kühlmitteltemperatur');
    mk('oil', 'Oil press', 'bar', 'Öldruck');
    mk('smoke', 'Smoke', 'm⁻¹', 'Abgastrübung (k-Wert), ab ca. 1,5 m⁻¹ sichtbar schwarz');
    mk('cond', 'Zustand', '%', 'Höchste Bauteil-Belastung. Antippen: alle Bauteile + Reparieren');
    this.tiles.cond.root.classList.add('tap');
    this.tiles.cond.root.addEventListener('click', () => this.onCondition?.());

    this.sceneHost = h('div.dyno-3d');
    this.hint = h('div.panel.dyno-hint', { html: HINT });
    this.sheet = new DynoSheet(app);
    this.root = h('section.screen', { 'data-screen': 'dyno' },
      this.sceneHost,
      h('div.dyno-left', {}, gauges, wideband, tileGrid),
      this.sheet.root,
      this.hint,
    );
  }

  /** create WebGL lazily (only once the screen is shown) */
  private ensureScene(): DynoScene {
    if (!this.scene) {
      this.scene = new DynoScene(this.app.def);
      this.sceneHost.append(this.scene.canvas);
      new ResizeObserver(() => this.resize()).observe(this.sceneHost);
      this.resize();
    }
    return this.scene;
  }

  private resize(): void {
    if (!this.scene) return;
    const r = this.sceneHost.getBoundingClientRect();
    this.scene.resize(r.width, r.height, LEFT_COL);
  }

  /** test hook for screenshots */
  debugCamera(pos: [number, number, number], target: [number, number, number]): void {
    this.ensureScene().setCamera(pos, target);
  }

  /** test hook: draw calls / triangles of the last frame */
  renderInfo(): { calls: number; triangles: number; geometries: number; textures: number } {
    const i = this.ensureScene().info;
    return { calls: i.render.calls, triangles: i.render.triangles, geometries: i.memory.geometries, textures: i.memory.textures };
  }

  sceneStats(): Record<string, number> {
    return this.ensureScene().stats();
  }

  /** test hook */
  smokeParticles(): number {
    return this.scene?.smokeParticles ?? 0;
  }

  update(s: SimSnapshot, now: number, active: boolean): void {
    const dt = this.lastFrame ? Math.min(0.1, (now - this.lastFrame) / 1000) : 0.016;
    this.lastFrame = now;
    this.sheet.update(s, now, active);
    // values
    this.tacho.set(s.rpm / 1000);
    this.boost.set(s.boostBar);
    const lam = s.lambda;
    const lean = lam > 50 || s.mg <= 0.01;
    setText(this.wbVal, lean ? (s.runState === 'run' ? 'Schub' : '—') : lam > 9.9 ? '>9.9' : lam.toFixed(2));
    setText(this.wbSub, s.petrol ? `Soll ${s.lambdaTarget.toFixed(2)}` : `Rauchgrenze ${s.lambdaMin.toFixed(2)}`);
    // bar range: diesel λ 0.8 … 3.0 (below ~1.1 it smokes heavily), petrol λ 0.7 … 1.3
    const lo = s.petrol ? 0.7 : 0.8;
    const span = s.petrol ? 0.6 : 2.2;
    const pos = (l: number) => Math.min(100, Math.max(0, ((l - lo) / span) * 100));
    this.wbPtr.style.left = `${lean ? 100 : pos(lam)}%`;
    this.wbTarget.style.left = `${pos(s.lambdaMin)}%`;
    const T = this.tiles;
    const roller = s.stand === 'roller';
    const mode = `${roller ? 'roller' : 'engine'}-${s.petrol ? 'p' : 'd'}`;
    if (mode !== this.tileMode) {
      this.tileMode = mode;
      const apply = (k: string, [label, unit, title]: [string, string, string]) => {
        setText(T[k].label, label);
        setText(T[k].unit, unit);
        T[k].root.title = title;
      };
      for (const k in SWAP) apply(k, !roller && s.petrol && PETROL[k] ? PETROL[k] : SWAP[k][roller ? 1 : 0]);
      apply('smoke', s.petrol ? PETROL.smoke : DIESEL_SMOKE);
      this.wbTarget.title = s.petrol ? 'Lambda-Soll der ECU' : 'Rauchgrenze (λ min des Rauchbegrenzers)';
    }
    setText(T.power.val, s.powerPs.toFixed(0));
    setText(T.torque.val, Math.max(0, s.torqueNm).toFixed(0));
    if (roller) {
      setText(T.timing.val, s.speedKmh.toFixed(0));
      setText(T.qty.val, Math.max(0, s.wheelPs).toFixed(0));
      setText(T.iat.val, s.clutchTempC.toFixed(0));
      toggleClass(T.iat.root, 'warn', s.clutchTempC > 200 && s.clutchTempC <= 250);
      toggleClass(T.iat.root, 'crit', s.clutchTempC > 250);
    } else if (s.petrol) {
      setText(T.timing.val, s.mg > 0.01 ? (s.soiBtdc - s.knockRetardMax).toFixed(1) : '—');
      setText(T.qty.val, s.injDutyPct.toFixed(0));
      setText(T.iat.val, s.iatC.toFixed(0));
      toggleClass(T.iat.root, 'warn', false);
      toggleClass(T.iat.root, 'crit', false);
    } else {
      setText(T.timing.val, s.mg > 0.01 ? s.soiBtdc.toFixed(1) : '—');
      setText(T.qty.val, s.mgActual.toFixed(1));
      setText(T.iat.val, s.iatC.toFixed(0));
      toggleClass(T.iat.root, 'warn', false);
      toggleClass(T.iat.root, 'crit', false);
    }
    setText(T.egt.val, s.egtC.toFixed(0));
    setText(T.coolant.val, s.coolantC.toFixed(0));
    setText(T.oil.val, s.oilPressureBar.toFixed(1));
    const we = this.app.def.warnings.egtC;
    toggleClass(T.egt.root, 'warn', s.egtC > we[0] && s.egtC <= we[1]);
    toggleClass(T.egt.root, 'crit', s.egtC > we[1]);
    toggleClass(T.coolant.root, 'warn', s.coolantC > 105);
    toggleClass(T.oil.root, 'crit', s.runState === 'run' && s.oilPressureBar < 0.6);
    if (s.petrol) {
      setText(T.smoke.val, s.knockRetardMax.toFixed(1));
      toggleClass(T.smoke.root, 'warn', s.knockRetardMax > 3 && s.knockRetardMax < 12);
      toggleClass(T.smoke.root, 'crit', s.knockRetardMax >= 12 || s.knockLevel > 0.35);
    } else {
      setText(T.smoke.val, s.smokeK.toFixed(2));
      toggleClass(T.smoke.root, 'warn', s.smokeK >= 1.5 && s.smokeK < 3);
      toggleClass(T.smoke.root, 'crit', s.smokeK >= 3);
    }
    if (!roller) toggleClass(T.qty.root, 'warn', s.petrol && s.injDutyPct > 90);
    let worst = 0;
    for (let i = 0; i < s.damageStage.length; i++) worst = Math.max(worst, s.damageStage[i]);
    setText(T.cond.val, worst >= 2 ? 'KAPUTT' : worst >= 1 ? 'DEFEKT' : s.damageMaxPct.toFixed(0));
    toggleClass(T.cond.root, 'word', worst >= 1);
    toggleClass(T.cond.root, 'warn', worst === 0 && s.damageMaxPct >= 50);
    toggleClass(T.cond.root, 'crit', worst >= 1);
    // engine seized: the start hint turns into the failure note
    if (s.seized !== this.seizedShown) {
      this.seizedShown = s.seized;
      if (s.seized) {
        this.hint.replaceChildren(
          h('b', { text: 'Motorschaden' }), h('br'),
          document.createTextNode(this.app.failureText || 'Motor blockiert'), h('br'),
          h('button.pill-btn.dmg-repair', { text: 'Reparieren', onclick: () => this.app.repair() }),
        );
      } else {
        this.hint.innerHTML = HINT;
      }
    }
    const showHint = s.seized || !s.keyOn;
    toggleClass(this.hint, 'seized', s.seized);
    this.hint.style.display = showHint ? '' : 'none';

    // crank angle for the 3D model: integrate locally, phase-lock softly to the sim
    this.visAngle += s.rpmInstant * 6 * dt;
    let err = s.crankDeg - this.visAngle;
    err = ((err % 720) + 1080) % 720 - 360;
    this.visAngle += err * 0.05;
    this.visAngle = ((this.visAngle % 720) + 720) % 720;

    if (active) {
      const sc = this.ensureScene();
      if (this.viewApplied !== this.app.viewIndex) {
        this.viewApplied = this.app.viewIndex;
        sc.setView(this.app.viewIndex);
      }
      const st = this.sceneState;
      st.turboRpm = s.turboRpm;
      st.vtgOpen = s.vtgPos;
      st.smoke.running = s.runState === 'run' || s.rpm > 200;
      st.smoke.smokeK = s.smokeK;
      st.smoke.oilSmoke = s.oilSmoke;
      st.smoke.waterSmoke = s.waterSmoke;
      st.smoke.flow = Math.min(1, (s.rpm / 4500) * (0.3 + 0.7 * Math.min(1, s.mgActual / 45)));
      st.damageLoad = s.damageLoad;
      st.damageStage = s.damageStage;
      st.roller = s.stand === 'roller';
      st.wheelOmega = s.wheelOmega;
      sc.render(this.visAngle, this.app.xray, dt, st);
    }
  }
}
