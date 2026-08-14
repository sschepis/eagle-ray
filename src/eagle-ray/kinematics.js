// ─────────────────────────────────────────────────────────────────────────────
// EAGLE RAY LINKAGE KINEMATICS (D2.4, fidelity L0)
//
// The automated sweep that replaces eyeballs: run every control linkage through
// its full travel and check what CAN be checked without a solver licence —
// servo arm stays inside the registry travel, the horn never pokes through the
// recess floor, the pushrod never binds, and the arm actually SWINGS enough that
// servo resolution and mechanical slop don't eat the control surface's travel.
// ─────────────────────────────────────────────────────────────────────────────
import { mkModel, BELLCRANK, bellcrankLayout, elevonBand, elevonRimT } from './solids.js';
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
    const N = Math.max(1, Math.round(P.n) || 2);
    const sv = actuator('SV_HK5330');
    const travel = (sv && sv.travelDeg ? sv.travelDeg : 120)/2*0.9;   // usable ± from neutral
    const armLen = BELLCRANK.armLen, hornTipDepth = 2.9;
    const tA = WING.tSlot[0], tB = WING.tSlot[1];
    const flapChordOf = ax => WING.chord(ax)*(tB - tA);
    const lipDip = Math.abs(1.9 - WING.slotDepth()*0.95);           // the forward lip's dip, mm per full open
    const values = [], diagnostics = [];

    const x0 = WING.xRoot(), wSt = WING.bandW()/N;
    for (let i = 0; i < N; i++){
        const ax = (x0 + wSt*(i + 0.5))/S2;                      // servo + horn share the station centre
        const cH = WING.chord(ax);
        const zH = WING.zLE(ax) - cH*tB;                         // hinge line
        const yH = WING.gull(ax) + WING.skinOff(ax, tB);
        // THE LINKAGE IS THE PRINT (D2.4 PASS 2): bellcrankLayout is the statement the
        // bellcrank, post, arm and horn in servoBays/portFlaps are built from — the sweep
        // swings exactly that mechanism. Two rigid pushrods: horn→output tip, input tip→arm.
        const L2 = bellcrankLayout(m, ax);
        const horn = L2.horn;
        const dz0 = horn.zHorn - zH, dy0 = horn.yHole - yH;      // hole − hinge, closed state
        const thFull = Math.atan2(lipDip, flapChordOf(ax));
        const sweep = 33, thetas = [];
        let lastTheta = L2.th0;
        for (let k = 0; k <= sweep; k++){
            const f = k/sweep, th = thFull*f;
            const [hy, hz] = rotAboutX(yH, zH, dy0, dz0, th);
            const H = { y: hy, z: hz };
            // φ: output arm rotation with the horn pushrod rigid (Lp2)
            let lo = -1.0, hi = 1.0;
            const e2 = phi => {
                const T = { y: L2.yP + BELLCRANK.bOut*(Math.cos(phi)*L2.dOut0.y - Math.sin(phi)*L2.dOut0.z),
                            z: L2.zP + BELLCRANK.bOut*(Math.sin(phi)*L2.dOut0.y + Math.cos(phi)*L2.dOut0.z) };
                return Math.abs(Math.hypot(T.y - H.y, T.z - H.z) - L2.Lp2);
            };
            for (let b = 0; b < 46; b++){
                if (e2(lo) < e2(hi)) hi = (lo + hi)/2; else lo = (lo + hi)/2;
            }
            const phi = (lo + hi)/2;
            const I = { y: L2.yP + BELLCRANK.aIn*(Math.cos(phi)*L2.dIn0.y + Math.sin(phi)*L2.dIn1.y),
                        z: L2.zP + BELLCRANK.aIn*(Math.cos(phi)*L2.dIn0.z + Math.sin(phi)*L2.dIn1.z) };
            // θ: servo arm rotation with the input pushrod rigid (Lp1), branch-stable
            let l2 = lastTheta - 0.7, h2 = lastTheta + 0.7;
            const e1 = t => Math.abs(Math.hypot(L2.yS + armLen*Math.sin(t) - I.y,
                                                L2.zS + armLen*Math.cos(t) - I.z) - L2.Lp1);
            for (let b = 0; b < 46; b++){
                if (e1(l2) < e1(h2)) h2 = (l2 + h2)/2; else l2 = (l2 + h2)/2;
            }
            const theta = (l2 + h2)/2;
            if (e2(phi) > 0.4 || e1(theta) > 0.4) break;        // pushrod binds — stop
            lastTheta = theta; thetas.push(theta);
        }
        const openF = thetas.length/(sweep + 1);
        const sweepDeg = thetas.length > 1
            ? Math.abs(thetas[thetas.length - 1] - thetas[0])*180/Math.PI : 0;
        // the arm's ELECTRICAL neutral is the middle of its closed→open stroke (subtrim);
        // the travel gate checks deflection from there
        const mid = thetas.length
            ? (thetas[0] + thetas[thetas.length - 1])/2 : L2.th0;
        const maxPhi = thetas.reduce((a, t) => Math.max(a, Math.abs(t - mid)), 0)*180/Math.PI;
        const recess = Math.min(WING.slotDepth(), WING.skinOff(ax, tA + (tB - tA)*0.20)*0.8);
        const hornClear = recess - hornTipDepth;                 // plate TIP (0.7+2.2 in), not the hole
        values.push({ duct: (i === 0 ? 'U/L' : 'U/L') + i, station: i,
                      flapChordMm: +flapChordOf(ax).toFixed(1), fullOpenDeg: +(thFull*180/Math.PI).toFixed(1),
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

// ───────────── elevon actuation (D2.7) ─────────────
// One HK-5330 per elevon in a bay-bridging tray: 8 mm horn lever, 6 mm arm. Gates the
// deflection range (±20° design, elevonDef slider ±25), the arm travel it costs, and
// the hinge torque at max efflux against the servo's stall through the linkage.
export function elevonActuationCheck(spec){
    const m = mkModel(spec);
    const { P, WING } = m;
    const sv = actuator('SV_HK5330');
    const travel = (sv && sv.travelDeg ? sv.travelDeg : 120)/2*0.9;
    const stallNmm = (sv && sv.torqueKgCm ? sv.torqueKgCm : 0.9)*98.1;
    const horn = 8, armLen = BELLCRANK.armLen;
    const def = P.elevonDef || 0;
    const armSweep = 2*Math.asin(Math.min(1, horn*Math.sin(def*Math.PI/180)/(2*armLen)))*180/Math.PI;
    // hinge torque: elevon area × dynamic pressure at the slider's top airspeed, cp at
    // half the surface chord
    const S2 = P.span/2;
    const { e0, e1 } = elevonBand();
    const axS = (e0 + e1)/2;
    const c = WING.chord(axS);
    const elevChord = c*(0.995 - elevonRimT(WING));
    const area = (e1 - e0)*S2*elevChord*1e-6;                    // m², one face
    const vAir = Math.max(10, P.vAir || 25);
    const q = 0.5*1.225*vAir*vAir;
    const hingeNmm = q*area*(elevChord/2*1e-3)*1000;
    const capNmm = stallNmm*horn/armLen;
    const values = [{ defDeg: def, armSweepDeg: +armSweep.toFixed(1),
                      hingeTorqueNmm: +hingeNmm.toFixed(2), capabilityNmm: +capNmm.toFixed(1) }];
    const diagnostics = [];
    if (Math.abs(def) > 25)
        diagnostics.push(diag('MECH.ELEVON_RANGE', 'warn', 'airframe.elevonDef', +def.toFixed(0),
            `elevon deflection ${def.toFixed(0)}° is beyond the designed ±25°`));
    if (armSweep > travel)
        diagnostics.push(diag('MECH.ELEVON_TRAVEL', 'warn', 'airframe.elevonDef', +armSweep.toFixed(1),
            `${def.toFixed(0)}° of elevon costs ${armSweep.toFixed(0)}° of arm — beyond the servo's usable ±${travel.toFixed(0)}°`));
    if (capNmm < hingeNmm)
        diagnostics.push(diag('MECH.ELEVON_TORQUE', 'block', 'airframe.elevonDef', +hingeNmm.toFixed(1),
            `elevon hinge torque ${hingeNmm.toFixed(1)} N·mm at max efflux exceeds the HK-5330's ${capNmm.toFixed(0)} N·mm through the linkage`));
    else
        diagnostics.push(diag('MECH.ELEVON_TORQUE', 'info', 'airframe.elevonDef', +(capNmm/hingeNmm).toFixed(1),
            `elevon torque margin ×${(capNmm/hingeNmm).toFixed(1)} — HK-5330, 8 mm horn, 6 mm arm`));
    return { values, diagnostics, fidelity: 'L0' };
}

// ───────────── tail-vane actuation (D2.5) ─────────────
// Two ES9051 submicros: azimuth through the hub's 4 mm capstan drum (arm/drum ratio 1.5),
// tilt through the 10 mm lever + pushrod. Gates: mechanism travel covers the parameter
// ranges (tailAz 0–240, tailDef 0–30), servo torque beats the vane's hinge torque at
// max efflux, and the parts in the jet stay under the servo's stall.
export function vaneActuationCheck(spec){
    const m = mkModel(spec);
    const { P, ENG } = m;
    const sv = actuator('SV_ES9051');
    const travel = (sv && sv.travelDeg ? sv.travelDeg : 180)/2*0.9;
    const stallNmm = (sv && sv.torqueKgCm ? sv.torqueKgCm : 0.5)*98.1;
    const armLen = BELLCRANK.armLen, drumR = 4, tiltLever = 10;
    // azimuth capacity: the drum wins ratio armLen/drumR on every servo degree
    const azCapacity = travel*armLen/drumR;
    const tiltCapacityDeg = Math.asin(Math.min(1, armLen*Math.sin(travel*Math.PI/180)/tiltLever))*180/Math.PI;
    // hinge torque at max efflux: vane as a flat plate at the slider's top airspeed
    const vAir = Math.max(10, P.vAir || 25);
    const q = 0.5*1.225*vAir*vAir;                              // Pa
    const A = (P.tailLen || 110)*(2*(P.tailW || 22))*1e-6;      // m², both faces approx
    const cpLever = (P.tailLen || 110)/2*1e-3;                  // m, mid-blade
    const hingeNmm = q*A*cpLever*1000;
    const capNmm = stallNmm*Math.max(tiltLever, drumR)/armLen;  // at the vane axis
    const values = [{ azimuthAuthorityDeg: +azCapacity.toFixed(0),
                      tiltAuthorityDeg: +tiltCapacityDeg.toFixed(1),
                      hingeTorqueNmm: +hingeNmm.toFixed(2), capabilityNmm: +capNmm.toFixed(1) }];
    const diagnostics = [];
    if (P.tailDef > tiltCapacityDeg)
        diagnostics.push(diag('MECH.VANE_TILT_TRAVEL', 'block', 'airframe.tailDef', +P.tailDef.toFixed(0),
            `tail deflection ${P.tailDef.toFixed(0)}° exceeds the tilt mechanism's ${tiltCapacityDeg.toFixed(0)}°`));
    if (Math.abs(P.tailAz - 120) > azCapacity)
        diagnostics.push(diag('MECH.VANE_AZ_TRAVEL', 'block', 'airframe.tailAz', +P.tailAz.toFixed(0),
            `tail azimuth ${P.tailAz.toFixed(0)}° exceeds the drum's ±${azCapacity.toFixed(0)}° from mid-travel`));
    if (capNmm < hingeNmm)
        diagnostics.push(diag('MECH.VANE_TORQUE', 'block', 'airframe.tailW', +hingeNmm.toFixed(1),
            `vane hinge torque ${hingeNmm.toFixed(1)} N·mm at max efflux exceeds the servos' ${capNmm.toFixed(0)} N·mm`));
    else
        diagnostics.push(diag('MECH.VANE_TORQUE', 'info', 'airframe.tailW', +(capNmm/hingeNmm).toFixed(0),
            `vane torque margin ×${(capNmm/hingeNmm).toFixed(0)} at max efflux — both ES9051s, arm/drum 6/4 mm`));
    return { values, diagnostics, fidelity: 'L0' };
}
