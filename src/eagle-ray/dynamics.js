// ─────────────────────────────────────────────────────────────────────────────
// EAGLE RAY 6-DOF DYNAMICS (D6.1)
//
// 12-state rigid body: position (3) + attitude quaternion (4) + velocity (3) +
// angular velocity (3), integrated with fixed-step RK4. The force model is the
// L0 circulation solver (aero.js) — ports, tail vane and duct thrust — plus
// gravity and a seeded gust field, assembled in simForces(). Units: SI except
// where the craft model speaks mm (converted at the boundary). Body frame:
// x starboard, y up, z forward — the model frame, unrotated.
// ─────────────────────────────────────────────────────────────────────────────
import { P, WING, HULL, ENG } from './model.js';
import { solve } from './aero.js';

export const G0 = 9.81;

// ───────────── quaternion helpers (Hamilton convention: q = [w, x, y, z]) ─────────────
export function qMul(a, b){
    return [
        a[0]*b[0] - a[1]*b[1] - a[2]*b[2] - a[3]*b[3],
        a[0]*b[1] + a[1]*b[0] + a[2]*b[3] - a[3]*b[2],
        a[0]*b[2] - a[1]*b[3] + a[2]*b[0] + a[3]*b[1],
        a[0]*b[3] + a[1]*b[2] - a[2]*b[1] + a[3]*b[0],
    ];
}
export function qNorm(q){
    const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    return [q[0]/n, q[1]/n, q[2]/n, q[3]/n];
}
export function qRotate(q, v){
    // v in body frame → world frame
    const [w, x, y, z] = q;
    const qv = [0, v[0], v[1], v[2]];
    const r = qMul(qMul(q, qv), [w, -x, -y, -z]);
    return [r[1], r[2], r[3]];
}
export function qFromAxisAngle(axis, ang){
    const s = Math.sin(ang/2);
    return qNorm([Math.cos(ang/2), axis[0]*s, axis[1]*s, axis[2]*s]);
}

/** A fresh sim state: on the pad at the origin, level, at rest. */
export function mkSimState(){
    return {
        t: 0,
        pos: [0, 0, 0],          // m, world frame (y up)
        quat: [1, 0, 0, 0],
        vel: [0, 0, 0],          // m/s, world frame
        omega: [0, 0, 0],        // rad/s, body frame
    };
}

/** Mass properties from the current P (the same statements the L0 uses). */
export function massProps(){
    const m = P.massG*1e-3;
    const span = P.span*1e-3, chord = P.chord*1e-3, tailLen = P.tailLen*1e-3;
    return {
        m,
        Ixx: m*(span*span + chord*chord)/12,
        Iyy: m*(span*span + (chord + tailLen)*(chord + tailLen))/12,
        Izz: m*(Math.pow(chord*1.18, 2) + chord*chord)/12,
    };
}

/**
 * Forces and moments in the BODY frame from the L0 solve + gravity + gusts.
 * The autopilot/mixer writes P (ports, vane, dp, vAir) BEFORE calling this;
 * the returned record is what the integrator consumes.
 * @param {object} S the L0 solve() output
 * @param {object} st the sim state
 * @param {{gust?: [x,y,z]}} opts gust velocity in world frame, m/s
 */
