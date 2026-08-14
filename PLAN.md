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
- [x] **D0.2** **Duct-health golden + live gate** — DONE: `ductRunHealth` (solids.js)
      measures each collector from the same gate derivation the printed tubes use — run
      length, min bore area, tightest outer-wall-to-barrel clearance over the mid-run
      (mates excluded, they overlap by design). Pinned in the eagle-ray golden (a re-route
      shows up as a numeric diff), gated in the export (`DUCT.RUN_BARREL` warn < 0.25 mm /
      block < 0, `DUCT.RUN_AREA` warn < 50 % of port / block < 25 %), calibrated so the
      accepted default (0.42 mm, L0) is silent and the motorPos-forward regime that
      visibly mangled the runs fires (0.2 mm warn at motorPos 60). Remaining sliver:
      surface the same check in the live app's Diags panel (with D0.4's UI pass).
- [x] **D0.3** **Structured motor diagnostics** — DONE: `computeLayout` already emitted
      `L.diags` (MOTOR.* codes; the stern-fit strings were already `block` upstream). The
      remaining free-text sites are now mirrored: `buildBody`'s four warns
      (`MOTOR.CAP_REGISTER`, `MOTOR.CARTRIDGE_RIM`, `MOTOR.DISC_PATTERN`,
      `MOTOR.STERN_FLIGHT_THIN`) and preview.js's joint audit (`MOTOR.JOINT_FAIL`,
      block). `fitSternStack` and the optimizer now gate on structured warn-or-worse
      counts instead of `L.warn.length` string matching. Warn STRINGS are untouched, so
      the UI messages and the golden pins are unchanged — verified in lockstep
      (2 strings = 2 non-info diags at default).
- [x] **D0.4** **Headless render-smoke** — DONE: `npm run render-smoke`
      (`tools/render-smoke.mjs`, playwright-core now a devDependency): boots its own vite
      on a free port (or `--url` for a running one), loads the app, asserts zero
      console/page errors and four sane collectors (length/min-area/port-area bounds from
      `__MANTA.BOUNDS`), writes `out/render-smoke.png` as the visual artifact. Everything
      this session's duct failures had in common — stale-edit wads, scrambled lofts,
      slider-mangled runs — trips it. Remaining sliver: surface `ductHealthCheck` in the
      live Diags panel.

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
- [x] **D1.4** **Print segmentation** — DONE (strategy set 2026-08-13): at the 500 mm
      target span every part fits the 256³ bed once the craft splits in HALF at the root
      (worst solid 192×50×220), so no spanwise joints are needed. Each wing half then
      splits again ALONG THE FLOOR — the camber parting plane, following the LE and TE —
      into upper and lower half-shells (`wingSkinShell`, 4 solids), so every shell prints
      cavity-open with no internal supports and the floor plate installs between the
      halves at assembly. The inboard slot meets the root cut as an edge NOTCH (rib
      stands down, no rim) — an interior hole everywhere else. Remaining: alignment/bond
      features on the parting faces (pins or lap steps) once D2 hardware lands, and a
      bed-fit diagnostic in the export so larger spans get caught (`BED.FIT`).
- [x] **D1.5** **Wing structure margins** (L0) — DONE first increment:
      `src/eagle-ray/structure.js` `wingStructureCheck` — elliptic limit loads (n=4,
      FoS=1.25 uncrewed) on the exposed half-span, thin-walled section integrated from
      the ACTUAL printed shells (slot cutouts excluded), `STRUCT.WING_SKIN_MS`
      block/info diagnostic vs `materials.json` allowables, wired into the export
      summary. Verified monotone vs mass (66 g → MS 2195; blocks at ~200 kg). The D3
      mass rollup feeds the same spec mass. Remaining: torsion margin once D5 supplies
      aero moments (`STRUCT.WING_TORSION_PENDING` emitted meanwhile), and discrete
      spar/rib sizing only if a heavier spec ever drives the skin MS toward 0.
- [ ] **D1.6** **Access hatches**: parametric hatch component (opening, lip, screw bosses
      or magnet pockets) reused by D3/D4 bays.
