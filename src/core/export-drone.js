// ─────────────────────────────────────────────────────────────────────────────
// Headless whole-drone exporter (Step 4, first increment).
//
//   motor    — the kenodyne pipeline: P cloned from defaults (never mutated) →
//              computeLayout → buildBody → validateParts({csg:false}) → STL/3MF
//   airframe — src/eagle-ray/solids.js buildAirframeParts → STL/3MF, each part
//              verified watertight through manifold-3d (status/volume/genus)
//   summary  — out/<dir>/summary.json: per-part name/solidCount/volumeMm3
//              (lib/solid solidVolume) + manifold audit + motor layout diags
//              and operating-point numbers
//
// Runnable: node src/core/export-drone.js <spec.json>
// No DOM. THREE is only pulled in transitively by src/core/convert.js for the
// optional 3MF serialization — this module itself never touches it.
// ─────────────────────────────────────────────────────────────────────────────
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { getManifoldModule } from 'manifold-3d/lib/wasm.js';
import { buildSTLBuffer } from '../lib/stl.js';
import { solidVolume } from '../lib/solid.js';
import { unionSolidsManifold, solidsToJscad, jscadTo3MF } from './convert.js';
import { buildAirframeParts } from '../eagle-ray/solids.js';

/**
 * Build and export the whole drone (motor kit + airframe print parts) from a
 * DeviceSpec. Writes STL (and optionally 3MF) files plus a summary.json, and
 * returns the written paths and the summary record.
 * @param {object} spec - DeviceSpec
 * @param {{outDir?: string, stl?: boolean, m3f?: boolean}} [opts]
 * @returns {Promise<{written: string[], summary: {motorParts: object[], airframeParts: object[], diags: object[], opPoint: object|null}}>}
 */
export async function exportDevice(spec, { outDir = 'out', stl = true, m3f = false } = {}){
    const motorDir = join(outDir, 'motor');
    const frameDir = join(outDir, 'airframe');
    await mkdir(motorDir, { recursive: true });
    await mkdir(frameDir, { recursive: true });

    const written = [];
    const diags = [];
    const motorParts = [];
    const airframeParts = [];
    let opPoint = null;

    // ───────────── MOTOR (kenodyne pipeline; the defaults P is never mutated) ─────────────
    const { P: kP } = await import('../kenodyne/params.js');
    const { computeLayout } = await import('../kenodyne/layout.js');
    const { buildBody } = await import('../kenodyne/body.js');
    const { validateParts } = await import('../kenodyne/validate.js');
    const Pm = Object.assign({}, kP, (spec && spec.motor) || {});
    const L = computeLayout(Pm);
    const kParts = buildBody(Pm, L);
    const printMsgs = validateParts(kParts, { csg: false });
    for (const m of printMsgs) diags.push({ severity: m.startsWith('⚠') ? 'warn' : 'info', source: 'motor.print', text: m });
    for (const m of (L.warn || [])) diags.push({ severity: 'warn', source: 'motor.layout', text: m });
    for (const m of (L.info || [])) diags.push({ severity: 'info', source: 'motor.layout', text: m });
    opPoint = {
        Q_L_s: +((L.Q ?? 0) * 1000).toFixed(2),
        dpCore_Pa: +(L.dpCore ?? 0).toFixed(1),
        dpOp_Pa: +(L.dpOp ?? 0).toFixed(1),
        impPower_W: +(L.impPowerW ?? 0).toFixed(1),
        thrust_g: +(L.propTEffG ?? 0).toFixed(1),
        suction_g: +((L.suctionN ?? 0) / 9.81e-3).toFixed(1),
        impRpm: Pm.impRpm,
        choke: +(L.choke ?? 0).toFixed(3),
    };
    for (const p of kParts){
        const files = [];
        if (stl){
            const f = join(motorDir, `${p.name}.stl`);
            await writeFile(f, Buffer.from(buildSTLBuffer([{ name: p.name, solids: p.solids }]).buf));
            files.push(f);
        }
        if (m3f){
            const f = join(motorDir, `${p.name}.3mf`);
            const bytes = await jscadTo3MF(solidsToJscad(p.solids));
            await writeFile(f, typeof bytes === 'string' ? bytes : Buffer.from(bytes));
            files.push(f);
        }
        written.push(...files);
        let v = 0;
        for (const s of p.solids) v += Math.abs(solidVolume(s));
        motorParts.push({ name: p.name, solidCount: p.solids.length, volumeMm3: +v.toFixed(1), files });
    }

    // ───────────── AIRFRAME (eagle-ray solids) ─────────────
    // Every part is audited through manifold-3d before anything is written:
    // unionSolidsManifold throws unless each solid is a watertight 2-manifold
    // with status NoError; the genus is read off the unioned Manifold.
    const wasm = await getManifoldModule();
    for (const p of buildAirframeParts(spec)){
        const union = await unionSolidsManifold(p.solids);
        let mm = null;
        for (const s of p.solids){
            const m = new wasm.Manifold({
                numProp: 3,
                vertProperties: Float32Array.from(s.V),
                triVerts: Uint32Array.from(s.I),
            });
            mm = mm ? mm.add(m) : m;
        }
        const status = mm ? String(mm.status()) : 'unknown';
        const genus = mm ? mm.genus() : null;
        const files = [];
        if (stl){
            const f = join(frameDir, `${p.name}.stl`);
            await writeFile(f, Buffer.from(buildSTLBuffer([{ name: p.name, solids: p.solids }]).buf));
            files.push(f);
        }
        if (m3f){
            const f = join(frameDir, `${p.name}.3mf`);
            const bytes = await jscadTo3MF(solidsToJscad(p.solids));
            await writeFile(f, typeof bytes === 'string' ? bytes : Buffer.from(bytes));
            files.push(f);
        }
        written.push(...files);
        let v = 0;
        for (const s of p.solids) v += Math.abs(solidVolume(s));
        airframeParts.push({
            name: p.name, solidCount: p.solids.length, volumeMm3: +v.toFixed(1),
            manifold: { status, volumeMm3: +union.volume.toFixed(1), genus }, files,
        });
        console.log(`airframe/${p.name}: manifold ${status} · union volume ${union.volume.toFixed(1)} mm³ · genus ${genus}`);
    }

    const summary = { motorParts, airframeParts, diags, opPoint };
    const summaryPath = join(outDir, 'summary.json');
    await writeFile(summaryPath, JSON.stringify({
        specVersion: (spec && spec.specVersion) ?? null,
        opPoint, diags, motorParts, airframeParts,
    }, null, 2) + '\n');
    written.push(summaryPath);

    return { written, summary };
}

const isMain = process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);
if (isMain){
    const specPath = process.argv[2];
    if (!specPath){
        console.error('usage: node src/core/export-drone.js <spec.json>');
        process.exit(2);
    }
    try {
        const { readFile } = await import('node:fs/promises');
        const spec = JSON.parse(await readFile(specPath, 'utf8'));
        const res = await exportDevice(spec);
        console.log(`export: wrote ${res.written.length} file(s)`);
        for (const w of res.written) console.log(`  ${w}`);
    } catch (e){
        console.error(`export failed: ${e.message}`);
        process.exit(1);
    }
}
