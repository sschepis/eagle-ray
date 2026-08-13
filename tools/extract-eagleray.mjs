// Extracts the Eagle Ray (eagleray.html) into modules. Same provenance tooling as
// tools/extract.mjs. Run:  node tools/extract-eagleray.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const SRC = resolve(ROOT, 'eagleray.html');
const lines = readFileSync(SRC, 'utf8').split('\n');

function slice(ranges) {
    const out = [];
    for (const [from, to] of ranges) {
        for (let i = from; i <= to; i++) out.push(lines[i - 1] ?? '');
    }
    while (out.length && out[0].trim() === '') out.shift();
    while (out.length && out[out.length - 1].trim() === '') out.pop();
    return out.join('\n');
}

function emit(spec) {
    const body = slice(spec.ranges);
    const text = `${spec.banner || '// extracted from eagleray.html'}\n${(spec.imports || []).join('\n')}\n\n${body}\n\n${spec.footer || ('export { ' + spec.exports.join(', ') + ' };')}\n`;
    const out = resolve(ROOT, spec.out);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, text);
    console.log('wrote', spec.out, '(' + body.split('\n').length + ' lines)');
}

emit({ out: 'src/eagle-ray/model.js', ranges: [[220, 269], [287, 401]],
    imports: [],
    exports: ['P', 'ENG', 'WING', 'DUCT', 'HULL', 'DEF', 'RHO_A'] });

emit({ out: 'src/eagle-ray/aero.js', ranges: [[402, 499]],
    imports: [
        "import { clamp } from '../lib/math.js';",
        "import { P, ENG, WING, HULL, RHO_A } from './model.js';",
    ],
    exports: ['dClOf', 'solve'] });

emit({ out: 'src/eagle-ray/report.js', ranges: [[501, 581], [583, 619]],
    imports: [
        "import { P } from './model.js';",
        "import { dClOf } from './aero.js';",
    ],
    exports: ['report', 'rose'] });

emit({ out: 'src/eagle-ray/geometry/wing.js', ranges: [[643, 682], [1152, 1184]],
    imports: [
        "import * as THREE from 'three';",
        "import { P, WING } from '../model.js';",
    ],
    exports: ['wingGeom', 'leStrip'] });

emit({ out: 'src/eagle-ray/geometry/floor.js', ranges: [[684, 699], [701, 749], [751, 769], [771, 824], [826, 863], [1102, 1150]],
    imports: [
        "import * as THREE from 'three';",
        "import { P, WING } from '../model.js';",
    ],
    exports: ['floorHalf', 'roofAt', 'plenumBox', 'wingBand', 'wallPlate', 'floorPlate', 'mouthBox'] });

emit({ out: 'src/eagle-ray/geometry/ducts.js', ranges: [[864, 1026], [1028, 1100]],
    imports: [
        "import * as THREE from 'three';",
        "import { P, WING } from '../model.js';",
    ],
    exports: ['loftFrames', 'ductBounds'] });

emit({ out: 'src/eagle-ray/scene.js', ranges: [[621, 635]],
    imports: [
        "import * as THREE from 'three';",
        "import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';",
    ],
    exports: ['host', 'scene', 'cam', 'rend', 'ctrl'] });

emit({ out: 'src/eagle-ray/build.js', ranges: [[1185, 1776]],
    imports: [
        "import * as THREE from 'three';",
        "import { TAU, clamp } from '../lib/math.js';",
        "import { P, ENG, WING, DUCT, HULL } from './model.js';",
        "import { wingGeom, leStrip } from './geometry/wing.js';",
        "import { floorHalf, roofAt, plenumBox, wingBand, wallPlate, floorPlate, mouthBox } from './geometry/floor.js';",
        "import { loftFrames, ductBounds } from './geometry/ducts.js';",
        "import { scene } from './scene.js';",
        "import { group, BOUNDS } from './state.js';",
    ],
    exports: ['build3D'] });

emit({ out: 'src/eagle-ray/main.js', ranges: [[1778, 2522]],
    imports: [
        "import * as THREE from 'three';",
        "import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';",
        "import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';",
        "import { P, ENG, WING, DUCT, HULL } from './model.js';",
        "import { solve } from './aero.js';",
        "import { report, rose } from './report.js';",
        "import { build3D } from './build.js';",
        "import { host, scene, cam, rend, ctrl } from './scene.js';",
        "import { group, BOUNDS } from './state.js';",
    ],
    exports: ['render', 'resize'] });

console.log('\nEagle Ray modules written.');
