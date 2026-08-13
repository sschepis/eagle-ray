# Eagle Ray — System Conventions & Conversion Plan

**Goal:** convert the two legacy apps (Eagle Ray airframe + KENODYNE motor) into one
config-driven platform whose *only* structural promise is: **the design is data, the
code is generic, and changing anything is an edit of a spec or a registry — never HTML
or solver code.**

Skill pipelines (aerospace-engineer P1–P9, automech nodes) are **out of scope** here;
we adopt only their *data and conventions* (see §5).

---

## 1. Audit of the current state

| Concern | KENODYNE (`kenodyne.html`) | Eagle Ray (`index.html`) | Verdict |
|---|---|---|---|
| Params | `P` (≈46 flat camelCase fields) in `params.js` | `P` + derived `WING/ENG/DUCT/HULL` in `model.js` | two incompatible param objects |
| Persistence | `PSTORE` key, seed logic | `manta.settings.v5` + `manta.routes.v1` | ad-hoc, no versioning/migration |
| Units/frame | mm; +z = thrust, +x = body axis | mm; +x span / +y up / +z chord, group rotated π/2 into world | two frames, no declared convention |
| Air constants | `RHO = 1.22` hardcoded | `RHO_A = 1.204` hardcoded | should come from ISA registry |
| Materials | `MATS` (5 print filaments, density only) | none | no allowables, shrink, clearances |
| Geometry | solids `{V,I}` → CSG → STL ✅ | THREE meshes only; **no STL path** ❌ | airframe can't be exported |
| Diagnostics | `warn[]` / `info[]` free-text strings | strings | optimizer can't reason over them |
| Solver result | `L` (~50 fields) | `S` (stations, moments) | untyped, no fidelity tag |
| Fidelity | implicit | implicit | nothing is tagged L0–L4 |
| UI | hand-built per app | hand-built per app | new params require HTML edits |

Everything else (lib/, CAD deps, workers, smoke tests) is reusable as-is.

---

## 2. The new conventions (C1–C10)

### C1 — One `DeviceSpec` drives everything
A single versioned JSON object, the only thing the UI, solvers, exporter, sim, and
optimizer ever consume:

```jsonc
{
  "specVersion": 1,
  "airframe": { "span": 500, "chord": 180, /* ... */ },
  "motor":    { "ductDia": 58, "throatDia": 32, /* ... */ },
  "mission":  { "airspeed": 18, "alt": 0, "payload": 10 },
  "environment": { "atmosphere": "isa", "tempOffset": 0, "wind": { "gust": 0 } }
}
```

- Every slider in the HTML is bound to a **spec path** (`motor.ductDia`), generated
  from the spec schema — adding a parameter is a schema edit, **zero HTML**.
- Derived objects (`WING/ENG/DUCT/HULL`, `L`, `S`) become cached *computed* views of
  the spec, never separate sources of truth.

### C2 — Registries are versioned data files, validated by schema
`registries/*.json`, imported once, never edited in code:

| Registry | Contents | Feeds |
|---|---|---|
| `motors.json` | current `MOTORS` + `MOTOR_DIMS` + KV/cell/mount data | stern matching, optimizer |
| `materials.json` | merge of `MATS` + automech profiles + aerospace allowables: density, tensile strength, max strain, shrinkageXY/Z, holeOffset, minWall, maxOverhang | mass estimates, print checks, tolerance compensation |
| `atmosphere.json` | ISA-1976 table + Sutherland μ (from the aerospace skill reference) | replaces `RHO`/`RHO_A` |
| `hardware.json` | fasteners/inserts (automech registry) + future screws/bolts | assembly design |
| `printers.json` | Bambu P2S 256³ bed, nozzle, layer bounds | bed-fit + printability |

### C3 — One frame + one unit convention
- **SI core** (kg, m, s, Pa, W, N) for physics; **mm** for geometry.
- One canonical **craft frame**: origin at nose, **+x forward (thrust), +y starboard,
  +z up**, right-handed. A `frames.js` module converts to world (NED) and to the Three
  scene (which keeps its own axes). Both legacy builders get a mechanical frame
  transform — no more hidden π/2 rotations.
- Angles in radians internally, degrees only at the UI boundary.

### C4 — Component convention (this is "one file per component", made systematic)
Every consequential component is a folder with exactly these files:

