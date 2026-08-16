# KENODYNE rim motor — system design notes

This file is the working account of how the two-motor ducted system behaves, kept next to
`main.js` so the model and the explanation don't drift apart. The live page (`kenodyne-motor.html`)
models the steady-state of everything below at L0 — it is a sizing/sketch tool, ±15% at best, not a
CFD result. Sign conventions used throughout:

- **Cavity pressure** `D.pCav` is **gauge pressure** relative to ambient, in Pa:
  **positive = pressurised** (the intakes blow out), **negative = vacuum** (the intakes draw in).
- The **crown** (upper, drive) motor is the pump. The **stern** (lower) machine is the load that can
  also be a drive. The **secondary intakes** are the eight ports in the duct wall under the crown,
  ducted to the wing plenums.

---

## 1. The two-motor cavity

The forward (crown) motor blows air through the duct body and spins the tail rotor up. That spin is
not free: the tail presents a **load** on the crown and builds **back-pressure** inside the vessel.
So the cavity is a pressure balance between two machines and a bleed path:

```
crown push  ──►  [ cavity ]  ──►  stern handling
                     │
                     └──►  secondary intakes ──► wing plenums ──► lift / boundary-layer
```

**Physical assembly, fore to aft:** primary motor (crown) → **primary body** (the duct tube with the
eight intake ports, which the crown lives in) → **secondary motor** (the stern machine, in its
housing joined to the primary body by the twist-lock spigot and lugs) → **tail cone** (the converging
exhaust). The tail piece as exported is the secondary motor's housing plus the tail cone in one
print.

The state of the cavity is set by which of the three paths is winning at any instant. It is a
**dynamic mechanism that seeks equilibrium**, and it responds to anything that perturbs it: a change
at the crown, a change at the intakes, a gust, or a steady pressure gain from falling/diving.

## 2. Both motors — powered or generator, no toggle

Each machine is bidirectional and its mode is **derived from its power state**, not selected:

- **Powered (throttle > 0)** — the motor drives. The crown *pushes* air into the cavity; the stern
  *evacuates* it (faster than the crown pushes → **vacuum**, intakes suck; slower → the crown
  dominates → **back-pressure**, intakes blow).
- **Unpowered (throttle = 0)** — the motor windmills and becomes a **generator**. The stern windmills
  at its free rpm (`rpmSf`, a configuration value) and regenerates Q·ΔP from the crown's flow; the
  crown windmills at the rpm whose tip speed balances the vacuum it sees and regenerates the vacuum's
  work — a windmilling bore is a **leak path**, not a pump.

So the throttle levers ARE the mode. The same machine is a sink that harvests flow energy or a pump
that buys vacuum with pack power, and the cavity couples them — neither is independent.

## 3. The intakes and the wing baffles

System performance is dominated by the **state of the baffles** on the wing intakes:

- **Baffles closed** — the secondary throats seal. There is **no escape for the air**: the imbalance
  cannot sit still, it **accumulates** — `dP/dt = P0·Q_net/V_eff` with the pump flows evaluated at the
  live pressure. Everything is interconnected: back-pressure droops the crown's delivery toward zero at
  its stall head, vacuum starves the stern's delivery the same way, and a windmilling bore leaks
  harder as |P| grows. The pressure therefore settles **where the two motor curves reconcile**
  (or holds still only if the RPMs are perfectly matched), and the stall heads (½ρ·u_tip²) are the
  curves' zeros. Closed baffles turn the cavity into a pressure *accumulator* (both signs) that stores
  the motor's work: `E ≈ V_eff·|ΔP|` — and the plenum gauge reads the sealed engine+plenum pressure
  live.
- **Baffles open** — the cavity vents through the **finite throats**: the 8 secondary ports are an
  orifice (`ṁ = Cd·A_throat·√(2ρ|ΔP|)·sign(ΔP)`, `Cd ≈ 0.6`), plus the bores of unpowered motors. The
  throat area caps how much air the intakes can pass at any time — the pressure is whatever the
  orifice law demands to carry the net pumping imbalance:
  - rising pressure → air is **pushed out** of the intakes, **funnelled over the wing → lift**
    (circulation control),
  - falling pressure → air is **drawn in** through the intakes → **boundary-layer suction**.

