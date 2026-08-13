// extracted from kenodyne2.html
import { clamp } from '../lib/math.js';
import { computeLayout } from './layout.js';
import { atmosphereAt, MATERIALS } from '../core/registries.js';

// ───────────── Parameters ─────────────
const P = {
    bodyL: 150, rMax: 40, wall: 1.2, noseP: 1.35,
    slotZ: 48, slotGap: 6, strutN: 3, strutT: 2.2, strutH: 12,
    ductD: 58, throatD: 32, coneH: 18,
    // Diametral allowance on the rotor's shaft bore. Signed and explicit because it is the one
    // number that decides whether the rotor presses on or needs drilling: 0.00 models the bore at
    // nominal, which on FDM comes out 0.1-0.2 mm UNDER and grips; +0.10 is snug; +0.20 slips.
    shaftFit: 0.00,
    motorD: 8.6, motorL: 20.3, motorShaftL: 5, hubWall: 2.5, fitClear: 0.3, shaftD: 1.0, mountStyle: 'cross', motorSel: 'coreless8520', mountBC: 6.6, mountHole: 1.6, bossD: 4.6, baseD: 9.2, motorTotalH: 25.3,
    dimTier: 'estimated', dimSrc: 'catalogue estimate — no drawing in MOTOR_DIMS yet',
    powerW: 10, payloadG: 10, vaseMode: true, kv: 1000, battV: 11.1,
    // This build is the REGENERATIVE dual-motor rotor only. rotorType stays 'regen' — the prop,
    // centrifugal-impeller, crown-alone, groove-egg, nose-core and cup-core paths are gone, along
    // with the params only they read (impEyeD, impStretch, impDroop, eggGrooveN/D, eggHelix, eggRpm).
    // eggClear survives under its original key because the stern screw's tip clearance reads it.
    rotorType: 'regen', vaneT: 1.6, impTipD: 46, impBladeN: 5, impBeta: 28, impB2: 5, impRpm: 8500, crownStages: 3, crownExt: 12, crownWrap: 70,
    eggClear: 0.8,
    // Printed clearance on the nose⇄cap bayonet. Every radial gap in that joint is DERIVED from
    // this one number, so a joint that binds on your printer is one slider away from fitting
    // instead of eight rounds of guessing. 0.35 = a normal 0.4-nozzle PLA fit; go 0.5-0.6 if your
    // walls come out proud, 0.25 if the cap wobbles.
    domeFit: 0.35,
    outrunner: false, cutaway: false, flowOn: false, flowSeen: true, rotorLed: true, parcels: 350, optIters: 1000, minSuction: 0, twTarget: 1.25, optGoal: 'tw', winTarget: 12, breakRings: true, explode: 0,
    augOn: false, augD: 48, augLen: 30, mat: 'pla-cf',
    sternOn: true, sternSel: 'auto', sternFill: false, sternMotorD: 15.5, sternMotorL: 13.5, sternTipD: 34, sternBladeN: 7, sternRpm: 0, sternKv: 5000,
    scoopR: 0, scoopH: 7, vFwd: 0, ramA: 0, airframeG: 0, ramEta: 0.7,
    // Bench sim. Throttle is a FLIGHT control, not a design value: it scales the nose motor from
    // 0 to its own KV×V ceiling, and the craft's airspeed is integrated from the thrust that
    // produces. simEta converts shaft watts to electrical draw; simCd is the body drag the
    // airspeed settles against.
    simOn: false, simThrottle: 0, simEta: 0.62, simCd: 0.9,
    // Gusts are an Ornstein-Uhlenbeck process: simGust is the standard deviation of the air's own
    // vertical velocity, simGustT how long a gust persists. Zero amplitude is still air.
    simGust: 0, simGustT: 4,
    // Tunnel mode HOLDS the craft in a jig and blows air past it, so gravity and altitude are
    // suspended and the airflow is commanded instead of integrated. That is the separate
    // forward-speed question, kept genuinely separate from the vertical one.
    simTunnel: false,
    // Stern load: the ESC braking the screw below its free-wheel speed (negative) or driving it
    // above (positive). This is the second control axis — see the note in simStep on why the screw's
    // rpm, not its pitch, is what varies in flight.
    simSternDrive: 0,
    // Beat coupling: how strongly the two rotors' blade-pass pressure pulses reach each other
    // through the inter-rotor volume, as a fraction of the mean balance. The one free coefficient in
    // the beat model — everything else about it is forced.
    simBeatK: 0.3,
};
// ───── Device persistence: every successful rebuild saves P; page load restores it ─────
// NOTE for future catalogue edits: a duplicate key here is SILENT. JS keeps the last
// definition, the stale copy sits earlier in the file where a grep or a str_replace lands
// first, and the edit reports success while changing nothing that runs. Object.keys cannot
// detect it (it de-duplicates), so the assertion lives in csg-harness.html, which reads the
// source text: it counts /^\s*'key':/ matches inside each literal and compares that against
// Object.keys(...).length. Keep that check passing.
// SEPARATE storage from kenodyne.html, deliberately: these are two different machines and both
// have to be tunable side by side without one overwriting the other's device.
const PSTORE = 'kenodyne2-regen-v1';
const PSTORE_LEGACY = 'kenodyne-device-v1';
// On the very FIRST open there is nothing under the new key, so the legacy device is read as a
// seed — the craft you were already tuning carries over instead of snapping to factory defaults.
// This is a read only: nothing is ever written back to the legacy key, so kenodyne.html keeps
// its own state untouched from then on, and the two diverge from that point.
const PBOOT = (()=>{
    let raw = null;
    try { raw = localStorage.getItem(PSTORE); } catch(e){}
    if (raw) return raw;
    try { raw = localStorage.getItem(PSTORE_LEGACY); } catch(e){}
    if (raw) console.log('kenodyne2: no saved device yet \u2014 seeding once from ' + PSTORE_LEGACY
        + '; from now on this page saves to ' + PSTORE + ' only');
    return raw;
})();
// Parsed ONCE: the three checks below used to re-read and re-parse localStorage separately, which
// meant a legacy seed had to be resolved identically in three places to stay consistent.
const PSAVED = (()=>{ try { const o = JSON.parse(PBOOT || 'null'); return (o && typeof o === 'object') ? o : {}; }
                      catch (e) { console.warn('saved device ignored:', e.message); return {}; } })();
