# Plan Phase 1 – Grundgerüst + 1.9 TDI

Status: **Freigegeben von Florian am 2026-12-13.** Antworten auf die Rückfragen siehe Abschnitt 9.

Phase 1 laut `SPEC.md`: *UI-Layout, Navigation, ein Motor (1.9 TDI) mit Physik, Dyno und Synthese-Sound.*
Dazu (aus den Regeln): GitHub-Actions-Deploy auf GitHub Pages, Playwright-Screenshot-Check 844×390, README mit Bedienung + TODO-Liste.

Was ausdrücklich **nicht** in Phase 1 kommt: Tune-Screen (Phase 2), Logs, Dyno-Sheet, Warnleuchten-Logik komplett, Schadensmodell (Phase 3), Builder + weitere Motoren (Phase 4), Samples, Sound Lab, Hörpositionen (Phase 5), Learn, Career (Phase 6).

---

## 1. Tech-Stack

| Teil | Wahl | Warum |
|---|---|---|
| Build | Vite 8 + TypeScript (strict) | schnell, Worker + Worklet als eigene Bundles out of the box |
| UI | **Vanilla TS** mit kleinen Komponenten-Helfern, kein React | Live-Werte ändern sich 60×/s – direktes DOM-Update ohne Framework-Overhead, volle Kontrolle über Layout |
| 3D | Three.js 0.187 | wie in der Spec |
| Sound | Web Audio API + AudioWorklet, 48 kHz | wie in der Spec |
| Simulation | Dedizierter Web Worker | entkoppelt vom Rendering |
| Speicher | IndexedDB (`idb`) – in Phase 1 nur für Settings (z. B. Lautstärke) | Motoren/Maps speichern kommt mit Garage/Builder |
| Tests | Vitest (Physik + DSP), Playwright (Screenshots, Konsole) | |
| Fonts | selbst gehostet: Inter (UI) + JetBrains Mono (Zahlen), beide OFL | kein Google-Fonts-Request, offline-fähig |

**Kein SharedArrayBuffer:** GitHub Pages kann die nötigen COOP/COEP-Header nicht setzen. Deshalb Kommunikation über `MessagePort` (siehe Architektur). Das reicht locker.

## 2. Ordnerstruktur

