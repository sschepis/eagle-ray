// extracted from eagleray.html
import { clamp } from '../lib/math.js';
import { P, ENG, WING, HULL, RHO_A } from './model.js';
import { diag } from '../core/diagnostics.js';

// Lift increment for one station. ctx carries what the whole wing shares: dynamic pressure, the
// clean-wing CL, the jet the plenum can make, and which way it is breathing.
function dClOf(s, ctx){
    const cmu = (ctx.q > 1e-6 && s.area > 1e-9) ? (RHO_A*ctx.vJet*ctx.vJet*ctx.portA)/(ctx.q*s.area) : 0;
    let dCl = 0;
    if (s.top && s.bot)      dCl = -ctx.clBase*0.75;                       // spoiler: surfaces shorted
    // LE slots act on the whole chord downstream, so both mechanisms get the full-chord factor a
    // mid-chord slot could not claim: suction holds attachment from the front, and blowing sets the
    // circulation of the entire section rather than trimming its tail.
    else if (s.top)          dCl = ctx.sucking ? ctx.clBase*Math.min(0.55, 2.4*cmu)   // BLC from the front
                                               : Math.min(2.2, P.ccGain*cmu);          // blown CC, strong
    else if (s.bot)          dCl = ctx.sucking ? -ctx.clBase*Math.min(0.48, 2.1*cmu)
                                               : -Math.min(1.8, P.ccGain*cmu)*0.8;
    return { dCl, cmu };
}
function solve(){
    const N = P.n;                                   // stations per surface, per side
    const S = P.span/2, C = P.chord;
    const q = 0.5*RHO_A*P.vAir*P.vAir;               // dynamic pressure, Pa

    // Plenum state. drive > 0 sucks, drive < 0 blows; the magnitude is what the stern can move.
    const drive = P.balance - 1;
    const gate = Math.sign(drive)*Math.abs(drive)/(Math.abs(drive) + 0.35);
    const dpPl = P.dp*Math.abs(gate);                // plenum differential available, Pa
    const sucking = gate > 0;

    const diags = [];
    diags.push(diag('AERO.PLENUM_REGIME', 'info', 'balance', Math.round(P.balance*1e3)/1e3,
        'plenum is ' + (sucking ? 'sub-ambient (balance > 1) — ports SUCK: boundary-layer control'
                                : 'above-ambient (balance < 1) — ports BLOW: circulation control')
        + ' · dp ' + dpPl.toFixed(1) + ' Pa across the open ports'));
    if (P.dp <= 0) diags.push(diag('AERO.PLENUM_DEAD', 'block', 'dp', P.dp,
        'plenum differential is zero — the ports move no air, whichever you open'));
    if (Math.abs(gate) < 0.02) diags.push(diag('AERO.PLENUM_NEUTRAL', 'info', 'balance', Math.round(P.balance*1e3)/1e3,
        'balance \u2248 1: the plenum is neither sucking nor blowing, so the ports do nothing'));

    // Stations run root→tip on each side. Area per station is the local chord times the strip width.
    const st = [];
    for (let side = -1; side <= 1; side += 2){
        const x0 = WING.xRoot(), wSt = WING.bandW()/N;   // inboard band only — see WING.xTip
        for (let i = 0; i < N; i++){
            const fm = (x0 + wSt*(i + 0.5))/S;
            const c = WING.chord(fm);
            const area = c*wSt*1e-6;                 // m²
            const zLEs = WING.zLE(fm);
            st.push({ side, i, fm, x: side*S*fm, area, wSt, zAC: zLEs - 0.25*c,
                      ax0: (x0 + wSt*i)/S, ax1: (x0 + wSt*(i + 1))/S,
                      top: P.portsTop.includes(side*100 + i),
                      bot: P.portsBot.includes(side*100 + i) });
        }
    }

    // Baseline lift: whatever the wing needs to carry itself at this speed, spread by strip area.
    const aTot = st.reduce((a,s)=>a + s.area, 0);
    const clBase = q > 1e-6 ? (P.massG*9.81e-3)/(q*Math.max(1e-9, aTot)) : 0;

    // Blowing coefficient: the momentum the plenum can put through a port, relative to the strip's
    // own dynamic pressure. This is the standard Cmu that circulation control scales with.
    // Slot area is its REAL footprint: chordwise extent × station width, not a 10% placeholder.
    const portA = (P.chord*(WING.tSlot[1] - WING.tSlot[0]))*(WING.bandW()/N)*1e-6*(P.portOpen/100);
    const vJet = Math.sqrt(2*dpPl/RHO_A);
    let dLtot = 0, mRoll = 0, mPitch = 0, dCLmaxUsed = 0;
    const ctx = { q, clBase, vJet, sucking, portA };
    // MEASURED FROM THE NOSE, because that is what the control is called. It differenced against the
    // slot plane while the label said "aft of nose" — 83 mm apart, which put the stated CG inside the
    // intake and made the neutral point unreachable by reading the slider.
    const zNose = HULL.zNose();
    const zCG = zNose - P.cgBelow;
    for (const s of st){
        const { dCl } = dClOf(s, ctx);
        dCLmaxUsed = Math.max(dCLmaxUsed, Math.abs(dCl));
        const dL = dCl*q*s.area;                     // N on this strip
        dLtot += dL;
        mRoll += dL*(s.x*1e-3);                      // N·m about the roll axis
        // + is nose-up: lift ahead of the CG pitches the nose up.
        mPitch += dL*((s.zAC - zCG)*1e-3);
    }
    // ── TAIL ──
    const vEx = Math.sqrt(2*P.dp/RHO_A);                 // exhaust velocity from the core depression
    const rJet = ENG.r*0.85;   // D5.5: a ducted rotor fills ~85 % of the shroud (0.54 modeled a toy rotor)
    const mdot = RHO_A*Math.PI*Math.pow(rJet*1e-3, 2)*vEx;
    const thrust = mdot*vEx;                             // N, what the jet carries
    // Only the part of the jet the tail actually spans can be turned.
    // A tapered blade only presents its mean width to the jet, not its root width.
    const grab = clamp(P.tailW*0.62/(2*rJet), 0, 1);
    const dRad = P.tailDef*Math.PI/180, phi = P.tailAz*Math.PI/180;
    const Ft = thrust*Math.sin(dRad)*grab;
    // Reaction on the craft opposes the direction the jet was pushed.
    const fTy = -Ft*Math.cos(phi), fTx = -Ft*Math.sin(phi);
    const zTailCP = ENG.zAft() - P.tailLen*0.45;
    const m = P.massG*1e-3;
    const I = m*(Math.pow(P.span*1e-3, 2) + Math.pow(P.chord*1e-3, 2))/12;
    // Pitch inertia is about the spanwise axis, so span drops out and body length enters instead.
    const Ip = m*(Math.pow(C*1.18e-3, 2) + Math.pow(C*1e-3, 2))/12;
    // Same sign convention the wing uses: + pitch is nose-up, + yaw is nose to starboard.
    const MpT = fTy*((zTailCP - zCG)*1e-3);
    const MyT = fTx*((zTailCP - zCG)*1e-3);
    const Iy = m*(Math.pow(P.span*1e-3, 2) + Math.pow((P.chord + P.tailLen)*1e-3, 2))/12;
    return { N, st, q, clBase, dpPl, vJet, sucking, gate, zCG, zNose, ctx,
             diags, fidelity: 'L0',
             vEx, thrust, grab, Ft, fTx, fTy, zTailCP, MpT, MyT, Iy,
             alphaY: Iy > 1e-12 ? MyT/Iy : 0,
             alphaPT: Ip > 1e-12 ? (mPitch + MpT)/Ip : 0,
             dL: dLtot, M: mRoll, I, Mp: mPitch, Ip,
             alphaP: Ip > 1e-12 ? mPitch/Ip : 0,
             alpha: I > 1e-12 ? mRoll/I : 0,
             lat: dLtot/(m*9.81),
             dCLmaxUsed, cmuRef: st.length ? (q > 1e-6 ? (RHO_A*vJet*vJet*portA)/(q*st[0].area) : 0) : 0 };
}

export { dClOf, solve };
