# Plan Phase 4a: Motor-Builder + Diesel-Familie

Status: **OK von Florian 2026-12-14** (Antworten §10). Umsetzung zuerst 4a.1.

Ziel: Neben dem 1.9 TDI gibt es vier weitere Diesel. Jeder klingt hörbar anders, hat sein eigenes Getriebe und eigene Fahrzeugdaten für die Rolle. Dazu kommen eine Garage (Slots), ein Builder für eigene Diesel und als erster Schritt die Grundlage für Verschleiß und Wartung (für die spätere Phase Service).

---

## 0. Ist das Schadensmodell bereit für Service? (Prüfung)

Ergebnis: **Noch nicht.** Was es kann und was fehlt:

| Kann es | Fehlt |
|---|---|
| Belastung pro Bauteil (0–200 %) mit Stufen ok / beschädigt / kaputt | Trennung zwischen **akuter Belastung** (Überhitzung, Spitzendruck) und **langsamem Verschleiß** (Alterung, Laufleistung) |
| Speicherung über Neuladen (`damage:<motorId>` in IndexedDB) | Gespeichert wird **pro Motortyp**, nicht pro Garagen-Slot. Zwei 1.9 TDI in der Garage würden sich den Schaden teilen |
| Reparieren = alles neu | Kein Teile-Tausch einzeln, kein Alter, kein Einbaudatum |
| – | **Betriebsstunden** und **Kilometer** gibt es nicht |
| – | **Ölzustand** gibt es nicht: Öl ist im Modell immer frisches „5W-40“ mit fester Viskosität |
| – | Wartungs**intervalle** und eine Service-Historie gibt es nicht |
| Effekte (weniger Leistung, Geräusche, Rauch) laufen über eine Effekt-Struktur | Verschleiß kann diese Effekte noch nicht speisen |

**Deshalb ist der erste Schritt in 4a reine Architektur. Es kommen noch keine Service-Funktionen und keine neue UI.**

- `EngineState` pro Garagen-Slot (`src/sim/state/`), versioniert und in IndexedDB gespeichert:
  - `odometerKm` (zählt nur auf der Rolle im Modus Straße/Hold/Pull) und `hours` (Motor läuft)
  - `parts[id]`: `wear` (0–1, langsam), `acute` (die heutige Belastung), `stage`, `installedAtHours`, `installedAtKm`
  - `oil`: Sorte (Viskosität + Freigabe als Daten), `ageHours`, `sootPct`, `viscosityLoss`, `fuelDilution`. In 4a ist das immer „frisch“ und hat noch keine Wirkung.
  - `service`: Intervall-Definitionen pro Teil (aus den Motordaten) und eine Historie (leer)
- Das Schadensmodell liest künftig `wear` als Vorschädigung ein. In 4a steht `wear` immer auf 0, deshalb ändert sich am Verhalten nichts. Ein Test prüft, dass der 1.9 TDI genau so läuft wie vorher.
- Der alte Speicherstand `damage:vw-19-tdi-pd` wird einmalig in den neuen Slot-Zustand übernommen (Migration), damit nichts verloren geht.

---

## 1. Die vier neuen Diesel (Daten in `src/data/engines/`)

Ich recherchiere alle Werte beim Bauen und schreibe die Quellen als Kommentar in die Datei (wie beim 1.9 TDI). Die Zahlen hier sind der Stand meiner Vorrecherche.

| Motor | Basis | Leistung / Moment | Hubraum, Bohrung × Hub | Einspritzung | Aufladung | Zündfolge / Bankwinkel |
|---|---|---|---|---|---|---|
| **2.0 TDI R4** | EA288 (Golf VII) | 110 kW / 150 PS, 340 Nm | 1968 cm³, 81 × 95,5 | Common Rail **Magnetventil**, 2000 bar, 2 Vor- + Haupteinspritzung | VTG | 1-3-4-2, 2 Ausgleichswellen |
| **2.5 TDI V6** | AKE (A6 C5) | 132 kW / 180 PS, 370 Nm | 2496 cm³, 78,3 × 86,4 | **Verteilerpumpe VP44** (Radialkolben), 4 Ventile/Zyl. | VTG | 1-4-3-6-2-5, 90°, versetzte Hubzapfen |
| **3.0 TDI V6** | BMK/ASB (A6 4F) | 165 kW / 225 PS, 450 Nm | 2967 cm³, 83 × 91,4 | CR **Piezo**, 1600 bar, Steuerkette | VTG | 1-4-3-6-2-5, 90° |
| **4.0 TDI V8** | EA898 (SQ7, 2016) | 320 kW / 435 PS, 900 Nm ab 1000 rpm | 3956 cm³ | CR Piezo, 2500 bar | **2 Turbos mit Registerschaltung + elektrischer Verdichter** (48 V, 7 kW, bis 70 000 rpm) | 90°, Crossplane |

