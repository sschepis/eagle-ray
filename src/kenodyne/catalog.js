// extracted from kenodyne2.html
import { clamp } from '../lib/math.js';
import { RHO } from './params.js';

import { MOTORS, MOTOR_DIMS } from '../core/registries.js';

const dimFamily = ref => String((typeof ref === 'string' ? ref : (ref && ref.name) || ''))
    .split(/[\s_]/)[0].toLowerCase();
// EVERY consumer reads this, never MOTORS[id] directly, so an estimate cannot masquerade as a
// measurement: dimTier travels with the numbers all the way into the build report.
function motorDims(ref){
    const m = typeof ref === 'string' ? MOTORS[ref] : ref;
    if (!m) return null;
    const meas = MOTOR_DIMS[dimFamily(typeof ref === 'string' ? ref : m)];
    const d = Object.assign({ baseD: (m.mountBC || 0) + 2.6,
                              totalH: (m.motorL || 0) + (m.motorShaftL || 0) }, m, meas || {});
    d.dimTier = meas ? 'measured' : 'estimated';
    d.dimSrc = meas ? meas.src
        : 'estimated from the ' + String(m.name || '').split(' ')[0] + ' can size — no drawing in MOTOR_DIMS yet';
    return d;
}
// ══ PAIR FINDER ══ the two ends are opposite machines sharing one battery, so they can only
// be chosen together. The NOSE can wants high KV to reach prop rpm off few cells; the STERN can
// must make MORE volts than that same battery at whatever rpm the screw turns.
//
// One asymmetry matters and it is easy to get wrong: a motor's advertised cell rating binds the
// NOSE can only. It is a driving limit — how many volts you may PUSH before the winding cooks.
// The stern can is not driven; it is rectified. Running a 4S-rated 2750 KV can as a generator
// on a 1S pack is electrically safe (fewer volts, less current, no thermal risk), and that
// freedom is the whole reason a match exists at all.
//
// Applying the rating to both ends returns ZERO pairs below ~45,000 rpm, and the reason is
// instructive: this band is wound so KV x rated pack lands near 40-55k rpm for every part.
// Judge the stern by its winding, not its label.
// The exhaust-bore extraction coefficient, in ONE place. gen W = kGen(bore, eta) * v^3. It existed
// in four copies — computeLayout, and twice more in the advice below — which is how a coefficient
// drifts between what the sim integrates and what the panel recommends.
function kGenOf(boreMM, eta, rho){
    const e = clamp(eta, 0.1, 0.98);
    return 0.36*Math.pow(e, 1.5)*0.5*(rho || RHO)*Math.PI*Math.pow(boreMM*1e-3, 2);
}
function findMotorPairs(sternRpm, rFlangeIn, opt){
    const o = opt || {}, out = [];
    const maxNose = o.maxNoseG || 12, maxStern = o.maxSternG || 11;
    const cellsOf = m => m.cells || [Math.round((m.battV || 3.7)/3.7)];
    for (const nid in MOTORS){
        const nm = MOTORS[nid];
        if (!nm.kv || nid === 'custom' || nm.massG > maxNose) continue;
        for (const cells of cellsOf(nm)){                       // rating binds the DRIVEN end
            const packV = cells*3.7, gate = packV + 0.7;
            for (const sid in MOTORS){
                const sm = MOTORS[sid];
                if (!sm.kv || sid === 'custom' || sm.massG > maxStern) continue;
                if (!sm.outrunner) continue;                     // brushed: no usable 3-phase back-EMF
                if (sm.motorD/2 + 1.2 > rFlangeIn) continue;     // must pass the exhaust bore
                const volts = sternRpm/sm.kv;
                if (volts < gate) continue;                       // cannot charge — not a pair
                if (volts > gate*2.5) continue;                   // so over-volted it only brakes the screw
                out.push({ nose: nid, stern: sid, cells, packV, gate, volts,
                           massG: nm.massG + sm.massG, head: volts/gate,
                           score: Math.abs(Math.log(volts/(gate*1.25))) + 0.06*(nm.massG + sm.massG) });
            }
        }
    }
    out.sort((a, b) => a.score - b.score);
    return out;
}
function pickSternCan(rpm, battV, rFlangeIn){
    const need = battV + 0.7, want = rpm/Math.max(0.1, need*1.15), fits = [];
    for (const id in MOTORS){
        const m = MOTORS[id];
        if (!m.kv || !m.motorD || id === 'custom') continue;
        if (m.motorD/2 + 1.2 > rFlangeIn) continue;               // has to pass the exhaust bore
        if (m.massG > 11) continue;                               // micro band
        fits.push({ id, m, volts: rpm/m.kv, charges: rpm/m.kv >= need,
                    err: Math.abs(Math.log(m.kv/Math.max(1, want))) + 0.03*m.massG });
    }
    // Anything that cannot reach pack voltage is disqualified before KV distance matters:
    // a beautifully matched can that never opens the charge path is worth nothing.
    const able = fits.filter(f => f.charges);
    (able.length ? able : fits).sort((a, b) => a.err - b.err);
    fits.sort((a, b) => a.m.kv - b.m.kv);
    return { best: (able.length ? able : fits)[0] || null, fits, want, need,
             loKv: fits[0] || null, anyCharges: able.length > 0 };
}

export { MOTORS, MOTOR_DIMS, dimFamily, motorDims, kGenOf, findMotorPairs, pickSternCan };
