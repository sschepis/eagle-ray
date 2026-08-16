// The wing solids: camber-split half shells, floor plates, plenum boxes + wall
// ribs, intake mouth walls, and the port flaps.
import { box, fixWinding } from '../../lib/solid.js';
import { stock } from '../../core/registries.js';
import { floorHalf, roofAt, sampleWallSolid, hingeKnuckle } from './shared.js';
import { chamberFootprints } from './chambers.js';
import { elevonBand, shellSheets, elevonRimT, elevonHingeY, flapHornPoint } from './controls.js';

// ───────────── wing skins: camber-split half shells (D1.4 print segmentation) ─────────────
// The 500 mm craft splits in half at the root (each side is its own print), and each side
// splits again ALONG THE FLOOR — the camber parting plane, following the leading and
// trailing edges — so every shell prints cavity-open with no internal supports, and the
// floor plate installs between the halves at assembly. A half-shell is therefore a curved
// SLAB, not a closed airfoil ring: outer sheet (the visual skin 1:1, recess and all),
// cavity-facing sheet offset tWall inward, LE/TE edge bands, root/tip ribs, and rim-sealed
// slot through-cuts. The inner offset clamps to 0.2 mm — deliberately NOT the 0.35 mm
// outer clamp, so the sheets never coincide and the knife-edge LE/TE stay non-degenerate.
// The root cut sits at the nacelle fairing's rim (rFair): the nacelle owns the centre.
function wingSkinShell(m, sgnX, sgn){    const { P, WING, DUCT } = m;
    const S = P.span/2, N = 100, M = WING.tRows;
    const N2 = Math.max(1, Math.round(P.n) || 2);
    const ax0 = DUCT.rFair()/S, ax1 = WING.xTip()/S;
    const V = [], I = [];
    const cols = M + 1;                                 // vertices are CELL-major: 2 layers per (i, j)
    const at = (L, i, j) => (i*cols + j)*2 + L;
    for (let i = 0; i <= N; i++){
        const ax = ax0 + (ax1 - ax0)*i/N;
        const c = WING.chord(ax), zL = WING.zLE(ax), g = WING.gull(ax);
        for (let j = 0; j <= M; j++){
            const t = WING.tAt(j);
            const { so, si } = shellSheets(WING, ax, t, N2);
            V.push(sgnX*S*ax, g + sgn*so, zL - c*t);    // 0 outer sheet
            V.push(sgnX*S*ax, g + sgn*si, zL - c*t);    // 1 cavity-facing sheet
        }
    }
    const quad = (a, b, c, d) => I.push(a, b, c, a, c, d);
    // One winding recipe per face family, derived for the upper-starboard shell; the lower
    // shell and the port mirror invert parity UNIFORMLY, so fixWinding's global flip
    // restores them — per-face consistency is what matters here.
    const quadF = (flip, a, b, c, d) => flip ? quad(d, c, b, a) : quad(a, b, c, d);
    // THE SLOT IS AN OPENING, and so is the ELEVON BAY (D2.7): cells on a recessed slot or
    // inside the elevon planform (sampled at their own centres, so neighbours can never
    // disagree about a shared edge) are cut through, and rim walls seal each hole's
    // perimeter from the outer sheet to the cavity sheet. The elevon bay reaches the TE,
    // so there it is an edge notch — the TE band stands down like the root rib does.
    const ev = elevonBand();
    const cellOpen = [];
    for (let i = 0; i < N; i++){
        cellOpen.push([]);
        const ax = ax0 + (ax1 - ax0)*(i + 0.5)/N;
        for (let j = 0; j < M; j++){
            const tm = (WING.tAt(j) + WING.tAt(j + 1))/2;
            cellOpen[i].push(WING.recess(ax, tm, N2) > 0.05
                          || (ax >= ev.e0 && ax <= ev.e1 && tm >= ev.tH));
        }
    }
    // A rim wall exists only against a CLOSED neighbour that exists. Where the slot band
    // runs off the grid — the inboard slot meets the root cut at rFair — the opening is an
    // EDGE NOTCH, not an interior hole: no rim there, and the root rib stands down over
    // the notch so the boundary simply turns the corner at the notch mouth.
    const closedNb = (ii, jj) => ii >= 0 && ii < N && jj >= 0 && jj < M && !cellOpen[ii][jj];
    for (let i = 0; i < N; i++) for (let j = 0; j < M; j++){
        if (cellOpen[i][j]){
            const rims = [];
            if (closedNb(i, j - 1)) rims.push([[i, j], [i + 1, j]]);            // fore lip
            if (closedNb(i, j + 1)) rims.push([[i + 1, j + 1], [i, j + 1]]);    // aft lip
            if (closedNb(i - 1, j)) rims.push([[i, j + 1], [i, j]]);            // inboard cheek
            if (closedNb(i + 1, j)) rims.push([[i + 1, j], [i + 1, j + 1]]);    // outboard cheek
            for (const [p, q] of rims)
                quad(at(0, p[0], p[1]), at(0, q[0], q[1]), at(1, q[0], q[1]), at(1, p[0], p[1]));
            continue;
        }
        quad(at(0, i, j), at(0, i + 1, j), at(0, i + 1, j + 1), at(0, i, j + 1));       // outer sheet
        quad(at(1, i, j), at(1, i, j + 1), at(1, i + 1, j + 1), at(1, i + 1, j));       // cavity sheet
    }
    for (let i = 0; i < N; i++)                          // LE and TE edge bands, standing down over notches
        for (const j of [0, M]){
            if (cellOpen[i][j === 0 ? 0 : M - 1]) continue;
            quadF(j === M, at(0, i, j), at(1, i, j), at(1, i + 1, j), at(0, i + 1, j));
        }
    for (const i of [0, N]) for (let j = 0; j < M; j++){ // root and tip ribs, standing down over notches
        if (cellOpen[i === 0 ? 0 : N - 1][j]) continue;
        quadF(i === N, at(0, i, j), at(0, i, j + 1), at(1, i, j + 1), at(1, i, j));
    }
    // Grid points wholly inside a slot opening are referenced by nothing: compact them out
    // rather than hand manifold a mesh with orphan vertices.
    const map = new Int32Array(V.length/3).fill(-1);
    const V2 = [], I2 = [];
    for (const ix of I){
        if (map[ix] < 0){ map[ix] = V2.length/3; V2.push(V[ix*3], V[ix*3 + 1], V[ix*3 + 2]); }
        I2.push(map[ix]);
    }
    // HINGE HARDWARE (D2.2): this shell's FIXED halves — slot aft-lip clevises (stem from
    // the recess floor up to the hinge line + knuckle) and the elevon fore-rim knuckles.
    const extras = [];
    const tB = WING.tSlot[1];
    const tRim = elevonRimT(WING);
    const Ns = Math.max(1, Math.round(P.n) || 2);
    const x0s = WING.xRoot(), wStAx = (WING.bandW()/Ns)/S;
    for (let i = 0; i < Ns; i++){
        const axS0 = x0s/S + wStAx*i;
        const o0 = axS0 + 0.06*wStAx, o1 = axS0 + 0.94*wStAx;
        for (const u of [0.2, 0.8]){                     // slot clevis: stem + knuckle
            const ax = o0 + (o1 - o0)*u;
            const c = WING.chord(ax), zH = WING.zLE(ax) - c*tB;
            const path = [];
            for (let k = 0; k <= 6; k++){
                const axp = ax + (k/6 - 0.5)*0.012;
                const skin = WING.skinOff(axp, tB);
                const floor = Math.max(0.35, skin - WING.recess(axp, tB, N2));
                const g = WING.gull(axp);
                path.push({ x: sgnX*S*axp, z: WING.zLE(axp) - WING.chord(axp)*tB,
                            yT: g + sgn*skin, yB: g + sgn*floor });
            }
            extras.push(sampleWallSolid(path, 2));
            extras.push(hingeKnuckle(sgnX*S*ax,
                WING.gull(ax) + sgn*WING.skinOff(ax, tB), zH, 3, 'PIN_12'));
        }
    }
    // Elevon fore-rim FIXED knuckles: once per shell (not per station — they belong to
    // the rim, whose hardware cannot depend on the stations slider), and only on the
    // UPPER shell, whose band mid-height IS the hinge line (elevonHingeY). The lower
    // shell used to emit a mirrored set below the camber that no elevon knuckle could
    // ever mate with — orphan hardware a straight pin cannot thread.
    if (sgn > 0)
        for (const u of [0.35, 0.65]){
            const ax = elevonBand().e0 + (elevonBand().e1 - elevonBand().e0)*u;
            extras.push(hingeKnuckle(sgnX*S*ax, elevonHingeY(m, ax),
                                     WING.zLE(ax) - WING.chord(ax)*tRim, 3, 'PIN_10'));
        }
    return [fixWinding({ V: new Float32Array(V2), I: new Uint32Array(I2) }), ...extras];
}
function wingSkins(m){
    const out = [];
    for (const sgnX of [1, -1]) for (const sgn of [1, -1]) out.push(...wingSkinShell(m, sgnX, sgn));
    return out;
}

