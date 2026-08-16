# KENODYNE rim motor — build spec

For the person who makes the parts. Everything is FDM-printable on a 0.4 mm nozzle / 0.2 mm layer
machine. All dimensions in millimetres. Defaults are the tuned set for a ~120 g Manta; the live page
(`kenodyne-motor.html`) re-sizes every dimension when you move a slider, so treat the numbers here as
the reference build and re-export if you change anything.

The whole machine is a **stack of concentric rings**: a Ø58 duct tube, two rim motors inside it
(magnets on a spinning rim, a glued-in winding just outside), and a screw at the back. The only
moving clearance in the entire device is the **0.6 mm air gap** between each rotor rim and its
stator winding. Nothing else touches.

---

## 1. Materials — bought parts (exact)

| Part | Spec | Qty |
|---|---|---|
| Magnets | N52, `marc × mt × ls` = 4 × 1.25 × 5 mm blocks, epoxied in pockets | 22 per motor |
| Bearings | MR52ZZ flanged, 2 × 5 × 2.5 mm | 2 |
| Shaft | Ø2.0 steel rod, crown ≈ 14.5 mm, stern ≈ 13.5 mm | 2 |
| Wire — crown | enameled copper, Ø0.75 mm (3 phases, 6 coils/phase) | ~3 × lenPh |
| Wire — stern | enameled copper, Ø0.18 mm (3 phases, 6 coils/phase) | ~3 × lenPh |
| Glue | epoxy (shaft + magnets), thin CA (formers, collars) | — |
| Backing rings | steel shim stock, one behind magnets, one behind winding (optional) | — |

ESC/pack per the page's KV and cell readout (3S default).

## 2. Printed parts

Each exports as one fused STL from the page (the exporter unions every part into a single watertight
solid before writing — no loose pieces).

| Part | What it is | Key dimensions | Print |
|---|---|---|---|
| **Body** | the duct tube: both stator ledges, fore bearing hub, 8 intake ports, twist-lock ledges, wire slots + channels | Ø58 OD / Ø55.6 ID, L 37, wall 1.2 | joint-end down |
| **Tail cone** | exhaust nozzle + aft bearing hub + struts + twist spigot + lugs | Ø58 → Ø41 exhaust, 25° half-angle, L 18 | exhaust-up |
| **Crown former** | stator: 18 full-depth posts + retention lips + flanges with 3 lead-out slots | Ø54.8 OD (0.4 mm radial clearance into the duct), Ø0.75 wire | flanges flat |
| **Crown rotor** | rim carrier (22 magnet pockets + webs + hub) + 5 fan blades | rim Ø50.1, hub bore Ø2.4 | blades-down |
| **Main impeller** | just the hub + 5 fan blades (glue into the carrier) | hub bore Ø2.4 | blades-down |
| **Stern former** | same as crown, wound for the generator | Ø45.2 OD | flanges flat |
| **Stern carrier** | rim ring + 4 spokes + glue ring | rim Ø39 | spokes-down |
| **Stern screw** | variable-pitch, print-in-place (see §5) | Ø34 tip, Ø13 hub, 5 slices, L 14 | as-exported |
| **Release key** | the tool that cracks the screw's print restraints | — | plate-down |
| **Shaft collar** | Ø4.8 × 1.5 ring, Ø2.4 bore | 2 off | flat |

Wall sections are 1.2 mm everywhere (3 perimeters). The 0.6 mm air gap is the only dimension that
must be held tight — everything else is a glue line.

## 3. The fits that matter

| Interface | Clearance / fit | How it's made |
|---|---|---|
| Rotor rim ↔ stator winding | **0.60 mm air gap** | the moving clearance — must spin free |
| Former → duct bore | 0.40 mm radial (Ø54.8 into Ø55.6) | slides in, glues onto its ledge |
| Former → ledge | 0.20 mm glue line, 0.80 mm radial land | CA glue |
| Bearing → hub bore | Ø5.0 bearing into Ø5.3 printed bore | drop-in, glue (printed bores run ~0.1–0.2 mm under) |
| Shaft → rotor hub | Ø2.0 shaft into Ø2.4 bore | epoxy |
| Twist-lock: spigot → ledges | 0.20 mm radial clearance | spigot clears the ledges |
| Twist-lock: lug → ledge | 1.10 mm radial engagement | lugs ride under the ledges |
| Screw tip → aft struts | 0.40 mm | must never touch |

FDM reality check baked in: printed bores come out ~0.1–0.2 mm undersized and ODs ~0.1–0.2 mm over,
so the clearances above are the *nominal* numbers — the printed part lands a little tighter. If your
machine over-extrudes, drop the screw length (`vpL`) 1 mm and re-export before printing.

## 4. Assembly order

1. **Glue the formers** onto their ledges — crown at the fore end, stern at the aft end. Leads align
   with the body's wire slots (crown exits the top slots, stern the bottom).
2. **Wind the coils** — 6 per phase, wye, each coil in its window between posts against the outer
   wall. Thread each phase lead out its former slot, up the wall, through the printed channel to the
   connector pad. Solder the six leads to the ESC harness at the pads. Varnish or pot.
3. **Epoxy the magnets** into the carrier pockets (crown) — pocket-up, watch for droop into the
   pockets. N52, alternating poles.
4. **Crown rotor:** glue the impeller into the carrier (or print them as one). **Stern:** glue the
   carrier's 4 spokes + glue ring onto the screw hub.
5. **Bond the rotors onto their Ø2 shafts** (epoxy in the Ø2.4 hub bore). Glue a **collar** against
   each bearing's inner race.
6. **Press the bearings** into the fore hub (body) and aft hub (tail cone) — **flange toward the
   rotor**. The flange takes thrust both ways; the collar takes the pull-through.
7. **Twist the tail cone** onto the body's aft rim: spigot in, 3 lugs under the helical ledges,
   rotate ~60° to the stops — the helix draws it tight and self-locks.
8. **Verify the spin** — both rotors must turn free with the 0.6 mm gap and no rub.

Mechanically each rotor is one piece with its shaft (rim + blades + hub), riding a single flanged
MR52; the stator is a glued former + winding. That's the entire load path.

## 5. The variable-pitch stern screw

Printed in one piece, released after printing. Five slices ride the Ø2 shaft: slice 0 is fixed (the
carrier glues to it), slices 1–4 pitch. Travel is limited by **key/catch stops** in a hub band and
returned by **one printed clock-spring per interface**. At rest the springs hold the free-screw pitch;
aero torque winds the stack screwier and the springs pull back — it self-trims to the flow, no
control channel.

To release: hold the fixed slice, drop the **release key** over the top flights, twist — the
breakaway posts shear and each interface cracks in turn. Print the handedness so drag winds it
screwier.

## 6. Print notes

- Supports only on the intake-port top bridges and the stern ledge; everything else is
  self-supporting (wall 1.2 mm, ramps ≤ 35°, blades-down rotors).
- The former outer wall is 0.7 mm (1.75 perimeters) — borderline; use a 0.25 mm nozzle or accept it.
- The crown rotor hub has a 0.9 mm overhang below the blade roots — a small bridge, fine.
- Stern magnet webs are 1.4 mm at 22 poles — thin, print pocket-up.
