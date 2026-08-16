// ─────────────────────────────────────────────────────────────────────────────
// INSTALLED COMPONENTS — the hardware that goes INTO the printed craft
//
// These are not print parts: they are the bought items (battery, ESC, FC, RX,
// twelve servos, camera, GPS, motor cans) drawn where the bays actually put
// them. Every position comes from the SAME statement the printed part is built
// from — the fuselage bay for the pack/boxes, servoArmPivotY/bellcrankLayout for
// the flap servos, elevonServos' tray line for the elevons — so the viewport
// cannot show hardware anywhere the printer did not make room for it. The mass
// rollup reads the same list, which is why a component that moves in the picture
// also moves the CG.
// ─────────────────────────────────────────────────────────────────────────────
import { box, revolveZ, transXY } from '../lib/solid.js';
import { battery, esc, actuator, camera, flightController } from '../core/registries.js';
import {
    mkModel, chamberFootprints, servoArmPivotY, bellcrankLayout, SERVO_TRAY,
    elevonBand, elevonRimT, elevonHingeY, rotX, resolveFuselagePackage, fuselageBay,
} from './solids.js';

const D = (o, i, dflt) => (o && o.dimsMm && o.dimsMm[i] != null) ? o.dimsMm[i] : dflt;

/**
 * @param {object} spec DeviceSpec
 * @returns {Array<{name, kind, massG, solids}>} installed hardware in model mm
 */
