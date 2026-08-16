// src/drone/policy.js — factored neural-net policy trained online against the flight3d simulator.
// The net drives each CONTROL independently: crown throttle (→ crown RPM band), stern throttle
// (→ stern RPM / regen), the baffles, the bank, and the airspeed setpoint. Ten normalised features
// in, 32 hidden, 18 factored Q-heads out. Trained with TD(0) on the summed factored Q; the
// heuristic seeds every head's bias and exploration. Persists to localStorage.
const NF = 11, NH = 32, NOUT = 18, GAMMA = 0.97, DEF_GUST = 2.5;
const LR0 = 0.01, LR_MIN = 0.004, LR_DECAY = 0.9999995;   // slow per-call decay — keeps learning for hours
const TDCLIP = 5;                                        // clip the TD error — crashes are loud, not explosive
const HEADS = [['thrC', 5], ['thrS', 4], ['baffle', 2], ['roll', 3], ['spd', 4]];
const DEF_CONTROLS = {
    thrC: [0, 0.25, 0.5, 0.75, 1.0], thrS: [0, 0.3, 0.6, 1.0],
    baffle: ['open', 'closed'], roll: [-1, 0, 1], spd: [0, 1, 2, 3],
};
const clamp = (x, a, b)=> x < a ? a : (x > b ? b : x);

// ── flight3d contract: ACTIONS3, CONTROLS3, newState3, stepSim3, stepSimC3, stateIndex3,
// heuristicAct3, heuristicC3. Imported dynamically; a local stub sim keeps everything alive
// while flight3d.js is absent.
function stubs(){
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
    const CONTROLS3 = {
        thrC: [0, 0.25, 0.5, 0.75, 1.0], thrS: [0, 0.3, 0.6, 1.0],
        baffle: ['open', 'closed'], roll: [-1, 0, 1], spd: [0, 1, 2, 3],
    };
    const EMAX3 = 3600;
    const newState3 = ()=>({ x: -60, y: 0, z: 60, vx: 6, vy: 0, vz: 0, h: 0, E: 0.8*EMAX3,
        t: 0, dead: false, crashed: false, lastLift: 0, lastERate: 0, epR: 0 });
    const stepSimC3 = (s, ctrl, dt, gust)=>{
        const thrC = ctrl.thrC ?? 0, thrS = ctrl.thrS ?? 0, roll = ctrl.roll ?? 0;
        s.h += roll*0.9*dt;
        s.x += s.vx*dt; s.y += s.vy*dt; s.z += s.vz*dt; s.t += dt;
        s.vx += (thrC - 0.25)*dt; s.vz -= 0.15*dt;
        s.E = clamp(s.E - (0.3*thrC + 0.2*thrS)*dt, 0, EMAX3);
        s.lastLift = Math.max(0, 0.3*Math.sin(s.x*0.1 + s.t));
        s.lastERate = (thrC > 0 ? -2 : 1) - Math.abs(s.vz)*0.5 + 2*s.lastLift;
        if (s.z < 1){ s.z = 1; s.dead = true; s.crashed = true; s.lastERate -= 400; }
        if (s.E <= 0){ s.dead = true; s.crashed = true; }
        const r = s.lastERate*dt*0.02 - (s.crashed ? 40 : 0);
        s.epR += r;
        return r;
    };
    const stepSim3 = (s, act, dt, gust)=>{
        const m = ACTIONS3[act] || ACTIONS3[0];
        return stepSimC3(s, { thrC: m[0], thrS: m[1], baffle: m[2], roll: m[3], spdIdx: m[4] }, dt, gust);
    };
    const stateIndex3 = (s)=>{
        const spd = Math.hypot(s.vx, s.vy, s.vz);
        return clamp(Math.floor(spd/4), 0, 4)*4 + clamp(Math.floor((s.vz + 2.5)/1.5), 0, 3);
    };
    const heuristicAct3 = (s)=>{
        if (s.z < 18) return 3;
        if (s.lastLift > 0.7) return 5;
        if (s.z > 115) return 4;
        if (s.vz < -0.3) return 1;
        return 1;
    };
    const heuristicC3 = (s, gust)=>{
        const m = ACTIONS3[heuristicAct3(s, gust)];
        return { thrC: m[0], thrS: m[1], baffle: m[2], roll: m[3], spdIdx: m[4] };
    };
    return { ACTIONS3, CONTROLS3, newState3, stepSim3, stepSimC3, stateIndex3, heuristicAct3, heuristicC3, EMAX3,
             sunFrac: ()=> 1, DAY: 360 };
}

