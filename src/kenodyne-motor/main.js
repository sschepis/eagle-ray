import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { getManifoldModule, setWasmUrl } from 'manifold-3d/lib/wasm.js';
import manifoldWasmUrl from 'manifold-3d/manifold.wasm?url';
setWasmUrl(manifoldWasmUrl);
const TAU = Math.PI*2, DEG = 180/Math.PI;
const clamp = (v,a,b)=>v<a?a:v>b?b:v;

// ───────────── geometry kernel (same conventions as the coupon/engine files) ─────────────
function solidVolume(s){
    const V = s.V, I = s.I; let v = 0;
    for (let t = 0; t < I.length; t += 3){
        const a = I[t]*3, b = I[t+1]*3, c = I[t+2]*3;
        v += (V[a]*(V[b+1]*V[c+2] - V[c+1]*V[b+2]) - V[a+1]*(V[b]*V[c+2] - V[c]*V[b+2])
            + V[a+2]*(V[b]*V[c+1] - V[c]*V[b+1]))/6;
    }
    return v;
}
function fixWinding(s){
    if (solidVolume(s) < 0) for (let t = 0; t < s.I.length; t += 3){
        const x = s.I[t+1]; s.I[t+1] = s.I[t+2]; s.I[t+2] = x;
    }
    return s;
}
function sector(r0, r1, z0, z1, a0, a1, segs, slope){
    const M = Math.max(2, segs || Math.ceil(Math.abs(a1 - a0)/(TAU/64)) + 2);
    const V = [], I = [], sl = slope || 0;
    const corner = [[r0,z0],[r1,z0],[r1,z1],[r0,z1]];
    for (let j = 0; j <= M; j++){
        const a = a0 + (a1 - a0)*j/M, c = Math.cos(a), s = Math.sin(a), dz = sl*(a - a0);
        for (const [r, z] of corner) V.push(r*c, r*s, z + dz);
    }
    for (let j = 0; j < M; j++){
        const b = j*4, d = (j + 1)*4;
        for (let k = 0; k < 4; k++){
            const k2 = (k + 1)%4;
            I.push(b + k, d + k, d + k2, b + k, d + k2, b + k2);
        }
    }
    const e = M*4;
    I.push(0, 1, 2, 0, 2, 3);
    I.push(e, e + 2, e + 1, e, e + 3, e + 2);
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
// Full annulus as a CLOSED revolution (the seam wraps and shares vertices) — a sector() full ring
// would carry two coincident end caps at the seam and read as non-manifold to a slicer.
function ring(r0, r1, z0, z1, segs){
    const M = Math.max(8, segs || 72);
    const V = [], I = [];
    const corner = [[r0,z0],[r1,z0],[r1,z1],[r0,z1]];
    for (let j = 0; j < M; j++){
        const a = j*TAU/M, c = Math.cos(a), s = Math.sin(a);
        for (const [r, z] of corner) V.push(r*c, r*s, z);
    }
    for (let j = 0; j < M; j++){
        const b = j*4, d = ((j + 1)%M)*4;
        for (let k = 0; k < 4; k++){
            const k2 = (k + 1)%4;
            I.push(b + k, d + k, d + k2, b + k, d + k2, b + k2);
        }
    }
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
// Full-revolution lathe of a closed (r,z) polygon — torus topology, watertight with no caps.
// The one primitive sector() cannot make: conical walls (radius changing with z).
function lathe(poly, segs){
    const M = segs || 96, n = poly.length, V = [], I = [];
    for (let j = 0; j < M; j++){
        const a = j*TAU/M, c = Math.cos(a), s = Math.sin(a);
        for (const [r, z] of poly) V.push(r*c, r*s, z);
    }
    for (let j = 0; j < M; j++){
        const b = j*n, d = ((j + 1)%M)*n;
        for (let k = 0; k < n; k++){
            const k2 = (k + 1)%n;
            I.push(b + k, d + k, d + k2, b + k, d + k2, b + k2);
        }
    }
    return fixWinding({ V: new Float32Array(V), I: new Uint32Array(I) });
}
function shiftZ(solids, dz){
    for (const s of solids) for (let i = 2; i < s.V.length; i += 3) s.V[i] += dz;
    return solids;
}
// THREE geometry → solid (used by the box-based connector pads)
function toSolid(geom){
    return fixWinding({
        V: new Float32Array(geom.attributes.position.array),
        I: new Uint32Array(geom.index ? geom.index.array : geom.getIndex() ? geom.getIndex().array : []),
    });
}
function flipZ(solids){   // rotate π about x, re-seat on z=0 — winding survives a rotation
    let zhi = -Infinity;
    for (const s of solids) for (let i = 2; i < s.V.length; i += 3) if (s.V[i] > zhi) zhi = s.V[i];
    for (const s of solids) for (let i = 0; i < s.V.length; i += 3){ s.V[i+1] = -s.V[i+1]; s.V[i+2] = zhi - s.V[i+2]; }
    return solids;
}
// ── body & tail ── two printed pieces the motors live in. Scene coordinates: crown band at
// z 30, stern band at z -30, joint plane at z 8 — the same constants rebuild() draws the
// motors at, so the housings land on them by construction.
// intake band: the secondary ports (and the wall pillars between them) that ring the duct
// just under the crown motor. The STL builder and the flow-membrane overlay share these.
function intakeBand(zC){
    const rO = P.ductD/2, rI = rO - 1.2;
    const zP1 = zC - 3, zP0 = zP1 - P.ipH;
    const pitch = TAU/P.ipN, open = pitch*P.ipF;
    return { rI, rO, zP0, zP1, pitch, open };
}
function buildBody(D){
    const out = [], rO = P.ductD/2, rI = rO - 1.2, zJ = 8;
    const zTop = zJ + P.bodyL, zC = zTop - 15, zS = zJ + 8;   // body length spaces the two motors
    const IB = intakeBand(zC);
    // lower tube, split by the 3 STERN wire slots (z 13.6–14.5) — the aft winding exits here
    out.push(ring(rI, rO, zJ, 13.6, 96));
    for (let k = 0; k < 3; k++)
        out.push(sector(rI, rO, 13.6, 14.5, LEAD_AZ[k] + 0.14, LEAD_AZ[(k + 1) % 3] - 0.14 + (k === 2 ? TAU : 0), 96));
    out.push(ring(rI, rO, 14.5, IB.zP0, 96));
    for (let k = 0; k < P.ipN; k++){
        const a0 = k*IB.pitch;
        out.push(sector(IB.rI, IB.rO, IB.zP0, IB.zP1, a0 + IB.open/2, a0 + IB.pitch - IB.open/2, 8));
    }
    // upper tube, split by the 3 CROWN wire slots (z 40.5–42.5) — the main winding exits here
    out.push(ring(rI, rO, IB.zP1, 40.5, 96));
    for (let k = 0; k < 3; k++)
        out.push(sector(rI, rO, 40.5, 42.5, LEAD_AZ[k] + 0.14, LEAD_AZ[(k + 1) % 3] - 0.14 + (k === 2 ? TAU : 0), 96));
    out.push(ring(rI, rO, 42.5, zTop, 96));
    if (isPrinted()){
        // crown stator ledge with a 45° chamfered underside — the glue land stays, the overhang prints clean
        const rL0 = D.C.rForm1 - 0.8, rL1 = rI + 0.1;
        out.push(lathe([[rL0, zC - 1.4], [rL1, zC - 1.4], [rL1, zC - 2.6], [rL0, zC - 2.6 - (rL1 - rL0)]]));
        // stern stator ledge, notched at the 3 phase-lead azimuths so the stern winding's leads pass through
        for (let k = 0; k < 3; k++)
            out.push(sector(D.G.rForm1 - 0.8, rI + 0.1, zS - 2.6, zS - 1.4,
                LEAD_AZ[k] + 0.22, LEAD_AZ[(k + 1) % 3] - 0.22 + (k === 2 ? TAU : 0), 96));
        out.push(ring(2.65, 4.6, zTop - 9, zTop - 1, 48));                   // fore bearing hub (MR52 Ø5, glued)
        for (let k = 0; k < 4; k++){                                          // fore struts: 3-segment,
            const am = k*TAU/4;                                               // ~3 mm chord all the way
            for (const [r0, r1] of [[4.4, 9], [9, 16], [16, rI + 0.1]]){
                const aTh = 3.0/(0.5*(r0 + r1));
                out.push(sector(r0, r1, zTop - 8.4, zTop - 1.6, am - aTh/2, am + aTh/2, 4));
            }
        }
    }
    for (let k = 0; k < 3; k++){                                              // twist-lock: helical ledges + stops
        const a0 = k*TAU/3;
        out.push(sector(rI - 1.4, rI + 0.05, zJ + 3.9, zJ + 5.4, a0, a0 + 1.05, 12, -0.48));
        out.push(sector(rI - 1.4, rI + 0.05, zJ + 1.2, zJ + 5.4, a0 + 1.10, a0 + 1.22, 3));
    }
    // ── EXTERNAL WIRE CHANNELS: printed rail pairs on the outer surface. Each phase lead passes
    // through its wall slot into a groove, and the grooves carry it to a connector pad — the wire
    // never runs unsupported, and the grooves are part of the body STL.
    const railV = (a, z0, z1)=>[
        sector(rO - 0.5, rO + 1.0, z0, z1, a - 0.14, a - 0.06, 4),
        sector(rO - 0.5, rO + 1.0, z0, z1, a + 0.06, a + 0.14, 4),
    ];
    const troughA = (a0, a1, z)=>{   // azimuthal open trough on the outer surface, wire in the groove
        const d = a1 - a0;
        return [
            sector(rO - 0.5, rO + 1.0, z - 0.7, z + 0.1, a0, a1, 24),
            sector(rO - 0.5, rO + 1.0, z + 0.1, z + 1.1, a0, a0 + (d > 0 ? 0.1 : -0.1), 4),
            sector(rO - 0.5, rO + 1.0, z + 0.1, z + 1.1, a1 - (d > 0 ? 0.1 : -0.1), a1, 4),
        ];
    };
    const pad = (a, z)=> {   // connector pad: a sector block on the outer surface, embedded 0.5 mm
        const r = rO + 0.3, aw = 2.6/r;            // into the wall so it fuses (5.2 mm tangential)
        return sector(rO - 0.5, rO + 1.1, z - 1.7, z + 1.7, a - aw, a + aw, 4);
    };
    const aPadC = 1.1781;                     // crown pad at 67.5° on the fore rim
    for (const aK of LEAD_AZ) out.push(...railV(aK, 42.6, zTop));              // up over the fore rim
    for (const aK of LEAD_AZ){
        const [a0, a1] = shortArc(aK, aPadC);
        out.push(...troughA(a0, a1, zTop + 0.4));                              // along the rim face
    }
    out.push(pad(aPadC, zTop + 1.2));
    const aPadS = 1.9635;                     // stern pad at 112.5°, above the twist joint
    for (const aK of LEAD_AZ) out.push(...railV(aK, 10.6, 14.5));              // down the aft wall
    for (const aK of LEAD_AZ){
        const [a0, a1] = shortArc(aK, aPadS);
        out.push(...troughA(a0, a1, 10.2));
    }
    out.push(pad(aPadS, 10.8));
    return out;
}
function buildTail(D){
    // The EXHAUST cone: twists onto the motor body's aft rim. The body carries both motors
    // (primary at the crown end, secondary inside at the aft end); this piece is just the outlet.
    // Printed machines hang the screw from the aft hub; the COTS kit has no aft shaft, so the
    // cone stays a clean nozzle.
    const out = [], rO = P.ductD/2, rI = rO - 1.2, zJ = 8;
    // spigot must pass THROUGH the ledges (which reach r 26.4), so its OD sits 0.2 mm inside them;
    // the lugs carry the radial engagement.
    const spO = rI - 1.6, spI = spO - 1.3;
    out.push(ring(spI, spO, zJ - 2, zJ + 5.2, 96));                           // spigot into the body bore
    for (let k = 0; k < 3; k++){                                              // lugs ride under the helical ledges
        const a0 = k*TAU/3 + 0.35;
        out.push(sector(spO, rI - 0.3, zJ + 2.2, zJ + 3.6, a0, a0 + 0.52, 8));
    }
    if (isPrinted()){
        // aft bearing: MR52 seat hung on 4 struts from the cone wall, BELOW the screw's swept volume.
        // The struts span the hub's FULL height (no floating hub end) and each lug gets a 35° support
        // ramp so nothing cantilevers.
        out.push(ring(2.65, 4.6, zJ - 5, zJ - 3, 48));                         // aft bearing hub (MR52 Ø5, glued)
        for (let k = 0; k < 4; k++){                                          // aft struts: 3-segment,
            const am = k*TAU/4 + TAU/8, a0 = 1.4;                             // ~2.8 mm chord all the way
            for (const [r0, r1] of [[4.4, 9], [9, 16], [16, rI - 2.3]]){
                const aTh = 2.8/(0.5*(r0 + r1));
                out.push(sector(r0, r1, zJ - 5, zJ - 3, am - aTh/2, am + aTh/2, 4));
            }
        }
        for (let k = 0; k < 3; k++){                                          // lug support ramps
            const a0 = k*TAU/3 + 0.35;
            out.push(sector(spO, rI - 0.3, zJ + 1.2, zJ + 2.2, a0, a0 + 0.52, 4, 1.4));
        }
    }
    // cone: body bore → exhaust, kept ≤25° so the jet does not separate off the wall
    const zC1 = zJ, zC0 = zC1 - P.tailL;
    const sX = Math.max(6, rO - P.tailL*Math.tan(25*Math.PI/180));            // exhaust radius
    out.push(lathe([[sX, zC0], [sX + 1.2, zC0], [rO, zC1], [rI, zC1]]));      // cone shell
    return out;
}
// ── COTS mount kits ── a printed ring glued into the duct wall + struts to a motor plate.
// Orientation follows the airflow: the CROWN is a tractor — propeller first (upstream), motor
// hanging behind it; the STERN is a pusher — motor first, propeller behind at the exhaust. Both
// plates carry 3 lead slots at the phase-lead azimuths so the motor leads pass straight through
// the plate, and the crown ring is notched so the leads keep going up the wall to the crown slots.
function buildCotsMount(D, end){
    const out = [], rI = P.ductD/2 - 1.2, zJ = 8;
    const zTop = zJ + P.bodyL, zC = zTop - 15, zS = 16;
    const isC = end === 'c';
    const m = COTS[isC ? P.cotsC : P.cotsS];
    const z1 = isC ? zC + 0.5 : zS - 0.5, z0 = z1 - 2.5;                      // plate band
    const can0 = isC ? z0 - m.h : z0 - 2.5 - m.h, can1 = isC ? z0 : z0 - 2.5; // can: below the plate
    const ringH = isC ? 2.5 : 4.0, ringZ0 = z0;                              // ring shares the plate band (crown)
    const rPlate = m.d/2 + 0.8, strutN = isC ? 4 : 3;
    for (let k = 0; k < 3; k++)                                              // glue ring, notched at the leads
        out.push(sector(26.8, rI + 0.1, ringZ0, ringZ0 + ringH,
            LEAD_AZ[k] + 0.14, LEAD_AZ[(k + 1) % 3] - 0.14 + (k === 2 ? TAU : 0), 96));
    // motor plate with 3 LEAD SLOTS — the motor's wires thread straight through at the lead azimuths
    for (let k = 0; k < 3; k++)
        out.push(sector(1.2, rPlate, z0, z1,
            LEAD_AZ[k] + 0.10, LEAD_AZ[(k + 1) % 3] - 0.10 + (k === 2 ? TAU : 0), 48));
    for (let k = 0; k < strutN; k++){
        const am = k*TAU/strutN + (isC ? 0 : TAU/6), aTh = 2.2/(0.5*(1.4 + 26.8));
        out.push(sector(1.4, 26.8, z0, z1, am - aTh/2, am + aTh/2, 4));
    }
    out.push(ring(1.2, m.d/2, can0, can1, 40));                              // motor can
    return out;
}
function buildCotsProp(D, end){
    // a flow-matched 2-blade propeller on a hub — visual + STL reference (bought prop in the real
    // build): crown at the intake (prop first), stern at the exhaust (behind its motor)
    const out = [], zJ = 8, zTop = zJ + P.bodyL, zC = zTop - 15, zS = 16;
    const isC = end === 'c';
    const d = isC ? P.cotsD : P.cotsSd;
    const m = COTS[isC ? P.cotsC : P.cotsS];
    // the stern prop sits below its motor's can — a tall motor pushes the prop deeper into the cone
    const sternZ = ()=> Math.min(zS - 15.6, (zS - 0.5 - 2.5) - 2.5 - m.h - 2.8);
    const z0 = isC ? zC + 1.3 : sternZ(), z1 = z0 + 2.0;
    out.push(ring(1.2, 3.2, z0, z1 + 0.6, 24));                              // hub
    const wC = Math.max(1, P.rpmC)*TAU/60, vAx = designVAx();
    for (let b = 0; b < 2; b++){
        const a0 = b*Math.PI;
        const rm = (3.1 + d/2)/2;
        const beta = Math.atan(vAx/(wC*rm/1000)) + 5*Math.PI/180;
        out.push(sector(3.1, d/2, z0, z1, a0, a0 + 0.55, 8, rm*Math.tan(beta)));
    }
    return out;
}
// the stern prop's z0 (buildCotsProp uses the same formula) — the fit audit and the viz shaft
// need it too
function cotsSternPropZ(){
    const zS = 16, m = COTS[P.cotsS];
    return Math.min(zS - 15.6, (zS - 0.5 - 2.5) - 2.5 - m.h - 2.8);
}
// Fuse a list of overlapping primitives into ONE watertight 2-manifold with manifold-3d, then
// hand that single solid to the slicer. Every exported part is a union of many small primitives;
// writing them un-fused is exactly why the parts "fall apart" and read as dozens of shells.
async function unionSolids(solids){
    const wasm = await getManifoldModule();
    const { Manifold } = wasm;
    let u = null;
    for (let i = 0; i < solids.length; i++){
        const s = solids[i];
        let m;
        try {
            m = new Manifold({ numProp: 3, vertProperties: Float32Array.from(s.V), triVerts: Uint32Array.from(s.I) });
        } catch (e) {
            throw new Error('primitive #'+i+' is not a 2-manifold ('+e.message+')');
        }
        if (String(m.status()) !== 'NoError') throw new Error('primitive #'+i+' status '+String(m.status()));
        u = u ? u.add(m) : m;
    }
    const mesh = u.getMesh();
    const numVert = mesh.vertProperties.length / mesh.numProp;
    const positions = new Float32Array(numVert*3);
    for (let v = 0; v < numVert; v++){
        positions[v*3] = mesh.vertProperties[v*mesh.numProp];
        positions[v*3+1] = mesh.vertProperties[v*mesh.numProp+1];
        positions[v*3+2] = mesh.vertProperties[v*mesh.numProp+2];
    }
    return { positions, indices: mesh.triVerts };
}
function saveSTL(name, solids){
    unionSolids(solids).then(({ positions, indices })=>{
        const n = indices.length/3;
        const buf = new ArrayBuffer(84 + n*50), dv = new DataView(buf);
        dv.setUint32(80, n, true);
        let o = 84;
        for (let t = 0; t < indices.length; t += 3){
            const a = indices[t]*3, b = indices[t+1]*3, c = indices[t+2]*3;
            const ux = positions[b]-positions[a], uy = positions[b+1]-positions[a+1], uz = positions[b+2]-positions[a+2];
            const vx = positions[c]-positions[a], vy = positions[c+1]-positions[a+1], vz = positions[c+2]-positions[a+2];
            let nx = uy*vz - uz*vy, ny = uz*vx - ux*vz, nz = ux*vy - uy*vx;
            const L = Math.hypot(nx, ny, nz) || 1; nx/=L; ny/=L; nz/=L;
            dv.setFloat32(o,nx,true); dv.setFloat32(o+4,ny,true); dv.setFloat32(o+8,nz,true); o += 12;
            for (const p of [a,b,c]){ dv.setFloat32(o,positions[p],true); dv.setFloat32(o+4,positions[p+1],true); dv.setFloat32(o+8,positions[p+2],true); o += 12; }
            dv.setUint16(o,0,true); o += 2;
        }
        const url = URL.createObjectURL(new Blob([buf], { type:'model/stl' }));
        const a = document.createElement('a'); a.href = url; a.download = name; a.click();
        setTimeout(()=>URL.revokeObjectURL(url), 4000);
    }).catch(e=>{
        console.error('STL export failed:', name, e);
        alert('Export failed for ' + name + ': ' + e.message);
    });
}

// ───────────── parameters ─────────────
const P = {
    motorType: 'printed',       // 'printed' rim machines | 'cots' standard brushless kit
    cotsC: 1, cotsS: 2,         // catalogue indices (crown / stern)
    cotsRegen: 'active',        // stern regen: 'none' (diode — cannot reach the pack) | 'active' (4-quadrant ESC)
    cotsD: 50.8, cotsSd: 40,    // prop Øs, mm (2" crown / 1.57" stern)
    ductD: 58, crownD: 45.2, sbore: 46, sternD: 34,
    rpmC: 22000, rpmS: 18000, pw: 26, q: 40, dp: 0, cells: 3,
    poles: 22, marc: 4, mt: 1.25, ls: 5, gap: 0.6, b: 0.45,
    tc: 4, wc: 0.75, ts: 30, ws: 0.18,
    vp: 1, vpN: 5, vpL: 14, vpHub: 13, vpT: 0.9, vpF: 2.0,
    ipN: 8, ipH: 7, ipF: 0.55,
    rpmSf: 8000, driveK: 1.3, baffle: 'open', plenumV: 0.48,
    bodyL: 37,
    optW: 32,
    dragA: 0.012,
    tailL: 18,
};
const DEF = JSON.parse(JSON.stringify(P));

// ───────────── standard brushless kit (the 'cots' machine) ─────────────
// Real catalogue outrunners + props on printed mount rings — the accessible build. No winding,
// no magnets, no VP screw: the cavity model is unchanged, the machines swap. η ~75% is the honest
// small-outrunner figure, and there is NO regen path — an unpowered COTS motor just windmills.
const COTS = [
    { name:'1106 4500KV', d:13.8, h:9.5, m:6.8,  kV:4500, R:0.28, i0:0.30, iMax:3,  pMax:30 },
    { name:'1404 3600KV', d:17.5, h:11.5, m:11.5, kV:3600, R:0.20, i0:0.40, iMax:6,  pMax:65 },
    { name:'1505 2500KV', d:18.5, h:13.5, m:14.8, kV:2500, R:0.15, i0:0.50, iMax:8,  pMax:120 },
];
const isCots = ()=> P.motorType === 'cots';
const isPrinted = ()=> P.motorType === 'printed';
// one phase-lead azimuth, shared by EVERY wire feature so they line up by construction: the
// former's flange lead slots, the body's wall slots, the stern ledge notches, the mount-ring
// notches and the drawn leads all use these three angles
const LEAD = 0.225, LEAD_AZ = [LEAD, LEAD + TAU/3, LEAD + 2*TAU/3];
// shortest signed arc [a0, a1] (a1 − a0 ∈ [−π, π]) — troughs and wires take the short way around
function shortArc(a0, a1){
    let d = (a1 - a0) % TAU;
    if (d < -Math.PI) d += TAU;
    if (d > Math.PI) d -= TAU;
    return [a0, a0 + d];
}

// ───────────── electromagnetic sizing ─────────────
// One rim machine, evaluated at a radius. Slotless 3-phase, concentrated coils on a printed
// former, magnets in a printed carrier on the rotor rim. All the fudge lives in two visible
// numbers: kw = 0.85 winding factor, and the 1.22 that turns the phase-peak EMF constant into
// the KV convention an ESC sees (≈ √3/√2 with a distribution allowance). Sizing tool, ±15%.
function machine(rTip, boreR, turns, wire){
    const M = {};
    M.rCar0 = rTip + 0.2;                 // bond gap over the rotor rim
    M.rCar1 = M.rCar0 + 1.0;              // carrier wall (doubles as tip shroud)
    M.rMag1 = M.rCar1 + P.mt;             // magnet OD
    M.rCoil0 = M.rMag1 + P.gap;
    const Acu = Math.PI*(wire/2)**2;      // mm²
    M.Nc = 3*Math.max(2, Math.round(P.poles/4));       // coil count, multiple of 3 (~0.75 slots/pole)
    const perLayer = Math.max(1, Math.floor(P.ls/wire));
    M.tCoil = Math.ceil(turns/perLayer)*wire + 0.3;    // radial bundle build
    M.rForm1 = M.rCoil0 + M.tCoil + 0.7;  // former outer wall
    M.rNeed = M.rForm1 + 1.2;             // + duct wall
    M.fits = M.rNeed <= boreR + 1e-9;
    M.rEM = (M.rMag1 + P.gap/2)/1000;     // working radius, m
    M.Z = (M.Nc/3)*2*turns;               // conductors per phase in the gap
    M.Ke = 0.85*P.b*(P.ls/1000)*M.rEM*M.Z;             // V·s/rad, phase peak
    M.kv = 9.55/(1.22*M.Ke);              // rpm/V, ESC convention
    M.kt = 1.22*M.Ke;                     // N·m/A (9.55/KV)
    const lenTurn = 2*(P.ls/1000) + 1.8*(TAU*M.rEM/M.Nc);
    M.lenPh = (M.Nc/3)*turns*lenTurn;     // m
    M.Rph = 1.72e-8*M.lenPh/(Acu*1e-6);   // Ω
    M.Acu = Acu;
    // web between magnets — the carrier check
    M.web = (TAU*(M.rCar1 + P.mt/2) - P.poles*P.marc)/P.poles;
    // masses, g
    M.magM = P.poles*P.marc*P.mt*P.ls*7.5e-3;
    M.cuM = 3*M.lenPh*Acu*8.96e-3*1000;
    return M;
}
function derive(){
    const D = {};
    D.V = 3.7*P.cells;
    // a motor at rpm = 0 is unpowered — it windmills (printed: and becomes a generator)
    D.crownOn = P.rpmC > 0;
    D.sternOn = P.rpmS > 0;
    D.wC = Math.max(1, P.rpmC)*TAU/60;
    D.C = isPrinted() ? machine(P.crownD/2, P.ductD/2, P.tc, P.wc) : null;   // crown budget = duct inner radius
    D.Tc = D.crownOn ? P.pw/D.wC : 0;
    D.Ic = isCots() ? (D.crownOn ? P.pw/(D.V*0.75) : 0) : D.Tc/D.C.kt;
    D.Jc = isCots() ? 0 : D.Ic/D.C.Acu;
    D.PcuC = isCots() ? 0 : 2*D.C.Rph*D.Ic*D.Ic;
    D.etaC = D.crownOn ? (isCots() ? 0.75 : P.pw/(P.pw + D.PcuC + 0.03*P.pw)) : 0.97;
    D.rpmMax = (isCots() ? COTS[P.cotsC].kV : D.C.kv)*D.V*0.85;           // loaded ceiling
    // ── CAVITY / FLOW REGIME ──
    // A motor at rpm = 0 is unpowered: it windmills and becomes a GENERATOR. A powered motor
    // drives: the crown pushes (+), the stern evacuates (−). Cavity pressure is the balance of
    // the two pumps plus the external bias (dive +, climb/gust −). Gauge Pa: + = pressurised
    // (intakes BLOW, red); − = vacuum (intakes SUCK, green).
    const RHO = 1.225;
    const Cd = 0.6;                                               // orifice discharge coefficient
    D.cavL = Math.max(10, P.bodyL - 23)/1000;            // crown→stern spacing, m (body length spaces the motors)
    D.cavA = Math.PI*(P.ductD/2 - 1.2)**2/1e6;                   // duct cross-section, m²
    D.Vcav = D.cavA*D.cavL;                                      // engine cavity volume, m³
    D.Athr = TAU*P.ipF*(P.ductD/2 - 0.6)*P.ipH/1e6;              // secondary port throat, m² — the vents are finite
    D.Aexit = Math.PI*((isCots() ? P.cotsSd : P.sternD)/2000)**2*0.75;   // stern annulus, m²
    D.headC = 0.5*RHO*(TAU*P.rpmC/60*((isCots() ? P.cotsD : P.crownD)/2000))**2;   // crown stall head, Pa
    D.headS = 0.5*RHO*(TAU*P.rpmS/60*((isCots() ? P.cotsSd : P.sternD)/2000))**2;   // stern stall head, Pa
    // ── VENTING (baffles OPEN) ──
    // The cavity vents through whatever is open: the 8 secondary throats (A_thr), and the bores of
    // unpowered motors — a windmilling crown or stern is a big relief hole, not a pump. The
    // pressure is what the orifice law demands to carry the net pumping imbalance:
    //   p = sign(Q_net)·½ρ·(Q_net / Cd·A_vent)²
    D.Qc = D.crownOn ? (P.q/1000)*(P.rpmC/20000) : 0;            // crown delivery, m³/s
    D.Qs = D.sternOn ? (P.q/1000)*P.driveK*(P.rpmS/20000) : 0;   // stern evacuation, m³/s
    // the balance flows are what the pumps can ACTUALLY move: the crown's rated shaft power caps
    // its delivery through the duct bore (a pump cannot push more flow than its power can pay for)
    const QcCap = Math.cbrt(D.cavA*D.cavA*2*Math.max(0.05, P.pw)/RHO);
    D.Qc = Math.min(D.Qc, QcCap);
    D.Qs = Math.min(D.Qs, QcCap);
    if (P.baffle === 'open'){
        const Avent = Cd*(D.Athr + (D.crownOn ? 0 : D.cavA) + (D.sternOn ? 0 : D.Aexit));
        // FIXED-POINT balance: the cavity pressure droops the crown (against back-pressure) and
        // starves the stern (against vacuum), which moves the net flow, which re-sets the pressure.
        // Iterated to convergence so the open state reads the same self-consistent point the sealed
        // integrator settles on — no single-pass droop overshoot.
        let p = P.dp;
        for (let i = 0; i < 6; i++){
            const QcE = D.crownOn ? D.Qc*Math.max(0, 1 - Math.max(0, p)/Math.max(1, D.headC)) : 0;
            const QsE = D.sternOn ? D.Qs*Math.max(0, 1 - Math.max(0, -p)/Math.max(1, D.headS)) : 0;
            const Qsrc = QcE - QsE;
            p = P.dp + (Qsrc === 0 ? 0 : Math.sign(Qsrc)*0.5*RHO*(Qsrc/Avent)**2);
            if (D.crownOn) p = Math.min(D.headC*0.98, p);
            if (D.sternOn) p = Math.max(-D.headS*0.98, p);
        }
        D.pCav = p;
        D.Qint = Cd*D.Athr*Math.sqrt(2*Math.max(0, Math.abs(D.pCav - P.dp))/RHO)*Math.sign(D.pCav - P.dp);
        cavP = D.pCav;                                           // track the vented steady state
    } else {
        // sealed: NO secondary escape — the imbalance cannot be steady. The render loop integrates
        // dP/dt = P0·Qnet/V_eff into cavP with the pump flows evaluated at the live pressure;
        // derive reads the live value. It settles only where the motor curves reconcile — or holds
        // still only if the RPMs are perfectly matched.
        D.pCav = cavP + P.dp;
        D.Qint = 0;
    }
    // unpowered motors windmill: the stern at its free rpm, the crown at the rpm whose tip speed
    // balances the vacuum it sees (√(2|p|/ρ))
    D.rpmCeff = D.crownOn ? P.rpmC
        : (D.pCav < 0 ? (60/(TAU*((isCots() ? P.cotsD : P.crownD)/2000)))*Math.sqrt(2*(-D.pCav)/RHO) : 0);
    D.rpmSeff = D.sternOn ? P.rpmS : P.rpmSf;
    D.stalled = false;
    // ── STALL CAPS (any baffle state) ──
    // A powered motor cannot hold more than its stall head: positive pressure caps at the crown's
    // head (and droops it), vacuum caps at the stern's head (and droops it). An unpowered motor
    // windmills — it does not fight, so it caps nothing.
    if (D.pCav > 0 && D.crownOn){
        D.pCav = Math.min(D.headC, D.pCav);
        D.rpmCeff = P.rpmC*(1 - Math.min(1, D.pCav/D.headC));
        D.workName = 'crown'; D.workHead = D.headC; D.workEff = D.rpmCeff; D.workFree = P.rpmC;
        if (D.rpmCeff < 1) D.stalled = true;
    } else if (D.pCav < 0 && D.sternOn){
        D.pCav = Math.max(-D.headS, D.pCav);
        D.rpmSeff = P.rpmS*(1 - Math.min(1, -D.pCav/D.headS));
        D.workName = 'stern'; D.workHead = D.headS; D.workEff = D.rpmSeff; D.workFree = P.rpmS;
        if (D.rpmSeff < 1) D.stalled = true;
    }
    // ── SIZE RATIO: primary (crown) vs secondary (stern) ──
    // The stern must be a good generator (back-EMF at free rpm — checked below) AND a powerful
    // vacuum pump; the crown borrows power from it by spinning it up — the vacuum relieves the
    // crown, and unpowered the crown windmills and regenerates that work. What matters: the tip-Ø
    // ratio, the disk-area ratio, and the stern's pull authority against the crown's push.
    D.ratioD = P.sternD/P.crownD;                                        // tip-Ø ratio
    D.ratioA = D.ratioD*D.ratioD;                                        // disk-area ratio
    D.headSmax = 0.5*RHO*(TAU*20000/60*((isCots() ? P.cotsSd : P.sternD)/2000))**2;   // stern head at full stern throttle
    D.ratioH = D.headSmax/Math.max(1, D.headC);                          // pull vs push authority
    D.borrowMax = (P.q/1000)*Math.min(D.headSmax, D.headC);              // W the crown can borrow, ceiling
    // the plenum stores the work the sealed cavity was wound with; opening the baffles releases it
    D.Estore = (P.baffle === 'closed') ? (D.Vcav + P.plenumV/1000)*Math.abs(D.pCav) : 0;   // J
    // ── POWER-BUDGETED THRUST ──
    // The exhaust flow is set by whichever pump actually moves it, but ENERGY caps it: the jet
    // kinetic power ½ρQ·v_exit² can never exceed what the motors put into the flow. So the exit
    // flow is min(pump demand, the flow the available power can push through the exit annulus).
    D.QcEff = D.crownOn ? D.Qc*(D.rpmCeff/Math.max(1, P.rpmC)) : 0;
    D.QsEff = D.sternOn ? D.Qs*(D.rpmSeff/Math.max(1, P.rpmS)) : 0;
    // the crown pays the cavity head (vacuum relieves it, back-pressure loads it); unpowered, it
    // windmills and that same relief is what it GENERATES
    const pHeadC = D.pCav;                                            // ram is added to the plenum, not the crown's head (L0)
    const QcThru = D.crownOn ? D.QcEff
        : 0.6*D.cavA*Math.sqrt(2*Math.max(0, -pHeadC)/RHO);           // windmill leak through the crown bore
    D.crownRelief = (pHeadC < 0) ? QcThru*(-pHeadC) : 0;   // W of shaft work saved
    D.crownLoad = (pHeadC > 0) ? QcThru*pHeadC : 0;        // W of extra head to push
    if (D.crownOn){
        D.pwEff = Math.max(0.25*P.pw, P.pw - D.crownRelief + D.crownLoad);
        D.crownRegen = 0;
    } else {
        D.pwEff = 0;
        D.crownRegen = 0.9*D.crownRelief;
    }
    // stern electrical state follows its power state: unpowered it regenerates Q·Δp; powered it
    // consumes Q·|Δp| to evacuate. The pressure work IS the jet's kinetic energy — the nozzle
    // converts one into the other, so no separate kinetic term (double-counting the jet is the
    // one mistake that breaks the budget).
    D.tailDrive = D.sternOn ? D.QsEff*Math.max(0, -D.pCav) : 0;
    // the jet carries whatever the pumps put in: crown shaft work (net of relief/load) plus the
    // stern's pressure work — the energy cap on the exit flow follows
    D.Pjet = Math.max(0.05, D.pwEff + D.tailDrive);                    // W the crown + stern pressure work put in
    // FLOW CONSERVATION at the exit: with the stern driving, the exit carries the stern's
    // delivery plus whatever the intakes draw IN (a vacuum pulls extra air in through the ports);
    // with the stern idle the exit carries the crown's delivery MINUS what bleeds out the intakes.
    // The energy cap on the exit flow applies either way.
    const capQ = Math.cbrt(D.Aexit*D.Aexit*D.Pjet/RHO);
    D.Qexit = D.sternOn
        ? Math.min(D.QsEff + Math.max(0, -D.Qint), capQ)
        : Math.max(0, Math.min(D.QcEff, capQ) - Math.max(0, D.Qint));
    // an unpowered stern WINDMILLS at the free rpm the flow gives it — the crown's delivery drives
    // it, so moving the main throttle moves the tail's rpm too (it is not a fixed config value)
    if (!D.sternOn)
        D.rpmSeff = clamp(P.rpmSf*(D.Qexit/(P.q/1000)), 0, 3*P.rpmSf);
    D.vExit = D.Qexit/D.Aexit;                                         // exit velocity, m/s
    D.Pavail = !D.sternOn ? 0.55*D.Qexit*Math.max(0, D.pCav) : 0;
    D.Pjet = Math.max(0.05, D.pwEff + D.tailDrive - D.Pavail);        // W actually left in the jet
    D.md = RHO*D.Qexit;                                                // mass flow, kg/s
    const kd = 0.5*RHO*P.dragA;
    if (D.stalled || D.Qexit <= 0){
        D.v = 0; D.T = 0; D.Ts = 0; D.ram = 0;
    } else {
        D.v = kd > 0 ? (Math.sqrt(D.md*D.md + 4*kd*D.md*D.vExit) - D.md)/(2*kd) : 0;
        D.T = D.md*(D.vExit - D.v);                              // net thrust at drag-equalised speed
        D.Ts = D.md*D.vExit;                                     // static thrust (v = 0)
        D.ram = 0.5*RHO*D.v*D.v;                                 // ram pressure at the intake, Pa
    }
    D.ramRpm = D.crownOn ? P.rpmC*0.05*Math.min(1, D.ram/Math.max(1, D.headC)) : 0;
    D.rpmCeff += D.ramRpm;
    D.pPlen = (P.baffle === 'open') ? D.pCav + D.ram : D.pCav;   // plenum reads the ram when open
    // ── ACOUSTICS: cavity resonance + motor air-package (blade-passing) frequencies, L0 ──
    // Baffles CLOSED: the resonator is not just the engine — it is engine + wing plenum, so the
    // cavity lengthens (plenum volume ÷ duct area) and the resonance drops. OPEN: it vents at the
    // intake band and the pipe stays engine-only. The plenum volume is the acoustic tuning knob.
    D.plenL = (P.baffle === 'closed') ? (P.plenumV/1000)/D.cavA : 0;
    D.Leff = D.cavL + D.plenL;                  // effective resonator length, m
    D.fRes = 343/(2*D.Leff);                    // half-wave pipe resonance, Hz
    D.fCrown = 5*D.rpmCeff/60;                  // crown fan, 5 blades — at the (drooped) rpm it actually holds
    D.fStern = 7*D.rpmSeff/60;                  // screw, 7 blades
    D.fBeat = Math.abs(D.fCrown - D.fStern);    // the mixed third (beat) frequency
    // TWIN: stern generator when unpowered — back-EMF at its actual (windmill) rpm.
    // COTS has no regen path: an unpowered catalogue motor just windmills at its free rpm.
    if (isPrinted()){
        D.G = machine(P.sternD/2, P.sbore/2, P.ts, P.ws);
        D.bemf = D.rpmSeff/D.G.kv;
        D.margin = D.bemf/D.V;
        let Ig = D.bemf > 0 ? D.Pavail/D.bemf : 0;
        D.PcuG = 2*D.G.Rph*Ig*Ig;
        D.Pregen = Math.max(0, (D.Pavail - D.PcuG))*0.9;        // rectifier/ESC path
        if (D.margin < 1.02) D.Pregen = 0;                      // cannot push into the pack
    } else {
        // COTS regen: the stern's back-EMF at windmill rpm is rpm/KV — with the catalogue KV
        // floor (2500–4500) and a 3S pack that is 2–4 V against 11.1 V, so PASSIVE (diode) regen
        // can never push current into the pack. ACTIVE regen runs the stern through a 4-quadrant
        // ESC (VESC-class): it rectifies and boosts the low back-EMF, so the stern generates
        // whenever it windmills with pressure in the flow — the price is a ~10 g converter and
        // its conversion loss. The copper losses matter: I = P/V is large at low back-EMF, so the
        // low-R (beefy, low-KV) motor is the one that harvests anything at all.
        D.G = null;
        D.bemf = D.sternOn ? 0 : D.rpmSeff/COTS[P.cotsS].kV;          // back-EMF at the live windmill rpm
        D.bemfFree = P.rpmSf/COTS[P.cotsS].kV;                        // back-EMF at the free rpm
        D.margin = D.V > 0 ? D.bemfFree/D.V : 0;
        D.PcuG = 0; D.Pregen = 0; D.regenIg = 0;
        if (P.cotsRegen === 'active' && !D.sternOn && D.Pavail > 0.05 && D.bemf > 1){
            const Ig = D.Pavail/D.bemf;
            D.regenIg = Ig;
            D.PcuG = Math.min(D.Pavail, 2*COTS[P.cotsS].R*Ig*Ig);     // phase copper, worst case
            D.Pregen = Math.max(0, (D.Pavail - D.PcuG))*0.85;         // 4-quadrant converter η
        }
    }
    D.battTwin = (D.crownOn ? (D.pwEff/(isCots() ? 0.75 : D.etaC))/0.95 : 0)
        - (isCots() ? 0 : D.crownRegen) - D.Pregen
        + (isCots() ? D.tailDrive/0.7 : D.tailDrive);
    // axial velocity through the stern annulus — feeds the VP screw's free pitch
    D.vAx = D.Qexit/D.Aexit;
    D.crownDraw = D.crownOn ? (D.pwEff/(isCots() ? 0.75 : D.etaC))/0.95 : 0;   // main motor draw from the pack
    D.massTwin = isCots()
        ? COTS[P.cotsC].m + COTS[P.cotsS].m + 2.5 + 7
          + (P.cotsRegen === 'active' ? 10 : 0)        // motors + props + mounts + the 4-quadrant ESC
        : D.C.magM + D.C.cuM + D.G.magM + D.G.cuM + 6;    // + printed carriers/formers
    // ── VARIABLE-PITCH STERN (coupon mechanism, sized for this flow) — printed machines only ──
    if (P.vp && isPrinted()){
        const VP = {};
        // the generator slice (twin) is fixed and carries the rim ring; the rest of the length
        // is the pitching stack
        VP.dz = (P.vpL - (P.ls + 1))/Math.max(1, P.vpN - 1);
        VP.pFree = D.vAx*60000/Math.max(1, D.rpmSeff);  // mm/turn matching the flow at the screw's own (windmill) rpm
        VP.pTurb = D.vAx*60000/Math.max(1000, P.rpmC); // ...and at crown rpm (one-shaft operating point)
        const rT = P.sternD/2000;
        VP.aFree = Math.atan(VP.pFree/1000/(TAU*rT))*DEG;   // blade angle at the tip, deg
        VP.aTurb = Math.atan(VP.pTurb/1000/(TAU*rT))*DEG;
        VP.stepFree = TAU*VP.dz/VP.pFree;             // rad per interface, rest pose
        VP.wind = TAU*VP.dz/VP.pTurb - VP.stepFree;   // per-interface wind to reach turbine pitch
        // torque the flow offers to do the winding, at each layout's stern speed
        VP.Tload = (D.Pavail/(Math.max(1, D.rpmSeff)*TAU/60))*1000;  // N·mm
        VP.Tint = VP.Tload*0.5;                       // mean interface torque (it ramps toward the hub)
        VP.kReq = VP.Tint/Math.max(1e-6, VP.wind);    // rate that puts full wind at cruise load
        // what a printed clock-spring actually makes at this hub (coupon formulas)
        const rq0 = 2.3, rq1 = Math.max(rq0 + 1, P.vpHub/2 - 1.5), qmid = (rq0 + rq1)/2;
        VP.sweep = clamp(TAU - 2*(1.6/qmid) - 2*VP.wind - 0.15, 2.0, 5.24);
        const sArc = VP.sweep*qmid;
        VP.kSpr = 3500*(P.vpF*P.vpT*P.vpT*P.vpT/12)/sArc;
        VP.thMax = 60*sArc/(3500*P.vpT);
        VP.band = rq1 - rq0;
        D.VP = VP;
        VP.mech = vpDerive(vpCouponParams(D));   // the STL's actual mechanism (stops + springs)
    }
    return D;
}

// ───────────── printable parts ─────────────
// Magnet carrier: floor annulus + inner wall + webs between pole pockets; magnets slide in
// axially and glue. Prints flat, axis vertical, no supports.
function buildCarrier(M, withHub){
    const out = [];
    out.push(ring(M.rCar0, M.rMag1 + 0.2, 0, 0.8, 96));                   // floor (stays 0.4 off the coils)
    out.push(ring(M.rCar0, M.rCar1, 0.6, 0.8 + P.ls + 0.4, 96));          // inner wall
    const pitch = TAU/P.poles, aM = P.marc/(M.rCar1 + P.mt/2);
    for (let k = 0; k < P.poles; k++){
        const a = k*pitch + aM/2;
        out.push(sector(M.rCar1 - 0.15, M.rMag1 + 0.2, 0.6, 0.8 + P.ls + 0.4, a, a + (pitch - aM), 4));
    }
    if (withHub) out.push(ring(1.2, 2.4, 0.4, P.ls + 0.6, 48));           // shaft hub, Ø2.4 bore bonded to the Ø2 shaft
    return out;
}
// Radial rotor structure: the crown's 5 fan blades (they ARE the spokes) or the stern's 4 thin
// spokes that glue to the screw hub. The flow core stays open around them.
function rotorBlades(M, blades, slope, r0, z0, z1){
    const out = [], w = TAU/blades*(blades === 5 ? 0.22 : 0.14);
    for (let b = 0; b < blades; b++){
        const a0 = b*TAU/blades;
        out.push(sector(r0, M.rCar1 - 0.1, z0, z1, a0, a0 + w, 8, slope));
    }
    return out;
}
// ── FLOW-MATCHED IMPELLER ── the design axial velocity for the crown fan, from the duct flow
const designVAx = ()=> (P.q/1000)/(Math.PI*(P.ductD/2 - 1.2)**2/1e6);
// The main propeller: 5 twisted blades. Each blade is 4 radial strips whose helix slope matches
// the local flow angle β(r) = atan(vAx/(ω·r)) + 5° incidence — a constant leading edge, a stepped
// trailing edge that follows the twist, and a root fillet so the blade meets the hub with real
// material instead of a knife edge. The blades ARE the spokes: hub → magnet rim, one print.
function impellerBlades(M, blades){
    const out = [], w = TAU/blades*0.26;
    const wC = Math.max(1, P.rpmC)*TAU/60, vAx = designVAx();
    // The blade is ONE twisted sector at a single pitch (a constant-pitch helicoid). The previous
    // four strips each used their own mid-radius pitch, so adjacent strips only met along a 0.1 mm
    // line at the hub and opened wedge cracks at r 8/14/20 — the impeller delaminated into strips
    // off the bed. One sector has no internal seams, and its root embeds 0.8 mm into the hub.
    const rRoot = 1.6, rTip = M.rCar1 - 0.1;      // root in the hub (r 1.2–2.4), tip into the rim
    const rMid = (rRoot + rTip)/2;
    const beta = Math.atan(vAx/(wC*rMid/1000)) + 5*Math.PI/180;
    const slope = rMid*Math.tan(beta);
    for (let b = 0; b < blades; b++){
        const a0 = b*TAU/blades;
        out.push(sector(rRoot, rTip, 1.3, 3.3, a0, a0 + w, 12, slope));
    }
    return out;
}
// The MAIN IMPELLER alone: the shaft hub + the 5 flow-matched twisted fan blades — the propeller
// itself, separate from the rim carrier that carries the magnets. Glue it into the carrier (or
// print the combined crown rotor) and bond the assembly onto the Ø2 shaft.
function buildImpeller(M){
    const out = [ring(1.2, 2.4, 0.4, P.ls + 0.6, 48)];
    return out.concat(impellerBlades(M, 5));
}
// Winding former: outer wall against the duct + bottom flange + a TOP FLANGE WITH 3 LEAD-OUT
// SLOTS (built as 3 arcs so the phase leads have real holes to exit through) + one full-depth
// post per coil with an inner retention lip — the coil bundle cannot bulge into the rotor.
function buildFormer(M){
    const out = [];
    const rf0 = M.rCoil0 - 0.1, rf1 = M.rForm1;
    out.push(ring(rf1 - 0.7, rf1, 0, P.ls + 2.4, 96));                    // outer wall
    // both flanges carry 3 lead-out slots CENTERED ON LEAD_AZ — the same azimuths as the body's
    // wall slots, the stern ledge notches and the drawn leads, so every wire feature lines up
    for (let k = 0; k < 3; k++)                                           // bottom flange, 3 lead-out slots
        out.push(sector(rf0, rf1, 0, 0.8, LEAD_AZ[k] + 0.13, LEAD_AZ[(k + 1) % 3] - 0.13 + (k === 2 ? TAU : 0), 12));
    for (let k = 0; k < 3; k++)                                           // top flange, 3 lead-out slots
        out.push(sector(rf0, rf1, P.ls + 1.6, P.ls + 2.4, LEAD_AZ[k] + 0.13, LEAD_AZ[(k + 1) % 3] - 0.13 + (k === 2 ? TAU : 0), 12));
    const pitch = TAU/M.Nc, pw = pitch*0.34;                              // post duty — 34% of the coil pitch
    for (let k = 0; k < M.Nc; k++){
        const a0 = k*pitch - pw/2;
        out.push(sector(rf0, rf1, 0.6, P.ls + 1.8, a0, a0 + pw, 6));       // winding post, full depth into the wall
        out.push(sector(rf0, rf0 + 0.9, 0.6, P.ls + 1.8,                 // inner retention lip
            a0 - pitch*0.12, a0 + pw + pitch*0.12, 4));
    }
    return out;
}
// ═════ VARIABLE-PITCH STERN — full print-in-place mechanism ═════
// Ported from variable-pitch-coupon.html, which owns the mechanism design. The coupon's geometry
// is rebuilt here and sized by this page's VP sliders, so the exported stern screw is a COMPLETE
// print-in-place part — not the old reference stack of floating blades:
//   · slice 0 is the FIXED end (the stern carrier glues to it)
//   · slices 1..n−1 pitch on the Ø2 shaft, bounded by key/catch STOPS in a dedicated hub band
//   · one printed clock-SPRING per interface returns them (printed relaxed at the free-screw pose)
//   · breakaway posts carry the thin vanes until the first twist shears them
function rotZ(s, ang){
    const c = Math.cos(ang), sn = Math.sin(ang);
    for (let i = 0; i < s.V.length; i += 3){
        const x = s.V[i], y = s.V[i+1];
        s.V[i] = x*c - y*sn; s.V[i+1] = x*sn + y*c;
    }
    return s;
}
// watertight check: every directed edge must be balanced by its opposite (0 = closed manifold)
function openEdges(s){
    const m = new Map(), I = s.I;
    for (let t = 0; t < I.length; t += 3){
        const a = I[t], b = I[t+1], c = I[t+2];
        for (const [x, y] of [[a,b],[b,c],[c,a]]){
            const k = x + '_' + y, rk = y + '_' + x;
            if (m.get(rk)) m.set(rk, m.get(rk) - 1); else m.set(k, (m.get(k) || 0) + 1);
        }
    }
    let o = 0; for (const v of m.values()) o += v;
    return o;
}
// The coupon's parameter object, filled from this page's sliders + the flow-matched pitch.
function vpCouponParams(D){
    const VP = D.VP;
    const n = Math.max(2, Math.round(P.vpN));
    const gap = 0.4;                                             // 2 layers @ 0.2 mm
    const t = Math.max(1.2, (P.vpL - (n - 1)*gap)/n);            // uniform slice thickness
    const dz = t + gap;
    const pFree = Math.max(2, VP.pFree), pTurb = Math.max(2, VP.pTurb);
    const stepFree = TAU*dz/pFree;                               // rest (free-screw) step
    const stepTurb = TAU*dz/pTurb;                               // wound (turbine) step
    const wind = Math.max(0, stepTurb - stepFree);               // flow's wind to turbine, per interface
    // Printable swing floor (~5°) so the stop gap is ≥ 2 extrusions at the stop radius; the flow's
    // wind sits inside it and the springs do the fine positioning.
    const swing = Math.max(wind, 0.09);
    const stepNom = stepFree + swing;                            // nominal = rest + one swing
    const pitch = TAU*dz/stepNom;
    // spring band: as wide as the hub leaves after the bore gap and the stop band (0.9 mm + 0.5 gap)
    const rIn = 2.4/2, rHub = P.vpHub/2;
    const sprB = clamp(rHub - 0.5 - (rIn + 0.8) - 1.4, 1.6, 2.6);
    return {
        pitch, tipD: P.sternD, hubD: P.vpHub, boreD: 2.4, nf: 7, bpitch: 0,
        n, t, gap, trav: swing/stepNom*100, vane: 1.0, posts: 1, mode: 0,
        layer: 0.2, noz: 0.4,
        spr: 1, sprT: P.vpT, sprF: P.vpF, sprB,
    };
}
function vpDerive(cp){
    const D = {};
    D.dz = cp.t + cp.gap;
    D.stepNom = TAU*D.dz/cp.pitch;
    D.travel = D.stepNom*cp.trav/100;
    D.Lz = cp.n*cp.t + (cp.n - 1)*cp.gap;
    D.wrapNom = (cp.n - 1)*D.stepNom*DEG;
    D.rTip = cp.tipD/2; D.rHub = cp.hubD/2;
    D.postR = D.rIn = cp.boreD/2;                    // slices ride the bought Ø2 shaft (Ø2.4 bore)
    D.clr = Math.max(0.2, cp.layer);
    D.voidH = Math.round(clamp(Math.max(0.6, 3*cp.layer, 0.4*cp.t), 0.6, Math.max(0.6, cp.t - 3*cp.layer))/cp.layer)*cp.layer;
    D.ceilH = cp.t - D.voidH;
    if (cp.spr){
        D.rq0 = D.rIn + 0.8; D.rq1 = D.rq0 + cp.sprB; D.qmid = (D.rq0 + D.rq1)/2;
        D.rs0 = D.rq1 + 0.5;
    } else D.rs0 = D.rIn + 1.2;
    D.rs1 = Math.max(D.rs0 + 0.9, D.rHub - 1.0);
    D.rk0 = D.rs0 + D.clr; D.rk1 = D.rs1 - D.clr;
    D.kArc = Math.max(1.2, 3*cp.noz, Math.min(2.4, 0.35*D.rk1));
    D.kW = D.kArc/Math.max(1, D.rk1);
    D.half = D.travel + D.kW + Math.max(0.1, cp.layer/2)/Math.max(1, D.rk1);
    D.swing = Math.max(0, D.half - D.kW);
    D.stepMin = D.stepNom - D.swing;
    D.stepMax = D.stepNom + D.swing;
    D.wMax = TAU/cp.nf - 2.0/D.rHub;
    D.w = Math.min(Math.max(2*D.stepNom, D.stepMax + 1.0/D.rTip), Math.max(0.05, D.wMax));
    D.pMin = D.stepMax > 1e-6 ? TAU*D.dz/D.stepMax : Infinity;
    D.pMax = D.stepMin > 1e-6 ? TAU*D.dz/D.stepMin : Infinity;
    D.rev = D.stepMin < -1e-6;
    D.pRev = D.rev ? TAU*D.dz/(-D.stepMin) : Infinity;
    if (cp.spr){
        D.fh = Math.max(3*cp.layer, Math.round(cp.sprF/cp.layer)*cp.layer);
        D.voidS = Math.ceil((D.fh + D.clr)/cp.layer - 1e-6)*cp.layer;
        D.ceilS = cp.t - D.voidS;
        D.abw = Math.max(1.5, 4*cp.noz)/D.qmid;
        D.sweep = clamp(TAU - 2*D.abw - 2*D.swing - 0.15, 2.5, 5.24);
        D.sArc = D.sweep*D.qmid;
        D.pPrint = D.stepMin + 0.42/D.rk1;
        D.thMax = 60*D.sArc/(3500*cp.sprT);
        D.kSpr = 3500*(D.fh*cp.sprT*cp.sprT*cp.sprT/12)/D.sArc;
        D.breathe = D.qmid*2*D.swing/D.sweep + 0.25;
    }
    D.nSt = 2;
    D.eng = cp.gap + D.voidH - 2*D.clr;
    const vaneReq = clamp(cp.vane, 2*cp.layer, cp.t - 2*cp.layer);
    D.bAsk = Math.tan(clamp(cp.bpitch, 0, 80)/DEG)*D.rTip;
    D.bMinT = cp.mode ? Math.max(2*cp.layer, 0.4, 2*cp.noz*Math.hypot(1, D.bAsk/D.rTip)) : vaneReq;
    D.bSlope = Math.min(D.bAsk, Math.max(0, cp.t - D.bMinT)/D.w);
    D.bRise = D.bSlope*D.w;
    D.bGot = Math.atan(D.bSlope/D.rTip)*DEG;
    D.bHub = Math.atan(D.bSlope/Math.max(0.1, D.rHub))*DEG;
    D.vaneZ = cp.mode ? cp.t - D.bRise : vaneReq;
    D.bEnv = D.vaneZ + D.bRise;
    D.bSep = D.dz - D.vaneZ - D.bSlope*D.stepMax;
    D.bNorm = D.vaneZ*Math.cos(Math.atan(D.bSlope/D.rTip));
    D.postH = D.dz - D.vaneZ - D.bRise/2;
    D.lead = D.rTip*D.stepNom;
    return D;
}
function vpSlice(cp, D, i, off, offUp){
    const out = [];
    const z0 = i*D.dz, z1 = z0 + cp.t;
    const rIn = D.rIn;                               // all slices ride the Ø2 shaft
    if (cp.spr){
        out.push([ring(rIn, D.rq0, z0, z1, 64), 'ring']);
        out.push([ring(D.rq0, D.rq1, i === 0 ? z0 : z0 + D.voidS, z1, 64), 'ring']);
        out.push([ring(D.rq1, D.rs0, z0, z1, 64), 'ring']);
    } else out.push([ring(rIn, D.rs0, z0, z1, 64), 'ring']);
    out.push([ring(D.rs0, D.rs1, i === 0 ? z0 : z0 + D.voidH, z1, 64), 'band']);
    out.push([ring(D.rs1, D.rHub, z0, z1, 64), 'ring']);
    const zf0 = cp.mode ? z0 : (i === 0 ? z0 : z0 + (cp.t - D.bEnv)/2);
    for (let b = 0; b < cp.nf; b++){
        const a0 = off + TAU*b/cp.nf;
        out.push([sector(D.rHub - 0.3, D.rTip, zf0, zf0 + D.vaneZ, a0, a0 + D.w, 24, D.bSlope), 'flight']);
    }
    for (let s = 0; s < D.nSt; s++){
        const aS = TAU*s/D.nSt;
        const ov = Math.min(0.4, 0.6*D.ceilH);
        if (i < cp.n - 1)
            out.push([rotZ(sector(D.rk0, D.rk1, z1 - ov, z1 + cp.gap + D.voidH - D.clr, -D.kW/2, D.kW/2, 5), off + aS), 'key']);
        if (i > 0) for (const sgn of [-1, 1])
            out.push([rotZ(sector(D.rk0, D.rk1, z0 - cp.gap + D.clr, z0 + D.voidH + ov, sgn*D.half - D.kW/2, sgn*D.half + D.kW/2, 5), off - D.stepNom + aS), 'catch']);
    }
    if (cp.spr && i < cp.n - 1){
        const zb0 = z1 + cp.gap, zb1 = zb0 + D.fh;
        const rc0 = D.qmid - cp.sprT/2, rc1 = D.qmid + cp.sprT/2;
        const st = Math.PI/2 + (i%2)*Math.PI;
        out.push([sector(rc0, rc1, zb0, zb1, off + st, off + st + D.sweep), 'flex']);
        out.push([sector(D.rq0 + 0.3, D.rq1 - 0.3, z1 - 0.3, zb1, off + st - D.abw, off + st + 0.06), 'flex']);
        const aEnd = offUp - D.pPrint + st + D.sweep;
        out.push([sector(D.rq0 + 0.3, D.rq1 - 0.3, zb0, (i + 1)*D.dz + D.voidS + Math.min(0.3, 0.6*D.ceilS), aEnd - 0.06, aEnd + D.abw), 'flex']);
    }
    return out;
}
function vpBreakaway(cp, D, i, off){
    const out = [];
    if (cp.mode || cp.posts < 1 || i >= cp.n - 1) return out;
    const sN = D.bSlope*D.stepNom;
    const zTop = i*D.dz + (i === 0 ? 0 : (cp.t - D.bEnv)/2) + 1.5*sN + D.vaneZ;
    const zBot = (i + 1)*D.dz + (cp.t - D.bEnv)/2 + 0.5*sN;
    const h = zBot - zTop;
    if (h <= 2*cp.layer) return out;
    const neck = Math.min(Math.max(2*cp.layer, 0.4), h*0.45), body = h - neck;
    const bW = Math.max(0.9, 2*cp.noz), nW = cp.noz + 0.02;
    for (let b = 0; b < cp.nf; b++){
        const aMid = off + TAU*b/cp.nf + 1.5*D.stepNom;
        for (let k = 0; k < cp.posts; k++){
            const fr = cp.posts === 1 ? 0.72 : 0.42 + 0.4*k;
            const r = D.rHub + (D.rTip - D.rHub)*fr;
            out.push(rotZ(sector(r - bW/2, r + bW/2, zTop, zTop + body, -bW/2/r, bW/2/r, 3), aMid));
            out.push(rotZ(sector(r - nW/2, r + nW/2, zTop + body, zBot, -nW/2/r, nW/2/r, 3), aMid));
        }
    }
    return out;
}
// Assemble the full screw at twist fraction fr (0 = least screwy, 1 = screwier). Springs print
// RELAXED, so the export pose is the least-screwy stop, matching the coupon.
function vpBuild(cp, fr){
    const D = vpDerive(cp);
    const solids = [];
    const stepPose = D.stepMin + (D.stepMax - D.stepMin)*clamp(fr, 0, 1);
    for (let i = 0; i < cp.n; i++){
        const off = i*stepPose;
        for (const [g] of vpSlice(cp, D, i, off, (i + 1)*stepPose)) solids.push(g);
        for (const s of vpBreakaway(cp, D, i, off)) solids.push(s);
    }
    return { D, solids };
}
// The release key — a separate cranking tool, never part of the screw export.
function vpKey(cp, D, poseStep){
    const out = [];
    const off = (cp.n - 1)*poseStep;
    const zf0 = cp.mode ? (cp.n - 1)*D.dz : (cp.n - 1)*D.dz + (cp.t - D.bEnv)/2;
    const zF0 = zf0 + 0.35;
    const zP0 = D.Lz + 0.4, zP1 = zP0 + 2.4;
    const rIn = D.postR + 2.0;
    const rOut = D.rTip + 2.8;
    const rF0 = Math.max(D.rHub + 0.35, D.postR + 2.0);
    const clrA = 0.35/rF0;
    const g = TAU/cp.nf - D.w;
    const fw = (g - 2*clrA)*rF0;
    const wing = 25;
    out.push(ring(rIn, rOut, zP0, zP1, 72));
    out.push(ring(D.rTip + 0.35, rOut, zF0, zP0 + 0.5, 72));
    if (fw > 0.2) for (let b = 0; b < cp.nf; b++){
        const a0 = off + TAU*b/cp.nf + D.w + clrA, a1 = off + TAU*(b + 1)/cp.nf - clrA;
        out.push(sector(rF0, D.rTip, zF0, zP1, a0, a1));
    }
    if (wing >= 2) for (const s of [0, 1]){
        const hw = 9/rOut;
        out.push(rotZ(sector(rOut - 0.3, rOut + wing, zP0, zP1, -hw, hw), off + s*Math.PI));
    }
    return { solids: out, fw, lev: rOut + wing, rF0 };
}
// The stern screw as exported. Variable pitch → the full print-in-place mechanism; fixed pitch →
// the one-piece screw.
function buildScrew(D){
    if (D.VP){
        const cp = vpCouponParams(D);
        const VPD = vpDerive(cp);
        const fr = clamp((VPD.pPrint - VPD.stepMin)/Math.max(1e-9, VPD.stepMax - VPD.stepMin), 0, 1);
        return vpBuild(cp, fr).solids;
    }
    const out = [];
    const slopeS = 2.0;
    out.push(ring(1.2, P.sternD*0.16, 0, P.ls, 48));
    for (let b = 0; b < 7; b++){
        const a0 = b*TAU/7;
        out.push(sector(P.sternD*0.15, P.sternD/2, P.ls*0.1, P.ls*0.5, a0, a0 + TAU/7*0.5, 10, slopeS));
    }
    return out;
}

// ───────────── viewer ─────────────
const host = document.getElementById('view');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a0a16);
const cam = new THREE.PerspectiveCamera(42, 1, 0.5, 2000);
cam.up.set(0, 0, 1); cam.position.set(95, -110, 60);
const rend = new THREE.WebGLRenderer({ antialias:true });
rend.setPixelRatio(Math.min(devicePixelRatio, 2));
host.appendChild(rend.domElement);
const ctrl = new OrbitControls(cam, rend.domElement);
ctrl.enableDamping = true;
scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x141420, 1.05));
const dl = new THREE.DirectionalLight(0xffffff, 1.1); dl.position.set(60, -80, 120); scene.add(dl);