So the operating procedure is: build a vacuum with the baffles shut (stern motor running faster than
the crown), then **spend it** by opening the baffles as wing suction. The intakes are a size-limited
valve between a pressure store and a lift generator.

## 4. Regeneration — where the energy comes back

The balance is exploitable at the tail, and the recoverable inputs are the same ones that perturb it:

- **Gusts of wind** and **steady pressure gains from falling or diving** both push extra air into the
  crown; the stern (generator) harvests that surplus back into the pack.
- Unpowered, the tail harvests the crown's own flow (the back-pressure is the turbine head); powered,
  the tail spends pack power to evacuate and unloads the crown. In the sealed vacuum regime the
  windmilling **crown** regenerates most of the stern's drive — the pair can even run net-negative
  while banking vacuum in the plenum.

The two motors + intakes therefore form one self-seeking loop: the throttle levers and the baffle
state move the cavity pressure, and the cavity pressure decides how much the tail recovers and how
much lift the wings get.

## 5. Vacuum vs pressure — the asymmetry (a main mode of operation)

The two regimes are not mirror images. The crown always sits upstream of the cavity, so it feels them
differently:

- **Vacuum regime (stern motor evacuating):** the evacuating motor works *harder* — it pulls against
  its own vacuum, its rpm droops toward its stall head. But the same vacuum **relieves the crown**:
  air is pulled in faster through the main motor, so it does less work for the same flow. Two
  consequences follow:
  1. **A strong vacuum can never really develop** — the relieved crown lets air through faster, so
     the crown is a leak path through itself; the vacuum is bounded by the smaller of the two stall
     heads (crown and stern).
  2. **The plenum banks the vacuum.** Depending on plenum size, the work spent pulling the vacuum
     short-term stores energy in the engine+plenum volume (`E ≈ V_eff·|ΔP|`), and the crown's
     efficiency gain (its relief) pays for the stern's drive. The energy moves from one motor to the
     other, roughly conserving — the stern's spend ≈ the crown's relief — while the plenum holds the
     banked vacuum to spend later as wing suction. This is expected to be a **main mode of
     operation**: stern motor + closed baffles → store vacuum → open baffles → suction lift.
- **Pressure regime — the system run backwards:** the crown pays `Q·ΔP` of extra head into the
  back-pressure, and its rpm droops toward its own stall head; but the **tail is relieved** — the
  growing pressure pushes air through the screw for it, the variable-pitch stack **deforms to match
  the pressure** (aero torque winds it screwier), and the stern, acting as a generator, **gains
  energy from the system**. The two directions are one mechanism: whichever side builds the head pays
  for it, the opposite side is relieved, and the plenum banks the difference.

In the model this is `D.crownRelief` / `D.crownLoad` (Q·|ΔP| at the crown), `D.pwEff` (the shaft power
the crown actually needs), and the droop/stall caps from §3. The vacuum-side "net" row
(stern drive − crown relief) is the honest price of a held vacuum.

## 6. Thrust, forward speed, and ram

The engine also moves the ship. Net thrust is the momentum out minus the momentum in:

```
T = ṁ(v_exit − v)          v_exit = Q / A_exit          ṁ = ρ·Q
```

and the ship settles at the speed where thrust equals drag: `½ρ·CdA·v² = ṁ(v_exit − v)`
(solved for `v` in `derive()`; `dragA` is the equivalent drag area, a configuration slider). The
forward speed then rams the intake:

- `ram = ½ρ·v²` — with the **baffles open** this pressurises the **plenum**
  (`D.pPlen = pCav + ram`), which is what the intake membranes and the plenum dial read; with the
  baffles closed the plenum is sealed and only reads the cavity static pressure.
- The **crown mouth sees the ram too**: the head it must push becomes `pCav − ram`, so forward
  speed relieves the crown (less shaft power for the same flow) and adds a small capped windmill
  assist to its rpm (`ramRpm`).