```
/
├─ index.html
├─ public/                  manifest.webmanifest, Icons, Fonts
├─ src/
│  ├─ main.ts               Bootstrap: Worker, Audio, Renderer, UI verdrahten
│  ├─ app/
│  │  ├─ store.ts           kleiner Zustand (aktiver Screen, Dyno-Modus, Gas, KEY …)
│  │  ├─ bridge.ts          Messaging Main ↔ Worker ↔ Worklet (typisierte Nachrichten)
│  │  └─ protocol.ts        Nachrichtentypen, gemeinsam genutzt
│  ├─ sim/
│  │  ├─ worker.ts          Sim-Loop im Worker
│  │  ├─ engine/
│  │  │  ├─ geometry.ts     Kurbeltrieb (Kolbenweg, Volumen, dV/dθ)
│  │  │  ├─ cylinder.ts     Zylinder-Zustand, Druck, Arbeit pro Schritt
│  │  │  ├─ combustion.ts   Wiebe (Doppel-Wiebe für Diesel), Zündverzug
│  │  │  ├─ injection.ts    Einspritzsystem-Modell (Phase 1: Pumpe-Düse)
│  │  │  ├─ airpath.ts      Ladeluft, MAP, IAT, Ladeluftkühler, Luftmasse über VE
│  │  │  ├─ turbo.ts        VTG-Turbo: Wellendrehzahl, vereinfachte Kennfelder
│  │  │  ├─ friction.ts     Reibung (Chen-Flynn), Pumpverluste
│  │  │  └─ thermal.ts      EGT, Kühlmittel, Öl, Öldruck
│  │  ├─ ecu/
│  │  │  └─ diesel-ecu.ts   Fahrerwunsch → mg/Hub, Rauch-/Drehmomentbegrenzer, Leerlaufregler, Abregler, Glühzeit, VTG-Regler
│  │  ├─ starter.ts         Anlasser
│  │  └─ dyno.ts           Wirbelstrombremse: Free / Hold / Pull
│  ├─ audio/
│  │  ├─ audio-engine.ts    AudioContext, Graph, Master, Unlock auf iOS
│  │  ├─ worklet/
│  │  │  └─ engine-processor.ts   AudioWorkletProcessor
│  │  └─ dsp/               allokationsfreie DSP-Bausteine (geteilt mit Tests)
│  │     ├─ smoother.ts     Parameter-Glättung (gegen Knacken)
│  │     ├─ pulse.ts        Abgasimpuls-Generator
│  │     ├─ waveguide.ts    Delay-Lines, Sammler, Reflexionen
│  │     ├─ filters.ts      Biquads, Resonatoren, Schalldämpfer-Filter
│  │     ├─ noise.ts        Rauschquellen
│  │     └─ layers/         exhaust, intake, diesel-knock, injector, turbo, starter, mechanical
│  ├─ render/
│  │  ├─ scene.ts           Renderer, Kamera, Licht, Orbit (Touch)
│  │  ├─ dyno-room.ts       Prüfstandsraum, Bremse, Welle, Bodenmarkierungen
│  │  ├─ engine-model.ts    prozedurales R4-Modell aus den Motordaten
│  │  └─ xray.ts            durchsichtiger Block, bewegte Kolben/Pleuel/Kurbelwelle/Nocke/Ventile
│  ├─ ui/
│  │  ├─ shell.ts           Grundlayout (Nav links, Kopfzeile, Bedienleiste rechts)
│  │  ├─ nav.ts, header.ts, control-panel.ts
│  │  ├─ components/        gauge.ts, tile.ts, wideband.ts, segmented.ts, slider.ts
│  │  └─ screens/dyno.ts
│  ├─ data/engines/
│  │  └─ vw-19-tdi-pd.ts    alle Motordaten + ECU-Kennfelder + Klangprofil
│  └─ styles/
│     ├─ tokens.css         Farben, Radien, Abstände, Fonts (aus /reference gemessen)
│     └─ app.css
├─ tests/
│  ├─ sim/                  Plausibilität (Volllastkurve, Leerlauf, Abregeln)
│  ├─ audio/                Offline-Render + Klick-Detektor, NaN/Clipping-Check
│  └─ e2e/                  Playwright: Screenshots 844×390, Konsolenfehler, FPS-Messung
├─ docs/PLAN_PHASE1.md
├─ .github/workflows/deploy.yml
├─ SPEC.md, CLAUDE.md, README.md
└─ reference/
```

## 3. Architektur & Datenfluss

```
 ┌───────────── Main Thread ─────────────┐
 │  UI (DOM)      Three.js Renderer      │
 │      ▲  60 Hz Snapshot  ▲             │
 │      └───────┬──────────┘             │
 │          bridge.ts ── Eingaben (Gas, KEY, Start, Dyno-Modus, Ziel-rpm)
 └──────────────┬────────────────────────┘
                │ postMessage
        ┌───────▼────────┐   MessagePort (direkt, ~250 Hz)   ┌──────────────────┐
        │  Sim-Worker    │ ────────────────────────────────▶ │ AudioWorklet     │
        │  20 kHz Physik │   rpm, Kurbelwinkel, Last,        │ 48 kHz Synthese  │
        │                │   Pro-Zyklus-Daten je Zylinder,   │                  │
        │                │   Turbodrehzahl, Ladedruck …      │                  │
        └────────────────┘                                   └──────────────────┘
```

- Der Worker rechnet die Physik mit festem Zeitschritt **50 µs (20 kHz)**. Bei 4800 rpm sind das ~1,4° Kurbelwinkel pro Schritt – genug für kurbelwinkelaufgelöst.
- Main bekommt 60×/s einen Snapshot (für Anzeigen + 3D-Animation). Kurbelwinkel wird im Main zwischen Snapshots extrapoliert, damit die Kolben in X-ray flüssig laufen.
- Der Worklet bekommt einen **eigenen MessagePort direkt vom Worker** (Main reicht den Port einmal durch). So hängt der Sound nicht am Main-Thread – wenn das UI mal ruckelt, läuft der Sound trotzdem.
- Der Worklet integriert den Kurbelwinkel selbst mit sample-genauer Drehzahl (geglättet aus den Worker-Daten) und löst die Verbrennungsimpulse **exakt am Zündwinkel jedes Zylinders** aus. Die Stärke/Form jedes Impulses kommt aus den letzten Pro-Zyklus-Daten der Sim (Zylinderdruck-Peak, Druckanstiegsrate, Einspritzmenge). Phasen-Drift zwischen Worker und Worklet wird weich nachgeregelt, nie gesprungen.