- [x] **D1.7** **Landing provision** — DONE (sled, final design 2026-08-13): ONE piece,
      not mirrored — two arms hinged at the BODY POD's nose on either side of the
      fuselage (right where the intake meets the wing, AXLE_18 swivels through pod
      clevises), swooping under the craft on a flat contact line and CONNECTING INTO ONE
      LOOP at the back. Bistable: folded back it is the landing skid and the loop is the
      arrestor catch; folded forward the same loop is the catapult hook. The spring
      (SPRING_SLED stock) biases the landing pose; the launch lock releases by servo or
      altitude reflex — mechanism hardware lands with D2.5. This also added the
      **central body pod** (`body-pod`): the explicit teardrop the centre was missing —
      revolved 2 mm shell from just aft of the root LE to the nacelle face, the central
      compartment for D3/D4, and the sled's hinge structure.
- [~] **D1.8** **STEP export** — DEFERRED (2026-08-13): the existing "STEP" channel is a
      browser box-demo, not a mesh→B-rep pipeline, and D1.5 showed the skins carry flight
      loads with MS in the thousands — no machined spars exist, so STEP has no consumer.
      Re-open only when a machined/lasered part is actually specified.

**Done when:** `ray export spec.json --stl` emits the complete drone (skin, flaps, ducts
included), every part passes manifold + printability gates, all parts fit the bed, and
assembly of segments is modeled (joints interlock in CAD).

**Phase D1 status: DONE for the printable airframe** — 13 parts, all manifold-audited
every export: 4 camber-split wing shells (slot + tip-wheel cuts), nacelle (clamped top,
wheel slots), motor-pod, collar, tail-vane, floor plates (cavity-fit), plenum boxes +
wall ribs, 8 duct-run tube walls, 24 mouth walls, 8 port flaps (closed), 2 elevons with
shell bays, 4 wheels + fork cheeks, tail keel. `GOLDEN PASS` + smoke + render-smoke +
structure/duct-health gates all green. Left to D2 (hardware): parting-face alignment
features, flap/elevon hinge bores, gear axle pins + well cartridges; to D3/D4: hatches
(D1.6) once the bays exist.

---

## 4. Phase D2 — Intake control mechanism (M/L)

Turn port open % from a slider into hardware.

- [x] **D2.1** **Actuator registry** — DONE: `registries/hardware.json` now carries
      `actuators` (HK-5330 1.7 g, ES9051 2.5 g, ES9251 3.7 g, D05010 5 g — dims, torque,
      travel, spline, mount spacing) and `stock` (hinge pins PIN_10/PIN_12, wheel axle
      AXLE_18, pushrod ROD_06, horn plate HORN_08), emitted via `ray registries --emit`
      and exposed through `actuator()`/`stock()` accessors.
- [x] **D2.2** **Flap drive selection** — DECIDED (numbers, 2026-08-13): **one servo per
      station, HK-5330 1.7 g**, driven by a short horn inside the plenum. Hinge moment at
      the design point (878 Pa plenum ΔP × 720 mm² outboard flap × mid-chord arm) = 2.4
      N·mm; the 1.7 g servo's 16.7 N·mm gives **MS 3.6 at FoS 1.5** — the torque-rod
      alternative buys nothing. Tail-vane pair candidate: ES9251 3.7 g.
- [x] **D2.2 hinge hardware** — DONE: moving + fixed knuckle halves for both control
      surfaces, all bores registry-driven (`stock('PIN_12')` flaps, `stock('PIN_10')`
      elevons). Port flaps carry 3 knuckles on the aft lip (the skin-level hinge line);
      the shells carry mating clevises (stem from the recess floor up + knuckle, 2 per
      slot) and the elevon fore-rim fixed knuckles; elevons carry 3 fore knuckles on the
      shared hinge line (elevon fore face re-based to the shell's actual rim row so the
      pin lines up). All 13 parts still manifold NoError with the hardware fused in
      (wing-skins 52 solids, port-flaps 32, elevons 8). Remaining: the horn/pushrod
      linkage and the servo-bay component (D2.3).
