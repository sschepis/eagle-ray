# KENODYNE rim motor — what it is

A ducted, two-motor air pump for a flying wing (the "Manta", ~500 mm span). Air is drawn in the
front, pushed through a tube, and exhausted out the back — but the tube is a pressure vessel, and
that pressure is the point. It drives wing lift, and it lets the motors trade energy back and forth.

The live page **`kenodyne-motor.html`** models the steady state and exports every printed part as
STL. Open it, drag the sliders, read the gauges.

## The air path

Fore to aft, the engine is a tube of parts:

```
crown motor (front, drive)  →  body (the duct tube + 8 intake ports)  →  stern motor (rear)  →  tail cone (exhaust)
```

- The **crown motor** is a fan that blows air into the duct.
- The **body** is the duct wall. It carries **eight intake ports** that lead to the wing plenums.
- The **stern motor** is a screw that either pulls air out (evacuates) or, left unpowered, windmills.
- The **tail cone** is the exhaust nozzle.

The space between the two motors is the **cavity**. Its pressure is the main output.

## The cavity: vacuum and pressure

The crown pushes air in, the stern pulls it out. Whichever wins sets the cavity pressure:

- **Stern pulls harder → vacuum.** The intake ports suck air in from the wing — boundary-layer
  suction, which reduces drag.
- **Crown pushes harder → pressure.** The ports blow air out over the wing — circulation control,
  which makes lift.

You steer it with the two throttle levers (the mode *is* the throttle): a motor at 0 rpm is
unpowered and windmills; a motor above 0 is driven. The baffles on the wing intakes gate the whole
thing: **closed** = sealed (pressure accumulates, a store of energy), **open** = vents to the wings.

There's an asymmetry worth knowing: a vacuum *relieves* the crown (air is pulled through it), while
pressure *relieves* the stern. So the two motors are coupled — one does the work, the other gets
paid.

## Regeneration — energy comes back

The stern, when unpowered, is a **generator**. It harvests the crown's own flow, and it harvests
the surplus from gusts or from falling/diving (ram pressure). The pair plus the intakes form a loop:
the throttles and baffles set the pressure, the pressure decides how much the tail recovers and how
much lift the wings get.

A main operating mode: run the stern to build a vacuum with the baffles shut (store the energy in
the plenum), then open the baffles to spend it as wing suction.

## Why the motors are printed, not bought

The stern has to generate. To charge a 3S pack (11.1 V) the generator's back-EMF must beat the pack
voltage — back-EMF = rpm ÷ KV. Off-the-shelf motors in this size floor out around **2500–4500 KV**,
so a windmilling screw makes only 1.5–4 V: passive regen is impossible. The printed machine is
wound to **576 rpm/V**, so 8,000 rpm makes 13.9 V and charges directly. KV becomes a winding choice
instead of a catalogue constraint.

The motor is a **rim machine**: magnets on the rotor rim, an ironless winding bonded inside the duct
wall. Zero cogging (the flow can start the generator), no magnetic load on printed parts, and the
duct flow cools the copper. A **STANDARD brushless** mode swaps in two bought outrunners instead —
simpler, but it needs a 4-quadrant ESC to regenerate at all, and loses the winding choice.

## What you print and what you buy

**Printed** (each exported from the page): body, tail cone, two winding formers, the crown rotor
(carrier + fan blades), the stern carrier, the variable-pitch stern screw (+ release key), and two
shaft collars.

**Bought**: N52 magnets, two MR52ZZ flanged bearings, two Ø2 steel shafts, magnet wire, ESC and pack.

## Sizing it

One number matters: **Crown shaft power**. Set it until the thrust gauge reads ~0.7–1.0× the ship's
weight (newtons ≈ grams ÷ 100), with the stern throttle at 0. The defaults are tuned for a ~120 g
Manta: Ø58 duct, Ø45 crown, Ø34 stern screw, 26 W on 3S — about 0.8 N static.
