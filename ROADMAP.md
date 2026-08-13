# Eagle Ray — Design / Simulation / Optimization Platform

**Goal:** turn the current pair of parametric editors (Eagle Ray airframe + KENODYNE motor)
into a single platform where a device can be *designed*, *simulated*, *optimized*, and
*flown* in its own flight simulator — all client-side, with the existing geometry/print
pipeline preserved.

---

## 1. Current state (what we start from)

| Domain | What exists | Where |
|---|---|---|
| Parametric geometry | KENODYNE `buildBody` (CSG solids, ~1049 lines) + Eagle Ray `build3D` (Three.js meshes) | `src/kenodyne/body.js`, `src/eagle-ray/build.js` |
| Common geometry libs | Solid primitives, BSP boolean union, STL export | `src/lib/{solid,csg,stl}.js` |
| Print validation | `validateParts` (CSG union, shells, empty layers, islands) | `src/kenodyne/validate.js` |
| Motor physics | 1D internal-flow model `computeLayout` (Q, pressures, suction, thrust, stern regen) | `src/kenodyne/layout.js` |
| Airframe aero | Circulation-control `solve` (port suction/blowing → ΔCL, moments) | `src/eagle-ray/aero.js` |
| Bench sim | 1-DOF vertical flight + regeneration, `SIM` | `src/kenodyne/sim.js` |
| Optimizer | Random-restart thrust/weight search `runOpt` | `src/kenodyne/ui.js` |
| Catalogs | Real motor/part catalog + stern-can matcher | `src/kenodyne/catalog.js` |
| Persistence | `localStorage` per-app (`PSTORE`, `manta.settings.v5`) | `params.js`, `main.js` |

**Key gaps:** airframe and motor are *two separate apps*; the sim is vertical-only (no
attitude/translation); the optimizer is single-objective random search; there is no flight
controller, environment, energy budget, run history, or a unified device model.

---

## 2. Target architecture

```mermaid
flowchart TB
    subgraph UI["UI shell (single app)"]
        D["Design mode<br/>parametric editors + 3D + export"]
        S["Simulate mode<br/>run sweeps + 6DOF + plots"]
        O["Optimize mode<br/>objectives + Pareto + apply"]
        F["Fly mode<br/>cockpit + HUD + autopilot"]
    end
    STORE["Reactive store + IndexedDB<br/>(device, runs, jobs, telemetry)"]
    subgraph CORE["Compute core"]
        DEV["Device model<br/>computeDevice(P) -> {layout, aero, mass, cg, opPoint, parts}"]
        SOL["Solvers<br/>1D duct · VLM wing · energy"]
        DYN["6-DOF flight dynamics<br/>RK4 integrator + actuators + controller"]
        OPT["Optimizer<br/>NSGA-II / CMA-ES · constraints · surrogate"]
    end
    subgraph WORKERS["Web Workers"]
        W1["geometry + CSG + validate"]
        W2["aero + sim batches"]
        W3["optimizer evals"]
    end
    UI --> STORE
    UI <--> CORE
    CORE <--> WORKERS
```

### Proposed module layout

```
src/
├── lib/                    # (existing, kept) math · solid · csg · stl
├── core/                   # NEW — unified platform core
│   ├── schema.js           #   Device / Run / Telemetry / OptimizationJob JSON schemas
│   ├── store.js            #   reactive store (device, runs, ui state) + persistence
│   ├── device.js           #   computeDevice(P) — merges airframe + motor into one model
│   ├── units.js            #   SI unit registry + conversion (mm↔m, Pa, W, N…)
│   └── cache.js            #   param-signature → result memo (generalizes SIM_CACHE/VALID.sig)
├── solvers/                # NEW — physics, typed and unit-tested
│   ├── duct.js             #   1D internal flow (refactor of computeLayout)
│   ├── wing.js             #   vortex-lattice wing aero (phase 2; fast lifting-line fallback)
│   ├── energy.js           #   power budget / regeneration / endurance
│   └── atmosphere.js       #   density, wind, gusts, thermals
├── dynamics/               # NEW
│   ├── state.js            #   12-state rigid-body + quaternion
│   ├── forces.js           #   thrust + aero + gravity + wind
│   ├── integrator.js       #   RK4 (+ fixed-step for determinism)
│   ├── actuators.js        #   ports, tail vane, throttle, stern drive
│   └── controller.js       #   cascaded PID autopilot + joystick mapping
├── optimizer/              # NEW
│   ├── nvector.js          #   NSGA-II (multi-objective, Pareto)
│   ├── cmaes.js            #   CMA-ES (single-objective local search)
│   ├── objectives.js       #   T/W, endurance, suction share, window, stability
│   ├── constraints.js      #   feasibility (warnings, print, stability) as hard gates
│   └── surrogate.js        #   optional GP/RBF surrogate (phase 4)
├── workers/                # NEW
│   ├── pool.js             #   worker pool + job queue + transferable results
│   ├── geometry.worker.js
│   ├── sim.worker.js
│   └── opt.worker.js
├── ui/                     # NEW — mode shell reusing existing editors
│   ├── shell.js            #   Design | Simulate | Optimize | Fly tabs
│   ├── plots.js            #   uPlot-based time-series + Pareto charts
│   ├── hud.js              #   flight HUD (artificial horizon, energy, rates)
│   └── missions.js         #   waypoint mission editor
├── eagle-ray/              # (existing) airframe geometry/aero — consumed by core
└── kenodyne/               # (existing) motor geometry/layout — consumed by core
```