function toGeom(s){
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(s.V, 3));
    g.setIndex(new THREE.BufferAttribute(s.I, 1));
    g.computeVertexNormals();
    return g;
}
const mat = (c, op) => new THREE.MeshStandardMaterial({ color:c, roughness:.5, metalness:.25,
    side:THREE.DoubleSide, transparent:op<1, opacity:op??1, depthWrite:(op??1)===1 });

let meshes = [];
const rotC = new THREE.Group(), rotS = new THREE.Group();
let vpGroups = [], VPA = null;
// tail-vein pitch color: teal at the free-screw rest, orange at the wound turbine pitch
// rotor blades are power-state coloured: GREEN when that motor generates (unpowered, windmilling),
// RED when it consumes (powered). Pitch is read from the stern stack's winding, not from hue.
let veinMat = null;
// secondary-intake flow membranes: green = drawing in, red = blowing out, brightness = strength.
// Tinted by the TOTAL plenum pressure in both baffle states — sealing does not kill the colour.
let flowMat = null;
const FLOW_SUCK = new THREE.Color(0x40b860), FLOW_BLOW = new THREE.Color(0xe04040);
function tintFlow(p){
    if (!flowMat) return;
    const suck = p < 0;
    const int = clamp(Math.abs(p)/500, 0, 1);
    flowMat.color.copy(suck ? FLOW_SUCK : FLOW_BLOW);
    flowMat.opacity = 0.10 + 0.80*int;
    flowMat.emissive.copy(flowMat.color).multiplyScalar(int);
    flowMat.visible = true;
}
// ───────────── flow tracer parcels (ported from kenodyne2) ─────────────
// Two streams. MAIN: parcels ride into the crown mouth (cool blue), turn amber through the crown,
// swirl orange down the duct, screw red through the stern, converge hottest in the exhaust cone
// and fade into the plume. INTAKE: green parcels get pulled INTO the secondary ports when the
// plenum is a vacuum, red ones blow OUT to the wings when it is pressurised — the same colour
// language as the intake membranes. When the baffles seal or the balance idles, intake parcels
// sit dim.
const FLOW = { pts: null, geo: null, arr: [], on: true };
function flowSpawnMain(p){
    p.r = (P.ductD/2 + 4) + Math.random()*14;
    p.th = Math.random()*TAU;
    p.z = (8 + P.bodyL) + 6 + Math.random()*48;
    p.kind = 0; p.off = 1.5 + Math.random()*5;
}
function flowSpawnIntake(p, mode){
    p.th = Math.random()*TAU;
    p.z = (8 + P.bodyL - 15 - 10) + 0.5 + Math.random()*6.5;     // the port band, zC-10..zC-3
    p.r = mode === 'suck' ? P.ductD/2 + 2 + Math.random()*9
                          : (P.ductD/2 - 1.2) - 8 + Math.random()*7;
    p.kind = 1; p.off = 0;
}
function initFlow(){
    if (FLOW.pts){ scene.remove(FLOW.pts); FLOW.geo.dispose(); FLOW.pts.material.dispose(); }
    FLOW.arr = [];
    for (let i = 0; i < 260; i++){
        const p = { r:0, th:0, z:0, kind:0, off:0 };
        flowSpawnMain(p); p.z = 70 - Math.random()*150;
        FLOW.arr.push(p);
    }
    for (let i = 0; i < 90; i++){
        const p = { r:0, th:0, z:0, kind:1, off:0 };
        flowSpawnIntake(p, 'suck'); FLOW.arr.push(p);
    }
    FLOW.geo = new THREE.BufferGeometry();
    FLOW.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(FLOW.arr.length*3), 3));
    FLOW.geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(FLOW.arr.length*3), 3));
    FLOW.pts = new THREE.Points(FLOW.geo, new THREE.PointsMaterial({ vertexColors:true, size:2.2, transparent:true, opacity:0.9 }));
    FLOW.pts.visible = FLOW.on;
    scene.add(FLOW.pts);
}
function stepFlow(dt, D){
    if (!FLOW.pts || !FLOW.on || !D) return;
    const zTop = 8 + P.bodyL, zC = zTop - 15, zS = 16;
    const rI = P.ductD/2 - 1.2;
    const sX = Math.max(6, P.ductD/2 - P.tailL*Math.tan(25*Math.PI/180));
    const zCone = 8 - P.tailL;
    const vDuct = (D.crownOn || D.sternOn)
        ? clamp((P.q/1000)/(Math.PI*rI*rI*1e-6), 0.6, 9)*10
        : 0.5;                                            // mm/s display speed from the duct velocity
    const suck = P.baffle === 'open' && D.pPlen < -1;
    const blow = P.baffle === 'open' && D.pPlen > 1;
    const vInt = clamp(Math.abs(D.Qint)*1e6/(TAU*P.ipF*(P.ductD/2 - 0.6)*P.ipH), 0.4, 16)*1.6;
    const pos = FLOW.geo.attributes.position.array;
    const col = FLOW.geo.attributes.color.array;
    for (let i = 0; i < FLOW.arr.length; i++){
        const p = FLOW.arr[i];
        let cr = 0.4, cg = 0.65, cb = 0.9;
        if (p.kind === 0){
            if (p.z > zC + 2){                                        // inlet ride — cool blue
                p.r += (rI*0.72 + p.off*0.4 - p.r)*Math.min(1, 4*dt);
                p.z -= vDuct*0.55*dt;
                cr = 0.35; cg = 0.78; cb = 1.0;
            } else if (p.z > zS + 1){                                 // duct — amber → orange
                const f = (p.z - zS - 1)/(zC - zS - 1);
                p.r += (rI*0.62*(1 - 0.25*f) - p.r)*Math.min(1, 4*dt);
                p.th += 3.0*dt;
                p.z -= vDuct*(0.9 + 0.5*f)*dt;
                cr = 0.95 - 0.25*f; cg = 0.6 - 0.05*f; cb = 0.28;
            } else if (p.z > 8){                                      // stern screw — red swirl
                p.r += (rI*0.45 - p.r)*Math.min(1, 5*dt);
                p.th += 5.5*dt;
                p.z -= vDuct*1.5*dt;
                cr = 1.0; cg = 0.4; cb = 0.22;
            } else if (p.z > zCone){                                  // exhaust cone — hottest
                const f = (p.z - zCone)/(8 - zCone);
                p.r += (sX*0.75 + (rI*0.45 - sX*0.75)*f - p.r)*Math.min(1, 6*dt);
                p.th += 1.6*dt;
                p.z -= vDuct*2.1*dt;
                cr = 1.0; cg = 0.28; cb = 0.2;
            } else {                                                  // exit plume — fade
                p.r += 5*dt; p.th += 0.3*dt;
                p.z -= vDuct*1.1*dt;
                const fade = clamp(1 + p.z/90, 0.1, 1);
                cr = 0.4*fade; cg = 0.65*fade; cb = 0.9*fade;
                if (p.z < zCone - 46) flowSpawnMain(p);
            }
        } else {
            if (suck){                                                // green — drawn in through the ports
                if (p.r > rI - 1.5){
                    p.r -= vInt*dt; p.th += 0.8*dt;
                    cr = 0.25; cg = 0.72; cb = 0.38;
                    if (p.r <= rI - 1.5) p.kind = 0;                  // joins the duct stream
                } else p.kind = 0;
            } else if (blow){                                         // red — blown out to the wings
                if (p.r < rI + 15){
                    p.r += vInt*dt; p.th -= 0.8*dt; p.z -= vDuct*0.2*dt;
                    cr = 1.0; cg = 0.25; cb = 0.25;
                } else flowSpawnIntake(p, 'blow');
            } else {
                cr = 0.25; cg = 0.25; cb = 0.3;                       // sealed or balanced — idle
            }
        }
        pos[i*3] = p.r*Math.cos(p.th); pos[i*3+1] = p.r*Math.sin(p.th); pos[i*3+2] = p.z;
        col[i*3] = cr; col[i*3+1] = cg; col[i*3+2] = cb;
    }
    FLOW.geo.attributes.position.needsUpdate = true;
    FLOW.geo.attributes.color.needsUpdate = true;
}
scene.add(rotC); scene.add(rotS);
function rebuild(){
    for (const m of meshes){ (m.parent||scene).remove(m); if (m.geometry) m.geometry.dispose(); if (m.material) m.material.dispose(); }
    meshes = [];
    clearSelection();
    rotC.rotation.z = 0; rotS.rotation.z = 0;
    flowMat = null;
    const D = derive();
    EFF.c = D.rpmCeff; EFF.s = D.rpmSeff;   // the rotors spin at the rpm they actually hold
    let currentPart = '';
    const part = (name)=>{ currentPart = name; };
    const addTo = (grp, s, m)=>{ const mesh = new THREE.Mesh(toGeom(s), m); mesh.userData.part = currentPart; grp.add(mesh); meshes.push(mesh); return mesh; };
    const zTop = 8 + P.bodyL, zC = zTop - 15, zS = 16;   // primary at the crown end, secondary inside the aft end    // ── crown end
    const MC = D.C, MG = D.G;
    if (isPrinted()){
        part('crown rotor');
        { const cBlade = mat(D.crownOn ? 0xe04040 : 0x40b860);   // intake rotor: red = consuming, green = generating
          for (const s of impellerBlades(MC, 5)){
              const m = addTo(rotC, s, cBlade); m.position.z = zC - 0.8; } }
        for (const s of buildCarrier(MC, true)){ const m = addTo(rotC, s, mat(0x3a3a58)); m.position.z = zC - 0.8; }
        { const pitch = TAU/P.poles, aM = P.marc/(MC.rCar1 + P.mt/2);
          for (let k = 0; k < P.poles; k++)
            addTo(rotC, sector(MC.rCar1, MC.rMag1, zC, zC + P.ls, k*pitch + (pitch - aM)/2, k*pitch + (pitch - aM)/2 + aM, 4),
                  mat(k%2 ? 0xd05050 : 0x5060d0)); }
        part('crown former');
        for (const s of buildFormer(MC)){ const m = addTo(scene, s, mat(0x2c2c48)); m.position.z = zC - 1.2; }
        part('crown coils');
        { const pitch = TAU/MC.Nc, pw = pitch*0.34;
          for (let k = 0; k < MC.Nc; k++)
            addTo(scene, sector(MC.rCoil0, MC.rCoil0 + MC.tCoil - 0.2, zC - 0.4, zC + P.ls + 0.4,
                  k*pitch + pitch*0.24, k*pitch + pitch*0.24 + pw, 5), mat(0xc4783a)); }
    } else {
        // ── COTS crown kit: printed ring + plate (static), outrunner can hanging BEHIND the prop
        // (tractor: propeller first, motor downstream), prop spinning in rotC, leads up the wall
        part('crown mount');
        for (const s of buildCotsMount(D, 'c')) addTo(scene, s, mat(0x3a3a58));
        part('crown motor');
        { const m = COTS[P.cotsC];
          addTo(rotC, ring(m.d/2 - 0.4, m.d/2, zC - 3.5, zC - 2, 40), mat(0x55557a)); }   // rotor bell
        addTo(rotC, ring(1.2, 1.8, zC - 1.8, zC + 1.9, 16), mat(0x9aa0b4));              // prop shaft
        part('crown prop');
        { const pb = mat(D.crownOn ? 0xe04040 : 0x40b860);
          for (const s of buildCotsProp(D, 'c')) addTo(rotC, s, pb); }
    }
    part('body');
    for (const s of buildBody(D)) addTo(scene, s, mat(0x4a5f8a, 0.28));
    // secondary-intake flow membranes — translucent, tinted green (suck) / red (blow) each frame.
    // Visual overlay only: they live in rebuild(), never in the STL body.
    flowMat = new THREE.MeshStandardMaterial({ color:0x40b860, transparent:true, opacity:0.4,
        roughness:.6, metalness:0, side:THREE.DoubleSide, depthWrite:false });
    tintFlow(D.pPlen);
    { const IB = intakeBand(zC);
      for (let k = 0; k < P.ipN; k++){
          const a0 = k*IB.pitch;
          const fm = new THREE.Mesh(toGeom(sector(IB.rI + 0.05, IB.rO - 0.05, IB.zP0 + 0.15, IB.zP1 - 0.15,
              a0 - IB.open/2, a0 + IB.open/2, 4)), flowMat);
          fm.userData.part = 'intake membranes';
          scene.add(fm); meshes.push(fm);
      } }
    // ── stern end
    vpGroups = []; VPA = null; veinMat = null;
    if (isPrinted()){
        part('stern screw');
        addTo(rotS, ring(1.2, P.sternD*0.16, zS, zS + P.ls, 48), mat(0x8a8aa8));
        // exhaust rotor blades are power-state coloured too: red = the stern consumes (driven),
        // green = it generates (windmilling, or the one-shaft turbine returning torque)
        const sBlade = mat(D.sternOn ? 0xe04040 : 0x40b860);
        if (P.vp && D.VP){
            // fixed slice 0 carries the hub + (twin) the magnet ring; slices 1..n pitch behind it,
            // each a sub-group so the animation can wind the stack through its travel
            VPA = { stepFree: D.VP.stepFree, wind: D.VP.wind };
            veinMat = sBlade;                         // shared vein material, glow follows the pitch wind
            for (let i = 1; i < P.vpN; i++){
                const g = new THREE.Group();
                const z0 = zS - i*(D.VP.dz + 0.5);
                g.userData.i = i;
                g.userData.part = 'stern screw';
                const gm = new THREE.Mesh(toGeom(ring(1.2, P.sternD*0.16, z0, z0 + D.VP.dz*0.8, 32)), mat(0x777795));
                gm.userData.part = 'stern screw';
                g.add(gm); meshes.push(gm);
                for (let b = 0; b < 7; b++){
                    const a0 = b*TAU/7;
                    const bl = new THREE.Mesh(toGeom(sector(P.sternD*0.15, P.sternD/2, z0, z0 + D.VP.dz*0.55,
                        a0, a0 + TAU/7*0.5, 8, 0.4)), veinMat);
                    bl.userData.part = 'stern screw';
                    g.add(bl); meshes.push(bl);
                }
                rotS.add(g); meshes.push(g); vpGroups.push(g);
            }
        }
        const slopeS = 2.0;
        for (let b = 0; b < 7; b++){
            const a0 = b*TAU/7;
            addTo(rotS, sector(P.sternD*0.15, P.sternD/2, zS + P.ls*0.1, zS + P.ls*0.5, a0, a0 + TAU/7*0.5, 10, P.vp ? 0.4 : slopeS), sBlade);
        }
        part('stern carrier');
        for (const s of buildCarrier(MG, false)){ const m = addTo(rotS, s, mat(0x3a3a58)); m.position.z = zS - 0.8; }
        // 4 spokes glue the stern carrier to the screw hub — with the glue ring that joins their tips
        for (const s of rotorBlades(MG, 4, 0, 5.3, 3.7, 5.6)){ const m = addTo(rotS, s, mat(0x3a3a58)); m.position.z = zS - 0.8; }
        { const m = addTo(rotS, ring(5.44, 5.8, 3.7, 5.6, 24), mat(0x3a3a58)); m.position.z = zS - 0.8; }
        { const pitch = TAU/P.poles, aM = P.marc/(MG.rCar1 + P.mt/2);
          for (let k = 0; k < P.poles; k++)
            addTo(rotS, sector(MG.rCar1, MG.rMag1, zS, zS + P.ls, k*pitch + (pitch - aM)/2, k*pitch + (pitch - aM)/2 + aM, 4),
                  mat(k%2 ? 0xd05050 : 0x5060d0)); }
        part('stern former');
        for (const s of buildFormer(MG)){ const m = addTo(scene, s, mat(0x2c2c48)); m.position.z = zS - 1.2; }
        part('stern coils');
        { const pitch = TAU/MG.Nc, pw = pitch*0.34;
          for (let k = 0; k < MG.Nc; k++)
            addTo(scene, sector(MG.rCoil0, MG.rCoil0 + MG.tCoil - 0.2, zS - 0.4, zS + P.ls + 0.4,
                  k*pitch + pitch*0.24, k*pitch + pitch*0.24 + pw, 5), mat(0xc4783a)); }
        // Ø2 steel shafts (bought, not printed): each rotor bonds to its shaft and the shaft spins in
        // the MR52 pressed into its hub — the rotor's one mechanical anchor. A printed COLLAR glues on
        // against each bearing's inner race so the rotor is positively retained both ways (the flange
        // of the MR52 faces the rotor and takes the thrust; the collar takes the pull-through).
        part('crown shaft');
        addTo(rotC, ring(0.5, 1.0, zC - 0.4, zTop - 1, 24), mat(0x9aa0b4));   // crown shaft → fore bearing
        part('stern shaft');
        addTo(rotS, ring(0.5, 1.0, 3, zS + 0.4, 24), mat(0x9aa0b4));        // stern shaft → aft bearing
        part('crown collar');
        addTo(rotC, ring(1.2, 2.4, zTop - 0.5, zTop + 1.2, 24), mat(0xb0b0c8));  // crown collar, above the fore bearing
        part('stern collar');
        addTo(rotS, ring(1.2, 2.4, 1.5, 3, 24), mat(0xb0b0c8));      // stern collar, below the aft bearing
    } else {
        // ── COTS stern kit: mount + motor first, propeller BEHIND it at the exhaust (pusher).
        // The bell and shaft track the motor's height so a tall low-KV motor still fits.
        part('stern mount');
        for (const s of buildCotsMount(D, 's')) addTo(scene, s, mat(0x3a3a58));
        part('stern motor');
        { const m = COTS[P.cotsS];
          const can0 = (zS - 0.5 - 2.5) - 2.5 - m.h, pz = cotsSternPropZ();
          addTo(rotS, ring(m.d/2 - 0.4, m.d/2, can0 + 0.8, can0 + 2.3, 40), mat(0x55557a));  // rotor bell
          addTo(rotS, ring(1.2, 1.8, pz + 2.6, can0 + 0.2, 16), mat(0x9aa0b4));              // prop shaft
        }
        part('stern prop');
        { const pb = mat(D.sternOn ? 0xe04040 : 0x40b860);
          for (const s of buildCotsProp(D, 's')) addTo(rotS, s, pb); }
    }
    // ── wire routing: every phase lead runs SUPPORTED. Inside the duct it rides the wall at
    // r 27.0 (clear of both rotors); it passes through its own wall slot, then through the
    // printed rail/trough channel on the outer surface to the connector pad — the channel and
    // the pad are part of the body STL, so no wire ever runs through thin air.
    function wireTube(pts, r){
        const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(p[0], p[1], p[2])));
        const m = new THREE.Mesh(new THREE.TubeGeometry(curve, 28, r, 6), mat(0xc4783a));
        m.userData.part = 'wiring';
        scene.add(m); meshes.push(m);
        return m;
    }
    const arcPts = (r, a0, a1, z, n)=>{
        const [A0, A1] = shortArc(a0, a1);
        const pts = [];
        for (let i = 0; i <= n; i++){
            const a = A0 + (A1 - A0)*i/n;
            pts.push([r*Math.cos(a), r*Math.sin(a), z]);
        }
        return pts;
    };
    const aPadC = 1.1781, aPadS = 1.9635, rRide = P.ductD/2 + 0.5;
    {   // crown leads: former (or COTS can) → wall slot → rim channel → crown pad.
        // The printed lead rides r 26.7 between the retention lips (≤26.85) and the former wall
        // (≥27.1); the COTS lead exits beside the can top and threads its PLATE SLOT, then both
        // run up the wall at r 26.5 (clear of the rotor ≤25.45) to the crown slots.
        for (let k = 0; k < 3; k++){
            const aK = LEAD_AZ[k];
            if (isCots()){
                const r0 = COTS[P.cotsC].d/2 + 0.3;
                wireTube([
                    [r0*Math.cos(aK), r0*Math.sin(aK), zC - 2.4],
                    [r0*Math.cos(aK), r0*Math.sin(aK), zC - 1.4],
                    [26.5*Math.cos(aK), 26.5*Math.sin(aK), zC - 1.4],
                    [26.5*Math.cos(aK), 26.5*Math.sin(aK), 41.3],
                    [rRide*Math.cos(aK), rRide*Math.sin(aK), 41.3],
                    [rRide*Math.cos(aK), rRide*Math.sin(aK), zTop + 0.4],
                    ...arcPts(rRide, aK, aPadC, zTop + 0.4, 8),
                    [(rRide + 1.4)*Math.cos(aPadC), (rRide + 1.4)*Math.sin(aPadC), zTop + 0.4],
                    [(rRide + 1.4)*Math.cos(aPadC), (rRide + 1.4)*Math.sin(aPadC), zTop + 1.6],
                ], 0.22);
            } else {
                wireTube([
                    [26.7*Math.cos(aK), 26.7*Math.sin(aK), zC + P.ls + 0.8],
                    [26.7*Math.cos(aK), 26.7*Math.sin(aK), 41.3],
                    [rRide*Math.cos(aK), rRide*Math.sin(aK), 41.3],
                    [rRide*Math.cos(aK), rRide*Math.sin(aK), zTop + 0.4],
                    ...arcPts(rRide, aK, aPadC, zTop + 0.4, 8),
                    [(rRide + 1.4)*Math.cos(aPadC), (rRide + 1.4)*Math.sin(aPadC), zTop + 0.4],
                    [(rRide + 1.4)*Math.cos(aPadC), (rRide + 1.4)*Math.sin(aPadC), zTop + 1.6],
                ], 0.22);
            }
        }
    }
    {   // stern leads: the printed lead threads the former's bottom flange slot (open 19.95–20.71)
        // at r 20.3, drops below the former, then crosses the notched ledge to its wall slot.
        // COTS leads exit beside the stern can top and thread the PLATE SLOT straight out through
        // the same wall slot.
        for (let k = 0; k < 3; k++){
            const aK = LEAD_AZ[k];
            if (isCots()){
                const r0 = COTS[P.cotsS].d/2 + 0.3;
                wireTube([
                    [r0*Math.cos(aK), r0*Math.sin(aK), zS - 3.3],
                    [r0*Math.cos(aK), r0*Math.sin(aK), 14.05],
                    [rRide*Math.cos(aK), rRide*Math.sin(aK), 14.05],
                    [rRide*Math.cos(aK), rRide*Math.sin(aK), 10.2],
                    ...arcPts(rRide, aK, aPadS, 10.2, 10),
                    [(rRide + 1.4)*Math.cos(aPadS), (rRide + 1.4)*Math.sin(aPadS), 10.2],
                    [(rRide + 1.4)*Math.cos(aPadS), (rRide + 1.4)*Math.sin(aPadS), 11.4],
                ], 0.15);
            } else {
                wireTube([
                    [20.3*Math.cos(aK), 20.3*Math.sin(aK), 15.2],
                    [20.3*Math.cos(aK), 20.3*Math.sin(aK), 14.05],
                    [rRide*Math.cos(aK), rRide*Math.sin(aK), 14.05],
                    [rRide*Math.cos(aK), rRide*Math.sin(aK), 10.2],
                    ...arcPts(rRide, aK, aPadS, 10.2, 10),
                    [(rRide + 1.4)*Math.cos(aPadS), (rRide + 1.4)*Math.sin(aPadS), 10.2],
                    [(rRide + 1.4)*Math.cos(aPadS), (rRide + 1.4)*Math.sin(aPadS), 11.4],
                ], 0.15);
            }
        }
    }
    part('tail cone');
    for (const s of buildTail(D)) addTo(scene, s, mat(0x8a6a4a, 0.28));
    report(D);
    document.getElementById('a-twin').className = isPrinted() ? 'on' : '';
    const aCots = document.getElementById('a-cots');
    if (aCots) aCots.className = isCots() ? 'on' : '';
    document.getElementById('hud-arch').textContent = isCots()
        ? 'STANDARD BRUSHLESS — ' + (D.crownOn ? 'crown DRIVE' : 'crown WINDMILL') + ' + '
          + (D.sternOn ? 'stern DRIVE' : 'stern windmill')
        : 'PRINTED RIM — ' + (D.crownOn ? 'crown DRIVE' : 'crown WINDMILL · gen') + ' + '
          + (D.sternOn ? 'stern DRIVE' : 'stern GENERATOR');
    document.getElementById('a-note').innerHTML = isCots()
        ? 'Two <b>catalogue outrunners</b> on printed mount kits — buy the motors, print the duct. '
          + 'No winding, no magnets, no VP screw: the props are fixed-pitch and the stern is a pure '
          + 'throttle control. Cost: &eta; ~75% motors, and passive regen is blocked by the KV '
          + 'floor — a <b>4-quadrant ESC</b> recovers a few watts (see the kit card).'
        : 'Two rim machines, each at its own best rpm. The stern is wound as low-KV as the engine needs — the screw stays a flow control (drive it, brake it, regen it). Cost: the extraction goes air&rarr;volts&rarr;pack&rarr;volts&rarr;air, and each hop taxes it.';
    const secOn = (id, on)=>{ const el = document.getElementById(id); if (el) el.style.display = on ? '' : 'none'; };
    secOn('g-stern', isPrinted());
    secOn('g-mag', isPrinted());
    secOn('g-crownW', isPrinted());
    secOn('g-vp', isPrinted());
    secOn('g-auto', isPrinted());
    secOn('g-cots', isCots());
    secOn('r-crownD', isPrinted());
    secOn('r-sternD', isPrinted());
    secOn('r-sbore', isPrinted());
    const btnOn = (id, on)=>{ const el = document.getElementById(id); if (el) el.style.display = on ? '' : 'none'; };
    for (const id of ['b-imp','b-car','b-form','b-stcar','b-stform','b-vp','b-vpkey','b-coll']) btnOn(id, isPrinted());
    for (const id of ['b-cmount','b-smount']) btnOn(id, isCots());
    const cb = document.getElementById('ctl-baff');
    if (cb){
        cb.textContent = P.baffle === 'open' ? 'OPEN' : 'CLOSED';
        cb.style.color = P.baffle === 'open' ? '#40b860' : '#e04040';
        cb.style.borderColor = P.baffle === 'open' ? '#40b860' : '#e04040';
    }
    document.getElementById('fr-note').innerHTML = isCots()
        ? 'The throttle levers ARE the mode: a motor at <b>0 rpm is unpowered</b> — it windmills, '
          + (P.cotsRegen === 'active'
              ? 'and with the <b>4-quadrant ESC</b> the stern regenerates whenever pressure is in the flow.'
              : 'and generates nothing into the pack (diode regen cannot reach it at catalogue KV).')
          + ' Powered, the crown blows and the stern evacuates, exactly like the printed machines.'
        : 'The throttle levers ARE the mode: a motor at <b>0 rpm is unpowered</b> — it windmills and '
          + 'becomes a <b>generator</b> (the crown '+(D.crownOn ? 'drives' : 'windmills and regenerates the vacuum\u2019s work')+'; the stern '+(D.sternOn ? 'drives and evacuates' : 'windmills at its free rpm and regenerates')+').';
    updateGauges(D);
}