let SIM = stubs();
let NA = SIM.ACTIONS3.length;
let W1 = null, b1 = null, W2 = null, b2 = null;
let lr = LR0;
let tdAcc = 0, tdN = 0, tdEma = null;
let QT = null, QTN = null, QTcap = 0;

(async ()=>{
    try{ setSim(await import('./flight3d.js')); }catch(e){ /* flight3d absent — stubs stay */ }
    if (!W1) initPolicy();
})();

function setSim(mod){
    if (!mod || !Array.isArray(mod.ACTIONS3) || !mod.ACTIONS3.length) return;
    const na = mod.ACTIONS3.length;
    SIM = mod;
    if (W1 && na !== NA) initPolicy();
    NA = na;
}
function getNA(){ return NA; }

// ── features: 10 normalised inputs (index 9 is the constant bias) ──
function windMag(s, gust){
    if (typeof SIM.windAt3 === 'function'){
        const w = SIM.windAt3(s.x ?? 0, s.z ?? 0, s.t ?? 0, gust);
        return Math.abs(typeof w === 'number' ? w : gust);
    }
    return Math.max(1.2, gust || 0);
}
function bankTend(s, gust){
    if (typeof SIM.liftAt3 === 'function'){
        const x = s.x ?? 0, z = s.z ?? 0, t = s.t ?? 0;
        const lL = SIM.liftAt3(x - 8, z, t, gust);
        const lR = SIM.liftAt3(x + 8, z, t, gust);
        return clamp((lL || 0) - (lR || 0), -1, 1);
    }
    return 0;
}
function features3(s, gust){
    gust = gust ?? DEF_GUST;
    const f = new Float32Array(NF);
    const emax = SIM.EMAX3 ?? 3600;
    const spd = Math.hypot(s.vx ?? 0, s.vy ?? 0, s.vz ?? 0);
    const agl = typeof s.agl === 'number' ? s.agl : (s.z ?? 0);
    f[0] = clamp(spd/15, 0, 1);                 // airspeed
    f[1] = clamp((s.vz ?? 0)/3, -1, 1);         // climb rate
    f[2] = clamp(agl/1000, 0, 1);               // AGL (ceiling 1000 m)
    f[3] = clamp((s.E ?? 0)/emax, 0, 1);        // battery fraction
    f[4] = clamp((s.lastLift ?? 0)/2, -1, 1);   // sensed lift
    f[5] = clamp(windMag(s, gust)/5, 0, 1);     // wind strength
    f[6] = (Math.cos(s.h ?? 0) + 1)/2;          // heading↔wind alignment
    f[7] = bankTend(s, gust);                   // which side carries the lift
    f[8] = (s.lastERate ?? 0) >= 0 ? 1 : 0;     // energy-rate sign
    f[9] = (typeof SIM.sunFrac === 'function') ? SIM.sunFrac(s.t ?? 0) : 1;  // time of day — night kills the lift
    f[10] = 1;                                  // bias
    return f;
}