Damit hat jedes der vier Einspritzsysteme aus der SPEC (Pumpe-Düse, VP44, CR Magnetventil, CR Piezo) seinen eigenen Motor.

**Neue Physik, die dafür nötig ist:**
- **V-Motoren:** zwei Bänke, Bankwinkel und versetzte Hubzapfen. Daraus folgt der Zündabstand pro Zylinder, eine Abgasanlage pro Bank mit Sammler und ein Lader pro Bank bzw. ein gemeinsamer Lader.
- **VP44:** Die Menge wird über die Pumpe für alle Zylinder dosiert. Das ergibt eine leichte Streuung pro Zylinder (der leicht unrunde Lauf), eine Voreinspritzung nur eingeschränkt und einen eigenen Druckverlauf über der Drehzahl.
- **CR Magnetventil vs. Piezo:** Raildruck-Regelung mit Rail-Kennfeld. Piezo kann mehr Teileinspritzungen, öffnet schneller und gibt dadurch einen weicheren Druckanstieg und leiseres Nageln.
- **Registeraufladung (4.0):** Unten arbeitet ein Lader. Ab ca. 2200–2700 rpm schalten Ventile den zweiten Lader zu. Der E-Verdichter hilft beim Anfahren und bei Lastsprüngen, bis die Lader da sind, mit eigenem Hochdreh-Surren. Alle drei sind im Log und im Boost-Tab sichtbar (SPEC-Pflicht).
- Neue Tabellen im Tune nur dort, wo es das System gibt: **Raildruck** (CR), **Registerumschaltung** und **E-Verdichter** (4.0). PD-Dauer gibt es nur beim 1.9.

---

## 2. Getriebe und Fahrzeug pro Motor

| Motor | Fahrzeug | Getriebe | Antrieb |
|---|---|---|---|
| 1.9 TDI | Golf V (wie bisher) | 5-Gang | Front |
| 2.0 TDI | Golf VII | 6-Gang manuell | Front |
| 2.5 TDI | A6 C5 quattro | 6-Gang manuell | Allrad (Torsen) |
| 3.0 TDI | A6 4F quattro | 6-Gang manuell | Allrad |
| 4.0 TDI | SQ7 | 8-Gang (Übersetzungen der 8-Stufen-Automatik) | Allrad |

- Übersetzungen, Achse, Reifen, Masse, cw·A, Vmax und 0–100 kommen aus Quellen und werden wie in 3b per Test geprüft (Vmax ± 5 %, 0–100 ± 1 s).
- **Allrad auf der Rolle:** vier Räder auf zwei Rollensätzen, Momentenverteilung aus den Daten. Im 3D gibt es eine zweite Achse mit Kardanwelle.
- Der echte SQ7 hat nur Automatik (siehe Frage 3).

---

## 3. Sound: Jeder Diesel klingt anders

Das kommt aus der Physik, nicht aus Presets:
- **Zündabstände** aus Zylinderzahl, Bankwinkel und Zündfolge. Der R4 hat die 2. Ordnung, der V6 die 3., der V8 die 4., mit eigenem Auspuffpuls pro Bank.
- **Abgasanlage pro Bank** (Krümmer, Sammler, ein oder zwei Rohre) als Waveguide wie beim 1.9. V-Motoren haben zwei Stränge, die zusammenlaufen.
- **Nageln** je Einspritzsystem. Härte und Frequenzbild kommen aus Druckanstieg und Einspritzart: PD am härtesten, dann VP44, CR Magnetventil, CR Piezo am weichsten.
- **Mechanik:** Zahnriemen (1.9, 2.0, 2.5) oder Steuerkette (3.0, 4.0). Die VP44 hat ein eigenes Pumpengeräusch, die Ausgleichswellen beim 2.0 brummen leise.
- **Aufladung:** Turbopfeifen je Ladergröße. Der 4.0 hat zwei Lader plus das E-Verdichter-Surren und hörbar den Moment, wenn der zweite Lader zuschaltet.
- **Nachweis „klingt anders“:** Ein Offline-Test rendert jeden Motor (Leerlauf, Teillast, Volllast) und prüft per Ordnungsanalyse die Haupt-Ordnung, die Nagel-Härte und die Leerlauf-Drehzahl. Zusätzlich lege ich kurze **WAV-Hörproben** pro Motor in die Projektdateien, damit du per Ohr vergleichen kannst.