## 4. Physikmodell (1.9 TDI)

### Motordaten (Vorschlag, siehe Rückfrage 1)
1.9 TDI PD 105 PS (Motorkennbuchstabe BKC/BXE-Klasse):
- 1896 cm³, Bohrung 79,5 mm, Hub 95,5 mm, Pleuel 144 mm, Verdichtung 19:1
- R4, Zündfolge 1-3-4-2, 2 Ventile/Zyl., ein obenliegende Nockenwelle mit Einspritznocken, Zahnriemen
- Pumpe-Düse bis ca. 2000 bar, VTG-Turbo (GT17-Klasse), Ladeluftkühler
- Serie ca. 77 kW (105 PS) @ 4000 rpm, 250 Nm @ 1900 rpm, Leerlauf ~880 rpm, Abregeln ~4800 rpm

### Modell pro Zeitschritt
1. **Kurbeltrieb:** Kolbenweg und Zylindervolumen über Schubkurbel-Gleichung, je Zylinder um Zündabstand (180°) versetzt.
2. **Ladungswechsel (0D):** Luftmasse pro Zylinder = VE(rpm, Ladedruck) · ρ(MAP, IAT) · V_h. VE als Kennfeld in den Motordaten (in Phase 2 dann im Tune-Screen editierbar).
3. **Zylinderdruck (Ein-Zonen-Modell):** polytrope Verdichtung/Expansion (κ temperaturabhängig), Wärmefreisetzung über **Doppel-Wiebe** (vorgemischter Anteil + Diffusionsanteil). Wandwärmeverlust vereinfacht nach Woschni-Ansatz.
4. **Diesel-spezifisch:** Zündverzug nach Wolfer-Korrelation (abh. von Druck/Temperatur bei Einspritzbeginn) → steiler Druckanstieg. Pumpe-Düse mit mechanisch-hydraulischer **Voreinspritzung** + Haupteinspritzung. Je größer der vorgemischte Anteil, desto härter dp/dθ → das geht direkt in den Nagel-Sound.
5. **Drehmoment:** Σ (p − p_Kurbelgehäuse) · A_Kolben · Hebelarm(θ) über alle Zylinder, minus Reibung (Chen-Flynn: FMEP abh. von rpm und Spitzendruck), minus Pumpverluste (Abgasgegendruck − Ladedruck), minus Bremsmoment vom Dyno.
6. **Drehzahl:** dω/dt = M_netto / J (Kurbeltrieb + Schwungrad + Dyno-Rotor).
7. **Turbo (VTG):** Wellendrehzahl aus Leistungsbilanz Turbine ↔ Verdichter, vereinfachte Kennfelder (Wirkungsgrad-Inseln, Pumpgrenze grob), Abgasenthalpie aus EGT + Massenstrom. VTG-Schaufelstellung per PID auf Ladedruck-Soll. → echtes Turboloch.
8. **Thermik:** EGT aus Energiebilanz pro Zyklus; Kühlmittel und Öl als Wärmekapazitäten mit Thermostat (öffnet ~87 °C) und Lüfter; IAT nach Ladeluftkühler; Öldruck abh. von rpm und Öltemperatur.
9. **Starter + Glühkerzen:** Anlasser-Moment bis Startdrehzahl, Glühzeit abhängig von Kühlmitteltemperatur (kalt = länger orgeln, mehr Nageln).

### Diesel-ECU (vereinfacht, aber echt)
- Gaspedal → Fahrerwunsch-Moment → Einspritzmenge (mg/Hub)
- **Rauchbegrenzer:** max. Menge aus aktueller Luftmasse (λ_min ≈ 1,2)
- **Drehmomentbegrenzer** (Volllastkennlinie) und **Abregler** (Menge ab ~4400 rpm runter, bei ~4800 rpm null – Diesel stottert nicht, der regelt weich ab)
- **Leerlaufregler** (PI auf 880 rpm)
- **Spritzbeginn-Kennfeld** und VTG-Ladedruck-Soll
- Alle Kennfelder liegen in `data/engines/` und werden in Phase 2 im Tune-Screen sichtbar/editierbar.

