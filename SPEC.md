# Projekt: Engine Lab – technischer Motor-Simulator

> Originale Spezifikation von Florian (2026-12-13). Verbindlich. Änderungen nur nach Absprache.

## Ziel
Baue einen realistischen, technisch wirkenden Motor-Simulator (KEIN Arcade-Look).
Der Spieler kann vorgefertigte Motoren fahren, auf dem Prüfstand testen und
abstimmen sowie eigene Motoren von Grund auf konstruieren. Kernversprechen:
Jeder Motor klingt wie sein reales Vorbild (ein 1.9 TDI muss nach 1.9 TDI
klingen, ein Boxer nach Boxer-Blubbern, ein Flatplane-V8 nach Kreischen).

## Plattform & Tech
- Web-App, läuft auf iPhone (Querformat) und Desktop
- TypeScript, Three.js (3D-Motor), Web Audio API mit AudioWorklet (Sound)
- Simulation in einem Web Worker, entkoppelt vom Rendering
- Speichern lokal (IndexedDB), Export/Import von Motoren & Maps als JSON

## Look & UI (orientiert an Referenz-Screenshots)
- Dunkles UI (fast schwarz), dezente Ränder, abgerundete Panels
- Zahlen in Monospace-Font, Einheiten klein daneben (hp, Nm, kPa, °, °C, psi)
- Linke Navigation: Garage, Tune, Dyno, Logs, Sound Lab, Builder, Learn, Career, Settings
- Kopfzeile: Motorname, aktive Map (z. B. "Base map"), Warnleuchten
  KNOCK / LEAN / FUEL / BOOST / HOT / LIMIT (grau = aus, gelb/rot = aktiv),
  RUN-Status, X-ray-Toggle, View-Toggle
- Rechte Bedienleiste: KEY (Zündung), START/STOP-Knopf, Dyno-Modus
  Free / Hold / Pull, Ziel-Drehzahl mit +/-, Gas-Slider mit Schnelltasten 0 / 50 / WOT
- Mehrere Motoren als wischbare Karten nebeneinander (Slot 1, 2, 3 …)

## Screens
1. GARAGE: Motorliste, 3D-Vorschau, Specs, Laden/Duplizieren/Löschen
2. TUNE:
   - Tabellen-Liste links, gruppiert:
     FUEL: Fuel VE, Lambda target, Warmup enrich, Cranking fuel, Accel enrich
     IGNITION: Ignition, IAT timing trim, Knock threshold, Coil dwell
     BOOST: Boost target, Wastegate duty
     IDLE: Idle target, Idle valve base
     DIESEL (nur bei Dieselmotoren): Einspritzmenge mg/Hub, Spritzbeginn,
     Raildruck bzw. Pumpe-Düse-Timing, VTG-Stellung, Rauchbegrenzer,
     Drehmomentbegrenzer, AGR, Glühzeit
   - Tabelle als Grid (RPM × MAP/Last) mit Heatmap-Farben, alternativ 3D-Fläche (drehbar)
   - Live-Cursor (pinker Punkt) zeigt die aktuelle Zelle, Zellen-Interpolation sichtbar
   - Live-Werte oben: RPM, MAP, Lambda/AFR vs. Ziel, IGN, Knock, Inj Duty, CL Trim, Boost
   - Werkzeuge: −, +, %, =, Interp, Smooth, Undo/Redo, Quick tune,
     Fix from pull, Apply learn, Log, Follow, Learn map
3. DYNO:
   - Großes 3D-Motormodell auf dem Prüfstand (X-ray zeigt Kolben, Kurbelwelle, Ventile in Bewegung)
   - Rundinstrumente: Drehzahlmesser, Ladedruck
   - Wideband-Balken RICH ↔ LEAN mit Zielmarke
   - Kacheln: Power, Torque, Timing, Knock, EGT, IAT, Coolant, Öldruck
   - Dyno-Sheet: hp- und Nm-Kurve über Drehzahl, Tabs Power / Mixture / Boost / Timing,
     Läufe vergleichen, Records, Peak-Wert-Anzeige
4. LOGS: Mehrkanal-Datalog (RPM, MAP, Lambda, Lambda target, Ignition, Knock retard,
   Injector duty, Fuel pressure, EGT, IAT, CL trim, WG duty, Throttle),
   Live/Pause, Zoom, Kanäle an/aus, Cursor mit Werten
5. BUILDER: Motor von Grund auf bauen (siehe unten)
6. SOUND LAB: Klang analysieren und formen (siehe unten)
7. LEARN: Kurze Lektionen (Was ist VE? Warum klopft ein Motor? Diesel vs. Benziner)
8. CAREER: Aufträge ("Leerlauf stabilisieren", "Teillast-Gemisch auf ±5 % bringen",
   "350 PS ohne Klopfen"), Budget, Teile freischalten
