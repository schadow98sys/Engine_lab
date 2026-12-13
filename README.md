# Engine Lab

Technischer Motor-Simulator im Browser (iPhone quer + Desktop). Spezifikation: [SPEC.md](SPEC.md), Regeln: [CLAUDE.md](CLAUDE.md).

**Stand: Phase 2** – Ein Motor (1.9 TDI PD, 105 PS) mit Physik, Prüfstand, Synthese-Sound und **Tune-Screen** (13 Diesel-Kennfelder live editierbar, mehrere Maps, JSON-Export/-Import). 3D-Motor und Prüfstand komplett neu modelliert.

Live: https://schadow98sys.github.io/Engine_lab/ (nach jedem Push auf `main`, siehe „Deploy“).

## Bedienung

1. **KEY** (rechts oben) = Zündung an. Ist der Motor kalt, glüht er vor (`GLOW`).
2. **START** = anlassen. Läuft er, wird der Knopf zu **STOP**.
3. **THR**-Regler = Gaspedal (ziehen), darunter Schnelltasten **0 / 50 / WOT**.
4. **DYNO**-Modus:
   - **Free** – Bremse aus, Leerlauf und Gasstöße.
   - **Hold** – die Wirbelstrombremse hält die Zieldrehzahl (**+ / −** in 100er-Schritten). Mit Gas gibst du Last.
   - **Pull** – Volllast-Hochlauf von 1400 rpm bis zum Abregeln mit 300 rpm/s, danach zurück auf Free.
5. **X-ray** = Motor durchsichtig (Kolben, Pleuel, Kurbelwelle, Nockenwelle, Ventile bewegen sich mit dem echten Kurbelwinkel).
   **View** = Kamera wechseln. Im 3D-Bild: ziehen = drehen, zwei Finger = Zoom.
6. **Settings**: Ton an/aus, **Sound-Debug** (Regler für jede Klangschicht, JSON-Export/-Import),
   **Aufnahme-Vergleich** (echte Aufnahme hochladen → Spektrum und Motorordnungen vs. Synthese),
   **Simulation** (Physik-Rate, Auslastung, Motor kalt/warm zurücksetzen).

### Tune (Phase 2)

- Links die Tabellen (Fuel, Timing, Boost, Emission, Start/Leerlauf). Oben 8 Live-Kacheln passend zur Tabelle.
- **Grid** = Zahlen-Tabelle, **3D** = Kennfeld-Fläche (ziehen = drehen). Der pinke Punkt ist der Live-Cursor (wo der Motor gerade läuft), **Follow** markiert automatisch die Zelle darunter.
- Zellen auswählen: tippen, mit dem Finger ziehen = Rechteck, **+Auswahl** = mehrere Bereiche sammeln, Achsbeschriftung tippen = ganze Zeile/Spalte.
- Werkzeuge: **− / +** (ein Schritt), **%** (prozentual), **=** (Wert setzen, Ziffernblock), **Interp** (zwischen den Ecken interpolieren), **Smooth** (glätten), **↶ / ↷** (Undo/Redo, 100 Schritte pro Map).
- **Quick tune**: je nach Tabelle (z. B. Spritzbeginn: sucht im Dyno-Hold den besten Zeitpunkt innerhalb der Druck-/Temperaturgrenzen; Fahrerwunsch/Rauchbegrenzer: Ziel-Lambda; PD-Dauer: an gemessene Menge angleichen).
- **Fix from pull**: nach einem Dyno-Pull nimmt es dort Menge raus, wo λ < 1,2 oder EGT > 780 °C war (nimmt nur weg, legt nie drauf). Vorschau → **Übernehmen/Verwerfen**.
- **Learn map** + **Apply learn** (VTG-Vorsteuerung): lernt im stationären Betrieb, wie weit die VTG wirklich stehen muss.
- **Map-Chip** in der Kopfzeile: Maps wechseln, kopieren, umbenennen, löschen, JSON exportieren/importieren. Die Serie ist schreibgeschützt; die erste Änderung legt automatisch „Stage 1“ an. Maps werden im Browser (IndexedDB) gespeichert.
- Jede Änderung wirkt sofort auf Physik **und** Sound. Extreme Werte → Warnleuchten (KNOCK = Spitzendruck/Druckanstieg, FUEL = zu fett/Injektor am Limit, BOOST, HOT, LIMIT) und Schutzfunktionen der ECU (Ladedruck-, Abgastemperaturschutz). Schäden kommen in Phase 3.

Desktop-Tasten: `k` Zündung, `s` Start/Stop, `↑/↓` Gas ±10 %, Leertaste Vollgas/Leerlauf.

iPhone: In Safari öffnen → Teilen → „Zum Home-Bildschirm“ → von dort starten = Vollbild im Querformat.
Der Ton startet mit dem ersten Tipp (iOS-Regel).

## Technik in kurz

- `src/sim/` – Physik im Web Worker, fester Zeitschritt 20 kHz (adaptiv bis 7,5 kHz):
  Zylinderdruck pro Kurbelwinkel (Ein-Zonen-Modell, Doppel-Wiebe, Zündverzug nach Watson, Pumpe-Düse mit Voreinspritzung),
  Reibung (Chen-Flynn), VTG-Turbo mit Wellendrehzahl, Ladeluftkühler, Thermik, Diesel-ECU (Rauchbegrenzer, Drehmomentbegrenzer,
  Leerlaufregler, Abregler, Glühzeit), Wirbelstrombremse.
