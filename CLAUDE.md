# CLAUDE.md – Regeln für jede Session in Engine Lab

Diese Regeln gelten immer. Die vollständige Spezifikation steht in `SPEC.md` – vor jeder Arbeit lesen.

## Arbeitsweise
- **Qualität vor Tempo.** Lieber eine Sache richtig als drei halb.
- **Nur EINE Phase pro Auftrag** (Phasen siehe `SPEC.md` → "Umsetzung in Phasen"). Nie vorgreifen, nie alles auf einmal.
- Vor jeder Phase: Plan schreiben (`docs/PLAN_PHASE<N>.md`), Rückfragen stellen, auf Florians OK warten. Erst dann Code.
- Unklar? Fragen statt raten.

## Design (verbindlich)
- Die Screenshots in `/reference` sind die **verbindliche Design-Vorlage**.
  - `reference/original/` = Original-Screenshots (iPhone hochkant aufgenommen, App läuft quer).
  - `reference/landscape-*.png` = gedreht + zugeschnitten auf den App-Bereich.
  - `reference/ref-844x390-*.png` = auf 844×390 skaliert, direkt vergleichbar mit Playwright-Screenshots.
- Ziel-Viewport: iPhone quer, **844×390** CSS-px (Safe-Areas beachten). Desktop muss ebenfalls laufen.
- Dunkles UI (fast schwarz), dezente Ränder, abgerundete Panels, technischer Look – **kein Arcade-Look**.
- Zahlen in Monospace, Einheiten klein daneben (PS, Nm, bar, kPa, °, °C – Florian will PS und bar statt hp/psi).
- Layout: linke Navigation, Kopfzeile (Motorname, Map, Warnleuchten, Slot, RUN, X-ray, View), rechte Bedienleiste (KEY, START/STOP, Dyno-Modus, Ziel-Drehzahl, Gas-Slider 0/50/WOT).
- Kein fremdes Branding übernehmen (Name/Logo aus den Referenzen), nur Look & Layout.

## Qualität – Pflicht nach jeder Phase
1. `npm run build` und Typecheck ohne Fehler.
2. App starten, mit Playwright Screenshots in **844×390** machen (alle in der Phase gebauten Screens).
3. Mit `/reference` vergleichen und nachbessern, bis Look und Abstände wirklich passen.
4. **Keine Konsolenfehler/-warnings** (Playwright prüft `console` + `pageerror`).
5. **Audio ohne Knacken:** keine Diskontinuitäten im Ausgangssignal (Offline-Test des Worklet-DSP: Sprung-/Klick-Detektor), keine Buffer-Underruns, Parameter immer geglättet.
6. 60 fps-Ziel auf dem iPhone: keine Allokationen im Audio-Thread und im Render-Loop, Sim im Worker.
7. **Ehrlicher Statusbericht:** Was funktioniert, was nicht, was ist noch hässlich.

## Keine Fake-Funktionen
- Keine Buttons, die nichts tun. Was in der aktuellen Phase nicht existiert, wird **nicht angezeigt** oder klar als deaktiviert markiert ("kommt in Phase N").
- Keine Dummy-Werte, die echt aussehen. Jede angezeigte Zahl kommt aus der Simulation.
- Keine erfundenen Sound-Samples. Platzhalter + Doku, welche Aufnahmen gebraucht werden.
- Alles Fehlende kommt in die **TODO-Liste in der README**.

## Physik
- Werte müssen physikalisch plausibel sein (z. B. 1.9 TDI ~ 77–96 kW Serie, nicht 500 PS).
- Motordaten stehen in `src/data/engines/`, nicht hart im Code verteilt.

## Code
- TypeScript strict. Module: `src/sim/`, `src/audio/`, `src/ui/`, `src/data/engines/`.
- Simulation läuft im Web Worker, Sound im AudioWorklet (48 kHz), Rendering im Main Thread.
- Deploy: GitHub Actions → GitHub Pages bei jedem Push auf `main`.

## Kommunikation
- Florian mag lockeres Deutsch, einfach erklärt, gern mal ein frecher Spruch.