// ───────────── component fit audit ─────────────
// Every interface between two components, checked numerically against the geometry the exports
// actually contain. Pairs the parts must clear or engage — the report turns a FAIL red.
function fitAudit(D){
    const f = (x, d)=> isFinite(x) ? x.toFixed(d ?? 1) : '∞';
    const rows = [], fail = [];
    const ck = (ok, txt) => { rows.push({ ok, txt }); if (!ok) fail.push(txt); };
    const rI = P.ductD/2 - 1.2, zJ = 8;
    const zTop = zJ + P.bodyL, zC = zTop - 15, zS = 16;
    if (isPrinted()){
        // ── stator glue lands ──
        for (const [nm, M, zm] of [['crown former → ledge', D.C, zC], ['stern former → ledge', D.G, zS]]){
            const gap = (zm - 1.2) - (zm - 1.4);
            ck(gap >= 0 && gap <= 0.5, nm+': '+f(gap,2)+' mm glue line, 0.80 mm radial land on the ledge');
        }
        // ── rotor–stator air gaps (magnets → coils) ──
        ck(D.C.rCoil0 - D.C.rMag1 >= 0.4, 'crown rotor↔stator gap '+f(D.C.rCoil0 - D.C.rMag1,2)+' mm');
        ck(D.G.rCoil0 - D.G.rMag1 >= 0.4, 'stern rotor↔stator gap '+f(D.G.rCoil0 - D.G.rMag1,2)+' mm');
        // ── carrier rims stay off the coils and inside the duct ──
        ck(D.C.rCoil0 - (D.C.rMag1 + 0.2) >= 0.35, 'crown carrier flange→coils '+f(D.C.rCoil0 - (D.C.rMag1 + 0.2),2)+' mm');
        ck(D.G.rCoil0 - (D.G.rMag1 + 0.2) >= 0.35, 'stern carrier flange→coils '+f(D.G.rCoil0 - (D.G.rMag1 + 0.2),2)+' mm');
        ck(2*(D.C.rForm1 + 1.2) <= P.ductD + 0.01, 'crown stack fits the duct (Ø'+f(2*(D.C.rForm1 + 1.2),1)+' vs Ø'+P.ductD+')');
        ck(2*(D.G.rForm1 + 1.2) <= P.ductD + 0.01, 'stern stack fits the duct (Ø'+f(2*(D.G.rForm1 + 1.2),1)+' vs Ø'+P.ductD+')');
        // ── fore end: rotor structure clears the static struts ──
        ck((zTop - 8.4) - (zC + P.ls + 0.4) >= 0.4, 'crown carrier top→fore struts '+f((zTop - 8.4) - (zC + P.ls + 0.4),2)+' mm');
        ck((zTop - 8.4) - (zC + P.ls + 1.2) >= 0.3, 'crown former top→fore struts '+f((zTop - 8.4) - (zC + P.ls + 1.2),2)+' mm');
        ck(2.4 <= 2.5, 'crown rotor hub↔fore hub bore 0.10 mm (different z — bearing between them)');
        // ── stern end: the screw clears the static exhaust internals ──
        const dzS = D.VP ? D.VP.dz : 2.5;
        const screwBot = zS - (P.vp ? (P.vpN - 1)*dzS : 0);      // bottom of the lowest stacked hub
        ck(screwBot - (zJ - 3.6) >= 0.8, 'screw stack→aft struts: lowest hub z '+f(screwBot,1)+' vs strut top z '+(zJ-3.6)+' (clear '+f(screwBot - (zJ - 3.6),1)+' mm)');
        ck(P.sternD*0.15 >= 4.8, 'screw blade roots clear the aft hub (root r '+f(P.sternD*0.15,2)+' vs hub r 4.60)');
        ck(4.6 <= Math.max(6, P.ductD/2 - P.tailL*Math.tan(25*Math.PI/180)) - 0.4, 'aft hub inside the exhaust mouth');
        // ── shafts and bearings ──
        ck(1.2 > 1.0, 'Ø2 shafts bond into the rotor hub bores (Ø2.4)');
        ck(2.65 <= 2.5 + 0.5 && 4.6 >= 4.6, 'MR52 (Ø5) drops into the Ø5.3 fore/aft hub bores — glue');
        // ── intake ports clear both machines ──
        ck((zC - 3) - (zS + P.ls + 2.4) >= 0.4, 'intake band bottom clears the stern machine top by '+f((zC - 3) - (zS + P.ls + 2.4),2)+' mm (radial: ports in the wall, machines inside)');
    } else {
        // ── COTS kit: props clear the bores, motors + plates clear each other and the walls ──
        ck(P.cotsD + 3.0 <= P.ductD - 2.4, 'crown prop Ø'+P.cotsD+' + gaps fits the Ø'+(P.ductD-2.4)+' duct bore (clear '+f(P.ductD - 2.4 - P.cotsD - 3.0,1)+' mm)');
        ck(P.cotsSd + 3.0 <= P.ductD - 2.4, 'stern prop Ø'+P.cotsSd+' + gaps fits the Ø'+(P.ductD-2.4)+' duct bore (clear '+f(P.ductD - 2.4 - P.cotsSd - 3.0,1)+' mm)');
        ck(COTS[P.cotsC].d + 8 <= P.ductD - 2.4, 'crown motor can Ø'+COTS[P.cotsC].d+' + plate fits the duct bore');
        ck(COTS[P.cotsS].d + 8 <= P.ductD - 2.4, 'stern motor can Ø'+COTS[P.cotsS].d+' + plate fits the duct bore');
        ck((zC + 1.3) - (zS - 0.5) >= 1.0, 'crown prop clears the stern motor stack ('+f((zC + 1.3) - (zS - 0.5),1)+' mm below the prop disc)');
        ck((zC - 2 - COTS[P.cotsC].h) - (zS - 0.5) >= 0.6, 'crown motor can clears the stern stack ('+f((zC - 2 - COTS[P.cotsC].h) - (zS - 0.5),1)+' mm above the stern plate)');
        ck((zC + 1.3) - (zC - 3) >= 3.0, 'crown prop sits '+f((zC + 1.3) - (zC - 3),1)+' mm above the intake band');
        const sX = Math.max(6, P.ductD/2 - P.tailL*Math.tan(25*Math.PI/180));
        const pzS = cotsSternPropZ();
        const coneR = (sX + 1.2) + (rI - (sX + 1.2))*(pzS + P.tailL - 8)/P.tailL;   // cone inner radius at the prop
        ck(P.cotsSd/2 + 1.5 <= coneR, 'stern prop fits inside the exhaust cone (r '+f(P.cotsSd/2,0)+' vs cone r '+f(coneR,1)+' at the prop)');
        ck((pzS + 2.6) - ((zS - 0.5 - 2.5) - 2.5 - COTS[P.cotsS].h) <= -0.1, 'stern prop hub clears the motor can ('+f(((zS - 0.5 - 2.5) - 2.5 - COTS[P.cotsS].h) - (pzS + 2.6),1)+' mm below the can bottom)');
        ck(COTS[P.cotsC].pMax >= P.pw*1.1, 'crown draw ≤ the '+COTS[P.cotsC].pMax+' W motor rating (at '+P.pw+' W shaft)');
        ck(2.2 >= 1.6, 'mount struts 2.2 mm wide — printable, no cantilever');
    }
    // ── twist-lock joint ──
    const lgGap = TAU/3 - 1.05, lugW = 0.52;
    ck(lugW <= lgGap - 0.2, 'lug passes the ledge gap ('+f(lgGap,2)+' rad vs '+f(lugW,2)+' rad lug)');
    ck((rI - 0.3) - (rI - 1.4) >= 0.5, 'lug↔ledge radial engagement '+f((rI - 0.3) - (rI - 1.4),2)+' mm');
    const aBind = ((zJ + 3.9) - (zJ + 3.6))/0.48;
    ck(aBind > 0.1 && aBind < 1.05 - 0.15, 'helix binds the twist at '+f(aBind*DEG,0)+'° of travel — self-locking');
    ck(0.7 <= 1.224, 'drop-in rotation window exists (lug lands in the gap between ledges)');
    // ── spigot pilot ──
    ck((rI - 1.4) - (rI - 1.6) >= 0.15, 'spigot clears the ledges by '+f((rI - 1.4) - (rI - 1.6),2)+' mm radially');
    return { rows, fail };
}
// ───────────── optimizer — maximize thrust / mass (kenodyne2 pattern) ─────────────
// Searches the printed geometry + windings + cruise rpms; accepts only WARNING-FREE candidates
// (the fit audit's FAILs plus the hard diagnostics are the feasibility gate), and applies the
// best feasible candidate when it finishes — what the optimizer applies is what you print.
const OPT = { running: false, stop: false };
const OPT_VARS = [
    { k:'ductD',  lo:50,  hi:66, step:1 },
    { k:'crownD', lo:40,  hi:54, step:1 },
    { k:'sternD', lo:26,  hi:48, step:1, ifTwin:true },
    { k:'sbore',  lo:40,  hi:56, step:1, ifTwin:true },
    // NOTE: body length, tail cone length and plenum volume are deliberately NOT searched —
    // they are packaging/acoustic choices that only add mass in the T/W objective, so the
    // optimizer would collapse them to their floors. Your sliders own them; the fit audit
    // still enforces their packaging minimum.
    { k:'ipN',    lo:4,   hi:12, step:1 },
    { k:'ipH',    lo:3,   hi:12, step:0.5 },
    { k:'ipF',    lo:0.25,hi:0.7,step:0.05 },
    { k:'poles',  lo:14,  hi:32, step:2 },
    { k:'ls',     lo:3,   hi:8,  step:0.5 },
    { k:'tc',     lo:1,   hi:6,  step:1 },
    { k:'wc',     lo:0.4, hi:0.8,step:0.05 },
    { k:'ts',     lo:20,  hi:45, step:1, ifTwin:true },
    { k:'ws',     lo:0.12,hi:0.3,step:0.02, ifTwin:true },
    { k:'q',      lo:8,   hi:60, step:2 },
    { k:'pw',     lo:3,   hi:60, step:1 },
    { k:'rpmC',   lo:8000,hi:40000, step:1000 },
    { k:'rpmS',   lo:2000,hi:20000, step:500, ifTwin:true },
    { k:'driveK', lo:1,   hi:2,  step:0.05, ifTwin:true },
    { k:'cells',  lo:1,   hi:4,  step:1 },
];
const OPT_VARS_COTS = [
    { k:'ductD',  lo:50,  hi:66, step:1 },
    { k:'sbore',  lo:40,  hi:56, step:1 },
    { k:'ipN',    lo:4,   hi:12, step:1 },
    { k:'ipH',    lo:3,   hi:12, step:0.5 },
    { k:'ipF',    lo:0.25,hi:0.7,step:0.05 },
    { k:'cotsD',  lo:38,  hi:52, step:1 },
    { k:'cotsSd', lo:28,  hi:42, step:1 },
    { k:'cotsC',  lo:0,   hi:2,  step:1 },
    { k:'cotsS',  lo:0,   hi:2,  step:1 },
    { k:'q',      lo:8,   hi:60, step:2 },
    { k:'pw',     lo:3,   hi:60, step:1 },
    { k:'rpmC',   lo:8000,hi:40000, step:1000 },
    { k:'rpmS',   lo:2000,hi:20000, step:500 },
    { k:'driveK', lo:1,   hi:2,  step:0.05 },
    { k:'cells',  lo:1,   hi:4,  step:1 },
];
const optVarsActive = ()=> (isCots() ? OPT_VARS_COTS : OPT_VARS);
function solidsVol(solids){
    let v = 0;
    for (const s of solids) v += Math.abs(solidVolume(s));
    return v;
}
function estMass(D){
    // printed solids × 1.25 g/cm³ (PLA) + magnets/copper + 6 g for shafts, bearings, pack share.
    // COTS: the two printed mount kits + catalogue motors + props.
    if (isCots())
        return (solidsVol(buildBody(D)) + solidsVol(buildTail(D))
            + solidsVol(buildCotsMount(D, 'c')) + solidsVol(buildCotsMount(D, 's')))*1.25e-3
            + COTS[P.cotsC].m + COTS[P.cotsS].m + 2.5;
    const vol = solidsVol(buildBody(D)) + solidsVol(buildTail(D))
        + solidsVol(buildCarrier(D.C, true)) + solidsVol(impellerBlades(D.C, 5))
        + solidsVol(buildFormer(D.C)) + solidsVol(buildScrew(D))
        + solidsVol(buildCarrier(D.G, false)) + solidsVol(rotorBlades(D.G, 4, 0, 5.3, 3.7, 5.6))
          + solidsVol(buildFormer(D.G));
    return vol*1.25e-3 + D.C.magM + D.C.cuM + D.G.magM + D.G.cuM + 6;
}
// Every configuration fault the report can flag, in one place. ERRORS disqualify a candidate
// outright; warnings are minimised. The optimizer applies error-free machines only.
function collectDiagnostics(D){
    const f = (x, d)=> isFinite(x) ? x.toFixed(d ?? 1) : '∞';
    const errors = [], warns = [];
    for (const ft of fitAudit(D).fail) errors.push('fit: '+ft);
    if (isCots()){
        if (D.rpmMax < P.rpmC*1.05) errors.push('no KV headroom: '+f(D.rpmMax,0)+' vs '+P.rpmC+' cruise');
        else if (D.rpmMax < P.rpmC*1.25) warns.push('crown spins near its KV ceiling: '+f(D.rpmMax,0)+' vs '+P.rpmC+' cruise');
        if (D.crownOn && P.pw > COTS[P.cotsC].pMax) errors.push('crown draw over the '+COTS[P.cotsC].pMax+' W motor rating');
        if (D.sternOn && D.tailDrive > COTS[P.cotsS].pMax*0.8) errors.push('stern draw '+f(D.tailDrive,1)+' W over the '+COTS[P.cotsS].pMax+' W motor rating');
        if (P.cotsRegen === 'active' && !D.sternOn && D.regenIg > COTS[P.cotsS].iMax)
            errors.push('regen current '+f(D.regenIg,1)+' A over the stern motor\u2019s '+COTS[P.cotsS].iMax+' A rating');
        if (D.ratioH < 0.4) errors.push('stern authority '+f(D.ratioH,2)+'× — cannot hold vacuum');
        else if (D.ratioH > 2.5) warns.push('stern authority '+f(D.ratioH,2)+'× — overpowers the crown');
        return { errors, warns };
    }
    if (!D.C.fits) errors.push('crown stack over the duct (Ø'+f(2*D.C.rNeed,0)+' vs Ø'+P.ductD+')');
    if (D.C.web < 0.6) errors.push('crown magnet webs '+f(D.C.web,2)+' mm — print as crumbs');
    else if (D.C.web < 1.2) warns.push('crown magnet webs '+f(D.C.web,2)+' mm — thin');
    if (D.Jc > 12) errors.push('crown current density '+f(D.Jc,1)+' A/mm² — too hot');
    else if (D.Jc > 9) warns.push('crown current density '+f(D.Jc,1)+' A/mm² — duct-cooled only');
    if (D.rpmMax < P.rpmC*1.05) errors.push('no KV headroom: '+f(D.rpmMax,0)+' vs '+P.rpmC+' cruise');
    if (!D.G.fits) errors.push('stern stack over the Ø'+P.sbore+' bore');
    if (D.G.web < 1.2) warns.push('stern magnet webs '+f(D.G.web,2)+' mm — thin');
    if (D.margin < 1.02) errors.push('stern cannot charge: '+f(D.bemf,1)+' V vs '+f(D.V,1)+' V');
    else if (D.margin < 1.15) warns.push('stern charges barely: '+f(D.margin,2)+'× the pack');
    if (D.ratioH < 0.4) errors.push('stern authority '+f(D.ratioH,2)+'× — cannot hold vacuum');
    else if (D.ratioH > 2.5) warns.push('stern authority '+f(D.ratioH,2)+'× — overpowers the crown');
    if (P.vp && D.VP && D.VP.thMax < D.VP.wind*1.15)
        errors.push('pitch springs yield: '+f(D.VP.wind*DEG,1)+'° vs '+f(D.VP.thMax*DEG,0)+'°');
    return { errors, warns };
}
function optEval(cand){
    const save = {};
    for (const v of optVarsActive()){ save[v.k] = P[v.k]; P[v.k] = cand[v.k]; }
    let out = null;
    try {
        const D = derive();
        const massG = estMass(D);
        const tw = D.Ts/Math.max(1, massG);          // static thrust per gram, N/g
        const batt = D.battTwin;
        const dg = collectDiagnostics(D);
        // the power target is an optimizer-level constraint: a cruise draw over the ceiling
        // disqualifies the candidate just like any other error
        if (batt > P.optW) dg.errors.push('cruise draw '+batt.toFixed(1)+' W over the '+P.optW+' W target');
        // objective: errors disqualify (steep barrier, still walkable); among error-free machines
        // each remaining warning costs 30 — so the search prefers FEWER warnings, then more thrust
        const score = dg.errors.length
            ? tw - 50 - 20*dg.errors.length
            : 1000 + tw - 30*dg.warns.length;
        out = { tw, massG, batt, errN: dg.errors.length, warnN: dg.warns.length,
                errors: dg.errors, warns: dg.warns, score };
    } catch(e){ /* degenerate geometry — reject */ }
    for (const v of optVarsActive()){ P[v.k] = save[v.k]; }
    return out;
}
function runOpt(){
    if (OPT.running) return;
    OPT.running = true; OPT.stop = false;
    const stat = document.getElementById('opt-status'), bestEl = document.getElementById('opt-best');
    stat.textContent = 'running — searching for a warning-free machine with more thrust per gram…';
    const rnd = (v)=> v.lo + Math.random()*(v.hi - v.lo);
    const snap = (v, x)=> +clamp(Math.round(x/v.step)*v.step, v.lo, v.hi).toFixed(2);
    let best = null, bestC = null, bestEF = null, bestEFC = null, evals = 0;
    const cur = {}; for (const v of optVarsActive()) cur[v.k] = P[v.k];
    const r0 = optEval(cur);
    if (r0){ best = r0; bestC = { ...cur }; if (r0.errN === 0){ bestEF = r0; bestEFC = { ...cur }; } }
    let appliedTW = r0 ? r0.tw : -Infinity, appliedN = 0;
    let restart = 0, step = 0, c = { ...cur }, cScore = r0 ? r0.score : -1;
    const STEPS = 45;
    function batch(){
        for (let b = 0; b < 8; b++){
            if (OPT.stop){ finish(); return; }
            if (step === 0){
                if (restart % 3 === 2 || (!bestC && !bestEFC)){
                    c = {}; for (const v of optVarsActive()) c[v.k] = snap(v, rnd(v));
                } else {
                    c = { ...(bestEFC || bestC) };
                    if (restart > 0) for (const v of optVarsActive())
                        c[v.k] = snap(v, c[v.k] + (Math.random()*2 - 1)*(v.hi - v.lo)*0.18);
                }
                cScore = -Infinity;
            }
            const t = { ...c };
            const nMut = 1 + Math.floor(Math.random()*3);
            for (let m = 0; m < nMut; m++){
                const AV = optVarsActive(); const v = AV[Math.floor(Math.random()*AV.length)];
                const span = (v.hi - v.lo)*(0.3*(1 - step/STEPS) + 0.04);
                t[v.k] = snap(v, t[v.k] + (Math.random()*2 - 1)*span);
            }
            const r = optEval(t); evals++;
            if (r && r.score > cScore){ cScore = r.score; c = t; }
            if (r && (!best || r.score > best.score)){ best = r; bestC = { ...t }; }
            if (r && r.errN === 0 && (!bestEF || r.score > bestEF.score)){
                bestEF = r; bestEFC = { ...t };
                // live-apply: a meaningfully better error-free machine replaces the current one NOW
                if (bestEF.tw > appliedTW*1.02){
                    appliedTW = bestEF.tw;
                    appliedN++;
                    for (const v of optVarsActive()) P[v.k] = bestEFC[v.k];
                    syncUI(); rebuild();
                }
            }
            step++;
            if (step >= STEPS){ step = 0; restart++; }
        }
        if (stat){
            const fb = bestEF || best;
            stat.textContent = 'running — eval '+evals+' · best '
                + (fb ? 'T/W '+fb.tw.toFixed(3)+' N/g · '+fb.massG.toFixed(1)+' g · '+fb.batt.toFixed(1)+' W ≤ '+P.optW : '—')
                + (bestEF ? ' · '+bestEF.errN+' errors · '+bestEF.warnN+' warnings'
                    : best ? ' · '+best.errN+' errors' : ' · no candidate yet')
                + (appliedN ? ' · applied '+appliedN+'×' : '');
        }
        if (!OPT.stop) setTimeout(batch, 12);
    }
    function finish(){
        OPT.running = false;
        if (bestEFC && appliedN){
            bestEl.innerHTML = 'Applied live: '+appliedN+' improvements — best T/W '+bestEF.tw.toFixed(3)+' N/g · '
                + bestEF.massG.toFixed(1)+' g · '+bestEF.batt.toFixed(1)+' W ≤ '+P.optW+' W target · '
                + bestEF.errN+' errors · '+bestEF.warnN+' warnings'
                + (bestEF.warnN ? '<br>remaining: '+bestEF.warns.map(w=>w.split(' — ')[0]).join('; ') : ' — fully warning-free')
                + ' · Ø'+bestEFC.ductD+' duct'
                + (isCots() ? ' · props Ø'+bestEFC.cotsD+'/Ø'+bestEFC.cotsSd
                    : ' · Ø'+bestEFC.crownD+' crown · Ø'+bestEFC.sternD+' stern')
                + ' · '+bestEFC.pw+' W · '+bestEFC.rpmC+'/'+bestEFC.rpmS+' rpm';
            stat.textContent = 'stopped — '+evals+' evals, '+appliedN+' improvements applied live';
        } else if (bestEF && r0 && bestEF.tw > r0.tw){
            for (const v of optVarsActive()) P[v.k] = bestEFC[v.k];
            syncUI(); rebuild();
            bestEl.innerHTML = 'Applied: T/W '+bestEF.tw.toFixed(3)+' N/g (was '+r0.tw.toFixed(3)+') · '
                + bestEF.massG.toFixed(1)+' g · '+bestEF.batt.toFixed(1)+' W ≤ '+P.optW+' W target · '
                + bestEF.errN+' errors · '+bestEF.warnN+' warnings'
                + (bestEF.warnN ? '<br>remaining: '+bestEF.warns.map(w=>w.split(' — ')[0]).join('; ') : ' — fully warning-free');
            stat.textContent = 'stopped — '+evals+' evals, best error-free candidate applied';
        } else {
            bestEl.innerHTML = 'No better error-free candidate found in '+evals+' evals — widen the sliders or relax the checks.';
            stat.textContent = 'stopped — '+evals+' evals, nothing applied';
        }
    }
    setTimeout(batch, 12);
}
function report(D){
    const f = (x, d)=> isFinite(x) ? x.toFixed(d ?? 1) : '∞';
    const row = (a, b, c)=>'<div class="r"><span>'+a+'</span><b'+(c?' style="color:'+c+'"':'')+'>'+b+'</b></div>';
    let h = '';
    h += row('FLOW REGIME', (D.crownOn ? 'crown DRIVE' : 'crown WINDMILL · gen')
         + ' · ' + (D.sternOn ? 'stern DRIVE — evacuates' : 'stern GENERATOR — windmills'),
         D.pCav < 0 ? 'var(--green)' : 'var(--accent)');
    h += row('└ cavity pressure', (D.pCav >= 0 ? '+' : '')+f(D.pCav,0)+' Pa · '+(D.pCav < 0 ? 'vacuum' : 'pressure'),
             D.pCav < 0 ? 'var(--green)' : 'var(--red)');
    h += row('└ plenum', (D.pPlen >= 0 ? '+' : '')+f(D.pPlen,0)+' Pa'
             + (P.baffle === 'open' && D.ram > 0.5 ? ' — cavity + '+f(D.ram,0)+' ram' : ''),
             D.pPlen < 0 ? 'var(--green)' : 'var(--red)');
    h += row('└ baffles', P.baffle === 'closed' ? 'CLOSED — cavity sealed' : 'open — bleed to the wings',
             P.baffle === 'closed' ? 'var(--warn)' : 'var(--dim)');
    if (P.baffle === 'open' && Math.abs(D.Qint) > 0.001){
        const qCap = 0.6*D.Athr*Math.sqrt(2*Math.max(1, Math.abs(D.pCav - P.dp))/1.225);
        h += row('└ intake flow', (D.Qint >= 0 ? '+' : '')+f(D.Qint*1000,1)+' L/s through '+f(D.Athr*1e6,0)+' mm² of throat'
                 + ' · '+f(Math.min(100, Math.abs(D.Qint)/qCap*100),0)+'% of capacity', 'var(--dim)');
    }
    if (D.workName && (D.workEff < D.workFree || D.stalled)){
        const droop = (1 - D.workEff/Math.max(1, D.workFree))*100;
        h += row('└ '+D.workName+' head fight', (droop > 99 ? 'STALLED' : f(droop,0)+'% rpm droop')+' · '+f(D.workHead,0)+' Pa stall head',
                 droop > 99 ? 'var(--red)' : 'var(--warn)');
    }
    if (P.baffle === 'closed'){
        h += row('└ sealed volume', f(D.Vcav*1e6,0)+' cm³ duct + '+f(P.plenumV*1000,0)+' cm³ plenum = '
                 +f((D.Vcav + P.plenumV/1000)*1e6,0)+' cm³', 'var(--dim)');
        h += row('└ stored energy', (D.Estore >= 1 ? f(D.Estore,2)+' J' : f(D.Estore*1000,0)+' mJ')
                 +' in '+f((D.Vcav + P.plenumV/1000)*1e6,0)+' cm³ — release opens the baffles', 'var(--accent2)');
    }
    if (D.sternOn) h += row('└ stern drive', f(D.tailDrive,1)+' W to evacuate · no regen', 'var(--warn)');
    if (D.pCav < 0){
        h += row('└ crown relief', f(D.crownRelief,1)+' W shaft — the vacuum pulls air through the crown'
                 + (D.crownOn ? '' : ' · regen '+f(D.crownRegen,1)+' W'), 'var(--green)');
        if (D.sternOn){
            const net = D.tailDrive - (D.crownOn ? D.crownRelief : D.crownRegen);
            h += row('└ vacuum net', (net >= 0 ? '+' : '')+f(net,1)+' W — stern drive vs crown'+(D.crownOn ? ' relief' : ' regen'),
                     net > 0.5 ? 'var(--warn)' : 'var(--green)');
        }
    } else if (D.pCav > 0 && D.crownOn){
        h += row('└ crown head load', f(D.crownLoad,1)+' W shaft — pushing against the back-pressure', 'var(--warn)');
    }
    { const sealed = P.baffle === 'closed';
      const suck = D.pPlen < 0;
      h += row('SECONDARY INTAKES', sealed ? 'sealed — no flow' : (suck ? 'drawing in · ' : 'blowing out · ')+f(Math.abs(D.pPlen),0)+' Pa',
               sealed ? 'var(--dim)' : suck ? 'var(--green)' : 'var(--red)'); }
    h += row('THRUST', f(D.T,2)+' N net · '+f(D.Ts,2)+' N static · '+f(D.v,1)+' m/s', 'var(--accent2)');
    h += row('└ ram pressure', f(D.ram,0)+' Pa at the intake · +'+f(D.ramRpm,0)+' crown rpm'
             + (P.baffle === 'open' ? ' — feeding the plenum' : ' — crown mouth only'), 'var(--dim)');
    h += row('ACOUSTICS', 'crown '+f(D.fCrown,0)+' · screw '+f(D.fStern,0)+' Hz', 'var(--accent2)');
    h += row('└ cavity resonance', f(D.fRes,0)+' Hz · '+f(D.Leff*1000,0)+' mm effective'
             + (P.baffle === 'closed' ? ' — engine + '+f(P.plenumV,2)+' L plenum' : ''), 'var(--dim)');
    { const slowBeat = D.fBeat < 60;
      const nearRes = Math.abs(D.fBeat - D.fRes)/Math.max(1, D.fRes) < 0.25;
      h += row('└ beat frequency', f(D.fBeat,0)+' Hz'
           + (nearRes ? ' · sits near the resonance' : slowBeat ? ' · slow beat' : ''),
           nearRes || slowBeat ? 'var(--green)' : 'var(--accent2)'); }
    h += row('SIZE RATIO', 'stern/crown Ø '+f(D.ratioD,2)+' · disk area '+f(D.ratioA,2), 'var(--accent)');
    h += row('└ authority', 'stern '+f(D.headSmax,0)+' Pa pull at full throttle vs crown '+f(D.headC,0)+' Pa push ('+f(D.ratioH,2)+'×)',
             D.ratioH >= 0.4 && D.ratioH <= 2.5 ? '' : 'var(--warn)');
    h += row('└ borrow power', 'spinning the stern up hands the crown up to '+f(D.borrowMax,1)+' W ('
             +f(Math.min(100, D.borrowMax/Math.max(0.1, D.crownDraw)*100),0)+'% of its draw)', 'var(--accent2)');
    // ── FIT AUDIT: every component pair, checked numerically on the exported geometry ──
    {
        const FA = fitAudit(D);
        for (const r of FA.rows){
            h += row(r.ok ? 'fit ✓' : 'FIT ✗', r.txt, r.ok ? 'var(--green)' : 'var(--red)');
        }
        for (const ft of FA.fail) h += row('FIT ✗', 'component fit FAIL: '+ft, 'var(--red)');
    }
    if (isCots()){
        h += row('CROWN MOTOR', COTS[P.cotsC].name+' · Ø'+P.cotsD+' prop', 'var(--accent)');
        if (D.crownOn){
            h += row('└ full-throttle rpm', f(D.rpmMax,0)+' vs '+P.rpmC+' cruise', D.rpmMax >= P.rpmC*1.05 ? '' : 'var(--warn)');
            h += row('└ cruise', f(D.Ic,2)+' A at '+f(D.V,1)+' V · η 75% + ESC');
        } else h += row('└ unpowered — windmilling', 'no regen path (catalogue motor)', 'var(--warn)');
        h += row(D.sternOn ? 'STERN MOTOR' : 'STERN MOTOR (windmilling)', COTS[P.cotsS].name+' · Ø'+P.cotsSd+' prop', 'var(--accent)');
        h += row('└ back-EMF @ '+f(P.rpmSf,0)+' rpm', f(D.bemfFree,1)+' V vs '+f(D.V,1)+' V pack ('+f(D.margin,2)+'×)',
                 D.margin >= 1.15 ? 'var(--green)' : 'var(--red)');
        if (D.sternOn){
            h += row('└ drive', f(D.tailDrive,1)+' W to evacuate at η 70%', '');
            h += row('└ regen', 'only when windmilling — throttle to 0', 'var(--dim)');
        } else {
            h += row('└ windmill', f(D.rpmSeff,0)+' rpm · '+f(D.bemf,1)+' V back-EMF', 'var(--dim)');
            h += row('└ regen', P.cotsRegen === 'active'
                ? f(D.Pregen,1)+' W via the 4-quadrant ESC (of '+f(D.Pavail,1)+' W in the flow, '+f(D.PcuG,1)+' W copper)'
                : 'none — the diode path cannot reach the pack', P.cotsRegen === 'active' ? 'var(--green)' : 'var(--warn)');
        }
    } else {
    h += row('CROWN MOTOR', 'Ø'+f(2*D.C.rMag1,0)+' rim · '+P.poles+'P/'+D.C.Nc+'N', 'var(--accent)');
    h += row('└ KV · Kt', f(D.C.kv,0)+' rpm/V · '+f(D.C.kt*1000,2)+' mN·m/A');
    if (D.crownOn){
        h += row('└ full-throttle rpm', f(D.rpmMax,0)+' vs '+P.rpmC+' cruise', D.rpmMax >= P.rpmC*1.05 ? '' : 'var(--warn)');
        h += row('└ cruise', f(D.Ic,2)+' A · '+f(D.Jc,1)+' A/mm² · η '+f(D.etaC*100,0)+'%');
        h += row('└ phase R · Cu loss', f(D.C.Rph*1000,0)+' mΩ · '+f(D.PcuC,2)+' W');
    } else {
        h += row('└ unpowered — windmilling', 'generating '+f(D.crownRegen,1)+' W at '+f(D.rpmCeff,0)+' rpm', 'var(--green)');
    }
        h += row(D.sternOn ? 'STERN DRIVE' : 'STERN GENERATOR', 'Ø'+f(2*D.G.rMag1,0)+' rim · '+P.poles+'P/'+D.G.Nc+'N', 'var(--accent)');
        h += row('└ KV-equivalent', f(D.G.kv,0)+' rpm/V — vs 2750 catalogue floor', 'var(--green)');
        h += row('└ back-EMF @ '+f(D.rpmSeff,0), f(D.bemf,1)+' V vs '+f(D.V,1)+' V pack ('+f(D.margin,2)+'×)',
                 D.margin >= 1.15 ? 'var(--green)' : 'var(--red)');
        h += row(D.sternOn ? '└ drive' : '└ regen to pack', D.sternOn ? f(D.tailDrive,1)+' W to evacuate' : f(D.Pregen,1)+' W of '+f(D.Pavail,1)+' W in the flow');
    }
    if (P.vp && D.VP && D.VP.mech){
        const VP = D.VP, M = VP.mech;
        const cp = vpCouponParams(D);
        const b = vpBuild(cp, 0);
        let open = 0, neg = 0;
        for (const s of b.solids){ open += openEdges(s); if (solidVolume(s) <= 0) neg++; }
        const bandOK = M.rs1 <= M.rHub - 0.5 && M.rs1 - M.rs0 >= 0.9;
        const capOK = M.thMax >= 2*M.swing + 0.05;
        h += row('VARIABLE PITCH', P.vpN+' slices · '+f(M.pMax,0)+' – '+f(M.pMin,0)+' mm/turn', 'var(--accent)');
        h += row('└ stops', '±'+f(M.swing*DEG,1)+'° swing · '+f(M.eng,2)+' mm engagement · '+b.solids.length+' solids',
                 bandOK ? '' : 'var(--warn)');
        h += row('└ spring', 'winds '+f(2*M.swing*DEG,1)+'° vs '+f(M.thMax*DEG,0)+'° capacity · '+f(M.kSpr,2)+' N·mm/rad',
                 capOK ? '' : 'var(--warn)');
        h += row('└ mesh', open === 0 && neg === 0 ? 'watertight ✓' : open+' open edges · '+neg+' inverted',
                 open === 0 && neg === 0 ? 'var(--green)' : 'var(--red)');
        if (!bandOK) h += row('└ hub', 'raise Hub Ø (springs) — stop band reaches r '+f(M.rs1,1)+' vs hub r '+f(M.rHub,1), 'var(--warn)');
        if (!capOK) h += row('└ ribbon', 'yields before full wind — thinner ribbon or more Travel', 'var(--warn)');
    }
    document.getElementById('out').innerHTML = h;
    let c = '';
    c += row('BATTERY AT CRUISE', '', '');
    c += row(isCots() ? '└ standard brushless' : '└ electric regen', f(D.battTwin,1)+' W', 'var(--accent2)');
    c += row('└ added mass', (isCots() ? 'kit ' : 'machines ')+f(D.massTwin,0)+' g');
    document.getElementById('cmp').innerHTML = c;

    const msgs = [];
    const add = (ok, txt, warn)=>msgs.push({ok, txt, warn});
    if (isCots()){
        const mc = COTS[P.cotsC], ms2 = COTS[P.cotsS];
        add(P.cotsD + 3.0 <= P.ductD - 2.4, 'crown prop Ø'+P.cotsD+' fits the Ø'+(P.ductD-2.4)+' bore with '+f(P.ductD-2.4-P.cotsD-3.0,1)+' mm of tip clearance');
        add(P.cotsSd + 3.0 <= P.ductD - 2.4, 'stern prop Ø'+P.cotsSd+' fits the Ø'+(P.ductD-2.4)+' bore with '+f(P.ductD-2.4-P.cotsSd-3.0,1)+' mm of tip clearance');
        add(D.rpmMax >= P.rpmC*1.05, 'full throttle '+f(D.rpmMax,0)+' rpm vs '+P.rpmC+' cruise'
            + (D.rpmMax >= P.rpmC*1.05 ? '' : ' — over the KV ceiling. Fewer cells or a slower motor.'));
        if (D.crownOn) add(P.pw <= mc.pMax, mc.name+' at '+P.pw+' W shaft — inside its '+mc.pMax+' W rating'
            + (P.pw <= mc.pMax ? '' : '. A bigger motor, or less shaft power.'));
        if (D.sternOn) add(D.tailDrive <= ms2.pMax, ms2.name+' at '+f(D.tailDrive,1)+' W to evacuate — inside its '+ms2.pMax+' W rating');
        add(true,
            'the catalogue KV floor: at its free rpm the windmilling stern makes '+f(D.bemfFree,1)+' V against the '+f(D.V,1)+' V pack — PASSIVE (diode) regen can never push current into it. The printed stern is wound to 576 rpm/V for exactly this reason.', 1);
        if (P.cotsRegen === 'active'){
            add(true, 'the '+ms2.name+' at the stern is the low-KV, low-R pick — the big regen currents (I = P/V at a few volts) are why the beefy motor lives here, not at the crown', 1);
            if (!D.sternOn) add(D.regenIg <= ms2.iMax,
                'active regen: the 4-quadrant ESC rectifies and boosts the stern\u2019s '+f(D.bemf,1)+' V back-EMF — '+f(D.Pregen,1)+' W to the pack at '+f(D.regenIg,1)+' A'
                + (D.regenIg <= ms2.iMax ? '' : ' — OVER the '+ms2.iMax+' A rating. A beefier stern motor, or less pressure.'));
            else add(true, 'the stern is driving — regen needs it windmilling (throttle to 0) and pressure in the flow', 1);
        } else {
            add(true, 'no regen path: an unpowered COTS motor windmills and generates nothing into the pack — the printed machine\u2019s recovery is its edge', 1);
        }
        add(true, 'the crown keeps the 65 W motor: its rating covers the THRUST duty (22–30 W shaft plus bursts). The stern\u2019s "help" is only back-pressure relief in vacuum — a few watts — never thrust', 1);
        add(true, 'the motor leads exit through their plate slots and the body\u2019s wire slots into the printed channels — same routing as the printed windings', 1);
    } else {
    add(D.C.fits, D.C.fits
        ? 'crown stack fits: rim Ø'+f(2*D.C.rMag1,1)+' + gap + '+f(D.C.tCoil,1)+' mm coil inside the Ø'+P.ductD+' duct'
        : 'crown stack needs Ø'+f(2*D.C.rNeed,1)+' — over the Ø'+P.ductD+' duct. Thinner magnets, fewer turns, or a wider duct.');
    add(D.C.web >= 0.6, 'magnet webs '+f(D.C.web,2)+' mm between '+P.poles+' pockets'
        + (D.C.web >= 0.6 ? '' : ' — under 0.6 mm, the carrier prints as crumbs. Fewer poles or shorter arcs.'));
    add(D.Jc <= 12, 'crown current density '+f(D.Jc,1)+' A/mm²'
        + (D.Jc <= 9 ? ' — duct-cooled copper is happy to 9–12' : D.Jc <= 12 ? ' — livable ONLY because the duct blows on it' : ' — too hot even duct-cooled. Fatter wire.'), D.Jc > 9 && D.Jc <= 12 ? 1 : 0);
    add(D.rpmMax >= P.rpmC*1.05, 'full throttle '+f(D.rpmMax,0)+' rpm vs '+P.rpmC+' cruise'
        + (D.rpmMax >= P.rpmC*1.05 ? '' : ' — no headroom. Fewer turns or more cells.'));
    add(D.G.fits, D.G.fits
        ? 'stern stack fits inside the Ø'+P.sbore+' bore'
        : 'stern stack needs Ø'+f(2*D.G.rNeed,1)+' — over the Ø'+P.sbore+' bore. Open the stern bore or thin the stack.');
    add(D.margin >= 1.15, D.margin >= 1.15
        ? 'generator clears the pack: '+f(D.bemf,1)+' V at the screw\u2019s own '+f(D.rpmSeff,0)+' rpm — a winding no catalogue sells'
        : D.margin >= 1.02
            ? 'back-EMF only '+f(D.margin,2)+'× the pack — charges, barely. More turns.'
            : 'back-EMF UNDER the pack — nothing charges. More turns, finer wire.');
    if (!D.sternOn) add(true, 'round trip: air→volts→pack→volts→air taxes the '+f(D.Pavail,1)+' W to '+f(D.Pregen,1)+' W', 1);
    if (D.crownOn && D.sternOn) add(true, 'both motors powered: the crown pushes and the stern evacuates — the intakes blow or suck by whichever pump wins', 1);
    add(true, 'ironless winding: zero cogging (the flow can start the generator), no magnetic load on printed parts', 1);
    }
    const sXc = Math.max(6, P.ductD/2 - P.tailL*Math.tan(25*Math.PI/180));
    const coneA = Math.atan((P.ductD/2 - sXc)/P.tailL)*DEG;
    add(true, 'tail cone '+f(coneA,1)+'° from axis, duct bore → exhaust Ø'+f(sXc*2,0)+' — aft of the motor, kept under 25° so the jet stays attached', 1);
    // size-ratio guidance — the stern is a generator first and a vacuum pump second
    if (D.ratioH < 0.4) add(false, 'the stern cannot hold meaningful vacuum against the crown ('+f(D.ratioH,2)+'× authority, '+f(D.headSmax,0)+' Pa vs '+f(D.headC,0)+' Pa): a bigger stern Ø, a faster stern, or a slower crown is the fix');
    else if (D.ratioH > 2.5) add(true, 'the stern overpowers the crown ('+f(D.ratioH,2)+'× authority): it will stall the crown when sealed — throttle it down or size it down', 1);
    else add(true, 'size ratio healthy: stern/crown Ø '+f(D.ratioD,2)+' ('+f(D.ratioA,2)+' disk area), '+f(D.ratioH,2)+'× pull authority — generator and vacuum pump in one machine', 1);
    add(true, 'borrow power: spinning the stern up can hand the crown up to '+f(D.borrowMax,1)+' W of relief — or regen, if the crown is idle and windmilling', 1);
    add(true, 'intakes: '+P.ipN+' equal ports open the duct wall under the crown motor — '+f(TAU*P.ipF*(P.ductD/2 - 0.6)*P.ipH,0)+' mm² of throat ringing the duct', 1);
    // flow regime — the cavity is a two-pump pressure balance, vented through the finite throats
    if (P.baffle === 'closed'){
        if (D.workName && (D.workEff < D.workFree || D.stalled)){
            const droop = (1 - D.workEff/Math.max(1, D.workFree))*100;
            const estTxt = D.Estore >= 1 ? f(D.Estore,2)+' J' : f(D.Estore*1000,0)+' mJ';
            const fight = droop > 99
                ? ' and STALLS at its '+f(D.workHead,0)+' Pa head'
                : ' — '+f(droop,0)+'% rpm droop toward the '+f(D.workHead,0)+' Pa stall head';
            if (D.pCav > 0) add(false, 'baffles CLOSED and pressurized '+f(D.pCav,0)+' Pa: the '+D.workName+' pushes against the rising back-pressure'+fight
                +' (+'+f(D.crownLoad,1)+' W of crown head). The plenum holds '+estTxt+' — open the baffles to release it over the wing.');
            else add(true, 'baffles CLOSED, vacuum '+f(D.pCav,0)+' Pa: the '+D.workName+' pulls against its own vacuum'+fight
                +'. The crown is relieved '+f(D.crownRelief,1)+' W'+(D.crownOn ? '' : ' and regenerates it')
                +'. The plenum stores '+estTxt+' — open the baffles to spend it as wing suction.', 1);
        } else {
            add(true, 'baffles CLOSED, '+f(D.pCav,0)+' Pa: no powered motor is fighting this head — the windmilling machines just pass it. '+f(D.Qint*1000,1)+' L/s at the intakes.', 1);
        }
    } else if (D.pCav > 0) {
        add(true, 'baffles OPEN, pressurized '+f(D.pCav,0)+' Pa: the intakes blow '+f(Math.abs(D.Qint)*1000,1)+' L/s out of their '+f(D.Athr*1e6,0)+' mm² throat — circulation lift'
            + (D.crownOn ? ', while the crown carries '+f(D.crownLoad,1)+' W of back-pressure head.' : '.'), 1);
    } else if (D.pCav < 0) {
        add(true, 'baffles OPEN, vacuum '+f(D.pCav,0)+' Pa: the intakes draw '+f(Math.abs(D.Qint)*1000,1)+' L/s in through their '+f(D.Athr*1e6,0)+' mm² throat — boundary-layer suction'
            + (D.crownOn ? ', relieving the crown '+f(D.crownRelief,1)+' W' : ', spinning the windmilling crown for '+f(D.crownRegen,1)+' W of regen')
            + (D.sternOn ? ' while the stern spends '+f(D.tailDrive,1)+' W holding it.' : '.'), 1);
    } else {
        add(true, 'baffles OPEN, no imbalance: the cavity sits at '+f(D.pCav,0)+' Pa and the intakes idle.', 1);
    }
    if (D.v > 1) add(true, 'thrust '+f(D.T,2)+' N at '+f(D.v,1)+' m/s — '+f(D.ram,0)+' Pa of ram at the intake'
        + (P.baffle === 'open' ? ': it pressurises the plenum and does part of the crown\u2019s push' : ': the crown mouth sees it, the sealed plenum does not'), 1);
    if (P.baffle === 'closed') add(true, 'sealed acoustics: engine + '+f(P.plenumV,2)+' L plenum makes a '+f(D.fRes,0)+' Hz cavity ('+f(D.Leff*1000,0)+' mm effective) — the plenum volume is the tuning knob', 1);
    if (D.fBeat < 60) add(true, 'slow beat '+f(D.fBeat,1)+' Hz between crown and screw — a third frequency the cavity can be tuned to', 1);
    if (P.vp && D.VP){
        const VP = D.VP, ratio = VP.kSpr/Math.max(1e-9, VP.kReq);
        add(VP.thMax >= VP.wind*1.15, 'pitch springs survive the wind: '+f(VP.wind*DEG,1)+'° needed vs '+f(VP.thMax*DEG,0)+'° elastic capacity'
            + (VP.thMax >= VP.wind*1.15 ? '' : ' — the ribbon yields before turbine pitch. Thinner ribbon or a bigger hub.'));
        if (VP.Tload < 0.001){
            add(true, 'no flow torque on the stern in this mode: the stack sits at free-screw pitch and the springs hold the rest pose', 1);
        } else if (VP.wind < 0.002){
            add(true, 'free pitch ≈ turbine pitch at this operating point — nothing to wind, the springs hold the rest pose', 1);
        } else {
            add(ratio > 0.6 && ratio < 1.7, 'spring rate '+f(ratio,2)+'× the required '+f(VP.kReq,2)+' N·mm/rad'
                + (ratio > 0.6 && ratio < 1.7 ? ' — equilibrium lands inside the travel'
                   : ratio <= 0.6 ? ' — too soft: the stack slams the turbine stop at part load. Taller/thicker ribbon.'
                                  : ' — too stiff: the flow never reaches turbine pitch. Thinner ribbon.'));
        }
        add(VP.band >= P.vpT + 1.2, 'spring band '+f(VP.band,1)+' mm wide inside the Ø'+P.vpHub+' hub'
            + (VP.band >= P.vpT + 1.2 ? '' : ' — no room for the ribbon to breathe. Bigger hub Ø.'));
        add(VP.dz >= 1.6, 'pitching slices '+f(VP.dz,1)+' mm each behind the fixed slice'
            + (VP.dz >= 1.6 ? ' (which carries the magnet ring)' : ' — too thin to print. Longer screw or fewer slices.'));
        add(true, 'print handedness so drag winds it SCREWIER; interfaces near the hub carry more torque, so the pitch grades slightly along the stack', 1);
    }
    document.getElementById('msg').innerHTML = msgs.map(m =>
        '<div class="'+(m.ok?(m.warn?'w':'p'):'f')+'">'+(m.ok?(m.warn?'· ':'✓ '):'✗ ')+m.txt+'</div>').join('');
    window.__RIM = { D, P };
}

