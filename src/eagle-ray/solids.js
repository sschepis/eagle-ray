// ─────────────────────────────────────────────────────────────────────────────
// EAGLE RAY AIRFRAME → PRINTABLE SOLIDS (Step 4, first increment)
//
// Canonical closed solids {V: Float32Array, I: Uint32Array} in the eagle-ray
// model frame (mm: +x span, +y up, +z chord), built from lib/solid primitives
// plus raw vertex grids copied 1:1 from build.js / geometry/floor.js with
// THREE stripped. No THREE anywhere in this module.
//
// PARTS (each verified watertight via manifold-3d in src/core/export-drone.js):
//   · wing-skins    hollow loft shells (tWall walls, LE slot recesses carried on the
//                   outer surface), root cut at the nacelle fairing's rim
//   · motor-pod     closed revolveZ of build3D's engine lathe profile (ENG.r,
//                   P.motorLen, bore, exhaust ring) + a print closure of the bore
//   · nacelle       closed revolveZ of build3D's nacelle section (DUCT.rFair
//                   profile), inner wall closing the barrel passage
//   · collar        mount ring + back plate (polyRing) + 2 radial webs (box) +
//                   8 arc sector bosses + 8 sector throats (sectorShell)
//   · tail-vane     straight prism (prismZ) deflected by P.tailDef/P.tailAz +
//                   ball-joint socket (revolveZ semicircle)
//   · floor-plates  floorPlate() grid (both halves), inboard root edge capped
//   · plenum-boxes  plenumBox() chambers (both sides) + wallPlate() ribs, from
//                   the derived chamber layout (chamber aft faces stay sealed
//                   until the run through-cut lands — see duct-runs)
//   · duct-runs     the straight-shot collectors as rectangular tube walls:
//                   gate-rect bore open at both ends, 1.6 mm wall, genus-1
//   · mouth-walls   the intake vestibules as printed walls: two eased side
//                   walls funnelling slot span → feed width, plus the fore
//                   wall under the LE (roof = slot floor / chamber roof rule;
//                   the vestibule's roof and floor are the skin and the plate)
//   · port-flaps    the slot covers, printed CLOSED: 1.4 mm leStrip bodies,
//                   aft lip on the hinge line (bores wait for D2 actuators)
//
// The wing-skins part cuts the slot bands THROUGH (rim-sealed openings joining
// the outer and cavity surfaces), so air genuinely enters at the slots and the
// mouth walls carry it to the chambers.
//
// VISUAL-ONLY EXCLUSIONS — these are OPEN surfaces (no thickness), not solids,
// so they cannot be made manifold and are excluded from the print path:
//   · port strips/flaps  leStrip(): open strip surface riding the slot band
//   · motor internals    bore/rotor/exhaust cones in build3D: open dark fills
//
// APPROXIMATIONS vs build3D (visual-only → print-solid, listed deliberately):
//   1. wing-skins: the root rib sits at the fairing rim (rFair), where the print
//      nacelle — a full revolve — only meets the wing tangentially, so a wedge
//      seam remains between nacelle top and wing root; and where the wing is too
//      thin for the full slot depth, the slot floor thins to the 0.35 mm loft
//      minimum (the through-cut feeding the vestibules is duct-system work).
//   2. motor-pod: the bore is closed with a tapered inner wall (0.80R at the
//      bore → 0.70R at the exhaust mouth); build3D leaves the bore open and
//      fills it with the rotor/cones.
//   3. nacelle: build3D clamps the upper side to the wing skin (DUCT.yCap);
//      a revolve cannot — it is a full-radius belly pod that stands proud of
//      the skin near the root TE. Also the front face is an open annulus onto
//      the barrel in build3D; here the passage is a straight r+1.0 bore wall.
//   4. collar: build3D's ring cylinder is open at the front; the revolve closes
//      that annulus (the bosses stand on it). The back plate gets 1.2 mm of
//      print thickness. Bosses/throats are exact annular-sector copies of the
//      secSweep arcs (sectorShell reproduces the arc-swept rectangle exactly).
//   5. tail-vane: constant-section straight vane (build3D tapers it, w and th
//      scale with (1-t)); socket ball joint kept at R*0.20.
//   6. floor-plates: build3D's floorPlate leaves the inboard (root) edge open
//      between the two half-plates; the edge is capped here so each half is a
//      closed solid.
//   7. plenum-boxes: derivable purely from the spec — chamber footprints from
//      the station layout (tRoom search, WALLT ribs, sealed aft walls: the
//      collector runs are open loft tubes, excluded from print) with P.boxEdits
//      honoured; port side built via the mirrored sgnX inputs exactly as build3D mirrors.
// ─────────────────────────────────────────────────────────────────────────────

