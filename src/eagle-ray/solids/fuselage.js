// ─────────────────────────────────────────────────────────────────────────────
// REMOVABLE CENTER FUSELAGE — the swappable pod lock + contents (D1.8)
//
// The center fuselage is ONE pod (the teardrop, solids/pod.js) sitting at wing
// height with a radius larger than the wing's half-thickness, so its upper part
// draws outside the wing's bounds into clean air. This module owns the DOCK that
// bonds to the airframe, the pod's bayonet male (spigot + lugs), the internal trays,
// and the air-data sensors mounted on the exposed skin. Drop the pod in (lugs through
// the gaps), twist ~60° (lugs under the ledges) to lock; twist back and lift to swap.
// ─────────────────────────────────────────────────────────────────────────────
import { revolveZ, box, transXY, fixWinding, sectorShell, radialPlate } from '../../lib/solid.js';
import { rotX } from './shared.js';
import { battery, esc, flightController, camera } from '../../core/registries.js';
import { bodyPod } from './pod.js';

// The bayonet lock (mm), in the lock's own z-axis frame where +z is "toward the wing"
// (vertical after rotX). 3 lugs / 3 ledges, ~60° twist.
const LOCK = {
    rDock: 13,        // socket ring outer radius
    rSpig: 11,        // pod spigot radius
    drop: 0.5,        // radial clearance spigot ↔ ring
    lugR: 1.7,        // lug radial extent beyond the spigot
    lugArc: 42,       // degrees of arc per lug AND per ledge
    ringH: 3.0,       // socket ring height (0..ringH)
    ledgeT: 1.5,      // ledge thickness (spans ringH-ledgeT .. ringH)
    lugT: 1.3,        // lug thickness (spans spigotH-lugT .. spigotH)
    spigotH: 4.3,     // spigot depth below the pod belly (= ringH + lugT)
    twist: 60,        // degrees to lock
};

// ───────────── placement (the pod's own footprint) ─────────────
export function fuselageBayRaw(P, WING, DUCT, pkg){
    const ax = 0.045;
    const z1 = WING.zRootLE() + (pkg.noseOverhang ?? 0);  // nose — overhangs the root LE
    const z0 = WING.zRootLE() - 100;                      // tail — aft, over the engine bay
    const rMax = pkg.r, axisY = 0;                        // wing height
    return { z0, z1, rMax, axisY, ax, zC: (z0 + z1)/2, yFloor: axisY - rMax };
}
export function fuselageBay(m, pkg){ return fuselageBayRaw(m.P, m.WING, m.DUCT, pkg); }

// Place a lock-axis solid onto the pod's belly centre, axis vertical.
function onBelly(s, b){ rotX(s, Math.PI/2); return transXY(s, 0, b.yFloor, b.zC); }

// ───────────── the DOCK (fixed part, bonded to the airframe under the pod belly) ─────────────
export function fuselageSocket(m, pkg){
    const b = fuselageBay(m, pkg);
    const M = 36, rIn = LOCK.rSpig + LOCK.drop;
    const solids = [];
    solids.push(onBelly(revolveZ([[0, -0.8], [LOCK.rDock + 2, -0.8], [LOCK.rDock + 2, 0.2], [0, 0.2]], M), b));
    solids.push(onBelly(revolveZ([[rIn, 0], [LOCK.rDock, 0], [LOCK.rDock, LOCK.ringH], [rIn, LOCK.ringH]], M), b));
    for (let k = 0; k < 3; k++){
        const c = Math.PI*k/1.5;
        const a0 = c - LOCK.lugArc*Math.PI/360, a1 = c + LOCK.lugArc*Math.PI/360;
        solids.push(onBelly(sectorShell(LOCK.ringH - LOCK.ledgeT, LOCK.ringH, a0, a1, () => LOCK.rDock, LOCK.rDock - rIn), b));
        solids.push(onBelly(radialPlate(
            [[rIn, LOCK.ringH - LOCK.ledgeT], [LOCK.rDock, LOCK.ringH - LOCK.ledgeT], [LOCK.rDock, LOCK.ringH + 0.6], [rIn, LOCK.ringH + 0.6]],
            1.2, a1), b));
    }
    return solids;
}

function podSpigot(b){
    const solids = [];
    solids.push(revolveZ([[0, 0], [LOCK.rSpig, 0], [LOCK.rSpig, LOCK.spigotH], [0, LOCK.spigotH]], 36));
    for (let k = 0; k < 3; k++){
        const c = Math.PI*k/1.5;
        const a0 = c - LOCK.lugArc*Math.PI/360, a1 = c + LOCK.lugArc*Math.PI/360;
        solids.push(sectorShell(LOCK.spigotH - LOCK.lugT, LOCK.spigotH, a0, a1, () => LOCK.rSpig + LOCK.lugR, LOCK.lugR));
    }
    return solids.map(s => onBelly(s, b));
}