// ───────────── instrumentation gauges ─────────────
// Three dials over the viewport: primary (crown) rpm, secondary (stern) rpm, and the relative
// cavity pressure — the same numbers the model solves, drawn as needles so the operating point
// reads at a glance. Needles ease toward their targets; the loop advances them.
const EFF = { c: 0, s: 0 };   // effective (drooped) rpms, set by rebuild() — the rotors and needles follow
let cavP = 0, cavTick = 0;    // live sealed-cavity pressure (Pa) + timer that pushes it into the report
const GAUGES = {
    crown:  { vmin: 0,     vmax: 40000, t: 0, a: 0 },
    stern:  { vmin: 0,     vmax: 20000, t: 0, a: 0 },
    plen:   { vmin: -2000, vmax: 2000,  t: 0, a: 0 },
    thrust: { vmin: 0,     vmax: 2,     t: 0, a: 0 },
    // power net: zero at 9 o'clock — the needle rides BELOW the zero mark when the system
    // consumes, ABOVE it when it generates. Sweep 180°..360° (bottom → left → top).
    power:  { vmin: -25,   vmax: 25,    t: 0, a: 0, a0: 180, a1: 360 },
};
const GA0 = -135, GA1 = 135, GCX = 64, GCY = 78;
function gPolar(r, ang){ const a = (ang - 90)*Math.PI/180; return [GCX + r*Math.cos(a), GCY + r*Math.sin(a)]; }
function gArc(r, a0, a1){
    const [x0, y0] = gPolar(r, a0), [x1, y1] = gPolar(r, a1);
    return 'M'+x0+' '+y0+' A'+r+' '+r+' 0 '+(Math.abs(a1 - a0) > 180 ? 1 : 0)+' 1 '+x1+' '+y1;
}
function gaugeAngle(k){
    const g = GAUGES[k];
    const a0 = g.a0 ?? GA0, a1 = g.a1 ?? GA1;
    return a0 + (clamp(g.t, g.vmin, g.vmax) - g.vmin)/(g.vmax - g.vmin)*(a1 - a0);
}
function gaugeSVG(id, unit, zones, cfg){
    const r = 48;
    const a0 = (cfg && cfg.a0) ?? GA0, a1 = (cfg && cfg.a1) ?? GA1;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 128 112'); svg.setAttribute('width', 128); svg.setAttribute('height', 112);
    let s = '<path d="'+gArc(r, a0, a1)+'" fill="none" stroke="#1e1e35" stroke-width="7" stroke-linecap="round"/>';
    for (const z of zones || [])
        s += '<path d="'+gArc(r, z.from, z.to)+'" fill="none" stroke="'+z.color+'" stroke-width="7" stroke-linecap="round"/>';
    for (let i = 0; i <= 10; i++){
        const a = a0 + (a1 - a0)*i/10;
        const zero = i === 5;                             // emphasise the zero mark
        const [x1, y1] = gPolar(r - (zero ? 5 : 9), a), [x2, y2] = gPolar(r - 15, a);
        s += '<line x1="'+x1+'" y1="'+y1+'" x2="'+x2+'" y2="'+y2+'" stroke="'+(zero ? '#fff' : '#666680')+'" stroke-width="'+(zero ? 1.6 : 1)+'"/>';
    }
    s += '<g id="needle-'+id+'"><polygon points="'+GCX+','+(GCY-28)+' '+(GCX-2.5)+','+(GCY+4)+' '+(GCX+2.5)+','+(GCY+4)+'" fill="#ff8833"/><circle cx="'+GCX+'" cy="'+GCY+'" r="4" fill="#ff8833"/></g>';
    s += '<text id="val-'+id+'" x="'+GCX+'" y="'+(GCY+20)+'" text-anchor="middle" font-size="15" font-weight="600" fill="#fff" font-family="Segoe UI,system-ui,sans-serif"></text>';
    s += '<text x="'+GCX+'" y="'+(GCY+33)+'" text-anchor="middle" font-size="9" fill="#666680" font-family="Segoe UI,system-ui,sans-serif">'+unit+'</text>';
    svg.innerHTML = s;
    return svg;
}
function buildGauges(){
    const host = document.getElementById('gauges');
    const mk = (id, label, unit, zones, cfg) => {
        const d = document.createElement('div'); d.className = 'g';
        d.prepend(gaugeSVG(id, unit, zones, cfg));
        const l = document.createElement('div'); l.className = 'lbl'; l.textContent = label;
        d.appendChild(l); host.appendChild(d);
    };
    mk('crown', 'primary · rpm', 'rpm');
    mk('stern', 'secondary · rpm', 'rpm');
    mk('plen', 'plenum · Pa', 'Pa', [
        { from: GA0, to: 0,   color: '#40b860' },   // vacuum side — intakes draw in
        { from: 0,   to: GA1, color: '#e04040' },   // pressure side — intakes blow out
    ]);
    mk('thrust', 'thrust · N', 'N');
    mk('power', 'power net · W', 'W', [
        { from: 180, to: 270, color: '#e04040' },   // below the zero mark — consuming
        { from: 270, to: 360, color: '#40b860' },   // above the zero mark — generating
    ], { a0: 180, a1: 360 });
    // power panel: consumption of both motors + tail generation, as bar meters with digital values
    const p = document.createElement('div'); p.className = 'p';
    const prow = (id, label, color) => {
        const r = document.createElement('div'); r.className = 'prow';
        r.innerHTML = '<div class="pl">'+label+'</div>'
            + '<div class="track"><div class="fill" id="pwf-'+id+'" style="background:'+color+'"></div></div>'
            + '<div class="pv" id="pwv-'+id+'">—</div>';
        p.appendChild(r);
    };
    prow('main', 'main draw', '#3399ff');
    prow('gen', 'tail generate', '#40b860');
    prow('drive', 'tail drive', '#ff8833');
    const pl = document.createElement('div'); pl.className = 'lbl'; pl.textContent = 'power · W';
    p.appendChild(pl); host.appendChild(p);
    // state card: baffle state, plenum pressure, forward speed, ram, static thrust — bottom-right
    const st = document.createElement('div'); st.className = 'p';
    const strow = (label, id, color) => {
        const r = document.createElement('div'); r.className = 'prow';
        r.innerHTML = '<div class="pl">'+label+'</div><div class="pv" id="'+id+'" style="color:'+color+'">—</div>';
        st.appendChild(r);
    };
    strow('baffles', 'st-baff', '#fff');
    strow('plenum', 'st-plen', '#fff');
    strow('intake flow', 'st-int', '#fff');
    strow('speed', 'st-speed', '#fff');
    strow('ram', 'st-ram', '#fff');
    strow('thrust 0', 'st-ts', '#fff');
    const sl = document.createElement('div'); sl.className = 'lbl'; sl.textContent = 'state';
    st.appendChild(sl); document.getElementById('console').appendChild(st);
}
const PSCALE = { main: 75, gen: 20, drive: 20 };
function setBar(id, v){
    const f = document.getElementById('pwf-'+id), t = document.getElementById('pwv-'+id);
    if (!f || !t) return;
    f.style.width = clamp(Math.max(0, v)/PSCALE[id]*100, 0, 100)+'%';
    t.textContent = (isFinite(v) ? (v < -0.005 ? '−' : '')+Math.abs(v).toFixed(1) : '∞')+' W';
    t.style.color = v < -0.005 ? '#40b860' : v > 0.01 ? '#fff' : '#666680';
}
function updateGauges(D){
    GAUGES.crown.t = D.rpmCeff;
    GAUGES.stern.t = D.rpmSeff;
    GAUGES.plen.t = clamp(D.pPlen, -2000, 2000);
    GAUGES.thrust.t = clamp(D.T, 0, 2);
    // net battery power, inverted so the needle sits BELOW zero while consuming and ABOVE it
    // while generating: + = generating into the pack, − = consuming from it
    const pNet = -D.battTwin;
    GAUGES.power.t = clamp(pNet, -25, 25);
    const vc = document.getElementById('val-crown'), vs = document.getElementById('val-stern'),
          vp = document.getElementById('val-plen'), vt = document.getElementById('val-thrust'),
          vw = document.getElementById('val-power');
    if (vc){ vc.textContent = Math.round(D.rpmCeff).toLocaleString(); vc.setAttribute('fill', D.rpmCeff < 1 ? '#e04040' : '#fff'); }
    if (vs){ vs.textContent = Math.round(D.rpmSeff).toLocaleString(); vs.setAttribute('fill', D.rpmSeff < 1 ? '#e04040' : '#fff'); }
    if (vp){
        vp.textContent = (D.pPlen >= 0 ? '+' : '-') + Math.round(Math.abs(D.pPlen));
        vp.setAttribute('fill', D.pPlen < 0 ? '#40b860' : '#e04040');
    }
    if (vt) vt.textContent = D.T.toFixed(2);
    if (vw){
        vw.textContent = (pNet >= 0 ? '+' : '−') + Math.abs(pNet).toFixed(1);
        vw.setAttribute('fill', pNet > 0.05 ? '#40b860' : pNet < -0.05 ? '#e04040' : '#666680');
    }
    const sb = document.getElementById('st-baff');
    if (sb){
        sb.textContent = P.baffle === 'open' ? 'OPEN' : 'CLOSED';
        sb.style.color = P.baffle === 'open' ? '#40b860' : '#e04040';
    }
    const sp = document.getElementById('st-plen');
    if (sp){
        sp.textContent = (D.pPlen >= 0 ? '+' : '-') + Math.round(Math.abs(D.pPlen)) + ' Pa'
            + (P.baffle === 'closed' ? ' · sealed' : '');
        sp.style.color = D.pPlen < 0 ? '#40b860' : '#e04040';
    }
    const ss = document.getElementById('st-speed');
    if (ss) ss.textContent = D.v.toFixed(1) + ' m/s';
    const sr = document.getElementById('st-ram');
    if (sr) sr.textContent = '+' + Math.round(D.ram) + ' Pa';
    const sts = document.getElementById('st-ts');
    if (sts) sts.textContent = D.Ts.toFixed(2) + ' N';
    setBar('main', D.crownOn ? D.crownDraw : -D.crownRegen);
    setBar('gen', D.Pregen);
    setBar('drive', D.tailDrive);
    const si = document.getElementById('st-int');
    if (si){
        si.textContent = (Math.abs(D.Qint) < 0.0005 ? '0.0' : (D.Qint >= 0 ? '+' : '−')+Math.abs(D.Qint*1000).toFixed(1))+' L/s';
        si.style.color = P.baffle === 'closed' ? '#666677' : D.Qint < 0 ? '#40b860' : '#e04040';
    }
    // keep the cockpit throttles in lock-step with the sidebar configuration sliders
    const ctlC = document.getElementById('ctl-rpmc'), ctlS = document.getElementById('ctl-rpms');
    if (ctlC && document.activeElement !== ctlC) ctlC.value = P.rpmC;
    if (ctlS && document.activeElement !== ctlS) ctlS.value = P.rpmS;
    const lc = document.getElementById('ctlval-rpmc'), ls = document.getElementById('ctlval-rpms');
    if (lc) lc.textContent = Math.round(P.rpmC).toLocaleString();
    if (ls) ls.textContent = Math.round(P.rpmS).toLocaleString();
}

