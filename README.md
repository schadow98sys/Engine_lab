# Engine Lab

Technischer Motor-Simulator im Browser (iPhone quer + Desktop). Spezifikation: [SPEC.md](SPEC.md), Regeln: [CLAUDE.md](CLAUDE.md).

**Stand: Phase 1** – Grundgerüst mit einem Motor (1.9 TDI PD, 105 PS), Physik, Prüfstand und Synthese-Sound.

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
- [ ] Phase 2: Tune-Screen (Grid/3D-Tabellen inkl. Diesel-Tabellen, Live-Cursor, Werkzeuge). Die Kennfelder existieren schon in `src/data/engines/`, sind aber noch nicht im UI editierbar. Der „Base map“-Chip ist bis dahin nur eine Anzeige.
- [ ] Phase 3: Logs, Dyno-Sheet (Kurven, Läufe, Records), restliche Warnleuchten (KNOCK, LEAN, FUEL sind gestrichelt = noch nicht simuliert), Schadensmodell.
- [ ] Phase 4: Garage (mehrere Motoren, wischbare Slot-Karten, Laden/Duplizieren/Löschen, JSON-Export von Motoren & Maps), Builder, alle Preset-Motoren.
- [ ] Phase 5: Sample-Schicht (Ordnerstruktur + Metadaten-JSON, Platzhalter + Liste benötigter Aufnahmen), Sound Lab, Hörpositionen.
- [ ] Phase 6: Learn, Career.

### Offene Punkte aus Phase 1
- [ ] Klang nach Gehör abstimmen (Sound-Debug-Panel → JSON → Klangprofil). Technisch geprüft, aber noch von niemandem angehört.
- [ ] Performance auf echtem iPhone messen (Settings → Simulation zeigt Rate/Auslastung/fps). Bisher nur im Desktop-Chromium gemessen.
- [ ] 3D-Motor ist prozedural und eher schematisch; echtes GLB-Modell einbinden, sobald vorhanden (Draco-Loader fehlt noch).
- [ ] Bei hohen Drehzahlen „stroboskopiert“ die X-ray-Animation (60 fps vs. 70 Umdrehungen/s) – evtl. Bewegungsunschärfe.
- [ ] AGR, Partikelfilter, Kat-Temperatur sind im Physikmodell nicht enthalten.
- [ ] Aufnahme-Vergleich: Ordnungen werden als Liste ausgegeben, ein Balkendiagramm fehlt noch.
- [ ] Turbo-Kennfelder sind vereinfacht (Druckverhältnis aus Wellendrehzahl, keine Pumpgrenze).
