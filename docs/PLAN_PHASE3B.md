# Plan Phase 3b – Getriebe & Rollenprüfstand

Status: **OK von Florian (13.12.)**, Antworten in §11.

Grundlage: Florians Zusatz zu Phase 3 (Punkt 6, 13.12.), Plan Phase 3 §0 (Vorschau 3b), SPEC.md.
Ziel: Florian schaltet selbst. Neben dem Motorprüfstand gibt es einen zweiten Prüfstand **„Rolle“**:
Der Motor treibt über Kupplung, 5-Gang-Getriebe und Achse die Räder an, die auf einer Rolle stehen.

---

## 1. Fahrzeug- und Getriebedaten (pro Motor in `src/data/engines/`)

Neues Feld `drivetrain` im Motordatensatz (Typ in `types.ts`), für den 1.9 TDI PD (Golf V, 105 PS, 5-Gang):

| Wert | 1.9 TDI PD | Quelle / Begründung |
|---|---|---|
| Gänge 1–5 | 3,78 · 2,06 · 1,35 · 0,97 · 0,74 | auto motor und sport, Golf V TDI (2003) |
| Rückwärtsgang | 3,60 | dito (siehe Frage 4) |
| Achsübersetzung | 3,39 | dito |
| Reifen | 195/65 R15 (dyn. Radius ≈ 0,31 m) | Serienreifen Golf V |
| Leergewicht | 1286 kg + 75 kg Fahrer | auto-data.net |
| cw · A | 0,32 · 2,22 m² | Golf V, Literaturwert |
| Rollwiderstand | 0,011 | typischer Pkw-Reifen |
| Wirkungsgrad Getriebe+Achse | ~93 % (direkter 4. Gang ~95 %) | übliche Werte Handschalter |
| Kupplung max. Moment | ~350 Nm (≈ 1,4 × Motormoment) | übliche Auslegung |
| Trägheiten | Getriebe, Räder, Rolle je in kg m² | geschätzt, Doku im Datensatz |

Plausibilitätscheck (kommt als Unit-Test): Höchstgeschwindigkeit im 5. muss bei ~187 km/h landen
(Serie: 187 km/h), 4000 rpm im 5. ≈ 187 km/h; 0–100 km/h im Straßen-Modus ≈ 11,3 s (± 1 s).

## 2. Physik (im Worker, `src/sim/drivetrain/`)

**Zwei Drehmassen**, verbunden über die Kupplung:
- Motorseite (wie bisher: Motor + Schwungrad).
- Fahrzeugseite: Getriebe-Ausgang, Räder, Rolle und die **Fahrzeugmasse, auf die Kurbelwelle umgerechnet**
  (je Gang anders: im 1. fühlt sich das Auto „leicht“ an, im 5. „schwer“ → Massenträgheit je Gang).

**Kupplung** (Reibmodell):
- Pedal 0–100 % → übertragbares Moment (Kennlinie mit Schleifpunkt bei ~40–60 % Pedalweg).
- Haften/Gleiten: Ist der Drehzahlunterschied klein und das nötige Moment kleiner als die Haftgrenze →
  Kupplung **geschlossen** (beide Seiten eine Masse). Sonst **schleift** sie: Reibmoment überträgt,
  Drehzahlen laufen getrennt. Anzeige Schlupf in %.
- Kupplungstemperatur aus der Reibleistung (Anzeige + Log). Siehe Frage 6 (Schaden ja/nein).

**Gänge:** N, 1–5 (R siehe Frage 4). Schalten nur mit getretener Kupplung (siehe Frage 5).
Gangwechsel dauert, solange du kuppelst – die Schaltpause entsteht also echt durch dich.

**Abwürgen:** fällt die Motordrehzahl bei geschlossener Kupplung unter ~350 rpm, geht er aus
(Leerlaufregler schafft es nicht mehr). **Anfahren:** Kupplung kommen lassen + etwas Gas, sonst würgst du ab.

**Fahrwiderstände** im Straßen-Modus: Luft (½ ρ cw A v²), Rollwiderstand, optional Steigung (Frage 7).

## 3. Rollenprüfstand (Modi)

Rechts in der Bedienleiste wählst du oben den Prüfstand: **Motor | Rolle**. In „Rolle“ gibt es:

- **Straße** – die Rolle simuliert das Auto: Masse (über die Rollenbremse), Luft- und Rollwiderstand.
  Fühlt sich an wie Fahren: anfahren, hochschalten, Endgeschwindigkeit.