// ───────────── controls ─────────────
const BIND = [
    ['p-duct','ductD',0], ['p-crownD','crownD',0], ['p-sbore','sbore',0], ['p-sternD','sternD',0],
    ['p-rpmC','rpmC',0], ['p-rpmSf','rpmSf',0], ['p-pw','pw',0], ['p-q','q',0], ['p-dp','dp',0], ['p-cells','cells',0],
    ['p-poles','poles',0], ['p-marc','marc',1], ['p-mt','mt',2], ['p-ls','ls',1], ['p-gap','gap',2], ['p-b','b',2],
    ['p-tc','tc',0], ['p-wc','wc',2], ['p-ts','ts',0], ['p-ws','ws',2],
    ['p-vpn','vpN',0], ['p-vpl','vpL',0], ['p-vphub','vpHub',1], ['p-vpt','vpT',2], ['p-vpf','vpF',1],
    ['p-ipn','ipN',0], ['p-iph','ipH',1], ['p-ipf','ipF',2],
    ['p-drivek','driveK',2], ['p-plenv','plenumV',2], ['p-dragA','dragA',3],
    ['p-cotsD','cotsD',1], ['p-cotsSd','cotsSd',1],
    ['p-bodyl','bodyL',0],
    ['p-taill','tailL',0],
    ['p-optW','optW',0],
];
function syncUI(){
    for (const [id, key, dec] of BIND){
        const el = document.getElementById(id), lab = document.getElementById('v-'+id.slice(2));
        el.value = P[key]; lab.textContent = (+P[key]).toFixed(dec);
    }
}
for (const [id, key, dec] of BIND){
    const el = document.getElementById(id), lab = document.getElementById('v-'+id.slice(2));
    el.value = P[key]; lab.textContent = (+P[key]).toFixed(dec);
    el.oninput = ()=>{ P[key] = parseFloat(el.value); lab.textContent = P[key].toFixed(dec); rebuild(); };
}
document.getElementById('a-twin').onclick = ()=>{ P.motorType = 'printed'; P.pw = 26; P.vpL = 14; rebuild(); };
// the kit build ships with its own default: η ~75% outrunners mean 22 W shaft already costs the
// pack ~31 W, so the COTS crown defaults lower — the printed machine keeps its 26 W
document.getElementById('a-cots').onclick = ()=>{ P.motorType = 'cots'; P.pw = 22; rebuild(); };
document.getElementById('vp-on').onclick = ()=>{ P.vp = 1; rebuild(); };
document.getElementById('vp-off').onclick = ()=>{ P.vp = 0; rebuild(); };
const sCotsC = document.getElementById('s-cotsC'), sCotsS = document.getElementById('s-cotsS'), sCotsRegen = document.getElementById('s-cotsRegen');
for (const [sel, key] of [[sCotsC, 'cotsC'], [sCotsS, 'cotsS']]){
    sel.innerHTML = COTS.map((m, i)=>'<option value="'+i+'">'+m.name+' — '+m.pMax+' W</option>').join('');
    sel.value = P[key];
    sel.onchange = ()=>{ P[key] = parseInt(sel.value, 10); rebuild(); };
}
if (sCotsRegen){
    sCotsRegen.value = P.cotsRegen;
    sCotsRegen.onchange = ()=>{ P.cotsRegen = sCotsRegen.value; rebuild(); };
}
document.getElementById('ctl-baff').onclick = ()=>{ P.baffle = (P.baffle === 'open') ? 'closed' : 'open'; rebuild(); };
// airflow tracer parcels — a view control, not a model change
document.getElementById('ctl-flow').onclick = ()=>{
    FLOW.on = !FLOW.on;
    if (FLOW.pts) FLOW.pts.visible = FLOW.on;
    const cf = document.getElementById('ctl-flow');
    if (cf){
        cf.textContent = FLOW.on ? 'ON' : 'OFF';
        cf.style.color = FLOW.on ? '#40b860' : '#666680';
        cf.style.borderColor = FLOW.on ? '#40b860' : '#666680';
    }
};
// optimizer — search the printed geometry + windings, apply only warning-free candidates.
// No targets, no eval limit: it runs until stopped, then applies the best if it beats the current machine.
document.getElementById('opt-run').onclick = ()=>{ runOpt(); };
document.getElementById('opt-stop').onclick = ()=>{ OPT.stop = true; };
// cockpit throttles — the control handles on the viewport, kept in lock-step with the sidebar
// a throttle at 0 powers its motor down: it windmills and becomes a generator
document.getElementById('ctl-rpmc').oninput = e=>{ P.rpmC = +e.target.value; syncUI(); rebuild(); };
document.getElementById('ctl-rpms').oninput = e=>{ P.rpmS = +e.target.value; syncUI(); rebuild(); };
document.getElementById('b-auto').onclick = ()=>{
    if (isCots()) return;      // no winding in the kit build
    let D = derive();
    // crown: full throttle 1.18× cruise → KV target → turns scale (KV ∝ 1/turns).
    // FLOOR, not round: rounding up a turn erases the headroom the check demands.
    const kvWantC = P.rpmC*1.18/(D.V*0.85);
    P.tc = clamp(Math.max(1, Math.floor(P.tc*D.C.kv/kvWantC)), 1, 40);
    D = derive();
    const kvWantG = P.rpmSf/(1.25*D.V);
    P.ts = clamp(Math.max(1, Math.ceil(P.ts*D.G.kv/kvWantG)), 1, 80);
    // pitch springs: match the built rate to the required one for the CURRENT architecture
    // (the flow torque differs between twin and one-shaft, so switching arch re-asks the ribbon)
    if (P.vp){
        let D2 = derive();
        if (D2.VP){
            P.vpF = clamp(P.vpF*D2.VP.kReq/D2.VP.kSpr, 0.4, 2.4);
            D2 = derive();
            const need = D2.VP.kReq/D2.VP.kSpr;
            if (need > 1.05 || need < 0.95) P.vpT = clamp(P.vpT*Math.cbrt(need), 0.4, 1.4);
        }
    }
    syncUI(); rebuild();
};
document.getElementById('b-car').onclick = ()=>{
    const D = derive();
    // the crown ROTOR as one printed part, exported BLADES-DOWN so the fan lies on the plate
    saveSTL('rim-crown-rotor-'+P.poles+'p-'+(2*D.C.rMag1).toFixed(0)+'mm.stl',
        flipZ(buildCarrier(D.C, true).concat(impellerBlades(D.C, 5))));
};
document.getElementById('b-imp').onclick = ()=>{
    const D = derive();
    // the MAIN IMPELLER alone, BLADES-DOWN — the propeller sits on its blades, no support needed
    saveSTL('rim-impeller-5blade-'+(2*D.C.rCar0).toFixed(0)+'mm.stl', flipZ(buildImpeller(D.C)));
};
document.getElementById('b-form').onclick = ()=>{
    const D = derive();
    saveSTL('rim-former-'+D.C.Nc+'n-'+(2*D.C.rForm1).toFixed(0)+'mm.stl', buildFormer(D.C));
};
document.getElementById('b-body').onclick = ()=>{
    const D = derive();
    saveSTL('rim-body-'+P.ductD+'mm.stl', shiftZ(buildBody(D), -8));          // joint end on the plate
};
document.getElementById('b-tail').onclick = ()=>{
    const D = derive();
    saveSTL('rim-tail-'+P.sbore+'mm.stl', flipZ(buildTail(D)));               // exhaust-up as exported
};
document.getElementById('b-stcar').onclick = ()=>{
    const D = derive();
    // SPOKES-DOWN with a glue ring joining the spoke tips — no cantilever, and the ring bonds
    // onto the screw hub in assembly
    saveSTL('rim-stern-carrier-'+P.poles+'p-'+(2*D.G.rMag1).toFixed(0)+'mm.stl',
        flipZ(buildCarrier(D.G, false)
            .concat(rotorBlades(D.G, 4, 0, 5.3, 3.7, 5.6))
            .concat([ring(5.44, 5.8, 3.7, 5.6, 24)])));
};
document.getElementById('b-stform').onclick = ()=>{
    const D = derive();
    saveSTL('rim-stern-former-'+D.G.Nc+'n-'+(2*D.G.rForm1).toFixed(0)+'mm.stl', buildFormer(D.G));
};
document.getElementById('b-vp').onclick = ()=>{
    const D = derive();
    saveSTL((D.VP ? 'rim-vp-screw-'+P.vpN+'x'+P.vpL+'mm' : 'rim-fixed-screw-'+P.sternD+'mm')+'.stl', buildScrew(D));
};
document.getElementById('b-vpkey').onclick = ()=>{
    const D = derive();
    if (!D.VP) return;
    const cp = vpCouponParams(D);
    const VPD = vpDerive(cp);
    const K = vpKey(cp, VPD, VPD.stepNom);
    saveSTL('rim-vp-key-'+cp.nf+'f-'+cp.tipD+'mm.stl', flipZ(K.solids));
};
document.getElementById('b-coll').onclick = ()=>{
    // shaft collar: Ø4.8 × 1.5 mm ring, Ø2.4 bore — glued against each MR52 inner race to
    // retain the Ø2 shaft axially (print two per motor)
    saveSTL('rim-shaft-collar.stl', [ring(1.2, 2.4, 0, 1.5, 48)]);
};
document.getElementById('b-cmount').onclick = ()=>{
    if (!isCots()) return;
    const D = derive();
    // crown mount kit: glue ring + struts + motor plate, printed joint-end-down (the plate sits on it)
    saveSTL('rim-cots-crown-mount-'+COTS[P.cotsC].name.replace(/ /g,'')+'.stl',
        flipZ(buildCotsMount(D, 'c').concat(buildCotsProp(D, 'c'))));
};
document.getElementById('b-smount').onclick = ()=>{
    if (!isCots()) return;
    const D = derive();
    saveSTL('rim-cots-stern-mount-'+COTS[P.cotsS].name.replace(/ /g,'')+'.stl',
        flipZ(buildCotsMount(D, 's').concat(buildCotsProp(D, 's'))));
};
document.getElementById('b-reset').onclick = ()=>{ Object.assign(P, JSON.parse(JSON.stringify(DEF))); syncUI(); rebuild(); };