import { revolveZ, box, polyRing, sectorShell, prismZ, fixWinding, transXY, rotZ, mirrorZ } from '../lib/solid.js';
import { DEF } from './model.js';

// ───────────── Derived-parameter model (local mirror of src/eagle-ray/model.js) ─────────────
// model.js closes ENG/WING/DUCT over its own module-level P (mutated by the live
// app). The spec-driven export must not touch that state, so the derived model is
// mirrored here over a local P = defaults(DEF) + spec.airframe. Math is copied
// verbatim; keep in sync with model.js.
function mkModel(spec){
    const ap = (spec && typeof spec === 'object' && spec.airframe) || {};
    const P = Object.assign({}, DEF, ap);
    const ENG = {
        r: 29,                                              // barrel radius, from kenodyne2
        len: () => P.motorLen,
        zRef: () => WING.zRootLE() - P.chord*0.42,
        zMouth: () => ENG.zRef() - P.motorPos,
        zAft: () => ENG.zMouth() - ENG.len(),
        yAxis: () => -P.motorDrop,
        bury: () => 1 - 0.5*Math.min(1, P.motorDrop/ENG.r),
    };
    const WING = {
        rootChord: () => Math.max(P.chord*0.62, WING.zRootLE() - (ENG.zMouth() - 10)),
        zRootLE: () => P.chord*0.60,
        zRootTE: () => WING.zRootLE() - WING.rootChord(),
        zLE: ax => WING.zRootLE() - P.chord*0.72*Math.pow(ax, 1.15),
        chord: ax => WING.rootChord() + (P.chord*1.02 - WING.rootChord())*Math.min(1, ax/0.28)
                     - P.chord*0.42*Math.pow(ax, 1.9),
        gull: ax => -(P.span/2)*0.115*Math.sin(Math.PI*Math.min(1, ax*0.80)),
        thick: ax => Math.max(1.1, WING.chord(ax)*(P.tc/100)
                     + ENG.r*1.05*ENG.bury()*Math.pow(Math.max(0, 1 - ax/0.62), 1.5)),
        noseExp: () => 1.25 - 0.0085*P.leFull,
        skinOff: (ax, t) => WING.thick(ax)*0.5*Math.pow(Math.sin(Math.PI*Math.pow(t, WING.noseExp())), 0.78),
        xRoot: () => ENG.r*1.02,
        xTip: () => P.span*0.47,
        bandW: () => WING.xTip() - WING.xRoot(),
        tRows: 34,
        tAt: j => Math.pow(j/WING.tRows, 1.9),
        jSlot: [3, 8],
        tSlot: [Math.pow(3/34, 1.9), Math.pow(8/34, 1.9)],
        slotDepth: () => 3.2,
        slotFloorOff: (ax, t) => Math.max(0.35, WING.skinOff(ax, t)
                                 - Math.min(WING.slotDepth(), WING.skinOff(ax, t)*0.8)),
        stationAt: (ax, N) => {
            const S = P.span/2, x0 = WING.xRoot(), wSt = WING.bandW()/N;
            const k = Math.floor((ax*S - x0)/wSt);
            return (k < 0 || k >= N) ? -1 : k;
        },
        recess: (ax, t, N) => {
            if (t < WING.tSlot[0] - 1e-9 || t > WING.tSlot[1] + 1e-9) return 0;
            const k = WING.stationAt(ax, N);
            if (k < 0) return 0;
            const S = P.span/2, x0 = WING.xRoot(), wSt = WING.bandW()/N;
            const f = (ax*S - x0)/wSt - k;
            if (f < 0.06 || f > 0.94) return 0;
            return Math.min(WING.slotDepth(), WING.skinOff(ax, t)*0.8);
        },
    };
    const DUCT = {
        zTap: () => ENG.zMouth() - ENG.len()*0.45,
        rIn: () => ENG.r + 0.8,
        rOut: () => ENG.r + 10.5,
        rMid: () => (DUCT.rIn() + DUCT.rOut())/2,
        half: () => 9,
        rFair: () => DUCT.rOut() + 4,
        // Lower half reversed — see DUCT.sectorFor in model.js for why. The collar bosses below sweep every
        // (i, sgn) pair, so the set of azimuths is the same either way; this is kept in step so the two
        // definitions cannot drift once anything else reads it.
        sectorFor: (i, N, sgn) => sgn > 0 ? i + 1 : 2*N - i,
        azOf: (side, i, N, sgn) => {
            const step = (Math.PI/2)/N;
            const k = DUCT.sectorFor(i, N, sgn);         // sector number, top-down (1..2N)
            const a0 = Math.PI/2 - (k - 0.5)*step;
            return side > 0 ? a0 : Math.PI - a0;
        },
        sectorHalf: N => ((Math.PI/2)/N)*0.5*0.86,
    };
    return { P, ENG, WING, DUCT };
}

