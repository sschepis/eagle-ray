// KENODYNE drone — 3D flight dynamics + controller hooks. Pure math, no DOM.
// World (terrain, thermals, wind, lift) is imported from world3d.js.
import * as W3 from './world3d.js';

const { groundH3, windV3, lift3, sunFrac, DAY } = W3;
const RHO = 1.225, G = 9.81;
const clamp = (x, a, b)=> x<a?a:(x>b?b:x);

// ───────────── engine + airframe, L0 (ported verbatim from main.js) ─────────────
const ENG = {
    pw: 10,                                // crown shaft power budget, W
    ps: 8,                                 // stern drive budget, W
    Aexit: Math.PI*0.017**2*0.75,          // stern annulus, m²
    Aduct: Math.PI*0.0278**2,              // duct bore, m²
    etaD: 0.85,                            // drive chain
    etaG: 0.45,                            // generator chain
};
const AIR = {
    m: 0.060,                              // all-up mass, kg
    S: 0.080,                              // wing area, m²
    dragA: 0.012,                          // drag area, m²
    CL0: 0.5,                              // wing lift coefficient at cruise
};
const EMAX = 3600;                         // 1 Wh pack
function engineResp(thrC, thrS, baffle, vAir){
    // { T, Pbat, blow } — Pbat positive = consuming, negative = charging
    const Pc = ENG.pw*thrC, Ps = ENG.ps*thrS;
    const Pjet = Math.max(0.05, Pc + Ps);
    const Qdemand = 0.010*thrC + 0.008*thrS;                       // m³/s pump demand
    const Qexit = Math.min(Qdemand, Math.cbrt(ENG.Aexit*ENG.Aexit*Pjet/RHO));
    const vExit = Qexit/ENG.Aexit;
    const T = Math.max(0, RHO*Qexit*(vExit - Math.max(0, vAir)));  // momentum thrust
    const ramW = RHO*ENG.Aduct*Math.max(0.5, vAir)**3/2;           // ram power at the crown mouth
    const regen = (thrS < 0.01) ? ENG.etaG*ramW : 0;               // idle stern harvests the ram
    const Pbat = (thrC > 0 ? Pc/ENG.etaD : 0) + (thrS > 0 ? Ps/ENG.etaD : 0) - regen;
    const blow = (baffle === 'open') ? clamp(0.4*thrC, 0, 0.5) : 0; // intake blow → circulation lift
    return { T, Pbat, blow };
}

// ───────────── actions ─────────────
// Factored control space: the policy drives each control independently — crown throttle (→ crown
// RPM band), stern throttle (→ stern RPM / regen), the baffles, the bank, and the airspeed setpoint.
export const CONTROLS3 = {
    thrC:   [0, 0.25, 0.5, 0.75, 1.0],
    thrS:   [0, 0.3, 0.6, 1.0],
    baffle: ['open', 'closed'],
    roll:   [-1, 0, 1],
    spd:    [0, 1, 2, 3],
};
// Macro actions: the nine composite behaviours, kept as the heuristic's language and for the
// companion table — the net itself flies the factored controls above.
const ACTIONS3 = [
    [0.0, 0.0, 'open',   0, 1],   // 0 soar — glide, harvest ram
    [0.5, 0.0, 'open',   0, 1],   // 1 cruise
    [0.0, 0.0, 'open',   0, 1],   // 2 harvest gust (pointed into the wind by the heuristic)
    [1.0, 0.6, 'closed', 0, 2],   // 3 climb
    [0.0, 0.0, 'open',   0, 2],   // 4 dive-harvest — convert altitude through the ram
    [0.25, 0.0, 'open', -1, 0],   // 5 loiter — bank left into sensed lift, slow
    [0.25, 0.0, 'open',  1, 0],   // 6 loiter — bank right into sensed lift, slow
    [1.0, 0.6, 'closed', -1, 2],  // 7 climb, banking left — full thrust + roll
    [1.0, 0.6, 'closed',  1, 2],  // 8 climb, banking right — full thrust + roll
];
const NA3 = ACTIONS3.length;