export function simForces(S, st, opts = {}){
    const gust = opts.gust || [0, 0, 0];
    const vWorld = [st.vel[0] + gust[0], st.vel[1] + gust[1], st.vel[2] + gust[2]];
    const { m, Ixx, Iyy, Izz } = massProps();
    // body-frame forces
    const F = [0, 0, 0], M = [0, 0, 0];
    // lift from the ports (the L0 dL, acts along body +y at the wing)
    F[1] += S.dL;
    // duct thrust: along the engine axis (body z, aft of CG)
    F[2] += S.thrust;
    // tail vane: force at the tail CP
    const zArm = (S.zTailCP - S.zCG)*1e-3;
    F[1] += S.fTy; F[0] += S.fTx;
    M[0] += S.M;                                   // port roll moment (L0, N·m)
    M[1] += S.MpT;                                 // tail pitch moment
    M[2] += S.MyT;                                 // tail yaw moment
    M[0] += -S.fTy*zArm*0;                         // (folded into MpT by the L0)
    M[1] += S.Mp;                                  // port pitch moment
    M[0] += S.fTy*0;
    // gravity in the body frame: world (0, −mg, 0) rotated body←world
    const qInv = [S && st.quat ? st.quat[0] : 1, -(st.quat[1] || 0), -(st.quat[2] || 0), -(st.quat[3] || 0)];
    const gBody = qRotate(qNorm(qInv), [0, -m*G0, 0]);
    F[0] += gBody[0]; F[1] += gBody[1]; F[2] += gBody[2];
    // drag: the craft's own drag area — L0: q·S·(CD0 + CL²/(π·AR·e))
    const qDyn = S.q;
    const Sref = S.st.reduce((a, s2) => a + s2.area, 0);
    const CL = qDyn > 1e-6 ? (S.dL + m*G0*Math.abs(gBody[1])/G0*0)/(qDyn*Sref) : 0;
    const AR = Math.pow(P.span*1e-3, 2)/Math.max(1e-6, Sref);
    const CD = 0.045 + CL*CL/(Math.PI*AR*0.85);
    const drag = qDyn*Sref*CD;
    F[2] -= drag;
    return { F, M, Ixx, Iyy, Izz, m, qDyn, drag };
}

/** One RK4 step of the 12-state system. */
export function stepDynamics(st, F, M, I, dt){
    const qdot = (q, w) => qMul(q, [0, w[0]/2, w[1]/2, w[2]/2]);
    const deriv = (s, F0, M0) => {
        const a = [F0[0]/I.m, F0[1]/I.m, F0[2]/I.m];
        const vBody = qRotate([s.quat[0], -s.quat[1], -s.quat[2], -s.quat[3]], s.vel);
        const alpha = [
            (M0[0] - (I.Izz - I.Iyy)*s.omega[1]*s.omega[2])/I.Ixx,
            (M0[1] - (I.Ixx - I.Izz)*s.omega[2]*s.omega[0])/I.Iyy,
            (M0[2] - (I.Iyy - I.Ixx)*s.omega[0]*s.omega[1])/I.Izz,
        ];
        return { vel: a, omega: alpha, pos: s.vel,
                 quat: qdot(s.quat, s.omega) };
    };
    const k1 = deriv(st, F, M);
    const s2 = { ...st, pos: st.pos.map((p, i) => p + dt/2*k1.pos[i]),
                 vel: st.vel.map((v, i) => v + dt/2*k1.vel[i]),
                 omega: st.omega.map((w, i) => w + dt/2*k1.omega[i]),
                 quat: qNorm(st.quat.map((q, i) => q + dt/2*k1.quat[i])) };
    const k2 = deriv(s2, F, M);
    const s3 = { ...st, pos: st.pos.map((p, i) => p + dt/2*k2.pos[i]),
                 vel: st.vel.map((v, i) => v + dt/2*k2.vel[i]),
                 omega: st.omega.map((w, i) => w + dt/2*k2.omega[i]),
                 quat: qNorm(st.quat.map((q, i) => q + dt/2*k2.quat[i])) };
    const k3 = deriv(s3, F, M);
    const s4 = { ...st, pos: st.pos.map((p, i) => p + dt*k3.pos[i]),
                 vel: st.vel.map((v, i) => v + dt*k3.vel[i]),
                 omega: st.omega.map((w, i) => w + dt*k3.omega[i]),
                 quat: qNorm(st.quat.map((q, i) => q + dt*k3.quat[i])) };
    const k4 = deriv(s4, F, M);
    return {
        t: st.t + dt,
        pos: st.pos.map((p, i) => p + dt/6*(k1.pos[i] + 2*k2.pos[i] + 2*k3.pos[i] + k4.pos[i])),
        vel: st.vel.map((v, i) => v + dt/6*(k1.vel[i] + 2*k2.vel[i] + 2*k3.vel[i] + k4.vel[i])),
        omega: st.omega.map((w, i) => w + dt/6*(k1.omega[i] + 2*k2.omega[i] + 2*k3.omega[i] + k4.omega[i])),
        quat: qNorm(st.quat.map((q, i) => q + dt/6*(k1.quat[i] + 2*k2.quat[i] + 2*k3.quat[i] + k4.quat[i]))),
    };
}

/** Airspeed magnitude for the aero model, from the sim state. */
export function airspeedOf(st){
    return Math.hypot(st.vel[0], st.vel[1], st.vel[2]);
}
