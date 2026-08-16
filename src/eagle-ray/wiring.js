// ─────────────────────────────────────────────────────────────────────────────
// EAGLE RAY WIRING MODEL (D4.6)
//
// Harnesses as polyline components: every run has a path (through the craft's
// own cavities), a gauge, a mass, and a keep-out check against the things that
// must not be crossed — duct run tubes and the flap hinge lines. The paths run
// along the floor plate or the chamber roofs, which is where the printed
// channels are; the wingtip antenna runs take the tip rib channels.
// ─────────────────────────────────────────────────────────────────────────────
import { mkModel, ductGates, chamberFootprints, elevonBand, floorHalf, fuselageBay, FUSELAGE_PACKAGES } from './solids.js';
import { diag } from '../core/diagnostics.js';

const WIRE_G_PER_M = 1.5;                                   // 28 AWG silicone, ~1.5 g/m
const CONNECTOR_G = 0.6;
const KEEPOUT_MM = 4;

// A run: label, polyline of {x, y, z} (model mm), gauges (conductors), fixed items
// the path must not come within KEEPOUT of are checked separately.
export function wireRuns(m){
    const { P, WING } = m;
    const S2 = P.span/2;
    const floorY = ax => WING.gull(ax) + floorHalf(m, ax, 0.5);
    const zAt = (ax, t) => WING.zLE(ax) - WING.chord(ax)*t;
    const runs = [];
    // the electronics live in the removable pod now: battery mid-bay (solved z),
    // ESC forward, FC aft — all on the centreline, on the bay floor
    const pkg = FUSELAGE_PACKAGES[P.fuselageSel || 'standard'] || FUSELAGE_PACKAGES.standard;
    const b = fuselageBay(m, pkg);
    const yB = b.axisY;
    const esc = { x: 0, y: yB, z: b.z0 + 0.66*(b.z1 - b.z0) };
    const fc = { x: 0, y: yB, z: b.z0 + 0.34*(b.z1 - b.z0) };
    const batZ = P.batteryZ ?? (b.z0 + b.z1)/2;
    // battery → ESC → FC, straight along the bay floor; FC → motor drops through the wing
    runs.push({ label: 'battery→ESC', g: 2, pts: [
        { x: 0, y: yB, z: batZ }, esc,
    ]});
    runs.push({ label: 'ESC→FC', g: 3, pts: [esc, fc] });
    runs.push({ label: 'FC→motor', g: 3, pts: [
        fc, { x: S2*0.10, y: floorY(0.10), z: WING.zLE(0.10) - WING.chord(0.10)*0.3 },
        { x: 0, y: -P.motorDrop - 2, z: WING.zRootLE() - P.chord*0.42 - P.motorPos + 20 },
    ]});
    // FC → the 8 flap servos + 2 elevon servos, riding the chamber floors
    for (const st of chamberFootprints(m)){
        if (st.sgn < 0) continue;                           // mirrored half
        const axS = (st.ax0 + st.ax1)/2;
        const zS = WING.zLE(axS) - WING.chord(axS)*0.30;
        runs.push({ label: 'FC→servo ' + st.ductId0, g: 3, pts: [
            fc, { x: S2*axS, y: floorY(axS), z: zS },
        ]});
    }
    for (const sx of [1, -1]){
        const axE = (elevonBand().e0 + elevonBand().e1)/2;
        // the elevon bay has no duct tubes of its own, but every chordwise run crosses
        // the collectors — ride the ROOT RIB GAP (the harness channel between the wing
        // root and the nacelle fairing) aft, then out along the bay
        const gap = m.DUCT.rFair() + 2;
        runs.push({ label: 'FC→elevon ' + (sx > 0 ? 'R' : 'L'), g: 3, pts: [
            fc, { x: sx*gap, y: floorY(0.30), z: zAt(0.30, 0.62) },
            { x: sx*gap, y: WING.gull(0.72) - WING.skinOff(0.72, 0.97) - 1, z: zAt(0.72, 0.97) },
            { x: sx*S2*axE, y: WING.gull(axE) - WING.skinOff(axE, 0.97) - 1, z: zAt(axE, 0.97) },
            { x: sx*S2*axE, y: floorY(axE) - 4, z: zAt(axE, 0.86) },
        ]});
    }
    // FC → vane servos: down the root gap and the tail boom shelf (clear of the collar)
    runs.push({ label: 'FC→vane', g: 3, pts: [
        fc, { x: 0, y: WING.gull(0.2), z: zAt(0.2, 0.6) },
        { x: 0, y: -P.motorDrop - 18, z: WING.zRootLE() - P.chord*0.42 - P.motorPos - P.motorLen/2 },
    ]});
    const gps = { x: S2*0.10, y: WING.gull(0.10) + WING.skinOff(0.10, 0.10), z: WING.zLE(0.10) - WING.chord(0.10)*0.10 };
    runs.push({ label: 'GPS→FC', g: 4, pts: [gps, fc] });
    const camZ = WING.zRootLE() + 12;
    runs.push({ label: 'camera→FC', g: 3, pts: [
        { x: 0, y: -P.podDrop - 20, z: camZ },
        { x: S2*0.10, y: floorY(0.10), z: 70 }, fc,
    ]});
    return runs;
}

