# Regulatory & Standards Crosswalk

Citation rule: this crosswalk gives topic → document → known highlights. Always mark
"verify against current revision" and never quote paragraph numbers from memory —
regulations are amended; pull the current text for certification-grade claims.

## Certification by Vehicle Class

| Vehicle class | US | EU | Key load/envelope highlights (verify) |
|---|---|---|---|
| Normal-category GA aircraft | FAR Part 23 | CS-23 | Limit maneuvering: normal +3.8g/−1.52g; utility +4.4g/−1.76g; acrobatic +6.0g/−3.0g; FoS 1.5 ultimate |
| Transport aircraft | FAR Part 25 | CS-25 | Limit maneuvering +2.5g/−1.0g; gust loads required; FoS 1.5 ultimate; fatigue & damage tolerance (25.571); W&B and CG envelope mandatory |
| Normal rotorcraft | FAR Part 27 | CS-27 | FoS 1.5 ultimate; rotor dynamics requirements |
| Transport rotorcraft | FAR Part 29 | CS-29 | FoS 1.5 ultimate; category A engine-failure requirements |
| Aircraft engines | FAR Part 33 | CS-E | Bird ingestion, blade-out, endurance testing |
| Small UAS (<55 lb / 25 kg) | FAA Part 107 (+ Remote ID, Part 89) | EU UAS regs (Open/Specific) | No airworthiness cert for most Part 107 ops; operator rules, VLOS, 400 ft AGL |
| Commercial launch & reentry | FAA Part 450 | — | Licensing, safety case, debris, flight safety analysis |
| Amateur rocketry | NFPA 1127 / Tripoli/NAR codes | — | Class 1/2/3 limits by propellant mass; waivers for high power |

## Spaceflight Standards

| Standard | Scope |
|---|---|
| NASA-STD-5001 (fracture control) | Fracture-critical hardware classification; FoS 1.4 ultimate typical for spaceflight; NDE and proof-test requirements |
| NASA-STD-5017 | Design & verification of flight hardware |
| NASA-STD-5019 | Fracture control for non-metallic materials |
| NPR 8705.2 | Payload safety for NASA missions |
| ECSS-E-ST-10 | Space systems engineering |
| ECSS-E-ST-32 / -32C | Space structures; structural factors of safety |
| ECSS-E-ST-32-01 | Fracture control for space hardware |

## Environmental, Software, and Systems Standards

| Standard | Scope |
|---|---|
| MIL-STD-810 (H revision) | Environmental test methods: temp, humidity, vibration, shock, altitude, sand/dust |
| MIL-STD-461 | Electromagnetic interference (EMI) control |
| DO-160 | Environmental conditions for airborne equipment |
| DO-178C | Airborne software assurance (DAL A–E) |
| DO-254 | Airborne electronic hardware |
| DO-278A | CNS/ATM software |
| ARP4754A | Aircraft/systems development process |
| ARP4761 | Safety assessment process (FHA, FMEA, FTA) |
| MIL-STD-882 | System safety |
| AS9100D | Aerospace quality management |

## Safety Factor Quick Reference

| Regime | Ultimate FoS | Notes |
|---|---|---|
| Aircraft (fixed/rotor, FAR 23/25/27/29) | 1.5 | on limit load; 1.15 extra on fittings per 25.625-type provisions |
| Spaceflight (NASA / ECSS crewed) | 1.4 | fracture control regime |
| Uncrewed / test article | 1.25 | commonly accepted test factor |
| Yield checks | 1.1–1.25 | yield margin separately reported |

Margin of safety: `MS = allowable / (FoS × applied) − 1`, required ≥ 0 for every
critical element and load case.

## Export Control Guardrail

- ITAR (22 CFR §§120–130): defense articles/services incl. military aircraft/spacecraft
  tech data, missile tech (MTCR Category I).
- EAR (15 CFR §§730–774): dual-use; ECCN classification for space/aviation items.
- Do not produce: weaponized geometry, guided-missile control/guidance specifics,
  or defense performance data. Civil aircraft, amateur rocketry, and academic analyses
  are acceptable; when in doubt, flag and stop rather than refine.
