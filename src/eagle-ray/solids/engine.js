// The engine-side solids: the motor pod, the nacelle fairing (upper side
// clamped to the wing skin), the mount collar, and the tail vane with its
// actuation hub.
import { revolveZ, box, polyRing, sectorShell, prismZ, fixWinding, transXY, rotZ, mirrorZ } from '../../lib/solid.js';
import { actuator } from '../../core/registries.js';
import { rotX } from './shared.js';

// ───────────── motor-pod: closed revolve of build3D's engine lathe profile ─────────────
function motorPod(m){
    const { P, ENG } = m;
    const R = ENG.r, L = ENG.len(), zA = ENG.zAft(), zM = ENG.zMouth(), yE = ENG.yAxis();
    const prof = [
        [R*0.58, zA],                       // exhaust mouth
        [R*0.74, zA + L*0.16],
        [R*0.94, zA + L*0.52],              // barrel
        [R*1.00, zM - L*0.10],
        [R*1.00, zM],                       // intake lip
        [R*0.80, zM - 1.6],                 // lip rolls INWARD into the bore
        [R*0.80, zM - L*0.30],              // bore
        [R*0.70, zA],                       // print closure: tapered bore wall down to the exhaust
    ];                                      // loop closes [0.70R, zA] → [0.58R, zA]
    const s = revolveZ(prof, 48);
    transXY(s, 0, yE, 0);
    return s;
}
// ───────────── nacelle: fairing tube with its UPPER SIDE CLAMPED to the wing skin ─────────────
// Not a revolve any more: a revolved drum stood up to 5 mm proud of the upper skin near the
// root TE — exactly the "one wing from above" violation build3D's grid nacelle avoids. The
// print nacelle is now the same construction: a swept tube (outer fairing ring, inner bore
// wall, annular end caps) whose outer ring clamps every point to DUCT.yCap, so below the
// wing it is a full-radius belly pod and under the skin it follows the skin.
function nacelle(m){
    const { ENG, DUCT } = m;
    const yE = ENG.yAxis();
    const zT2 = DUCT.zTap(), zF2 = zT2 + DUCT.half(), zB2 = zT2 - DUCT.half();
    const rf = DUCT.rFair(), rB = ENG.r + 1.0;
    // outer meridian (breakpoints exactly, spans subdivided), aft cone → barrel fairing
    const prof = [[ENG.r + 1.2, zB2 - 16], [rf*0.72, zB2 - 7], [rf, zB2 - 1], [rf, zF2 + 58]];
    const zs = [], rs = [];
    for (let p = 0; p < prof.length - 1; p++){
        const [r0, z0] = prof[p], [r1, z1] = prof[p + 1];
        const n = Math.max(1, Math.round(Math.abs(z1 - z0)/4));
        for (let k = 0; k < n; k++){
            const f = k/n;
            zs.push(z0 + (z1 - z0)*f); rs.push(r0 + (r1 - r0)*f);
        }
    }
    zs.push(prof[prof.length - 1][1]); rs.push(prof[prof.length - 1][0]);
    const NZ = zs.length - 1, NA = 48, V = [], I = [];
    for (let k = 0; k <= NZ; k++){
        for (let a = 0; a < NA; a++){                    // outer ring, clamped to the skin
            const th = 2*Math.PI*a/NA;
            const x = rs[k]*Math.cos(th);
            const y = Math.min(yE + rs[k]*Math.sin(th), DUCT.yCap(x, zs[k]));
            V.push(x, y, zs[k]);
        }
        for (let a = 0; a < NA; a++){                    // bore ring (never reaches the skin)
            const th = 2*Math.PI*a/NA;
            V.push(rB*Math.cos(th), yE + rB*Math.sin(th), zs[k]);
        }
    }
    const O = (k, a) => k*NA*2 + (a%NA), B = (k, a) => k*NA*2 + NA + (a%NA);
    const quad = (a, b, c, d) => I.push(a, b, c, a, c, d);
    for (let k = 0; k < NZ; k++) for (let a = 0; a < NA; a++){
        quad(O(k, a), O(k, a + 1), O(k + 1, a + 1), O(k + 1, a));          // fairing wall
        quad(B(k + 1, a), B(k + 1, a + 1), B(k, a + 1), B(k, a));          // bore wall
    }
    for (let a = 0; a < NA; a++){
        quad(B(0, a), B(0, a + 1), O(0, a + 1), O(0, a));                  // aft annulus
        quad(O(NZ, a), O(NZ, a + 1), B(NZ, a + 1), B(NZ, a));              // fore annulus
    }
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
// ───────────── collar: mount ring + back plate + webs + sector bosses/throats ─────────────
function collar(m){
    const { P, ENG, DUCT } = m;
    const yE = ENG.yAxis();
    const N = Math.max(2, Math.round(P.n) || 2);
    const zTap = DUCT.zTap(), rIn = DUCT.rIn(), rOut = DUCT.rOut(), rMid = DUCT.rMid();
    const zF = zTap + DUCT.half(), zB = zTap - DUCT.half();
    const solids = [];
    // the annulus ring: rectangular revolved section rIn..rOut over zB..zF
    solids.push(revolveZ([[rIn, zB], [rOut, zB], [rOut, zF], [rIn, zF]], 48));
    // the back plate: 1.2 mm printed thickness, sitting aft of zB
    solids.push(polyRing(48, rIn, rOut, zB - 1.2, zB, 0));
    // two radial webs at 0 and π: the plenum's upper/lower split
    for (const aw of [0, Math.PI])
        solids.push(rotZ(box(rIn, rOut, -0.9, 0.9, zTap - (zF - zB)*0.48, zTap + (zF - zB)*0.48), aw));
    // ARC BOSS SWEEP (build3D secSweep): raised sector pad + arc throat per duct
    const hAng = DUCT.sectorHalf(N);
    for (const side of [-1, 1]){
        for (let i = 0; i < N; i++){
            for (const sgn of [1, -1]){
                const az = DUCT.azOf(side, i, N, sgn);
                // boss: arc(rMid, zF + 0.9, 1), hw=(rOut-rIn)*0.5 radial, ht=2.1 axial
                solids.push(sectorShell(zF - 1.2, zF + 0.9, az - hAng, az + hAng, () => rOut, rOut - rIn));
                // throat: arc(rMid, zF - 4.4, 0.90), hw=(rOut-rIn)*0.42 radial, ht=4.6 axial
                solids.push(sectorShell(zF - 9.0, zF + 0.2, az - hAng*0.9, az + hAng*0.9,
                                        () => rMid + (rOut - rIn)*0.42, (rOut - rIn)*0.84));
            }
        }
    }
    for (const s of solids) transXY(s, 0, yE, 0);
    return solids;
}
// ───────────── tail-vane: straight prism vane on a ball-joint socket ─────────────
// D2.5 actuation: TWO ES9051 submicro servos on a shelf below the jet radius. The
// azimuth servo drives the hub's capstan drum through a wrapped line (ratio armLen/drumR
// = 6/4 — the drum is the ring's winch); the tilt servo drives a 10 mm lever on the
// hub via pushrod. The hub (drum + lever) sits aft of the ball, IN the jet — jet vanes
// must; the parts align with the flow and the torque gate checks them at max efflux.
function tailVane(m){
    const { P, ENG } = m;
    const R = ENG.r, yE = ENG.yAxis(), zA2 = ENG.zAft();
    const d = P.tailDef*Math.PI/180, ph = P.tailAz*Math.PI/180;
    const w = P.tailW*0.5, th = 1.1;                // root half-width / half-thickness (build3D)
    const vane = prismZ([[-w, -th], [w, -th], [w, th], [-w, th]], P.tailLen);
    mirrorZ(vane, 0);                               // blade extends AFT of the pivot
    rotX(vane, d);                                  // deflect into the jet: (0,0,−1) → dirT
    rotZ(vane, -ph);
    transXY(vane, 0, yE, zA2);
    const rS = R*0.20, prof = [];                   // the socket: sphere at the pivot
    for (let k = 0; k <= 12; k++){
        const th2 = Math.PI*k/12;
        prof.push([rS*Math.sin(th2), zA2 - rS*Math.cos(th2)]);
    }
    const socket = revolveZ(prof, 32);
    transXY(socket, 0, yE, 0);
    const parts = [vane, socket];
    // ─── the actuation hub: azimuth capstan drum + tilt lever, aft of the ball ───
    {
        const drum = revolveZ([[0, zA2 + 2], [4, zA2 + 2], [4, zA2 + 9], [0, zA2 + 9]], 24);
        transXY(drum, 0, yE, 0);
        parts.push(drum);
        // tilt lever: radial arm DOWN from the hub (pushrod from the shelf servo below)
        const lev = box(-1.2, 1.2, yE - 10, yE - 2, zA2 + 3, zA2 + 5);
        parts.push(lev);
        // servo shelf under the jet radius, two ES9051 pockets side by side (spanwise)
        const sv = actuator('SV_ES9051');
        const L = sv ? sv.dimsMm[0] : 19.8, W2 = sv ? sv.dimsMm[1] : 8, H = sv ? sv.dimsMm[2] : 16.5;
        const yT0 = yE - R - 4, zT0 = zA2 - 2;
        parts.push(box(-16, 16, yT0, yT0 + 2, zT0 - 12, zT0 + 14));
        for (const cx of [-9.5, 9.5]){
            parts.push(box(cx - L/2 - 1, cx + L/2 + 1, yT0 + 2, yT0 + 2 + H + 1, zT0 - W2/2 - 1, zT0 + W2/2 + 1));
            parts.push(box(cx - L/2 - 1, cx - L/2, yT0 + 2, yT0 + 2 + H + 1, zT0 - W2/2 - 1, zT0 + W2/2 + 1));
            parts.push(box(cx + L/2, cx + L/2 + 1, yT0 + 2, yT0 + 2 + H + 1, zT0 - W2/2 - 1, zT0 + W2/2 + 1));
            // 6 mm arm at the closed angle for this axis (printed; hole drilled)
            const arm = box(cx - 1.5, cx + 1.5, yT0 + 2 + H + 1, yT0 + 2 + H + 2.5, zT0 + 3, zT0 + 9);
            parts.push(arm);
        }
    }
    return parts;
}

export { motorPod, nacelle, collar, tailVane };
