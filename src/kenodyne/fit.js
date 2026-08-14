// ─────────────────────────────────────────────────────────────────────────────
// CUSTOM ENGINE FIT — the one-device merge, reversed (drone → engine)
//
// D3.1 made the airframe follow the motor. This runs the other way: the DRONE
// states its power needs and its belly envelope, and the KENODYNE is sized to
// them — duct, throat, rotor, can, cells, power budget and stern stage all
// solved together, with the engine's own layout gates as hard constraints.
//
// The drone's needs, all read from the airframe group:
//   massG      all-up mass the engine must lift (the D3.5 rollup)
//   vAir       cruise airspeed the exhaust must still outrun
//   dp         core depression the wing ports consume — the engine must MAKE it
//   motorDrop  belly depth: how much radius the engine may have under the wing
//   pod extent the axial room between the pod nose and the nacelle face
//   battV      pack voltage (cells) the motor and the stern generator share
//
// Search: catalogue can × cells × power budget × rotor rpm × throat ratio ×
// nested stages. Every candidate is a real computeLayout solve, so a fit that
// scores well is a fit that also passes the engine's own assembly, print,
// choke, charge and bore rules.
//
// NOTE on P: computeLayout takes a params object, but rBody() closes over the
// MODULE P (the sim documents the same trap), so a candidate must be applied to
// the module and restored afterwards — the pattern optEval already uses.
// ─────────────────────────────────────────────────────────────────────────────
import { P as MODULE_P, RHO, MATS, matRho } from './params.js';
import { computeLayout } from './layout.js';
import { MOTORS } from '../core/registries.js';
import { motorDims } from './catalog.js';
import { diag } from '../core/diagnostics.js';

const G = 9.81;

/** Parametric engine mass (g): shell + rotor + hardware + cans. The exported
 *  build gives the exact figure; this is the scoring estimate, and it is only
 *  ever used to compare candidates against each other. */
function engineMassG(p, L){
    const rho = (MATS[p.mat] || MATS['pla-cf']).rho*1e-6;      // g/mm³
    const rMean = p.rMax*0.62;                                  // area-mean radius of the profile
    const shell = 2*Math.PI*rMean*p.bodyL*p.wall;               // body skin
    const duct = Math.PI*p.ductD*Math.max(10, L.zSlot0)*p.wall; // duct tube
    const rotor = Math.PI*Math.pow(L.rCrown || p.ductD/2, 2)*p.vaneT*0.35*Math.max(1, p.crownStages);
    const hardware = 6000;                                      // plate, discs, struts, cone, bayonet
    const printed = (shell + duct + rotor + hardware)*rho;
    const cans = (p.motorMassG || 0) + (p.sternOn ? (p.sternMassG || 0) : 0);
    return printed + cans;
}

/** The drone's envelope AND its real power needs, from the airframe group.
 *
 *  THE CRITERION IS NOT HOVER. The manta is a flying wing: the WING carries the
 *  weight and the engine has to beat DRAG at cruise (plus a climb allowance)
 *  and make the depression the wing ports consume. Sizing it for T/W ≥ 1 would
 *  demand a ducted fan the belly cannot host — and philosophy.md's own scaling
 *  law says why (pressure-thrust machines want to be small: T/W ∝ 1/L).
 */
export function bellyEnvelope(airframe){
    const a = airframe || {};
    const drop = a.motorDrop ?? 31;                             // engine axis below the camber
    const groundY = -77.5;                                      // the sled's contact line (D1.7)
    const massG = Math.max(60, a.massG ?? 1550);
    const cruise = Math.max(8, a.vAir ?? 20);
    // cruise drag: the same L0 polar the airframe uses (CD0 + induced at trim CL)
    const span = (a.span ?? 500)*1e-3, chord = (a.chord ?? 180)*1e-3;
    const S = span*chord*0.82;                                  // m², planform
    const AR = span*span/Math.max(1e-6, S);
    const q = 0.5*1.225*cruise*cruise;
    const CL = (massG*1e-3*G)/Math.max(1e-6, q*S);
    const CD = 0.045 + CL*CL/(Math.PI*AR*0.85);
    const dragN = q*S*CD;
    return {
        rMaxAllowed: Math.max(12, Math.min(drop - 2, Math.abs(groundY + drop) - 6)),
        lengthAllowed: Math.max(60, (a.chord ?? 180)*0.78),     // belly run under the root chord
        cruise, massG,
        dpNeed: Math.max(200, a.dp ?? 3000),
        battV: a.battV ?? null,
        S: +S.toFixed(4), AR: +AR.toFixed(2), CL: +CL.toFixed(3), CD: +CD.toFixed(4),
        dragN: +dragN.toFixed(3),
        dragG: +(dragN/G*1000).toFixed(0),
        thrustNeedG: +((dragN*1.6)/G*1000).toFixed(0),          // 1.6× drag: cruise + a real climb
    };
}