// ───────────── Floor-band functions (mirror of geometry/floor.js, THREE-free) ─────────────
function floorHalf(m, ax, t){
    return Math.max(1.0, 0.12*m.WING.skinOff(ax, t));
}
function roofAt(m, ax, t){
    return Math.max(0.2, m.WING.skinOff(ax, t) - Math.max(1.1, m.WING.recess(ax, t, m.P.n))) - 0.12;
}

// ───────────── Local rigid transforms (lib/solid has rotZ/mirrorZ only) ─────────────
function rotX(s, ang){
    const c = Math.cos(ang), n = Math.sin(ang);
    for (let i = 0; i < s.V.length; i += 3){
        const y = s.V[i+1], z = s.V[i+2];
        s.V[i+1] = y*c - z*n;
        s.V[i+2] = y*n + z*c;
    }
    return s;
}

// ───────────── motor-pod: closed revolve of build3D's engine lathe profile ─────────────
function motorPod(m){
    const { P, ENG } = m;
    const R = ENG.r, L = ENG.len(), zA = ENG.zAft(), zM = ENG.zMouth(), yE = ENG.yAxis();
    const prof = [
        [R*0.58, zA],                       // exhaust mouth
        [R*0.74, zA + L*0.16],
        [R*0.94, zA + L*0.52],              // barrel
        [R*1.00, zM - L*0.10],
        [R*1.00, zM],                       // intake lip
        [R*0.80, zM - 1.6],                 // lip rolls INWARD into the bore
        [R*0.80, zM - L*0.30],              // bore
        [R*0.70, zA],                       // print closure: tapered bore wall down to the exhaust
    ];                                      // loop closes [0.70R, zA] → [0.58R, zA]
    const s = revolveZ(prof, 48);
    transXY(s, 0, yE, 0);
    return s;
}

