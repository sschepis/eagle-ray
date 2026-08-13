// extracted from kenodyne2.html
import { clamp } from '../lib/math.js';
import { P, RHO } from './params.js';
import { computeLayout } from './layout.js';
import { lastLayout } from './state.js';

// ═════ BENCH SIM ═════
// The steady-state tunnel model above answers "what happens AT this airspeed". This integrates
// forward instead: you set a throttle, the thrust that produces accelerates the craft, and the
// airspeed climbs smoothly to wherever thrust and drag balance — which is the same headwind the
// ram model already consumes, so the craft's own motion feeds it rather than needing a second
// physics path.
//
// It runs on a CLONE of P with only impRpm and vFwd overridden, and never writes to P or
// localStorage. That is safe for exactly these two fields: computeLayout's parameter shadows the
// module-level P, so a clone drives everything inside it — but rBody() closes over the MODULE P,
// so any sim field that touched body geometry would silently read default-body radii. Keeping the
// sim to two scalars is what makes the clone honest.
const SIM = {
    // vertical flight: alt above the floor, vz positive UP
    alt: 0, vz: 0, landed: true,
    gust: 0,         // the AIR's own vertical velocity, + up
    noseUp: true,    // the craft weathercocks: the nose leads whichever way it travels
    vRel: 0,         // signed closing speed (kept for the traces); the INTAKE always sees |vRel|
    qCrown: 0, qStern: 0, qRam: 0, qSlot: 0, balance: 1, unload: 1,
    v: 0,            // |vRel| — what the ram model is fed
    rpm: 0, shaftW: 0, elecW: 0, genW: 0, netW: 0, joules: 0, capJ: 0,
    vEq: 0, vMax: 0, tw: 0, thrustG: 0, dragG: 0,
    t: 0, acc: 0, nextSolve: 0, L: null,
    hist: [],        // { t, alt, vz, gust, elecW, netW }
    peak: { alt: 0, vz: 0, elecW: 0, netW: -1e9, genW: 0, capW: 0, sink: 0 },
};
const SIM_WINDOW = 30;                                  // seconds of chart history
// KV×V is the MOTOR's electrical ceiling. It is not the machine's useful ceiling, and mapping the
// throttle onto it made the control run BACKWARDS over most of its travel: past the rpm where the
// crown's shaft demand reaches the power budget, computeLayout correctly derates the flow
// (Qop *= sqrt(powerW/demand)), so more rpm bought strictly LESS thrust — 127 g at 18k rpm falling
// to 57 g at 60k — while the draw sat pinned at a flat 242 W across half the slider. Worse, it
// would have inverted the gravity test: throttling UP past the knee makes the craft DESCEND, which
// reads as a physics bug rather than as the power clamp it actually is.
//
// So the throttle spans 0 → the KNEE: the highest rpm the power budget can actually deliver. Full
// travel is then monotonic in thrust, and the panel names whichever limit is binding.
function simRpmCeilRaw(){ return clamp(P.kv*P.battV*0.8, 3000, 60000); }
function simRpmKnee(){
    const ceil = simRpmCeilRaw();
    // L.powerLimited is the authoritative flag (the crown clamp sets it) — bisect on that rather
    // than re-deriving the condition here, so the two can never drift apart.
    const limited = rpm => { const L = simLayout(rpm, 0); return !!(L && L.powerLimited); };
    if (!limited(ceil)) return ceil;                       // budget never binds: KV is the real limit
    let lo = 200, hi = ceil;
    if (limited(lo)) return lo;                            // even idle is over budget
    for (let i = 0; i < 20; i++){ const m = (lo + hi)/2; if (limited(m)) hi = m; else lo = m; }
    return Math.max(200, Math.round(lo/50)*50);
}
function simRpmCeil(){ return SIM.rpmMax || simRpmCeilRaw(); }
function simRpm(){ return Math.round(simRpmCeil()*clamp(P.simThrottle, 0, 100)/100); }
// One layout per (rpm, v) sample, memoised on a coarse grid: the integrator runs at frame rate but
// the physics only needs re-solving when the operating point actually moves.
const SIM_CACHE = new Map();
let SIM_SIG = '';
// The cache keys (rpm, airspeed) only — but computeLayout reads the WHOLE device, so every other
// field it depends on (power budget, duct, throat, rotor, wall...) has to invalidate it or the sim
// silently integrates against the previous device. Proof it matters: with only a clear-on-rebuild,
// dropping the power budget 150 → 40 W left the throttle knee frozen at 20,700 rpm. Clearing on
// rebuild is not sufficient because the sim's own control handlers call simResolveTargets directly,
// with no rebuild in between. So the check lives at the single choke point every sim layout passes
// through, and costs one pass over P's scalars.
function simSyncCache(){
    let s = '';
    for (const k in P){
        if (k === 'impRpm' || k === 'vFwd') continue;          // the clone overrides these two
        if (k.charCodeAt(0) === 115 && k.slice(0, 3) === 'sim') continue;   // sim-only, not layout inputs
        s += P[k] + '|';
    }
    if (s !== SIM_SIG){ SIM_SIG = s; SIM_CACHE.clear(); }
}
function simLayout(rpm, v){
    simSyncCache();
    const key = Math.round(rpm/50) + '|' + Math.round(v*10);
    let L = SIM_CACHE.get(key);
    if (L) return L;
    if (SIM_CACHE.size > 1500) SIM_CACHE.clear();
    try { L = computeLayout(Object.assign({}, P, { impRpm: Math.max(1, rpm), vFwd: Math.max(0, v) })); }
    catch (e) { return null; }
    SIM_CACHE.set(key, L);
    return L;
}
function simMassG(){ return (lastLayout && lastLayout.massG) || 60; }
function simFrontalA(){ return Math.PI*Math.pow(P.rMax*1e-3, 2); }        // m²
function simDragG(v){ return 0.5*RHO*clamp(P.simCd, 0.05, 2.5)*simFrontalA()*v*v/9.81e-3; }
// Thrust in grams-force at this operating point. Below ~0.2 m/s the ram overlay is not defined,
// so the static exhaust reaction is the honest number; above it the model's own net thrust
// (mdot*(vExit - V)) already has the ram term inside it and must not be double-counted.
// The beat's thrust and pumping cost at an operating point, in ONE place. It lived only in the
// integrator, so all three steady-state solvers scored candidates against a machine with the beat
// switched OFF: at coupling 0.95 the panel showed T/W 1.286 while "level flight" came from a 46%
// smaller thrust, and "pays off above" under-counted the draw by 22%. It reads the two controls from
// P rather than taking them as arguments, because the last time this physics took a 4th parameter
// one of its two call sites silently dropped it.
//
// Rectified extra mass flow leaves through the SAME nozzle as everything else, so it earns thrust at
// the crown's own specific thrust — losses and all. The stream subsidises the PUMPING (entrainment on
// the suction half-cycle), which is why the beat's efficiency improves with airspeed and why it is a
// loss in still air.
function simBeat(L, v){
    const drive = clamp(P.simSternDrive, -0.9, 1.5);
    const B = simBalance(L, drive, true, P.simBeatK);
    const qOp = (L && L.Qop) || 0;
    const gain = 1 + 0.6*clamp(v/Math.max(1, (L && L.vThroat) || 0), 0, 3);
    if (!B.live || qOp <= 1e-9 || !(B.rectQ > 0))
        return { thrustG: 0, costW: 0, streamW: 0, gain, rectQ: 0, B };
    const rawW = B.rectQ*((L && L.dpOp) || 0)/0.5;   // same 0.5 overall efficiency the crown pays
    return { thrustG: ((L && L.propTEffG) || 0)*(B.rectQ/qOp),
             costW: rawW/gain, streamW: rawW - rawW/gain, gain, rectQ: B.rectQ, B };
}
// Total axial thrust at an operating point: the propulsor plus the rectified beat. Every solver goes
// through here, so none of them can be looking at a different machine than the integrator.
function simThrustG(L, v){
    if (!L) return 0;
    const base = (v > 0.2 && typeof L.netThrustG === 'number') ? L.netThrustG : (L.propTEffG || 0);
    return base + simBeat(L, v).thrustG;
}
// Equilibrium airspeed: where thrust equals drag. Bisection, because thrust is not monotonic in v
// (ram helps, then exit velocity runs out) and a Newton step can walk off the far side.
function simSolveEq(rpm){
    const f = v => { const L = simLayout(rpm, v); return simThrustG(L, v) - simDragG(v); };
    if (f(0) <= 0) return 0;
    let lo = 0, hi = 2;
    while (hi < 220 && f(hi) > 0) hi *= 1.7;
    if (hi >= 220) return Infinity;
    for (let i = 0; i < 22; i++){ const m = (lo + hi)/2; if (f(m) > 0) lo = m; else hi = m; }   // 0.1 m/s cache grid — more steps buy nothing
    return (lo + hi)/2;
}
// Speed ceiling: where the exhaust stops outrunning the airstream and net thrust hits zero.
function simSolveVmax(rpm){
    const f = v => { const L = simLayout(rpm, v); return simThrustG(L, v); };
    let lo = 0.5, hi = 2;
    while (hi < 220 && f(hi) > 0) hi *= 1.7;
    if (hi >= 220) return Infinity;
    for (let i = 0; i < 30; i++){ const m = (lo + hi)/2; if (f(m) > 0) lo = m; else hi = m; }
    return (lo + hi)/2;
}
// The crossover: the airspeed at which the stern stage's extraction covers the crown's electrical
// draw. Below it the machine costs more than it makes, which is expected and intended — there is no
// gradient to work with in still air. Above it the two reservoirs are far enough apart to pay.
// Bisected on the same layouts the integrator uses, so it moves with throttle and stern load.
function simSolveBreakeven(rpm){
    const drive = clamp(P.simSternDrive, -0.9, 1.5);
    const net = v => {
        const L = simLayout(rpm, v);
        if (!L) return -1;
        const bt = simBeat(L, v);
        const gen = Math.max(L.sternGenW || 0, (L.kGen || 0)*v*v*v)*clamp(1 - drive, 0, 2);
        return gen - ((L.impPowerW || 0)*bt.B.unload + bt.costW)/clamp(P.simEta, 0.15, 0.98);
    };
    if (net(0.5) >= 0) return 0;
    let lo = 0.5, hi = 4;
    while (hi < 400 && net(hi) < 0) hi *= 1.6;
    if (hi >= 400) return Infinity;
    for (let i = 0; i < 24; i++){ const m = (lo + hi)/2; if (net(m) < 0) lo = m; else hi = m; }
    return (lo + hi)/2;
}
function simResolveTargets(){
    // Order matters: the knee defines what 100% throttle MEANS, so it is solved before the rpm
    // every other target is derived from.
    SIM.rpmMax = simRpmKnee();
    const raw = simRpmCeilRaw();
    SIM.rpmRaw = raw;
    SIM.limitBy = SIM.rpmMax < raw - 1 ? 'power budget' : 'motor KV×V';
    const rpm = simRpm();
    SIM.rpm = rpm;
    SIM.limited = !!(simLayout(rpm, 0) || {}).powerLimited;
    {   // needed even when stopped, so the gate has a reference the moment anything spins up
        const Ld0 = simLayout(P.impRpm, 0);
        SIM.qDesign = (Ld0 && Ld0.Qop) || 0;
    }
    if (rpm < 1 || !P.simOn){ SIM.vEq = 0; SIM.vMax = 0; SIM.vBreak = 0; return; }
    SIM.vEq = simSolveEq(rpm);
    SIM.vMax = simSolveVmax(rpm);
    SIM.vBreak = simSolveBreakeven(rpm);
    // Reference flow for the balance gate: what the crown moves at the rpm it was DIMENSIONED for.
    const Ld = simLayout(P.impRpm, 0);
    SIM.qDesign = (Ld && Ld.Qop) || 0;
}
function simReset(){
    SIM.v = 0; SIM.vz = 0; SIM.alt = 0; SIM.gust = 0; SIM.vRel = 0; SIM.landed = true;
    SIM.joules = 0; SIM.capJ = 0; SIM.t = 0; SIM.hist.length = 0;
    SIM.thrustG = SIM.dragG = SIM.shaftW = SIM.elecW = SIM.genW = SIM.capW = SIM.netW = 0;
    SIM.peak = { alt: 0, vz: 0, elecW: 0, netW: -1e9, genW: 0, capW: 0, sink: 0 };
    SIM_CACHE.clear();
    simResolveTargets(); simRender();
}
// Standard normal by Box-Muller. A uniform would give the gust the wrong tails: real air spends
// most of its time near the mean with occasional strong excursions, which is the whole point of
// testing capture against gusts rather than against a sine wave.
function simGauss(){
    let u = 0, v2 = 0;
    while (u === 0) u = Math.random();
    while (v2 === 0) v2 = Math.random();
    return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v2);
}
// The two-rotor flow balance and the crown unload it produces, in ONE place. It was written twice —
// here and inline inside simSolveBreakeven — which is the third duplicated physics formula this
// session, so both callers now share this and a fix lands in both.
//
// The gate matters as much as the arithmetic. A 1e-9 epsilon is not a floor: at zero throttle Qop is
// still 2.2e-6 m³/s, so the ratio ran to 1965× and pinned the unload to its 0.45 clamp — and unload
// multiplies the reported shaft power, so that nonsense reached the electrical draw and the joule
// ledger. The floor is a fraction of the DESIGN flow, and nothing is asserted about a stopped machine.
function simBalance(L, drive, running, beatK){
    const qCrown = (L && L.Qop) || 0;
    const qMatch = ((L && L.aBore) || 0)*(((L && L.sternPitch) || 0)*1e-3)*(((L && L.sternRpmUsed) || 0)/60)*0.85;
    const qStern = qMatch*(1 + drive);
    const floor = 0.02*(SIM.qDesign || 0);
    if (!running || !(floor > 0) || qCrown <= floor)
        return { live: false, qCrown, qStern, qMatch, balance: 1, qSlot: 0, slotIn: false, unload: 1,
                 qSlotMean: 0, rectQ: 0 };
    const balance = qStern/qCrown;
    const raw = 1 - 0.35*(balance - 1), unload = clamp(raw, 0.45, 1.35);
    // ── THE THIRD FREQUENCY ──
    // Both rotors pulse the inter-rotor volume at their own blade-pass rate, and the two rates beat
    // against each other at their difference. That beat is set by SHAFT SPEEDS, so it lives in the
    // craft's own frame — not the ground's and not the air's — and it is present in hover.
    //
    // A beat alone cannot make net force; an internal oscillation with no reservoir would be a
    // reactionless drive. What makes it directional is that the side slot is not symmetric: it
    // ADMITS on the suction half-cycle and BACK-PRESSURES SHUT on the pressure half-cycle. That is a
    // check valve, so the oscillation rectifies — more air enters over a cycle than leaves — and the
    // rectified mass flow exits the exhaust, always the same way. The reservoir is the outside air,
    // and the pumping is paid for in shaft work below, so nothing is free.
    //
    // Computed in CLOSED FORM, not sampled: the beat is hundreds of Hz against a 60 Hz integrator,
    // so stepping it would alias. The mean of a clipped sinusoid A·sin+B over one cycle is
    // (2A·cosφ + B(π−2φ))/2π with φ = asin(−B/A) — and the whole point is that this is NOT the
    // same as the flow at the mean balance, which is exactly what rectification means.
    const m = clamp(beatK || 0, 0, 0.95);
    const A = balance*m, B = balance - 1;
    const steady = Math.max(0, B);
    let meanExcess = steady;
    if (A > 1e-9){
        if (B >= A) meanExcess = B;
        else if (B <= -A) meanExcess = 0;
        else {
            const phi = Math.asin(clamp(-B/A, -1, 1));
            meanExcess = (2*A*Math.cos(phi) + B*(Math.PI - 2*phi))/(2*Math.PI);
        }
    }
    return { live: true, qCrown, qStern, qMatch, balance, qSlot: qStern - qCrown,
             slotIn: qStern > qCrown, unload, clamped: raw !== unload,
             qSlotMean: qCrown*meanExcess,
             rectQ: qCrown*(meanExcess - steady) };      // the flow the beat adds, and only that
}
function simStep(dt){
    const rpm = simRpm();
    if (rpm !== SIM.rpm) SIM.rpm = rpm;
    // Re-solve on the WALL clock, not SIM.t: SIM.t only advances while the craft is being
    // simulated, so a knee invalidated by a geometry change made with the power off would stay
    // stale indefinitely — which is how the panel once advertised a ceiling 2,000 rpm too high.
    const wall = performance.now();
    if (wall - (SIM.solveClock || 0) > 500){ SIM.solveClock = wall; simResolveTargets(); }
    SIM.t += dt;

    // ── GUST ── Ornstein-Uhlenbeck, so the wind WANDERS smoothly instead of jittering: it decays
    // toward zero over simGustT seconds while being kicked by noise scaled to hold a standard
    // deviation of simGust. That is a real wind field's character, and it is what lets the craft
    // settle at a speed and then be disturbed off it.
    const tau = Math.max(0.2, P.simGustT), amp = Math.max(0, P.simGust);
    if (amp > 0){
        const rho = Math.exp(-dt/tau);
        SIM.gust = SIM.gust*rho + amp*Math.sqrt(1 - rho*rho)*simGauss();
    } else SIM.gust -= SIM.gust*Math.min(1, dt/0.4);

    const massG = simMassG();
    // ── THE SIGN THAT DECIDES EVERYTHING ── vz is the craft (+up), gust is the AIR (+up). Air
    // enters the NOSE only when the craft outruns the air upward; otherwise it enters the EXHAUST
    // BORE — falling, or being overtaken by an updraft. Nose-first is the ram reservoir the tunnel
    // model already handles. Tail-first is gravity and gust energy arriving through the stern
    // screw, which is the second reservoir this whole machine is built around.
    // In the jig the airflow is COMMANDED rather than integrated; gusts still swing it.
    const tunnel = !!P.simTunnel;
    const vTun = isFinite(SIM.vEq) ? SIM.vEq : 0;
    const vRel = tunnel ? (vTun - SIM.gust) : (SIM.vz - SIM.gust);
    SIM.vRel = vRel;
    SIM.vTun = vTun;
    // THE CRAFT WEATHERCOCKS. It faces its direction of travel, so when it stops climbing and falls
    // back it turns over and goes down NOSE-FIRST. Air therefore enters the front intake in BOTH
    // directions and never enters the exhaust — the earlier "tail-first" case was geometric
    // nonsense, describing a craft that falls backwards. What reverses on the way down is not the
    // air path but the ATTITUDE, and with it the direction the thrust points.
    const vAir = Math.abs(vRel);
    SIM.vAir = vAir;
    SIM.v = vAir;
    if (Math.abs(SIM.vz) > 0.3) SIM.noseUp = SIM.vz > 0;      // hysteresis: a body does not flip on noise
    SIM.v = Math.abs(vRel);

    // Ram recovery is always available now, because the intake always faces the stream.
    const L = simLayout(rpm, vAir);
    SIM.L = L;
    const dragG = simDragG(vAir);

    // ── THE TWO INTAKE PATHS ── air reaches the crown through the FRONT intake and through the
    // annular SIDE SLOT under it, in parallel. Which one flows, and how hard, is set by the balance
    // between what the crown pushes into the duct and what the stern screw can pass out of it.
    //
    //   stern passes MORE than the crown pumps → the core behind the crown is evacuated → both the
    //     front intake and the side slot draw in, and the depression UNLOADS the crown: it spins
    //     into thinner air, so the same rpm costs less shaft power.
    //   crown pumps MORE than the stern passes → back pressure → slot inflow falls toward zero and
    //     can reverse, and the crown works against its own exhaust.
    //
    // This is the two-reservoir coupling the whole machine is built on, so it belongs in the loop
    // rather than as a static note. The gains below are first-order and deliberately gentle.
    const aFeedM2 = Math.max(0, (L && (L.aFeed || L.aScoop)) || 0)*1e-6;
    SIM.qRam = aFeedM2*vAir;                                   // what the free stream offers the nose
    SIM.sternDrive = clamp(P.simSternDrive, -0.9, 1.5);
    // Gated on the machine RUNNING: with both rotors stopped there is no balance to report, and the
    // drop test runs with the power off for its whole descent.
    const B = simBalance(L, SIM.sternDrive, P.simOn && rpm > 0, P.simBeatK);
    SIM.flowLive = B.live;
    SIM.qCrown = B.qCrown; SIM.qStern = B.qStern; SIM.qSternMatch = B.qMatch;
    SIM.balance = B.balance; SIM.qSlot = B.qSlot; SIM.slotIn = B.slotIn; SIM.unload = B.unload;
    SIM.flowClamped = !!B.clamped;
    // The third frequency, reported in the craft's own frame because that is where it exists.
    SIM.fNose = (L && L.fNose) || 0;
    SIM.fStern = (L && L.fStern) || 0;
    SIM.fBeat = (L && L.fBeat) || 0;
    // Rectified extra mass flow leaves through the exhaust, so its reaction is along the nose axis —
    // the same direction every cycle, which is what turns a symmetric oscillation into a net force.
    const BT = simBeat(L, vAir);
    SIM.rectQ = BT.rectQ;
    SIM.beatThrustG = BT.thrustG;
    SIM.beatCostW = BT.costW;
    SIM.beatStreamW = BT.streamW;
    SIM.beatGain = BT.gain;
    SIM.ramAssisted = B.live && SIM.qRam >= SIM.qCrown;
    const thrustG = P.simOn ? simThrustG(L, vAir) : 0;
    SIM.thrustG = thrustG; SIM.dragG = dragG;

    // The depression the stern stage opens behind the crown is what makes the crown cheaper to
    // turn — the "easier to rotate" effect, priced straight onto the shaft power.
    SIM.shaftW = P.simOn ? ((L && L.impPowerW) || 0)*SIM.unload + SIM.beatCostW : 0;
    SIM.elecW = SIM.shaftW/clamp(P.simEta, 0.15, 0.98);
    // The stern stage always works the through-flow, since the air always arrives at the nose. It
    // extracts through the bore coefficient computeLayout derives once for exactly this.
    SIM.capW = (L ? (L.kGen || 0)*Math.pow(vAir, 3) : 0);
    // Braking the screw takes MORE out of the stream; driving it spends energy instead of making it.
    SIM.genW = Math.max((L && L.sternGenW) || 0, SIM.capW)*clamp(1 - SIM.sternDrive, 0, 2);

    // Drag opposes the RELATIVE flow, so it pushes down while climbing and up while sinking — which
    // is what gives a falling craft a terminal velocity instead of unbounded acceleration. The
    // EXTRACTION drag is added to it: F = P/v is not an approximation here, it is the definition of
    // where those watts come from, and it is what makes the descent settle at a speed the capture
    // itself sets rather than at one the capture ignores.
    SIM.extractG = SIM.genW > 0 ? (SIM.genW/Math.max(0.25, vAir))/9.81e-3 : 0;
    const resistG = dragG + SIM.extractG;
    // Drag and extraction oppose MOTION; thrust acts along the NOSE. Those are the same direction
    // while climbing and opposite while falling nose-down, which is the honest consequence of a
    // craft that faces its direction of travel: powering up during a descent drives it downward
    // rather than arresting it.
    const dirMove = SIM.vz > 0.01 ? 1 : SIM.vz < -0.01 ? -1 : 0;
    const thrustUp = thrustG*(SIM.noseUp ? 1 : -1);
    SIM.thrustUp = thrustUp;
    SIM.acc = 9.81*(thrustUp - dirMove*resistG - massG)/Math.max(1, massG);
    if (tunnel){
        // Held: no vertical freedom, so nothing to integrate. The forces are still computed and
        // reported — that is the point of a tunnel — they just do not move the craft.
        SIM.vz = 0; SIM.acc = 0; SIM.alt = 0; SIM.landed = false;
    } else {
        SIM.vz += SIM.acc*dt;
        SIM.alt += SIM.vz*dt;
        // Ground floor. Sitting on it with T < W simply stays there; nothing bounces.
        if (SIM.alt <= 0){
            SIM.alt = 0;
            if (SIM.vz < 0) SIM.vz = 0;
            SIM.landed = true;
        } else SIM.landed = false;
    }

    SIM.netW = SIM.genW - SIM.elecW;
    SIM.joules += SIM.netW*dt;
    SIM.capJ += SIM.capW*dt;                       // energy taken from gravity and gusts alone
    SIM.tw = thrustG/Math.max(1, massG);
    if (SIM.alt > SIM.peak.alt) SIM.peak.alt = SIM.alt;
    if (SIM.vz > SIM.peak.vz) SIM.peak.vz = SIM.vz;
    if (-SIM.vz > SIM.peak.sink) SIM.peak.sink = -SIM.vz;
    if (SIM.elecW > SIM.peak.elecW) SIM.peak.elecW = SIM.elecW;
    if (SIM.netW > SIM.peak.netW) SIM.peak.netW = SIM.netW;
    if (SIM.genW > SIM.peak.genW) SIM.peak.genW = SIM.genW;
    if (SIM.capW > SIM.peak.capW) SIM.peak.capW = SIM.capW;
    SIM.hist.push({ t: SIM.t, alt: SIM.alt, vz: SIM.vz, gust: SIM.gust, elecW: SIM.elecW, netW: SIM.netW });
    while (SIM.hist.length && SIM.t - SIM.hist[0].t > SIM_WINDOW) SIM.hist.shift();
}
function simRender(){
    const box = document.getElementById('sim-out');
    if (!box) return;
    const f = (x, d) => (isFinite(x) ? x.toFixed(d === undefined ? 1 : d) : '∞');
    const row = (lab, val, col) => '<div class="srow"><span>' + lab + '</span><b'
        + (col ? ' style="color:' + col + '"' : '') + '>' + val + '</b></div>';
    let h = '';
    const ceil = document.getElementById('sim-ceil');
    if (ceil) ceil.textContent = simRpmCeil().toLocaleString() + ' rpm, set by the ' + (SIM.limitBy || 'motor');
    h += row('motor', SIM.rpm.toLocaleString() + ' rpm of ' + simRpmCeil().toLocaleString(), 'var(--accent)');
    // The design rpm is where the rotor was dimensioned. Without it on the dial there is no way to
    // tell whether you are running the machine you drew or a different operating point entirely.
    if (SIM.rpmMax > 0){
        const dPct = 100*P.impRpm/SIM.rpmMax;
        h += row('design point', P.impRpm.toLocaleString() + ' rpm = '
            + (dPct <= 100 ? dPct.toFixed(0) + '% throttle' : 'past full throttle'),
            Math.abs(dPct - P.simThrottle) < 4 ? 'var(--green)' : 'var(--dim)');
    }
    if (P.simTunnel){
        h += row('held in the jig', f(SIM.vTun) + ' m/s blowing', 'var(--accent)');
        h += row('would climb at', (SIM.acc >= 0 ? '+' : '') + f(SIM.acc, 2) + ' m/s² if released',
                 SIM.acc > 0 ? 'var(--green)' : 'var(--dim)');
    } else {
        h += row('altitude', f(SIM.alt, 1) + ' m' + (SIM.landed ? ' · on the floor' : ''),
                 SIM.landed ? 'var(--dim)' : 'var(--green)');
        h += row('climb rate', (SIM.vz >= 0 ? '+' : '') + f(SIM.vz) + ' m/s'
                 + (SIM.acc > 0.1 ? ' ↗' : SIM.acc < -0.1 ? ' ↘' : ''));
    }
    if (P.simGust > 0)
        h += row('gust (air)', (SIM.gust >= 0 ? '+' : '') + f(SIM.gust) + ' m/s',
                 SIM.gust > 0 ? 'var(--green)' : 'var(--dim)');
    h += row('attitude', SIM.noseUp ? 'nose up' : 'NOSE DOWN'
             + (P.simOn ? ' — thrust drives the dive' : ''),
             SIM.noseUp ? 'var(--dim)' : 'var(--warn)');
    h += row('front intake', f(SIM.vAir) + ' m/s' + (!SIM.flowLive ? '' : SIM.ramAssisted ? ' · ram-fed' : ' · crown-drawn'), 'var(--dim)');
    // The side slot opens BETWEEN the rotors, so its sign reports the inter-rotor pressure directly:
    // breathing in means that volume is sub-ambient and the crown is being unloaded.
    h += row('side slot', !SIM.flowLive ? 'rotors stopped'
             : SIM.slotIn ? 'IN ' + f(Math.abs(SIM.qSlot)*1000) + ' L/s · core sub-ambient'
             : 'shut · back-pressured ' + f(Math.abs(SIM.qSlot)*1000) + ' L/s',
             !SIM.flowLive ? 'var(--dim)' : SIM.slotIn ? 'var(--accent)' : 'var(--warn)');
    if (SIM.flowLive && SIM.fBeat > 0){
        h += row('blade-pass', f(SIM.fNose, 0) + ' / ' + f(SIM.fStern, 0) + ' Hz', 'var(--dim)');
        // The third frequency: set by shaft speeds, so it is relative to the moving craft and is
        // there in hover as much as at speed.
        h += row('beat (craft frame)', f(SIM.fBeat, 0) + ' Hz'
                 + (SIM.beatThrustG > 0.05
                    ? ' → +' + f(SIM.beatThrustG, 1) + ' g at '
                      + f(SIM.beatThrustG/Math.max(1e-6, SIM.beatCostW), 2) + ' g/W'
                    : ' · not rectifying'),
                 SIM.beatThrustG > 0.05 ? 'var(--accent)' : 'var(--dim)');
        if (SIM.beatCostW > 0.05)
            h += row('└ costs', f(SIM.beatCostW) + ' W shaft'
                     + (SIM.beatStreamW > 0.02 ? ' · stream entrains ' + f(SIM.beatStreamW) + ' W' : ''),
                     'var(--dim)');
    }
    h += row('stern / crown', !SIM.flowLive ? '—'
             : f(SIM.balance, 2) + '× · crown '
             + (SIM.unload < 0.995 ? 'unloaded ' + f(100*(1 - SIM.unload), 0) + '%'
                : SIM.unload > 1.005 ? 'loaded +' + f(100*(SIM.unload - 1), 0) + '%' : 'neutral')
             + (SIM.flowClamped ? ' (model at its limit)' : ''),
             !SIM.flowLive ? 'var(--dim)' : SIM.unload < 0.995 ? 'var(--green)' : SIM.unload > 1.005 ? 'var(--red)' : 'var(--dim)');
    h += row('thrust − weight', f(SIM.thrustG, 0) + ' − ' + f(simMassG(), 0) + ' g');
    h += row('T/W', f(SIM.tw, 2) + '×', SIM.tw >= 1 ? 'var(--green)' : 'var(--dim)');
    h += row('shaft · electrical', f(SIM.shaftW) + ' · ' + f(SIM.elecW) + ' W' + (SIM.limited ? ' ⚠' : ''), 'var(--red)');
    if (SIM.limited)
        h += '<div class="srow" style="color:var(--warn);font-size:10px;line-height:1.3"><span>pinned at the '
           + f(P.powerW, 0) + ' W budget — flow is being derated, so more rpm would cost thrust</span></div>';
    h += row('stern generates', f(SIM.genW) + ' W' + (SIM.vRel < -0.05 ? ' (capture)' : ''), 'var(--green)');
    if (SIM.extractG > 0.5)
        h += row('└ costs', f(SIM.extractG, 0) + ' g of drag', 'var(--dim)');
    h += row('net', (SIM.netW >= 0 ? '+' : '') + f(SIM.netW) + ' W',
             SIM.netW >= 0 ? 'var(--green)' : 'var(--red)');
    h += row('energy', (SIM.joules >= 0 ? '+' : '') + f(SIM.joules, 0) + ' J over ' + f(SIM.t, 0) + ' s');
    // Captured joules are tracked SEPARATELY because that is the number this test exists to raise;
    // net includes the nose motor's draw and buries it.
    h += row('captured', f(SIM.capJ, 0) + ' J from gravity + gusts', 'var(--accent)');
    // Hovering in still air is a net cost by design — no gradient, no work. This is the speed where
    // the gradient is finally worth more than the machine costs to run.
    h += row('pays off above', !P.simOn ? '—'
             : !isFinite(SIM.vBreak) ? 'never at this setting'
             : SIM.vBreak <= 0 ? 'already net-positive'
             : f(SIM.vBreak) + ' m/s',
             isFinite(SIM.vBreak) && SIM.vAir >= SIM.vBreak && SIM.vBreak > 0 ? 'var(--green)' : 'var(--dim)');
    // The forward-flight answer, which is a different question from the vertical one.
    h += row('level flight', !P.simOn ? '—' : isFinite(SIM.vEq) ? f(SIM.vEq) + ' m/s' : 'no ceiling', 'var(--dim)');
    h += '<div class="srow" style="border-top:1px solid var(--border);padding-top:3px;margin-top:4px"><span>peak</span><b>'
       + f(SIM.peak.alt, 1) + ' m · ↑' + f(SIM.peak.vz) + ' ↓' + f(SIM.peak.sink) + ' m/s</b></div>';
    h += '<div class="srow"><span></span><b>' + f(SIM.peak.elecW, 0) + ' W in · '
       + f(SIM.peak.capW, 1) + ' W captured · best net '
       + (SIM.peak.netW > -1e8 ? (SIM.peak.netW >= 0 ? '+' : '') + f(SIM.peak.netW, 1) : '—') + ' W</b></div>';
    box.innerHTML = h;
    simChart();
}
function simChart(){
    const c = document.getElementById('sim-chart');
    if (!c) return;
    const w = c.clientWidth || 240, hh = c.clientHeight || 78;
    if (c.width !== w || c.height !== hh) { c.width = w; c.height = hh; }
    const g = c.getContext('2d');
    g.clearRect(0, 0, w, hh);
    g.fillStyle = '#0a0a16'; g.fillRect(0, 0, w, hh);
    const GW = 26, PAD = 4;                        // left strip is the altitude gauge
    const cw = w - GW - PAD;
    const H = SIM.hist;

    // ── ALTITUDE GAUGE ── a vertical strip with the ground at the bottom and a peak-hold tick.
    // Chosen over translating the craft in 3D: applyCutaway and applyExplode own the mesh
    // positions, and reworking them for this would risk the geometry to show one scalar.
    const top = Math.max(1, SIM.peak.alt*1.15, 1);
    const gy = a => hh - 3 - clamp(a/top, 0, 1)*(hh - 10);
    g.strokeStyle = '#242438'; g.beginPath();
    g.moveTo(GW + 0.5, 2); g.lineTo(GW + 0.5, hh - 2); g.stroke();
    g.fillStyle = '#1a2a1a'; g.fillRect(2, gy(SIM.alt), GW - 6, hh - 3 - gy(SIM.alt));
    g.fillStyle = SIM.landed ? '#55556a' : '#5ad46a';
    g.fillRect(2, gy(SIM.alt) - 2, GW - 6, 2);
    g.strokeStyle = '#3a3a52'; g.beginPath();      // the floor
    g.moveTo(1, hh - 2.5); g.lineTo(GW - 3, hh - 2.5); g.stroke();
    if (SIM.peak.alt > 0.05){                      // peak-hold altitude
        g.strokeStyle = '#5ad46a'; g.globalAlpha = 0.5; g.setLineDash([2, 2]);
        g.beginPath(); g.moveTo(1, gy(SIM.peak.alt)); g.lineTo(GW - 3, gy(SIM.peak.alt)); g.stroke();
        g.setLineDash([]); g.globalAlpha = 1;
    }
    g.font = '8px ui-monospace,monospace'; g.fillStyle = '#8a8aa0';
    g.fillText(SIM.alt.toFixed(1), 2, 9);

    // ── TRACES ── zero line, because climb rate and net power are both signed
    const mid = hh/2;
    g.strokeStyle = '#242438'; g.beginPath(); g.moveTo(GW + PAD, mid); g.lineTo(w, mid); g.stroke();
    if (H.length < 2){
        g.fillStyle = '#55556a'; g.font = '10px ui-monospace,monospace';
        g.fillText(P.simOn ? 'climbing…' : 'power off', GW + PAD + 4, mid - 4);
        return;
    }
    const t0 = SIM.t - SIM_WINDOW, X = t => GW + PAD + clamp((t - t0)/SIM_WINDOW, 0, 1)*cw;
    // Unsigned traces fill from the bottom; signed ones straddle the midline. Each is scaled by its
    // OWN peak — they are different units, and what matters is the shape of each curve.
    const traceUp = (get, peak, col) => {
        const pk = Math.max(1e-6, peak);
        g.strokeStyle = col; g.lineWidth = 1.3; g.beginPath();
        H.forEach((p, k) => { const y = hh - 3 - clamp(get(p)/pk, 0, 1)*(hh - 8);
            k ? g.lineTo(X(p.t), y) : g.moveTo(X(p.t), y); });
        g.stroke();
    };
    const traceSigned = (get, peak, col) => {
        const pk = Math.max(1e-6, peak);
        g.strokeStyle = col; g.lineWidth = 1.3; g.beginPath();
        H.forEach((p, k) => { const y = mid - clamp(get(p)/pk, -1, 1)*(mid - 4);
            k ? g.lineTo(X(p.t), y) : g.moveTo(X(p.t), y); });
        g.stroke();
    };
    const vScale = Math.max(SIM.peak.vz, SIM.peak.sink, 1);
    traceUp(p => p.alt, top, '#5ad46a');                                   // altitude
    traceSigned(p => p.vz, vScale, '#59c7ff');                             // climb rate, signed
    if (P.simGust > 0) traceSigned(p => p.gust, Math.max(P.simGust*2.5, 1), '#ffd24a');
    traceUp(p => p.elecW, SIM.peak.elecW, '#ff5445');                      // draw
    // peak-hold on the draw, so a setting that WAS cheaper stays visible after you leave it
    if (SIM.peak.elecW > 0){
        g.strokeStyle = '#ff5445'; g.globalAlpha = 0.4; g.setLineDash([3, 3]);
        g.beginPath(); g.moveTo(GW + PAD, 5); g.lineTo(w, 5); g.stroke();
        g.setLineDash([]); g.globalAlpha = 1;
    }
    g.font = '9px ui-monospace,monospace';
    g.fillStyle = '#5ad46a'; g.fillText('alt ' + SIM.peak.alt.toFixed(1) + 'm', GW + PAD + 3, 10);
    g.fillStyle = '#ff5445'; g.fillText(SIM.peak.elecW.toFixed(0) + 'W', GW + PAD + 3, 20);
    if (SIM.peak.capW > 0.05){
        g.fillStyle = '#59c7ff'; g.fillText('cap ' + SIM.peak.capW.toFixed(1) + 'W', GW + PAD + 3, 30);
    }
    g.fillStyle = '#55556a'; g.fillText(SIM_WINDOW + 's', w - 22, hh - 4);
}

