// The regenerative stern stage: the stern can's datum chain, the conformal screw tip,
// the fit gates, and the matched-speed / generator-match physics. Two functions so the
// ram-scoop block can keep its original position between them.
import { TAU, clamp } from '../../lib/math.js';
import { RHO, matFloor } from '../params.js';
import { MOTORS, motorDims, findMotorPairs, pickSternCan } from '../catalog.js';
import { diag } from '../../core/diagnostics.js';

export function layoutStern(P, L, diags){
    L.sternActive = P.sternOn && P.rotorType === 'regen';   // the stern stage IS the regenerative engine's second half; no other rotor type gets one
    if (L.sternActive){
        // STERN TURBINE. A second can snaps into a socket on the UNDERSIDE of the same
        // lock plate, facing down, driving an impeller in the exhaust bore. Same datum
        // chain continued downward: plate — socket — shaft — stern rotor.
        // SAME MOTOR AT BOTH ENDS. You buy two of one part; the stern stage is not a
        // different can. Dimensions come from the nose motor, and for an outrunner the
        // stern mount is the SAME bolt plate mirrored under the lock plate — a press-fit
        // socket would clamp the spinning bell.
        // Chosen SEPARATELY from the nose can — auto-matched by default. Slaving the two
        // made a correct match impossible: they are opposite machines on one shaft line.
        const rpmS0 = P.sternRpm > 0 ? P.sternRpm : P.impRpm;
        const MATCH = pickSternCan(rpmS0, P.battV, L.rFlangeIn);
        L.sternMatch = MATCH;
        L.sternAuto = (P.sternSel || 'auto') === 'auto';
        const can = (L.sternAuto && MATCH.best) ? motorDims(MATCH.best.m)
                  : { motorD: P.sternMotorD, motorL: P.sternMotorL, kv: P.sternKv,
                      mountBC: P.mountBC, mountHole: P.mountHole, bossD: P.bossD, dimTier: 'manual' };
        L.sternMotorL = can.motorL; L.sternMotorD = can.motorD; L.sternKvUsed = can.kv;
        L.sternMountBC = can.mountBC || P.mountBC;
        L.sternMountHole = can.mountHole || P.mountHole;
        // 0 is a REAL value here — a flat base needs no boss relief — so `||` would discard it and
        // hand the disc a ⌀4.6 pocket the can does not have.
        L.sternBossD = can.bossD != null ? can.bossD : P.bossD;
        L.sternDimTier = can.dimTier || 'estimated';
        L.sternTotalH = can.totalH || (can.motorL + (can.motorShaftL || 0));
        L.sternCanName = (L.sternAuto && MATCH.best) ? MATCH.best.m.name : 'manual';
        // Same datum discipline as the nose motor: the stern can hangs off the face it
        // actually bolts/presses to. An outrunner bolts to the MIRRORED plate, whose outer
        // face is a full plate thickness below zPlate0; a coreless presses into a socket
        // that starts at zPlate0. Using zPlate0 for both put the rotor hub a plate
        // thickness up, inside the motor it is supposed to hang below.
        L.sternBolt = P.outrunner ? L.zPlate0 - L.plateT : L.zPlate0;
        L.zSternSock = L.sternBolt - (L.sternMotorL + 2);
        L.zSternFace = L.sternBolt - L.sternMotorL - 1;
        L.zSternHub  = L.zSternFace - 2;
        // The screw is an active CAPTURE device: it should own the whole exit annulus, because
        // what it can take is set by the area it intercepts. So the bore fills it by default and
        // the slider is only a deliberate reduction — the previous rule made a saved sternTipD of
        // 20 mm (the slider's own floor, almost certainly never chosen on purpose) silently cap the
        // screw at half the bore. The achieved ⌀ is written back so the slider states the truth.
        const clrS = Math.max(1.0, clamp(P.eggClear, 0.4, 1.5));   // floored: see sternConeClash resolution
        L.sternClr = clrS;
        L.sternTipR = z => {
            const wall = L.coneInnerR(z) - clrS;
            return (P.sternFill !== false) ? wall : Math.min(P.sternTipD/2, wall);
        };
        L.rSternTip = L.sternTipR(L.zSternHub);   // widest station, for reporting
        {   // measured over the whole span against the printed wall — the cap ratio read 98%
            // while the flight actually sat 1.8-2.3 mm inside the converging section.
            let worst = 1, gapMin = 1e9, gapMax = -1e9;
            for (let z = 0.5; z <= Math.max(1, L.zConeK) + 6; z += 0.5){
                const wall = L.coneInnerR(z), tip = L.sternTipR(z);
                if (wall > 1e-6){ const f = tip/wall; if (f < worst) worst = f; }
                const g = wall - tip; if (g < gapMin) gapMin = g; if (g > gapMax) gapMax = g;
            }
            L.sternFillPct = 100*worst;
            L.sternTipGap = [gapMin, gapMax];
        }
        // stern rotor axial height: as much as the space allows, floored at 3 mm, and the
        // hub is then lifted so the rotor sits ON TOP of the remaining room rather than
        // hanging past the cone
        const roomRaw = L.zSternHub - P.coneH;
        L.sternHt = clamp(roomRaw - 1.5, 3, 8);
        // THE MOTOR SETS THE MINIMUM. The hub used to be LIFTED to coneH + sternHt + 1.5 when the
        // room ran out — which pushed it up THROUGH the can it hangs under, so the rotor and the
        // motor occupied the same space. Now that the can is an explicit input, its length sets a
        // FLOOR on the stack instead: the hub stays under the motor face where it belongs, and
        // the shortfall is reported as the dimension to change. The optimizer honours warnings
        // and searches coneH, so it can resolve this rather than shipping an overlap.
        L.sternNeedZ = L.sternMotorL + 3 + 3 + 1.5;      // can + face/hub gaps + min rotor + clearance
        L.sternRoomZ = L.sternBolt - P.coneH;
        if (L.sternRoomZ < L.sternNeedZ){
            const short = L.sternNeedZ - L.sternRoomZ;
            const overhead = L.sternNeedZ - L.sternMotorL;          // the fixed gaps + min rotor
            const canMax = L.sternRoomZ - overhead;                 // longest can that fits as-is
            const coneMax = L.sternBolt - L.sternNeedZ;             // cone that fits THIS can
            // Name only the levers that can actually close the gap, with the number each needs.
            // A "lower Cone height" instruction is useless when even coneH 4 leaves a shortfall.
            const fixes = [];
            if (coneMax >= 4) fixes.push('lower Cone height to \u2264 ' + coneMax.toFixed(0) + ' mm');
            if (canMax >= 7) fixes.push('fit a can no longer than ' + canMax.toFixed(0) + ' mm');
            fixes.push('raise Slot Z by ' + short.toFixed(0) + ' mm'
                + (coneMax < 4 && canMax < 7 ? ' — the only lever with enough range here' : ''));
            const msg = 'stern stack does not fit: the \u2300' + L.sternMotorD.toFixed(1) + '\u00d7'
                + L.sternMotorL.toFixed(1) + ' can needs ' + L.sternNeedZ.toFixed(1)
                + ' mm below the lock plate and there is ' + L.sternRoomZ.toFixed(1)
                + ' — short by ' + short.toFixed(1) + ' mm, so the rotor would sit inside the motor. '
                + fixes.join(', or ');
            L.warn.push(msg);
            diags.push(diag('MOTOR.STERN_FIT', 'block', 'sternMotorL', +L.sternNeedZ.toFixed(1), msg));
        }
        const room = L.zSternHub - P.coneH;
        if (L.zSternHub > L.sternBolt - 2){
            const msg = 'no room for the stern stage: after auto-fitting the rotor to its ' + L.sternHt.toFixed(1)
                + ' mm minimum it still needs z ' + L.zSternHub.toFixed(1) + ', above the motor face at ' + L.sternBolt.toFixed(1)
                + ' \u2014 the duct simply is not long enough between cone (z ' + P.coneH + ') and lock plate (z ' + L.zPlate0.toFixed(1) + ').'
                + ' Raise Slot Z by ' + Math.ceil(L.zSternHub - L.sternBolt + 2) + ' mm, cut Cone height by the same,'
                + ' or fit a motor shorter than ' + Math.max(0, P.motorL - Math.ceil(L.zSternHub - L.sternBolt + 2)).toFixed(0) + ' mm';
            L.warn.push(msg);
            diags.push(diag('MOTOR.STERN_ROOM', 'block', 'slotZ', +L.zSternHub.toFixed(1), msg));
        }
        // Only a DELIBERATE cap that overshoots the bore is worth reporting. When the screw is
        // bore-filling, the trim is the intended behaviour, and this warned about its own design
        // using a stale 0.6 mm constant instead of the real clearance.
        if (P.sternFill === false && P.sternTipD/2 > L.coneInnerR(L.zSternHub) - clrS){
            const msg = 'stern rotor ⌀' + P.sternTipD + ' will not turn in the ⌀' + (2*L.rFlangeIn).toFixed(0)
                + ' exhaust bore ⌀\u2014 trimmed to ⌀' + (2*L.rSternTip).toFixed(0);
            L.warn.push(msg);
            diags.push(diag('MOTOR.STERN_BORE', 'block', 'sternTipD', P.sternTipD, msg));
        }
        if (L.sternMotorD/2 + P.hubWall > L.rFlangeIn - 1){
            const msg = 'stern can ⌀' + L.sternMotorD + ' + socket wall will not pass the exhaust bore ⌀' + (2*L.rFlangeIn).toFixed(0);
            L.warn.push(msg);
            diags.push(diag('MOTOR.STERN_CAN_BORE', 'block', 'sternMotorD', +L.sternMotorD, msg));
        }
        if (P.sternBladeN % P.impBladeN === 0 || P.impBladeN % P.sternBladeN === 0){
            const msg = 'stern blades ' + P.sternBladeN + ' and nose blades ' + P.impBladeN + ' share a factor — the two rotors will beat against each other; use coprime counts';
            L.warn.push(msg);
            diags.push(diag('MOTOR.STERN_BLADE_BEAT', 'warn', 'sternBladeN', P.sternBladeN, msg));
        }
        {
            const msg = 'stern turbine: ⌀' + L.sternMotorD + '\u00d7' + L.sternMotorL + (P.outrunner ? ' can \u2014 chosen independently of the nose can (opposite job: it must MAKE volts, not reach rpm), bolted to its own backing disc which snaps into the prongs on the plate\u2019s stern face; its bell spins clear below' : ' coreless can pressed into a socket under the lock plate') + ', rotor ⌀' + (2*L.rSternTip).toFixed(0)
            + ' at z ' + L.zSternHub.toFixed(0) + ' — a CONTROLLABLE exhaust choke (brake it to deepen the core, drive it to vent). '
            + 'Braking energy is recoverable, but it is recovered throttling loss, not new thrust: at zero flow the depression is total and thrust is zero.';
            L.info.push(msg);
            diags.push(diag('MOTOR.STERN_INFO', 'info', '', null, msg));
        }
        // Advisory, and it belongs HERE. Pushed from buildBody it was wrong three ways at once:
        // computeLayout no longer owned its own warnings so the layout and the panel disagreed, every
        // rebuild appended another copy to a reused layout (1 -> 2 -> 3 ...), and since warn.length
        // === 0 is the optimizer's feasibility test an advisory silently vetoed candidates — with no
        // search variable able to clear it, since none of them touches the can selection.
        {   // WHICH TIER? A guessed bolt circle reads exactly like a measured one, and that is how
            // ⌀8.5/⌀4.6 survived on a can that is actually 6.6/9.2.
            const tier = P.dimTier || 'estimated';
            {
                const msg = 'motor dimensions: ' + tier.toUpperCase() + ' \u2014 ' + (P.dimSrc || 'no source recorded')
                + '. Can \u2300' + P.motorD + '\u00d7' + P.motorL + ' mm plus ' + P.motorShaftL + ' mm of shaft ('
                + (P.motorTotalH || (P.motorL + P.motorShaftL)) + ' mm overall), base \u2300' + (P.baseD || 0)
                + ', 3\u00d7\u2300' + P.mountHole + ' on \u2300' + P.mountBC
                + (tier === 'measured' ? '. Built to the drawing.'
                   : ' \u2014 ESTIMATED. Add the can\u2019s outline drawing to MOTOR_DIMS and the parts rebuild to the real metal.')
                + (L.sternActive && L.sternDimTier ? ' Stern can: ' + L.sternDimTier.toUpperCase() + '.' : '');
                L.info.push(msg);
                diags.push(diag('MOTOR.DIM_TIER', 'info', 'motorD', P.motorD, msg));
            }
        }
        if (P.outrunner){
            const msg = 'bolt patterns are MATCHED PER MOTOR: the nose disc is \u2300' + (2*L.rDiscN).toFixed(0)
                + ' with 3 \u2300' + P.mountHole + ' holes on a ' + P.mountBC + ' mm circle for the \u2300' + P.motorD + ' can'
                + (L.sternActive ? '; the stern disc is \u2300' + (2*L.rDiscS).toFixed(0) + ' with 3 \u2300' + L.sternMountHole
                    + ' holes on a ' + L.sternMountBC + ' mm circle for the \u2300' + (L.sternMotorD || 0).toFixed(1) + ' can' : '')
                + '. They are DIFFERENT PARTS \u2014 export both, and note which is which before they leave the bed. '
                + 'Each is still symmetric about its own mid-plane, so either face can go against the plate.';
            L.info.push(msg);
            diags.push(diag('MOTOR.BOLT_PATTERN', 'info', '', null, msg));
        }
        {
            const msg = 'wiring: both motors\u2019 leads run out through the 3 gaps in the spigot above the bore rim (z ' + (L.zSlot0 + 3.2).toFixed(0)
            + '+), straight into the slot cavity — no new hole in any pressure surface, and the slot is already open to atmosphere';
            L.info.push(msg);
            diags.push(diag('MOTOR.WIRING', 'info', '', null, msg));
        }
    }
}
export function layoutSternMatch(P, L, diags){
    if (L.sternActive && L.Qop > 0 && L.rFlangeIn > 0){
        // MATCHED SPEED. For a constant-wrap helicoid the free-wheeling condition is
        // where the relative flow angle equals the blade angle. The wrap advances
        // wrapR radians over the rotor height ht, so tan(blade) = ht/(r*wrapR) and the
        // radius cancels: omega_match = v_axial * wrapR / ht. One number, valid at
        // every radius — which is exactly why a helicoid can be matched at all.
        const aBore = Math.PI*Math.pow(L.rFlangeIn*1e-3, 2);
        const vAx = L.Qop/aBore;
        const ht = clamp(L.zSternHub - P.coneH - 1.5, 4, 7)*1e-3;   // same expression the rotor is built from
        // ══ SCREW KINEMATICS — derived ONCE here and consumed by the geometry, so the
        // physics and the printed flight can never disagree about pitch again.
        const boreS = (P.shaftD + clamp(P.shaftFit, -0.1, 0.4))/2, rHubS = Math.max(boreS + 2.2, 3.2);
        const tSc = Math.max(P.wall, matFloor());
        const zBotS = Math.max(1.5, P.coneH*0.08);
        const LzS = Math.max(4, L.zSternHub - zBotS);
        const coneInS = L.coneInnerR;
        const rTipMidS = L.sternTipR((L.zSternHub + zBotS)/2);
        const aAnnS = Math.PI*(rTipMidS*rTipMidS - rHubS*rHubS)*1e-6;
        const vAxS = L.Qop/Math.max(1e-9, aAnnS);
        L.sternVax = vAxS;
        const rpmRef = P.sternRpm > 0 ? P.sternRpm : P.impRpm;
        L.sternSlip = 0.15;
        L.sternPMatch = vAxS*60000/Math.max(1, rpmRef);            // mm/turn for ZERO incidence
        L.sternPitch = Math.max(8, L.sternPMatch*(1 - L.sternSlip));
        L.sternLz = LzS; L.sternZBot = zBotS; L.sternRHub = rHubS; L.sternRTipMid = rTipMidS;
        L.sternMatchRpm = vAxS*60000/L.sternPitch;                 // free-wheel speed of THIS pitch
        L.sternWrapDegCalc = LzS/L.sternPitch*360;
        {   // what the flight actually prints, perpendicular to its own surface
            const rMidS = (rHubS + rTipMidS)/2, kS = rMidS/Math.hypot(rMidS, L.sternPitch/TAU);
            const tAxS = Math.min(LzS*0.5, Math.max(P.vaneT || 1.6, (P.vaneT || 1.6)/Math.max(0.25, kS)));
            L.sternTperpCalc = tAxS*kS;
        }
        const rpm = rpmRef;
        L.sternRpmUsed = rpm;
        const f = rpm/Math.max(1, L.sternMatchRpm);
        L.sternMatchF = f;
        L.sternChokeMul = clamp(f, 0.3, 2.0);
        L.aThroatEff = L.aThroat*L.sternChokeMul;
        L.chokeEff = L.aThroatEff/L.aSlot;
        const dq = 0.5*RHO*vAxS*vAxS*(1 - f);
        L.sternDp = dq;
        L.sternW = dq > 0 ? dq*L.Qop*0.36 : dq*L.Qop/0.5;
        // ══ GENERATOR MATCH — and this is where intuition from DRIVING a motor inverts.
        // Kv cannot change the power available. Back-EMF is rpm/Kv and torque per amp is
        // 9.55/Kv, so P = V·I = (rpm/Kv)·(τ·Kv/9.55) = rpm·τ/9.55 — Kv cancels exactly.
        // What Kv sets is the VOLTAGE/CURRENT split, and that decides whether the stage
        // can push charge into the pack AT ALL. A driven motor wants high Kv to reach rpm
        // on a small pack. A GENERATOR wants LOW Kv, because it has to make more volts
        // than the pack it is charging out of whatever rpm the flow gives it.
        const wS = rpm*TAU/60;                                             // rad/s
        L.sternTorque = L.sternW > 0 ? (L.sternW/0.36)/Math.max(1e-6, wS) : 0;   // N·m at the shaft
        L.sternBemf = rpm/Math.max(1, L.sternKvUsed);                       // V the winding makes
        L.sternVneed = P.battV + 0.7;                                      // pack + rectifier drop
        L.sternKvWant = rpm/Math.max(0.1, L.sternVneed*1.15);              // KV with 15% push headroom
        L.sternAmps = L.sternTorque*L.sternKvUsed/9.5493;
        L.sternRegenW = Math.min(L.sternW, L.sternBemf*L.sternAmps);
        // catalogue pick: closest Kv that also passes the exhaust bore
        L.sternPairs = findMotorPairs(rpm, L.rFlangeIn, { maxNoseG: 12 });
        L.sternPick = L.sternMatch.best;
        L.sternFits = L.sternMatch.fits.slice(0, 3);
        if (L.sternMatch.loKv) L.sternRpmForPack = L.sternVneed*L.sternMatch.loKv.m.kv;
        if (L.sternBemf < L.sternVneed){
            // Every can in the band fails at this rpm, so the lever is rpm (pitch) or the
            // pack — not the motor. Say which, with the number.
            const lo = L.sternMatch.loKv;
            const msg = 'stern stage cannot charge at ' + rpm.toFixed(0) + ' rpm: '
                + (L.sternAuto ? 'the lowest KV that fits the ⌀' + (2*L.rFlangeIn).toFixed(0) + ' bore is '
                    + (lo ? lo.m.kv + ' (' + lo.m.name + ')' : 'none') : 'KV ' + L.sternKvUsed)
                + ', making ' + L.sternBemf.toFixed(1) + ' V against the ' + L.sternVneed.toFixed(1)
                + ' V this pack needs. '
                + (L.sternPairs.length
                    ? 'At this rpm ' + L.sternPairs.length + ' nose+stern pairs DO work — best is '
                      + MOTORS[L.sternPairs[0].nose].name + ' + ' + MOTORS[L.sternPairs[0].stern].name
                      + ' on ' + L.sternPairs[0].cells + 'S (' + L.sternPairs[0].volts.toFixed(1) + ' V vs '
                      + L.sternPairs[0].gate.toFixed(1) + ' gate). '
                    : 'No pair in the catalogue works at this rpm. ')
                + 'Fixes, in order of cost: raise Stern RPM to '
                + (L.sternRpmForPack ? L.sternRpmForPack.toFixed(0) : '—')
                + ' (a finer screw pitch — free), charge a 1S cell instead of ' + P.battV
                + ' V, or boost the output (a converter decouples the match entirely)';
            L.warn.push(msg);
            diags.push(diag('MOTOR.STERN_CHARGE', 'block', 'sternRpm', Math.round(rpm), msg));
        } else if (L.sternBemf > L.sternVneed*2.2){
            const msg = 'stern KV ' + L.sternKvUsed + ' makes ' + L.sternBemf.toFixed(1) + ' V at ' + rpm.toFixed(0)
                + ' rpm against a ' + P.battV + ' V pack — far over-volted, so the winding will dump current and BRAKE the screw past its 15% design slip; a higher-KV can makes the same watts at more amps and less braking';
            L.warn.push(msg);
            diags.push(diag('MOTOR.STERN_OVERVOLT', 'warn', 'sternKv', +L.sternBemf.toFixed(1), msg));
        }
        if (L.sternTorque > 0 && L.sternAmps > 12){
            const msg = 'stern generator would pass ' + L.sternAmps.toFixed(1) + ' A at ' + L.sternTorque.toExponential(1)
                + ' N·m — over a micro ESC’s continuous rating; a lower KV makes the same watts at fewer amps';
            L.warn.push(msg);
            diags.push(diag('MOTOR.STERN_AMPS', 'warn', '', +L.sternAmps.toFixed(1), msg));
        }
        // These two used to sit in buildBody, which the optimizer never calls — so it could
        // score a 30°-wrap stub as warning-free. Every stern constraint now lives here.
        if (L.sternWrapDegCalc < 45){
            const msg = 'stern screw wraps only ' + L.sternWrapDegCalc.toFixed(0) + '° — at ' + rpm.toFixed(0)
                + ' rpm the zero-incidence pitch is ' + L.sternPMatch.toFixed(0) + ' mm/turn, coarser than the '
                + LzS.toFixed(0) + ' mm available. It reads as vanes, not a screw: raise Stern RPM (finer matched pitch), lengthen the exhaust, or slow the exhaust with a wider throat';
            L.warn.push(msg);
            diags.push(diag('MOTOR.STERN_WRAP', 'warn', 'sternRpm', +L.sternWrapDegCalc.toFixed(0), msg));
        }
        if (L.sternTperpCalc < 0.8){
            const msg = 'stern flight would print ' + L.sternTperpCalc.toFixed(2)
                + ' mm thick perpendicular to its own surface — under two 0.4 mm extrusions; raise Vane thickness or coarsen the pitch';
            L.warn.push(msg);
            diags.push(diag('MOTOR.STERN_FLIGHT_THIN', 'warn', 'vaneT', +L.sternTperpCalc.toFixed(2), msg));
        }
        {
            const share = 100*(L.sternDp || 0)/Math.max(1, L.dpOp || 1);
            L.sternDpShare = share;
            {
                const msg = 'stern screw takes ' + share.toFixed(0) + '% of the ' + (L.dpOp || 0).toFixed(0)
                + ' Pa core depression for ' + Math.abs(L.sternW).toFixed(1) + ' W. Extraction goes as Q³/A², so a '
                + 'narrower swept ⌀ always wins on watts — but past about a quarter of the depression the screw eats '
                + 'the gradient the nose rotor pays to create, and its wrap collapses toward paddles. '
                + 'Narrow for power, widen for the frequency match.';
                L.info.push(msg);
                diags.push(diag('MOTOR.STERN_SHARE', 'info', '', +share.toFixed(0), msg));
            }
            if (share > 30){
                const msg = 'stern screw is taking ' + share.toFixed(0) + '% of the core depression — it is '
                    + 'cannibalising the gradient the nose rotor creates rather than harvesting exhaust it has already '
                    + 'wasted. Widen Stern rotor ⌀ (now ' + P.sternTipD + ' mm).';
                L.warn.push(msg);
                diags.push(diag('MOTOR.STERN_CANNIBAL', 'warn', 'sternTipD', +share.toFixed(0), msg));
            }
        }
        {
            const msg = 'stern screw kinematics: ' + vAxS.toFixed(1) + ' m/s axial through a ⌀'
            + (2*rTipMidS).toFixed(0) + ' annulus · zero-incidence pitch ' + L.sternPMatch.toFixed(0)
            + ' mm/turn at ' + rpm.toLocaleString() + ' rpm · built at ' + L.sternPitch.toFixed(0)
            + ' mm/turn so it runs ' + (100*L.sternSlip).toFixed(0) + '% slower than the air. Free-wheel speed of that pitch is '
            + L.sternMatchRpm.toFixed(0) + ' rpm; it takes ' + dq.toFixed(0) + ' Pa and '
            + Math.abs(L.sternW).toFixed(1) + ' W of shaft power. Recovered watts are the nose rotor’s wasted exit energy, not new energy: extraction = drag × V exactly.';
            L.info.push(msg);
            diags.push(diag('MOTOR.STERN_KIN', 'info', '', null, msg));
        }
        {   // FREQUENCY MATCHING. The screw free-wheels where its surface speed matches the
            // through-flow, so its blade-pass rate is set by the INTAKE, not by a throttle. The
            // nose rotor has its own blade-pass rate; the difference is a real beat that the frame
            // and the surrounding air both see, and it is the frequency you would modulate to push
            // or pull against the intake instead of fighting it.
            const fNose = (P.impRpm/60)*Math.max(1, Math.round(P.impBladeN));
            const fStern = (rpm/60)*Math.max(1, Math.round(P.sternBladeN));
            L.fNose = fNose; L.fStern = fStern; L.fBeat = Math.abs(fNose - fStern);
            {
                const msg = 'frequency match: nose blade-pass ' + fNose.toFixed(0) + ' Hz vs stern blade-pass '
                + fStern.toFixed(0) + ' Hz → beat ' + L.fBeat.toFixed(0) + ' Hz'
                + (L.fBeat < 20 ? ' — under 20 Hz the stages are effectively locked; the screw rides the intake at lowest impedance'
                   : L.fBeat > 400 ? ' — far apart, so they act as independent stages and there is no useful beat to modulate'
                   : ' — in the structural/audible band: this is the frequency to modulate, and it couples to the surrounding air as well as the frame')
                + '. Blade counts ' + Math.round(P.impBladeN) + ' and ' + Math.round(P.sternBladeN)
                + (Math.round(P.impBladeN) === Math.round(P.sternBladeN)
                   ? ' are EQUAL — the stages phase-lock and the beat collapses to the rpm difference alone'
                   : ' differ, which spreads the interaction across harmonics rather than one tone');
                L.info.push(msg);
                diags.push(diag('MOTOR.BEAT', 'info', '', +L.fBeat.toFixed(0), msg));
            }
        }
        {
            const msg = 'stern GENERATOR match — ' + (L.sternAuto ? 'AUTO' : 'manual') + ': '
            + (L.sternAuto && L.sternPick ? L.sternPick.m.name : 'KV ' + L.sternKvUsed + ' as set')
            + ' · τ ' + (L.sternTorque*1e3).toFixed(2) + ' mN·m at ' + rpm.toFixed(0) + ' rpm → '
            + L.sternBemf.toFixed(1) + ' V and ' + L.sternAmps.toFixed(2) + ' A, pack gate '
            + L.sternVneed.toFixed(1) + ' V ' + (L.sternBemf >= L.sternVneed ? '— CHARGES' : '— will not charge')
            + '. Target KV ≈ ' + Math.round(L.sternKvWant/50)*50 + '; runners-up '
            + L.sternFits.map(f => f.m.kv + ' (' + f.volts.toFixed(1) + ' V)').join(', ')
            + (L.sternPairs && L.sternPairs.length
                ? ' · working nose+stern pairs at this rpm: ' + L.sternPairs.slice(0, 3).map(p =>
                    MOTORS[p.nose].name.replace(/ \(.*/, '') + ' + ' + MOTORS[p.stern].name.replace(/ \(.*/, '')
                    + ' @' + p.cells + 'S (' + p.volts.toFixed(1) + '/' + p.gate.toFixed(1) + ' V, '
                    + p.massG.toFixed(1) + ' g)').join(' · ')
                : '')
            + '. KV cancels out of the power — all ' + (L.sternBemf*L.sternAmps).toFixed(1)
            + ' W of shaft power is there at every KV; it only moves between volts and amps, and the pack gates on volts.';
            L.info.push(msg);
            diags.push(diag('MOTOR.GEN_MATCH', 'info', '', null, msg));
        }
    }
}
