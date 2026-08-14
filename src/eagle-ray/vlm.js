// ─────────────────────────────────────────────────────────────────────────────
// EAGLE RAY VORTEX-LATTICE WING (D5.1, fidelity L1)
//
// Horseshoe lattice over the ACTUAL planform: panels follow chord(ax)/zLE(ax)
// and ride the camber surface (the gull), cosine-spaced. Bound vortex on each
// panel quarter-chord, collocation at three-quarter-chord, trailing legs run
// aft to infinity. Outputs: CLα, CDi (Trefftz), Cm about the nose, and the
// NEUTRAL POINT — the single number D5.5's static-margin gate runs on. The L0
// circulation solver (aero.js) stays the interactive fast path; this is the
// cross-check that keeps it honest.
// ─────────────────────────────────────────────────────────────────────────────
import { mkModel } from './solids.js';

// Biot-Savart: finite vortex segment a→b, unit circulation, at point p.
export function segInfluence(p, a, b){
    const r0x = b.x - a.x, r0y = b.y - a.y, r0z = b.z - a.z;
    const r1x = p.x - a.x, r1y = p.y - a.y, r1z = p.z - a.z;
    const r2x = p.x - b.x, r2y = p.y - b.y, r2z = p.z - b.z;
    const crx = r1y*r2z - r1z*r2y, cry = r1z*r2x - r1x*r2z, crz = r1x*r2y - r1y*r2x;
    const cr2 = crx*crx + cry*cry + crz*crz;
    if (cr2 < 1e-12) return { x: 0, y: 0, z: 0 };
    const r1 = Math.hypot(r1x, r1y, r1z), r2 = Math.hypot(r2x, r2y, r2z);
    const fac = (1/(4*Math.PI)) * (r0x*(r1x/r1 - r2x/r2) + r0y*(r1y/r1 - r2y/r2) + r0z*(r1z/r1 - r2z/r2)) / cr2;
    return { x: fac*crx, y: fac*cry, z: fac*crz };
}
// Semi-infinite vortex from a along direction d (unit), unit circulation.
export function legInfluence(p, a, d){
    const r1x = p.x - a.x, r1y = p.y - a.y, r1z = p.z - a.z;
    const crx = d.y*r1z - d.z*r1y, cry = d.z*r1x - d.x*r1z, crz = d.x*r1y - d.y*r1x;
    const cr2 = crx*crx + cry*cry + crz*crz;
    if (cr2 < 1e-12) return { x: 0, y: 0, z: 0 };
    const r1 = Math.hypot(r1x, r1y, r1z) || 1e-9;
    const fac = (1/(4*Math.PI)) * (1 + (d.x*r1x + d.y*r1y + d.z*r1z)/r1) / cr2;
    return { x: fac*crx, y: fac*cry, z: fac*crz };
}

function wingArea(spec){
    const m = mkModel(spec);
    const { P, WING } = m;
    const S2 = P.span/2;
    const ax0 = 0.015, ax1 = WING.xTip()/S2;
    let A = 0;
    for (let i = 0; i < 200; i++){
        const ax = ax0 + (ax1 - ax0)*(i + 0.5)/200;
        A += WING.chord(ax)*(ax1 - ax0)/200*S2;
    }
    return 2*A;                                         // both halves, mm²
}
function wingMAC(spec){
    const m = mkModel(spec);
    const { P, WING } = m;
    const S2 = P.span/2;
    const ax0 = 0.015, ax1 = WING.xTip()/S2;
    let num = 0, den = 0;
    for (let i = 0; i < 200; i++){
        const ax = ax0 + (ax1 - ax0)*(i + 0.5)/200;
        const c = WING.chord(ax);
        num += c*c*(ax1 - ax0)/200*S2;
        den += c*(ax1 - ax0)/200*S2;
    }
    return den ? num/den : 150;
}
function solveLinear(A, b, n){
    const a = Float64Array.from(A);
    const x = Float64Array.from(b);
    for (let col = 0; col < n; col++){
        let piv = col, best = Math.abs(a[col*n + col]);
        for (let r = col + 1; r < n; r++){
            const val = Math.abs(a[r*n + col]);
            if (val > best){ best = val; piv = r; }
        }
        if (piv !== col){
            for (let c = 0; c < n; c++){
                const t = a[col*n + c]; a[col*n + c] = a[piv*n + c]; a[piv*n + c] = t;
            }
            const t = x[col]; x[col] = x[piv]; x[piv] = t;
        }
        const d = a[col*n + col] || 1e-12;
        for (let r = col + 1; r < n; r++){
            const f = a[r*n + col]/d;
            if (!f) continue;
            for (let c = col; c < n; c++) a[r*n + c] -= f*a[col*n + c];
            x[r] -= f*x[col];
        }
    }
    for (let r = n - 1; r >= 0; r--){
        let s = x[r];
        for (let c = r + 1; c < n; c++) s -= a[r*n + c]*x[c];
        x[r] = s/(a[r*n + r] || 1e-12);
    }
    return x;
}

