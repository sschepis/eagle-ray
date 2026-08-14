// ─────────────────────────────────────────────────────────────────────────────
// EAGLE RAY LINKAGE KINEMATICS (D2.4, fidelity L0)
//
// The automated sweep that replaces eyeballs: run every control linkage through
// its full travel and check what CAN be checked without a solver licence —
// servo arm stays inside the registry travel, the horn never pokes through the
// recess floor, the pushrod never binds, and the arm actually SWINGS enough that
// servo resolution and mechanical slop don't eat the control surface's travel.
// ─────────────────────────────────────────────────────────────────────────────
import { mkModel, flapHornPoint, servoArmPivotY, SERVO_TRAY } from './solids.js';
import { actuator } from '../core/registries.js';
import { diag } from '../core/diagnostics.js';

const rotAboutX = (y, z, dy, dz, th) => [
    y + dy*Math.cos(th) - dz*Math.sin(th),
    z + dy*Math.sin(th) + dz*Math.cos(th),
];

/**
 * Flap linkage sweep: for every flap, solve the servo-arm angle that keeps the
 * pushrod at its closed-state length while the flap rotates through 0–100 % open
 * (rotation from the visual model: the forward lip dips lipDip per full open,
 * hinged at the aft lip). Reports arm sweep and clearance violations.
 * @param {object} spec - DeviceSpec
 * @returns {{values: Array, diagnostics: Array, fidelity: string}}
 */