// ───────────── internal trays (inside the pod, on the pod centreline) ─────────────
function batteryTrays(b, pkg, batZ){
    const t = 1.2, solids = [];
    let totalL = 0;
    for (const id of pkg.batteries){ const p = battery(id); totalL += p ? p.dimsMm[0] : 72; }
    let zRun = batZ - totalL/2;
    for (const id of pkg.batteries){
        const pack = battery(id);
        const L = pack ? pack.dimsMm[0] : 72, W = pack ? pack.dimsMm[1] : 35, H = pack ? pack.dimsMm[2] : 18;
        const zC = zRun + L/2; zRun += L + 2;
        const yB = b.axisY - H/2;                         // battery centred on the pod axis
        solids.push(box(-W/2 - t, W/2 + t, yB - t, yB, zC - L/2 - t, zC + L/2 + t));
        for (const s of [-1, 1])
            solids.push(box(s*W/2, s*(W/2 + t), yB - t, yB + H + t, zC - L/2 - t, zC + L/2 + t));
        for (const s of [-1, 1])
            solids.push(box(-W/2 - t, W/2 + t, yB + H, yB + H + t, s*L/2, s*(L/2 + t)));
    }
    return solids;
}
function escShelf(b, pkg){
    const e = esc(pkg.escSel || 'ESC20');
    const L = e ? e.dimsMm[0] : 24, W = e ? e.dimsMm[1] : 14, H = e ? e.dimsMm[2] : 5;
    const t = 1.2, yB = b.axisY - H/2;
    const zE = b.z0 + 0.66*(b.z1 - b.z0);
    const solids = [];
    solids.push(box(-W/2 - t, W/2 + t, yB - t, yB, zE - L/2 - t, zE + L/2 + t));
    for (const s of [-1, 1])
        solids.push(box(s*W/2, s*(W/2 + t), yB - t, yB + H + t, zE - L/2 - t, zE + L/2 + t));
    return solids;
}
function fcShelf(b){
    const fc = flightController('FC20');
    const L = fc ? fc.dimsMm[0] : 30, mt = fc ? fc.mountSpacingMm : 30.5;
    const t = 1.2, yB = b.axisY + 4;                     // on posts above the pack
    const zF = b.z0 + 0.34*(b.z1 - b.z0);
    const solids = [];
    solids.push(box(-L/2 - 1.5, L/2 + 1.5, yB, yB + t, zF - L/2 - 1.5, zF + L/2 + 1.5));
    for (const sx of [1, -1]) for (const sz of [1, -1]){
        solids.push(box(sx*mt/2 - 2.5, sx*mt/2 + 2.5, yB - 4, yB + 6.2, sz*mt/2 - 2.5, sz*mt/2 + 2.5));
    }
    return solids;
}

// ───────────── sensors mounted ON the exposed upper part of the pod ─────────────
function podPitot(b){
    const solids = [];
    const tube = revolveZ([[0.8, -2], [0.8, 14], [0, 14]], 12);
    rotX(tube, Math.PI/2);
    transXY(tube, 0, b.axisY, b.z1 - 2);
    solids.push(tube);
    solids.push(box(-4, 4, b.axisY - 2.2, b.axisY - 0.4, b.z1 - 6, b.z1 + 1));
    return solids;
}
function podGps(b){
    const puck = revolveZ([[0, -1], [11, -1], [11, 3], [4, 4.5], [0, 5]], 24);
    transXY(puck, 0, b.axisY + b.rMax - 1, b.z0 + 0.78*(b.z1 - b.z0));
    return [puck];
}
function podCamera(b){
    const cam = camera('CAM_NANO');
    const L = cam ? cam.dimsMm[0] : 19, H = cam ? cam.dimsMm[2] : 18, lens = cam ? cam.lensDiaMm : 8;
    const yC = b.axisY - b.rMax + 8;                     // chin, below the nose
    const house = box(-L/2 - 1.5, L/2 + 1.5, yC - 2, yC + H - 2, b.z1 - L - 2, b.z1 - 2);
    const shroud = revolveZ([[lens/2, -4], [lens/2 + 1.6, -4], [lens/2 + 1.6, 6], [lens/2, 6]], 20);
    rotX(shroud, Math.PI/2);
    transXY(shroud, 0, yC + H/2 - 4, b.z1 - 2);
    return [house, shroud];
}
function podSensorPads(b, n){
    const pads = [];
    for (let i = 0; i < n; i++){
        const f = 0.5 + (i - (n - 1)/2)*0.22;
        const z = b.z0 + f*(b.z1 - b.z0);
        pads.push(box(-7, 7, b.axisY + b.rMax - 0.6, b.axisY + b.rMax + 0.6, z - 7, z + 7));
    }
    return pads;
}

// ───────────── the removable POD (one part per package) ─────────────
export function fuselagePod(m, pkg){
    const b = fuselageBay(m, pkg);
    const solids = [];
    // the teardrop shell (bodyPod: shell + sled clevises + keel)
    for (const s of bodyPod(m)) solids.push(s);
    // the bayonet male + internal trays
    for (const s of podSpigot(b)) solids.push(s);
    const batZ = m.P.batteryZ ?? (b.z0 + b.z1)/2;
    for (const s of batteryTrays(b, pkg, batZ)) solids.push(s);
    if (pkg.escSel) for (const s of escShelf(b, pkg)) solids.push(s);
    if (pkg.fc) for (const s of fcShelf(b)) solids.push(s);
    // sensors on the exposed skin
    if (pkg.pitot) for (const s of podPitot(b)) solids.push(s);
    if (pkg.gps) for (const s of podGps(b)) solids.push(s);
    if (pkg.camera) for (const s of podCamera(b)) solids.push(s);
    for (const s of podSensorPads(b, pkg.sensorPads || 0)) solids.push(s);
    return solids;
}