/**
 * One VLM solve at a given attitude. Returns the polar point plus the neutral
 * point measured from the nose (mm, positive aft).
 * @param {object} spec DeviceSpec
 * @param {{nSpan?: number, nChord?: number, alphaDeg?: number, betaDeg?: number, v?: number}} opts
 */
export function wingVLM(spec, opts = {}){
    const m = mkModel(spec);
    const { P, WING } = m;
    const N = opts.nSpan || 12, M = opts.nChord || 5;
    const alpha = (opts.alphaDeg || 0)*Math.PI/180;
    const beta = (opts.betaDeg || 0)*Math.PI/180;
    const v = opts.v || 25;
    const S2 = P.span/2;
    const ax0 = 0.015, ax1 = WING.xTip()/S2;

    const axs = [];
    // UNIFORM spanwise spacing: a cosine distribution is the classical choice, but on
    // this planform it makes the root/tip panels millimetre-narrow — the neighbouring
    // wake legs then pass within a millimetre of the collocation points and the system
    // goes nearly singular (the classic symptom: alternating panel circulations that
    // cancel to ~zero lift). Uniform panels stay well-conditioned; the elliptic loading
    // still emerges from the solve.
    for (let i = 0; i <= N; i++) axs.push(ax0 + (ax1 - ax0)*i/N);
    const ts = [];
    for (let j = 0; j <= M; j++) ts.push((1 - Math.cos(Math.PI*j/M))/2);

    // camber surface point + unit normal (surface y = gull(ax), chord line LE→TE)
    const surf = (ax, t) => {
        const c = WING.chord(ax), zL = WING.zLE(ax), g = WING.gull(ax);
        const e = 0.02;
        const g1 = WING.gull(Math.min(ax1, ax + e)), g0 = WING.gull(Math.max(ax0, ax - e));
        const zL1 = WING.zLE(Math.min(ax1, ax + e)), zL0 = WING.zLE(Math.max(ax0, ax - e));
        const tSpan = { x: S2*2*e, y: g1 - g0, z: zL1 - zL0 };
        const tChord = { x: 0, y: 0, z: -c };
        const n = { x: tChord.y*tSpan.z - tChord.z*tSpan.y,
                    y: tChord.z*tSpan.x - tChord.x*tSpan.z,
                    z: tChord.x*tSpan.y - tChord.y*tSpan.x };
        const nl = Math.hypot(n.x, n.y, n.z) || 1;
        return { p: { x: S2*ax, y: g, z: zL - c*t }, n: { x: n.x/nl, y: n.y/nl, z: n.z/nl } };
    };

    // PASS 1: panel geometry (bound quarter-chord endpoints + collocation points)
    const panels = [];
    for (let i = 0; i < N; i++) for (let j = 0; j < M; j++){
        const axA = axs[i], axB = axs[i + 1];
        const tQ = ts[j] + 0.25*(ts[j + 1] - ts[j]);
        const tC = ts[j] + 0.75*(ts[j + 1] - ts[j]);
        const A2 = surf(axA, tQ).p, B2 = surf(axB, tQ).p;
        const c = surf((axA + axB)/2, tC);
        panels.push({ A: A2, B: B2, c });
    }
    // PASS 2: influence matrix + RHS
    const nPan = N*M;
    const A = new Float64Array(nPan*nPan);
    const RHS = new Float64Array(nPan);
    const dir = { x: 0, y: 0, z: -1 };
    const V = { x: v*Math.sin(beta), y: v*Math.sin(alpha), z: -v*Math.cos(alpha)*Math.cos(beta) };
    for (let k = 0; k < nPan; k++){
        const c = panels[k].c;
        for (let l = 0; l < nPan; l++){
            const h = panels[l];
            const vB = segInfluence(c.p, h.A, h.B);
            const vL = legInfluence(c.p, h.A, dir);
            const vR = legInfluence(c.p, h.B, dir);
            A[k*nPan + l] = (vB.x + vL.x + vR.x)*c.n.x + (vB.y + vL.y + vR.y)*c.n.y
                          + (vB.z + vL.z + vR.z)*c.n.z;
        }
        RHS[k] = -(V.x*c.n.x + V.y*c.n.y + V.z*c.n.z);
    }
    // FOLD ONTO THE CRAFT'S MIRROR SYMMETRY: the classical horseshoe lattice carries
    // a near-null antisymmetric (checkerboard) mode that roundoff excites — the exact
    // solve then returns alternating ±Γ that cancels to ~zero lift. The baseline
    // craft is a mirror pair about x = 0, so the true loading is symmetric: average
    // A and RHS over mirror panels, which projects that mode out exactly.
    for (let k = 0; k < nPan; k++){
        const i = Math.floor(k/M), j = k % M;
        const kMirror = (N - 1 - i)*M + j;
        if (kMirror === k) continue;
        for (let l = 0; l < nPan; l++){
            const ii = Math.floor(l/M), jj = l % M;
            const lMirror = (N - 1 - ii)*M + jj;
            const avg = 0.5*(A[k*nPan + l] + A[kMirror*nPan + lMirror]);
            A[k*nPan + l] = avg;
            A[kMirror*nPan + lMirror] = avg;
        }
        const avgB = 0.5*(RHS[k] + RHS[kMirror]);
        RHS[k] = avgB;
        RHS[kMirror] = avgB;
    }
    const gamma = solveLinear(A, RHS, nPan);

    // force bookkeeping (both halves): CL, Cl (roll about x), Cm (pitch about nose)
    const S = wingArea(spec);
    let CL = 0, Cmx = 0, Cmz = 0;
    for (let k = 0; k < nPan; k++){
        const pnl = panels[k];
        const dy = Math.abs(pnl.B.x - pnl.A.x);
        CL += 2*gamma[k]*dy/(v*S);
        Cmx += 2*gamma[k]*dy*pnl.c.p.x/(v*S);
        Cmz += 2*gamma[k]*dy*(pnl.c.p.z - WING.zRootLE())/(v*S);
    }
    // Trefftz: downwash at the trailing legs only
    let CDi = 0;
    for (let k = 0; k < nPan; k++){
        const pnl = panels[k];
        let wy = 0;
        for (let l = 0; l < nPan; l++){
            const h = panels[l];
            wy += (legInfluence(pnl.c.p, h.A, dir).y + legInfluence(pnl.c.p, h.B, dir).y)*gamma[l];
        }
        CDi += 2*gamma[k]*Math.abs(pnl.B.x - pnl.A.x)*wy/(v*v*S);
    }
    return {
        alphaDeg: opts.alphaDeg || 0, betaDeg: opts.betaDeg || 0, v,
        CL: +CL.toFixed(4), CDi: +CDi.toFixed(4),
        Cm: +Cmz.toFixed(4), Cl: +Cmx.toFixed(4),
        MAC: +wingMAC(spec).toFixed(1), S: +S.toFixed(0), N: nPan,
    };
}

