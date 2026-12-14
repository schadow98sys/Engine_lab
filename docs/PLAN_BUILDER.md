# Plan Builder: eigene Motoren (Diesel + Benziner)

Status: **OK von Florian 2026-12-14** (Antworten §12). Umsetzung zuerst B.1.

Ziel: Im Nav-Punkt **Builder** baust du dir einen eigenen Motor, Schritt für Schritt: Grundmotor, Kopf, Einspritzung, Aufladung, Innereien, Getriebe und Auto. Daraus entsteht ein vollwertiger Motor wie die 10 Vorlagen. Er läuft in derselben Simulation, hat eigene Kennfelder (Tune), eigenen Sound, ein 3D-Modell, Schadensgrenzen und landet als Slot in der Garage. Jede Änderung wirkt auf Physik **und** Sound.

Laut Plan aus 4a/4b kommt der Builder jetzt, für Diesel und Benziner zusammen (4b §10, Frage 1).

---

## 0. Was es schon gibt und was fehlt

Schon da und wird wiederverwendet:
- Physik für Reihe und V, Diesel (PD, VP44, CR Magnet, CR Piezo) und Benzin (Saugrohr, DI), Klopfen, Turbo mit VTG oder Wastegate, Register-Biturbo, E-Verdichter, Thermik, Schadensmodell.
- Getriebe, Kupplung, Rolle mit Front-, Heck- und Allradantrieb (quer und längs eingebaut).
- Garage mit Slots, Motorzustand, Maps, Logs und Runs pro Slot.
- 3D-Generator für Reihen- und V-Motoren, Sound-Synthese bis 16 Zylinder (Simulation bis 12).
- Kalibrier-Bausteine `buildDieselCal` / `buildPetrolCal` (erzeugen alle Kennfelder aus wenigen Kurven).

Fehlt:
- Die Vorlagen sind **von Hand kalibriert** (VE-Kurve, Ladedruck, Klopffestigkeit, Leerlauf). Ein eigener Motor braucht das **automatisch**: aus Nockenwelle, Ventilen, Bohrung/Hub und Saugrohr eine plausible Füllung (VE), aus der Ladergröße die Turbo-Daten, aus den Innereien die Grenzen.
- Ein Slot zeigt heute immer auf eine Vorlage (`baseId`). Ein gebauter Motor braucht seine eigene **Bauanleitung** (BuildSpec), aus der die Motordaten bei jedem Laden neu erzeugt werden.
- Der Builder-Screen selbst.

---

## 1. Ablauf im Builder (Screen)

Layout 844×390, im Look der App:
- **Links** (unter der Nav): die Schritte als Liste mit Haken (1 Grundmotor … 8 Fertig).
- **Mitte**: die Regler und Auswahlen des aktuellen Schritts (Slider mit Monospace-Zahl + Einheit, Segment-Buttons).
- **Rechts**: Live-Kennzahlen, die sich bei jeder Änderung sofort neu rechnen:
  - Hubraum, Verdichtung, Zündabstände (gleich/ungleich), mittlere Kolbengeschwindigkeit bei Nenndrehzahl
  - geschätzte Leistung/Drehmoment und eine **kleine Vollastkurve**
  - Spitzendruck-Reserve, Drehzahlgrenze der Innereien
  - Ampel-Hinweise (siehe §5)
- Kleine **3D-Vorschau** des Motors (dreht sich, aus dem Generator), auf Wunsch ausblendbar.
- Unten: **Zurück / Weiter**, am Ende **Bauen** → Grundabstimmung (§4) → Slot in der Garage → laden.

Start: **„Leer anfangen“** oder **„Aus Vorlage“** (eine der 10 Vorlagen als Ausgangspunkt, z. B. 1.9 TDI laden und auf 2.1 l aufbohren).

---

## 2. Was man einstellen kann

