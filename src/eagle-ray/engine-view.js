// ─────────────────────────────────────────────────────────────────────────────
// THE ENGINE, IN THE AIRFRAME'S FRAME
//
// The viewport draws the REAL kenodyne — buildBody's own parts — not a barrel
// stand-in: crown rotor, nose dome and cap, stern screw, discs, cone. The
// kenodyne is modelled about its own axis with z = 0 at the throat exit and +z
// toward the intake dome; the airframe carries it at the belly, so the whole
// engine is translated (0, −motorDrop, ENG.zAft()) into model space.
//
// buildBody is heavy CSG, so the result is memoised on the motor parameters
// that actually change it. Like fit.js, this applies the spec to the KENODYNE
// module P and restores it afterwards — rBody() closes over that module, so a
// clone alone would silently draw a default-profile body.
// ─────────────────────────────────────────────────────────────────────────────
import { P as KP } from '../kenodyne/params.js';
import { computeLayout } from '../kenodyne/layout.js';
import { buildBody } from '../kenodyne/body.js';
import { mkModel } from './solids.js';

let CACHE_SIG = '';
let CACHE = null;

const KEYS = ['bodyL', 'rMax', 'wall', 'noseP', 'slotZ', 'slotGap', 'strutN', 'strutT', 'strutH',
              'ductD', 'throatD', 'coneH', 'motorD', 'motorL', 'motorShaftL', 'kv', 'battV',
              'powerW', 'impRpm', 'impBladeN', 'impBeta', 'impB2', 'crownStages', 'crownExt',
              'crownWrap', 'vaneT', 'sternOn', 'sternTipD', 'sternBladeN', 'sternRpm', 'augOn',
              'outrunner', 'mountStyle', 'rotorType', 'mat'];

/**
 * @param {object} spec DeviceSpec (motor group drives the engine)
 * @returns {Array<{name: string, solids: Array}>} engine parts in AIRFRAME model mm
 */
export function buildEngineParts(spec){
    const ap = (spec && spec.airframe) || {};
    // With no motor group on the device, draw the engine the AIRFRAME assumes:
    // its own barrel diameter and run, so the picture can never show a machine
    // the nacelle was not built around.
    const given = (spec && spec.motor) || {};
    const mp = { ...given };
    if (!(mp.ductD >= 30)) mp.ductD = ap.ductD ?? 58;
    if (!(mp.bodyL >= 60)) mp.bodyL = ap.motorLen ?? 74;
    if (!(mp.rMax >= 8)) mp.rMax = Math.max(mp.ductD/2 + 5, Math.min((ap.motorDrop ?? 31) - 2, 46));
    if (!(mp.throatD >= 10)) mp.throatD = Math.round(mp.ductD*0.62);
    if (!(mp.slotZ >= 5)) mp.slotZ = Math.round(mp.bodyL*0.40);
    const sig = KEYS.map(k => mp[k]).join('|') + '|' + (ap.motorDrop ?? 31) + '|' + (ap.motorPos ?? -25)
              + '|' + (ap.chord ?? 180) + '|' + (ap.span ?? 500) + '|' + (ap.motorLen ?? 74);
    if (sig === CACHE_SIG && CACHE) return CACHE;

    const saved = { ...KP };
    let parts = [];
    let zCrownRef = 0;
    try {
        for (const k of KEYS) if (mp[k] !== undefined) KP[k] = mp[k];
        const L = computeLayout(KP);
        zCrownRef = L.zCrownRef || 0;
        parts = buildBody(KP, L).map(p => ({ name: p.name, color: p.color, solids: p.solids }));
    } catch (e){
        parts = [];
    } finally {
        Object.assign(KP, saved);
    }

    // carry it to the belly: the exhaust plane lands on the airframe's own aft face.
    // The crown rotor is the one part buildBody emits in PRINT coordinates (its own
    // base plane at z 0, which sits at assembly z zCrownRef), so it gets that offset
    // back here — everything else is already in assembly coordinates.
    const m = mkModel(spec);
    const dy = m.ENG.yAxis(), dz = m.ENG.zAft();
    const out = parts.map(p => {
        const dzp = dz + (p.name === 'crown' ? zCrownRef : 0);
        return {
            name: p.name, color: p.color,
            solids: p.solids.map(s => {
                const V = Float32Array.from(s.V);
                for (let i = 0; i < V.length; i += 3){
                    V[i + 1] += dy;
                    V[i + 2] += dzp;
                }
                return { V, I: Uint32Array.from(s.I) };
            }),
        };
    });
    CACHE_SIG = sig; CACHE = out;
    return out;
}
