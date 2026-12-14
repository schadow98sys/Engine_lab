# Plan Builder B.2: Ansaugung, Abgas, Kompressor, Kraftstoffe

Status: **Entwurf, wartet auf OK von Florian** (Rückfragen §9).

Ziel: Der Builder bekommt alles, was in B.1 bewusst ausgegraut war (PLAN_BUILDER.md §8, Antworten §12): Feinschliff an Ansaugung und Abgas, **Kompressor**, **Twin-Scroll**, Benzin-Biturbo, **E85/Methanol**. Wie immer gilt: jede Auswahl wirkt auf **Physik und Sound**, nichts ist nur Deko.

---

## 0. Ausgangslage nach B.1

Schon da:
- Builder mit 8 Schritten, Generator `buildEngine(spec)`, Prüflauf, Garage-Slots mit Bauanleitung, Export/Import.
- Krümmer- und Saugrohr**länge**, Rohrdurchmesser, Schalldämpfer klein/mittel/groß (nur als Größe).
- Sound-Synthese kann pro Zylinder unterschiedliche Krümmerlängen schon abspielen (die Vorlagen nutzen das leicht).
- Turbo mit Wastegate/VTG, Register-Biturbo + E-Verdichter, aber nur beim **Diesel**.

Fehlt (in B.1 ausgegraut oder rot):
- Krümmerbauart, Plenum-Volumen, Einzeldrosseln, Kat/DPF, Schalldämpfer-Typen.
- Kompressor (Roots, Schraube, Radial), Twin-Scroll, Biturbo beim Benziner (parallel und Register), E-Verdichter beim Benziner.
- Kraftstoffe E85 und Methanol.

---

## 1. Abgas

| Auswahl | Physik | Sound | 3D |
|---|---|---|---|
| **Krümmer**: Fächer gleich lang (4-1 oder 4-2-1), Fächer ungleich lang, Guss-Sammelrohr („Log“) | Abgas-Spülung: Fächer 4-2-1 = breiter Buckel in der Mitte, 4-1 = Buckel oben; Log = keine Spülung, dafür kurzer Weg zum Turbo (spricht schneller an) | Ungleich lang = Wobbeln/Blubbern (jeder Zylinder kommt anders an), gleich lang = sauberer, Log = dumpf | Rohre sichtbar je Bauart |
| **Twin-Scroll** (nur Turbo, nur wenn die Zündfolge zwei Gruppen hergibt) | Abgasstöße getrennt → Turbo spult früher an (~300–500 rpm), weniger Gegendruck beim Spülen | etwas härterer Turbo-Ton | geteilter Krümmer |
| **Kat**: ohne, Serie, Sport (200 Zellen) | Gegendruck ∝ Durchfluss², Serie kostet oben ~3–5 % Leistung. **Kat-Temperatur** als neue Größe (Kachel + Log), zu heiß (magere Fehlzündung, sehr später Zündzeitpunkt, Schub-Knallen) → Kat schmilzt (neues Bauteil im Schadensmodell, wirkt dann als Verstopfung) | Kat dämpft Höhen | Kat-Gehäuse am Fallrohr |
| **DPF** (nur Diesel): ohne / mit | Gegendruck steigt mit der **Rußbeladung** (wächst mit der Trübung). Freibrennen/Reinigen kommt mit Phase 5 Service (Frage 2) | etwas dumpfer | DPF-Gehäuse |
| **Schalldämpfer**: Reflexion (leise, dunkel), Absorption (durchgehend, laut, rau), **Klappe** (unten leise, ab Last/Drehzahl offen), ohne (Straight Pipe); dazu Volumen und 1/2/4 Endrohre | kleiner Gegendruck-Unterschied (Straight Pipe ~+1–2 %) | Hauptwirkung: Lautstärke, Bass, Rauigkeit, Klappe hörbar beim Öffnen | Endtopf auf dem Boden neben der Absaugung |

---

## 2. Ansaugung