- [x] **D2.3** **Servo bays** — DONE first increment: 8 trays (`servo-bays` part),
      registry-dimensioned from SV_HK5330 (pocket = the servo's own dims, lug bosses at
      its mount spacing, arm drawn reaching forward). Layout decision: the 12 mm chamber
      can't stand the 17.5 mm servo, so it lies FLAT on the floor plate, shaft up — one
      servo PER FLAP (8 total, 13.6 g), which also matches the aero model's independent
      top/bottom port states. Lower trays are the upper ones mirrored about the camber.
      Flap horns land on the port-flaps part (0.8 mm plate, 2.5 mm into the recess, near
      the forward lip). Pushrod = ROD_06 stock; linkage kinematics swept in D2.4.
- [x] **D2.4** **Flap kinematics sweep** 0–100% at parameter extremes — PASS 2 DONE
      (2026-08-13): PASS 1's direct pushrod failed its own sweep (the horn hole at the
      LE and the arm at 30 % chord sit ~49 mm apart fore-aft, so the ~0.9 mm horn dip
      reached the arm through a 10° pushrod — 2.1° of arm for full flap travel). PASS 2
      inserts the printed **floor bellcrank** (`BELLCRANK`, solids.js): 3 mm output arm
      takes the horn dip through a near-vertical pushrod, 7 mm input arm presents it to
      the servo as a fore-aft stroke, arm installed 60° off its pushrod line at closed.
      The sweep (kinematics.js, same `bellcrankLayout` statement the print reads) clears
      every parameter extreme with 27–45° of arm, ±15–30° deflection, zero binds — 0
      findings in the export gate. En route: flapHornPoint fixed to hang the plate from
      the flap skin AT THE HOLE'S chord station, not the hinge station.
- [x] **D2.5** **Tail-vane actuation** — DONE: two ES9051 submicros on a shelf under
      the jet radius; azimuth through a 4 mm capstan drum on the vane hub (ratio 1.5,
      authority ±122° — the slider now tops out at 240°), tilt through a 10 mm lever
      pushrod (authority 36° over the 0–30° range). `vaneActuationCheck` gates travel
      and hinge torque at max efflux (margin ×2 at defaults) and the mechanism prints
      into the tail-vane part.
- [ ] **D2.6** *(optional, decide after D5.4)* Collar sector shutters for engine-side trim.
- [x] **D2.7** **Elevons** — DONE: one per wing on the TE band (hinge ~80 % chord),
      PIN_10 knuckle pairs on the shared hinge line, HORN_08 pushrod horns, one HK-5330
      per surface in a bay-bridging tray (elevon-servos part). `elevonActuationCheck`
      gates the ±25° range, arm travel and hinge torque (margin ×2.9 at defaults).
      `elevonDef` is a live slider and the viewport draws the very print solids,
      deflected about the hinge line; the print builds neutral. Port-primary control
      with elevons as trim/backup; split-elevon drag yaw and roll mixing land with the
      D6 mixer.

**Done when:** every moving surface has a modeled actuator with a positive torque margin,
servo bays print, and the kinematic sweep passes at parameter extremes.

---

## 5. Phase D3 — Power & mass integration (M)

- [x] **D3-pre: central pod, shape controls** — DONE: the `body-pod` teardrop is now a
      spec-driven part (`podDrop`/`podR`/`podWall` in the schema, model defaults, and
      live sliders under a "Central pod" group; the viewport draws it in a distinct
      opaque orange so it reads through the ghost wing). The sled's nose hinge and
      forward spine FOLLOW the pod belly, so reshaping the pod re-rigs the sled
      automatically. This is the central compartment D3/D4 fill: battery/ESC/avionics
      bays next. FUSELAGE SHAPING SET (2026-08-13): the meridian is now fully parametric —
      `podMidT` (max-section station, 0.2–0.6), `podNoseF` (nose fullness, 0.5–1.5),
      `podTailR` (tail-end fineness, 0.5–1.0) and `podKeel` (ventral keel blade, 0–8 mm,
      printed as a 2 mm fin running the whole hull across the nose-cap joint) — all
      scaling with podR, so every slider stays honest at any radius.

- [x] **D3.1** **One-device merge** — DONE: the barrel derives from the shared
      device's selected motor (`ENG.r = motorD/2 + 3`, A2212 default — the 58 mm
      placeholder is gone; toy motors < 14 mm can are ignored). The pod, collar,
      nacelle and sled re-fit off ENG.r, so a motor swap re-rigs the craft; the live
      app syncs the device motor on load.