/**
 * @param {object} spec DeviceSpec (airframe group states the needs)
 * @param {{twTarget?: number, maxEvals?: number, quiet?: boolean}} opts
 * @returns {{ best: object|null, motor: object|null, report: object, diagnostics: Array }}
 */
export function engineFit(spec, opts = {}){
    const need = bellyEnvelope(spec && spec.airframe);
    const twTarget = opts.twTarget ?? 1.25;
    const diagnostics = [];
    const saved = { ...MODULE_P };

    // Envelope-derived geometry: the engine is as fat as the belly allows, as long
    // as the chord allows, and the duct fills the body inside its own wall.
    const rMax = Math.round(Math.min(need.rMaxAllowed, 46)*2)/2;
    const bodyL = Math.round(Math.min(need.lengthAllowed, 190));
    const wall = 1.2;
    const ductMax = 2*(rMax - wall - 3.5);

    const cans = [];
    for (const id of Object.keys(MOTORS)){
        const m = MOTORS[id];
        if (!m || !m.kv || id === 'custom' || !m.outrunner) continue;
        const d = motorDims(id);
        if (!d) continue;
        cans.push({ id, m, d });
    }

    let best = null, evals = 0, feasible = 0;
    const results = [];
    const CELLS = [2, 3, 4, 6];
    const POWERS = [80, 150, 250, 400, 600];
    const STAGES = [1, 2, 3];
    const THROAT_R = [0.45, 0.55, 0.65, 0.75];
    const CONES = [10, 14, 18];
    const SLOTF = [0.32, 0.40, 0.48];      // slot station as a fraction of body length
    const NOSEP = [1.25, 1.35];            // nose fullness: sets how wide the shell is at the joint

    try {
        for (const can of cans){
            // The duct fills the BELLY, not the can: thrust goes as throat area, so the
            // envelope is the sizing input and the can only sets a floor (the annulus
            // rule — flow has to pass the spinning bell).
            const ductD = Math.round(ductMax);
            if (ductD < can.d.motorD + 22) continue;             // annulus rule: flow must pass the can
            for (const cells of CELLS){
                const battV = cells*3.7;
                const rpmCeil = can.m.kv*battV*0.8;
                if (rpmCeil < 4000) continue;
                for (const powerW of POWERS){
                    for (const stages of STAGES){
                        for (const tr of THROAT_R){
                          for (const coneH of CONES)
                          for (const slotF of SLOTF)
                          for (const noseP of NOSEP){
                            const throatD = Math.round(ductD*tr);
                            // rpm grid up to this can's own ceiling
                            for (let f = 0.35; f <= 1.001; f += 0.13){
                                const impRpm = Math.round(rpmCeil*f/500)*500;
                                if (impRpm < 3000 || impRpm > 45000) continue;
                                evals++;
                                const cand = {
                                    bodyL, rMax, wall, noseP,
                                    slotZ: Math.round(bodyL*slotF), slotGap: 6,
                                    ductD, throatD, coneH,
                                    motorD: can.d.motorD, motorL: can.d.motorL,
                                    motorShaftL: can.d.motorShaftL || 5,
                                    mountBC: can.d.mountBC || 6.6, mountHole: can.d.mountHole || 1.6,
                                    bossD: can.d.bossD != null ? can.d.bossD : 4.6,
                                    baseD: can.d.baseD || 9.2,
                                    motorTotalH: can.d.totalH || (can.d.motorL + 5),
                                    dimTier: can.d.dimTier, dimSrc: can.d.dimSrc,
                                    motorSel: can.id, outrunner: true, mountStyle: 'cross',
                                    kv: can.m.kv, battV, powerW,
                                    impRpm, crownStages: stages, crownExt: 12, crownWrap: 70,
                                    impBladeN: 5, impBeta: 28, impB2: 5, vaneT: 1.6,
                                    rotorType: 'regen', sternOn: true, sternSel: 'auto',
                                    mat: 'pla-cf',
                                    vFwd: need.cruise,
                                    motorMassG: can.m.massG || 30, sternMassG: 20,
                                };
                                Object.assign(MODULE_P, cand);
                                let L = null;
                                try { L = computeLayout(MODULE_P); } catch (e){ continue; }
                                if (!L) continue;
                                const blockList = (L.diags || []).filter(d => d.severity === 'block');
                                const blocks = blockList.length;
                                const warns = (L.diags || []).filter(d => d.severity === 'warn').length;
                                const engG = engineMassG(cand, L);
                                const allUpG = need.massG + engG;
                                const thrustG = (L.propTEffG || 0);
                                const tw = thrustG/allUpG;                    // hover ratio (reported, not the gate)
                                const td = thrustG/Math.max(1, need.dragG);   // THRUST / DRAG — the flying-wing criterion
                                // climb angle from the surplus: sin θ = (T − D)/W
                                const climbDeg = Math.asin(Math.max(-1, Math.min(1,
                                    (thrustG - need.dragG)/Math.max(1, allUpG))))*180/Math.PI;
                                const vHi = L.vWindowHi || 0, vLo = L.vWindowLo || Infinity;
                                const dpOk = (L.dpOp || 0) >= need.dpNeed;
                                const r = {
                                    can: can.id, cells, battV, powerW, impRpm, stages, throatD, ductD,
                                    blocks, warns, engG: +engG.toFixed(0), allUpG: +allUpG.toFixed(0),
                                    thrustG: +thrustG.toFixed(0), tw: +tw.toFixed(3),
                                    td: +td.toFixed(2), climbDeg: +climbDeg.toFixed(1),
                                    dpOp: +(L.dpOp || 0).toFixed(0), dpOk,
                                    vHi: +vHi.toFixed(1), vLo: isFinite(vLo) ? +vLo.toFixed(1) : Infinity,
                                    suctionShare: +((L.suctionShare || 0)*100).toFixed(0),
                                    blockCodes: blockList.map(d => d.code),
                                    cand,
                                };
                                // lexicographic score: feasible → beats drag with a climb
                                // margin → outruns cruise → makes the ports' depression →
                                // self-sustains → light and cheap in watts
                                let score = 0;
                                if (blocks === 0){ score += 1e6; feasible++; }
                                score += Math.min(td, 2.2)*1e5;               // thrust/drag, saturating
                                if (thrustG >= need.thrustNeedG) score += 5e4;
                                if (vHi >= need.cruise*1.2) score += 4e4;
                                if (dpOk) score += 3e4;
                                if (vLo <= need.cruise) score += 2e4;
                                score -= warns*300;
                                score -= engG*8;
                                score -= powerW*3;
                                r.score = score;
                                results.push(r);
                                if (!best || score > best.score) best = r;
                            }
                          }
                        }
                    }
                }
            }
        }
    } finally {
        Object.assign(MODULE_P, saved);
    }

    // ── THE INVERSIONS ── the two numbers the next design round actually needs.
    // Minimum drag of a wing is D = 2·W·√(CD0/(π·AR·e)) at its best-glide speed, so
    // drag scales with WEIGHT: a given engine flies a bounded mass, full stop.
    const kDrag = 2*Math.sqrt(0.045/(Math.PI*need.AR*0.85));   // D/W at best glide
    const bestThrustN = best ? best.thrustG*1e-3*G : 0;
    const massLevelG = bestThrustN > 0 ? bestThrustN/kDrag/G*1000 : 0;
    const massMarginG = massLevelG/1.6;
    // and the envelope that WOULD fly the current mass: throat area for the thrust
    // needed at the achievable depression, opened back out to a belly radius
    const dpBest = best ? best.dpOp : 0;
    const throatNeedMm2 = dpBest > 0 ? (need.thrustNeedG*1e-3*G)/dpBest/0.85*1e6 : 0;
    const throatNeedD = 2*Math.sqrt(Math.max(0, throatNeedMm2)/Math.PI);
    const ductNeedD = throatNeedD/0.55;
    const bellyNeedR = ductNeedD/2 + wall + 3.5;

    const report = {
        evals, feasible, need,
        envelope: { rMax, bodyL, ductMax: +ductMax.toFixed(1) },
        inversions: {
            massLevelG: +massLevelG.toFixed(0),        // all-up mass this engine holds level
            massMarginG: +massMarginG.toFixed(0),      // ... with the 1.6× climb margin
            bestGlideMs: +Math.sqrt(2*(massLevelG*1e-3*G)/(1.225*need.S*Math.sqrt(0.045*Math.PI*need.AR*0.85))).toFixed(1),
            throatNeedD: +throatNeedD.toFixed(0),      // to fly the CURRENT mass instead
            ductNeedD: +ductNeedD.toFixed(0),
            bellyNeedR: +bellyNeedR.toFixed(0),
            motorDropNeed: +(bellyNeedR + 2).toFixed(0),
        },
        bestBlocks: best ? (best.blockCodes || []) : [],
        top: results.sort((a, b) => b.score - a.score).slice(0, 5).map(r => ({
            can: r.can, cells: r.cells, powerW: r.powerW, impRpm: r.impRpm, stages: r.stages,
            ductD: r.ductD, throatD: r.throatD, thrustG: r.thrustG, td: r.td, climbDeg: r.climbDeg,
            tw: r.tw, dpOp: r.dpOp, vLo: r.vLo, vHi: r.vHi, engG: r.engG,
            blocks: r.blocks, warns: r.warns,
        })),
    };

    if (!best){
        diagnostics.push(diag('ENGINE.FIT_NONE', 'block', 'motor.ductD', 0,
            `no engine fits the ${rMax.toFixed(0)} mm belly radius × ${bodyL} mm run — deepen motorDrop, shorten the craft, or accept a smaller duct`));
        return { best: null, motor: null, report, diagnostics };
    }

    if (best.blocks > 0)
        diagnostics.push(diag('ENGINE.FIT_BLOCKED', 'block', 'motor.ductD', best.blocks,
            `best engine still trips ${best.blocks} of its own layout gates — the envelope cannot host a clean build`));
    if (best.thrustG < need.dragG)
        diagnostics.push(diag('ENGINE.FIT_THRUST', 'block', 'motor.powerW', best.td,
            `fitted engine makes ${best.thrustG} g of thrust against ${need.dragG} g of cruise drag at ${need.cruise} m/s — ` +
            `it cannot hold level flight. Deepen the belly (bigger duct), raise the power budget, or slow the cruise`));
    else if (best.thrustG < need.thrustNeedG)
        diagnostics.push(diag('ENGINE.FIT_THRUST', 'warn', 'motor.powerW', best.td,
            `thrust/drag ${best.td} (${best.thrustG} g vs ${need.dragG} g drag) — level flight yes, but only ` +
            `${best.climbDeg}° of climb; the 1.6× margin wants ${need.thrustNeedG} g`));
    else
        diagnostics.push(diag('ENGINE.FIT_THRUST', 'info', 'motor.powerW', best.td,
            `thrust/drag ${best.td} — ${best.thrustG} g against ${need.dragG} g of cruise drag, ` +
            `${best.climbDeg}° climb at ${best.allUpG} g all-up (engine ${best.engG} g)`));
    diagnostics.push(diag('ENGINE.FIT_HOVER', 'info', 'airframe.massG', best.tw,
        `hover ratio T/W ${best.tw} — this is a FLYING WING, not a VTOL: the wing carries the ` +
        `${best.allUpG} g (CL ${need.CL} at ${need.cruise} m/s) and the engine only beats drag. ` +
        `Launch is hand/catapult, landing is the sled`));
    if (!best.dpOk)
        diagnostics.push(diag('ENGINE.FIT_DEPRESSION', 'warn', 'motor.impRpm', best.dpOp,
            `engine makes ${best.dpOp} Pa but the wing ports are specified at ${need.dpNeed} Pa — the ports will run shallow, or lower airframe.dp`));
    if (best.vHi < need.cruise)
        diagnostics.push(diag('ENGINE.FIT_CRUISE', 'warn', 'motor.throatD', best.vHi,
            `exhaust runs out at ${best.vHi} m/s, below the ${need.cruise} m/s cruise — shrink the throat`));
    diagnostics.push(diag('ENGINE.FIT_BUDGET', 'info', 'airframe.massG', report.inversions.massMarginG,
        `MASS BUDGET: this engine holds ${report.inversions.massLevelG} g level at its best-glide ` +
        `${report.inversions.bestGlideMs} m/s, or ${report.inversions.massMarginG} g with the 1.6× climb margin — ` +
        `the airframe is ${need.massG} g. Minimum drag scales with weight (D = 2W√(CD0/πARe)), so this is a hard ceiling, not a tuning knob`));
    diagnostics.push(diag('ENGINE.FIT_ENVELOPE', 'info', 'airframe.motorDrop', report.inversions.motorDropNeed,
        `OR grow the engine: flying ${need.massG} g needs a ⌀${report.inversions.throatNeedD} throat → ⌀${report.inversions.ductNeedD} duct → ` +
        `${report.inversions.bellyNeedR} mm belly radius (motorDrop ≥ ${report.inversions.motorDropNeed} mm) — the belly currently allows ${rMax} mm`));
    diagnostics.push(diag('ENGINE.FIT_WINDOW', 'info', 'motor.ductD', best.vLo,
        `operating window ${isFinite(best.vLo) ? best.vLo : '∞'}–${best.vHi} m/s · suction share ${best.suctionShare} % · ` +
        `${best.can} on ${best.cells}S at ${best.impRpm.toLocaleString()} rpm, ${best.stages} nested shell(s), ${best.powerW} W budget`));

    const motor = { ...best.cand };
    delete motor.motorMassG; delete motor.sternMassG;
    return { best, motor, report, diagnostics };
}
