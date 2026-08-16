// Control surfaces and their actuation: elevons, the shared wall statements,
// the flap horn / bellcrank linkage (the single statement the print AND the
// D2.4 kinematics sweep read), and the elevon servos.
import { box, fixWinding } from '../../lib/solid.js';
import { actuator, stock } from '../../core/registries.js';
import { floorHalf, hingeKnuckle } from './shared.js';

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

export { elevonSolid, elevons };