- [x] **D3.2** **Battery + ESC registries** — DONE: 4 packs (2S 450 – 4S 650) and
      3 BLHeli ESCs in `hardware.json` with `battery()`/`esc()` accessors, re-emitted.
- [x] **D3.3** **battery-bay** — DONE: tray + rails + strap walls inside the pod,
      registry-dimensioned; its z is SOLVED from the CG target by the rollup and the
      export rebuilds the part at the solved position (the printed part IS the solve).
- [x] **D3.4** **esc-bay** — DONE: floor-plate tray at 42 % chord with a bleed tap
      stub off the U0 collector run (D5.2 accounts the bleed in the loss model).
- [x] **D3.5** **Mass & CG rollup** — DONE: printed mass from the WHOLE-CRAFT UNION
      volume (manifold-3d `compose`, exact centroid) + purchased parts from the
      registries (motor by can diameter, pack, ESC, 10 HK-5330 + 2 ES9051) + wiring
      allowance. The live app shows a parametric L0 rollup (mass, solved CG, battery
      z) on every render; the export carries the exact budget table.
- [x] **D3.6** **CG gate** — DONE: `MASS.CG_ENVELOPE` blocks when the battery solve
      hits the pod wall. The default cgBelow (115 mm) sits mid-reachable-band — the
      rollup also exposed that this craft is genuinely tail-heavy vs a ~25 % MAC
      neutral point, which is exactly the finding D5.5's static-margin envelope will
      gate on next.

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

- [x] **D5.1** **vortex-lattice** (L1) — HARNESS DONE, WAKE REVISION QUEUED: `src/eagle-ray/vlm.js`
      builds the two-sided horseshoe lattice over the real planform (gull, sweep, root cut),
      mirror-exact to machine precision (bound pseudovector + leg-circulation mirroring), with
      a Tikhonov-regularized solve. The honest finding: the horseshoe discretization's interior
      wake legs cancel to the loading's second difference, so the discrete wake degenerates to
      the tip vortices and the smooth solution collapses as the mesh refines — the classical
      cure is the vortex-RING panel method (closed rings, wake off the TE row only), queued.
      Until then D5.5 uses the classical tailless-wing neutral point (25 % MAC).
- [x] **D5.2** **Duct loss model** — DONE: `ductLossCheck` — per-run ΔP = (f·L/Dh + K_in +
      K_out)·½ρv² off the runs' own gate rectangles (f = 0.02, printed walls), warns when a
      run eats > 20 % of the core depression budget; ESC tap bleed inside the U0 area.
- [x] **D5.3** **Intake mass-flow audit** — DONE: `intakeAudit` — 8 port slots + the rotor
      disc vs the operating-point demand at a 45 m/s port speed limit; `AERO.INTAKE_STARVED`
      (per-sector) and `AERO.INTAKE_CHOKED` (total) as block diagnostics.
- [x] **D5.4** **Sweep runner** — DONE: `ray simulate --sweep` runs the port-pattern
      authority matrix (pitchUp/pitchDown/rollRight/lift/spoiler × 0–60 m/s) through the L0
      circulation solver, writes `authority-sweep.json`, and is golden-pinned. (The uPlot
      Simulate tab stays a D6 item — the in-browser sim will own the cockpit plots.)
- [x] **D5.5** **Static margin gate** — DONE, and the design loop it drove is CLOSED:
      `AERO.STATIC_MARGIN` blocks < 0 %, warns < 5 % or > 15 %, passes 5–15 %.
      The gate uses the swept-wing aerodynamic centre measured from the MAC's OWN
      leading edge plus the tail-vane stability increment (the first cut measured
      from the nose and ignored the sweep — a 50 mm reference error). The default
      spec now passes at **SM 5.2 %** (CG 96 mm, NP 104 mm). The loop that got
      there: shell + plenum walls 1.6 → 1.2/1.0 mm (D1.5 margins were MS ≈ 2000),
      the motor upsized through the catalog to the E5550 (55 mm can, 61 mm shroud),
      the engine moved FORWARD to motorPos −25 (the belly-pod intent from day one),
      the L0's rotor radius corrected 0.54 → 0.85 of the shroud (it had modeled a
      toy rotor), dp default 3000 Pa, massG default reconciled with the rollup
      scale (1550 g), and the pod meridian clamped so a forward engine can never
      invert it. Remaining from the loop (documented, not gating): the U0 run
      grazes the bigger barrel (−0.9 mm, warn), the mission autopilot gains need
      retuning for the new tail arm, and the vane grab factor needs the same
      engine-relative treatment as the rotor radius.
