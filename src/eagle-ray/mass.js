// ─────────────────────────────────────────────────────────────────────────────
// EAGLE RAY MASS & CG ROLLUP (D3.5) + battery-position solve (D3.3) + gate (D3.6)
//
// Every gram has a name: printed parts from solid volume × material density
// (exact tetrahedral volumes/centroids), purchased parts from the registries
// (motor by can diameter, battery pack, ESC, 8+2 flap/elevon servos, 2 vane
// servos), plus a wiring allowance. The battery is then SOLVED along the pod
// axis so the all-up CG lands on the cgBelow target — the pack is the one mass
// the layout is allowed to move, which is what "position solved from the CG
// target rather than fixed" means. If the solve leaves the pod interior, the
// CG envelope gate fires: the target is unreachable with that pack.
// ─────────────────────────────────────────────────────────────────────────────
import { battery, esc, actuator, material, MOTORS } from '../core/registries.js';
import { mkModel, buildAirframeParts, SHELL_WALL, resolveFuselagePackage, FUSELAGE_PACKAGES, fuselageBay, fuselageBayRaw, fuselageBatterySpan } from './solids.js';
import { diag } from '../core/diagnostics.js';

// Exact closed-solid volume + centroid (tetrahedral sum over the triangle soup).
export function solidVolumeCentroid(s){
    const V = s.V, I = s.I;
    let v = 0, cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < I.length; i += 3){
        const a = I[i]*3, b = I[i + 1]*3, c = I[i + 2]*3;
        const ax = V[a], ay = V[a + 1], az = V[a + 2];
        const bx = V[b], by = V[b + 1], bz = V[b + 2];
        const cx2 = V[c], cy2 = V[c + 1], cz2 = V[c + 2];
        const tv = (ax*(by*cz2 - bz*cy2) + ay*(bz*cx2 - bx*cz2) + az*(bx*cy2 - by*cx2))/6;
        v += tv;
        cx += tv*(ax + bx + cx2)/4;
        cy += tv*(ay + by + cy2)/4;
        cz += tv*(az + bz + cz2)/4;
    }
    return { v: Math.abs(v), c: v ? { x: cx/v, y: cy/v, z: cz/v } : { x: 0, y: 0, z: 0 } };
}

/** Motor registry entry whose can diameter matches the model's (D3.1 merge). */
export function selectedMotor(motorD){
    let best = null, bestD = 1e9;
    for (const id of Object.keys(MOTORS)){
        const d = Math.abs(MOTORS[id].motorD - (motorD || 28));
        if (d < bestD){ bestD = d; best = MOTORS[id]; best.id = id; }
    }
    return best;
}

const SERVO_COUNT = { HK5330: 10, ES9051: 2 };      // 8 flaps + 2 elevons; 2 vane

/**
 * The all-up rollup. `opts.parts` may carry the export's audited parts (with the
 * same solids) so the budget and the STLs agree; `opts.volumes` lets the caller
 * pin per-part volumes (the audit's manifold numbers) over the tetrahedral ones.
 * @param {object} spec DeviceSpec (airframe + motor groups drive it)
 * @param {{ parts?: Array, material?: string, batterySel?: string, escSel?: string }} opts
 * @returns {{ totalMassG, cg:{x,y,z}, targetZ, batteryZ, battery, items, reachable }}
 */
