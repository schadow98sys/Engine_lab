# Plan Phase 3 – Dyno-Sheet, Logs, Warnleuchten, Schadensmodell

Status: **OK von Florian (13.12.)**, Antworten in §9.

Grundlage: SPEC.md (Screens 3 + 4, "Umsetzung in Phasen" Nr. 3), Florians Auftrag vom 13.12. (Punkte 1–6),
Referenzen `reference/ref-844x390-dyno.png` (Dyno-Sheet) und `reference/ref-844x390-logs.png` (Data log).

---

## 0. Umfang: Vorschlag Phase 3 + Phase 3b

Florians Punkte 1–5 (Dyno-Sheet, Logs, Warnleuchten, Schadensmodell, iPhone) sind schon eine große Phase –
das Schadensmodell allein greift in Physik, Sound, 3D und UI ein. Getriebe + Rollenprüfstand (Punkt 6)
ist ein eigenes Fahrzeugmodell (Antriebsstrang, Kupplung, Reifen, Rolle) mit eigenem Sound-Verhalten.

**Vorschlag:** Punkt 6 wird **Phase 3b** (eigener Plan, eigener PR direkt im Anschluss).
In Phase 3 baue ich die Teile so, dass 3b nur andocken muss:
- Dyno-Sheet-Läufe haben ein Feld `stand: 'engine' | 'roller'` + optional `gear`, `wheelPower` (leer in Phase 3).
- Log-Kanäle sind eine Liste aus den Motordaten; Gang/km/h/Kupplung kommen in 3b einfach dazu.
- Getriebe-Datenformat (`src/data/engines/…` → `drivetrain`) lege ich in 3b an, nicht jetzt.

Grobe Vorschau 3b (Details erst im 3b-Plan): Modus "Rolle" neben Motorprüfstand; 5-Gang mit echten
Übersetzungen des 1.9 TDI (recherchiere ich dann), Achse, Radgröße, Masse; Kupplung als Slider mit
Reibmodell (Schleifen, Abwürgen); Schaltbuttons; Anzeige Gang/km/h; Schaltpause, Schub, Turbo-Schnaufen,
Drehzahlsprung beim Runterschalten; Radleistung + errechnete Motorleistung; optional Automatik.

---

## 1. Dyno-Sheet

### 1.1 Messung (im Worker, nicht per 60-Hz-Snapshot)
- Während eines Pulls zeichnet der Worker in **50-rpm-Schritten** auf (1400–4500 rpm ≈ 62 Punkte),
  jeweils Mittelwert über das Fenster (glatte Kurve, kein Snapshot-Zittern).
- Drehmoment = gemessenes Bremsmoment + Trägheitskorrektur (J·dω/dt), wie ein echter Prüfstand.
- Pro Punkt: rpm, Nm, PS, λ, Rauchgrenze-λ, **Trübung** (k-Wert m⁻¹, wie bei der AU), Ladedruck Ist/Soll
  (rel. bar), Spritzbeginn, Menge mg/Hub, EGT, IAT, Umgebungsdruck/-temperatur.
- **Rauchmodell neu:** Trübung aus λ und Mischung (empirische Kurve: unter λ≈1,5 steigt sie steil;
  Serie bei Volllast ~0,5–1 m⁻¹, überfettet 3–6 m⁻¹). Wird auch Log-Kanal und Grundlage für die SMOKE-Leuchte.
- Ein Lauf: Name ("Run 3"), Map-Name, Datum/Uhrzeit, Korrekturnorm, Umgebung, Peak-PS @rpm, Peak-Nm @rpm.
  Gespeichert in IndexedDB pro Motor (max. 50 Läufe, älteste ungepinnte fliegen raus).

