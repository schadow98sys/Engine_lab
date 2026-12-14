# Engine Lab

Technischer Motor-Simulator im Browser (iPhone quer + Desktop). Spezifikation: [SPEC.md](SPEC.md), Regeln: [CLAUDE.md](CLAUDE.md).

**Stand: Phase 4a.1** – Fünf Diesel in der **Garage** (1.9 TDI PD, 2.0 TDI CR, 2.5 TDI V6, 3.0 TDI V6, 4.0 TDI V8), jeder mit eigenem Getriebe, eigenem 3D-Modell und eigenem Klang, dazu Motorzustand pro Slot (Betriebsstunden, km, Verschleiß, Öl). Jeder Motor hat Physik, Prüfstand, Synthese-Sound, **Tune-Screen** (13 Diesel-Kennfelder, mehrere Maps), **Dyno-Sheet** (Kurven, Vergleich, Records, DIN/EWG/SAE), **Data log** (35 Kanäle, CSV), echten **Warnleuchten**, einem **Schadensmodell** (Kolben, Pleuel, Lager, Turbo, Kopfdichtung, Getriebe, Kupplung – sichtbar, hörbar, mit Bericht) und einen **Rollenprüfstand** mit Getriebe und Kupplung (selbst schalten, Radleistung, Motorleistung über Auslauf).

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
- Jede Änderung wirkt sofort auf Physik **und** Sound. Extreme Werte → Warnleuchten, Schutzfunktionen der ECU (Ladedruck-, Abgastemperaturschutz) und ab Phase 3 echte Schäden.
- **Log** (oben im Tune) springt in den Data log.

### Dyno-Sheet (Phase 3)

- Jeder **Pull** wird automatisch als Lauf gespeichert (Name, Map, Datum, Umgebungsbedingungen). Der Hochlauf startet nach 1,5 s Einschwingen bei Startdrehzahl.
- Tabs **Power** (PS + Nm), **Mixture** (λ + Rauchgrenze + Trübung k in m⁻¹), **Boost** (Ist/Soll), **Timing** (Spritzbeginn, Menge).
- Spitzenwerte stehen an der Kurve. **EWG/DIN/SAE/roh** antippen = Korrekturnorm wechseln (Standard EWG 80/1269). Luftdruck und Temperatur des Prüfraums in **Settings → Prüfstand & Umgebung**.
- **Records**: alle Läufe nach Leistung sortiert, umbenennen, anpinnen (★ wird nie automatisch gelöscht), löschen, Häkchen = im Sheet vergleichen (max. 4). **⤢** = groß, **−** = einklappen.

### Data log (Phase 3)

- Läuft immer mit (50 Hz, letzte 10 min). **Live** = Pause/Weiter, **+/−** Zoom, **All** = alles. Ziehen = scrollen, zwei Finger = Zoom.
- Antippen = Cursor mit allen Werten. **→ Tune** öffnet die Tabelle und markiert die Zelle, die in dem Moment aktiv war.
- **Kanäle**: 28 Diesel-Kanäle (Menge Soll/Ist, PD-Dauer, Spritzbeginn, Pilot, Einspritzdruck, λ, Trübung, Ladedruck, VTG, AGR, Turbo, EGT, Temperaturen, Öldruck, Spitzendruck, Druckanstieg, Moment, Leistung, Belastung …).
- **Speichern** (max. 20 Logs) und **CSV** (Excel: Semikolon + Dezimalkomma). Rote Markierungen = rote Leuchte, Schaden, Map-Wechsel, Pull.

### Warnleuchten (Phase 3)

`GLOW` Vorglühen · `SMOKE` Trübung (gelb ab 1,5, rot ab 3 m⁻¹) · `EGT` Abgastemperatur (780/850 °C) · `BOOST` Überladen · `PRESS` Spitzendruck/Druckanstieg (185/210 bar, 12/16 bar/°) · `HOT` Kühlmittel/Öl · `LIMIT` Turbo-Drehzahl. Gelb = Warnung, rot = Gefahr, kurzes Blinken = kurze Spitze. Antippen = Grund + aktueller Wert. Grenzen stehen in den Motordaten (`src/data/engines/`).

### Schäden (Phase 3)

