# Aerospace Hardware Registry

Aerospace fasteners are inch-series and spec-controlled (NAS, AN, MS). Do **not**
substitute metric commercial fasteners in aerospace joints. Values below are typical
design references — verify against the current spec sheet (dash-number and grip length)
before specifying.

## Bolts

| Series | Head | Material | Min tensile (MPa) | Size range | Notes |
|---|---|---|---|---|---|
| AN3–AN20 | hex | 4130 steel, Cd-plated | 862 (125 ksi) | #10–1 in (dash = dia in 1/16 in) | legacy general purpose |
| NAS1303–NAS1322 | 12-point (double hex) | 160 ksi class | 1103 (160 ksi) | #10–1 in | high-temp tension bolt |
| NAS1351/NAS1352 | 12-point socket cap | 160 ksi class | 1103 | #2–3/4 in | |
| NAS6603–NAS6622 | hex head | 160 ksi class | 1103 | #10–1 in | preferred for hex applications |
| MS51975 | hex, short thread | shear-class steel | — | — | close-tolerance shear pin |

Common nominal diameters (in): -3 = 0.190, -4 = 0.250, -5 = 0.313, -6 = 0.375,
-7 = 0.438, -8 = 0.500, -10 = 0.625, -12 = 0.750.

## Hi-Lok (two-piece, permanent, torque-off collar)

| Component | Typical |
|---|---|
| Pin | Ti-6Al-4V, alloy steel, or A-286; NAS1580/NAS1587 series equivalents |
| Collar | HL70 (aluminum), HL79 (A-286/steel); threads swage to pin |
| Shear strength (typical pin) | ~655 MPa (95 ksi) class |

Advantages: preload control via torque-off collar, no lockwire, consistent clamp-up.
Use for primary structure. Hi-Lite collars are the lockbolt equivalent.

## Rivets (solid)

| Designation | Head | Alloy | Typical shear (MPa) | Notes |
|---|---|---|---|---|
| AN426 / MS20426 | 100° countersunk | 2117-T4 (AD) | 179 (26 ksi) | general aluminum structure |
| AN470 / MS20470 | universal (protruding) | 2117-T4 (AD) | 179 | |
| MS20426/70 "D" | — | 2017-T4 | 207 (30 ksi) | |
| MS20426/70 "DD" | — | 2024-T4 | 241 (35 ksi) | higher strength Al |
| MS20426/70 "E" | — | 7050-T73 | 283 (41 ksi) | high strength, fatigue-resistant |
| MS20426/70 "B" | — | 5056-H32 | 193 (28 ksi) | for magnesium |

Sizing rules: rivet diameter ≈ 3× the thickest sheet (max), edge distance ≥ 2D,
pitch 4–8D. Driven-head requirements per spec (shop head diameter ≥ 1.5D).

## Blind Rivets

| Series | Type | Notes |
|---|---|---|
| CherryMax CR3212/CR3213 | protruding head | structural blind; grip-length-critical, verify per Cherry spec |
| CherryMax CR3522/CR3523 | 100° countersunk | |
| CherryLock CR2643 | bulbed, blind | for sealed/fluid compartments |

Blind rivets have lower strength than equivalent solid rivets — do not swap 1:1 without
re-specifying grip range and strength.

## Nuts & Collars

| Part | Use |
|---|---|
| AN365 / MS21042 | elastic stop nut (nylon or metal insert) |
| NAS679 | lightweight hex shear nut |
| NAS1804/NAS1805 | shear nuts for NAS 12-point bolts |
| Anchor nuts (MS21059 etc.) | fixed nutplates for panels and access covers |

## Fastener Selection Rules

1. Tension joints: 160 ksi 12-point (NAS) preferred; AN bolts only in legacy/noncritical.
2. Shear joints: use shear-class pins or fitted bolts — bearing strength governs;
   check bearing allowables (Fbru) against the joint material from
   `references/materials.md`.
3. Every hole: edge distance ≥ 2D, spacing ≥ 4D, countersink depth matched to skin
   thickness (do not knife-edge the countersink).
4. Corrosion protection: Cd-plate steel (not for >230 °C), passivate CRES, anodize +
   primer aluminum; wet-install CFRP joints with sealant.
5. Torque: spec values per NASM1312; use torque seal; no lockwire on Hi-Lok/Hi-Lite.
