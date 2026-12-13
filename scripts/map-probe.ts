import { VW_19_TDI_PD as def } from '../src/data/engines/vw-19-tdi-pd';
import { EngineSim } from '../src/sim/engine-sim';
const dt = 1 / 20000;
function run(sim: EngineSim, s: number) { for (let i = 0; i < s / dt; i++) sim.step(dt); }
function point(edit: (sim: EngineSim) => void, rpm: number, pedal: number) {
  const sim = new EngineSim(def);
  sim.setKey(true); run(sim, 0.05); sim.start(); run(sim, 2.5);
  edit(sim);
  sim.setDynoMode('hold'); sim.setDynoTarget(rpm); sim.setPedal(pedal); run(sim, 5);
  const s = sim.snapshot();
  return `tq=${s.torqueNm.toFixed(1)} mg=${s.mg.toFixed(1)}/${s.mgActual.toFixed(1)} lam=${s.lambda.toFixed(2)} egt=${s.egtC.toFixed(0)} pmax=${s.pMaxBar.toFixed(0)} rate=${s.combRateMax.toFixed(1)} boost=${s.mapBarAbs.toFixed(2)} egr=${s.egrPct.toFixed(0)} vtg=${(100-s.vtgPos*100).toFixed(0)}/${s.vtgPilotPct.toFixed(0)} pem=${(sim.turbo.pEm/1e5).toFixed(2)} trb=${(s.turboRpm/1000).toFixed(0)}k prot=${s.boostProtect?'B':''}${s.egtProtect?'E':''}${s.injectorLimit?'I':''}`;
}
const add = (id: string, d: number) => (sim: EngineSim) => { const t = sim.ecu.maps.byId.get(id)!; for (let i = 0; i < t.v.length; i++) t.v[i] += d; };
const mul = (id: string, f: number) => (sim: EngineSim) => { const t = sim.ecu.maps.byId.get(id)!; for (let i = 0; i < t.v.length; i++) t.v[i] *= f; };
const set = (id: string, v: number) => (sim: EngineSim) => sim.ecu.maps.byId.get(id)!.v.fill(v);
const none = () => {};
console.log('WOT2000 serie   ', point(none, 2000, 100));
console.log('WOT2000 soi+6   ', point(add('timing.soi', 6), 2000, 100));
console.log('WOT2000 soi-4   ', point(add('timing.soi', -4), 2000, 100));
console.log('WOT2000 dur*1.2 ', point(mul('fuel.duration', 1.2), 2000, 100));
console.log('WOT2000 tq*1.2  ', point(mul('fuel.torque', 1.2), 2000, 100));
console.log('WOT2000 boost+.3', point(add('boost.target', 0.3), 2000, 100));
console.log('WOT2000 pilot0  ', point(set('timing.pilot', 0), 2000, 100));
console.log('P20 1500 serie  ', point(none, 1500, 20));
console.log('P20 1500 egr0   ', point(set('egr.rate', 0), 1500, 20));
console.log('P20 1500 egr45  ', point(set('egr.rate', 45), 1500, 20));
console.log('P20 1500 pilot0 ', point(set('timing.pilot', 0), 1500, 20));
console.log('WOT2000 extreme ', point((s) => { set('fuel.torque', 75)(s); set('fuel.smoke', 75)(s); mul('fuel.duration', 1.6)(s); set('boost.target', 3.2)(s); set('boost.vtg', 100)(s); add('timing.soi', 15)(s); }, 2000, 100));
console.log('WOT2000 boost+.1', point(add('boost.target', 0.1), 2000, 100));
console.log('WOT2000 boost+.2', point(add('boost.target', 0.2), 2000, 100));
console.log('WOT3000 boost+.3', point(add('boost.target', 0.3), 3000, 100));
console.log('WOT3000 serie   ', point(none, 3000, 100));
console.log('P60 2000 serie  ', point(none, 2000, 60));
console.log('P60 2000 soi+6  ', point(add('timing.soi', 6), 2000, 60));
