// tube-blank.js — the standardized cylindrical component blank + the universal twist joint.
//
// The whole engine is a tube of components, each one operating on the air as it passes through,
// each built on the SAME blank so every joint is identical. A component is a cylinder of wall with
// a twist SOCKET on one end (wide) and a twist PLUG on the other (narrow). The narrow end always
// enters the wide end — "narrow flares to wide" — so a component only fits its neighbour in the
// correct orientation, and every joint is the same joint.

import { getManifoldModule } from 'manifold-3d/lib/wasm.js';

const TAU = Math.PI * 2;

// Fuse a list of solids into ONE watertight 2-manifold. Returns { positions, indices } — a single
// mesh the slicer (or a renderer) treats as one unit. Caller must setWasmUrl() in the browser.
export async function unionSolids(solids){
    const wasm = await getManifoldModule();
    const { Manifold } = wasm;
    let u = null;
    for (const s of solids){
        const m = new Manifold({ numProp: 3, vertProperties: Float32Array.from(s.V), triVerts: Uint32Array.from(s.I) });
        u = u ? u.add(m) : m;
    }
    const mesh = u.getMesh();
    const nv = mesh.vertProperties.length / mesh.numProp;
    const positions = new Float32Array(nv * 3);
    for (let v = 0; v < nv; v++){
        positions[v*3] = mesh.vertProperties[v*mesh.numProp];
        positions[v*3+1] = mesh.vertProperties[v*mesh.numProp+1];
        positions[v*3+2] = mesh.vertProperties[v*mesh.numProp+2];
    }
    return { positions, indices: mesh.triVerts };
}

// ── minimal geometry kernels (the same closed sector/ring the motor app uses) ──
function solidVolume(s){
    const V = s.V, I = s.I;
    let v = 0;
    for (let t = 0; t < I.length; t += 3){
        const a = I[t]*3, b = I[t+1]*3, c = I[t+2]*3;
        v += (V[a]*(V[b+1]*V[c+2]-V[c+1]*V[b+2]) - V[a+1]*(V[b]*V[c+2]-V[c]*V[b+2]) + V[a+2]*(V[b]*V[c+1]-V[c]*V[b+1]))/6;
    }
    return v;
}
function fixWinding(s){
    if (solidVolume(s) < 0) for (let t = 0; t < s.I.length; t += 3){ const x = s.I[t+1]; s.I[t+1] = s.I[t+2]; s.I[t+2] = x; }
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
function shiftZ(solids, dz){
    for (const s of solids) for (let i = 2; i < s.V.length; i += 3) s.V[i] += dz;
    return solids;
}

// ── The universal cylindrical twist-lock ──
//
// The SOCKET (wide end) carries 3 helical ledges + stops on its bore wall; the PLUG (narrow end) is
// a spigot that clears the ledges and 3 lugs that ride under them. Twisting draws the joint tight
// and the helix self-locks. Every dimension keys off the bore radius, so the same joint serves any
// tube size. Axial layout is expressed relative to the JOINT PLANE (z=0): the receiver extends +z,
// the plug crosses the plane from -z.
export class TwistJoint {
    constructor(rI, opts = {}){
        this.rI = rI;                          // bore inner radius the joint lives in
        this.lead = opts.lead ?? 1.4;          // ledge protrusion into the bore (mm)
        this.clr = opts.clr ?? 0.2;            // plug↔ledge radial clearance (mm)
        this.spigotW = opts.spigotW ?? 1.3;    // spigot wall thickness (mm)
        this.slope = opts.slope ?? -0.48;      // helix mm/rad (negative = draws tight, self-locks)
        this.lugW = opts.lugW ?? 0.52;         // lug angular width (rad)
        this.lugOff = opts.lugOff ?? 0.35;     // lug azimuth offset (rad)
        this.n = opts.n ?? 3;                  // ledges / lugs
        this.spO = rI - this.lead - this.clr;  // spigot outer radius (clears the ledges)
    }

    // Receiver (wide): 3 helical ledges + stops on the bore wall. Anchored so the ledges sit just
    // inside the mouth (z 3.9..5.4) and the stops run down to z 1.2.
    socketSolids(){
        const out = [];
        for (let k = 0; k < this.n; k++){
            const a0 = k*TAU/this.n;
            // ledges/stops embed 0.3 mm into the wall (rI + 0.3) so they are a solid part of it
            out.push(sector(this.rI - this.lead, this.rI + 0.3, 3.9, 5.4, a0, a0 + 1.05, 12, this.slope));
            out.push(sector(this.rI - this.lead, this.rI + 0.3, 1.2, 5.4, a0 + 1.10, a0 + 1.22, 3));
        }
        return out;
    }

    // Male (narrow): spigot that clears the ledges, plus 3 lugs (with ramps) that ride under them.
    // Each piece overlaps the spigot by 0.5 mm (inner radius spO - 0.5) so they interpenetrate and
    // union cleanly — coincident faces at r = spO would leave a degenerate seam.
    plugSolids(){
        const out = [ring(this.spO - this.spigotW, this.spO, -2, 5.2, 96)];
        for (let k = 0; k < this.n; k++){
            const a0 = k*TAU/this.n + this.lugOff;
            out.push(sector(this.spO - 0.5, this.rI - 0.3, 2.2, 3.6, a0, a0 + this.lugW, 8));
            out.push(sector(this.spO - 0.5, this.rI - 0.3, 1.2, 2.2, a0, a0 + this.lugW, 4, 1.4));
        }
        return out;
    }

    // Engagement report — the numbers that must all be positive for the joint to close and lock.
    audit(){
        return {
            spigotClearance: +( (this.rI - this.lead) - this.spO ).toFixed(3),      // plug clears the ledges
            lugEngagement:   +( (this.rI - 0.3) - (this.rI - this.lead) ).toFixed(3), // radial lug↔ledge overlap
            dropInWindow:    +( (TAU/this.n - 1.05) - this.lugW ).toFixed(3),      // lug fits the gap between ledges
            helixBindDeg:    +( ((3.9 - 3.6) / -this.slope) * 180/Math.PI ).toFixed(1), // twist travel to lock
        };
    }
}

// ── The standardized cylindrical blank ──
//
// A tube of wall with a twist SOCKET on the +z end and a twist PLUG on the -z end. The first
// component in the tube leaves the plug off (head) and the last leaves the socket off (tail); both
// ends are otherwise identical for every component in between.
export class TubeBlank {
    constructor({ rO, length, wall = 1.2, joint, socket = true, plug = true }){
        this.rO = rO;
        this.length = length;
        this.wall = wall;
        this.rI = rO - wall;
        this.joint = joint ?? new TwistJoint(this.rI);
        this.hasSocket = socket;
        this.hasPlug = plug;
    }

    tube(){
        return [ring(this.rI, this.rO, 0, this.length, 72)];
    }

    solids(){
        const out = this.tube();
        if (this.hasPlug){
            // shoulder: the wall steps down to the spigot OD at the -z end, anchoring the male end.
            // Inner radius spO - 0.5 overlaps the spigot so the two interpenetrate and union cleanly.
            out.push(ring(this.joint.spO - 0.5, this.rO, 0, 2, 72));
            out.push(...this.joint.plugSolids());
        }
        if (this.hasSocket){
            // receiver lives in the top of the tube: shift so the ledges sit at z [length-1.5, length]
            out.push(...shiftZ(this.joint.socketSolids(), this.length - 5.4));
        }
        return out;
    }

    // The blank as ONE solid: all its solids fused into a single watertight 2-manifold.
    async solid(){
        return unionSolids(this.solids());
    }
}
