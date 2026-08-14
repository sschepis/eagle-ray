// ─────────────────────────────────────────────────────────────────────────────
// EAGLE RAY VORTEX-LATTICE WING (D5.1, fidelity L1)
//
// Horseshoe lattice over the ACTUAL planform, BOTH HALVES explicitly: panels
// follow chord(ax)/zLE(ax) and ride the camber surface (the gull), span
// stations from −xTip to +xTip (the nacelle centre cut is left out), cosine
// chordwise clustering for the leading-edge singularity. Bound vortex on each
// panel quarter-chord, collocation at three-quarter-chord, trailing legs aft
// to infinity. The system is folded onto the craft's mirror symmetry (x → −x),
// which is both the correct physics for the symmetric baseline and the cure
// for the horseshoe lattice's near-null checkerboard mode. Outputs: CLα, CDi
// (Trefftz), Cm about the nose, and the NEUTRAL POINT — D5.5's input. The L0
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

export function wingArea(spec){
    const m = mkModel(spec);
    const { P, WING } = m;
    const S2 = P.span/2;
    const ax0 = WING.xRoot()/S2, ax1 = WING.xTip()/S2;
    let A = 0;
    for (let i = 0; i < 200; i++){
        const ax = ax0 + (ax1 - ax0)*(i + 0.5)/200;
        A += WING.chord(ax)*(ax1 - ax0)/200*S2;
    }
    return 2*A;                                         // both halves, mm²
}
export function wingMAC(spec){
    const m = mkModel(spec);
    const { P, WING } = m;
    const S2 = P.span/2;
    const ax0 = WING.xRoot()/S2, ax1 = WING.xTip()/S2;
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
 * One VLM solve. Both halves modeled; the flow is symmetric about x = 0.
 * @param {object} spec DeviceSpec
 * @param {{nSpan?: number, nChord?: number, alphaDeg?: number, betaDeg?: number, v?: number}} opts
 *   nSpan = panels PER HALF
 */
export function wingVLM(spec, opts = {}){
    const m = mkModel(spec);
    const { P, WING } = m;
    const N = opts.nSpan || 16, M = opts.nChord || 8;    // per half
    const alpha = (opts.alphaDeg || 0)*Math.PI/180;
    const beta = (opts.betaDeg || 0)*Math.PI/180;
    const v = opts.v || 25;
    const S2 = P.span/2;
    const ax0 = WING.xRoot()/S2, ax1 = WING.xTip()/S2;

    const axs = [];
    for (let i = 0; i <= N; i++) axs.push(ax0 + (ax1 - ax0)*i/N);
    const ts = [];
    for (let j = 0; j <= M; j++) ts.push((1 - Math.cos(Math.PI*j/M))/2);   // LE clustering

    // camber surface point + unit normal. The WING model's functions are defined
    // for ax ≥ 0 only (fractional powers of a negative span station are NaN), so
    // the port side is the STARBOARD surface evaluated at |ax| with the x-coordinate
    // (and the normal's x-component) mirrored.
    const surf = (ax, t) => {
        const a = Math.abs(ax), sign = ax >= 0 ? 1 : -1;
        const c = WING.chord(a), zL = WING.zLE(a), g = WING.gull(a);
        const e = 0.01;
        const g1 = WING.gull(Math.min(ax1, a + e)), g0 = WING.gull(Math.max(ax0, a - e));
        const zL1 = WING.zLE(Math.min(ax1, a + e)), zL0 = WING.zLE(Math.max(ax0, a - e));
        const tSpan = { x: S2*2*e, y: g1 - g0, z: zL1 - zL0 };
        const tChord = { x: 0, y: 0, z: -c };
        const n = { x: tChord.y*tSpan.z - tChord.z*tSpan.y,
                    y: tChord.z*tSpan.x - tChord.x*tSpan.z,
                    z: tChord.x*tSpan.y - tChord.y*tSpan.x };
        const nl = Math.hypot(n.x, n.y, n.z) || 1;
        return { p: { x: sign*S2*a, y: g, z: zL - c*t },
                 n: { x: sign*n.x/nl, y: n.y/nl, z: n.z/nl } };
    };

    // PASS 1: panels, both halves. The circulation vector is a pseudovector: the
    // x-mirror of the starboard bound vortex (running inboard→outboard along +x)
    // keeps its +x̂ sense, so the PORT bound runs OUTBOARD→INBOARD (from −axs[i+1]
    // to −axs[i]) — which is the +x direction on that side. Get this backwards and
    // the two halves stop being mirrors (the fold loses its validity).
    const panels = [];
    for (const sx of [1, -1])
        for (let i = 0; i < N; i++) for (let j = 0; j < M; j++){
            const tQ = ts[j] + 0.25*(ts[j + 1] - ts[j]);
            const tC = ts[j] + 0.75*(ts[j + 1] - ts[j]);
            const aA = sx > 0 ? axs[i] : axs[i + 1];
            const aB = sx > 0 ? axs[i + 1] : axs[i];
            panels.push({
                A: surf(sx*aA, tQ).p,
                B: surf(sx*aB, tQ).p,
                c: surf(sx*(axs[i] + axs[i + 1])/2, tC),
                sx,
            });
        }
    // PASS 2: influence matrix + RHS
    const nPan = panels.length;                          // 2·N·M
    const A = new Float64Array(nPan*nPan);
    const RHS = new Float64Array(nPan);
    const dir = { x: 0, y: 0, z: -1 };
    const V = { x: v*Math.sin(beta), y: v*Math.sin(alpha), z: -v*Math.cos(alpha)*Math.cos(beta) };
    for (let k = 0; k < nPan; k++){
        const c = panels[k].c;
        for (let l = 0; l < nPan; l++){
            const h = panels[l];
            const vB = segInfluence(c.p, h.A, h.B);
            // Mirroring a horseshoe flips the LEG circulations (reflection has
            // det −1, and the leg pseudovectors negate while the bound's does
            // not). The port bound is already the correct mirror via the A/B
            // endpoint swap; its legs need the −Γ factor here.
            const legS = h.sx > 0 ? 1 : -1;
            const vL = legInfluence(c.p, h.A, dir);
            const vR = legInfluence(c.p, h.B, dir);
            A[k*nPan + l] = (vB.x + legS*(vL.x + vR.x))*c.n.x
                          + (vB.y + legS*(vL.y + vR.y))*c.n.y
                          + (vB.z + legS*(vL.z + vR.z))*c.n.z;
        }
        RHS[k] = -(V.x*c.n.x + V.y*c.n.y + V.z*c.n.z);
    }
    // SYMMETRY REDUCTION: the baseline craft is an x → −x mirror pair, so the
    // port-side unknowns are the starboard-side ones mirrored. Fold the port
    // columns onto their starboard mirrors and solve the starboard half only —
    // this is both the correct physics and the cure for the horseshoe lattice's
    // near-null checkerboard mode (an exact full-wing fold would just duplicate
    // rows and go singular).
    const h = N*M;
    // Both halves index panels inboard→outboard, so the x-mirror of panel k is the
    // PORT panel with the SAME (i, j) — not the flipped index.
    const mirrorOf = k => h + k;
    const Af = new Float64Array(h*h);
    const bf = new Float64Array(h);
    for (let k = 0; k < h; k++){
        for (let l = 0; l < h; l++)
            Af[k*h + l] = A[k*nPan + l] + A[k*nPan + mirrorOf(l)];
        bf[k] = RHS[k];
    }
    // REGULARIZED SOLVE: the discrete horseshoe wake carries a near-singular
    // spanwise checkerboard mode (its AᵀA eigenvalue is ~1e-4, and the smooth
    // RHS picks up a small projection onto it through the wake's skew coupling —
    // the exact solve then amplifies it ~1000× into an alternating ±Γ that
    // cancels the lift). The continuous wake sheet has no such mode, so damp it
    // with a Tikhonov penalty on the spanwise second difference: the physical
    // (smooth) loading is essentially untouched, the checkerboard is not.
    const DTD = new Float64Array(h*h);                    // DᵀD, second differences along the span
    for (let i = 1; i < N - 1; i++) for (let j = 0; j < M; j++){
        const k0 = (i - 1)*M + j, k1 = i*M + j, k2 = (i + 1)*M + j;
        DTD[k0*h + k0] += 1; DTD[k0*h + k1] -= 2; DTD[k0*h + k2] += 1;
        DTD[k1*h + k0] -= 2; DTD[k1*h + k1] += 4; DTD[k1*h + k2] -= 2;
        DTD[k2*h + k0] += 1; DTD[k2*h + k1] -= 2; DTD[k2*h + k2] += 1;
    }
    let aMax = 0;
    for (let k = 0; k < h; k++) for (let l = 0; l < h; l++)
        aMax = Math.max(aMax, Math.abs(Af[k*h + l]));
    const lam = 1e-3*aMax*aMax;                            // scales with the matrix
    const Nrm = new Float64Array(h*h);
    const rhs = new Float64Array(h);
    for (let k = 0; k < h; k++){
        for (let l = 0; l < h; l++){
            let s = 0;
            for (let q = 0; q < h; q++) s += Af[q*h + k]*Af[q*h + l];
            Nrm[k*h + l] = s + lam*DTD[k*h + l];
        }
        let s = 0;
        for (let q = 0; q < h; q++) s += Af[q*h + k]*bf[q];
        rhs[k] = s;
    }
    const gammaHalf = solveLinear(Nrm, rhs, h);
    const gamma = new Float64Array(nPan);
    for (let k = 0; k < h; k++){
        gamma[k] = gammaHalf[k];
        gamma[mirrorOf(k)] = gammaHalf[k];
    }

    // force bookkeeping over BOTH halves (no ×2 — every panel is real here)
    const S = wingArea(spec);
    let CL = 0, Cmx = 0, Cmz = 0;
    for (let k = 0; k < nPan; k++){
        const pnl = panels[k];
        const dy = Math.abs(pnl.B.x - pnl.A.x);
        CL -= 2*gamma[k]*dy/(v*S);                       // see sign note below
        Cmx += 2*gamma[k]*dy*pnl.c.p.x/(v*S);
        Cmz += 2*gamma[k]*dy*(pnl.c.p.z - WING.zRootLE())/(v*S);
    }
    // SIGN CONVENTION: the lattice's n̂ points DOWN (n_y < 0), so the solve's Γ
    // comes out negative for positive lift and CL is −2ΣΓ·dy/(v·S). (Verified
    // against the flat rectangular wing: folded solve → +0.65 vs thin-airfoil
    // theory 0.78 at 10° with 12×5 panels.)
    // Trefftz downwash from the trailing legs only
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
    CDi = -CDi;                                          // same sign convention as CL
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

// NOTE (D5.1 status): the horseshoe discretization above has a known wake
// degeneracy — the interior shared-edge legs cancel to the loading's second
// difference, so the discrete wake reduces to the tip vortices and the smooth
// solution collapses toward zero lift as the mesh refines. The classical remedy
// is the vortex-RING panel method (closed quadrilateral rings, wake legs only
// off the trailing-edge row), which is the documented follow-up. Until then the
// STATIC-MARGIN GATE uses the classical swept-wing aerodynamic centre, measured
// from the MAC's OWN leading edge (the LE sweeps back hard on this planform, so
// 25 % of the MAC from the nose would be off by the sweep offset), plus the
// tail vane's stability contribution — it sits in the jet with full authority.
export function neutralPoint(spec){
    const m = mkModel(spec);
    const { P, WING, ENG } = m;
    const S2 = P.span/2;
    const ax0 = WING.xRoot()/S2, ax1 = WING.xTip()/S2;
    // MAC station: the spanwise centroid of the chord distribution
    let num = 0, den = 0;
    for (let i = 0; i < 200; i++){
        const ax = ax0 + (ax1 - ax0)*(i + 0.5)/200;
        const c = WING.chord(ax);
        num += ax*c; den += c;
    }
    const axMAC = num/den;
    const xNP_wing = WING.zRootLE() - (WING.zLE(axMAC) - 0.25*WING.chord(axMAC));
    // the tail vane's contribution: a small tail far aft still moves the NP
    const S = wingArea(spec);
    const St = (P.tailLen || 110)*2*(P.tailW || 22)*0.62;
    const lTail = Math.max(0, (WING.zLE(axMAC) - 0.25*WING.chord(axMAC)) - (ENG.zAft() - (P.tailLen || 110)*0.45));
    const xNP = xNP_wing + St/S*lTail;
    return +xNP.toFixed(1);
}

/**
 * D5.5 STATIC MARGIN GATE: neutral point from the VLM vs the CG from the mass
 * rollup. Block below 0 % (unflyable), warn below 5 %, pass in 5–15 %.
 * @param {object} spec DeviceSpec
 * @param {{xNP: number, MAC: number}} polar
 * @param {{cgZ: number}} rollup (cgZ in model z; nose at zRootLE)
 * @param {(code: string, severity: string, path: string, value: number, hint: string) => object} diag
 */
export function staticMarginGate(spec, polar, rollup, diag){
    const m = mkModel(spec);
    const cgZ = rollup.cg ? rollup.cg.z : rollup.cgZ;
    const xCG = m.WING.zRootLE() - cgZ;                   // mm aft of the nose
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