/**
 * @param {object} spec DeviceSpec
 * @returns {{ runs: Array, totalLengthMm, totalMassG, diagnostics }}
 */
export function wiringCheck(spec){
    const m = mkModel(spec);
    const runs = wireRuns(m);
    let total = 0;
    const diagnostics = [];
    const gate = ductGates(m);
    const runAxis = (a, b) => {
        const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
        const l = Math.hypot(dx, dy, dz);
        return { dx: dx/l, dy: dy/l, dz: dz/l, l };
    };
    for (const r of runs){
        for (let i = 0; i < r.pts.length - 1; i++){
            total += Math.hypot(
                r.pts[i + 1].x - r.pts[i].x,
                r.pts[i + 1].y - r.pts[i].y,
                r.pts[i + 1].z - r.pts[i].z);
        }
        // keep-out vs duct run tubes: the run axis vs each tube's straight axis
        for (const gp of gate){
            const A = { x: gp.gA.c[0], y: gp.gA.c[1], z: gp.gA.c[2] };
            const B = { x: gp.gB.c[0], y: gp.gB.c[1], z: gp.gB.c[2] };
            const mid = { x: (A.x + B.x)/2, y: (A.y + B.y)/2, z: (A.z + B.z)/2 };
            for (let i = 0; i < r.pts.length - 1; i++){
                const a = r.pts[i], b = r.pts[i + 1];
                const d = distSegSeg(a, b, A, B);
                if (d < KEEPOUT_MM + 2)
                    diagnostics.push(diag('WIRE_KEEPOUT', 'warn', 'airframe.n', +d.toFixed(1),
                        `${r.label} passes ${d.toFixed(1)} mm from a collector run tube at z ${mid.z.toFixed(0)} — route it around or through a floor channel`));
            }
        }
    }
    const massG = total/1000*WIRE_G_PER_M + runs.length*CONNECTOR_G;
    diagnostics.push(diag('WIRE_HARNESS', 'info', 'airframe.massG', +massG.toFixed(1),
        `${runs.length} runs · ${(total/1000).toFixed(2)} m · ${massG.toFixed(1)} g of harness — already in the D3.5 allowance`));
    return { runs, totalLengthMm: +total.toFixed(0), totalMassG: +massG.toFixed(1), diagnostics };
}

function distSegSeg(a1, a2, b1, b2){
    // segment-segment distance (adapted Moller): L0 — sample both segments
    let best = Infinity;
    for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++){
        const t1 = i/8, t2 = j/8;
        best = Math.min(best, Math.hypot(
            (a1.x + (a2.x - a1.x)*t1) - (b1.x + (b2.x - b1.x)*t2),
            (a1.y + (a2.y - a1.y)*t1) - (b1.y + (b2.y - b1.y)*t2),
            (a1.z + (a2.z - a1.z)*t1) - (b1.z + (b2.z - b1.z)*t2)));
    }
    return best;
}