export function massRollup(spec, opts = {}){
    const m = mkModel(spec);
    const { P, WING } = m;
    const mat = material(opts.material || 'pla');
    const rho = (mat && mat.density) || 1.24;                       // g/cm³
    const parts = opts.parts || buildAirframeParts(spec);
    const items = [];
    let M0 = 0, Mz0 = 0;
    // The whole-craft UNION is the printed mass: the parts overlap at their design
    // mates, so per-part volumes double-count. When the caller passes the union's
    // volume/centroid (the export computes them with manifold-3d), use it; the
    // per-part tetrahedral pass below is the fallback (and still feeds the item
    // table's per-part numbers).
    if (opts.printedVolumeMm3){
        const massG = opts.printedVolumeMm3*0.001*rho;
        const cgz = (opts.printedCg && opts.printedCg.z) || 0;
        items.push({ kind: 'printed', name: 'airframe (union)', massG: +massG.toFixed(1), cgZ: +cgz.toFixed(1) });
        M0 += massG; Mz0 += massG*cgz;
    } else {
        for (const part of parts){
            let v = 0, z = 0;
            for (const s of part.solids){
                const vc = solidVolumeCentroid(s);
                v += vc.v; z += vc.v*vc.c.z;
            }
            const massG = v*0.001*rho;                              // mm³ → cm³ → g
            const cgz = v ? z/v : 0;
            items.push({ kind: 'printed', name: part.name, massG: +massG.toFixed(1), cgZ: +cgz.toFixed(1) });
            M0 += massG; Mz0 += massG*cgz;
        }
    }
    const motor = selectedMotor(P.motorD);
    const motMass = (motor && motor.massG) || 30;
    const motZ = WING.zRootLE() - P.chord*0.42 - P.motorPos + P.motorLen/2;
    items.push({ kind: 'motor', name: motor ? motor.id : 'motor', massG: motMass, cgZ: +motZ.toFixed(1) });
    M0 += motMass; Mz0 += motMass*motZ;
    for (const [id, n] of Object.entries(SERVO_COUNT)){
        const sv = actuator('SV_' + (id === 'HK5330' ? 'HK5330' : 'ES9051'));
        const mass = n*((sv && sv.massG) || 5);
        // servos ride the floor plate at ~30 % chord, both wings
        const zS = WING.zLE(0.4) - WING.chord(0.4)*0.30;
        items.push({ kind: 'servo', name: 'SV_' + id + ' ×' + n, massG: +mass.toFixed(1), cgZ: +zS.toFixed(1) });
        M0 += mass; Mz0 += mass*zS;
    }
    const pkg = resolveFuselagePackage(spec);
    const bay = fuselageBay(m, pkg);
    const addItem = (kind, name, massG, z) => {
        items.push({ kind, name, massG: +massG.toFixed(1), cgZ: +z.toFixed(1) });
        M0 += massG; Mz0 += massG*z;
    };
    // FC + RX + camera + GPS now live in the pod, so they join the rollup by name.
    const zF = bay.z0 + 0.34*(bay.z1 - bay.z0);
    if (pkg.fc) addItem('fc', 'FC20', 6, zF);
    if (pkg.rx) addItem('rx', 'RX', 3, zF);
    if (pkg.camera) addItem('camera', 'CAM_NANO', 12, bay.z1 - 12);
    if (pkg.gps) addItem('gps', 'GPS/compass', 9, bay.z0 + 0.78*(bay.z1 - bay.z0));

    const escE = esc(pkg.escSel || 'ESC20');
    const escMass = (escE && escE.massG) || 8;
    const zE = bay.z0 + 0.66*(bay.z1 - bay.z0);          // the pod's forward shelf
    addItem('esc', pkg.escSel || 'ESC20', escMass, zE);
    const wireMass = 0.04*M0;
    M0 += wireMass;
    items.push({ kind: 'allowance', name: 'wiring + harness', massG: +wireMass.toFixed(1), cgZ: 0 });

    // THE BATTERY SOLVE (D3.3): the stack lands where the all-up CG hits the target.
    let batMass = 0;
    for (const id of pkg.batteries){ const p = battery(id); batMass += (p && p.massG) || 73; }
    const batSpan = fuselageBatterySpan(pkg);
    const pack = battery(pkg.batteries[0]);
    const zNose = WING.zRootLE();
    const targetZ = zNose - P.cgBelow;
    let batteryZ = (targetZ*(M0 + batMass) - Mz0)/batMass;
    // along the pod (the pack's only home — the belly is the engine's, the wing
    // interior the plenums'), clear of its end walls and the strap rails
    batteryZ = Math.max(bay.z0 + batSpan/2 + 6, Math.min(bay.z1 - batSpan/2 - 6, batteryZ));
    const reachable = Math.abs(batteryZ - (targetZ*(M0 + batMass) - Mz0)/batMass) < 1e-9;
    items.push({ kind: 'battery', name: pkg.batteries.join('+'), massG: +batMass.toFixed(1), cgZ: +batteryZ.toFixed(1) });
    const totalMassG = M0 + batMass;
    const cgZ = (Mz0 + batMass*batteryZ)/totalMassG;
    return {
        totalMassG: +totalMassG.toFixed(1),
        cg: { x: 0, y: 0, z: +cgZ.toFixed(1) },
        targetZ: +targetZ.toFixed(1),
        batteryZ: +batteryZ.toFixed(1),
        battery: pack, reachable,
        items,
    };
}