---

## 4. Garage

- Slot-Karten (wischbar, wie in der Referenz), 3D-Vorschau, Specs (PS, Nm, Hubraum, Einspritzung, Aufladung, Getriebe).
- Laden, Duplizieren, Löschen, Umbenennen, JSON-Export/-Import von Motoren.
- Jeder Slot hat seinen eigenen `EngineState` (Maps, Läufe, Logs, Schäden, Kilometer) und kann z. B. „Mein 1.9 Stage 2“ heißen.
- Die Presets sind schreibgeschützt. Wer etwas ändern will, kopiert sie in einen Slot (wie bei den Maps).
- Den Motor wechseln heißt: Der Worker lädt die neue Motordefinition, Audio und 3D bauen sich neu auf, mit Blende statt Knacken.

---

## 5. Builder (nur Diesel in 4a)

Gebaut wird in Schritten mit Live-Kennzahlen (Hubraum, Verdichtung, Zündabstände, geschätzte Leistung):
1. **Grundmotor:** Reihe oder V (Bankwinkel frei), 3–12 Zylinder, Bohrung, Hub, Pleuellänge, Verdichtung, Kurbelwelle und Zündfolge (mit Vorschlag und Prüfung auf Gleichabstand).
2. **Kopf:** 2 oder 4 Ventile pro Zylinder, Nockenprofil (Hub, Dauer, Spreizung).
3. **Einspritzung:** PD / VP44 / CR Magnetventil / CR Piezo, mit maximalem Druck.
4. **Aufladung:** Sauger, Turbo, VTG, Biturbo (parallel oder Register), E-Verdichter, Ladeluftkühler.
5. **Ansaugung und Abgas:** Saugrohr- und Krümmerlängen, Sammler, Rohrdurchmesser, Schalldämpfer.
6. **Innereien:** Guss oder geschmiedet, daraus Druck- und Drehzahlgrenzen fürs Schadensmodell.
7. **Getriebe:** aus Vorlagen (5-, 6-, 8-Gang) oder eigene Übersetzungen, Fahrzeugmasse, Antrieb.

- Eine Grund-Map wird automatisch erzeugt (Menge, Spritzbeginn, Ladedruck, Rauchbegrenzer aus Hubraum und Luftbedarf). Damit läuft der Motor, ist aber nicht optimal: Tunen ist deine Aufgabe.
- Ungültige Kombinationen werden erklärt statt still korrigiert, z. B. „Verdichtung 24:1 mit Turbo → Spitzendruck zu hoch“.
- Boxer, VR, W, Wankel, Benzin, E85 und Methanol bleiben sichtbar, sind aber ausgegraut mit „kommt in Phase 4b/4c“.

---

## 6. 3D

- Ein **prozeduraler Motorgenerator** für Reihen- und V-Motoren aus den Builder-Parametern: Block, Köpfe pro Bank, Ventildeckel, Krümmer, Lader (1 oder 2, beim 4.0 mit E-Verdichter), Ansaugbrücke, Kurbeltrieb fürs X-ray.
- Der 1.9 TDI behält sein detailliertes Modell. Die neuen Motoren nutzen den Generator, deshalb sind sie anfangs etwas schlichter als der 1.9 (siehe Frage 7).
- Allrad-Rolle: zweite Achse, Verteilergetriebe, Kardanwelle.

---

## 7. Reihenfolge

1. `EngineState` + Slot-Speicher + Migration (Architektur, Tests: 1.9 unverändert)
2. Motordefinition verallgemeinern (Reihe/V, Bänke, Einspritzsystem, Aufladung, Getriebe), Worker kann den Motor wechseln
3. 2.0 TDI (CR Magnetventil, 6-Gang) → Physik, Sound, Tests
4. 3.0 TDI (V6, Piezo, Allrad) → V-Kinematik, zwei Abgasstränge, Allrad-Rolle
5. 2.5 TDI (V6, VP44)
6. 4.0 TDI (V8, Register + E-Verdichter, 8 Gänge)
7. Garage-Screen
8. 3D-Generator (Reihe/V) + Allrad-Rolle
9. Builder
10. Hörproben, Screenshots, README, Statusbericht

---

## 8. Tests / Abnahme

