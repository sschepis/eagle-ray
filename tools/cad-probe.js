// Browser probe for the heavy CAD stack — full STEP round-trip.
// OpenCascade.js builds a box and writes STEP; occt-import-js reads it back to a mesh.
import { getOC } from '../src/lib/cad-occt.js';
import { getOCCT } from '../src/lib/cad-import.js';

const out = document.getElementById('out');
const log = (...a) => { console.log(...a); out.textContent += a.join(' ') + '\n'; };

try {
    const oc = await getOC();
    log('OpenCascade.js initialized OK');
    log('MakeBox ctors:', Object.keys(oc).filter(k => k.startsWith('BRepPrimAPI_MakeBox')).join(', '));
    const MakeBox = oc.BRepPrimAPI_MakeBox_1;   // (dx, dy, dz) — embind overload suffix
    const shape = new MakeBox(10, 10, 10).Shape();
    log('box built:', !!shape);

    const Writer = oc.STEPControl_Writer_1 || oc.STEPControl_Writer;
    const w = new Writer();
    const stepKeys = Object.keys(oc).filter(k => /stepcontrol/i.test(k));
    log('STEPControl keys:', stepKeys.join(', ') || '(none)');
    let mode = oc.STEPControl_AsIs;
    if (mode === undefined) {
        const e = oc.STEPControl_StepModelType;
        if (e) { mode = e.STEPControl_AsIs; if (mode === undefined) mode = Object.values(e)[0]; }
    }
    if (mode === undefined) mode = 0;
    log('transfer mode =', mode);
    w.Transfer(shape, mode, true);
    const writeOk = w.Write('probe.step');
    let stepBytes = null;
    for (const p of ['probe.step', '/probe.step']) {
        try { stepBytes = oc.FS.readFile(p); break; } catch (e) { /* try next */ }
    }
    if (!stepBytes) {
        const rootFiles = oc.FS.readdir('/').filter(f => /step/i.test(f));
        if (rootFiles.length) stepBytes = oc.FS.readFile('/' + rootFiles[0]);
    }
    log('STEP written:', !!writeOk, '· bytes =', stepBytes ? stepBytes.length : 0);

    const occt = await getOCCT();
    log('occt-import-js initialized OK');
    const result = await occt.ReadStepFile(stepBytes, null);
    log('STEP read-back success:', result.success, '· meshes =', result.meshes ? result.meshes.length : 0,
        '· verts =', result.meshes && result.meshes[0] ? result.meshes[0].attributes.position.array.length / 3 : 0);
} catch (e) {
    log('PROBE FAIL:', e.message, '\n', (e.stack || '').split('\n').slice(0, 3).join('\n'));
}

log('PROBE DONE');
