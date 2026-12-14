/// <reference lib="webworker" />
import { fillFrame } from '../app/frame';
import { AF, SIM_RATES, type MainToWorker, type SimPerf, type WorkerToMain } from '../app/protocol';
import { defForSlot } from '../data/engines';
import type { EngineDefinition } from '../data/engines/types';
import type { SlotBuild } from '../data/engines/builder/spec';
import { EngineSim, type SimSnapshot } from './engine-sim';
import { channelsFor } from './log-channels';
import { LogRecorder } from './log-recorder';
import { PullRecorder } from './pull-recorder';

declare const self: DedicatedWorkerGlobalScope;

// created by the 'init' message (always the first message from the main thread)
let def: EngineDefinition;
let sim: EngineSim;
let audioPort: MessagePort | null = null;
const audioFrame = new Float32Array(AF.SIZE);
let snap: SimSnapshot;
let logRec: LogRecorder;
let pullRec: PullRecorder;

function init(baseId: string, slotId: string, name: string, build?: SlotBuild | null): void {
  def = defForSlot(baseId, slotId, name, build);
  sim = new EngineSim(def);
  snap = sim.snapshot();
  logRec = new LogRecorder(channelsFor(def));
  pullRec = new PullRecorder(sim.geo.displacement * def.cylinders * 1000, def.cylinders);
  pullRec.tyreRadius = def.drivetrain?.tyreRadius ?? 0.3;
  setInterval(tick, 4);
}

// --- adaptive rate ---
let rateIndex = 0;
let autoRate = true;
let downgrades = 0;
let busyAcc = 0;
let wallAcc = 0;
let load = 0;
let lowLoadTime = 0;
let highLoadTime = 0;

let last = performance.now();
let simDebt = 0;
let sinceSnapshot = 0;

function rate(): number {
  return SIM_RATES[rateIndex];
}

function adaptRate(dtWall: number): void {
  if (!autoRate) return;
  if (load > 0.6) {
    highLoadTime += dtWall;
    lowLoadTime = 0;
  } else if (load < 0.25) {
    lowLoadTime += dtWall;
    highLoadTime = 0;
  } else {
    highLoadTime = 0;
    lowLoadTime = 0;
  }
  if (highLoadTime > 1 && rateIndex < SIM_RATES.length - 1) {
    rateIndex++;
    downgrades++;
    highLoadTime = 0;
  } else if (lowLoadTime > 8 && rateIndex > 0) {
    rateIndex--;
    lowLoadTime = 0;
  }
}

function tick(): void {
  const now = performance.now();
  let elapsed = (now - last) / 1000;
  last = now;
  // never try to catch up more than 100 ms (tab in background, debugger, …)
  if (elapsed > 0.1) elapsed = 0.1;
  simDebt += elapsed;
  const dt = 1 / rate();
  const t0 = performance.now();
  while (simDebt >= dt) {
    sim.step(dt);
    simDebt -= dt;
  }
  sim.tools(elapsed);
  if (sim.soiSearch.result) {
    const msg: WorkerToMain = { type: 'soiResult', result: sim.soiSearch.result };
    sim.soiSearch.result = null;
    self.postMessage(msg);
  }
  const busy = (performance.now() - t0) / 1000;
  busyAcc += busy;
  wallAcc += elapsed;
  if (wallAcc >= 0.5) {
    load = busyAcc / wallAcc;
    adaptRate(wallAcc);
    busyAcc = 0;
    wallAcc = 0;
  }
  snap = sim.snapshot(snap);
  sim.updateLights(elapsed, snap);
  while (sim.damage.events.length) {
    const ev = sim.damage.events.shift()!;
    logRec.event({ t: logRec.now, kind: ev.fatal ? 'failure' : 'damage', text: ev.title });
    const msg: WorkerToMain = { type: 'damage', ev, logT: logRec.now };
    self.postMessage(msg);
  }
  const run = pullRec.sample(snap);
  if (run) {
    const msg: WorkerToMain = { type: 'pullRun', run };
    self.postMessage(msg);
  }
  const block = logRec.sample(snap, def.warnings.lights);
  if (block) {
    const msg: WorkerToMain = { type: 'log', block };
    self.postMessage(msg, [block.data.buffer]);
  }
  if (audioPort) {
    fillFrame(audioFrame, sim, snap);
    audioPort.postMessage(audioFrame);
  }
  sinceSnapshot += elapsed;
  if (sinceSnapshot >= 1 / 60 || snap.pullFinished) {
    sinceSnapshot = 0;
    const perf: SimPerf = { rate: rate(), load, auto: autoRate, downgrades };
    const msg: WorkerToMain = { type: 'snapshot', snap, perf };
    self.postMessage(msg);
  }
}