// Shared-UI telemetry snapshot: a fresh object each call, reading only the fields
// simStep/simRender already integrate. No simulation logic here — the HUD and the
// telemetry panel are readers of the live SIM record, not a second physics path.
// Field notes: throttle is a P field (the bench-sim slider binds P.simThrottle, 0–100 %),
// tunnel flag is P.simTunnel, energy is the net joule ledger SIM.joules.
function simTelemetry(){
    return {
        alt: SIM.alt,                    // m above the floor
        climb: SIM.vz,                   // m/s, + up
        vAir: SIM.vAir,                  // m/s — |relative| airspeed at the intake
        energy: SIM.joules,              // J — net (generated − drawn) over the run
        throttle: P.simThrottle,         // % — the live bench-sim throttle
        tw: SIM.tw,                      // thrust/weight ratio
        attitude: SIM.noseUp ? 'nose up' : 'NOSE DOWN',
    };
}

export { SIM, SIM_WINDOW, SIM_CACHE, simRpmCeilRaw, simRpmKnee, simRpmCeil, simRpm, simSyncCache, simLayout, simMassG, simFrontalA, simDragG, simBeat, simThrustG, simSolveEq, simSolveVmax, simSolveBreakeven, simResolveTargets, simReset, simGauss, simBalance, simStep, simRender, simChart, simTelemetry };