- Jedes Bauteil sammelt Belastung (deterministisch, kein Zufall): **Kolben** (Kolbenboden-Temperatur aus EGT/Spritzbeginn), **Pleuel** (Spitzendruck: Ermüdung + Knickgrenze), **Pleuellager** (Öltemperatur/Öldruck), **Turbo** (Überdrehzahl, Hitze), **Kopfdichtung** (Spitzendruck, Ladedruck, Kühlmittel).
- Ab 50 % Warnung (Leuchte + gelbe Markierung im X-ray), 100 % beschädigt, 200 % kaputt. Spürbar: weniger Leistung, unrunder Lauf, Rauch (schwarz/blau/weiß), Geräusche (Lagerklopfen, Turbo-Schleifen, Zischen an der Dichtung, Schlag beim Totalausfall).
- Danach kommt ein **Schadensbericht** (was, warum, Log der letzten 15 s, „Im Log öffnen“). Kachel **Zustand** im Dyno = Übersicht aller Bauteile. **Reparieren** setzt alles zurück; ein Totalausfall (Pleuel gebrochen, Lager gefressen) springt bis dahin nicht mehr an, auch nicht nach Neuladen.
- **Settings → Schäden: aus (Sandbox)**: Belastung und Warnungen laufen weiter, aber nichts geht kaputt.

### Rollenprüfstand + Getriebe (Phase 3b)

- Kopfzeile **Motor | Rolle** = Prüfstand wählen. Auf der Rolle hängt der Motor mit Kupplung, 5-Gang-Getriebe (Golf V 1.9 TDI: 3,78 / 2,06 / 1,35 / 0,97 / 0,74, Achse 3,39), Antriebswellen und Rädern (195/65 R15) an einer Rolle. Daten in `src/data/engines/vw-19-tdi-pd.ts` (`drivetrain`).
- Rechte Spalte **ROLLE**:
  - **Straße** – die Rolle simuliert das Auto: 1361 kg, Luft- und Rollwiderstand. Anfahren, Schalten, Gas wegnehmen, Abwürgen – wie im Auto (flache Straße).
  - **Hold** – die Rolle hält die Zielgeschwindigkeit (**+ / −** 5 km/h).
  - **Pull** – Messlauf im eingelegten Gang (aus N: 4. Gang). Vollgas ab 1400 rpm mit 200 rpm/s, danach Kupplung auf und **Auslauf**: daraus werden die Schleppverluste (Getriebe, Reifen) bestimmt. Gespeichert wird **Radleistung** (gemessen) und **Motorleistung** = Rad + Verlust.
  - **▲ / ▼** = Gang hoch/runter, Anzeige Gang (N, 1–5) und km/h.
- **Settings → Schalten (Rolle)**:
  - **ohne Kupplung** (Standard): die Kupplung macht alles selbst, beim Schalten geht das Gas kurz weg. Runterschalten, das überdrehen würde, wird verweigert.
  - **mit Kupplung**: zusätzlicher Regler **KUPPL** (oben = getreten). Gang einlegen geht nur mit getretener Kupplung, sonst **kracht** es (Geräusch + Getriebe-Belastung). Kupplung schnappen lassen ohne Gas = abgewürgt. Runterschalten, das den Motor überdreht = Getriebeschaden. Langes Schleifen macht die Kupplung heiß (Kachel **Kupplung** °C), ab ca. 250 °C verschleißt sie, beschädigt rutscht sie, kaputt überträgt sie fast nichts mehr.
  - Ein beschädigter Gang heult und springt unter Last raus, ein kaputter Gang geht nicht mehr rein. **Reparieren** setzt alles zurück.
- Dyno-Sheet: Rollen-Läufe zeigen **Motor PS** (durchgezogen), **Nm** (gestrichelt) und **Rad PS** (gepunktet); Umschalter **rpm / km/h** für die X-Achse. Records zeigen „Rolle, 4. Gang“ und die Radleistung.
- Kacheln auf der Rolle: **Speed**, **Rad** (PS), **Kupplung** (°C) statt Spritzbeginn/Menge/IAT. Neue Log-Kanäle: Gang, km/h, Kupplungspedal, Schlupf, Kupplungstemperatur, Radmoment, Radleistung.
- Sound: Getriebeheulen (lastabhängig, lauter bei beschädigtem Gang), Reifen auf der Rolle, Kupplungsschleifen, Krachen beim Fehlschalten, Schaltpause mit Drehzahlsprung.

### Garage + Diesel-Familie (Phase 4a.1)

- **Garage** (linke Navigation oder Tipp auf den Slot-Chip in der Kopfzeile): jeder Motor ist ein **Slot** mit eigenen Maps, Läufen, Logs, Schäden und eigenem Zustand.
  **Laden** (App lädt neu mit dem Motor), **Umbenennen**, **Kopieren** (z. B. Serie + Stage 1 nebeneinander), **Export/Import** (JSON), **Löschen** (zweimal tippen, der geladene Slot lässt sich nicht löschen). Max. 24 Slots. Beim Start kommt der zuletzt geladene Slot.