for (const k in PSAVED) if (k in P && typeof PSAVED[k] === typeof P[k]) P[k] = PSAVED[k];
// The flow preview used to default ON. It fires once for devices saved before the default
// flipped, then the toggle persists normally — so this never fights a deliberate choice.
if (!('flowSeen' in PSAVED)) P.flowOn = false;
P.flowSeen = true;
// Rotor-led sizing arrives seeded from whatever the body currently implies, so turning it on
// does not move the design under the user. Deferred until computeLayout exists.
const SEED_ROTOR = !('rotorLed' in PSAVED);
if (!('sternSized' in PSAVED) && P.sternFill !== false){
    P.sternFill = false; P.sternTipD = 34;
    console.log('kenodyne2: stern screw resized \u2300' + (PSAVED.sternTipD || 46) + ' \u2192 \u230034 — extraction goes as Q\u00b3/A\u00b2, so the narrower sweep makes ~2.5\u00d7 the watts for ~14% of the core depression');
}
P.sternSized = true;

// body radius profile: 0 at tail(z=0) shoulder handled by pieces; nose fullness = noseP
function rBody(z, L2){
    const L = L2 ?? P.bodyL;
    const zn = clamp(z/L, 0, 1);
    const s = Math.pow(4*Math.pow(zn, P.noseP)*(1-Math.pow(zn, P.noseP)), 0.62);
    return Math.max(0.05, P.rMax*s);
}

