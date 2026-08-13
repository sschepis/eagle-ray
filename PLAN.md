# Eagle Ray — Drone Completion Plan

**Goal:** take the current parametric airframe + KENODYNE motor from "renders and exports
shells" to a **complete, printable, instrumented, flyable drone**: actuated intakes, real
power/avionics installation, sensors, virtual wind-tunnel validation, and a 6-DOF flight
sim — while honoring the platform conventions (spec-driven, registry-fed, golden-pinned,
diagnostics not vibes; see `CONVENTIONS.md` C1–C10).

This plan supersedes the aerospace-engineer skill pipeline plan that previously lived
here; that plan is summarized in the appendix and its P0 deliverable (the skill itself)
is live at `aerospace-engineer/SKILL.md`.

---

## 1. Where the build stands (2026-08-13)

| Domain | State | Where |
|---|---|---|
| Wing + plenums + LE slot intakes | parametric, renders, chambers walled floor-to-ceiling | `src/eagle-ray/build.js`, `geometry/floor.js` |
| Collector ducts | **straight-shot lofts** (plenum aft wall → ring sector, 2 gates), stale-edit guard, editable gates | `build.js`, `geometry/ducts.js` |
| Engine ring ports | 2N sectors/side, boss + throat + webs on the mount collar | `build.js`, `model.js` (`DUCT`) |
| Motor (KENODYNE) | full 1D flow model, print-validated solids, motor catalog | `src/kenodyne/*`, `registries/motors.json` |
| Aero | circulation-control solver (L0), port mixing, moments | `src/eagle-ray/aero.js` |
| Export | headless `ray export` → 13 STLs, manifold-audited airframe solids; STEP browser-only | `tools/ray.mjs`, `src/eagle-ray/solids.js` |
| Print gap | **wing skin / port flaps / duct lofts are visual-only open shells** | `components/manifest.json` notes |
| Controls | port open % + tail vane are *state only* — no actuators, no servos | — |
| Electronics | none placed (no battery, ESC, FC, camera, wiring) | — |
| Sim | 1-DOF bench sim (motor) only; no 6-DOF, no VLM, no energy budget | `src/kenodyne/sim.js`, ROADMAP Ph. 2–4 |
| Diagnostics debt | `buildBody`/`preview.js` warns are free text; `fitSternStack` string gate | ROADMAP open follow-ups |

**Rules for every phase** (unchanged from CONVENTIONS):

- Numbers don't drift: land green with `ray golden` + `npm run smoke` + `npm run cad` + a browser pass.
- New parts are C4 components (`ray scaffold <name>` → `spec.json / geometry.js / forces.js / check.js / notes.md`), registered in `components/manifest.json`.
- Dimensions of purchased parts come from registries, never hardcoded (C2).
- Every check emits a margin against an allowable, tagged with fidelity L0–L4 (C5/C8).

```mermaid
flowchart LR
    D0[D0 Baseline] --> D1[D1 Printable airframe]
    D1 --> D2[D2 Intake actuation]
    D1 --> D3[D3 Power & mass]
    D3 --> D4[D4 Avionics & sensors]
    D3 --> D5[D5 Virtual wind tunnel]
    D2 --> D5
    D5 --> D6[D6 6-DOF sim & autopilot]
    D4 --> D6
    D6 --> D7[D7 Assembly & field kit]
```

---

## 2. Phase D0 — Baseline & regression safety (S)

Lock in the duct rework and clear the known diagnostics debt so later phases can't
silently regress anything.

- [ ] **D0.1** Re-pin goldens after the straight-shot duct rework (`ray golden --update`),
      with a review of the diff (only duct-run values should move).
- [ ] **D0.2** Add a **duct-health golden**: per duct — gate count, run length, min ring
      area, min barrel clearance (`rr` vs `ENG.r`), port area. Catches routing regressions
      like the pre-straight-shot kinks automatically.
- [ ] **D0.3** Mirror `buildBody`/`preview.js` free-text `warn[]` pushes into structured
      diagnostics (`{code, severity, path, value, hint}`); migrate `fitSternStack` off the
      string gate (ROADMAP follow-up).
- [ ] **D0.4** Add a headless render-smoke (the playwright harness used during the duct
      work) to CI: page loads, zero console errors, `__MANTA.BOUNDS` sane.

**Done when:** `ray golden` is green on the new routing, and a deliberate 5 mm duct
mis-route fails D0.2.

---

## 3. Phase D1 — Printable airframe solids (L) — *gates everything physical*

Close the visual-only shells so the **whole** drone exports, then make it buildable.

