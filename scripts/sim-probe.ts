import { EngineSim } from '../src/sim/engine-sim';
import { VW_19_TDI_PD } from '../src/data/engines/vw-19-tdi-pd';

const dt = 1 / 20000;
const sim = new EngineSim(VW_19_TDI_PD);
function run(sec: number, every = 0.5, label = '') {
  const steps = Math.round(sec / dt);
  const per = Math.round(every / dt);
  for (let i = 0; i < steps; i++) {
    sim.step(dt);
    if (every > 0 && i % per === per - 1) {
      const s = sim.snapshot();
      console.log(label, `t=${s.t.toFixed(2)} ${s.runState} rpm=${s.rpm.toFixed(0)} tq=${s.torqueNm.toFixed(1)} ps=${s.powerPs.toFixed(1)} mg=${s.mg.toFixed(1)} lim=${s.limiter} boost=${s.boostBar.toFixed(2)}/${s.boostTargetBar.toFixed(2)} lam=${s.lambda.toFixed(2)} soi=${s.soiBtdc.toFixed(1)} egt=${s.egtC.toFixed(0)} iat=${s.iatC.toFixed(0)} trb=${(s.turboRpm/1000).toFixed(0)}k vtg=${s.vtgPos.toFixed(2)} pem=${(sim.turbo.pEm/1e5).toFixed(2)} rate=${s.combRate[0].toFixed(1)} pmax=${sim.cylinders[0].report.pMaxBar.toFixed(0)} oilp=${s.oilPressureBar.toFixed(1)} brake=${s.brakeTorqueNm.toFixed(0)}`);
    }
  }
}
const mode = process.argv[2] ?? 'start';
const t0 = performance.now();
sim.setKey(true);
run(0.1, 0);
sim.start();
run(3, 0.25, 'start');
if (mode === 'sweep') {
  sim.setDynoMode('hold');
  for (const r of [1000, 1250, 1500, 1750, 1900, 2250, 2500, 3000, 3500, 4000, 4250, 4500]) {
    sim.setDynoTarget(r);
    sim.setPedal(100);
    run(4, 0);
    run(0.5, 0.5, 'WOT');
  }
}
if (mode === 'blip') {
  sim.setPedal(100); run(1.5, 0.1, 'blip');
  sim.setPedal(0); run(3, 0.25, 'release');
}
if (mode === 'pull') {
  sim.setDynoMode('pull'); run(14, 0.5, 'pull');
}
console.log('wall ms', (performance.now() - t0).toFixed(0), 'sim s', sim.time.toFixed(1));
