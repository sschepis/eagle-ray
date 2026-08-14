// extracted from kenodyne2.html
import { TAU, clamp } from '../lib/math.js';
import { revolveZ, box, fixWinding, sectorShell, helSector, rampSector, ribSweep, screwFlight, radialPlate, axialRib, helixSweep, mirrorZ, rotZ } from '../lib/solid.js';
import { matFloor, rBody, CROWNISH } from './params.js';
import { diag } from '../core/diagnostics.js';

// ───────────── Build ─────────────
function buildBody(P, L){
    const M = 96, parts = [];
    // TWIST-SCREW JOINT (shared by stern/cone/nose): 3 helical ramp ledges in
    // the duct (5°–70° arcs per 120° station, ~4.7° helix — self-locking),
    // 3×30° lugs on the nose SPIGOT riding their undersides. All parts are
    // modeled at FINAL twist. rel: 0 at the stop end, 1 at the entry end.
    // Geometry contract (all parts modeled SEATED): push the nose in until its
    // SPIGOT RIM bottoms 360° on the cone flange (the only hard stop — blind-
    // assembly-proof; the 45° pilot cone centres it on the way in),
    // then twist ~70° CW: lugs run under FLAT ledges at 0.15 mm clearance; the
    // last 12° a wedge on the ledge underside descends 0.35 mm and clamps
    // lug↔ledge↔rim↔flange with ~0.2 mm elastic preload. External dot/chevron
    // marks give the clocking you can't see inside the duct.
    const JT = { a0: TAU*5/360, aW: TAU*17/360, a1: TAU*62/360, lugHalf: TAU*15/360, lugMid: TAU*21/360, thL: 2.2, thLug: 3.0, wedge: 0.35 };
    const zLU = L.zSlot0 - 5.5;   // flat ledge underside
    // STERN: duct + outer flank (one revolve). The cone is a SEPARATE part
    // seated in the socket; the nose twist-screws into the duct and its rim
    // preloads the cone flange — cone, nose, stern become one clamped stack.
    {
        const prof = [];
        const tS = Math.max(P.wall, matFloor());
        prof.push([L.rt + tS + 0.3, 0]);                         // socket mouth (cone seats here)
        prof.push([L.rd, P.coneH]);                              // socket slant up to duct
        prof.push([L.rd, L.zSlot0 - 0.7]);                       // duct wall up to slot
        prof.push([L.rd + 0.7, L.zSlot0]);                       // 0.7×45° lead-in at the bore rim: printed flipped this rim is the FIRST layer — the chamfer swallows elephant foot and funnels the lugs in
        if (!(P.scoopR > 0)) prof.push([Math.max(L.rd + tS, rBody(L.zSlot0)), L.zSlot0]);  // slot shoulder out (the scoop lip replaces it)
        if (P.scoopR > 0){
            // RAM LIP: the shoulder flares out past the nose and up, forming a
            // forward-facing annular inlet. Printed exhaust-UP (as exported) the lip
            // tip is the FIRST layer and radius only shrinks as the print rises, so
            // the whole flare is support-free.
            prof.push([L.rScoop, L.zSlot0 + P.scoopH]);                       // inner face of the lip, out + up
            prof.push([L.rScoop + 0.9, L.zSlot0 + P.scoopH - 0.35]);          // lip edge, slight back-rake so it sheds rather than stalls
            prof.push([L.rShoulder + tS + 0.6, L.zSlot0 + 1.2]);              // outer face back down onto the flank — clear of the flank's own z = zSlot0 start, or the two segments coincide
        }
        for (let k = 8; k >= 0; k--){                            // outer flank down
            const z = L.zSlot0*k/8;
            // flank must clear the SOCKET interior (mouth at rt+tS+0.3), not the cone
            // line — the old cone-line+tS went INSIDE the socket at z=0: an inverted
            // 0.3 mm sliver that sliced as a loose ring under the part
            prof.push([Math.max(rBody(z), (z < P.coneH ? (L.rt + tS + 0.3) + (L.rd - L.rt - tS - 0.3)*z/P.coneH : L.rd) + tS), z]);
        }
        const sSol = [revolveZ(prof, M)];
        // PRESS SEAT — the one thing the cone was really for. Its 2.2 mm wall was a 40 mm STILT
        // carrying a flange up to the feet plane so the nose spigot rim had something to bottom on;
        // the flange is what makes the twist grab. Everything below it was passenger: past z 13.6 the
        // cone's bore is already wider than this duct, so it restricted nothing.
        //
        // So the seat moves here and the stilt goes away. A 45° cone off the duct wall, reaching in
        // to the rim's inner radius and stopping — printed exhaust-down it rises at exactly 45°, so
        // it needs no support, and it adds ~1.9 cm³ against the cone's 14.
        {
            const zFT = L.zSlot0 - 9.6 + 0.25;                 // feet plane + the same 0.25 preload
            const run = L.rd - L.rFlangeIn;                    // 45° → rise equals run
            sSol.push(revolveZ([[L.rd, zFT - run], [L.rd, zFT], [L.rFlangeIn, zFT]], M));
        }
        // FEMALE RAMPS: 3×65° helical ledges embedded in the duct wall. The nose
        // lugs ride their undersides; the shallow helix draws the nose down
        // JT.drop onto the cone flange. Hard stop wall at each ramp end.
        // (Replaces the 6 mm bayonet hooks — engagement is now ~4× the shear
        // area, and the joint carries preload like a real screw.)
        for (let i = 0; i < 3; i++){
            const a = TAU*i/3;
            sSol.push(helSector(L.rd - 2.6, L.rd + 0.8, a + JT.a0 - 0.01, a + JT.aW + 0.01, zLU - JT.wedge, zLU, JT.thL, 10));   // wedge zone: underside 0.35 deeper at the stop end (constant 2.2 thick — the old +wedge thickness poked its top 0.05 into the skirt's swept plane)
            sSol.push(helSector(L.rd - 2.6, L.rd + 0.8, a + JT.aW, a + JT.a1 - TAU*10/360, zLU, zLU, JT.thL, 22));                            // flat run
            sSol.push(helSector(L.rd - 2.6, L.rd + 0.8, a + JT.a1 - TAU*10/360 - 0.01, a + JT.a1, zLU, zLU + 0.55, 1.6, 8));                  // entry CAM: underside 0.55 higher at the mouth — swallows the cone's +0.25 modeled preload and print slop, draws the lug under as the twist starts
            const zS0 = zLU - JT.thLug - 0.5;
            sSol.push(helSector(L.rd - 2.6, L.rd + 0.8, a - 0.01, a + JT.a0 + 0.03, zS0, zS0, L.zSlot0 - 3.3 - zS0, 6));   // stop wall — overlaps 0.03 rad INTO the wedge start (exact-kiss faces get eaten by slicer repair)
        }
        // CLOCKING MARKS on the flank exterior: chevron rib at each entry-gap
        // centre (drop the nose dot here), short bar at the locked position
        {
            // nubs root at the BORE radius and pass through the whole wall — the
            // exterior radius varies over the band, and a nub anchored only at one
            // sample z printed as a loose island on curvy flanks
            let rFl = 0;
            for (let z = L.zSlot0 - 5; z <= L.zSlot0 - 0.4; z += 0.5) rFl = Math.max(rFl, Math.max(rBody(z), L.rd) + tS);
            for (let i = 0; i < 3; i++){
                sSol.push(rotZ(box(L.rd + 0.2, rFl + 0.8, -0.7, 0.7, L.zSlot0 - 5, L.zSlot0 - 0.4), TAU*i/3 + TAU*91/360));   // INSERT chevron
                sSol.push(rotZ(box(L.rd + 0.2, rFl + 0.6, -0.7, 0.7, L.zSlot0 - 2.6, L.zSlot0 - 0.4), TAU*i/3 + TAU*21/360)); // LOCKED bar
            }
        }
        // (augmentor is a separate slip-on part — see 'aug' below — so the stern
        // keeps full bed contact when printed exhaust-down)
        parts.push({ name: 'stern', color: 0x3399ff, solids: sSol });
    }
    // AUGMENTOR: separate part. Integral pylons left the stern's whole z=0 rim
    // floating ~30 mm above the bed (3-point 34 mm bridges — unprintable). As its
    // own piece it prints ring-down; the conical collar slips over the throat
    // socket (0.3 mm clearance) and glues. 5 pylons (prime, coprime with 3 hooks
    // and struts) keep collar bridges short.
    if (P.augOn){
        const tS = Math.max(P.wall, matFloor());
        // the shroud ring must sit OUTSIDE the throat it surrounds; a smaller augD
        // inverted the pylon boxes and exported the augmentor as two loose pieces
        const rA = Math.max(P.augD/2, L.rt + 4);
        const rSock = z => (L.rt + tS + 0.3) + (L.rd - L.rt - tS - 0.3)*z/P.coneH + tS;   // stern socket exterior (matches the fixed flank line)
        const aSol = [];
        aSol.push(revolveZ([[rSock(2) + 0.3, 2], [rSock(2) + 1.9, 2], [rSock(10) + 1.9, 10], [rSock(10) + 0.3, 10]], 96));  // slip collar
        aSol.push(revolveZ([[rA, -P.augLen], [rA + tS, -P.augLen], [rA + tS, -2], [rA, -2]], 96));                         // shroud ring
        // pylons in two pieces: full-span plate below the throat exit plane, then a
        // narrow chord that stays OUTSIDE the stern's socket cone (rSock+0.55) up to
        // the collar — a constant-inner-radius plate buries itself ~5 mm into the cone
        const pyIn = Math.min(rSock(8) + 0.55, rA - 0.4);
        for (let i = 0; i < 5; i++){
            const aP = TAU*i/5 + TAU/10;
            aSol.push(rotZ(box(L.rt + 2, rA + 0.6, -1.25, 1.25, -P.augLen, 0), aP));
            aSol.push(rotZ(box(pyIn, rA + 0.6, -1.25, 1.25, -0.5, 8), aP));
        }
        parts.push({ name: 'aug', color: 0xbb66cc, solids: aSol });
    }
    // CONE: separate part — ONE revolve, OPEN interior, with a hard rule: NOTHING
    // on it is wider than rd−3.0, so it passes the three ramp ledges (bore
    // opening rd−2.6) and drops into the socket at ANY rotation. Outer slant is
    // modeled ON the socket line (self-centering seat; the twist wedge pulls it
    // tight down the slant). Above the shell a plain 2.2 mm cylindrical wall
    // rises to the feet plane: its flat top IS the press flange the nose SPIGOT
    // RIM lands on, all the way round (+0.25 modeled preload — the ledge entry cam absorbs it on
    // the way to lock). The wall's open bore (rd−5.2) is the running space for
    // deep rotors — an impeller drops in through it (or before the cone) up to
    // ⌀ 2·(rd−5.7). Zero overhangs: prints base-down with only a brim.
    {
        const tS = Math.max(P.wall, matFloor());
        const zFT = L.zSlot0 - 9.6 + 0.25;                                            // flange top: feet plane + preload
        // (the cone is gone — its press flange is now an integral 45° seat in the stern)
    }
    // NOSE: closed teardrop shell above the slot
    {
        const z0 = L.zSlot1, zTip = P.bodyL, steps = 22, prof = [];
        // SOLID TIP PLUG: find where the dome drops below ~40° from horizontal
        // (dr/dz > 1.2) — above that, a hollow shell's perimeters print in air.
        // The STL goes SOLID there: every layer is a full disc riding the disc
        // below, printable at any slope. Costs ~1–2 g at 10% infill.
        let zPlug = zTip;
        for (let z = zTip - 1; z > z0 + 10; z -= 0.5){
            if (rBody(z - 0.5) - rBody(z + 0.5) > 1.2) zPlug = z; else break;
        }
        L.zPlug = zPlug;
        const nOff = L.noseOff;
        // upper crossing of the innermost static surface at radius r (descending from the tip)
        const zTopOf = r => { for (let z = zTip - 1; z > z0; z -= 0.5) if (rBody(z) - nOff - 1.0 >= r) return z; return z0; };
        const sol = [];
        // intake window band (crown) — placed the same way for both nose constructions
        let zB0 = 0, zB1 = 0;
        if (CROWNISH(P.rotorType)){
            const r2c = Math.max(10, rBody(z0 + 6) - nOff - 1.0);
            zB0 = Math.min(zTip - 12, zTopOf(r2c*0.45)); zB1 = zB0 + 6;
        }
        // ── shared dome construction ──────────────────────────────────────────
        // shellSeg: one revolved wall section. domeSplit: parts the dome at its
        // widest station into this BASE plus a screw-on CAP, so a dome-filling
        // rotor can be dropped in from the top (it can never pass the spigot bore).
        const shellSeg = (za, zb, tipCap, inner, outer) => {
            // `outer` overrides the outer profile (the cap's seam relief needs it). A relief is a
            // piecewise-linear profile, and uniform sampling walks straight past its corners — which
            // is how the seam step got smeared away. So the corners are forced in as exact profile
            // vertices (outer.keyZ) rather than by sampling the whole segment finer.
            const st = Math.max(5, Math.round(steps*(zb - za)/(zTip - z0)));
            let zs = [];
            for (let k = 0; k <= st; k++) zs.push(za + (zb - za)*k/st);
            if (outer && outer.keyZ)
                for (const z of outer.keyZ) if (z > za + 0.05 && z < zb - 0.05) zs.push(z);
            zs = Array.from(new Set(zs)).sort((a, b) => a - b);
            const n = zs.length - 1, p = [];
            for (let k = 0; k <= n; k++) p.push([Math.max(0.05, outer ? outer(zs[k]) : rBody(zs[k])), zs[k]]);
            if (tipCap) p[n][0] = 0.05;
            for (let k = n; k >= 0; k--){ const z = zs[k];
                p.push([tipCap && z > zPlug - 2 ? 0.05 : Math.max(0.05, inner ? inner(z) : rBody(z) - P.wall), z]); }
            return revolveZ(p, M);
        };
        const domeSplit = (zFrom, capBody, lapMax) => {
            let zC = Math.min(Math.max(L.zDomeCut || (zFrom + 6), zFrom + 6), zTip - 13);
            if (zC <= zFrom + 4){ sol.push(shellSeg(zFrom, zTip, true)); L.rDomeBore = 0; return; }
            // Lap length adapts to the taper. A fixed 8 mm lap on a steeply falling
            // dome dragged the bore far below the shell wall, and the collar then
            // floated free inside the shell (two loose pieces).
            const wMin = Math.max(1.0, P.wall*0.7), target = rBody(zC) - P.wall - 0.8;
            let capH = Math.min(L.domeLap || 8, lapMax || 1e9);
            while (capH > 3.5 && rBody(zC + capH) - wMin < target) capH -= 0.5;
            let band = 1e9;
            for (let z = zC; z <= zC + capH; z += 0.5) band = Math.min(band, rBody(z) - wMin);
            const rB = Math.min(rBody(zC) - P.wall - 0.4, band), rCol = rB - 2.2;
            if (rCol < 6){ sol.push(shellSeg(zFrom, zTip, true)); L.rDomeBore = 0; return; }
            // collar taper length = its radial drop, so the flare is always 45°,
            // and its mouth always lands ON the shell wall whatever the dome does
            let drop = 2.6, rWeld = rB + 0.4;
            for (let it = 0; it < 6; it++){
                const zW = Math.max(zFrom + 0.5, zC - drop);
                // bury 0.8 mm INTO the shell wall, not just kiss its inner face — a
                // 0.3 mm kiss falls under the slicer's shared-material threshold
                rWeld = Math.max(rB + 0.4, Math.min(rBody(zW) - 0.3, rBody(zW) - P.wall + 0.8));
                drop = Math.min(Math.max(2.6, rWeld - rCol), Math.max(2.6, zC - zFrom - 0.5), 16);
            }
            L.zDomeCut = zC; L.rDomeBore = rB; L.rDomeCol = rCol;
            // ══ PRINTED FIT ══ every clearance in this joint derives from ONE number.
            const FIT  = clamp(P.domeFit ?? 0.35, 0.2, 0.8);
            const SEAM = FIT + 0.15;      // the cap's rim OD sits this far INSIDE the nose's OD
            // THE BUG THAT KEPT THIS FROM SCREWING TOGETHER, twice over:
            //  1. the hard-stop bosses were swept from rCol to rCol+2.2 — and rCol+2.2 IS rB, the
            //     cap's bore. Three bosses at exactly the bore radius: the cap had to slide over
            //     them with ZERO clearance, so it jammed solid before the lugs ever reached the
            //     ramps. rStop below pulls them back by FIT+0.15.
            //  2. cap OD == nose OD at the seam, with the cap printed RIM-DOWN, so its first layer
            //     spreads 0.2-0.4 mm proud of the nose it has to turn against — a full-annulus
            //     friction face with no lead-in. capOuter recesses the cap's rim instead, which
            //     both kills the interference and reads as a deliberate shadow line.
            const capOuter = z => rBody(z) - SEAM*clamp((zC + 3.6 - z)/2.0, 0, 1);
            capOuter.keyZ = [zC + 1.6, zC + 3.6];   // the relief's corners, forced into the profile
            sol.push(shellSeg(zFrom, zC, false));
            // ══ REGISTER BAND — THE THING THE CAP LANDS ON ══
            // The cap had nothing to seat on. The collar stood 2.2 mm INSIDE the cap's bore over its
            // whole height, so every contact in the joint was either the 0.7 mm rim butt or the
            // 0.75 mm bayonet overlap: the cap met the base's own features at its own diameter,
            // rocked on them, and came off. A telescoping joint needs a SPIGOT — a straight band at
            // the bore diameter less ONE printed clearance, 360° of it, at the seam where centring
            // shows. It cannot share a z-band with the bayonet (a thread needs slop, a register
            // needs none), so the stack is AXIAL: register at the bottom, lock above it, and the
            // cap's lugs come to rest ABOVE the band so they never have to pass it on the way in.
            const rReg = rB - FIT;                        // spigot OD: one clearance under the cap bore
            const hR = 1.6, hF = 1.8;                     // bayonet radial reaches (see RADIAL STACK below)
            const hRamp = capH*0.085, hLug = capH*0.09;   // section half-heights
            const RUN = FIT;                              // running clearance through the twist
            const zGap = hRamp + hLug + RUN;
            const aLug0 = 15, aLug1 = 51, aStop = 55;     // lug 36° in a 54° gap: 9° entry clearance each side
            // ══ AXIAL BUDGET, SOLVED INSTEAD OF ASSUMED ══ the lap is short — a dome falls away fast,
            // and the crown's intake band caps it besides — and the lock used to take a FIXED helix
            // lead of 0.9·capH, which on this body spent 3.5 of the 4.4 usable mm and left 0.9 mm:
            // no register band at all, so the cap seated on the bayonet alone and pulled apart. The
            // register is the part that keeps the cap ON, so it is reserved FIRST and the helix gets
            // what is left, floored at the draw it needs to actually clamp (0.35 mm — one printed
            // layer of pull-down) and capped at the old lead so a generous lap behaves as before.
            const zClr = 0.35;                                   // step top → lug band, axial clearance
            const aDraw = (aLug1 - aLug0 + 15)/360;              // fraction of a turn the twist covers
            const fixedH = zClr + hLug + zGap + hRamp + 0.2;     // the lock minus its helix rise
            const REGMIN = 1.25;                                 // 0.85 of band + 0.4 of lead-in chamfer
            const draw = clamp((capH - 0.6) - fixedH - REGMIN, 0.35, capH*0.9*aDraw);
            const lead = draw/aDraw;                             // mm of rise per full turn
            const lockH = fixedH + draw;
            const avail = (capH - 0.6) - lockH;
            const chReg = clamp(avail*0.35, 0.4, rReg - rCol);   // 45°-ish lead-in step down to the collar
            const hReg = avail >= REGMIN - 0.05 ? Math.max(0.8, avail - chReg) : 0;
            const zStep = zC + (hReg ? hReg + chReg : 0);        // top of the register step
            if (!hReg) L.warn.push('nose cap: the lap is ' + capH.toFixed(1) + ' mm and the twist-lock is already '
                + 'at its minimum draw (' + draw.toFixed(2) + ' mm), yet only ' + Math.max(0, avail).toFixed(1)
                + ' mm is left — the cap gets NO register band and would seat on the bayonet alone, which is what '
                + 'kept pulling apart. Raise R max, lower Nose fullness, or move Slot Z so the split lands on a '
                + 'flatter station' + (CROWNISH(P.rotorType) ? ' (on a crown nose the intake band caps the lap too — '
                + 'a taller dome above the split earns lap back)' : '') + '.');
            if (!hReg && Array.isArray(L.diags))
                L.diags.push(diag('MOTOR.CAP_REGISTER', 'warn', 'slotZ', +avail.toFixed(1),
                    'nose cap gets no register band — raise R max, lower Nose fullness, or move Slot Z'));
            else L.info.push('nose\u21c4cap register: \u2300' + (2*rReg).toFixed(1) + ' spigot, ' + hReg.toFixed(1)
                + ' mm of straight 360\u00b0 lap inside a \u2300' + (2*rB).toFixed(1) + ' bore \u2014 '
                + FIT.toFixed(2) + ' mm radial clearance, so the cap slides ON and is held CONCENTRIC before '
                + 'the lock is even engaged. Twist-lock above it: ' + (hR + hF - 2.2).toFixed(2) + ' mm of radial overlap on 3 lugs.');
            // collar: flares off the shell wall, stands proud as the register band, steps in at 45°,
            // then rises past the split as the male half of the screw
            sol.push(revolveZ(hReg ? [
                [rCol - 2.2, zC - drop], [rWeld, zC - drop],
                [rReg, zC - 0.4], [rReg, zC + hReg], [rCol, zStep],
                [rCol, zC + capH - 0.6], [rCol - 2.2, zC + capH - 0.6],
            ] : [
                [rCol - 2.2, zC - drop], [rWeld, zC - drop],
                [rCol, zC - 0.4], [rCol, zC + capH - 0.6], [rCol - 2.2, zC + capH - 0.6],
            ], M));
            // ══ 3-START INTERRUPTED BAYONET ══
            // The previous joint could not be assembled at all. It swept TWO 144° male ribs and
            // TWO 144° female ridges, so each half covered 288° of 360° and left only 36° gaps —
            // a 144° ridge cannot pass a 36° gap at any rotation. Worse, both halves were
            // generated over the SAME axial span, so the ridges sat directly inside the ribs
            // instead of in the gaps between them: 216 interpenetrating raster cells, and two
            // printed parts that meet solid material the moment they touch.
            //
            // An interrupted joint has exactly one assembly rule: at the insertion rotation the
            // male and female features must be ANGULARLY DISJOINT, and after the twist they must
            // overlap RADIALLY. That fixes the arithmetic. With 3 starts the period is 120°:
            //
            //   ramp s   [120s     , 120s + 66]   66° of ramp, 54° of gap
            //   lug  s   [120s + 13, 120s + 53]   40° lug, enters the gap with 7° each side
            //   twist    +60° from insertion to the stop, drawing the cap down the helix
            //
            // Threefold matches the lug interface at the other end of the part and is coprime with
            // the 5 intake ribs the cap carries, so nothing lines up to beat once per turn. Every
            // axial dimension scales with capH, which a steep taper can shrink to 3.5 mm.
            const zLug0 = zStep + zClr + hLug;                   // lug band starts just above the step
            const zLug = t => zLug0 + ((t - aLug0)/360)*lead;    // lug centreline, t in degrees
            const zRamp = t => zLug(t) + zGap;                   // the ramp captures the lug from above
            const RAD = d => TAU*d/360;
            // RADIAL STACK — every gap named, every gap audited (see the dome-bayonet audit):
            //   collar OD    rCol                     male root
            //   ramp crest   rCol + hR   = rB - 0.6   0.6 clear of the cap bore
            //   stop crest   rStop       = rB - FIT-.15  ← was rB exactly: the jam
            //   lug crest    rB - hF     = rCol + 0.4  0.4 clear of the collar
            //   cap bore     rB          = rCol + 2.2
            //   engagement   hR + hF - 2.2 = 1.2 mm of overlap once twisted (was 0.75, which is
            //                inside print tolerance — it could miss the ramp entirely)
            const rStop = rB - (FIT + 0.15);
            const sectM = [[0, -hRamp], [hR, -hRamp/3], [hR, hRamp/3], [0, hRamp]];
            for (let s = 0; s < 3; s++){
                const b = 120*s;
                sol.push(helixSweep(sectM, rCol, RAD(b), RAD(b + 66), zRamp(0), zRamp(66), 36));
                // Hard stop just past where the lug's leading edge arrives, buttressed by the ramp
                // behind it. Angularly clear of the insertion gap, so it never blocks entry.
                sol.push(rotZ(box(rCol, rStop, -1.1, 1.1,
                    zLug(aLug1) - hLug - 0.3, zLug(aLug1) + hLug + 0.3), RAD(b + aStop)));
            }
            // ══ INDEX PIPS ══ 3 starts means 3 blind entry angles, and hunting for one by feel is
            // half of "it won't go on". One 1.6×0.5 mm pip on each part: line them up into a single
            // rib, push straight down, twist 60° — they finish 60° apart, which is the locked tell.
            // The cap's is authored at +60° because the cap's features are drawn at the SEATED
            // rotation, and insertion is 60° back from there.
            const rPipN = rBody(zC - 1.8);
            sol.push(rotZ(box(rPipN - 0.6, rPipN + 0.5, -0.8, 0.8, zC - 3.4, zC - 0.5), 0));
            const cs = capBody ? capBody(zC, rB, capH, capOuter)
                : [shellSeg(zC, zTip, true, z => z <= zC + capH ? rB : rBody(z) - P.wall, capOuter)];
            const sectF = [[0, -hLug], [-hF, -hLug*0.43], [-hF, hLug*0.43], [0, hLug]];
            for (let s = 0; s < 3; s++){
                const b = 120*s;
                cs.push(helixSweep(sectF, rB, RAD(b + aLug0), RAD(b + aLug1), zLug(aLug0), zLug(aLug1), 24));
            }
            const rPipC = rBody(zC + 2.0);
            cs.push(rotZ(box(rPipC - 0.6, rPipC + 0.5, -0.8, 0.8, zC + 0.5, zC + 3.4), RAD(60)));
            L.domeTwist = 60; L.domeStarts = 3;
            L.domeJoint = { fit: FIT, seam: SEAM, rCol, rB, rStop, rRamp: rCol + hR, rLug: rB - hF,
                engage: hR + hF - 2.2, run: RUN, insClr: aLug0 - 6, capH, aLug: aLug1 - aLug0,
                rReg, hReg, chReg, zStep, regClr: hReg ? FIT : 0 };
            parts.push({ name: 'nose-cap', color: 0xff9f5a, solids: cs });
        };
        if (CROWNISH(P.rotorType)){
            // Crown: the dome carries an intake window band (5 pillars, coprime with
            // the struts) whose openings feed the apex plenum. The band sits high, so
            // the split goes BELOW it — the band and the whole upper dome ride on the
            // CAP, and the rotor drops in through the opening at the split.
            domeSplit(z0, (zC, rB, capH, capOuter) => {
                const cs = [], boreFn = z => z <= zC + capH ? rB : rBody(z) - P.wall;
                if (zB0 > zC + capH + 4){
                    cs.push(shellSeg(zC, zB0, false, boreFn, capOuter));
                    cs.push(shellSeg(zB1, zTip, true));
                    // FIVE INTAKE RIBS — the only members joining the upper dome to the lower one across
                    // the intake window, so they carry the whole nose against turbulent intake loads.
                    //
                    //   section   2.0 mm radial (2.5x the 0.8 mm skin, 5 extrusions on a 0.4 nozzle),
                    //             projecting INWARD from the skin so the outer face stays flush — a
                    //             proud rib is both a drag device in the intake and a print artifact.
                    //   profile   radii are FUNCTIONS of z, so each rib follows the dome. Held constant
                    //             they cut a chord across the arc and stood off the skin as flat tabs.
                    //   width     tangential half-width flares 1.0 -> 2.4 mm over the outer 30% at each
                    //             end, so each rib laps into the shell instead of butting against it.
                    //   joints    the full section runs 2.6 mm INTO both rims, so the reinforcement is
                    //             continuous through the joints rather than stopping at them.
                    //   rotor     they DO occupy rotor room (thk - wall inside the bore), which is what
                    //             rConf reserves: rBody(z) - thk - 1.0, inside this band's z range only.
                    //
                    // They began as box() slabs: constant width, flat butt joints at both rims, and an
                    // inward reach that cost the rotor radius everywhere above the band because rConf
                    // applied one worst-case radius to every station above z0.
                    const ribT = Math.max(2.0, 2.5*P.wall);
                    const wWeb = 1.0, wRoot = 2.4;
                    const flareP = f => Math.min(1, Math.max(0, Math.max(1 - f/0.3, (f - 0.7)/0.3)));
                    const rSkin = z => rBody(z), rBore = z => rBody(z) - ribT;
                    for (let i = 0; i < 5; i++)
                        cs.push(axialRib(zB0 - 2.6, zB1 + 2.6, rBore, rSkin,
                            TAU*i/5 + TAU/10, f => wWeb + (wRoot - wWeb)*flareP(f), 30));
                    // z0/z1/thk only: rConf derives the clearance from rBody(z) at the station it is
                    // asking about, so a precomputed minimum radius has no consumer.
                    L.noseBand = { z0: zB0, z1: zB1, thk: ribT };
                } else cs.push(shellSeg(zC, zTip, true, boreFn, capOuter));
                return cs;
            }, Math.max(4, zB0 - (L.zDomeCut || 0) - 4.2));   // never so long a lap that the intake band is squeezed out
        } else {
            domeSplit(z0);   // closed teardrop shell, parted at its widest station
        }
        // MOTOR MOUNTING — the bolt plate is INTEGRAL to the nose base, because a removable
        // cartridge put a twist-lock joint in the motor's primary load path. What is removable is
        // the backing DISC: each can bolts to its own thin disc on the bench (screws pass through
        // the disc into the can, which is only possible on a thin part), and the can+disc pair
        // snaps into three hooked prongs — one motor on each face of the plate.
        // (Before this the can pressed into a pocket ~17 mm up inside a closed
        // dome, behind the strut cage — no hand, tool or motor could reach it.)
        const hubTop = L.zMotTop, hubBot = L.zMotBot;
        const zFeetM = L.zSlot0 - 9.6, rBoreM = L.rFlangeIn;
        const zLock = L.zLock;
        // strut cage + spar geometry decided FIRST — the mount plate is sized to
        // reach the spar polygon, so a big motor can never orphan it
        const nS = [3,5,7].reduce((a,b)=>Math.abs(b-P.strutN)<Math.abs(a-P.strutN)?b:a);
        const rSpO0 = L.hubSkirtR;
        const rStrutOut = Math.min(L.hubSkirtR - 0.6, L.rd - 5.5);
        const rStrutIn = L.hubR - 1;
        const sparAp = clamp((rStrutIn + rStrutOut)/2, rStrutIn + 4, rStrutOut - 0.5);
        const sparT = Math.max(2.4, P.strutT);
        const mSol = [];   // motor CARTRIDGE solids (separate 'mount' part)
        const rimNom = !P.outrunner ? Math.max(P.motorD/2 + 4, 8)
            : P.mountStyle === 'micro' ? Math.max(P.motorD/2 + 2.5, 9, (L.rDisc || 0) + 1.8) : 22;   // 1.8 mm of rim outboard of the disc: the prong gussets root there
        const rimR = Math.min(rimNom, rBoreM - 3.6);   // receiver (rimR+3.2) must clear the spigot bore
        if (rimR < rimNom - 0.05){
            L.warn.push('motor cartridge ⌀' + (2*rimNom).toFixed(0) + ' does not fit the spigot bore ⌀' + (2*rBoreM).toFixed(0) + ' — rim trimmed to ⌀' + (2*rimR).toFixed(0) + '; enlarge Duct ⌀ or fit a smaller motor');
            if (Array.isArray(L.diags))
                L.diags.push(diag('MOTOR.CARTRIDGE_RIM', 'warn', 'motorD', +rimR.toFixed(1),
                    'cartridge rim trimmed to fit the spigot bore — enlarge Duct ⌀ or fit a smaller motor'));
        }
        if (P.outrunner && P.mountStyle === 'micro'){
            // EX1103-class micro mount: ⌀max(motorD+5,18) disc, 3 mm thick. Centre
            // bore ⌀4.6 hugs the bearing boss (sets concentricity); 3 KEYHOLE slots
            // — 1.7 mm radial keyways off the bore ending at r 4.15 — pass M1.4
            // screws on the 6.6 mm circle, dropped in from above into the motor
            // base. Push each screw OUTWARD to the slot end before tightening.
            // Can spins below the plate. Slots sit 60° off the struts. No CSG:
            // outer ring (full revolve) + 3 annulus sectors between the keyways.
            // SOLID PLATE with 3 real screw holes. (The previous keyhole slots cut
            // radially into the centre bore — they deleted the very material the
            // screw heads must clamp against. A screw needs solid plate all the way
            // around it.) Boss recesses into an underside POCKET; the 1.6 mm top
            // slab bridges it and carries the heads.
            const zP0 = L.zPlate0, zP1 = L.zPlate1, rPl = rimR, zMid = zP0 + 1.4;
            const rBC = P.mountBC/2, hs = (P.mountHole + 0.3)/2, rPk = P.bossD/2 + 0.3;
            const th = Math.min(TAU/9, (hs + 0.1)/Math.max(1, rBC));     // hole half-angle
            const rIn = Math.max(0.4, rBC - hs), rOut = rBC + hs;
            mSol.push(revolveZ([[0.05, zMid], [rIn + 0.15, zMid], [rIn + 0.15, zP1], [0.05, zP1]], 48));           // top slab: inner disc (pocket ceiling)
            mSol.push(revolveZ([[rOut - 0.15, zMid], [rPl, zMid], [rPl, zP1], [rOut - 0.15, zP1]], 64));           // top slab: outer annulus
            mSol.push(revolveZ([[Math.max(rPk, rOut - 0.15), zP0], [rPl, zP0], [rPl, zMid + 0.4], [Math.max(rPk, rOut - 0.15), zMid + 0.4]], 64));   // bottom annulus (motor bearing face)
            if (rIn - 0.2 > rPk + 0.5) mSol.push(revolveZ([[rPk, zP0], [rIn + 0.15, zP0], [rIn + 0.15, zMid + 0.4], [rPk, zMid + 0.4]], 48));        // pocket wall
            for (let k = 0; k < 3; k++){   // webs BETWEEN the holes: they tie inner disc ↔ outer annulus and give each hole a solid surround
                const a0 = TAU*k/3 + th, a1 = TAU*(k+1)/3 - th;
                mSol.push(sectorShell(zP0, zP1, a0, a1, () => rOut + 0.15, rOut + 0.15 - (rIn - 0.15)));
                // The hole band is left OPEN for the full plate thickness — a real through-hole.
                // It used to be closed below the top 1.4 mm, which made each hole a blind recess
                // reachable from one face only. This cartridge carries TWO motors (the nose can on
                // one face, the stern can on the mirrored plate), so a screw has to be able to enter
                // from either side. The plate stays one piece regardless: the three webs above run
                // the full zP0..zP1 height and tie the inner disc to the outer annulus.
            }
            // the boss recess must face the MOTOR. With a crown rotor the motor sits
            // on top of the plate, so the whole plate mirrors about its mid-plane
            // (the grip tabs below are added after, and stay on the open side).
            if (L.rotorAbove) for (const s of mSol) mirrorZ(s, (zP0 + zP1)/2);
            for (let k = 0; k < 3; k++){   // stepped finger tabs under the rim — twist grip, clear of the spinning bell, self-supporting steps
                const aT = TAU*k/3 + TAU/6;
                mSol.push(rotZ(box(rPl - 2.2, rPl - 1.4, -1.6, 1.6, zP0 - 1.4, zP0 + 0.2), aT));
                mSol.push(rotZ(box(rPl - 2.2, rPl - 0.8, -1.6, 1.6, zP0 - 0.9, zP0 + 0.2), aT));
                mSol.push(rotZ(box(rPl - 2.2, rPl - 0.2, -1.6, 1.6, zP0 - 0.45, zP0 + 0.2), aT));
            }
        } else if (P.outrunner){
            // A2212 cross mount: 40.3 mm plus-sign plate, 4 mm thick, ⌀8.2 centre
            // bore, 4×M3 printed holes — 16 mm pair on one axis, 19.5 mm pair on the
            // other (inner edges 13 / 16.5 per bench measurement). Holes are 3.4 mm
            // squares — M3 passes, print-clean.
            const zP0 = L.zPlate0, zP1 = L.zPlate1, armW = 4.5, hs = 1.7;
            const armLen = 40.3/2;
            for (const [rh, rot] of [[8, 0], [9.75, Math.PI/2]]){
                for (const sgn of [1, -1]){
                    const x0 = sgn > 0 ? 4.1 : -armLen, x1 = sgn > 0 ? armLen : -4.1;
                    const h0 = sgn*rh - hs, h1 = sgn*rh + hs;
                    mSol.push(rotZ(box(x0, Math.min(h0, x1), -armW, armW, zP0, zP1), rot));
                    mSol.push(rotZ(box(Math.max(h1, x0), x1, -armW, armW, zP0, zP1), rot));
                    mSol.push(rotZ(box(h0, h1, hs, armW, zP0, zP1), rot));
                    mSol.push(rotZ(box(h0, h1, -armW, -hs, zP0, zP1), rot));
                }
            }
            mSol.push(revolveZ([[4.1, zP0], [6.2, zP0], [6.2, zP1], [4.1, zP1]], 48));   // centre ring ties the arms, ⌀8.2 bore
            mSol.push(revolveZ([[armLen - 0.6, zP0], [rimR, zP0], [rimR, zP1], [armLen - 0.6, zP1]], 96));   // rim ring ties the arm tips + carries the lock columns
            if (L.rotorAbove) for (const s of mSol) mirrorZ(s, (zP0 + zP1)/2);   // motor bolts to the TOP face when the rotor is above
        }
        if (!P.outrunner){
            // INRUNNER / CORELESS CARTRIDGE. Bore +0.05 mm radial (printed bores
            // close up ~0.1–0.2 mm ⌀; push fit + CA per README). The can slides
            // in from the TOP of the tube with the cartridge in your hand, shaft
            // down through the plate, rotor onto the shaft last — then the whole
            // stack drops into the nose and twists home at the open rim.
            const rB = P.motorD/2 + 0.05, zP0 = L.zPlate0;
            mSol.push(revolveZ([[rB, hubBot], [L.hubR, hubBot], [L.hubR, hubTop], [rB, hubTop]], 48));
            mSol.push(revolveZ([[rB, zP0], [rimR, zP0], [rimR, zLock], [rB, zLock]], 64));   // lock plate: the motor passes straight through it
            const hG = Math.min(rimR - L.hubR, Math.max(0, zP0 - hubBot) - 0.5);                          // 45° gussets under the plate — self-supporting
            if (hG > 1.5) for (let k = 0; k < 3; k++)
                mSol.push(radialPlate([[L.hubR - 0.4, zP0 - hG], [rimR, zP0], [rimR, zP0 + 0.6], [L.hubR - 0.4, zP0 + 0.6]], 2.0, TAU*k/3 + TAU/6));
        }
        if (L.sternActive){
            const rSb = L.sternMotorD/2 + 0.05, rSo = L.sternMotorD/2 + P.hubWall;
            if (P.outrunner){
                // SAME PART, MIRRORED. The stern motor is the same can as the nose one, so
                // it gets the same bolt plate: clone what was just built, reflect it under
                // the lock plate and clock it 60° so the two hole patterns interleave.
                const nosePlate = mSol.slice();
                for (const s of nosePlate){
                    const c = { V: new Float32Array(s.V), I: new Uint32Array(s.I) };
                    mSol.push(rotZ(mirrorZ(c, L.zPlate0), TAU/6));
                }
            } else {
                // STERN MOTOR SOCKET — press-fit tube on the plate UNDERSIDE, facing down.
                // Only valid for a coreless can: an outrunner's bell spins and cannot be
                // gripped by its body. Bore +0.05 radial, CA per README.
                mSol.push(revolveZ([[rSb, L.zSternSock], [rSo, L.zSternSock], [rSo, L.zPlate0 + 0.6], [rSb, L.zPlate0 + 0.6]], 48));
                const hGs = Math.min(rimR - rSo, L.zPlate0 - L.zSternSock - 1);
                if (hGs > 1.5) for (let k = 0; k < 3; k++)
                    mSol.push(radialPlate([[rSo - 0.4, L.zPlate0 - hGs], [rimR, L.zPlate0], [rimR, L.zPlate0 + 0.6], [rSo - 0.4, L.zPlate0 + 0.6]], 2.0, TAU*k/3));
            }
        }
        // TWIST-LOCK RECEIVER + cartridge columns (both outrunner styles): 3 columns
        // on the cartridge rim rise into a floor/ceiling shelf ring in the nose.
        // Insert from BELOW (columns into the 40° entry gaps), push to the soft
        // stop, twist 42° CW: floor wedge lifts the columns 0.25 into the ceiling —
        // clamped. Thrust (up) bears on the ceiling; the stop wall ends travel.
        // ═══ HUB + SPIDER ═══════════════════════════════════════════════════════
        // Rebuilt from scratch. What was here: concentric wall arcs, a floor shelf, a
        // separate lift wedge, a ceiling, a stop wall, a full tie-ring, and five square-
        // ended spokes — 22 solids, and a load path that went motor → rails → spokes →
        // shelves, every hand-off a sharp step. The rings added flexible modes, the
        // 1.2 mm ledges were the fatigue site, and the whole stack began 2.6 mm above
        // the bed as a bridge.
        //
        // Now: ONE hub that stands on the build plane and carries the receiver as part
        // of its own wall, and SIX ribs that run uninterrupted from that hub out to the
        // intake ring. Six because the lug interface is threefold — phased on JT.lugMid,
        // every lug reaction lands on a rib instead of between two of them, which the
        // old fivefold spider could never do. No hoop: the ribs are 10 mm tall over a
        // 13 mm span and cannot buckle, so a hoop would only add a mode to ring.
        {
            const rHubI = rimR + 1.7;              // bore — the columns pass at ANY rotation
            const rHubO = rimR + 3.3;              // 1.6 mm wall = 4 perimeters at 0.4
            const zCeil = zLock + 3.55;            // ceiling underside = the axial shoulder
            const zHubT = zLock + 4.75;
            const rCeilI = rimR - 0.2;             // reaches in over the column tops
            // 0 · The 3 cartridge lock columns are GONE. They retained a removable plate, and with
            // the plate now integral to the hub there is nothing to retain — keeping them would
            // leave the motor's reaction torque crossing a twist-lock on its way to the frame,
            // which is the whole reason for merging.
            // 1 · THE HUB. One revolve, on the bed, whose top flange IS the thrust
            //     ceiling — not three shelves stacked on three rails.
            sol.push(revolveZ([
                [rHubI, zFeetM], [rHubO, zFeetM],
                [rHubO, zHubT], [rCeilI, zHubT],
                [rCeilI, zCeil], [rHubI, zCeil],
            ], M));
            // 2 · LOCATING LAND. Three arcs of true cylinder at rimR + 0.15 that centre
            //     the cartridge plate; the hub ceiling above is its axial shoulder. They
            //     stop 0.4 mm below the columns and sit off the column entry arcs, so
            //     nothing they do interferes with insertion.
            for (let k = 0; k < 3; k++)
                sol.push(sectorShell(L.zPlate0 - 0.6, zLock - 0.4,
                    TAU*k/3 + TAU*100/360, TAU*k/3 + TAU*140/360, () => rimR + 2.7, 2.55));
            // 3 · FLOOR POCKETS. One solid each, from the build plane up to a helical
            //     lift: the column twists 42° onto it, rises 0.25 mm into the ceiling and
            //     stops dead against the pocket's end face. Shelf, wedge and stop wall
            //     were three separate intersecting solids; this is one, and it is not a
            //     bridge — it starts on layer 1.
            for (let k = 0; k < 3; k++){
                const aC = TAU*k/3 + TAU/6;
                sol.push(rampSector(rimR + 0.2, rimR + 2.5, aC + TAU*20/360, aC + TAU*56.5/360,
                    zFeetM, zLock - 0.25, zLock, 26));
            }
            // 4 · SIX RIBS, hub to intake ring, one solid each, on the bed for their whole
            //     span. Tapered 100% → 60% of hub height, 2.2 mm thick, with a 2.0 mm
            //     fillet into the hub and 1.6 mm into the spigot wall — the fillets are
            //     thickness, swept, so they cost no extra solids and no concave profile.
            // fillets are thickness, swept, so they cost no extra solids and no concave
            //     profile. Radii are deliberately staggered against the pads and pockets:
            //     three features sharing one cylinder read as tangent contact, not overlap.
            const rRibI = rHubO - 1.1, rRibO = rSpO0 - 0.6;
            const zRibRoot = zHubT, zRibTip = zFeetM + (zHubT - zFeetM)*0.6;
            const fil = (d, R) => d >= R ? 0 : R - Math.sqrt(Math.max(0, R*R - (R - d)*(R - d)));
            for (let i = 0; i < 6; i++)
                sol.push(ribSweep(rRibI, rRibO, JT.lugMid + TAU*i/6, (r, f) => ({
                    zBot: zFeetM,
                    zTop: f <= 0.25 ? zRibRoot : zRibRoot + (zRibTip - zRibRoot)*(f - 0.25)/0.75,
                    t: 1.1 + fil(r - rRibI, 2.0) + fil(rRibO - r, 1.6),
                }), 20));
        }

        // ═══ MALE SIDE OF THE JOINT: ONE-PIECE STRUCTURAL SPIGOT ═══
        // A real 2.2 mm tube that IS part of the nose — not a floating ring with
        // tabs. It starts on the first printed layer (full 360° rim, maximum bed
        // adhesion), runs unbroken up through the slot to the hub, and carries
        // the three lugs as SOLID OUTWARD BOSSES on its outer face, with wall
        // material directly behind every one of them.
        //
        // What this replaces, and why the printed joint fell off: the old skirt's
        // bottom edge floated 6.6 mm above the bed and rested on the break-away
        // support ring; the lugs hung off that skirt on 0.5 mm-tall arms — ONE
        // extrusion layer — and faced INWARD off a surface that was itself only
        // held by supports. Snapping the support ring took the joint with it.
        //
        // Three features, all on one revolve:
        //   · PRESS RIM at zFeet, r = [rd−5.2, rd−3.0] — the same annulus as the
        //     cone flange top, so the nose lands on the cone 360° round, not on
        //     three little feet. This is the hard stop.
        //   · WALL at rd−3.0 — 0.4 mm inside the ledge opening (rd−2.6), so the
        //     whole tube passes the ramps at any rotation.
        //   · PILOT CONE 45° up to rd−0.4 in the clear bore above the ledges —
        //     centres the nose in the duct like a Morse taper, and prints as an
        //     exact 45° rise (no support). Everything above it steps back IN.
        const zFeet = L.zSlot0 - 9.6;
        const noseLow = zFeet;   // with the motor on a cartridge, NOTHING in the nose reaches below the spigot rim
        const rSpO = rSpO0, rSpI = rBoreM, rPil = L.rPilot;   // rim annulus == cone flange annulus, by construction
        const skT = Math.max(L.zSlot1 + 1, L.zSlot0 + 4.2), skB = zFeet;   // slot-anchored: the dome gussets root on this, so it must NOT follow the motor
        const zPil0 = L.zSlot0 - 3.15;                    // 0.15 above the ledge/stop-wall tops (zSlot0−3.3) — bore is clear 360° from here up
        const zPil1 = zPil0 + (rPil - rSpO);              // exactly 45°
        // WIRE PASSAGES. Below the bore rim the spigot must stay a closed ring (it is
        // the pressure wall and the pilot). Above it the spigot sits inside the slot
        // cavity, so the top band becomes 3 sectors with gaps — the motor leads leave
        // through those straight into the intake. Gaps are clocked BETWEEN the spoke /
        // gusset stations so nothing structural lands in one.
        const zRingTop = zPil1 + 3.4;
        const zSecT = Math.max(skT, zRingTop + 0.2);   // spigot top
        sol.push(revolveZ([
            [rSpI, zFeet], [rSpO, zFeet],                 // press rim on the cone flange
            [rSpO, zPil0], [rPil, zPil1],                 // 45° pilot cone into the bore lead-in chamfer
            [rPil, zPil1 + 0.8], [rSpO, zRingTop],        // land, then back in (inward = always printable)
            [rSpO, Math.min(zSecT, zRingTop + 0.6)], [rSpI, Math.min(zSecT, zRingTop + 0.6)],
        ], M));
        const zSecW = Math.min(zSecT, z0 - 3.5);   // gaps stop clear of the gusset root band (z0-3 upward)
        if (zSecW > zRingTop + 1.2){
            const gapH = L.sternActive ? TAU*11/360 : TAU*5/360;   // wider gaps when there are two motors to route
            // Gaps must sit HALF a gusset pitch off every gusset station, or a gusset
            // roots into thin air and the dome exports as a loose piece. TAU/(2*nS)
            // does that for nS = 3, 5, 6 and 7 alike.
            const gOff = TAU/(2*nS);
            for (let k = 0; k < 3; k++)
                sol.push(sectorShell(zRingTop, zSecW, TAU*k/3 + gOff + gapH, TAU*(k+1)/3 + gOff - gapH, () => rSpI, rSpO - rSpI));
            if (zSecT > zSecW + 0.2)
                sol.push(revolveZ([[rSpI, zSecW - 0.3], [rSpO, zSecW - 0.3], [rSpO, zSecT], [rSpI, zSecT]], M));   // full ring above the gaps
        } else if (zSecT > zRingTop + 0.4){
            sol.push(revolveZ([[rSpI, zRingTop], [rSpO, zRingTop], [rSpO, zSecT], [rSpI, zSecT]], M));   // no room for gaps: solid
        }
        // LUGS: 5×0.6 mm stepped courses growing 0.5 mm outward each — a ~40°
        // buttress off the wall, so the boss needs no support underneath and has
        // 2.2 mm of tube behind it in shear. Top course is the flat bearing face
        // that the ledge underside clamps, 0.15 mm below it when the rim bottoms.
        for (let i = 0; i < 3; i++){
            const a = TAU*i/3 + JT.lugMid, zT = zLU - 0.15;
            // ONE buttressed boss per lug. It was five stacked 0.6 mm courses — the same
            // "build it out of layers of shelf" habit as the old receiver, and five solids
            // where one does. Flat bearing face on top, 44° underside running straight
            // back into the wall: unsupported, and 2.2 mm of tube behind it in shear.
            sol.push(helixSweep([[-0.6, 0], [2.5, 0], [-0.6, -3.0]], rSpO,
                a - JT.lugHalf, a + JT.lugHalf, zT, zT, 22));
        }
        // struts: prime count. Hub→skirt strut is SPLIT: a tall inner plate rooted
        // at the part's lowest plane (prints from the bed — the old floating plate
        // started 19 mm up with a 17 mm flat underside) + a short outer stub that
        // bridges 4 mm to the skirt. Inner plate stops at rd−5.5 to clear the
        // stern hooks (r ≥ rd−3) during the assembly twist.
        for (let i = 0; i < nS; i++){
            const a = TAU*i/nS;
            // no hub cage any more: the spokes above already tie the receiver to
            // the spigot wall. All that is left out here is the knee gusset.
            // knee gusset: ONE conformal plate whose outer edge runs 0.4 mm inside
            // the dome wall for its whole height — welded top to bottom, tapering
            // back to the skirt (box stacks read as a floating comb)
            // DOME TIE. This plate is the ONLY thing joining the dome shell to the
            // joint assembly (the slot has to stay open, so it cannot be a ring), and
            // it used to be gated on the dome still being wide at z0+strutH. On a
            // short, early-tapering body that test failed, no plate was built, and the
            // nose exported as two loose pieces. Now the plate always exists and its
            // top is found by walking UP the dome for as long as there is room.
            const rSk = L.hubSkirtR - 1.4;
            const rDome = z => rBody(z) - Math.max(0.35, P.wall*0.35);
            // ══ CEILING: THE DOME SPLIT ══ this rib is nose-BASE material, and above the split the
            // shell it climbs belongs to the CAP. A rib that keeps going is a POST STANDING IN THE
            // CAP'S BORE: the cap has to be pushed down over it, so it jams before the bayonet lugs
            // ever reach the ramps — three of them, ⌀56 against a ⌀53 bore, which is exactly what the
            // "cap cannot slide on" audit line has been reporting. It also cannot TIE anything up
            // there: there is no base material above the split for its top end to weld to, so the
            // climb bought nothing and cost the joint. Everything the rib does happens below zLid.
            const zLid = (L.zDomeCut || 1e9) - 0.8;
            const zClimb = Math.min(z0 + Math.max(2, P.strutH), zLid - 2.6);   // 2.6 = the rib's own half-height at its root
            let zG1 = Math.min(z0 + 1.5, Math.max(z0 + 0.5, zClimb));
            for (let z = z0 + 0.5; z <= zClimb; z += 0.5){
                if (rDome(z) < rSk + 2) break;
                zG1 = z;
            }
            const rG1 = Math.max(rDome(zG1), rSk + 2);
            const tW = P.strutT*0.5, tR = P.strutT*1.15;      // web vs flared-root half-thickness
            // Root flare: a linear ramp over the outer 28% at each end, so the rib arrives at
            // both surfaces thick and deep and thins through mid-span where there is no bending
            // moment. This is what replaces the square-ended slabs — those met the shell in a
            // butt joint with the smallest bonded area the geometry allowed, which is both a
            // stress riser and the weakest possible inter-layer bond.
            const flare = f => Math.max(0, Math.max(1 - f/0.28, (f - 0.72)/0.28));
            const mix = (lo, hi, f) => lo + (hi - lo)*Math.min(1, flare(f));
            // OUTER RIB: skirt foot up the dome wall.
            {
                const dz = zG1 - z0;
                sol.push(ribSweep(rSk - 0.8, rG1 + 0.5, a, (r, f) => {
                    const zc = z0 - 0.4 + dz*f, h = mix(2.05, 2.95, f);
                    // hard-clipped at the split as well as walked to it: the swept half-height is what
                    // actually punched through before, 2.55 mm above wherever the climb stopped
                    return { zBot: zc - h, zTop: Math.max(zc - h + 0.6, Math.min(zc + h, zLid)), t: mix(tW, tR, f) };
                }, 18));
            }
            // INNER RIB: receiver hub -> skirt, one continuous member with the outer rib.
            // It may only exist ABOVE the cone's sweep: below zClearOK the cone flange passes
            // through this radial band as the nose twists on, and a rib there would foul the
            // assembly interface. Starts at the first clear plane and grows up from it.
            const rHubO = rimR + 3.0;
            const zClearOK = Math.max(L.zSlot0 - 9.6 + 0.6, z0 + 0.6);
            const zRibTop = Math.min(zG1, zClearOK + Math.max(3, P.strutH*0.8));
            if (rSk - rHubO > 3 && zRibTop - zClearOK > 2){
                // Runs essentially FLAT, not climbing. A rising inner rib ends high on the hub
                // while the outer rib's foot is still low at the skirt, so the two cross in
                // bounding box and never touch in space — seven loose ribs in the STL. Held just
                // above the cone sweep, it lands in the outer rib's foot instead.
                const zMid = zClearOK + 2.6;
                sol.push(ribSweep(rHubO - 0.6, rSk + 1.2, a, (r, f) => {
                    const zc = zMid + 0.9*f, h = mix(1.95, 2.75, f);
                    return { zBot: Math.max(zClearOK, zc - h), zTop: zc + h, t: mix(tW, tR, f) };
                }, 16));
            } else if (rSk - rHubO > 3)
                L.info.push('nose spider: hub\u2192shell rib skipped \u2014 only ' + (zRibTop - zClearOK).toFixed(1)
                    + ' mm of clear height above the cone sweep at z ' + zClearOK.toFixed(1)
                    + '; raise Slot Z or Strut height to earn it back');
        }
        // (The SPAR RING is gone. It existed to tie the strut cage around the
        // motor hub; with the motor on a removable cartridge there is no hub and
        // nothing reaches the ring — it was shipping as a loose second island in
        // the nose STL. The receiver + spokes now carry that load directly.)
        L.spar = { rV: rimR + 3.3, nS };
        // BUILT-IN BREAK-AWAY SUPPORTS: two single-wall rings (0.8 mm) from the
        // bed plane up to 0.25 mm below the shell rim and skirt underside — the
        // gap makes them snap off clean. A fraction of the filament of slicer
        // tree/normal supports under those floating annular faces.
        if (P.breakRings !== false){
            // clamped OUT of the spigot band: the sacrificial ring must never sit
            // against the joint wall in any configuration (that adjacency is what
            // made the joint read as support material and snap off with it)
            const rRim = Math.max(rBody(z0) - P.wall*0.5, L.hubSkirtR + 1.6);
            // ONLY the shell rim needs one now. The spigot (and with it the whole
            // joint) starts on the bed as a closed ring — the ring that used to
            // prop it up is gone, which is the entire point of this revision.
            const supp = [
                revolveZ([[rRim - 0.4, noseLow], [rRim + 0.4, noseLow], [rRim + 0.4, z0 - 0.25], [rRim - 0.4, z0 - 0.25]], M),
            ];
            parts.push({ name: 'nose-support', color: 0x50506a, solids: supp });
        }
        {   // clocking DOT on the nose exterior above lug 0 — meets the stern's chevron at insert, its bar when locked
            const rD = Math.max(6, rBody(z0 + 0.8));
            sol.push(rotZ(box(rD - 0.5, rD + 1.0, -0.7, 0.7, z0 + 0.05, z0 + 2.2), JT.lugMid));
        }
        // ══ HOOKED PRONGS + BACKING DISC ══
        // One motor each side of the plate, one facing up and one facing down. Each can is bolted
        // to a thin symmetric disc on the bench, and the disc snaps into three hooked prongs.
        //
        // Each prong sits INSIDE a notch in the disc's rim, so the prong body — not friction —
        // carries the motor's reaction torque, and its hook curls radially INWARD over the notch
        // floor to grab the disc face and stop it lifting out. Rotation and removal are blocked by
        // the same feature, which is why the notch is a keyway rather than a clearance hole.
        //
        // Rigid prongs on purpose. A 2.7 mm-tall cantilever asked to flex 0.6 mm is at 4 % strain,
        // which ABS-CF does not survive, so the disc goes in by TILT: slip its rim under two hooks,
        // then press the third past its 45° lead-in. The relief slot outboard of each prong leaves
        // what little flex there is available. Nothing here relies on a snap that would break.
        if (P.outrunner && mSol.length){
            const tD = L.tDisc;
            // wP is the prong's circumferential width, hookIn the lip's inward reach over disc
            // material. Both grew with the keyway (L.dNotch/L.wNotch): the old 1.6 × 2.9 mm post
            // with a 0.8 mm lip was a matchstick and they snapped off the plate. Each prong now
            // also gets a 45° root gusset outboard of the disc rim.
            const wP = L.wNotch - 0.3;
            const prongs = (zSeat, up, rD, canR) => {
                const sgn = up ? 1 : -1;
                const rNF = rD - L.dNotch;
                // The lip reaches inward over disc material, but never inboard of the can it holds:
                // past that line it is a hook under a spinning bell, not a retainer.
                const hookIn = clamp(rNF - (canR || 0) - 0.5, 0.55, 1.0);
                for (let k = 0; k < 3; k++){
                    const a = TAU*k/3 + TAU/6;
                    // POST: fills the notch radially and circumferentially — this is the keyway that
                    // carries the motor's reaction torque — and sinks 0.9 mm INTO the plate so it is
                    // welded to it rather than balanced on its face. It runs past the disc's top face,
                    // because the notch has no disc material between rNF and rD for it to hit.
                    const zTopFace = zSeat + sgn*tD;                     // the disc's outer face
                    const zHk0 = zTopFace + sgn*0.15;                    // hook underside: CLEARS the disc
                    const zb0 = zSeat - sgn*1.4, zb1 = zHk0 + sgn*(0.55 + hookIn);
                    mSol.push(rotZ(box(rNF, rD, -wP/2, wP/2, Math.min(zb0, zb1), Math.max(zb0, zb1)), a));
                    // ROOT GUSSET. Bending at the root is what broke these off: a square post on a
                    // flat plate face is a stress raiser with a layer line running straight across
                    // it. A 45° fillet moves the root out of that plane and roughly triples the
                    // section resisting the motor's reaction torque. It sits OUTBOARD of the disc's
                    // rim (rD → rD+gus) so it cannot foul the disc, and the plate rim now carries
                    // 2.6 mm of shelf out there for exactly this (see rimNom). Its inboard face
                    // reaches 0.3 mm past rD, which is inside the notch — empty space — so the
                    // gusset welds to the post rather than kissing it.
                    const gus = Math.min(2.6, rimR - rD);
                    if (gus > 0.8) mSol.push(radialPlate([[rD - 0.3, zSeat - sgn*1.4], [rD + gus, zSeat - sgn*1.4],
                                                          [rD + gus, zSeat], [rD - 0.3, zSeat + sgn*(gus + 0.8)]], wP, a));
                    // HOOK: the lip that actually traps the disc. Twice now this has been shaped so
                    // that it retained nothing. First as a box whose underside sat 0.5 mm BELOW the
                    // disc's face — inside the disc, not over it. Then as a wedge reaching inward as
                    // it rose, which is worse than it looks: its LOWEST point only reached rNF, and
                    // at that radius there is no disc — rNF is the notch floor, so the underside
                    // overhung the empty notch. Full inward reach only arrived 1.3 mm up, by which
                    // point the disc could lift clean out beneath it.
                    //
                    // A retaining lip has to have its inward reach AT THE BOTTOM, immediately above
                    // the disc's face. So: a 0.55 mm ledge starting 0.15 mm clear of the disc,
                    // overhanging 0.8 mm inboard of the notch floor over real disc material, then a
                    // 45° ramp back out to the post for the lead-in. Printed, the 0.8 mm ledge is a
                    // short eave — well inside what FDM bridges cleanly — and the ramp is the face
                    // the disc cams against on the way in. Mirrored for the stern prongs, where the
                    // retaining face becomes an upward-facing surface and the ramp the overhang.
                    const zL1 = zHk0 + sgn*0.55, zL2 = zL1 + sgn*hookIn;
                    mSol.push(radialPlate([[rD, zHk0], [rNF - hookIn, zHk0], [rNF - hookIn, zL1],
                                           [rNF, zL2], [rD, zL2]], wP, a));
                }
            };
            prongs(L.zPlate1, true, L.rDiscN, P.motorD/2);
            if (L.sternActive) prongs(L.zPlate0 - L.plateT, false, L.rDiscS, (L.sternMotorD || P.motorD)/2);
            // Weld collar: carries the plate rim 1.2 mm into the hub wall so the two are one piece
            // in shear, not a 0.25 mm clearance fit that a slicer prints as separate objects.
            {
                const zW0 = L.sternActive ? L.zPlate0 - L.plateT : L.zPlate0;
                mSol.push(revolveZ([[rimR - 0.6, zW0], [rimR + 1.2, zW0],
                                    [rimR + 1.2, L.zPlate1], [rimR - 0.6, L.zPlate1]], 96));
            }
            // The disc itself: a plain annulus, three notches, three through-holes on the can's
            // circle, and a centre relief so the can's boss cannot hold it off its bolt face.
            // Built PER CAN. Each motor gets a disc sized to its own body and drilled to its own
            // bolt circle — the two cans are chosen independently (the nose one to reach rpm, the
            // stern one to make volts), so assuming they share a hole pattern was never safe. It was
            // previously reported as an advisory to check by hand; now the geometry just matches.
            const RING_MIN = 0.9;                    // 2+ extrusions between slot and bore
            const mkDisc = (rDisc, bc, holeD, bossD, tag) => {
                const d = [], rNFd = rDisc - L.dNotch;
                const hsD = (holeD + 0.15)/2;
                const rShaft = P.shaftD/2 + 0.6;     // the bore can never go below this
                let rBoreD = Math.max(bossD/2 + 0.25, rShaft);
                let bcUsed = bc, note = '';
                let rHi = bc/2 - hsD;
                const EPS = 1e-6;
                const askedRing = rHi - rBoreD;
                if (askedRing < RING_MIN - EPS){
                    const relief = Math.min(rBoreD - rShaft, RING_MIN - askedRing);
                    if (relief > 0.01){ rBoreD -= relief; note = 'bore relieved to \u2300' + (2*rBoreD).toFixed(1); }
                    if (rHi - rBoreD < RING_MIN - EPS){
                        bcUsed = 2*(rBoreD + RING_MIN + hsD);
                        rHi = bcUsed/2 - hsD;
                        note = (note ? note + ', ' : '') + 'BOLT CIRCLE opened ' + bc + ' \u2192 ' + bcUsed.toFixed(1) + ' mm';
                    }
                }
                rHi = Math.max(0.4, rHi);
                const rHo = bcUsed/2 + hsD;
                const thN = Math.min(TAU/8, (L.wNotch/2 + 0.35)/Math.max(1, rNFd));
                const thH = Math.min(TAU/11, (hsD + 0.1)/Math.max(1, bcUsed/2));
                L.discFit = L.discFit || {};
                L.discFit[tag] = { bc: bcUsed, bcAsked: bc, holeD, ring: rHi - rBoreD, boreD: 2*rBoreD, note };
                // A relieved bore is a routine internal adjustment; a moved bolt circle means the
                // disc no longer matches the can's published pattern, which the user must check.
                if (bcUsed !== bc){
                    L.warn.push(tag + ' disc: the can\u2019s ' + bc + ' mm circle with \u2300' + holeD
                        + ' holes left only ' + askedRing.toFixed(2) + ' mm between slot and bore \u2014 unprintable, so the '
                        + note + '. The disc NO LONGER MATCHES the can\u2019s published pattern \u2014 check it before printing.');
                    if (Array.isArray(L.diags))
                        L.diags.push(diag('MOTOR.DISC_PATTERN', 'warn', 'bc', bcUsed,
                            'bolt circle moved off the can\u2019s published pattern — check before printing'));
                }
                else if (note)
                    L.info.push(tag + ' disc: ' + note + ' to keep ' + RING_MIN.toFixed(1)
                        + ' mm of material between the bolt slots and the bore; the ' + bc
                        + ' mm circle and \u2300' + holeD + ' holes are unchanged.');
                // inner ring (bore -> inside the holes) and outer ring (outside the holes -> rim),
                // tied by 3 webs BETWEEN the holes; the hole bands stay open through the full thickness
                d.push(revolveZ([[rBoreD, 0], [rHi, 0], [rHi, tD], [rBoreD, tD]], 48));
                d.push(revolveZ([[rHo, 0], [rNFd, 0], [rNFd, tD], [rHo, tD]], 64));
                for (let k = 0; k < 3; k++){
                    const aH0 = TAU*k/3 + thH, aH1 = TAU*(k+1)/3 - thH;
                    d.push(sectorShell(0, tD, aH0, aH1, () => rHo + 0.15, rHo + 0.15 - (rHi - 0.15)));
                }
                for (let k = 0; k < 3; k++){   // rim, minus the three notches
                    const a0 = TAU*k/3 + TAU/6 + thN, a1 = TAU*(k+1)/3 + TAU/6 - thN;
                    d.push(sectorShell(0, tD, a0, a1, () => rDisc, rDisc - (rNFd - 0.15)));
                }
                return d;
            };
            // Position it. exportPart re-zeroes for the bed, so authoring at the seat costs nothing
            // and the preview stops lying about where the part goes.
            const clone = (s, dz, flip) => {
                const c = { V: new Float32Array(s.V), I: new Uint32Array(s.I) };
                if (flip) mirrorZ(c, 0);
                for (let i = 2; i < c.V.length; i += 3) c.V[i] += dz;
                return c;
            };
            parts.push({ name: 'disc', color: 0x9fd6ff,
                solids: mkDisc(L.rDiscN, P.mountBC, P.mountHole, P.bossD, 'nose').map(s => clone(s, L.zPlate1, false)) });
            if (L.sternActive) parts.push({ name: 'disc-stern', color: 0x7fd3a8,
                solids: mkDisc(L.rDiscS, L.sternMountBC, L.sternMountHole, L.sternBossD, 'stern')
                    .map(s => clone(s, L.zPlate0 - L.plateT, true)) });
        }
        // The plate is part of the nose base now, so it ships INSIDE that STL.
        if (mSol.length) for (const s of mSol) sol.push(s);
        parts.push({ name: 'nose', color: 0xff8833, solids: sol });
    }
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
    return parts;
}

export { buildBody };
