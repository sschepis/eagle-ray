// The straight-shot collectors as printable tube walls, plus the duct-run
// health metrics (D0.2). One gate derivation feeds both the printed tubes and
// the health checks, so a check can never disagree with the part it checks.
import { fixWinding } from '../../lib/solid.js';
import { floorHalf, roofAt, mirrorX } from './shared.js';
import { chamberFootprints } from './chambers.js';
import { DUCT_WALL } from './controls.js';

// ───────────── duct runs: the straight-shot collectors as printable tube walls ─────────────
// Each collector is one straight loft from the chamber's aft wall to its ring sector (the
// build3D straight shot), so its printable form is a rectangular TUBE: the bore is the
// gate rectangle (the full 227 mm² air path, open at both ends to mate chamber and sector),
// the wall grows 1.6 mm outward, and the two annular end faces close the wall into a
// watertight genus-1 solid. Orientation between the two gates is a normalised lerp with
// smoothstepped extents — the same gentle 22.5° roll loftFrames gives a two-gate run.
// The tube's sampled sections — one statement shared by the printed solid and the health
// metrics, so a check can never disagree with the part it checks. Canonicalises the gate
// bases exactly as loftFrames does (the upper sectors' tangential axis points the other
// way, and an un-negated pair slerps through a half revolution).
function tubeStations(gA, gB, NS){
    const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
    const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0]/l, a[1]/l, a[2]/l]; };
    const lerp = (a, b, t) => [a[0] + (b[0] - a[0])*t, a[1] + (b[1] - a[1])*t, a[2] + (b[2] - a[2])*t];
    if (dot(gB.w, gA.w) < 0){ gB = { ...gB, w: gB.w.map(v => -v), h: gB.h.map(v => -v) }; }
    const st = [];
    for (let k = 0; k <= NS; k++){
        const t = k/NS, ss = t*t*(3 - 2*t);
        const c = lerp(gA.c, gB.c, t);
        const w = norm(lerp(gA.w, gB.w, ss));
        let h = lerp(gA.h, gB.h, ss);
        h = norm([h[0] - w[0]*dot(h, w), h[1] - w[1]*dot(h, w), h[2] - w[2]*dot(h, w)]);
        st.push({ t, c, w, h, hw: gA.hw + (gB.hw - gA.hw)*ss, hh: gA.hh + (gB.hh - gA.hh)*ss });
    }
    return st;
}
function ductRunSolid(gA, gB, tw){
    const NS = 12, V = [], I = [];
    const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
    for (const s of tubeStations(gA, gB, NS)){
        const { c, w, h, hw, hh } = s;
        for (const grow of [tw, 0])                     // outer ring first, then the bore
            for (const [su, sv] of corners)
                V.push(c[0] + w[0]*su*(hw + grow) + h[0]*sv*(hh + grow),
                       c[1] + w[1]*su*(hw + grow) + h[1]*sv*(hh + grow),
                       c[2] + w[2]*su*(hw + grow) + h[2]*sv*(hh + grow));
    }
    const O = (k, s) => k*8 + (s%4), IN = (k, s) => k*8 + 4 + (s%4);
    const quad = (a, b, c, d) => I.push(a, b, c, a, c, d);
    for (let k = 0; k < NS; k++) for (let s = 0; s < 4; s++){
        quad(O(k, s), O(k, s + 1), O(k + 1, s + 1), O(k + 1, s));          // outer wall
        quad(IN(k + 1, s), IN(k + 1, s + 1), IN(k, s + 1), IN(k, s));      // bore wall
    }
    for (let s = 0; s < 4; s++){
        quad(IN(0, s), IN(0, s + 1), O(0, s + 1), O(0, s));                // chamber-end annulus
        quad(O(NS, s), O(NS, s + 1), IN(NS, s + 1), IN(NS, s));            // sector-end annulus
    }
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
// The gate pairs every collector runs between — one derivation feeding the printed tubes
// AND the health metrics (keep in step with build.js's visual gates).
export function ductGates(m){
    const { P, ENG, WING, DUCT } = m;
    const N = Math.max(1, Math.round(P.n) || 2);
    const S2 = P.span/2, yE = ENG.yAxis();
    const zF = DUCT.zTap() + DUCT.half();
    const rIn = DUCT.rIn(), rOut = DUCT.rOut(), rMid = DUCT.rMid();
    const hAng = DUCT.sectorHalf(N);
    const out = [];
    for (const st of chamberFootprints(m)){
        // gate A — the chamber's aft wall, exactly where build3D puts the collector's first
        // frame: inboard end of the wall, except L0 leaves from the farside (outboard) corner
        const cb = st.boxes[st.boxes.length - 1], tC1 = cb[3];
        const farside = st.ductId0 === 'L0';
        const axE0 = farside ? Math.max(st.axRoot, cb[1] - 0.13) : Math.max(st.axRoot, cb[0]);
        const axE1 = farside ? cb[1] : Math.min(cb[1], axE0 + 0.13);
        const axC = (axE0 + axE1)/2;
        const g = WING.gull(axC);
        const yTop = g + st.sgn*roofAt(m, axC, tC1);
        const yBot = g + st.sgn*floorHalf(m, axC, tC1);
        const gA = { c: [S2*axC, (yTop + yBot)/2, WING.zLE(axC) - WING.chord(axC)*tC1],
                     w: [1, 0, 0], h: [0, -1, 0],
                     hw: Math.max(4, S2*(axE1 - axE0)/2), hh: Math.max(1.6, Math.abs(yTop - yBot)/2) };
        // gate B — the ring sector this duct feeds
        const az = DUCT.azOf(1, st.i, N, st.sgn);
        const cA = Math.cos(az), sA = Math.sin(az);
        const gB = { c: [rMid*cA, yE + rMid*sA, zF + 2.4],
                     w: [-sA, cA, 0], h: [cA, sA, 0],
                     hw: rMid*hAng, hh: (rOut - rIn)*0.5 };
        out.push({ ductId0: st.ductId0, gA, gB });
    }
    return out;
}
function ductRuns(m){
    const solids = [];
    for (const gp of ductGates(m)){
        const run = ductRunSolid(gp.gA, gp.gB, DUCT_WALL);
        solids.push(run);
        solids.push(mirrorX({ V: Float32Array.from(run.V), I: Uint32Array.from(run.I) }));
    }
    return solids;
}
// DUCT RUN HEALTH (D0.2). The numbers that go wrong when a slider walks the geometry into
// a bad spot — motorPos dragging the collar forward mangles the runs long before anything
// else complains. Per duct: run length, minimum bore area along the run, and the tightest
// clearance between the tube's OUTER wall corners and the engine barrel, measured over the
// mid-run only (t 0.05–0.90): both ends are designed mates (chamber wall, collar boss) and
// legitimately overlap their neighbours.
function ductRunHealth(m){
    const { ENG } = m;
    const zM = ENG.zMouth(), zA = ENG.zAft(), yE = ENG.yAxis(), R = ENG.r, tw = DUCT_WALL;
    const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
    const out = [];
    for (const gp of ductGates(m)){
        const st = tubeStations(gp.gA, gp.gB, 24);
        const dx = gp.gB.c[0] - gp.gA.c[0], dy = gp.gB.c[1] - gp.gA.c[1], dz = gp.gB.c[2] - gp.gA.c[2];
        let areaMin = Infinity, clear = Infinity;
        for (const s of st){
            areaMin = Math.min(areaMin, 4*s.hw*s.hh);
            if (s.t < 0.05 || s.t > 0.90) continue;
            for (const [su, sv] of corners){
                const x = s.c[0] + s.w[0]*su*(s.hw + tw) + s.h[0]*sv*(s.hh + tw);
                const y = s.c[1] + s.w[1]*su*(s.hw + tw) + s.h[1]*sv*(s.hh + tw);
                const z = s.c[2] + s.w[2]*su*(s.hw + tw) + s.h[2]*sv*(s.hh + tw);
                if (z < zM && z > zA) clear = Math.min(clear, Math.hypot(x, y - yE) - R);
            }
        }
        out.push({ duct: gp.ductId0,
                   lengthMm: +Math.hypot(dx, dy, dz).toFixed(1),
                   areaMinMm2: +areaMin.toFixed(1),
                   areaPortMm2: +(4*gp.gB.hw*gp.gB.hh).toFixed(1),
                   barrelClearMm: clear === Infinity ? null : +clear.toFixed(2) });
    }
    return out;
}

export { tubeStations, ductRuns, ductRunHealth };