- `src/audio/` – Synthese im AudioWorklet (48 kHz): Abgasimpulse zum echten Auslass-Öffnen jedes Zylinders → Krümmer als Waveguide →
  Turbine → Rohr-Resonanzen → Schalldämpfer; dazu Nageln (aus der Druckanstiegsrate), PD-Ticken, Ventiltrieb, Ansaugung,
  Turbo-Pfeifen/-Schnaufen, Anlasser, Prüfstandshall. Derselbe DSP-Code läuft offline in Tests und in der Aufnahme-Analyse.
- `src/render/` – Three.js-Prüfstand. Motor prozedural aus den Motordaten, austauschbar gegen GLB (siehe [docs/GLB_MODELS.md](docs/GLB_MODELS.md)).
- `src/ui/` – Vanilla-TS-UI. `src/data/engines/` – Motordaten, ECU-Kennfelder, Klangprofil.

## Entwickeln

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # Physik-Plausibilität + Audio-Knack-Tests (Vitest)
npm run build        # Typecheck + Produktions-Build
npm run e2e          # Playwright: Screenshots 844×390 nach screenshots/phase1, Konsolenfehler, GLB-Pfad
```

## Deploy

GitHub Actions (`.github/workflows/deploy.yml`) baut, testet und veröffentlicht jeden Push auf `main` auf GitHub Pages.
Einmalig nötig: Repo → **Settings → Pages → Source: „GitHub Actions“**.

## TODO

### Kommt laut Phasenplan
- [x] Phase 2: Tune-Screen, Maps, neuer 3D-Motor.
- [ ] Phase 3: Logs (der „Log“-Knopf im Tune ist bis dahin deaktiviert), Dyno-Sheet (Kurven, Läufe, Records), Schadensmodell (Kolben, Turbo, Kopfdichtung …). LEAN bleibt beim Diesel gestrichelt (gibt es da nicht).
- [ ] Phase 4: Garage (mehrere Motoren, wischbare Slot-Karten, Laden/Duplizieren/Löschen, JSON-Export von Motoren & Maps), Builder, alle Preset-Motoren.
- [ ] Phase 5: Sample-Schicht (Ordnerstruktur + Metadaten-JSON, Platzhalter + Liste benötigter Aufnahmen), Sound Lab, Hörpositionen.
- [ ] Phase 6: Learn, Career.

### Offene Punkte aus Phase 1
- [ ] Klang nach Gehör abstimmen (Sound-Debug-Panel → JSON → Klangprofil). Technisch geprüft, aber noch von niemandem angehört.
- [ ] Performance auf echtem iPhone messen (Settings → Simulation zeigt Rate/Auslastung/fps). Bisher nur im Desktop-Chromium gemessen.
- [ ] 3D-Motor ist prozedural (Phase 2 neu: Rundungen, Rippen, Schrauben, VTG-Lader mit Schnecken, gebogene Rohre, PBR + AO). Ein professionelles GLB sähe trotzdem besser aus → einbinden, sobald vorhanden (Draco-Loader fehlt noch).
- [ ] Bei hohen Drehzahlen „stroboskopiert“ die X-ray-Animation (60 fps vs. 70 Umdrehungen/s) – evtl. Bewegungsunschärfe.
- [ ] Partikelfilter und Kat-Temperatur sind im Physikmodell nicht enthalten (AGR ist seit Phase 2 drin).
- [ ] Aufnahme-Vergleich: Ordnungen werden als Liste ausgegeben, ein Balkendiagramm fehlt noch.
- [ ] Turbo-Kennfelder sind vereinfacht (Druckverhältnis aus Wellendrehzahl, keine Pumpgrenze).

### Offene Punkte aus Phase 2
- [ ] Benziner-Tabellen sind als Struktur da (`src/sim/maps/petrol-tables.ts`), kommen aber erst mit einem Benzin-Motor (Phase 4) ins UI.
- [ ] „Apply learn“ gibt es nur für die VTG-Vorsteuerung. Leerlauf-Lernen fällt weg, weil die Leerlauf-Tabelle eine Solldrehzahl ist (der Regler gleicht selbst aus).
- [ ] Rauch-abhängiger Klang (Ruß bei zu fett) ist nicht modelliert; zu fett sieht man nur an λ und der FUEL-Leuchte.
- [ ] Liegt der Ladedruck-Sollwert über dem, was der Lader schafft, pendelt der Ladedruckschutz (Leuchte BOOST) – physikalisch so gewollt, aber etwas nervös.
- [ ] 3D: echte iPhone-fps noch nicht gemessen (Desktop: ~215 Draw Calls/Frame inkl. AO-Pass, ~265 k Dreiecke über beide Pässe). Schatten werden nur bei Modell-/X-ray-Wechsel neu berechnet.
- [ ] Prüfstandsraum ist schlicht (Wand, Kabelkanal, Licht); keine Abgasabsaugung mit Animation, kein Rauch.