| Auswahl | Physik | Sound | 3D |
|---|---|---|---|
| **Plenum-Volumen** (Sammler, in Litern) | klein = schnelleres Ansprechen, Resonanzbuckel schmaler; groß = mehr oben, träger beim Gasgeben (Saugrohr-Füllzeit) | wenig | Sammler-Größe |
| **Einzeldrosseln** (nur Benziner) | eine Drosselklappe pro Zylinder, kein Plenum: mehr Leistung oben, sehr spontanes Ansprechen, im Leerlauf kaum Unterdruck → Steuergerät rechnet die Last über den **Drosselklappenwinkel** (Alpha-N) statt über den Saugrohrdruck. Tune bekommt dafür eine eigene VE-Tabelle über Drosselwinkel | **lautes Ansaugröhren**, jeder Zylinder einzeln hörbar | Ansaugtrichter pro Zylinder |
| **Luftfilter**: Kasten (Serie), offener Pilz | Pilz: weniger Ansaugverlust, aber wärmere Ansaugluft aus dem Motorraum | Pilz = deutlich lauteres Ansaugen/Fauchen | Filterkasten oder Pilz |

---

## 3. Aufladung

**Kompressor** (vom Riemen angetrieben, Übersetzung über die Riemenscheibe = Ladedruck-Tuning):

| Typ | Verhalten | Sound |
|---|---|---|
| **Roots** | Fördermenge ∝ Drehzahl → voller Ladedruck fast ab Leerlauf, heizt die Luft stark auf, schluckt viel Antriebsleistung | typisches Heulen (Kompressor-Ordnung = Rotorflügel × Übersetzung) |
| **Schraube** | wie Roots, aber effizienter (kühlere Luft, weniger Antriebsverlust) | heller, pfeifender |
| **Radial** | Ladedruck ∝ Drehzahl² wie ein Turbo ohne Loch, oben viel, unten wenig | Sirren, steigt mit der Drehzahl |

- Bypass-Klappe in Teillast (kein Ladedruck, wenig Verlust), im Tune als eigene Tabelle.
- Antriebsleistung wird von der Kurbelwelle abgezogen (Roots bei Volllast leicht 30–60 PS bei großen Motoren).
- Neues Bauteil im Schadensmodell: **Kompressor-Überdrehzahl** (Lager/Riemen), Grenze aus der Bauart.
- Ladeluftkühler wie gehabt.

**Turbo-Erweiterungen:**
- **Biturbo parallel** (V-Motoren, ein Lader pro Bank).
- **Register-Biturbo** und **E-Verdichter** jetzt auch beim **Benziner**: die Benzin-Steuerung bekommt Registerklappe und E-Verdichter-Ansteuerung (Diesel hat das schon).
- **Twincharger** (Kompressor unten + Turbo oben, wie beim 1.4 TSI Twincharger): optional, Frage 3.

---

## 4. Kraftstoffe

| Kraftstoff | Was sich ändert |
|---|---|
| **E85** | Stöchiometrie 9,8 statt 14,7 → ~45 % mehr Sprit (Einspritzventile, Einspritzzeit), Heizwert niedriger, Oktan ~105 + starke **Innenkühlung** durch Verdampfen → kaum Klopfen, mehr Zündung und Ladedruck möglich. Kaltstart schlechter |
| **Methanol** | Stöchiometrie 6,45 → mehr als doppelt so viel Sprit wie Benzin, sehr klopffest, sehr starke Kühlung. Reiner Rennsprit |

- Im Builder: **Kraftstoffsystem** Benzin / Flex (E85-tauglich) / Methanol. Das legt die Ventile und Leitungen fest.
- In den Settings, neben der ROZ-Wahl: was im Tank ist. Flex-Motor fährt ROZ 91–102 **oder** E85; ein Benzin-Motor mit E85 im Tank geht nicht (Auswahl gesperrt).
- Tune: Lambda bleibt die Sprache (λ 1 = stöchiometrisch für jeden Sprit), AFR-Anzeige rechnet je Sprit um.
- Sim: Stöchiometrie, Heizwert, Klopffestigkeit und Verdampfungskühlung kommen pro Kraftstoff aus einer Tabelle in `src/data/` statt aus festen Konstanten.

**Vergaser:** wie vereinbart ganz hinten, nicht in B.2 (Frage 7).

---

## 5. Prüflauf und Grenzen

