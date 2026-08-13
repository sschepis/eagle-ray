# Aerospace Materials Registry

Typical published design values, conservative for preliminary sizing. Always verify
against the controlling spec (MIL-HDBK-5/MMPDS, AMS, ASTM) before certification-grade
work. B-basis/A-basis allowables may be lower than the typicals below — apply
knockdowns when data is limited.

## Metals

| Alloy / Temper | Form | Ftu (MPa) | Fty (MPa) | E (GPa) | ρ (kg/m³) | CTE (10⁻⁶/K) | k (W/m·K) | Max service (°C) | Notes |
|---|---|---|---|---|---|---|---|---|---|
| 2024-T3 | sheet | 470 | 325 | 73.1 | 2780 | 23.2 | 121 | 120 | high strength Al, fatigue-sensitive, poor corrosion |
| 2024-T4 | plate/extr | 469 | 324 | 73.1 | 2780 | 23.2 | 121 | 120 | |
| 7075-T6 | sheet/plate | 570 | 505 | 71.7 | 2810 | 23.6 | 130 | 120 | high strength, stress-corrosion sensitive (use -T73 where needed) |
| 7075-T73 | plate | 503 | 434 | 72.0 | 2810 | 23.6 | 155 | 120 | SCC-resistant overaged |
| 6061-T6 | extrusion | 310 | 276 | 68.9 | 2700 | 23.6 | 167 | 150 | weldable general-purpose |
| Ti-6Al-4V annealed | bar/plate | 895 | 825 | 113.8 | 4430 | 8.6 | 6.7 | 315 | workhorse titanium |
| Ti-6Al-4V STA | bar/plate | 1103 | 1034 | 113.8 | 4430 | 8.6 | 6.7 | 400 | solution-treated & aged |
| Inconel 718 | bar/sheet | 1275 | 1035 | 205 | 8190 | 13.0 | 11.4 | 650 | high-temp engine/hot structure |
| 15-5PH H1025 | bar | 1070 | 1000 | 196 | 7800 | 10.8 | 17.8 | 315 | martensitic PH stainless |
| 17-4PH H900 | bar | 1310 | 1170 | 196 | 7800 | 10.8 | 17.9 | 315 | peak-aged PH stainless |
| AISI 4130 normalized | tube | 670 | 435 | 205 | 7850 | 12.2 | 42.7 | 370 | welded tube structures, engine mounts |
| 304L | sheet | 515 | 205 | 193 | 8000 | 17.3 | 16.2 | 800 | cryogenic-tolerant, low strength |

## Composites (design allowables, laminate level)

| Laminate | Loading | Strength (MPa) | E (GPa) | ρ (kg/m³) | CTE (10⁻⁶/K) | k (W/m·K) | Max service (°C) |
|---|---|---|---|---|---|---|---|
| CFRP UD (60% Vf) | 0° tension | 1400 | 135 | 1570 | 0.3 | 5 | 120 (epoxy) |
| CFRP UD (60% Vf) | 0° compression | 1100 | 135 | 1570 | 0.3 | 5 | 120 |
| CFRP UD (60% Vf) | 90° tension | 40 | 8.5 | 1570 | 30 | 0.5 | 120 |
| CFRP UD (60% Vf) | in-plane shear | 70 | G12 4.5 | 1570 | — | — | 120 |
| CFRP quasi-isotropic (0/±45/90) | tension | 500 | 50 | 1550 | 2.0 | 3 | 120 |
| GFRP (E-glass/epoxy) | tension | 400 | 25 | 1900 | 10 | 0.5 | 100 |

Typical prepreg: 55–60% fiber volume. First-ply-failure analysis required for design;
use a conservative 1.5 knockdown on allowables when no test data exists. CFRP
ν12 ≈ 0.31.

## Honeycomb Core (typical)

| Core | Density (kg/m³) | Compressive strength (MPa) | L-direction shear (MPa) | W-direction shear (MPa) |
|---|---|---|---|---|
| Nomex (aramid paper), 1/8 in cell | 48 | 2.4 | 1.4 | 0.8 |
| Nomex, 3/16 in cell | 29 | 1.1 | 0.8 | 0.4 |
| Aluminum 5052, 1/8 in cell | 83 | 4.6 | 2.6 | 1.5 |

## Usage Rules

1. Knock down typical strengths for castings (×0.85), welds (×0.80 unless tested), and
   composites without test data (×1.5 on allowables = divide by 1.5).
2. Fatigue and damage tolerance govern aluminum primary structure — include crack-growth
   considerations for pressurized/high-cycle applications; cite FAR 25.571 / NASA-STD-5001
   as applicable (from `references/standards.md`).
3. Corrosion and galvanic pairing: do not couple CFRP with aluminum without isolation
   (insulation/sealant); Ti and CRES are CFRP-compatible.
4. Temperature knockdowns: aluminum strengths drop markedly above ~100–120 °C; use
   Inconel/Ti/CRES for hot structures (see max service column).