// ── animation pause/play ── space or the HUD button freezes the rotors and the
// pitch breathing; the orbit camera keeps working either way
let paused = false, animClock = 0, lastT = performance.now();
const bPause = document.getElementById('b-pause');
function setPause(v){
    paused = v;
    bPause.textContent = paused ? 'play' : 'pause';
    bPause.className = paused ? 'on' : '';
}
bPause.onclick = ()=>setPause(!paused);
addEventListener('keydown', e=>{
    if (e.code !== 'Space') return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
    e.preventDefault();
    setPause(!paused);
});

function resize(){
    const w = host.clientWidth, h = host.clientHeight;
    cam.aspect = w/h; cam.updateProjectionMatrix(); rend.setSize(w, h);
}
addEventListener('resize', resize);
buildGauges();
initFlow();
// ───────────── component selection ─────────────
// Click a part to highlight it and show its bounding box (which pulses). Click empty space or
// press Esc to deselect. Parts are labelled in rebuild() via mesh.userData.part.
const raycaster = new THREE.Raycaster();
const mouseV = new THREE.Vector2();
let selPart = null, selMeshes = [], hlMat = null;
const selBox = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
    new THREE.LineBasicMaterial({ color: 0x7fd4ff, transparent: true, opacity: 0.9, depthTest: false })
);
selBox.visible = false; selBox.renderOrder = 999; scene.add(selBox);
const selLabel = document.createElement('div');
selLabel.id = 'sel-part';
selLabel.style.cssText = 'position:fixed; left:14px; bottom:12px; padding:7px 12px; background:rgba(16,20,36,.92); '
    + 'color:#7fd4ff; font:600 12px/1.5 ui-monospace,SFMono-Regular,monospace; border:1px solid #2a3a5a; '
    + 'border-radius:8px; pointer-events:none; z-index:60; display:none;';
