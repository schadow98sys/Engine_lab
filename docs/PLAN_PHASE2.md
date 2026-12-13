# Plan Phase 2 – Tune-Screen (Diesel-Kennfelder) + neues 3D-Modell

Stand: 2026-12-13 · Status: **OK von Florian am 2026-12-13**, Antworten siehe §10

Grundlage: `SPEC.md`, `CLAUDE.md`, Referenzen `reference/ref-844x390-tune-grid.png`,
`reference/ref-844x390-tune-3d.png`, `reference/ref-844x390-dyno.png`.

---

## 1. Ziel der Phase

1. Tune-Screen (Grid + 3D) für den 1.9 TDI PD mit **echten Diesel-Kennfeldern**.
2. Ein Kennfeld-System, das pro Kraftstoffart automatisch den passenden Tabellensatz
   liefert (Diesel jetzt, Benziner später ohne Umbau).
3. Jede Änderung wirkt **sofort** in Physik und Sound.
4. Werkzeuge, Mehrfachauswahl per Finger, Undo/Redo, Quick tune, Fix from pull, Apply learn.
5. Maps speichern/umschalten/exportieren/importieren.
6. Schutzgrenzen + Warnleuchten statt Schadensmodell (das kommt in Phase 3).
7. 3D-Motor und Prüfstand komplett neu, deutlich hochwertiger (Ziel: Referenz-Look).

Nicht in Phase 2: Schaden, Logs/Dyno-Blatt (Phase 3), Garage/Builder (Phase 4),
Benzin-Tabellen mit Physik (kommen mit dem ersten Benziner in Phase 4).

---

## 2. Kennfeld-System (Architektur)

### 2.1 Datenmodell (`src/sim/maps/`)

```ts
type TableId = string;                    // z. B. 'diesel.soi'
interface AxisDef  { id: 'rpm'|'pedal'|'mg'|'coolant'|'boost'|...; label; unit; values: number[] }
interface TableDef {
  id: TableId; group: 'FUEL'|'TIMING'|'BOOST'|'EMISSION'|'START/IDLE';
  title; unit; decimals; step;            // step = Schrittweite für − / +
  x: AxisDef; y?: AxisDef;                // y fehlt = 1D-Kurve
  min; max;                               // harte Grenzen pro Zelle
  live: (s: SimSnapshot) => {x, y?};      // woher der Live-Cursor kommt
  liveTiles: TileId[];                    // welche Kacheln oben angezeigt werden
  quickTune?: QuickTuneId;                // optional, sonst Button deaktiviert + Grund
}
interface MapSet { id; name; engineId; schema: 2; readOnly: boolean;
                   tables: Record<TableId, number[]>; created; modified }
```

- `src/sim/maps/diesel-tables.ts` – Tabellen-Definitionen für Diesel (Liste 2.2).
- `src/sim/maps/petrol-tables.ts` – **nur Definitionen** (VE, Zündung, Lambda-Soll, Ladedruck,
  Leerlauf, Drehzahlbegrenzer) mit Flag `available: false`. Werden im UI nicht angezeigt,
  solange es keinen Benziner gibt. Damit ist bewiesen, dass die Auswahl über `engine.fuel`
  läuft und nicht hart verdrahtet ist (Unit-Test).
- `tablesFor(engine)` wählt den Satz über `engine.fuel`.
- Die Serien-Werte kommen weiter aus `src/data/engines/vw-19-tdi-pd.ts`; daraus wird die Map
  **„Serie“** erzeugt.

### 2.2 Diesel-Tabellen für den 1.9 TDI PD

