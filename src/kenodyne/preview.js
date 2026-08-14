// extracted from kenodyne2.html
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TAU, clamp } from '../lib/math.js';
import { P, rBody, PSTORE, CROWNISH, matRho } from './params.js';
import { solidVolume } from '../lib/solid.js';
import { computeLayout } from './layout.js';
import { buildBody } from './body.js';
import { SIM, SIM_CACHE } from './sim.js';
import { meshes, lastLayout, propMesh, motorMesh, setMeshes, setLastLayout, setPropMesh, setMotorMesh } from './state.js';
import { VALID, paramSig, scheduleValidate } from './validate.js';
import { fitReadout, setStatus } from './dom.js';

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a0a16);
const camera = new THREE.PerspectiveCamera(45, 1, 1, 2000);
camera.position.set(160, -190, 140); camera.up.set(0,0,1);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.localClippingEnabled = true;
document.getElementById('viewport').appendChild(renderer.domElement);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0, P.bodyL/2);
scene.add(new THREE.HemisphereLight(0xbbccff, 0x221100, 0.9));
const dl = new THREE.DirectionalLight(0xffffff, 1.1); dl.position.set(60, -80, 160); scene.add(dl);
const grid = new THREE.GridHelper(200, 20, 0x223, 0x1a1a30); grid.rotation.x = Math.PI/2; scene.add(grid);
const clipPlane = new THREE.Plane(new THREE.Vector3(0,1,0), 0);
// ───────────── Airflow tracer parcels ─────────────
const FLOW = { pts: null, geo: null, arr: [] };
function respawn(p, L){
    p.z = P.bodyL + 12 + Math.random()*40;
    p.r = Math.sqrt(Math.random())*(P.rMax + 12);
    p.th = Math.random()*TAU;
    p.off = 1.5 + Math.random()*5;   // boundary-layer standoff on the skin
}
function initFlow(){
    if (FLOW.pts){ scene.remove(FLOW.pts); FLOW.geo.dispose(); FLOW.pts.material.dispose(); }
    FLOW.arr = [];
    const L = lastLayout || computeLayout(P);
    for (let i = 0; i < P.parcels; i++){
        const p = { r:0, th:0, z:0, off:0 };
        respawn(p, L);
        p.z = -60 + Math.random()*(P.bodyL + 100);   // stagger the first pass
        FLOW.arr.push(p);
    }
    FLOW.geo = new THREE.BufferGeometry();
    FLOW.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P.parcels*3), 3));
    FLOW.geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(P.parcels*3), 3));
    FLOW.pts = new THREE.Points(FLOW.geo, new THREE.PointsMaterial({ vertexColors: true, size: 2.0, transparent: true, opacity: 0.9 }));
    FLOW.pts.visible = P.flowOn;
    scene.add(FLOW.pts);
}
function stepFlow(dt){
    const L = lastLayout;
    if (!L || !FLOW.pts || !P.flowOn) return;
    // display speeds (mm/s) scaled from the predicted physics
    const vSkin  = clamp(L.vSlot, 0.5, 8)*9;
    const vSlotD = clamp(L.vSlot, 0.5, 8)*16;
    const vDuct  = clamp(L.Q/(L.aDuct*1e-6), 0.3, 6)*16;
    const vThr   = clamp(L.vThroat, 1, 12)*16;
    const pos = FLOW.geo.attributes.position.array;
    const col = FLOW.geo.attributes.color.array;
    for (let i = 0; i < FLOW.arr.length; i++){
        const p = FLOW.arr[i];
        let cr, cg, cb;
        if (p.z > L.zSlot1){
            // ride the nose skin tailward, hugging the boundary layer
            const rT = rBody(Math.min(p.z, P.bodyL - 0.5)) + p.off;
            p.r += (rT - p.r)*Math.min(1, 5*dt);
            p.z -= vSkin*(0.7 + 0.6*p.off/6.5)*dt;
            cr = 0.35; cg = 0.78; cb = 1.0;                    // skin ride — cool blue
        } else if (p.z > L.zSlot0){
            // the slot: turn the corner, dive inward toward the duct
            p.r += ((L.rd - 5) - p.r)*Math.min(1, 6*dt);
            p.z -= vSlotD*dt;
            cr = 1.0; cg = 0.82; cb = 0.29;                    // slot turn — amber
        } else if (p.z > P.coneH){
            // duct: prop swirl + axial acceleration
            p.r += ((L.rd*0.55) - p.r)*Math.min(1, 1.5*dt);
            p.th += 3.2*dt*(p.z < (L.zCrownRef||L.zSlot0) ? 1 : 0.15);
            p.z -= vDuct*(p.z < (L.zCrownRef||L.zSlot0) ? 1.5 : 1)*dt;
            cr = 1.0; cg = 0.53; cb = 0.20;                    // duct swirl — orange
        } else if (p.z > 0){
            // converging cone → throat
            const f = p.z/P.coneH;
            p.r += ((L.rt*0.7 + (L.rd*0.55 - L.rt*0.7)*f) - p.r)*Math.min(1, 5*dt);
            p.th += 1.2*dt;
            p.z -= vThr*dt;
            cr = 1.0; cg = 0.33; cb = 0.27;                    // throat — fastest, red-hot
        } else {
            // exit plume: slow, wide, de-swirled
            p.r += 6*dt;
            p.th += 0.3*dt;
            p.z -= vThr*0.45*dt;
            const fade = clamp(1 + p.z/70, 0.12, 1);           // plume cools back to blue and dims
            cr = 0.4*fade; cg = 0.65*fade; cb = 0.9*fade;
            if (p.z < -70) respawn(p, L);
        }
        pos[i*3]   = p.r*Math.cos(p.th);
        pos[i*3+1] = p.r*Math.sin(p.th);
        pos[i*3+2] = p.z;
        col[i*3] = cr; col[i*3+1] = cg; col[i*3+2] = cb;
    }
    FLOW.geo.attributes.position.needsUpdate = true;
    FLOW.geo.attributes.color.needsUpdate = true;
    // The ghost rotor used to spin at a fixed 28 rad/s, which bore no relation to the modelled
    // rpm and read as motion for its own sake. Static now — and its VISIBILITY is deliberately
    // NOT tied to the flow toggle any more: the rotor shape is geometry you need to see, not an
    // animation. Only the parcels follow that toggle.
}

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