// ───────────── simulator ─────────────
const ZMAX = 1000;                                      // service ceiling, m
const VTSET = [5, 8, 12, 15];                          // airspeed setpoints by spdIdx
function newState3(){
    return { x: 60, y: 60, z: 60, vx: 6, vy: 0, vz: 0, psi: 0, E: 0.8*EMAX, t: 90,
             dead: false, crashed: false, lastLift: 0, lastERate: 0, epR: 0, agl: 60, h: 0 };
}
function stepSimC3(s, ctrl, dt, gust){
    const { thrC, thrS, baffle, roll, spdIdx } = ctrl;
    const w3 = windV3(s.x, s.y, s.z, s.t, gust);
    const wUp = lift3(s.x, s.y, s.z, s.t, gust);
    const airx = s.vx - w3.u, airy = s.vy - w3.v, airz = s.vz - wUp;
    const vAir = Math.hypot(airx, airy, airz) + 1e-6;
    const eng = engineResp(thrC, thrS, baffle, vAir);
    s.psi += roll*0.9*dt;                              // the bank command turns the heading
    const D = 0.5*RHO*AIR.dragA*vAir*vAir*1.6;
    const CL = clamp(AIR.CL0 + 0.45*eng.blow, 0, 1.1);
    const L = 0.5*RHO*AIR.S*vAir*vAir*CL;
    const ux = airx/vAir, uy = airy/vAir, uz = airz/vAir;
    const h = Math.hypot(airx, airy) + 1e-6;           // lift: ⊥ air velocity, vertical plane
    const nx = -airz*airx/(h*vAir), ny = -airz*airy/(h*vAir), nz = h/vAir;
    const vT = VTSET[spdIdx];                          // airspeed setpoint trims the thrust
    const T = Math.max(0, eng.T + clamp(0.5*AIR.m*(vT - vAir), -0.4, 0.6));
    const ax = (T*Math.cos(s.psi) - D*ux + L*nx)/AIR.m;
    const ay = (T*Math.sin(s.psi) - D*uy + L*ny)/AIR.m;
    const az = (L*nz - D*uz)/AIR.m - G;
    const Eold = AIR.m*G*s.z + 0.5*AIR.m*(s.vx*s.vx + s.vy*s.vy + s.vz*s.vz);
    s.vx += ax*dt; s.vy += ay*dt; s.vz += az*dt;
    s.x += s.vx*dt; s.y += s.vy*dt; s.z += s.vz*dt;
    s.t += dt;
    s.E = clamp(s.E - eng.Pbat*dt, 0, EMAX);
    const Enew = AIR.m*G*s.z + 0.5*AIR.m*(s.vx*s.vx + s.vy*s.vy + s.vz*s.vz);
    s.lastERate = (Enew - Eold)/dt - eng.Pbat;         // total-energy rate (J/s) — the reward signal
    s.lastLift = wUp;
    const gh = groundH3(s.x, s.y);
    s.agl = s.z - gh; s.h = s.psi;                     // feature mirrors for the policy net
    if (s.z < gh + 0.5){ s.z = gh + 0.5; s.dead = true; s.crashed = true; s.lastERate -= 400; }
    if (s.z > ZMAX){ s.z = ZMAX; s.vz = Math.min(0, s.vz); }
    if (s.E <= 0){ s.dead = true; s.crashed = true; }
    let r = s.lastERate*dt*0.02;
    if (s.crashed) r -= 40;
    s.epR += r;
    return r;
}
function stepSim3(s, act, dt, gust){
    const [thrC, thrS, baffle, roll, spdIdx] = ACTIONS3[act];
    return stepSimC3(s, { thrC, thrS, baffle, roll, spdIdx }, dt, gust);
}

// ───────────── controller state (discretised) ─────────────
function stateIndex3(s, gust){
    const spd = Math.hypot(s.vx, s.vy, s.vz);
    const bSpd = clamp(Math.floor(spd/4), 0, 4);                  // airspeed, 0..4
    const bVz  = clamp(Math.floor((s.vz + 2.5)/1.5), 0, 3);       // climb rate, sink→climb
    const bAlt = clamp(Math.floor((s.z - groundH3(s.x, s.y))/250), 0, 4);  // AGL buckets 0..1000+ m
    const bE   = clamp(Math.floor((s.E/EMAX)*4), 0, 3);           // battery fraction
    const bLift = clamp(Math.floor(s.lastLift/0.7), 0, 3);        // sensed lift
    const w3 = windV3(s.x, s.y, s.z, s.t, gust);
    const bAlign = (w3.u*Math.cos(s.psi) + w3.v*Math.sin(s.psi)) >= 0 ? 1 : 0;
    return (((((bSpd*4 + bVz)*4 + bAlt)*4 + bE)*4 + bLift)*2) + bAlign;
}
const NSTATES3 = 5*4*5*4*4*2;

// ───────────── heuristic pilot — the starting priors ─────────────
function heuristicAct3(s, gust){    if (s.z - groundH3(s.x, s.y) < 18) return 3;                 // climb out — clear the terrain
    if (s.lastLift > 0.7){
        const lL = lift3(s.x + 8*Math.sin(s.psi), s.y - 8*Math.cos(s.psi), s.z, s.t, gust);
        const lR = lift3(s.x - 8*Math.sin(s.psi), s.y + 8*Math.cos(s.psi), s.z, s.t, gust);
        return lL > lR ? 5 : 6;                                  // bank toward the stronger lift
    }
    if (s.z > 950) return 4;                                     // spend altitude near the ceiling
    const w3 = windV3(s.x, s.y, s.z, s.t, gust);
    if (gust > 1.5 && Math.hypot(w3.u, w3.v) > 2.2 && s.E < 0.75*EMAX) return 2;  // harvest a gust
    if (s.E > 0.85*EMAX && s.z < 280) return 3;                  // rich + low: bank altitude (thrust)
    if (s.E < 0.25*EMAX && s.z > 150) return 4;                  // poor + high: dive-harvest
    return 1;                                                    // cruise
}
// the heuristic expressed in the factored control space — the seed for every control head
function heuristicC3(s, gust){
    const [thrC, thrS, baffle, roll, spdIdx] = ACTIONS3[heuristicAct3(s, gust)];
    return { thrC, thrS, baffle, roll, spdIdx };
}

// scalar probe aliases for the policy net's features (it probes with (x, z, t, gust))
const windAt3 = (x, z, t, gust)=>{ const w = windV3(x, 0, z, t, gust); return Math.hypot(w.u, w.v); };
const liftAt3 = (x, z, t, gust)=> lift3(x, 0, z, t, gust);

export { ENG, AIR, EMAX, engineResp, ACTIONS3, NA3, newState3, stepSim3, stepSimC3,
         stateIndex3, NSTATES3, heuristicAct3, heuristicC3, ZMAX, lift3, liftAt3, windAt3,
         sunFrac, DAY };
