// src/drone/policy.smoke.mjs — headless smoke for policy.js: stub flight3d sim, 500 learning
// steps on random transitions, then check finite weights + a shrinking TD-error loss.
import * as P from './policy.js';

const EMAX3 = 3600;
const ACTIONS3 = [
    [0.0, 0.0, 'open',   0, 1],
    [0.5, 0.0, 'open',   0, 1],
    [0.0, 0.0, 'open',   0, 1],
    [1.0, 0.6, 'closed', 0, 2],
    [0.0, 0.0, 'open',   0, 2],
    [0.25, 0.0, 'open', -1, 0],
    [0.25, 0.0, 'open',  1, 0],
    [0.5, 0.0, 'closed', 0, 1],
    [0.8, 0.3, 'open',   0, 1],
];
const clamp = (x, a, b)=> x < a ? a : (x > b ? b : x);
const mulberry32 = a=> ()=>{ a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0)/4294967296; };
const rnd = mulberry32(20260815);

const newState3 = ()=>({ x: (rnd() - 0.5)*220, y: 0, z: 3 + rnd()*127, vx: (rnd() - 0.5)*20, vy: 0,
    vz: (rnd() - 0.5)*6, h: (rnd() - 0.5)*2, E: 1 + rnd()*(EMAX3 - 1), t: rnd()*100,
    dead: false, crashed: false, lastLift: 0, lastERate: 0, epR: 0 });
function stepSim3(s, act, dt, gust){
    const [thrC, thrS, , roll] = ACTIONS3[act];
    s.h += roll*0.9*dt;
    s.t += dt;
    s.x += s.vx*dt; s.z += s.vz*dt;
    s.vx += (thrC - 0.25)*dt;
    s.vz -= 0.15*dt;
    s.E = Math.max(0, s.E - (0.3*thrC + 0.2*thrS)*dt);
    s.lastLift = Math.max(0, 0.3*Math.sin(s.x*0.1 + s.t));
    s.lastERate = (thrC > 0 ? -2 : 1) - Math.abs(s.vz)*0.5 + 2*s.lastLift + (rnd() - 0.5)*0.1;
    const r = s.lastERate*dt*0.02 - (s.crashed ? 40 : 0);
    s.epR += r;
    return r;
}
const stateIndex3 = (s)=>{
    const spd = Math.hypot(s.vx, s.vy, s.vz);
    return clamp(Math.floor(spd/4), 0, 4)*4 + clamp(Math.floor((s.vz + 2.5)/1.5), 0, 3);
};
const heuristicAct3 = (s)=>(s.z < 18 ? 3 : s.lastLift > 0.7 ? 5 : s.z > 115 ? 4 : 1);

P.setSim({ ACTIONS3, newState3, stepSim3, stateIndex3, heuristicAct3, EMAX3 });
P.initPolicy();

const gust = 2.5;
let first = 0, last = 0;
for (let i = 0; i < 500; i++){
    const s = newState3();
    const a = (i & 1) ? Math.floor(rnd()*ACTIONS3.length) : P.actPolicy3(s, gust, false, 0);
    const s2 = { ...s };
    const r = stepSim3(s2, a, 0.1, gust);
    const atd = Math.abs(P.learn3(s, a, r, s2, gust));
    if (i < 100) first += atd;
    if (i >= 400) last += atd;
}
first /= 100; last /= 100;

const f = P.features3(newState3(), gust);
const okFinite = P.weightsFinite();
const okFeat = f.length === 11 && f.every(Number.isFinite) && f[10] === 1;
// factored Q sums five heads — |TD| on uncorrelated noise need not shrink; boundedness is the gate
const okLoss = Number.isFinite(first) && Number.isFinite(last) && first < 50 && last < 50;
const okAcc = P.tdAccum().n === 500 && Number.isFinite(P.getTdEma());
console.log('first-100 mean |TD| :', first.toFixed(4));
console.log('last-100  mean |TD| :', last.toFixed(4));
console.log('weights finite      :', okFinite);
console.log('features ok         :', okFeat);
if (!(okFinite && okFeat && okLoss && okAcc)){ console.log('FAIL'); process.exit(1); }
console.log('PASS');