// ── net: 10 → 32 relu → 18 factored Q-heads, manual forward + backprop, Float32 everywhere ──
const gauss = ()=>{
    const u = Math.random() || 1e-9, v = Math.random();
    return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v);
};
function forward(f, qOut, hOut){
    if (!W1) initPolicy();
    const q = qOut || new Float32Array(NOUT);
    const h = hOut || new Float32Array(NH);
    for (let j = 0; j < NH; j++){
        let a = b1[j];
        const o = j*NF;
        for (let i = 0; i < NF; i++) a += W1[o + i]*f[i];
        h[j] = a > 0 ? a : 0;
    }
    for (let k = 0; k < NOUT; k++){
        let v = b2[k];
        const o = k*NH;
        for (let j = 0; j < NH; j++) v += W2[o + j]*h[j];
        q[k] = v;
    }
    return q;
}
function headRange(name){
    let off = 0;
    for (const [nm, n] of HEADS){ if (nm === name) return [off, n]; off += n; }
    return [0, 1];
}
function ctrlIndices(ctrl){
    const C = SIM.CONTROLS3 || DEF_CONTROLS;
    const thrC = Math.max(0, C.thrC.indexOf(ctrl.thrC));
    const thrS = Math.max(0, C.thrS.indexOf(ctrl.thrS));
    const baff = Math.max(0, C.baffle.indexOf(ctrl.baffle));
    const roll = Math.max(0, C.roll.indexOf(ctrl.roll));
    const spd  = Math.max(0, C.spd.indexOf(ctrl.spdIdx));
    return [thrC, 5 + thrS, 9 + baff, 11 + roll, 14 + spd];
}
function fallbackHeur(s, gust){
    const m = SIM.ACTIONS3[SIM.heuristicAct3(s, gust)];
    return { thrC: m[0], thrS: m[1], baffle: m[2], roll: m[3], spdIdx: m[4] };
}
const heurC3 = (s, gust)=> (SIM.heuristicC3 || fallbackHeur)(s, gust);
function initPolicy(){
    W1 = new Float32Array(NF*NH);
    b1 = new Float32Array(NH);
    W2 = new Float32Array(NOUT*NH);
    b2 = new Float32Array(NOUT);
    for (let i = 0; i < NF*NH; i++) W1[i] = 0.15*gauss();
    for (let i = 0; i < NOUT*NH; i++) W2[i] = 0.08*gauss();
    // optimistic init biased toward the heuristic: every control head prefers the heuristic choice
    try {
        const s0 = SIM.newState3();
        const hc = heurC3(s0, DEF_GUST);
        const C = SIM.CONTROLS3 || DEF_CONTROLS;
        let off = 0;
        for (const [name, n] of HEADS){
            const vals = C[name];
            const v = name === 'spd' ? hc.spdIdx : hc[name];
            const idx = Math.max(0, vals.indexOf(v));
            b2[off + idx] += 0.5;
            off += n;
        }
    } catch(e){ b2[0] += 0.5; }
    QT = null; QTN = null; QTcap = 0;
    tdAcc = 0; tdN = 0; tdEma = null;
}

