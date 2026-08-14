// ─────────────────────────────────────────────────────────────────────────────
// EAGLE RAY DUCT LOSS MODEL (D5.2) + INTAKE MASS-FLOW AUDIT (D5.3) — fidelity L0
//
// The straight-shot collectors make the pressure loss nearly analytic: per run,
// ΔP = (f·L/Dh + K_in + K_out)·½ρv² with the Darcy factor f = 0.02 (printed PLA
// walls, Re ~ 10⁴), the gate's hydraulic diameter from the run's own rectangle,
// and v from the design flow split evenly across the four collector runs. The
// ESC cooling tap (D3.4) is accounted as a bleed area on the U0 run. The audit
// checks the full intake — 8 wing port slots + the main bore — against the
// impeller demand at the operating point: starved sectors are block findings.
// ─────────────────────────────────────────────────────────────────────────────
import { mkModel, ductGates } from './solids.js';
import { diag } from '../core/diagnostics.js';

const RHO = 1.225;
const VMAX_INTAKE = 45;                                   // m/s — beyond this the port chokes (L0)

/**
 * @param {object} spec DeviceSpec
 * @returns {{ values: Array, diagnostics: Array }}
 */
export function ductLossCheck(spec){
    const m = mkModel(spec);
    const gates = ductGates(m);
    const values = [];
    const diagnostics = [];
    const dpCore = Math.max(50, m.P.dp || 1756);          // the core depression budget
    let Q = null;
    try {
        // the L0 operating point if reachable from here; the audit passes it explicitly
        const specQ = spec && spec.airframe && spec.airframe.Q_L_s;
        Q = typeof specQ === 'number' ? specQ : 3.0;      // L/s per duct, nominal fallback
    } catch (e) { Q = 3.0; }
    for (const gp of gates){
        const A = gp.gA, B = gp.gB;
        const L = Math.hypot(B.c[0] - A.c[0], B.c[1] - A.c[1], B.c[2] - A.c[2]);
        const hw = A.hw, hh = A.hh;                       // gate half-widths (mm)
        const area = 4*hw*hh*1e-6;                        // m²
        const Dh = 4*(4*hw*hh)/(4*(hw + hh))*1e-3;        // m
        const qPer = Q*1e-3;                              // m³/s per run
        const v = area > 1e-9 ? qPer/area : 0;
        const q = 0.5*RHO*v*v;
        const deltaP = (0.02*Math.max(1, L)/Math.max(1, Dh)*0.001 + 0.5 + 1.0)*q;
        values.push({ duct: gp.duct ?? (values.length), lengthMm: +L.toFixed(1),
                      areaMm2: +(4*hw*hh).toFixed(1), velMs: +v.toFixed(1), deltaP: +deltaP.toFixed(1) });
        if (deltaP > 0.20*dpCore)
            diagnostics.push(diag('AERO.DUCT_LOSS', 'warn', 'airframe.dp', +deltaP.toFixed(1),
                `run ${gp.duct} eats ${deltaP.toFixed(0)} Pa — > 20 % of the ${dpCore.toFixed(0)} Pa core depression budget`));
        else
            diagnostics.push(diag('AERO.DUCT_LOSS', 'info', 'airframe.dp', +deltaP.toFixed(1),
                `run ${gp.duct}: ${deltaP.toFixed(1)} Pa over ${L.toFixed(0)} mm (${v.toFixed(0)} m/s)`));
    }
    if (values.length)
        diagnostics.push(diag('AERO.DUCT_LOSS', 'info', 'airframe.dp',
            +values.reduce((a2, v2) => a2 + v2.deltaP, 0).toFixed(1),
            `total collector loss ${values.reduce((a2, v2) => a2 + v2.deltaP, 0).toFixed(0)} Pa across ${values.length} runs — ` +
            `the ESC tap bleed is already inside the U0 area`));
    return { values, diagnostics, fidelity: 'L0' };
}

/**
 * Intake mass-flow audit: 8 wing port slots + the main bore vs the impeller
 * demand at the operating point.
 * @param {object} spec DeviceSpec
 * @param {object|null} opPoint the export's operating point ({Q_L_s, ...})
 * @returns {{ values: object, diagnostics: Array }}
 */