### Dyno-Modi
- **Free:** Bremse nur mit kleinem Grundmoment → Leerlauf und Gasstöße.
- **Hold:** PI-Regler stellt das Bremsmoment so, dass die Ziel-Drehzahl (+/−) gehalten wird. Gas = Last.
- **Pull:** Volllast, Bremse lässt die Drehzahl mit fester Rate (z. B. 300 rpm/s) von ~1500 bis Abregeldrehzahl hochlaufen. (Die Kurve dazu zeichnet das Dyno-Sheet erst in Phase 3.)

### Plausibilitäts-Tests (automatisch)
- Hold-Sweep bei Volllast: max. Drehmoment 250 Nm ±8 % um 1900 rpm, max. Leistung 77 kW ±8 % um 4000 rpm
- Leerlauf stabil 880 ±25 rpm nach Warmlauf
- Abregeln: Drehzahl übersteigt ~4900 rpm nie
- Ladedruck Volllast ~2,0–2,2 bar absolut ab ~1900 rpm, darunter Turboloch messbar
- EGT Volllast 650–750 °C, kein NaN, kein Davonlaufen bei 10 min Dauerlauf

## 5. Audio-Ansatz (Synthese-Schicht, Phase 1)

Alles läuft im AudioWorklet, 48 kHz, **keine Allokationen** im `process()`, alle Parameter mit Smoother (Einschwingen ~5–20 ms) → kein Knacken.

Schichten für den 1.9 TDI in Phase 1:
1. **Abgasimpulse:** pro Verbrennung ein Druckimpuls zum echten Kurbelwinkel (R4 → gleichmäßig 180°, 2. Motorordnung dominant). Form aus Sim-Daten: Amplitude ~ Zylinderdruck beim Auslass-Öffnen, Anstiegskante ~ Last. Diesel = hart und kantig.
2. **Abgasanlage als Waveguide:** 4 Krümmerrohre (Delay-Lines mit Länge aus Motordaten) → Sammler → Turbine (dämpft Höhen stark, typisch Turbodiesel) → Hosenrohr → Kat/Mittelschalldämpfer (Resonator-Filter) → Endschalldämpfer (Tiefpass + Kammerresonanz) → Endrohr.
3. **Diesel-Nageln (Pumpe-Düse = hart):** pro Verbrennung ein metallischer Anschlag mit Resonanzen von Block/Kopf, Stärke aus dp/dθ der Sim (kalt + wenig Last = mehr Nageln, so wie in echt).
4. **Pumpe-Düse-Ticken:** mechanisches Klackern der Einspritznocke/Kipphebel, drehzahlsynchron.
5. **Ansauggeräusch + Turbo:** Turbo-Pfeifen mit Frequenz aus Wellendrehzahl × Schaufelzahl, "Schnaufen" als gefiltertes Rauschen nach Luftmasse/Ladedruck.
6. **Mechanik:** Grundrauschen von Zahnriemen/Ventiltrieb, leise.
7. **Anlasser** beim Starten und sauberes Auslaufen beim Abstellen (kein harter Cut).

Mix: eine feste Hörposition in Phase 1 ("Prüfstandsraum", leichter Raumhall). Andere Hörpositionen kommen in Phase 5.

**Anti-Knack-Maßnahmen:** Smoother auf allen Parametern, Impulse mit gefensterten Flanken, DC-Blocker am Ausgang, weicher Limiter, Fade-in/out beim Start/Stop des AudioContext, iOS: Unlock beim ersten Tap auf KEY.

**Tests:** Der DSP-Code ist getrennt vom Worklet-Wrapper und läuft auch in Node. Test rendert Szenarien (Start, Leerlauf, Gasstoß, Pull, Abstellen) offline und prüft: keine NaN, kein Clipping, kein Sample-Sprung über einer Schwelle, die nicht durch einen geplanten Impuls erklärt ist, und die Grundfrequenz der 2. Ordnung passt zur Drehzahl (FFT).

