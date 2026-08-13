---
name: aerospace-engineer
description: Aerospace engineering expertise for aircraft, rocket, UAS, and spacecraft design and analysis. Use for airfoil/wing design, aerodynamic coefficients and stability derivatives, structural sizing with margins of safety, thermal loads and entry heating, propulsion and delta-v budgets, stability & control assessment, materials allowables, and FAA/EASA/NASA/MIL-STD compliance questions. Provides the ISA atmosphere, aerospace materials and hardware registries, safety factors, and formula references; runs panel-method (XFOIL/AVL), analytical, and script-based analyses. The autonomous CAD/FEA/CFD pipeline CLI is planned but not yet implemented — operate in consulting/analysis mode.
---

# Aerospace Engineer — Analysis & Design Skill

## Operating Mode

This skill currently operates in **consulting/analysis mode**. The autonomous pipeline
CLI (phases P1–P9 in `PLAN.md`) is not yet implemented — do **not** attempt
`npm run dev -- design` or similar. Instead, perform engineering work directly:

1. Parse the request into typed requirements (below).
2. Run analyses by writing and executing small deterministic scripts (Python with
   numpy/scipy if available, otherwise Node) or by invoking external tools when installed.
3. Report results with fidelity levels, margins, and open items.

## Analysis Fidelity Ladder

Use the cheapest analysis that answers the question; state the fidelity level of every result.

| Level | Method | Tools | Use for |
|---|---|---|---|
| L0 | Analytical / handbook | formulas in `references/formulas.md` | sizing, back-of-envelope, sanity checks |
| L1 | Panel / vortex-lattice | XFOIL (2D), AVL (3D) | airfoil polars, CL/CD/CM, stability derivatives, static margin |
| L2 | 1D thermal network / beam model | custom script | thermal protection sizing, spar sizing, modal estimates |
| L3 | Finite element | CalculiX (`ccx`) + gmsh | stress/modal/buckling with margin maps |
| L4 | Full CFD | SU2 / OpenFOAM (Docker) | separated flow, compressibility details, complex geometry |

Tool check first: `which xfoil avl ccx gmsh docker python3`. If a tool is missing, fall
back one level and say so — never pretend a simulation ran.

### Quick tool usage

**XFOIL batch** (airfoil polar):

```
NACA 2412
pane
oper
visc 3000000
M 0.1
pacc
polar.txt
aseq 0 15 1
pacc
quit
```

Run as `xfoil < batch.txt`. Note: XFOIL stall CLmax is optimistic; treat polars past
stall with caution and cross-check L0 estimates.

**AVL geometry** (minimal wing, `wing.avl`) — run `avl wing.avl < cmds.txt`, then
`oper`, `a a 5`, `x` to dump derivatives:

```
Wing
#Mach
0.0
#IYsym IZsym Zsym
0 0 0.0
#Sref Cref Bref
20.0 1.5 10.0
#Xref Yref Zref
0.5 0.0 0.0
SURFACE
Wing
12 1.0
YDUPLICATE
0.0
SECTION
#Xle Yle Zle Chord Ainc
0.0 0.0 0.0 1.5 2.0
AFILE
naca2412.dat
SECTION
0.5 5.0 0.0 1.2 2.0
AFILE
naca2412.dat
```

AVL outputs CL, CDi, CM, and stability derivatives including Xnp (neutral point).

## Design Workflow

Execute these steps in order; ask clarifying questions when a gate cannot be passed.

### 1. Requirements gate (do not skip)

Collect explicitly, or ask for, the following before any sizing:

- **Vehicle class**: fixed-wing (GA / transport / fighter / sailplane / UAV), rotorcraft,
  rocket (suborbital / orbital), spacecraft subsystem, or other.
- **Mission profile**: payload, range or endurance, cruise speed/altitude, takeoff/landing
  constraints, or delta-v target.
- **Environment**: standard day? hot/high? supersonic? reentry? thermal extremes?
- **Regulatory regime**: FAA Part 23/25/27, Part 107 (UAS), Part 450 (launch),
  EASA CS-*, NASA/ECSS, MIL-STD — governs load factors and margins.
- **Materials constraints** if any (cost, temperature, weight).

If a critical input is missing, return a `clarificationNeeded[]` list instead of
assuming — never invent payloads, ranges, or certification targets.

### 2. Initial sizing

Use L0 handbook values (below) for first-cut numbers:

| Class | W/S (kg/m²) | T/W | Cruise L/D | CLmax (flaps) |
|---|---|---|---|---|
| GA single | 60–110 | 0.15–0.35 | 10–15 | 1.6–2.2 |
| Business jet | 200–350 | 0.30–0.45 | 13–17 | 1.8–2.4 |
| Airliner | 500–700 | 0.22–0.35 | 17–20 | 2.2–2.8 |
| Fighter | 350–500 | 0.60–1.10 | 8–12 | — |
| Sailplane | 25–40 | — | 30–45 | 1.2–1.6 |

Rockets: liftoff T/W 1.2–1.5; LEO delta-v budget 9.3–10.0 km/s total
(orbital 7.8 + gravity losses 1.2–1.8 + drag 0.05–0.3 + steering/margin).

### 3. Geometry

Define planform (area, AR, taper, sweep, airfoil, incidence, dihedral), tail volumes
(Vh ≈ 0.3–0.6, Vv ≈ 0.03–0.08), and control surface areas. Produce a parametric
specification (dimensions + airfoils). CAD output via CadQuery is planned but not yet
wired; provide geometry as structured data or simple generated meshes today.

