# Plan Phase 4b: Benziner-Basis

Status: **OK von Florian 2026-12-14** (Antworten §10). Umsetzung zuerst 4b.1.

Ziel: Die ersten fünf Turbo-Benziner kommen dazu: 1.8T 20V, 2.0 R4 Turbo DI, 2.5 R5 Turbo, 3.0 R6 Turbo und 1.0 R3 Turbo. Dafür braucht die Simulation einen kompletten Ottomotor: Drosselklappe, Zündkerze, Klopfen, Wastegate und Schubumluftventil. Die ECU bekommt die Benzin-Kennfelder aus der SPEC. Wie bei den Dieseln klingt jeder Motor hörbar anders und hat sein eigenes Getriebe und Auto.

Vorher erledigt (14.12.): Ansauggeräusch bei allen Motoren leiser (Rauschen −7 dB, Luftrauschen −2,5 dB), Wunsch Florian.

---

## 0. Was es schon gibt und was fehlt

Schon da (aus 1–4a, wird wiederverwendet):
- Zylindermodell mit Wiebe-Verbrennung
- Turbo mit Wellendrehzahl
- Thermik, Schadensmodell, Rolle, Getriebe, Garage und Motorzustand
- Tabellen-System (Grid/3D, Werkzeuge, Maps), Logs, Dyno-Sheet

Neu für Benziner:
- **Drosselklappe** statt Mengenregelung. Im Leerlauf und bei Teillast herrscht Unterdruck im Saugrohr, also zeigt der Ladedruck-Zeiger dann ins Minus. Die Pumpverluste kommen dadurch echt aus der Physik.
- **Fremdzündung**: Der Zündzeitpunkt steuert den Brennbeginn, die Brenndauer hängt von Drehzahl, Last und Gemisch ab. Ein Optimum (MBT) ergibt sich von selbst: zu früh kostet Drehmoment und macht Klopfen, zu spät heißes Abgas.
- **Klopfmodell**: Selbstzündung im Endgas (Livengood-Wu-Integral). Es hängt ab von:
  - Zündzeitpunkt, Oktanzahl (ROZ) und Ladedruck
  - Ansaugluft- und Kühlmitteltemperatur, Lambda und Verdichtung
  - Jeder Zylinder bekommt eine kleine Streuung.
- **Klopfregelung** pro Zylinder wie im echten Steuergerät: Bei Klopfen wird die Zündung um ein paar Grad zurückgenommen und danach langsam wieder freigegeben. Starkes Dauerklopfen führt zum Kolbenschaden (über den Schadensschalter abschaltbar).
- **Gemisch**:
  - Lambda-Regelung mit Closed-Loop-Trim (CL Trim)
  - Volllastanreicherung, Warmlauf, Beschleunigungsanreicherung
  - Bei zu magerem Gemisch geht die EGT hoch, bis zum Schmelzschaden
- **Einspritzung**:
  - Saugrohr (1.8T): Ventil-Duty, Kraftstoffdruck ca. 3–4 bar.
  - Direkteinspritzung (2.0, 2.5, 3.0, 1.0): Hochdruckpumpe bis 120–200 bar, Duty und Einspritzzeit.
  - Reicht ein Ventil nicht mehr (Duty über 90 % oder Druckabfall), geht die **FUEL**-Leuchte an.
- **Wastegate** (Duty-Regelung auf Ladedruck-Soll) statt VTG. Das **Schubumluftventil** öffnet beim Gaswegnehmen und macht hörbar „Pssh“.
- **Drehzahlbegrenzer** mit Zündungs- bzw. Einspritzausblendung, dazu Schubabschaltung.
- Kaltstart: Benziner haben **keine Glühkerzen**, dafür Startanreicherung.

## 1. Die fünf Benziner (Daten in `src/data/engines/`)

Werte sind Serien-Nennwerte. Die genauen Getriebedaten prüfe ich beim Bauen gegen Herstellerdaten, so wie bei den Dieseln.

| Motor | Basis (nur Daten, kein Branding) | Gemisch | Aufladung | Serie | Begrenzer |
|---|---|---|---|---|---|
| 1.8T 20V R4 | VW AUQ (Golf IV GTI) | Saugrohr, 5 Ventile/Zyl. | K03s, Wastegate, Schubumluft | 180 PS / 235 Nm | ~6800 |
| 2.0 R4 Turbo DI | VW EA113 2.0 TFSI (Golf V GTI) | Direkteinspritzung | K03, Wastegate, Schubumluft | 200 PS / 280 Nm | ~6500 |
| 2.5 R5 Turbo | Audi 2.5 TFSI (TT RS 8J) | Direkteinspritzung | großer Lader, Wastegate | 340 PS / 450 Nm | ~6800 |
| 3.0 R6 Turbo | BMW N55 (335i F30) | Direkteinspritzung, Valvetronic → hier vereinfacht | Twin-Scroll, Wastegate | 306 PS / 400 Nm | ~7000 |
| 1.0 R3 Turbo | VW EA211 1.0 TSI (Polo VI) | Direkteinspritzung | kleiner Lader, Wastegate | 115 PS / 200 Nm | ~6000 |

