import { defaultCal, estimateCurve, gearboxRatingNm, rpmAxis } from './generate';
import { firingFor, type FiringResult } from './firing';
import { kitTurbo, machIndex, overlapDeg, strength, turboPowerKw, valveCount, veAt } from './model';
import { CRANKS, LAYOUT_CYLINDERS, displacementL, isDieselSystem, pistonSpeed, tyreRadius, type BuildCal, type BuildSpec } from './spec';

/**
 * Checks + key figures of a BuildSpec for the Builder screen.
 * red = the simulation cannot compute it (blocks "Bauen"), yellow = works but costs something,
 * info = what a setting does. Texts are plain German, numbers come from the same models the
 * generator uses.
 */

export type StepId = 'base' | 'head' | 'fuel' | 'charge' | 'flow' | 'internals' | 'gearbox' | 'build';
export type IssueLevel = 'red' | 'yellow' | 'info';

export interface Issue {
  level: IssueLevel;
  step: StepId;
  text: string;
}

export interface Figures {
  displacementL: number;
  ccPerCyl: number;
  rodRatio: number;
  pistonSpeedAtLimit: number;
  firing: FiringResult;
  /** estimated peak cylinder pressure at full load (bar) */
  pMaxEstBar: number;
  strength: ReturnType<typeof strength>;
  gearboxNm: number;
  /** quick estimate (without test run) */
  curve: { rpm: number[]; nm: number[] };
  powerPs: number;
  torqueNm: number;
  /** rpm where the turbo gives full boost (estimate), 0 for naturally aspirated */
  spoolRpm: number;
}

const PS = 1.35962;
const fmt = (v: number, d = 0): string => v.toFixed(d).replace('.', ',');