// ── factored action selection: each control head picks independently ──
function actC3(s, gust, explore, eps){
    gust = gust ?? DEF_GUST;
    const C = SIM.CONTROLS3 || DEF_CONTROLS;
    const heur = heurC3(s, gust);
    const q = forward(features3(s, gust));
    const pick = (name, heurVal)=>{
        const [off, n] = headRange(name);
        const vals = C[name];
        const heurIdx = Math.max(0, vals.indexOf(heurVal));
        if (explore && Math.random() < (eps ?? 0)) return Math.random() < 0.7 ? heurIdx : Math.floor(Math.random()*n);
        let best = 0;
        for (let k = 1; k < n; k++) if (q[off + k] > q[off + best]) best = k;
        return best;
    };
    return {
        thrC:   C.thrC[pick('thrC', heur.thrC)],
        thrS:   C.thrS[pick('thrS', heur.thrS)],
        baffle: C.baffle[pick('baffle', heur.baffle)],
        roll:   C.roll[pick('roll', heur.roll)],
        spdIdx: C.spd[pick('spd', heur.spdIdx)],
    };
}
// TD(0) on the factored Q: target uses the per-head greedy maxima (factored-Q lower bound)
function learnC3(s, ctrl, r, s2, gust){
    gust = gust ?? DEF_GUST;
    const f = features3(s, gust), f2 = features3(s2, gust);
    const h1 = new Float32Array(NH);
    const q = forward(f, null, h1);
    const q2 = forward(f2);
    const idx = ctrlIndices(ctrl);
    const NHEADS = HEADS.length;
    let qSum = 0;
    for (const j of idx) qSum += q[j];
    qSum /= NHEADS;                              // mean over heads — keeps the objective at single-Q scale
    let q2max = 0;
    for (const [name, n] of HEADS){
        const off = headRange(name)[0];
        let m = q2[off];
        for (let k = 1; k < n; k++) if (q2[off + k] > m) m = q2[off + k];
        q2max += m;
    }
    q2max /= NHEADS;                             // mean of the per-head maxima — a bounded bootstrap target
    const target = r + GAMMA*q2max;
    const td = target - qSum;
    const tdC = clamp(td, -TDCLIP, TDCLIP);       // clip — crashes are loud, not explosive
    const d2 = -2*tdC/NHEADS;                     // dMSE/dq_j with the 1/heads chain factor
    const wsum = new Float32Array(NH);
    for (const j of idx){
        const wo = j*NH;
        for (let k = 0; k < NH; k++){
            wsum[k] += d2*W2[wo + k];           // collect pre-update rows — backprop order
            W2[wo + k] -= lr*d2*h1[k];
        }
        b2[j] -= lr*d2;
    }
    for (let k = 0; k < NH; k++){
        if (h1[k] <= 0) continue;
        const o = k*NF;
        for (let i = 0; i < NF; i++) W1[o + i] -= lr*wsum[k]*f[i];
        b1[k] -= lr*wsum[k];
    }
    tdAcc += Math.abs(tdC); tdN++;
    tdEma = tdEma === null ? Math.abs(tdC) : 0.95*tdEma + 0.05*Math.abs(tdC);
    lr = Math.max(LR_MIN, lr*LR_DECAY);
    return tdC;
}

// ── macro wrappers: the 9 composite actions scored by their factored Q (companion table + compat) ──
function actPolicy3(s, gust, explore, eps){
    gust = gust ?? DEF_GUST;
    const heur = SIM.heuristicAct3(s, gust);
    if (explore && Math.random() < (eps ?? 0)) return Math.random() < 0.7 ? heur : Math.floor(Math.random()*NA);
    const q = forward(features3(s, gust));
    const macros = SIM.ACTIONS3;
    let best = heur, bestQ = -Infinity;
    for (let a = 0; a < macros.length; a++){
        const m = macros[a];
        const idx = ctrlIndices({ thrC: m[0], thrS: m[1], baffle: m[2], roll: m[3], spdIdx: m[4] });
        let qv = 0;
        for (const j of idx) qv += q[j];
        if (qv > bestQ){ bestQ = qv; best = a; }
    }
    return best;
}
function ensureTable(st){
    const need = (st + 1)*NA;
    if (need <= QTcap) return;
    const cap = Math.max(need, QTcap*2, 1024);
    const nq = new Float32Array(cap), nn = new Float32Array(cap);
    if (QT){ nq.set(QT); nn.set(QTN); }
    QT = nq; QTN = nn; QTcap = cap;
}
function updateTable(st, a, r, st2){
    ensureTable(Math.max(st, st2));
    let m = QT[st2*NA];
    for (let b = 1; b < NA; b++) if (QT[st2*NA + b] > m) m = QT[st2*NA + b];
    QT[st*NA + a] += lr*(r + GAMMA*m - QT[st*NA + a]);
    QTN[st*NA + a]++;
}
function learn3(s, a, r, s2, gust){
    gust = gust ?? DEF_GUST;
    if (typeof s === 'number' || typeof s2 === 'number'){ updateTable(s, a, r, s2); return 0; }
    const m = SIM.ACTIONS3[a];
    const ctrl = { thrC: m[0], thrS: m[1], baffle: m[2], roll: m[3], spdIdx: m[4] };
    updateTable(SIM.stateIndex3(s, gust), a, r, SIM.stateIndex3(s2, gust));
    return learnC3(s, ctrl, r, s2, gust);
}

