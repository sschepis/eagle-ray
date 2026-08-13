// extracted from kenodyne2.html
import { TAU } from './math.js';

// ───────────── Solid primitives (z-axis revolve) ─────────────
function solidVolume(s){
    let v = 0; const V = s.V, I = s.I;
    for (let i = 0; i < I.length; i += 3){
        const a = I[i]*3, b = I[i+1]*3, c = I[i+2]*3;
        v += (V[a]*(V[b+1]*V[c+2]-V[b+2]*V[c+1]) - V[a+1]*(V[b]*V[c+2]-V[b+2]*V[c]) + V[a+2]*(V[b]*V[c+1]-V[b+1]*V[c]))/6;
    }
    return v;
}
function revolveZ(profIn, M){               // closed profile [[r,z],…] about the z axis
    // drop consecutive duplicate points (incl. wrap-around): each one would
    // otherwise revolve into a full ring of zero-area triangles
    const prof = [];
    for (const pt of profIn){
        const q = prof[prof.length-1];
        if (!q || Math.abs(q[0]-pt[0]) > 1e-6 || Math.abs(q[1]-pt[1]) > 1e-6) prof.push(pt);
    }
    while (prof.length > 2){
        const a = prof[0], b = prof[prof.length-1];
        if (Math.abs(a[0]-b[0]) <= 1e-6 && Math.abs(a[1]-b[1]) <= 1e-6) prof.pop(); else break;
    }
    // ON-AXIS ROWS COLLAPSE TO ONE VERTEX. A profile point at r ~ 0.05 used to revolve
    // into a ring of M vertices spaced ~0.005 mm apart: they weld to a single point in
    // any slicer, leaving a ring of zero-area triangles behind (144 per nose cap, 266
    // per rings plate). Emitting a true apex vertex and fanning to it removes them at
    // the source instead of relying on the slicer to discard them.
    const N = prof.length, ax = prof.map(p => p[0] <= 0.08);
    const base = [], Vs = [];
    for (let i = 0; i < N; i++){
        base.push(Vs.length/3);
        if (ax[i]) Vs.push(0, 0, prof[i][1]);
        else for (let j = 0; j < M; j++){ const th = TAU*j/M; Vs.push(prof[i][0]*Math.cos(th), prof[i][0]*Math.sin(th), prof[i][1]); }
    }
    const I = [];
    for (let i = 0; i < N; i++){
        const i1 = (i+1)%N;
        if (ax[i] && ax[i1]) continue;                       // segment lies on the axis: no surface
        for (let j = 0; j < M; j++){
            const j1 = (j+1)%M;
            const a = ax[i] ? base[i] : base[i]+j,   b = ax[i] ? base[i] : base[i]+j1;
            const c = ax[i1] ? base[i1] : base[i1]+j, d = ax[i1] ? base[i1] : base[i1]+j1;
            if (ax[i]) I.push(a, c, d);                      // fan out of the apex
            else if (ax[i1]) I.push(a, c, b);                // fan into the apex
            else I.push(a, c, d, a, d, b);
        }
    }
    const V = new Float32Array(Vs);
    const s = { V, I: new Uint32Array(I) };
    if (solidVolume(s) < 0)
        for (let i = 0; i < s.I.length; i += 3){ const t = s.I[i+1]; s.I[i+1] = s.I[i+2]; s.I[i+2] = t; }
    return s;
}
function box(x0,x1,y0,y1,z0,z1){
    const V = new Float32Array([x0,y0,z0, x1,y0,z0, x1,y1,z0, x0,y1,z0, x0,y0,z1, x1,y0,z1, x1,y1,z1, x0,y1,z1]);
    const I = new Uint32Array([0,2,1,0,3,2, 4,5,6,4,6,7, 0,1,5,0,5,4, 1,2,6,1,6,5, 2,3,7,2,7,6, 3,0,4,3,4,7]);
    return { V, I };
}
function fixWinding(s){
    if (solidVolume(s) < 0)
        for (let i = 0; i < s.I.length; i += 3){ const t = s.I[i+1]; s.I[i+1] = s.I[i+2]; s.I[i+2] = t; }
    return s;
}
function polyRing(n, Ri, Ro, z0, z1, phase){   // ONE closed polygonal prism ring (not n boxes meeting at corners)
    const V = [], I = [];
    for (let i = 0; i < n; i++){
        const a = phase + TAU*i/n, c = Math.cos(a), s = Math.sin(a);
        V.push(Ro*c, Ro*s, z0,  Ro*c, Ro*s, z1,  Ri*c, Ri*s, z0,  Ri*c, Ri*s, z1);
    }
    for (let i = 0; i < n; i++){
        const A = i*4, B = ((i+1)%n)*4;
        I.push(A, B, B+1, A, B+1, A+1);            // outer wall
        I.push(A+2, A+3, B+3, A+2, B+3, B+2);      // inner wall
        I.push(A+1, B+1, B+3, A+1, B+3, A+3);      // top
        I.push(A, A+2, B+2, A, B+2, B);            // bottom
    }
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
function sectorShell(zA, zB, a0, a1, rf, t){
    // partial-revolve shell sector, watertight by construction: ONE closed
    // cross-section loop (outer meridian up, inner meridian down) swept over the
    // angle range with a single uniform quad rule — the top/bottom rims fall out
    // of the loop wrap — plus ladder-triangulated caps on the two meridian faces
    const M2 = Math.max(6, Math.round((zB - zA)/1.5)), NA = Math.max(4, Math.round((a1 - a0)/0.05));
    const zs = [], out = [], inn = [];
    for (let k = 0; k <= M2; k++){
        const z = zA + (zB - zA)*k/M2;
        zs.push(z); out.push(rf(z)); inn.push(Math.max(0.05, rf(z) - t));
    }
    const N = 2*(M2 + 1), V = [], I = [];
    for (let ia = 0; ia <= NA; ia++){
        const a = a0 + (a1 - a0)*ia/NA, c = Math.cos(a), s = Math.sin(a);
        for (let k = 0; k <= M2; k++) V.push(out[k]*c, out[k]*s, zs[k]);   // loop j = 0..M2: outer, bottom→top
        for (let k = M2; k >= 0; k--) V.push(inn[k]*c, inn[k]*s, zs[k]);  // loop j = M2+1..N-1: inner, top→bottom
    }
    const id = (i, j) => i*N + (j%N);
    for (let i = 0; i < NA; i++) for (let j = 0; j < N; j++)
        I.push(id(i,j), id(i,j+1), id(i+1,j+1), id(i,j), id(i+1,j+1), id(i+1,j));
    for (let k = 0; k < M2; k++){   // caps: quad (o_k, o_k+1, i_k+1, i_k); start cap reversed
        const oA = k, oB = k+1, iB = N-2-k, iA = N-1-k;
        I.push(id(0,oA), id(0,iB), id(0,oB), id(0,oA), id(0,iA), id(0,iB));
        I.push(id(NA,oA), id(NA,oB), id(NA,iB), id(NA,oA), id(NA,iB), id(NA,iA));
    }
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
function flangeSweep(zA, zB, rI, rO, y0, y1, ang, N){   // ONE continuous profile-following plate (no segment teeth)
    const V = [], I = [], c = Math.cos(ang), s = Math.sin(ang), NP = N || 24;
    for (let i = 0; i <= NP; i++){
        const z = zA + (zB - zA)*i/NP, ri = rI(z), ro = rO(z);
        for (const [r, y] of [[ri, y0], [ro, y0], [ro, y1], [ri, y1]])
            V.push(r*c - y*s, r*s + y*c, z);
    }
    for (let i = 0; i < NP; i++){
        const a = i*4, b = a + 4;
        for (let e = 0; e < 4; e++){
            const p = a + e, q = a + (e+1)%4;
            I.push(p, q, b + (e+1)%4, p, b + (e+1)%4, b + e);
        }
    }
    I.push(0,2,1, 0,3,2);
    const e0 = NP*4;
    I.push(e0, e0+1, e0+2, e0, e0+2, e0+3);
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
function helSector(r0, r1, a0, a1, zb0, zb1, th, segN){
    // annulus sector whose bottom face is a helical ramp: base z runs linearly
    // zb0→zb1 across a0→a1, constant thickness th (top face rides the same
    // helix). Watertight: swept rectangle loop + ladder end caps.
    const NA = Math.max(4, segN || Math.round(Math.abs(a1 - a0)/0.05)), V = [], I = [];
    for (let s = 0; s <= NA; s++){
        const a = a0 + (a1 - a0)*s/NA, zb = zb0 + (zb1 - zb0)*s/NA, c = Math.cos(a), si = Math.sin(a);
        for (const [r, z] of [[r0, zb], [r1, zb], [r1, zb + th], [r0, zb + th]]) V.push(r*c, r*si, z);
    }
    const id = (s, j) => s*4 + (j%4);
    for (let s = 0; s < NA; s++) for (let j = 0; j < 4; j++)
        I.push(id(s,j), id(s+1,j), id(s+1,j+1), id(s,j), id(s+1,j+1), id(s,j+1));
    I.push(0,1,2, 0,2,3);
    const b = NA*4; I.push(b,b+2,b+1, b,b+3,b+2);
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
// Sector block with a FLAT bottom — so it can start on the build plane instead of
// beginning life as a bridge — and a top that ramps linearly across the angle. The
// cartridge floor, its 0.25 mm lift wedge and its end stop are one solid.
function rampSector(r0, r1, a0, a1, zBot, zT0, zT1, segN){
    const NA = Math.max(4, segN || 24), V = [], I = [];
    for (let s = 0; s <= NA; s++){
        const f = s/NA, a = a0 + (a1 - a0)*f, zt = zT0 + (zT1 - zT0)*f;
        const c = Math.cos(a), si = Math.sin(a);
        for (const [r, z] of [[r0, zBot], [r1, zBot], [r1, zt], [r0, zt]]) V.push(r*c, r*si, z);
    }
    const id = (s, j) => s*4 + (j%4);
    for (let s = 0; s < NA; s++) for (let j = 0; j < 4; j++)
        I.push(id(s,j), id(s+1,j), id(s+1,j+1), id(s,j), id(s+1,j+1), id(s,j+1));
    I.push(0,1,2, 0,2,3);
    const b = NA*4; I.push(b,b+2,b+1, b,b+3,b+2);
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
// Radial rib as ONE solid: a rectangular cross-section (zBot..zTop, ±t) swept along r,
// where height AND thickness are functions of r. That is what lets a rib taper and
// carry real root fillets without a concave polygon (which the fan triangulation in
// radialPlate cannot handle) and without splitting it into extra solids.
function ribSweep(r0, r1, ang, fn, segN){
    const NS = Math.max(3, segN || 16), V = [], I = [], c = Math.cos(ang), sn = Math.sin(ang);
    for (let i = 0; i <= NS; i++){
        const f = i/NS, r = r0 + (r1 - r0)*f, q = fn(r, f);
        for (const [o, z] of [[-q.t, q.zBot], [q.t, q.zBot], [q.t, q.zTop], [-q.t, q.zTop]])
            V.push(r*c - o*sn, r*sn + o*c, z);
    }
    const id = (i, j) => i*4 + (j%4);
    for (let i = 0; i < NS; i++) for (let j = 0; j < 4; j++)
        I.push(id(i,j), id(i+1,j), id(i+1,j+1), id(i,j), id(i+1,j+1), id(i,j+1));
    I.push(0,1,2, 0,2,3);
    const b = NS*4; I.push(b,b+2,b+1, b,b+3,b+2);
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
// ONE HELICAL FLIGHT of a screw: a radial rectangle (hub → rTip(z), thickness t
// measured axially) swept along a helix. Watertight by construction — the same swept
// closed loop + ladder end caps as helSector. rTip is a function of z so the flight
// can follow a converging bore instead of being clipped by it.
function screwFlight(rHubF, rTipF, a0, z0, z1, turns, tAx, segs){
    const NS = Math.max(8, segs || 60), V = [], I = [];
    for (let i = 0; i <= NS; i++){
        const f = i/NS, z = z0 + (z1 - z0)*f, a = a0 + TAU*turns*f;
        const rO = Math.max(rHubF + 0.4, rTipF(z)), c = Math.cos(a), s = Math.sin(a);
        for (const [r, dz] of [[rHubF, -tAx/2], [rO, -tAx/2], [rO, tAx/2], [rHubF, tAx/2]])
            V.push(r*c, r*s, z + dz);
    }
    const id = (i, j) => i*4 + (j%4);
    for (let i = 0; i < NS; i++) for (let j = 0; j < 4; j++)
        I.push(id(i,j), id(i+1,j), id(i+1,j+1), id(i,j), id(i+1,j+1), id(i,j+1));
    I.push(0,1,2, 0,2,3);
    const b = NS*4; I.push(b,b+2,b+1, b,b+3,b+2);
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
function prismZ(poly, t){   // convex polygon in (x,y) extruded 0..t — flat plate on the bed
    const n = poly.length, V = [], I = [];
    for (const [x, y] of poly) V.push(x, y, 0);
    for (const [x, y] of poly) V.push(x, y, t);
    for (let i = 2; i < n; i++){ I.push(0, i, i-1); I.push(n, n+i-1, n+i); }
    for (let i = 0; i < n; i++){ const j = (i+1)%n; I.push(i, j, n+j, i, n+j, n+i); }
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
function transXY(s, dx, dy, dz){ for (let i = 0; i < s.V.length; i += 3){ s.V[i] += dx; s.V[i+1] += dy; s.V[i+2] += dz || 0; } return s; }
function radialPlate(poly, t, ang){   // convex polygon in (r,z), extruded to a flat plate of thickness t on the `ang` ray
    const N = poly.length, V = [], I = [];
    const c = Math.cos(ang), s = Math.sin(ang);
    for (const o of [-t/2, t/2]) for (const [r, z] of poly) V.push(r*c - o*s, r*s + o*c, z);
    for (let i = 1; i < N-1; i++){ I.push(0, i, i+1); I.push(N, N+i+1, N+i); }
    for (let i = 0; i < N; i++){
        const j = (i+1)%N;
        I.push(i, N+i, N+j, i, N+j, j);
    }
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
// An AXIAL rib. ribSweep runs along r for the spider; this runs along z, for the intake-band
// pillars that tie the upper dome to the lower one. The tangential half-width varies station to
// station, so the member can flare into the shell at both ends and stay slim through the window.
// path is implicit: zA to zB at constant radial extent, half-width from wFn(f), f = 0..1.
function axialRib(zA, zB, rInFn, rOutFn, ang, wFn, segs){
    const V = [], I = [], m = Math.max(2, segs || 14);
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const fnOf = v => (typeof v === 'function' ? v : () => v);
    const rI = fnOf(rInFn), rO = fnOf(rOutFn);
    for (let i = 0; i < m; i++){
        const f = i/(m - 1), z = zA + (zB - zA)*f, w = Math.max(0.35, wFn(f));
        for (const [rr, tt] of [[rI(z), -w], [rO(z), -w], [rO(z), w], [rI(z), w]])
            V.push(rr*ca - tt*sa, rr*sa + tt*ca, z);
    }
    for (let i = 0; i < m - 1; i++){
        const b = i*4, c = (i + 1)*4;
        for (let k = 0; k < 4; k++){
            const k2 = (k + 1)%4;
            I.push(b + k, c + k, c + k2, b + k, c + k2, b + k2);
        }
    }
    const e = (m - 1)*4;
    I.push(0, 1, 2, 0, 2, 3);                       // start cap: opposes the wall's 0->3->2->1
    I.push(e, e + 2, e + 1, e, e + 3, e + 2);       // end cap: opposes the wall's 0->1->2->3
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
// Sweeps a closed (dr,dz) cross-section along a helix: ONE solid per thread start.
// Used for the dome cap's 3-start bayonet. Flanks are sloped ~50°, so the
// thread prints unsupported whichever way up the part goes on the bed.
function helixSweep(sect, rBase, a0, a1, z0, z1, segs){
    const V = [], I = [], n = sect.length;
    for (let i = 0; i <= segs; i++){
        const f = i/segs, a = a0 + (a1 - a0)*f, z = z0 + (z1 - z0)*f;
        const c = Math.cos(a), s = Math.sin(a);
        for (const [dr, dz] of sect){ const r = rBase + dr; V.push(r*c, r*s, z + dz); }
    }
    for (let i = 0; i < segs; i++){
        const b0 = i*n, b1 = (i + 1)*n;
        for (let k = 0; k < n; k++){ const k2 = (k + 1)%n; I.push(b0+k, b1+k, b1+k2, b0+k, b1+k2, b0+k2); }
    }
    for (let k = 1; k < n - 1; k++){ I.push(0, k, k+1); const b = segs*n; I.push(b, b+k+1, b+k); }
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
function mirrorZ(s, zc){   // reflect about z = zc (flips winding, so re-fix it)
    for (let i = 2; i < s.V.length; i += 3) s.V[i] = 2*zc - s.V[i];
    return fixWinding(s);
}
function rotZ(s, ang){
    const c = Math.cos(ang), n = Math.sin(ang);
    for (let i = 0; i < s.V.length; i += 3){
        const x = s.V[i], y = s.V[i+1];
        s.V[i] = x*c - y*n; s.V[i+1] = x*n + y*c;
    }
    return s;
}

// AABB of a solid's vertices as [minX,minY,minZ,maxX,maxY,maxZ].
function solidAABB(s){
    const b = [1e9,1e9,1e9,-1e9,-1e9,-1e9];
    for (let i = 0; i < s.V.length; i += 3)
        for (let k = 0; k < 3; k++){
            const v = s.V[i+k];
            if (v < b[k]) b[k] = v;
            if (v > b[3+k]) b[3+k] = v;
        }
    return b;
}
// a fully contains b
function boxContains(a, b){
    for (let k = 0; k < 3; k++) if (b[k] < a[k] - 1e-6 || b[3+k] > a[3+k] + 1e-6) return false;
    return true;
}
function boxesOverlap(a, b){
    for (let k = 0; k < 3; k++) if (Math.min(a[3+k], b[3+k]) - Math.max(a[k], b[k]) < 0) return false;
    return true;
}
// occupancy fingerprint: every solid's surface rasterized into a shared voxel
// grid. Two solids only fuse if their MATERIAL shares cells — an AABB test can't
// tell that apart from "near each other" once plates are rotated off-axis.
function voxelCells(s, cell){
    const set = new Set(), V = s.V, I = s.I;
    for (let t = 0; t < I.length; t += 3){
        const a = I[t]*3, b = I[t+1]*3, c = I[t+2]*3;
        const ax = V[a], ay = V[a+1], az = V[a+2];
        const ux = V[b]-ax, uy = V[b+1]-ay, uz = V[b+2]-az;
        const vx = V[c]-ax, vy = V[c+1]-ay, vz = V[c+2]-az;
        // step must never exceed the cell — cost is bounded by the cell size
        // chosen per part from a sample budget, not by capping density here
        const n = Math.min(300, Math.max(1, Math.ceil(Math.max(Math.hypot(ux,uy,uz), Math.hypot(vx,vy,vz))/(cell*0.7))));
        for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++){
            const u = i/n, v = j/n;
            // packed integer key (±1023 cells/axis) — no string allocation
            set.add((((Math.floor((ax + ux*u + vx*v)/cell) + 1024) & 2047) << 22)
                  | (((Math.floor((ay + uy*u + vy*v)/cell) + 1024) & 2047) << 11)
                  |  (((Math.floor((az + uz*u + vz*v)/cell) + 1024) & 2047)));
        }
    }
    return set;
}

export { solidVolume, revolveZ, box, fixWinding, polyRing, sectorShell, flangeSweep, helSector, rampSector, ribSweep, screwFlight, prismZ, transXY, radialPlate, axialRib, helixSweep, mirrorZ, rotZ, solidAABB, boxContains, boxesOverlap, voxelCells };
