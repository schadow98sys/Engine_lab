import type { TableSpec } from './types';

/**
 * Diesel-Kennfelder (EDC-Struktur, vereinfacht). Die Reihenfolge ist die Anzeige-Reihenfolge.
 * Die Serienwerte stehen in den Motordaten unter ecu.tables[id].
 */
export const DIESEL_TABLES: readonly TableSpec[] = [
  {
    id: 'fuel.demand', group: 'FUEL', title: 'Fahrerwunsch', unit: 'mg/Hub', decimals: 1, step: 0.5, min: 0, max: 75,
    xAxis: 'rpm', yAxis: 'pedal',
    help: 'Wie viel Diesel pro Hub der Fahrer mit dem Pedal anfordert. Danach greifen noch Drehmoment- und Rauchbegrenzer. Mehr Menge = mehr Drehmoment, mehr Abgastemperatur, mehr Rauch.',
    tiles: ['rpm', 'pedal', 'mg', 'lambda', 'boost', 'egt', 'soi', 'pmax'],
    quickTune: 'lambda',
  },
  {
    id: 'fuel.torque', group: 'FUEL', title: 'Drehmomentbegrenzer', unit: 'mg/Hub', decimals: 1, step: 0.5, min: 0, max: 75,
    xAxis: 'rpm',
    help: 'Maximale Menge pro Drehzahl. Das ist beim Diesel der Deckel für die Volllast: hier wird beim Chiptuning das meiste Drehmoment geholt.',
    tiles: ['rpm', 'mg', 'lambda', 'boost', 'egt', 'soi', 'pmax', 'vtg'],
    quickTuneNone: 'Kein Messziel: die Volllast stellst du mit „Fix from pull“ ein.',
    fixFromPull: true,
  },
  {
    id: 'fuel.smoke', group: 'FUEL', title: 'Rauchbegrenzer', unit: 'mg/Hub', decimals: 1, step: 0.5, min: 0, max: 75,
    xAxis: 'rpm', yAxis: 'air',
    help: 'Maximale Menge abhängig von der gemessenen Luftmasse. Verhindert schwarzen Rauch, wenn der Turbo noch keinen Druck hat. Zu hoch = Rauchwolke und hohe Abgastemperatur.',
    tiles: ['rpm', 'air', 'mg', 'lambda', 'boost', 'egt', 'soi', 'vtg'],
    quickTune: 'lambda',
    fixFromPull: true,
  },
  {
    id: 'fuel.duration', group: 'FUEL', title: 'PD-Timing (Dauer)', unit: '°KW', decimals: 1, step: 0.2, min: 0, max: 60,
    xAxis: 'rpm', yAxis: 'mg',
    help: 'Einspritzdauer, mit der das Pumpe-Düse-Element die Wunschmenge liefern soll. Die Simulation rechnet daraus die echte Ist-Menge: längere Dauer = mehr Diesel als angefordert, späteres Brennende, höhere Abgastemperatur.',
    tiles: ['rpm', 'mg', 'duration', 'lambda', 'egt', 'soi', 'boost', 'pmax'],
    quickTune: 'duration-match',
  },
  {
    id: 'timing.soi', group: 'TIMING', title: 'Spritzbeginn', unit: '°v.OT', decimals: 1, step: 0.5, min: -6, max: 28,
    xAxis: 'rpm', yAxis: 'mg',
    help: 'Wann eingespritzt wird (Grad vor dem oberen Totpunkt). Früher = höherer Spitzendruck, besserer Wirkungsgrad, kühleres Abgas, aber härteres Nageln. Später = weicher und leiser, aber heißeres Abgas.',
    tiles: ['rpm', 'mg', 'soi', 'pmax', 'egt', 'lambda', 'boost', 'pilot'],
    quickTune: 'soi-mbt',
  },
  {
    id: 'timing.pilot', group: 'TIMING', title: 'Pilot-Abstand', unit: '°KW', decimals: 1, step: 0.5, min: 0, max: 20,
    xAxis: 'rpm', yAxis: 'mg',
    help: 'Abstand der Voreinspritzung vor der Haupteinspritzung. Die Voreinspritzung wärmt den Brennraum vor, dadurch nagelt der Motor weicher. 0 = Voreinspritzung aus (hart und laut).',
    tiles: ['rpm', 'mg', 'pilot', 'soi', 'pmax', 'egt', 'lambda', 'boost'],
    quickTuneNone: 'Kein Messziel: Pilot-Abstand ist eine Abwägung zwischen Geräusch und Verbrauch.',
  },
  {
    id: 'boost.target', group: 'BOOST', title: 'Ladedruck-Soll', unit: 'bar abs', decimals: 2, step: 0.05, min: 0.9, max: 3.2,
    xAxis: 'rpm', yAxis: 'mg',
    help: 'Ziel-Ladedruck (absolut, 1,0 = Umgebungsdruck). Der VTG-Regler versucht diesen Druck zu erreichen. Mehr Druck = mehr Luft = mehr Menge möglich ohne Rauch, aber mehr Abgasgegendruck.',
    tiles: ['rpm', 'mg', 'boost', 'vtg', 'lambda', 'egt', 'air', 'pmax'],
    quickTuneNone: 'Kein Messziel: der Ladedruck ist deine Entscheidung.',
  },
  {
    id: 'boost.vtg', group: 'BOOST', title: 'VTG-Vorsteuerung', unit: '% zu', decimals: 0, step: 1, min: 0, max: 100,
    xAxis: 'rpm', yAxis: 'mg',
    help: 'Grundstellung der verstellbaren Turbinenschaufeln (0 % = ganz offen, 100 % = ganz zu). Der Regler korrigiert nur noch um diesen Wert herum. Gute Vorsteuerung = schnelles Ansprechen ohne Überschwingen.',
    tiles: ['rpm', 'mg', 'vtg', 'boost', 'lambda', 'egt', 'air', 'soi'],
    quickTune: 'vtg-actual',
    learn: true,
  },
  {
    id: 'boost.limit', group: 'BOOST', title: 'Ladedruck-Begrenzung', unit: 'bar abs', decimals: 2, step: 0.05, min: 1.2, max: 3.4,
    xAxis: 'rpm',
    help: 'Schutzgrenze: liegt der Ladedruck länger als 0,5 s darüber, nimmt das Steuergerät Menge weg und die BOOST-Lampe geht an.',
    tiles: ['rpm', 'boost', 'vtg', 'mg', 'lambda', 'egt', 'air', 'pmax'],
    quickTuneNone: 'Kein Messziel: das ist eine Schutzgrenze.',
  },
  {
    id: 'egr.rate', group: 'EMISSION', title: 'AGR-Rate', unit: '%', decimals: 0, step: 1, min: 0, max: 50,
    xAxis: 'rpm', yAxis: 'mg',
    help: 'Anteil Abgas, der wieder angesaugt wird (Abgasrückführung). Mehr AGR = weniger Sauerstoff, weichere und leisere Verbrennung, aber weniger Luft und mehr Rauch.',
    tiles: ['rpm', 'mg', 'egr', 'lambda', 'air', 'pmax', 'egt', 'boost'],
    quickTuneNone: 'Kein Messziel: AGR ist eine Abwägung zwischen Geräusch und Rauch.',
  },
  {
    id: 'start.glow', group: 'START / IDLE', title: 'Glühzeit', unit: 's', decimals: 1, step: 0.5, min: 0, max: 20,
    xAxis: 'coolant',
    help: 'Wie lange die Glühkerzen vor dem Start vorglühen. Zu kurz bei Kälte = langes Orgeln und Aussetzer.',
    tiles: ['coolant', 'rpm', 'mg', 'egt', 'lambda', 'soi', 'boost', 'pmax'],
    quickTuneNone: 'Kein Messziel.',
  },
  {
    id: 'start.mg', group: 'START / IDLE', title: 'Startmenge', unit: 'mg/Hub', decimals: 1, step: 0.5, min: 0, max: 40,
    xAxis: 'coolant',
    help: 'Einspritzmenge beim Anlassen. Zu wenig = springt schlecht an, zu viel = Rauchwolke beim Start.',
    tiles: ['coolant', 'rpm', 'mg', 'egt', 'lambda', 'soi', 'boost', 'pmax'],
    quickTuneNone: 'Kein Messziel.',
  },
  {
    id: 'idle.target', group: 'START / IDLE', title: 'Leerlauf-Soll', unit: 'rpm', decimals: 0, step: 10, min: 600, max: 1200,
    xAxis: 'coolant',
    help: 'Leerlaufdrehzahl abhängig von der Kühlmitteltemperatur. Kalt etwas höher, damit er rund läuft und schneller warm wird.',
    tiles: ['coolant', 'rpm', 'mg', 'egt', 'lambda', 'soi', 'boost', 'pmax'],
    quickTuneNone: 'Kein Messziel.',
  },
];
