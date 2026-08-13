// extracted from kenodyne2.html
import { TAU, clamp } from './math.js';
import { solidVolume, solidAABB, boxesOverlap } from './solid.js';

// ───────────── Boolean union (BSP mesh CSG) ─────────────
// The parts are authored as overlapping closed solids, which the slicer fuses —
// but a 0.2 mm overlap slices as two loose pieces just as often as it fuses, and
// an unmerged pile of shells cannot be audited (every internal wall reads as a
// non-manifold edge). unionSolids() does the merge HERE, with the csg.js BSP
// algorithm: build a BSP per operand, clip each against the other, drop the
// coplanar-inside faces, then invert-clip-invert so B's inside surface goes away
// too, and rejoin. Runs at export/validate time only — the preview keeps drawing
// the raw solids, which is cheap and looks identical.
// Classification epsilon stays TIGHT. Raising it to 1 µm was tried and made things
// worse (29 open edges → 160): once a vertex counts as "on the plane", csgSplit stops
// emitting a crossing point for that edge, and since neighbouring polygons have
// different third vertices they stop agreeing about where the split goes.
// The sliver problem is handled at the other end instead — by welding at 0.5 µm, so
// sub-micron sliver triangles collapse and cancel out of the edge count entirely.
const CSG_EPS = 1e-5;
const CSG_WELD = 1e-6;    // tight: 5e-4 was tried and merged genuinely distinct vertices
const CSG_TJUNC = 1e-4;   // vertex-on-edge tolerance for seam repair
const csgNow = ()=> (typeof performance !== 'undefined' ? performance.now() : Date.now());
function csgPlaneOf(p){   // Newell normal: stable for slivers, unlike a single cross product
    const n = p.length/3;
    let nx = 0, ny = 0, nz = 0;
    for (let i = 0; i < n; i++){
        const a = i*3, b = ((i+1)%n)*3;
        nx += (p[a+1] - p[b+1])*(p[a+2] + p[b+2]);
        ny += (p[a+2] - p[b+2])*(p[a]   + p[b]);
        nz += (p[a]   - p[b])  *(p[a+1] + p[b+1]);
    }
    const l = Math.hypot(nx, ny, nz);
    if (!(l > 1e-18)) return null;
    nx /= l; ny /= l; nz /= l;
    let w = 0;
    for (let i = 0; i < n; i++) w += nx*p[i*3] + ny*p[i*3+1] + nz*p[i*3+2];
    return { nx, ny, nz, w: w/n };
}
function csgPolysOf(s){
    const out = [], V = s.V, I = s.I;
    for (let t = 0; t < I.length; t += 3){
        const a = I[t]*3, b = I[t+1]*3, c = I[t+2]*3;
        const p = [V[a],V[a+1],V[a+2], V[b],V[b+1],V[b+2], V[c],V[c+1],V[c+2]];
        const pl = csgPlaneOf(p);
        if (pl) out.push({ p, nx: pl.nx, ny: pl.ny, nz: pl.nz, w: pl.w });   // zero-area tris carry no surface: drop them here
    }
    return out;
}
function csgFlip(poly){
    poly.nx = -poly.nx; poly.ny = -poly.ny; poly.nz = -poly.nz; poly.w = -poly.w;
    const p = poly.p;
    for (let i = 0, j = p.length/3 - 1; i < j; i++, j--)
        for (let k = 0; k < 3; k++){ const t = p[i*3+k]; p[i*3+k] = p[j*3+k]; p[j*3+k] = t; }
}
// classify/split one polygon against a plane. Children inherit the PARENT's plane,
// so a split never re-derives a normal from a sliver and flips it.
function csgSplit(poly, pl, cf, cb, fr, bk){
    const p = poly.p, n = p.length/3, types = [];
    let type = 0;
    for (let i = 0; i < n; i++){
        const d = pl.nx*p[i*3] + pl.ny*p[i*3+1] + pl.nz*p[i*3+2] - pl.w;
        const ty = d < -CSG_EPS ? 2 : d > CSG_EPS ? 1 : 0;
        type |= ty; types.push(ty);
    }
    if (type === 0) (pl.nx*poly.nx + pl.ny*poly.ny + pl.nz*poly.nz > 0 ? cf : cb).push(poly);
    else if (type === 1) fr.push(poly);
    else if (type === 2) bk.push(poly);
    else {
        const f = [], b = [];
        for (let i = 0; i < n; i++){
            const j = (i+1)%n, ti = types[i], tj = types[j], a = i*3, c = j*3;
            if (ti !== 2) f.push(p[a], p[a+1], p[a+2]);
            if (ti !== 1) b.push(p[a], p[a+1], p[a+2]);
            if ((ti | tj) === 3){
                const di = pl.nx*p[a] + pl.ny*p[a+1] + pl.nz*p[a+2] - pl.w;
                const dj = pl.nx*p[c] + pl.ny*p[c+1] + pl.nz*p[c+2] - pl.w;
                const t = di/(di - dj);
                const x = p[a] + t*(p[c] - p[a]), y = p[a+1] + t*(p[c+1] - p[a+1]), z = p[a+2] + t*(p[c+2] - p[a+2]);
                f.push(x, y, z); b.push(x, y, z);
            }
        }
        if (f.length >= 9) fr.push({ p: f, nx: poly.nx, ny: poly.ny, nz: poly.nz, w: poly.w });
        if (b.length >= 9) bk.push({ p: b, nx: poly.nx, ny: poly.ny, nz: poly.nz, w: poly.w });
    }
}
// every traversal is iterative: a revolve mesh makes deep, unbalanced trees and
// recursion here blows the stack long before the time budget runs out
const csgNode = ()=> ({ pl: null, polys: [], front: null, back: null });
// csg.js picks polygons[0] as the split plane. On a revolve that is a chain of
// near-parallel meridian planes — a linear-depth tree, so clipping goes quadratic
// (measured: 1.5k tris took 364 ms and grew 7.5×). Scoring a handful of candidates
// for balance instead makes the tree logarithmic, which is the whole ballgame here.
function csgPickPlane(list){
    const L = list.length;
    if (L < 3) return list[0];
    const K = Math.min(12, L), step = Math.max(1, Math.floor(L/48));
    let best = list[0], bestScore = Infinity;
    for (let c = 0; c < K; c++){
        const cand = list[Math.floor((c + 0.5)*L/K)];
        let f = 0, b = 0, sp = 0;
        for (let i = 0; i < L; i += step){
            const p = list[i].p;
            let side = 0;
            for (let v = 0; v < p.length; v += 3){
                const d = cand.nx*p[v] + cand.ny*p[v+1] + cand.nz*p[v+2] - cand.w;
                if (d > CSG_EPS) side |= 1; else if (d < -CSG_EPS) side |= 2;
                if (side === 3) break;
            }
            if (side === 3) sp++; else if (side === 1) f++; else if (side === 2) b++;
        }
        const score = Math.abs(f - b) + 8*sp;   // splits cost far more than imbalance
        if (score < bestScore){ bestScore = score; best = cand; }
    }
    return best;
}
function csgBuild(nd, polys){
    const stack = [[nd, polys]];
    while (stack.length){
        const [node, list] = stack.pop();
        if (!list.length) continue;
        if (!node.pl){ const s = csgPickPlane(list); node.pl = { nx: s.nx, ny: s.ny, nz: s.nz, w: s.w }; }
        const f = [], b = [];
        for (const poly of list) csgSplit(poly, node.pl, node.polys, node.polys, f, b);
        if (f.length){ node.front = node.front || csgNode(); stack.push([node.front, f]); }
        if (b.length){ node.back  = node.back  || csgNode(); stack.push([node.back,  b]); }
    }
}
function csgClipPolys(root, polys){   // keep only what is OUTSIDE root
    const out = [], stack = [[root, polys]];
    while (stack.length){
        const [node, list] = stack.pop();
        if (!list.length) continue;
        if (!node.pl){ for (const q of list) out.push(q); continue; }
        const f = [], b = [];
        for (const q of list) csgSplit(q, node.pl, f, b, f, b);
        if (f.length){ if (node.front) stack.push([node.front, f]); else for (const q of f) out.push(q); }
        if (b.length && node.back) stack.push([node.back, b]);   // no back child ⇒ solid inside ⇒ discard
    }
    return out;
}
function csgFlipClone(q){
    const c = { p: q.p.slice(), nx: q.nx, ny: q.ny, nz: q.nz, w: q.w };
    csgFlip(c);
    return c;
}
function csgBounds(polys){
    const b = [1e30,1e30,1e30,-1e30,-1e30,-1e30];
    for (const q of polys){
        const p = q.p;
        for (let i = 0; i < p.length; i += 3)
            for (let k = 0; k < 3; k++){ const v = p[i+k]; if (v < b[k]) b[k] = v; if (v > b[3+k]) b[3+k] = v; }
    }
    return b;
}
// UNION, on flat polygon lists. Two departures from csg.js, both exact:
//
//  · DISJOINT EARLY-OUT. If the two AABBs miss, every polygon of each operand is
//    outside the other, so the merge is a concatenation — no tree, no splitting.
//    (A per-polygon version of this gate is NOT sound: skipping a far polygon that
//    a plane would have split leaves a T-junction against its split neighbour, which
//    is open edges. Measured 218 of them on two tubes before this was backed out.)
//  · NO REBUILD. csg.js finishes with a.build(b.allPolygons()), re-splitting A by
//    every kept plane of B, because it must return a tree for the next operation.
//    We return a mesh, so that pass only fragments the output for nothing.
function csgUnionPolys(pa, pb){
    if (!pa.length) return pb.slice();
    if (!pb.length) return pa.slice();
    const ba = csgBounds(pa), bb = csgBounds(pb);
    for (let k = 0; k < 3; k++)
        if (Math.max(ba[k], bb[k]) > Math.min(ba[3+k], bb[3+k]) + 1e-4) return pa.concat(pb);
    const bspA = csgNode(), bspB = csgNode();
    csgBuild(bspA, pa); csgBuild(bspB, pb);
    const aKeep = csgClipPolys(bspB, pa);                  // A minus B (coplanar-front kept)
    let bKeep = csgClipPolys(bspA, pb);                    // B minus A
    bKeep = csgClipPolys(bspA, bKeep.map(csgFlipClone)).map(csgFlipClone);   // drop B's faces coplanar with A's, so shared walls are not doubled
    return aKeep.concat(bKeep);
}
function csgToSolid(polys){
    const V = [], I = [];
    for (const poly of polys){
        const p = poly.p, n = p.length/3;
        if (n < 3) continue;
        const b0 = V.length/3;
        for (let i = 0; i < n; i++) V.push(p[i*3], p[i*3+1], p[i*3+2]);
        for (let i = 2; i < n; i++) I.push(b0, b0+i-1, b0+i);   // convex by construction: a fan is safe
    }
    return { V: new Float32Array(V), I: new Uint32Array(I) };
}
// Split points computed from opposite edge directions differ in the last bits, so
// the raw union is cracked at ~1e-13 mm. Welding with a bucket + real distance test
// (not a rounding grid, which splits pairs that straddle a cell boundary) closes it.
function weldSolid(s, tol){
    const nv = s.V.length/3, cell = Math.max(tol, 1e-9)*2, t2 = tol*tol;
    const buckets = new Map(), V = [], remap = new Uint32Array(nv);
    for (let i = 0; i < nv; i++){
        const x = s.V[i*3], y = s.V[i*3+1], z = s.V[i*3+2];
        const cx = Math.floor(x/cell), cy = Math.floor(y/cell), cz = Math.floor(z/cell);
        let hit = -1;
        for (let dx = -1; dx <= 1 && hit < 0; dx++) for (let dy = -1; dy <= 1 && hit < 0; dy++) for (let dz = -1; dz <= 1 && hit < 0; dz++){
            const arr = buckets.get((cx+dx) + ',' + (cy+dy) + ',' + (cz+dz));
            if (!arr) continue;
            for (const vi of arr){
                const ax = V[vi*3]-x, ay = V[vi*3+1]-y, az = V[vi*3+2]-z;
                if (ax*ax + ay*ay + az*az <= t2){ hit = vi; break; }
            }
        }
        if (hit < 0){
            hit = V.length/3; V.push(x, y, z);
            const k = cx + ',' + cy + ',' + cz;
            let arr = buckets.get(k); if (!arr) buckets.set(k, arr = []); arr.push(hit);
        }
        remap[i] = hit;
    }
    const I = [];
    for (let i = 0; i < s.I.length; i += 3){
        const a = remap[s.I[i]], b = remap[s.I[i+1]], c = remap[s.I[i+2]];
        if (a !== b && b !== c && a !== c) I.push(a, b, c);
    }
    return { V: new Float32Array(V), I: new Uint32Array(I) };
}
// The audit a merged body can actually be held to: closed (every directed edge
// used once, with its opposite present), one shell, positive volume.
function meshAudit(s){
    const nv = s.V.length/3, tris = s.I.length/3;
    if (!tris) return { tris: 0, open: 0, dup: 0, shells: 0, vol: 0 };
    const dir = new Map();
    for (let t = 0; t < s.I.length; t += 3){
        const v = [s.I[t], s.I[t+1], s.I[t+2]];
        for (let e = 0; e < 3; e++){ const k = v[e]*nv + v[(e+1)%3]; dir.set(k, (dir.get(k) || 0) + 1); }
    }
    let open = 0, dup = 0;
    for (const [k, c] of dir){
        const a = Math.floor(k/nv), b = k - a*nv;
        if (c > 1) dup += c - 1;                       // same edge, same direction, twice: overlapping faces
        if ((dir.get(b*nv + a) || 0) !== c) open++;     // no opposite partner: a hole
    }
    const par = new Int32Array(tris);
    for (let i = 0; i < tris; i++) par[i] = i;
    const find = x => { while (par[x] !== x){ par[x] = par[par[x]]; x = par[x]; } return x; };
    const owner = new Map();
    for (let t = 0; t < tris; t++){
        const v = [s.I[t*3], s.I[t*3+1], s.I[t*3+2]];
        for (let e = 0; e < 3; e++){
            const a = v[e], b = v[(e+1)%3], k = Math.min(a,b)*nv + Math.max(a,b), o = owner.get(k);
            if (o === undefined) owner.set(k, t);
            else { const ra = find(o), rb = find(t); if (ra !== rb) par[ra] = rb; }
        }
    }
    const roots = new Set();
    for (let t = 0; t < tris; t++) roots.add(find(t));
    return { tris, open, dup, shells: roots.size, vol: solidVolume(s) };
}
// T-JUNCTION REPAIR. A BSP is a hierarchy, so two triangles that share an edge can
// be routed down different branches and then split by different planes: one gets a
// new vertex mid-edge, its neighbour keeps the long edge. The volume is right (the
// classification never was the problem) but the mesh is not manifold — box-in-box
// alone came out with 12 open edges. Fix: wherever a vertex sits on the interior of
// an unmatched edge, re-triangulate that triangle through its centroid so both sides
// of the seam use the same vertices. The new apex is interior, so it cannot make a
// fresh T-junction, and the surface is unchanged.
function repairTJunctions(s, tol){
    const nv = s.V.length/3, tris = s.I.length/3;
    if (!tris) return s;
    const dir = new Map();
    for (let t = 0; t < s.I.length; t += 3){
        const v = [s.I[t], s.I[t+1], s.I[t+2]];
        for (let e = 0; e < 3; e++){ const k = v[e]*nv + v[(e+1)%3]; dir.set(k, (dir.get(k) || 0) + 1); }
    }
    const openV = new Set(), openE = new Set();
    for (const [k, c] of dir){
        const a = Math.floor(k/nv), b = k - a*nv;
        if ((dir.get(b*nv + a) || 0) !== c){ openE.add(k); openV.add(a); openV.add(b); }
    }
    if (!openE.size) return s;
    // only vertices on open edges can be T-vertices, so index just those
    let mn = [1e30,1e30,1e30], mx = [-1e30,-1e30,-1e30];
    for (const i of openV) for (let k = 0; k < 3; k++){
        const v = s.V[i*3+k];
        if (v < mn[k]) mn[k] = v;
        if (v > mx[k]) mx[k] = v;
    }
    const cell = Math.max(1e-4, Math.max(mx[0]-mn[0], mx[1]-mn[1], mx[2]-mn[2])/64);
    const grid = new Map();
    const key = (x, y, z) => Math.floor((x-mn[0])/cell) + ',' + Math.floor((y-mn[1])/cell) + ',' + Math.floor((z-mn[2])/cell);
    for (const i of openV){
        const k = key(s.V[i*3], s.V[i*3+1], s.V[i*3+2]);
        let arr = grid.get(k); if (!arr) grid.set(k, arr = []); arr.push(i);
    }
    const t2 = tol*tol, V = Array.from(s.V), I = [];
    let nSplit = 0;
    for (let t = 0; t < tris; t++){
        const c3 = [s.I[t*3], s.I[t*3+1], s.I[t*3+2]];
        let any = false;
        const loop = [];
        for (let e = 0; e < 3; e++){
            const a = c3[e], b = c3[(e+1)%3];
            loop.push(a);
            if (!openE.has(a*nv + b)) continue;
            const ax = V[a*3], ay = V[a*3+1], az = V[a*3+2];
            const ux = V[b*3]-ax, uy = V[b*3+1]-ay, uz = V[b*3+2]-az, ul2 = ux*ux + uy*uy + uz*uz;
            if (ul2 < 1e-18) continue;
            const steps = Math.max(1, Math.ceil(Math.sqrt(ul2)/cell) + 1), seen = new Set(), hits = [];
            for (let sI = 0; sI <= steps; sI++){
                const f = sI/steps;
                const cx = Math.floor((ax + ux*f - mn[0])/cell), cy = Math.floor((ay + uy*f - mn[1])/cell), cz = Math.floor((az + uz*f - mn[2])/cell);
                for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++){
                    const kk = (cx+dx) + ',' + (cy+dy) + ',' + (cz+dz);
                    if (seen.has(kk)) continue;
                    seen.add(kk);
                    const arr = grid.get(kk);
                    if (!arr) continue;
                    for (const vi of arr){
                        if (vi === a || vi === b) continue;
                        const wx = V[vi*3]-ax, wy = V[vi*3+1]-ay, wz = V[vi*3+2]-az;
                        const tt = (wx*ux + wy*uy + wz*uz)/ul2;
                        if (tt <= 1e-7 || tt >= 1 - 1e-7) continue;
                        const px = wx - ux*tt, py = wy - uy*tt, pz = wz - uz*tt;
                        if (px*px + py*py + pz*pz <= t2) hits.push([tt, vi]);
                    }
                }
            }
            if (hits.length){
                hits.sort((p, q) => p[0] - q[0]);
                let last = -1;
                for (const [, vi] of hits) if (vi !== last){ loop.push(vi); last = vi; }
                any = true;
            }
        }
        if (!any){ I.push(c3[0], c3[1], c3[2]); continue; }
        const lp = [];
        for (const vi of loop) if (!lp.length || lp[lp.length-1] !== vi) lp.push(vi);
        if (lp.length > 2 && lp[0] === lp[lp.length-1]) lp.pop();
        if (lp.length < 3){ I.push(c3[0], c3[1], c3[2]); continue; }
        nSplit++;
        // Fan from a NEW centroid vertex is wrong here: on a sliver the centroid welds
        // onto an existing vertex and the whole fan collapses, which is why the first
        // repair pass lost triangles instead of closing seams. Clip the largest-area
        // ear instead — the loop is convex (a triangle plus points on its edges), so
        // that is always a legal ear, and it introduces no new vertices at all.
        triangulateConvexLoop(V, lp, I);
    }
    const outM = { V: new Float32Array(V), I: new Uint32Array(I) };
    outM.repaired = nSplit;
    return outM;
}
function unionSolids(solids, opt){
    const o = opt || {}, t0 = csgNow();
    const budget = o.budgetMs || 8000, maxTris = o.maxTris || 120000;
    if (!solids || !solids.length) return { ok: false, reason: 'no solids' };
    let tin = 0;
    for (const s of solids) tin += s.I.length/3;
    if (tin > maxTris) return { ok: false, tin, reason: tin.toLocaleString() + ' tris over the ' + maxTris.toLocaleString() + '-tri CSG guard' };
    if (solids.length === 1){
        const mesh = csgFinish(solids[0]);
        return { ok: true, mesh, tin, tout: mesh.I.length/3, ms: csgNow() - t0, groups: 1,
                 repaired: mesh.repaired || 0, stitched: mesh.stitched || 0, dropped: mesh.dropped || 0 };
    }
    // solids whose AABBs miss each other cannot share material, so they need no
    // clipping — concatenating them keeps them as separate shells, which is exactly
    // what the shell count should then report as an error
    const bs = solids.map(solidAABB), n = solids.length;
    const par = Array.from({ length: n }, (_, i) => i);
    const find = x => { while (par[x] !== x){ par[x] = par[par[x]]; x = par[x]; } return x; };
    for (let i = 0; i < n; i++) for (let j = i+1; j < n; j++)
        if (find(i) !== find(j) && boxesOverlap(bs[i], bs[j])) par[find(i)] = find(j);
    const comp = new Map();
    for (let i = 0; i < n; i++){ const r = find(i); if (!comp.has(r)) comp.set(r, []); comp.get(r).push(i); }
    let out = [], pairs = 0;
    for (const g of comp.values()){
        // pair spatially-adjacent solids first: the AABB gate only helps when the
        // two operands of a merge are near each other
        const key = i => (bs[i][2] + bs[i][5])/2;
        let lists = g.slice().sort((x, y) => key(x) - key(y)).map(i => csgPolysOf(solids[i]));
        while (lists.length > 1){   // pairwise tree, not a running accumulator: keeps every BSP small
            const next = [];
            for (let i = 0; i < lists.length; i += 2){
                if (i + 1 >= lists.length){ next.push(lists[i]); continue; }
                if (csgNow() - t0 > budget)
                    return { ok: false, tin, reason: 'CSG hit the ' + budget + ' ms budget after ' + pairs + ' merges' };
                next.push(csgUnionPolys(lists[i], lists[i+1])); pairs++;
            }
            lists = next;
        }
        out = out.concat(lists[0]);
    }
    const mesh = csgFinish(csgToSolid(out));
    return { ok: true, mesh, tin, tout: mesh.I.length/3, ms: csgNow() - t0, groups: comp.size, pairs,
             repaired: mesh.repaired || 0, stitched: mesh.stitched || 0, dropped: mesh.dropped || 0 };
}
function triangulateConvexLoop(V, lp, out){
    const idx = lp.slice();
    let guard = 0;
    while (idx.length > 3 && guard++ < 4*lp.length + 8){
        let bestI = -1, bestA = -1;
        for (let i = 0; i < idx.length; i++){
            const a = idx[(i - 1 + idx.length)%idx.length], b = idx[i], c = idx[(i + 1)%idx.length];
            const ux = V[b*3]-V[a*3], uy = V[b*3+1]-V[a*3+1], uz = V[b*3+2]-V[a*3+2];
            const vx = V[c*3]-V[a*3], vy = V[c*3+1]-V[a*3+1], vz = V[c*3+2]-V[a*3+2];
            const ar = Math.hypot(uy*vz - uz*vy, uz*vx - ux*vz, ux*vy - uy*vx);
            if (ar > bestA){ bestA = ar; bestI = i; }
        }
        if (bestI < 0) break;
        const a = idx[(bestI - 1 + idx.length)%idx.length], b = idx[bestI], c = idx[(bestI + 1)%idx.length];
        out.push(a, b, c);
        idx.splice(bestI, 1);
    }
    if (idx.length === 3) out.push(idx[0], idx[1], idx[2]);
}
// Coincident faces the boolean could not resolve. Two passes: exact (same three
// vertices) and geometric (centroids within CSG_TJUNC, matching area, anti-parallel
// normals — near-coincident walls a hair apart, which no index comparison can see).
// Opposite winding = an internal wall that should have been clipped away, so both go;
// same winding = a literal duplicate, so one goes.
function dropCoincidentFaces(s){
    const tris = s.I.length/3, groups = new Map();
    for (let t = 0; t < tris; t++){
        const a = s.I[t*3], b = s.I[t*3+1], c = s.I[t*3+2];
        const k = [a, b, c].sort((x, y) => x - y).join(',');
        let g = groups.get(k); if (!g) groups.set(k, g = []); g.push(t);
    }
    const drop = new Uint8Array(tris);
    let removed = 0;
    for (const g of groups.values()){
        if (g.length < 2) continue;
        const cyc = t => { const a = s.I[t*3], b = s.I[t*3+1], c = s.I[t*3+2]; return a < b && a < c ? [a,b,c] : b < c ? [b,c,a] : [c,a,b]; };
        const ref = cyc(g[0]);
        const same = [], opp = [];
        for (const t of g){ const q = cyc(t); (q[1] === ref[1] ? same : opp).push(t); }
        const n = Math.min(same.length, opp.length);
        for (let i = 0; i < n; i++){ drop[same[i]] = 1; drop[opp[i]] = 1; removed += 2; }
        for (let i = n + 1; i < same.length; i++){ drop[same[i]] = 1; removed++; }
        for (let i = n + 1; i < opp.length; i++){ drop[opp[i]] = 1; removed++; }
    }
    // geometric pass: bucket by centroid, then match area + anti-parallel normal
    const tri = t => {
        const a = s.I[t*3]*3, b = s.I[t*3+1]*3, c = s.I[t*3+2]*3;
        const ux = s.V[b]-s.V[a], uy = s.V[b+1]-s.V[a+1], uz = s.V[b+2]-s.V[a+2];
        const vx = s.V[c]-s.V[a], vy = s.V[c+1]-s.V[a+1], vz = s.V[c+2]-s.V[a+2];
        const nx = uy*vz - uz*vy, ny = uz*vx - ux*vz, nz = ux*vy - uy*vx, l = Math.hypot(nx, ny, nz) || 1;
        return { cx: (s.V[a]+s.V[b]+s.V[c])/3, cy: (s.V[a+1]+s.V[b+1]+s.V[c+1])/3, cz: (s.V[a+2]+s.V[b+2]+s.V[c+2])/3,
                 nx: nx/l, ny: ny/l, nz: nz/l, area: l/2 };
    };
    const cell = Math.max(CSG_TJUNC*4, 1e-3), buckets = new Map(), info = [];
    for (let t = 0; t < tris; t++){
        const q = tri(t);
        info.push(q);
        if (drop[t] || q.area < 1e-12) continue;
        const k = Math.round(q.cx/cell) + ',' + Math.round(q.cy/cell) + ',' + Math.round(q.cz/cell);
        let arr = buckets.get(k); if (!arr) buckets.set(k, arr = []); arr.push(t);
    }
    const tol2 = (CSG_TJUNC*2)*(CSG_TJUNC*2);
    for (const arr of buckets.values()){
        for (let i = 0; i < arr.length; i++){
            if (drop[arr[i]]) continue;
            const A = info[arr[i]];
            for (let j = i + 1; j < arr.length; j++){
                if (drop[arr[j]]) continue;
                const B = info[arr[j]];
                const dx = A.cx-B.cx, dy = A.cy-B.cy, dz = A.cz-B.cz;
                if (dx*dx + dy*dy + dz*dz > tol2) continue;
                if (Math.abs(A.area - B.area) > 0.05*Math.max(A.area, B.area)) continue;
                const dot = A.nx*B.nx + A.ny*B.ny + A.nz*B.nz;
                if (dot < -0.999){ drop[arr[i]] = 1; drop[arr[j]] = 1; removed += 2; break; }   // internal wall pair
                if (dot >  0.999){ drop[arr[j]] = 1; removed++; }                                // duplicate skin
            }
        }
    }
    if (!removed) return s;
    const I = [];
    for (let t = 0; t < tris; t++) if (!drop[t]) I.push(s.I[t*3], s.I[t*3+1], s.I[t*3+2]);
    const out = { V: s.V, I: new Uint32Array(I) };
    out.dropped = removed;
    return out;
}
// LAST RESORT: stitch whatever seams survive. Coplanar PARTIAL overlap — a face of A
// and a face of B in the same plane, overlapping over part of their area — is the one
// case a BSP cannot resolve into matching edges: the two fragment boundaries cross in
// each other's interior, so there is no vertex-on-edge for the T-junction pass to find.
// The leftovers are cycles bounding holes of ~1e-5 mm², and a closed surface's boundary
// is always a set of cycles — so walk them and cap each one. Volume moves by less than
// float noise; the mesh becomes genuinely closed. The count is reported, never hidden.
function stitchHoles(s){
    const nv = s.V.length/3, dir = new Map();
    for (let t = 0; t < s.I.length; t += 3){
        const v = [s.I[t], s.I[t+1], s.I[t+2]];
        for (let e = 0; e < 3; e++){ const k = v[e]*nv + v[(e+1)%3]; dir.set(k, (dir.get(k) || 0) + 1); }
    }
    const need = [], byStart = new Map();
    for (const [k, c] of dir){
        const a = Math.floor(k/nv), b = k - a*nv, r = dir.get(b*nv + a) || 0;
        for (let i = 0; i < c - r; i++){
            const e = [a, b];
            need.push(e);
            let arr = byStart.get(a); if (!arr) byStart.set(a, arr = []); arr.push(e);
        }
    }
    if (!need.length) return s;
    const used = new Set(), V = Array.from(s.V), I = Array.from(s.I);
    let loops = 0, capped = 0;
    for (const e0 of need){
        if (used.has(e0)) continue;
        const loop = [];
        let cur = e0, guard = 0;
        while (cur && !used.has(cur) && guard++ < 20000){
            used.add(cur);
            loop.push(cur[0]);
            const nxt = (byStart.get(cur[1]) || []).find(x => !used.has(x));
            if (!nxt){ if (cur[1] !== loop[0]) loop.push(cur[1]); break; }
            cur = nxt;
        }
        if (loop.length < 3) continue;
        // A walk can revisit a vertex (two holes meeting at a point). Capping that as one
        // ring uses the centroid→vertex edge twice, which shows up as doubled faces — so
        // decompose the walk into SIMPLE cycles first and cap each on its own centroid.
        const cycles = [], stack = [], at = new Map();
        for (const v of loop){
            if (at.has(v)){
                const cyc = stack.splice(at.get(v));
                for (const u of cyc) at.delete(u);
                if (cyc.length >= 3) cycles.push(cyc);
            }
            at.set(v, stack.length);
            stack.push(v);
        }
        if (stack.length >= 3) cycles.push(stack);
        for (const cyc of cycles){
            loops++;
            let cx = 0, cy = 0, cz = 0;
            for (const vi of cyc){ cx += V[vi*3]; cy += V[vi*3+1]; cz += V[vi*3+2]; }
            const ci = V.length/3;
            V.push(cx/cyc.length, cy/cyc.length, cz/cyc.length);
            // reversed winding, so each fill edge cancels the open edge it caps
            for (let i = 0; i < cyc.length; i++){ I.push(ci, cyc[(i+1)%cyc.length], cyc[i]); capped++; }
        }
    }
    const out = { V: new Float32Array(V), I: new Uint32Array(I) };
    out.loops = loops; out.capped = capped;
    return out;
}
// weld → drop coincident faces → repair T-junctions → weld → stitch what is left
function csgFinish(raw){
    let m = weldSolid(raw, CSG_WELD), repaired = 0, dropped = 0;
    for (let pass = 0; pass < 6; pass++){
        const au = meshAudit(m);
        if (!au.open && !au.dup) break;
        if (au.dup){ const d = dropCoincidentFaces(m); dropped += d.dropped || 0; m = d; }
        const before = meshAudit(m).open;
        if (!before) continue;
        const r = repairTJunctions(m, CSG_TJUNC);
        const next = weldSolid(r, CSG_WELD);
        const after = meshAudit(next).open;
        repaired += r.repaired || 0;
        m = next;
        if (after >= before) break;
    }
    let stitchedLoops = 0;
    for (let pass = 0; pass < 3; pass++){
        const au = meshAudit(m);
        if (!au.open && !au.dup) break;
        if (au.dup){ const d = dropCoincidentFaces(m); dropped += d.dropped || 0; m = d; }
        const st = stitchHoles(m);
        stitchedLoops += st.loops || 0;
        if (!st.loops) break;
        m = st;
    }
    m.repaired = repaired; m.dropped = dropped; m.stitched = stitchedLoops;
    return m;
}

export { CSG_EPS, CSG_WELD, CSG_TJUNC, csgNow, csgPlaneOf, csgPolysOf, csgFlip, csgSplit, csgNode, csgPickPlane, csgBuild, csgClipPolys, csgFlipClone, csgBounds, csgUnionPolys, csgToSolid, weldSolid, meshAudit, repairTJunctions, unionSolids, triangulateConvexLoop, dropCoincidentFaces, stitchHoles, csgFinish };
