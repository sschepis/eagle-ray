// ─────────────────────────────────────────────────────────────────────────────
// EAGLE RAY AIRFRAME → PRINTABLE SOLIDS (Step 4, first increment)
//
// Canonical closed solids {V: Float32Array, I: Uint32Array} in the eagle-ray
// model frame (mm: +x span, +y up, +z chord), built from lib/solid primitives
// plus raw vertex grids copied 1:1 from build.js / geometry/floor.js with
// THREE stripped. No THREE anywhere in this module.
//
// PARTS (each verified watertight via manifold-3d in src/core/export-drone.js):
//   · wing-skins    hollow loft shells (tWall walls, LE slot recesses carried on the
//                   outer surface), root cut at the nacelle fairing's rim
//   · motor-pod     closed revolveZ of build3D's engine lathe profile (ENG.r,
//                   P.motorLen, bore, exhaust ring) + a print closure of the bore
//   · nacelle       closed revolveZ of build3D's nacelle section (DUCT.rFair
//                   profile), inner wall closing the barrel passage
//   · collar        mount ring + back plate (polyRing) + 2 radial webs (box) +
//                   8 arc sector bosses + 8 sector throats (sectorShell)
//   · tail-vane     straight prism (prismZ) deflected by P.tailDef/P.tailAz +
//                   ball-joint socket (revolveZ semicircle)
//   · floor-plates  floorPlate() grid (both halves), inboard root edge capped
//   · plenum-boxes  plenumBox() chambers (both sides) + wallPlate() ribs, from
//                   the derived chamber layout (chamber aft faces stay sealed
//                   until the run through-cut lands — see duct-runs)
//   · duct-runs     the straight-shot collectors as rectangular tube walls:
//                   gate-rect bore open at both ends, 1.6 mm wall, genus-1
//   · mouth-walls   the intake vestibules as printed walls: two eased side
//                   walls funnelling slot span → feed width, plus the fore
//                   wall under the LE (roof = slot floor / chamber roof rule;
//                   the vestibule's roof and floor are the skin and the plate)
//   · port-flaps    the slot covers, printed CLOSED: 1.4 mm leStrip bodies,
//                   aft lip on the hinge line (bores wait for D2 actuators)
//
// The wing-skins part cuts the slot bands THROUGH (rim-sealed openings joining
// the outer and cavity surfaces), so air genuinely enters at the slots and the
// mouth walls carry it to the chambers.
//
// VISUAL-ONLY EXCLUSIONS — these are OPEN surfaces (no thickness), not solids,
// so they cannot be made manifold and are excluded from the print path:
//   · port strips/flaps  leStrip(): open strip surface riding the slot band
//   · motor internals    bore/rotor/exhaust cones in build3D: open dark fills
//
// APPROXIMATIONS vs build3D (visual-only → print-solid, listed deliberately):
//   1. wing-skins: split into camber-parted half-shells (D1.4) with the root rib
//      at the fairing rim (rFair); the floor plate is the parting part between
//      the halves and is trimmed to fit inside the cavity.
//   2. motor-pod: the bore is closed with a tapered inner wall (0.80R at the
//      bore → 0.70R at the exhaust mouth); build3D leaves the bore open and
//      fills it with the rotor/cones.
//   3. nacelle: now the same clamped construction as build3D — a swept tube
//      whose outer ring clamps to DUCT.yCap — instead of a proud revolve. The
//      front face remains a straight r+1.0 bore wall (open annulus in build3D).
//   4. collar: build3D's ring cylinder is open at the front; the revolve closes
//      that annulus (the bosses stand on it). The back plate gets 1.2 mm of
//      print thickness. Bosses/throats are exact annular-sector copies of the
//      secSweep arcs (sectorShell reproduces the arc-swept rectangle exactly).
//   5. tail-vane: constant-section straight vane (build3D tapers it, w and th
//      scale with (1-t)); socket ball joint kept at R*0.20.
//   6. floor-plates: build3D's floorPlate leaves the inboard (root) edge open
//      between the two half-plates; the edge is capped here so each half is a
//      closed solid.
//   7. plenum-boxes: derivable purely from the spec — chamber footprints from
//      the station layout (tRoom search, WALLT ribs, sealed aft walls: the
//      collector runs are open loft tubes, excluded from print) with P.boxEdits
//      honoured; port side built via the mirrored sgnX inputs exactly as build3D mirrors.
// ─────────────────────────────────────────────────────────────────────────────

import { revolveZ, box, polyRing, sectorShell, prismZ, fixWinding, transXY, rotZ, mirrorZ } from '../lib/solid.js';
import { stock, actuator, battery, esc, camera, flightController } from '../core/registries.js';
import { DEF } from './model.js';

// ───────────── Derived-parameter model (local mirror of src/eagle-ray/model.js) ─────────────
// model.js closes ENG/WING/DUCT over its own module-level P (mutated by the live
// app). The spec-driven export must not touch that state, so the derived model is
// mirrored here over a local P = defaults(DEF) + spec.airframe. Math is copied
// verbatim; keep in sync with model.js.
function mkModel(spec){
    const ap = (spec && typeof spec === 'object' && spec.airframe) || {};
    const mp = (spec && typeof spec === 'object' && spec.motor) || {};
    const P = Object.assign({}, DEF, ap);
    // D3.1: the device's selected motor re-fits the barrel — but a toy motor (< 14 mm
    // can) does not drive a full manta build; below that the A2212 default stands.
    if (mp.motorD >= 14) P.motorD = mp.motorD;
    if (mp.ductD >= 30) P.ductD = mp.ductD;           // the fitted engine's duct sets the barrel
    if (mp.bodyL >= 60) P.motorLen = mp.bodyL;        // ...and its body length is the barrel run
    const ENG = {
        r: Math.max(P.motorD/2 + 3, (P.ductD || 58)/2 + 3),   // fitted duct (or can) + fairing wall
        len: () => P.motorLen,
        zRef: () => WING.zRootLE() - P.chord*0.42,
        zMouth: () => ENG.zRef() - P.motorPos,
        zAft: () => ENG.zMouth() - ENG.len(),
        yAxis: () => -P.motorDrop,
        bury: () => 1 - 0.5*Math.min(1, P.motorDrop/ENG.r),
    };
    const WING = {
        rootChord: () => Math.max(P.chord*0.62, WING.zRootLE() - (ENG.zMouth() - 10)),
        zRootLE: () => P.chord*0.60,
        zRootTE: () => WING.zRootLE() - WING.rootChord(),
        zLE: ax => WING.zRootLE() - P.chord*0.72*Math.pow(ax, 1.15),
        chord: ax => WING.rootChord() + (P.chord*1.02 - WING.rootChord())*Math.min(1, ax/0.28)
                     - P.chord*0.42*Math.pow(ax, 1.9),
        gull: ax => -(P.span/2)*0.115*Math.sin(Math.PI*Math.min(1, ax*0.80)),
        thick: ax => Math.max(1.1, WING.chord(ax)*(P.tc/100)
                     + ENG.r*1.05*ENG.bury()*Math.pow(Math.max(0, 1 - ax/0.62), 1.5)),
        noseExp: () => 1.25 - 0.0085*P.leFull,
        skinOff: (ax, t) => WING.thick(ax)*0.5*Math.pow(Math.sin(Math.PI*Math.pow(t, WING.noseExp())), 0.78),
        xRoot: () => ENG.r*1.02,
        xTip: () => P.span*0.47,
        bandW: () => WING.xTip() - WING.xRoot(),
        tRows: 34,
        tAt: j => Math.pow(j/WING.tRows, 1.9),
        jSlot: [3, 8],
        tSlot: [Math.pow(3/34, 1.9), Math.pow(8/34, 1.9)],
        slotDepth: () => 3.2,
        slotFloorOff: (ax, t) => Math.max(0.35, WING.skinOff(ax, t)
                                 - Math.min(WING.slotDepth(), WING.skinOff(ax, t)*0.8)),
        stationAt: (ax, N) => {
            const S = P.span/2, x0 = WING.xRoot(), wSt = WING.bandW()/N;
            const k = Math.floor((ax*S - x0)/wSt);
            return (k < 0 || k >= N) ? -1 : k;
        },
        recess: (ax, t, N) => {
            if (t < WING.tSlot[0] - 1e-9 || t > WING.tSlot[1] + 1e-9) return 0;
            const k = WING.stationAt(ax, N);
            if (k < 0) return 0;
            const S = P.span/2, x0 = WING.xRoot(), wSt = WING.bandW()/N;
            const f = (ax*S - x0)/wSt - k;
            if (f < 0.06 || f > 0.94) return 0;
            return Math.min(WING.slotDepth(), WING.skinOff(ax, t)*0.8);
        },
    };
    const DUCT = {
        zTap: () => ENG.zMouth() - ENG.len()*0.45,
        rIn: () => ENG.r + 0.8,
        rOut: () => ENG.r + 10.5,
        rMid: () => (DUCT.rIn() + DUCT.rOut())/2,
        half: () => 9,
        rFair: () => DUCT.rOut() + 4,
        // the one ceiling on anything hung off the engine: the wing's own upper skin
        // (mirror of model.js DUCT.yCap — keep in sync)
        yCap: (x, z) => {
            const S = P.span/2, ax = Math.min(0.98, Math.abs(x)/S);
            const t = (WING.zLE(ax) - z)/WING.chord(ax);
            if (t < 0 || t > 1) return Infinity;
            const so = WING.skinOff(ax, t);
            if (so < 7) return Infinity;
            return WING.gull(ax) + so - 0.4;
        },
        // Lower half reversed — see DUCT.sectorFor in model.js for why. The collar bosses below sweep every
        // (i, sgn) pair, so the set of azimuths is the same either way; this is kept in step so the two
        // definitions cannot drift once anything else reads it.
        sectorFor: (i, N, sgn) => sgn > 0 ? i + 1 : 2*N - i,
        azOf: (side, i, N, sgn) => {
            const step = (Math.PI/2)/N;
            const k = DUCT.sectorFor(i, N, sgn);         // sector number, top-down (1..2N)
            const a0 = Math.PI/2 - (k - 0.5)*step;
            return side > 0 ? a0 : Math.PI - a0;
        },
        sectorHalf: N => ((Math.PI/2)/N)*0.5*0.86,
    };
    return { P, ENG, WING, DUCT };
}

// ───────────── Floor-band functions (mirror of geometry/floor.js, THREE-free) ─────────────
export function floorHalf(m, ax, t){
    return Math.max(1.0, 0.12*m.WING.skinOff(ax, t));
}
function roofAt(m, ax, t){
    return Math.max(0.2, m.WING.skinOff(ax, t) - Math.max(1.1, m.WING.recess(ax, t, m.P.n))) - 0.12;
}

// ───────────── Local rigid transforms (lib/solid has rotZ/mirrorZ only) ─────────────
export function rotX(s, ang){
    const c = Math.cos(ang), n = Math.sin(ang);
    for (let i = 0; i < s.V.length; i += 3){
        const y = s.V[i+1], z = s.V[i+2];
        s.V[i+1] = y*c - z*n;
        s.V[i+2] = y*n + z*c;
    }
    return s;
}

// ───────────── motor-pod: closed revolve of build3D's engine lathe profile ─────────────
function motorPod(m){
    const { P, ENG } = m;
    const R = ENG.r, L = ENG.len(), zA = ENG.zAft(), zM = ENG.zMouth(), yE = ENG.yAxis();
    const prof = [
        [R*0.58, zA],                       // exhaust mouth
        [R*0.74, zA + L*0.16],
        [R*0.94, zA + L*0.52],              // barrel
        [R*1.00, zM - L*0.10],
        [R*1.00, zM],                       // intake lip
        [R*0.80, zM - 1.6],                 // lip rolls INWARD into the bore
        [R*0.80, zM - L*0.30],              // bore
        [R*0.70, zA],                       // print closure: tapered bore wall down to the exhaust
    ];                                      // loop closes [0.70R, zA] → [0.58R, zA]
    const s = revolveZ(prof, 48);
    transXY(s, 0, yE, 0);
    return s;
}