### 1.2 Korrekturfaktor (wählbar)
| Norm | Bezug | Formel |
|---|---|---|
| Ohne | – | 1 |
| DIN 70020 | 1013 mbar, 20 °C | (1013/p)·√(T/293) |
| EWG 80/1269 / ISO 1585 (Diesel-Norm in der EU) | 990 mbar trocken, 25 °C | fa^fm mit fa=(99/p)^0,65·(T/298)^0,5, fm aus Menge/Ladedruck |
| SAE J1349 | 990 mbar trocken, 25 °C | 1,18·(99/pd)·√(T/298) − 0,18 |

Damit das nicht nur Deko ist: **Umgebungsbedingungen in den Settings** (Luftdruck 900–1050 mbar,
Temperatur −10…40 °C). Die gehen echt in die Physik (Luftdichte → Ladedruck, Rauchgrenze, Leistung).
Ein Pull bei 35 °C hat dann real weniger Leistung, die Korrektur rechnet es auf Normbedingungen zurück.
Die Norm kann man nachträglich umschalten – gespeichert werden Rohwerte + Umgebung.

### 1.3 UI (844×390, wie Referenz)
- Panel unten rechts über dem 3D-Bild: Titel "Dyno sheet", Tabs **Power / Mixture / Boost / Timing**,
  Peak-Anzeige ("106 PS"), **Records**, **⤢** (Vollbild über den ganzen Mittelbereich), **−** (einklappen).
- **Power:** PS durchgezogen, Nm gestrichelt, zwei Y-Achsen. Peaks als Punkt direkt an der Kurve mit
  Label ("106 PS @ 4000").
- **Mixture:** λ + Rauchgrenze-λ (gestrichelt) + Trübung (zweite Achse).
- **Boost:** Ladedruck Ist (rel. bar) + Soll gestrichelt.
- **Timing:** Spritzbeginn (° v.OT) + Menge mg/Hub.
- Läufe vergleichen: unten Chips pro Lauf ("106 PS · Run 3 · Stage 1"), antippen = ein-/ausblenden,
  jeder Lauf eigene Farbe (max. 4 gleichzeitig). Der aktuelle Lauf zeichnet sich live mit.
- **Records:** Liste nach Peak-PS sortiert: Name, Map, Datum, PS, Nm, Norm. Aktionen: umbenennen,
  anpinnen, löschen (zweimal tippen), "zum Vergleich".
- Gezeichnet mit Canvas 2D, nur neu wenn sich was ändert (kein Dauer-Redraw).
- Die Dyno-Kacheln links bleiben; das Sheet überlagert wie in der Referenz den unteren 3D-Bereich.

---

## 2. Logs

### 2.1 Aufzeichnung
- Worker schreibt mit **50 Hz** in einen Ringpuffer (Float32, vorab allokiert), schickt alle 100 ms
  einen Block an den Main Thread (transferable, keine Kopien im Takt).
- Main hält einen **10-Minuten-Ringpuffer** (≈ 30 000 Samples × ~28 Kanäle ≈ 3,4 MB).
- Ereignis-Marker auf der Zeitachse: Pull Start/Ende, Map-Wechsel, Warnleuchte rot, Schaden.

### 2.2 Diesel-Kanäle (aus den Motordaten, pro Motortyp)
Drehzahl, Gaspedal, Menge Soll / Ist (mg/Hub), PD-Dauer (°KW), Spritzbeginn, Pilot-Abstand,
Einspritzdruck PD (bar), λ, Rauchgrenze-λ, Trübung (m⁻¹), Ladedruck Ist / Soll, VTG-Stellung,
AGR-Rate, EGT, IAT, Kühlmittel, Öl, Öldruck, Spitzendruck, Druckanstieg, Drehmoment, Leistung,
Bremsmoment, Begrenzer-Status, Belastung des kritischsten Bauteils (%).
Benziner-Kanäle (Zündung, Klopfen, Duty …) kommen mit dem Benziner in Phase 4.

### 2.3 UI (wie Referenz)
- Kopf: "Data log", **+ / −** (Zoom), **All**, **Live** (Live/Pause), **Clear**, "22 s shown · live",
  dazu **Kanäle**, **Speichern**, **CSV**.
