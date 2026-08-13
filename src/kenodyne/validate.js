// extracted from kenodyne2.html
import { clamp } from '../lib/math.js';
import { solidVolume, solidAABB, boxContains, boxesOverlap, voxelCells } from '../lib/solid.js';
import { unionSolids, meshAudit, csgNow } from '../lib/csg.js';
import { P } from './params.js';
import { lastLayout } from './state.js';
import { fitReadout } from './dom.js';
import { diag } from '../core/diagnostics.js';

// ───────────── STL ─────────────
// Print-readiness check: a part is only printable if every solid it is made of
// actually INTERSECTS its neighbours (overlapping volumes fuse in the slicer;
// touching-but-not-overlapping ones print as loose pieces — the failure that
// dropped the dome and the mount arms).
// opt.csg = { budgetMs, maxTris } tunes the union; opt.csg === false skips it and
// falls back to the per-solid + voxel-island checks this file used before CSG.
function validateParts(parts, opt){
    const msgs = [];
    const diags = [];
    const csgOpt = (opt && opt.csg) || {};
    const csgOff = opt && opt.csg === false;
    const csgDeadline = csgNow() + (csgOpt.totalMs || 30000);   // one wall-clock budget for the whole call
    for (const p of parts){
        const n = p.solids.length, bs = p.solids.map(solidAABB);
        let bad = 0, degen = 0, tris = 0;
        for (const s of p.solids){
            for (let i = 0; i < s.V.length; i++) if (!isFinite(s.V[i])){ bad++; break; }
            for (let i = 0; i < s.I.length; i += 3){
                tris++;
                const a = s.I[i]*3, b2 = s.I[i+1]*3, c = s.I[i+2]*3;
                const ux = s.V[b2]-s.V[a], uy = s.V[b2+1]-s.V[a+1], uz = s.V[b2+2]-s.V[a+2];
                const vx = s.V[c]-s.V[a], vy = s.V[c+1]-s.V[a+1], vz = s.V[c+2]-s.V[a+2];
                if (Math.hypot(uy*vz-uz*vy, uz*vx-ux*vz, ux*vy-uy*vx) < 1e-9) degen++;
            }
        }
        if (bad){
            const msg = '⚠ ' + p.name + ' STL: non-finite vertices (geometry blew up)';
            msgs.push(msg);
            diags.push(diag('STL.NONFINITE', 'block', p.name, null, msg));
            continue;
        }
        // ── BOOLEAN UNION ── the real audit: merge the pile into ONE body and hold
        // it to closed / single-shell / positive-volume. That subsumes the old
        // "does every solid interpenetrate a neighbour" question — material that
        // only touches leaves a second shell, material that misses leaves a third.
        const U = csgOff ? { ok: false, reason: 'CSG disabled' }
                         : unionSolids(p.solids, Object.assign({}, csgOpt, {
                               budgetMs: Math.min(csgOpt.budgetMs || 8000, Math.max(1, csgDeadline - csgNow())) }));
        p.csg = U;
        if (U.ok){
            const A = meshAudit(U.mesh);
            p.csgAudit = A;
            let vsum = 0;
            for (const s of p.solids) vsum += Math.abs(solidVolume(s));
            if (A.open){
                const msg = '⚠ ' + p.name + ' STL: ' + A.open + ' open edges after union — non-manifold; slicers drop or membrane those regions';
                msgs.push(msg);
                diags.push(diag('STL.OPEN_EDGES', 'block', p.name, A.open, msg));
            }
            if (A.shells > 1){
                const msg = '⚠ ' + p.name + ' STL: union left ' + A.shells + ' separate shells — they print loose (nothing overlaps enough to fuse)';
                msgs.push(msg);
                diags.push(diag('STL.SEPARATE_SHELLS', 'block', p.name, A.shells, msg));
            }
            if (!(A.vol > 0)){
                const msg = '⚠ ' + p.name + ' STL: unioned volume ' + A.vol.toFixed(1) + ' mm³ — inside-out';
                msgs.push(msg);
                diags.push(diag('STL.INSIDE_OUT', 'block', p.name, Math.round(A.vol*10)/10, msg));
            }
            // the merge can only ever REMOVE material: more volume out than in means
            // the boolean inverted a region instead of clipping it
            else if (A.vol > vsum*1.02){
                const msg = '⚠ ' + p.name + ' STL: union grew the volume ' + A.vol.toFixed(0) + ' > ' + vsum.toFixed(0) + ' mm³ — the boolean flipped a region';
                msgs.push(msg);
                diags.push(diag('STL.VOLUME_GREW', 'block', p.name, Math.round(A.vol*10)/10, msg));
            }
            // 4 faces on one edge is not a mesh bug — it is the mesh reporting honestly
            // that two features TOUCH along a line instead of overlapping. Slicers cope;
            // the part is still one closed body. But it is a weak joint, so say so.
            if (A.dup){
                const msg = p.name + ': ' + A.dup + ' edge' + (A.dup === 1 ? '' : 's')
                    + ' where 4 faces meet — two features touch along a line rather than interpenetrating; give them ≥ 0.6 mm of overlap';
                msgs.push(msg);
                diags.push(diag('STL.TOUCH_EDGE', 'warn', p.name, A.dup, msg));
            }
        } else {
            // FALLBACK (over budget / disabled): weld each solid by position (0.02 mm)
            // and demand every edge be used by exactly two opposite triangles
            let open = 0;
            for (const s of p.solids){
                const nv = s.V.length/3, remap = new Uint32Array(nv), wm = new Map();
                for (let vi = 0; vi < nv; vi++){
                    const key = Math.round(s.V[vi*3]*50) + ',' + Math.round(s.V[vi*3+1]*50) + ',' + Math.round(s.V[vi*3+2]*50);
                    const hit = wm.get(key);
                    if (hit === undefined){ wm.set(key, vi); remap[vi] = vi; } else remap[vi] = hit;
                }
                const em = new Map();
                for (let i = 0; i < s.I.length; i += 3){
                    const a = remap[s.I[i]], b = remap[s.I[i+1]], c = remap[s.I[i+2]];
                    if (a === b || b === c || a === c) continue;
                    for (const [p1, p2] of [[a,b],[b,c],[c,a]]){
                        const kk = Math.min(p1,p2)*2097152 + Math.max(p1,p2);
                        em.set(kk, (em.get(kk)||0) + (p1 < p2 ? 1 : -1));
                    }
                }
                for (const v of em.values()) if (v !== 0) open++;
            }
            if (open > 0){
                const msg = '⚠ ' + p.name + ' STL: ' + open + ' unmatched surface edges — non-manifold; slicers drop or membrane those regions';
                msgs.push(msg);
                diags.push(diag('STL.UNMATCHED_EDGES', 'block', p.name, open, msg));
            }
        }
        // layer continuity: every 0.25 mm slab of the part's height must contain
        // SOME triangle — an empty band is exactly the slicer's "empty layer" error
        {
            let mnZ = 1e9, mxZ = -1e9;
            for (const s of p.solids) for (let i = 2; i < s.V.length; i += 3){ if (s.V[i] < mnZ) mnZ = s.V[i]; if (s.V[i] > mxZ) mxZ = s.V[i]; }
            const NB = Math.max(1, Math.ceil((mxZ - mnZ)/0.25)), cov = new Uint16Array(NB);
            for (const s of p.solids) for (let t = 0; t < s.I.length; t += 3){
                let z0 = 1e9, z1 = -1e9;
                for (const vi of [s.I[t], s.I[t+1], s.I[t+2]]){ const z = s.V[vi*3+2] - mnZ; if (z < z0) z0 = z; if (z > z1) z1 = z; }
                for (let k = Math.max(0, Math.floor(z0/0.25)); k <= Math.min(NB-1, Math.floor(z1/0.25)); k++) cov[k]++;
            }
            let g0 = -1;
            for (let k = 0; k < NB; k++){
                if (cov[k] === 0 && g0 < 0) g0 = k;
                if ((cov[k] > 0 || k === NB-1) && g0 >= 0){
                    const msg = '⚠ ' + p.name + ' STL: EMPTY LAYERS at z ' + (mnZ + g0*0.25).toFixed(1) + '–' + (mnZ + k*0.25).toFixed(1) + ' mm — the part is split in two along the build direction';
                    msgs.push(msg);
                    diags.push(diag('STL.EMPTY_LAYERS', 'block', p.name, null, msg));
                    g0 = -1;
                }
            }
        }
        if (!U.ok){   // island check by voxel occupancy — only needed when the union did not run
        // cell size from a sample budget: total surface area / cell² ≈ 250k samples
        let area = 0;
        for (const s of p.solids) for (let i = 0; i < s.I.length; i += 3){
            const a = s.I[i]*3, b2 = s.I[i+1]*3, c = s.I[i+2]*3;
            const ux = s.V[b2]-s.V[a], uy = s.V[b2+1]-s.V[a+1], uz = s.V[b2+2]-s.V[a+2];
            const vx = s.V[c]-s.V[a], vy = s.V[c+1]-s.V[a+1], vz = s.V[c+2]-s.V[a+2];
            area += 0.5*Math.hypot(uy*vz-uz*vy, uz*vx-ux*vz, ux*vy-uy*vx);
        }
        const cell = clamp(Math.sqrt(area/250000)*1.4, 0.4, 1.5);
        const cells = p.solids.map(s => voxelCells(s, cell));
        const par = Array.from({length:n}, (_,i)=>i);
        const find = x => { while (par[x] !== x){ par[x] = par[par[x]]; x = par[x]; } return x; };
        for (let i = 0; i < n; i++) for (let j = i+1; j < n; j++){
            if (find(i) === find(j)) continue;
            let fused = boxContains(bs[i], bs[j]) || boxContains(bs[j], bs[i]);
            if (!fused && boxesOverlap(bs[i], bs[j])){
                const [small, big] = cells[i].size <= cells[j].size ? [cells[i], cells[j]] : [cells[j], cells[i]];
                let hits = 0;
                for (const k of small) if (big.has(k) && ++hits >= 2) break;
                fused = hits >= 2;
            }
            if (fused) par[find(i)] = find(j);
        }
        const roots = new Set();
        for (let i = 0; i < n; i++) roots.add(find(i));
        if (roots.size > 1){
            const msg = '⚠ ' + p.name + ' STL: ' + roots.size + ' disconnected islands — no shared material at ' + cell.toFixed(1) + ' mm; they print loose';
            msgs.push(msg);
            diags.push(diag('STL.DISCONNECTED', 'block', p.name, roots.size, msg));
        }
        }
        if (degen > Math.max(12, tris*0.01)){
            const msg = '⚠ ' + p.name + ' STL: ' + degen + ' degenerate triangles';
            msgs.push(msg);
            diags.push(diag('STL.DEGENERATE_TRIS', 'block', p.name, degen, msg));
        }
    }
    msgs.diags = diags;
    return msgs;
}
// the print-check is expensive — never on the rebuild path. It runs ~600 ms after
// the last slider event (or immediately on export) and caches against a signature.
const VALID = { msgs: [], diags: [], sig: '', t: 0, tag: '' };
function paramSig(){ return JSON.stringify(P); }
function scheduleValidate(parts){
    const sig = paramSig();
    if (sig === VALID.sig) return;
    clearTimeout(VALID.t);
    VALID.t = setTimeout(()=>{
      // A throwing validator used to report "all clean" by simply never finishing.
      // Anything it throws now lands in the status line and the console.
      try {
        VALID.sig = sig;
        // The big parts take seconds to union, and this runs on the main thread while the
        // user is still dragging sliders — so the live pass only takes the parts that
        // finish instantly. The authoritative audit is the one at export, on the exact
        // mesh that gets written.
        VALID.msgs = validateParts(parts, { csg: { budgetMs: 1200, totalMs: 3500, maxTris: 3000 } });
        VALID.diags = VALID.msgs.diags || [];
        const fell = parts.filter(p => p.csg && !p.csg.ok);
        VALID.tag = fell.length
            ? 'union audit deferred to export for ' + fell.map(p => p.name).join(', ')
            : 'union audit: every part is one closed body';
      } catch(e){
        VALID.msgs = ['⚠ MESH CHECK THREW: ' + e.message + ' — treat every "clean" result as unverified'];
        VALID.diags = [diag('VALIDATE.AUDIT_THREW', 'block', '', null, e.message)];
        VALID.tag = 'mesh check threw — see console';
        console.error('validateParts threw:', e);
      }
      const st = document.getElementById('status');
      if (st) st.textContent = st.textContent.split('  ·  ')[0] + '  ·  ' + VALID.tag;
      const w = document.getElementById('warn');
      const hard = VALID.msgs.filter(msg => msg.startsWith('⚠'));
      const notes = VALID.msgs.filter(msg => !msg.startsWith('⚠'));
      if (w && lastLayout) w.textContent = lastLayout.warn.concat(hard).join('  ·  ');
      const inf = document.getElementById('info');
      if (inf && lastLayout) inf.textContent = lastLayout.info.concat(notes).join('  ·  ');
      fitReadout(); requestAnimationFrame(fitReadout);
    }, 600);
}

export { validateParts, VALID, paramSig, scheduleValidate };