| Schritt | Jetzt im Builder | Später (ausgegraut, mit Hinweis) |
|---|---|---|
| 1 Grundmotor | Reihe 2–6, V 6–12 mit freiem Bankwinkel (60–120°); Bohrung, Hub, Pleuellänge, Verdichtung; Zündfolge mit Vorschlag + Prüfung auf Gleichabstand; Kurbelwelle (V8: Crossplane/Flatplane, V6: Hubzapfenversatz) | Boxer, VR, W, Einzylinder, Wankel → 4c |
| 2 Kopf | 2/3/4/5 Ventile pro Zylinder, Ventildurchmesser, Nocken (Hub, Öffnungsdauer, Spreizung) Ein- und Auslass, VVT ja/nein, Steuertrieb Riemen/Kette, Ausgleichswellen | – |
| 3 Kraftstoff + Einspritzung | Diesel: PD, VP44, CR Magnet, CR Piezo mit Maximaldruck und Düsengröße. Benzin: Saugrohr oder DI, Ventilgröße, Kraftstoffdruck. ROZ kommt wie bisher aus den Settings | E85/Methanol, Vergaser (Frage 3) |
| 4 Aufladung | Sauger, Turbo (Wastegate beim Benziner, VTG beim Diesel), Register-Biturbo, E-Verdichter, Ladeluftkühler ja/nein + Größe. Lader aus einem **Baukasten** (Frage 6) | Kompressor Roots/Schraube/Radial, Twin-Scroll (Frage 3) |
| 5 Ansaugung + Abgas | Saugrohrlänge, Krümmerlänge, Rohrdurchmesser, Schalldämpfer-Größe (wirkt auf VE und Sound) | Ungleich lange Krümmer, Einzeldrossel, Kat/DPF, Schalldämpfer-Typen → Teil B.2 |
| 6 Innereien | Kolben Guss/geschmiedet, Pleuel Serie/verstärkt/geschmiedet, Kopfdichtung Serie/MLS verstärkt, Kurbelwelle Guss/geschmiedet → Druck- und Drehzahlgrenzen fürs Schadensmodell | – |
| 7 Getriebe + Auto | Getriebe aus den 10 Vorlagen oder eigene Übersetzungen (4–8 Gänge), Achse, Reifen, Masse, cw·A, Antrieb FWD/AWD/RWD, Einbau quer/längs | Automatik-Programm (später, wie bisher) |
| 8 Name + Bauen | Name, Grundabstimmung starten, in Garage speichern | – |

---

## 3. Wie aus den Werten ein Motor wird (Generator)

Neuer Ordner `src/data/engines/builder/`: Die Funktion `buildEngine(spec): EngineDefinition` ist deterministisch. Dieselbe Bauanleitung ergibt immer exakt denselben Motor. Alles läuft danach durch die **bestehende** Simulation, es gibt keine Sonderphysik für gebaute Motoren.

1. **Geometrie**: Hubraum, Kolbenfläche, Pleuelverhältnis, Bänke, Zündabstände direkt aus der Eingabe. Trägheit (Schwungrad + Kurbeltrieb) und Masse grob aus Hubraum und Zylinderzahl.
2. **Füllung (VE über Drehzahl)**: kleines Ladungswechsel-Modell statt Handtabelle:
   - **Ventilquerschnitt vs. Kolbengeschwindigkeit** (Mach-Index nach Taylor): zu kleine Ventile → Füllung bricht oben raus ein.
   - **Nockendauer + Spreizung**: kurze Nocken → Drehmoment unten, lange → Leistung oben, viel Überschneidung → unruhiger Leerlauf und weniger Unterdruck.
   - **Saug- und Krümmerlänge**: Resonanzbuckel bei der passenden Drehzahl (Helmholtz/Viertelwelle).
   - VVT verbreitert das Plateau.
   - Kalibriert so, dass die Vorlagen nachgebaut ihre Serien-VE-Kurven treffen (Abnahme §10).
3. **Turbo**: aus dem Baukasten (Verdichterrad-Durchmesser, Turbinen-A/R) skaliert von den vorhandenen, funktionierenden Ladern: Trägheit, max. Wellendrehzahl, Druckverhältnis-Kurve, Turbinenquerschnitt, Ansprechverhalten.
4. **Einspritzung**: Durchfluss und Grenzmenge aus Düsengröße und Druck. Die FUEL-Leuchte meldet, wenn sie nicht mehr reicht.
5. **Grenzen**: aus Innereien und Bohrung: Spitzendruck für Pleuel/Kopfdichtung, Drehzahl für Ventile (Ventiltrieb, Nockenhub) und Pleuel (Kolbengeschwindigkeit, Pleuelverhältnis).
6. **Reibung, Thermik, Kühlung**: skaliert nach Hubraum, Zylinderzahl und Kolbengeschwindigkeit, so wie es bei den Vorlagen passt.
7. **Sound** automatisch aus der Bauform: Zündfolge, Bänke, Krümmer- und Rohrlängen, Einspritzsystem, Lader, Steuertrieb. Der Klangprofil-Mix (Auspuff-Tiefe usw.) bekommt Startwerte nach Hubraum/Schalldämpfer. Feinregler gibt es erst im Sound Lab (Phase 6).
8. **Warnleuchten-Schwellen** aus den Grenzen.

