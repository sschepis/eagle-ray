// extracted from eagleray.html
import { atmosphereAt } from '../core/registries.js';

const P = {
    balance: 1.35, vAir: 18,
    massG: 1550, span: 500, chord: 180,     cgBelow: 95,
    dp: 3000,                                             // D5.5 loop: the core depression the rollup-scale craft needs
    tc: 17.5,                                           // max half-thickness, % of local chord
    leFull: 74,                                         // LE bluntness, 0 = knife edge, 100 = round nose
    n: 2, portOpen: 100, ccGain: 22,
    annot: false,                                       // force arrows + CG marker: analysis, not parts
    motorLen: 74,                                       // blue annulus → end of the exhaust cone
    motorPos: -25,                                      // D5.5 loop: the belly engine rides forward under the wing centre
    motorDrop: 31,                                      // engine axis BELOW the root centreline — belly pod
    podDrop: 6, podR: 24, podWall: 2,                   // the central teardrop pod: depth below camber,
    podMidT: 0.42, podNoseF: 1, podTailR: 0.75, podKeel: 0,  // max radius, wall — plus the fuselage
    fuselageSel: 'standard',                             // D1.8: the swappable center-fuselage package
                                                              // shaping set: max-section station, nose
                                                              // fullness, tail fineness, keel blade
    motorD: 55, ductD: 58,          // D3.1/fit: the nacelle wraps the DUCT, the can only has to pass inside it                                       // D3.1: the shared device motor can diameter (E5550 — D5.5 loop default)
                                                        // max radius, wall thickness (sled hinges on it)
    tailLen: 110, tailW: 22, tailDef: 8, tailAz: 0,
    elevonDef: 0,                                        // D2.7: TE down positive, ±25°
    camTilt: 15,                                         // D4.2: chin camera tilt 0–30°
    // What is drawn. Every part of the airframe can be hidden independently, so an assembly can be
    // inspected the way it is built: skin off to see the passages, passages off to see the collar.
    show: { wing: true, ports: true, duct: true, floor: true, collar: true, nacelle: true,
            motor: true, tail: true, engine: true, avionics: true, wiring: true },
    motorSpec: {},                                      // the device's motor group, so the viewport can draw the real engine
    // CROSS-SECTION. Half view drops one wing (the craft is a mirror pair, so one wing is the whole story);
    // a cut plane then slices whatever is left. `at` is in MODEL mm along the chosen axis.
    cut: { half: false, halfFlip: false, axis: 'off', at: 55, flip: false },
    // GATE EDITS. Keyed "<duct id>|<gate index>" → the gate's four corners as absolute mm. Present only for
    // gates the user has actually moved; everything else stays derived, so a nudge here does not freeze the
    // rest of the routing.
    gateEdits: {},
    // GATES DROPPED BY HAND, keyed "<duct id>" → array of original gate indices. A drop is stored against the
    // gate's index in the fully-derived list, so deleting one never renumbers the edits on the others.
    gateDrops: {},
    // PLENUM BOUNDS MOVED BY HAND, keyed "<channel>|<box index>" → [ax0, ax1, t0, t1] in planform units.
    // Only the FOOTPRINT is stored: a chamber's roof and floor always come from the wing's own loft, so a
    // dragged bound moves in span and chord and its height simply tracks just under the skin.
    boxEdits: {},
    // DUCT BOUNDS DRAWN BY HAND: [{surf: 1|-1, box: [ax0, ax1, t0, t1], sector: n|null}]. Drawn by dragging
    // on the skin from above/below (or out of a ring sector), rendered exactly like plenum chambers — the
    // vertical extent always comes from the wing band, never from the drawing.
    drawn: [],
    portsTop: [], portsBot: [], ghost: false,
};
// FIXED by the engine this airframe wraps — kenodyne2 owns these, and they are not manta controls.
// They were sliders until the wing rewrite made them irrelevant to the physics here; leaving them in
// P would advertise a tunability that no longer exists.
const ENG = {
    get r(){ return Math.max(P.motorD/2 + 3, P.ductD/2 + 3); },   // the fitted engine's duct + fairing wall
    len: () => P.motorLen,                              // the barrel only — see P.motorLen
    zRef: () => WING.zRootLE() - P.chord*0.42,          // fixed station, so growing the root chord
    zMouth: () => ENG.zRef() - P.motorPos,              // doesn't drag the motor aft with it
    zAft: () => ENG.zMouth() - ENG.len(),               // exhaust, aft of everything
    yAxis: () => -P.motorDrop,                          // the whole engine rides below the centreline
    // How much of the barrel the wing root still has to swallow. A belly pod hangs in free air, so
    // the centre-body bulge relaxes as the motor drops out from under the skin.
    bury: () => 1 - 0.5*Math.min(1, P.motorDrop/ENG.r)
};
const DEF = JSON.parse(JSON.stringify(P));
const RHO_A = atmosphereAt(0).rho;
const WING = {
    // ONE CONTINUOUS PLANFORM. The root chord runs aft far enough to FAIR OVER the intake mouth, so
    // from above the craft reads as a single wing and no engine opening shows through the notch. It is
    // derived, not a fixed fraction: move the motor and the centre-body follows to keep it covered.
    rootChord: () => Math.max(P.chord*0.62, WING.zRootLE() - (ENG.zMouth() - 10)),
    zRootLE: () => P.chord*0.60,                        // the wing leads
    zRootTE: () => WING.zRootLE() - WING.rootChord(),
    zLE: ax => WING.zRootLE() - P.chord*0.72*Math.pow(ax, 1.15),
    // Root notch, full chord by ~28% span, then the usual taper to the tip.
    chord: ax => WING.rootChord() + (P.chord*1.02 - WING.rootChord())*Math.min(1, ax/0.28)
                 - P.chord*0.42*Math.pow(ax, 1.9),
    gull: ax => -(P.span/2)*0.115*Math.sin(Math.PI*Math.min(1, ax*0.80)),
    thick: ax => Math.max(1.1, WING.chord(ax)*(P.tc/100)
                 + ENG.r*1.05*ENG.bury()*Math.pow(Math.max(0, 1 - ax/0.62), 1.5)),
    // Nose exponent: how fast the loft climbs to full thickness off the LE. Small = blunt/round,
    // large = knife edge. 74% fullness reproduces the 0.62 this file was drawn with.
    noseExp: () => 1.25 - 0.0085*P.leFull,
    // ── 2 · THE SKIN SURFACE ITSELF ──
    // Lofted offset at chordwise fraction t. The port strips were placed against MAXIMUM half-thickness
    // while drawn at 7% chord, where the loft has only reached 64% of it — so they hung up to 2.5 mm
    // off the leading edge instead of being recessed into it. Third defect in this file from a
    // duplicated profile expression, so it lives here and both callers use it.
    skinOff: (ax, t) => WING.thick(ax)*0.5*Math.pow(Math.sin(Math.PI*Math.pow(t, WING.noseExp())), 0.78),
    xRoot: () => ENG.r*1.02,                            // the band IS the leading edge: root to tip
    xTip: () => P.span*0.47,                            // ...out to 94% semispan, off the thin tip only
    bandW: () => WING.xTip() - WING.xRoot(),
    // Chordwise extent of the slot, as a fraction of local chord. Sharp-edged on purpose: a smooth
    // dimple is not a slot, and the loft resolution below is set to hold this edge.
    // Chordwise sample positions, clustered at the LE. Shared by the skin loft and the slot, so the
    // band can be snapped to real rows rather than falling between them.
    tRows: 34,
    tAt: j => Math.pow(j/WING.tRows, 1.9),              // dense near t=0, sparse aft
    // Slot lips, SNAPPED to sample rows: [row 3, row 8] of 34 → ~0.008..0.055 of chord, four rows of
    // floor between them, so the recess has a floor and two walls.
    jSlot: [3, 8],
    tSlot: [Math.pow(3/34, 1.9), Math.pow(8/34, 1.9)],
    slotDepth: () => 3.2,                               // deep enough to read, and to duct through
    // The recess floor's offset from the camber line at (ax, t) — EXACTLY the expression the skin loft
    // uses, clamp for clamp. Anything that has to meet the floor (the mouth box) reads it from here, so
    // there is one definition of where that surface is.
    slotFloorOff: (ax, t) => Math.max(0.35, WING.skinOff(ax, t)
                             - Math.min(WING.slotDepth(), WING.skinOff(ax, t)*0.8)),
    // Local leading-edge sweep, so slots, floors and flaps all lie ALONG the edge.
    sweepAt: ax => Math.atan2(P.chord*0.72*1.15*Math.pow(Math.max(1e-4, ax), 0.15), P.span/2),
    // Which station a spanwise position belongs to, or -1 if it is off the ported band.
    stationAt: (ax, N) => {
        const S = P.span/2, x0 = WING.xRoot(), wSt = WING.bandW()/N;
        const k = Math.floor((ax*S - x0)/wSt);
        return (k < 0 || k >= N) ? -1 : k;
    },
    // Every port location is recessed whether the flap is open or shut — the slot is geometry, the
    // flap position is state. That keeps the exported skin independent of the control setting.
    recess: (ax, t, N) => {
        if (t < WING.tSlot[0] - 1e-9 || t > WING.tSlot[1] + 1e-9) return 0;   // from the LE, so it follows the sweep
        const k = WING.stationAt(ax, N);
        if (k < 0) return 0;
        const S = P.span/2, x0 = WING.xRoot(), wSt = WING.bandW()/N;
        const f = (ax*S - x0)/wSt - k;                   // 0..1 across the station
        if (f < 0.06 || f > 0.94) return 0;              // leave a rib between neighbouring slots
        // Never cut past the local skin: on a thin or sharp-nosed section the full 3.2 mm would punch
        // through the profile, so the slot keeps a floor at 20% of the local half-thickness.
        return Math.min(WING.slotDepth(), WING.skinOff(ax, t)*0.8);
    },
};
const HULL = { zNose: () => WING.zRootLE(), zExhaust: () => ENG.zAft() };
// WING PORT LABEL: the side letter (P port / S starboard) plus a number 1..2N counted top-down — upper
// surface inboard→outboard first, then the lower surface inboard→outboard. For N=2: P1 inner-top, P2
// outer-top, P3 inner-bottom, P4 outer-bottom.
//
// A port's number is NOT the number of the ring sector it feeds. On the upper surface they coincide; on the
// lower they are swapped (P3 → ring 4, P4 → ring 3), because the sectors' angular order runs opposite to the
// stations' lateral order down there — see DUCT.sectorFor. Ask sectorFor which sector a port feeds; never
// infer it from the label.
const portLabel = (side, sgn, i, N) => (side < 0 ? 'P' : 'S') + (sgn > 0 ? i + 1 : N + i + 1);
// Where the secondary air actually goes: spanwise inboard through the wing, to the engine's
// inter-rotor volume at mid-body. The tap has to sit BEHIND the crown and AHEAD of the stern screw —
// same placement as kenodyne2's side slot, which is what this plenum is.
const DUCT = {
    zTap: () => ENG.zMouth() - ENG.len()*0.45,          // mid-barrel: well clear of the intake mouth,
    rIn: () => ENG.r + 0.8,                             // so nothing crowds the air going in
    rOut: () => ENG.r + 10.5,                           // outside of the mount collar
    rMid: () => (DUCT.rIn() + DUCT.rOut())/2,
    half: () => 9,                                      // half the collar's axial length
    rFair: () => DUCT.rOut() + 4,                       // the nacelle fairing's outer radius
    // The upper limit of anything that hangs off the engine: the wing's own upper skin. A belly pod is
    // allowed to bulge downward as far as it must, but it may never break the top surface — from above the
    // craft is one wing. Returns +Infinity where there is no wing overhead.
    yCap: (x, z) => {
        const S = P.span/2, ax = Math.min(0.98, Math.abs(x)/S);
        const t = (WING.zLE(ax) - z)/WING.chord(ax);
        if (t < 0 || t > 1) return Infinity;
        const so = WING.skinOff(ax, t);
        // Only where the wing is a SUBSTANTIAL body. Near the trailing edge it tapers to a fraction of a
        // millimetre, and a nacelle is supposed to fair over that sliver, not duck under it — capping
        // against a 0.3 mm trailing edge would pinch the pod shut for no structural reason.
        if (so < 7) return Infinity;
        return WING.gull(ax) + so - 0.4;
    },
    rDive: () => DUCT.rOut() + 2,                       // where a run may leave the skin: always well
                                                        // inside the fairing, so it cannot graze its rim
    tube: 4.6,
    rMan: () => ENG.r + 2.4,
    // SECTOR LAYOUT — the ring is divided into 2N sectors per side, counted TOP-DOWN. Sector k (1..2N) sits
    // at azimuth π/2 − (k−½)·(π/2N), so k=1 is top dead centre and k=2N is bottom. The webs on the ring's
    // horizontal midplane split the upper and lower halves.
    //
    // A sector is (90°/N) wide, so with two stations per surface it is a full 45° — half the ring's quadrant.
    //
    // WHICH SECTOR A WING PORT FEEDS — and the lower pair is CROSSED. Sectors are numbered by ANGLE from the
    // top, but a duct's problem is LATERAL: how far out in x its mouth is, and how far out in x the sector it
    // must reach is. On the upper half those agree — sector 1 sits at 67.5° (small |x|, like the inboard
    // station) and sector 2 at 22.5° (large |x|, like the outboard). On the lower half the angle keeps
    // sweeping down while x comes back in, so the order INVERTS: sector 3 is at −22.5° (large |x|) and
    // sector 4 at −67.5° (nearly under the axis). Numbering the lower ports the same way — P3 → sector 3,
    // P4 → sector 4 — therefore handed the inboard station a far-outboard target and the outboard station a
    // target under the centreline: both lower collectors had to swap sides on the way aft, so they kinked
    // around each other and swept across the bore, which is exactly what the render showed.
    //
    // So the lower half is reversed: k = 2N − i. P3 → sector 4, P4 → sector 3. Each lower run now travels to
    // the sector already on its own side of the wing and arrives without crossing anything, including the
    // intake mouth. The upper half is unchanged — it was never crossed.
    sectorFor: (i, N, sgn) => sgn > 0 ? i + 1 : 2*N - i,
    azOf: (side, i, N, sgn) => {
        const step = (Math.PI/2)/N;
        const k = DUCT.sectorFor(i, N, sgn);         // sector number, top-down (1..2N)
        const a0 = Math.PI/2 - (k - 0.5)*step;       // starboard azimuth, signed (negative below the midplane)
        return side > 0 ? a0 : Math.PI - a0;         // port side mirrors across the x axis
    },
    // The rib between neighbouring sectors is the WALL between two passages that must never merge, so it is
    // sized as a wall: 0.86 of the sector leaves ~3.4 mm at the port's radius. At 0.94 it was 1.5 mm — which
    // is what showed up as the upper and lower groups "passing 1.5 mm apart": not a routing failure, the rib
    // itself, and too thin to survive slicing as two separate voids.
    sectorHalf: N => ((Math.PI/2)/N)*0.5*0.86,           // half-angle of one sector, less its rib
};

export { P, ENG, WING, DUCT, HULL, DEF, RHO_A, portLabel };