- **Hold** – Rolle hält eine Zielgeschwindigkeit (km/h, +/−). Du gibst Gas = Last (wie Hold beim Motor).
- **Pull** – Messlauf im gewählten Gang (Standard 4. Gang, wie auf echten Rollen): Rolle hält die
  Startgeschwindigkeit, nach dem Einschwingen Rampe mit fester Drehzahlrate bis Abregeln, danach
  **Auslauf** (Kupplung auf, Rolle rollt aus) = Messung der **Schleppverluste** wie auf einem echten
  Leistungsprüfstand. **Motorleistung = Radleistung + Verlustleistung**.

## 4. Bedienung (iPhone quer, 844×390)

- **Kupplung**: zweiter senkrechter Slider links neben THR (wie Pedale: K | G). Unten Schnelltasten
  „treten“ / „kommen lassen“ (sanft über ~1 s). Ziehen = feinfühlig schleifen lassen.
- **Gang**: große Anzeige (N, 1–5) mit **▲ / ▼** darunter (Schaltwippe). In der Dyno-Ansicht ersetzt das
  im Rolle-Modus die Ziel-Drehzahl-Box; Ziel-km/h für Hold kommt in dieselbe Box.
- **Kacheln** im Rolle-Modus: Gang, km/h, Radleistung (PS), Kupplung (Schlupf %), statt Timing/Menge
  (die bleiben im Log und im Tune).
- **Desktop-Tasten**: `c` Kupplung halten, `e` hoch, `q` runter, `n` Neutral.
- Optional **Automatik** (Frage 3): Knopf „Auto“ → Kupplung + Schalten automatisch nach Drehzahl/Gas.

## 5. Sound

Alles kommt aus der Physik, nichts ist ein eingespielter Effekt:
- **Schaltpause**: Kupplung getreten → Einspritzung weg/Leerlauf → Drehzahl fällt hörbar, dann
  Drehzahlsprung beim Einkuppeln (Runterschalten = hochjubeln, Hochschalten = abfallen).
- **Schub**: Gas weg im Gang → Schubabschaltung, Motor wird geschleppt (bestehende Schub-Logik).
- **Turbo-Schnaufen**: der VTG-Lader hat beim Diesel kein Schubumluftventil; beim Gaswegnehmen dreht
  die Welle aus → kurzes Luft-„Fauchen“ aus der Verdichterseite, Lautstärke aus Turbodrehzahl-Abfall.
- **Schleifende Kupplung**: leises Reibgeräusch nur bei starkem Schlupf + Last (Frage 6).
- **Getriebe**: leises Verzahnungs-Heulen proportional zur Getriebedrehzahl (Lastabhängig, Gang 1
  lauter als 4/5). Rollengeräusch der Prüfstandsrolle (Reifen-Abrollen).
- Klick-Tests wie gehabt (Offline-Render, keine Sprünge beim Schalten/Einkuppeln).

## 6. Dyno-Sheet & Logs

- Läufe von der Rolle bekommen `stand: 'roller'`, Gang, Radleistung und errechnete Motorleistung.
  Tab **Power** zeigt dann beide Kurven (Rad durchgezogen, Motor gestrichelt) und die Verlustleistung.
  X-Achse wahlweise **rpm** oder **km/h**.
- Records zeigen „Rolle, 4. Gang“ am Lauf; Vergleich Motor-Prüfstand vs. Rolle möglich.
- Neue Log-Kanäle: Gang, km/h, Kupplungspedal, Schlupf, Kupplungstemperatur, Radmoment, Radleistung.

## 7. 3D

Ein ganzes Auto zu modellieren (ohne fremdes Design) wäre ein eigenes Projekt. Vorschlag (Frage 1):
**Antriebsstrang-Prüfstand** – am Motor wird das Getriebe angeflanscht, zwei Antriebswellen gehen zu zwei
Rädern, die auf einer Doppelrolle im Boden stehen. Rolle und Räder drehen sich echt mit, das Getriebe
zeigt den Gang an (kleine Anzeige), X-ray zeigt zusätzlich Kupplungsscheibe und Zahnradpaar.
Der Motorprüfstand bleibt wie er ist; beim Wechsel Motor ↔ Rolle wird die Szene umgebaut.

## 8. Reihenfolge

