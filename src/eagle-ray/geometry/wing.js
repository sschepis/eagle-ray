// extracted from eagleray.html
import * as THREE from 'three';
import { P, WING } from '../model.js';

// Parametric skin rather than an extruded outline: the reference wing droops from the root, picks
// up again toward the tip, sweeps hard and tapers to about a third of root chord. None of that is
// expressible as a constant-thickness extrusion of a flat shape.
function wingGeom(){
    const S = P.span/2, N = 120, M = WING.tRows;
    const V = [], I = [];
    const gull = WING.gull, chordA = WING.chord, zLE = WING.zLE, thickA = WING.thick;
    for (const side of [1, -1]){
        for (let i = 0; i <= N; i++){
            const u = -1 + 2*i/N, ax = Math.abs(u), x = u*S;
            const c = chordA(ax), z0 = zLE(ax), y0 = gull(ax), th = thickA(ax);
            for (let j = 0; j <= M; j++){
                const t = WING.tAt(j);                   // clustered at the LE — see WING.tAt
                const rec = WING.recess(ax, t, P.n);
                V.push(x, y0 + side*Math.max(0.35, WING.skinOff(ax, t) - rec), z0 - c*t);
            }
        }
    }
    const per = (N + 1)*(M + 1);
    const quad = (a, b, c, d) => I.push(a, b, c, a, c, d);
    for (let i = 0; i < N; i++) for (let j = 0; j < M; j++){
        const a = i*(M + 1) + j, b = a + M + 1;
        quad(a, b, b + 1, a + 1);
        quad(per + a, per + a + 1, per + b + 1, per + b);
    }
    for (let i = 0; i < N; i++){                       // leading and trailing edges
        const t0 = i*(M + 1), t1 = (i + 1)*(M + 1);
        quad(t0, per + t0, per + t1, t1);
        quad(t1 + M, per + t1 + M, per + t0 + M, t0 + M);
    }
    for (const i of [0, N]) for (let j = 0; j < M; j++){   // tip closures
        const a = i*(M + 1) + j;
        if (i === 0) quad(a, a + 1, per + a + 1, per + a);
        else quad(a + 1, a, per + a, per + a + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(V, 3));
    g.setIndex(I); g.computeVertexNormals();
    return g;
}
// A strip LOFTED FROM THE WING'S OWN FUNCTIONS. Every previous attempt built an axis-aligned box and
// then rotated it by an estimated sweep angle — an approximation of the edge, computed separately from
// the edge, so any error in the angle or the rotation order showed up as a tab lying across the flow.
// Sampling WING.zLE / WING.chord / WING.skinOff at the same stations the skin uses removes the whole
// class of error: there is no angle to get wrong, because the strip IS the surface.
//
// yAt(ax, f) gives the strip's centre offset, f running 0 at the aft lip to 1 at the forward lip.
function leStrip(sideSign, ax0, ax1, tA, tB, yAt, thick){
    const V = [], I = [], M = 10, S = P.span/2;
    for (let k = 0; k <= M; k++){
        const ax = ax0 + (ax1 - ax0)*k/M;
        const c = WING.chord(ax), zL = WING.zLE(ax), x = sideSign*S*ax;
        for (const [t, f] of [[tA, 1], [tB, 0]]){       // forward lip, then aft lip
            const yc = yAt(ax, f);
            const z = zL - c*t;
            V.push(x, yc + thick*0.5, z, x, yc - thick*0.5, z);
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
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(V, 3));
    g.setIndex(I); g.computeVertexNormals();
    return g;
}

export { wingGeom, leStrip };