- Zustand pro Slot: **Betriebsstunden** (laufen immer mit), **km** (nur auf der Rolle), Verschleiß je Bauteil, Ölzustand. Angezeigt in der Garage; Wartung und Diagnose kommen in Phase 5 (Service).

| Motor | Einspritzung | Aufladung | Serie | Getriebe / Auto |
|---|---|---|---|---|
| 1.9 TDI PD R4 | Pumpe-Düse | VTG | 105 PS / 250 Nm | 5-Gang, Golf V, Front |
| 2.0 TDI CR R4 (EA288) | Common Rail Magnetventil, 2000 bar | VTG | 150 PS / 320 Nm | 6-Gang, Golf VII, Front |
| 2.5 TDI V6 90° | Verteilerpumpe VP44 | VTG | 180 PS / 370 Nm | 6-Gang, A6 C5 quattro |
| 3.0 TDI V6 90° | Common Rail Piezo, 1600 bar | VTG | 225 PS / 450 Nm | 6-Gang, A6 4F quattro |
| 4.0 TDI V8 90° | Common Rail Piezo, 2500 bar | Register-Biturbo + E-Verdichter | 435 PS / 900 Nm | 8-Gang Wandler, SQ7, quattro |

- **4.0 TDI**: unten hilft der elektrische Verdichter (7 kW, Kachel/Log „E-Lader“), ab ca. 2500 rpm schaltet das Ventil den zweiten Turbo dazu (Log „Turbo 2“, „Register“). Tabellen dazu im Tune-Screen (**Register-Umschaltung**, **E-Verdichter**). 8 Gänge, geschaltet wie „ohne Kupplung“; ein echtes Automatik-Schaltprogramm kommt später.
- Common-Rail-Motoren haben die Tabelle **Raildruck-Soll** und die Kachel **RAIL**; PD-Dauer gibt es nur beim PD.
- quattro-Motoren stehen auf einer **Allrad-Rolle** (Längsmotor, Kardanwelle, vier Rollen; View schaltet zwischen Übersicht, Seite, oben).
- Klang: Zündfrequenz folgt Zylinderzahl und Zündfolge (R4 2. Ordnung, V6 3., V8 4.), V-Motoren haben zwei Krümmer-Bänke, Kette surrt anders als Zahnriemen, PD und VP44 nageln härter als Common Rail, Piezo am weichsten, beim V8 pfeifen zwei Turbos plus der E-Verdichter. Hörproben (offline aus derselben DSP gerendert): `sound-<motor>.wav` im Projektordner `engine-lab/phase4a/`.

### Benziner (Phase 4b.1)

| Motor | Gemisch | Aufladung | Serie | Getriebe / Auto |
|---|---|---|---|---|
| 1.8 T 20V R4 (AUQ) | Saugrohreinspritzung, 5 Ventile/Zyl. | K03s-artig, Wastegate + Schubumluftventil | 180 PS / 235 Nm (Sim: 181 / 237) | 6-Gang 02M, Golf IV GTI, Front |
| 2.0 TFSI R4 (EA113) | Direkteinspritzung, 110 bar | K03-artig, Wastegate + Schubumluftventil | 200 PS / 280 Nm (Sim: 205 / 271) | 6-Gang 02Q, Golf V GTI, Front |
| 2.5 TFSI R5 (CEPA) · 4b.2 | Direkteinspritzung, 120 bar | großer Lader, Wastegate | 340 PS / 450 Nm (Sim: 347 / 451) | 6-Gang 02Q, TT RS 8J, quattro (Motor quer, Haldex) |
| 3.0 R6 N55 · 4b.2 | Direkteinspritzung, 200 bar | Twin-Scroll, Wastegate | 306 PS / 400 Nm (Sim: 303 / 405) | 6-Gang, 335i F30, **Heck** |
| 1.0 TSI R3 (EA211) · 4b.2 | Direkteinspritzung, 250 bar | kleiner Lader, Wastegate | 115 PS / 200 Nm (Sim: 116 / 198) | 6-Gang, Polo VI, Front |

