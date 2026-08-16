// extracted from eagleray.html
import * as THREE from 'three';
import { TAU, clamp } from '../lib/math.js';
import { P, ENG, WING, DUCT, HULL } from './model.js';
import { wingGeom, leStrip } from './geometry/wing.js';
import { buildSled, buildElevons, buildFuselageSocket, buildFuselagePod, elevonBand, elevonRimT, mkModel } from './solids.js';
import { installedComponents } from './components.js';
import { buildEngineParts } from './engine-view.js';
import { wireRuns } from './wiring.js';
import { floorHalf, roofAt, plenumBox, wingBand, wallPlate, floorPlate, mouthBox } from './geometry/floor.js';
import { loftFrames, ductBounds } from './geometry/ducts.js';
import { scene } from './scene.js';

// The live model and its per-passage accounting table. These are REASSIGNED on every
// rebuild, so they live here (in the module that rebuilds them) and are exported as
// live `let` bindings — ES modules forbid reassigning an *imported* binding.
export let group = null;
export let BOUNDS = [];

function build3D(S){
    BOUNDS = [];
    if (group){ scene.remove(group); group.traverse(o=>{ if (o.geometry) o.geometry.dispose(); }); }
    group = new THREE.Group();
    const C = P.chord, R = ENG.r;
    const skin = P.ghost
        ? new THREE.MeshStandardMaterial({ color: 0x9fb4cc, roughness: 0.5, metalness: 0.05,
            side: THREE.DoubleSide, flatShading: true, transparent: true, opacity: 0.22, depthWrite: false })
        : new THREE.MeshStandardMaterial({ color: 0xb9c2d0, roughness: 0.62, metalness: 0.12,
            side: THREE.DoubleSide, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x4a5568, roughness: 0.5, metalness: 0.3, flatShading: true });
    const SH = P.show || {};
    const put = (parent, part, m) => { m.name = part; if (SH[part] !== false) parent.add(m); return m; };
    // BILATERAL SYMMETRY. The craft is a mirror pair about x = 0, so the internals are built ONCE on the
    // starboard side and reflected: half the geometry work, and the symmetry is exact by construction
    // instead of resting on two sign-carrying code paths happening to agree. Mirroring negates x, which
    // reverses triangle winding, so the index order is flipped and normals recomputed.
    const mirrorX = geo => {
        const g = geo.clone(), p = g.attributes.position;
        for (let i = 0; i < p.count; i++) p.setX(i, -p.getX(i));
        p.needsUpdate = true;
        const idx = g.getIndex();
        if (idx){
            const a = idx.array;
            for (let i = 0; i < a.length; i += 3){ const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; }
            idx.needsUpdate = true;
        }
        g.computeVertexNormals();
        return g;
    };
    const putSym = (parent, part, geo, mat, tag) => {
        // A tagged (selectable) body gets its OWN material instance, or dimming one duct dims every body
        // that happens to share the duct material — including the seven it is being distinguished from.
        const mm = tag ? mat.clone() : mat;
        const a = put(parent, part, new THREE.Mesh(geo, mm));
        const b = put(parent, part, new THREE.Mesh(mirrorX(geo), mm));
        // An object tag marks a RING INPUT: {sector, surf} — pickable as a route start, never as a duct.
        if (tag && typeof tag === 'object'){
            a.userData.sectorInput = tag.sector; a.userData.sectorSurf = tag.surf;
            b.userData.sectorInput = tag.sector; b.userData.sectorSurf = tag.surf;
            b.userData.mirror = true;
        } else if (tag){ a.userData.pick = tag; b.userData.pick = tag; b.userData.mirror = true; }
        return a;
    };

    put(group, 'wing', new THREE.Mesh(wingGeom(), skin));

    // ENGINE, a BELLY POD: low and forward. Its main intake is the OPEN BORE at the front of the barrel,
    // ringed exactly like the exhaust; the exhaust vents past the trailing edge. There is no shoulder
    // ring any more — the leading-edge slots are the secondary intake, and one plenum wants one
    // secondary mouth, not two.
    const zM = ENG.zMouth(), zA = ENG.zAft(), yE = ENG.yAxis();
    const eng = new THREE.Group(); eng.position.y = yE; group.add(eng);
    const prof = [];
    prof.push(new THREE.Vector2(R*0.58, zA));                        // exhaust mouth
    prof.push(new THREE.Vector2(R*0.74, zA + ENG.len()*0.16));
    prof.push(new THREE.Vector2(R*0.94, zA + ENG.len()*0.52));       // barrel
    prof.push(new THREE.Vector2(R*1.00, zM - ENG.len()*0.10));
    prof.push(new THREE.Vector2(R*1.00, zM));                        // intake lip
    prof.push(new THREE.Vector2(R*0.80, zM - 1.6));                  // lip rolls INWARD into the bore
    prof.push(new THREE.Vector2(R*0.80, zM - ENG.len()*0.30));       // bore, open and dark
    const hull = new THREE.Mesh(new THREE.LatheGeometry(prof, 40), skin);
    hull.rotation.x = Math.PI/2; put(eng, 'motor', hull);
    // the bore itself, dark so the mouth reads as an opening rather than a disc
    const bore = new THREE.Mesh(new THREE.CylinderGeometry(R*0.78, R*0.70, ENG.len()*0.34, 32, 1, true),
        new THREE.MeshStandardMaterial({ color: 0x080f18, roughness: 0.96, side: THREE.DoubleSide }));
    bore.rotation.x = Math.PI/2; bore.position.z = zM - ENG.len()*0.17; put(eng, 'motor', bore);
    // the crown rotor, just visible down the throat
    const rot = new THREE.Mesh(new THREE.ConeGeometry(R*0.52, R*0.5, 18), dark);
    rot.rotation.x = Math.PI/2; rot.position.z = zM - ENG.len()*0.26; put(eng, 'motor', rot);
    // exhaust bore, so the vent reads as open too
    const ex = new THREE.Mesh(new THREE.CylinderGeometry(R*0.54, R*0.54, ENG.len()*0.16, 28, 1, true),
        new THREE.MeshStandardMaterial({ color: 0x08131f, roughness: 0.96, side: THREE.DoubleSide }));
    ex.rotation.x = Math.PI/2; ex.position.z = zA + ENG.len()*0.07; put(eng, 'motor', ex);

    // NACELLE — the fairing that covers the mount collar and the passages' last dive to it. It takes
    // over exactly where the wing root's trailing edge runs out, so no duct is ever in open air: air
    // goes in at the bore up front, the ports breathe under the skin, and everything between is inside
    // either the wing or this. Its front face closes onto the barrel as an annulus.
    {
        const zT2 = DUCT.zTap(), zF2 = zT2 + DUCT.half(), zB2 = zT2 - DUCT.half();
        const rf = DUCT.rFair();
        const pf = [
            [ENG.r + 1.2, zB2 - 16],
            [rf*0.72, zB2 - 7],
            [rf, zB2 - 1],
            [rf, zF2 + 58],
            [ENG.r + 1.0, zF2 + 58],
        ];
        // Not a lathe. A revolved drum of this radius stands 15-30 mm proud of the upper skin, which is
        // exactly the "one wing from above" the whole planform exists to give. So the surface is built on a
        // grid and its UPPER side is clamped to the wing's own skin: below the wing it is a full-radius
        // belly pod, and where it would break the top surface it merges into it instead.
        const NA = 56, V = [], I = [];
        for (const [r, z] of pf){
            for (let j = 0; j <= NA; j++){
                const a = TAU*j/NA;
                const px = r*Math.cos(a), pz = z;
                let py = yE + r*Math.sin(a);
                const cap = DUCT.yCap(px + 0, pz);
                if (py > cap) py = cap;
                V.push(px, py, pz);
            }
        }
        const RW = NA + 1;
        for (let i = 0; i < pf.length - 1; i++){
            for (let j = 0; j < NA; j++){
                const b = i*RW + j, c2 = (i + 1)*RW + j;
                I.push(b, c2, c2 + 1, b, c2 + 1, b + 1);
            }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(V, 3));
        g.setIndex(I); g.computeVertexNormals();
        const nac = new THREE.Mesh(g, skin);
        nac.position.y = -yE;                       // the grid is already in craft Y; undo the group offset
        put(eng, 'nacelle', nac);
    }

    // CENTRAL BODY POD + SLED (D1.7 third design) — drawn from the PRINT builders
    // themselves (solids.js bodyPod/sled), so viewport and printer cannot drift. The pod
    // is the teardrop compartment the centre was missing; the sled pivots at its
    // nose-belly, swoops down, runs a flat contact line under the whole craft and ends
    // in the catch/launch loop. Toggled with the nacelle. DEFENSIVE: this is the newest
    // block in the render path — if the solid builders ever fail in a given environment,
    // the rest of the drone must still draw rather than take the whole scene down.
    {
        const toGeo = s => {
            const g2 = new THREE.BufferGeometry();
            g2.setAttribute('position', new THREE.Float32BufferAttribute(s.V, 3));
            g2.setIndex(Array.from(s.I));
            g2.computeVertexNormals();
            return g2;
        };
        const spec = { airframe: { ...P } };
        const podMat = new THREE.MeshStandardMaterial({ color: 0xd9a066, roughness: 0.55, metalness: 0.1 });
        const sledMat = new THREE.MeshStandardMaterial({ color: 0x8a94a6, roughness: 0.6, metalness: 0.25 });
        try {
        for (const s of buildSled(spec)){
                const m = put(group, 'nacelle', new THREE.Mesh(toGeo(s), sledMat));
                m.userData.pick = 'sled'; m.userData.pickLabel = 'sled';
            }
        // the removable center fuselage: the fixed dock (grey) + the swappable pod (orange)
        for (const s of buildFuselageSocket(spec)){
                const m = put(group, 'nacelle', new THREE.Mesh(toGeo(s), sledMat));
                m.userData.pick = 'fuselage-socket'; m.userData.pickLabel = 'fuselage · dock';
            }
        for (const s of buildFuselagePod(spec)){
                const m = put(group, 'nacelle', new THREE.Mesh(toGeo(s), podMat));
                m.userData.pick = 'fuselage-pod'; m.userData.pickLabel = 'fuselage · pod';
            }
    } catch (e){
        console.warn('pod/sled/fuselage viewport build failed — drawing the rest of the drone without them:', e.message);
    }

    // ───────────── THE ENGINE, THE HARDWARE, AND THE HARNESS ─────────────
    // Everything that goes into the craft, drawn where it actually sits: the real
    // KENODYNE (its own build, not a barrel), the bought components in their bays,
    // and the wiring runs the keep-out check already routes. Each has its own
    // toggle so the craft can be read empty, dressed, or as a wiring diagram.
    {
        const spec = { airframe: { ...P }, motor: { ...(P.motorSpec || {}) } };
        const toGeo2 = s => {
            const g2 = new THREE.BufferGeometry();
            g2.setAttribute('position', new THREE.Float32BufferAttribute(s.V, 3));
            g2.setIndex(Array.from(s.I));
            g2.computeVertexNormals();
            return g2;
        };
        try {
            for (const p of buildEngineParts(spec)){
                const mat = new THREE.MeshStandardMaterial({
                    color: p.color != null ? p.color : 0x9fd6ff, roughness: 0.45, metalness: 0.35 });
                for (const s of p.solids){
                    const m = put(group, 'engine', new THREE.Mesh(toGeo2(s), mat));
                    m.userData.pick = 'engine:' + p.name;
                    m.userData.pickLabel = 'engine · ' + p.name;
                }
            }
        } catch (e){ console.warn('engine viewport build failed:', e.message); }
        try {
            const COL = { battery: 0x3fa34d, esc: 0xd94f3d, fc: 0x3d7bd9, rx: 0x6ad0ff,
                          servo: 0xa8adba, camera: 0x1c1c22, gps: 0xe8e8f0 };
            for (const c of installedComponents(spec)){
                const col = COL[c.kind] != null ? COL[c.kind] : 0x8a8fa0;
                const mat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.6, metalness: 0.15 });
                for (const s of c.solids){
                    const m = put(group, 'avionics', new THREE.Mesh(toGeo2(s), mat));
                    m.userData.pick = 'component:' + c.kind;
                    m.userData.pickLabel = 'component · ' + c.kind;
                }
            }
        } catch (e){ console.warn('component viewport build failed:', e.message); }
        try {
            const wMat = new THREE.MeshStandardMaterial({ color: 0xffb038, roughness: 0.8 });
            const m2 = mkModel(spec);
            for (const r of wireRuns(m2)){
                const pts = r.pts.map(q => new THREE.Vector3(q.x, q.y, q.z));
                if (pts.length < 2) continue;
                const curve = new THREE.CatmullRomCurve3(pts);
                const geo = new THREE.TubeGeometry(curve, Math.max(8, pts.length*6), 1.1, 6, false);
                put(group, 'wiring', new THREE.Mesh(geo, wMat));
            }
        } catch (e){ console.warn('wiring viewport build failed:', e.message); }
    }
    }

    // PORTS ON THE WING, top and bottom, at their real stations — the thing this page is now about.
    for (const s of S.st){
        const c2 = WING.chord(s.fm);
        // The LE is swept, so a strip must lie ALONG it, not across it.
        const dzdf = -C*0.72*1.15*Math.pow(Math.max(1e-4, s.fm), 0.15);
        const sweep = Math.atan2(dzdf, P.span/2);
        const yb = WING.gull(s.fm);
        const tA = WING.tSlot[0], tB = WING.tSlot[1];
        const zSlotF = WING.zLE(s.fm) - c2*tA;               // forward lip
        const zSlotA = WING.zLE(s.fm) - c2*tB;               // aft lip = the hinge line
        const slotLen = zSlotF - zSlotA;
        const sSign = Math.sign(s.x) || 1;
        const pad = (s.ax1 - s.ax0)*0.06;                // rib between neighbouring slots
        for (const [on, sgn] of [[s.top, 1], [s.bot, -1]]){
            const both = s.top && s.bot;
            const openF = on ? clamp(P.portOpen/100, 0, 1) : 0;
            const dep = WING.slotDepth();
            // RECESS FLOOR — one depth under the skin, following the edge exactly.
            put(group, 'ports', new THREE.Mesh(
                leStrip(sSign, s.ax0 + pad, s.ax1 - pad, tA, tB,
                    (ax) => WING.gull(ax) + sgn*(WING.skinOff(ax, (tA + tB)/2) - dep), 0.8),
                new THREE.MeshStandardMaterial({ color: 0x060b12, roughness: 0.98 })));
            // FLAP — aft lip stays at skin level (that IS the hinge), forward lip dips into the recess
            // as it opens. Bounded by the recess depth, so it can never poke through the far surface.
            put(group, 'ports', new THREE.Mesh(
                leStrip(sSign, s.ax0 + pad*1.4, s.ax1 - pad*1.4, tA, tB,
                    (ax, f) => WING.gull(ax) + sgn*(WING.skinOff(ax, tB - (tB - tA)*f)
                                                    + openF*(1.9 - dep*0.95*f)*f), 1.4),
                new THREE.MeshStandardMaterial({
                    color: both ? 0xff5445 : openF > 0.02 ? (S.sucking ? 0x59c7ff : 0x5ad46a) : 0xa8b2c0,
                    roughness: 0.45, metalness: 0.2 })));
        }
    }
    // ELEVONS (D2.7). The TE control surfaces ARE print parts — buildElevons returns
    // the very solids the printer gets, deflected by elevonDef about the hinge line —
    // plus the seam markers at the rim so the hinge gap reads against the bay.
    {
        const seamMat = new THREE.MeshStandardMaterial({ color: 0x060b12, roughness: 0.98 });
        const elevMat = new THREE.MeshStandardMaterial({ color: 0x4d5563, roughness: 0.7, metalness: 0.15 });
        const { e0, e1 } = elevonBand();
        const tRim = elevonRimT(WING);
        const toGeo = s => {
            const g2 = new THREE.BufferGeometry();
            g2.setAttribute('position', new THREE.Float32BufferAttribute(s.V, 3));
            g2.setIndex(Array.from(s.I));
            g2.computeVertexNormals();
            return g2;
        };
        for (const s of buildElevons({ airframe: { ...P } }))
            put(group, 'ports', new THREE.Mesh(toGeo(s), elevMat));
        for (const sideSign of [1, -1])
            for (const sgn of [1, -1])
                put(group, 'ports', new THREE.Mesh(
                    leStrip(sideSign, e0, e1, tRim - 0.008, tRim + 0.009,
                        ax => WING.gull(ax) + sgn*WING.skinOff(ax, tRim), 0.7),
                    seamMat));
    }
        // ARC BOSS SWEEP — the collar's raised sector pads and throats. A rectangle parallel-transported
        // along an arc, closed at both ends. This is the ONLY swept-tube path left in the file: the wing
        // channels are chambers (plenumBox), the collectors are gate lofts (loftFrames), and the intake is
        // its own loft (mouthBox). One canonical pathway each.
        const secSweep = (curve, NS, hwF, htF, opt) => {
            const o = opt || {};
            const Pt = [], T = [], W = [];
            for (let k = 0; k <= NS; k++){
                const t = k/NS;
                Pt.push(curve.getPointAt(t));
                T.push(curve.getTangentAt(t).normalize());
            }
            let w0 = (o.w0 ? o.w0.clone() : new THREE.Vector3(1, 0, 0));
            w0.addScaledVector(T[0], -w0.dot(T[0]));
            if (w0.lengthSq() < 1e-9) w0.set(1, 0, 0);
            w0.normalize();
            W.push(w0);
            for (let k = 1; k <= NS; k++){
                const w = W[k - 1].clone();
                w.addScaledVector(T[k], -w.dot(T[k]));
                if (w.lengthSq() < 1e-9) w.copy(W[k - 1]);
                W.push(w.normalize());
            }
            const K = 4, V = [], I = [];
            for (let k = 0; k <= NS; k++){
                const hw = hwF(k/NS), ht = htF(k/NS);
                const wd = W[k], td = new THREE.Vector3().crossVectors(T[k], wd).normalize();
                for (const [su, sv] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]){
                    V.push(Pt[k].x + wd.x*su*hw + td.x*sv*ht,
                           Pt[k].y + wd.y*su*hw + td.y*sv*ht,
                           Pt[k].z + wd.z*su*hw + td.z*sv*ht);
                }
            }
            for (let k = 0; k < NS; k++){
                const b2 = k*K, c = (k + 1)*K;
                for (let j = 0; j < K; j++){ const j2 = (j + 1)%K;
                    I.push(b2 + j, c + j, c + j2, b2 + j, c + j2, b2 + j2); }
            }
            I.push(0, 2, 1, 0, 3, 2);
            const e = NS*K;
            I.push(e, e + 1, e + 2, e, e + 2, e + 3);
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.Float32BufferAttribute(V, 3));
            g.setIndex(I); g.computeVertexNormals();
            return g;
        };

        // SECONDARY DUCT: leading-edge slots → walled wing plenums → collectors → the mount collar.
    // Drawn translucent because it is internal, but drawn at all because "the wings channel it into
    // the motor" is a claim the render should be able to support.
    {
        const zTap = DUCT.zTap(), rIn = DUCT.rIn(), rOut = DUCT.rOut(), rMid = DUCT.rMid();
        const zF = zTap + DUCT.half(), zB = zTap - DUCT.half();
        const manMat = new THREE.MeshStandardMaterial({ color: 0x2d6f96, roughness: 0.85, metalness: 0,
            side: THREE.DoubleSide, flatShading: true });
        // FLAT SHADING, FLAT COLOUR. These are rectangular cavities; smooth-averaged normals were rounding
        // every edge in the lighting and reading as bulged plastic. Flat faces show the true facets.
        const ductMat = new THREE.MeshStandardMaterial({ color: 0x3f8fb8, roughness: 0.85, metalness: 0,
            side: THREE.DoubleSide, flatShading: true });
        const dkMat = new THREE.MeshStandardMaterial({ color: 0x081420, roughness: 0.95, side: THREE.DoubleSide });
        // MOUNT COLLAR — the motor drops into a ring that is part of the GLIDER, not a nest of tubing. It
        // clamps the barrel at its bore, and its annulus is the plenum the eight sector ports tile. Two
        // radial webs at 0 and π split it into an upper and a lower half — without that split the two
        // surfaces would equalise through the ring and the port-to-port pressure difference would be gone.
        {
            const ring = new THREE.Mesh(
                new THREE.CylinderGeometry(rOut, rOut, zF - zB, 48, 1, true), manMat);
            ring.rotation.x = Math.PI/2; ring.position.z = zTap; put(eng, 'collar', ring);
            const back = new THREE.Mesh(new THREE.RingGeometry(rIn, rOut, 48), manMat);
            back.position.z = zB; put(eng, 'collar', back);
            for (const aw of [0, Math.PI]){
                const web = new THREE.Mesh(
                    new THREE.BoxGeometry(rOut - rIn, 1.8, (zF - zB)*0.96), manMat);
                web.rotation.z = aw;
                web.position.set(rMid*Math.cos(aw), rMid*Math.sin(aw), zTap);
                put(eng, 'collar', web);
            }
        }

        // THE FLOOR GOES IN FIRST, because everything else is defined relative to it: the wing is bisected
        // on its camber surface from leading edge to trailing edge, and the two plenums are what is left
        // above and below. Drawn as a real plate because that is what it is in the print.
        const floorMat = new THREE.MeshStandardMaterial({
            color: 0x8d7a52, roughness: 0.85, metalness: 0,
            transparent: true, opacity: 0.55, side: THREE.DoubleSide, flatShading: true });
        for (const sx of [1, -1]) put(group, 'floor', new THREE.Mesh(floorPlate(sx), floorMat));
        for (const s of S.st){
            // Starboard only — the port side is this mirrored. (The port SLOTS above are left per-station,
            // because their open/closed pattern is allowed to be asymmetric; the ducting never is.)
            if (s.side < 0) continue;
            const sgnX = Math.sign(s.x) || 1, S2 = P.span/2;
            for (const sgn of [1, -1]){
                const az = DUCT.azOf(s.side, s.i, S.N, sgn);
                const kSec = DUCT.sectorFor(s.i, S.N, sgn);   // the ring sector THIS port feeds
                const hAng = DUCT.sectorHalf(S.N);
                const hwE = rMid*hAng;                                // fills its whole sector
                const htE = (rOut - rIn)*0.5;                         // and the annulus, radially
                // The vestibule spans the whole slot and runs back to row 15 (~21% chord), where the wing
                // has real thickness. The swept run starts INSIDE it, at row 14, so the two solids overlap
                // and the run never has to exist at the nose — which is the only place a prism cannot fit.
                const JV = 16;
                const padS = (s.ax1 - s.ax0)*0.06;
                const axA = s.ax0 + padS, axB = s.ax1 - padS;

                const WALLT = 1.6;                       // the wall between one chamber and the next
                const axRoot = WING.xRoot()/S2 + 0.012;

                // How far aft a chamber can run at this span before the wing closes on it.
                const tRoom = (axLo, axHi, need) => {
                    let best = 0.30;
                    for (let t = 0.30; t <= 0.86; t += 0.02){
                        let ok = true;
                        for (let q = 0; q <= 3; q++){
                            const ax = axLo + (axHi - axLo)*q/3;
                            if (roofAt(ax, t) - floorHalf(ax, t) < need){ ok = false; break; }
                        }
                        if (!ok) break;
                        best = t;
                    }
                    return best;
                };

                // CHORD BANDS. The inboard chamber owns the forward band across its own span. The outboard
                // chamber owns the same forward band further out, and then an aft band that reaches across
                // the inboard station to the root — passing BEHIND the inboard chamber, not through it. That
                // is the whole crossing problem, solved by partitioning the plane instead of routing a path.
                const tV = WING.tAt(JV);
                const tFwdEnd = Math.min(0.44, tRoom(axRoot, s.ax1, 3.0));
                const tAftEnd = Math.min(0.74, tRoom(axRoot, s.ax1, 2.4));
                const inboard = s.i === 0;
                const ductId0 = (sgn > 0 ? 'U' : 'L') + s.i;
                // THE COLLECTOR RUNS ARE RESTORED. Each wing plenum now ducts through its own short collector
                // to the matching ring sector (wing P_k → ring P_k), routed inside the wing and collar. noRun
                // is kept as a switch so a single duct can be removed again for debugging without touching
                // the lofting below.
                const noRun = false;
                // ONE CHANNEL, ONE BOX. A plenum is a single rectangle on the planform: skin above, floor
                // below, four straight walls. The L-shaped "crossing band" that used to reach the root — and
                // the seam-welding it needed — is gone; a collector that has ground to cover is a routed
                // duct's job, not a chamber's.
                const boxes = [inboard
                    ? [axRoot, s.ax1 - WALLT/S2, tV, tFwdEnd]
                    : [s.ax0 + WALLT/S2, Math.min(0.965, s.ax1), tV, tAftEnd]];
                // Hand-moved bounds override the derived footprint. The FEED box keeps its forward edge at
                // the intake row whatever the edit says — that edge is the mate the intake opens through.
                boxes.forEach((b, bi) => {
                    const e = P.boxEdits[ductId0 + '|' + bi];
                    if (!e || e.length !== 4) return;
                    boxes[bi] = [Math.max(axRoot, Math.min(e[0], e[1] - 0.02)),
                                 Math.min(0.975, Math.max(e[1], e[0] + 0.02)),
                                 bi === 0 ? tV : Math.max(0.05, Math.min(e[2], e[3] - 0.03)),
                                 Math.min(0.965, Math.max(e[3], e[2] + 0.03))];
                });

                // The intake's aft row IS this chamber's forward face: same span, same station, so the
                // slot opens to the full height and width of the plenum it feeds.
                const feed = boxes[0];
                const axFeedC = (feed[0] + feed[1])/2, halfFeed = (feed[1] - feed[0])/2;
                putSym(group, 'duct',
                    mouthBox(sgnX, axA, axB, sgn, JV, axFeedC, halfFeed), ductMat, ductId0);
                // ───── THE CHAMBER, AND THE SHORT COLLECTOR THAT LEAVES IT ─────
                //
                // The intake feeds a WALLED PLENUM inside the wing: skin above, floor below, walls on four
                // sides. Chambers are laid out on the (span × chord) plane as disjoint rectangles, so no two
                // can ever meet — not because a rule keeps them apart, but because they occupy different
                // parts of the wing. Only the last stretch, from the root wall out to the ring, is a routed
                // duct, and it is now short and straight.
                const cA = Math.cos(az), sA = Math.sin(az);
                const xP = rMid*cA, yP = yE + rMid*sA;
                const wTanF = new THREE.Vector3(-sA, cA, 0), wRadF = new THREE.Vector3(cA, sA, 0);
                // THE WALLS THAT BOUND IT, drawn as walls. A chamber's edge is not a rule in the code — it is
                // a rib standing between the floor and the skin, and the picture should say so. Every box gets
                // its own four: two spanwise ribs on its station boundaries, two chordwise walls closing its
                // fore and aft ends. Boxes are laid out with a gap between them, so no two walls coincide.
                const wallMat = new THREE.MeshStandardMaterial({
                    color: 0xb9a06a, roughness: 0.9, metalness: 0,
                    transparent: true, opacity: 0.9, side: THREE.DoubleSide, flatShading: true });
                let chamberVol = 0;
                boxes.forEach(([b0, b1, u0, u1], bi) => {
                    const g2 = plenumBox(sgnX, b0, b1, u0, u1, sgn, 4, 6);
                    chamberVol += (b1 - b0)*S2*(u1 - u0)*WING.chord((b0 + b1)/2)
                                * (roofAt((b0 + b1)/2, (u0 + u1)/2) - floorHalf((b0 + b1)/2, (u0 + u1)/2));
                    putSym(group, 'duct', g2, ductMat, ductId0);
                    // Four faces, minus the genuine openings: the fore face is the FEED (the intake opens
                    // through it, always), and the aft face is the EXIT where a collector leaves. A channel
                    // whose run is removed keeps its aft wall — a sealed chamber until a new run is defined.
                    const edges = [[[b0, u0], [b0, u1]],                            // inboard side
                                   [[b1, u0], [b1, u1]]];                           // outboard side
                    if (noRun) edges.push([[b0, u1], [b1, u1]]);                    // aft, sealed
                    for (const sx of [1, -1]) for (const e of edges)
                        put(group, 'floor', new THREE.Mesh(
                            wallPlate(sx, e[0], e[1], sgn, WALLT), wallMat));
                });

                // THE COLLECTOR. It leaves the chamber through its AFT WALL — the ring sits aft of the wing
                // root, so that is the wall the air is actually heading for. Taking it off the ROOT wall
                // instead put the very first section 76° off the direction of travel: the leg started edge-on
                // and swept through itself, which is why its solid came out at a fifth of its prism volume
                // with the sign inverted. Everything difficult about the old routing — lanes, traverses,
                // descents, crossings — has been absorbed by the chamber layout, so what is left is one short
                // leg with nothing in its way.
                const cb = boxes[boxes.length - 1];
                const tC1 = cb[3];
                // Exit at the INBOARD end of that wall, since the ring is inboard as well as aft —
                // EXCEPT the nearest bottomside chamber (L0): its exit leaves from the FARSIDE
                // (outboard) corner of its aft wall instead, so its dive to the bottom sector
                // crosses to the ring rather than stacking on the nearside runs at the root.
                // (D1.2b full-width mouths: widening this single gate to the whole wall makes the
                // 2-gate loft taper 4:1 in width while rolling onto the sector — the wide end
                // sweeps through itself. The widening needs a short FLARE stage at the wall, not
                // a wider run; see PLAN.md D1.2b.)
                const farside = ductId0 === 'L0';
                const axE0 = farside ? Math.max(axRoot, cb[1] - 0.13) : Math.max(axRoot, cb[0]);
                const axE1 = farside ? cb[1] : Math.min(cb[1], axE0 + 0.13);
                const axC = (axE0 + axE1)/2;
                const cRoot = WING.chord(axC), zRoot = WING.zLE(axC);
                const yTop = WING.gull(axC) + sgn*roofAt(axC, tC1);
                const yBot = WING.gull(axC) + sgn*floorHalf(axC, tC1);
                const zAftW = zRoot - cRoot*tC1;
                const frames = [];
                frames.push({ c: new THREE.Vector3(sgnX*S2*axC, (yTop + yBot)/2, zAftW),
                              w: new THREE.Vector3(1, 0, 0), h: new THREE.Vector3(0, -1, 0),
                              hw: Math.max(4, S2*(axE1 - axE0)/2), hh: Math.max(1.6, Math.abs(yTop - yBot)/2),
                              tag: 'aft wall' });
                // STRAIGHT SHOT. The collector is one straight loft from the chamber's aft wall to the ring
                // sector — no path, no approach, no containment, no wrap. A duct is a channel with
                // floor-to-ceiling walls: it runs straight and is allowed to leave the wing to reach its port.
                frames.push({ c: new THREE.Vector3(xP, yP, zF + 2.4),
                              w: wTanF.clone(), h: wRadF.clone(), hw: hwE, hh: htE,
                              tag: 'sector ' + kSec });
                frames.forEach((f, i2) => { f.oi = i2; });
                // STALE-EDIT GUARD. Edits are stored per gate INDEX, and the route just changed shape:
                // an edit saved against the old 8-gate path lands on today's gate 1 — the ring sector —
                // and drags the engine end of the duct back into the middle of the wing, wadding the
                // loft up beside the chamber. An edit nowhere near the gate it claims belongs to a route
                // that no longer exists: drop it. Indices past the new gate count are pruned outright.
                for (const key of Object.keys(P.gateEdits)){
                    if (!key.startsWith(ductId0 + '|')) continue;
                    const idx = +key.slice(ductId0.length + 1);
                    if (!(idx >= 0) || idx >= frames.length){ delete P.gateEdits[key]; continue; }
                    const ed = P.gateEdits[key];
                    if (!ed || ed.length !== 4){ delete P.gateEdits[key]; continue; }
                    const cx = (ed[0][0] + ed[1][0] + ed[2][0] + ed[3][0])/4;
                    const cy = (ed[0][1] + ed[1][1] + ed[2][1] + ed[3][1])/4;
                    const cz = (ed[0][2] + ed[1][2] + ed[2][2] + ed[3][2])/4;
                    if (Math.hypot(cx - frames[idx].c.x, cy - frames[idx].c.y, cz - frames[idx].c.z) > 40)
                        delete P.gateEdits[key];
                }
                for (let m = 0; m < frames.length; m++){
                    const ed = P.gateEdits[ductId0 + '|' + m];
                    if (!ed || ed.length !== 4) continue;
                    // Stored corners pass through the SAME band rule as a live drag, so an edit made before
                    // the rule existed is healed here — the derived geometry conforms, and the healed corner
                    // is what gets re-saved.
                    ed.forEach(v => {
                        const y2 = wingBand(sgn, v[0], v[1], v[2]);
                        if (y2 !== null) v[1] = y2;
                    });
                    const q = ed.map(v => new THREE.Vector3(v[0], v[1], v[2]));
                    const c = new THREE.Vector3();
                    for (const v of q) c.add(v);
                    c.multiplyScalar(0.25);
                    const wv = new THREE.Vector3().addVectors(q[0], q[3]).multiplyScalar(0.5)
                        .sub(new THREE.Vector3().addVectors(q[1], q[2]).multiplyScalar(0.5));
                    const hv = new THREE.Vector3().addVectors(q[0], q[1]).multiplyScalar(0.5)
                        .sub(new THREE.Vector3().addVectors(q[2], q[3]).multiplyScalar(0.5));
                    const hw = wv.length()/2, hh = hv.length()/2;
                    if (hw < 0.5 || hh < 0.5) continue;
                    frames[m] = { c, w: wv.normalize(), h: hv.normalize(), hw, hh,
                                  tag: frames[m].tag + '*', oi: m };
                }
                // (noRun hoisted above the layout: chambers, intakes, walls and ring sectors all stay; only
                // the routed collector is not built, and its plenum bounds remain editable.)
                const runGeo = noRun ? null : loftFrames(frames, 40, {});
                if (runGeo) putSym(group, 'duct', runGeo, ductMat, ductId0);
                if (sgnX > 0) BOUNDS.push(ductBounds({
                    id: ductId0, s, sgn, sgnX, az, hAng, frames: noRun ? [] : frames, runGeo,
                    rIn, rOut, rMid, zF, yE, N: S.N, mouthAx: [axA, axB], jEnd: JV,
                    chambers: boxes.length, chamberVol, boxes: boxes.map(b => b.slice()),
                }));
                // LANDING — each passage owns one SECTOR of the annulus: a raised arc boss on the face
                // and the arc throat behind it, running the full radial depth of the collar. Eight of
                // them tile the ring edge to edge, so there is no unused face left between ports.
                const arc = (r, z, shrink) => {
                    const pts = [];
                    for (let k = 0; k <= 8; k++){
                        const a = az + hAng*shrink*(-1 + 2*k/8);
                        pts.push(new THREE.Vector3(r*Math.cos(a), yE + r*Math.sin(a), z));
                    }
                    return new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0);
                };
                const wRad = new THREE.Vector3(Math.cos(az - hAng), Math.sin(az - hAng), 0);
                const inputTag = { sector: kSec, surf: sgn };
                putSym(group, 'collar',
                    secSweep(arc(rMid, zF + 0.9, 1), 18, ()=>(rOut - rIn)*0.5, ()=>2.1,
                             { w0: wRad }), manMat, inputTag);
                putSym(group, 'collar',
                    secSweep(arc(rMid, zF - 4.4, 0.90), 18, ()=>(rOut - rIn)*0.42, ()=>4.6,
                             { w0: wRad }), dkMat, inputTag);
            }
        }

        // ───── HAND-DRAWN DUCT BOUNDS ─────
        // Each one is a plenum-style box: a rectangle on the planform, roof and floor from the wing's own
        // loft. They mirror to the port wing, carry corner handles like any chamber, and Delete removes the
        // selected one. These are the pieces the rebuilt chamber→ring connections are made of.
        (P.drawn || []).forEach((d, di) => {
            const id = 'D' + (di + 1);
            const bx = d.box;
            putSym(group, 'duct', plenumBox(1, bx[0], bx[1], bx[2], bx[3], d.surf, 4, 6), ductMat, id);
            BOUNDS.push({
                id, drawn: true, di, sgn: d.surf, sgnX: 1, framesRaw: [], gates: [],
                sector: d.sector || '—', surface: d.surf > 0 ? 'upper' : 'lower', station: 'drawn',
                boxes: [bx.slice()],
                plenums: [{ span: [+bx[0].toFixed(4), +bx[1].toFixed(4)],
                            chord: [+bx[2].toFixed(4), +bx[3].toFixed(4)] }],
                mouth: null, run: null, termination: null, mesh: null,
            });
        });
    }

    // TAIL — a straight rod on a ball joint at the exhaust, deflected into the jet. Drawn from the
    // socket so the pivot is visibly where the moment arm starts.
    {
        const zA2 = ENG.zAft();
        const socket = new THREE.Mesh(new THREE.SphereGeometry(R*0.20, 18, 14), dark);
        socket.position.z = zA2; put(eng, 'tail', socket);
        const d = P.tailDef*Math.PI/180, ph = P.tailAz*Math.PI/180;
        const dirT = new THREE.Vector3(Math.sin(d)*Math.sin(ph), Math.sin(d)*Math.cos(ph), -Math.cos(d));
        const tGeo = (()=>{                              // tapered blade: wide at the socket, a point at the tip
            const V = [], I = [], M2 = 10;
            for (let i = 0; i <= M2; i++){
                const t = i/M2, w = P.tailW*0.5*Math.pow(1 - t, 0.72), th = 1.1*Math.pow(1 - t, 0.55);
                V.push(-w, -th, t*P.tailLen, w, -th, t*P.tailLen, w, th, t*P.tailLen, -w, th, t*P.tailLen);
            }
            for (let i = 0; i < M2; i++){ const b = i*4, c = (i + 1)*4;
                for (let k = 0; k < 4; k++){ const k2 = (k + 1)%4;
                    I.push(b + k, c + k, c + k2, b + k, c + k2, b + k2); } }
            I.push(0, 1, 2, 0, 2, 3);                    // socket end cap
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.Float32BufferAttribute(V, 3));
            g.setIndex(I); g.computeVertexNormals();
            return g;
        })();
        const tail = new THREE.Mesh(tGeo, skin);
        tail.position.set(0, 0, zA2);
        tail.lookAt(new THREE.Vector3(0, 0, zA2).addScaledVector(dirT, P.tailLen));
        put(eng, 'tail', tail);
        if (P.annot && S.Ft > 1e-6){   // reaction on the craft, at the vane
            const fv = new THREE.Vector3(S.fTx, S.fTy, 0).normalize();
            eng.add(new THREE.ArrowHelper(fv, new THREE.Vector3(0, 0, S.zTailCP),
                Math.max(30, R*1.5), 0xffb347, Math.max(11, R*0.4), Math.max(7, R*0.24)));
        }
    }
    // roll arrow: which way the asymmetry tips it
    if (P.annot && Math.abs(S.M) > 1e-6){
        const up = S.M > 0 ? 1 : -1;
        group.add(new THREE.ArrowHelper(new THREE.Vector3(0, up, 0),
            new THREE.Vector3(-P.span*0.42*up, 0, WING.zRootLE() - C*0.5),
            Math.max(35, P.span*0.16), 0x5ad46a, Math.max(12, P.span*0.04), Math.max(8, P.span*0.025)));
    }
    if (P.annot){
        const cg = new THREE.Mesh(new THREE.SphereGeometry(Math.max(3, R*0.12), 16, 12),
            new THREE.MeshStandardMaterial({ color: 0xffb347, roughness: 0.4 }));
        cg.position.z = HULL.zNose() - P.cgBelow; group.add(cg);
    }
    group.rotation.x = Math.PI/2;   // fly it level: model +z (thrust) → world −y, model +y → up
    scene.add(group);
    if (typeof applyClip === 'function') applyClip();   // materials are new each build; re-arm the cut
}

export { build3D };