self.onmessage = (ev: MessageEvent<MainToWorker>) => {
  const m = ev.data;
  if (m.type === 'init') {
    init(m.baseId, m.slotId, m.name, m.build);
    return;
  }
  if (!sim) return;
  switch (m.type) {
    case 'engineState':
      sim.usage.hours = m.hours;
      sim.usage.km = m.km;
      sim.damage.setWear(m.parts);
      break;
    case 'ambient':
      sim.setAmbient(m.pMbar, m.tC);
      break;
    case 'damageEnabled':
      sim.damage.enabled = m.on;
      break;
    case 'repair':
      sim.repair();
      break;
    case 'damageRestore':
      sim.damage.restore(m.load, m.stage, m.failureText, m.gearboxGear ?? 0);
      break;
    case 'stand':
      sim.setStand(m.stand);
      break;
    case 'rollerMode':
      sim.setRollerMode(m.mode);
      break;
    case 'rollerTarget':
      sim.setRollerTarget(m.kmh);
      break;
    case 'gear':
      sim.requestGear(m.gear);
      break;
    case 'clutch':
      sim.setClutch(m.pedal);
      break;
    case 'shiftMode':
      sim.setShiftMode(m.mode);
      break;
    case 'ron':
      sim.setRon(m.ron);
      break;
    case 'pullGear':
      sim.setPullGear(m.gear);
      break;
    case 'audioPort':
      audioPort = m.port;
      break;
    case 'key':
      sim.setKey(m.on);
      break;
    case 'start':
      sim.start();
      break;
    case 'stop':
      sim.stop();
      break;
    case 'pedal':
      sim.setPedal(m.value);
      break;
    case 'dynoMode':
      sim.setDynoMode(m.mode);
      break;
    case 'dynoTarget':
      sim.setDynoTarget(m.rpm);
      break;
    case 'reset':
      sim.reset(m.tempC);
      break;
    case 'rateMode':
      if (m.mode === 'auto') {
        autoRate = true;
      } else {
        autoRate = false;
        const idx = SIM_RATES.indexOf(m.mode as (typeof SIM_RATES)[number]);
        if (idx >= 0) rateIndex = idx;
      }
      break;
    case 'maps':
      for (const [id, values] of Object.entries(m.tables)) sim.ecu.maps.set(id, values);
      break;
    case 'mapPatch':
      sim.ecu.maps.set(m.id, m.values);
      break;
    case 'learn':
      sim.learner.on = m.on;
      break;
    case 'learnReset':
      sim.learner.reset();
      break;
    case 'learnGet': {
      const msg: WorkerToMain = { type: 'learnData', tableId: 'boost.vtg', sum: [...sim.learner.sum], weight: [...sim.learner.weight] };
      self.postMessage(msg);
      break;
    }
    case 'soiSearch': {
      const err = sim.soiSearch.start(sim);
      if (err) {
        const msg: WorkerToMain = { type: 'soiResult', result: { ok: false, message: err, offset: 0, rpm: 0, mg: 0, map: 1, points: [] }, error: err };
        self.postMessage(msg);
      }
      break;
    }
  }
};