- Ottomotor-Physik: **Drosselklappe** + Saugrohr (Unterdruck im Leerlauf, Kachel MAP), **Zündung** mit Brenndauer (früh = mehr Druck, spät = heißes Abgas), **Klopfmodell** (Selbstzündung im Endgas, hängt an Zündung, Ladedruck, Ansaugtemperatur und Oktanzahl), **Wastegate**-Regler, **Schubumluftventil** (Pssh beim Gaswegnehmen), Schubabschaltung.
- **Klopfregelung**: Klopfsensor (Kachel/Log „Knock“) nimmt Zündung zurück; heftiges Klopfen setzt Kolben/Ringen zu (Schadensmodell). Leuchten **KNOCK**, **LEAN** (zu mager unter Last), **FUEL** (Einspritzung am Limit).
- **Oktanzahl** in Settings → Prüfstand: ROZ 91/95/98/102 (Standard 98). Mit 91 klopft die Serien-Zündung früher, die Klopfregelung nimmt mehr zurück.
- Tune-Tabellen für Benziner: Fuel VE, Lambda-Soll, Warmlauf, Startmenge, Beschleunigungsanreicherung, **Zündung**, IAT-Zündkorrektur, Klopfschwelle, Schließzeit, **Schub-Zündung** (früh = kein Knallen, sehr spät + Schubabschaltung aus = Nachverbrennung / Knallen), Ladedruck-Soll, **Wastegate-Duty**, Ladedruck-Begrenzung, Fahrpedal → Drosselklappe, Leerlauf, Drehzahlbegrenzer, Schubabschaltung. Quick tune kann **VE → Lambda** und **Zündung auf MBT** (bis kurz vor Klopfen) in der Zelle messen.
- Klang: Benziner weicher und höher als Diesel, Begrenzer, Pssh vom Schubumluftventil, Klopfen als helles Klingeln, TFSI tickert leise von den Injektoren, Knallen nur mit Schub-Map. Hörproben: `sound-<motor>.wav` im Projektordner `engine-lab/phase4b/`.
- **Phase 4b.2:** Zündfolgen R5 1-2-4-5-3 (2,5. Ordnung, das typische Fünfzylinder-Wobbeln), R6 1-5-3-6-2-4 (3. Ordnung, seidig), R3 1-2-3 (1,5. Ordnung, knurrig). Neue **Heckantriebs-Rolle** (Motor längs, Kardanwelle, nur die Hinterachse auf Rollen, vorn Radblöcke) und **quattro mit querem Motor** (Winkeltrieb am Getriebe, Kardanwelle nach hinten, alle vier Räder auf Rollen).
- 3D: Zündspulen statt Glühkerzen, Drosselklappe + Schubumluftventil statt AGR, Hochdruckpumpe + Rail beim TFSI, 3 Einlassventile beim 20V.

### Builder (B.1)

Eigene Diesel und Benziner in 8 Schritten bauen: **Grundmotor** (Reihe 2–6 oder V 6–12 Zylinder, Bohrung, Hub, Pleuel, Verdichtung, Kurbelwelle, Zündfolge mit „Vorschlag“), **Kopf** (2/3/4/5 Ventile, Tellergrößen, Nockenwellen, VVT), **Einspritzung** (PD, VP44, CR Magnet/Piezo, Saugrohr, Direkt), **Aufladung** (Sauger, Turbo aus dem Baukasten 36–76 mm mit Turbine klein/mittel/groß, Register-Biturbo + E-Verdichter beim Diesel, Ladeluftkühler, Ladedruck), **Luft + Abgas** (Saugrohr-/Krümmerlänge, Rohr, Schalldämpfer), **Innereien** (Kolben, Pleuel, Kopfdichtung, Kurbelwelle, Ventilfedern, Begrenzer, Leerlauf), **Getriebe** (Vorlage, Gänge, Achse, Reifen, Masse, Antrieb) und **Bauen**.