1. Datentyp `drivetrain` + Werte 1.9 TDI + Plausibilitäts-Tests (km/h, Endgeschwindigkeit).
2. Physik: Kupplung (Haften/Gleiten), Gänge, Fahrzeugseite, Abwürgen; Straße/Hold/Pull + Auslauf.
3. UI: Prüfstand-Umschalter, Kupplungs-Slider, Gang-Box, Kacheln, Tasten; ggf. Automatik.
4. Sound: Getriebe, Rolle, Turbo-Fauchen, Kupplung; Klick-Tests.
5. Dyno-Sheet (Rad/Motor/Verlust, km/h-Achse) + Log-Kanäle.
6. 3D: Getriebe, Wellen, Räder, Rolle.
7. Tests, Screenshots 844×390, README, ehrlicher Statusbericht, PR.

## 9. Tests / Abnahme

- Unit: Endgeschwindigkeit 5. Gang ≈ 187 km/h (± 5 %), 0–100 im Straßen-Modus ≈ 11,3 s (± 1 s),
  Abwürgen bei schlagartigem Einkuppeln im 1. ohne Gas, sauberes Anfahren mit Schleifpunkt,
  Radleistung < Motorleistung, Motorleistung aus Rolle (Rad + Verlust) = Motorprüfstand ± 5 %,
  Haften/Gleiten ohne Zittern (keine Drehzahl-Oszillation beim Einkuppeln), deterministisch.
- Sound: Schalten/Einkuppeln ohne Klicks, kein Übersteuern.
- E2E: Rolle wählen, anfahren, 1→5 hochschalten, Hold km/h, Pull im 4. → Lauf mit Rad- + Motorleistung,
  Abwürgen, keine Konsolenfehler. Screenshots 844×390.

## 10. Rückfragen an Florian

1. **3D:** Antriebsstrang mit Getriebe, Wellen, Rädern auf der Rolle (ohne Karosserie) – ok? Oder lieber
   gar kein neues 3D in 3b (nur Zahlen/Anzeigen) und das Auto später?
2. **Pull-Gang:** Standard 4. Gang (übersetzungsnah 1:1, üblich auf Rollen) – ok, oder frei wählbar?
   (Ich würde: Standard 4., aber jeder Gang erlaubt.)
3. **Automatik:** jetzt mit einbauen (einfach: schaltet nach Drehzahl/Gas, kuppelt selbst) oder später?
4. **Rückwärtsgang:** brauchst du R auf der Rolle? (Vorschlag: nein, nur N + 1–5.)
5. **Schalten ohne Kupplung:** gesperrt mit Hinweis „Kupplung treten“ (Vorschlag) oder erlaubt mit
   Krachen/Schaden am Getriebe?
6. **Kupplung als Verschleißteil:** soll eine überhitzte Kupplung ins Schadensmodell (rutscht durch,
   stinkt/raucht), oder nur Temperatur anzeigen?
7. **Steigung** im Straßen-Modus (z. B. 0–12 %) als Regler – willst du das, oder nur flach?
8. **Kupplungs-Slider:** Senkrechter Slider neben THR (Pedal-Gefühl) – ok, oder lieber unten waagerecht?
9. **Leistungsangabe auf der Rolle:** Motorleistung über Auslauf/Schleppverluste (wie echt) – ok?
   Normkorrektur (EWG/DIN/SAE) gilt dann wie beim Motorprüfstand.

## 11. Antworten Florian (2026-12-13)

1. 3D: Getriebe, Antriebswellen, Räder auf der Rolle ohne Karosserie – ja.
2. Pull standardmäßig im 4. Gang, jeder Gang erlaubt – ja.
3. Automatik – später (TODO in README).
4. Rückwärtsgang – nein.
5. Einstellbar in den Settings: **„Schalten: mit Kupplung | ohne Kupplung“**.
   - Ohne Kupplung: Gang-Taste reicht, die Kupplung wird beim Schalten automatisch kurz getreten und sanft geschlossen
     (Anfahren übernimmt dabei auch die Automatik-Kupplung).
   - Mit Kupplung: du trittst selbst. Falsch schalten (Gang wechseln ohne getretene Kupplung, oder Runterschalten,
     bei dem der Motor über die Abregeldrehzahl gerissen würde) → **Krachen** (Sound) + **Getriebeschaden**
     (Synchronring/Zahnrad: neues Bauteil „Getriebe“ im Schadensmodell, beschädigt = Gang springt raus/heult, kaputt = Gang geht nicht mehr).
6. Kupplung als Verschleißteil: ja – Verschleiß aus Reibarbeit + Temperatur; beschädigt = rutscht unter Last durch,
   kaputt = überträgt kaum noch Moment. Reparieren setzt auch Kupplung + Getriebe zurück.
7. Steigung – nein, nur flach.
8. Kupplungs-Slider senkrecht neben THR – ja (erstmal zum Testen).
9. Motorleistung über Auslauf/Schleppverluste – ja.