Zündfolgen:
- R4: 1-3-4-2
- R5: 1-2-4-5-3, Zündabstand 144°. Daraus entsteht das typische Wobbeln.
- R6: 1-5-3-6-2-4
- R3: 1-2-3, Zündabstand 240°

## 2. Getriebe und Auto pro Motor

| Motor | Auto (Rolle) | Getriebe | Antrieb |
|---|---|---|---|
| 1.8T | Golf IV GTI | 6-Gang | Front |
| 2.0 TFSI | Golf V GTI | 6-Gang | Front |
| 2.5 R5 | TT RS 8J | 6-Gang | quattro (Allrad-Rolle aus 4a) |
| 3.0 R6 | 335i F30 | 6-Gang | **Heck**, dafür neue Heckantriebs-Rolle |
| 1.0 R3 | Polo VI | 6-Gang | Front |

## 3. ECU und Kennfelder (Tune-Screen)

Die Tabellenliste aus der SPEC, nur für Benziner sichtbar. Diesel-Tabellen bleiben bei den Dieseln.
- **FUEL**: Fuel VE, Lambda-Soll, Warmlauf-Anreicherung, Startmenge, Beschleunigungsanreicherung
- **IGNITION**: Zündung, IAT-Zündkorrektur, Klopfschwelle, Schließzeit (Dwell)
- **BOOST**: Ladedruck-Soll, Wastegate-Duty (Vorsteuerung), Ladedruck-Begrenzung
- **IDLE**: Leerlauf-Soll, Leerlauf-Grundstellung Drosselklappe
- **LIMITS**: Drehzahlbegrenzer, Schubabschaltung

Live-Kacheln oben im Tune-Screen: RPM, MAP, Lambda vs. Soll, Zündung, Knock, Inj Duty, CL Trim, Boost.

Werkzeuge:
- **Quick tune** für Benziner:
  - VE: angleichen, bis Lambda gemessen = Soll.
  - Zündung: im Hold zum besten Moment, aber mit Abstand zur Klopfgrenze.
  - Wastegate: Vorsteuerung so einstellen, dass der Ladedruck das Soll trifft.
- **Apply learn**: übernimmt den CL Trim in die VE-Tabelle, wie beim echten Abstimmen.

## 4. Anzeigen, Leuchten, Logs, Dyno

- **Warnleuchten** bei Benzinern:
  - KNOCK (Klopfen erkannt / Zündung zurückgenommen)
  - LEAN (zu mager unter Last)
  - FUEL (Kraftstoffdruck zu niedrig oder Ventil am Anschlag)
  - BOOST, HOT, LIMIT wie gehabt
  - GLOW und SMOKE gibt es nur bei Dieseln.
- **Dyno-Kacheln**: Power, Torque, Timing, **Knock** (Rücknahme in °), EGT, IAT, Coolant, Öldruck.
- **Wideband**: Bei Benzinern zeigt er Lambda gegen Soll, mit Zielmarke = Lambda-Soll.
- **Logs**, neue Kanäle:
  - Zündung, Knock-Rücknahme je Zylinder, Inj Duty, Kraftstoffdruck
  - CL Trim, WG Duty, Drosselklappe, Lambda-Soll
- **Dyno-Sheet**: Der Timing-Tab zeigt bei Benzinern Zündung und Knock-Rücknahme.

## 5. Sound: Jeder Benziner klingt anders

- **Zündfolge und Zylinderzahl**:
  - R3 knurrig mit 1,5. Ordnung
  - R4 mit 2. Ordnung, rau
  - R5 mit 2,5. Ordnung, wobbelig
  - R6 mit 3. Ordnung, seidig
- **Kein Diesel-Nageln.** Stattdessen gibt es:
  - weichere Verbrennungsimpulse
  - Einspritzventil-Ticken: bei DI deutlich hörbar (Hochdruck-Ventile), bei Saugrohr leise
  - Hochdruckpumpe-Tickern bei DI
- **Turbo**:
  - Pfeifen nach Wellendrehzahl
  - **Schubumluft-„Pssh“** beim Gaswegnehmen unter Ladedruck
  - Wastegate-Flattern bei viel Druck
- **Ansaugen**: Drosselklappen-Zischen bei Teillast, in der Lautstärke an das gerade leiser gemachte Niveau angepasst.
- **Schub**: Schubabschaltung, im Serien-Tuning dezentes Blubbern. Knallen und Fehlzündungen kommen nur, wenn eine Map das provoziert (sehr späte Zündung im Schub).
- **Begrenzer**: hartes Stottern beim Abregeln.
- **Klopfen**: helles metallisches Klingeln, nur wenn das Modell wirklich klopft.
- Prüfung wie in 4a:
  - Ordnungstest pro Motor (R5 muss die 2,5. Ordnung zeigen)
  - Klick-Tests
  - WAV-Hörproben in den Projektdateien

## 6. 3D