- Der Prüflauf kennt die neuen Teile: Kompressor-Übersetzung so, dass Drehzahl- und Temperaturgrenzen halten; Kat-Temperatur als neue Grenze; E85/Methanol nutzt die höhere Klopffestigkeit (mehr Zündung, aber Ladedruck bleibt wie eingestellt).
- Neue rote Punkte nur für Dinge, die nicht rechenbar sind (z. B. Twin-Scroll ohne passende Zündfolge, Einzeldrosseln am Diesel). Alles andere gelb mit Erklärung.

---

## 6. Abnahme / Tests

- **Physik-Checks** (Unit): Roots hat bei 1500 rpm schon > 70 % des Ladedrucks, Radial erst oben; Kat Serie kostet oben 2–6 %; Einzeldrosseln bringen oben mehr und haben im Leerlauf weniger Unterdruck; E85 am gleichen Turbo-Motor: kein Klopfen mehr bei ROZ-Grenzfall, +5–15 % Leistung durch mehr Zündung, ~45 % mehr Einspritzmenge.
- **Nachbau-Anker** (nur als Test, keine neuen Garagen-Motoren): ein bekannter Kompressor-Motor (Audi 3.0 TFSI V6 Roots, 272 PS / 400 Nm) als BuildSpec muss nach dem Prüflauf ±10 % treffen (Frage 8).
- **Sound**: Klick-/Übersteuer-Test für Kompressor-Heulen, Klappenwechsel, Einzeldrossel-Ansaugen, Straight Pipe; Ordnungsanalyse findet die Kompressor-Ordnung.
- **e2e**: Kompressor-V8 und E85-R4-Turbo bauen, laden, Leerlauf, Vollgas, Rolle; Settings-Tankwahl; keine Konsolenfehler.
- Wie immer: Build + Typecheck sauber, Screenshots 844×390 aller geänderten Builder-Schritte + Dyno, keine Allokationen im Audio-Thread und Render-Loop.
- Bestehende Eigenbau-Slots aus B.1 laden unverändert weiter (Bauanleitung bekommt eine neue Version mit Standardwerten = bisheriges Verhalten).

---

## 7. Teilung

B.2 ist groß. Vorschlag (Frage 1):
- **B.2a – Luft rein, Abgas raus:** §1 Abgas, §2 Ansaugung, §3 Kompressor + Twin-Scroll + Benzin-Biturbo/E-Verdichter.
- **B.2b – Kraftstoffe:** §4 E85, Methanol, Tankwahl in den Settings.

---

## 8. Reihenfolge (B.2a)

1. BuildSpec v2 + Migration der B.1-Slots
2. Abgas: Krümmerbauarten, Twin-Scroll, Kat (+ Temperatur + Schaden), DPF, Schalldämpfer
3. Ansaugung: Plenum, Einzeldrosseln (Alpha-N im Benzin-Steuergerät), Luftfilter
4. Kompressor (Physik, Antriebsverlust, Bypass, Schaden, Tune-Tabellen), Biturbo parallel, Benzin-Register/E-Verdichter
5. Sound für alles oben, 3D-Teile
6. Prüflauf + Validierung erweitern, Builder-Screen
7. Tests, Screenshots, README, Statusbericht

---

## 9. Rückfragen

1. **Teilung:** B.2a = Ansaugung, Abgas, Kompressor, Biturbo; B.2b = E85/Methanol. Okay?
2. **Kat + DPF:** Kat mit Temperatur und kann schmelzen (neues Bauteil). DPF füllt sich mit Ruß und bremst; Freibrennen und Reinigen kommen erst mit Phase 5 Service. Bis dahin kann man den DPF im Builder ausbauen. Passt das?
3. **Twincharger** (Kompressor + Turbo zusammen) gleich mit rein, oder später?
4. **Biturbo parallel** (ein Lader pro Bank) jetzt schon im Builder? Den braucht 4c sowieso für den V8 Twin-Turbo.
5. **Einzeldrosseln** nur beim Benziner, aber mit allen Aufladungen erlaubt (mit Turbo selten, gibt es aber)?
6. **Schalldämpfer-Klappe:** automatisch nach Last und Drehzahl, plus ein Schalter „Klappe immer auf“ auf dem Dyno-Screen?
7. **Vergaser:** bleibt ganz hinten (nach Phase 4c) oder fliegt ganz raus?
8. **Nachbau-Anker:** Audi 3.0 TFSI Kompressor nur als Test-Motor im Nachbau-Test, oder soll er auch als 11. Motor in die Garage?
