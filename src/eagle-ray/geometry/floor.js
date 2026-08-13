// extracted from eagleray.html
import * as THREE from 'three';
import { P, WING } from '../model.js';

// ───── THE FLOOR, AND THE PLENUMS IT DIVIDES ─────
//
// The wing is bisected on its camber surface, leading edge to trailing edge, full span. Above that floor is
// the upper plenum, below it the lower one, and each intake owns a WALLED CHAMBER inside its half. That is
// the whole architecture: no channel is routed anywhere, because a chamber cannot wander — it is bounded by
// the skin above, the floor below, and walls on all four sides.
//
// What this replaces was a spline through a list of rectangles. Every failure of the last several rounds —
// self-intersection, sections crushed to a sliver, neighbours 0.8 mm apart, a solid with negative volume —
// was a symptom of asking a curve to stay inside a space it had no knowledge of. A chamber IS its bounds.

// The half-thickness of the floor plate at a point: it is what keeps the two plenums two systems.
const floorHalf = (ax, t) => Math.max(1.0, 0.12*WING.skinOff(ax, t));
// The underside of the skin, less a print wall — and less the slot recess where the recess has already
// taken that depth out of the skin.
const roofAt = (ax, t) => Math.max(0.2, WING.skinOff(ax, t) - Math.max(1.1, WING.recess(ax, t, P.n))) - 0.12;
// A WALLED CHAMBER over a span × chord rectangle of the wing. Roof and floor come from the wing's own loft,
// so the chamber fills the hollow it owns exactly; the four walls close it. The whole solid is one grid —
// there is nowhere for it to fold, cross itself, or leave the wing.
function plenumBox(sgnX, ax0, ax1, t0, t1, sgn, NX, NZ){
    const S = P.span/2;
    NX = NX || 4; NZ = NZ || 6;
    const V = [], I = [];
    const RW = NZ + 1, PLANE = (NX + 1)*RW;
    for (let side = 0; side < 2; side++){
        for (let i = 0; i <= NX; i++){
            const ax = Math.max(0.004, Math.min(0.985, ax0 + (ax1 - ax0)*i/NX));
            const c = WING.chord(ax), zL = WING.zLE(ax), g = WING.gull(ax);
            for (let j = 0; j <= RW - 1; j++){
                const t = t0 + (t1 - t0)*j/NZ;
                const flo = floorHalf(ax, t);
                // Never inverted: where the wing has closed to less than a usable chamber the roof is held a
                // fixed sliver above the floor rather than allowed to pass through it.
                const rf = Math.max(flo + 0.8, roofAt(ax, t));
                V.push(sgnX*S*ax, g + sgn*(side === 0 ? rf : flo), zL - c*t);
            }
        }
    }
    const at = (side, i, j) => side*PLANE + i*RW + j;
    for (let i = 0; i < NX; i++) for (let j = 0; j < NZ; j++){
        const a = at(0, i, j), b = at(0, i + 1, j), c2 = at(0, i + 1, j + 1), d = at(0, i, j + 1);
        I.push(a, b, c2, a, c2, d);
        const e = at(1, i, j), f = at(1, i + 1, j), g2 = at(1, i + 1, j + 1), hh = at(1, i, j + 1);
        I.push(e, g2, f, e, hh, g2);
    }
    for (let i = 0; i < NX; i++){                       // fore and aft walls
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
    if (sgn < 0) for (let i = 0; i < I.length; i += 3){ const s2 = I[i + 1]; I[i + 1] = I[i + 2]; I[i + 2] = s2; }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(V, 3));
    geo.setIndex(I); geo.computeVertexNormals();
    geo.userData = { plenum: true, ax: [ax0, ax1], t: [t0, t1], sgn,
                     points: V.length/3, tris: I.length/3 };
    return geo;
}
// THE WING BAND — the one statement of where a channel may exist inside the wing. Upper surface: between
// just-under-the-top-skin and just-above-the-floor plate. Lower surface: the same mirrored — between
// just-above-the-under-skin and just-under-the-plate. Returns the clamped Y, or null where the wing is not
// the container (outside the planform, or too thin to hold anything). Every consumer — the drag tool, the
// stored-edit apply, the loft backstop — calls THIS, so the rule cannot drift between paths.
const wingBand = (sgn, x, y, z) => {
    const S = P.span/2;
    const ax = Math.min(0.98, Math.abs(x)/S);
    const t = (WING.zLE(ax) - z)/WING.chord(ax);
    if (t < 0.01 || t > 0.99) return null;
    const so = WING.skinOff(ax, t);
    if (so < 3) return null;
    const g = WING.gull(ax);
    const fl = floorHalf(ax, t);
    const rf = Math.max(fl + 0.4, roofAt(ax, t));
    const yT = g + sgn*rf, yB = g + sgn*fl;
    const lo = Math.min(yT, yB), hi = Math.max(yT, yB);
    return Math.max(lo, Math.min(hi, y));
};
// A DIVIDING WALL, drawn as a wall. The chambers are separated by real plates standing between the floor and
// the skin — one spanwise rib between the two stations, one chordwise wall closing the inboard chamber's aft
// end. These are the bounds; the chambers are simply what is left between them.
function wallPlate(sSign, p0, p1, sgn, thick){
    const S = P.span/2, N = 10, V = [], I = [];
    const half = (thick || 1.6)/2;
    // The wall's own in-plane direction, so its thickness is measured across the wall and not along an axis.
    const dx = (p1[0] - p0[0])*S, dz = p1[1] - p0[1];
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz/len, nz = dx/len;
    const RW = 2, PLANE = (N + 1)*RW;
    for (let side = 0; side < 2; side++){
        const off = side === 0 ? half : -half;
        for (let i = 0; i <= N; i++){
            const f = i/N;
            const ax = Math.max(0.004, Math.min(0.985, p0[0] + (p1[0] - p0[0])*f));
            const t = Math.max(0.01, Math.min(0.985, p0[1] + (p1[1] - p0[1])*f));
            const g = WING.gull(ax), c = WING.chord(ax), zL = WING.zLE(ax);
            const flo = floorHalf(ax, t), rf = Math.max(flo + 0.4, roofAt(ax, t));
            const bx = sSign*S*ax + sSign*nx*off, bz = zL - c*t + nz*off;
            V.push(bx, g + sgn*rf, bz);
            V.push(bx, g + sgn*flo, bz);
        }
    }
    const at = (side, i, j) => side*PLANE + i*RW + j;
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
    let sv = 0;
    for (let i = 0; i < I.length; i += 3){
        const a = I[i], b = I[i + 1], c = I[i + 2];
        sv += (V[a*3]*(V[b*3 + 1]*V[c*3 + 2] - V[b*3 + 2]*V[c*3 + 1])
             - V[a*3 + 1]*(V[b*3]*V[c*3 + 2] - V[b*3 + 2]*V[c*3])
             + V[a*3 + 2]*(V[b*3]*V[c*3 + 1] - V[b*3 + 1]*V[c*3]))/6;
    }
    if (sv < 0) for (let i = 0; i < I.length; i += 3){ const s2 = I[i + 1]; I[i + 1] = I[i + 2]; I[i + 2] = s2; }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(V, 3));
    geo.setIndex(I); geo.computeVertexNormals();
    geo.userData = { wall: true };
    return geo;
}
// THE FLOOR PLATE ITSELF, drawn so it can be seen and printed: the camber surface given a thickness, from
// the leading edge to the trailing edge, across the whole span.
function floorPlate(sgnX){
    const S = P.span/2, NX = 16, NZ = 10, V = [], I = [];
    const RW = NZ + 1, PLANE = (NX + 1)*RW;
    for (let side = 0; side < 2; side++){
        for (let i = 0; i <= NX; i++){
            const ax = Math.max(0.002, Math.min(0.988, i/NX));
            const c = WING.chord(ax), zL = WING.zLE(ax), g = WING.gull(ax);
            for (let j = 0; j <= NZ; j++){
                const t = 0.02 + 0.96*j/NZ;
                const hf = Math.min(floorHalf(ax, t), Math.max(0.25, WING.skinOff(ax, t)*0.92));
                V.push(sgnX*S*ax, g + (side === 0 ? hf : -hf), zL - c*t);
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
    for (let i = 0; i < NX; i++){
        I.push(at(0, i, 0), at(1, i, 0), at(1, i + 1, 0));
        I.push(at(0, i, 0), at(1, i + 1, 0), at(0, i + 1, 0));
        I.push(at(0, i, NZ), at(0, i + 1, NZ), at(1, i + 1, NZ));
        I.push(at(0, i, NZ), at(1, i + 1, NZ), at(1, i, NZ));
    }
    for (let j = 0; j < NZ; j++){
        I.push(at(0, NX, j), at(1, NX, j), at(1, NX, j + 1));
        I.push(at(0, NX, j), at(1, NX, j + 1), at(0, NX, j + 1));
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(V, 3));
    geo.setIndex(I); geo.computeVertexNormals();
    return geo;
}
// THE INTAKE, opening into its chamber. Its aft row IS the chamber's forward face — same span, same roof,
// same floor, following the wing's loft point for point. It used to ease onto a single planar rectangle
// sized by the TIGHTEST sample across its span less a margin, which is why a 35 mm-tall chamber was fed by a
// 28 mm opening at the root and a 15 mm chamber by an 8.8 mm one. That rectangle existed so the old routed
// duct had an exact mate; the collector now leaves from the chamber's AFT wall, so nothing needs it.
function mouthBox(sSign, ax0, ax1, sgn, jEnd, axC, halfW){
    const V = [], I = [], M = 20, S = P.span/2;
    const j0 = WING.jSlot[0], nR = jEnd - j0 + 1, KP = nR*2;
    for (let k = 0; k <= M; k++){
        const u = k/M;
        const xr = [], yr = [], zr = [], xf = [], yf = [], zf = [];
        for (let j = j0; j <= jEnd; j++){
            // Span opens from the slot to the chamber's own width, eased so the walls leave the mouth square.
            const f = Math.pow((j - j0)/(jEnd - j0), 1.35);
            const a0 = ax0 + (axC - halfW - ax0)*f, a1 = ax1 + (axC + halfW - ax1)*f;
            const ax = a0 + (a1 - a0)*u;
            const c = WING.chord(ax), zL = WING.zLE(ax), yg = WING.gull(ax);
            const t = WING.tAt(j);
            // Roof: inside the slot band it IS the recess floor, because the recess has already taken that
            // depth out of the skin. Aft of the band it is the chamber's roof. Floor: the chamber's floor,
            // everywhere — so the passage is at full chamber height from the first row that can hold it.
            const r = j <= WING.jSlot[1] ? Math.min(WING.slotFloorOff(ax, t) - 0.12, roofAt(ax, t))
                                         : roofAt(ax, t);
            const fl = Math.min(floorHalf(ax, t), r - 0.4);
            const bx = sSign*S*ax, bz = zL - c*t;
            xr.push(bx); yr.push(yg + sgn*r); zr.push(bz);
            xf.push(bx); yf.push(yg + sgn*fl); zf.push(bz);
        }
        for (let i = 0; i < nR; i++) V.push(xr[i], yr[i], zr[i]);
        for (let i = nR - 1; i >= 0; i--) V.push(xf[i], yf[i], zf[i]);
    }
    for (let k = 0; k < M; k++){
        const b = k*KP, c2 = (k + 1)*KP;
        for (let e = 0; e < KP; e++){
            // e = nR-1 is the AFT WALL, between the last roof row and the last floor row. It is omitted:
            // that face is the aperture, and the duct's flare closes it. Vestibule and duct together are
            // one watertight cavity instead of two shells that happen to overlap.
            if (e === nR - 1) continue;
            const e2 = (e + 1)%KP;
            I.push(b + e, c2 + e, c2 + e2, b + e, c2 + e2, b + e2); }
    }
    for (let j = 1; j < KP - 1; j++) I.push(0, j + 1, j);
    const eN = M*KP;
    for (let j = 1; j < KP - 1; j++) I.push(eN, eN + j, eN + j + 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(V, 3));
    g.setIndex(I); g.computeVertexNormals();
    return g;
}

export { floorHalf, roofAt, plenumBox, wingBand, wallPlate, floorPlate, mouthBox };