- 7 Spuren übereinander, je bis zu 2 Kanäle mit Name + Wert in Kanalfarbe (wie Referenz).
  Vorbelegung Diesel: Drehzahl+Gas · Ladedruck Ist+Soll · λ+Rauchgrenze · Spritzbeginn+Menge ·
  VTG+AGR · EGT+IAT · Spitzendruck+Trübung.
- **Kanäle:** Blatt mit allen Kanälen, antippen = Spur zuweisen/ausblenden. Auswahl wird gespeichert.
- Zoom: + / − und Zwei-Finger-Pinch (5 s … 10 min). Scrollen: ziehen (pausiert automatisch).
- **Cursor:** tippen/ziehen → senkrechte Linie, alle Werte in den Spur-Labels zeigen den Cursor-Zeitpunkt.
- **→ Tune:** am Cursor erscheint ein Knopf "In Tune öffnen" mit Tabellenauswahl (Fahrerwunsch,
  Spritzbeginn, PD-Dauer, Ladedruck-Soll, VTG …). Springt in die Tabelle und markiert die Zelle,
  die zu dem Zeitpunkt aktiv war (dafür loggen wir die Achswerte rpm/Pedal/Menge/Luft/Kühlmittel mit).
- Der "Log"-Knopf im Tune (bisher "Phase 3") öffnet die Logs an der aktuellen Zeit.
- **Speichern:** Ausschnitt oder ganzer Puffer als benannter Log (IndexedDB, max. 20 Logs).
  Liste gespeicherter Logs zum Öffnen/Löschen. **CSV-Export** mit Einheiten im Kopf.
- Canvas 2D, Redraw max. 30 Hz und nur wenn der Screen sichtbar ist; Min/Max-Dezimierung pro Pixel
  (bleibt auch bei 10 min schnell).

---

## 3. Warnleuchten (echte Logik, pro Motortyp)