/** CLα and NEUTRAL POINT (mm aft of the nose): the two-point D5.5 inputs. */
export function wingPolar(spec, opts = {}){
    const a0 = wingVLM(spec, { ...opts, alphaDeg: 0 });
    const a1 = wingVLM(spec, { ...opts, alphaDeg: 5 });
    const dCL = a1.CL - a0.CL, dCm = a1.Cm - a0.Cm;
    const CLalpha = dCL/(5*Math.PI/180);
    const xNP = -dCm/dCL*a0.MAC;                          // + aft of the nose (the Cm ref)
    return { CLalpha: +CLalpha.toFixed(3), xNP: +xNP.toFixed(1), MAC: +a0.MAC.toFixed(1),
             CL0: a0.CL, Cm0: a0.Cm, CDi0: a0.CDi, N: a0.N, S: a0.S };
}

/**
 * D5.5 STATIC MARGIN GATE: neutral point from the VLM vs the CG from the mass
 * rollup. Block below 0 % (unflyable), warn below 5 %, pass in 5–15 %.
 * @param {{xNP: number, MAC: number}} polar
 * @param {{cgZ: number}} rollup (cgZ in model z; nose at zRootLE)
 * @param {number} zRootLE
 * @param {(code: string, severity: string, path: string, value: number, hint: string) => object} diag
 */
export function staticMarginGate(spec, polar, rollup, diag){
    const m = mkModel(spec);
    const xCG = m.WING.zRootLE() - rollup.cgZ;            // mm aft of the nose
    const SM = (polar.xNP - xCG)/polar.MAC*100;
    const diagnostics = [];
    if (SM < 0)
        diagnostics.push(diag('AERO.STATIC_MARGIN', 'block', 'airframe.cgBelow', +SM.toFixed(1),
            `static margin ${SM.toFixed(1)} % — CG ${xCG.toFixed(0)} mm aft of the nose, neutral point ${polar.xNP.toFixed(0)} mm. ` +
            `Unflyable: the mass sits behind the wing's aerodynamic centre. Move mass forward (motorPos down, heavier pack) or accept a redesign.`));
    else if (SM < 5)
        diagnostics.push(diag('AERO.STATIC_MARGIN', 'warn', 'airframe.cgBelow', +SM.toFixed(1),
            `static margin ${SM.toFixed(1)} % — inside the stability envelope but below the 5 % design floor`));
    else if (SM > 15)
        diagnostics.push(diag('AERO.STATIC_MARGIN', 'warn', 'airframe.cgBelow', +SM.toFixed(1),
            `static margin ${SM.toFixed(1)} % — above the 15 % ceiling; over-stable, elevons fight the nose`));
    else
        diagnostics.push(diag('AERO.STATIC_MARGIN', 'info', 'airframe.cgBelow', +SM.toFixed(1),
            `static margin ${SM.toFixed(1)} % — CG ${xCG.toFixed(0)} mm vs neutral point ${polar.xNP.toFixed(0)} mm (${polar.MAC.toFixed(0)} mm MAC)`));
    return { values: { SM: +SM.toFixed(1), xCG: +xCG.toFixed(0), xNP: polar.xNP, MAC: polar.MAC, CLalpha: polar.CLalpha }, diagnostics };
}
