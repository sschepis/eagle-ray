// One-time provenance tool: splits the original monolithic HTML applications
// (eagleray.html, kenodyne2.html) into ES modules. Line ranges are 1-indexed and
// INCLUSIVE, taken against the source HTML file (not the script body alone).
// Run:  node tools/extract.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const ROOT = resolve(new URL('..', import.meta.url).pathname);

function lines(path) {
    return readFileSync(path, 'utf8').split('\n');
}

function slice(srcLines, ranges) {
    const out = [];
    for (const [from, to] of ranges) {
        for (let i = from; i <= to; i++) {
            const l = srcLines[i - 1];
            out.push(l === undefined ? '' : l);
        }
    }
    // drop leading/trailing blank lines
    while (out.length && out[0].trim() === '') out.shift();
    while (out.length && out[out.length - 1].trim() === '') out.pop();
    return out.join('\n');
}

function emit(spec) {
    const src = lines(resolve(ROOT, spec.src));
    const body = slice(src, spec.ranges);
    const header = (spec.imports || []).join('\n');
    const footer = 'export { ' + spec.exports.join(', ') + ' };';
    const text = `${spec.banner || '// extracted from ' + spec.src}\n${header}\n\n${body}\n\n${footer}\n`;
    const out = resolve(ROOT, spec.out);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, text);
    console.log('wrote', spec.out, '(' + body.split('\n').length + ' lines)');
}

// ───────────────────────── KENODYNE (the motor) ─────────────────────────
const K = 'kenodyne2.html';

emit({ src: K, out: 'src/kenodyne/catalog.js', ranges: [[139, 222], [462, 525]],
    imports: [
        "import { clamp } from '../lib/math.js';",
        "import { RHO } from './params.js';",
    ],
    exports: ['MOTORS', 'MOTOR_DIMS', 'dimFamily', 'motorDims', 'kGenOf', 'findMotorPairs', 'pickSternCan'] });

emit({ src: K, out: 'src/kenodyne/params.js', ranges: [[226, 397]],
    imports: [
        "import { clamp } from '../lib/math.js';",
        "import { computeLayout } from './layout.js';",
    ],
    exports: ['P', 'PSTORE', 'PSTORE_LEGACY', 'RHO', 'MATS', 'matRho', 'matFloor', 'CROWNISH', 'rBody', 'fitBodyToRotor', 'SEED_ROTOR'] });

emit({ src: K, out: 'src/kenodyne/layout.js', ranges: [[398, 461], [526, 1290]],
    imports: [
        "import { clamp } from '../lib/math.js';",
        "import { P, RHO, matFloor, CROWNISH, rBody } from './params.js';",
        "import { MOTORS, motorDims, findMotorPairs, kGenOf, pickSternCan } from './catalog.js';",
    ],
    exports: ['sternConeClash', 'rotorNoseClash', 'computeLayout'] });

emit({ src: K, out: 'src/lib/solid.js', ranges: [[1292, 1559]],
    imports: ["import { TAU } from './math.js';"],
    exports: ['solidVolume', 'revolveZ', 'box', 'fixWinding', 'polyRing', 'sectorShell', 'flangeSweep',
        'helSector', 'rampSector', 'ribSweep', 'screwFlight', 'prismZ', 'transXY', 'radialPlate',
        'axialRib', 'helixSweep', 'mirrorZ', 'rotZ'] });

emit({ src: K, out: 'src/kenodyne/body.js', ranges: [[1561, 2609]],
    imports: [
        "import { TAU, clamp } from '../lib/math.js';",
        "import { revolveZ, box, fixWinding, sectorShell, helSector, rampSector, ribSweep, screwFlight, radialPlate, axialRib, helixSweep, mirrorZ, rotZ } from '../lib/solid.js';",
        "import { matFloor, rBody, CROWNISH } from './params.js';",
    ],
    exports: ['buildBody'] });

emit({ src: K, out: 'src/lib/csg.js', ranges: [[2611, 3175]],
    imports: ["import { TAU, clamp } from './math.js';"],
    exports: ['CSG_EPS', 'CSG_WELD', 'CSG_TJUNC', 'csgNow', 'csgPlaneOf', 'csgPolysOf', 'csgFlip', 'csgSplit',
        'csgNode', 'csgPickPlane', 'csgBuild', 'csgClipPolys', 'csgFlipClone', 'csgBounds', 'csgUnionPolys',
        'csgToSolid', 'weldSolid', 'meshAudit', 'repairTJunctions', 'unionSolids', 'triangulateConvexLoop',
        'dropCoincidentFaces', 'stitchHoles', 'csgFinish'] });