- Starten aus einer der 10 Vorlagen (alle Serienmotoren) oder leer. Rechts laufend: Hubraum, geschätzte Leistung/Drehmoment + Kurve, Zündabstand, Kolbengeschwindigkeit, Spitzendruck, Getriebe-Nennmoment und die Hinweise.
- **Rot** = kann die Simulation nicht rechnen (Bauen gesperrt), **gelb** = darfst du bauen, geht aber wahrscheinlich kaputt oder läuft schlecht (wie mit Florian besprochen: nur Rot blockt).
- **Prüflauf**: Der Motor läuft in der Simulation im Schnelldurchlauf warm auf dem Motorprüfstand und fährt jede Drehzahl unter Volllast. Wo eine Grenze überschritten wird, wird die Grund-Map vorsichtiger (Zündung bei Klopfen zurück, anfetten / Ladedruck runter bei zu heißem Abgas, Spritzbeginn früher oder später, Menge auf Ruß- und Getriebegrenze, Ladedruck runter wenn der Lader überdreht). Ergebnis: sicher, aber nicht optimal – Tunen ist dein Job. Gleicher Motor → gleiches Ergebnis.
- Speichern als **neuer Slot** in der Garage (Karte „Eigenbau“, Werte „Prüflauf“, Knopf „Im Builder“ zum Umbauen). Umbau standardmäßig als neuer Slot; **Überschreiben** geht mit Warnung: neue Maps, alle Teile neu, Stunden und km bleiben. Export/Import der Eigenbauten wie bei den Serienmotoren (Import prüft die Bauanleitung).
- Sauger bekommen keinen Turbo im 3D (Luftfilterkasten + Fallrohr), die Druckanzeige wird zur Saugrohr-Anzeige, keine BOOST-Leuchte, kein Boost-Tab, kein Turbo im Schadensmodell. Ungleichmäßige Zündabstände (z. B. V6 90° ohne Hubzapfenversatz, Crossplane-R4) laufen durch Simulation, Sound und 3D.
- Neu im Schadensmodell für Eigenbauten: **Pleuel-Überdrehzahl** (Massenkräfte) und **Ventilflattern** (Ventile im Kopf, ab einer Drehzahl, die an Ventilgröße, Hub und Federn hängt).
- **Nachbau-Test**: Alle 10 Vorlagen im Builder nachgebaut und durch den Prüflauf geschickt. Drehmoment überall innerhalb ±5 %, Leistung bei 8 von 10 innerhalb ±10 % (Unit-Test `tests/unit/builder.test.ts`):

| Vorlage | Serie | Nachbau |
|---|---|---|
| 1.9 TDI PD | 105 PS / 250 Nm | 126 PS / 254 Nm (**+21 %** Leistung, siehe unten) |
| 2.0 TDI CR | 150 / 320 | 159 / 319 |
| 2.5 TDI V6 | 179 / 370 | 178 / 383 |
| 3.0 TDI V6 | 224 / 450 | 243 / 464 |
| 4.0 TDI V8 | 435 / 900 | 390 / 944 (−10 %) |
| 1.8 T 20V | 179 / 235 | 192 / 247 |
| 2.0 TFSI | 200 / 280 | 205 / 287 |
| 2.5 TFSI R5 | 340 / 450 | 360 / 443 |
| 3.0 R6 N55 | 306 / 400 | 313 / 405 |
| 1.0 TSI R3 | 116 / 200 | 131 / 191 (**+13 %**, siehe unten) |

### Sound-Überarbeitung (14.12.)

Florian: „klingt wie ein Spielzeugmotor, beim Ausrollen zischt es wie ein Reifen, der Luft verliert“. Geändert:
- Auspuff voller: breitere Druckpulse, Bass-Shelf, Höhen abgesenkt, Körperschall-„Wumms“ jeder Verbrennung, jede Zylinder leicht unterschiedlich + Schwankung von Takt zu Takt (vor allem im Leerlauf) → weniger synthetisch.
- Ansauggeräusch jetzt tief und periodisch (Luftfilterkasten-Resonanz pro Ansaugtakt) statt Rauschen.
- Turbo-Luftrauschen nur noch, wenn der Lader wirklich Luft unter Last schiebt; beim Ausrollen kein Dauerzischen mehr.
- Schubumluftventil: kurzes Pssh beim Gaswegnehmen, danach Ruhe (vorher zischte es den ganzen Schub lang).
- Nageln, PD-Ticken (ohne Sprit fast still), Zahnriemen-/Ventilgeräusche deutlich leiser und tiefer.
- Hörproben: `sound-<motor>.wav` im Projektordner `engine-lab/sound-v2/`.
- **Nachtrag mit echter Aufnahme** (Florians 1.9 TDI, Handy im Innenraum, Leerlauf ~945 rpm + Beschleunigen bis ~2500): Die echte Aufnahme ist breitbandig (1–16 kHz nur 5–10 dB unter dem Bass) und voller Halbordnungen (jeder Zylinder nagelt anders). Die Synthese war nach der ersten Überarbeitung 10–25 dB zu dunkel. Jetzt: Nageln wieder kräftiger und breiter, jeder Zylinder nagelt verschieden stark und leicht versetzt, Verbrennungsrauschen unter Last, Höhenabsenkung fast weg. Leerlauf-Bänder liegen jetzt meist innerhalb von ~5 dB der Aufnahme. Halbordnungen sind noch ~10–20 dB schwächer als echt. Hörproben: `engine-lab/sound-v3/`.

