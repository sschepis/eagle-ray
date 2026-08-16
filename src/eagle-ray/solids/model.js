// Derived-parameter model (local mirror of src/eagle-ray/model.js).
//
// model.js closes ENG/WING/DUCT over its own module-level P (mutated by the live
// app). The spec-driven export must not touch that state, so the derived model is
// mirrored here over a local P = defaults(DEF) + spec.airframe. Math is copied
// verbatim; keep in sync with model.js.
import { DEF } from '../model.js';

// ───────────── Derived-parameter model (local mirror of src/eagle-ray/model.js) ─────────────
// model.js closes ENG/WING/DUCT over its own module-level P (mutated by the live
// app). The spec-driven export must not touch that state, so the derived model is
// mirrored here over a local P = defaults(DEF) + spec.airframe. Math is copied
// verbatim; keep in sync with model.js.
function mkModel(spec){
    const ap = (spec && typeof spec === 'object' && spec.airframe) || {};
    const mp = (spec && typeof spec === 'object' && spec.motor) || {};
    const P = Object.assign({}, DEF, ap);
    // D3.1: the device's selected motor re-fits the barrel — but a toy motor (< 14 mm
    // can) does not drive a full manta build; below that the A2212 default stands.
    if (mp.motorD >= 14) P.motorD = mp.motorD;
    if (mp.ductD >= 30) P.ductD = mp.ductD;           // the fitted engine's duct sets the barrel
    if (mp.bodyL >= 60) P.motorLen = mp.bodyL;        // ...and its body length is the barrel run
    const ENG = {
        r: Math.max(P.motorD/2 + 3, (P.ductD || 58)/2 + 3),   // fitted duct (or can) + fairing wall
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
        // the one ceiling on anything hung off the engine: the wing's own upper skin
        // (mirror of model.js DUCT.yCap — keep in sync)
        yCap: (x, z) => {
            const S = P.span/2, ax = Math.min(0.98, Math.abs(x)/S);
            const t = (WING.zLE(ax) - z)/WING.chord(ax);
            if (t < 0 || t > 1) return Infinity;
            const so = WING.skinOff(ax, t);
            if (so < 7) return Infinity;
            return WING.gull(ax) + so - 0.4;
        },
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

export { mkModel };