| Gruppe | Tabelle | Achsen | Einheit | Wirkung in Physik / Sound |
|---|---|---|---|---|
| FUEL | **Fahrerwunsch** (Einspritzmenge) | rpm × Pedal | mg/Hub | Menge → Drehmoment, EGT, Rauch; Sound: Pulsstärke/Lautheit |
| FUEL | **Drehmomentbegrenzer** | rpm | mg/Hub | Deckel der Volllastmenge |
| FUEL | **Rauchbegrenzer** | rpm × Ladedruck | mg/Hub (aus Luftmasse & λmin) | Menge bei wenig Luft; zu fett → Rauch, EGT ↑ |
| TIMING | **Spritzbeginn** | rpm × mg | °v.OT | früher = höherer Spitzendruck, mehr Wirkungsgrad, lauteres Nageln, EGT ↓; später = weicher, EGT ↑ |
| TIMING | **PD-Timing** (Einspritzdauer) | rpm × mg | °KW | siehe 2.3 |
| TIMING | **Pilot-Abstand** (optional, Frage 2) | rpm × mg | °KW | Pilot→Main-Abstand: weniger = weicher, mehr = härter |
| BOOST | **Ladedruck-Soll** | rpm × mg | bar (absolut) | Ziel für VTG-Regler |
| BOOST | **VTG-Vorsteuerung** | rpm × mg | % geschlossen | Grundstellung, Regler arbeitet drum herum; Sound: Turbopfeifen/Schnaufen |
| BOOST | **Ladedruck-Begrenzung** | rpm | bar (absolut) | Notabschaltung → Menge runter + BOOST-Leuchte |
| EMISSION | **AGR-Rate** | rpm × mg | % | **neu in der Physik**: weniger Frischluft, weichere Verbrennung (Nageln leiser), mehr Rauch, EGT leicht ↑ |
| START/IDLE | **Glühzeit** | Kühlmittel °C | s | Startbereitschaft, kalt ohne Glühen = langes Orgeln/Aussetzer |
| START/IDLE | **Startmenge** | Kühlmittel °C | mg/Hub | Menge beim Anlassen |
| START/IDLE | **Leerlauf-Soll** | Kühlmittel °C | 1/min | ersetzt das bisherige feste 880/980 |

Achsen bleiben grob wie im Serienstand (14 Drehzahl-Stützstellen), Lastachsen 8–11 Stufen.
Alle Zahlen bleiben physikalisch plausibel (Serie = 105 PS / 250 Nm wie in Phase 1).

### 2.3 PD-Timing – wie ich es umsetzen will

Beim echten PD-Steuergerät steht in der Tabelle „Einspritzdauer“ (°KW), welche Dauer für eine
Wunschmenge nötig ist. Wer die Dauer ändert, ändert real die eingespritzte Menge –
genau so wird es auch hier gebaut:

- Die Simulation berechnet die **tatsächliche Menge** aus Dauer × Durchfluss des PD-Elements
  (abhängig von Einspritzdruck/Drehzahl, gedeckelt auf das Maximum des Pumpe-Düse-Elements).
- Serie: Dauer-Tabelle ist so kalibriert, dass Wunsch = Ist (±2 %).
- Länger = mehr Ist-Menge als Wunsch (das klassische „Dauer anheben“ beim Chiptuning),
  dazu späteres Brennende → EGT ↑, Rauch ↑.
- Angezeigt: Wunsch-mg und Ist-mg getrennt.

### 2.4 Live-Weg: UI → Worker → Physik + Sound

1. UI-Werkzeug ändert Zellen der aktiven Map (Main Thread, Undo-Eintrag).
2. Nachricht `mapPatch {tableId, data: Float32Array}` an den Worker (Transfer, keine Kopie).
3. Worker übernimmt in die **Live-Map** des ECU (vorallozierte Arrays, keine Allokation pro Tick).
   Alle ECU-Lookups lesen nur noch aus der Live-Map, nicht mehr aus `def.ecu`.
4. Physik ändert sich ab dem nächsten Arbeitsspiel. Der Sound folgt automatisch, weil er schon
   heute aus Brennrate, Zylinderdruck, Ladedruck, VTG und Turbodrehzahl der Sim gespeist wird
   (früher Spritzbeginn → höhere Brennrate → härteres Nageln).
5. Neu im Audio-Frame: AGR-Rate (dämpft Nageln), Pilot an/aus (ändert Anschlag), Rauch-Index
   (minimal dunklerer Auspuff bei sehr fett). Alles weiter geglättet.

Prüfung: Unit-Test „Spritzbeginn +6° → mehr Drehmoment, höherer Spitzendruck, EGT niedriger,
Nagel-Amplitude im Offline-Render höher“; analog für Menge, Ladedruck, AGR.

---

## 3. Tune-Screen UI (844×390)

Aufbau nach Referenz `ref-844x390-tune-grid.png`, rechts bleibt die Bedienleiste (KEY/START,
Dyno, Gas) – man muss ja beim Tunen Gas geben können.