- If the working motor is **stalled** (sealed), there is no flow: thrust, speed and ram all go to
  zero.

## 7. Acoustics — the third (beat) frequency

The cavity is a resonator: its length (crown→stern spacing) sets a set of standing-wave wavelengths.
The motors inject **packages of air** at their blade-passing frequencies (crown fan blades × rpm, screw
blades × rpm). Inside the container these two tones mix and produce a **third, beat frequency**:

```
f_beat = | f_crown − f_stern |
```

`main.js` computes `fRes = c/2L`, `fCrown = 5·rpmC/60`, `fStern = 7·rpmS/60`, and
`fBeat = |fCrown − fStern|`. The design lever is to place that beat where it is useful — a slow beat
(tens of Hz or below) is a sub-audible pumping frequency the structure or a controller can ride;
sitting a motor's package frequency near the cavity resonance amplifies pressure swing.

**The baffles change what the resonator *is*.** With the wing baffles **closed**, the effective volume
is not the engine interior alone — it is **engine + wing plenum**:

```
L_eff = L_engine + V_plenum / A_duct        f_res = c / (2·L_eff)
```

The plenum's volume, expressed as an equivalent length of duct (plenum volume ÷ duct cross-section),
lengthens the cavity and drops the resonance. With the baffles **open** the intakes vent at the intake
band and the pipe stays engine-only. So the plenum volume is an acoustic tuning knob — it moves the
sealed-cavity resonance (downward as the plenum grows) toward or away from the beat. This is L0 (a
straight-pipe estimate with a lumped end volume); the real cavity has side-branch intakes and a
tapered tail, which shift the modes — treat `fRes` as an order-of-magnitude anchor, not a tuning
number.

## 8. What the model computes vs. what it doesn't

- **Computed (L0):** cavity gauge pressure `D.pCav` from tail mode + baffle + external bias; the
  working motor's stall head (½ρ·u_tip²) with rpm droop/stall when sealed; the crown's relief/load
  (`D.crownRelief` / `D.crownLoad` = Q·|ΔP|) and its effective shaft power `D.pwEff`; stored plenum
  energy `D.Estore = V_eff·|ΔP|`; stern regen `D.Pavail` (generator) and stern drive `D.tailDrive`
  (motor); thrust `D.T` = ṁ(v_exit − v), the drag-equalised forward speed `D.v`, ram pressure
  `D.ram = ½ρv²`, the ram-fed plenum pressure `D.pPlen`, and the windmill rpm assist `D.ramRpm`; the
  three acoustic frequencies, with the baffle-dependent effective resonator length (engine-only when
  open, engine + plenum when closed); the intake membrane colour (green suck / red blow / grey
  sealed) and the readout rows.
- **Not computed (yet):** transient fill/vent of the cavity (the model is steady-state), the actual
  wing lift increment from blow/suck, the real cavity mode shapes, and any structural margin on the
  plenums. With the stall head modelled, the sealed-pressure bound is now the motor stalling first —
  flagged as a diagnostic, not integrated into a strength calculation.

## 9. Mapping to the controls

| Control | Param | Effect |
|---|---|---|
| Architecture | `motorType` | printed rim machines vs the STANDARD brushless kit |
| Throttles (main/stern rpm) | `rpmC`/`rpmS` | power state — 0 = unpowered generator, >0 = driven |
| Tail drive | `driveK` | evacuation factor when the stern is powered |
| Baffles | `baffle` | `open` (bleed to wings) / `closed` (sealed, ~2× swing) |
| Plenum volume | `plenumV` | the wing plenum hung on the intakes; sealed-cavity acoustic length |
| Body length | `bodyL` | the duct length — spaces the two motors, sets the cavity |
| Drag area | `dragA` | equivalent drag area — sets the forward speed the thrust buys |
| Pressure bias | `dp` | external perturbation (dive +, climb/gust −) |
| Duct flow | `q` | crown delivery, L/s |

## 10. Printability & assembly audit (fine-tooth-comb)

Every component's mechanical anchor, stated so the device can actually be built:

- **Stators:** both formers glue against their ledges — the crown ledge (z 27.4–28.6) and the stern
  ledge (z 13.4–14.6) are 1.2 mm-tall rings integral to the body wall. 0.2 mm clearance to the
  former base is the glue line.
- **Rotors:** each rotor has exactly one mechanical anchor. The crown carrier now carries a printed
  hub (Ø2.4 bore, bonded to the Ø2 shaft) and its 5 fan blades reach from that hub to the rim —
  the blades ARE the spokes. The stern carrier carries 4 spokes that glue to the screw hub (the
  screw's fixed slice owns the shaft mount). The shafts are Ø2 steel, bought; each spins in an
  MR52ZZ flanged bearing pressed into a Ø5 bore in the fore hub (body) or aft hub (exhaust cone).
  One-shaft: a single Ø2 spool runs fore-hub → crown hub → stern hub → aft hub.
- **Exhaust cone:** twists onto the body's aft rim (spigot + 3 lugs under the helical ledges); its
  aft hub is a short MR52 seat tied into the spigot wall by 4 struts placed ABOVE the screw's swept
  volume — the screw tips pass clear below them.

Findings from the audit, with what was fixed and what to watch when printing:

1. **FIXED — floating exhaust struts.** The old struts ended in open air (outer radius 22.3 vs the
   enclosing wall at 26.3+) and crossed the screw's swept volume. Now: struts at z 8–9.6 span the
   hub to the spigot wall, clear of the screw (which ends at z 7.6). Further hardened: the struts
   now span the hub's FULL height and each twist-lock lug carries a 35° support ramp — no floating
   bosses in the slicer.
2. **FIXED — rotors had no shaft connection.** Carriers were bare rim rings; the rotors floated.
   Hub + blades/spokes added; hubs reamed to the Ø2 shaft; bearing seats reamed to Ø5 (was 2.55,
   an undersized press).
3. **Intake port tops bridge ~20 mm.** The wall ring above each port spans the port's angular
   width; printed joint-end-down that underside is a long flat bridge. Accept the droop (it is
   inside the port, invisible from outside) or chamfer the port tops 45°.
4. **Stator ledges — the crown's is now CHAMFERED.** A 45° bevel on the crown ledge's underside
   prints clean (the glue land on top is unchanged). The stern ledge stays flat — its underside is a
   6.5 mm bridge and the twist-lock ledges sit directly beneath it, so a bevel would collide; use
   support there or accept the bridge.
5. **FIXED — crown carrier blades.** The rotor exports are now BLADES-DOWN: the fan lies on the
   plate and the hub/rim rise from it — no support.
6. **FIXED — stern carrier spokes.** Exported SPOKES-DOWN, and the spoke tips carry a Ø11.6 glue
   ring that bonds onto the screw hub — nothing cantilevers.
7. **FIXED — the VP pitch-stack STL was disconnected reference pieces.** The stern screw export is
   now the COMPLETE print-in-place mechanism (ported from variable-pitch-coupon.html): slice 0 fixed,
   slices 1..n−1 pitching on the Ø2 shaft, key/catch travel stops in a hub band, one printed
   clock-spring per interface, and breakaway posts carrying the thin vanes. The release key exports
   separately (STL release key). The fixed-pitch screw exports as one solid piece and prints
   directly.
8. **Former outer wall 0.7 mm.** 1.75 perimeters at 0.4 mm — borderline; print with a 0.25 nozzle
   or bump the wall to 0.8 mm (adjusts rForm1 by 0.1 mm, still fits the duct).
9. **Screw/strut clearance 0.4 mm.** The screw's last slice ends 0.4 mm above the struts — one
   perimeter of clearance for a part that must never touch. If your printer over-extrudes, shorten
   the screw (vpL) by 1 mm before printing.
10. **Crown hub overhang 0.9 mm.** Below the blade roots the hub hangs 0.9 mm — a small bridge,
    acceptable.
11. **Magnet webs:** crown 3.1 mm (fine); stern 1.4 mm at 22 poles (fine, watch for droop into the
    pockets — print the carriers pocket-up).
12. **Twist-lock ramps** are shallow helices (~25–35° from horizontal) — self-supporting; the lugs
    ride 1.25 mm under the ledges with a 60° twist draw, enough for FDM tolerances.
13. **Wall sections** are 1.2 mm throughout (body, cone, spigot) — 3 perimeters, sound.
14. **External wire channels:** the rail pairs (0.8 × 1.4 mm) and rim/aft-wall troughs stand on the
    outer surface or the flat rim face — self-supporting, no overhang; the connector pads merge
    with them. The body STL carries them, so the exported part routes its own harness.

Known L0 gaps that do not block printing: the rotor–stator gap is modelled as clean air (the real
gap needs the coils to clear the rotor by the magnet-arc tolerance); the carrier-to-shaft bond is a
glue joint (Ø2.4 bore on Ø2 shaft), not a mechanical clamp; and the bearings are flanged so thrust
in either direction lands on the flange face, not on the print.

## 11. Build checklist — everything, accounted for

**Printed parts (export from the page):**
1. **Body** — both stator ledges (the formers glue to them), fore bearing hub, intake ports,
   twist-lock ledges, the **wire exit slots — three per motor** (one per phase lead at the lead
   azimuths, 12.9°/132.9°/252.9°: the crown's in the wall at z 40.5–42.5, clear of the fore struts;
   the stern's at z 13.6–14.5 above the twist ledges, with matching notches through the stern stator
   ledge), and the **external wire channels**: a rail pair up each slot, over the fore rim (crown)
   or down the aft wall (stern), a trough arcing to the connector pad, and the two printed
   **connector pads** (crown at 67.5° on the fore rim, stern at 112.5° above the twist joint). The
   leads never run unsupported — every span is a groove in the body STL. Print joint-end down.
2. **Tail / exhaust cone** — aft bearing hub + struts, twist-lock spigot + lugs. Print exhaust-up.
3. **Crown former** — the winding detail: 18 full-depth posts (34% duty) with inner retention lips,
   and BOTH flanges built as 3 arcs so there are 3 lead-out slots top and bottom **centered on the
   same lead azimuths as the body slots** (the crown's leads exit the top slots, the stern's the
   bottom ones). Wind 6 coils per phase, wye — each coil sits in its window between posts, against
   the outer wall; varnish or pot when done.
4. **Crown rotor** — rim carrier (magnet pockets + webs + shaft hub) + the 5 fan blades in one
   print. **Or** print the **main impeller** alone (hub + 5 blades) and glue it into the carrier.
5. **Stern former** — same winding detail as the crown, sized for the generator winding.
6. **Stern carrier** — the rim ring + 4 spokes that glue to the screw hub.
7. **Stern screw** — the full print-in-place mechanism: fixed slice 0 + the pitching stack (keys/
   catches + one clock-spring per interface + breakaway posts), or the one-piece fixed screw when
   self-pitching is off. **Release key** — the separate cranking tool that cracks the print
   restraints off the plate.
8. **Shaft collars** — 2 printed Ø4.8 × 1.5 mm rings, Ø2.4 bore, glued on the shaft
   against each bearing's inner race.

**Bought parts:**
- **Magnets**: `poles` N52 blocks per motor (`marc × mt × ls` mm) in the carrier pockets, epoxied —
  the rim ring takes the centrifugal load; steel backing rings cut from shim stock (one behind the
  magnets, one thin one behind the winding — optional, ironless works without).
- **Bearings**: 2 × MR52ZZ flanged (2×5×2.5). Press into the Ø5 hub bores **flange toward the
  rotor** — the flange takes the thrust both ways, the collar takes the pull-through.
- **Shafts**: Ø2 steel rod cut to length — crown ≈ 14.5 mm, stern ≈ 13.5 mm. Bond into the rotor
  hub bores (Ø2.4) with epoxy.
- **Wire**: crown — `3 × lenPh` m of Ø`wc`; stern — `3 × lenPh` m of Ø`ws` (the report shows the
  per-phase lengths). 3-phase wye, 6 coils per phase, the leads out through the former's slots.
- ESC/pack per the report's KV and cell count.

**Assembly order:** formers glue onto their ledges (body) → wind and terminate the coils (each
phase lead threads its former's lead slot at r ≈ 20–27 clear of the rotor rim and the retention
lips, rises straight through its own wall slot, and rides the printed channel to the connector
pad — crown leads up over the fore rim, stern leads down through the notched ledge; solder all six
to the ESC harness at the pads) → carriers: magnets epoxied in, impeller glued in (crown) / spokes
glued to the screw hub (stern) → rotors bonded onto their shafts → collars glued against the bearing
races → bearings pressed into the hubs flange-toward-rotor → exhaust cone twisted onto the body
(60° to the stops) → shaft clearances verified (rotors must spin free with the 0.6 mm air gap).

**The spin, mechanically:** each rotor is a rim (magnets) + fan/spokes + hub, one piece with its
shaft; the shaft rides ONE flanged MR52 in the static hub — gravity and the collar pull against the
flange, thrust pushes against it, the glue takes the shear. The stator is a glued former + winding;
the 0.6 mm air gap is the only moving clearance. Nothing else touches.

## 12. The STANDARD brushless kit (the accessible build)

Toggle **STANDARD brushless** in Architecture and the printed machines disappear: two catalogue
outrunners on printed mount kits, each kit a glue ring notched at the lead azimuths + struts + a
motor plate with **3 lead slots**. Orientation follows the airflow: the **crown is a tractor** —
the propeller sits first in the intake and the motor hangs behind it (the audit checks the 15.8 mm
of prop-to-stern-stack clearance and the 1.0 mm can-to-stern-plate gap); the **stern is a pusher**
— motor first, propeller behind at the exhaust (a tall low-KV motor pushes the prop deeper into
the cone; the audit re-checks the cone radius at the prop). Each motor's wires thread its plate
slot straight, then run up (crown, through the notched ring) or out (stern) through the body's
wire slots into the printed channels — the same routing as the printed windings, with nothing
through thin air. Props are bought fixed-pitch 2″/1.57″; the cavity model is identical — the
machines just swap.

**Motor sizing — which end gets the beefy motor.** The crown carries the 65 W motor because its
rating must cover the THRUST duty: 22–30 W of continuous jet power plus bursts. The stern's
"help" is only back-pressure relief when the cavity is under vacuum — a few watts — it never
carries thrust, so the stern's *drive* duty is tiny (matched evacuation is under a watt). But
the stern's *regen* duty wants the beefy motor: I = P/V, and at the few volts a windmilling
catalogue motor makes, the harvest flows at several amps — the low-R, low-KV motor (1505 2500KV
at the defaults) is the one that holds on to any of it. Hence: 1404-class crown, 1505-class
stern.

**Regen — why the kit can't do it passively, and how it can actively.** The pack is 3S (11.1 V)
and the generator must beat it: back-EMF = rpm/KV. The catalogue KV floor in this size class is
~2500–4500, so a windmilling stern (2–8k rpm) makes 1.5–4 V — the ESC's body diodes can never
push current into the pack. The printed machine exists for exactly this: it is wound to
576 rpm/V, so 8,000 rpm makes 13.9 V. The kit's answer is the **ACTIVE** option: the stern runs
through a **4-quadrant ESC** (VESC-class) that actively rectifies and boosts the low back-EMF —
the model accounts for the phase copper (2·R·I²), the motor's current rating, and the converter's
85% — and the price is ~10 g. In the windmill-regen state the model shows the full tradeoff:
the crown pushes against the pressurized cavity (head load), the flow carries a few watts, the
converter returns 1–2 W of it. NONE mode is the honest baseline: windmilling generates nothing.

What the kit gives up versus the printed build: no winding choice, η ~75% motors (the printed
machine runs 93–94% with the same duct cooling), and regen that needs a converter and still
loses the copper. It gains simplicity: buy the motors, print four parts. The optimizer hunts the
kit's own variables (motor picks, prop Øs, duct, ports, rpms, power) under the same power cap and
fit audit. The two mount kits export as STLs (printed joint-end-down), the tail cone loses its
aft hub (no shaft), and the body keeps the same wire slots and channels.