Desktop-Tasten: `k` Zündung, `s` Start/Stop, `↑/↓` Gas ±10 %, Leertaste Vollgas/Leerlauf. Rolle: `e` hoch, `q` runter, `n` Neutral, `c` halten = Kupplung treten.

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
- [x] Phase 3: Logs, Dyno-Sheet, Warnleuchten, Schadensmodell.
- [x] Phase 3b: Getriebe (5-Gang, Kupplung) + Rollenprüfstand (Radleistung, Pull im Gang).
- [x] Phase 4a.1: Diesel-Familie (2.0 TDI R4, 2.5 TDI V6, 3.0 TDI V6, 4.0 TDI V8), Garage, Motorzustand (Verschleiß/Stunden/km/Öl).
- [x] Phase 4b.1: Ottomotor-Physik, Benzin-ECU, 1.8 T 20V + 2.0 TFSI.
- [x] Phase 4b.2: 2.5 R5 Turbo, 3.0 R6 Turbo (Heck-Rolle), 1.0 R3 Turbo.
- [x] Builder B.1: eigene Diesel + Benziner (Reihe + V), Prüflauf, Garage.
- [ ] Builder B.2: ungleich lange Krümmer, Einzeldrosseln, Plenum, Kat/DPF, Schalldämpfer-Typen, Kompressor (Roots/Schraube/Radial), Twin-Scroll, E85/Methanol, Benzin-Register-Biturbo/E-Verdichter. Vergaser ganz am Ende.
- [ ] Phase 4c: Exoten (Boxer-4, Boxer-6, V8 Crossplane/Flatplane/Twin-Turbo, V10, V12, Wankel, Motorrad-R4, Einzylinder, V2).
- [ ] Phase 5: Service (Wartung + Diagnose).
- [ ] Phase 6: Sample-Schicht, Sound Lab, Hörpositionen.
- [ ] Phase 7: Learn, Career.

### Offene Punkte aus Phase 1
- [ ] Klang nach Gehör abstimmen (Sound-Debug-Panel → JSON → Klangprofil). Technisch geprüft, aber noch von niemandem angehört.
- [ ] Performance auf echtem iPhone messen (Settings → Simulation zeigt Rate/Auslastung/fps). Bisher nur im Desktop-Chromium gemessen.
- [ ] 3D-Motor ist prozedural (Phase 2 neu: Rundungen, Rippen, Schrauben, VTG-Lader mit Schnecken, gebogene Rohre, PBR + AO). Ein professionelles GLB sähe trotzdem besser aus → einbinden, sobald vorhanden (Draco-Loader fehlt noch).
- [ ] Bei hohen Drehzahlen „stroboskopiert“ die X-ray-Animation (60 fps vs. 70 Umdrehungen/s) – evtl. Bewegungsunschärfe.
- [ ] Partikelfilter und Kat-Temperatur sind im Physikmodell nicht enthalten (AGR ist seit Phase 2 drin).
- [ ] Aufnahme-Vergleich: Ordnungen werden als Liste ausgegeben, ein Balkendiagramm fehlt noch.
- [ ] Turbo-Kennfelder sind vereinfacht (Druckverhältnis aus Wellendrehzahl, keine Pumpgrenze).

### Offene Punkte aus Phase 2
- [x] Benziner-Tabellen sind mit Phase 4b.1 im UI.
- [ ] „Apply learn“ gibt es nur für die VTG-Vorsteuerung. Leerlauf-Lernen fällt weg, weil die Leerlauf-Tabelle eine Solldrehzahl ist (der Regler gleicht selbst aus).
- [ ] Rauch-abhängiger Klang (Ruß bei zu fett) ist nicht modelliert; zu fett sieht man an λ, Trübung, SMOKE-Leuchte und Rauch im 3D.
- [ ] Liegt der Ladedruck-Sollwert über dem, was der Lader schafft, pendelt der Ladedruckschutz (Leuchte BOOST) – physikalisch so gewollt, aber etwas nervös.
- [ ] 3D: echte iPhone-fps noch nicht gemessen (Desktop: ~215 Draw Calls/Frame inkl. AO-Pass, ~265 k Dreiecke über beide Pässe). Schatten werden nur bei Modell-/X-ray-Wechsel neu berechnet.
- [ ] Prüfstandsraum ist schlicht (Wand, Kabelkanal, Licht); keine Abgasabsaugung mit Animation.

