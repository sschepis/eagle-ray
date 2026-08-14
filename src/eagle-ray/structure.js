// ─────────────────────────────────────────────────────────────────────────────
// EAGLE RAY WING STRUCTURE CHECK (D1.5, fidelity L0)
//
// Margins, not vibes (CONVENTIONS C8): the printed wing must carry its flight
// loads with MS = allowable/(FoS·applied) − 1 ≥ 0, from registry allowables —
// never invented ones.
//
// Model, deliberately the cheapest that answers the question:
//   · LOADS      limit load factor n on the craft weight (spec mass), lift on
//                one exposed half-wing (root cut at the fairing rim to the
//                tip), ELLIPTIC spanwise distribution. FoS 1.25 ultimate for
//                an uncrewed vehicle (aerospace-engineer skill crosswalk —
//                verify against the governing regime before anything crewed).
//   · STRUCTURE  the two printed skins of the camber-split shells (D1.4) are
//                the bending material: thin-walled section integrated row by
//                row from the wing's own loft, wall = outer − inner sheet
//                exactly as wingSkinShell builds it, SLOT CUTOUTS EXCLUDED.
//                The floor plate rides the neutral axis and is ignored —
//                conservative. Torsion needs the D5 aero moments and is
//                reported as pending, not silently skipped.
//
// At the 66 g default the margins come out enormous — a print that survives
// being picked up survives 4 g of flight. The check earns its keep as mass
// grows (D3 battery/electronics rollup feeds the same spec mass).
// ─────────────────────────────────────────────────────────────────────────────
import { mkModel, ductRunHealth, shellSheets } from './solids.js';
import { material } from '../core/registries.js';
import { diag } from '../core/diagnostics.js';

/**
 * DUCT RUN HEALTH gate (D0.2): the numbers that collapse when a parameter walks the
 * collector geometry into a bad spot — motorPos dragging the collar forward squeezes the
 * inboard runs against the barrel long before anything else complains. Calibrated so the
 * accepted default (min clearance 0.42 mm, min area 83 % of port) stays silent.
 * @param {object} spec - DeviceSpec
 * @returns {{values: Array, diagnostics: Array, fidelity: string}}
 */
export function ductHealthCheck(spec){
    const health = ductRunHealth(mkModel(spec));
    const diagnostics = [];
    for (const d of health){
        const cl = d.barrelClearMm;
        if (cl !== null && cl < 0.25)
            diagnostics.push(diag('DUCT.RUN_BARREL', cl < 0 ? 'block' : 'warn', 'airframe.motorPos', cl,
                `duct ${d.duct} outer wall ${cl < 0 ? 'INTERSECTS the engine barrel' : `within ${cl} mm of the barrel`} mid-run — move the motor aft or the collar out`));
        if (d.areaMinMm2 < 0.5*d.areaPortMm2)
            diagnostics.push(diag('DUCT.RUN_AREA', d.areaMinMm2 < 0.25*d.areaPortMm2 ? 'block' : 'warn',
                'airframe.n', d.areaMinMm2,
                `duct ${d.duct} necks to ${d.areaMinMm2} mm² (port ${d.areaPortMm2} mm²)`));
    }
    return { values: health, diagnostics, fidelity: 'L0' };
}

/**
 * L0 wing-skin bending margin check over the exposed half-span.
 * @param {object} spec - DeviceSpec (spec.airframe drives geometry and mass)
 * @param {{material?: string, nLimit?: number, fos?: number}} [opts]
 * @returns {{values: object, diagnostics: Array, fidelity: string}}
 */
export function wingStructureCheck(spec, opts = {}){
    const m = mkModel(spec);
    const { P, WING, DUCT } = m;
    const S = P.span/2;
    const matId = opts.material || 'pla';
    const mat = material(matId);
    const N2 = Math.max(1, Math.round(P.n) || 2);
    const nLim = opts.nLimit ?? 4;          // limit manoeuvre + gust, small UAS envelope
    const fos = opts.fos ?? 1.25;           // ultimate factor, uncrewed
    const W = (P.massG ?? 66)*1e-3*9.81;    // craft weight, N
    const xr = DUCT.rFair(), b = WING.xTip() - xr;
    const Lhalf = nLim*W/2;                 // limit lift on one exposed half-wing, N
    // elliptic lift density over the exposed half, normalised to carry Lhalf
    const NS = 60, lam = [];
    let s0 = 0;
    for (let k = 0; k < NS; k++){
        const l = Math.sqrt(Math.max(0, 1 - Math.pow((k + 0.5)/NS, 2)));
        lam.push(l); s0 += l;
    }
    const dx = b/NS, scale = Lhalf/(s0*dx); // N/mm
    const stations = [];
    for (let q = 0; q <= 8; q++){
        const x0 = xr + b*q/10;
        let M = 0;                          // bending moment at x0 from outboard lift, N·mm
        for (let k = 0; k < NS; k++){
            const x = xr + (k + 0.5)*dx;
            if (x > x0) M += lam[k]*scale*dx*(x - x0);
        }
        // thin-walled section of the two printed skins at this station
        const ax = x0/S, c = WING.chord(ax);
        let I = 0, yMax = 0.35;
        for (let j = 0; j < WING.tRows; j++){
            const t0 = WING.tAt(j), t1 = WING.tAt(j + 1), tm = (t0 + t1)/2;
            if (WING.recess(ax, tm, N2) > 0.05) continue;      // slot cutout carries nothing
            const { so, si } = shellSheets(WING, ax, tm, N2);  // the sheets as PRINTED
            const yw = (so + si)/2, ds = c*(t1 - t0);
            I += 2*ds*(so - si)*yw*yw;                          // upper + lower skins
            if (so > yMax) yMax = so;
        }
        const sig = I > 0 ? M*yMax/I : Infinity;                // MPa (N/mm²) at limit load
        const ms = mat.tensileMPa/(fos*sig) - 1;
        stations.push({ xMm: +x0.toFixed(1), momentNmm: +M.toFixed(1),
                        Imm4: +I.toFixed(0), sigLimitMPa: +sig.toFixed(4), ms: +ms.toFixed(1) });
    }
    let worst = stations[0];
    for (const st of stations) if (st.ms < worst.ms) worst = st;
    const diagnostics = [
        diag('STRUCT.WING_SKIN_MS', worst.ms >= 0 ? 'info' : 'block', 'airframe.massG', worst.ms,
             `wing-skin bending MS ${worst.ms} at x=${worst.xMm} mm ` +
             `(L0 · ${matId} ${mat.tensileMPa} MPa · n=${nLim} · FoS=${fos}); must stay ≥ 0`),
        diag('STRUCT.WING_TORSION_PENDING', 'info', 'airframe.span', null,
             'torsion margin needs the D5 aero moments (VLM); not yet evaluated'),
    ];
    return { values: { material: matId, nLimit: nLim, fos, massG: P.massG ?? 66,
                       exposedHalfSpanMm: +b.toFixed(1), worst, stations },
             diagnostics, fidelity: 'L0' };
}