### 3.1 Diesel-Satz
| Leuchte | Gelb (Warnung) | Rot (gefährlich) |
|---|---|---|
| GLOW | Vorglühen läuft / Kaltstartphase | Glühkerze defekt (Schaden, falls wir's modellieren – sonst nur gelb) |
| SMOKE | Trübung > 1,5 m⁻¹ oder λ < Rauchgrenze | Trübung > 3 m⁻¹ |
| EGT | EGT > 780 °C | EGT > 850 °C oder Kolben-Belastung > 70 % |
| BOOST | Überladedruck / Ladedruckschutz aktiv | über Bauteilgrenze (Kopfdichtung/Turbo-Belastung > 70 %) |
| PRESS | Spitzendruck > 185 bar oder Druckanstieg > 12 bar/° | > 210 bar / 16 bar/° (Pleuel/Kopfdichtung) |
| HOT | Kühlmittel > 105 °C oder Öl > 130 °C | Kühlmittel > 115 °C oder Öl > 145 °C |
| LIMIT | Abregler / Drehmomentbegrenzer / Schutzfunktion aktiv | Turbo-Überdrehzahl |

- **PRESS** ersetzt beim Diesel KNOCK (es gibt kein Klopfen wie beim Benziner, aber zu harter
  Druckanstieg / zu viel Spitzendruck ist genau das Diesel-Gegenstück). → Rückfrage 2.
- Benziner bekommt später KNOCK / LEAN / FUEL / BOOST / HOT / LIMIT – die Kopfzeile baut sich aus der Liste der Motordaten.
- Alle Schwellen stehen in `src/data/engines/vw-19-tdi-pd.ts` → `warnings`, nicht im Code.
- Auswertung im Worker (gleiche Daten wie Schadensmodell), Mindestdauer + Hysterese gegen Flackern.
- **Kurzes Aufblinken:** Spitze kürzer als die Mindestdauer → Leuchte blitzt 400 ms auf.
- Antippen einer Leuchte → kleines Popover: Grund, aktueller Wert vs. Grenze, "Im Log zeigen".

---

## 4. Schadensmodell

### 4.1 Prinzip (kein Zufall)
Jedes Bauteil hat eine **Belastung** 0–100 %, die sich aus physikalischen Größen über die Zeit aufsummiert
(Schadensakkumulation nach Miner bzw. Zeitstandfestigkeit, Arrhenius-artig: je heißer/höher, desto
schneller). Unter der Dauerfestigkeit passiert nichts, Belastung baut sich dann langsam wieder ab
(nur thermische Anteile – Ermüdung bleibt).
- **50 %** → Warnung (Leuchte gelb/rot + Hinweis "Kolben Zyl. 3: Belastung 62 %").
- **100 %** → Schaden (Stufe 1: beschädigt, Motor läuft schlechter).
- Weiter belasten → Stufe 2: Ausfall (Motor geht aus oder läuft nur noch auf 3 Töpfen).
- Zylinder unterscheiden sich **deterministisch** (feste Gleichverteilungs-Faktoren aus den Motordaten,
  z. B. Zyl. 3 läuft 3 % heißer, wie bei echten R4 durch Kühlung) → reproduzierbar, nie Würfeln.

### 4.2 Bauteile beim Diesel
| Bauteil | Ursache (Größen) | Modell | Folgen Stufe 1 → Stufe 2 |
|---|---|---|---|
| **Kolben** (je Zyl.) | EGT, Menge, früher Spritzbeginn, Spitzendruck | Kolbenboden-Temperatur als thermisches Modell (τ ≈ 10 s), Zeitstandschaden über ~380 °C | Angeschmolzen: Kompressionsverlust 25 %, Blow-by, blauer Rauch, unrunder Lauf → Loch: Zylinder tot, viel Blow-by |
| **Pleuel** (je Zyl.) | Gaskraft aus Spitzendruck minus Massenkraft (= "zu viel Drehmoment") | Knicklast-Grenze sofort + Ermüdung (Wöhler, Miner) pro Arbeitsspiel | Verbogen: Verdichtung sinkt im Zylinder, Leistung runter, unrund → Bruch: Motor geht schlagartig aus |
| **Pleuellager** | Öltemperatur, Öldruck, Last | Verschleiß bei Öl > 140 °C oder Öldruck < 1 bar unter Last | Lagerspiel → **Pleuelklopfen** (lauter unter Lastwechsel) → Lagerfresser: Motor aus |
| **Turbo** | Wellendrehzahl, Turbinen-Eintrittstemperatur | Ermüdung über Nenndrehzahl (215 000 rpm), sofortiger Bruch > ~245 000 rpm; Hitzeanteil > 850 °C | Lagerschaden: Heulen/Schleifen, Wirkungsgrad runter, blauer Rauch → Totalausfall: kein Ladedruck, Schleifgeräusch |
| **Zylinderkopfdichtung** | Spitzendruck + Ladedruck, Kühlmitteltemperatur | Ermüdung über Dichtungsgrenze, beschleunigt bei Überhitzung | Undicht zwischen Zylinder und Kühlkreis: **Zischen** im Takt, Kühlmittel steigt, weißer Rauch, Kompressionsverlust → durchgebrannt: Zylinder fast tot, Überhitzung |
| **Überhitzung** | Kühlmittel/Öl (das Kühlsystem hat echte Grenzen: Kühler-Leistung aus den Motordaten) | Kühlmittel > 120 °C → Kopfdichtung + Kolben beschleunigt, Öl > 150 °C → Lager | wirkt über die anderen Bauteile |

Wichtig: Serie im Normalbetrieb erreicht nie 50 %. Ein typischer "zu viel" Tune (z. B. +40 % Menge,
Spritzbeginn +6°) sollte nach ~30–90 s Volllast warnen und nach einigen Minuten kaputtgehen –
nachvollziehbar, nicht sofort. Extremes (Spitzendruck > Knickgrenze) knallt sofort. Die Zahlen kalibriere
ich mit Testläufen und schreibe sie in den Statusbericht.

### 4.3 Spürbar machen
- **Physik:** pro Zylinder Kompressionsverlust, Verdichtungsänderung, Leckage, toter Zylinder; Turbo
  Wirkungsgrad + Wellenreibung; Kopfdichtung Wärmeeintrag in Kühlmittel. Unrunder Lauf entsteht dadurch
  von selbst (ungleiche Zylinder → Drehzahlschwankung), Aussetzer auch.
- **Sound (AudioWorklet, alles geglättet, Klick-Tests):**
  - Pleuelklopfen: metallischer Schlag am OT des betroffenen Zylinders, lauter bei Lastwechsel.
  - Aussetzer: fehlende Abgasimpulse kommen direkt aus der Physik (der Synth nutzt echten Zylinderdruck).
  - Turbo: Heulen (Unwucht-Harmonische der Wellendrehzahl) + Schleifen (Rauschband, moduliert).
  - Kopfdichtung: Zischen im Takt des betroffenen Zylinders.
  - Motor-Aus bei Bruch: hartes Abwürgen, Nachlaufgeräusch.
- **3D:** Rauch aus dem Abgasrohr (Partikel, vorab allokiert): schwarz bei Überfettung, blau bei Öl
  (Kolben/Turbo), weiß bei Kühlmittel (Kopfdichtung). Kostet wenig, macht viel aus. → Rückfrage 8.
- **X-ray:** kaputtes Teil glüht rot/orange (Kolben, Pleuel, Lager, Turbo, Dichtung), Belastung ab 50 %
  gelblich. Verbogenes Pleuel sichtbar leicht verbogen.

### 4.4 Schadensbericht
Popup nach Schaden Stufe 1 und nach Ausfall:
- Was: "Kolben Zylinder 3 angeschmolzen".
- Warum (aus den Akkumulator-Anteilen berechnet): "EGT lag 48 s über 850 °C (max. 912 °C) bei
  Spritzbeginn 14° v.OT und 52 mg/Hub, Kolbenboden ~420 °C."
- Mini-Log der letzten 15 s (EGT, Spitzendruck, Ladedruck, Drehzahl, Belastung) + "Im Log öffnen".
- Knöpfe: **Reparieren** (alles zurück auf 0 %), **Schließen** (Motor bleibt kaputt, man kann weiter hören/schauen).

### 4.5 Motorzustand + Settings
- Neue Dyno-Kachel **ZUSTAND** (schlechtestes Bauteil, z. B. "Kolben 3 · 62 %"), antippen → Liste aller
  Bauteile mit Balken + **Reparieren**.
- Settings → **Schäden an/aus** (Sandbox). Sandbox: Belastung + Warnungen laufen weiter (man lernt was),
  aber es geht nichts kaputt. → Rückfrage 5.
- Schaden bleibt nach Neuladen erhalten, bis man repariert (IndexedDB). → Rückfrage 4.

---

## 5. iPhone & Performance
- Logs/Sheet: Canvas 2D, dezimiert, Redraw nur sichtbar + bei Änderung, max. 30 Hz.
- Worker: Logging + Schaden pro Arbeitsspiel, keine Allokation im Takt; Blocktransfer an Main.
- Audio: neue Schichten ohne Allokation, Parameter geglättet, Offline-Klick-Detektor für jede Schicht.
- Touch-Ziele ≥ 36 px, Pinch-Zoom im Log, Panels ein-/ausklappbar.

## 6. Reihenfolge
1. Rauchmodell, Umgebungsbedingungen, Warnleuchten-System (Daten + Worker + Kopfzeile + Popover)
2. Log-Aufzeichnung (Worker → Main Ringpuffer) + Logs-Screen (Spuren, Zoom, Cursor, Kanäle, Speichern, CSV, → Tune)
3. Pull-Aufzeichnung + Dyno-Sheet (Tabs, Peaks, Vergleich, Records, Korrektur)
4. Schadensmodell Physik (Akkumulatoren, Folgen), Kalibrierung mit Testläufen
5. Schadens-Sound, Rauch-Partikel, X-ray-Markierung
6. Schadensbericht, Zustand-Kachel, Reparieren, Sandbox-Schalter
7. Screenshots vs. Referenz, Tests, README, Statusbericht, PR

## 7. Tests / Abnahme
- Unit: Korrekturformeln gegen Normbeispiele; Pull-Aufzeichnung (Peak = Snapshot-Sweep ±1 %);
  Leuchten-Logik (Hysterese, Blink); Schaden deterministisch (gleicher Ablauf → gleicher Schaden,
  Serie 10 min Volllast → < 50 %, Extrem-Tune → Schaden in definierter Zeit); CSV-Format.
- Audio: Klick-Detektor für Pleuelklopfen, Turbo-Schleifen, Zischen, Motor-Aus; Map-/Schadenwechsel ohne Knacken.
- E2E (Playwright, 844×390): Pull → Kurve + Record; zwei Läufe vergleichen; Log Pause/Cursor/→ Tune;
  CSV-Download; Extrem-Tune → Leuchten → Schadensbericht → Reparieren; Sandbox an → kein Schaden.
- Screenshots: Dyno mit Sheet (vs. ref-dyno), Sheet Vollbild, Records, Logs (vs. ref-logs), Kanalauswahl,
  Schadensbericht, X-ray mit Schaden, Rauch. Keine Konsolenfehler.

## 8. Rückfragen an Florian
1. **Aufteilung:** Getriebe + Rolle als eigene **Phase 3b** direkt danach (Empfehlung) – ok?
2. **Diesel-Leuchten:** GLOW, SMOKE, EGT, BOOST, **PRESS** (Spitzendruck/Druckanstieg statt KNOCK), HOT, LIMIT – 7 Stück. Ok, oder PRESS weglassen?
3. **Korrektur:** Ohne / DIN 70020 / EWG 80/1269 / SAE J1349 + Umgebungsbedingungen in den Settings, die echt auf die Physik wirken – ok? Standard-Norm: EWG 80/1269 (Empfehlung, ist für Diesel üblich) oder DIN 70020?
4. **Schaden bleibt** nach Neuladen, bis du reparierst – ok?
5. **Sandbox:** Belastung + Warnungen laufen weiter, nur kaputt geht nichts – ok? Standard: Schäden **an**?
6. **CSV:** deutsches Excel-Format (Semikolon, Dezimalkomma) oder international (Komma, Punkt)?
7. **Log-Länge:** 10 min Live-Puffer bei 50 Hz, gespeicherte Logs max. 10 min, max. 20 Stück – reicht?
8. **Rauch im 3D** (schwarz/blau/weiß) – willst du das?
9. **Totalausfall** (Pleuel gerissen, Lagerfresser): Motor springt erst nach "Reparieren" wieder an – ok?
10. **Trübung** als k-Wert in m⁻¹ (wie bei der AU) – passt das als "Rauchwert"?

## 9. Antworten Florian (2026-12-13)
1. Getriebe + Rolle → eigene Phase 3b: ja.
2. Diesel-Leuchten GLOW, SMOKE, EGT, BOOST, PRESS, HOT, LIMIT: ja.
3. Korrekturnormen + Umgebung in Settings: ja, Standard EWG 80/1269.
4. Schaden bleibt nach Neuladen bis Reparieren: ja.
5. Schalter "Schäden an/aus" in den Settings, Standard **an** (per Entscheidungskarte bestätigt). Aus = Belastung + Warnungen laufen, nichts geht kaputt.
6. CSV: Semikolon + Dezimalkomma (deutsches Excel).
7. Log-Länge 10 min / max. 20 gespeicherte Logs: ja.
8. Rauch im 3D: ja.
9. Totalausfall → Start erst nach Reparieren: ja.
10. Trübung k-Wert m⁻¹: ja.