```
components/<name>/
├── spec.json      # params + bounds + units + help text  (drives the UI)
├── geometry.js    # pure: (spec, ctx) → solids[] {V,I}
├── forces.js      # pure: (spec, state) → forces/moments, tagged with fidelity
├── check.js       # feasibility + margins → diagnostics[]
└── notes.md       # design rationale (the existing philosophy, attached to its part)
components/manifest.json   # registry of components + build order
```

Initial components: `wing`, `floor-plenum`, `ducts`, `ports`, `nacelle`, `collar`,
`tail-vane`, `motor-crown`, `motor-stern`, `motor-body`, `mount`.

### C5 — Solver contract (typed, deterministic, worker-safe)
```js
solve(spec, state, env) → {
  values: {},               // typed result
  diagnostics: [{ code, severity: 'info'|'warn'|'block', path, value, hint }],
  fidelity: 'L0'|'L1'|'L2'|'L3'|'L4'   // aerospace skill ladder
}
```
- Pure functions only: no DOM, no THREE, no `Math.random` (seeded where needed), no
  clock — deterministic and reproducible.
- **Structured diagnostics replace free-text warns/infos.** The optimizer treats only
  `severity: 'block'` as a hard constraint (today it keys off "ZERO warnings" strings).

### C6 — One geometry pipeline, many outputs
Solids `{V,I}` remain the single source of truth. Converters (all already installed):
`→ THREE.BufferGeometry` (display), `→ manifold` (robust booleans), `→ @jscad` (extra
formats: STL/3MF/DXF/AMF), `→ STEP` via the OpenCascade wrapper, `→ gcode` later via
clipper-lib slices. **The airframe gets its first-ever STL/STEP export** by converting
`build3D` output from meshes to solids.

### C7 — Versioned persistence + presets
`DeviceSpec` stored with `specVersion`; a migrations table upgrades old saves
(`PSTORE`, `manta.settings.v5`) on load. Presets are just specs; diff/merge two specs
to see exactly what changed.

### C8 — Margins, not vibes
Every check emits a number against an allowable: **margin of safety ≥ 0** (aerospace
skill) for structure, **static margin in class range**, min-wall/overhang/bed gates
(automech), clearance/allowance tables per material — all as structured diagnostics
with the governing reference attached.

### C9 — Naming
Spec paths: `group.camelCase` (`motor.ductDia`). Registry keys: stable slugs
(`ex1404_2750kv`). Component ids: kebab-case (`tail-vane`). Diagnostic codes:
`GROUP.SHORT_CODE` (`MOTOR.STERN_FIT`).

### C10 — Determinism & goldens
`ray golden` pins every solver output; any numeric drift is a failing test until
deliberately re-pinned. This is what makes every later conversion provably behavior-neutral.

---

## 3. Custom tooling built for this build-out — the `ray` CLI

`node tools/ray.mjs <command>` (npm script `ray`), reusing the same modules the app
uses (one code path, no drift):

| Command | Does | Unlocks |
|---|---|---|
| `ray lint spec.json` | validate against DeviceSpec schema, check registry refs + units | config errors before runtime |
| `ray convert` | migrate legacy saves (`PSTORE`, `manta.settings.v5`) → DeviceSpec | smooth upgrade |
| `ray export spec.json --stl/--3mf/--step` | **headless build+export** via solids → manifold/jscad/OCCT wrappers | build from the terminal, no browser |
| `ray simulate spec.json --mission m.json` | deterministic 6-DOF run → telemetry CSV/JSON | batch sims |
| `ray optimize spec.json --objective tw,suction` | headless optimizer (workers) → pareto JSON | batch optimization |
| `ray scaffold <component>` | generate the C4 folder from templates + register in manifest + stub golden | adding components is cheap |
| `ray golden [--update]` | golden regression runner over all solvers | provable no-drift conversions |
| `ray registries` | schema-validate registries, emit the bundled registry the app imports | single registry pipeline |
| `ray preset <a> <b>` | diff two device specs | understand what changed |