9. SERVICE: Wartung und Diagnose (eigener Bereich in der Navigation, siehe unten)

## Service (Wartung & Diagnose)
Eigener Screen in der linken Navigation. Alles wirkt echt auf Physik, Sound und Schadensmodell.

Wartungsteile mit Zustand, Alterung und Intervall (Betriebsstunden/Kilometer):
- Motoröl: verschiedene Viskositäten (z. B. 0W-30, 5W-30, 5W-40, 10W-40, 15W-40) und
  Freigaben (z. B. VW 505 01 / 506 01 / 507 00). Wirkung auf Öldruck, Reibung,
  Kaltstart und Verschleiß. Öl altert (Scherung, Oxidation), beim Diesel Rußeintrag.
- Zahnriemen + Wasserpumpe mit Wechselintervall; Riss = Ventilschaden (Ventile treffen Kolben).
- Luftfilter (Druckverlust → weniger Luft), Kraftstofffilter (Förderdruck).
- Glühkerzen (Kaltstart, weißer Rauch, Fehlzündungen beim Start).
- Injektoren / PD-Elemente (Mengenstreuung pro Zylinder, Tropfen, Spritzbild).
- AGR-Ventil + Ansaugbrücke verkokt (weniger Luft, AGR klemmt).
- Ladeluftschläuche undicht (Ladedruckverlust, hörbares Zischen).
- Kühlmittel + Thermostat (klemmt offen = kalt, klemmt zu = Überhitzung).

Diagnose:
- Kompressionstest (pro Zylinder, Anlasser-Drehzahl), Druckverlusttest (Ventile, Ringe, Dichtung)
- Ladeluftstrecke abdrücken (Leck finden)
- Ölanalyse (Viskosität, Ruß, Kraftstoff-/Kühlmitteleintrag, Abrieb)
- Fehlerspeicher (Fehlercodes mit Umgebungsbedingungen) und Messwerte (wie ein Diagnosetester)

Architektur-Voraussetzung (ab Phase 4a angelegt): Jedes Bauteil hat einen Zustand
(Verschleiß 0–1, Alter), der Motor zählt Betriebsstunden und Kilometer, Ölzustand und
Wartungsintervalle sind Teil des gespeicherten Motorzustands.

## Motor-Builder (von Grund auf)
- Bauform: Reihe, V (Bankwinkel frei), Boxer, VR, W, Einzylinder, Wankel
- Zylinderzahl 1–16, Bohrung, Hub, Pleuellänge, Verdichtung
- Kurbelwelle: Crossplane/Flatplane, Hubzapfenversatz, Zündfolge frei wählbar
- Zylinderkopf: Ventile pro Zylinder, Nockenprofile (Hub, Öffnungsdauer, Spreizung), VVT
- Kraftstoff: Benzin (ROZ wählbar), Diesel, E85, Methanol
- Gemischbildung: Saugrohr, Direkteinspritzung, Common Rail, Pumpe-Düse,
  Verteilereinspritzpumpe, Vergaser
- Aufladung: Sauger, Turbo (Größe, A/R, Verdichterkennfeld), Twin-Turbo,
  Registeraufladung, VTG, elektrischer Verdichter, Kompressor
  (Roots/Schraube/Radial), Ladeluftkühler
- Ansaugung: Plenum-Volumen, Saugrohrlängen, Drosselklappe vs. Einzeldrossel
- Abgas: Krümmerlängen (gleich/ungleich lang), Sammler, Rohrdurchmesser,
  Kat, Partikelfilter, Schalldämpfer (Typ, Volumen), Endrohre
- Innereien: Guss/geschmiedet, Drehzahl- und Belastungsgrenzen
- Schäden: Klopfen → Kolbenschaden, Überdrehen → Ventil/Pleuel,
  zu mager/zu heiß → Schmelzschaden, zu viel Ladedruck → Kopfdichtung,
  zu viel Einspritzmenge beim Diesel → Rauch, EGT-Überhitzung, Turboschaden
- Jede Änderung beeinflusst Physik UND Sound

## Vorgefertigte Motoren (mit eigenem Klangprofil)

### Benziner
- 1.8T 20V R4 Turbo (5 Ventile pro Zylinder, Saugrohreinspritzung,
  kleiner Turbo, Begrenzer ~6800 rpm; typisches Turbo-Pfeifen und
  "Pssh" vom Schubumluftventil beim Gaswegnehmen, rauer 4-Zylinder-Klang)