// ── heuristic hooks + baseline ──
function heuristicSeed(s, gust){ return SIM.heuristicAct3(s, gust ?? DEF_GUST); }
function heurBaseline(gust, n){
    gust = gust ?? DEF_GUST;
    n = n ?? 10;
    let acc = 0;
    for (let e = 0; e < n; e++){
        const s = SIM.newState3();
        let R = 0, steps = 0;
        while (!s.dead && steps < 4000){
            SIM.stepSim3(s, SIM.heuristicAct3(s, gust), 0.1, gust);
            steps++; R += s.lastERate*0.1;
        }
        acc += R/(steps || 1);
    }
    return acc/n;
}

// ── stats / loss hooks ──
function tdAccum(){ return { acc: tdAcc, n: tdN }; }
function resetTd(){ tdAcc = 0; tdN = 0; }
function getTdEma(){ return tdEma ?? 0; }
function setTdEma(v){ tdEma = v; }
function policyStats(){ return { tdEma: getTdEma(), lr }; }
function setLr(v){ lr = clamp(v, LR_MIN, 1); }
function getLr(){ return lr; }
function decayLr(f){ lr = Math.max(LR_MIN, lr*f); }
function weightsFinite(){
    if (!W1 || !W2) return false;
    for (let i = 0; i < W1.length; i++) if (!Number.isFinite(W1[i])) return false;
    for (let i = 0; i < W2.length; i++) if (!Number.isFinite(W2[i])) return false;
    for (let i = 0; i < b1.length; i++) if (!Number.isFinite(b1[i])) return false;
    for (let i = 0; i < b2.length; i++) if (!Number.isFinite(b2[i])) return false;
    return true;
}

// ── persistence: the trained net survives reloads (localStorage, ~5 KB) ──
const POLICY_KEY = 'kenodyne-drone-policy.v1';
function savePolicy(extra){
    try {
        const rec = {
            W1: Array.from(W1), b1: Array.from(b1),
            W2: Array.from(W2), b2: Array.from(b2),
            lr, tdEma,
        };
        if (extra && typeof extra === 'object') Object.assign(rec, extra);
        localStorage.setItem(POLICY_KEY, JSON.stringify(rec));
        return true;
    } catch(e){ return false; }
}
function loadPolicy(){
    try {
        const raw = localStorage.getItem(POLICY_KEY);
        if (!raw) return null;
        const o = JSON.parse(raw);
        if (!o || !Array.isArray(o.W1) || o.W1.length !== NF*NH
            || !Array.isArray(o.W2) || o.W2.length !== NOUT*NH) return null;
        W1 = Float32Array.from(o.W1);
        b1 = Float32Array.from(o.b1);
        W2 = Float32Array.from(o.W2);
        b2 = Float32Array.from(o.b2);
        if (typeof o.lr === 'number') lr = clamp(o.lr, LR_MIN, 1);
        if (typeof o.tdEma === 'number') tdEma = o.tdEma;
        return o;
    } catch(e){ return null; }
}

export {
    features3, initPolicy, actPolicy3, actC3, learn3, learnC3,
    heuristicSeed, heurBaseline,
    tdAccum, resetTd, getTdEma, setTdEma, policyStats,
    setLr, getLr, decayLr,
    setSim, getNA, weightsFinite,
    savePolicy, loadPolicy,
    NF, NH, NOUT, GAMMA,
};