emit({ src: K, out: 'src/kenodyne/validate.js', ranges: [[3177, 3381]],
    imports: [
        "import { clamp } from '../lib/math.js';",
        "import { solidVolume } from '../lib/solid.js';",
        "import { unionSolids, meshAudit, csgNow } from '../lib/csg.js';",
        "import { P } from './params.js';",
        "import { lastLayout } from './state.js';",
        "import { fitReadout } from './dom.js';",
    ],
    exports: ['solidAABB', 'boxContains', 'boxesOverlap', 'voxelCells', 'validateParts', 'VALID', 'paramSig', 'scheduleValidate'] });

emit({ src: K, out: 'src/lib/stl.js', ranges: [[3382, 3416]],
    imports: [],
    exports: ['buildSTLBuffer', 'downloadBlob'] });

emit({ src: K, out: 'src/kenodyne/readme.js', ranges: [[3418, 3569]],
    imports: ["import { P } from './params.js';"],
    exports: ['buildReadme'] });

emit({ src: K, out: 'src/kenodyne/sim.js', ranges: [[4960, 5516]],
    imports: [
        "import { clamp } from '../lib/math.js';",
        "import { P, RHO } from './params.js';",
        "import { computeLayout } from './layout.js';",
        "import { lastLayout } from './state.js';",
    ],
    exports: ['SIM', 'SIM_WINDOW', 'SIM_CACHE', 'simRpmCeilRaw', 'simRpmKnee', 'simRpmCeil', 'simRpm',
        'simSyncCache', 'simLayout', 'simMassG', 'simFrontalA', 'simDragG', 'simBeat', 'simThrustG',
        'simSolveEq', 'simSolveVmax', 'simSolveBreakeven', 'simResolveTargets', 'simReset', 'simGauss',
        'simBalance', 'simStep', 'simRender', 'simChart'] });

emit({ src: K, out: 'src/kenodyne/preview.js', ranges: [[3899, 3910], [3912, 3912], [3914, 4896], [4905, 4910]],
    imports: [
        "import * as THREE from 'three';",
        "import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';",
        "import { TAU, clamp } from '../lib/math.js';",
        "import { P, rBody, PSTORE } from './params.js';",
        "import { computeLayout } from './layout.js';",
        "import { buildBody } from './body.js';",
        "import { SIM, SIM_CACHE } from './sim.js';",
        "import { meshes, lastLayout, propMesh, motorMesh } from './state.js';",
    ],
    exports: ['scene', 'camera', 'renderer', 'controls', 'clipPlane', 'FLOW', 'respawn', 'initFlow', 'stepFlow',
        'auditJoint', 'updatePreview', 'applyCutaway', 'applyExplode', 'XPARTS', 'XL', 'EXV', 'sampleObj',
        'anchorFor', 'buildXLabels', 'layoutXLabels', 'explodedFrame', 'setExploded', 'syncExplodeUI',
        'stepExplode', 'resize'] });

emit({ src: K, out: 'src/kenodyne/ui.js', ranges: [[3571, 3641], [3643, 3896], [4955, 4959], [5533, 5631], [5637, 5675], [5677, 5927]],
    imports: [
        "import { clamp } from '../lib/math.js';",
        "import { P, rBody, fitBodyToRotor, CROWNISH } from './params.js';",
        "import { MOTORS, motorDims, kGenOf } from './catalog.js';",
        "import { computeLayout, sternConeClash, rotorNoseClash } from './layout.js';",
        "import { buildBody } from './body.js';",
        "import { solidVolume } from '../lib/solid.js';",
        "import { validateParts } from './validate.js';",
        "import { buildSTLBuffer, downloadBlob } from '../lib/stl.js';",
        "import { buildReadme } from './readme.js';",
        "import { auditJoint, FLOW, EXV, setExploded, syncExplodeUI, applyExplode, initFlow, applyCutaway } from './preview.js';",
        "import { SIM, simResolveTargets, simRender, simReset } from './sim.js';",
        "import { setStatus, fitReadout, rebuild } from './dom.js';",
    ],
    exports: ['applyMotor', 'fitSternStack', 'applySternMotor', 'SECTIONS', 'buildControls', 'exportPart',
        'setRowValue', 'syncSternTip', 'applyRotorLed', 'syncSliders', 'resetDevice',
        'OPT', 'OPT_VARS', 'ROTOR_LED', 'optVarsActive', 'estMassG', 'optEval', 'runOpt'] });

console.log('\nKenodyne modules written.');
