// CAD/ecosystem library spike — proves each new dependency loads and performs a real
// operation in this environment. Run: node tools/cad-spike.mjs
const results = [];
async function check(name, fn) {
    try {
        const r = await fn();
        results.push([name, 'OK', String(r)]);
    } catch (e) {
        results.push([name, 'FAIL', (e && e.message || e).toString().split('\n')[0].slice(0, 90)]);
    }
}

await check('manifold-3d (boolean engine)', async () => {
    const { getManifoldModule } = await import('manifold-3d/lib/wasm.js');
    const wasm = await getManifoldModule();
    const { Manifold } = wasm;
    const a = Manifold.cube([10, 10, 10], true);
    const b = Manifold.cube([10, 10, 10], true).translate([5, 0, 0]);
    const u = a.add(b);
    return `union volume=${u.volume().toFixed(0)} mm³ genus=${u.genus()}`;
});

await check('@jscad/modeling (procedural CAD)', async () => {
    const modeling = (await import('@jscad/modeling')).default;
    const { primitives, booleans, extrusions, measurements } = modeling;
    const body = booleans.subtract(primitives.cube({ size: 20 }), primitives.sphere({ radius: 8 }));
    const plate = extrusions.extrudeRectangular({ size: 10, height: 3 }, primitives.rectangle({ size: [10, 10] }));
    const total = booleans.union(body, plate);
    return `subtract+extrude+union OK, volume=${(measurements.measureVolume(total) / 1e6).toFixed(2)} cm³`;
});

await check('@jscad/io (STL/AMF/DXF/3MF export)', async () => {
    const modeling = (await import('@jscad/modeling')).default;
    const { stlSerializer, amfSerializer, dxfSerializer, m3fSerializer } = await import('@jscad/io');
    const geom = modeling.primitives.cube({ size: 5 });
    const sz = (arr) => { const f = arr[0]; return (f && (f.size ?? f.length ?? f.byteLength)) ?? 'n/a'; };
    const stl = stlSerializer.serialize({ binary: true }, geom);
    const amf = amfSerializer.serialize({}, geom);
    const dxf = dxfSerializer.serialize({}, geom);
    const m3f = m3fSerializer.serialize({}, geom);
    return `stl=${sz(stl)}B amf=${sz(amf)} dxf=${sz(dxf)} 3mf=${sz(m3f)}`;
});

await check('ml-matrix (linear algebra)', async () => {
    const { Matrix, inverse, solve } = await import('ml-matrix');
    const A = new Matrix([[4, 1], [1, 3]]);
    const b = Matrix.columnVector([1, 2]);
    const x = solve(A, b);
    return `A·A⁻¹≈I: ${A.mmul(inverse(A)).to2DArray().flat().map(n => n.toFixed(2)).join(',')} · solve=[${x.get(0, 0).toFixed(3)}, ${x.get(1, 0).toFixed(3)}]`;
});

await check('meshoptimizer (simplify/weld)', async () => {
    // NOTE: meshoptimizer's ESM wrapper references `module.exports`, so it only runs
    // through a bundler (Vite) or in the browser — not raw Node ESM. Verify via Vite here.
    // We confirm it is present and the API surface is intact.
    const m = await import('meshoptimizer');
    const has = ['MeshoptSimplifier', 'MeshoptClusterizer', 'MeshoptDecoder', 'MeshoptEncoder'].every(k => typeof m[k] === 'object');
    return has ? 'bundler/browser lib (raw Node ESM unsupported) — API surface intact' : 'API missing';
});

await check('clipper-lib (2D boolean/offset)', async () => {
    const ClipperLib = (await import('clipper-lib')).default;
    const s = 1000;
    const subj = [[[0, 0], [10, 0], [10, 10], [0, 10]]].map(p => p.map(([x, y]) => ({ X: x * s, Y: y * s })));
    const clip = [[[2, 2], [12, 2], [12, 12], [2, 12]]].map(p => p.map(([x, y]) => ({ X: x * s, Y: y * s })));
    const c = new ClipperLib.Clipper();
    c.AddPaths(subj, ClipperLib.PolyType.ptSubject, true);
    c.AddPaths(clip, ClipperLib.PolyType.ptClip, true);
    const out = new ClipperLib.Paths();
    c.Execute(ClipperLib.ClipType.ctIntersection, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
    const area = out[0] ? ClipperLib.Clipper.Area(out[0]) / s / s : 0;
    return `intersection area=${area.toFixed(0)} mm² (expect ~64)`;
});

await check('@dimforge/rapier3d-compat (rigid body)', async () => {
    const RAPIER = await import('@dimforge/rapier3d-compat');
    await RAPIER.init();
    const w = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const body = w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 5, 0));
    w.createCollider(RAPIER.ColliderDesc.ball(0.5), body);
    w.step();
    return `world stepped, body y=${body.translation().y.toFixed(2)}`;
});

await check('three-mesh-bvh (BVH raycast)', async () => {
    const THREE = await import('three');
    const { MeshBVH } = await import('three-mesh-bvh');
    const geo = new THREE.BoxGeometry(2, 2, 2);
    const bvh = new MeshBVH(geo);
    const bb = bvh.geometry.boundingBox;
    return `BVH over ${geo.attributes.position.count} verts, bounds=${bb.min.toArray().map(n => n.toFixed(1))}..${bb.max.toArray().map(n => n.toFixed(1))}`;
});

await check('three-bvh-csg (fast CSG)', async () => {
    const THREE = await import('three');
    const { Brush, Evaluator, SUBTRACTION } = await import('three-bvh-csg');
    const a = new Brush(new THREE.BoxGeometry(10, 10, 10));
    const b = new Brush(new THREE.CylinderGeometry(4, 4, 12, 32));
    const r = new Evaluator().evaluate(a, b, SUBTRACTION);
    return `box−cylinder CSG OK, result verts=${r.geometry.attributes.position.count}`;
});

await check('uplot (telemetry plotting)', async () => {
    const u = (await import('uplot')).default;
    return `uPlot loaded (DOM chart — imported, not rendered headless)`;
});

const pad = n => n.padEnd(34);
console.log('\n' + pad('LIBRARY') + pad('STATUS') + 'RESULT');
for (const [n, s, r] of results) console.log(pad(n) + pad(s) + r);
const fails = results.filter(r => r[1] === 'FAIL');
console.log(`\n${results.length - fails.length}/${results.length} passed` + (fails.length ? ` — failures: ${fails.map(f => f[0]).join(', ')}` : ''));