### Offene Punkte aus Phase 3
- [ ] Schadens-Geräusche (Klopfen, Schleifen, Zischen, Schlag) sind nur offline technisch geprüft (Pegel, kein Übersteuern, keine Klicks) – **noch nicht nach Gehör abgestimmt**.
- [ ] Schwarzer Rauch ist im dunklen Prüfraum eher dezent (dunkelgrau auf dunkel); blauer/weißer Rauch sieht man deutlich. Ruß-Partikel sind einfache weiche Punkte, kein Volumenrauch.
- [ ] Schadensmodell ist kalibriert auf „Serie hält ewig, grobe Tunes gehen in Sekunden bis Minuten kaputt“. Die Grenzwerte sind plausibel geschätzt, nicht aus echten Bauteil-Daten.
- [ ] Ein Totalausfall stoppt den Motor sofort; einen langsam „sterbenden“ Motor (Drehzahl bricht über Sekunden ein) gibt es nicht.
- [ ] Ventile, Einspritzdüsen und Kurbelwelle selbst gehen nicht kaputt (nur die 5 Bauteilgruppen oben).
- [ ] iPhone-Performance mit Dyno-Sheet + Rauch + Log nicht auf echtem Gerät gemessen (Desktop-Chromium flüssig).
- [x] Getriebe + Rollenprüfstand → Phase 3b.

### Offene Punkte aus Phase 3b
- [ ] **Automatik-Getriebe** (Wandler/DSG) – später (Florian: „später“).
- [ ] Die über den Auslauf errechnete Motorleistung liegt ca. **5 % unter** dem Motorprüfstand (Serie: ~99,5 statt ~105 PS). Grund: lastabhängige Verluste (Zahnreibung unter Last) und die Massenträgheit des Motors misst der Auslauf nicht mit. Das ist bei echten Rollen genauso, wir korrigieren es (noch) nicht künstlich.
- [ ] Getriebe-, Reifen- und Krach-Geräusche sind offline technisch geprüft (kein Übersteuern, keine Klicks), aber **nicht nach Gehör abgestimmt**. Zahnzahlen fürs Getriebeheulen sind typische Werte, keine echten 02J-Daten.
- [ ] 3D: Antriebsstrang ohne Karosserie, Räder stehen auf je einer Rolle (echte Rollen haben oft zwei pro Rad). Reifen walken nicht, kein Reifenschlupf auf der Rolle.
- [ ] Rückwärtsgang gibt es nicht (Florian: braucht man nicht). Nur flache Straße, kein Gefälle.
- [ ] Beim Hochschalten mit Automatik-Kupplung flackert die Drehzahl kurz hoch, wenn die Kupplung wieder greift und schon Vollgas anliegt (realistisch, aber nicht so sauber wie ein DSG).

### Offene Punkte aus Phase 4a.1
- [ ] **0–100 km/h zu langsam** bei den Serien-Autos (Rolle, Straße, selbst geschaltet): 2.0 9,3 s (echt 8,6), 2.5 10,3 s (8,9), 3.0 8,9 s (~7,3), 4.0 5,1 s (4,9). Vmax 2.0 210 (216), 2.5 212 (223), 3.0 221 (~240), 4.0 249 (Begrenzer 250). Gründe: Schaltpausen, Anfahren ohne Launch-Logik, Allrad-Verluste eher hoch. Wird beim Automatik-Programm nachgezogen.
- [ ] **Allrad-Verluste**: Rad- vs. Motorleistung beim 2.5 ~17 %, beim 4.0 ~15 % – realistisch obere Kante, noch nicht gegen echte Rollenmessungen geprüft.
- [ ] **Automatik** (4.0 TDI): echte 8 Gänge, aber du schaltest selbst (▲/▼); kein Wandler-Schlupf, kein eigenes Schaltprogramm.
- [ ] Klang der neuen Motoren nur per Messung geprüft (Ordnungen, Nagelhärte, keine Klicks), **nicht nach Gehör** mit echten Aufnahmen abgestimmt.
- [ ] Überdrehzahl des zweiten Turbos und des E-Verdichters steckt noch nicht im Schadensmodell (nur der Haupt-Turbo).
- [ ] 3D: V6/V8 und 2.0 CR sind prozedural und vereinfacht (z. B. keine Ladeluftstrecke zum V8-Plenum, Rail beim V-Motor nur angedeutet). Allrad-Rolle zeigt Reifen auf je einer Rolle, Hinterachse liegt im Raum außerhalb des Schattenbereichs.
- [x] Builder (eigene Motoren) – B.1 fertig.

