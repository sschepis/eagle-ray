// Ram scoop (free-stream capture into the slot) and the forward-flight bench/tunnel
// module model. Both overlay the operating point; neither re-solves it.
import { clamp } from '../../lib/math.js';
import { RHO, rBody, matFloor } from '../params.js';
import { diag } from '../../core/diagnostics.js';

export function layoutRam(P, L, diags){
    {   // RAM SCOOP. The stern shoulder flares OUT past the nose's silhouette and UP,
        // making a forward-facing annular lip. Nose-first, oncoming air is caught by
        // the inside of that lip and funnelled into the slot, so the intake sees free
        // stream instead of only the boundary layer. This is the one mechanism here
        // that gets CHEAPER with speed: it opens a second reservoir (free-stream total
        // vs. core static), which is the Blackbird structure.
        L.rShoulder = Math.max(L.rd + Math.max(P.wall, matFloor()), rBody(L.zSlot0));
        L.rScoop = L.rShoulder + Math.max(0, P.scoopR);
        let rNoseMax = 0;
        for (let z = L.zSlot1; z <= L.zSlot0 + P.scoopH + 2; z += 0.5) rNoseMax = Math.max(rNoseMax, rBody(z));
        L.aScoop = Math.max(0, Math.PI*(L.rScoop*L.rScoop - rNoseMax*rNoseMax));   // projected capture annulus, mm2
        if (P.scoopR > 0 && L.rScoop < rNoseMax + 1.5){
            const msg = 'scoop lip r ' + L.rScoop.toFixed(1) + ' does not clear the nose (r ' + rNoseMax.toFixed(1)
                + ') — it captures nothing: raise Scoop flare to \u2265 ' + (rNoseMax + 1.5 - L.rShoulder).toFixed(0) + ' mm';
            L.warn.push(msg);
            diags.push(diag('MOTOR.SCOOP_CLEAR', 'warn', 'scoopR', +L.rScoop.toFixed(1), msg));
        }
        if (P.vFwd > 0 && L.Qop > 0 && L.aThroat > 0){
            const q = 0.5*RHO*P.vFwd*P.vFwd;                       // free-stream dynamic pressure, Pa
            L.ramQ = q;
            // a square shoulder edge spills and separates (eta ~0.15); a proper flared
            // lip approaches 0.7, saturating once the flare is ~12 mm deep. Capped again
            // by whether the capture annulus can actually fill the slot's demand.
            const etaLip = 0.15 + 0.55*clamp(P.scoopR/12, 0, 1);
            const fill = clamp(L.aScoop/Math.max(1, L.aSlot), 0, 1);
            L.dpRam = q*etaLip*fill;
            L.ramShare = L.dpOp > 0 ? L.dpRam/L.dpOp : 0;   // dpOp is undefined in datasheet-thrust modes
            L.ramSaveW = L.dpRam*L.Qop/0.5;                        // shaft power the rotor no longer has to supply
            // Forward-flight NET thrust. The static figure already embeds exit
            // velocity, so subtracting ram drag from it double-books the same air.
            // The correct single number is mdot*(vE - V).
            L.vExit = L.Qop/Math.max(1e-9, L.aThroat*1e-6);
            L.ramDragG = RHO*L.Qop*P.vFwd/9.81e-3;                 // component, not an extra cost
            L.netThrustG = RHO*L.Qop*(L.vExit - P.vFwd)/9.81e-3;
            if (L.netThrustG <= 0){
                const msg = 'at ' + P.vFwd.toFixed(0) + ' m/s the exhaust (' + L.vExit.toFixed(1)
                    + ' m/s) is slower than the airspeed \u2014 net thrust is ' + L.netThrustG.toFixed(0)
                    + ' g: this is the speed ceiling. Shrink Throat ' + '⌀' + ' to raise exit velocity, or accept it as Vmax';
                L.warn.push(msg);
                diags.push(diag('MOTOR.NET_THRUST', 'warn', 'vFwd', +P.vFwd.toFixed(0), msg));
            }
            {
                const msg = 'forward flight ' + P.vFwd.toFixed(0) + ' m/s: ram ' + q.toFixed(0) + ' Pa, scoop recovers ' + L.dpRam.toFixed(0)
                + ' Pa' + (L.dpOp > 0 ? ' = ' + (100*L.ramShare).toFixed(0) + '% of the ' + L.dpOp.toFixed(0) + ' Pa the rotor is buying' : '') + ' '
                + '— saves ~' + L.ramSaveW.toFixed(1) + ' W of shaft power. Capture annulus ' + L.aScoop.toFixed(0) + ' mm². '
                + 'Net thrust at speed is mdot(vExit \u2212 V) = ' + L.netThrustG.toFixed(0) + ' g (exit ' + L.vExit.toFixed(1)
                + ' m/s); the ' + L.ramDragG.toFixed(0) + ' g ram term is already inside that, not an extra subtraction. '
                + 'First-order overlay \u2014 the operating point is not re-solved with ram feeding the slot.';
                L.info.push(msg);
                diags.push(diag('MOTOR.RAM_INFO', 'info', '', +P.vFwd.toFixed(0), msg));
            }
            if (L.ramShare >= 1 && L.dpOp > 0){
                const msg = 'at ' + P.vFwd.toFixed(0) + ' m/s ram alone covers the whole core depression — the nose rotor can idle and the STERN rotor becomes a real turbine, driven by the free stream rather than by its own compressor';
                L.info.push(msg);
                diags.push(diag('MOTOR.RAM_COVER', 'info', '', +P.vFwd.toFixed(0), msg));
            }
        }
    }
}
export function layoutBench(P, L, diags){
    if (P.vFwd > 0 && L.Qop > 0){
        // BENCH / TUNNEL MODULE MODEL. The airframe is not modelled — it is abstracted to
        // two things: an area that feeds rammed air to this module, and a mass share.
        // On a bench the TUNNEL is the second reservoir, so the module genuinely can be
        // net-generating; in free level flight the same numbers are paid for by drag.
        const aFeed = (P.ramA > 0 ? P.ramA : L.aScoop)*1e-6;             // m2
        L.aFeed = aFeed*1e6;
        L.ramSupplyQ = aFeed*P.vFwd;                                      // m3/s the airframe delivers
        L.ramRatio = L.ramSupplyQ/Math.max(1e-9, L.Qop);
        // THE DUCT IS THE BOTTLENECK, not the scoop. Whatever the airframe delivers,
        // only what the exhaust bore can pass actually enters; the rest spills around the
        // craft. Bore velocity comes from the recovered pressure: v = sqrt(2 dp / rho).
        const eta = clamp(P.ramEta, 0.1, 0.98);
        const aBore = Math.PI*Math.pow(L.rFlangeIn*1e-3, 2);
        const q = 0.5*RHO*P.vFwd*P.vFwd;
        L.ramFeedDp = q*eta;
        L.sternQmax = aBore*Math.sqrt(2*L.ramFeedDp/RHO);
        L.sternQ = Math.min(Math.max(L.Qop, L.ramSupplyQ), L.sternQmax);
        L.spillQ = Math.max(0, L.ramSupplyQ - L.sternQ);
        L.ductFilled = L.ramSupplyQ >= L.sternQmax;
        L.sternAvailW = L.ramFeedDp*L.sternQ;                             // ideal extraction across the stern stage
        L.sternGenW = L.sternAvailW*0.36;                                 // turbine x generator x ESC
        L.noseW = L.impPowerW || 0;
        L.netElecW = L.sternGenW - L.noseW;
        // what the airframe pays for that generation: extraction = drag x V, exactly
        L.ramDragCostG = P.vFwd > 0 ? (L.sternAvailW/P.vFwd)/9.81e-3 : 0;
        // with the bore capping flow: gen = 0.36 * eta^1.5 * rho/2 * aBore * V^3
        const kGen = L.kGen;   // hoisted above: the descent-capture path uses the same coefficient
        L.vSelfSustain = kGen > 0 ? Math.cbrt(Math.max(0, L.noseW)/kGen) : Infinity;
        L.aBoreNeeded = L.noseW/Math.max(1e-9, kGen*Math.pow(P.vFwd, 3))*aBore*1e6;
        // OPERATING WINDOW. The machine is bounded BELOW by the speed where the stern
        // stage covers the nose draw, and ABOVE by its own exhaust velocity (net thrust
        // goes to zero there). Both bounds move the SAME way when you open the duct:
        // a bigger bore generates sooner but exhausts slower. Widening the window is
        // therefore a real trade, not a free choice — which is the specialisation
        // problem: a narrow window is the efficient machine, a wide one is the survivable
        // one, and you cannot have both from one fixed geometry.
        L.vWindowLo = L.vSelfSustain;
        L.vWindowHi = L.Qop/Math.max(1e-9, L.aThroat*1e-6);
        L.vWindow = L.vWindowHi - L.vWindowLo;
        if (L.vWindow <= 0){
            const msg = 'empty operating window: it self-sustains only above ' + L.vWindowLo.toFixed(1)
                + ' m/s but net thrust dies at ' + L.vWindowHi.toFixed(1) + ' m/s ' + '—'
                + ' it cannot generate and fly at the same speed. Shrink Throat ' + '\u2300'
                + ' to raise exhaust velocity, or open Duct ' + '\u2300' + ' to generate sooner';
            L.warn.push(msg);
            diags.push(diag('MOTOR.WINDOW_EMPTY', 'warn', '', +L.vWindowLo.toFixed(1), msg));
        }
        {
            const msg = 'BENCH ' + P.vFwd.toFixed(0) + ' m/s: airframe feeds ' + (L.ramSupplyQ*1000).toFixed(0)
            + ' L/s through ' + L.aFeed.toFixed(0) + ' mm² = ' + L.ramRatio.toFixed(1) + '\u00d7 the nose rotor\u2019s own '
            + (L.Qop*1000).toFixed(1) + ' L/s' + (L.ramRatio > 1 ? ' — the stern stage is RAM-DRIVEN, not exhaust-driven: this is the regime where it is a real turbine' : ' — still exhaust-driven; the stern stage is only recovering the nose rotor\u2019s waste')
            + (L.ductFilled ? ' — but the ⌀' + (2*L.rFlangeIn).toFixed(0) + ' exhaust bore only passes ' + (L.sternQ*1000).toFixed(0) + ' L/s, so ' + (L.spillQ*1000).toFixed(0) + ' L/s SPILLS: the DUCT, not the scoop, is the limit' : '')
            + '. Stern can generate ' + L.sternGenW.toFixed(1) + ' W against the nose\u2019s ' + L.noseW.toFixed(1)
            + ' W draw — net ' + (L.netElecW >= 0 ? '+' : '') + L.netElecW.toFixed(1) + ' W. '
            + 'Self-sustaining at this feed area from ' + (isFinite(L.vSelfSustain) ? L.vSelfSustain.toFixed(1) + ' m/s' : 'never')
            + '; at ' + P.vFwd.toFixed(0) + ' m/s break-even wants a ⌀' + (2*Math.sqrt(L.aBoreNeeded/Math.PI)).toFixed(0) + ' exhaust BORE (have ⌀' + (2*L.rFlangeIn).toFixed(0) + '). '
            + 'Generating ' + L.sternGenW.toFixed(1) + ' W costs the airframe ' + L.ramDragCostG.toFixed(0) + ' g of drag — extraction = drag \u00d7 V, exactly. '
            + 'On a bench the tunnel pays for that air; in free flight the airframe pays it as drag.';
            L.info.push(msg);
            diags.push(diag('MOTOR.BENCH', 'info', '', null, msg));
        }
    }
}