- 2.0 R4 Turbo-Benziner, Direkteinspritzung
- 2.5 R5 Turbo (typisches ungleichmäßiges 5-Zylinder-Wobbeln)
- 3.0 R6 Turbo (seidig, sauberes Hochdrehen)
- 2.5 Boxer-4 Turbo mit ungleich langen Krümmern (Boxer-Blubbern)
- 3.0 Boxer-6 Sauger (heller, rauer Saugerklang)
- 5.7 V8 Crossplane Sauger (amerikanisches Blubbern)
- 4.0 V8 Flatplane Sauger (hohes Kreischen)
- 4.4 V8 Twin-Turbo
- 5.2 V10 Sauger, 6.5 V12 Sauger
- 1.0 R3 Turbo (dreizylindertypisches Brummen)
- 1.3 Wankel (Zweischeiben, Brrrap-Leerlauf)
- 1.0 R4 Motorrad-Motor (Drehzahl bis 14 000)
- Einzylinder und 45°-V2

### Diesel
- 1.9 TDI R4, Pumpe-Düse, VTG-Turbo (starkes Nageln, Leerlauf ~880 rpm,
  Begrenzer ~4800 rpm, Turbo-Pfeifen und Schnaufen)
- 2.0 TDI R4, Common Rail, VTG-Turbo (deutlich leiser und weicher als
  Pumpe-Düse, weniger Nageln, Begrenzer ~5000 rpm)
- 2.5 TDI V6, 90° Bankwinkel, Verteilereinspritzpumpe (VP44), 4 Ventile
  pro Zylinder (rauer, leicht unrunder V6-Diesel, kerniger Leerlauf,
  Begrenzer ~4600 rpm)
- 3.0 TDI V6, 90°, Common Rail mit Piezo-Injektoren, VTG-Turbo (tiefer,
  voller und kultivierter V6-Diesel, kräftiges Drehmoment ab ~1500 rpm,
  Begrenzer ~5000 rpm)
- 4.0 TDI V8, Biturbo mit Registeraufladung plus elektrisch angetriebenem
  Verdichter gegen das Turboloch (tiefes V8-Diesel-Grollen, Leerlauf ~650 rpm,
  Begrenzer ~5000 rpm; E-Verdichter mit eigenem Hochdrehgeräusch simulieren)

Wichtig für alle Motoren: Jeder Motor muss **hörbar anders** klingen (Einspritzsystem,
Zylinderzahl, Bankwinkel, Zündfolge, Aufladung) und bekommt ein **eigenes, passendes Getriebe**
(Übersetzungen, Achse, Reifen, Fahrzeugmasse) für den Rollenprüfstand.

Wichtig für die Diesel: Jeder Motor bekommt ein eigenes Einspritzsystem-Modell
(Pumpe-Düse / Verteilerpumpe / Common Rail Magnetventil / Piezo), weil das
den Klang stark prägt. Je älter das System, desto härter das Nageln.
Beim 4.0 TDI muss das Zusammenspiel von E-Verdichter, kleinem und großem
Turbo im Boost-Log sichtbar sein.

## Physik-Simulation
- 0D/1D-Motormodell pro Zylinder, kurbelwinkelaufgelöst
- Luftmasse aus VE, MAP, IAT; Verbrennung über Wiebe-Funktion;
  Diesel mit Zündverzug, Vor- und Haupteinspritzung und steilem Druckanstieg
- Drehmoment aus Zylinderdruck, Reib- und Pumpverluste
- Turbo-Modell mit Wellendrehzahl, Verdichter- und Turbinenkennfeld,
  Turboloch, Wastegate/VTG-Regelung, Blow-off, Registerumschaltung, E-Verdichter
- Thermik: EGT, Kühlmittel, Öl, Ladelufttemperatur
- Klopfmodell (abhängig von Zündzeitpunkt, Oktanzahl, Ladedruck, IAT)
- Lambda-Regelung mit Closed-Loop-Trim, Einspritzventil-Duty, Kraftstoffdruck
- Diesel: Rauchgrenze abhängig von Lambda, Raildruck-Regelung, Glühkerzen beim Kaltstart
- Dyno-Modi: Free (Leerlauf/Gas), Hold (Drehzahl konstant halten), Pull (Volllast-Hochlauf)

## SOUND-SYSTEM (wichtigster Teil)
Hybrid-Ansatz aus zwei Schichten, die überblendet werden:

A) PHYSIKBASIERTE SYNTHESE (immer aktiv, für alle Motoren, auch selbst gebaute)
- Jedes Verbrennungsereignis erzeugt einen Abgasimpuls zum echten Kurbelwinkel
  gemäß Zündfolge (ungleiche Abstände bei Crossplane/Boxer/R5/90°-V6 → typischer Charakter)
