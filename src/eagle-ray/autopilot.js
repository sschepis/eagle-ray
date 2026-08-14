// ─────────────────────────────────────────────────────────────────────────────
// EAGLE RAY ENERGY MODEL (D6.2) + AUTOPILOT + PORT MIXER (D6.4) — L0
//
// energy.js: impeller power from the L0 jet (½·ṁ·vEx²), servo/BEC housekeeping
// load, battery SoC integrated in the mission loop from the registry pack.
// autopilot.js: cascaded PID (altitude → pitch, heading → roll, speed → dp)
// with the PORT MIXER allocating the three demands onto the 8 flaps and the
// tail vane, including the low-speed hand-off where port authority (∝ q) fades
// and the vane takes the trim.
// ─────────────────────────────────────────────────────────────────────────────
import { battery } from '../core/registries.js';

// ───────────── D6.2 energy ─────────────
const HOUSEKEEPING_W = 4.0;                               // FC + RX + 12 servos quiescent + BEC losses
const SERVO_LOAD_W = 0.35;                                // per active servo

export function energyModel(S, packId, activeServos = 4){
    const pack = battery(packId || 'B3S850');
    const cells = (pack && pack.cells) || 3;
    const capAh = ((pack && pack.massG) ? (pack.massG*0.16/3.7) : 0.85);
    const impW = 0.5*S.thrust*S.vEx;                       // ½·ṁ·vEx²
    const servW = activeServos*SERVO_LOAD_W;
    const powerW = impW + servW + HOUSEKEEPING_W;
    const battV = cells*3.7;
    const ampA = powerW/battV;
    return {
        packId: packId || 'B3S850', cells, battV, capAh,
        impellerW: +impW.toFixed(1), servoW: +servW.toFixed(1), housekeepingW: HOUSEKEEPING_W,
        powerW: +powerW.toFixed(1), currentA: +ampA.toFixed(2),
        enduranceMin: +((capAh*0.8)/ampA*60).toFixed(1),
        regenW: S.thrust < 0 ? +(-0.15*impW).toFixed(1) : 0,
    };
}

// ───────────── D6.4 autopilot: PID + mixer ─────────────
export class PID {
    constructor(kp, ki, kd, outMin, outMax){
        this.kp = kp; this.ki = ki; this.kd = kd;
        this.outMin = outMin; this.outMax = outMax;
        this.int = 0; this.prev = null;
    }
    step(err, dt){
        this.int += err*dt;
        const d = this.prev === null ? 0 : (err - this.prev)/Math.max(dt, 1e-6);
        this.prev = err;
        const out = this.kp*err + this.ki*this.int + this.kd*d;
        return Math.max(this.outMin, Math.min(this.outMax, out));
    }
    reset(){ this.int = 0; this.prev = null; }
}

/**
 * The port mixer: demands {roll, pitch, lift} in [−1, 1] → per-surface port
 * states on P. Allocation follows the D5.4 patterns: tops for pitch-up/lift,
 * bottoms for pitch-down, starboard-tops + port-bottoms for roll, spoiler when
 * both lift-down and pitch-down demand braking. Stations open progressively
 * with the demand magnitude (the pattern matrix's own authority curve).
 */
export function portMixer(P, { roll, pitch, lift }){
    const N = Math.max(1, Math.round(P.n) || 2);
    const top = [], bot = [];
    const demand = Math.max(-1, Math.min(1, lift + pitch));
    const nOpen = Math.round(Math.abs(demand)*N);
    for (let i = 0; i < nOpen; i++){
        const k = demand > 0 ? i : N - 1 - i;             // inboard stations first
        top.push(100 + k); top.push(-100 + k);
    }
    const nOpenB = Math.round(Math.abs(lift - pitch)/2*N);
    for (let i = 0; i < nOpenB; i++){
        const k = i;
        bot.push(100 + k); bot.push(-100 + k);
    }
    // roll: starboard tops + port bottoms (the rollRight pattern)
    const nRoll = Math.round(Math.abs(roll)*N);
    for (let i = 0; i < nRoll; i++){
        const k = N - 1 - i;                              // outboard stations: roll arm
        if (roll > 0){ top.push(100 + k); bot.push(-100 + k); }
        else { bot.push(100 + k); top.push(-100 + k); }
    }
    P.portsTop = top;
    P.portsBot = bot;
    return { top, bot };
}

/**
 * The vane hand-off: port authority scales with dynamic pressure (the L0's dL
 * ∝ q), so below VHANDOFF the vane takes the pitch trim. Returns the vane
 * deflection for the given pitch demand and airspeed.
 */
export function vaneHandoff(vAir, pitchDemand){
    const VH = 12;                                        // m/s hand-off band
    const portFrac = Math.max(0, Math.min(1, (vAir*vAir)/(VH*VH)));
    return 30*Math.max(-1, Math.min(1, pitchDemand*(1 - portFrac) + 0.15*portFrac));
}
