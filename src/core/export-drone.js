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
import { massRollup, cgGate } from '../eagle-ray/mass.js';
import { wingStructureCheck, ductHealthCheck } from '../eagle-ray/structure.js';
import { flapKinematicsCheck, vaneActuationCheck, elevonActuationCheck } from '../eagle-ray/kinematics.js';
import { wiringCheck } from '../eagle-ray/wiring.js';
import { neutralPoint, wingMAC, staticMarginGate } from '../eagle-ray/vlm.js';
import { ductLossCheck, intakeAudit } from '../eagle-ray/windtunnel.js';
import { diag } from '../core/diagnostics.js';
import { writeKit } from './kit.js';

/**
 * Build and export the whole drone (motor kit + airframe print parts) from a
 * DeviceSpec. Writes STL (and optionally 3MF) files plus a summary.json, and
 * returns the written paths and the summary record.
 * @param {object} spec - DeviceSpec
 * @param {{outDir?: string, stl?: boolean, m3f?: boolean, single?: boolean}} [opts]
 * @returns {Promise<{written: string[], summary: {motorParts: object[], airframeParts: object[], diags: object[], opPoint: object|null}}>}
 */
export async function exportDevice(spec, { outDir = 'out', stl = true, m3f = false, single = false, kit = false } = {}){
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
    const airframePartsList = buildAirframeParts(spec);
    // ───────────── WHOLE-CRAFT UNION (D3.5): the printed parts overlap at their
    // design mates, so per-part volumes double-count — the printed MASS is the
    // union's, computed here (also reused by the --single assembly below) ─────────────
    const allAirframeSolids = [];
    for (const p of airframePartsList) for (const s of p.solids) allAirframeSolids.push(s);
    let unionAcc = null;
    {
        const ms = allAirframeSolids.map(s => new wasm.Manifold({
            numProp: 3,
            vertProperties: Float32Array.from(s.V),
            triVerts: Uint32Array.from(s.I),
        }));
        // batched compose: one boolean pass over the whole set — the chained add()
        // is quadratic in part count and minutes-slow at ~200 solids
        unionAcc = wasm.Manifold.compose ? wasm.Manifold.compose(ms) : ms[0];
        if (!wasm.Manifold.compose) for (let i = 1; i < ms.length; i++) unionAcc = unionAcc.add(ms[i]);
    }
    const unionMesh = unionAcc.getMesh();
    const uPos = unionMesh.vertProperties;
    let uCx = 0, uCy = 0, uCz = 0;
    const nvU = uPos.length/unionMesh.numProp;
    for (let v = 0; v < nvU; v++){
        uCx += uPos[v*unionMesh.numProp];
        uCy += uPos[v*unionMesh.numProp + 1];
        uCz += uPos[v*unionMesh.numProp + 2];
    }
    uCx /= nvU; uCy /= nvU; uCz /= nvU;                    // vertex centroid: L0 stand-in
    // ───────────── MASS & CG ROLLUP (D3.3/D3.5): solve the battery position, then
    // rebuild the battery-bay at the solved z so the printed part IS the solved one ─────────────
    const rollup = massRollup(spec, { parts: airframePartsList,
                                      printedVolumeMm3: unionAcc.volume(),
                                      printedCg: { x: uCx, y: uCy, z: uCz } });
    const baySpec = { ...spec, airframe: { ...(spec.airframe || {}), batteryZ: rollup.batteryZ } };
    const baySolids = buildAirframeParts(baySpec).find(p => p.name === 'battery-bay').solids;
    airframePartsList.find(p => p.name === 'battery-bay').solids = baySolids;
    const cg = cgGate(spec, rollup);
    for (const d of cg.diagnostics)
        diags.push({ severity: d.severity, source: 'airframe.mass', text: `${d.code}: ${d.hint}` });
    console.log(`mass: ${rollup.totalMassG} g · CG ${rollup.cg.z} mm (target ${rollup.targetZ}) · ` +
                `battery at z ${rollup.batteryZ} mm · ${rollup.reachable ? 'in-envelope' : 'CLAMPED'}`);

    // ───────────── SINGLE-SOLID ASSEMBLY (optional): the whole craft as one STL ─────────────
    // The union already exists from the mass rollup above (computed BEFORE the audit:
    // the audit's ~200 intermediate Manifolds would otherwise exhaust the wasm heap
    // first). Fallback: one file with all parts as separate solids, which still meets
    // the single-file request.
    if (single && allAirframeSolids.length){
        const onePath = join(outDir, 'eagle-ray-single.stl');
        try {
            const nv = unionMesh.vertProperties.length/unionMesh.numProp;
            const pos = new Float32Array(nv*3);
            for (let v = 0; v < nv; v++){
                pos[v*3] = unionMesh.vertProperties[v*unionMesh.numProp];
                pos[v*3 + 1] = unionMesh.vertProperties[v*unionMesh.numProp + 1];
                pos[v*3 + 2] = unionMesh.vertProperties[v*unionMesh.numProp + 2];
            }
            await writeFile(onePath, Buffer.from(buildSTLBuffer([{
                name: 'eagle-ray', solids: [{ V: pos, I: unionMesh.triVerts }],
            }]).buf));
            console.log(`single: whole craft boolean-unioned · ${unionAcc.volume().toFixed(1)} mm³ · ${unionAcc.numTri()} triangles · → ${onePath}`);
        } catch (e){
            await writeFile(onePath, Buffer.from(buildSTLBuffer([{
                name: 'eagle-ray', solids: allAirframeSolids,
            }]).buf));
            console.warn(`single: boolean union failed (${e.message}) — wrote the un-unionised multi-solid file`);
        }
        written.push(onePath);
    }

    for (const p of airframePartsList){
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

    // ───────────── STRUCTURE (L0 wing-skin margins, D1.5) ─────────────
    const structure = wingStructureCheck(spec);
    for (const d of structure.diagnostics)
        diags.push({ severity: d.severity, source: 'airframe.structure', text: `${d.code}: ${d.hint}` });
    console.log(`structure: ${structure.values.material} · worst wing-skin MS ${structure.values.worst.ms} ` +
                `at x=${structure.values.worst.xMm} mm (${structure.fidelity})`);

    // ───────────── DUCT RUN HEALTH (D0.2 gate) ─────────────
    const ductHealth = ductHealthCheck(spec);
    for (const d of ductHealth.diagnostics)
        diags.push({ severity: d.severity, source: 'airframe.ducts', text: `${d.code}: ${d.hint}` });
    const worstClear = ductHealth.values.reduce((a, b) =>
        (b.barrelClearMm ?? 99) < (a.barrelClearMm ?? 99) ? b : a);
    console.log(`ducts: ${ductHealth.values.length} runs · tightest barrel clearance ` +
                `${worstClear.barrelClearMm} mm (${worstClear.duct})` +
                (ductHealth.diagnostics.length ? ` · ${ductHealth.diagnostics.length} finding(s)` : ''));

    const summary = { motorParts, airframeParts, diags, opPoint, structure, ductHealth };

    // (the SINGLE-SOLID ASSEMBLY runs earlier, before the per-part audit — see above —
    // because the audit's intermediate Manifolds would exhaust the wasm heap first)

    // ───────────── LINKAGE KINEMATICS (D2.4 sweep) ─────────────
    const kinematics = flapKinematicsCheck(spec);
    for (const d of kinematics.diagnostics)
        diags.push({ severity: d.severity, source: 'airframe.kinematics', text: `${d.code}: ${d.hint}` });
    console.log(`kinematics: flap full-open ${kinematics.values[0] ? kinematics.values[0].fullOpenDeg : '?'}° · arm sweep ` +
                `${kinematics.values.map(v => v.armSweepDeg + '°').join('/')} · ` +
                `${kinematics.diagnostics.filter(d => d.severity !== 'info').length} finding(s)`);
    const vane = vaneActuationCheck(spec);
    for (const d of vane.diagnostics)
        diags.push({ severity: d.severity, source: 'airframe.vane', text: `${d.code}: ${d.hint}` });
    console.log(`vane: azimuth ±${vane.values[0].azimuthAuthorityDeg}° · tilt ${vane.values[0].tiltAuthorityDeg}° · ` +
                `torque ×${(vane.values[0].capabilityNmm/vane.values[0].hingeTorqueNmm).toFixed(0)} · ` +
                `${vane.diagnostics.filter(d => d.severity !== 'info').length} finding(s)`);
    const elevon = elevonActuationCheck(spec);
    for (const d of elevon.diagnostics)
        diags.push({ severity: d.severity, source: 'airframe.elevon', text: `${d.code}: ${d.hint}` });
    console.log(`elevon: def ${elevon.values[0].defDeg}° · arm ${elevon.values[0].armSweepDeg}° · ` +
                `torque ×${(elevon.values[0].capabilityNmm/elevon.values[0].hingeTorqueNmm).toFixed(1)} · ` +
                `${elevon.diagnostics.filter(d => d.severity !== 'info').length} finding(s)`);
    summary.kinematics = kinematics;
    summary.mass = { totalMassG: rollup.totalMassG, cg: rollup.cg, targetZ: rollup.targetZ,
                     batteryZ: rollup.batteryZ, reachable: rollup.reachable, items: rollup.items };
    summary.vane = vane;
    summary.elevon = elevon;
    const wiring = wiringCheck(spec);
    for (const d of wiring.diagnostics)
        diags.push({ severity: d.severity, source: 'airframe.wiring', text: `${d.code}: ${d.hint}` });
    console.log(`wiring: ${wiring.runs.length} runs · ${(wiring.totalLengthMm/1000).toFixed(2)} m · ` +
                `${wiring.totalMassG.toFixed(1)} g · ${wiring.diagnostics.filter(d => d.severity !== 'info').length} finding(s)`);
    summary.wiring = { runs: wiring.runs.length, lengthMm: wiring.totalLengthMm, massG: wiring.totalMassG };
    // ───────────── AERO (D5): duct losses, intake audit, static margin ─────────────
    const losses = ductLossCheck(spec);
    for (const d of losses.diagnostics)
        diags.push({ severity: d.severity, source: 'airframe.ducts', text: `${d.code}: ${d.hint}` });
    console.log(`ducts: per-run ΔP ${losses.values.map(v => v.deltaP + ' Pa').join('/')} · ` +
                `${losses.diagnostics.filter(d => d.severity !== 'info').length} finding(s)`);
    const audit = intakeAudit(spec, opPoint);
    for (const d of audit.diagnostics)
        diags.push({ severity: d.severity, source: 'airframe.intake', text: `${d.code}: ${d.hint}` });
    console.log(`intake: ${audit.values.demandLps} L/s demand · ${audit.values.capacityLps} L/s capacity · ` +
                `${audit.diagnostics.filter(d => d.severity !== 'info').length} finding(s)`);
    const polar = { xNP: neutralPoint(spec), MAC: wingMAC(spec) };
    const sm = staticMarginGate(spec, polar, rollup, diag);
    for (const d of sm.diagnostics)
        diags.push({ severity: d.severity, source: 'airframe.aero', text: `${d.code}: ${d.hint}` });
    console.log(`static margin: ${sm.values.SM} % (CG ${sm.values.xCG} mm, NP ${sm.values.xNP.toFixed(0)} mm, ` +
                `${sm.values.MAC.toFixed(0)} mm MAC) · ${sm.diagnostics.filter(d => d.severity !== 'info').length} finding(s)`);
    summary.losses = losses;
    summary.intake = audit;
    summary.staticMargin = sm.values;
    const summaryPath = join(outDir, 'summary.json');
    await writeFile(summaryPath, JSON.stringify({
        specVersion: (spec && spec.specVersion) ?? null,
        opPoint, diags, motorParts, airframeParts,
    }, null, 2) + '\n');
    written.push(summaryPath);

    // ───────────── ASSEMBLY KIT (D7): README + BOM + checklist + flight card ─────────────
    if (kit){
        try {
            const { energyModel } = await import('../eagle-ray/autopilot.js');
            const files = await writeKit(outDir, {
                spec, summary, rollup, wiring, kinematics, vane, elevon,
                sm: sm.values, losses, intake: audit,
                energy: energyModel({ thrust: opPoint ? opPoint.thrust_g/1000*9.81*0 + 1 : 1, vEx: 40 }, 'B3S850'),
            });
            for (const f of files){
                written.push(join(outDir, f));
                console.log(`kit: → ${f}`);
            }
        } catch (e){
            console.warn(`kit generation failed: ${e.message}\n${e.stack}`);
        }
    }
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
        const res = await exportDevice(spec, { single: process.argv.includes('--single') });
        console.log(`export: wrote ${res.written.length} file(s)`);
        for (const w of res.written) console.log(`  ${w}`);
    } catch (e){
        console.error(`export failed: ${e.message}`);
        process.exit(1);
    }
}
