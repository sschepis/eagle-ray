// THREE-free helpers shared by the solids modules: floor/roof band functions,
// rigid transforms (rotX/rotY), the hinge knuckle, the sample-driven wall solid,
// and the camber/x mirror utilities. Nothing here imports THREE.
import { revolveZ, transXY, fixWinding } from '../../lib/solid.js';
import { stock } from '../../core/registries.js';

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
function hingeKnuckle(x, y, z, L, stockId){
    const st = stock(stockId);
    const rB = st ? st.boreMm/2 : 0.75;
    const rO = Math.max(2.2, rB + 1.2);
    const s = revolveZ([[rB, -L/2], [rO, -L/2], [rO, L/2], [rB, L/2]], 16);
    rotY(s, Math.PI/2);
    transXY(s, x, y, z);
    return s;
}
function mirrorAboutCamber(s, m){
    const S2 = m.P.span/2;
    for (let i = 0; i < s.V.length; i += 3)
        s.V[i + 1] = 2*m.WING.gull(Math.min(0.98, Math.abs(s.V[i])/S2)) - s.V[i + 1];
    return fixWinding(s);
}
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
function mirrorX(s){
    for (let i = 0; i < s.V.length; i += 3) s.V[i] = -s.V[i];
    return fixWinding(s);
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

export { roofAt, rotY, hingeKnuckle, sampleWallSolid, mirrorAboutCamber, mirrorX };