/**
 * MASS.CG_ENVELOPE (D3.6): the solved CG must land on the cgBelow target.
 * Block when the battery cannot reach it inside the pod (the envelope will be
 * refined to the D5.5 trim envelope once the VLM lands).
 */
export function cgGate(spec, rollup){
    const diagnostics = [];
    if (!rollup.reachable)
        diagnostics.push(diag('MASS.CG_ENVELOPE', 'block', 'airframe.cgBelow', +rollup.batteryZ.toFixed(0),
            `CG target unreachable: the battery solve hits the aft bay wall at z ${rollup.batteryZ.toFixed(0)} mm — ` +
            `achieved CG ${rollup.cg.z.toFixed(0)} vs target ${rollup.targetZ.toFixed(0)} mm`));
    else
        diagnostics.push(diag('MASS.CG_ENVELOPE', 'info', 'airframe.cgBelow', +rollup.cg.z.toFixed(0),
            `all-up ${rollup.totalMassG.toFixed(0)} g, CG ${rollup.cg.z.toFixed(0)} mm (target ${rollup.targetZ.toFixed(0)}) — battery at z ${rollup.batteryZ.toFixed(0)}`));
    return { diagnostics, fidelity: 'L0' };
}

// FAST parametric rollup for the LIVE app (no full solid build on every slider
// tick): printed mass from surface areas × wall, same purchased list and solve.
export function massCgFast(P, WING, DUCT){
    const rho = (material('pla') && material('pla').density) || 1.24;
    const S2 = P.span/2;
    const wingArea = S2*P.chord*0.82;
    const printedVol = 2*wingArea*SHELL_WALL*2                                   // both skins × 2 faces
                     + 2*wingArea*0.5*SHELL_WALL                                 // floor plates
                     + (P.podR*2*Math.PI)*(WING.zRootLE() - 6 - (DUCT.zTap() + DUCT.half() + 62))*P.podWall
                     + 4000;                                              // nacelle/collar/sled allowance
    const items = [];
    let M0 = printedVol*0.001*rho, Mz0 = M0*WING.zRootLE()*0.5;
    items.push({ name: 'printed', massG: +M0.toFixed(1) });
    const motor = selectedMotor(P.motorD);
    const motMass = (motor && motor.massG) || 30;
    const motZ = WING.zRootLE() - P.chord*0.42 - P.motorPos + P.motorLen/2;
    M0 += motMass; Mz0 += motMass*motZ;
    for (const [id, n] of Object.entries(SERVO_COUNT)){
        const sv = actuator('SV_' + id);
        const mass = n*((sv && sv.massG) || 5);
        const zS = WING.zLE(0.4) - WING.chord(0.4)*0.30;
        M0 += mass; Mz0 += mass*zS;
    }
    const pkg = FUSELAGE_PACKAGES[P.fuselageSel || 'standard'] || FUSELAGE_PACKAGES.standard;
    let batMass = 0;
    for (const id of pkg.batteries){ const p = battery(id); batMass += (p && p.massG) || 73; }
    if (pkg.fc) { M0 += 6; Mz0 += 0; }
    if (pkg.rx) { M0 += 3; Mz0 += 0; }
    if (pkg.camera) { M0 += 12; Mz0 += 0; }
    if (pkg.gps) { M0 += 9; Mz0 += 0; }
    const targetZ = WING.zRootLE() - P.cgBelow;
    const batSpan = fuselageBatterySpan(pkg);
    let batteryZ = (targetZ*(M0 + batMass) - Mz0)/batMass;
    const bay = fuselageBayRaw(P, WING, DUCT, pkg);
    batteryZ = Math.max(bay.z0 + batSpan/2 + 6, Math.min(bay.z1 - batSpan/2 - 6, batteryZ));
    const totalMassG = M0 + batMass;
    const cgZ = (Mz0 + batMass*batteryZ)/totalMassG;
    return { totalMassG: +totalMassG.toFixed(0), cgZ: +cgZ.toFixed(0), batteryZ: +batteryZ.toFixed(0), targetZ: +targetZ.toFixed(0) };
}