export function flapKinematicsCheck(spec){
    const m = mkModel(spec);
    const { P, WING } = m;
    const S2 = P.span/2;
    const N2 = Math.max(1, Math.round(P.n) || 2);
    const N = Math.max(1, Math.round(P.n) || 2);
    const sv = actuator('SV_HK5330');
    const travel = (sv && sv.travelDeg ? sv.travelDeg : 120)/2*0.9;   // usable ± from neutral
    const armLen = 6, tServo = SERVO_TRAY.tS, hornT = 0.20, hornTipDepth = 2.9;
    const tA = WING.tSlot[0], tB = WING.tSlot[1];
    const flapChordOf = ax => WING.chord(ax)*(tB - tA);
    const lipDip = Math.abs(1.9 - WING.slotDepth()*0.95);           // the forward lip's dip, mm per full open
    const values = [], diagnostics = [];

    const x0 = WING.xRoot(), wSt = WING.bandW()/N;
    for (let i = 0; i < N; i++){
        const axS0 = (x0 + wSt*i)/S2, axS1 = (x0 + wSt*(i + 1))/S2;
        const pad = (axS1 - axS0)*0.06;
        const axH = (axS0 + pad*1.4 + axS1 - pad*1.4)/2;        // horn at flap mid-span
        const axS = (axS0 + axS1)/2;                             // servo at station centre
        const cH = WING.chord(axH), cS = WING.chord(axS);
        const zH = WING.zLE(axH) - cH*tB;                        // hinge line
        const yH = WING.gull(axH) + WING.skinOff(axH, tB);
        // The horn the sweep swings is the horn portFlaps PRINTS — same plate, same
        // hole — and the arm pivots where servoBays puts the spline, not a re-derivation.
        const { zHorn, yHole } = flapHornPoint(m, axH, 1);
        const dz0 = zHorn - zH, dy0 = yHole - yH;                // hole − hinge, closed state
        const zS = WING.zLE(axS) - cS*tServo;
        const yS = servoArmPivotY(m, axS);
        // Shaft SPANWISE (the servo lies flat, long axis chordwise): the arm sweeps the
        // y-z plane — the plane the horn actually dips in. A vertical shaft would swing
        // the arm in x-z and the linkage would lock, pushrod-rigid, at 0° of motion.
        const Tx = () => S2*axS;
        const Ty = phi => yS + armLen*Math.sin(phi);
        const Tz = phi => zS + armLen*Math.cos(phi);
        const T0 = [Tx(), Ty(0), Tz(0)];
        const thFull = Math.atan2(lipDip, flapChordOf(axH));
        const sweep = 33, phis = [];
        for (let k = 0; k <= sweep; k++){
            const f = k/sweep, th = thFull*f;
            const [hy, hz] = rotAboutX(yH, zH, dy0, dz0, th);
            const H = [S2*axH, hy, hz];
            const Lp = Math.hypot(H[0] - T0[0], H[1] - T0[1], H[2] - T0[2]);
            // solve φ (bisection): |H − T(φ)| = Lp
            let lo = -Math.PI/2, hi = Math.PI/2;
            const err = phi => Math.abs(Math.hypot(H[0] - Tx(), H[1] - Ty(phi), H[2] - Tz(phi)) - Lp);
            for (let b = 0; b < 42; b++){
                const m1 = (lo + hi)/2;
                if (err(m1 - 1e-6) < err(m1 + 1e-6)) hi = m1; else lo = m1;
            }
            const phi = (lo + hi)/2;
            if (err(phi) > 0.5) break;                           // pushrod binds — stop
            phis.push({ f, phi });
        }
        const openF = phis.length ? phis[phis.length - 1].f : 0;
        const sweepDeg = phis.length > 1
            ? Math.abs(phis[phis.length - 1].phi - phis[0].phi)*180/Math.PI : 0;
        const maxPhi = phis.reduce((a, p) => Math.max(a, Math.abs(p.phi)), 0)*180/Math.PI;
        const recess = Math.min(WING.slotDepth(), WING.skinOff(axH, tA + (tB - tA)*hornT)*0.8);
        const hornClear = recess - hornTipDepth;                 // plate TIP (0.7+2.2 in), not the hole
        values.push({ duct: (i === 0 ? 'U/L' : 'U/L') + i, station: i,
                      flapChordMm: +flapChordOf(axH).toFixed(1), fullOpenDeg: +(thFull*180/Math.PI).toFixed(1),
                      openFReached: +openF.toFixed(2), armSweepDeg: +sweepDeg.toFixed(1),
                      maxArmDeg: +maxPhi.toFixed(1), hornClearMm: +hornClear.toFixed(2) });
        if (openF < 0.95)
            diagnostics.push(diag('MECH.FLAP_BINDS', 'block', 'airframe.portOpen', +openF.toFixed(2),
                `station ${i} flap linkage binds at ${(100*openF).toFixed(0)} % open — pushrod geometry needs rework`));
        if (maxPhi > travel)
            diagnostics.push(diag('MECH.FLAP_TRAVEL', 'warn', 'airframe.portOpen', +maxPhi.toFixed(1),
                `station ${i} arm swings ${maxPhi.toFixed(1)}° — beyond the servo's usable ±${travel.toFixed(0)}°`));
        if (sweepDeg < 8)
            diagnostics.push(diag('MECH.FLAP_RESOLUTION', 'warn', 'airframe.portOpen', +sweepDeg.toFixed(1),
                `station ${i} full travel is only ${sweepDeg.toFixed(1)}° of arm — slop and servo deadband eat the range; shorten the arm or lengthen the horn`));
        if (hornClear < 0.3)
            diagnostics.push(diag('MECH.FLAP_HORN_CLEAR', 'block', 'airframe.portOpen', +hornClear.toFixed(2),
                `station ${i} horn tip sits ${hornClear.toFixed(2)} mm off the recess floor — it will strike`));
    }
    // elevon quick numbers (servo pocket lands next increment): 8 mm horn lever, ±20° travel
    const elevonPhi = Math.asin(Math.min(1, 8*Math.sin(20*Math.PI/180)/armLen))*180/Math.PI;
    diagnostics.push(diag('MECH.ELEVON_SWEEP', 'info', 'airframe.span', +elevonPhi.toFixed(1),
        `elevon ±20° needs ${elevonPhi.toFixed(1)}° of arm at the planned 8 mm horn — comfortable in registry travel`));
    return { values, diagnostics, fidelity: 'L0' };
}
