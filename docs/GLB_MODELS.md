# Echte 3D-Modelle (GLB) einbinden

Das 3D-Modell ist austauschbar, ohne Simulation oder X-ray-Logik anzufassen.
Szene und Sim kennen nur die Schnittstelle `EngineVisual` (`src/render/engine-visual.ts`).
Das prozedurale Modell und GLB-Modelle laufen beide durch denselben Rig
(`src/render/rig.ts`), der Knoten anhand ihres **Namens** bewegt.

Laden: `loadGlbEngine(url, engineDefinition)` → `dynoScene.setEngine(visual)`.

Ein automatischer Test (`tests/e2e/phase1.spec.ts`, „GLB path“) exportiert das prozedurale
Modell als GLB, lädt es über diesen Weg wieder und prüft, dass sich die Kolben bewegen.

## Koordinaten & Ausgangspose

- Einheit **Meter**, Kurbelwellenachse = **X**, Zylinder zeigen nach **+Y**, Kurbelwelle liegt im Ursprung.
- Exportiert wird in der Pose **Kurbelwinkel 0°** = Zylinder 1 im Zünd-OT.
- Ventile in der Ausgangspose **geschlossen**.

## Knotennamen

| Knoten | Name | Bewegung durch den Rig |
|---|---|---|
| Kolben | `piston_1` … `piston_N` | Y-Verschiebung relativ zur Ausgangspose (Kolbenbolzen = Ursprung empfohlen) |
| Pleuel | `conrod_1` … `conrod_N` | Ursprung im Kolbenbolzen, lokale −Y-Achse zeigt zum Hubzapfen; Y-Verschiebung + Rotation um X (absolut gesetzt) |
| Kurbelwelle | `crankshaft` | Rotation um X = Kurbelwinkel |
| Nockenwelle | `camshaft` | Rotation um X = halber Kurbelwinkel |
| Einlassventile | `valve_in_<zyl>_<k>` (k = 1…4) | Y nach unten um den Ventilhub |
| Auslassventile | `valve_ex_<zyl>_<k>` | Y nach unten um den Ventilhub |
| Schwungrad | `flywheel` | Andockpunkt der Prüfstandswelle |
| Außenteile | alles, dessen Name mit `shell_` beginnt (auch Gruppen) | wird im X-ray-Modus halbtransparent |

Zylindernummern wie im Motor (Zylinder 1 = Zahnriemenseite). Zündfolge und Zündabstände kommen
aus den Motordaten (`src/data/engines/`), nicht aus dem Modell.

## Tipps

- Unter ~100 k Dreiecke bleiben (iPhone, 60 fps).
- PBR-Materialien (Metallic/Roughness), keine eingebackenen Lichter.
- Draco-Kompression ist möglich, braucht dann aber den DRACOLoader (noch nicht eingebaut → TODO).