- [x] **D1.1** Convert the **wing skin** to a closed solid — DONE: `wing-skins` hollow
      shells (1.6 mm walls), slot bands cut THROUGH with rim-sealed openings, manifold-
      audited (genus 5 = the four slot holes per wing).
- [x] **D1.2** Convert **collector ducts + vestibules** to solids — DONE: `duct-runs`
      (straight-shot tube walls, gate-rect bore, genus-1) and `mouth-walls` (eased side
      walls + fore wall per intake).
- [~] **D1.2b** **Full-width chamber mouths** — SKIPPED (decision 2026-08-13): the plenum
      is a CAVITY, not a vessel that must drain through a matched mouth. Air enters at
      the front intake slots and the cavity distributes it; the run's gate-slice exit is
      fine. (An attempt also showed a single 2-gate loft cannot taper 4:1 while rolling
      onto the sector — it sweeps through itself.) L0 exits at the farside corner.
- [~] **D1.2c** **Chamber face through-cuts** — SKIPPED with D1.2b, same reasoning: the
      chamber is bounded by the printed skin, floor plate and wall ribs; the plenum BOX
      solid represents the air volume, not a printed vessel needing holes. Follow-up
      moved to D1.9: decide the plenum-boxes part's role in the print kit (cavity
      reference vs dropped in favour of walls only).
- [ ] **D1.2d** **Intake scoop shaping** (observed, deliberate now): from below, the
      eight converging runs already form a de-facto annular scoop around the intake
      mouth — the V-gaps between them read as a fixed inlet cascade. Slightly reposition
      the runs' engine-end entries (sector landing z/azimuth on the collar) so the
      converging outer surfaces deliberately cowl the bore: entries nudged so the gaps
      guide free-stream air INTO the mouth instead of past it. Free ram recovery in
      forward flight at zero added mass. Shape here; quantify the recovery in D5.2/D5.3
      (duct-loss + mass-flow audit) so the claim gets a number.
- [ ] **D1.3** Convert **port flaps** to printable parts (they are separate moving parts —
      export per-station flap bodies with hinge bores).
- [ ] **D1.4** **Print segmentation**: split the 500 mm span for the 256³ bed
      (`printers.json`) — root/mid/tip sections per side with dovetail or spar-socket
      joints, alignment pins from `hardware.json`; segmentation planes must not cross a
      duct throat.
- [ ] **D1.5** **Spar & rib sizing** (L0/L2): wing bending + torsion with the duct/plenum
      cutouts; margins of safety vs `materials.json` allowables as structured diagnostics
      (`STRUCT.WING_SPAR_MS ≥ 0`).
- [ ] **D1.6** **Access hatches**: parametric hatch component (opening, lip, screw bosses
      or magnet pockets) reused by D3/D4 bays.
- [ ] **D1.7** **Landing provision**: belly skids protecting intake mouth + tail vane;
      ground-line clearance check at touchdown attitude.
- [ ] **D1.8** STEP export headless (currently browser-only) so machined/lasered spars
      can be sourced.

**Done when:** `ray export spec.json --stl` emits the complete drone (skin, flaps, ducts
included), every part passes manifold + printability gates, all parts fit the bed, and
assembly of segments is modeled (joints interlock in CAD).

---

## 4. Phase D2 — Intake control mechanism (M/L)

Turn port open % from a slider into hardware.

- [ ] **D2.1** Extend `registries/hardware.json` with an **actuator registry**: micro
      servos (1.7 g / 3.7 g / 5 g classes — body dims, horn travel, torque, mass), torque
      rods, hinge pins.
- [ ] **D2.2** Decide + model the flap drive per surface: baseline = **one micro servo per
      station** driving the flap via a short horn inside the plenum; alternative = one
      servo + spanwise torque rod per surface. Selection recorded in `notes.md` with the
      torque margin math (hinge moment from plenum ΔP × flap area vs servo torque, MS ≥ 0.5).
- [ ] **D2.3** New C4 component `servo-bay`: pocket, screw bosses, wire channel to the
      root, hatch (reuses D1.6). Placed per station without cutting the spar (D1.5 check
      re-runs with the pocket boolean).
- [ ] **D2.4** **Flap kinematics sweep**: animate 0–100 % through the slot recess across
      parameter extremes (`leFull` 0/100, `tc` min/max); no intersection with skin, floor,
      or duct mouth — automated check, not eyeballs.
- [ ] **D2.5** **Tail-vane actuation**: 2-DOF driver for the ball-and-socket vane (two
      micro servos + pushrods or gimbal cage) with exhaust clearance; deflection/azimuth
      limits wired to the existing `tailDef/tailAz` params.