// ───────────── nacelle: closed revolve of build3D's fairing section ─────────────
function nacelle(m){
    const { ENG, DUCT } = m;
    const yE = ENG.yAxis();
    const zT2 = DUCT.zTap(), zF2 = zT2 + DUCT.half(), zB2 = zT2 - DUCT.half();
    const rf = DUCT.rFair();
    const prof = [
        [ENG.r + 1.2, zB2 - 16],
        [rf*0.72, zB2 - 7],
        [rf, zB2 - 1],
        [rf, zF2 + 58],
        [ENG.r + 1.0, zF2 + 58],
        [ENG.r + 1.0, zB2 - 16],            // print closure: straight barrel passage
    ];
    const s = revolveZ(prof, 56);
    transXY(s, 0, yE, 0);
    return s;
}

// ───────────── collar: mount ring + back plate + webs + sector bosses/throats ─────────────
function collar(m){
    const { P, ENG, DUCT } = m;
    const yE = ENG.yAxis();
    const N = Math.max(2, Math.round(P.n) || 2);
    const zTap = DUCT.zTap(), rIn = DUCT.rIn(), rOut = DUCT.rOut(), rMid = DUCT.rMid();
    const zF = zTap + DUCT.half(), zB = zTap - DUCT.half();
    const solids = [];
    // the annulus ring: rectangular revolved section rIn..rOut over zB..zF
    solids.push(revolveZ([[rIn, zB], [rOut, zB], [rOut, zF], [rIn, zF]], 48));
    // the back plate: 1.2 mm printed thickness, sitting aft of zB
    solids.push(polyRing(48, rIn, rOut, zB - 1.2, zB, 0));
    // two radial webs at 0 and π: the plenum's upper/lower split
    for (const aw of [0, Math.PI])
        solids.push(rotZ(box(rIn, rOut, -0.9, 0.9, zTap - (zF - zB)*0.48, zTap + (zF - zB)*0.48), aw));
    // ARC BOSS SWEEP (build3D secSweep): raised sector pad + arc throat per duct
    const hAng = DUCT.sectorHalf(N);
    for (const side of [-1, 1]){
        for (let i = 0; i < N; i++){
            for (const sgn of [1, -1]){
                const az = DUCT.azOf(side, i, N, sgn);
                // boss: arc(rMid, zF + 0.9, 1), hw=(rOut-rIn)*0.5 radial, ht=2.1 axial
                solids.push(sectorShell(zF - 1.2, zF + 0.9, az - hAng, az + hAng, () => rOut, rOut - rIn));
                // throat: arc(rMid, zF - 4.4, 0.90), hw=(rOut-rIn)*0.42 radial, ht=4.6 axial
                solids.push(sectorShell(zF - 9.0, zF + 0.2, az - hAng*0.9, az + hAng*0.9,
                                        () => rMid + (rOut - rIn)*0.42, (rOut - rIn)*0.84));
            }
        }
    }
    for (const s of solids) transXY(s, 0, yE, 0);
    return solids;
}

// ───────────── tail-vane: straight prism vane on a ball-joint socket ─────────────
function tailVane(m){
    const { P, ENG } = m;
    const R = ENG.r, yE = ENG.yAxis(), zA2 = ENG.zAft();
    const d = P.tailDef*Math.PI/180, ph = P.tailAz*Math.PI/180;
    const w = P.tailW*0.5, th = 1.1;                // root half-width / half-thickness (build3D)
    const vane = prismZ([[-w, -th], [w, -th], [w, th], [-w, th]], P.tailLen);
    mirrorZ(vane, 0);                               // blade extends AFT of the pivot
    rotX(vane, d);                                  // deflect into the jet: (0,0,−1) → dirT
    rotZ(vane, -ph);
    transXY(vane, 0, yE, zA2);
    const rS = R*0.20, prof = [];                   // the socket: sphere at the pivot
    for (let k = 0; k <= 12; k++){
        const th2 = Math.PI*k/12;
        prof.push([rS*Math.sin(th2), zA2 - rS*Math.cos(th2)]);
    }
    const socket = revolveZ(prof, 32);
    transXY(socket, 0, yE, 0);
    return [vane, socket];
}

