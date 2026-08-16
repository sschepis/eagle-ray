// Chamber footprint layout, shared by the plenum boxes, mouth walls, port
// flaps and duct runs so they can never disagree about where a chamber ends and
// its collector begins. Math is the station layout from build3D, verbatim.
import { floorHalf, roofAt } from './shared.js';

// The chamber footprint layout, shared by the plenum boxes and the duct runs so the two
// can never disagree about where a chamber ends and its collector begins. Math is the
// station layout from build3D, verbatim.
export function chamberFootprints(m){
    const { P, WING } = m;
    const N = Math.max(1, Math.round(P.n) || 2);
    const S2 = P.span/2;
    const x0 = WING.xRoot(), wSt = WING.bandW()/N;
    const WALLT = 1.0;                                  // the wall between one chamber and the next (D5.5: 1.2 — the plenums were the heaviest printed item)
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