---

## 4. Grundabstimmung (Base Map)

Mit `buildDieselCal` / `buildPetrolCal` entsteht eine komplette Map. Damit läuft der Motor, **optimal ist sie aber absichtlich nicht**: Tunen bleibt deine Aufgabe.

Vorschlag (Frage 4): **automatischer Prüflauf** direkt nach „Bauen“, ca. 10–20 s mit Fortschrittsbalken, die Simulation läuft im Worker im Schnelldurchlauf:
- Leerlauf einregeln (Drosselklappe beim Benziner, Menge beim Diesel).
- Vollast-Stufen über die Drehzahl: Zündung zurücknehmen bis klopffrei (+ Sicherheitsabstand), Ladedruck/Menge kappen, wo EGT, Spitzendruck, Rauch oder Lader-Drehzahl über die Grenze gehen.
- Ergebnis: eine **vorsichtige** Map. Der Motor ist dann sicher, lässt aber Leistung liegen.
- Der Prüflauf zählt nicht als Betriebszeit und macht keinen Schaden.

Alternative ohne Prüflauf: nur die Rechen-Schätzung. Die ist schneller, kann aber bei wilden Kombis (hohe Verdichtung + viel Ladedruck) ab dem ersten Gasstoß klopfen.

---

## 5. Prüfungen und Erklärungen

Ungültiges wird **erklärt, nicht still korrigiert**. Drei Stufen:
- **Rot = geht nicht** (nur wo die Simulation sonst Unsinn rechnet): Hub > 2,5 × Bohrung, Zylinderzahl passt nicht zur Bauform, Verdichtung Diesel < 14 oder Benzin > 15.
- **Gelb = geht, aber teuer**: „Verdichtung 21:1 mit 2,5 bar Ladedruck → Spitzendruck ~210 bar, Guss-Pleuel halten ~180 bar“; „Kolbengeschwindigkeit 25 m/s bei 7500 rpm → Ventilflattern/Pleuel“; „Ventile zu klein für 8000 rpm → Füllung bricht ein“; „Zündfolge ungleichmäßig → rauer Lauf“.
- **Info**: was eine Einstellung bewirkt (kurz, wie in Learn).

Gebaut werden darf alles, was nicht rot ist. Was es dann kaputt macht, zeigt das Schadensmodell (Frage 7).

---

## 6. Garage und Speicher

- Ein Slot bekommt optional eine **BuildSpec** (JSON, versioniert). Vorlagen-Slots bleiben wie sie sind.
- Beim Laden: BuildSpec → `buildEngine()` → Motor. Maps, Runs, Logs, Zustand liegen wie bisher unter der Slot-ID.
- Garage-Karte zeigt „Eigenbau“ statt der Vorlage, mit Bauform-Text wie bei den anderen.
- **Umbauen**: im Builder einen eigenen Slot öffnen und ändern (Frage 5).
- **Export/Import** der Slots enthält die BuildSpec, so kannst du Motoren teilen.
- Limit wie bisher 24 Slots.

---

## 7. 3D

- Der vorhandene Generator für Reihe/V bekommt die Builder-Werte: Zylinderzahl, Bohrung/Hub (Blockgröße), Bankwinkel, Ventildeckel, 1 oder 2 Lader, E-Verdichter, Ladeluftkühler, Ansaugbrücke.
- X-ray zeigt den Kurbeltrieb mit echter Zündfolge.
- Rolle: wie bisher je nach Antrieb und Einbaulage.

---

## 8. Teilung

Wie bei 4a und 4b schlage ich zwei Teile vor (Frage 1):
- **B.1 (Hauptteil):** BuildSpec + Generator (§3), Builder-Screen mit Schritten 1–4, 6–8, einfache Ansaug-/Abgaslängen aus Schritt 5, Grundabstimmung + Prüflauf, Prüfungen, Garage, 3D, Tests.
- **B.2 (Feinschliff Ansaugung/Abgas):** ungleich lange Krümmer (Wobbeln), Einzeldrossel, Plenum-Volumen, Kat/DPF (Gegendruck), Schalldämpfer-Typen, eventuell Kompressor und E85/Methanol (Frage 3).

---

## 9. Reihenfolge (B.1)