```
┌Nav┬ Kopfzeile (Motor · Map-Umschalter · Leuchten · RUN · X-ray · View) ───────┬Ctrl┐
│   │ Tabellenliste │ Titel „Spritzbeginn °v.OT“ (?)   Follow · Learn · Grid|3D │    │
│   │ FUEL          │ [RPM][Boost ist/soll][λ / λmin][SOI][mg][EGT][VTG][AGR]   │    │
│   │  Fahrerwunsch │ ┌───────────── Grid / 3D ──────────────────┐             │    │
│   │  ...          │ │                                           │             │    │
│   │ TIMING ...    │ └───────────────────────────────────────────┘             │    │
│   │               │ [−][+][%][=][Interp][Smooth][↶][↷] [Quick tune][Fix…][Apply…]│   │
└───┴───────────────┴───────────────────────────────────────────────────────────┴────┘
```

- **Tabellenliste** ~120 px, Gruppen-Überschriften, aktive Tabelle als Pill (wie Referenz).
  Geänderte Tabellen bekommen einen kleinen Punkt (≠ Serie).
- **Live-Kacheln** (8 Stück, ~64×38 px), Werte nur aus der Sim. λ-Kachel wird gelb/rot,
  wenn λ unter Rauchgrenze; Boost-Kachel, wenn Ist weit über Soll.
- **Grid**: Heatmap grün→gelb→orange→rot (wie Referenz), Zahlen in JetBrains Mono.
  Die Referenz hat 18×16 winzige Zellen (~28×13 px) – das ist auf dem iPhone kaum antippbar.
  Ich plane **max. 14 Spalten × 11 Zeilen**, Zellen **≥ 36×22 px**, Zahl 11 px Monospace.
  Bei größeren Tabellen: Grid scrollt horizontal, Achsenbeschriftung bleibt stehen.
- **Live-Cursor**: pinker Punkt, bilinear zwischen den Zellen positioniert (zeigt also
  wirklich, wo der Motor zwischen den Stützstellen läuft) + leichtes Highlight der 4
  beteiligten Zellen. **Follow** = Auswahl springt automatisch auf die Zelle unter dem Cursor.
- **Auswahl per Finger**: Tippen = eine Zelle, Ziehen = Rechteck, zweiter Finger/Taste
  „+Auswahl“ = weitere Bereiche hinzufügen; Tippen auf Achsenbeschriftung = ganze Zeile/Spalte.
  Desktop: Maus + Shift/Ctrl.
- **3D-Ansicht**: Three.js-Fläche mit Gitterlinien, gleiche Heatmap-Farben, Live-Punkt,
  ausgewählte Zellen hervorgehoben, „drag to rotate“ wie Referenz. Bearbeiten passiert über
  dieselbe Werkzeugleiste (Auswahl bleibt). Eigener kleiner Renderer, läuft nur wenn sichtbar.
- **Eingabe für % und =**: eigenes Ziffernblock-Panel im App-Look (kein iOS-Keyboard, das im
  Querformat die halbe App verdeckt).
- **„?“-Button**: kurze Erklärung der Tabelle (was macht sie, was passiert bei mehr/weniger).
- **Log-Button** aus der Referenz: ausgegraut „Phase 3“.

### 3.1 Werkzeuge

| Werkzeug | Funktion |
|---|---|
| − / + | Auswahl um eine Schrittweite der Tabelle ändern (z. B. 0,5 mg, 0,5°, 0,05 bar) |
| % | Auswahl um X % ändern |
| = | Auswahl auf festen Wert setzen |
| Interp | Inneres der Auswahl bilinear aus den Randzellen neu berechnen (1D: linear) |
| Smooth | 3×3-Glättung innerhalb der Auswahl (Ränder bleiben stabil) |
| Undo / Redo | pro Map, 100 Schritte, auch über Tabellen hinweg |
| **Quick tune** | Tabellen-spezifisch, siehe unten; Tabellen ohne sinnvolles Ziel → Button deaktiviert mit Grund |
| **Fix from pull** | wertet den letzten Dyno-Pull aus und korrigiert die Volllast |
| **Apply learn** | schreibt gelernte Korrekturen in die Tabelle (mit „Learn map“-Schalter) |

**Quick tune** (Vorschlag): für die Zelle unter dem Live-Cursor automatisch den „besten“ Wert
suchen, während der Motor auf dem Prüfstand in der Zelle steht (Hold-Modus):
- Spritzbeginn: sucht den Wert mit max. Drehmoment (MBT), aber mit Grenze für
  Spitzendruck/Druckanstieg (Nageln) und EGT.
