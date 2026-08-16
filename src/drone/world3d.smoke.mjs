// world3d smoke — seam continuity, wrap-awareness, lift bounds. Run: node src/drone/world3d.smoke.mjs
import { groundH3, thermalW3, windV3, lift3, SCENERY3, CLOUDS3, TILE } from './world3d.js';

let fails = 0;
const assert = (cond, msg)=>{ if (!cond){ fails++; console.log('FAIL — ' + msg); } };
const t = 123.4, gust = 2.5;

// terrain: ≥ 0.6 everywhere, seam-continuous across both tile edges
for (let i = 0; i < 100; i++){
    const x = i*5.5, y = i*7.7;
    assert(groundH3(x, y) >= 0.6 - 1e-12, 'ground ≥ 0.6 at ' + x + ',' + y);
}
for (let i = 0; i < 60; i++){
    const p = i*TILE/60;
    assert(Math.abs(groundH3(-0.5, p) - groundH3(TILE - 0.5, p)) < 1e-6, 'x-seam at y=' + p);
    assert(Math.abs(groundH3(p, -0.5) - groundH3(p, TILE - 0.5)) < 1e-6, 'y-seam at x=' + p);
}
// thermal wrap-awareness: identical one tile over in x and y
for (let i = 0; i < 40; i++){
    const x = i*13, y = i*17, z = 30 + (i % 9)*12;
    const a = thermalW3(x, y, z, t);
    assert(Math.abs(a - thermalW3(x + TILE, y, z, t)) < 1e-12, 'thermal wrap x at ' + i);
    assert(Math.abs(a - thermalW3(x, y + TILE, z, t)) < 1e-12, 'thermal wrap y at ' + i);
}
// lift: finite and ≥ 0; wind finite and tile-invariant
for (let i = 0; i < 200; i++){
    const x = (i*37) % 600, y = (i*53) % 600, z = 2 + (i*17) % 140;
    const l = lift3(x, y, z, t, gust);
    assert(Number.isFinite(l) && l >= 0, 'lift finite ≥ 0 at ' + i + ' (' + l + ')');
    const tw = thermalW3(x, y, z, t);
    assert(Number.isFinite(tw) && tw >= 0, 'thermal ≥ 0 at ' + i);
    const w = windV3(x, y, z, t, gust);
    assert(Number.isFinite(w.u) && Number.isFinite(w.v), 'wind finite at ' + i);
}
assert(windV3(10, 20, 30, t, gust).u === windV3(400, 100, 80, t, gust).u, 'wind tile-invariant');
// scenery & clouds: in-tile, expected sizes and shapes
assert(SCENERY3.length === 60 && SCENERY3.every(s => s.x >= 0 && s.x < TILE && s.y >= 0 && s.y < TILE
    && typeof s.tree === 'boolean'), 'scenery');
assert(CLOUDS3.length === 15 && CLOUDS3.every(c => c.x >= 0 && c.x < TILE && c.y >= 0 && c.y < TILE
    && Number.isFinite(c.z) && c.z > 0 && Number.isFinite(c.s) && c.s > 0), 'clouds');
assert(TILE === 500, 'TILE');

console.log(fails ? 'FAIL — ' + fails + ' assertions failed' : 'PASS');
process.exitCode = fails ? 1 : 0;