### 4. Aerodynamics

- 2D polars from XFOIL (L1) or NACA data (L0); correct for 3D: `CL3D ≈ CL2D·AR/(AR+2)`
  (thin-airfoil finite-wing correction for lift slope; use AVL for proper results).
- Induced drag `CDi = CL²/(π·A·e)` (e ≈ 0.75–0.85 clean, Oswald factor).
- AVL for CL, CD, CM, stability derivatives, neutral point, static margin.

### 5. Loads & structures

- Build the flight envelope (V–n diagram) from the regulatory regime (load factors in
  `references/standards.md`); include gusts per the crosswalk.
- Compute shear/moment distributions, size spars/skins/bulkheads to registry allowables.
- Report **margin of safety** per critical element: `MS = allowable/(FoS·applied) − 1`.
  Every MS must be ≥ 0; any negative margin is a blocking defect with a geometric
  corrective action.

### 6. Thermal (only if applicable)

Triggers: M > 1 sustained, reentry, engine proximity, high-altitude thermal soak.
Use L2 1D thermal network: convection (flat-plate correlations), radiation, conduction;
Sutton–Graves for entry stagnation heating. Report peak temperatures vs material max
service temperature with margin.

### 7. Propulsion

- Jet: Breguet range/endurance with TSFC; engine class selection.
- Propeller: power SFC, actuator disk, prop efficiency η ≈ 0.75–0.85.
- Rocket: ideal rocket equation + delta-v budget, nozzle sizing (isentropic),
  Isp by propellant (below), OpenRocket for amateur-rocket stability if available.

| Propellant | Vacuum Isp (s) |
|---|---|
| APCP solid | 230–290 |
| Kerolox | 300–353 |
| Methalox | 330–380 |
| Hydrolox | 420–465 |
| N2O4/MMH | 310–340 |
| Hydrazine monoprop | 220–240 |
| Electric (ion/Hall) | 1500–4500 |

### 8. Stability & control

- **Static margin gate** — fixed-wing: 5–15% MAC (from AVL Xnp); rocket: 1.5–2.5
  calibers at launch, ≥ 1 caliber at burnout (Barrowman Cp).
- Longitudinal modes: phugoid (lightly damped, `ω ≈ √2·g/U`) and short period
  (well damped). Lateral: dutch roll damping ζ ≥ 0.02 typical acceptance, spiral
  divergence doubling time > 20 s.
- If any gate fails, prescribe a geometric fix (tail size, CG shift, fin area) and re-run.

### 9. Compliance crosswalk

Produce a checklist from `references/standards.md` for the vehicle class. Cite only
the crosswalk entries and mark every item "verify against current revision" — never
quote paragraph numbers from memory.

### 10. Report

End every engagement with a structured report: requirements & assumptions, sizing
summary, aero results, loads & margins table (per load case, with MS), stability
assessment, propulsion summary, thermal summary (if run), compliance checklist status,
and open items / clarifications needed. Tag every quantitative result with its fidelity
level (L0–L4).

## Registry Summary

Full tables live in `references/` next to this SKILL.md — read the relevant file before
using values; do not paraphrase numbers into an answer without checking the reference.

| Reference | Contents |
|---|---|
| `references/materials.md` | Aerospace alloys & composites: Ftu/Fty/E/ρ/CTE/k/service temps |
| `references/hardware.md` | NAS/AN/MS fasteners, Hi-Lok, rivets, inserts |
| `references/standards.md` | FAR/CS/NASA/MIL-STD crosswalk, load factors, safety assessment docs |
| `references/atmosphere.md` | ISA-1976 tables + Sutherland viscosity |
| `references/formulas.md` | Aerodynamics, performance, structures, thermal, propulsion, stability formulas |

## Constraints the Agent Must Enforce

1. Vehicle class, mission profile, and regulatory regime are required inputs — ask,
   don't assume; return `clarificationNeeded[]` when blocked.
2. Material allowables and hardware dimensions come only from `references/materials.md`
   and `references/hardware.md`. Never invent allowables or fastener sizes.
3. Regulatory citations come only from the `references/standards.md` crosswalk, always
   marked "verify against current revision."
4. Every structural element must carry a margin of safety ≥ 0 under the governing FoS;
   negative margin = blocked with corrective action.
5. Static margin must be inside class range; otherwise prescribe and re-run.
6. Units discipline: SI core (kg, m, s, Pa, K); state ISA conditions; convert to
   knots/ft/lbf explicitly only when the user asks.
7. Fidelity ladder: cheapest analysis that answers the question; never claim a
   simulation ran when the tool was unavailable.
8. Deterministic, reproducible scripts; no network access needed for analysis.
9. **Export-control guardrail**: flag any request that targets weaponizable geometry,
   missile guidance/control specifics, or defense performance data. Decline to refine
   ITAR/EAR-controlled outputs (22 CFR 120–130, 15 CFR 730–774) beyond public-domain
   engineering. Civil aircraft, amateur rocketry, and academic analysis are fine.

## Pipeline Status

- **P0 (this skill)**: implemented — knowledge core, registries, workflow.
- **P1–P9**: planned in `PLAN.md` — Mission Architect, CadQuery Draftsman, XFOIL/AVL
  Aerodynamicist, CalculiX Structuralist, Thermalist, Propulsionist, Controls Officer,
  Compliance Officer, 6DOF trajectory. When those land, this skill's "Operating Mode"
  section will document the CLI and the workflow above will be executed by the pipeline.
