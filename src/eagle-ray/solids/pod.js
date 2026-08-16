// The ONE center fuselage pod: a parametric teardrop that sits at WING HEIGHT with a
// radius larger than the wing's half-thickness, so its upper part draws outside the
// wing's bounds into clean air (where the air-data sensors mount). The nose overhangs
// the root leading edge — longer packages extend further forward. The pod detaches as
// a whole (D1.8 bayonet, see solids/fuselage.js); the sled pivots on its belly.
import { revolveZ, box, transXY } from '../../lib/solid.js';
import { stock } from '../../core/registries.js';
import { sampleWallSolid, rotX, rotY } from './shared.js';
import { resolveFuselagePackage } from './packages.js';

const POD = { pivotZ: 85 };

// The teardrop meridian: nose at zN (overhangs the root LE), tail at zT (aft, over the
// engine bay). Every radius scales with rMax (the package's radius — larger than the
// wing so the top is exposed).
export function bodyPodProfile(m){
    const pkg = resolveFuselagePackage(m.P);
    const zN = m.WING.zRootLE() + (pkg.noseOverhang ?? 0);     // overhanging nose
    const zT = m.WING.zRootLE() - 100;                         // aft: over the engine bay
    const L = zN - zT;
    const rMax = pkg.r, wall = m.P.podWall, axisY = 0;         // wing height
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
    const prof = [...pr.pts];
    for (let i = pr.pts.length - 1; i >= 0; i--){        // inner wall, closed shell
        const [r, z] = pr.pts[i];
        prof.push([Math.max(0.25, r - pr.wall), i === pr.pts.length - 1 ? pr.zT : z]);
    }
    const s = revolveZ(prof, 48);
    transXY(s, 0, pr.axisY, 0);
    const solids = [s];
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
    // gives the hull a flat-bottomed waterline look and a hand-launch grip.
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

// ───────────── sled (D1.7, final design) ─────────────
// ONE piece, not mirrored: two arms hinged on either side of the body pod at the nose —
// right where the intake meets the wing — that swoop under the craft and JOIN at the
// back. The front joints are swivels (AXLE_18 pins through the pod clevises); a spring
// biased to this landing pose locks forward for the catapult and is released by servo or
// altitude reflex to swing back. The U-turn at the back is what a catcher arm engages.
const SLED = { xArm: 8, depth: 6, thick: 3 };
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
    for (const sx of [1, -1]){
        const pivot = revolveZ([[rB, -SLED.thick/2], [4, -SLED.thick/2], [4, SLED.thick/2], [rB, SLED.thick/2]], 20);
        rotY(pivot, Math.PI/2);
        transXY(pivot, sx*SLED.xArm, py, pz);
        solids.push(pivot);
    }
    return solids;
}

export { bodyPod, sled };