function updatePreview(){
    for (const m of meshes){ scene.remove(m); m.geometry.dispose(); m.material.dispose(); }
    setMeshes([]);
    SIM_CACHE.clear();   // the device just changed; every cached sim layout is now stale
    SIM.solveClock = 0;  // and force the knee / design-point marker to be re-solved
    const L = computeLayout(P);
    setLastLayout(L);
    const parts = buildBody(P, L);        // built ONCE per rebuild — ghosts reuse it
    try {
        L.joint = auditJoint(P, L, parts);
        for (const r of L.joint) if (r.indexOf('FAIL') === 0){
            L.warn.push('JOINT ' + r.slice(6));
            if (Array.isArray(L.diags))
                L.diags.push({ code: 'MOTOR.JOINT_FAIL', severity: 'block', path: 'assembly',
                               value: null, hint: 'JOINT ' + r.slice(6) });
        }
        console.log('[joint audit]\n' + L.joint.join('\n'));
    } catch (e){ L.warn.push('joint audit crashed: ' + e.message); }
    // ghost rotor (preview only — never exported)
    if (propMesh){ scene.remove(propMesh); propMesh.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); setPropMesh(null); }
    if (motorMesh){ scene.remove(motorMesh); motorMesh.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); setMotorMesh(null); }
    {   // MOTOR ghost — real dimensions from the picked motor, seated on its mount
        setMotorMesh(new THREE.Group());
        // These bodies sit fully INSIDE printed shells, so a depth-tested ghost is invisible by
        // construction — which is what "I don't see it" was. They draw through instead: depth
        // test off and a late renderOrder, so the cans read as an x-ray overlay at true size.
        // Nose can cool grey, stern can warm amber, so the two are never confused.
        const xray = c => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.92,
            depthTest: false, depthWrite: false });
        const mCan = xray(0xcfd6e4), mDark = xray(0x5b6172), mCu = xray(0xe08a3c);
        const zMB = L.zMotBot, zMT = L.zMotTop, up = L.rotorAbove, sL = P.motorShaftL || 5;
        const cyl = (r, z0, z1, mat, seg) => { const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, Math.abs(z1 - z0), seg || 32).rotateX(Math.PI/2), mat); c.position.z = (z0 + z1)/2; return c; }
        if (P.outrunner){
            // stator base bolts to the cartridge plate; the bell spins on the ROTOR
            // side and the shaft runs toward the rotor — both flip with L.rotorAbove
            // Shaped like a real outrunner rather than two stacked cylinders: a SQUAT BELL that
            // is the dominant mass, a narrow stator waist under it, and a thin wide foot carrying
            // the bolt circle. The old version drew a near-full-diameter base and a bell spanning
            // almost the whole height, which read as a barrel and badly overstated how much room
            // the can needs at its base.
            const D = P.motorD/2, hT = Math.max(4, zMT - zMB);
            if (up){
                const zFoot = zMB + Math.min(1.4, hT*0.09);
                const zWaist = zMB + hT*0.30, zCrownT = zMT - hT*0.10;
                motorMesh.add(cyl(D*0.80, zMB, zFoot, mDark, 20));          // mount plate / arms
                motorMesh.add(cyl(D*0.44, zFoot, zWaist, mDark, 20));       // stator waist
                motorMesh.add(cyl(D, zWaist, zCrownT, mCan));               // the bell
                motorMesh.add(cyl(D*0.80, zCrownT, zMT, mCan, 20));         // chamfered bell crown
                motorMesh.add(cyl(D*0.30, zMT, zMT + 0.8, mCu, 16));        // hub boss the prop sits on
                motorMesh.add(cyl(Math.max(0.6, P.shaftD/2), zMB, L.zShaftFace + sL, mCan, 16));
            } else {
                const zBase = zMT - 3;
                const zFoot = zBase - Math.min(1.4, hT*0.09);
                const zWaist = zBase - hT*0.30, zCrownT = zBase - P.motorL + hT*0.10;
                motorMesh.add(cyl(D*0.80, zFoot, zBase, mDark, 20));
                motorMesh.add(cyl(D*0.44, zWaist, zFoot, mDark, 20));
                motorMesh.add(cyl(D, zCrownT, zWaist, mCan));
                motorMesh.add(cyl(D*0.80, zBase - P.motorL, zCrownT, mCan, 20));
                motorMesh.add(cyl(D*0.30, zBase - P.motorL - 0.8, zBase - P.motorL, mCu, 16));
                motorMesh.add(cyl(Math.max(0.6, P.shaftD/2), L.zShaftFace - sL, zBase, mCan, 16));
            }
        } else {
            motorMesh.add(cyl(P.motorD/2, zMB + 1, zMB + 1 + P.motorL, mCan));         // coreless can in the cartridge tube
            motorMesh.add(up
                ? cyl(Math.max(0.4, P.shaftD/2), L.zShaftFace, L.zShaftFace + sL, mCan, 12)
                : cyl(Math.max(0.4, P.shaftD/2), L.zShaftFace - sL, L.zShaftFace, mCan, 12));
        }
        // STERN CAN ghost — a separate motor now, chosen independently, so it needs its own
        // body at its own diameter. Seeing the two side by side is the point: the nose can is
        // sized by the prop it drives, the stern can by the volts it has to make, and they are
        // rarely the same part. Drawn in a warmer tone so they read apart.
        if (L.sternActive && L.zSternHub !== undefined && L.sternMotorD > 0){
            const mGen = xray(0xffb057);
            const zTop = L.sternBolt !== undefined ? L.sternBolt : L.zSternHub + L.sternMotorL;
            const zBot = zTop - L.sternMotorL;
            const Ds = L.sternMotorD/2, hS = Math.max(4, zTop - zBot);
            const zsFoot = zTop - Math.min(1.4, hS*0.09);
            const zsWaist = zTop - hS*0.30, zsCrown = zBot + hS*0.10;
            motorMesh.add(cyl(Ds*0.80, zsFoot, zTop, mDark, 20));      // bolts up to the lock plate
            motorMesh.add(cyl(Ds*0.44, zsWaist, zsFoot, mDark, 20));   // stator waist
            motorMesh.add(cyl(Ds, zsCrown, zsWaist, mGen));            // bell, hanging down
            motorMesh.add(cyl(Ds*0.80, zBot, zsCrown, mGen, 20));      // chamfered crown
            motorMesh.add(cyl(Math.max(0.6, P.shaftD/2), L.zSternHub - 2, zBot, mGen, 16));
        }
        motorMesh.traverse(o => { if (o.isMesh) o.renderOrder = 990; });
        motorMesh.userData.explode = { z: 0.25, x: 0 };            // travels with the rotor group
        motorMesh.userData.partName = 'motor';
        scene.add(motorMesh);
    }
    if (CROWNISH(P.rotorType)){
        // ghost crown: the REAL exported rotor solids, placed in the dome
        setPropMesh(new THREE.Group());
        const m = new THREE.MeshStandardMaterial({ color: 0xcc99bb, roughness: 0.4, metalness: 0.3, transparent: true, opacity: 0.85, side: THREE.DoubleSide });
        const crownPart = parts.find(p => p.name === 'crown');
        if (crownPart) for (const s of crownPart.solids){
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.BufferAttribute(s.V, 3));
            g.setIndex(new THREE.BufferAttribute(s.I, 1));
            g.computeVertexNormals();
            propMesh.add(new THREE.Mesh(g, m));
        }
        propMesh.position.z = L.zCrownRef; propMesh.userData.z0 = L.zCrownRef;
        propMesh.userData.partName = 'crown';
        propMesh.visible = true;
        scene.add(propMesh);
    }
    let mass = 0;
    for (const p of parts){
        let nV = 0, nI = 0, vol = 0;
        for (const s of p.solids){ nV += s.V.length; nI += s.I.length; vol += Math.abs(solidVolume(s)); }
        // light-shell nose (2 perimeters, ~5% infill) — count ~55% of solid volume;
        // break-away support rings are removed before flight — zero mass
        mass += p.name === 'nose-support' ? 0 : vol*1e-3*matRho()*1e-3*(p.name==='nose' && P.vaseMode ? 0.55 : 1);
        // the crown rotor part is built in print coordinates (flat on its disc);
        // the rose ghost already shows it assembled — count its mass, skip its mesh
        if (p.name === 'crown') continue;
        const V = new Float32Array(nV), I = new Uint32Array(nI);
        let vo = 0, io = 0;
        for (const s of p.solids){
            V.set(s.V, vo);
            for (let i = 0; i < s.I.length; i++) I[io+i] = s.I[i] + vo/3;
            vo += s.V.length; io += s.I.length;
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(V, 3));
        g.setIndex(new THREE.BufferAttribute(I, 1));
        g.computeVertexNormals();
        const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.55, metalness: 0.1, side: THREE.DoubleSide }));
        // exploded view: each part slides along the assembly axis by its own factor
        // (assembly order: aug below stern, then cone, rotor between, nose above;
        // flat kit plates and the gore blank push sideways instead)
        // keys must match the pushed part NAMES exactly — the rotor is pushed as
        // 'crown', and a missing key silently pins that part at the origin
        const EXP = { aug: -1.1, stern: -0.55, cone: -0.18, crown: 0.62, rotor: 0.62, 'stern-rotor': -0.3,
            nose: 0.85, 'nose-support': 0.85, 'nose-cap': 1.2, disc: 0.95, 'disc-stern': 0.72 };
        mesh.userData.explode = { z: (EXP[p.name] !== undefined ? EXP[p.name] : 0), x: 0 };
        mesh.userData.partName = p.name;
        scene.add(mesh); meshes.push(mesh);
    }
    applyCutaway();
    applyExplode();
    buildXLabels();
    {   // WHAT YOU ARE LOOKING AT, and where the STL differs from it. The preview draws the raw
        // overlapping solids; the exporter unions them into one shell, drops the part to z = 0 and
        // centres it — and the stern is exported INVERTED so its ramps print as top surfaces. Same
        // geometry, different pose, and there was nothing on screen saying so.
        const POSE = {
            stern: 'exported UPSIDE-DOWN (ramps print as top faces)',
            'nose-support': 'ships inside the nose STL',
            nose: 'includes nose-support',
        };
        // Buttons follow the build. A visible export for a part that does not exist is a trap.
        const HAVE = new Set(parts.map(p => p.name));
        for (const [id, nm] of [['btn-stl-stern','stern'], ['btn-stl-aug','aug'], ['btn-stl-nose','nose'],
                                ['btn-stl-cap','nose-cap'], ['btn-stl-disc','disc'],
                                ['btn-stl-disc-stern','disc-stern'], ['btn-stl-crown','crown'],
                                ['btn-stl-stern-rotor','stern-rotor']]){
            const b = document.getElementById(id);
            if (b) b.style.display = HAVE.has(nm) ? '' : 'none';
        }
        const lg = document.getElementById('legend');
        if (lg) lg.innerHTML = '<div class="lg" style="color:var(--dim);margin-bottom:3px">'
            + '<span class="nm">parts in view</span><span class="qt">solids</span></div>'
            + parts.map(p => {
                const c = '#' + p.color.toString(16).padStart(6, '0');
                const pose = POSE[p.name];
                return '<div class="lg"><span class="sw" style="background:' + c + '"></span>'
                    + '<span class="nm">' + p.name + (pose ? ' <span class="warnpose">\u00b7 ' + pose + '</span>' : '')
                    + '</span><span class="qt">' + p.solids.length + '</span></div>';
            }).join('')
            + '<div class="lg" style="color:var(--dim);margin-top:4px"><span class="nm">'
            + 'STL exports the UNION of each part\u2019s solids \u2014 one closed shell, dropped to the bed. '
            + 'The motor bodies are an x-ray overlay, not parts.</span></div>';
    }
    L.massG = mass + P.payloadG + (P.airframeG || 0);   // + motor/ESC/battery/prop + this module's share of the airframe
    L.tw = L.propTEffG/L.massG;
    const r = document.getElementById('readout');
    let h = '<h4>Operating point (regenerative × body)</h4>';
    {
        h += '<div class="rrow"><span>pump × system Q</span><b>' + (L.Q*1000).toFixed(1) + ' L/s</b></div>';
        h += '<div class="rrow"><span>Δp at op point</span><b>' + (L.dpOp||0).toFixed(0) + ' Pa</b></div>';
        h += '<div class="rrow"><span>impeller power</span><b>' + (L.impPowerW||0).toFixed(1) + ' W</b></div>';
        h += '<div class="rrow"><span>exhaust thrust</span><b>' + L.propTEffG.toFixed(1) + ' g</b></div>';
    }
    h += '<div class="rrow"><span>slot inflow</span><b>' + L.vSlot.toFixed(1) + ' m/s</b></div>';
    h += '<div class="rrow"><span>core depression</span><b>' + L.dpCore.toFixed(0) + ' Pa</b></div>';
    h += '<div class="rrow"><span>suction on body</span><b>' + (L.suctionN/9.81e-3).toFixed(1) + ' g (' + Math.round(L.suctionShare*100) + '%)</b></div>';
    if (L.powerLimited) h += '<div class="rrow"><span>thrust (derated)</span><b style="color:var(--warn)">' + L.propTEffG.toFixed(0) + ' g</b></div>';
    h += '<div class="rsep"></div>';
    if (L.rotorBuiltD > 0)
        h += '<div class="rrow"><span>rotor ⌀ (built)</span><b>' + L.rotorBuiltD.toFixed(1)
           + ' <span style="color:var(--dim);font-weight:400">of ' + (2*(L.rCrown || 0)).toFixed(1) + ' env</span></b></div>';
    h += '<div class="rrow"><span>exhaust choke</span><b>' + L.choke.toFixed(2) + '× slot</b></div>';
    if (L.sternActive && L.sternMatchRpm){
        h += '<div class="rrow"><span>stern matched rpm</span><b>' + L.sternMatchRpm.toFixed(0) + '</b></div>';
        h += '<div class="rrow"><span>stern at</span><b>' + (100*L.sternMatchF).toFixed(0) + '% of match</b></div>';
        h += '<div class="rrow"><span>effective choke</span><b>' + L.chokeEff.toFixed(2) + '\u00d7 slot</b></div>';
        h += '<div class="rrow"><span>' + (L.sternW >= 0 ? 'stern recovers' : 'stern consumes') + '</span><b style="color:' + (L.sternW >= 0 ? 'var(--green)' : 'var(--red)') + '">' + Math.abs(L.sternW).toFixed(1) + ' W</b></div>';
    }
    h += '<div class="bootbig" style="color:' + (L.choke <= 1.0 && L.choke >= 0.35 ? 'var(--green)' : 'var(--red)') + '">' + (L.choke <= 1.0 && L.choke >= 0.35 ? 'loop closed' : 'loop OPEN') + '</div>';
    h += '<div class="rsep"></div>';
    h += '<div class="rrow"><span>craft mass (est)</span><b>' + L.massG.toFixed(0) + ' g</b></div>';
    h += '<div class="rrow"><span>thrust / weight</span><b>' + L.tw.toFixed(2) + '</b></div>';
    if (P.vFwd > 0 && L.netThrustG !== undefined){
        // static thrust already embeds exit velocity, so the forward-flight figure
        // REPLACES it \u2014 it is not static minus a separate drag term
        const twV = L.netThrustG/Math.max(1, L.massG);
        h += '<div class="rsep"></div>';
        h += '<div class="rrow"><span>airspeed</span><b>' + P.vFwd.toFixed(0) + ' m/s</b></div>';
        h += '<div class="rrow"><span>exhaust velocity</span><b>' + L.vExit.toFixed(1) + ' m/s</b></div>';
        h += '<div class="rrow"><span>net thrust @ V</span><b style="color:' + (L.netThrustG > 0 ? 'var(--accent2)' : 'var(--red)') + '">' + L.netThrustG.toFixed(0) + ' g</b></div>';
        h += '<div class="rrow"><span>T/W @ V</span><b style="color:' + (twV >= 1 ? 'var(--green)' : 'var(--red)') + '">' + twV.toFixed(2) + '</b></div>';
        if (L.netElecW !== undefined){
            h += '<div class="rsep"></div>';
            h += '<div class="rrow"><span>airframe feed</span><b>' + (L.ramSupplyQ*1000).toFixed(0) + ' L/s (' + L.ramRatio.toFixed(1) + '\u00d7 nose)</b></div>';
            h += '<div class="rrow"><span>nose draws</span><b style="color:var(--red)">' + L.noseW.toFixed(1) + ' W</b></div>';
            h += '<div class="rrow"><span>stern generates</span><b style="color:var(--green)">' + L.sternGenW.toFixed(1) + ' W</b></div>';
            h += '<div class="rrow"><span>net electrical</span><b style="color:' + (L.netElecW >= 0 ? 'var(--green)' : 'var(--red)') + '">' + (L.netElecW >= 0 ? '+' : '') + L.netElecW.toFixed(1) + ' W</b></div>';
            h += '<div class="bootbig" style="font-size:12px;color:' + (L.netElecW >= 0 ? 'var(--green)' : 'var(--accent2)') + '">'
               + (L.netElecW >= 0 ? 'NET GENERATING in the tunnel' : 'self-sustains from ' + (isFinite(L.vSelfSustain) ? L.vSelfSustain.toFixed(1) + ' m/s' : 'never')) + '</div>';
            h += '<div class="rrow"><span>bore passes</span><b>' + (L.sternQ*1000).toFixed(0) + ' L/s' + (L.ductFilled ? ' (' + (L.spillQ*1000).toFixed(0) + ' spills)' : '') + '</b></div>';
            h += '<div class="rrow"><span>costs airframe</span><b style="color:var(--red)">' + L.ramDragCostG.toFixed(0) + ' g drag</b></div>';
            h += '<div class="rsep"></div>';
            h += '<div class="rrow"><span>operating window</span><b style="color:' + (L.vWindow > 0 ? 'var(--green)' : 'var(--red)') + '">'
               + (L.vWindow > 0 ? L.vWindowLo.toFixed(0) + '\u2013' + L.vWindowHi.toFixed(0) + ' m/s (' + L.vWindow.toFixed(0) + ' wide)' : 'EMPTY') + '</b></div>';
            h += '<div class="hint" style="padding:2px 0 0">Bounded below by self-sustaining speed, above by exhaust velocity. Opening the duct lowers BOTH \u2014 generating sooner costs top speed. A narrow window is the efficient machine; a wide one survives more conditions.</div>';
            h += '<div class="hint" style="padding:2px 0 0">' + (L.ramRatio > 1 ? 'Stern stage is ram-driven \u2014 a real turbine. ' : 'Stern stage is still exhaust-driven \u2014 recovering nose waste only. ')
               + (L.ductFilled ? 'The \u2300' + (2*L.rFlangeIn).toFixed(0) + ' BORE is the bottleneck, not the scoop \u2014 break-even wants \u2300' + (2*Math.sqrt(L.aBoreNeeded/Math.PI)).toFixed(0) + '. ' : '')
               + 'On a bench the tunnel pays the drag; in free flight the airframe does.</div>';
        }
        h += '<div class="hint" style="padding:2px 0 0">Net = mass-flow \u00d7 (v<sub>exit</sub> − V). The figures above are the V = 0 case \u2014 do not also subtract ram drag from them.</div>';
    }
    if (L.tw < 1) h += '<div class="hint" style="padding:2px 0 0">T/W &lt; 1: pendulum + moving-arm testbed, not free flight — raise <b>Power budget</b>, grow <b>Rotor env \u2300</b> or <b>Nose RPM</b>, or thin <b>Wall</b>.</div>';
    r.innerHTML = h;
    document.getElementById('warn').textContent = L.warn.concat(VALID.msgs.filter(m => m.startsWith('⚠'))).join('  ·  ');
    fitReadout(); requestAnimationFrame(fitReadout);   // now, and again once the text has wrapped
    scheduleValidate(parts);
    document.getElementById('info').textContent = L.info.concat(VALID.msgs.filter(m => !m.startsWith('⚠'))).join('  ·  ');
    setStatus(parts.reduce((n,p)=>n + p.solids.reduce((m,s)=>m + s.I.length/3, 0), 0).toLocaleString() + ' tris · body ⌀' + (2*P.rMax).toFixed(0) + ' × ' + P.bodyL + ' mm'
        + (VALID.tag && VALID.sig === paramSig() ? '  ·  ' + VALID.tag : ''));
}
function applyCutaway(){
    for (const m of meshes) m.material.clippingPlanes = P.cutaway ? [clipPlane] : null;
    // The motor ghosts are deliberately NOT clipped. They are an x-ray overlay whose whole job
    // is to show the cans at true size wherever you are looking; clipping them in cutaway
    // removed the very thing the cutaway was opened to see.
    if (motorMesh) motorMesh.traverse(o => { if (o.material) o.material.clippingPlanes = null; });
}
function applyExplode(){
    const d = (P.explode || 0)*Math.max(40, P.bodyL*0.45);
    for (const m of meshes){
        const e = m.userData.explode || { z: 0, x: 0 };
        m.position.z = e.z*d;
        m.position.x = e.x*d;
    }
    if (typeof propMesh !== 'undefined' && propMesh) propMesh.position.z = 0.25*d + (propMesh.userData.z0 || 0);
    if (typeof motorMesh !== 'undefined' && motorMesh) motorMesh.position.z = 0.25*d;
    layoutXLabels(true);
}
// ═════ EXPLODED VIEW ═════
// applyExplode() already slides each part along the assembly axis; on its own that is a
// separated model, not an exploded VIEW — nothing on screen says which part is which or
// what order they go together in. This adds the two missing halves: a one-press animated
// separation (with the camera easing out so the spread stack still frames), and a numbered
// callout per part in ASSEMBLY order, leader-lined to the part it names.
// Labels live in a single left-hand column on purpose: the readout owns the top right and
// the toolbar the bottom, so a two-sided fan would have to dodge both every frame.
const XPARTS = {
    nose:            { n: 1, role: 'nose shell — motor cartridge drops in from the top' },
    'nose-cap':      { n: 2, role: 'nose cap — closes the shell once the leads are out' },
    crown:           { n: 3, role: 'rotor — presses onto the nose motor shaft' },
    rotor:           { n: 3, role: 'rotor — presses onto the nose motor shaft' },
    disc:            { n: 4, role: 'nose lock disc — traps the cartridge, sets the slot gap' },
    cone:            { n: 5, role: 'slot cone — the entrainment slot forms against it' },
    stern:           { n: 6, role: 'stern duct + generator mount (prints upside-down)' },
    'stern-rotor':   { n: 7, role: 'ram screw — drops into the stern bore' },
    'disc-stern':    { n: 8, role: 'stern lock disc — retains the generator can' },
    aug:             { n: 9, role: 'ejector augmentor — slips over the stern skirt' },
    'nose-support':  { n: 0, role: 'break-away rings — snap off before assembly' },
    motor:           { n: 0, role: 'motor cans — x-ray overlay, not printed' },
};
const XL = { items: [], sig: '', t: 0, box: new THREE.Box3(), v: new THREE.Vector3(), m: new THREE.Matrix4() };
const EXV = { anim: false, target: 0, camTo: null, camHome: null, tgtTo: null, tgtHome: null };
// A bbox CENTRE is the wrong anchor here: these parts are concentric, so nose/disc/crown
// centres project within a few pixels of each other and the leaders all point at one blob.
// Instead every object carries a sparse cloud of its OWN surface points (local space), and the
// leader lands on whichever of them reads best: left-ish, on-frame, and far from the anchors
// already placed. That puts each line on the silhouette of the solid it names.
function sampleObj(o){
    const out = [], v = new THREE.Vector3();
    o.updateMatrixWorld(true);
    XL.m.copy(o.matrixWorld).invert();
    o.traverse(ch => {
        if (!ch.isMesh || !ch.geometry) return;
        const pa = ch.geometry.attributes.position;
        if (!pa) return;
        const stride = Math.max(1, Math.floor(pa.count/70));
        for (let i = 0; i < pa.count; i += stride){
            v.fromBufferAttribute(pa, i).applyMatrix4(ch.matrixWorld).applyMatrix4(XL.m);
            out.push(v.x, v.y, v.z);
        }
    });
    return new Float32Array(out);
}
function anchorFor(o, samples, W, H, placed, strict){
    const v = XL.v;
    let best = null, bestC = 1e18;
    const n = samples.length/3, stride = Math.max(1, Math.floor(n/160));
    for (let i = 0; i < n; i += stride){
        v.set(samples[i*3], samples[i*3+1], samples[i*3+2]).applyMatrix4(o.matrixWorld).project(camera);
        if (v.z > 1) continue;
        const sx = (v.x*0.5 + 0.5)*W, sy = (-v.y*0.5 + 0.5)*H;
        if (sx < 4 || sx > W - 4 || sy < 6 || sy > H - 6) continue;
        if (strict && sx < 244) continue;               // never under the callout column
        let dmin = 1e9;
        for (const p of placed){ const d = Math.hypot(p.x - sx, p.y - sy); if (d < dmin) dmin = d; }
        const cost = sx - 1.6*Math.min(dmin, 80);       // left-ish, but pushed off its neighbours
        if (cost < bestC){ bestC = cost; best = { x: sx, y: sy }; }
    }
    return best;
}
function buildXLabels(){
    const host = document.getElementById('xlabels');
    if (!host) return;
    const objs = [];
    for (const m of meshes) if (m.userData.partName) objs.push({ name: m.userData.partName, obj: m, color: m.material.color.getHexString() });
    if (typeof propMesh !== 'undefined' && propMesh) objs.push({ name: 'crown', obj: propMesh, color: 'cc99bb' });
    if (typeof motorMesh !== 'undefined' && motorMesh) objs.push({ name: 'motor', obj: motorMesh, color: 'cfd6e4' });
    objs.sort((a, b) => ((XPARTS[a.name] || {}).n || 99) - ((XPARTS[b.name] || {}).n || 99));
    const sig = objs.map(o => o.name).join('|');
    // Rebuilding the DOM every geometry rebuild would restart the CSS backdrop each debounce
    // tick while a slider is being dragged; the part LIST is what the labels depend on.
    if (sig !== XL.sig){
        XL.sig = sig;
        host.innerHTML = objs.map(o => {
            const meta = XPARTS[o.name] || { n: 0, role: '' };
            return '<div class="xlab" style="--sw:#' + o.color + '">'
                 + '<span class="xn' + (meta.n ? '' : ' ghost') + '">' + (meta.n || '·') + '</span>'
                 + '<span class="xt">' + o.name + (meta.role ? '<em>' + meta.role + '</em>' : '') + '</span></div>';
        }).join('');
    }
    const els = host.querySelectorAll('.xlab');
    XL.items = objs.map((o, i) => ({ obj: o.obj, el: els[i], samples: sampleObj(o.obj) })).filter(it => it.el);
    layoutXLabels(true);
}
function layoutXLabels(force){
    const host = document.getElementById('xlabels'), sv = document.getElementById('xleads');
    if (!host || !sv) return;
    const on = (P.explode || 0) > 0.02 && XL.items.length > 0;
    host.style.display = on ? '' : 'none';
    sv.style.display = on ? '' : 'none';
    if (!on) return;
    const now = performance.now();
    if (!force && now - XL.t < 40) return;      // ~25 Hz: an innerHTML per frame is what makes a HUD stutter
    XL.t = now;
    const vp = document.getElementById('viewport'), tb = document.getElementById('toolbar');
    const W = vp.clientWidth, H = vp.clientHeight;
    const bot = H - (tb ? tb.getBoundingClientRect().height : 60) - 12;
    sv.setAttribute('width', W); sv.setAttribute('height', H);
    sv.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    const pts = [], placed = [];
    for (const it of XL.items){
        const o = it.obj;
        if (!o || !o.visible || !o.parent || !it.samples || !it.samples.length){ it.el.style.display = 'none'; continue; }
        o.updateMatrixWorld(true);
        const a = anchorFor(o, it.samples, W, H, placed, true) || anchorFor(o, it.samples, W, H, placed, false);
        if (!a){ it.el.style.display = 'none'; continue; }   // off-frame or behind the camera
        it.el.style.display = '';
        placed.push(a);
        pts.push({ it, sx: a.x, sy: a.y });
    }
    pts.sort((a, b) => a.sy - b.sy);
    // Fit the whole column between the top edge and the toolbar, dropping detail rather than
    // letting callouts overlap: full two-line roles, then one clipped line, then names only.
    // ly is a CENTRE (the label is translateY(-50%)), so both ends carry half a label height.
    const n = pts.length;
    const TIERS = [['', 48, 46], ['tight', 30, 32], ['compact', 22, 22]];
    let sel = TIERS[TIERS.length - 1];
    for (const t of TIERS) if (12 + t[2] + (n - 1)*t[1] <= bot){ sel = t; break; }
    if (host.className !== sel[0]) host.className = sel[0];
    const top = 12 + sel[2]/2, floor = bot - sel[2]/2;
    const GAP = n > 1 ? Math.min(sel[1], Math.max(14, (floor - top)/(n - 1))) : sel[1];
    let prev = -1e9;
    for (const p of pts){ p.ly = Math.max(p.sy, prev + GAP); prev = p.ly; }
    for (let i = n - 1; i >= 0; i--) pts[i].ly = Math.min(pts[i].ly, floor - (n - 1 - i)*GAP);
    for (let i = 0; i < n; i++) pts[i].ly = Math.max(pts[i].ly, top + i*GAP);
    let s = '';
    for (const p of pts){
        p.it.el.style.left = '14px';
        p.it.el.style.top = p.ly + 'px';
        const ex = 232, ey = p.ly;                     // label right edge + a stub
        s += '<polyline points="226,' + ey.toFixed(1) + ' ' + ex + ',' + ey.toFixed(1) + ' '
           + p.sx.toFixed(1) + ',' + p.sy.toFixed(1) + '" fill="none" stroke="#7b7ba0" stroke-width="1.1"/>'
           + '<circle cx="' + p.sx.toFixed(1) + '" cy="' + p.sy.toFixed(1) + '" r="2.4" fill="#ff8833"/>';
    }
    sv.innerHTML = s;
}
// A fixed dolly-out cannot know how tall the spread stack is — at 150 mm body the nose cap
// left the frame. Fit the ACTUAL exploded bounds instead, in the orbit direction the user is
// already looking from, and leave margin for the callout column and the readout panel.
function explodedFrame(){
    const b = XL.box.makeEmpty();
    for (const m of meshes) if (m.visible) b.expandByObject(m);
    if (typeof propMesh !== 'undefined' && propMesh) b.expandByObject(propMesh);
    if (typeof motorMesh !== 'undefined' && motorMesh) b.expandByObject(motorMesh);
    if (b.isEmpty()) return null;
    const c = b.getCenter(new THREE.Vector3());
    const r = Math.max(20, b.getBoundingSphere(new THREE.Sphere()).radius);
    const vp = document.getElementById('viewport');
    const W = Math.max(200, vp ? vp.clientWidth : 800), H = Math.max(200, vp ? vp.clientHeight : 600);
    const vF = camera.fov*Math.PI/360;
    // usable frame: the callout column eats ~240 px on the left and the readout ~270 on the right;
    // the toolbar eats ~160 px of height. Fit against what is actually clear.
    const uW = Math.max(0.3, (W - 500)/W), uH = Math.max(0.4, (H - 160)/H);
    const hF = Math.atan(Math.tan(vF)*camera.aspect*uW);
    const dist = 1.1*r/Math.tan(Math.max(0.12, Math.min(Math.atan(Math.tan(vF)*uH), hF)));
    const dir = camera.position.clone().sub(controls.target);
    if (dir.lengthSq() < 1e-6) dir.set(160, -190, 140);
    dir.normalize();
    return { pos: c.clone().add(dir.multiplyScalar(dist)), target: c };
}
function setExploded(on){
    if (on && !EXV.camHome){ EXV.camHome = camera.position.clone(); EXV.tgtHome = controls.target.clone(); }
    EXV.target = on ? 1 : 0;
    EXV.anim = true;
    if (on){
        // the fit has to be measured on the SEPARATED model, not the assembled one
        const keep = P.explode;
        P.explode = 1; applyExplode();
        const f = explodedFrame();
        P.explode = keep; applyExplode();
        EXV.camTo = f ? f.pos : controls.target.clone().add(camera.position.clone().sub(controls.target).multiplyScalar(1.45));
        EXV.tgtTo = f ? f.target : null;
    } else {
        const t = controls.target;
        EXV.camTo = EXV.camHome || t.clone().add(camera.position.clone().sub(t).multiplyScalar(1/1.45));
        EXV.tgtTo = EXV.tgtHome || null;
        EXV.camHome = null; EXV.tgtHome = null;
    }
    syncExplodeUI();
}
function syncExplodeUI(){
    const b = document.getElementById('btn-explode');
    if (b) b.textContent = (EXV.anim ? EXV.target > 0.5 : (P.explode || 0) > 0.5) ? 'assembled' : 'exploded view';
}
function stepExplode(dt){
    if (!EXV.anim) return;
    const k = Math.min(1, dt*5.5);
    P.explode += (EXV.target - P.explode)*k;
    const pDone = Math.abs(P.explode - EXV.target) < 0.004;
    if (pDone) P.explode = EXV.target;
    if (EXV.camTo) camera.position.lerp(EXV.camTo, k);
    if (EXV.tgtTo) controls.target.lerp(EXV.tgtTo, k);
    // the camera settles on its own clock: a refit fired at full explode (window resize) has
    // nothing left to separate, and ending the animation on the spread alone froze it mid-dolly
    if (pDone && (!EXV.camTo || camera.position.distanceTo(EXV.camTo) < 0.5)) EXV.anim = false;
    applyExplode();
    const sl = document.getElementById('explode-sl'), vv = document.getElementById('explode-val');
    if (sl) sl.value = P.explode;
    if (vv) vv.textContent = P.explode.toFixed(2);
    if (!EXV.anim){ syncExplodeUI(); try { localStorage.setItem(PSTORE, JSON.stringify(P)); } catch(e){} }
}
function resize(){
    const el = document.getElementById('viewport');
    renderer.setSize(el.clientWidth, el.clientHeight, false);
    camera.aspect = el.clientWidth/el.clientHeight;
    camera.updateProjectionMatrix();
}

export { scene, camera, renderer, controls, clipPlane, FLOW, respawn, initFlow, stepFlow, auditJoint, updatePreview, applyCutaway, applyExplode, XPARTS, XL, EXV, sampleObj, anchorFor, buildXLabels, layoutXLabels, explodedFrame, setExploded, syncExplodeUI, stepExplode, resize };
