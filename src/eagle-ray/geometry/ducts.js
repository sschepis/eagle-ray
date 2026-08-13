// extracted from eagleray.html
import * as THREE from 'three';
import { P, WING, DUCT, portLabel } from '../model.js';

function loftFrames(F, NS, opt){
    const o = opt || {}, K = 8, TAU2 = Math.PI*2;
    const cur = new THREE.CatmullRomCurve3(F.map(f => f.c), false, 'centripetal', 0.5);
    // CANONICALISE THE BASES. A rectangle is symmetric, so a gate's axes may legitimately be handed either
    // way — but if consecutive gates disagree, the slerp between them turns the section a half revolution and
    // passes through a quarter turn on the way. A 24 mm-wide section standing on end inside a 3 mm clamp band
    // folds into a bowtie: zero cross-sectional area and a self-intersecting solid in the STL. Negating BOTH
    // axes leaves the rectangle and the handedness untouched, so this costs nothing and removes the failure.
    for (let i = 1; i < F.length; i++){
        if (F[i].w.dot(F[i - 1].w) < 0){ F[i].w.negate(); F[i].h.negate(); }
    }
    // Frames are placed at their own arc-length fraction, so a long leg does not get the same share of the
    // interpolation as a short one.
    const u = [0];
    for (let i = 1; i < F.length; i++) u.push(u[i - 1] + F[i].c.distanceTo(F[i - 1].c));
    const L = u[u.length - 1] || 1;
    for (let i = 0; i < u.length; i++) u[i] /= L;
    const q = F.map(f => {
        const n = new THREE.Vector3().crossVectors(f.w, f.h).normalize();
        return new THREE.Quaternion().setFromRotationMatrix(
            new THREE.Matrix4().makeBasis(f.w.clone().normalize(), f.h.clone().normalize(), n));
    });
    const V = [], I = [];
    const sstep = x => { const b = Math.max(0, Math.min(1, x)); return b*b*(3 - 2*b); };
    const ST = [];
    for (let k = 0; k <= NS; k++){
        const t = k/NS;
        let i = 0;
        while (i < u.length - 2 && t > u[i + 1]) i++;
        const span = Math.max(1e-9, u[i + 1] - u[i]);
        const ss = sstep((t - u[i])/span);
        let hw = F[i].hw + (F[i + 1].hw - F[i].hw)*ss;
        let hh = F[i].hh + (F[i + 1].hh - F[i].hh)*ss;
        const qq = q[i].clone().slerp(q[i + 1], ss);
        let wd = new THREE.Vector3(1, 0, 0).applyQuaternion(qq);
        let td = new THREE.Vector3(0, 1, 0).applyQuaternion(qq);
        const pt = cur.getPointAt(t);
        // THE SECTION FACES THE WAY IT IS GOING. Interpolating orientation purely between gate frames is not
        // enough: at a corner the path turns faster than the slerp, the section plane comes to contain the
        // direction of travel, and the surface sweeps edge-on — folding through itself. (That is what made the
        // solids come out at a third of their prism volume.) So the gates set the ROLL and the extents, and
        // the path sets the NORMAL: the slerped width axis is re-orthogonalised against the tangent. The two
        // mates are exempt — they must arrive exactly as stated or the joints stop matching — but the tangent
        // there is already the gate's own normal by construction, so the seam is not a corner.
        const edge = Math.min(t, 1 - t);
        if (edge > 0.015){
            const tg = cur.getTangentAt(t);
            const wp = wd.clone().addScaledVector(tg, -wd.dot(tg));
            if (wp.lengthSq() > 1e-8){
                wp.normalize();
                const hp = new THREE.Vector3().crossVectors(tg, wp).normalize();
                const bl = Math.min(1, (edge - 0.015)/0.05);
                wd = wd.lerp(wp, bl).normalize();
                td = td.lerp(hp, bl).normalize();
            }
        }
        ST.push({ t, hw, hh, wd, td, pt });
    }
    // A PASSAGE NEVER NARROWS BELOW WHAT IT CARRIES DOWNSTREAM. Sizing each station independently is not
    // enough: just aft of the flare the section is falling from ~900 mm² toward the port's 227, and a station
    // whose local band happens to be thin could dip well under 227 and recover — a waist in the middle of a
    // taper, which is the crush that survives every per-station rule. Stated as a schedule instead of a set
    // of points, the constraint is simply that area is non-increasing from mouth to port; one backward pass
    // enforces it. Depth stays as the wing set it, so the correction is always a widening.
    for (let k = NS - 1; k >= 0; k--){
        const a = ST[k], b = ST[k + 1];
        const need = 4*b.hw*b.hh;
        if (4*a.hw*a.hh >= need) continue;
        a.hw = Math.min(need/(4*a.hh), 26);
    }
    // Pass 2 — the rings, at full sampling resolution. Nothing is emitted yet.
    const RING = [];
    for (let k = 0; k <= NS; k++){
        const { t, hw, hh, wd, td, pt } = ST[k];
        const ring = [];
        for (let j = 0; j < K; j++){
            const ang = TAU2*j/K, ca = Math.cos(ang), sa = Math.sin(ang);
            const m = Math.max(Math.abs(ca), Math.abs(sa));
            const uu = hw*ca/m, vv = hh*sa/m;
            const p = new THREE.Vector3(pt.x + wd.x*uu + td.x*vv,
                                        pt.y + wd.y*uu + td.y*vv,
                                        pt.z + wd.z*uu + td.z*vv);
            if (o.wrap && t >= o.wrap.from){
                // The ring's ports are arcs, so the last stretch wraps: width becomes angle about the engine
                // axis, depth becomes radius. Signs come off the frame so the blend cannot invert the section.
                // Curve the section ABOUT ITS OWN CENTRE, not about the port it is heading for. Using the
                // port's fixed azimuth and radius made the wrap a translation as well as a bend: while the
                // centre was still arriving, every vertex was aimed at a ring it had not reached, and the
                // blend between the two rectangles pinched the section to 91 mm² two rings from a 226 mm²
                // port. Taken about the running centre it is a pure bend — and since the centre does arrive
                // at the port, the last ring still lands exactly on the sector arc.
                const s2 = sstep((t - o.wrap.from)/(1 - o.wrap.from));
                const azC = Math.atan2(pt.y - o.wrap.y0, pt.x);
                const rC = Math.max(6, Math.hypot(pt.x, pt.y - o.wrap.y0));
                const tanW = new THREE.Vector3(-Math.sin(azC), Math.cos(azC), 0);
                const radW = new THREE.Vector3(Math.cos(azC), Math.sin(azC), 0);
                const sU = wd.dot(tanW) < 0 ? -1 : 1, sV = td.dot(radW) < 0 ? -1 : 1;
                const aa = azC + sU*uu/rC, rr = rC + sV*vv;
                p.x += (rr*Math.cos(aa) - p.x)*s2;
                p.y += (o.wrap.y0 + rr*Math.sin(aa) - p.y)*s2;
            }
            if (o.fitAlways) o.fitAlways(p);   // the one backstop: septum + upper roof, applied to the solid
            ring.push(p);
        }
        RING.push(ring);
    }
    // Pass 3 — DECIMATE. Every gate keeps its own ring (they are the stated geometry), and between gates a
    // station survives only if dropping it would move the surface further than the tolerance. Douglas–Peucker
    // on the ring vertices themselves rather than on the centreline, so a change of section counts as much as
    // a change of direction — and so the wrap, which moves vertices without moving the centre, is seen.
    const tol = o.tol || 0.25;
    const keep = new Set([0, NS]);
    for (const uu of u) keep.add(Math.max(0, Math.min(NS, Math.round(uu*NS))));
    const anc = [...keep].sort((a, b) => a - b);
    const dev = (i, lo, hi) => {
        const s = (i - lo)/(hi - lo);
        let d = 0;
        for (let j = 0; j < K; j++){
            const a = RING[lo][j], b = RING[hi][j], c = RING[i][j];
            d = Math.max(d, Math.hypot(c.x - (a.x + (b.x - a.x)*s),
                                       c.y - (a.y + (b.y - a.y)*s),
                                       c.z - (a.z + (b.z - a.z)*s)));
        }
        return d;
    };
    const split = (lo, hi) => {
        if (hi - lo < 2) return;
        let worst = -1, wi = -1;
        for (let i = lo + 1; i < hi; i++){ const d = dev(i, lo, hi); if (d > worst){ worst = d; wi = i; } }
        if (worst <= tol || wi < 0) return;
        keep.add(wi); split(lo, wi); split(wi, hi);
    };
    for (let a = 0; a < anc.length - 1; a++) split(anc[a], anc[a + 1]);
    const idx = [...keep].sort((a, b) => a - b);
    for (const k of idx) for (const p of RING[k]) V.push(p.x, p.y, p.z);
    for (let s = 0; s < idx.length - 1; s++){
        const b = s*K, c2 = (s + 1)*K;
        for (let j = 0; j < K; j++){ const j2 = (j + 1)%K;
            I.push(b + j, c2 + j2, c2 + j, b + j, b + j2, c2 + j2); }
    }
    // Both ends stay OPEN: the aperture is closed by the vestibule, the termination by the collar boss.
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(V, 3));
    g.setIndex(I); g.computeVertexNormals();
    {
        let sv = 0;
        const tri = (a, b, c) => {
            const ax = V[a*3], ay = V[a*3 + 1], az = V[a*3 + 2];
            const bx = V[b*3], by = V[b*3 + 1], bz = V[b*3 + 2];
            const cx = V[c*3], cy = V[c*3 + 1], cz = V[c*3 + 2];
            sv += (ax*(by*cz - bz*cy) - ay*(bx*cz - bz*cx) + az*(bx*cy - by*cx))/6;
        };
        for (let i = 0; i < I.length; i += 3) tri(I[i], I[i + 1], I[i + 2]);
        const e = (idx.length - 1)*K;
        for (let j = 1; j < K - 1; j++){ tri(0, j, j + 1); tri(e, e + j + 1, e + j); }
        if (sv < 0) for (let i = 0; i < I.length; i += 3){
            const s2 = I[i + 1]; I[i + 1] = I[i + 2]; I[i + 2] = s2;
        }
        g.setIndex(I); g.computeVertexNormals();
    }
    g.userData = { K, stations: idx.length, sampled: NS + 1, tolMm: tol };
    return g;
}
// One passage's complete dimensional record. Corners are given in the order they are generated, so the
// aperture's four points are literally the four the flare is built from.
function ductBounds(a){
    const ud = (a.runGeo && a.runGeo.userData) || {};
    const S = P.span/2, K = ud.K || 8, NR = (ud.stations || 1) - 1;
    const v3 = v => [+v.x.toFixed(2), +v.y.toFixed(2), +v.z.toFixed(2)];
    // termination: the ring sector's four corners, at the collar face
    const term = [[a.rIn, -1], [a.rOut, -1], [a.rOut, 1], [a.rIn, 1]].map(([r, sa]) => {
        const ang = a.az + sa*a.hAng;
        return [+(r*Math.cos(ang)).toFixed(2), +(a.yE + r*Math.sin(ang)).toFixed(2), +a.zF.toFixed(2)];
    });
    // section area ring by ring, straight off the generated mesh (Newell)
    const p = a.runGeo ? a.runGeo.attributes.position : null;
    const ringArea = k => {
        let nx = 0, ny = 0, nz = 0;
        for (let j = 0; j < K; j++){
            const i = k*K + j, i2 = k*K + (j + 1)%K;
            const ax = p.getX(i), ay = p.getY(i), az2 = p.getZ(i);
            const bx = p.getX(i2), by = p.getY(i2), bz = p.getZ(i2);
            nx += (ay - by)*(az2 + bz); ny += (az2 - bz)*(ax + bx); nz += (ax - bx)*(ay + by);
        }
        return Math.hypot(nx, ny, nz)/2;
    };
    let minA = Infinity, minAt = 0;
    if (p) for (let k = 0; k <= NR; k++){ const q = ringArea(k); if (q < minA){ minA = q; minAt = k; } }
    // Path length straight off the generated rings — the frames' own centres, not a curve object.
    let pathLen = 0;
    const cen = k => {
        let x = 0, y = 0, z = 0;
        for (let j = 0; j < K; j++){ const i = k*K + j; x += p.getX(i); y += p.getY(i); z += p.getZ(i); }
        return [x/K, y/K, z/K];
    };
    if (p){ let prev = cen(0);
        for (let k = 1; k <= NR; k++){ const q2 = cen(k);
            pathLen += Math.hypot(q2[0] - prev[0], q2[1] - prev[1], q2[2] - prev[2]); prev = q2; } }
    const gates = a.frames.map(f => ({ tag: f.tag,
        c: v3(f.c), wMm: +(f.hw*2).toFixed(2), hMm: +(f.hh*2).toFixed(2),
        areaMm2: +(4*f.hw*f.hh).toFixed(0) }));
    const mouthSpan = (a.mouthAx[1] - a.mouthAx[0])*S;
    const tA = WING.tAt(WING.jSlot[0]), tB = WING.tAt(WING.jSlot[1]);
    const cM = WING.chord(a.s.fm);
    return {
        id: a.id,
        // The frames themselves, so the editor can draw and move the very rectangles the loft used.
        framesRaw: a.frames.map(f => ({ tag: f.tag, oi: f.oi,
            c: [f.c.x, f.c.y, f.c.z], w: [f.w.x, f.w.y, f.w.z], h: [f.h.x, f.h.y, f.h.z],
            hw: f.hw, hh: f.hh })),
        // The sector the run TERMINATES in — not the port's own number. They differ on the lower surface.
        sector: DUCT.sectorFor(a.s.i, a.N, a.sgn),
        label: portLabel(a.s.side, a.sgn, a.s.i, a.N),
        surface: a.sgn > 0 ? 'upper' : 'lower',
        station: a.s.i === 0 ? 'inboard' : 'outboard',
        mouth: { spanMm: +mouthSpan.toFixed(1), chordMm: +(cM*(tB - tA)).toFixed(1),
                 xMm: [+(a.mouthAx[0]*S).toFixed(1), +(a.mouthAx[1]*S).toFixed(1)],
                 recessMm: +WING.slotDepth().toFixed(2) },
        gates,
        boxes: (a.boxes || []).map(b => b.slice()), sgn: a.sgn, sgnX: a.sgnX,
        plenums: (a.boxes || []).map(b => ({ span: [+(b[0]).toFixed(4), +(b[1]).toFixed(4)],
                                             chord: [+(b[2]).toFixed(4), +(b[3]).toFixed(4)] })),
        mesh: !p ? { rings: 0, ptsPerRing: 0, points: 0, tris: 0, tolMm: 0, sampledFrom: 0 }
            : { rings: NR + 1, ptsPerRing: K, points: (NR + 1)*K, tris: NR*K*2,
                tolMm: ud.tolMm, sampledFrom: ud.sampled },
        run: !p ? { lengthMm: 0, areaFlareMm2: 0, areaMinMm2: 0, minAtPct: 0, removed: true }
            : { lengthMm: +pathLen.toFixed(1),
               areaFlareMm2: +ringArea(0).toFixed(0),
               areaMinMm2: +minA.toFixed(0), minAtPct: +(100*minAt/NR).toFixed(0),
               areaPortMm2: +ringArea(NR).toFixed(0) },
        termination: { sectorDeg: +(2*a.hAng*180/Math.PI).toFixed(1),
                       centreDeg: +(a.az*180/Math.PI).toFixed(1),
                       arcMm: +(2*a.rMid*a.hAng).toFixed(2),
                       radialMm: +(a.rOut - a.rIn).toFixed(2),
                       areaMm2: +(2*a.rMid*a.hAng*(a.rOut - a.rIn)).toFixed(0),
                       corners: term },
    };
}

export { loftFrames, ductBounds };
