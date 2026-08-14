// ─────────────────────────────────────────────────────────────────────────────
// EAGLE RAY SCRIPTED MISSION (D6.5) — L0 force model + 6-DOF
//
// spool → hover → transition → cruise → land, flown by the cascaded PID from
// autopilot.js. The mission is the integration test for D6: it fails honestly
// (with a diagnostic) when the spec cannot fly — e.g. the default craft's
// T/W ≈ 0.06 cannot hover, which is exactly the finding the D5 gates were
// built to surface.
// ─────────────────────────────────────────────────────────────────────────────
import { P, WING, DUCT } from './model.js';
import { solve } from './aero.js';
import { mkSimState, stepDynamics, simForces, airspeedOf, qMul, qNorm, qRotate } from './dynamics.js';
import { PID, portMixer, vaneHandoff, energyModel } from './autopilot.js';
import { massCgFast } from './mass.js';
import { diag } from '../core/diagnostics.js';

const DT = 0.02;

/**
 * @param {object} spec DeviceSpec
 * @returns {{ ok: boolean, diagnostics: Array, telemetry: object }}
 */
export function runMission(spec){
    const ap = (spec && spec.airframe) || {};
    const saved = { ...P, portsTop: [...P.portsTop], portsBot: [...P.portsBot] };
    Object.assign(P, ap, { portsTop: [], portsBot: [], vAir: 0 });
    const diagnostics = [];
    const st = mkSimState();
    st.pos[1] = 2.0;                                      // start on station at 2 m
    // hover attitude: nose up, body z along world y
    st.quat = qNorm([Math.cos(Math.PI/4), -Math.sin(Math.PI/4), 0, 0]);

    // flight weight: the spec's own massG wins (the rollup is the DESIGN mass —
    // the mission flies whatever weight the spec declares)
    const rollup = massCgFast(P, WING, DUCT);
    if (typeof ap.massG !== 'number') P.massG = Math.max(60, rollup.totalMassG);

    const pidAlt = new PID(1.2, 0.15, 0.0, -25, 25);
    const pidPitch = new PID(0.8, 0.08, 0.15, -20, 20);
    const pidSpeed = new PID(120, 30, 0, -600, 4000);

    const pitchOf = () => {
        // elevation of the body z-axis above the world horizon: + = nose up
        const up = qRotate(st.quat, [0, 0, 1]);
        return Math.asin(Math.max(-1, Math.min(1, up[1])));
    };
    const PHASES = { SPOOL: 0, HOVER: 1, TRANSITION: 2, CRUISE: 3, LAND: 4 };
    let phase = PHASES.SPOOL;
    let P_dp = 200;
    const t = { spool: 1.2, hover: 3.0, transition: 6.0, cruise: 8.0 };
    let phaseT = 0, log = [], e = { imp: 0, serv: 0, batt: 0 };
    let landed = false, vMax = 0, altMin = 1e9, altMax = -1e9;

    for (let k = 0; k < 40/DT; k++){
        phaseT += DT;
        if (phase === PHASES.SPOOL && phaseT > t.spool) { phase = PHASES.HOVER; phaseT = 0; }
        if (phase === PHASES.HOVER && phaseT > t.hover) { phase = PHASES.TRANSITION; phaseT = 0; }
        if (phase === PHASES.TRANSITION && phaseT > t.transition) { phase = PHASES.CRUISE; phaseT = 0; }
        if (phase === PHASES.CRUISE && phaseT > t.cruise) { phase = PHASES.LAND; phaseT = 0; }

        const vAir = airspeedOf(st);
        vMax = Math.max(vMax, vAir);
        altMin = Math.min(altMin, st.pos[1]); altMax = Math.max(altMax, st.pos[1]);
        P.vAir = vAir;

        const altTarget = phase === PHASES.LAND ? 0.2 : 2.0;
        // attitude schedule: nose-up hover (90°) → level-ish cruise trim (~8°)
        const pitchTarget = phase === PHASES.SPOOL || phase === PHASES.HOVER ? 90*Math.PI/180
            : phase === PHASES.TRANSITION ? (90 - 82*(phaseT/t.transition))*Math.PI/180
            : 8*Math.PI/180;
        const pitchDemand = pidAlt.step(st.pos[1] - altTarget, DT);
        const pitchErr = pitchOf() - pitchTarget;
        const pitchRateCmd = pidPitch.step(pitchErr, DT);
        P.tailDef = Math.abs(vaneHandoff(vAir, pitchRateCmd + 0.35*pitchDemand));
        P.tailAz = 0;
        const vTarg = phase >= PHASES.TRANSITION ? 20 : 0;
        const dpDemand = pidSpeed.step(vAir - vTarg, DT);
        P_dp = Math.max(120, Math.min(4000, P.dp + dpDemand*DT));
        P.dp = P_dp;
        portMixer(P, { roll: 0, pitch: 0.5*Math.tanh(pitchRateCmd/10),
                       lift: phase >= PHASES.TRANSITION ? 0.6 : 0 });

        const S = solve();
        const rec = simForces(S, st, { gust: gustOf(st.t) });
        const all = [...st.pos, ...st.vel, ...st.omega, ...st.quat, ...rec.F, ...rec.M];
        if (all.some(n => !Number.isFinite(n))) break;    // the sim left physics — report it
        const next = stepDynamics(st, rec.F, rec.M, rec, DT);
        Object.assign(st, next);
        if (phase === PHASES.LAND && st.pos[1] <= 0.35 && Math.abs(st.vel[1]) < 1.2){
            landed = true; break;
        }
        if (k % 10 === 0) log.push({ t: +st.t.toFixed(2), alt: +st.pos[1].toFixed(2), vAir: +vAir.toFixed(1),
                                     dp: +P.dp.toFixed(0), tail: +P.tailDef.toFixed(1), pitch: +(pitchOf()*57.3).toFixed(1) });
    }
    const en = energyModel({ thrust: 12, vEx: 40 }, 'B3S850');
    const ok = landed && altMax < 6 && vMax < 45;
    if (!ok){
        const S0 = solve();
        const twr = S0.thrust/(P.massG*9.81e-3);
        diagnostics.push(diag('MISSION.FAIL', 'block', 'airframe.dp', +twr.toFixed(2),
            `mission ${landed ? 'left the envelope' : 'did not land'} — thrust/weight ${twr.toFixed(2)} (need ≥ 1 to hover); ` +
            `vMax ${vMax.toFixed(0)} m/s, altitude ${altMin.toFixed(1)}..${altMax.toFixed(1)} m. ` +
            `The default spec cannot fly — raise dp / lighten the craft (the D5 findings)`));
    } else {
        diagnostics.push(diag('MISSION.PASS', 'info', 'airframe.dp', +vMax.toFixed(1),
            `spool → hover → transition → cruise → land: green — vMax ${vMax.toFixed(0)} m/s, endurance ~${en.enduranceMin} min`));
    }
    Object.assign(P, saved);
    P.portsTop = saved.portsTop; P.portsBot = saved.portsBot;
    return { ok, diagnostics, telemetry: { log, vMax: +vMax.toFixed(1), altMin: +altMin.toFixed(1),
                                           altMax: +altMax.toFixed(1), energy: en, phases: PHASES } };
}

function gustOf(t){
    // seeded gusts: a 1 m/s bump every 2.5 s, one axis each
    const s = Math.sin(t/2.5*Math.PI*2);
    return [0.6*s*Math.exp(-Math.pow(t % 2.5 - 1.25, 2)*8), 0, 0.4*Math.cos(t/3)*Math.exp(-Math.pow(t % 3 - 1.5, 2)*8)];
}