export function installedComponents(spec){
    const m = mkModel(spec);
    const { P, WING, ENG } = m;
    const S2 = P.span/2;
    const pkg = resolveFuselagePackage(spec);
    const b = fuselageBay(m, pkg);
    const out = [];
    const add = (name, kind, massG, solids) => out.push({ name, kind, massG, solids });

    // ── battery pack(s): the pod's own trays, at the CG-solved station ──
    {
        const batZ = P.batteryZ ?? (b.z0 + b.z1)/2;
        let totalL = 0;
        for (const id of pkg.batteries){ const p = battery(id); totalL += p ? p.dimsMm[0] : 72; }
        let zRun = batZ - totalL/2;
        for (const id of pkg.batteries){
            const pack = battery(id);
            const L = D(pack, 0, 72), W = D(pack, 1, 35), H = D(pack, 2, 18);
            const zC = zRun + L/2; zRun += L + 2;
            const yB = b.axisY - H/2;                     // centred on the pod axis
            add(pack ? pack.name : 'battery', 'battery', (pack && pack.massG) || 110,
                [box(-W/2, W/2, yB, yB + H, zC - L/2, zC + L/2)]);
        }
    }
    // ── ESC on the pod's forward shelf ──
    {
        const e = esc(pkg.escSel || 'ESC20');
        const L = D(e, 0, 24), W = D(e, 1, 14), H = D(e, 2, 5);
        const zE = b.z0 + 0.66*(b.z1 - b.z0);
        const yB = b.axisY - H/2;
        add(e ? e.name : 'ESC', 'esc', (e && e.massG) || 8,
            [box(-W/2, W/2, yB, yB + H, zE - L/2, zE + L/2)]);
    }
    // ── FC stack + receiver on the damped shelf, aft of the pack ──
    {
        const fc = flightController('FC20');
        const L = D(fc, 0, 30), W = D(fc, 1, 30), H = D(fc, 2, 7);
        const zF = b.z0 + 0.34*(b.z1 - b.z0);
        const yB = b.axisY + 6.2;                         // on the TPU posts above the shelf
        add(fc ? fc.name : 'FC', 'fc', (fc && fc.massG) || 6,
            [box(-W/2, W/2, yB, yB + H, zF - L/2, zF + L/2)]);
        add('RX', 'rx', 3,
            [box(-9, 9, yB + H + 1, yB + H + 4, zF + L/2 + 2, zF + L/2 + 16)]);
    }
    // ── the twelve servos: 8 flap, 2 elevon, 2 vane (wing/boom mounted) ──
    {
        const sv = actuator('SV_HK5330');
        const L = D(sv, 0, 23), W = D(sv, 1, 12.4), H = D(sv, 2, 21);
        for (const st of chamberFootprints(m)){
            const ax = (st.ax0 + st.ax1)/2;
            const x = S2*ax;
            const zS = WING.zLE(ax) - WING.chord(ax)*SERVO_TRAY.tS;
            const yPiv = servoArmPivotY(m, ax);
            const yBot = yPiv - 1.5 - W;                         // can body under the spline
            const bodyBox = box(x - L/2, x + L/2, yBot, yBot + W, zS - H/2, zS + H/2);
            const sol = st.sgn > 0 ? bodyBox : mirrorAboutGull(bodyBox, m, ax);
            for (const sx of [1, -1]) add('SV_HK5330 flap ' + st.ductId0, 'servo', (sv && sv.massG) || 5.4,
                [sx > 0 ? sol : mirrorX(sol)]);
        }
        // elevon servos: the bay-bridging trays
        const { e0, e1 } = elevonBand();
        const axE = (e0 + e1)/2;
        const yH = elevonHingeY(m, axE);
        const zH = WING.zLE(axE) - WING.chord(axE)*elevonRimT(WING);
        for (const sx of [1, -1]){
            const x = sx*S2*axE;
            add('SV_HK5330 elevon', 'servo', (sv && sv.massG) || 5.4,
                [box(x - L/2, x + L/2, yH - 0.4 - W - 2, yH - 0.4 - 2, zH - 2, zH + H)]);
        }
        // vane servos on the shelf under the jet
        const es = actuator('SV_ES9051');
        const eL = D(es, 0, 19.8), eW = D(es, 1, 8), eH = D(es, 2, 16.5);
        const yT0 = ENG.yAxis() - ENG.r - 4, zT0 = ENG.zAft() - 2;
        for (const cx of [-9.5, 9.5])
            add('SV_ES9051 vane', 'servo', (es && es.massG) || 2.5,
                [box(cx - eL/2, cx + eL/2, yT0 + 2, yT0 + 2 + eH, zT0 - eW/2, zT0 + eW/2)]);
    }
    // ── camera module in the pod-nose chin mount ──
    {
        const cam = camera('CAM_NANO');
        const L = D(cam, 0, 19), W = D(cam, 1, 19), H = D(cam, 2, 18);
        const tilt = (P.camTilt || 0)*Math.PI/180;
        const zC = b.z1 - L/2 - 2, yC = b.axisY - b.rMax + 8 + H/2 - 2;
        const cb = box(-W/2, W/2, yC - H/2, yC + H/2, zC - L/2, zC + L/2);
        transXY(cb, 0, -yC, -zC); rotX(cb, tilt); transXY(cb, 0, yC, zC);
        add(cam ? cam.name : 'camera', 'camera', (cam && cam.massG) || 12, [cb]);
    }
    // ── GPS/compass puck on the pod's crown ──
    {
        const puck = revolveZ([[0, 0], [11, 0], [11, 4], [0, 4]], 24);
        transXY(puck, 0, b.axisY + b.rMax - 1, b.z0 + 0.78*(b.z1 - b.z0));
        add('GPS/compass', 'gps', 9, [puck]);
    }
    return out;
}

// the camber mirror the lower-surface trays already use
function mirrorAboutGull(s, m, ax){
    const g = m.WING.gull(ax);
    const V = Float32Array.from(s.V);
    for (let i = 1; i < V.length; i += 3) V[i] = 2*g - V[i];
    return { V, I: Uint32Array.from(s.I) };
}
function mirrorX(s){
    const V = Float32Array.from(s.V);
    for (let i = 0; i < V.length; i += 3) V[i] = -V[i];
    return { V, I: Uint32Array.from(s.I) };
}
