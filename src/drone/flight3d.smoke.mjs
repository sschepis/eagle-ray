// Headless smoke test for flight3d.js. Uses the real world3d.js when it exists;
// otherwise drops a temporary stub with the same contract and removes it afterwards.
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';

const worldUrl = new URL('./world3d.js', import.meta.url);
const stubSrc = `export const TILE = 500;
export const groundH3 = (x, y)=> 3 + 2*Math.sin(0.05*(x + y));
export const thermalW3 = (x, y, z, t)=> 0;
export const windV3 = (x, y, z, t, gust)=> ({ u: 2, v: 0 });
export const lift3 = (x, y, z, t, gust)=> 0;
`;
let stubbed = false;
if (!existsSync(worldUrl)){
    try { writeFileSync(worldUrl, stubSrc, { flag: 'wx' }); stubbed = true; }
    catch (e) { /* the real world3d landed first — use it */ }
}

let fail = 0;
const check = (ok, msg)=>{ if (ok) return; fail++; console.error('FAIL: ' + msg); };
try {
    const w3 = await import('./world3d.js');
    const f3 = await import('./flight3d.js');
    const { ENG, AIR, EMAX, engineResp, ACTIONS3, NA3, newState3, stepSim3,
            stateIndex3, NSTATES3, heuristicAct3 } = f3;

    check(ACTIONS3.length === 9 && NA3 === 9, 'expected 9 actions, got ' + NA3);
    check(NSTATES3 <= 5120, 'state space ' + NSTATES3 + ' exceeds 5120');

    check(ENG.pw === 10 && ENG.ps === 8, 'engine budgets drifted');
    check(Math.abs(ENG.Aexit - Math.PI*0.017**2*0.75) < 1e-15, 'Aexit drifted');
    check(Math.abs(ENG.Aduct - Math.PI*0.0278**2) < 1e-15, 'Aduct drifted');
    check(AIR.m === 0.060 && AIR.S === 0.080 && AIR.dragA === 0.012 && AIR.CL0 === 0.5,
        'airframe constants drifted');
    check(EMAX === 3600, 'EMAX drifted');

    const glide = engineResp(0, 0, 'open', 15);
    check(glide.T === 0 && glide.Pbat < 0 && glide.blow === 0, 'ram regen missing when stern idle');
    const climb = engineResp(1.0, 0.6, 'closed', 5);
    check(climb.T > 0 && climb.Pbat > 0 && climb.blow === 0, 'full-power engine response off');
    const blow = engineResp(1.0, 0, 'open', 5);
    check(Math.abs(blow.blow - 0.4) < 1e-9, 'intake blow CL bonus off');

    const s0 = newState3();
    check(s0.x === 60 && s0.y === 60 && s0.z === 60, 'spawn point wrong');
    check(s0.E === 0.8*EMAX && !s0.dead && !s0.crashed, 'initial state wrong');

    // 2000 heuristic steps, no NaN anywhere
    const fly = newState3();
    let crashes = 0, maxIdx = 0, minIdx = Infinity, maxAlt = 0, minAlt = Infinity;
    for (let i = 0; i < 2000; i++){
        if (fly.dead){ fly = newState3(); crashes++; }
        const a = heuristicAct3(fly, 2.5);
        check(Number.isInteger(a) && a >= 0 && a < NA3, 'heuristic action out of range: ' + a);
        stepSim3(fly, a, 0.1, 2.5);
        const idx = stateIndex3(fly, 2.5);
        check(Number.isInteger(idx) && idx >= 0 && idx < NSTATES3, 'state index out of range: ' + idx);
        if (idx > maxIdx) maxIdx = idx;
        if (idx < minIdx) minIdx = idx;
        for (const k of ['x', 'y', 'z', 'vx', 'vy', 'vz', 'E', 'psi', 'lastERate', 'lastLift'])
            check(Number.isFinite(fly[k]), 'non-finite ' + k + ' at step ' + i);
        if (fly.z > maxAlt) maxAlt = fly.z;
        if (fly.z < minAlt) minAlt = fly.z;
    }
    console.log('heuristic flight: 2000 steps, ' + crashes + ' crashes, alt '
        + minAlt.toFixed(1) + '..' + maxAlt.toFixed(1) + ' m, state index ' + minIdx + '..' + maxIdx
        + ' of ' + NSTATES3);

    // deliberate ground dive must crash
    const d = newState3();
    d.z = w3.groundH3(d.x, d.y) + 5;
    d.vx = 0.5; d.vy = 0; d.vz = -4;
    let steps = 0;
    while (!d.dead && steps < 300){ stepSim3(d, 5, 0.1, 0); steps++; }
    if (!d.crashed){
        d.z = w3.groundH3(d.x, d.y) + 0.2;
        stepSim3(d, 5, 0.1, 0);
    }
    check(d.crashed && d.dead, 'ground dive did not crash');
    check(d.lastERate <= -399, 'crash penalty not applied to lastERate');
    console.log('ground dive: crashed in ' + steps + ' steps, lastERate ' + d.lastERate.toFixed(1) + ' J/s');
} finally {
    if (stubbed && existsSync(worldUrl) && readFileSync(worldUrl, 'utf8') === stubSrc)
        rmSync(worldUrl);
}
if (fail){ console.error('SMOKE FAILED: ' + fail + ' check(s)'); process.exit(1); }
console.log('PASS' + (stubbed ? ' (world3d stub)' : ' (real world3d)'));