- VTG-Vorsteuerung: übernimmt die Stellung, die der Regler gerade wirklich braucht.
- Fahrerwunsch/Rauchbegrenzer: Menge so, dass λ = Ziel (z. B. 1,25) erreicht wird.
- Andere Tabellen (Glühzeit, Startmenge, Begrenzungen): deaktiviert, Tooltip „kein Messziel“.

**Fix from pull**: Pull im Dyno fahren (gibt's seit Phase 1) → pro Drehzahl-Stützstelle
λ, EGT, Ladedruck auswerten → Vorschlag für Drehmomentbegrenzer/Rauchbegrenzer so, dass
λ ≥ 1,20 und EGT ≤ 780 °C. Vorschau als Differenz-Overlay im Grid, dann „Übernehmen“.

**Apply learn**: „Learn map“ an → während der Fahrt sammelt das ECU pro Zelle
(a) die mittlere VTG-Abweichung des Reglers und (b) die Leerlauf-Korrektur des PI-Reglers.
Apply learn schreibt diese gemittelten Korrekturen in VTG-Vorsteuerung bzw. Leerlauf-Tabelle.
Zellen mit zu wenig Messdaten bleiben unverändert (im Grid sieht man die Abdeckung).

---

## 4. Maps verwalten

- Map-Chip in der Kopfzeile (heute statisch „Base map“) wird zum **Umschalter**:
  Liste der Maps, „Neu (Kopie der aktuellen)“, Umbenennen, Löschen, Export, Import.
- **„Serie“** ist schreibgeschützt. Wer etwas ändert, bekommt automatisch das Angebot
  „Als neue Map speichern“ (z. B. „Stage 1“). So bleibt die Serie immer heil.
- Speichern in IndexedDB (Store `maps`), automatisch 1 s nach der letzten Änderung.
- Umschalten wirkt sofort im laufenden Motor (glatter Übergang durch die vorhandene Glättung).
- **Export/Import JSON**: `{ schema: 2, engineId, name, tables: {...}, axes: {...} }`.
  Beim Import wird geprüft: richtige Engine, Achsen passen, Werte in den Grenzen
  (sonst klare Fehlermeldung, nichts halbes importieren).

---

## 5. Grenzen + Warnleuchten (bis zum Schadensmodell)

**Harte Grenzen**, damit die Physik nicht explodiert:
- Jede Zelle hat min/max (z. B. Menge 0–75 mg, Spritzbeginn −6…+28 °v.OT, Ladedruck 0,9–3,2 bar abs,
  AGR 0–50 %, Leerlauf 600–1200 1/min). Werkzeuge clampen, Import validiert.
- PD-Element: max. Ist-Menge 75 mg, max. Einspritzdruck ~2050 bar.
- Physik-Schutz: Zylinderdruck und Temperaturen werden numerisch begrenzt (Solver-Schutz),
  Turbo-Drehzahl gedeckelt; wenn eine Grenze greift, leuchtet die passende Lampe.
- Schutzfunktionen im ECU (wie echt): Ladedruck-Begrenzung → Menge runter; EGT-Schutz
  > 850 °C → Menge runter.

**Warnleuchten für Diesel** (bisher BOOST/HOT/LIMIT aktiv):
| Lampe | Diesel-Bedeutung (Phase 2) |
|---|---|
| KNOCK | „Nageln zu hart“: Spitzendruck > 175 bar oder Druckanstieg > 10 bar/°KW |
| LEAN | bleibt beim Diesel deaktiviert (gestrichelt) – ein Diesel ist immer mager |
| FUEL | Rauch: λ < 1,05, oder PD-Element am Anschlag |
| BOOST | Überladen (wie bisher) oder Ladedruck-Begrenzung greift |
| HOT | EGT > 820 °C oder Kühlmittel > 105 °C (wie bisher), zusätzlich EGT-Schutz aktiv |
| LIMIT | Abregler oder eine Schutz-/Begrenzungsfunktion greift |

---

## 6. 3D-Motor + Prüfstand neu

### 6.1 Ehrliche Einschätzung

Mit prozeduraler Geometrie kann ich **deutlich** besser werden als heute (weg vom Lego-Look):
abgerundete Kanten, Fasen, Rippen, gebogene Rohre, richtige Turbo-Schnecken, gutes Licht.
**Photorealistisch wie ein Modell aus Blender wird es nicht**: Gussnähte, Schrift auf Teilen,
echte Materialtexturen aus Fotos, Tausende kleine Details – das schafft man prozedural im Code
nicht in vertretbarer Zeit. Mein realistisches Ziel: „sauberes technisches 3D-Rendering“,
auf dem man jedes Bauteil erkennt und das neben der Referenz nicht billig aussieht.

### 6.2 Geometrie (alles prozedural, Knoten-Namen bleiben → X-ray/GLB-Schnittstelle bleibt)

- **Block** (Grauguss): ExtrudeGeometry mit Fasen (bevel), Rippen seitlich, Lagerstühle,
  Motorhalter-Augen, Freiflächen; Ölwanne (Alu, mit Rippen + Ablassschraube).
- **Kopf** (Alu) + **Ventildeckel** (Kunststoff schwarz mit Rippen, 8–10 Schrauben, Öleinfüll-
  deckel, Entlüftung) + Ölmessstab mit gelbem Griff.
- **Zahnriemenabdeckung** (Kunststoff, mehrteilig, gerundet), Riemenscheiben, Keilrippenriemen.
- **PD-Elemente**: im Kopf mit Kabelsteckern, Kipphebel unter dem Deckel (X-ray sichtbar).
  Der 1.9 TDI PD hat keine Einspritzleitungen (das ist ja der Witz an PD) – darum Kabelbaum
  zu den PD-Elementen statt Leitungen.
- **Krümmer** (Grauguss) als Röhren entlang Kurven (TubeGeometry/CatmullRom), Flansch,
  **Hitzeblech** (Edelstahl, gesickt).
- **VTG-Turbo**: Verdichter- und Turbinengehäuse als echte Spiralen (Schnecke mit wachsendem
  Querschnitt), Lagergehäuse, VTG-Unterdruckdose + Gestänge (bewegt sich mit der VTG-Stellung
  aus der Sim!), Verdichterrad sichtbar im Einlass, dreht mit Turbo-Drehzahl (gestroboskopt).
- **Ladeluftrohre** + Ladeluftkühler-Andeutung, **Kühlwasserschläuche** (Gummi, Schellen),
  **Downpipe** zum Prüfstands-Absaugrohr.
- Innenleben (Kolben, Pleuel, Kurbelwelle, Nockenwelle, Ventile) ebenfalls weicher/runder.
- **Prüfstand**: Fliesen-/Epoxidboden mit Fugen, Motorbock-Rahmen (Vierkantrohr gefast),
  Gelenkwelle, Wirbelstrombremse mit Kühlrippen, Kabelkanäle, Absaugtrichter,
  Deckenleuchten (Lichtstreifen), dunkle Wände – wie Referenz.

### 6.3 Licht & Materialien

- MeshStandard/MeshPhysical mit **prozeduralen Canvas-Texturen** (Rauigkeit + Normal-Noise für
  Grauguss, gebürstet für Alu, Gewebe für Riemen), einmalig beim Start erzeugt.
- Environment-Map (RoomEnvironment PMREM, wie jetzt, plus Lichtstreifen für Reflexe),
  ACES/AgX-Tone-Mapping, **weiche Schatten** (PCFSoft, eine Schattenlampe, kleiner Map-Ausschnitt),
  **Ambient Occlusion**: gebacken in Vertex-Farben bzw. Kontaktschatten-Decals (billig);
  Screen-Space-AO (N8AO, ISC-Lizenz) nur in Qualitätsstufe „Hoch“.
- **Grafik-Qualität: immer Hoch** (Florians Entscheidung, kein Umschalter). fps werden gemessen
  und im Statusbericht ehrlich genannt.
- Budget iPhone: ≤ 150 Draw Calls (Instancing für Schrauben/Rippen), ≤ 250 k Dreiecke,
  Schatten-Map 1024, Pixel-Ratio max 2.
- **X-ray**: wie bisher über `shell_*`-Knoten; Hülle transparent + Fresnel-Kante, Innenleben
  bleibt opak. Schatten in X-ray aus.

### 6.4 Alternative (falls dir prozedural nicht reicht)

Hybrid: lizenzfreies **GLB-Modell** (CC0/CC-BY, z. B. von Sketchfab oder Poly Haven) für die
Außenhülle, Innenleben weiter prozedural – geht ohne Umbau über die vorhandene GLB-Schnittstelle
(Knoten-Namen siehe `docs/GLB_MODELS.md`). Haken: Ich kann aus dieser Umgebung nichts von
Sketchfab runterladen (Netzwerk gesperrt). Du müsstest mir die Datei hochladen bzw. ins Repo
legen, und ich bau sie ein + benenne Knoten um. Bei CC-BY kommt ein Credit in die App.

### 6.5 Abgleich

Screenshots Dyno-Ansicht (normal + X-ray, alle 3 Views) neben `ref-844x390-dyno.png`,
iterieren. Ehrlich im Statusbericht, wo es noch abweicht.

---

## 7. Reihenfolge der Umsetzung

1. Kennfeld-System + Live-Map im Worker, ECU auf Live-Map umgestellt, Serie unverändert (Tests: Sweep identisch zu Phase 1).
2. Neue Physik: PD-Dauer → Ist-Menge, AGR, Pilot-Abstand, Schutzfunktionen, neue Leuchten.
3. Tune-Screen Grid + Kacheln + Auswahl + Werkzeuge + Undo/Redo.
4. 3D-Tabellenansicht + Live-Cursor.
5. Maps verwalten + Export/Import.
6. Quick tune, Fix from pull, Apply learn.
7. 3D-Motor + Prüfstand neu, Qualitätsstufen, Performance-Messung.
8. Screenshots vs. Referenz, nachbessern, Tests, README-TODO, Statusbericht, PR.

## 8. Tests / Abnahme

- Unit: Tabellen-Auswahl nach Kraftstoff; Werkzeuge (−,+,%,=,Interp,Smooth,Undo/Redo, Clamping);
  JSON-Roundtrip + kaputter Import; Wirkung SOI/Menge/Ladedruck/AGR/PD-Dauer auf Physik;
  Offline-Audio: Nagel-Pegel steigt mit früherem SOI, **Klick-Detektor** beim Map-Umschalten
  und beim harten Zellsprung während Volllast (kein Knacken).
- E2E (Playwright 844×390): Tune-Screen Grid + 3D, Zelle antippen/ziehen, + drücken → Sim-Wert
  ändert sich (z. B. Drehmoment im Hold), Map anlegen/umschalten/exportieren/importieren,
  keine Konsolenfehler.
- Screenshots: Tune Grid, Tune 3D, Map-Menü, Ziffernblock, Dyno normal + X-ray.
- Performance: fps im Render-Loop gemessen und protokolliert, keine Allokationen im Loop.

## 9. Rückfragen an Florian

1. **PD-Timing**: OK so, dass die Dauer-Tabelle real die Ist-Menge bestimmt (wie echtes EDC)?
2. **Pilot-Abstand** als eigene Tabelle dazu? (Klingt beim PD deutlich – ohne Pilot nagelt er hart.)
3. **AGR**: Physik dafür neu bauen (Nageln leiser, mehr Rauch) – ja?
4. **„Serie“ schreibgeschützt** und Änderungen landen automatisch in einer Kopie – passt?
5. **Grid-Größe**: max. 14×11 Zellen ≥ 36×22 px statt 18×16 winzig wie in der Referenz – ok?
6. **Quick tune / Fix from pull / Apply learn** wie in 3.1 beschrieben – passt die Deutung?
7. **Warnleuchten** wie in Kapitel 5 (LEAN beim Diesel deaktiviert)?
8. **3D**: prozedurale Überarbeitung wie in 6.2/6.3 jetzt, GLB-Hybrid nur wenn du später ein Modell lieferst?
9. **Grafik-Qualität** Auto/Hoch/Mittel/Niedrig in Settings – ok?
10. **Ladedruck** in Tabellen absolut (bar abs, wie im echten Steuergerät), in den Kacheln relativ – oder überall relativ?

## 10. Antworten Florian (2026-12-13)

1. PD-Dauer bestimmt die Ist-Menge: **ja**.
2. Pilot-Abstand als eigene Tabelle: **ja**.
3. AGR-Physik neu: **ja**.
4. „Serie“ schreibgeschützt, Änderungen in Kopie: **ja**.
5. Max. 14×11 Zellen, ≥ 36×22 px: **ja**.
6. Quick tune / Fix from pull / Apply learn wie §3.1: **ja**.
7. Warnleuchten wie §5, LEAN beim Diesel aus: **ja**.
8. 3D jetzt prozedural, GLB nur falls später geliefert: **ja**.
9. Grafik-Qualität: **kein Umschalter, immer Hoch**.
10. Ladedruck: **absolut und relativ** → Tabellen in bar abs, Kacheln zeigen relativ groß + absolut klein daneben.