export function analyze(spec: BuildSpec, cal?: BuildCal | null): { issues: Issue[]; figures: Figures } {
  const issues: Issue[] = [];
  const red = (step: StepId, text: string) => issues.push({ level: 'red', step, text });
  const yellow = (step: StepId, text: string) => issues.push({ level: 'yellow', step, text });
  const info = (step: StepId, text: string) => issues.push({ level: 'info', step, text });
  const diesel = spec.fuel === 'diesel';
  const n = spec.cylinders;
  const liters = displacementL(spec);
  const ccPerCyl = (liters * 1000) / n;
  const st = strength(spec);
  const firing = firingFor(spec);
  const rodRatio = spec.strokeMm / 2 / spec.conrodMm;
  const spLimit = pistonSpeed(spec.strokeMm, spec.revLimit);
  const na = spec.charge.type === 'na';
  const boostAbs = na ? 1 : 1 + spec.charge.boostBar;

  // ---------------------------------------------------------------- 1 Grundmotor
  if (!LAYOUT_CYLINDERS[spec.layout].includes(n)) red('base', `${spec.layout === 'V' ? 'V-Motoren' : 'Reihenmotoren'} gibt es im Builder mit ${LAYOUT_CYLINDERS[spec.layout].join(', ')} Zylindern.`);
  if (!CRANKS.some((c) => c.id === spec.crank && c.layout === spec.layout && c.cylinders === n)) red('base', 'Die Kurbelwelle passt nicht zu Bauform und Zylinderzahl.');
  const sb = spec.strokeMm / spec.boreMm;
  if (sb > 2.0) red('base', `Hub/Bohrung ${fmt(sb, 2)}: So einen Langhuber kann man nicht bauen (Kolben zu schmal für den Weg).`);
  if (sb < 0.55) red('base', `Hub/Bohrung ${fmt(sb, 2)}: Extrem kurzer Hub, der Brennraum wird zur flachen Scheibe – nicht rechenbar.`);
  if (spec.conrodMm < 1.45 * spec.strokeMm) red('base', `Pleuel ${spec.conrodMm} mm ist zu kurz für ${spec.strokeMm} mm Hub: Der Kolben würde an die Kurbelwange schlagen (mindestens ${Math.ceil(1.45 * spec.strokeMm)} mm).`);
  else if (rodRatio > 0.335) yellow('base', `Kurzes Pleuel (Pleuelverhältnis ${fmt(rodRatio, 2)}): mehr Seitenkraft am Kolben, mehr Reibung und Verschleiß.`);
  if (ccPerCyl < 120) red('base', `${fmt(ccPerCyl)} cm³ pro Zylinder sind zu wenig, das läuft so nicht.`);
  if (ccPerCyl > 1500) red('base', `${fmt(ccPerCyl)} cm³ pro Zylinder sind zu viel: Flammweg zu lang, das rechnet die Simulation nicht mehr sinnvoll.`);
  if (diesel && spec.compressionRatio < 14) red('base', `Verdichtung ${fmt(spec.compressionRatio, 1)}:1 ist für einen Diesel zu wenig: Die Luft wird nicht heiß genug, der Sprit zündet nicht.`);
  if (diesel && spec.compressionRatio > 24) red('base', `Verdichtung ${fmt(spec.compressionRatio, 1)}:1 – mehr als 24:1 baut niemand, der Brennraum ist dann nur noch ein Spalt.`);
  if (!diesel && spec.compressionRatio < 7) red('base', `Verdichtung ${fmt(spec.compressionRatio, 1)}:1 ist für einen Benziner zu niedrig (Wirkungsgrad im Keller, das rechnet die Simulation nicht).`);
  if (!diesel && spec.compressionRatio > 14.5) red('base', `Verdichtung ${fmt(spec.compressionRatio, 1)}:1 – damit klopft jeder Benziner sofort durch, das ist kein Motor mehr.`);
  if (diesel && spec.compressionRatio < 15.5) yellow('base', `Niedrige Diesel-Verdichtung (${fmt(spec.compressionRatio, 1)}:1): Kaltstart schwer, braucht lange Glühzeit.`);
  if (!firing.ok) red('base', firing.error ?? 'Die Zündfolge passt nicht.');
  else if (!firing.even) yellow('base', `Ungleiche Zündabstände (${firing.intervals.map((v) => fmt(v)).join(' / ')}°): rauerer Lauf, klingt eigen.`);
  else info('base', `Zündabstand gleichmäßig ${fmt(firing.intervals[0])}°.`);
  if (spLimit > (diesel ? 17 : 22)) yellow('base', `Kolbengeschwindigkeit ${fmt(spLimit, 1)} m/s bei ${spec.revLimit} rpm: hohe Massenkräfte und Verschleiß.`);

  // ---------------------------------------------------------------- 2 Kopf
  const { inN, exN } = valveCount(spec.head.valves);
  const fit = inN * spec.head.intakeValveMm + exN * spec.head.exhaustValveMm;
  const allowed = { 2: 0.9, 3: 1.25, 4: 1.55, 5: 1.85 }[spec.head.valves] * spec.boreMm;
  if (fit > allowed * 1.08) red('head', `Die Ventile passen nicht in die Bohrung (${fmt(fit, 1)} mm Teller auf ${fmt(spec.boreMm, 1)} mm Bohrung). Kleinere Ventile oder mehr Bohrung.`);
  else if (fit > allowed) yellow('head', 'Ventile sehr groß für die Bohrung: kaum Steg dazwischen, der Kopf kann reißen.');
  const zLimit = machIndex(spec, spLimit);
  if (zLimit > 0.66) yellow('head', `Ventile zu klein für ${spec.revLimit} rpm (Mach-Index ${fmt(zLimit, 2)}): Die Füllung bricht oben raus ein.`);
  for (const [cam, label] of [[spec.head.intake, 'Einlass'], [spec.head.exhaust, 'Auslass']] as const) {
    const d = label === 'Einlass' ? spec.head.intakeValveMm : spec.head.exhaustValveMm;
    if (cam.liftMm / d > 0.4) yellow('head', `${label}-Hub ${fmt(cam.liftMm, 1)} mm ist sehr viel für ${fmt(d, 1)} mm Teller: bringt kaum noch Fluss, belastet die Federn.`);
  }
  const ov = overlapDeg(spec);
  if (ov > 50) yellow('head', `Ventilüberschneidung ${fmt(ov)}°: unruhiger Leerlauf, wenig Unterdruck – klingt aber nach Rennnocke.`);
  if (spec.revLimit > st.valveFloatRpm) yellow('head', `Ventilfedern schaffen nur ~${st.valveFloatRpm} rpm, Begrenzer steht auf ${spec.revLimit}: Ventile flattern und treffen den Kolben (straffere Federn oder weniger Hub).`);

  // ---------------------------------------------------------------- 3 Einspritzung
  const sys = spec.injection.system;
  if (diesel !== isDieselSystem(sys)) red('fuel', 'Das Einspritzsystem passt nicht zum Kraftstoff.');
  const veMax = Math.max(...rpmAxis(spec).filter((r) => r <= spec.revLimit).map((r) => veAt(spec, r)));
  const airMgMax = (veMax * ((boostAbs * 1e5) / (287 * 320)) * (ccPerCyl / 1e6)) * 1e6;
  if (diesel) {
    const need = airMgMax / (14.5 * 1.3);
    if (spec.injection.size < need * 0.8) yellow('fuel', `Düsen/Pumpe zu klein: max. ${fmt(spec.injection.size)} mg/Hub, die Luft reicht für ~${fmt(need)} mg. Leistung durch die Einspritzmenge begrenzt.`);
  } else {
    // fuel flow at the estimated peak power: BSFC ~ 300 g/kWh, injector duty at the limiter
    const est = estimateCurve(spec, cal ?? defaultCal(spec));
    const kw = Math.max(...est.nm.map((v, i) => (v * est.rpm[i] * Math.PI) / 30 / 1000));
    const mgPerMs = (spec.injection.size * 0.745) / 60;
    const fuelGs = (kw * 300) / 3600;
    const perCylMs = 120000 / spec.revLimit;
    const duty = (fuelGs * 1000 / (n * spec.revLimit / 120) / mgPerMs) / perCylMs;
    if (duty > 0.85) yellow('fuel', `Einspritzventile zu klein: bei Volllast ~${fmt(duty * 100)} % offen. Über 90 % magert der Motor ab (FUEL-Leuchte).`);
  }

  // ---------------------------------------------------------------- 4 Aufladung
  let spoolRpm = 0;
  if (!na) {
    const t = kitTurbo(spec.charge.compressorMm, spec.charge.turbine, !diesel, spec.charge.intercooler);
    const flowCap = (t.flowRef ?? 0.17) * (spec.charge.type === 'register' ? 1 + (spec.charge.compressor2Mm / spec.charge.compressorMm) ** 2 : 1) * 1.1;
    const rPow = spec.revLimit * 0.85;
    const mAt = (veAt(spec, rPow) * ((boostAbs * 1e5) / (287 * 320)) * (liters / 1000) * rPow) / 120;
    if (mAt > flowCap * 1.15) yellow('charge', `Lader zu klein: Bei ${Math.round(rPow / 100) * 100} rpm will der Motor ~${fmt(mAt * 1000)} g/s Luft, der Verdichter schafft ~${fmt(flowCap * 1000)} g/s. Oben raus fällt der Ladedruck ab.`);
    const curve = defaultCal(spec).boostFull;
    const axis = rpmAxis(spec);
    const iFull = curve.findIndex((b) => b >= 1 + spec.charge.boostBar * 0.9);
    spoolRpm = iFull >= 0 ? axis[iFull] : axis[axis.length - 1];
    if (spoolRpm > 0.55 * spec.revLimit) yellow('charge', `Großer Lader für den Hubraum: Voller Ladedruck erst ab ~${spoolRpm} rpm (Turboloch).`);
    if (spec.charge.intercooler === 'none' && spec.charge.boostBar > 0.5) yellow('charge', 'Ohne Ladeluftkühler wird die verdichtete Luft heiß: weniger Füllung, mehr Klopfen und Abgastemperatur.');
    if (!diesel && spec.compressionRatio > 10.5 && spec.charge.boostBar > 0.8) yellow('charge', `Verdichtung ${fmt(spec.compressionRatio, 1)}:1 mit ${fmt(spec.charge.boostBar, 1)} bar Ladedruck: Der Benziner klopft, der Prüflauf muss die Zündung weit zurücknehmen.`);
    if (spec.charge.boostBar > 0 && turboPowerKw(spec.charge.compressorMm) < 20) info('charge', 'Sehr kleiner Lader.');
    if (!diesel && (spec.charge.type === 'register' || spec.charge.eBooster)) red('charge', 'Register-Biturbo und E-Verdichter gibt es im Builder bisher nur beim Diesel (die Benzin-Steuerung dafür fehlt noch).');
  } else if (spec.charge.eBooster) red('charge', 'Ein E-Verdichter braucht einen Turbo dahinter.');
  if (!diesel && na && spec.compressionRatio > 12) yellow('charge', `Sauger mit ${fmt(spec.compressionRatio, 1)}:1 braucht guten Sprit: unter ROZ 98 klopft er.`);

  // peak pressure estimate: compression end pressure × combustion rise
  const pComp = boostAbs * Math.pow(spec.compressionRatio, 1.32);
  const pMaxEst = Math.round(pComp * (diesel ? 1.45 : 2.3) * (diesel ? 1 : Math.min(1, 9.5 / spec.compressionRatio + 0.1)));
  const pLimit = Math.min(st.rodFatigueBar, st.gasketBar);
  if (pMaxEst > pLimit) {
    yellow('internals', `Verdichtung ${fmt(spec.compressionRatio, 1)}:1 mit ${fmt(boostAbs, 1)} bar abs → Spitzendruck ~${pMaxEst} bar, ${st.gasketBar < st.rodFatigueBar ? `die Kopfdichtung hält ~${st.gasketBar}` : `die Pleuel halten ~${st.rodFatigueBar}`} bar. Der Prüflauf nimmt Spritzbeginn/Zündung zurück.`);
  }

  // ---------------------------------------------------------------- 5 Ansaugung + Abgas
  if (!diesel) {
    const need = 22 * Math.sqrt(liters * (spec.revLimit / 6500));
    if (spec.intake.throttleMm < need * (na ? 1.15 : 0.95)) yellow('flow', `Drosselklappe ${spec.intake.throttleMm} mm ist klein für ${fmt(liters, 1)} l: oben raus fehlt Luft.`);
  }
  const pipeNeed = Math.sqrt(liters * boostAbs * (spec.revLimit / 6000)) * 30 / (spec.layout === 'V' ? 1.41 : 1);
  if (spec.exhaust.pipeMm < pipeNeed * 0.85) yellow('flow', `Auspuff ${spec.exhaust.pipeMm} mm ist eng für die Leistung: Gegendruck kostet oben raus.`);

  // ---------------------------------------------------------------- 6 Innereien
  if (spec.revLimit > st.rodMaxRpm) yellow('internals', `Die ${spec.internals.rods === 'stock' ? 'Serien-' : ''}Pleuel/Kurbelwelle halten die Massenkräfte nur bis ~${st.rodMaxRpm} rpm, der Begrenzer steht auf ${spec.revLimit}.`);
  if (spec.revLimit < spec.idleRpm + 1500) red('internals', 'Der Drehzahlbegrenzer muss mindestens 1500 rpm über dem Leerlauf liegen.');

  // ---------------------------------------------------------------- 7 Getriebe + Auto
  const g = spec.drivetrain.gears;
  if (g.length < 4 || g.length > 8) red('gearbox', 'Das Getriebe braucht 4 bis 8 Gänge.');
  if (g.some((v, i) => !(v > 0.3 && v < 6) || (i > 0 && v >= g[i - 1]))) red('gearbox', 'Die Übersetzungen müssen von Gang zu Gang kleiner werden (zwischen 6,0 und 0,3).');
  if (!(spec.drivetrain.finalDrive > 1.5 && spec.drivetrain.finalDrive < 6)) red('gearbox', 'Die Achsübersetzung muss zwischen 1,5 und 6 liegen.');
  if (tyreRadius(spec.drivetrain.tyre) === null) red('gearbox', 'Reifengröße bitte wie "225/45 R17" angeben.');
  const gearboxNm = gearboxRatingNm(spec);
  const est = estimateCurve(spec, cal ?? defaultCal(spec));
  const tMax = Math.max(...est.nm);
  if (tMax > gearboxNm * 1.05) yellow('gearbox', `Das Getriebe ist für ~${gearboxNm} Nm gebaut, der Motor schafft ~${fmt(tMax)} Nm. Das Steuergerät begrenzt das Drehmoment${na ? ' nicht (Sauger) – die Kupplung rutscht' : ''}.`);
  if (spec.drivetrain.drive === 'fwd' && spec.drivetrain.mount !== 'transverse') red('gearbox', 'Frontantrieb gibt es im Builder nur mit quer eingebautem Motor.');
  if (spec.drivetrain.drive === 'rwd' && spec.drivetrain.mount !== 'longitudinal') red('gearbox', 'Heckantrieb gibt es nur mit längs eingebautem Motor.');

  let iP = 0;
  let iT = 0;
  for (let i = 0; i < est.rpm.length; i++) {
    if (est.nm[i] * est.rpm[i] > est.nm[iP] * est.rpm[iP]) iP = i;
    if (est.nm[i] > est.nm[iT]) iT = i;
  }
  const curve = cal && cal.curve.rpm.length ? cal.curve : est;
  const powerPs = cal && cal.rated.powerKw ? cal.rated.powerKw * PS : (est.nm[iP] * est.rpm[iP] * Math.PI) / 30 / 1000 * PS;
  const torqueNm = cal && cal.rated.torqueNm ? cal.rated.torqueNm : est.nm[iT];
  return {
    issues,
    figures: {
      displacementL: liters,
      ccPerCyl,
      rodRatio,
      pistonSpeedAtLimit: spLimit,
      firing,
      pMaxEstBar: pMaxEst,
      strength: st,
      gearboxNm,
      curve,
      powerPs: Math.round(powerPs),
      torqueNm: Math.round(torqueNm),
      spoolRpm,
    },
  };
}

export const canBuild = (issues: readonly Issue[]): boolean => !issues.some((i) => i.level === 'red');