// ───────────── nacelle: fairing tube with its UPPER SIDE CLAMPED to the wing skin ─────────────
// Not a revolve any more: a revolved drum stood up to 5 mm proud of the upper skin near the
// root TE — exactly the "one wing from above" violation build3D's grid nacelle avoids. The
// print nacelle is now the same construction: a swept tube (outer fairing ring, inner bore
// wall, annular end caps) whose outer ring clamps every point to DUCT.yCap, so below the
// wing it is a full-radius belly pod and under the skin it follows the skin.
function nacelle(m){
    const { ENG, DUCT } = m;
    const yE = ENG.yAxis();
    const zT2 = DUCT.zTap(), zF2 = zT2 + DUCT.half(), zB2 = zT2 - DUCT.half();
    const rf = DUCT.rFair(), rB = ENG.r + 1.0;
    // outer meridian (breakpoints exactly, spans subdivided), aft cone → barrel fairing
    const prof = [[ENG.r + 1.2, zB2 - 16], [rf*0.72, zB2 - 7], [rf, zB2 - 1], [rf, zF2 + 58]];
    const zs = [], rs = [];
    for (let p = 0; p < prof.length - 1; p++){
        const [r0, z0] = prof[p], [r1, z1] = prof[p + 1];
        const n = Math.max(1, Math.round(Math.abs(z1 - z0)/4));
        for (let k = 0; k < n; k++){
            const f = k/n;
            zs.push(z0 + (z1 - z0)*f); rs.push(r0 + (r1 - r0)*f);
        }
    }
    zs.push(prof[prof.length - 1][1]); rs.push(prof[prof.length - 1][0]);
    const NZ = zs.length - 1, NA = 48, V = [], I = [];
    for (let k = 0; k <= NZ; k++){
        for (let a = 0; a < NA; a++){                    // outer ring, clamped to the skin
            const th = 2*Math.PI*a/NA;
            const x = rs[k]*Math.cos(th);
            const y = Math.min(yE + rs[k]*Math.sin(th), DUCT.yCap(x, zs[k]));
            V.push(x, y, zs[k]);
        }
        for (let a = 0; a < NA; a++){                    // bore ring (never reaches the skin)
            const th = 2*Math.PI*a/NA;
            V.push(rB*Math.cos(th), yE + rB*Math.sin(th), zs[k]);
        }
    }
    const O = (k, a) => k*NA*2 + (a%NA), B = (k, a) => k*NA*2 + NA + (a%NA);
    const quad = (a, b, c, d) => I.push(a, b, c, a, c, d);
    for (let k = 0; k < NZ; k++) for (let a = 0; a < NA; a++){
        quad(O(k, a), O(k, a + 1), O(k + 1, a + 1), O(k + 1, a));          // fairing wall
        quad(B(k + 1, a), B(k + 1, a + 1), B(k, a + 1), B(k, a));          // bore wall
    }
    for (let a = 0; a < NA; a++){
        quad(B(0, a), B(0, a + 1), O(0, a + 1), O(0, a));                  // aft annulus
        quad(O(NZ, a), O(NZ, a + 1), B(NZ, a + 1), B(NZ, a));              // fore annulus
    }
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}

// ───────────── collar: mount ring + back plate + webs + sector bosses/throats ─────────────
function collar(m){
    const { P, ENG, DUCT } = m;
    const yE = ENG.yAxis();
    const N = Math.max(2, Math.round(P.n) || 2);
    const zTap = DUCT.zTap(), rIn = DUCT.rIn(), rOut = DUCT.rOut(), rMid = DUCT.rMid();
    const zF = zTap + DUCT.half(), zB = zTap - DUCT.half();
    const solids = [];
    // the annulus ring: rectangular revolved section rIn..rOut over zB..zF
    solids.push(revolveZ([[rIn, zB], [rOut, zB], [rOut, zF], [rIn, zF]], 48));
    // the back plate: 1.2 mm printed thickness, sitting aft of zB
    solids.push(polyRing(48, rIn, rOut, zB - 1.2, zB, 0));
    // two radial webs at 0 and π: the plenum's upper/lower split
    for (const aw of [0, Math.PI])
        solids.push(rotZ(box(rIn, rOut, -0.9, 0.9, zTap - (zF - zB)*0.48, zTap + (zF - zB)*0.48), aw));
    // ARC BOSS SWEEP (build3D secSweep): raised sector pad + arc throat per duct
    const hAng = DUCT.sectorHalf(N);
    for (const side of [-1, 1]){
        for (let i = 0; i < N; i++){
            for (const sgn of [1, -1]){
                const az = DUCT.azOf(side, i, N, sgn);
                // boss: arc(rMid, zF + 0.9, 1), hw=(rOut-rIn)*0.5 radial, ht=2.1 axial
                solids.push(sectorShell(zF - 1.2, zF + 0.9, az - hAng, az + hAng, () => rOut, rOut - rIn));
                // throat: arc(rMid, zF - 4.4, 0.90), hw=(rOut-rIn)*0.42 radial, ht=4.6 axial
                solids.push(sectorShell(zF - 9.0, zF + 0.2, az - hAng*0.9, az + hAng*0.9,
                                        () => rMid + (rOut - rIn)*0.42, (rOut - rIn)*0.84));
            }
        }
    }
    for (const s of solids) transXY(s, 0, yE, 0);
    return solids;
}

// ───────────── tail-vane: straight prism vane on a ball-joint socket ─────────────
// D2.5 actuation: TWO ES9051 submicro servos on a shelf below the jet radius. The
// azimuth servo drives the hub's capstan drum through a wrapped line (ratio armLen/drumR
// = 6/4 — the drum is the ring's winch); the tilt servo drives a 10 mm lever on the
// hub via pushrod. The hub (drum + lever) sits aft of the ball, IN the jet — jet vanes
// must; the parts align with the flow and the torque gate checks them at max efflux.
function tailVane(m){
    const { P, ENG } = m;
    const R = ENG.r, yE = ENG.yAxis(), zA2 = ENG.zAft();
    const d = P.tailDef*Math.PI/180, ph = P.tailAz*Math.PI/180;
    const w = P.tailW*0.5, th = 1.1;                // root half-width / half-thickness (build3D)
    const vane = prismZ([[-w, -th], [w, -th], [w, th], [-w, th]], P.tailLen);
    mirrorZ(vane, 0);                               // blade extends AFT of the pivot
    rotX(vane, d);                                  // deflect into the jet: (0,0,−1) → dirT
    rotZ(vane, -ph);
    transXY(vane, 0, yE, zA2);
    const rS = R*0.20, prof = [];                   // the socket: sphere at the pivot
    for (let k = 0; k <= 12; k++){
        const th2 = Math.PI*k/12;
        prof.push([rS*Math.sin(th2), zA2 - rS*Math.cos(th2)]);
    }
    const socket = revolveZ(prof, 32);
    transXY(socket, 0, yE, 0);
    const parts = [vane, socket];
    // ─── the actuation hub: azimuth capstan drum + tilt lever, aft of the ball ───
    {
        const drum = revolveZ([[0, zA2 + 2], [4, zA2 + 2], [4, zA2 + 9], [0, zA2 + 9]], 24);
        transXY(drum, 0, yE, 0);
        parts.push(drum);
        // tilt lever: radial arm DOWN from the hub (pushrod from the shelf servo below)
        const lev = box(-1.2, 1.2, yE - 10, yE - 2, zA2 + 3, zA2 + 5);
        parts.push(lev);
        // servo shelf under the jet radius, two ES9051 pockets side by side (spanwise)
        const sv = actuator('SV_ES9051');
        const L = sv ? sv.dimsMm[0] : 19.8, W2 = sv ? sv.dimsMm[1] : 8, H = sv ? sv.dimsMm[2] : 16.5;
        const yT0 = yE - R - 4, zT0 = zA2 - 2;
        parts.push(box(-16, 16, yT0, yT0 + 2, zT0 - 12, zT0 + 14));
        for (const cx of [-9.5, 9.5]){
            parts.push(box(cx - L/2 - 1, cx + L/2 + 1, yT0 + 2, yT0 + 2 + H + 1, zT0 - W2/2 - 1, zT0 + W2/2 + 1));
            parts.push(box(cx - L/2 - 1, cx - L/2, yT0 + 2, yT0 + 2 + H + 1, zT0 - W2/2 - 1, zT0 + W2/2 + 1));
            parts.push(box(cx + L/2, cx + L/2 + 1, yT0 + 2, yT0 + 2 + H + 1, zT0 - W2/2 - 1, zT0 + W2/2 + 1));
            // 6 mm arm at the closed angle for this axis (printed; hole drilled)
            const arm = box(cx - 1.5, cx + 1.5, yT0 + 2 + H + 1, yT0 + 2 + H + 2.5, zT0 + 3, zT0 + 9);
            parts.push(arm);
        }
    }
    return parts;
}

// ───────────── elevons (D2.7): the TE control band, shared by shells and bodies ─────────────
// One control surface per wing on the empty trailing-edge band aft of the plenums: hinge
// at 80 % chord (the aft chamber ends at 74 %, so the bay clears every duct), outboard
// span for roll arm. These numbers are the single statement both the shell cutouts and
// the elevon bodies read — keep the build.js hinge-seam markers in step.
export function elevonBand(){ return { e0: 0.55, e1: 0.90, tH: 0.80 }; }
// The elevon body: a full-thickness closed grid riding the wing's own surfaces, 0.4 mm
// of hinge/side clearance inside its bay and a hair (0.1 mm) under the shell surface.
// Hinge bores wait for D2's actuator selection, like the port flaps.
// HINGE HARDWARE (D2.2): a barrel knuckle — annular solid, axle along the span, bore from
// the stock registry. The fixed and moving halves of a hinge share one hinge line; the
// pin (cut to length from the same stock entry) threads both.
// ONE wall statement each for the shells and the duct tubes. The structure and
// kinematics gates, the floor plate and the health metrics all read these — restating
// the numbers there is how a printed part and its check silently diverge.
// (D5.5 loop: 1.6 → 1.2 mm — the D1.5 margins were MS ≈ 2000+, so the skins were
// absurdly over-strong; the thinner wall is the biggest single mass lever.)
export const SHELL_WALL = 1.2;
export const DUCT_WALL = 1.6;
// The shells' two sheet offsets at (ax, t): outer follows the visual skin (recess and
// all), inner is one wall further in with its own 0.2 mm clamp. wingSkinShell, the
// floor plate, the hinge line and the structure gate all read THIS — the half-shell
// parting fit is only as good as their agreement.
export function shellSheets(WING, ax, t, N2){
    const so = Math.max(0.35, WING.skinOff(ax, t) - WING.recess(ax, t, N2));
    const si = Math.max(0.2, so - SHELL_WALL);
    return { so, si };
}
// The servo tray's own numbers, and the arm-pivot height they stack up to — the D2.4
// kinematics sweep must swing the arm about the point servoBays actually prints.
export const SERVO_TRAY = { tS: 0.30, wall: 1.6 };
export function servoArmPivotY(m, ax){
    const sv = actuator('SV_HK5330');
    const W = sv ? sv.dimsMm[1] : 8;
    return m.WING.gull(ax) + floorHalf(m, ax, SERVO_TRAY.tS) + SERVO_TRAY.wall + W + 1.5;
}
// The flap pushrod horn, stated ONCE for the printed part (portFlaps) and the D2.4
// sweep: a HORN_08 plate standing 0.7–2.9 mm inside the flap's surface AT THE HOLE'S
// OWN CHORD STATION (the flap skin there is the wing skin — not the hinge-height
// skin), hole at 20 % of the flap chord aft of the forward lip.
export function flapHornPoint(m, axH, sgn){
    const { WING } = m;
    const tA = WING.tSlot[0], tB = WING.tSlot[1];
    const tHole = tA + (tB - tA)*0.20;
    const yFlap = WING.gull(axH) + sgn*WING.skinOff(axH, tHole);
    const zHorn = WING.zLE(axH) - WING.chord(axH)*tHole;
    return { yFlap, zHorn, yHole: yFlap - sgn*1.8 };
}