// ══ ROTOR-LED SIZING ══ inverts the dependency. The crown's radius is normally DERIVED from the
// body (rBody(zCrown) - noseOff - 1.0), which welds rotor size to body size and leaves the
// Rotor ⌀ slider inert on crown and regen. With rotorLed on, the rotor ⌀ is the INPUT and R max
// is solved so the dome closes around it.
//
// rBody is exactly linear in rMax (rBody = rMax·s(z)), and zCrown does not depend on rMax, so
// Newton converges in one or two steps — the loop only guards against the clamps and the
// max(10, ...) floor inside rCrown.
function fitBodyToRotor(target){
    if (!CROWNISH(P.rotorType)) return null;
    const want = (target !== undefined ? target : P.impTipD/2);
    let L = null;
    for (let i = 0; i < 20; i++){
        try { L = computeLayout(P); } catch(e){ return null; }
        if (!(L.rCrown > 0) || !(L.zCrown > 0)) return null;
        const err = L.rCrown - want;
        // R max is a 0.5 mm slider, so the solve has to LAND on a multiple of 0.5. Leaving the
        // raw float in P printed an 18-digit label and, worse, put P out of step with the slider
        // thumb by up to 0.25 mm on every solve — the same silent P-vs-UI divergence as a
        // catalogue value outside its slider range. The residual that snapping leaves is real and
        // reported rather than hidden.
        const STEP = 0.5;
        if (Math.abs(err) <= STEP*0.5*(rBody(L.zCrown)/Math.max(1e-6, P.rMax)) + 1e-6){
            // Snap here too. An rMax that arrived unsnapped but already inside tolerance used to
            // return untouched and stay unsnapped forever — which is exactly how an 18-digit
            // float shipped in the visible label.
            P.rMax = clamp(Math.round(P.rMax/STEP)*STEP, 8, 110);
            let L2 = null; try { L2 = computeLayout(P); } catch(e){}
            return { rMax: P.rMax, rCrown: L2 ? L2.rCrown : L.rCrown, iters: i,
                     residual: +((L2 ? L2.rCrown : L.rCrown) - want).toFixed(2) };
        }
        const s = rBody(L.zCrown)/Math.max(1e-6, P.rMax);      // d(rBody)/d(rMax) at zCrown
        const raw = clamp(P.rMax - err/Math.max(0.05, s), 8, 110);
        const next = clamp(Math.round(raw/STEP)*STEP, 8, 110);
        if (Math.abs(next - P.rMax) < 1e-9){                   // snapped or clamped: cannot improve
            return { rMax: P.rMax, rCrown: L.rCrown, iters: i, residual: +err.toFixed(2),
                     stuck: Math.abs(err) > 0.5, want };
        }
        P.rMax = next;
    }
    return L && L.rCrown > 0 ? { rMax: P.rMax, rCrown: L.rCrown, clamped: true } : null;
}
// ───────────── Layout & physics ─────────────
// Air and material constants come from the registries — the ISA standard atmosphere and
// the merged print-material profiles (density preserved from the original MATS table).
const RHO = atmosphereAt(0).rho;
const PRINT_FLOOR = { pla: 1.6, 'pla-cf': 1.2, 'petg-cf': 1.2, 'abs-cf': 1.2, 'pa-cf': 1.2 };
const MATS = Object.fromEntries(Object.keys(PRINT_FLOOR).map(id => [id, {
    rho: Math.round(MATERIALS[id].density * 1000),
    floor: PRINT_FLOOR[id],
    name: MATERIALS[id].name || id.toUpperCase(),
}]));
const matRho = ()=> MATS[P.mat].rho, matFloor = ()=> MATS[P.mat].floor;
// 'regen' (regenerative impeller) is the dual-motor engine: structurally the crown
// nose stage, plus a mandatory stern regenerative impeller and the ram scoop. Every
// crown branch treats it identically — only the reporting differs.
const CROWNISH = rt => rt === 'crown' || rt === 'regen';
// ══ STERN CAN MATCHER ══
// Set the NOSE motor; this picks the stern can. The nose motor drives a prop, so it wants
// high KV. The stern motor is turned BY the flow: back-EMF is rpm/KV, so to charge anything
// it must make more volts than the pack, out of whatever rpm the screw gives it. That wants
// the LOWEST KV that still fits the bore. KV cannot change the watts — P = (rpm/KV)·(τ·KV/9.55)
// = rpm·τ/9.55 exactly — it only moves them between volts and amps, and volts are what the
// pack gates on. Mass only breaks ties.
// ══ ROTOR vs NOSE INTERFERENCE ══ the assembly-impossibility test, on built meshes.
// An analytic proxy does not work here: the crown's tip radius is sized at its NARROWEST
// station (rBody(zCrown) - noseOff - 1.0), so a constant-radius envelope test can never fire,
// while the BUILT rotor extends past zCrown and follows its own conformal taper. The only
// honest check is the geometric one. It is exported so the OPTIMIZER can call it — optEval
// used to test feasibility on L.warn alone, and this failure only ever reached the warn bar
// from auditJoint at render time, so the search scored un-assemblable parts as feasible.
// Cost is paid only on candidates that are otherwise feasible, which is a small fraction.
// ══ STERN SCREW vs CONE ══ the other assembly-impossibility test, extracted for the same reason
// rotorNoseClash was: it lived only in auditJoint, which runs at render time, so optEval scored a
// screw that rubs the cone as fully feasible. Both parts are already on the assembly datum.

export { P, PSTORE, PSTORE_LEGACY, RHO, MATS, matRho, matFloor, CROWNISH, rBody, fitBodyToRotor, SEED_ROTOR };