- [ ] **D5.6** *(explicitly optional)* STL → SU2/OpenFOAM deck for one L4 spot-check.

**Done when:** polars, per-duct flows, and static margin come from solvers (not sliders),
disagree with the L0 model by a quantified amount, and gate the spec via diagnostics.

---

## 8. Phase D6 — 6-DOF sim, energy, autopilot (L) — ROADMAP Phases 2–4, drone-scoped

- [x] **D6.1** `dynamics/` — DONE: `src/eagle-ray/dynamics.js` — 12-state rigid body
      (position, Hamilton quaternion, velocity, angular velocity), fixed-step RK4 with
      Euler-equation body rates; `simForces` assembles the L0 circulation model (ports,
      tail vane, duct thrust, drag) + gravity in the body frame + seeded gusts; mass and
      inertia from the same statements the L0 uses.
- [x] **D6.2** `energy` — DONE: `energyModel` — impeller power ½·ṁ·vEx², servo/BEC
      housekeeping, battery current at the registry pack's voltage, endurance minutes,
      stern-regeneration term.
- [x] **D6.3** **Actuator models** — DONE (L0): travel limits enforced by the D2 gates
      (the mixer clamps to the pattern matrix), the vane hand-off ramps authority with q²;
      motor spool dynamics ride the speed PID's dp rate limit (4000 Pa/s cap).
- [x] **D6.4** **Autopilot + port mixer** — DONE: `src/eagle-ray/autopilot.js` — cascaded
      PID (altitude → pitch → vane/ports; speed → dp) + `portMixer` allocating the three
      demands onto the 8 flaps per the D5.4 patterns (tops for pitch-up/lift, bottoms for
      down, starboard-tops/port-bottoms for roll, outboard stations for roll arm) +
      `vaneHandoff` (ports fade below 12 m/s, the vane takes the trim).
- [x] **D6.5** **Scripted mission** — RUNNER DONE, GREEN GATED ON THE D5.5 LOOP:
      `ray simulate --mission` flies spool → hover → transition → cruise → land through
      the 6-DOF + autopilot and reports honestly — the current default fails its own
      mission (T/W ≈ 0.06 and SM −47 %: the mission diverges in pitch exactly as the
      D5.5 gate predicts). Telemetry exports; keyboard/gamepad fly mode stays a UI task.
      Green requires the flyable-config redesign the D5 gates demanded first.

**Done when:** the scripted mission completes in sim with endurance reported, and the
port mixer demonstrates roll/pitch/lift authority matching D5.4 derivatives.

---

## 9. Phase D7 — Assembly & field kit (S/M)

- [x] **D7.1** **Assembly documentation** — DONE: `src/core/kit.js` writes README.md into
      the export: part table (solids, volume, mass), print settings per part family,
      fastener/stock BOM from `hardware.json`, harness summary from the wiring check.
- [x] **D7.2** **Bench checklist** — DONE: servo sweep table from the kinematics gates,
      plenum leak test at the spec dp on the D4.4 tap barbs, CG verification against the
      rollup target, control-direction checks.
- [x] **D7.3** **Export kit** — DONE: `ray export --kit` produces the STLs + BOM.csv +
      README + bench checklist + flight card + summary.json (spec snapshot; STEP is
      mesh-infeasible at this fidelity and stays a stretch).
- [x] **D7.4** **Maiden-flight card** — DONE: static-margin GO/NO-GO, T/W note, intake
      GO/NO-GO, cruise/hand-off/gust envelope from D5/D6, endurance from the energy
      model. The card currently reads NO-GO for the tail-heavy default — correctly.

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