- Für jeden Motor: Pull auf dem Motorprüfstand trifft die Serien-Leistung und das Serien-Drehmoment (± 5 %). Leerlauf, Abregeldrehzahl, 0–100 und Vmax auf der Rolle (± 1 s / ± 5 %).
- 4.0 TDI: E-Verdichter, Lader 1 und Lader 2 schalten in der richtigen Reihenfolge, sichtbar im Log.
- Sound: Haupt-Ordnung pro Motor stimmt (R4 = 2., V6 = 3., V8 = 4.), die Nagel-Härte ist nach Einspritzsystem sortiert, Klick-Test für jeden Motor und für den Motorwechsel.
- Garage: Slot anlegen, kopieren, löschen, Export/Import, Neuladen behält alles. Migration vom alten Speicherstand.
- Builder: ein selbst gebauter Diesel startet, läuft, macht einen Pull. Ungültige Werte werden erklärt.
- Wie immer: Build und Typecheck sauber, Screenshots 844×390 gegen `/reference`, keine Konsolenfehler, iPhone-Budget (keine Allokationen im Audio-Thread und im Render-Loop).

---

## 9. Rückfragen an Florian

1. **Größe:** Das ist die größte Phase bisher. Mein Vorschlag ist, sie zu teilen. **4a.1** = Zustand-Architektur + die 4 Diesel + Garage, **4a.2** = Builder + 3D-Generator-Feinschliff. Jede Hälfte bekommt eigenen PR, eigene Screenshots und eigenen Statusbericht. Okay so?
2. **2.0 TDI:** Ich nehme den **EA288 (150 PS, CR Magnetventil)** statt des älteren EA189 (140 PS, Piezo). So hat jedes Einspritzsystem genau einen Motor und der 2.0 klingt sicher anders als der 3.0. Einverstanden?
3. **4.0 TDI ohne Schaltgetriebe:** Den SQ7 gab es nur mit 8-Stufen-Automatik. Vorschlag: echte 8-Gang-Übersetzungen, geschaltet wie dein Modus „ohne Kupplung“ (Wandler und Automatik bleiben „später“). Oder soll die Automatik dafür jetzt schon kommen?
4. **Allrad:** Die 2.5, 3.0 und 4.0 als quattro auf einer Allrad-Rolle (4 Räder, 2 Rollensätze)? Oder vereinfacht nur eine Achse?
5. **Kilometer:** Sollen die nur auf der Rolle zählen (Straße/Hold/Pull), und Betriebsstunden immer, wenn der Motor läuft? Und soll ein Zeitraffer kommen (z. B. „30 000 km fahren“), damit Verschleiß später überhaupt spürbar wird? Den würde ich erst in der Service-Phase bauen.
6. **Builder-Umfang:** Reicht in 4a Reihe + V (3–12 Zylinder) nur als Diesel, und der Rest bleibt ausgegraut bis 4b/4c?
7. **3D der neuen Motoren:** Ist es okay, dass sie aus dem Generator kommen und anfangs schlichter sind als das handgebaute 1.9-Modell? Alternativ baue ich zuerst den 3.0 V6 von Hand so detailliert wie den 1.9. Das kostet aber deutlich mehr Zeit.
8. **Hörproben:** Willst du pro Motor kurze WAV-Dateien (Leerlauf, Gasstoß, Pull) in den Projektdateien zum Vergleichen?
9. **Startmotor:** Beim ersten Öffnen weiterhin der 1.9 TDI, danach der zuletzt geladene Slot?

---

## 10. Antworten Florian (2026-12-14)

1. Ja, Phase wird geteilt: **4a.1** = Zustand-Architektur + 4 Diesel + Garage, **4a.2** = Builder + 3D-Generator-Feinschliff.
2. Ja, 2.0 TDI = EA288, 150 PS, CR Magnetventil.
3. Ja, 4.0 TDI mit echten 8-Gang-Übersetzungen, geschaltet wie „ohne Kupplung“; Automatik bleibt später.
4. Ja, 2.5/3.0/4.0 als quattro auf der Allrad-Rolle.

Fragen 5–9 nicht beantwortet → umgesetzt wie vorgeschlagen (jederzeit änderbar): km nur auf der Rolle, Stunden immer, Zeitraffer erst in Phase 5; Builder Reihe + V nur Diesel; neue Motoren aus dem 3D-Generator; WAV-Hörproben ja; Start = zuletzt geladener Slot (erstes Mal 1.9 TDI).