- Der Generator für Reihenmotoren wird auf R3, R5 und R6 erweitert.
- Benziner-Teile:
  - Zündspulen auf dem Kopf statt Glühkerzen
  - Drosselklappe am Saugrohr
  - Schubumluftventil am Ladeluftrohr
  - Wastegate-Dose am Turbo
  - Saugrohr bzw. DI-Rail mit Hochdruckpumpe
- 1.8T: 5 Ventile pro Zylinder (3 Einlass, 2 Auslass) im X-ray.
- Heckantriebs-Rolle für den 3.0 R6.

## 7. Reihenfolge

1. Physik Ottomotor: Drossel, Zündung/Brenndauer, Klopfmodell, Wastegate, Schubumluft, Begrenzer; Tests gegen Plausibilität
2. Benzin-ECU + Tabellen + Tune/Kacheln/Leuchten/Logs
3. 1.8T und 2.0 TFSI kalibrieren (Leistung/Drehmoment ±6 %)
4. Sound Benziner (Schichten, Pssh, Begrenzer, Klopfen) + Klick-Tests
5. 2.5 R5, 3.0 R6, 1.0 R3 + Getriebe/Autos, Heckantriebs-Rolle
6. 3D (R3/R5/R6, Benziner-Teile)
7. Tests, Screenshots 844×390, README, PR, Statusbericht

## 8. Tests / Abnahme

- Jeder Benziner: Leerlauf stabil, Nennleistung/Drehmoment ±6 %, Saugrohr-Unterdruck im Leerlauf (ca. 0,3–0,4 bar abs).
- Zündung früher stellen → Klopfen → Regelung nimmt zurück → bei Dauerklopfen Kolbenschaden (Schalter an).
- ROZ 91 statt 98 → weniger Leistung durch Klopfregelung, nicht durch Zauberei.
- Schubumluft öffnet beim Gaswegnehmen unter Ladedruck (Log + Ton).
- Sound: Zündordnung je Motor im Spektrum, keine Klicks, Begrenzer ohne Knacken im Ausgangssignal.
- e2e: alle Benziner laden, Tune mit Benzin-Tabellen, Dyno, Rolle (inkl. Heck), keine Konsolenfehler.

## 9. Rückfragen an Florian

1. **Builder (4a.2):** Du hast direkt 4b angesagt. Mein Vorschlag: Der Builder kommt **nach 4b**, dann kann er gleich Diesel **und** Benziner bauen, ohne doppelte Arbeit. Passt das?
2. **Teilen:** Auch das ist wieder eine große Phase. Vorschlag: **4b.1** = Ottomotor-Physik + Benzin-ECU/Tabellen + 1.8T + 2.0 TFSI, **4b.2** = 2.5 R5, 3.0 R6, 1.0 R3 + Heckantriebs-Rolle. Okay?
3. **Motorvarianten:** 1.8T als **180-PS-AUQ** (statt 150-PS-AGU)? 2.0 als **EA113 im Golf V GTI** (statt EA888)? 3.0 R6 als **N55 (306 PS, ein Twin-Scroll-Lader)** statt N54 Biturbo?
4. **Kraftstoff:** Wählbare Oktanzahl in den Settings (ROZ 91 / 95 / 98 / 102), Standard 98? E85 und Methanol erst mit dem Builder bzw. 4c?
5. **Lambda oder AFR:** Bei Benzinern auch nur Lambda anzeigen (wie bei den Dieseln)? Oder AFR (14,7:1) klein daneben?
6. **3.0 R6 auf der Rolle:** Heckantrieb mit eigener Heckantriebs-Rolle (Motor längs, Kardanwelle, nur Hinterachse auf der Rolle), okay?
7. **Schub-Knallen:** In Serie nur dezentes Blubbern, und richtig knallen erst, wenn du die Zündung im Schub bewusst spät stellst (Tune). Einverstanden?
8. **Schaltgetriebe überall:** Alle fünf mit 6-Gang-Schaltgetriebe (TT RS 8J und 335i gab es so, Polo VI 1.0 115 PS auch)? DSG/Automatik bleibt „später“.

---

## 10. Antworten Florian (2026-12-14)

Alle 8 Fragen mit **Ja** beantwortet:
1. Builder kommt nach 4b (Diesel + Benziner zusammen).
2. Geteilt: **4b.1** = Ottomotor-Physik + Benzin-ECU/Tabellen + 1.8T + 2.0 TFSI, **4b.2** = 2.5 R5, 3.0 R6, 1.0 R3 + Heckantriebs-Rolle.
3. 1.8T = AUQ 180 PS, 2.0 = EA113 Golf V GTI 200 PS, 3.0 R6 = N55 306 PS (ein Twin-Scroll-Lader).
4. ROZ in den Settings wählbar (91/95/98/102), Standard 98; E85/Methanol später.
5. Nur Lambda, kein AFR.
6. 3.0 R6 auf eigener Heckantriebs-Rolle.
7. Serie dezentes Blubbern im Schub, Knallen nur mit später Schubzündung aus der Map.
8. Alle fünf mit 6-Gang-Schaltgetriebe, DSG/Automatik später.