1. BuildSpec-Typ, Versionierung, Validierung + Erklärtexte (Unit-Tests)
2. Generator: Geometrie, VE-Modell, Turbo-Baukasten, Grenzen, Reibung/Thermik
3. **Nachbau-Test**: alle 10 Vorlagen als BuildSpec → Leistung/Drehmoment im Rahmen (siehe §10), daran das VE-Modell kalibrieren
4. Grundabstimmung + Prüflauf im Worker
5. Garage: Slots mit BuildSpec, Laden, Export/Import, Migration (alte Slots unverändert)
6. Builder-Screen (Schritte, Live-Kennzahlen, Mini-Kurve, 3D-Vorschau)
7. Sound aus BuildSpec, Klick-Test
8. Hörproben (zwei, drei Eigenbauten), Screenshots, README, Statusbericht

---

## 10. Tests / Abnahme

- **Nachbau**: Jede der 10 Vorlagen, als BuildSpec eingegeben, landet nach Generator + Prüflauf bei **±10 % Leistung und Drehmoment** der Serie (die Vorlagen selbst bleiben handkalibriert und unverändert).
- Eigenbauten: ein Diesel (z. B. R5 2.5 VTG) und ein Benziner (z. B. V8 4.0 Biturbo) starten, halten Leerlauf, machen Pull auf Motorprüfstand und Rolle, ohne Konsolenfehler.
- Unsinn wird erklärt: rote Kombis lassen sich nicht bauen, gelbe zeigen den richtigen Grund.
- Deterministisch: gleiche BuildSpec → identische Motordaten. Speichern, neu laden, exportieren und importieren behält alles.
- Wie immer: Build + Typecheck sauber, Screenshots 844×390 (alle Builder-Schritte), keine Konsolenfehler, Klick-Test Audio, keine Allokationen im Audio-Thread und Render-Loop. Der Builder-Screen rechnet nur bei Änderungen, nicht pro Frame.

---

## 11. Rückfragen an Florian

1. **Teilung:** B.1 = Generator + Builder + Grundabstimmung + Garage, B.2 = Feinschliff Ansaugung/Abgas (+ evtl. Kompressor, E85). Okay so?
2. **Bauformen:** Jetzt nur Reihe (2–6) und V (6–12). Boxer, VR, W, Einzylinder und Wankel brauchen neue Physik/3D/Sound und kommen mit **4c** (im Builder bis dahin ausgegraut). Passt das?
3. **Kompressor, E85/Methanol, Vergaser:** Kompressor und E85/Methanol in B.2, Vergaser ganz nach hinten (eher Spielerei)? Oder willst du was davon schon in B.1?
4. **Grundabstimmung:** Automatischer Prüflauf (10–20 s, sichere aber vorsichtige Map), so wie in §4 beschrieben? Oder nur die schnelle Rechen-Schätzung?
5. **Umbauen:** Wenn du einen gebauten Motor im Builder änderst: Vorschlag „als neuen Slot speichern“ ist Standard (alte Version bleibt), „Überschreiben“ geht mit Warnung. Beim Überschreiben werden die Maps neu erzeugt und der Zustand auf neu gesetzt, km/Stunden bleiben. Einverstanden?
6. **Turbo-Auswahl:** Baukasten mit echten Größen (Verdichterrad 38–76 mm in Stufen, Turbinen-A/R klein/mittel/groß) statt freier Kennfeld-Eingabe? Freie Kennfelder wären ein eigenes großes Ding.
7. **Grenzen:** Alles bauen lassen, was die Simulation rechnen kann (nur Rot blockt), und der Rest geht halt kaputt? Oder strenger (z. B. kein Bauen bei gelben Warnungen ohne extra Bestätigung)?
8. **Aus Vorlage starten:** Soll man eine der 10 Vorlagen in den Builder laden und verändern können (mein Vorschlag: ja)?
9. **Hörproben:** Wieder WAV-Dateien von 2–3 Eigenbauten in den Projektdateien?

---

## 12. Antworten Florian (2026-12-14)

1. Ja, geteilt in **B.1** (Generator + Builder + Grundabstimmung + Garage) und **B.2** (Feinschliff Ansaugung/Abgas).
2. Ja, jetzt nur Reihe (2–6) und V (6–12); Boxer, VR, W, Einzylinder, Wankel mit 4c.
3. Nein, nichts davon früher: Kompressor und E85/Methanol bleiben in B.2, Vergaser ganz hinten.
4. Ja, automatischer Prüflauf nach dem Bauen.
5. Ja, Umbau = neuer Slot als Standard, Überschreiben mit Warnung (neue Maps, Zustand neu, km/Stunden bleiben).
6. Ja, Turbo-Baukasten mit echten Größen.
7. Nein, nicht strenger: nur Rot blockt, Gelb darf gebaut werden.
8. Ja, aus Vorlage starten.
9. Nein, keine WAV-Hörproben.
