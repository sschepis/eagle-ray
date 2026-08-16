// extracted from kenodyne2.html
// KENODYNE layout (barrel): the operating-point solver. The stern stage, ram scoop
// and bench model live in ./layout/*; this module keeps the datum chain and the
// material / disc / print reporting, and calls the extracted phases in order.
import { TAU, clamp } from '../lib/math.js';
import { P, RHO, matFloor, CROWNISH, rBody } from './params.js';
import { kGenOf } from './catalog.js';
import { diag } from '../core/diagnostics.js';
import { sternConeClash, rotorNoseClash } from './layout/clash.js';
import { layoutStern, layoutSternMatch } from './layout/stern.js';
import { layoutRam, layoutBench } from './layout/ram.js';

function computeLayout(P){
    const L = { warn: [], info: [] };
    const diags = [];
    L.rd = P.ductD/2; L.rt = P.throatD/2;
    // stern piece: z=0 (throat exit) … slotZ. Inner: throat cone → duct cylinder.
    // find tail z-range where body profile ≥ duct radius+wall
    L.zSlot0 = P.slotZ;                 // top of stern shell
    L.zSlot1 = P.slotZ + P.slotGap;     // bottom of nose shell
    L.rSlot = rBody((L.zSlot0 + L.zSlot1)/2);
    // areas (mm²)
    L.aDuct = Math.PI*L.rd*L.rd;
    L.aThroat = Math.PI*L.rt*L.rt;
    L.aSlot = Math.PI*2*L.rSlot*P.slotGap;
    // ── ROTOR × BODY operating point ──
    // system curve: Δp_needed(Q) = ½ρQ²(1/A_slot² + 1/A_throat²)  (series losses)
    const kSys = 0.5*RHO*(1/Math.pow(L.aSlot*1e-6,2) + 1/Math.pow(L.aThroat*1e-6,2));
    L.choke = L.aThroat/L.aSlot;   // needed by the rotor branches (pulse gain) before the choke rule below
    // innermost static surface offset from the body line: one closed shell
    L.noseOff = P.wall;
    // DOME SPLIT. A dome-filling rotor can never be threaded in through the spigot
    // bore, so on the one-piece-shell build the dome parts at its WIDEST station:
    // base (struts, spigot, joint) + cap, joined by a 3-start printed bayonet. The
    // rotor drops in from the top before the cap goes on.
    {
        let best = L.zSlot1 + 4, bestR = -1;
        for (let z = L.zSlot1 + 3; z <= L.zSlot1 + (P.bodyL - L.zSlot1)*0.75; z += 0.5){
            const r = rBody(z); if (r > bestR){ bestR = r; best = z; }
        }
        L.zDomeCut = best;
        // LAP LENGTH — the cap's straight bore, and the budget the whole joint lives inside. It was
        // pinned at 8 mm, and the twist-lock ate nearly all of it, which is why the cap had no
        // register band and nothing to telescope onto. Take what the taper allows instead: the bore
        // may only follow the narrowing shell by ~1 mm before it stops being the rotor's opening.
        {
            const wMinD = Math.max(1.0, P.wall*0.7), tgt = rBody(L.zDomeCut) - P.wall - 0.8;
            let lap = 12;
            while (lap > 3.5 && rBody(L.zDomeCut + lap) - wMinD < tgt) lap -= 0.5;
            L.domeLap = lap;
        }
        let band = 1e9;
        for (let z = L.zDomeCut; z <= L.zDomeCut + L.domeLap; z += 0.5) band = Math.min(band, rBody(z) - Math.max(1.0, P.wall*0.7));
        L.rDomeBore = Math.min(rBody(L.zDomeCut) - P.wall - 0.4, band);   // cap relief bore = the opening the rotor drops through
        L.rDomeCol = L.rDomeBore - 2.2;                                    // base collar outer face
        // The register band the cap telescopes onto: one printed clearance under the cap's bore.
        // Named here because it is the INNERMOST static surface inside the lap, so the rotor's
        // clearance envelope has to know about it (see rConf) — the shell wall is not the limit there.
        L.rDomeReg = L.rDomeBore - clamp(P.domeFit ?? 0.35, 0.2, 0.8);
        {
            const msg = 'dome splits at z ' + L.zDomeCut.toFixed(0) + ' (widest station): base + cap, 3-start bayonet, twist 60°, ' + '⌀' + (2*L.rDomeBore).toFixed(0) + ' opening ' + '—' + ' the rotor goes in from the TOP, then the cap drops on (3 lugs through the 3 gaps, any of 3 positions) and twists 60° to the stop';
            L.info.push(msg);
            diags.push(diag('MOTOR.DOME_SPLIT', 'info', 'zDomeCut', +L.zDomeCut.toFixed(0), msg));
        }
    }
    if (CROWNISH(P.rotorType)){
        // crown: the impeller spins INSIDE the dome, just above the slot — the
        // widest radius in the craft (beats the duct-limited impeller at the same
        // rpm, Δp ∝ r²) and the depression forms directly against the nose shell,
        // exactly where suction becomes thrust. Eye faces the tip: the apex plenum
        // is evacuated; discharge at the dome wall turns down into the duct.
        L.zCrown = L.zSlot1 + P.strutH + 2;   // main stage sits ABOVE the strut-gusset band
        // 1.0 mm tip band to the innermost static surface (shell, or panel ribs) — AND never wider
        // than the cap's opening less 0.7 mm, because a rotor that cannot be lowered through the
        // split is not a rotor. That used to hold by luck: the opening was computed after this line,
        // so nothing checked it until the audit, and a longer cap lap (which narrows the bore) broke it.
        const r2i = Math.max(10, Math.min(rBody(L.zCrown) - L.noseOff - 1.0, L.rDomeBore - 0.7));
        L.rCrown = r2i;
        const betaR = P.impBeta*Math.PI/180;
        const u2 = P.impRpm*TAU/60*r2i*1e-3;
        const sigma = clamp(1 - Math.sqrt(Math.sin(betaR))/Math.pow(P.impBladeN, 0.7), 0.4, 0.95);
        const A2 = TAU*r2i*1e-3*P.impB2*1e-3;
        const etaH = 0.75;
        const aP = RHO*etaH*sigma*u2*u2, bP = RHO*etaH*u2/(A2*Math.tan(betaR));
        // NESTED SHELLS (the egg-turbine architecture): concentric conformal shells
        // in series. Each shell is another surface pair the air is worked by —
        // heads ADD at the same flow, so Δp scales ~linearly with stage count while
        // rpm stays inside the motor's ceiling. Carryover/leakage costs ~12%/stage.
        const nStg = Math.max(1, Math.round(P.crownStages));
        let stgFac = 0;
        for (let s2 = 0; s2 < nStg; s2++) stgFac += Math.pow(0.88, s2);
        L.stgFac = stgFac;
        // SCREW EXTENSION: the rotor grows a helical tail out of the dome, down
        // through the slot into the duct — axial screw pumping in series with the
        // centrifugal dome stage. Heads add; the gradient spreads over the length.
        const rExt = Math.max(3, L.rd - 6.5);   // tail runs inside the bayonet/skirt hardware circle
        const uE = P.impRpm*TAU/60*rExt*1e-3;
        // tail head credited only for the strut-free band it can actually occupy
        L.effTail = clamp(Math.min(P.crownExt, P.strutH), 0, 60);
        L.dpScrew = L.effTail > 0 ? 0.5*RHO*uE*uE*0.5*clamp(L.effTail/60, 0, 1) : 0;
        if (P.crownExt > L.effTail + 1){
            const msg = 'screw tail ' + P.crownExt + ' mm exceeds the strut-free band (' + L.effTail.toFixed(0) + ' mm, hub plane → cage top) — the extra is clamped away; reduce Screw tail or raise Strut height';
            L.warn.push(msg);
            diags.push(diag('MOTOR.TAIL_BAND', 'warn', 'crownExt', P.crownExt, msg));
        }
        const aPn = aP*stgFac + L.dpScrew, bPn = bP*stgFac;
        L.Qop = (-bPn + Math.sqrt(bPn*bPn + 4*kSys*aPn))/(2*kSys);
        L.dpOp = aPn - bPn*L.Qop;
        L.impPowerW = L.dpOp*L.Qop/0.5;
        if (L.impPowerW > P.powerW){
            const s = Math.sqrt(P.powerW/L.impPowerW);
            L.Qop *= s; L.dpOp = kSys*L.Qop*L.Qop;
            const msg = 'crown wants ' + L.impPowerW.toFixed(1) + ' W at ' + P.impRpm.toLocaleString() + ' rpm — power-limited; effective rpm ~' + Math.round(P.impRpm*s).toLocaleString();
            L.warn.push(msg);
            diags.push(diag('MOTOR.POWER_LIMIT', 'warn', 'impRpm', +L.impPowerW.toFixed(1), msg));
            L.impPowerW = P.powerW;
            L.powerLimited = true;
        }
        L.Q = L.Qop;
        L.propTEffG = (L.dpOp*(L.aThroat*1e-6))/9.81e-3*0.85;
        L.vSlot = L.Q/(L.aSlot*1e-6);
        L.vThroat = L.Q/(L.aThroat*1e-6);
        L.dpCore = L.dpOp;   // the depression sits directly behind the shell
        // PULSED MODE: a constrained exhaust turns the core into a Helmholtz
        // oscillator — core compliance against throat inertance. The rotor pumps
        // into a springy volume, the throat slugs, and thrust arrives in pulses.
        // Unsteady exhaust carries more momentum than steady at the same mean flow.
        {
            const vCore = Math.PI*L.rd*L.rd*Math.max(5, L.zSlot0 - P.coneH)*1e-9;   // m³
            const lEff = (P.coneH + 0.85*L.rt)*1e-3;
            L.fPulse = (343/TAU)*Math.sqrt((L.aThroat*1e-6)/Math.max(1e-9, vCore*lEff));
            const bpf = P.impRpm/60*P.impBladeN;
            L.pulseLock = clamp(1 - Math.abs(bpf - L.fPulse)/Math.max(1, 0.35*L.fPulse), 0, 1);
            L.pulseGain = 1 + 0.18*L.pulseLock*clamp(1 - L.choke, 0, 1)/0.65;
            L.propTEffG *= L.pulseGain;
            if (L.pulseLock > 0.5){
                const msg = 'PULSED: blade-pass ' + Math.round(bpf) + ' Hz locks the ' + Math.round(L.fPulse) + ' Hz core resonance (constrained exhaust) — unsteady thrust ×' + L.pulseGain.toFixed(2) + '; expect an audible throb';
                L.info.push(msg);
                diags.push(diag('MOTOR.PULSE_LOCK', 'info', 'impRpm', Math.round(bpf), msg));
            } else {
                const msg = 'core resonance ' + Math.round(L.fPulse) + ' Hz vs blade-pass ' + Math.round(bpf) + ' Hz — tune Blades/RPM onto it for pulsed thrust (×' + (1 + 0.18*clamp(1 - L.choke, 0, 1)/0.65).toFixed(2) + ' available)';
                L.info.push(msg);
                diags.push(diag('MOTOR.PULSE_DETUNED', 'info', '', Math.round(L.fPulse), msg));
            }
        }
        if (u2 > 90){
            const msg = 'crown tip speed ' + u2.toFixed(0) + ' m/s — balance carefully; printed-rotor limit ~100 (CF blends comfortably higher)';
            L.warn.push(msg);
            diags.push(diag('MOTOR.TIP_SPEED', 'warn', 'impRpm', +u2.toFixed(0), msg));
        }
        if (P.impBladeN % P.strutN === 0){
            const msg = P.impBladeN + ' blades share a factor with ' + P.strutN + ' struts — rotor–stator resonance; use coprime counts';
            L.warn.push(msg);
            diags.push(diag('MOTOR.BLADE_STRUT_BEAT', 'warn', 'impBladeN', P.impBladeN, msg));
        }
        if ((P.vaneT || 1.6) < 1.2){
            const msg = 'blade thickness ' + (P.vaneT || 1.6).toFixed(1) + ' mm is under 3 extrusions on a 0.4 nozzle — the flights will print hollow or skip; 1.6 mm is the practical floor for a spinning part';
            L.warn.push(msg);
            diags.push(diag('MOTOR.BLADE_THIN', 'warn', 'vaneT', +(P.vaneT || 1.6).toFixed(1), msg));
        }
        {
            const msg = 'crown install: rotor drops in loose, motor bolts from below, shaft presses up into the hub (CA); spin-check before locking \u2014 full notes in README';
            L.info.push(msg);
            diags.push(diag('MOTOR.INSTALL', 'info', '', null, msg));
        }
        if (P.crownExt > 0){
            const hR = L.effTail + 24, rMean = (L.rd - 1.0 + r2i)/2;   // pitch of the tail that actually exists
            const pitchDeg = Math.atan2(hR/Math.max(0.02, P.crownWrap/360), TAU*rMean)*180/Math.PI;
            if (pitchDeg < 38){
                const msg = 'screw flight pitch ' + pitchDeg.toFixed(0) + '° — undersides overhang; LOWER Screw wrap or lengthen the tail (≥ 40° prints upright support-free)';
                L.warn.push(msg);
                diags.push(diag('MOTOR.FLIGHT_PITCH', 'warn', 'crownWrap', +pitchDeg.toFixed(0), msg));
            }
        }
        if (P.crownExt > 0){
            const msg = 'screw tail: ' + L.effTail.toFixed(0) + ' mm of helical flight below the dome (+' + L.dpScrew.toFixed(0) + ' Pa in series) — Δp spread over ' + (L.effTail + 20).toFixed(0) + ' mm, dP/dz ' + (L.dpOp/(L.effTail + 20)).toFixed(1) + ' Pa/mm';
            L.info.push(msg);
            diags.push(diag('MOTOR.TAIL_INFO', 'info', 'crownExt', +L.effTail.toFixed(0), msg));
        }
        {
            const msg = 'crown: tip ⌀' + (2*r2i).toFixed(0) + ' at ' + P.impRpm.toLocaleString() + ' rpm = ' + u2.toFixed(0) + ' m/s · ' + nStg + ' nested shell' + (nStg > 1 ? 's' : '') + ' ×' + stgFac.toFixed(2) + ' head · depression ' + L.dpOp.toFixed(0) + ' Pa directly against the nose skin · intake: 5-pillar window band rings the dome above the rotor (boundary-layer suction through the skin)';
            L.info.push(msg);
            diags.push(diag('MOTOR.CROWN_SUMMARY', 'info', '', +u2.toFixed(0), msg));
        }
    }
    // ── EJECTOR AUGMENTOR (P1: couple to the jet–air shear instead of wasting it) ──
    // a shroud ring below the throat: the exhaust jet entrains ambient air through
    // the annular gap and the mixed, slower, wider plume carries more momentum for
    // the same watts. Classic thrust augmentation, printed.
    if (P.augOn){
        const arR = Math.pow(P.augD/P.throatD, 2);
        const mixEff = clamp(P.augLen/(1.4*P.throatD), 0, 1);
        L.phi = 1 + 0.4*mixEff*(1 - Math.exp(-(arR - 1)/1.6));
        L.propTEffG *= L.phi;
        if (P.augD < P.throatD + 8){
            const msg = 'augmentor exit ⌀' + P.augD + ' leaves under 4 mm/side of entrainment gap — raise Aug exit ⌀';
            L.warn.push(msg);
            diags.push(diag('MOTOR.AUG_GAP', 'warn', 'augD', P.augD, msg));
        }
        const rSock8 = (L.rt + Math.max(P.wall, matFloor()) + 0.3) + (L.rd - L.rt - Math.max(P.wall, matFloor()) - 0.3)*Math.min(8, P.coneH)/P.coneH + Math.max(P.wall, matFloor());
        if (P.augD/2 + 0.6 < rSock8 + 1.2){
            const msg = 'augmentor shroud sits inside the stern socket cone — the pylons cannot clear it; raise Aug exit ⌀ past ' + Math.ceil(2*(rSock8 + 1.2)) + ' mm';
            L.warn.push(msg);
            diags.push(diag('MOTOR.AUG_SOCKET_CLASH', 'block', 'augD', P.augD, msg));
        }
        if (P.augD/2 > P.rMax){
            const msg = 'augmentor ⌀' + P.augD + ' is wider than the body — shrink it or grow R max';
            L.warn.push(msg);
            diags.push(diag('MOTOR.AUG_WIDE', 'warn', 'augD', P.augD, msg));
        }
        if (mixEff < 1){
            const msg = 'augmentor too short to finish mixing (' + P.augLen + ' mm < ' + Math.ceil(1.4*P.throatD) + ') — ×' + L.phi.toFixed(2) + ' only; lengthen it';
            L.warn.push(msg);
            diags.push(diag('MOTOR.AUG_SHORT', 'warn', 'augLen', P.augLen, msg));
        } else {
            const msg = 'ejector augmentor: exhaust entrains ambient through the ring gap — thrust ×' + L.phi.toFixed(2) + ' for the same watts';
            L.info.push(msg);
            diags.push(diag('MOTOR.AUG_INFO', 'info', '', Math.round(L.phi*100)/100, msg));
        }
    }
    // forward suction on the nose base annulus (outer body minus duct mouth),
    // capped at the derated thrust — the skin can re-route thrust, not mint it
    const aBase = Math.max(0, Math.PI*(L.rSlot*L.rSlot) - L.aDuct)*1e-6;
    L.suctionN = Math.min(L.dpCore*aBase, L.propTEffG*9.81e-3);
    L.suctionShare = clamp(L.suctionN/Math.max(1e-6, L.propTEffG*9.81e-3), 0, 1);
    // motor speed ceiling (honesty check): loaded rpm ≈ KV × V × 0.8
    L.rpmMax = P.kv*P.battV*0.8;
    const rotRpm = P.impRpm;
    if (rotRpm > L.rpmMax){
        const msg = 'rotor set to ' + rotRpm.toLocaleString() + ' rpm but the motor tops out ~' + Math.round(L.rpmMax).toLocaleString() + ' loaded (KV ' + P.kv + ' × ' + P.battV + ' V) — lower RPM or raise KV/voltage';
        L.warn.push(msg);
        diags.push(diag('MOTOR.RPM_CEIL', 'warn', 'impRpm', rotRpm, msg));
    }
    // exhaust-choke rule (P1c): throat must be the choke — 0.35–1.0× the slot
    L.choke = L.aThroat/L.aSlot;
    if (L.choke > 1.0){
        const msg = 'open loop: throat ' + L.aThroat.toFixed(0) + ' mm² > slot ' + L.aSlot.toFixed(0) + ' mm² — the core cannot hold its depression; shrink Throat or widen Slot';
        L.warn.push(msg);
        diags.push(diag('MOTOR.OPEN_LOOP', 'warn', 'throatD', +L.choke.toFixed(2), msg));
    } else if (L.choke < 0.35){
        const msg = 'throat chokes the intake (' + L.choke.toFixed(2) + '× slot < 0.35) — the prop starves; open the Throat';
        L.warn.push(msg);
        diags.push(diag('MOTOR.THROAT_STARVE', 'warn', 'throatD', +L.choke.toFixed(2), msg));
    } else {
        const msg = 'exhaust is the choke (' + L.choke.toFixed(2) + '× slot) — depression lives in the duct, atmosphere pushes the body ✓';
        L.info.push(msg);
        diags.push(diag('MOTOR.CHOKE_OK', 'info', '', +L.choke.toFixed(2), msg));
    }
    // fits & printability
    if (rBody(L.zSlot0) < L.rd + P.wall + 0.4){
        const msg = 'body too slim at the slot — duct wall breaks the surface; raise R max or lower Slot Z';
        L.warn.push(msg);
        diags.push(diag('MOTOR.SLOT_SLIM', 'warn', 'rMax', +rBody(L.zSlot0).toFixed(1), msg));
    }
    if (P.slotGap < 4){
        const msg = 'slot ' + P.slotGap + ' mm — boundary layer won\u2019t feed through; ≥ 4 mm';
        L.warn.push(msg);
        diags.push(diag('MOTOR.SLOT_GAP', 'warn', 'slotGap', P.slotGap, msg));
    }
    if (P.strutT < 1.8){
        const msg = 'struts ' + P.strutT.toFixed(1) + ' mm — motor torque will flex them; ≥ 2.0';
        L.warn.push(msg);
        diags.push(diag('MOTOR.STRUT_THIN', 'warn', 'strutT', +P.strutT.toFixed(1), msg));
    }
    const overhang = Math.atan2(P.rMax - L.rt - P.wall, P.slotZ)*180/Math.PI;
    if (overhang > 55){
        const msg = 'stern flank overhang ~' + overhang.toFixed(0) + '° — print stern exhaust-down with a brim, slow outer walls';
        L.warn.push(msg);
        diags.push(diag('MOTOR.OVERHANG', 'warn', '', +overhang.toFixed(0), msg));
    }
    // bed fit (P2S 256³ printer)
    {
        const sternH = L.zSlot0, noseH = P.bodyL - L.zSlot1, dia = 2*P.rMax;
        if (dia > 250){
            const msg = 'body ⌀' + dia.toFixed(0) + ' mm exceeds a 256 mm bed — reduce R max';
            L.warn.push(msg);
            diags.push(diag('MOTOR.BED_DIA', 'block', 'rMax', +dia.toFixed(0), msg));
        }
        if (noseH > 250){
            const msg = 'nose ' + noseH.toFixed(0) + ' mm tall exceeds a 256 mm printer — shorten Length';
            L.warn.push(msg);
            diags.push(diag('MOTOR.BED_HEIGHT', 'block', 'bodyL', +noseH.toFixed(0), msg));
        }
        {
            const msg = 'bed fit: stern ⌀' + dia.toFixed(0) + '×' + sternH.toFixed(0) + ' · nose ⌀' + dia.toFixed(0) + '×' + noseH.toFixed(0) + ' mm — each prints separately on the P2S 256³ bed';
            L.info.push(msg);
            diags.push(diag('MOTOR.BED_FIT', 'info', '', null, msg));
        }
    }
    if (L.zSlot0 - 13 < P.coneH){
        const msg = 'twist joint needs 13 mm of straight duct above the cone seat — raise Slot Z or shorten Cone';
        L.warn.push(msg);
        diags.push(diag('MOTOR.JOINT_STRAIGHT', 'warn', 'coneH', P.coneH, msg));
    }
    {
        const msg = 'assembly: cone drops in at ANY rotation \u2014 nothing on it is wider than the ramp opening \u2192 nose in (pilot cone centres it) until its SPIGOT RIM bottoms 360\u00b0 on the cone flange (hard stop; dot on chevron) \u2192 twist ~70\u00b0 CW until the dot meets the bar: the wedge clamps everything \u2014 full notes in README';
        L.info.push(msg);
        diags.push(diag('MOTOR.ASSEMBLY', 'info', '', null, msg));
    }
    L.hubR = P.outrunner ? P.motorD/2 + 4 : P.motorD/2 + P.hubWall;
    if (P.outrunner){
        if (L.rd*2 < P.motorD + 24){
            const msg = 'duct ⌀' + P.ductD + ' leaves < 12 mm annulus around the ⌀' + P.motorD + ' spinning can — flow starves; enlarge Duct ⌀';
            L.warn.push(msg);
            diags.push(diag('MOTOR.ANNULUS', 'warn', 'ductD', P.ductD, msg));
        } else {
            const msg = 'outrunner mount: 40.3 mm cross plate, 4 mm thick, ⌀8.2 centre bore, 4 printed M3 holes (16 / 19.5 mm pattern — bolt straight on, no drilling); can spins BELOW the plate, prop below the can';
            L.info.push(msg);
            diags.push(diag('MOTOR.MOUNT', 'info', '', null, msg));
        }
    }
    // SPIGOT wall radius (was the floating "skirt"). rd−3.0 puts the wall 0.4 mm
    // inside the ramp-ledge opening so it passes freely, and puts its 2.2 mm
    // section exactly over the cone-flange annulus it presses on. The running
    // fit in the bore is now the PILOT band at the spigot's top, not the wall.
    L.hubSkirtR = L.rd - 3.0;
    L.rPilot = L.rd - Math.max(0.4, P.fitClear);
    // The cone flange top and the nose spigot rim are the SAME annulus and must be
    // derived once: outer = hubSkirtR, inner = the duct bore less a 2.2 mm wall, but
    // never above the throat line and never inverted (a fat throat used to push the
    // inner radius PAST the outer one, which built an inside-out cone + a spigot in
    // two disconnected pieces).
    L.rFlangeOut = L.hubSkirtR;
    L.rFlangeIn = Math.min(Math.max(L.rd - 5.2, L.rt + 1), L.rFlangeOut - 1.2);
    {   // the nose shell has to be WIDER than the joint it caps. A very blunt nose
        // profile pinches the body at the slot and puts the dome wall radially
        // inside the spigot, so nothing can tie them and the nose exports loose.
        const rShellIn = rBody(L.zSlot1) - P.wall;
        if (rShellIn < L.rFlangeOut + 1.0){
            const msg = 'nose is narrower than the joint at the slot: shell bore ⌀' + (2*rShellIn).toFixed(0)
                + ' vs joint ⌀' + (2*L.rFlangeOut).toFixed(0) + ' — lower Nose fullness, raise R max, or move Slot Z toward the widest station';
            L.warn.push(msg);
            diags.push(diag('MOTOR.JOINT_NARROW', 'block', 'rMax', +rShellIn.toFixed(0), msg));
        }
    }
    {   // the cone is installed DOWN the duct, so its widest point must pass the ramps
        const tSj = Math.max(P.wall, matFloor()), rConeBase = L.rt + tSj + 0.3;
        if (rConeBase > L.rd - 3.0){
            const maxThroat = 2*(L.rd - 3.3 - tSj);
            const msg = 'throat ⌀' + P.throatD.toFixed(0) + ' is too big for the twist joint: the cone seats at r ' + rConeBase.toFixed(1) + ' but the ramp opening is r ' + (L.rd - 2.6).toFixed(1) + ' — the cone cannot be dropped down the duct. Throat ⌀ ≤ ' + maxThroat.toFixed(0) + ' mm, or enlarge Duct ⌀ to ' + (2*(L.rt + 3.3 + tSj)).toFixed(0) + ' mm';
            L.warn.push(msg);
            diags.push(diag('MOTOR.THROAT_JOINT', 'block', 'throatD', P.throatD, msg));
        }
    }
    // rotor plane must exist for every consumer (optimizer mass eval, exports),
    // not just the preview — an undefined zProp poisoned the impeller solids
    // SHAFT DIRECTION. The crown rotor lives ABOVE the motor in the dome; every
    // other rotor hangs BELOW it in the duct. The motor ghost, the cartridge and
    // the shaft-reach check all read these, so they can't disagree again.
    L.rotorAbove = CROWNISH(P.rotorType);
    // The cartridge plate is the DATUM and the motor hangs off its bolt face. These
    // used to be two unrelated formulas — the motor anchored to the slot, the plate
    // to the spigot rim — so the can floated above the plate it was supposed to bolt
    // to, and a short coreless could miss the plate entirely and export as two loose
    // pieces. Now there is one chain: rim — receiver — plate — motor — shaft — rotor.
    L.zLock = (L.zSlot0 - 9.6) + 6.0;                                     // receiver plane, reachable from the rim
    L.plateT = (P.outrunner && P.mountStyle === 'cross') ? 4 : 3;
    L.zPlate0 = L.zLock - L.plateT; L.zPlate1 = L.zLock;
    // ══ MOTOR BACKING DISC ══
    // The screws pass THROUGH the mounting surface and thread into the can's own tapped holes;
    // there is no approaching from the can's side, because the can is in the way. That makes the
    // surface's thickness a hard constraint, not a style choice — and it is why bolting the can
    // straight to a 3 mm plate was wrong: the screw would have to be inserted from inside an
    // already-assembled cartridge. So the can bolts to a thin symmetric disc on the bench, and the
    // disc snaps into the plate. The disc has no near or far face: the holes go straight through,
    // so one disc serves either motor, either way up.
    L.tDisc = 1.4;                                    // 3-4 perimeters on a 0.4 nozzle
    L.screwNeed = L.tDisc + 2.0;                      // through the disc + 2 mm of thread in the can
    // PRONG KEYWAY — 2.6 × 6.0 mm. It was 1.6 × 3.2: a 4.6 mm² post standing ~4 mm proud of the
    // plate, taking the motor's whole reaction torque through a layer line, and they broke off.
    // 2.6 × 6.0 is 15.6 mm² (3.4×) and stubby rather than slender. The disc pays nothing for the
    // deeper notch — its material inboard of the notch floor is continuous all the way round.
    L.dNotch = 2.6; L.wNotch = 6.0;                   // radial depth, chord width
    // The radial dimensions are deliberately NOT derived here: L.sternMotorD is chosen further down,
    // so sizing the disc at this point silently fits it to the nose can alone and lets the larger
    // stern can overhang its own backing. They are derived once both cans are known.
    if (P.outrunner){
        L.zMotBot = L.rotorAbove ? L.zPlate1 + L.tDisc : L.zPlate0 + 3 - P.motorL - 2 - L.tDisc;   // bolts to the DISC face, which sits on the plate
        L.zMotTop = L.zMotBot + P.motorL + 2;
    } else {
        L.zMotBot = L.zPlate0 - 2;                                        // tube straddles the plate: cartridge is always one piece
        L.zMotTop = L.zMotBot + P.motorL + 2;
    }
    {   // the motor must BEAR on its own plate, not float near it
        const bolt = P.outrunner ? (L.rotorAbove ? L.zMotBot : L.zMotTop - 3) : null;
        if (bolt !== null){
            // The can bolts to the DISC, and the disc sits on the plate — so the bolt face is one
            // disc thickness off the plate BY DESIGN. Measuring against the plate made a correct
            // datum read as a 1.4 mm air gap the moment the disc was introduced.
            const face = (L.rotorAbove ? L.zPlate1 + L.tDisc : L.zPlate0 - L.tDisc);
            if (Math.abs(bolt - face) > 0.05){
                const msg = 'motor bolt face z ' + bolt.toFixed(1) + ' does not meet the backing-disc face z '
                    + face.toFixed(1) + ' \u2014 the screws would span air';
                L.warn.push(msg);
                diags.push(diag('MOTOR.BOLT_FACE', 'block', 'motorL', +bolt.toFixed(1), msg));
            }
        } else if (L.zMotBot > L.zPlate0 + 0.01 || L.zMotTop < L.zPlate1 - 0.01){
            const msg = 'motor tube (z ' + L.zMotBot.toFixed(1) + '\u2013' + L.zMotTop.toFixed(1) + ') misses the cartridge plate (z ' + L.zPlate0.toFixed(1) + '\u2013' + L.zPlate1.toFixed(1) + ') \u2014 the cartridge would print as two loose pieces';
            L.warn.push(msg);
            diags.push(diag('MOTOR.TUBE_MISS', 'block', '', +L.zMotBot.toFixed(1), msg));
        }
        // the real constraint is RADIAL, not axial: the can rises into the open dome
        // cavity, which is fine, but the cartridge that carries it has to pass the
        // spigot bore on the way in.
        const rCart = P.outrunner ? Math.max(P.motorD/2, L.rimNom || 0) : P.motorD/2 + P.hubWall;
        if (rCart > L.rFlangeIn - 0.6){
            const msg = 'motor ' + '⌀' + P.motorD + ' + its holder (r ' + rCart.toFixed(1) + ') will not pass the spigot bore ⌀' + (2*L.rFlangeIn).toFixed(0) + ' \u2014 enlarge Duct ⌀ or fit a smaller can';
            L.warn.push(msg);
            diags.push(diag('MOTOR.CAN_BORE', 'block', 'motorD', P.motorD, msg));
        }
    }
    {
        const tSc0 = Math.max(P.wall, matFloor());
        const sock0 = L.rt + tSc0 + 0.3;
        const slope0 = (L.rd - L.rt - tSc0 - 0.3)/Math.max(1, P.coneH);
        const zFT0 = L.zSlot0 - 9.6 + 0.25;
        L.zConeK = clamp((L.rFlangeOut - sock0)/Math.max(0.05, slope0), 2, zFT0 - 3);
        // the printed inner wall, exact: rt at the seat rising to the flange bore at zConeK,
        // then vertical. Anything above zConeK simply runs at the bore.
        // The duct's own printed inner wall. This was the CONE's bore; with the cone gone the stern's
    // socket line is what the screw actually runs inside, so the clamp follows a real surface.
    L.coneInnerR = z => { const tS = Math.max(P.wall, matFloor());
        return (L.rt + tS + 0.3) + (L.rd - L.rt - tS - 0.3)*clamp(z/Math.max(0.05, P.coneH), 0, 1); };
    }
    layoutStern(P, L, diags);
    layoutRam(P, L, diags);
    layoutSternMatch(P, L, diags);
    {
        const etaB = clamp(P.ramEta, 0.1, 0.98);
        L.aBore = Math.PI*Math.pow((L.rFlangeIn || 0)*1e-3, 2);          // m²
        L.kGen = kGenOf(L.rFlangeIn || 0, etaB);                          // gen W = kGen · v³
    }
    layoutBench(P, L, diags);
    // the exact face the shaft leaves the can from — not an estimate; the ghost
    // draws from these same numbers
    const sL0 = P.motorShaftL || 5;
    L.zShaftFace = L.rotorAbove
        ? (P.outrunner ? L.zMotTop : L.zMotBot + 1 + P.motorL)
        : (P.outrunner ? L.zMotTop - 3 - P.motorL : L.zMotBot + 1);
    // rotors BELOW the motor hang off the shaft tip: place them so 3 mm of shaft is
    // buried in the hub. (The old formula put the prop 1 mm PAST the tip — there was
    // nothing to press it onto.)
    // A rotor has to sit ON THE SHAFT. The crown's reference plane used to be
    // zSlot1 + strutH + 2 — an arbitrary offset that walked away from the motor as
    // strut height grew, until the shaft could not reach the hub at all. Its hub
    // bottom is now pinned 2 mm above the shaft face (3 mm of shaft inside the
    // hub with a 5 mm shaft) and the flights grow UP into the dome from there.
    L.zRotorHub = L.zShaftFace + 2;
    L.zCrownRef = L.zRotorHub + P.crownExt;   // rotor build/ghost origin
    {   // does the shaft physically reach the rotor, with something left to grip?
        const face = L.zShaftFace;
        const gap = L.rotorAbove ? L.zRotorHub - face : face - L.zRotorHub;
        const grip = sL0 - gap;
        if (grip < 2.5){
            const msg = 'shaft too short: ' + (P.motorShaftL || 5).toFixed(1) + ' mm spans a ' + gap.toFixed(1)
                + ' mm gap to the rotor hub, leaving ' + grip.toFixed(1) + ' mm of engagement (need \u2265 2.5) \u2014 '
                + (L.rotorAbove ? 'lower Strut height or Screw tail so the rotor sits closer' : 'raise Slot Z') + ', or fit a longer-shaft motor';
            L.warn.push(msg);
            diags.push(diag('MOTOR.SHAFT_SHORT', 'block', 'motorShaftL', +(P.motorShaftL || 5).toFixed(1), msg));
        }
    }
    // the clamp can push the prop plane UP into the strut cage when the motor+shaft
    // stack doesn't fit between slot and cone — that's an infeasible config, not
    // something to render silently
    {   // material guidance that depends on THIS build, not generic spool advice
        const printedRotor = true;   // this build always prints a rotor
        if (P.mat === 'abs-cf'){
            const msg = 'ABS-CF: enclosure required, fan off or near-off (layer adhesion is what you are buying), hardened nozzle · ~95 °C service · allow 0.5\u20130.7% shrink and test the rotor hub bore on a coupon first';
            L.info.push(msg);
            diags.push(diag('MOTOR.MAT_ABS', 'info', 'mat', null, msg));
        } else if (P.mat === 'pa-cf'){
            const msg = 'PA-CF: dry before AND during printing, hardened nozzle · toughest and hottest (~150 °C) of the list';
            L.info.push(msg);
            diags.push(diag('MOTOR.MAT_PA', 'info', 'mat', null, msg));
            if (printedRotor){
                const msg2 = 'PA-CF is hygroscopic IN SERVICE: ~0.3% growth on a ' + (2*(L.rd - 3)).toFixed(0) + ' mm rotor is ~' + (0.003*(L.rd - 3)).toFixed(2) + ' mm on radius \u2014 it can grow into the duct. ABS-CF is the dimensionally stable choice at this tip clearance';
                L.warn.push(msg2);
                diags.push(diag('MOTOR.MAT_PA_HYGRO', 'warn', 'mat', Math.round(0.003*(L.rd - 3)*100)/100, msg2));
            }
        } else if (P.mat === 'pla' && printedRotor){
            const msg = 'plain PLA rotor: Tg ~60 °C and the motor sits under the hub \u2014 the bore creeps and the rotor walks up the shaft. Fit-check only; print the flying rotor in ABS-CF or PETG-CF';
            L.warn.push(msg);
            diags.push(diag('MOTOR.MAT_PLA', 'warn', 'mat', null, msg));
        }
    }
    // Both cans are known by here, so ONE disc is sized to the larger of them and serves either
    // motor — which is the whole point of making it symmetric.
    // Per-side, not shared. One disc sized to the larger can and drilled to the nose can's circle
    // fitted neither motor properly: the smaller can got an oversized backing, and the stern can got
    // a hole pattern that was simply the wrong one.
    // DISC RIM = 4.0 mm outside the can, not 2.6. The prong bites this rim, and with 2.6 mm the
    // notch floor landed exactly on the can's own OD — so a hook deep enough to hold anything
    // reached in UNDER the spinning bell, and a notch deep enough for a stiff prong left no rim at
    // all. The extra 1.4 mm is what buys a 2.6 mm keyway AND a lip over solid disc material.
    L.rDiscN = P.motorD/2 + 4.0;
    L.dNotchAsk = L.dNotch;
    L.rDiscS = L.sternActive ? (L.sternMotorD || P.motorD)/2 + 4.0 : L.rDiscN;
    L.rCanMax = Math.max(P.motorD, L.sternActive ? (L.sternMotorD || 0) : 0)/2;
    L.rDisc = Math.max(L.rDiscN, L.rDiscS);        // the plate must carry whichever is larger
    {   // KEYWAY DEPTH, solved per side and then shared (one prong geometry, two discs). Two limits,
        // both real: the notch floor must stay 0.7 mm OUTSIDE its own can (a hook inboard of that is
        // a hook under the bell), and 0.9 mm of disc must survive between the bolt holes and the
        // floor. A small can gets a shallower keyway rather than a disc cut into three pieces.
        const slack = (rD, bc, hole, canR) => Math.min(rD - (canR + 0.7),
                                                       rD - (bc/2 + (hole + 0.15)/2) - 0.9);
        let s = slack(L.rDiscN, P.mountBC, P.mountHole, P.motorD/2);
        if (L.sternActive) s = Math.min(s, slack(L.rDiscS, L.sternMountBC, L.sternMountHole, (L.sternMotorD || P.motorD)/2));
        L.dNotch = clamp(s, 1.2, L.dNotchAsk);
        if (L.dNotch < L.dNotchAsk - 0.05){
            const msg = 'prong keyway trimmed ' + L.dNotchAsk.toFixed(1) + ' \u2192 ' + L.dNotch.toFixed(1)
                + ' mm deep: the \u2300' + (2*Math.min(L.rDiscN, L.rDiscS)).toFixed(1)
                + ' disc has no more rim to give between its bolt circle and its can.';
            L.info.push(msg);
            diags.push(diag('MOTOR.KEYWAY_TRIM', 'info', '', +L.dNotch.toFixed(1), msg));
        }
    }
    L.rNotchFloor = L.rDisc - L.dNotch;
    L.rNotchFloorN = L.rDiscN - L.dNotch;
    L.rNotchFloorS = L.rDiscS - L.dNotch;
    {   // the bore is the one number that decides press-fit vs drill-it-out, so name it explicitly
        const bd = P.shaftD + clamp(P.shaftFit, -0.1, 0.4);
        {
            const msg = 'rotor shaft bore: ⌀' + bd.toFixed(2) + ' modelled on a ⌀' + P.shaftD
            + ' shaft (' + (P.shaftFit >= 0 ? '+' : '') + P.shaftFit.toFixed(2) + ' allowance) × '
            + ((P.motorShaftL || 5) + 0.6).toFixed(1) + ' mm deep, BLIND with a flat bottom — the seat sets '
            + 'the rotor height, so it lands the same every time and needs no drilling. 45° lead-in at the mouth '
            + 'centres the shaft on entry. ' + (P.shaftFit <= 0.02
                ? 'At this allowance FDM shrinkage gives a genuine interference fit: warm the hub or press with an arbor, do not hammer.'
                : P.shaftFit <= 0.12 ? 'Snug: expect to press it, and add a drop of CA if it creeps.'
                : 'This is a SLIP fit — it will not hold torque without CA or a set screw. Drop Bore fit toward 0 for a press.');
            L.info.push(msg);
            diags.push(diag('MOTOR.SHAFT_BORE', 'info', 'shaftFit', +bd.toFixed(2), msg));
        }
    }
    if (P.outrunner && P.mountStyle === 'micro'){
        const msg = 'micro outrunner mount: the bolt plate is INTEGRAL to the nose base — nothing removable in the motor load path. Each can bolts to its own ⌀'
            + (2*L.rDisc).toFixed(0) + ' × ' + L.tDisc.toFixed(1)
            + ' mm symmetric backing disc (3 ⌀' + P.mountHole.toFixed(1) + ' holes straight through on the ⌀'
            + P.mountBC.toFixed(1) + ' circle), then the can+disc pair snaps under 3 hooked prongs — one motor on each face of the plate. Print STL motor disc TWICE; it is symmetric, so one file serves both.';
        L.info.push(msg);
        diags.push(diag('MOTOR.MICRO_MOUNT', 'info', '', null, msg));
    }
    if (P.outrunner){
        const msg = 'motor mounting: each can bolts to a ⌀' + (2*L.rDisc).toFixed(0) + ' × '
            + L.tDisc.toFixed(1) + ' mm backing disc — 3 ⌀' + P.mountHole + ' holes straight through on the '
            + P.mountBC + ' mm circle, so the screw passes the disc and takes '
            + (L.screwNeed - L.tDisc).toFixed(1) + ' mm of thread in the can. Use screws '
            + L.screwNeed.toFixed(1) + '–' + (L.screwNeed + 1.5).toFixed(1)
            + ' mm long: shorter cannot reach, longer bottoms out. The disc is SYMMETRIC (no near or far face) '
            + 'and notched in 3 places; it snaps under 3 hooked prongs on the plate, one motor each side. '
            + 'Assemble can+disc in your hand, then snap the pair in — never a screwdriver inside the nose.';
        L.info.push(msg);
        diags.push(diag('MOTOR.MOUNTING', 'info', '', null, msg));
    }
    const sfxP = (L.rDomeBore ? ' \u00b7 nose CAP rim-down, opening on the bed: 3-start bayonet, ~50\u00b0 flanks, NO supports' : '')
        + ' \u00b7 rotor prints upright, support-free if flight pitch \u2265 40\u00b0' + (P.augOn ? ' \u00b7 augmentor separate, ring-down' : '') + ' \u00b7 cone: brim \u2014 full notes in README';
    {
        const msg = 'print: stern exhaust-UP as exported (flipped: ZERO supports) \u00b7 nose tip-up: 3 walls, 10% gyroid, 4 top layers, min layer time 8 s \u2014 NO slicer supports (break-away rings built in; solid tip plug above z ' + Math.round(L.zPlug || 0) + ' is in the STL \u2014 the old 0% infill/no-top-layers recipe is what shredded the tip)' + sfxP;
        L.info.push(msg);
        diags.push(diag('MOTOR.PRINT', 'info', '', null, msg));
    }
    L.diags = diags;
    L.fidelity = 'L1';
    return L;
}

export { sternConeClash, rotorNoseClash, computeLayout };