// ───────────── wing skins: hollow loft shells carrying the LE slot recesses ─────────────
// Four layers per (span, chord) cell — upper-outer, upper-inner, lower-inner, lower-outer —
// so the shell is a closed solid of wall thickness tWall everywhere: upper and lower skins,
// LE/TE edge walls, and root/tip ribs. The outer layer is the visual skin 1:1, recess and
// all, so the slot channels are part of the printed surface. The inner layer clamps to
// 0.2 mm — deliberately NOT the 0.35 mm outer clamp, so the two layers never coincide and
// the knife-edge LE/TE stay non-degenerate; the wall simply tapers toward the edges, as a
// sharp airfoil edge must. The root cut sits at the nacelle fairing's rim (rFair): the
// nacelle solid owns the centre, the wing skins run from there to the tip. Where the slot
// floor is thinner than the wall (thin outboard sections), the floor thins toward the
// clamp instead of inverting — the through-cut that feeds the vestibules belongs to the
// duct system, not the skin shell.
function wingSkinSolid(m, sgnX){
    const { P, WING, DUCT } = m;
    const S = P.span/2, N = 100, M = WING.tRows, tWall = 1.6;
    const N2 = Math.max(1, Math.round(P.n) || 2);
    const ax0 = DUCT.rFair()/S, ax1 = WING.xTip()/S;
    const V = [], I = [];
    const cols = M + 1;                                 // vertices are CELL-major: 4 layers per (i, j)
    const at = (L, i, j) => (i*cols + j)*4 + L;
    for (let i = 0; i <= N; i++){
        const ax = ax0 + (ax1 - ax0)*i/N;
        const c = WING.chord(ax), zL = WING.zLE(ax), g = WING.gull(ax);
        for (let j = 0; j <= M; j++){
            const t = WING.tAt(j);
            const so = Math.max(0.35, WING.skinOff(ax, t) - WING.recess(ax, t, N2));
            const si = Math.max(0.2, so - tWall);
            V.push(sgnX*S*ax, g + so, zL - c*t);        // 0 upper outer
            V.push(sgnX*S*ax, g + si, zL - c*t);        // 1 upper inner
            V.push(sgnX*S*ax, g - si, zL - c*t);        // 2 lower inner
            V.push(sgnX*S*ax, g - so, zL - c*t);        // 3 lower outer
        }
    }
    const quad = (a, b, c, d) => I.push(a, b, c, a, c, d);
    // The same quad recipe cannot serve both ends of a pair of opposite faces: the LE wall
    // faces +z, the TE wall −z; the root rib faces inboard, the tip rib outboard. quadF
    // reverses the loop for the far member so every face winds OUTWARD — an inward-wound
    // face keeps undirected edge counts at two while its half-edges collide, which is a
    // NotManifold rejection that no naive edge audit sees.
    const quadF = (flip, a, b, c, d) => flip ? quad(d, c, b, a) : quad(a, b, c, d);
    // THE SLOT IS AN OPENING. Wherever a cell sits on a recessed slot (sampled at its own
    // centre, so neighbouring cells can never disagree about a shared edge), the skin is
    // CUT THROUGH on that surface — both its outer sheet and its cavity sheet are skipped,
    // and rim walls seal the hole's edges from outer to inner. Air enters here; the mouth
    // walls carry it from this opening to the feed chamber.
    const cellOpen = [];
    for (let i = 0; i < N; i++){
        cellOpen.push([]);
        const ax = ax0 + (ax1 - ax0)*(i + 0.5)/N;
        for (let j = 0; j < M; j++)
            cellOpen[i].push(WING.recess(ax, (WING.tAt(j) + WING.tAt(j + 1))/2, N2) > 0.05);
    }
    const isOpen = (i, j) => i >= 0 && i < N && j >= 0 && j < M && cellOpen[i][j];
    // The boundary is TWO disjoint closed loops, like any solid with a sealed cavity: the
    // OUTER surface (sheets 0 and 3, joined by full-height LE/TE walls and root/tip ribs)
    // and the CAVITY surface (sheets 1 and 2, joined by their own walls and ribs, wound the
    // other way so the void subtracts). Chaining 0-1/1-2/2-3 bands instead puts three faces
    // on the sheet-1 and sheet-2 edges — non-manifold by construction. The slot cuts join
    // the two loops into one surface per shell: outer and cavity meet at every hole rim.
    for (let i = 0; i < N; i++) for (let j = 0; j < M; j++){
        if (cellOpen[i][j]){
            // rim walls on every edge shared with a CLOSED cell, wound to oppose the
            // neighbouring sheet quads: upper rims join sheets 0↔1, lower rims 2↔3
            const rims = [];
            if (!isOpen(i, j - 1)) rims.push([[i, j], [i + 1, j]]);            // fore lip
            if (!isOpen(i, j + 1)) rims.push([[i + 1, j + 1], [i, j + 1]]);    // aft lip
            if (!isOpen(i - 1, j)) rims.push([[i, j + 1], [i, j]]);            // inboard cheek
            if (!isOpen(i + 1, j)) rims.push([[i + 1, j], [i + 1, j + 1]]);    // outboard cheek
            for (const [p, q] of rims){
                quad(at(0, p[0], p[1]), at(0, q[0], q[1]), at(1, q[0], q[1]), at(1, p[0], p[1]));
                quad(at(2, p[0], p[1]), at(2, q[0], q[1]), at(3, q[0], q[1]), at(3, p[0], p[1]));
            }
            continue;
        }
        quad(at(0, i, j), at(0, i + 1, j), at(0, i + 1, j + 1), at(0, i, j + 1));       // upper skin
        quad(at(3, i, j), at(3, i, j + 1), at(3, i + 1, j + 1), at(3, i + 1, j));       // lower skin
        quad(at(1, i, j), at(1, i, j + 1), at(1, i + 1, j + 1), at(1, i + 1, j));       // cavity roof
        quad(at(2, i, j), at(2, i + 1, j), at(2, i + 1, j + 1), at(2, i, j + 1));       // cavity floor
    }
    for (let i = 0; i < N; i++){                        // LE and TE walls: outer full-height, cavity inner
        for (const j of [0, M]){
            const f = j === M;
            quadF(f, at(0, i, j), at(3, i, j), at(3, i + 1, j), at(0, i + 1, j));
            quadF(f, at(1, i, j), at(1, i + 1, j), at(2, i + 1, j), at(2, i, j));
        }
    }
    for (const i of [0, N]) for (let j = 0; j < M; j++){   // root and tip ribs, outer + cavity
        const f = i === N;
        quadF(f, at(0, i, j), at(0, i, j + 1), at(3, i, j + 1), at(3, i, j));
        quadF(f, at(2, i, j), at(2, i, j + 1), at(1, i, j + 1), at(1, i, j));
    }
    // Grid points wholly inside a slot opening are referenced by nothing: compact them out
    // rather than hand manifold a mesh with orphan vertices.
    const map = new Int32Array(V.length/3).fill(-1);
    const V2 = [], I2 = [];
    for (const ix of I){
        if (map[ix] < 0){ map[ix] = V2.length/3; V2.push(V[ix*3], V[ix*3 + 1], V[ix*3 + 2]); }
        I2.push(map[ix]);
    }
    return fixWinding({ V: new Float32Array(V2), I: new Uint32Array(I2) });
}
function wingSkins(m){
    return [wingSkinSolid(m, 1), wingSkinSolid(m, -1)];
}