- Impulsform abhängig von Last, Zylinderdruck, Kraftstoff (Diesel = hart und kantig)
- Abgasanlage als Waveguide-Modell (Delay-Lines mit Krümmerlängen, Sammler,
  Resonatoren, Schalldämpfer-Filter), damit Bauteiländerungen hörbar werden
- Zusätzliche Schichten: Ansauggeräusch, Ventiltrieb-Ticken, Einspritzdüsen-Ticken,
  Diesel-Nageln (je nach Einspritzsystem), Turbo-Pfeifen (Frequenz aus Wellendrehzahl),
  Blow-off/Schubumluft, Wastegate-Flattern, E-Verdichter-Surren, Kompressor-Heulen,
  Steuerkette/Zahnriemen, Anlasser, Schubabschaltung, Fehlzündungen/Knallen im Schub,
  Drehzahlbegrenzer-Stottern, Klopf-Klingeln
- Läuft im AudioWorklet mit 48 kHz, niedrige Latenz, keine Knackser

B) SAMPLE-BASIERTE SCHICHT (für maximal echten Klang der Serienmotoren)
- Pro Motor ein Sample-Paket: On-Load- und Off-Load-Loops in Drehzahlstufen
  (z. B. alle 500 rpm), Leerlauf-Loop, Start- und Stopp-Sounds, getrennte
  Spuren für Auspuff, Motorraum und Ansaugung
- Überblendung nach Drehzahl und Last, Pitch-Shift nur im kleinen Bereich,
  Granular-Synthese für fließende Übergänge
- Ordnerstruktur und Metadaten-JSON definieren (Drehzahl, Last, Mikrofonposition),
  damit eigene Aufnahmen per Drag & Drop eingebunden werden können
- KEINE erfundenen Samples verwenden: Platzhalter anlegen und dokumentieren,
  welche Aufnahmen benötigt werden

Mix & Hörposition:
- Kameras/Hörpositionen: Auspuff hinten, Motorraum, Innenraum, Prüfstandsraum (Hall)
- Lautstärke, Filter und Hall je nach Position

Sound Lab:
- Live-Spektrum und Ordnungsanalyse (Motorordnungen über Drehzahl)
- Regler für Krümmerlängen, Schalldämpfer, Ansaug-Resonanz zum Ausprobieren
- A/B-Vergleich zweier Setups

## Umsetzung in Phasen
1. ✓ Grundgerüst: UI-Layout, Navigation, ein Motor (1.9 TDI) mit Physik, Dyno und Synthese-Sound
2. ✓ Tune-Screen mit Grid/3D-Tabellen (inkl. Diesel-Tabellen), Live-Cursor und Werkzeugen
3. ✓ Logs, Dyno-Sheet, Warnleuchten, Schadensmodell
3b. ✓ Getriebe (5-Gang, Kupplung) und Rollenprüfstand (Radleistung, Pull im Gang)
4a. Motor-Builder + Diesel-Familie: 2.0 TDI R4 (Common Rail), 2.5 TDI V6 (VP44),
    3.0 TDI V6 (CR Piezo), 4.0 TDI V8 (Biturbo + E-Verdichter); Garage.
    Erster Schritt: Architektur für Verschleiß/Betriebsstunden/Kilometer/Ölzustand/
    Wartungsintervalle im Motorzustand (noch keine Service-Funktionen).
4b. Benziner-Basis: 1.8T 20V, 2.0 R4 Turbo DI, 2.5 R5 Turbo, 3.0 R6 Turbo, 1.0 R3 Turbo
4c. Exoten: Boxer-4, Boxer-6, V8 Crossplane, V8 Flatplane, V8 Twin-Turbo, V10, V12,
    Wankel, Motorrad-R4, Einzylinder, V2
5. Service: Wartung (Öl, Zahnriemen/Wasserpumpe, Filter, Glühkerzen, Injektoren/PD,
   AGR/Ansaugbrücke, Ladeluftschläuche, Kühlmittel/Thermostat) und Diagnose
   (Kompression, Druckverlust, Ladeluft abdrücken, Ölanalyse, Fehlerspeicher, Messwerte)
6. Sample-Schicht, Sound Lab, Hörpositionen
7. Learn und Career

## Qualitätsanforderungen
- Stabile 60 fps auf dem iPhone, Audio ohne Aussetzer
- Werte physikalisch plausibel (kein 1.9 TDI mit 500 PS ohne Umbauten)
- Sauber modularer Code: sim/, audio/, ui/, data/engines/
- Nach jeder Phase lauffähig; kurze README mit Bedienung
