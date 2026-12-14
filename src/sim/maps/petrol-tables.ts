import type { EngineDefinition } from '../../data/engines/types';
import type { TableSpec } from './types';

/** boost tables only exist with a charger (Builder: naturally aspirated engines have none) */
const charged = (d: EngineDefinition): boolean => d.aspiration !== 'na';

/**
 * Benzin-Kennfelder (Motronic-Struktur, vereinfacht). Reihenfolge = Anzeige-Reihenfolge.
 * Serienwerte stehen in den Motordaten unter ecu.tables[id] (src/data/engines/petrol-cal.ts baut sie).
 */
export const PETROL_TABLES: readonly TableSpec[] = [
  {
    id: 'fuel.ve', group: 'FUEL', title: 'Fuel VE', unit: '%', decimals: 1, step: 0.5, min: 20, max: 130,
    xAxis: 'rpm', yAxis: 'map',
    help: 'Füllungsgrad, mit dem das Steuergerät die Luftmasse aus Saugrohrdruck und Temperatur berechnet (Speed-Density). Passt die Tabelle nicht zum echten Motor, stimmt das Gemisch nicht: zu hoch = fett, zu niedrig = mager. Die Lambda-Regelung gleicht im Teillastbereich bis ±25 % aus (CL Trim).',
    tiles: ['rpm', 'map', 'lambda', 'cltrim', 'duty', 'soi', 'knock', 'boost'],
    quickTune: 've-lambda',
    learn: true,
  },
  {
    id: 'fuel.lambda', group: 'FUEL', title: 'Lambda-Soll', unit: 'λ', decimals: 2, step: 0.01, min: 0.7, max: 1.1,
    xAxis: 'rpm', yAxis: 'map',
    help: 'Ziel-Gemisch. 1,00 = stöchiometrisch (Kat, Teillast). Unter Volllast fetter (0,80–0,90): der Sprit kühlt Brennraum und Abgas und hält das Klopfen fern. Zu mager unter Last = heißes Abgas, Klopfen, Schmelzschaden.',
    tiles: ['rpm', 'map', 'lambda', 'egt', 'soi', 'knock', 'duty', 'boost'],
    quickTuneNone: 'Kein Messziel: das Gemisch-Ziel ist deine Entscheidung (Leistung, Temperatur, Klopfen).',
  },
  {
    id: 'fuel.warmup', group: 'FUEL', title: 'Warmlauf-Anreicherung', unit: '%', decimals: 0, step: 1, min: 0, max: 60,
    xAxis: 'coolant',
    help: 'Mehr Sprit bei kaltem Motor: ein Teil kondensiert an den kalten Wänden und verbrennt nicht. Zu wenig = ruckelt und geht aus, zu viel = fett und rußt.',
    tiles: ['coolant', 'rpm', 'lambda', 'cltrim', 'duty', 'soi', 'map', 'egt'],
    quickTuneNone: 'Kein Messziel.',
  },
  {
    id: 'fuel.crank', group: 'FUEL', title: 'Startmenge', unit: 'mg/Hub', decimals: 1, step: 0.5, min: 0, max: 120,
    xAxis: 'coolant',
    help: 'Sprit pro Hub beim Anlassen. Kalt braucht der Benziner viel mehr, weil wenig verdampft. Zu wenig = springt nicht an, zu viel = abgesoffen.',
    tiles: ['coolant', 'rpm', 'lambda', 'duty', 'soi', 'map', 'egt', 'boost'],
    quickTuneNone: 'Kein Messziel.',
  },
  {
    id: 'fuel.accel', group: 'FUEL', title: 'Beschleunigungs-Anreicherung', unit: '%', decimals: 0, step: 1, min: 0, max: 60,
    xAxis: 'dmap',
    help: 'Extra-Sprit, wenn der Saugrohrdruck schnell steigt (Gasstoß). Sonst magert der Motor kurz ab und stottert. Achse: Druckanstieg in bar/s.',
    tiles: ['rpm', 'map', 'lambda', 'cltrim', 'duty', 'soi', 'knock', 'boost'],
    quickTuneNone: 'Kein Messziel: Gasstoß im Log ansehen (Lambda-Spitze).',
  },
  {
    id: 'ign.base', group: 'IGNITION', title: 'Zündung', unit: '°v.OT', decimals: 1, step: 0.5, min: -15, max: 50,
    xAxis: 'rpm', yAxis: 'map',
    help: 'Zündzeitpunkt. Früher = mehr Druck und Drehmoment bis zum Optimum (MBT), aber irgendwann klopft der Motor. Später = sicher, aber weniger Leistung und heißeres Abgas. Die Klopfregelung nimmt pro Zylinder zurück.',
    tiles: ['rpm', 'map', 'soi', 'knock', 'pmax', 'egt', 'lambda', 'boost'],
    quickTune: 'ign-mbt',
  },
  {
    id: 'ign.iat', group: 'IGNITION', title: 'IAT-Zündkorrektur', unit: '°', decimals: 1, step: 0.5, min: -12, max: 6,
    xAxis: 'iat',
    help: 'Zündkorrektur nach Ansauglufttemperatur. Heiße Ladeluft klopft früher, deshalb wird später gezündet.',
    tiles: ['rpm', 'map', 'soi', 'knock', 'egt', 'lambda', 'boost', 'pmax'],
    quickTuneNone: 'Kein Messziel.',
  },
  {
    id: 'ign.knock', group: 'IGNITION', title: 'Klopfschwelle', unit: 'Faktor', decimals: 2, step: 0.05, min: 0.3, max: 5,
    xAxis: 'rpm',
    help: 'Ab welcher Signalstärke der Klopfsensor „Klopfen“ meldet. Niedriger = empfindlicher (nimmt öfter Zündung weg), höher = taub: echtes Klopfen bleibt unbemerkt und frisst die Kolben.',
    tiles: ['rpm', 'knock', 'soi', 'map', 'pmax', 'egt', 'lambda', 'boost'],
    quickTuneNone: 'Kein Messziel.',
  },
  {
    id: 'ign.dwell', group: 'IGNITION', title: 'Schließzeit', unit: 'ms', decimals: 1, step: 0.1, min: 0.5, max: 6,
    xAxis: 'rpm',
    help: 'Wie lange die Zündspule geladen wird. Zu kurz = zu schwacher Funke, Aussetzer unter Last. Zu lang geht bei hoher Drehzahl nicht (keine Zeit mehr zwischen den Funken).',
    tiles: ['rpm', 'soi', 'knock', 'map', 'lambda', 'egt', 'boost', 'duty'],
    quickTuneNone: 'Kein Messziel.',
  },
  {
    id: 'ign.overrun', group: 'IGNITION', title: 'Schub-Zündung', unit: '°v.OT', decimals: 1, step: 0.5, min: -30, max: 30,
    xAxis: 'rpm',
    help: 'Zündung im Schub, solange noch eingespritzt wird (unterhalb der Schubabschaltung oder wenn du sie abschaltest). Sehr spät = der Sprit brennt erst im Krümmer: es blubbert und knallt, das Abgas wird heiß.',
    tiles: ['rpm', 'soi', 'egt', 'map', 'lambda', 'knock', 'boost', 'duty'],
    quickTuneNone: 'Kein Messziel: Geschmackssache (und schlecht für Kat und Turbo).',
  },
  {
    id: 'boost.target', group: 'BOOST', title: 'Ladedruck-Soll', unit: 'bar abs', decimals: 2, step: 0.05, min: 0.9, max: 3.2,
    xAxis: 'rpm', yAxis: 'pedal',
    help: 'Ziel-Ladedruck vor der Drosselklappe (absolut). Das Wastegate regelt darauf. Mehr Druck = mehr Luft = mehr Leistung, aber mehr Klopfneigung und höhere Ladeluft-Temperatur.',
    tiles: ['rpm', 'pedal', 'boost', 'wg', 'map', 'knock', 'lambda', 'egt'],
    quickTuneNone: 'Kein Messziel: der Ladedruck ist deine Entscheidung.',
    when: charged,
  },
  {
    id: 'boost.wg', group: 'BOOST', title: 'Wastegate-Duty', unit: '% zu', decimals: 0, step: 1, min: 0, max: 100,
    xAxis: 'rpm', yAxis: 'boost',
    help: 'Vorsteuerung des Wastegate-Ventils (0 % = Wastegate offen, wenig Druck; 100 % = zu, der ganze Abgasstrom treibt die Turbine). Der Regler korrigiert um diesen Wert. Gute Vorsteuerung = schnelles Ansprechen ohne Überschwingen.',
    tiles: ['rpm', 'boost', 'wg', 'map', 'knock', 'lambda', 'egt', 'soi'],
    quickTune: 'vtg-actual',
    learn: true,
    when: charged,
  },
  {
    id: 'boost.limit', group: 'BOOST', title: 'Ladedruck-Begrenzung', unit: 'bar abs', decimals: 2, step: 0.05, min: 1.2, max: 3.4,
    xAxis: 'rpm',
    help: 'Schutzgrenze: liegt der Ladedruck länger als 0,3 s darüber, macht das Steuergerät die Drosselklappe teilweise zu und öffnet das Wastegate. Die BOOST-Lampe geht an.',
    tiles: ['rpm', 'boost', 'wg', 'map', 'knock', 'lambda', 'egt', 'soi'],
    quickTuneNone: 'Kein Messziel: das ist eine Schutzgrenze.',
    when: charged,
  },
  {
    id: 'idle.target', group: 'IDLE', title: 'Leerlauf-Soll', unit: 'rpm', decimals: 0, step: 10, min: 500, max: 1600,
    xAxis: 'coolant',
    help: 'Leerlaufdrehzahl nach Kühlmitteltemperatur. Kalt höher, damit der Kat schnell warm wird und der Motor rund läuft.',
    tiles: ['coolant', 'rpm', 'throttle', 'map', 'lambda', 'soi', 'cltrim', 'duty'],
    quickTuneNone: 'Kein Messziel.',
  },
  {
    id: 'idle.throttle', group: 'IDLE', title: 'Leerlauf-Grundstellung', unit: '%', decimals: 1, step: 0.1, min: 0, max: 15,
    xAxis: 'coolant',
    help: 'Drosselklappen-Öffnung, um die der Leerlaufregler arbeitet. Zu klein = Drehzahl sackt beim Gaswegnehmen ab, zu groß = Leerlauf zu hoch, der Regler muss dauernd zumachen.',
    tiles: ['coolant', 'rpm', 'throttle', 'map', 'lambda', 'soi', 'cltrim', 'duty'],
    quickTuneNone: 'Kein Messziel.',
  },
  {
    id: 'drive.throttle', group: 'IDLE', title: 'Fahrpedal → Drosselklappe', unit: '%', decimals: 0, step: 1, min: 0, max: 100,
    xAxis: 'rpm', yAxis: 'pedal',
    help: 'E-Gas: wie weit die Drosselklappe bei welcher Pedalstellung aufgeht. Steiler = spritziger, flacher = feiner dosierbar.',
    tiles: ['rpm', 'pedal', 'throttle', 'map', 'boost', 'lambda', 'soi', 'knock'],
    quickTuneNone: 'Kein Messziel: Fahrgefühl.',
  },
  {
    id: 'limit.rev', group: 'LIMITS', title: 'Drehzahlbegrenzer', unit: 'rpm', decimals: 0, step: 50, min: 3000, max: 9000,
    xAxis: 'coolant',
    help: 'Ab dieser Drehzahl schaltet das Steuergerät die Einspritzung ab (das typische Stottern am Begrenzer). Kalt niedriger, damit der Motor geschont wird. Zu hoch = Ventile und Pleuel leben gefährlich.',
    tiles: ['rpm', 'coolant', 'soi', 'map', 'lambda', 'egt', 'boost', 'knock'],
    quickTuneNone: 'Kein Messziel.',
  },
  {
    id: 'limit.overrun', group: 'LIMITS', title: 'Schubabschaltung ab', unit: 'rpm', decimals: 0, step: 50, min: 900, max: 9000,
    xAxis: 'coolant',
    help: 'Über dieser Drehzahl wird ohne Gas kein Sprit eingespritzt (spart Sprit, Motor bremst). Ganz hoch stellen = keine Schubabschaltung: dann zündet die Schub-Zündung, und mit später Zündung blubbert und knallt es.',
    tiles: ['rpm', 'coolant', 'soi', 'egt', 'map', 'lambda', 'boost', 'knock'],
    quickTuneNone: 'Kein Messziel.',
  },
];