// ───────────── floor plates: floorPlate() grid, both halves, root edge capped ─────────────
function floorPlateSolid(m, sgnX){
    const { P, WING } = m;
    const S = P.span/2, NX = 16, NZ = 10, V = [], I = [];
    const RW = NZ + 1, PLANE = (NX + 1)*RW;
    for (let side = 0; side < 2; side++){
        for (let i = 0; i <= NX; i++){
            const ax = Math.max(0.002, Math.min(0.988, i/NX));
            const c = WING.chord(ax), zL = WING.zLE(ax), g = WING.gull(ax);
            for (let j = 0; j <= NZ; j++){
                const t = 0.02 + 0.96*j/NZ;
                const hf = Math.min(floorHalf(m, ax, t), Math.max(0.25, WING.skinOff(ax, t)*0.92));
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
// The chamber footprint layout, shared by the plenum boxes and the duct runs so the two
// can never disagree about where a chamber ends and its collector begins. Math is the
// station layout from build3D, verbatim.
function chamberFootprints(m){
    const { P, WING } = m;
    const N = Math.max(1, Math.round(P.n) || 2);
    const S2 = P.span/2;
    const x0 = WING.xRoot(), wSt = WING.bandW()/N;
    const WALLT = 1.6;                                  // the wall between one chamber and the next
    const axRoot = WING.xRoot()/S2 + 0.012;
    const JV = 16;
    const tRoom = (axLo, axHi, need) => {
        let best = 0.30;
        for (let t = 0.30; t <= 0.86; t += 0.02){
            let ok = true;
            for (let q = 0; q <= 3; q++){
                const ax = axLo + (axHi - axLo)*q/3;
                if (roofAt(m, ax, t) - floorHalf(m, ax, t) < need){ ok = false; break; }
            }
            if (!ok) break;
            best = t;
        }
        return best;
    };
    const out = [];
    for (let i = 0; i < N; i++){                        // starboard stations only — the port side is these mirrored
        const ax0 = (x0 + wSt*i)/S2, ax1 = (x0 + wSt*(i + 1))/S2;
        for (const sgn of [1, -1]){
            const tV = WING.tAt(JV);
            const tFwdEnd = Math.min(0.44, tRoom(axRoot, ax1, 3.0));
            const tAftEnd = Math.min(0.74, tRoom(axRoot, ax1, 2.4));
            const inboard = i === 0;
            const ductId0 = (sgn > 0 ? 'U' : 'L') + i;
            const boxes = [inboard
                ? [axRoot, ax1 - WALLT/S2, tV, tFwdEnd]
                : [ax0 + WALLT/S2, Math.min(0.965, ax1), tV, tAftEnd]];
            // hand-moved bounds override the derived footprint (empty on a spec-driven build)
            boxes.forEach((b, bi) => {
                const e = (P.boxEdits && P.boxEdits[ductId0 + '|' + bi]) || null;
                if (!e || e.length !== 4) return;
                boxes[bi] = [Math.max(axRoot, Math.min(e[0], e[1] - 0.02)),
                             Math.min(0.975, Math.max(e[1], e[0] + 0.02)),
                             bi === 0 ? tV : Math.max(0.05, Math.min(e[2], e[3] - 0.03)),
                             Math.min(0.965, Math.max(e[3], e[2] + 0.03))];
            });
            out.push({ i, sgn, ductId0, boxes, axRoot, WALLT, ax0, ax1 });
        }
    }
    return out;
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
    const solids = [];
    const seen = new Set();
    for (const st of chamberFootprints(m)){
        const key = st.i + '|' + st.sgn;                 // one flap per station per surface
        if (seen.has(key)) continue;
        seen.add(key);
        const pad = (st.ax1 - st.ax0)*0.06;
        for (const sSign of [1, -1])
            solids.push(flapSolid(m, sSign, st.ax0 + pad*1.4, st.ax1 - pad*1.4, st.sgn));
    }
    return solids;
}

// ───────────── duct runs: the straight-shot collectors as printable tube walls ─────────────
// Each collector is one straight loft from the chamber's aft wall to its ring sector (the
// build3D straight shot), so its printable form is a rectangular TUBE: the bore is the
// gate rectangle (the full 227 mm² air path, open at both ends to mate chamber and sector),
// the wall grows 1.6 mm outward, and the two annular end faces close the wall into a
// watertight genus-1 solid. Orientation between the two gates is a normalised lerp with
// smoothstepped extents — the same gentle 22.5° roll loftFrames gives a two-gate run.
function ductRunSolid(gA, gB, tw){
    const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
    const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0]/l, a[1]/l, a[2]/l]; };
    const lerp = (a, b, t) => [a[0] + (b[0] - a[0])*t, a[1] + (b[1] - a[1])*t, a[2] + (b[2] - a[2])*t];
    // canonicalise the bases exactly as loftFrames does — the upper sectors' tangential
    // axis points the other way, and an un-negated pair slerps through a half revolution
    if (dot(gB.w, gA.w) < 0){ gB = { ...gB, w: gB.w.map(v => -v), h: gB.h.map(v => -v) }; }
    const NS = 12, V = [], I = [];
    const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
    for (let k = 0; k <= NS; k++){
        const t = k/NS, ss = t*t*(3 - 2*t);
        const c = lerp(gA.c, gB.c, t);
        const w = norm(lerp(gA.w, gB.w, ss));
        let h = lerp(gA.h, gB.h, ss);
        h = norm([h[0] - w[0]*dot(h, w), h[1] - w[1]*dot(h, w), h[2] - w[2]*dot(h, w)]);
        const hw = gA.hw + (gB.hw - gA.hw)*ss, hh = gA.hh + (gB.hh - gA.hh)*ss;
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
function mirrorX(s){
    for (let i = 0; i < s.V.length; i += 3) s.V[i] = -s.V[i];
    return fixWinding(s);
}
function ductRuns(m){
    const { P, ENG, WING, DUCT } = m;
    const N = Math.max(1, Math.round(P.n) || 2);
    const S2 = P.span/2, yE = ENG.yAxis();
    const zF = DUCT.zTap() + DUCT.half();
    const rIn = DUCT.rIn(), rOut = DUCT.rOut(), rMid = DUCT.rMid();
    const hAng = DUCT.sectorHalf(N);
    const solids = [];
    for (const st of chamberFootprints(m)){
        // gate A — the chamber's aft wall, exactly where build3D puts the collector's first
        // frame: inboard end of the wall, except L0 leaves from the farside (outboard) corner
        // (keep in step with build.js)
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
        const run = ductRunSolid(gA, gB, 1.6);
        solids.push(run);
        solids.push(mirrorX({ V: Float32Array.from(run.V), I: Uint32Array.from(run.I) }));
    }
    return solids;
}

// ───────────── The airframe print-parts builder ─────────────
/**
 * Build the printable (closed, watertight) parts of the eagle-ray airframe from a
 * DeviceSpec, in the eagle-ray model frame (mm). spec is never mutated; the live
 * model.js state is never touched.
 * @param {object} spec - DeviceSpec (spec.airframe group drives the geometry)
 * @returns {Array<{name: string, solids: Array<{V: Float32Array, I: Uint32Array}>}>}
 */
export function buildAirframeParts(spec){
    const m = mkModel(spec);
    return [
        { name: 'wing-skins',   solids: wingSkins(m) },
        { name: 'motor-pod',    solids: [motorPod(m)] },
        { name: 'nacelle',      solids: [nacelle(m)] },
        { name: 'collar',       solids: collar(m) },
        { name: 'tail-vane',    solids: tailVane(m) },
        { name: 'floor-plates', solids: floorPlates(m) },
        { name: 'plenum-boxes', solids: plenumBoxes(m) },
        { name: 'duct-runs',    solids: ductRuns(m) },
        { name: 'mouth-walls',  solids: mouthWalls(m) },
        { name: 'port-flaps',   solids: portFlaps(m) },
    ];
}