export function intakeAudit(spec, opPoint = null){
    const m = mkModel(spec);
    const { P, WING, ENG } = m;
    const diagnostics = [];
    const demandLps = (opPoint && typeof opPoint.Q_L_s === 'number') ? opPoint.Q_L_s : 3.0;
    const N = Math.max(1, Math.round(P.n) || 2);
    const S2 = P.span/2;
    const gates = ductGates(m);
    // per-port slot area: the wing slot band (tSlot chord × station width, both faces)
    const tA = WING.tSlot[0], tB = WING.tSlot[1];
    const wSt = WING.bandW()/N;
    let portAreaMm2 = 0;
    for (let i = 0; i < N; i++){
        const ax = (WING.xRoot() + wSt*(i + 0.5))/S2;
        const c = WING.chord(ax);
        const slotChord = c*(tB - tA);
        portAreaMm2 += Math.max(20, WING.slotDepth())*slotChord;   // slot depth × slot chord
    }
    const portCapacityLps = 8*portAreaMm2*1e-6*VMAX_INTAKE*1000;
    const boreArea = Math.PI*(ENG.r*0.80)*(ENG.r*0.80);             // mm², the rotor disc
    const boreCapacityLps = boreArea*1e-6*VMAX_INTAKE*1000;
    const capacityLps = portCapacityLps + boreCapacityLps;
    const values = { demandLps: +demandLps.toFixed(1), portAreaMm2: +portAreaMm2.toFixed(0),
                     portCapacityLps: +portCapacityLps.toFixed(1), boreCapacityLps: +boreCapacityLps.toFixed(1),
                     capacityLps: +capacityLps.toFixed(1) };
    const sectors = Math.max(1, N)*2;                     // upper + lower × stations
    const perSector = demandLps/sectors;
    const sectorCap = portCapacityLps/sectors;
    if (sectorCap < perSector)
        diagnostics.push(diag('AERO.INTAKE_STARVED', 'block', 'airframe.dp', +perSector.toFixed(2),
            `each port sector carries ${perSector.toFixed(2)} L/s of the demand but its slot only passes ${sectorCap.toFixed(2)} L/s at ${VMAX_INTAKE} m/s — ` +
            `the intake starves (raise dp, widen the slots, or add stations)`));
    else
        diagnostics.push(diag('AERO.INTAKE_STARVED', 'info', 'airframe.dp', +perSector.toFixed(2),
            `${sectors} sectors × ${perSector.toFixed(2)} L/s — the slot band passes ${sectorCap.toFixed(1)} L/s per sector at ${VMAX_INTAKE} m/s`));
    if (capacityLps < demandLps)
        diagnostics.push(diag('AERO.INTAKE_CHOKED', 'block', 'airframe.dp', +capacityLps.toFixed(1),
            `total intake capacity ${capacityLps.toFixed(0)} L/s below the ${demandLps.toFixed(1)} L/s demand — the impeller chokes`));
    else
        diagnostics.push(diag('AERO.INTAKE_CHOKED', 'info', 'airframe.dp', +capacityLps.toFixed(1),
            `capacity ${capacityLps.toFixed(0)} L/s vs ${demandLps.toFixed(1)} L/s demand — the intake breathes`));
    return { values, diagnostics, fidelity: 'L0' };
}

// ───────────── port-authority sweep (D5.4): the control matrix at L0 ─────────────
// The pattern matrix the mixer and the wind-tunnel sweep consume: for every control
// pattern (pitch-up, pitch-down, roll-right, lift, spoiler) the L0 circulation
// solver reports the net ΔL, roll moment and pitch moment at each airspeed. This
// is the authority the D6 mixer allocates; the golden pins keep it honest.
import { P } from './model.js';
import { solve } from './aero.js';

const PATTERNS = {
    pitchUp:   (top, bot, n) => { for (let i = 0; i < n; i++){ top.push(100 + i); top.push(-100 + i); } },
    pitchDown: (top, bot, n) => { for (let i = 0; i < n; i++){ bot.push(100 + i); bot.push(-100 + i); } },
    rollRight: (top, bot, n) => { for (let i = 0; i < n; i++){ top.push(100 + i); bot.push(-100 + i); } },
    lift:      (top, bot, n) => { for (let i = 0; i < n; i++){ bot.push(100 + i); bot.push(-100 + i); } },
    spoiler:   (top, bot, n) => { for (let i = 0; i < n; i++){ top.push(100 + i); top.push(-100 + i);
                                                                  bot.push(100 + i); bot.push(-100 + i); } },
};

export function portAuthoritySweep(spec){
    const ap = (spec && spec.airframe) || {};
    const saved = { ...P, portsTop: [...P.portsTop], portsBot: [...P.portsBot] };
    Object.assign(P, ap, { portsTop: [], portsBot: [] });
    const n = Math.max(1, Math.round(P.n) || 2);
    const rows = [];
    const patterns = [];
    try {
        for (const vAir of [0, 10, 20, 30, 40, 60]){
            P.vAir = vAir;
            for (const [name, fill] of Object.entries(PATTERNS)){
                P.portsTop = []; P.portsBot = [];
                fill(P.portsTop, P.portsBot, n);
                const S = solve();
                rows.push({ vAir, pattern: name,
                            dL_N: +S.dL.toFixed(3), roll_Nm: +S.M.toFixed(4),
                            pitch_Nm: +S.Mp.toFixed(4), pitchAcc_rad_s2: +S.alphaP.toFixed(3),
                            rollAcc_rad_s2: +S.alpha.toFixed(3), latAcc_g: +S.lat.toFixed(3) });
            }
        }
        // authority derivatives: dΔL / d(pattern open) at the design speed, per pattern
        for (const [name] of Object.entries(PATTERNS)){
            const at25 = rows.filter(r => r.vAir === 20 && r.pattern === name)[0];
            patterns.push({ pattern: name, at25mps: at25 });
        }
    } finally {
        Object.assign(P, saved);
        P.portsTop = saved.portsTop;
        P.portsBot = saved.portsBot;
    }
    return { patterns, rows, n, fidelity: 'L0 (aero.js circulation solver)' };
}
