// The spinning parts: the crown rotor (conformal helical screw rooted at the
// shaft) and the stern Archimedes screw. Built in print coordinates; the export
// drops them to the bed. One function mutating (P, L, parts) so the rest of
// buildBody can stay a linear sequence.
import { TAU, clamp } from '../../lib/math.js';
import { revolveZ, fixWinding, screwFlight } from '../../lib/solid.js';
import { matFloor, rBody } from '../params.js';
import { diag } from '../../core/diagnostics.js';

export function buildRotors(P, L, parts){
    // SPINNING ROTOR (crown / centrifugal impeller): separate part, built in
    // assembly coords relative to its own base plane (export drops it to the bed).
    // Both are one continuous conformal screw — the impeller is simply rooted at
    // the prop plane and capped by its tip ⌀, the crown rooted up in the dome.
    {
        const isCrown = true;   // crown/regen is the only rotor this build makes
        const zC = L.zCrownRef, rCap = 1e9;
        // conformal clearance radius vs the REAL static envelope, by zone:
        // free duct bore below the bayonet hardware, the hook/post/skirt circle
        // (rd − 5.5, the struts' own constant) plus the gusset band up to the cage
        // top, dome interior above it
        const hubTop2 = L.zSlot1 + 1;
        const postBot2 = Math.min(L.zSlot0 - 10.0, P.outrunner ? L.zSlot0 - 10.0 : hubTop2 - P.motorL - 2);
        const zCage = L.zSlot1 + P.strutH;
        const rConf = zAbs => {
            let r;
            if (zAbs < P.coneH) r = L.rt + (L.rd - L.rt)*zAbs/P.coneH - 1.0;   // converging cone
            else if (zAbs < postBot2 - 1) r = L.rd - 1.0;                  // clean duct — sealed-tip zone
            else if (zAbs < zCage) r = L.rd - 5.5 - 1.0;                   // bayonet posts/hooks, skirt bore, gussets
            else {
                r = rBody(Math.min(zAbs, P.bodyL - 1)) - L.noseOff - 1.0;    // dome-conformal (shell wall, or panel skin + ribs)
                // …except inside the cap's lap, where the innermost static surface is the REGISTER
                // BAND rather than the shell wall: it stands one printed clearance under the cap's
                // bore, further in than the wall. Reserve 0.8 mm off it or the rotor tip rubs the
                // spigot the cap seats on.
                if (L.rDomeReg && zAbs > L.zDomeCut - 0.5 && zAbs < L.zDomeCut + (L.domeLap || 0))
                    r = Math.min(r, L.rDomeReg - 0.8);
            }
            // intake window band: the 5 pillars now sit FLUSH with the bore rather than proud of
            // it, so this is a plain running clearance against the shell rather than a dodge
            // around hardware that intrudes past it.
            if (isCrown && L.noseBand && zAbs > L.noseBand.z0 - 3 && zAbs < (L.noseBand.z1 || 1e9) + 3)
                r = Math.min(r, rBody(Math.min(zAbs, P.bodyL - 1)) - L.noseBand.thk - 1.0);
            return Math.min(rCap, Math.max(3, r));
        };
        const r2 = rConf(zC), r1 = r2*0.35;
        const bore = (P.shaftD + clamp(P.shaftFit, -0.1, 0.4))/2, rHub = bore + 2.6;
        // The crown used to run to bodyL − 3 flat, which walks it straight into the
        // SOLID TIP PLUG the dome carries above L.zPlug — the two STLs interpenetrated
        // on the axis and the machine could not be assembled at all. The rotor stops
        // 1.5 mm under the plug's underside instead.
        // The rotor stops 1.5 mm under the solid tip plug's underside — running it to bodyL − 3
        // flat walked it into the plug and the two STLs interpenetrated on the axis.
        let zTop = Math.min(P.bodyL - 3, (L.zPlug || P.bodyL) - 1.5);
        zTop = Math.max(zTop, zC + 6);                                     // never inverted — infeasible stacks already warn
        while (zTop > zC + 6 && rConf(zTop) < Math.max(4, r2*0.28)) zTop -= 0.5;
        // crown tail clamped to the strut-free band: below hubTop the struts span
        // the whole annulus (r 6–23), so NO rotating material can exist there
        const zBot = isCrown ? L.zRotorHub : zC;   // hub bottom = on the shaft
        const cs = [];
        // ══ SHAFT BORE ══ It was a through-bore the FULL length of the rotor — 33 mm of hole for a
        // 5 mm shaft. Two consequences: nothing registered the rotor's height on the shaft, so it
        // could sit anywhere, and 28 mm of unsupported thin tube prints oval and out of true, which
        // is exactly the "drill it out and it ends up misaligned" failure. Now a BLIND bore, only as
        // deep as the shaft reaches, with a flat bottom that IS the depth stop and a 45° lead-in so
        // the shaft self-centres on entry instead of shaving one wall.
        {
            const H = zTop - zC, z0 = zBot - zC;
            const dB = Math.min(Math.max(2.0, (P.motorShaftL || 5) + 0.6), (H - z0) - 1.2);
            // bored section, with the lead-in cone at the mouth
            cs.push(revolveZ([[bore + 0.45, z0], [rHub, z0], [rHub, z0 + dB + 0.8],
                              [bore, z0 + dB + 0.8], [bore, z0 + 0.45]], 64));
            // solid column above the bore bottom: overlaps the tube by 0.8 mm, so the seat is one
            // piece of material rather than two solids sharing a plane
            cs.push(revolveZ([[0.02, z0 + dB], [rHub, z0 + dB], [rHub, H], [0.02, H]], 64));
            L.crownBoreD = 2*bore; L.crownBoreDepth = dB;
        }
        // nested conformal shells (egg-turbine architecture; crown only)
        const nStg = isCrown ? Math.max(1, Math.round(P.crownStages)) : 1;
        const zTopOfC = r => { for (let z = zTop; z > zC; z -= 0.5) if (rConf(z) >= r) return z; return zC + 3; };
        for (let s3 = 1; s3 < nStg; s3++){
            const rS = r1 + (r2 - r1)*s3/nStg;
            const hS = clamp(zTopOfC(rS) - zC - 1.6, 3, 60);
            cs.push(revolveZ([[rS - 0.6, 1.0], [rS + 0.6, 1.0], [rS + 0.6, hS], [rS - 0.6, hS]], 96));
        }
        // helical flights: swept from the screw tail in the duct, up through the
        // slot, out to the dome wall — one continuous conformal screw
        const wrapR = (isCrown ? P.crownWrap : Math.max(60, P.crownWrap*0.6))*Math.PI/180, K = Math.max(24, Math.round((zTop - zBot)/2));
        // BLADE THICKNESS. The flights used to be a ribbon extruded 1.4 mm along Z.
        // A helicoid is steep, so the wall the slicer actually sees is that height
        // times the cosine of the helix angle — on a 70° screw, 1.4 mm of Z is a
        // 0.5 mm blade: one extrusion wide, i.e. paper. The ribbon is now offset
        // along the true surface NORMAL, so vaneT IS the printed wall everywhere.
        const vT = Math.max(0.8, P.vaneT || 1.6), ft = vT;
        const Hs = Math.max(0.5, zTop - zBot);
        const nrm = (r, th) => {   // unit normal of the helicoid at (r, th), scaled to vT/2
            const k = r*wrapR, m = (vT/2)/Math.hypot(k, Hs);
            return [ Hs*Math.sin(th)*m, -Hs*Math.cos(th)*m, k*m ];
        };
        // swept-safe radius: min of the static envelope over the ribbon's own z band
        // (zA … zA+ft) plus one sample either side. A straight segment between samples
        // otherwise cuts the corner wherever rConf steps down (posts, cage top, pillar
        // band) or the dome slopes steeper than the ribbon is thick — a guaranteed rub
        const dzS = (zTop - zBot)/Math.max(1, K - 1);
        const rSw = zA => Math.min(rConf(zA - dzS), rConf(zA), rConf(zA + dzS), rConf(zA + ft), rConf(zA + ft + dzS));
        const rRoot = rHub - 0.8;   // flights EMBED 0.8 mm into the column — tangent roots slice as a line contact
        for (let b = 0; b < P.impBladeN; b++){
            const a0 = TAU*b/P.impBladeN, V = [], Ii = [];
            for (let i = 0; i < K; i++){
                const s = i/(K-1), zA = zBot + (zTop - zBot)*s, zL = zA - zC;
                const th = a0 + wrapR*s;
                const rO = rSw(zA), ct = Math.cos(th), st = Math.sin(th);
                const nR = nrm(rRoot, th), nO = nrm(rO, th);
                V.push(rRoot*ct - nR[0], rRoot*st - nR[1], zL - nR[2],
                       rO*ct    - nO[0], rO*st    - nO[1], zL - nO[2],
                       rRoot*ct + nR[0], rRoot*st + nR[1], zL + nR[2],
                       rO*ct    + nO[0], rO*st    + nO[1], zL + nO[2]);
            }
            for (let i = 0; i < K-1; i++){
                const a = i*4, c = (i+1)*4;
                Ii.push(a,a+1,c+1, a,c+1,c,  a+2,c+2,c+3, a+2,c+3,a+3,
                        a,c,c+2, a,c+2,a+2,  a+1,a+3,c+3, a+1,c+3,c+1);
            }
            Ii.push(0,2,3, 0,3,1);
            const e = (K-1)*4;
            Ii.push(e,e+1,e+3, e,e+3,e+2);
            cs.push(fixWinding({ V: new Float32Array(V), I: new Uint32Array(Ii) }));   // ribbons are built by hand: winding must be corrected like every other solid
        }
        parts.push({ name: 'crown', color: 0xcc99bb, solids: cs });
    }
    if (L.sternActive){
        // STERN SCREW — an axial Archimedes screw, not an impeller and emphatically not
        // a propeller. A centrifugal impeller (what was here) takes flow in axially and
        // throws it radially: the air arrives at a blade that is moving ACROSS its path,
        // so the whole exchange happens through a sharp turn and the loss is in the turn.
        // A propeller is worse — same abrupt incidence, less guidance.
        //
        // The two-reservoir reading (CLAUDE.md): work comes from the gradient between
        // the duct and the atmosphere, and the way to reach it without dissipating it is
        // to make the WORKING SURFACE TRAVEL ALONG the flow instead of across it. A
        // helical flight of pitch p turning at N rpm advances its own surface axially at
        // p·N/60. Match that to the local axial gas speed and the air barely knows the
        // screw is there — zero incidence, no shock, no turn. Run the flight slightly
        // SLOWER than matched and the air overtakes it and pushes: that residual slip is
        // the whole of the work extracted, and it is now an explicit design number
        // rather than an accident of blade angle.
        const bore = (P.shaftD + clamp(P.shaftFit, -0.1, 0.4))/2, rHub = L.sternRHub;
        const tS = Math.max(P.wall, matFloor());
        const zTopS = L.zSternHub, zBotS = L.sternZBot, LzS = L.sternLz;
        const coneIn = L.coneInnerR;
        const pitch = L.sternPitch, turns = LzS/pitch, rTipMid = L.sternRTipMid;
        // Thickness: a steep flight cut by axial slabs prints far thinner than the slab.
        // n_axial = r/√(r²+(p/2π)²), so ask for vaneT PERPENDICULAR and solve for the slab.
        const rMid = (rHub + rTipMid)/2, k = rMid/Math.hypot(rMid, pitch/TAU);
        const tAx = Math.min(LzS*0.5, Math.max(P.vaneT || 1.6, (P.vaneT || 1.6)/Math.max(0.25, k)));
        const nF = Math.max(2, Math.round(P.sternBladeN));
        const cT = 1.4*(rHub - bore);
        // Blind bore from the TOP, where this shaft enters, for the same reasons as the crown.
        const dBs = Math.min(Math.max(2.0, (P.motorShaftL || 5) + 0.6), (zTopS - zBotS) - 1.2);
        const ss = [
            revolveZ([[0.02, zBotS], [rHub, zBotS + cT], [rHub, zTopS - dBs], [0.02, zTopS - dBs]], 48),
            revolveZ([[bore, zTopS - dBs - 0.8], [rHub, zTopS - dBs - 0.8], [rHub, zTopS - cT],
                      [bore + 0.45, zTopS], [bore, zTopS - 0.45]], 48),
        ];
        L.sternBoreD = 2*bore; L.sternBoreDepth = dBs;
        // station by station down the diverging wall, biased to the flight's LOWER edge
        const rTipF = z => L.sternTipR(z - tAx/2);
        for (let b = 0; b < nF; b++)
            ss.push(screwFlight(rHub - 0.3, rTipF, TAU*b/nF, zBotS, zTopS, turns, tAx, 72));
        L.sternWrapDeg = turns*360; L.sternTax = tAx; L.sternTperp = tAx*k;
        L.info.push('stern screw build: ' + nF + ' flights, pitch ' + pitch.toFixed(0) + ' mm/turn over '
            + LzS.toFixed(0) + ' mm = ' + (turns*360).toFixed(0) + '\u00b0 wrap each ('
            + (nF*turns*360).toFixed(0) + '\u00b0 total, so the flights tile a near-continuous helicoid) \u00b7 flight prints '
            + (tAx*k).toFixed(1) + ' mm thick perpendicular to its own surface.');

        if (L.sternTperp < 1.2){
            L.warn.push('stern flight prints ' + L.sternTperp.toFixed(1) + ' mm thick perpendicular to its own surface — under 3 extrusions; raise Blade thick');
            if (Array.isArray(L.diags))
                L.diags.push(diag('MOTOR.STERN_FLIGHT_THIN', 'warn', 'vaneT', +L.sternTperp.toFixed(1),
                    'stern flight under 3 extrusions perpendicular to its surface — raise Blade thick'));
        }
        parts.push({ name: 'stern-rotor', color: 0x66ccbb, solids: ss });
    }
}
