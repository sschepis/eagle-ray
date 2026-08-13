// Headless smoke test for the KENODYNE pure-geometry path (no DOM, no THREE).
// Imports the modules and runs the same call chain the app runs on every rebuild,
// so a missing cross-module reference surfaces as a ReferenceError here rather
// than silently in the browser.
import { P, RHO, CROWNISH } from '../src/kenodyne/params.js';
import { computeLayout, sternConeClash, rotorNoseClash } from '../src/kenodyne/layout.js';
import { buildBody } from '../src/kenodyne/body.js';
import { validateParts } from '../src/kenodyne/validate.js';
import { solidVolume } from '../src/lib/solid.js';
import { kGenOf, pickSternCan, findMotorPairs } from '../src/kenodyne/catalog.js';
import { csgFinish, unionSolids, meshAudit } from '../src/lib/csg.js';
import { box } from '../src/lib/solid.js';

// Exercise the boolean-union path (unionSolids → meshAudit → solidVolume), which is
// what the debounced mesh audit runs in the browser.
const U = unionSolids([box(-5, 5, -5, 5, -5, 5), box(-3, 7, -3, 7, -3, 7)]);
console.log('union of two overlapping boxes: ok=' + U.ok + ' tris=' + (U.mesh ? U.mesh.I.length / 3 : 0));
const A = meshAudit(U.mesh);
console.log('meshAudit: shells=' + A.shells + ' vol=' + A.vol.toFixed(0) + ' mm³ open=' + A.open);


const L = computeLayout(P);
console.log('layout ok · warns=' + L.warn.length + ' · info=' + L.info.length
    + ' · rCrown=' + (L.rCrown ? L.rCrown.toFixed(1) : 'n/a')
    + ' · stern=' + (L.sternActive ? L.sternCanName : 'off'));

const parts = buildBody(P, L);
console.log('parts:', parts.map(p => p.name + '(' + p.solids.length + ')').join(', '));

let vol = 0;
for (const p of parts) for (const s of p.solids) vol += Math.abs(solidVolume(s));
console.log('total solid volume = ' + vol.toFixed(0) + ' mm³');

const msgs = validateParts(parts, { csg: false });
console.log('validate (csg off): ' + msgs.length + ' message(s)'
    + (msgs.length ? ' → ' + msgs.slice(0, 3).join(' | ') : ''));

console.log('kGenOf(32,0.7,' + RHO + ') = ' + kGenOf(32, 0.7, RHO).toExponential(3));
const pick = pickSternCan(20000, 11.1, 20);
console.log('pickSternCan → ' + (pick.best ? pick.best.id : 'none'));
console.log('findMotorPairs(20000, 20) → ' + findMotorPairs(20000, 20).length + ' pairs');

console.log('CROWNISH("regen") =', CROWNISH('regen'), '· CROWNISH("prop") =', CROWNISH('prop'));
console.log('SMOKE OK');