---

## 3. Core technical decisions

1. **One app, one device model.** Merge Eagle Ray + KENODYNE into a single `Device`
   parameter set and a single `computeDevice(P)`. The two HTML pages become two *modes*
   of one `index.html` (a `?mode=motor` deep link preserves the old KENODYNE-only entry).
2. **TypeScript for new core only.** Do **not** rewrite the proven geometry/CSG code.
   New modules (`core/`, `solvers/`, `dynamics/`, `optimizer/`) are `.ts` with strict
   types; the existing `.js` geometry modules are consumed via hand-written `.d.ts` shims.
   Vite handles mixed JS/TS.
3. **All heavy compute off the main thread.** Geometry build, CSG/validate, aero, sim
   batches, and optimizer evals run in Web Workers behind a small pool. Results are
   transferables; the UI thread stays at 60 fps.
4. **Deterministic sims.** Fixed-step RK4 with a seeded PRNG for gusts, so a run is
   reproducible and diff-able (this also makes the optimizer's evaluations comparable).
5. **One physics hierarchy.** The 1D duct model stays the *fast* heart; a vortex-lattice
   wing model adds real 3D wing aero; both feed the same 6-DOF integrator. CFD (full
   Navier–Stokes) is explicitly out of scope for v1 — VLM + 1D duct is the fidelity budget.
6. **IndexedDB for history, localStorage only for the live device.** Runs, telemetry, and
   optimizer jobs can be large; the live edit state stays in `localStorage`.
7. **Optimizer as a first-class engine.** Replace `runOpt`'s random walk with
   NSGA-II (multi-objective) + CMA-ES (local refinement), evaluated in parallel workers,
   with print/geometry feasibility as hard constraints.

---

## 4. Phased roadmap — status

| Phase | Status |
|---|---|
| 0 — Foundations | **DONE** — schemas, store, cache-ready registries, goldens, worker-ready solver purity, `ray` CLI, CAD stack verified (10/10) |
| 1 — Unified device model | **DONE (core)** — DeviceSpec (115 params), registries live in both apps, shared `eagle-ray.device.v1` store with legacy migration, structured diagnostics + fidelity tags on `computeLayout`/`solve`, headless `ray export` of the FULL drone (13 STLs, manifold-audited airframe solids), one-shell UI *deferred* |
| 2 — Simulation engine | pending (next) |
| 3 — Optimization engine | pending — optimizer now gates on `block` diagnostics (was string warns) |
| 4 — Flight simulator | pending |
| 5 — Platform polish | pending |

Open follow-ups: `buildBody`/`preview.js` warn pushes not yet mirrored into structured diags; `fitSternStack` still uses the string gate; airframe wing-skin/port/duct surfaces remain visual-only (open shells); STEP export is browser-only (proven round-trip).

**UI platform (done)**: shared shell (src/ui/) mounted by both apps — spec drawer (JSON editor + presets + diff), diagnostics console (severity filters, click-to-jump), telemetry strip + run history (uPlot, record/compare/load), export panel (full-drone STL/3MF + manifold audit), cockpit HUD (W/S/T/R/Space, record-replay), optimizer UI (sensitivity tornado, live sparkline, applied diff), viewport tools (ruler, explode, bed-fit, overhang, STEP drop-in, BVH picking). Components manifest at `components/manifest.json`. uplot + three-mesh-bvh added to the static-hosting importmaps.

### Phase 0 — Foundations (unify the substrate)
- [ ] Define JSON schemas: `Device`, `Run`, `TelemetryFrame`, `OptimizationJob`, `ParetoSet`.
- [ ] Build `core/store.js` (reactive, subscribable) + IndexedDB persistence layer.
- [ ] Build `core/cache.js` (generalize `SIM_CACHE` / `VALID.sig`).
- [ ] Set up Vitest + a regression golden suite seeded from `tools/smoke.mjs`.
- [ ] Worker pool (`workers/pool.js`) running `buildBody`/`validateParts` off-thread.
- [ ] Wire lint/format/CI (`npm run check`).
- **Done when:** a single entry loads both device models from one store, geometry builds
  off-thread, and CI runs unit + golden tests green.

### Phase 1 — Unified device model
- [ ] `core/device.js`: `computeDevice(P)` returns `{ layout, aero, mass, cg, opPoint, parts }`.
- [ ] Merge Eagle Ray `P` + KENODYNE `P` into one `Device` parameter schema (no behavior change).
- [ ] One 3D scene renders the full craft (airframe + motor + ports) from the merged model.
- [ ] Keep STL/print/README export working on the merged model.
- **Done when:** the full device is designed, previewed, validated, and exported from a
  single canvas; the two legacy pages still work via deep links.

### Phase 2 — Simulation engine
- [ ] `solvers/atmosphere.js`: standard atmosphere + wind field (steady + gusts + thermals).
- [ ] `solvers/wing.js`: vortex-lattice method; the existing circulation model is the fast fallback.
- [ ] `dynamics/`: 12-state 6-DOF rigid body, RK4 integrator, forces/moments assembly.
- [ ] `solvers/energy.js`: power in (stern regen + gust capture) vs out (impeller + control),
  battery SoC, endurance estimate.
- [ ] `ui/plots.js`: time-series telemetry viewer.
- **Done when:** a full flight (spool-up → hover → cruise → descent → land) simulates
  end-to-end with telemetry plots, matching the current bench numbers at hover.

### Phase 3 — Optimization engine
- [ ] `optimizer/objectives.js` + `constraints.js` (feasibility = warnings + print + stability).
- [ ] `optimizer/cmaes.js` (single-objective), `optimizer/nvector.js` NSGA-II (multi-objective).
- [ ] Parallel evaluation in `opt.worker.js`; progress + cancellation.
- [ ] Pareto-front view + "apply candidate to device" (re-solve body, re-validate).
- [ ] Sensitivity/robustness analysis (objective response to each parameter).
- **Done when:** a user optimizes T/W + endurance + suction share simultaneously, inspects
  the Pareto front, and applies a warning-free candidate back to the device.

### Phase 4 — Flight simulator (the "fly it" experience)
- [ ] `dynamics/controller.js`: cascaded PID autopilot (rate → attitude → velocity → position)
      + waypoint navigation.
- [ ] `ui/hud.js`: artificial horizon, airspeed, altitude, energy/SOC, port/vane state.
- [ ] `ui/missions.js`: waypoint mission editor; save/load/replay.
- [ ] Camera modes (orbit / chase / cockpit) + time-scale control + pause/step.
- [ ] Input: keyboard + gamepad/joystick; the port buttons become in-flight control surfaces.
- **Done when:** the craft is hand-flown and/or autopilots a mission, with recording, replay,
  and telemetry export.

### Phase 5 — Platform polish
- [ ] Results browser (run history, compare versions, re-run from snapshot).
- [ ] `optimizer/surrogate.js` (GP/RBF) to cut expensive evaluations.
- [ ] Performance pass (worker batching, geometry reuse, LOD for 3D).
- [ ] Report/export (PDF/CSV of device + sim + optimization summary).
- [ ] Deploy (static hosting), docs, and a `README` covering architecture + runbook.

---

## 5. Risks & mitigations

| Risk | Mitigation |
|---|---|
| Merging two tuned physics models changes numbers | Golden regression suite pinned to current outputs before any refactor (Phase 0) |
| Worker/UI boundary complexity | Single message protocol + transferables; keep solver functions pure (no DOM/THREE) |
| VLM fidelity vs the hand-tuned model | Ship both; the existing model is the default until VLM is validated against it |
| 6-DOF stability at low speed (hover) | Fixed-step RK4 + explicit damping terms + quaternion normalization; unit-test the integrator |
| Optimizer cost explosion | Cache by param signature, surrogate in Phase 5, hard time/triangle budgets (already a pattern) |
| Scope creep (CFD, real controls HW) | Explicit non-goals: no full CFD, no real flight-controller firmware in v1 |

## 6. Success metrics

- One canvas designs + exports the full device (print-check passes) — parity with today.
- A 6-DOF sim reproduces hover thrust/weight and the regeneration numbers already reported.
- The optimizer finds a feasible Pareto set across ≥2 objectives and applies a candidate.
- A human (or autopilot) flies a recorded mission with energy/endurance telemetry.
- Every new solver is unit-tested; golden tests pin all legacy numeric behavior.