All commands are deterministic and network-free (aerospace skill constraint #8).

---

## 4. Conversion plan for the HTML files (in order)

**Step 0 — Freeze the numbers.** `ray golden` pins `computeLayout`, `buildBody`,
`validateParts`, and `solve` outputs. Everything after must not drift (C10).

**Step 1 — Registries first.** Extract `MOTORS/MOTOR_DIMS` → `registries/motors.json`;
`MATS` → `materials.json` (merged with automech profiles + aerospace allowables);
`RHO`/`RHO_A` → `atmosphere.json` (ISA); bed → `printers.json`. Both apps read from
the registries. *HTML impact: none yet — pure extraction, golden-verified.*

**Step 2 — Spec extraction.** Both `P` objects → one `DeviceSpec` schema. The two
HTMLs keep their look, but every slider rebinds to a spec path via the schema-driven
binding. Persistence moves to versioned spec storage with migration from the old keys
(C7). *Acceptance: reload the old pages, old saves migrate, same numbers.*

**Step 3 — Solver contract.** `computeLayout`/`solve` return C5 results; free-text
warns/infos become structured diagnostics (severity + code). The optimizer keys off
`block` only. Fidelity tags added (duct model = L0/L1; VLM later = L1). *Acceptance:
same UI messages, now machine-readable; optimizer behavior unchanged on the same inputs.*

**Step 4 — Geometry pipeline.** `buildBody` stays the motor geometry engine; `build3D`
is converted to emit **solids** (the airframe's first print path), displayed via the
solid→THREE converter, exported via solid→manifold/jscad/STEP. The two apps share one
geometry module graph. *Acceptance: `ray export spec.json --stl` prints the full drone,
not just the motor; viewport looks identical.*

**Step 5 — Components.** Split builders into C4 component folders with the manifest;
`buildBody`/`build3D` become orchestrators over the manifest (build order). The
component specs generate their own control panels — the two hand-built HTML sidebars
shrink to generic spec-renderers. *Acceptance: hide/show, per-component checks, and
per-component notes all driven by the manifest; deleting a component folder removes
its UI without touching HTML.*

**Step 6 — One shell.** `index.html` becomes the platform shell with mode tabs
(Design / Simulate / Optimize / Fly); `kenodyne.html` remains as a deep link
(`?device=motor`). The HTML files are now thin: markup + wiring only. *Acceptance:
both old URLs work, one codebase, spec-driven panels.*

**Step 7 — CLI parity.** `ray export/simulate/optimize` wired to the same modules
(C1 + workers). *Acceptance: identical STL bytes from CLI and browser for one spec.*

Each step lands green with `ray golden` + `npm run smoke` + `npm run cad` + a browser
pass — the convention is: **numbers don't drift, UI doesn't break, and every step
removes a hardcoded decision.**

---

## 5. Skill leverage (data & conventions only, no pipeline work yet)

| From | Adopted now | Deferred |
|---|---|---|
| **aerospace-engineer** | SI-core units, L0–L4 fidelity tags, ISA atmosphere registry, margin-of-safety gate, static-margin gate (5–15% MAC), deterministic reproducible scripts, "never claim a sim ran that didn't" | XFOIL/AVL/CalculiX pipeline (P1–P9), compliance crosswalk |
| **automech** | material profiles (shrinkageXY/Z, holeOffset applied at CAD time), clearance profiles (press/sliding/loose fits), minWall/maxOverhang/256³-bed gates, hardware registry, "validation flags back to the generator" loop | Architect/Draftsman/LLM generation pipeline |

These flow into: C2 registries, C3 units, C5 fidelity/diagnostics, C8 margins, and the
`ray` CLI's reproducibility rules.

---

## 6. What reconfiguration looks like after conversion (the demo criteria)

1. **New motor**: add one entry to `motors.json` → panel, stern matcher, and optimizer
   all pick it up. No code.
2. **New material**: one row in `materials.json` → mass estimates, shrink/hole
   compensation, and print checks change. No code.
3. **Different atmosphere/weather**: edit `environment` in the spec or a preset. No code.
4. **New component**: `ray scaffold slats` → four template files → registered, paneled,
   checked, and exported. No HTML edits.
5. **New parameter**: one line in a component's `spec.json` → slider, validation,
   persistence, and optimizer variable appear everywhere.
6. **Share a design**: the spec JSON *is* the design — paste it, diff it, version it.

## 7. Sequencing & effort

| Step | Effort | Risk | Verifies |
|---|---|---|---|
| 0 Goldens | S | low | repeatability harness |
| 1 Registries | S | low | data extraction, golden-verified |
| 2 Spec + rebind | M | medium (two apps, persistence migration) | old saves still load |
| 3 Solver contract | M | medium (diagnostics rewrite) | same UI, machine-readable checks |
| 4 Geometry pipeline | L | medium-high (airframe solids conversion) | full-drone STL export |
| 5 Components | L | medium (build3D split) | manifest-driven UI |
| 6 One shell | M | low | single codebase |
| 7 CLI parity | M | low | CLI ≡ browser bytes |

S ≈ days, M ≈ a week, L ≈ multi-week. Steps 0–2 can land without touching any solver
numerics; that is where we start.