// ───────────── floor plates: floorPlate() grid, both halves, root edge capped ─────────────
function floorPlateSolid(m, sgnX){
    const { P, WING } = m;
    const S = P.span/2, NX = 16, NZ = 10, V = [], I = [];
    const N2 = Math.max(1, Math.round(P.n) || 2);
    const RW = NZ + 1, PLANE = (NX + 1)*RW;
    for (let side = 0; side < 2; side++){
        for (let i = 0; i <= NX; i++){
            const ax = Math.max(0.002, Math.min(0.988, i/NX));
            const c = WING.chord(ax), zL = WING.zLE(ax), g = WING.gull(ax);
            for (let j = 0; j <= NZ; j++){
                // Chord range ends at 78 %: clear of the elevon bay (hinge at 80 %, D2.7),
                // which spans the wing's full thickness and can share no chord with the plate.
                const t = 0.02 + 0.76*j/NZ;
                // The plate is the PARTING part between the two half-shells (D1.4), so it must
                // fit inside the cavity: under the shells' INNER sheets — shellSheets, the very
                // statement the shells are built from, recess included — with 0.1 mm clearance.
                const cav = Math.max(0.15, shellSheets(WING, ax, t, N2).si - 0.1);
                const hf = Math.min(floorHalf(m, ax, t), cav);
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
        I.push(at(0, i, 0), at(1, i, 0), at(1, i + 1, 0));       // fore edge
        I.push(at(0, i, 0), at(1, i + 1, 0), at(0, i + 1, 0));
        I.push(at(0, i, NZ), at(0, i + 1, NZ), at(1, i + 1, NZ)); // aft edge
        I.push(at(0, i, NZ), at(1, i + 1, NZ), at(1, i, NZ));
    }
    for (let j = 0; j < NZ; j++){
        I.push(at(0, NX, j), at(1, NX, j), at(1, NX, j + 1));      // outboard edge
        I.push(at(0, NX, j), at(1, NX, j + 1), at(0, NX, j + 1));
        // build3D leaves the inboard (root) edge open — the two half-plates stand
        // 0.5 mm apart at the plane of symmetry. Cap it so the half is closed.
        I.push(at(0, 0, j), at(0, 0, j + 1), at(1, 0, j + 1));
        I.push(at(0, 0, j), at(1, 0, j + 1), at(1, 0, j));
    }
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
function floorPlates(m){
    return [floorPlateSolid(m, 1), floorPlateSolid(m, -1)];
}

// ───────────── plenum boxes: plenumBox() chambers + wallPlate() ribs ─────────────
function plenumBoxSolid(m, sgnX, ax0, ax1, t0, t1, sgn, NX, NZ){
    const { P, WING } = m;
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
                const flo = floorHalf(m, ax, t);
                const rf = Math.max(flo + 0.8, roofAt(m, ax, t));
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
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
function wallPlateSolid(m, sSign, p0, p1, sgn, thick){
    const { P, WING } = m;
    const S = P.span/2, N = 10, V = [], I = [];
    const half = (thick || 1.6)/2;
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
            const flo = floorHalf(m, ax, t), rf = Math.max(flo + 0.4, roofAt(m, ax, t));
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
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
function plenumBoxes(m){
    const solids = [];
    const runOff = { U0: true, U1: true, L0: true, L1: true };   // chamber aft faces stay sealed: the
                                                                  // printed runs mate against them until
                                                                  // the aft through-cut lands (CSG pass)
    for (const st of chamberFootprints(m)){
        const noRun = !!runOff[st.ductId0];
        for (const b of st.boxes){
            // chambers: starboard built, port side is the mirrored grid (build3D putSym)
            for (const sgnX of [1, -1]) solids.push(plenumBoxSolid(m, sgnX, b[0], b[1], b[2], b[3], st.sgn, 4, 6));
            // four faces minus genuine openings: fore face is the FEED (open), sides
            // always walled, and the aft face stays sealed because the run is removed
            const edges = [[[b[0], b[2]], [b[0], b[3]]],        // inboard side
                           [[b[1], b[2]], [b[1], b[3]]]];       // outboard side
            if (noRun) edges.push([[b[0], b[3]], [b[1], b[3]]]); // aft, sealed
            for (const sx of [1, -1]) for (const e of edges)
                solids.push(wallPlateSolid(m, sx, e[0], e[1], st.sgn, st.WALLT));
        }
    }
    return solids;
}

// ───────────── mouth walls: the intake vestibules as printable walls ─────────────
// The vestibule needs no roof or floor of its own in the print: its roof is the slot floor
// (wing-skins) and the chamber roof, its floor is the floor plate. What must be printed is
// what the visual mouthBox only implies — the two EASED SIDE WALLS that funnel the slot's
// span down to the feed chamber's width, and the FORE WALL under the leading edge. Each is
// a sample-driven wall with the vestibule's own roof rule: inside the slot band the top is
// the recess floor (less clearance), aft of it the chamber roof.
function mouthWalls(m){
    const { P, WING } = m;
    const S2 = P.span/2;
    const j0 = WING.jSlot[0], jB = WING.jSlot[1], JV = 16;
    const solids = [];
    const vRoof = (ax, t, j) => {
        const r = j <= jB ? Math.min(WING.slotFloorOff(ax, t) - 0.12, roofAt(m, ax, t))
                          : roofAt(m, ax, t);
        return Math.max(r, 0.2);
    };
    const sampleAt = (sSign, sgn, ax, j) => {
        const t = WING.tAt(j);
        const g = WING.gull(ax), c = WING.chord(ax), zL = WING.zLE(ax);
        const r = vRoof(ax, t, j);
        const fl = Math.min(floorHalf(m, ax, t), r - 0.4);
        return { x: sSign*S2*ax, z: zL - c*t, yT: g + sgn*r, yB: g + sgn*fl };
    };
    for (const st of chamberFootprints(m)){
        // the same spans build3D hands mouthBox: slot lips 6% in from the station edges,
        // easing to the FEED box's own width by the chamber row
        const feed = st.boxes[0];
        const axFeedC = (feed[0] + feed[1])/2, halfFeed = (feed[1] - feed[0])/2;
        const padS = (st.ax1 - st.ax0)*0.06;
        const axA = st.ax0 + padS, axB = st.ax1 - padS;
        for (const sSign of [1, -1]){
            for (const [aEdge, aChamber] of [[axA, axFeedC - halfFeed], [axB, axFeedC + halfFeed]]){
                const path = [];
                for (let j = j0; j <= JV; j++){
                    const f = Math.pow((j - j0)/(JV - j0), 1.35);
                    path.push(sampleAt(sSign, st.sgn, aEdge + (aChamber - aEdge)*f, j));
                }
                solids.push(sampleWallSolid(path, 1.6));
            }
            const fore = [];
            for (let k = 0; k <= 10; k++) fore.push(sampleAt(sSign, st.sgn, axA + (axB - axA)*k/10, j0));
            solids.push(sampleWallSolid(fore, 1.6));
        }
    }
    return solids;
}

// ───────────── port flaps: the slot covers as printable strips ─────────────
// The moving part of every intake, printed in its CLOSED position: a 1.4 mm strip lofted
// from the wing's own functions over the slot band (leStrip's topology, THREE-free), aft
// lip on the hinge line at skin level. Hinge bores wait for D2's actuator selection —
// the printed body is the flap itself.
function flapSolid(m, sSign, ax0, ax1, sgn){
    const { P, WING } = m;
    const S = P.span/2, M = 10, th = 1.4;
    const tA = WING.tSlot[0], tB = WING.tSlot[1];
    const V = [], I = [];
    for (let k = 0; k <= M; k++){
        const ax = ax0 + (ax1 - ax0)*k/M;
        const c = WING.chord(ax), zL = WING.zLE(ax), x = sSign*S*ax;
        for (const [t, f] of [[tA, 1], [tB, 0]]){       // forward lip, then aft lip (the hinge)
            const yc = WING.gull(ax) + sgn*WING.skinOff(ax, tB - (tB - tA)*f);
            const z = zL - c*t;
            V.push(x, yc + th*0.5, z, x, yc - th*0.5, z);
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
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
function portFlaps(m){
    const { WING } = m;
    const S2 = m.P.span/2;
    const solids = [];
    const seen = new Set();
    const tA = WING.tSlot[0], tB = WING.tSlot[1];
    for (const st of chamberFootprints(m)){
        const key = st.i + '|' + st.sgn;                 // one flap per station per surface
        if (seen.has(key)) continue;
        seen.add(key);
        const pad = (st.ax1 - st.ax0)*0.06;
        const f0 = st.ax0 + pad*1.4, f1 = st.ax1 - pad*1.4;
        for (const sSign of [1, -1]){
            solids.push(flapSolid(m, sSign, f0, f1, st.sgn));
            // hinge knuckles on the aft lip — the lip stays at skin level, that IS the hinge
            for (const u of [0.35, 0.5, 0.65]){
                const ax = f0 + (f1 - f0)*u;
                solids.push(hingeKnuckle(sSign*S2*ax,
                    WING.gull(ax) + st.sgn*WING.skinOff(ax, tB),
                    WING.zLE(ax) - WING.chord(ax)*tB, 3, 'PIN_12'));
            }
            // pushrod horn (D2.3): HORN_08 plate stock standing from the INSIDE face,
            // placed NEAR THE FORWARD LIP — the lip carries the whole dip, a horn near
            // the hinge barely moves — 2.2 mm into the recess (floor clearance, D2.4).
            // Geometry comes from flapHornPoint, the statement the kinematics sweep reads.
            const axH = (f0 + f1)/2;
            const horn = stock('HORN_08');
            const hw = ((horn && horn.plateMm) || 0.8)/2;
            const { yFlap, zHorn } = flapHornPoint(m, axH, st.sgn);
            const yIn = yFlap - st.sgn*0.7;
            solids.push(box(sSign*S2*axH - hw, sSign*S2*axH + hw,
                            Math.min(yIn, yIn - st.sgn*2.2), Math.max(yIn, yIn - st.sgn*2.2),
                            zHorn - 2, zHorn + 2));
        }
    }
    return solids;
}

export { wingSkins, floorPlates, plenumBoxes, mouthWalls, portFlaps };