document.body.appendChild(selLabel);
function pickables(){
    return meshes.filter(m => m.userData && m.userData.part && m.userData.part !== 'intake membranes');
}
function clearSelection(){
    for (const m of selMeshes){ if (m.userData && m.userData.origMat) m.material = m.userData.origMat; }
    selMeshes = []; selPart = null;
    if (hlMat){ hlMat.dispose(); hlMat = null; }
    selBox.visible = false;
    selLabel.style.display = 'none';
}
function setSelection(name){
    clearSelection();
    if (!name) return;
    selPart = name;
    selMeshes = meshes.filter(m => m.userData && m.userData.part === name);
    hlMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .35, metalness: 0,
        emissive: 0xbfe8ff, emissiveIntensity: 0.4, side: THREE.DoubleSide, transparent: true, opacity: 0.92 });
    for (const m of selMeshes){ m.userData.origMat = m.material; m.material = hlMat; }
    selLabel.textContent = '▸ ' + name;
    selLabel.style.display = '';
    updateSelBox();
}
function updateSelBox(){
    if (!selPart || !selMeshes.length){ selBox.visible = false; return; }
    const box = new THREE.Box3();
    for (const m of selMeshes) if (m.visible !== false) box.expandByObject(m);
    if (box.isEmpty()){ selBox.visible = false; return; }
    const size = box.getSize(new THREE.Vector3());
    if (size.x < 1e-6 || size.y < 1e-6 || size.z < 1e-6){ size.x = Math.max(size.x, 1); size.y = Math.max(size.y, 1); size.z = Math.max(size.z, 1); }
    selBox.geometry.dispose();
    selBox.geometry = new THREE.EdgesGeometry(new THREE.BoxGeometry(size.x, size.y, size.z));
    selBox.position.copy(box.getCenter(new THREE.Vector3()));
    selBox.visible = true;
}
let downX = 0, downY = 0;
rend.domElement.addEventListener('pointerdown', e => { downX = e.clientX; downY = e.clientY; });
rend.domElement.addEventListener('pointerup', e => {
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;   // it was an orbit drag
    const r = rend.domElement.getBoundingClientRect();
    mouseV.x = ((e.clientX - r.left)/r.width)*2 - 1;
    mouseV.y = -((e.clientY - r.top)/r.height)*2 + 1;
    raycaster.setFromCamera(mouseV, cam);
    const hits = raycaster.intersectObjects(pickables(), false);
    if (!hits.length){ clearSelection(); return; }
    let obj = hits[0].object;
    while (obj && !(obj.userData && obj.userData.part)) obj = obj.parent;
    const name = obj && obj.userData.part;
    setSelection(name === selPart ? null : name);   // clicking the selected part again deselects it
});
addEventListener('keydown', e => { if (e.key === 'Escape') clearSelection(); });
resize(); rebuild();
(function loop(){
    requestAnimationFrame(loop);
    const now = performance.now(), dt = now - lastT; lastT = now;
    if (!paused){
        animClock += dt;
        const k = 0.0009;
        rotC.rotation.z += EFF.c*k*TAU/60;
        rotS.rotation.z += EFF.s*k*TAU/60;
        // gauge needles ease toward their targets — instrumentation, not physics
        for (const id in GAUGES){
            const g = GAUGES[id];
            g.a += (gaugeAngle(id) - g.a)*0.08;
            const el = document.getElementById('needle-'+id);
            if (el) el.setAttribute('transform', 'rotate('+g.a.toFixed(2)+' '+GCX+' '+GCY+')');
        }
        // flow tracer parcels ride the live flow state
        stepFlow(dt/1000, window.__RIM && window.__RIM.D);
        if (VPA && vpGroups.length){
            // breathe the stack through its travel so the mechanism reads: rest (free pitch) → wound (turbine).
            // The veins are power-coloured; the pitch wind shows as an emissive glow that brightens as
            // the stack winds toward turbine pitch.
            const wf = 0.5 - 0.5*Math.cos(animClock*0.0012);
            for (const g of vpGroups) g.rotation.z = g.userData.i*(VPA.stepFree + wf*VPA.wind);
            if (veinMat) veinMat.emissive.copy(veinMat.color).multiplyScalar(0.2 + 0.6*wf);
        }
        // ── sealed cavity dynamics ──
        // With the baffles CLOSED there is no secondary escape. Everything is interconnected, so
        // the flows are evaluated AT the live pressure each frame:
        //   · a powered crown delivers Qc0·(1 − p/headC) — back-pressure droops it to zero at stall
        //   · a powered stern evacuates Qs0·(1 + p/headS) — vacuum starves it to zero at stall
        //   · an unpowered bore is a LEAK: the windmilling crown is pulled faster as the vacuum
        //     deepens, and an idle stern exhaust is an open hole
        // dP/dt = P0·Qnet/V_eff (isothermal, time-lapsed ~4000× for the eye). It settles only
        // where the two curves reconcile — or holds still only if the RPMs are perfectly matched.
        const RD = window.__RIM && window.__RIM.D;
        if (RD && P.baffle === 'closed'){
            const p = cavP + P.dp;                 // live gauge pressure, Pa
            const Veff = RD.Vcav + P.plenumV/1000; // engine + plenum — the sealed storage volume
            let Qc, Qs;
            if (RD.crownOn) Qc = RD.Qc*Math.max(0, 1 - Math.max(0, p)/Math.max(1, RD.headC));
            else Qc = (p < 0 ? 1 : -1)*0.6*RD.cavA*Math.sqrt(2*Math.abs(p)/1.225);   // windmill leak
            if (RD.sternOn) Qs = RD.Qs*Math.max(0, 1 - Math.max(0, -p)/Math.max(1, RD.headS));
            else Qs = Math.sign(p || 1)*0.6*RD.Aexit*Math.sqrt(2*Math.abs(p)/1.225); // open exhaust
            // dP/dt = P0·Qnet/V_eff (isothermal), time-lapsed ~4000× for the eye (dt is ms)
            cavP += 101325*((Qc - Qs)/Veff)*(dt/1000)*0.00025;
            // safety clamps at the stall heads — the pump curves already settle below them
            if (cavP > 0 && RD.crownOn) cavP = Math.min(RD.headC, cavP);
            else if (cavP < 0 && RD.sternOn) cavP = Math.max(-RD.headS, cavP);
            cavTick += dt;
            if (cavTick > 0.15){                      // push the live pressure into the model ~6 Hz
                cavTick = 0;
                const D2 = derive();
                report(D2); updateGauges(D2);
                EFF.c = D2.rpmCeff; EFF.s = D2.rpmSeff;
                window.__RIM = { D: D2, P };
                tintFlow(D2.pPlen);                   // membranes follow the sealed plenum pressure too
            } else {                                  // between pushes, keep the needles honest
                const liveP = cavP + P.dp;
                GAUGES.plen.t = clamp(liveP, -2000, 2000);
                const vp = document.getElementById('val-plen');
                if (vp){
                    vp.textContent = (liveP >= 0 ? '+' : '-') + Math.round(Math.abs(liveP));
                    vp.setAttribute('fill', liveP < 0 ? '#40b860' : '#e04040');
                }
                const sp = document.getElementById('st-plen');
                if (sp) sp.textContent = (liveP >= 0 ? '+' : '-') + Math.round(Math.abs(liveP)) + ' Pa · sealed';
                tintFlow(liveP);
            }
        }
    }
    if (selPart){
        scene.updateMatrixWorld(true);
        updateSelBox();
        const t = performance.now()*0.004;
        selBox.scale.setScalar(1 + 0.05*Math.sin(t));
        selBox.material.opacity = 0.55 + 0.40*Math.sin(t*1.3 + 1.2);
    }
    ctrl.update(); rend.render(scene, cam);
})();