### Offene Punkte aus Phase 4b.1
- [ ] **Leerlauf-EGT** der Benziner ~670 °C, echt eher 450–550 °C (Wärmeverlust im Krümmer stark vereinfacht). Volllast ~830–870 °C passt.
- [ ] Nach dem Warmstart kurzer Drehzahl-Einbruch (~730 rpm) bevor die Leerlaufregelung fängt.
- [ ] Kein **Verdichterpumpen**/Turboflattern, wenn man das Schubumluftventil wegmappt – kommt mit Phase 6 (Sound) bzw. später.
- [ ] Klopfschäden gehen recht schnell (~10 s heftiges Dauerklopfen bis Kolben/Ringe merklich leiden) – eher streng, wird nach Feedback angepasst.
- [ ] Benziner-Klang nur per Messung geprüft (Ordnungen, keine Klicks), **nicht nach Gehör** mit echten Aufnahmen abgestimmt.
- [ ] 3D-Benzinerteile vereinfacht (Ansaugbrücke/Ladeluftstrecke nur angedeutet, keine Ölwanne-Unterschiede).
- [ ] Kein E85/Flex-Fuel (später), Lambda-Sonde nur Breitband (keine Sprungsonde, wie besprochen).

### Offene Punkte aus Phase 4b.2
- [ ] **Getriebestufen geschätzt:** TT RS (02Q, Achsen 3,65/3,25 aus Audi-Daten, Gangstufen wie die starken 02Q-TFSI) und Polo 1.0 TSI (MQ200-6F typisch) sind nicht offiziell bestätigt; 335i GS6-45BZ aus Teile-/Forenangaben, Hinterachse 3,23.
- [ ] **N55 Valvetronic** vereinfacht: Laststeuerung über eine normale Drosselklappe (Saugrohr-Unterdruck im Leerlauf, echt kaum Unterdruck).
- [ ] R3 ohne Ausgleichswelle: die Massenkraft-Vibration (1. Ordnung) ist nur im Klang, nicht im 3D-Motorlager zu sehen.
- [ ] 3D: R3/R5/R6 kommen aus dem Reihenmotor-Generator (gleiche Bauteile wie R4, nur länger/kürzer); BMW-typische Details (Ansaugbrücke seitlich, Twin-Scroll-Krümmer) nur angedeutet. Hinterachse der quer eingebauten quattro-Rolle liegt weit hinten außerhalb des Schattenbereichs.
- [ ] Klang der neuen Motoren nur per Ordnungsanalyse geprüft, nicht nach Gehör mit echten Aufnahmen.

### Offene Punkte aus Builder B.1
- [ ] **Nachbau 1.9 TDI +21 % Leistung:** Das Serien-Steuergerät des 105-PS-PD fährt oben sehr mager (λ ≈ 1,66) und nimmt Ladedruck stark zurück – eine gedrosselte Serien-Version (die gleiche Hardware kann mehr). Der Prüflauf hält die normale Rußgrenze ein und kommt deshalb auf 126 PS. Drehmoment passt (+2 %).
- [ ] **Nachbau 1.0 TSI +13 %:** Gleicher Grund, die Serie nimmt oben fast die Hälfte des Ladedrucks zurück. Drehmoment passt (−5 %).
- [ ] **Nachbau 4.0 TDI V8 −10 %:** Der Baukasten-Lader ist kleiner als der Serien-Lader (max. 76 mm), dadurch heißeres Abgas oben. An der Kante der Toleranz.
- [ ] Die **Schätzung** im Builder (vor dem Prüflauf, mit „~“) liegt bis ~30 % daneben (beim 1.9 TDI ~136 statt 126 PS). Erst der Prüflauf zählt.
- [ ] Benziner mit **Register-Biturbo oder E-Verdichter** sind im Builder rot (die Benzin-Steuerung dafür fehlt) → B.2.
- [ ] Bauformen **Boxer, VR/W, Einzylinder, Wankel** ausgegraut → Phase 4c.
- [ ] 3D-Eigenbau nutzt die vorhandenen Generatoren (Reihe / V): Ventilgrößen, Nocken, Pleuellänge sieht man nicht, Bohrung/Hub/Zylinderzahl/Bankwinkel schon. Keine kleine 3D-Vorschau im Builder selbst.
- [ ] Klang der Eigenbauten kommt aus denselben Bausteinen wie die Serienmotoren (Zündabstände, Hubraum, Aufladung); geprüft ohne Klicks/Übersteuern, nicht nach Gehör.
- [ ] Prüflauf dauert im Browser ~15–40 s je nach Motor (läuft im Hintergrund-Worker, die App bleibt bedienbar).