**Ehrlich vorab:** Ich kann nicht hören. Ich kann prüfen, dass es technisch sauber ist (keine Klicks, richtige Frequenzen, richtige Ordnungen), aber ob es *nach 1.9 TDI klingt*, musst du mit deinen Ohren entscheiden. Darauf wird es ein paar Runden Feintuning geben.

## 6. UI-Aufbau (gemessen an /reference, 844×390)

Gemessen an `reference/ref-844x390-dyno.png` (Werte gerundet, werden beim Bauen per Screenshot-Vergleich nachjustiert):

| Bereich | Größe ca. |
|---|---|
| Linke Navigation | ~55 px breit, Icon + Label, aktiver Eintrag als abgerundete helle Fläche |
| Kopfzeile | ~35 px hoch |
| Rechte Bedienleiste | ~99 px breit |
| Inhaltsbereich | ~690 × 355 px |
| Panel-Radius | ~8–10 px, Rand 1 px dezent (~#262D38) |
| Abstände | ~5–6 px zwischen Panels |

Farben (aus den Screenshots gesampelt, Startwerte):
Hintergrund ~#0B0D12, Panel ~#12161D, Rand ~#262D38, RUN-Grün ~#87E9AE auf ~#245735, Gas-Blau ~#4D96D4, Warn-Gelb ~#F5C858, Kurven-Orange/Rot.

### Shell
- **Nav links:** Logo oben, dann Garage, Tune, Dyno, Logs, Sound Lab, Builder, Learn, Career, Settings (vertikal scrollbar, weil 9 Einträge nicht in 390 px passen).
- **Kopfzeile:** Motorname ("1.9 TDI PD"), Map-Chip ("Base map"), Warnleuchten, Slot-Chip "1", RUN-Status, X-ray, View.
- **Bedienleiste rechts:** KEY (Zündung, grüner Punkt wenn an), runder START/STOP-Knopf, THR-Anzeige + vertikaler Gas-Slider, DYNO Free/Hold/Pull, + / Ziel-rpm / −, unten 0 / 50 / WOT.

### Dyno-Screen (Phase 1)
- Links Spalte (~210 px): Drehzahlmesser + Ladedruck-Rundinstrument, Wideband-Balken, Kacheln Power / Torque / Timing / Knock / EGT / IAT / Coolant / Öldruck (scrollbar wie in der Referenz).
- Rechts: 3D-Prüfstand mit dem R4-TDI, Welle zur Wirbelstrombremse, dunkler Raum mit gelben Bodenlinien. Drag = drehen, Pinch = Zoom.
- **X-ray:** Block/Kopf halbtransparent, darin Kolben, Pleuel, Kurbelwelle, Nockenwelle und Ventile – synchron zum echten Kurbelwinkel der Sim.
- **View:** wechselt zwischen festen Kamerapositionen (z. B. schräg vorne, Seite, oben).

### 3D-Modell
Prozedural aus Code gebaut (Block, Kopf, Ventildeckel, Ansaugbrücke, Krümmer, VTG-Turbo, Ladeluftrohre, Riementrieb), Maße aus den Motordaten. Vorteil: passt automatisch zu jedem Motor aus dem Builder (Phase 4). Nachteil: sieht nicht so fotorealistisch aus wie die Referenz – eher sauber-technisch. Licht + PBR-Materialien geben trotzdem einen ordentlichen Look. Performance-Budget: < 100 k Dreiecke, keine Echtzeit-Schatten-Kaskaden, Pixel-Ratio auf dem iPhone gedeckelt.

## 7. Deploy

`.github/workflows/deploy.yml`: bei jedem Push auf `main` → `npm ci`, Typecheck, Tests, `vite build` (mit `base: '/Engine_lab/'`), Upload + `actions/deploy-pages`. URL dann `https://schadow98sys.github.io/Engine_lab/`.
Dafür muss in den Repo-Settings unter **Pages → Source: "GitHub Actions"** gesetzt sein. Ich versuche das per API, sonst ist es ein Klick für dich.

Zusätzlich als **PWA** (Manifest, Querformat, `display: fullscreen`): "Zum Home-Bildschirm" auf dem iPhone gibt echtes Vollbild ohne Safari-Leisten.

## 8. Ablauf beim Bauen (nach deinem OK)

1. Projekt-Setup (Vite, TS strict, Lint, Vitest, Playwright, Deploy-Workflow)
2. Design-Tokens + Shell (Nav, Kopfzeile, Bedienleiste) → Screenshot-Vergleich, nachbessern
3. Sim-Kern + 1.9-TDI-Daten + Plausibilitäts-Tests
4. Dyno-Modi + Bedienleiste verdrahten
5. Dyno-Screen (Instrumente, Wideband, Kacheln) → Screenshot-Vergleich, nachbessern
6. 3D-Prüfstand + Motor + X-ray
7. Audio-Worklet + Schichten + Klick-Tests
8. README (Bedienung + TODO-Liste), Deploy, finale Screenshots + ehrlicher Statusbericht

## 9. Entscheidungen (Antworten von Florian, 2026-12-13)

1. Motor: **1.9 TDI PD 105 PS** (77 kW, 250 Nm, BKC/BXE-Klasse).
2. Branding: **Engine Lab** mit eigenem Logo. Aus den Referenzen nur Look & Layout.
3. Nicht gebaute Screens: **ausgegraut in der Nav mit "Phase X"**, nicht klickbar.
4. Dyno-Sheet erst Phase 3; in Phase 1 bekommt das 3D-Modell den Platz.
5. Warnleuchten: nur echt verdrahtete aktiv (LIMIT, HOT, BOOST), Rest deaktiviert dargestellt.
6. Diesel-Anzeigen: Wideband zeigt **Lambda**, "Timing" = **Spritzbeginn**, Knock-Kachel wird beim Diesel zu **Einspritzmenge mg/Hub**.
7. Einheiten: **PS** und **bar** (statt hp/psi). Nm, °C, ° bleiben.
8. 3D-Modell prozedural aus Code.
9. Keine eigene TDI-Aufnahme vorhanden → Klangbeurteilung durch Florian per Ohr.
10. PWA ("Zum Home-Bildschirm") für Vollbild: ja.

## 10. Zusätzliche Anforderungen für Phase 1 (Florian, 2026-12-13)

1. **Sound-Debug-Panel** (im Settings-Screen, der in Phase 1 dafür freigeschaltet wird): Regler für alle Klangschichten – Nageln, PD-Ticken, Turbo-Pfeifen, Turbo-Schnaufen, Auspuff-Tiefe/Resonanz, Mechanik, Hall. Änderungen live hörbar, Export (und Import) als JSON, damit gute Einstellungen ins Klangprofil in `data/engines/` übernommen werden können.
2. **Aufnahme-Vergleich:** Upload einer echten Aufnahme (Leerlauf, Gasstoß). Analyse per FFT: Spektrum, Grundfrequenz, Motorordnungen (Drehzahl wird aus der dominanten 2. Ordnung geschätzt oder manuell vorgegeben). Dieselbe Analyse auf die Synthese (offline gerendert bei gleicher Drehzahl/Last). Ergebnis: Überlagerung beider Spektren + Text, wo es abweicht (z. B. "4. Ordnung in der Aufnahme +6 dB stärker", "Höhen 2–5 kHz in der Synthese zu leise").
3. **3D austauschbar gegen GLB:** Sim und X-ray hängen nur an einer Schnittstelle `EngineVisual` (Methoden wie `setCrankAngle`, `setXray`, Ankerpunkte für Kolben/Pleuel/Kurbelwelle/Nocke/Ventile). Prozedurales Modell und späterer GLB-Loader implementieren beide diese Schnittstelle; ein GLB muss nur benannte Knoten liefern (z. B. `piston_1`, `crank`) – Namenskonvention wird dokumentiert.
4. **Physik-Performance:** Der Worker misst laufend, wie viel Echtzeit ein Simulationsschritt kostet (Auslastung pro Sekunde). Liegt die Auslastung über ~60 %, wird die Rate stufenweise gesenkt (20 → 15 → 10 → 7,5 kHz), unter ~30 % wieder angehoben. Die aktuelle Rate und Auslastung sind im Settings-Screen sichtbar. Messung auf dem iPhone selbst kann ich nur über diese Anzeige machen – du liest den Wert ab.