// ───────────── flap linkage (D2.4 PASS 2): the floor bellcrank ─────────────
// PASS 1's direct pushrod failed its own sweep: the horn hole (at the LE) and the
// servo arm (at 30 % chord) sit ~49 mm apart fore-aft, so the ~0.9 mm horn dip
// reached the arm through a 10° pushrod — 2.1° of arm for full flap travel, which
// servo slop eats. PASS 2 inserts a printed BELLCRANK on a floor post at the flap
// station: its short output arm takes the horn dip through a near-vertical pushrod
// (coupling ~1) and its longer input arm presents that motion to the servo as a
// fore-aft stroke. The servo arm installs armOff off its pushrod line at closed so
// the sweep stays symmetric inside the registry travel. These numbers are the
// single statement the print (servoBays) and the D2.4 sweep both read.
export const BELLCRANK = { bOut: 3, aIn: 7, postH: 5, outTilt: 0, angIn: 20, armOff: 60, armLen: 6 };
export function bellcrankLayout(m, ax){
    const { WING } = m;
    const S2 = m.P.span/2;
    const b = BELLCRANK.bOut, a = BELLCRANK.aIn;
    const horn = flapHornPoint(m, ax, 1);                // upper-surface horn; the lower linkage is this mirrored
    const yP = WING.gull(ax) + BELLCRANK.postH, zP = horn.zHorn;
    const tilt = BELLCRANK.outTilt*Math.PI/180;
    const dOut0 = { y: Math.cos(tilt), z: -Math.sin(tilt) };
    const T0 = { y: yP + b*dOut0.y, z: zP + b*dOut0.z }; // output tip, pushrod to the horn hole
    const Lp2 = Math.hypot(horn.yHole - T0.y, horn.zHorn - T0.z);
    const angIn = BELLCRANK.angIn*Math.PI/180;
    const dIn0 = { y: Math.sin(angIn), z: -Math.cos(angIn) };
    const dIn1 = { y: -dIn0.z, z: dIn0.y };
    const I0 = { y: yP + a*dIn0.y, z: zP + a*dIn0.z };   // input tip, pushrod to the servo arm
    const zS = WING.zLE(ax) - WING.chord(ax)*SERVO_TRAY.tS;
    const yS = servoArmPivotY(m, ax);
    const Lp1 = Math.hypot(I0.y - yS, I0.z - zS);
    const pushAng = Math.atan2(I0.y - yS, I0.z - zS);
    return { horn, yP, zP, T0, I0, dOut0, dIn0, dIn1, yS, zS,
             Lp1, Lp2, pushAng, th0: pushAng + BELLCRANK.armOff*Math.PI/180 };
}
// The one hinge line the moving elevon and the shell's fixed knuckles share: the UPPER
// shell's band mid-height at the rim row. Both halves call this, so the pin can thread.
export function elevonHingeY(m, ax){
    const { WING } = m;
    const N2 = Math.max(1, Math.round(m.P.n) || 2);
    const { so, si } = shellSheets(WING, ax, elevonRimT(WING), N2);
    return WING.gull(ax) + (so + si)/2;
}
function hingeKnuckle(x, y, z, L, stockId){
    const st = stock(stockId);
    const rB = st ? st.boreMm/2 : 0.75;
    const rO = Math.max(2.2, rB + 1.2);
    const s = revolveZ([[rB, -L/2], [rO, -L/2], [rO, L/2], [rB, L/2]], 16);
    rotY(s, Math.PI/2);
    transXY(s, x, y, z);
    return s;
}
// The shell's elevon rim sits on a grid row, not exactly at the band's tH — the single
// number both shell cutouts and hinge hardware must agree on. The rim is the FORE EDGE
// of the first cut-through cell, and a cell is cut by its MIDPOINT — the same predicate
// the shell's cellOpen uses. (Testing grid LINES against tH instead landed one row aft:
// the knuckles floated inside the open bay and the "1 mm" hinge gap was really ~6 mm.)
export function elevonRimT(WING){
    const { tH } = elevonBand();
    for (let j = 0; j < WING.tRows; j++)
        if ((WING.tAt(j) + WING.tAt(j + 1))/2 >= tH) return WING.tAt(j);
    return 0.995;
}
function elevonSolid(m, sSign){
    const { P, WING } = m;
    const S = P.span/2;
    const { e0, e1 } = elevonBand();
    const clAx = 0.4/S;
    const tRim = elevonRimT(WING);
    const NX = 8, NZ = 5, V = [], I = [];
    const ax0 = e0 + clAx, ax1 = e1 - clAx;
    const RW = NZ + 1, PLANE = (NX + 1)*RW;
    for (let side = 0; side < 2; side++){
        for (let i = 0; i <= NX; i++){
            const ax = ax0 + (ax1 - ax0)*i/NX;
            const c = WING.chord(ax), zL = WING.zLE(ax), g = WING.gull(ax);
            const t0 = tRim + 1/c;                     // fore face 1 mm aft of the shell rim — hinge gap
            for (let j = 0; j <= NZ; j++){
                const t = t0 + (0.995 - t0)*j/NZ;
                const so = Math.max(0.25, WING.skinOff(ax, t) - 0.1);
                V.push(sSign*S*ax, g + (side === 0 ? so : -so), zL - c*t);
            }
        }
    }
    const at = (side, i, j) => side*PLANE + i*RW + j;
    for (let i = 0; i < NX; i++) for (let j = 0; j < NZ; j++){
        I.push(at(0, i, j), at(0, i + 1, j), at(0, i + 1, j + 1));
        I.push(at(0, i, j), at(0, i + 1, j + 1), at(0, i, j + 1));
        I.push(at(1, i, j), at(1, i + 1, j + 1), at(1, i + 1, j));
        I.push(at(1, i, j), at(1, i, j + 1), at(1, i + 1, j + 1));
    }
    for (let i = 0; i < NX; i++){                       // hinge (fore) and TE (aft) walls
        I.push(at(0, i, 0), at(1, i, 0), at(1, i + 1, 0));
        I.push(at(0, i, 0), at(1, i + 1, 0), at(0, i + 1, 0));
        I.push(at(0, i, NZ), at(0, i + 1, NZ), at(1, i + 1, NZ));
        I.push(at(0, i, NZ), at(1, i + 1, NZ), at(1, i, NZ));
    }
    for (let j = 0; j < NZ; j++){                       // inboard and outboard walls
        I.push(at(0, 0, j), at(0, 0, j + 1), at(1, 0, j + 1));
        I.push(at(0, 0, j), at(1, 0, j + 1), at(1, 0, j));
        I.push(at(0, NX, j), at(1, NX, j), at(1, NX, j + 1));
        I.push(at(0, NX, j), at(1, NX, j + 1), at(0, NX, j + 1));
    }
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
function elevons(m){
    const { WING } = m;
    const S = m.P.span/2;
    const { e0, e1 } = elevonBand();
    const clAx = 0.4/S;
    const tRim = elevonRimT(WING);
    const out = [];
    for (const sSign of [1, -1]){
        out.push(elevonSolid(m, sSign));
        // fore knuckles on the hinge line — elevonHingeY, the same statement the shell's
        // fixed knuckles read, so one straight pin threads both halves
        for (const u of [0.2, 0.5, 0.8]){
            const ax = e0 + clAx + (e1 - clAx - (e0 + clAx))*u;
            out.push(hingeKnuckle(sSign*S*ax, elevonHingeY(m, ax),
                                  WING.zLE(ax) - WING.chord(ax)*tRim, 3, 'PIN_10'));
        }
        // D2.7: the pushrod horn — an 8 mm lever plate standing down off the elevon's
        // fore-face UNDERSIDE (its bottom edge at the hinge), so the servo arm aft of
        // the rim drives the surface through a short aft-sloping pushrod. HORN_08 stock.
        {
            const axH = e0 + clAx + (e1 - clAx - (e0 + clAx))*0.5;
            const horn = stock('HORN_08');
            const hw = ((horn && horn.plateMm) || 0.8)/2;
            const yH = elevonHingeY(m, axH);
            const yLo = yH - WING.skinOff(axH, tRim) - 0.7 - 8;   // plate tip 8 mm below the lower skin
            const zH = WING.zLE(axH) - WING.chord(axH)*tRim;
            out.push(box(sSign*S*axH - hw, sSign*S*axH + hw,
                         Math.min(yH - 0.7, yLo), Math.max(yH - 0.7, yLo),
                         zH - 2, zH + 2));
        }
    }
    return out;
}
// The elevon servos (D2.7): one HK-5330 per elevon in a tray bridging the open bay at
// mid-span, hanging off the shell's fore rim — the arm reaches AFT to the elevon horn.
export function elevonServos(m){
    const { P, WING } = m;
    const S2 = P.span/2;
    const sv = actuator('SV_HK5330');
    const L = sv ? sv.dimsMm[0] : 23, W2 = sv ? sv.dimsMm[1] : 12.4;
    const { e0, e1 } = elevonBand();
    const clAx = 0.4/S2, tRim = elevonRimT(WING);
    const solids = [];
    for (const sSign of [1, -1]){
        const axS = (e0 + clAx + e1 - clAx)/2;               // bay mid-span
        const yH = elevonHingeY(m, axS);
        const zH = WING.zLE(axS) - WING.chord(axS)*tRim;
        const x = sSign*S2*axS;
        const yTop = yH - 0.4;                               // tray hangs under the upper skin
        const yBot = yTop - W2 - 2;
        solids.push(box(x - L/2 - 1.5, x + L/2 + 1.5, yBot, yTop, zH - 4, zH + L + 6));
        solids.push(box(x - L/2 - 1.5, x - L/2, yBot, yTop, zH - 4, zH + L + 6));
        solids.push(box(x + L/2, x + L/2 + 1.5, yBot, yTop, zH - 4, zH + L + 6));
        // arm: 6 mm, aft from the spline at neutral, hole drilled for ROD_06
        const arm = box(x - 1.5, x + 1.5, yBot + W2 - 1, yBot + W2 + 0.5, zH + 4, zH + 10);
        solids.push(arm);
    }
    return solids;
}

// ───────────── battery bay (D3.3) + ESC bay with cooling tap (D3.4) ─────────────
// The battery tray lives INSIDE the pod — the pack is the one mass the layout can
// move, so its z comes from the CG solve (spec.airframe.batteryZ; the export
// solves it with massRollup and rebuilds this part). The ESC sits on the floor
// plate at 42 % chord with a bleed tap off the U0 collector run: a 2 mm wall
// stub from the run's underside into the tray, bored at assembly (D5.2 accounts
// the bleed in the duct loss model).
function batteryBay(m){
    const { P } = m;
    const pack = battery(P.batterySel || 'B3S850');
    const L = pack ? pack.dimsMm[0] : 58, W = pack ? pack.dimsMm[1] : 31, H = pack ? pack.dimsMm[2] : 17;
    const pr = bodyPodProfile(m);
    const zC = P.batteryZ ?? (pr.zN + pr.zT)/2;
    const yB = pr.axisY - H/2 - 1.5;
    const t = 1.2, solids = [];
    solids.push(box(-W/2 - t, W/2 + t, yB - t, yB, zC - L/2 - t, zC + L/2 + t));
    for (const s of [-1, 1])                                  // side rails
        solids.push(box(s*W/2, s*(W/2 + t), yB - t, yB + H + t, zC - L/2 - t, zC + L/2 + t));
    for (const s of [-1, 1])                                  // end walls, strap slots on top
        solids.push(box(-W/2 - t, W/2 + t, yB + H, yB + H + t, s*L/2, s*(L/2 + t)));
    return solids;
}
function escBay(m){
    const { P, WING } = m;
    const e = esc(P.escSel || 'ESC20');
    const L = e ? e.dimsMm[0] : 24, W = e ? e.dimsMm[1] : 14, H = e ? e.dimsMm[2] : 5;
    const S2 = P.span/2, ax = 0.26, tE = 0.42;
    const zE = WING.zLE(ax) - WING.chord(ax)*tE;
    const yB = WING.gull(ax) + floorHalf(m, ax, tE) - H - 1;
    const t = 1.2, solids = [];
    solids.push(box(S2*ax - W/2 - t, S2*ax + W/2 + t, yB - t, yB, zE - L/2 - t, zE + L/2 + t));
    for (const s of [-1, 1])
        solids.push(box(s*(W/2), s*(W/2 + t), yB - t, yB + H + t, zE - L/2 - t, zE + L/2 + t));
    // the cooling tap: from the U0 run's underside (mid-run) down to the tray top
    const gates = ductGates(m);
    if (gates.length){
        const st = tubeStations(gates[0].gA, gates[0].gB, 6)[3];
        const tapTop = { x: st.c[0], y: st.c[1] - st.h[1]*(st.hh + DUCT_WALL), z: st.c[2] };
        const tapBot = { x: st.c[0], y: yB + H + 2, z: st.c[2] };
        solids.push(sampleWallSolid([
            { x: tapTop.x, z: tapTop.z, yT: tapTop.y, yB: tapTop.y },
            { x: tapBot.x, z: tapBot.z, yT: tapBot.y, yB: tapBot.y },
        ], 2));
    }
    return solids;
}

// ───────────── avionics (D4): the electronics have homes now ─────────────
// fc-bay (D4.1): FC20 shelf on the floor plate at 58 % chord — 30.5 mm stack
// pattern, four TPU-grommet posts (printed bosses with clearance pockets), clear
// of the impeller by the whole pod. camera-mount (D4.2): chin mount ahead of the
// pod nose with the tilt wedge printed from camTilt (0–30°). pitot (D4.3): mast +
// static port pad on the LE between stations. taps (D4.4): barbs on the chamber
// roofs. gps/antenna (D4.5): dome clear of motor magnets + wingtip pods.
function fcBay(m){
    const { P, WING } = m;
    const fc = flightController('FC20');
    const L = fc ? fc.dimsMm[0] : 30, mt = fc ? fc.mountSpacingMm : 30.5;
    const S2 = P.span/2, ax = 0.30, tF = 0.58;
    const zF = WING.zLE(ax) - WING.chord(ax)*tF;
    const yB = WING.gull(ax) + floorHalf(m, ax, tF);
    const solids = [];
    solids.push(box(S2*ax - L/2 - 1.5, S2*ax + L/2 + 1.5, yB, yB + 1.2, zF - L/2 - 1.5, zF + L/2 + 1.5));
    for (const sx of [1, -1]) for (const sz of [1, -1]){
        const x = S2*ax + sx*mt/2, z = zF + sz*mt/2;
        solids.push(box(x - 2.5, x + 2.5, yB + 1.2, yB + 6.2, z - 2.5, z + 2.5));   // TPU post boss
        solids.push(box(x - 1.6, x + 1.6, yB, yB + 1.2, z - 1.6, z + 1.6));          // mount pad
    }
    return solids;
}
function cameraMount(m){
    const { P } = m;
    const cam = camera('CAM_NANO');
    const L = cam ? cam.dimsMm[0] : 19, H = cam ? cam.dimsMm[2] : 18, lens = cam ? cam.lensDiaMm : 8;
    const pr = bodyPodProfile(m);
    const tilt = (P.camTilt || 0)*Math.PI/180;
    const solids = [];
    // housing: the camera sits face-down-forward; the tilt wedge cants the whole chin
    const zC = pr.zN + 6, yC = pr.axisY - podRadiusAt(pr, pr.zN) - 2 - H/2;
    const house = box(-L/2 - 1.5, L/2 + 1.5, yC - H/2 - 1.5, yC + H/2 + 1.5, zC - L/2, zC + L/2);
    transXY(house, 0, -yC, -zC);
    rotX(house, tilt);
    transXY(house, 0, yC, zC);
    solids.push(house);
    // lens shroud: a ring ahead of the housing, canted with it
    const shroud = revolveZ([[lens/2, -4], [lens/2 + 1.6, -4], [lens/2 + 1.6, 6], [lens/2, 6]], 20);
    rotY(shroud, Math.PI/2);
    transXY(shroud, 0, yC, zC + L/2 + 2);
    solids.push(shroud);
    // mounting tongue onto the pod nose
    solids.push(box(-6, 6, yC + H/2 - 2, yC + H/2 + 1.5, pr.zN - 8, pr.zN + 8));
    return solids;
}
function pitotMast(m){
    const { P, WING } = m;
    const S2 = P.span/2, ax = 0.35;
    const t = 0.03, c = WING.chord(ax), g = WING.gull(ax);
    const z0 = WING.zLE(ax) - c*t;
    const solids = [];
    // mast: 1.6 mm tube protruding 14 mm ahead of the LE, on a skin pad
    const tube = revolveZ([[0.8, -1], [0.8, 13], [0, 13]], 12);
    rotY(tube, Math.PI/2);
    transXY(tube, S2*ax, g + WING.skinOff(ax, t) - 1.2, z0 - 1);
    solids.push(tube);
    solids.push(box(S2*ax - 4, S2*ax + 4, g + WING.skinOff(ax, t) - 2.2, g + WING.skinOff(ax, t) - 0.4,
                    z0 - 4, z0 + 4));
    return solids;
}
function pressureTaps(m){
    // D4.4: one barb per chamber roof, straight up from the roof crown — the
    // control scheme runs on plenum ΔP, so the instrument IS the control signal.
    const solids = [];
    for (const st of chamberFootprints(m)){
        const { WING } = m;
        const ax = (st.ax0 + st.ax1)/2;
        const t = (st.boxes[0][2] + st.boxes[0][3])/2;
        const g = WING.gull(ax);
        const yR = g + st.sgn*Math.max(floorHalf(m, ax, t) + 2, roofAt(m, ax, t) - 0.6);
        const boss = revolveZ([[0, 0], [2.2, 0], [2.2, 3], [0, 3]], 12);
        rotX(boss, Math.PI/2);
        transXY(boss, (m.P.span/2)*ax, yR - 3*st.sgn/3, WING.zLE(ax) - WING.chord(ax)*t);
        solids.push(boss);
    }
    return solids;
}
function gpsPuck(m){
    const { P, WING } = m;
    const S2 = P.span/2, ax = 0.10, t = 0.10;
    const g = WING.gull(ax);
    const yS = g + WING.skinOff(ax, t) + 0.5;
    const z = WING.zLE(ax) - WING.chord(ax)*t;
    const puck = revolveZ([[0, -3], [7, -3], [7, 1.5], [4, 3.5], [0, 4]], 24);
    transXY(puck, S2*ax, yS, z);
    const pods = [];
    // wingtip antenna pods: VTX/RX housings at the tip LE, channels run inside
    for (const sx of [1, -1]){
        const axT = WING.xTip()/S2 - 0.02;
        const zT = WING.zLE(axT) - WING.chord(axT)*0.05;
        const pod2 = box(sx*S2*axT - 3, sx*S2*axT + 3, WING.gull(axT) - 1, WING.gull(axT) + 3,
                         zT - 6, zT + 6);
        pods.push(pod2);
    }
    return [puck, ...pods];
}
// the antenna/keep-out wiring check lives in wiring.js — the pods above are its
// termination points.

// ───────────── servo bays (D2.3): the flap actuators, mounted where they act ─────────────
// One HK-5330 per FLAP (8 total — the chamber is only ~12 mm tall, so the servo lies
// FLAT on the floor plate, shaft up; per-surface servos also match the aero model's
// independent top/bottom port states). The tray is registry-dimensioned: pocket walls at
// the servo's own dims, lug bosses at its mount spacing. Upper trays sit on the floor
// plate, lower ones are the mirror about the camber. The servo arm (drawn, spline bore
// drilled at assembly) reaches forward toward the flap horn; the pushrod is ROD_06 stock.
function mirrorAboutCamber(s, m){
    const S2 = m.P.span/2;
    for (let i = 0; i < s.V.length; i += 3)
        s.V[i + 1] = 2*m.WING.gull(Math.min(0.98, Math.abs(s.V[i])/S2)) - s.V[i + 1];
    return fixWinding(s);
}
function servoBays(m){
    const { WING } = m;
    const S2 = m.P.span/2;
    const sv = actuator('SV_HK5330');
    const L = sv.dimsMm[0], W = sv.dimsMm[1], H = sv.dimsMm[2], mnt = sv.mountSpacingMm;
    const tS = SERVO_TRAY.tS, wall = SERVO_TRAY.wall;
    const solids = [];
    for (const st of chamberFootprints(m)){
        // Lower stations get the upper tray MIRRORED about the camber: same footprint,
        // hung under the septum, arm reaching down toward the lower flap horn. (The skip
        // that used to sit here cited this mirror without performing it — the printed
        // craft had 4 trays for 8 flaps and the lower flaps were undriven.)
        const ax = (st.ax0 + st.ax1)/2;
        const c = WING.chord(ax), g = WING.gull(ax), zS = WING.zLE(ax) - c*tS;
        const yBase = g + floorHalf(m, ax, tS);
        for (const sgnX of [1, -1]){
            const x = sgnX*S2*ax;
            const tray = [];
            // floor slab, two side rails, aft wall (open forward: arm + wires)
            tray.push(box(x - L/2 - wall, x + L/2 + wall, yBase, yBase + wall, zS - H/2 - wall, zS + H/2 + wall));
            tray.push(box(x - L/2 - wall, x - L/2, yBase, yBase + wall + W, zS - H/2 - wall, zS + H/2 + wall));
            tray.push(box(x + L/2, x + L/2 + wall, yBase, yBase + wall + W, zS - H/2 - wall, zS + H/2 + wall));
            tray.push(box(x - L/2 - wall, x + L/2 + wall, yBase, yBase + wall + W, zS + H/2, zS + H/2 + wall));
            // lug bosses at the servo's mount holes (screws go DOWN through the lugs)
            for (const s of [1, -1]){
                const boss = revolveZ([[0, 0], [2.2, 0], [2.2, wall + 1.4], [0, wall + 1.4]], 12);
                rotX(boss, Math.PI/2);                   // axis vertical
                transXY(boss, x, yBase, zS + s*mnt/2);
                tray.push(boss);
            }
            // THE LINKAGE (D2.4 PASS 2): bellcrank plate + pivot lugs + servo arm, all
            // from bellcrankLayout so the printed part IS the swept mechanism. The arm
            // installs armOff off its pushrod line at closed (a spline-angle choice the
            // sweep already accounted for); bores drilled at assembly.
            {
                const L2 = bellcrankLayout(m, ax);
                // bellcrank plate: the two arms as walls in the (y, z) plane, 2 mm thick
                // spanwise, meeting at the pivot
                const wP = pt => ({ x: pt.y, z: pt.z, yT: x + 1, yB: x - 1 });
                tray.push(sampleWallSolid([wP({ y: L2.yP, z: L2.zP }), wP(L2.T0)], 2));
                tray.push(sampleWallSolid([wP({ y: L2.yP, z: L2.zP }), wP(L2.I0)], 2));
                // two pivot lugs straddling the plate, drilled for the PIN_10 pin
                for (const dx of [1.4, -1.4])
                    tray.push(box(x + dx - 1, x + dx + 1, L2.yP - 4, L2.yP + 1, L2.zP - 1.5, L2.zP + 1.5));
                // servo arm: 6 mm from the spline at th0, tip hole drilled for ROD_06
                const arm = box(x - 1.5, x + 1.5, L2.yS, L2.yS + 1.5, L2.zS + 1, L2.zS + 1 + BELLCRANK.armLen);
                transXY(arm, -x, -L2.yS, -L2.zS);
                rotX(arm, -L2.th0);
                transXY(arm, x, L2.yS, L2.zS);
                tray.push(arm);
            }
            for (const s of tray) solids.push(st.sgn < 0 ? mirrorAboutCamber(s, m) : s);
        }
    }
    return solids;
}

// ───────────── wing skins: camber-split half shells (D1.4 print segmentation) ─────────────
// The 500 mm craft splits in half at the root (each side is its own print), and each side
// splits again ALONG THE FLOOR — the camber parting plane, following the leading and
// trailing edges — so every shell prints cavity-open with no internal supports, and the
// floor plate installs between the halves at assembly. A half-shell is therefore a curved
// SLAB, not a closed airfoil ring: outer sheet (the visual skin 1:1, recess and all),
// cavity-facing sheet offset tWall inward, LE/TE edge bands, root/tip ribs, and rim-sealed
// slot through-cuts. The inner offset clamps to 0.2 mm — deliberately NOT the 0.35 mm
// outer clamp, so the sheets never coincide and the knife-edge LE/TE stay non-degenerate.
// The root cut sits at the nacelle fairing's rim (rFair): the nacelle owns the centre.
function wingSkinShell(m, sgnX, sgn){    const { P, WING, DUCT } = m;
    const S = P.span/2, N = 100, M = WING.tRows;
    const N2 = Math.max(1, Math.round(P.n) || 2);
    const ax0 = DUCT.rFair()/S, ax1 = WING.xTip()/S;
    const V = [], I = [];
    const cols = M + 1;                                 // vertices are CELL-major: 2 layers per (i, j)
    const at = (L, i, j) => (i*cols + j)*2 + L;
    for (let i = 0; i <= N; i++){
        const ax = ax0 + (ax1 - ax0)*i/N;
        const c = WING.chord(ax), zL = WING.zLE(ax), g = WING.gull(ax);
        for (let j = 0; j <= M; j++){
            const t = WING.tAt(j);
            const { so, si } = shellSheets(WING, ax, t, N2);
            V.push(sgnX*S*ax, g + sgn*so, zL - c*t);    // 0 outer sheet
            V.push(sgnX*S*ax, g + sgn*si, zL - c*t);    // 1 cavity-facing sheet
        }
    }
    const quad = (a, b, c, d) => I.push(a, b, c, a, c, d);
    // One winding recipe per face family, derived for the upper-starboard shell; the lower
    // shell and the port mirror invert parity UNIFORMLY, so fixWinding's global flip
    // restores them — per-face consistency is what matters here.
    const quadF = (flip, a, b, c, d) => flip ? quad(d, c, b, a) : quad(a, b, c, d);
    // THE SLOT IS AN OPENING, and so is the ELEVON BAY (D2.7): cells on a recessed slot or
    // inside the elevon planform (sampled at their own centres, so neighbours can never
    // disagree about a shared edge) are cut through, and rim walls seal each hole's
    // perimeter from the outer sheet to the cavity sheet. The elevon bay reaches the TE,
    // so there it is an edge notch — the TE band stands down like the root rib does.
    const ev = elevonBand();
    const cellOpen = [];
    for (let i = 0; i < N; i++){
        cellOpen.push([]);
        const ax = ax0 + (ax1 - ax0)*(i + 0.5)/N;
        for (let j = 0; j < M; j++){
            const tm = (WING.tAt(j) + WING.tAt(j + 1))/2;
            cellOpen[i].push(WING.recess(ax, tm, N2) > 0.05
                          || (ax >= ev.e0 && ax <= ev.e1 && tm >= ev.tH));
        }
    }
    // A rim wall exists only against a CLOSED neighbour that exists. Where the slot band
    // runs off the grid — the inboard slot meets the root cut at rFair — the opening is an
    // EDGE NOTCH, not an interior hole: no rim there, and the root rib stands down over
    // the notch so the boundary simply turns the corner at the notch mouth.
    const closedNb = (ii, jj) => ii >= 0 && ii < N && jj >= 0 && jj < M && !cellOpen[ii][jj];
    for (let i = 0; i < N; i++) for (let j = 0; j < M; j++){
        if (cellOpen[i][j]){
            const rims = [];
            if (closedNb(i, j - 1)) rims.push([[i, j], [i + 1, j]]);            // fore lip
            if (closedNb(i, j + 1)) rims.push([[i + 1, j + 1], [i, j + 1]]);    // aft lip
            if (closedNb(i - 1, j)) rims.push([[i, j + 1], [i, j]]);            // inboard cheek
            if (closedNb(i + 1, j)) rims.push([[i + 1, j], [i + 1, j + 1]]);    // outboard cheek
            for (const [p, q] of rims)
                quad(at(0, p[0], p[1]), at(0, q[0], q[1]), at(1, q[0], q[1]), at(1, p[0], p[1]));
            continue;
        }
        quad(at(0, i, j), at(0, i + 1, j), at(0, i + 1, j + 1), at(0, i, j + 1));       // outer sheet
        quad(at(1, i, j), at(1, i, j + 1), at(1, i + 1, j + 1), at(1, i + 1, j));       // cavity sheet
    }
    for (let i = 0; i < N; i++)                          // LE and TE edge bands, standing down over notches
        for (const j of [0, M]){
            if (cellOpen[i][j === 0 ? 0 : M - 1]) continue;
            quadF(j === M, at(0, i, j), at(1, i, j), at(1, i + 1, j), at(0, i + 1, j));
        }
    for (const i of [0, N]) for (let j = 0; j < M; j++){ // root and tip ribs, standing down over notches
        if (cellOpen[i === 0 ? 0 : N - 1][j]) continue;
        quadF(i === N, at(0, i, j), at(0, i, j + 1), at(1, i, j + 1), at(1, i, j));
    }
    // Grid points wholly inside a slot opening are referenced by nothing: compact them out
    // rather than hand manifold a mesh with orphan vertices.
    const map = new Int32Array(V.length/3).fill(-1);
    const V2 = [], I2 = [];
    for (const ix of I){
        if (map[ix] < 0){ map[ix] = V2.length/3; V2.push(V[ix*3], V[ix*3 + 1], V[ix*3 + 2]); }
        I2.push(map[ix]);
    }
    // HINGE HARDWARE (D2.2): this shell's FIXED halves — slot aft-lip clevises (stem from
    // the recess floor up to the hinge line + knuckle) and the elevon fore-rim knuckles.
    const extras = [];
    const tB = WING.tSlot[1];
    const tRim = elevonRimT(WING);
    const Ns = Math.max(1, Math.round(P.n) || 2);
    const x0s = WING.xRoot(), wStAx = (WING.bandW()/Ns)/S;
    for (let i = 0; i < Ns; i++){
        const axS0 = x0s/S + wStAx*i;
        const o0 = axS0 + 0.06*wStAx, o1 = axS0 + 0.94*wStAx;
        for (const u of [0.2, 0.8]){                     // slot clevis: stem + knuckle
            const ax = o0 + (o1 - o0)*u;
            const c = WING.chord(ax), zH = WING.zLE(ax) - c*tB;
            const path = [];
            for (let k = 0; k <= 6; k++){
                const axp = ax + (k/6 - 0.5)*0.012;
                const skin = WING.skinOff(axp, tB);
                const floor = Math.max(0.35, skin - WING.recess(axp, tB, N2));
                const g = WING.gull(axp);
                path.push({ x: sgnX*S*axp, z: WING.zLE(axp) - WING.chord(axp)*tB,
                            yT: g + sgn*skin, yB: g + sgn*floor });
            }
            extras.push(sampleWallSolid(path, 2));
            extras.push(hingeKnuckle(sgnX*S*ax,
                WING.gull(ax) + sgn*WING.skinOff(ax, tB), zH, 3, 'PIN_12'));
        }
    }
    // Elevon fore-rim FIXED knuckles: once per shell (not per station — they belong to
    // the rim, whose hardware cannot depend on the stations slider), and only on the
    // UPPER shell, whose band mid-height IS the hinge line (elevonHingeY). The lower
    // shell used to emit a mirrored set below the camber that no elevon knuckle could
    // ever mate with — orphan hardware a straight pin cannot thread.
    if (sgn > 0)
        for (const u of [0.35, 0.65]){
            const ax = elevonBand().e0 + (elevonBand().e1 - elevonBand().e0)*u;
            extras.push(hingeKnuckle(sgnX*S*ax, elevonHingeY(m, ax),
                                     WING.zLE(ax) - WING.chord(ax)*tRim, 3, 'PIN_10'));
        }
    return [fixWinding({ V: new Float32Array(V2), I: new Uint32Array(I2) }), ...extras];
}
function wingSkins(m){
    const out = [];
    for (const sgnX of [1, -1]) for (const sgn of [1, -1]) out.push(...wingSkinShell(m, sgnX, sgn));
    return out;
}

// ───────────── floor plates: floorPlate() grid, both halves, root edge capped ─────────────
function floorPlateSolid(m, sgnX){
    const { P, WING } = m;
    const S = P.span/2, NX = 16, NZ = 10, V = [], I = [];
    const N2 = Math.max(1, Math.round(P.n) || 2);
    const RW = NZ + 1, PLANE = (NX + 1)*RW;
    for (let side = 0; side < 2; side++){
        for (let i = 0; i <= NX; i++){
            const ax = Math.max(0.002, Math.min(0.988, i/NX));
            const c = WING.chord(ax), zL = WING.zLE(ax), g = WING.gull(ax);
            for (let j = 0; j <= NZ; j++){
                // Chord range ends at 78 %: clear of the elevon bay (hinge at 80 %, D2.7),
                // which spans the wing's full thickness and can share no chord with the plate.
                const t = 0.02 + 0.76*j/NZ;
                // The plate is the PARTING part between the two half-shells (D1.4), so it must
                // fit inside the cavity: under the shells' INNER sheets — shellSheets, the very
                // statement the shells are built from, recess included — with 0.1 mm clearance.
                const cav = Math.max(0.15, shellSheets(WING, ax, t, N2).si - 0.1);
                const hf = Math.min(floorHalf(m, ax, t), cav);
                V.push(sgnX*S*ax, g + (side === 0 ? hf : -hf), zL - c*t);
            }
        }
    }
    const at = (side, i, j) => side*PLANE + i*RW + j;
    for (let i = 0; i < NX; i++) for (let j = 0; j < NZ; j++){
        I.push(at(0, i, j), at(0, i + 1, j), at(0, i + 1, j + 1));
        I.push(at(0, i, j), at(0, i + 1, j + 1), at(0, i, j + 1));
        I.push(at(1, i, j), at(1, i + 1, j + 1), at(1, i + 1, j));
        I.push(at(1, i, j), at(1, i, j + 1), at(1, i + 1, j + 1));
    }
    for (let i = 0; i < NX; i++){
        I.push(at(0, i, 0), at(1, i, 0), at(1, i + 1, 0));       // fore edge
        I.push(at(0, i, 0), at(1, i + 1, 0), at(0, i + 1, 0));
        I.push(at(0, i, NZ), at(0, i + 1, NZ), at(1, i + 1, NZ)); // aft edge
        I.push(at(0, i, NZ), at(1, i + 1, NZ), at(1, i, NZ));
    }
    for (let j = 0; j < NZ; j++){
        I.push(at(0, NX, j), at(1, NX, j), at(1, NX, j + 1));      // outboard edge
        I.push(at(0, NX, j), at(1, NX, j + 1), at(0, NX, j + 1));
        // build3D leaves the inboard (root) edge open — the two half-plates stand
        // 0.5 mm apart at the plane of symmetry. Cap it so the half is closed.
        I.push(at(0, 0, j), at(0, 0, j + 1), at(1, 0, j + 1));
        I.push(at(0, 0, j), at(1, 0, j + 1), at(1, 0, j));
    }
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
function floorPlates(m){
    return [floorPlateSolid(m, 1), floorPlateSolid(m, -1)];
}

// ───────────── plenum boxes: plenumBox() chambers + wallPlate() ribs ─────────────
function plenumBoxSolid(m, sgnX, ax0, ax1, t0, t1, sgn, NX, NZ){
    const { P, WING } = m;
    const S = P.span/2;
    NX = NX || 4; NZ = NZ || 6;
    const V = [], I = [];
    const RW = NZ + 1, PLANE = (NX + 1)*RW;
    for (let side = 0; side < 2; side++){
        for (let i = 0; i <= NX; i++){
            const ax = Math.max(0.004, Math.min(0.985, ax0 + (ax1 - ax0)*i/NX));
            const c = WING.chord(ax), zL = WING.zLE(ax), g = WING.gull(ax);
            for (let j = 0; j <= RW - 1; j++){
                const t = t0 + (t1 - t0)*j/NZ;
                const flo = floorHalf(m, ax, t);
                const rf = Math.max(flo + 0.8, roofAt(m, ax, t));
                V.push(sgnX*S*ax, g + sgn*(side === 0 ? rf : flo), zL - c*t);
            }
        }
    }
    const at = (side, i, j) => side*PLANE + i*RW + j;
    for (let i = 0; i < NX; i++) for (let j = 0; j < NZ; j++){
        const a = at(0, i, j), b = at(0, i + 1, j), c2 = at(0, i + 1, j + 1), d = at(0, i, j + 1);
        I.push(a, b, c2, a, c2, d);
        const e = at(1, i, j), f = at(1, i + 1, j), g2 = at(1, i + 1, j + 1), hh = at(1, i, j + 1);
        I.push(e, g2, f, e, hh, g2);
    }
    for (let i = 0; i < NX; i++){                       // fore and aft walls
        I.push(at(0, i, 0), at(1, i, 0), at(1, i + 1, 0));
        I.push(at(0, i, 0), at(1, i + 1, 0), at(0, i + 1, 0));
        I.push(at(0, i, NZ), at(0, i + 1, NZ), at(1, i + 1, NZ));
        I.push(at(0, i, NZ), at(1, i + 1, NZ), at(1, i, NZ));
    }
    for (let j = 0; j < NZ; j++){                       // inboard and outboard walls
        I.push(at(0, 0, j), at(0, 0, j + 1), at(1, 0, j + 1));
        I.push(at(0, 0, j), at(1, 0, j + 1), at(1, 0, j));
        I.push(at(0, NX, j), at(1, NX, j), at(1, NX, j + 1));
        I.push(at(0, NX, j), at(1, NX, j + 1), at(0, NX, j + 1));
    }
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
function wallPlateSolid(m, sSign, p0, p1, sgn, thick){
    const { P, WING } = m;
    const S = P.span/2, N = 10, V = [], I = [];
    const half = (thick || 1.6)/2;
    const dx = (p1[0] - p0[0])*S, dz = p1[1] - p0[1];
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz/len, nz = dx/len;
    const RW = 2, PLANE = (N + 1)*RW;
    for (let side = 0; side < 2; side++){
        const off = side === 0 ? half : -half;
        for (let i = 0; i <= N; i++){
            const f = i/N;
            const ax = Math.max(0.004, Math.min(0.985, p0[0] + (p1[0] - p0[0])*f));
            const t = Math.max(0.01, Math.min(0.985, p0[1] + (p1[1] - p0[1])*f));
            const g = WING.gull(ax), c = WING.chord(ax), zL = WING.zLE(ax);
            const flo = floorHalf(m, ax, t), rf = Math.max(flo + 0.4, roofAt(m, ax, t));
            const bx = sSign*S*ax + sSign*nx*off, bz = zL - c*t + nz*off;
            V.push(bx, g + sgn*rf, bz);
            V.push(bx, g + sgn*flo, bz);
        }
    }
    const at = (side, i, j) => side*PLANE + i*RW + j;
    for (let i = 0; i < N; i++){
        I.push(at(0, i, 0), at(0, i + 1, 0), at(0, i + 1, 1));
        I.push(at(0, i, 0), at(0, i + 1, 1), at(0, i, 1));
        I.push(at(1, i, 0), at(1, i + 1, 1), at(1, i + 1, 0));
        I.push(at(1, i, 0), at(1, i, 1), at(1, i + 1, 1));
        I.push(at(0, i, 0), at(1, i, 0), at(1, i + 1, 0));
        I.push(at(0, i, 0), at(1, i + 1, 0), at(0, i + 1, 0));
        I.push(at(0, i, 1), at(0, i + 1, 1), at(1, i + 1, 1));
        I.push(at(0, i, 1), at(1, i + 1, 1), at(1, i, 1));
    }
    for (const i of [0, N]){
        const o = i === 0 ? 1 : 0;
        I.push(at(o, i, 0), at(1 - o, i, 0), at(1 - o, i, 1));
        I.push(at(o, i, 0), at(1 - o, i, 1), at(o, i, 1));
    }
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
// The chamber footprint layout, shared by the plenum boxes and the duct runs so the two
// can never disagree about where a chamber ends and its collector begins. Math is the
// station layout from build3D, verbatim.
export function chamberFootprints(m){
    const { P, WING } = m;
    const N = Math.max(1, Math.round(P.n) || 2);
    const S2 = P.span/2;
    const x0 = WING.xRoot(), wSt = WING.bandW()/N;
    const WALLT = 1.0;                                  // the wall between one chamber and the next (D5.5: 1.2 — the plenums were the heaviest printed item)
    const axRoot = WING.xRoot()/S2 + 0.012;
    const JV = 16;
    const tRoom = (axLo, axHi, need) => {
        let best = 0.30;
        for (let t = 0.30; t <= 0.86; t += 0.02){
            let ok = true;
            for (let q = 0; q <= 3; q++){
                const ax = axLo + (axHi - axLo)*q/3;
                if (roofAt(m, ax, t) - floorHalf(m, ax, t) < need){ ok = false; break; }
            }
            if (!ok) break;
            best = t;
        }
        return best;
    };
    const out = [];
    for (let i = 0; i < N; i++){                        // starboard stations only — the port side is these mirrored
        const ax0 = (x0 + wSt*i)/S2, ax1 = (x0 + wSt*(i + 1))/S2;
        for (const sgn of [1, -1]){
            const tV = WING.tAt(JV);
            const tFwdEnd = Math.min(0.44, tRoom(axRoot, ax1, 3.0));
            const tAftEnd = Math.min(0.74, tRoom(axRoot, ax1, 2.4));
            const inboard = i === 0;
            const ductId0 = (sgn > 0 ? 'U' : 'L') + i;
            const boxes = [inboard
                ? [axRoot, ax1 - WALLT/S2, tV, tFwdEnd]
                : [ax0 + WALLT/S2, Math.min(0.965, ax1), tV, tAftEnd]];
            // hand-moved bounds override the derived footprint (empty on a spec-driven build)
            boxes.forEach((b, bi) => {
                const e = (P.boxEdits && P.boxEdits[ductId0 + '|' + bi]) || null;
                if (!e || e.length !== 4) return;
                boxes[bi] = [Math.max(axRoot, Math.min(e[0], e[1] - 0.02)),
                             Math.min(0.975, Math.max(e[1], e[0] + 0.02)),
                             bi === 0 ? tV : Math.max(0.05, Math.min(e[2], e[3] - 0.03)),
                             Math.min(0.965, Math.max(e[3], e[2] + 0.03))];
            });
            out.push({ i, sgn, ductId0, boxes, axRoot, WALLT, ax0, ax1 });
        }
    }
    return out;
}
function plenumBoxes(m){
    const solids = [];
    const runOff = { U0: true, U1: true, L0: true, L1: true };   // chamber aft faces stay sealed: the
                                                                  // printed runs mate against them until
                                                                  // the aft through-cut lands (CSG pass)
    for (const st of chamberFootprints(m)){
        const noRun = !!runOff[st.ductId0];
        for (const b of st.boxes){
            // chambers: starboard built, port side is the mirrored grid (build3D putSym)
            for (const sgnX of [1, -1]) solids.push(plenumBoxSolid(m, sgnX, b[0], b[1], b[2], b[3], st.sgn, 4, 6));
            // four faces minus genuine openings: fore face is the FEED (open), sides
            // always walled, and the aft face stays sealed because the run is removed
            const edges = [[[b[0], b[2]], [b[0], b[3]]],        // inboard side
                           [[b[1], b[2]], [b[1], b[3]]]];       // outboard side
            if (noRun) edges.push([[b[0], b[3]], [b[1], b[3]]]); // aft, sealed
            for (const sx of [1, -1]) for (const e of edges)
                solids.push(wallPlateSolid(m, sx, e[0], e[1], st.sgn, st.WALLT));
        }
    }
    return solids;
}

// ───────────── mouth walls: the intake vestibules as printable walls ─────────────
// The vestibule needs no roof or floor of its own in the print: its roof is the slot floor
// (wing-skins) and the chamber roof, its floor is the floor plate. What must be printed is
// what the visual mouthBox only implies — the two EASED SIDE WALLS that funnel the slot's
// span down to the feed chamber's width, and the FORE WALL under the leading edge. Each is
// a sample-driven wall with the vestibule's own roof rule: inside the slot band the top is
// the recess floor (less clearance), aft of it the chamber roof.
function sampleWallSolid(samples, thick){
    // samples: [{x, z, yT, yB}] along the wall's path; thickness measured ACROSS the path
    // in the (x, z) plane. Faces are wallPlateSolid's proven pattern, verbatim.
    const n = samples.length, V = [], I = [], half = thick/2;
    const nx = [], nz = [];
    for (let i = 0; i < n; i++){
        const a = samples[Math.max(0, i - 1)], b = samples[Math.min(n - 1, i + 1)];
        const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
        nx.push(-dz/l); nz.push(dx/l);
    }
    const RW = 2, PLANE = n*RW;
    for (let side = 0; side < 2; side++){
        const off = side === 0 ? half : -half;
        for (let i = 0; i < n; i++){
            const s = samples[i];
            V.push(s.x + nx[i]*off, s.yT, s.z + nz[i]*off);
            V.push(s.x + nx[i]*off, s.yB, s.z + nz[i]*off);
        }
    }
    const at = (side, i, j) => side*PLANE + i*RW + j;
    const N = n - 1;
    for (let i = 0; i < N; i++){
        I.push(at(0, i, 0), at(0, i + 1, 0), at(0, i + 1, 1));
        I.push(at(0, i, 0), at(0, i + 1, 1), at(0, i, 1));
        I.push(at(1, i, 0), at(1, i + 1, 1), at(1, i + 1, 0));
        I.push(at(1, i, 0), at(1, i, 1), at(1, i + 1, 1));
        I.push(at(0, i, 0), at(1, i, 0), at(1, i + 1, 0));
        I.push(at(0, i, 0), at(1, i + 1, 0), at(0, i + 1, 0));
        I.push(at(0, i, 1), at(0, i + 1, 1), at(1, i + 1, 1));
        I.push(at(0, i, 1), at(1, i + 1, 1), at(1, i, 1));
    }
    for (const i of [0, N]){
        const o = i === 0 ? 1 : 0;
        I.push(at(o, i, 0), at(1 - o, i, 0), at(1 - o, i, 1));
        I.push(at(o, i, 0), at(1 - o, i, 1), at(o, i, 1));
    }
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
function mouthWalls(m){
    const { P, WING } = m;
    const S2 = P.span/2;
    const j0 = WING.jSlot[0], jB = WING.jSlot[1], JV = 16;
    const solids = [];
    const vRoof = (ax, t, j) => {
        const r = j <= jB ? Math.min(WING.slotFloorOff(ax, t) - 0.12, roofAt(m, ax, t))
                          : roofAt(m, ax, t);
        return Math.max(r, 0.2);
    };
    const sampleAt = (sSign, sgn, ax, j) => {
        const t = WING.tAt(j);
        const g = WING.gull(ax), c = WING.chord(ax), zL = WING.zLE(ax);
        const r = vRoof(ax, t, j);
        const fl = Math.min(floorHalf(m, ax, t), r - 0.4);
        return { x: sSign*S2*ax, z: zL - c*t, yT: g + sgn*r, yB: g + sgn*fl };
    };
    for (const st of chamberFootprints(m)){
        // the same spans build3D hands mouthBox: slot lips 6% in from the station edges,
        // easing to the FEED box's own width by the chamber row
        const feed = st.boxes[0];
        const axFeedC = (feed[0] + feed[1])/2, halfFeed = (feed[1] - feed[0])/2;
        const padS = (st.ax1 - st.ax0)*0.06;
        const axA = st.ax0 + padS, axB = st.ax1 - padS;
        for (const sSign of [1, -1]){
            for (const [aEdge, aChamber] of [[axA, axFeedC - halfFeed], [axB, axFeedC + halfFeed]]){
                const path = [];
                for (let j = j0; j <= JV; j++){
                    const f = Math.pow((j - j0)/(JV - j0), 1.35);
                    path.push(sampleAt(sSign, st.sgn, aEdge + (aChamber - aEdge)*f, j));
                }
                solids.push(sampleWallSolid(path, 1.6));
            }
            const fore = [];
            for (let k = 0; k <= 10; k++) fore.push(sampleAt(sSign, st.sgn, axA + (axB - axA)*k/10, j0));
            solids.push(sampleWallSolid(fore, 1.6));
        }
    }
    return solids;
}

// ───────────── port flaps: the slot covers as printable strips ─────────────
// The moving part of every intake, printed in its CLOSED position: a 1.4 mm strip lofted
// from the wing's own functions over the slot band (leStrip's topology, THREE-free), aft
// lip on the hinge line at skin level. Hinge bores wait for D2's actuator selection —
// the printed body is the flap itself.
function flapSolid(m, sSign, ax0, ax1, sgn){
    const { P, WING } = m;
    const S = P.span/2, M = 10, th = 1.4;
    const tA = WING.tSlot[0], tB = WING.tSlot[1];
    const V = [], I = [];
    for (let k = 0; k <= M; k++){
        const ax = ax0 + (ax1 - ax0)*k/M;
        const c = WING.chord(ax), zL = WING.zLE(ax), x = sSign*S*ax;
        for (const [t, f] of [[tA, 1], [tB, 0]]){       // forward lip, then aft lip (the hinge)
            const yc = WING.gull(ax) + sgn*WING.skinOff(ax, tB - (tB - tA)*f);
            const z = zL - c*t;
            V.push(x, yc + th*0.5, z, x, yc - th*0.5, z);
        }
    }
    const quad = (a, b, c, d) => I.push(a, b, c, a, c, d);
    for (let k = 0; k < M; k++){
        const p = k*4, q = (k + 1)*4;
        quad(p, q, q + 2, p + 2);                        // outer face
        quad(p + 1, p + 3, q + 3, q + 1);                // inner face
        quad(p, p + 1, q + 1, q);                        // forward edge
        quad(p + 2, q + 2, q + 3, p + 3);                // aft edge
    }
    quad(0, 2, 3, 1);
    const e = M*4; quad(e, e + 1, e + 3, e + 2);
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
function portFlaps(m){
    const { WING } = m;
    const S2 = m.P.span/2;
    const solids = [];
    const seen = new Set();
    const tA = WING.tSlot[0], tB = WING.tSlot[1];
    for (const st of chamberFootprints(m)){
        const key = st.i + '|' + st.sgn;                 // one flap per station per surface
        if (seen.has(key)) continue;
        seen.add(key);
        const pad = (st.ax1 - st.ax0)*0.06;
        const f0 = st.ax0 + pad*1.4, f1 = st.ax1 - pad*1.4;
        for (const sSign of [1, -1]){
            solids.push(flapSolid(m, sSign, f0, f1, st.sgn));
            // hinge knuckles on the aft lip — the lip stays at skin level, that IS the hinge
            for (const u of [0.35, 0.5, 0.65]){
                const ax = f0 + (f1 - f0)*u;
                solids.push(hingeKnuckle(sSign*S2*ax,
                    WING.gull(ax) + st.sgn*WING.skinOff(ax, tB),
                    WING.zLE(ax) - WING.chord(ax)*tB, 3, 'PIN_12'));
            }
            // pushrod horn (D2.3): HORN_08 plate stock standing from the INSIDE face,
            // placed NEAR THE FORWARD LIP — the lip carries the whole dip, a horn near
            // the hinge barely moves — 2.2 mm into the recess (floor clearance, D2.4).
            // Geometry comes from flapHornPoint, the statement the kinematics sweep reads.
            const axH = (f0 + f1)/2;
            const horn = stock('HORN_08');
            const hw = ((horn && horn.plateMm) || 0.8)/2;
            const { yFlap, zHorn } = flapHornPoint(m, axH, st.sgn);
            const yIn = yFlap - st.sgn*0.7;
            solids.push(box(sSign*S2*axH - hw, sSign*S2*axH + hw,
                            Math.min(yIn, yIn - st.sgn*2.2), Math.max(yIn, yIn - st.sgn*2.2),
                            zHorn - 2, zHorn + 2));
        }
    }
    return solids;
}

// ───────────── duct runs: the straight-shot collectors as printable tube walls ─────────────
// Each collector is one straight loft from the chamber's aft wall to its ring sector (the
// build3D straight shot), so its printable form is a rectangular TUBE: the bore is the
// gate rectangle (the full 227 mm² air path, open at both ends to mate chamber and sector),
// the wall grows 1.6 mm outward, and the two annular end faces close the wall into a
// watertight genus-1 solid. Orientation between the two gates is a normalised lerp with
// smoothstepped extents — the same gentle 22.5° roll loftFrames gives a two-gate run.
// The tube's sampled sections — one statement shared by the printed solid and the health
// metrics, so a check can never disagree with the part it checks. Canonicalises the gate
// bases exactly as loftFrames does (the upper sectors' tangential axis points the other
// way, and an un-negated pair slerps through a half revolution).
function tubeStations(gA, gB, NS){
    const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
    const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0]/l, a[1]/l, a[2]/l]; };
    const lerp = (a, b, t) => [a[0] + (b[0] - a[0])*t, a[1] + (b[1] - a[1])*t, a[2] + (b[2] - a[2])*t];
    if (dot(gB.w, gA.w) < 0){ gB = { ...gB, w: gB.w.map(v => -v), h: gB.h.map(v => -v) }; }
    const st = [];
    for (let k = 0; k <= NS; k++){
        const t = k/NS, ss = t*t*(3 - 2*t);
        const c = lerp(gA.c, gB.c, t);
        const w = norm(lerp(gA.w, gB.w, ss));
        let h = lerp(gA.h, gB.h, ss);
        h = norm([h[0] - w[0]*dot(h, w), h[1] - w[1]*dot(h, w), h[2] - w[2]*dot(h, w)]);
        st.push({ t, c, w, h, hw: gA.hw + (gB.hw - gA.hw)*ss, hh: gA.hh + (gB.hh - gA.hh)*ss });
    }
    return st;
}
function ductRunSolid(gA, gB, tw){
    const NS = 12, V = [], I = [];
    const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
    for (const s of tubeStations(gA, gB, NS)){
        const { c, w, h, hw, hh } = s;
        for (const grow of [tw, 0])                     // outer ring first, then the bore
            for (const [su, sv] of corners)
                V.push(c[0] + w[0]*su*(hw + grow) + h[0]*sv*(hh + grow),
                       c[1] + w[1]*su*(hw + grow) + h[1]*sv*(hh + grow),
                       c[2] + w[2]*su*(hw + grow) + h[2]*sv*(hh + grow));
    }
    const O = (k, s) => k*8 + (s%4), IN = (k, s) => k*8 + 4 + (s%4);
    const quad = (a, b, c, d) => I.push(a, b, c, a, c, d);
    for (let k = 0; k < NS; k++) for (let s = 0; s < 4; s++){
        quad(O(k, s), O(k, s + 1), O(k + 1, s + 1), O(k + 1, s));          // outer wall
        quad(IN(k + 1, s), IN(k + 1, s + 1), IN(k, s + 1), IN(k, s));      // bore wall
    }
    for (let s = 0; s < 4; s++){
        quad(IN(0, s), IN(0, s + 1), O(0, s + 1), O(0, s));                // chamber-end annulus
        quad(O(NS, s), O(NS, s + 1), IN(NS, s + 1), IN(NS, s));            // sector-end annulus
    }
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
function mirrorX(s){
    for (let i = 0; i < s.V.length; i += 3) s.V[i] = -s.V[i];
    return fixWinding(s);
}
// The gate pairs every collector runs between — one derivation feeding the printed tubes
// AND the health metrics (keep in step with build.js's visual gates).
export function ductGates(m){
    const { P, ENG, WING, DUCT } = m;
    const N = Math.max(1, Math.round(P.n) || 2);
    const S2 = P.span/2, yE = ENG.yAxis();
    const zF = DUCT.zTap() + DUCT.half();
    const rIn = DUCT.rIn(), rOut = DUCT.rOut(), rMid = DUCT.rMid();
    const hAng = DUCT.sectorHalf(N);
    const out = [];
    for (const st of chamberFootprints(m)){
        // gate A — the chamber's aft wall, exactly where build3D puts the collector's first
        // frame: inboard end of the wall, except L0 leaves from the farside (outboard) corner
        const cb = st.boxes[st.boxes.length - 1], tC1 = cb[3];
        const farside = st.ductId0 === 'L0';
        const axE0 = farside ? Math.max(st.axRoot, cb[1] - 0.13) : Math.max(st.axRoot, cb[0]);
        const axE1 = farside ? cb[1] : Math.min(cb[1], axE0 + 0.13);
        const axC = (axE0 + axE1)/2;
        const g = WING.gull(axC);
        const yTop = g + st.sgn*roofAt(m, axC, tC1);
        const yBot = g + st.sgn*floorHalf(m, axC, tC1);
        const gA = { c: [S2*axC, (yTop + yBot)/2, WING.zLE(axC) - WING.chord(axC)*tC1],
                     w: [1, 0, 0], h: [0, -1, 0],
                     hw: Math.max(4, S2*(axE1 - axE0)/2), hh: Math.max(1.6, Math.abs(yTop - yBot)/2) };
        // gate B — the ring sector this duct feeds
        const az = DUCT.azOf(1, st.i, N, st.sgn);
        const cA = Math.cos(az), sA = Math.sin(az);
        const gB = { c: [rMid*cA, yE + rMid*sA, zF + 2.4],
                     w: [-sA, cA, 0], h: [cA, sA, 0],
                     hw: rMid*hAng, hh: (rOut - rIn)*0.5 };
        out.push({ ductId0: st.ductId0, gA, gB });
    }
    return out;
}
function ductRuns(m){
    const solids = [];
    for (const gp of ductGates(m)){
        const run = ductRunSolid(gp.gA, gp.gB, DUCT_WALL);
        solids.push(run);
        solids.push(mirrorX({ V: Float32Array.from(run.V), I: Uint32Array.from(run.I) }));
    }
    return solids;
}
// DUCT RUN HEALTH (D0.2). The numbers that go wrong when a slider walks the geometry into
// a bad spot — motorPos dragging the collar forward mangles the runs long before anything
// else complains. Per duct: run length, minimum bore area along the run, and the tightest
// clearance between the tube's OUTER wall corners and the engine barrel, measured over the
// mid-run only (t 0.05–0.90): both ends are designed mates (chamber wall, collar boss) and
// legitimately overlap their neighbours.
function ductRunHealth(m){
    const { ENG } = m;
    const zM = ENG.zMouth(), zA = ENG.zAft(), yE = ENG.yAxis(), R = ENG.r, tw = DUCT_WALL;
    const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
    const out = [];
    for (const gp of ductGates(m)){
        const st = tubeStations(gp.gA, gp.gB, 24);
        const dx = gp.gB.c[0] - gp.gA.c[0], dy = gp.gB.c[1] - gp.gA.c[1], dz = gp.gB.c[2] - gp.gA.c[2];
        let areaMin = Infinity, clear = Infinity;
        for (const s of st){
            areaMin = Math.min(areaMin, 4*s.hw*s.hh);
            if (s.t < 0.05 || s.t > 0.90) continue;
            for (const [su, sv] of corners){
                const x = s.c[0] + s.w[0]*su*(s.hw + tw) + s.h[0]*sv*(s.hh + tw);
                const y = s.c[1] + s.w[1]*su*(s.hw + tw) + s.h[1]*sv*(s.hh + tw);
                const z = s.c[2] + s.w[2]*su*(s.hw + tw) + s.h[2]*sv*(s.hh + tw);
                if (z < zM && z > zA) clear = Math.min(clear, Math.hypot(x, y - yE) - R);
            }
        }
        out.push({ duct: gp.ductId0,
                   lengthMm: +Math.hypot(dx, dy, dz).toFixed(1),
                   areaMinMm2: +areaMin.toFixed(1),
                   areaPortMm2: +(4*gp.gB.hw*gp.gB.hh).toFixed(1),
                   barrelClearMm: clear === Infinity ? null : +clear.toFixed(2) });
    }
    return out;
}

// ───────────── central body pod: the teardrop that gives the craft a fuselage ─────────────
// "It's all wing" was true — nothing occupied the centre forward of the nacelle. This is
// the explicit teardrop: a revolved shell (2 mm wall) on the centreline from just aft of
// the root LE back to the nacelle's front face, riding below the camber so its belly
// stands proud of the wing underside — the central compartment for D3/D4 (battery, ESC,
// avionics; the access hatch is D1.6 work) and the structure the sled pivots on.
const POD = { pivotZ: 85 };
export function bodyPodProfile(m){
    const zN = m.WING.zRootLE() - 6;                     // nose, just aft of the root LE
    // D5.5 loop: the tail bound now CLOGS at zN − 26 — with the engine riding
    // forward the nacelle would otherwise push the pod tail PAST its nose and
    // invert the meridian. The pod stays a valid fuselage at any motor position.
    const zT = Math.min(m.DUCT.zTap() + m.DUCT.half() + 62, zN - 26);
    const L = zN - zT;
    const rMax = m.P.podR, wall = m.P.podWall, axisY = -m.P.podDrop;
    // PARAMETRIC TEARDROP MERIDIAN — the fuselage-shaping controls:
    //   podMidT   where the max section sits along the length (0.2–0.6)
    //   podNoseF  nose fullness — 1 ≈ the classic blunt nose, higher = fuller,
    //             lower = sharper (drives the fore power law's exponent)
    //   podTailR  tail-end radius as a fraction of rMax — the aft taper's fineness
    // Every radius scales with rMax (the same honesty rule as before).
    const mid = Math.min(0.9, Math.max(0.1, m.P.podMidT ?? 0.42));
    const noseExp = 0.5/(m.P.podNoseF ?? 1);
    const tailR = Math.min(0.98, Math.max(0.2, m.P.podTailR ?? 0.75));
    const NPT = 16;
    const pts = [];
    for (let i = 0; i <= NPT; i++){
        const t = i/NPT;                                 // 0 nose → 1 tail
        let r;
        if (t <= mid)
            r = 0.6 + (rMax - 0.6)*Math.pow(t/mid, noseExp);
        else {
            const s = (t - mid)/(1 - mid);
            r = rMax*(tailR + (1 - tailR)*Math.pow(1 - s, 1.4));
        }
        pts.push([r, zN - L*t]);
    }
    return { pts, zN, zT, rMax, wall, axisY };
}
export function podRadiusAt(pr, z){
    // The profile's z values DESCEND nose→tail, so z lies in segment [i-1, i] when it is
    // still at or above pts[i].z. (The old `z <=` test matched the first — nose — segment
    // for nearly every station and extrapolated its slope backwards: at the sled's aft
    // stations it reported a ~300 mm pod radius and dragged the whole sled spine with it.)
    const pts = pr.pts;
    if (z >= pts[0][1]) return pts[0][0];                // ahead of the nose
    for (let i = 1; i < pts.length; i++){
        if (z >= pts[i][1]){
            const [r0, z0] = pts[i - 1], [r1, z1] = pts[i];
            return r0 + (r1 - r0)*(z - z0)/(z1 - z0);
        }
    }
    return pts[pts.length - 1][0];                       // aft of the tail
}
// the sled's nose hinge: on the pod belly, so it follows the pod shape
function sledPivot(m){
    const pr = bodyPodProfile(m);
    return [pr.axisY - podRadiusAt(pr, POD.pivotZ) - 1, POD.pivotZ];
}
function bodyPod(m){
    const pr = bodyPodProfile(m);
    const zSplit = pr.zN - (pr.zN - pr.zT)*0.28;         // D1.6: nose cap joint
    const prof = [...pr.pts];
    for (let i = pr.pts.length - 1; i >= 0; i--){        // inner wall, closed shell
        const [r, z] = pr.pts[i];
        prof.push([Math.max(0.25, r - pr.wall), i === pr.pts.length - 1 ? pr.zT : z]);
    }
    const s = revolveZ(prof, 48);
    transXY(s, 0, pr.axisY, 0);
    const solids = [s];
    // D1.6: the nose cap is a SEPARATE part — this shell gets a mating lip at the
    // joint: the cap's inner wall slides inside the body's, so the battery bay
    // forward end is serviced by pulling the cap.
    solids.push(revolveZ([[Math.max(0.25, podRadiusAt(pr, zSplit) - pr.wall),
                           zSplit], [podRadiusAt(pr, zSplit) + 1.4, zSplit],
                          [podRadiusAt(pr, zSplit) + 1.4, zSplit + 4],
                          [Math.max(0.25, podRadiusAt(pr, zSplit) - pr.wall), zSplit + 4]], 48));
    // sled swivel clevises: two lugs per side straddling each arm's knuckle, pin bores
    // drilled at assembly (AXLE_18 stock)
    const [py, pz] = sledPivot(m);
    for (const sx of [1, -1]) for (const inb of [0, 1]){
        const x0 = sx*SLED.xArm + (inb ? SLED.thick/2 + 0.8 : -(SLED.thick/2 + 0.8 + 3));
        const x1 = x0 + 3;
        solids.push(box(Math.min(x0, x1), Math.max(x0, x1),
                        py - 4.5, py + 6, pz - 5, pz + 5));
    }
    // the KEEL BLADE (podKeel > 0): a 2 mm ventral fin following the belly meridian —
    // gives the hull a flat-bottomed waterline look and a hand-launch grip. One closed
    // U-path wall: down the belly curve, back along the fin-tip curve.
    const keel = m.P.podKeel || 0;
    if (keel > 0.5){
        const zs = [];
        for (let i = 0; i <= 16; i++)
            zs.push(pr.zN - 4 - (pr.zN - pr.zT + 6)*i/16);
        const path = [];
        for (const z of zs)
            path.push({ x: pr.axisY - podRadiusAt(pr, z), z, yT: 1, yB: -1 });
        for (let i = zs.length - 1; i >= 0; i--)
            path.push({ x: pr.axisY - podRadiusAt(pr, zs[i]) - keel, z: zs[i], yT: 1, yB: -1 });
        path.push({ ...path[0], yT: 1, yB: -1 });
        solids.push(sampleWallSolid(path, 2));
    }
    return solids;
}
// D1.6: the removable nose cap — the hatch. Its inner lip mates INSIDE the body's
// joint lip; two M3 heat-set bosses pin it. The battery slides out forward with it.
function podNose(m){
    const pr = bodyPodProfile(m);
    const zSplit = pr.zN - (pr.zN - pr.zT)*0.28;
    const rSplit = podRadiusAt(pr, zSplit);
    const prof = [];
    for (const [r, z] of pr.pts) if (z >= zSplit) prof.push([r, z]);
    if (prof.length === 0 || prof[prof.length - 1][1] !== zSplit)
        prof.push([rSplit, zSplit]);
    for (let i = prof.length - 1; i >= 0; i--){          // inner wall
        const [r, z] = prof[i];
        prof.push([Math.max(0.25, r - pr.wall), z]);
    }
    const s = revolveZ(prof, 48);
    transXY(s, 0, pr.axisY, 0);
    const solids = [s];
    // the mating lip (inside the body's) + two M3 bosses on the underside joint
    solids.push(revolveZ([[rSplit - pr.wall, zSplit], [rSplit, zSplit],
                          [rSplit, zSplit - 4], [rSplit - pr.wall, zSplit - 4]], 48));
    // the keel blade continues across the cap so the fin runs the whole hull
    const keel = m.P.podKeel || 0;
    if (keel > 0.5){
        const zs = [];
        for (let i = 0; i <= 8; i++)
            zs.push(pr.zN - 3 - (pr.zN - zSplit + 3)*i/8);
        const path = [];
        for (const z of zs)
            path.push({ x: pr.axisY - podRadiusAt(pr, z), z, yT: 1, yB: -1 });
        for (let i = zs.length - 1; i >= 0; i--)
            path.push({ x: pr.axisY - podRadiusAt(pr, zs[i]) - keel, z: zs[i], yT: 1, yB: -1 });
        path.push({ ...path[0], yT: 1, yB: -1 });
        solids.push(sampleWallSolid(path, 2));
    }
    for (const sx of [1, -1]){
        const boss = revolveZ([[0, 0], [2.4, 0], [2.4, 3.5], [0, 3.5]], 12);
        rotX(boss, Math.PI/2);
        transXY(boss, sx*12, pr.axisY - podRadiusAt(pr, zSplit + 2), zSplit + 2);
        solids.push(boss);
    }
    return solids;
}

// ───────────── sled (D1.7, final design) ─────────────
// ONE piece, not mirrored: two arms hinged on either side of the body pod at the nose —
// right where the intake meets the wing — that swoop under the craft and JOIN at the
// back: the sled simply U-turns, the arms becoming one continuous band. No eye. The
// front joints are swivels (AXLE_18 pins through the pod clevises); a spring biased to
// this landing pose locks forward for the catapult and is released by servo or altitude
// reflex to swing back (D2 hardware note). The U-turn at the back is what a catcher arm
// or catapult hook engages.
const SLED = {
    xArm: 8,                                             // arms run along the pod/nacelle sides
    depth: 6, thick: 3,
};
// the blade TOP edge (y, z), following the pod belly forward and the ground line aft
function sledSpine(m){
    const pr = bodyPodProfile(m);
    const fixed = [[-20, 86], [-30, 72], [-44, 55], [-58, 38], [-68, 22], [-74, 8],
                   [-77.5, -10], [-77.5, -118]];
    return fixed.map(([y, z]) => [Math.min(y, pr.axisY - podRadiusAt(pr, z) - 2.5), z]);
}
function sled(m){
    const solids = [];
    const spine = sledSpine(m);
    const [py, pz] = sledPivot(m);
    // one continuous U: left arm down, the back crossbar sweeping inboard-outboard, right
    // arm back up — a single wall solid, so the piece genuinely loops at the back
    const path = [];
    for (const [y, z] of spine) path.push({ x: -SLED.xArm, z, yT: y, yB: y - SLED.depth });
    path.push({ x: -5, z: -124, yT: -74, yB: -80 });
    path.push({ x: 0, z: -127, yT: -72, yB: -78 });
    path.push({ x: 5, z: -124, yT: -74, yB: -80 });
    for (let i = spine.length - 1; i >= 0; i--){
        const [y, z] = spine[i];
        path.push({ x: SLED.xArm, z, yT: y, yB: y - SLED.depth });
    }
    solids.push(sampleWallSolid(path, SLED.thick));
    const st = stock('AXLE_18');
    const rB = st ? st.boreMm/2 : 1.1;
    for (const sx of [1, -1]){                           // the two front swivel knuckles
        const pivot = revolveZ([[rB, -SLED.thick/2], [4, -SLED.thick/2], [4, SLED.thick/2], [rB, SLED.thick/2]], 20);
        rotY(pivot, Math.PI/2);
        transXY(pivot, sx*SLED.xArm, py, pz);
        solids.push(pivot);
    }
    return solids;
}
function rotY(s, ang){
    const c = Math.cos(ang), n = Math.sin(ang);
    for (let i = 0; i < s.V.length; i += 3){
        const x = s.V[i], z = s.V[i + 2];
        s.V[i] = x*c + z*n;
        s.V[i + 2] = -x*n + z*c;
    }
    return s;
}

// ───────────── The airframe print-parts builder ─────────────
/**
 * Build the printable (closed, watertight) parts of the eagle-ray airframe from a
 * DeviceSpec, in the eagle-ray model frame (mm). spec is never mutated; the live
 * model.js state is never touched.
 * @param {object} spec - DeviceSpec (spec.airframe group drives the geometry)
 * @returns {Array<{name: string, solids: Array<{V: Float32Array, I: Uint32Array}>}>}
 */
export { mkModel, ductRunHealth };
// spec-driven wrappers for the viewport, so screen and printer share one builder
export function buildBodyPod(spec){ return bodyPod(mkModel(spec)); }
export function buildSled(spec){ return sled(mkModel(spec)); }
export function buildAvionics(spec){ const m = mkModel(spec);
    return { camera: cameraMount(m), pitot: pitotMast(m), gps: gpsPuck(m) }; }
// The elevons AS DEFLECTED: the print part is neutral, the visual rotates the body and
// its horn about the hinge line by elevonDef (positive = TE down). The knuckles stay on
// the hinge — they belong to the pin, not the surface.
export function buildElevons(spec){
    const m = mkModel(spec);
    const def = (m.P.elevonDef || 0)*Math.PI/180;
    const solids = elevons(m);
    if (Math.abs(def) > 1e-6){
        const { WING } = m;
        const S2 = m.P.span/2;
        const { e0, e1 } = elevonBand();
        const clAx = 0.4/S2, tRim = elevonRimT(WING);
        const axS = (e0 + clAx + e1 - clAx)/2;
        const yH = elevonHingeY(m, axS);
        const zH = WING.zLE(axS) - WING.chord(axS)*tRim;
        for (const sSign of [1, -1]){
            const base = sSign > 0 ? 0 : 5;              // per side: body, 3 knuckles, horn
            for (const idx of [base, base + 4]){
                const s = solids[idx];
                for (let i = 0; i < s.V.length; i += 3){
                    const y = s.V[i + 1] - yH, z = s.V[i + 2] - zH;
                    s.V[i + 1] = yH + y*Math.cos(-def) - z*Math.sin(-def);
                    s.V[i + 2] = zH + y*Math.sin(-def) + z*Math.cos(-def);
                }
            }
        }
    }
    return solids;
}
export function buildAirframeParts(spec){
    const m = mkModel(spec);
    return [
        { name: 'wing-skins',   solids: wingSkins(m) },
        { name: 'motor-pod',    solids: [motorPod(m)] },
        { name: 'nacelle',      solids: [nacelle(m)] },
        { name: 'collar',       solids: collar(m) },
        { name: 'tail-vane',    solids: tailVane(m) },
        { name: 'floor-plates', solids: floorPlates(m) },
        { name: 'plenum-boxes', solids: plenumBoxes(m) },
        { name: 'duct-runs',    solids: ductRuns(m) },
        { name: 'mouth-walls',  solids: mouthWalls(m) },
        { name: 'port-flaps',   solids: portFlaps(m) },
        { name: 'elevons',      solids: elevons(m) },
        { name: 'elevon-servos', solids: elevonServos(m) },
        { name: 'servo-bays',   solids: servoBays(m) },
        { name: 'body-pod',    solids: bodyPod(m) },
        { name: 'pod-nose',    solids: podNose(m) },
        { name: 'battery-bay', solids: batteryBay(m) },
        { name: 'esc-bay',     solids: escBay(m) },
        { name: 'fc-bay',      solids: fcBay(m) },
        { name: 'camera-mount', solids: cameraMount(m) },
        { name: 'pitot-mast',  solids: pitotMast(m) },
        { name: 'pressure-taps', solids: pressureTaps(m) },
        { name: 'gps-antenna', solids: gpsPuck(m) },
        { name: 'sled',         solids: sled(m) },
    ];
}