- [ ] **D2.6** *(optional, decide after D5.4)* Collar sector shutters for engine-side trim.

**Done when:** every moving surface has a modeled actuator with a positive torque margin,
servo bays print, and the kinematic sweep passes at parameter extremes.

---

## 5. Phase D3 — Power & mass integration (M)

- [ ] **D3.1** Finish the **one-device merge** (deferred ROADMAP Phase 1 UI work): the
      belly pod is the *selected* KENODYNE motor build, not a placeholder barrel; motor
      swap via `motors.json` re-fits the pod, collar, and nacelle.
- [ ] **D3.2** Extend registries with **battery packs** (1S–4S: cell dims, mass, C-rating,
      connector) and **ESC modules** (dims, mass, current, BEC).
- [ ] **D3.3** New component `battery-bay`: tray sized from the registry pack, strap
      slots, connector cutout, hatch; **position solved from the CG target** (`cgBelow`,
      `balance`) rather than fixed.
- [ ] **D3.4** New component `esc-bay` near the pod with a cooling tap: small bleed from
      one collector duct across the ESC fins (area accounted in D5.2's loss model).
- [ ] **D3.5** **Mass & CG rollup**: replace the single `massG` slider with a component
      mass table (printed parts from solid volume × material density; purchased parts from
      registries; wiring allowance). Emits `mass`, `cg`, full inertia tensor for D6.
- [ ] **D3.6** CG diagnostic: `MASS.CG_ENVELOPE` — CG within the trim envelope found in
      D5.5, else `block`.

**Done when:** picking a motor + battery from registries produces a drone whose computed
CG lands in the envelope, with a mass budget table in the export README.

---

## 6. Phase D4 — Avionics & sensors (M)

- [ ] **D4.1** `fc-bay` component: flight controller + RX shelf on the floor plate,
      TPU-damped posts, ≥ 40 mm from the impeller; harness channel through the floor.
- [ ] **D4.2** `camera-mount` component: nose chin mount ahead of/below the intake mouth
      (clean air, zero duct blockage), parametric tilt 0–30°, printed lens shroud; camera
      module dims from a new `sensors` registry section.
- [ ] **D4.3** **Airspeed sensing**: pitot-static or MEMS differential in an unused LE
      slot bay; tube routing to the FC bay.
- [ ] **D4.4** **Plenum pressure taps** — one barb per chamber (the control scheme runs on
      plenum ΔP; `aero.js` already models it — instrument it). Tap bosses printed into the
      chamber walls.
- [ ] **D4.5** GPS/compass puck on the upper skin clear of motor magnets (field-distance
      rule from the motor registry); VTX/RSSI antennas in the wingtips with channels.
- [ ] **D4.6** Wiring model: harness paths as polyline components with mass contribution
      to D3.5 and a keep-out check against flaps/ducts.

**Done when:** all electronics have placed, printable mounts; harness routes exist; the
mass/CG rollup includes every item; no sensor intrudes into an air path.

---

## 7. Phase D5 — Virtual wind tunnel (L)

Validation ladder per the aerospace-engineer skill: cheapest fidelity that answers.

- [ ] **D5.1** `solvers/wing.js` — **vortex-lattice** (L1) over the actual planform +
      washout/gull; cross-check ΔCL-per-port against the L0 circulation solver (ship both,
      L0 stays the fast path — ROADMAP decision).
- [ ] **D5.2** **Duct loss model** (L0): per-duct ΔP from length, area schedule, and bend
      angle using `ductBounds` output (the straight shots make this nearly analytic);
      feeds intake share + ESC cooling bleed.
- [ ] **D5.3** **Intake mass-flow audit**: 8 wing ports + main bore vs impeller demand
      across the envelope (hover → 25 m/s); diagnostic flags starved/choked sectors.
- [ ] **D5.4** **Wind-tunnel sweep runner**: `ray simulate --sweep` producing α/β polars,
      port-pattern matrix (roll/pitch/lift/spoiler modes), control-authority derivatives;
      results golden-pinned and plotted in the Simulate tab (uPlot).
- [ ] **D5.5** **Static margin gate** (C8): neutral point from VLM, enforce 5–15 % MAC
      as a `block` diagnostic; emits the CG trim envelope consumed by D3.6.
- [ ] **D5.6** Stretch: export STL → external CFD deck (SU2/OpenFOAM via the skill's
      Docker path) for one cruise point as an L4 spot-check. Explicitly optional.

**Done when:** polars, per-duct flows, and static margin come from solvers (not sliders),
disagree with the L0 model by a quantified amount, and gate the spec via diagnostics.

---

## 8. Phase D6 — 6-DOF sim, energy, autopilot (L) — ROADMAP Phases 2–4, drone-scoped

- [ ] **D6.1** `dynamics/`: 12-state rigid body + quaternion, fixed-step RK4, forces from
      VLM + duct model + motor thrust + gravity + seeded gusts; uses D3.5 mass/inertia.
- [ ] **D6.2** `solvers/energy.js`: power in/out, battery SoC (registry pack), stern
      regeneration; endurance + hover time numbers on the HUD.
- [ ] **D6.3** Actuator models: servo rate/travel limits from the hardware registry on
      flaps + vane; motor spool dynamics from KENODYNE.
- [ ] **D6.4** Cascaded PID autopilot + **port mixer** (roll/pitch/lift → 8 flaps + vane),
      including the low-speed hand-off where ports lose authority and the vane takes over.
- [ ] **D6.5** Fly mode: hand-fly via keyboard/gamepad in the existing cockpit HUD,
      record/replay, telemetry export; one scripted mission (spool → hover → transition →
      cruise → land) runs green.

**Done when:** the scripted mission completes in sim with endurance reported, and the
port mixer demonstrates roll/pitch/lift authority matching D5.4 derivatives.

---

## 9. Phase D7 — Assembly & field kit (S/M)

- [ ] **D7.1** Assembly documentation generated into the export README: part list, print
      settings per part (material, orientation, walls), fastener/insert BOM from
      `hardware.json`, harness diagram.
- [ ] **D7.2** Bench checklist: servo travel calibration table, plenum tap leak test,
      CG verification jig (printed), control-direction checks.
- [ ] **D7.3** Final export kit: one `ray export --kit` producing STLs + STEP + BOM +
      README + spec JSON snapshot (the spec *is* the design, C1).
- [ ] **D7.4** Maiden-flight card: envelope limits from D5/D6 (min airspeed for port
      authority, CG range, max gust), go/no-go gates.

**Done when:** a person with a printer and the kit folder can build, rig, and preflight
the drone without reading the source.

---

## 10. Sequencing & effort

| Phase | Effort | Depends on | Unblocks |
|---|---|---|---|
| D0 Baseline | S | — | everything (safety net) |
| D1 Printable airframe | L | D0 | D2, D3, D7 |
| D2 Intake actuation | M/L | D1 | D5 (authority), D6 |
| D3 Power & mass | M | D1 | D4, D5.5/D3.6 loop, D6 |
| D4 Avionics & sensors | M | D3 | D6, D7 |
| D5 Virtual wind tunnel | L | D2, D3 | D6 |
| D6 6-DOF & autopilot | L | D4, D5 | D7 |
| D7 Assembly & field kit | S/M | all | ship |

S ≈ days, M ≈ a week, L ≈ multi-week. D2 and D3 can run in parallel after D1.

## 11. Risks & mitigations

| Risk | Mitigation |
|---|---|
| Closing the wing skin breaks the proven visual pipeline | Solids added alongside meshes; viewport keeps meshes until solid parity is golden-verified (CONVENTIONS step-4 pattern) |
| Servo/flap mechanism doesn't fit thin outboard sections | D2.4 kinematic sweep at parameter extremes is a hard gate; fall back to torque-rod drive (one servo at the thick root) |
| Mass growth kills T/W (suction craft wants to be small — philosophy.md §6) | D3.5 rollup + D5.3 audit re-run on every registry pick; optimizer objective already includes T/W |
| VLM disagrees badly with the tuned L0 model | Ship both; L0 remains default until VLM validated (ROADMAP decision); disagreement quantified, not hidden |
| Straight ducts + new bays create print islands | `validateParts` island/overhang gates extended to airframe parts in D1 |
| Scope creep into full CFD / flight firmware | D5.6 optional; firmware explicitly out of scope (sim-side autopilot only) |

---

## Appendix — aerospace-engineer skill pipeline (superseded plan)

The previous PLAN.md defined the aerospace-engineer AI skill: **P0 (knowledge core,
registries, skill + agent + `/aero-design` command) is implemented** and live at
`aerospace-engineer/SKILL.md`. Phases P1–P9 (Mission Architect → CadQuery Draftsman →
XFOIL/AVL Aerodynamicist → CalculiX Structuralist → Thermalist → Propulsionist →
Controls → Compliance → 6DOF trajectory CLI) remain unbuilt; the skill operates in
consulting/analysis mode. Those phases are deliberately deferred — this drone plan
consumes the skill's *knowledge* (fidelity ladder, margins, registries) via D1.5, D5,
and D6 without building the autonomous pipeline.
