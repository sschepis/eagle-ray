// Joint assembly audit (pure): proves, on the SAME meshes that export, that the
// twist joint, dome bayonet, motor cartridge, disc retention, rotor bores and
// rotor sweep all actually assemble. A pure function of (P, L, parts) — the only
// imports are the shared math/body helpers.
import { TAU, clamp } from '../../lib/math.js';
import { rBody } from '../params.js';
// ───────────── Joint assembly audit ─────────────
// Runs on the SAME meshes that export. Proves, numerically, the four things the
// 08-10 prints failed on: the cone passes the ledges, the cone seats on the
// socket line, posts+feet stop exactly on the flange plane, and the lugs ride
// under the ledges with wedge-range clearance. FAILs surface in the warnings bar.
function auditJoint(P, L, parts){
    const rd = L.rd, z0 = L.zSlot0, zLU = z0 - 5.5, zFeet = z0 - 9.6;
    const sols = n => { const p = parts.find(q => q.name === n); return p ? p.solids : []; };
    const scan = (ss, f) => { for (const s of ss){ const V = s.V; for (let i = 0; i < V.length; i += 3) f(Math.hypot(V[i], V[i+1]), Math.atan2(V[i+1], V[i]), V[i+2]); } };
    const R = [], chk = (ok, txt) => R.push((ok ? 'PASS  ' : 'FAIL  ') + txt);
    {   // PRESS SEAT: the surface the nose rim bottoms on, now integral to the stern. If it is absent
        // or at the wrong height the twist has nothing to clamp and the joint is simply loose — which
        // is what the cone was really for, so it needs its own check now that the cone is gone.
        const zFT = zFeet + 0.25;
        let top = -1e9, rMin = 1e9, hits = 0;
        scan(sols('stern'), (r, a, z) => {
            if (Math.abs(z - zFT) > 0.06 || r > rd - 0.2) return;
            hits++; if (z > top) top = z; if (r < rMin) rMin = r;
        });
        const ok = hits > 0 && Math.abs(top - zFT) < 0.05;
        chk(ok, ok ? 'press seat is IN THE STERN at z ' + top.toFixed(2) + ' = feet plane ' + zFeet.toFixed(2) + ' + 0.25 preload'
                   : 'no press seat at the feet plane — the nose rim bottoms on nothing, so the twist cannot clamp');
        const reach = hits > 0 && rMin <= L.rFlangeIn + 0.15;
        chk(reach, reach ? 'seat reaches r ' + rMin.toFixed(2) + ', inside the rim\u2019s inner edge r ' + L.rFlangeIn.toFixed(2) + ' — the rim lands on it 360\u00b0'
                         : 'seat reaches only r ' + (hits ? rMin.toFixed(2) : '\u2014') + ' but the rim\u2019s inner edge is r ' + L.rFlangeIn.toFixed(2) + ' — edge contact, not an annulus');
    }
    {   // nose: the spigot rim is the lowest thing outside the flange bore and must be a CLOSED ring;
        // only the lugs exceed the ledge opening below the ramps; nothing scrapes the bore
        const rSpO = L.rFlangeOut, rSpI = L.rFlangeIn, NB = 48, rim = new Array(NB).fill(false);
        let lowOut = 1e9, wide = 0, lugBad = 0, lugTop = -1e9, lugROut = 0, lugRIn = 1e9;
        scan(sols('nose'), (r, a, z) => {
            if (r > rSpI + 0.05 && z < lowOut) lowOut = z;
            if (z < z0 - 0.01 && r > wide) wide = r;
            if (Math.abs(z - zFeet) < 0.02 && r > rSpI - 0.15 && r < rSpO + 0.15)
                rim[((Math.round((a + TAU)/TAU*NB) % NB) + NB) % NB] = true;
            if (r > rd - 2.6 + 0.02 && z < z0 - 3.31){
                if (r > lugROut) lugROut = r; if (z > lugTop) lugTop = z;
                const d = Math.abs((((a - TAU*21/360) % (TAU/3)) + TAU/3 + TAU/6) % (TAU/3) - TAU/6);
                if (d > TAU*15.3/360 || z > zLU - 0.14 || z < zLU - 3.25) lugBad++;
            }
            if (Math.abs(z - (zLU - 0.15)) < 0.02 && r < lugRIn) lugRIn = r;   // inner edge of the bearing course: must be buried in the wall
        });
        const gaps = rim.filter(v => !v).length;
        chk(gaps === 0, 'spigot rim is a CLOSED 360° ring on the bed plane (' + (NB - gaps) + '/' + NB + ' sectors) — the joint is nose material, not support material');
        chk(Math.abs(lowOut - zFeet) < 0.01, 'nose hard stop: lowest point outside the flange bore z ' + lowOut.toFixed(2) + ' = flange plane ' + zFeet.toFixed(2) + ' (rim presses the cone flange all the way round)');
        chk(wide < rd - 0.12, 'nose in bore: widest submerged point r ' + wide.toFixed(2) + ' vs bore r ' + rd.toFixed(2) + ' → ' + (rd - wide).toFixed(2) + ' mm pilot clearance');
        chk(lugBad === 0, 'only the 3 lugs stand wider than the ledge opening below the ramps (' + lugBad + ' stray mesh points)');
        chk(zLU - lugTop >= 0.14, 'lug top z ' + lugTop.toFixed(2) + ' rides ' + (zLU - lugTop).toFixed(2) + ' mm under the ledge underside (wedge closes 0.35 → ~0.2 clamp)');
        chk(lugROut - (rd - 2.6) > 1.5, 'lug↔ledge radial engagement ' + (lugROut - (rd - 2.6)).toFixed(2) + ' mm');
        chk(lugRIn <= rSpO - 0.3, 'lugs root INTO the spigot wall (bearing course reaches r ' + lugRIn.toFixed(2) + ' ≤ wall face ' + rSpO.toFixed(2) + ') — solid material behind every boss');
    }
    if (L.rDomeBore && L.domeStarts){
        // ══ DOME BAYONET: CAN THE CAP ACTUALLY GO ON? ══
        // There was no assembly check on this joint, and it shipped un-assemblable: two 144° male
        // ribs against two 144° female ridges over the SAME axial span, so the halves met solid
        // material the instant they touched and no rotation let the cap enter. Both printed parts
        // were scrap. Every OTHER interface here is audited on the built meshes; this one was
        // audited only for whether the rotor fits through the hole, which it passed.
        //
        // Two conditions, measured on the meshes that export:
        //   drop-on  at the insertion rotation the two feature sets are ANGULARLY DISJOINT
        //   capture  at the seated rotation they overlap RADIALLY, with the lug BELOW the ramp
        const ramp = [], lug = [], rampS = [], lugS = [];
        const spanOf = s => { let a0 = 1e9, a1 = -1e9, r0 = 1e9, r1 = 0, z0 = 1e9, z1 = -1e9;
            for (let i = 0; i < s.V.length; i += 3){
                const r = Math.hypot(s.V[i], s.V[i+1]);
                let a = Math.atan2(s.V[i+1], s.V[i])*180/Math.PI; if (a < 0) a += 360;
                if (a < a0) a0 = a; if (a > a1) a1 = a;
                if (r < r0) r0 = r; if (r > r1) r1 = r;
                if (s.V[i+2] < z0) z0 = s.V[i+2]; if (s.V[i+2] > z1) z1 = s.V[i+2];
            }
            return { a0, a1, r0, r1, z0, z1 };
        };
        // The ramps live on the collar and the lugs inside the cap bore, so a radial-band test
        // identifies them without depending on triangle counts.
        for (const s of sols('nose')){ const b = spanOf(s);
            if (b.r0 > L.rDomeCol - 0.2 && b.r1 < L.rDomeBore - 0.5
                && b.z0 > L.zDomeCut && b.a1 - b.a0 > 5){ ramp.push(b); rampS.push(s); } }
        for (const s of sols('nose-cap')){ const b = spanOf(s);
            if (b.r1 <= L.rDomeBore + 0.05 && b.r0 > L.rDomeCol + 0.2
                && b.z0 > L.zDomeCut - 0.5 && b.a1 - b.a0 > 5){ lug.push(b); lugS.push(s); } }
        if (ramp.length && lug.length){
            // ══ THE TWO CHECKS THAT WERE MISSING ══ both measured off the exported meshes, because
            // the joint shipped un-screwable eight times while every ANGULAR check below passed.
            // Angles were never the problem; radius was.
            {
                // 1. NOTHING on the nose above the split may reach into the cap — and the test is the
                //    cap's WHOLE inner surface, not just the straight bore band. The first version of
                //    this check only looked inside the lap, and missed the feature that actually kept
                //    jamming the joint: the three dome-tie gussets, which climbed the shell for the
                //    full strut height and stood 6 mm past the split as POSTS in the cap's dome. The
                //    cap cannot be pushed down over a post, at any rotation, however good the bayonet
                //    arithmetic is. So: straight bore through the lap, shell bore above it, and the
                //    tightest station in the whole stack is what gets reported.
                const capHA = L.domeJoint ? L.domeJoint.capH : 8;
                const rCapIn = z => z <= L.zDomeCut + capHA ? L.rDomeBore
                                  : Math.min(L.rDomeBore, rBody(z) - P.wall);
                let worst = 1e9, maleMax = 0, maleZ = 0;
                for (const s of sols('nose')){ const V = s.V;
                    for (let i = 0; i < V.length; i += 3){
                        const z = V[i+2];
                        if (z < L.zDomeCut + 0.4) continue;
                        const r = Math.hypot(V[i], V[i+1]), slack = rCapIn(z) - r;
                        if (slack < worst){ worst = slack; maleMax = r; maleZ = z; }
                    } }
                const gap = worst === 1e9 ? 9.9 : worst;
                chk(gap >= 0.3, gap >= 0.3
                    ? 'cap bore slides on free: tightest male feature above the split is ⌀'
                      + (2*maleMax).toFixed(2) + ' at z ' + maleZ.toFixed(1) + ' in a ⌀'
                      + (2*L.rDomeBore).toFixed(2) + ' bore — ' + gap.toFixed(2)
                      + ' mm radial clearance all the way down'
                    : 'CAP CANNOT SLIDE ON — nose material at z ' + maleZ.toFixed(1) + ' reaches ⌀'
                      + (2*maleMax).toFixed(2) + ', ' + (-gap).toFixed(2) + ' mm INSIDE the cap’s own '
                      + 'inner surface there (bore ⌀' + (2*L.rDomeBore).toFixed(2) + '). Something on the '
                      + 'BASE stands up past the split — it must be clipped below z '
                      + L.zDomeCut.toFixed(1) + ', not tuned around.');
            }
            {
                // 2. The seam ODs must NOT be equal. The cap prints rim-down, so its first layer
                //    spreads proud of a flush nose and the two annular faces grind. The cap's rim
                //    is deliberately recessed; verify it on the mesh, not in the builder.
                //
                //    MEASURED ON THE SEAM PLANE ITSELF. This check used to take the max radius of any
                //    VERTEX within 0.45 mm of the split, and the shell revolve's z stations do not
                //    land there: on the cap side the window held no vertices at all, so it compared
                //    against ⌀0.00 and passed unconditionally, and on the nose side it read the
                //    COLLAR instead of the OD. A blind guard on the one failure the comment above
                //    says shipped twice. Both parts do have a rim ring exactly ON the split plane —
                //    that is the pair of annular faces that grind — so the two rims are read there,
                //    outboard of the bore so the collar and the register can never be mistaken for
                //    the skin, and an empty side is a failure rather than a zero.
                const rimOD = nm => { let m = -1;
                    for (const s of sols(nm)){ const V = s.V;
                        for (let i = 0; i < V.length; i += 3){
                            if (Math.abs(V[i+2] - L.zDomeCut) > 0.05) continue;
                            const r = Math.hypot(V[i], V[i+1]);
                            if (r >= L.rDomeBore && r > m) m = r;
                        } }
                    return m; };
                const rN = rimOD('nose'), rC = rimOD('nose-cap');
                const step = rN - rC;
                if (rN < 0 || rC < 0)
                    chk(false, 'seam step UNVERIFIED — the ' + (rN < 0 ? 'nose' : 'cap')
                        + ' has no rim material outboard of the bore on the split plane z '
                        + L.zDomeCut.toFixed(1) + ', so the two rims were never compared');
                else chk(step >= 0.25, step >= 0.25
                    ? 'seam is stepped, not flush: cap rim ⌀' + (2*rC).toFixed(2) + ' inside nose ⌀'
                      + (2*rN).toFixed(2) + ' — ' + step.toFixed(2)
                      + ' mm of relief, so the cap can turn without rubbing the nose’s OD'
                    : 'CAP AND NOSE ARE THE SAME ⌀ AT THE SEAM (' + step.toFixed(2)
                      + ' mm step) — the rim-down cap will grind on the nose and refuse to turn');
            }
            const occ = (arr, shift) => { const set = new Set();
                for (const b of arr) for (let a = Math.round(b.a0); a <= Math.round(b.a1); a++)
                    set.add(((a + shift)%360 + 360)%360);
                return set; };
            const mo = occ(ramp, 0), fSeat = occ(lug, 0), fIns = occ(lug, -(L.domeTwist || 60));
            let clash = 0, seatOv = 0;
            for (const a of fIns) if (mo.has(a)) clash++;
            for (const a of fSeat) if (mo.has(a)) seatOv++;
            const rEng = Math.min(ramp[0].r1, lug[0].r1) - Math.max(ramp[0].r0, lug[0].r0);
            const below = lug[0].z0 < ramp[0].z0 && lug[0].z1 < ramp[0].z1;
            chk(clash === 0, clash === 0
                ? 'dome cap DROPS ON: ' + lug.length + ' lugs (' + Math.round(lug[0].a1 - lug[0].a0)
                  + '°) clear all ' + ramp.length + ' ramps (' + Math.round(ramp[0].a1 - ramp[0].a0)
                  + '°) at the insertion rotation'
                : 'DOME CAP CANNOT GO ON — ' + clash + '° of the lugs still overlap the ramps at the '
                  + 'insertion rotation. ' + lug.length + ' lugs of ' + Math.round(lug[0].a1 - lug[0].a0)
                  + '° cannot pass ' + ramp.length + ' gaps of '
                  + Math.round(360/ramp.length - (ramp[0].a1 - ramp[0].a0)) + '°');
            chk(rEng > 0.3 && seatOv > 30 && below,
                (rEng > 0.3 && seatOv > 30 && below)
                ? 'dome cap is CAPTURED when seated: ' + seatOv + '° of bearing, ' + rEng.toFixed(2)
                  + ' mm radial engagement, lugs under the ramps'
                : 'dome cap does not lock: ' + seatOv + '° bearing, ' + rEng.toFixed(2)
                  + ' mm radial engagement' + (below ? '' : ', lugs NOT under the ramps'));
            // ══ AND CAN IT ACTUALLY BE TWISTED? ══ Drop-on and capture only test the two END
            // states. A joint can pass both and still bind halfway, because the ramp is helical: it
            // has to draw the lug DOWN as it turns, and that only works if the lug's top surface
            // follows the ramp's underside at the same lead. Mismatched leads either jam solid or
            // never clamp. Measured on the meshes, per-degree, not from the builder's own constants.
            const band = [Math.max(ramp[0].r0, lug[0].r0) + 0.05, Math.min(ramp[0].r1, lug[0].r1) - 0.05];
            const under = new Map(), top = new Map();
            const sweep = (ss, pick, into) => {
                for (const s of ss){ const V = s.V, I = s.I;
                    for (let t = 0; t < I.length; t += 3){
                        const p = [I[t]*3, I[t+1]*3, I[t+2]*3];
                        for (let i = 0; i <= 3; i++) for (let j = 0; j <= 3 - i; j++){
                            const u = i/3, v = j/3, w = 1 - u - v;
                            const x = V[p[0]]*w + V[p[1]]*u + V[p[2]]*v;
                            const y = V[p[0]+1]*w + V[p[1]+1]*u + V[p[2]+1]*v;
                            const z = V[p[0]+2]*w + V[p[1]+2]*u + V[p[2]+2]*v;
                            const r = Math.hypot(x, y);
                            if (r < band[0] || r > band[1] || z < L.zDomeCut) continue;
                            let a = Math.atan2(y, x)*180/Math.PI; if (a < 0) a += 360;
                            const k = Math.round(a), cur = into.get(k);
                            if (cur === undefined || pick(z, cur)) into.set(k, z);
                        }
                    }
                }
            };
            if (band[1] > band[0]){
                sweep(rampS, (z, c) => z < c, under);      // ramp underside — the ramps ONLY
                sweep(lugS, (z, c) => z > c, top);         // lug top — the lugs ONLY
                let gMin = 1e9, gMax = -1e9, shared = 0, gAt = 0;
                for (const [a, zt] of top){
                    const zu = under.get(a);
                    if (zu === undefined) continue;
                    shared++;
                    const g = zu - zt;
                    if (g < gMin){ gMin = g; gAt = a; }
                    if (g > gMax) gMax = g;
                }
                const ok = shared > 20 && gMin > -0.05 && gMin < 1.2;
                chk(ok, shared === 0
                    ? 'dome twist UNVERIFIED — lug and ramp never share an angle in the r ' + band[0].toFixed(1)
                      + '\u2013' + band[1].toFixed(1) + ' band, so nothing bears on anything'
                    : ok
                    ? 'dome cap TWISTS HOME: lug top tracks the ramp underside over ' + shared
                      + '\u00b0 of engagement, ' + gMin.toFixed(2) + '\u2013' + gMax.toFixed(2)
                      + ' mm clearance the whole way (the two helices share a lead)'
                    : gMin <= -0.05
                    ? 'dome cap JAMS at ' + gAt + '\u00b0: the lug stands ' + (-gMin).toFixed(2)
                      + ' mm INTO the ramp there. It will drop on and then refuse to turn.'
                    : 'dome cap turns but never clamps: the smallest lug\u2013ramp gap through the twist is '
                      + gMin.toFixed(2) + ' mm, so the helix bottoms out before it draws anything tight');
                // the twist must also STOP, or it just spins past engagement
                let stopHits = 0;
                for (const s of sols('nose')){ const b = spanOf(s);
                    if (b.a1 - b.a0 < 20 && b.r1 > L.rDomeCol && b.r0 < L.rDomeBore && b.z0 > L.zDomeCut) stopHits++; }
                chk(stopHits >= ramp.length, stopHits >= ramp.length
                    ? stopHits + ' hard stops end the twist \u2014 it cannot be turned past engagement'
                    : 'only ' + stopHits + ' hard stops for ' + ramp.length + ' ramps: the cap can be over-rotated off its lugs');
            }
        } else chk(false, 'dome bayonet features not found — the audit cannot see the joint it is meant to check');
    }
    if (L.rDomeBore){   // the whole point of the split: the rotor must pass the cap opening
        let rr = 0;
        for (const nm of ['crown', 'rotor']) for (const s of sols(nm)){ const V = s.V;
            for (let i = 0; i < V.length; i += 3) rr = Math.max(rr, Math.hypot(V[i], V[i+1])); }
        if (rr > 0) chk(rr < L.rDomeBore - 0.5, 'rotor ⌀' + (2*rr).toFixed(0) + ' drops through the ⌀' + (2*L.rDomeBore).toFixed(0) + ' cap opening (' + (L.rDomeBore - rr).toFixed(1) + ' mm side clearance)');
    }
    {   // the cartridge must be ONE piece and must actually bear on its plate
        const ns = sols('nose');
        if (ns.length && P.outrunner && L.rDisc){
            // 1 · the plate must exist inside the nose, spanning its own thickness
            let plate = 0;
            scan(ns, (r, a, z) => {
                if (r < L.rDisc + 0.7 && z > L.zPlate0 + 0.2 && z < L.zPlate1 - 0.2) plate++;
            });
            chk(plate > 0, plate > 0
                ? 'bolt plate is INSIDE the nose base (z ' + L.zPlate0.toFixed(1) + '\u2013' + L.zPlate1.toFixed(1)
                  + ') \u2014 no removable cartridge in the motor load path'
                : 'bolt plate missing from the nose base \u2014 the motor has nothing to bolt to');
            // 2 · and it must be WELDED to the hub wall, not clearance-fitted inside it. This is the
            //     whole point of the merge: thrust and reaction torque cross continuous material.
            const wLo = L.rDisc, wHi = L.rDisc + 6;            // excludes the prongs and the shell
            let collarOut = 0, hubIn = 1e9, seen = 0;
            scan(ns, (r, a, z) => {
                if (r < wLo || r > wHi) return;
                if (z > L.zPlate0 + 0.3 && z < L.zPlate1 - 0.3 && r > collarOut) collarOut = r;
                if (z > L.zPlate1 + 0.2 && z < L.zPlate1 + 6){ seen++; if (r < hubIn) hubIn = r; }
            });
            const weld = (collarOut > 0 && seen > 0) ? collarOut - hubIn : NaN;
            chk(weld >= 0.6, Number.isFinite(weld) && weld >= 0.6
                ? 'plate rim is WELDED into the hub wall: ' + weld.toFixed(2) + ' mm of shared material (collar out to r '
                  + collarOut.toFixed(2) + ', hub bore r ' + hubIn.toFixed(2) + ')'
                : (Number.isFinite(weld) ? 'plate rim only ' + weld.toFixed(2) : 'plate rim weld UNMEASURED (no mesh points in the window)') + ' mm into the hub wall \u2014 under 0.6 mm the slicer prints them as separate objects and the motor load crosses a seam');
        }
    }
    if (P.outrunner && L.discFit){
        // ══ ARE THE BOLT SLOTS ENCLOSED? ══ The only material between a slot and the central boss
        // bore is one ring. Below ~2 extrusions it does not print, the three slots merge into the
        // bore, and the disc comes off the bed as a rim on three tabs with the screws bearing on
        // nothing — while still reporting closed, manifold and positive-volume.
        for (const tag in L.discFit){
            const f = L.discFit[tag];
            chk(f.ring >= 0.8, f.ring >= 0.8
                ? tag + ' disc slots enclosed: ' + f.ring.toFixed(2) + ' mm of ring between slot and ⌀'
                  + f.boreD.toFixed(1) + ' bore, on a ' + f.bc.toFixed(1) + ' mm circle'
                  + (f.note ? ' (' + f.note + ')' : '')
                : tag + ' disc: only ' + f.ring.toFixed(2) + ' mm between the bolt slots and the ⌀'
                  + f.boreD.toFixed(1) + ' bore — it will print as an outer rim on three tabs with nothing under the screws');
        }
    }
    if (P.outrunner && L.rDisc){
        // ══ DO THE PRONGS ACTUALLY RETAIN THE DISC? ══ There was no check on this, and the hook
        // shipped twice in a shape that held nothing — first sitting inside the disc, then
        // overhanging the empty notch instead of disc material. Both looked like hooks in the
        // render. Retention is two measurable facts, so measure them on the mesh that exports:
        //
        //   grip   mount material EXISTS above the disc's outer face, inboard of the notch floor —
        //          that overlap is the only thing stopping the disc lifting out
        //   clear  and NO mount material inside the disc's own thickness at those radii, or the
        //          disc cannot seat in the first place
        const ns = sols('nose');
        for (const [side, zSeat, sgn, rDsc] of [['nose', L.zPlate1, 1, L.rDiscN],
                                                 ['stern', L.zPlate0 - L.plateT, -1, L.rDiscS]]){
            if (side === 'stern' && !L.sternActive) continue;
            const nf = rDsc - L.dNotch;   // this side's own notch floor — the discs differ now
            const zFace = zSeat + sgn*L.tDisc;
            let grip = 0, foul = 0, gripR = 0;
            scan(ns, (r, a, z) => {
                if (r >= nf || r < nf - 2.5) return;   // inboard of THIS side's notch floor only
                const dz = sgn*(z - zFace);
                if (dz > 0.05 && dz < 1.6){ grip++; gripR = Math.max(gripR, nf - r); }
                if (sgn*(z - zSeat) > 0.15 && dz < -0.05) foul++;
            });
            chk(grip > 0, grip > 0
                ? side + ' prongs GRIP the disc: lip overhangs ' + gripR.toFixed(2)
                  + ' mm inboard of the notch floor, above the disc face at z ' + zFace.toFixed(1)
                : side + ' prongs DO NOT RETAIN the disc \u2014 no material above its face inboard of the notch floor, so it lifts straight out');
            chk(foul === 0, foul === 0
                ? side + ' disc seats: nothing intrudes into its ' + L.tDisc.toFixed(1) + ' mm thickness'
                : side + ' hook intrudes INTO the disc thickness (' + foul + ' samples) \u2014 the disc cannot seat');
        }
    }
    {   // ══ ROTOR SHAFT BORES ══ measured on the mesh that exports, because "the bore is right" was
        // previously an assumption: both rotors shipped a through-bore the full length of the part,
        // with nothing registering the rotor's height on the shaft.
        const want = P.shaftD + clamp(P.shaftFit, -0.1, 0.4);
        for (const [nm, key] of [['crown', 'crownBore'], ['stern-rotor', 'sternBore']]){
            const ss = sols(nm);
            if (!ss.length) continue;
            let rMin = 1e9, zLo = 1e9, zHi = -1e9;
            scan(ss, (r, a, z) => { if (r > 0.1 && r < rMin) rMin = r; if (z < zLo) zLo = z; if (z > zHi) zHi = z; });
            const gotD = 2*rMin, depth = L[key + 'Depth'] || 0;
            chk(Math.abs(gotD - want) < 0.02, Math.abs(gotD - want) < 0.02
                ? nm + ' bore ⌀' + gotD.toFixed(2) + ' = ⌀' + P.shaftD + ' shaft '
                  + (P.shaftFit >= 0 ? '+' : '') + P.shaftFit.toFixed(2) + ' as specified'
                : nm + ' bore ⌀' + gotD.toFixed(2) + ' does not match the specified ⌀' + want.toFixed(2));
            // A bore deeper than the shaft is a through-hole with extra steps: nothing stops the
            // rotor, and the surplus length prints oval.
            const span = zHi - zLo, shaftL = (P.motorShaftL || 5);
            chk(depth > 1.5 && depth < span - 1, depth > 1.5 && depth < span - 1
                ? nm + ' bore is BLIND: ' + depth.toFixed(1) + ' mm deep for a ' + shaftL.toFixed(1)
                  + ' mm shaft in a ' + span.toFixed(1) + ' mm hub — flat seat sets the height'
                : nm + ' bore depth ' + depth.toFixed(1) + ' mm in a ' + span.toFixed(1)
                  + ' mm hub — not a blind bore, so nothing registers the rotor on the shaft');
        }
    }
    {   // break-away supports must not touch the joint: nothing sacrificial may be in the load path
        let bad = 0, n = 0;
        const bandLo = L.rFlangeIn - 0.5, bandHi = L.rFlangeOut + 0.5;
        scan(sols('nose-support'), (r, a, z) => { n++; if (r > bandLo && r < bandHi) bad++; });
        chk(n === 0 || bad === 0, 'no break-away support anywhere in the joint zone (' + bad + ' points) — snapping the rings cannot remove any connector');
    }
    {   // ROTOR SWEEP vs STATIC NOSE. The rotor turns, so its true footprint is its
        // swept solid of revolution — an (r,z) region, not a shape at one angle. Static
        // nose material inside that region is not a tight clearance, it is an assembly
        // impossibility: the two STLs interpenetrate and no amount of twisting helps.
        // Every other check here is about the joint; this one is about whether the
        // machine can be put together at all.
        const rotor = [].concat(sols('crown'), sols('rotor'));
        if (rotor.length){
            // The rotor part is built in PRINT coordinates (its own base plane at z 0) and
            // only the ghost shows it assembled — so comparing it as-built against the nose
            // is a guaranteed false pass. Lift it onto its assembly datum first.
            const dz = L.zCrownRef;
            const CELL = 0.5, key = (r, z) => Math.floor(r/CELL) + ',' + Math.floor(z/CELL);
            const zSpan = ss => { let a = 1e9, b = -1e9;
                for (const s of ss){ const V = s.V; for (let i = 2; i < V.length; i += 3){ if (V[i] + dz < a) a = V[i] + dz; if (V[i] + dz > b) b = V[i] + dz; } }
                return [a, b]; };
            const [rzA, rzB] = zSpan(rotor);
            // rasterize triangles, not vertices: a thin static rib can sit entirely
            // inside a rotor triangle and never touch one of its corners
            const raster = (ss, into, zA, zB, off) => {
                for (const s of ss){ const V = s.V, I = s.I;
                    for (let t = 0; t < I.length; t += 3){
                        const a = I[t]*3, b = I[t+1]*3, c = I[t+2]*3;
                        if (Math.max(V[a+2], V[b+2], V[c+2]) + off < zA || Math.min(V[a+2], V[b+2], V[c+2]) + off > zB) continue;
                        for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4 - i; j++){
                            const u = i/4, v = j/4, w = 1 - u - v;
                            const x = V[a]*w + V[b]*u + V[c]*v, y = V[a+1]*w + V[b+1]*u + V[c+1]*v;
                            into.add(key(Math.hypot(x, y), V[a+2]*w + V[b+2]*u + V[c+2]*v + off));
                        }
                    }
                }
            };
            const rs = new Set(), ns = new Set();
            raster(rotor, rs, -1e9, 1e9, dz);
            raster(sols('nose'), ns, rzA - 1, rzB + 1, 0);
            raster(sols('nose-cap'), ns, rzA - 1, rzB + 1, 0);
            let clash = 0, zLo = 1e9, zHi = -1e9, rLo = 1e9, rHi = 0;
            for (const k of ns) if (rs.has(k)){
                clash++;
                const p = k.split(','), r = (+p[0])*CELL, z = (+p[1])*CELL;
                if (z < zLo) zLo = z;
                if (z > zHi) zHi = z;
                if (r < rLo) rLo = r;
                if (r > rHi) rHi = r;
            }
            let rr = 0;
            for (const s of rotor) for (let i = 0; i < s.V.length; i += 3) rr = Math.max(rr, Math.hypot(s.V[i], s.V[i+1]));
            // rCrown is the design ENVELOPE; the blade tips are built inside it with clearance, so
            // the two differ by a couple of mm. Publishing the measured value keeps the panel from
            // implying the rotor is as big as the space allotted to it.
            L.rotorBuiltD = 2*rr;
            chk(clash === 0, clash === 0
                ? 'rotor sweep ⌀' + (2*rr).toFixed(0) + ' clears the nose structure over z ' + rzA.toFixed(1) + '–' + rzB.toFixed(1)
                : 'ROTOR FOULS THE NOSE — the swept rotor (⌀' + (2*rr).toFixed(0) + ', z ' + rzA.toFixed(1) + '–' + rzB.toFixed(1)
                  + ') and nose material occupy the same space: r ' + rLo.toFixed(1) + '–' + rHi.toFixed(1)
                  + ' mm, z ' + zLo.toFixed(1) + '–' + zHi.toFixed(1) + ' mm (' + clash + ' cells). These two STLs cannot be assembled — '
                  + (rHi < L.rd*0.4 ? 'the clash is on the axis near the tip, so shorten Crown ext or raise Length'
                                    : 'the clash is out at radius, so reduce the rotor tip ⌀ or open the dome (raise R max / lower Nose fullness)'));
        }
    }
    {   // STERN SCREW vs CONE. The screw deliberately runs down the cone's open interior
        // now, so "it is inside the cone" stopped being a proxy for "it collides" — the
        // real question is whether its conformal tip actually clears the converging wall.
        // Checking it in absolute coordinates: unlike the crown, the screw is built on
        // the assembly datum, so there is no offset to apply here.
        const scr = sols('stern-rotor'), cn = sols('stern');   // the cone is gone; the duct wall is what the screw can rub
        if (scr.length && cn.length){
            const CELL = 0.4, key = (r, z) => Math.floor(r/CELL) + ',' + Math.floor(z/CELL);
            const ras = ss => { const set = new Set();
                for (const s of ss){ const V = s.V, I = s.I;
                    for (let t = 0; t < I.length; t += 3){
                        const a = I[t]*3, b = I[t+1]*3, c = I[t+2]*3;
                        for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4 - i; j++){
                            const u = i/4, v = j/4, w = 1 - u - v;
                            const x = V[a]*w + V[b]*u + V[c]*v, y = V[a+1]*w + V[b+1]*u + V[c+1]*v;
                            set.add(key(Math.hypot(x, y), V[a+2]*w + V[b+2]*u + V[c+2]*v));
                        }
                    }
                }
                return set; };
            const cs2 = ras(cn), sc = ras(scr);
            let hit = 0, zL = 1e9, zH = -1e9;
            for (const k of sc) if (cs2.has(k)){ hit++; const z = (+k.split(',')[1])*CELL; if (z < zL) zL = z; if (z > zH) zH = z; }
            let rMax = 0, zLo2 = 1e9, zHi2 = -1e9;
            for (const s of scr){ const V = s.V;
                for (let i = 0; i < V.length; i += 3){ rMax = Math.max(rMax, Math.hypot(V[i], V[i+1]));
                    if (V[i+2] < zLo2) zLo2 = V[i+2]; if (V[i+2] > zHi2) zHi2 = V[i+2]; } }
            chk(hit === 0, hit === 0
                ? 'stern screw ⌀' + (2*rMax).toFixed(0) + ' × ' + (zHi2 - zLo2).toFixed(0) + ' mm runs the duct bore (z ' + zLo2.toFixed(1) + '–' + zHi2.toFixed(1) + ') without touching its wall'
                : 'STERN SCREW RUBS THE DUCT WALL at z ' + zL.toFixed(1) + '–' + zH.toFixed(1) + ' mm (' + hit + ' cells) — the flight tip is inside the duct wall, not clearing it');
        }
    }
    return R;
}

export { auditJoint };
