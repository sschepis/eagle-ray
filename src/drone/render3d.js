// render3d.js — full 3D flight view (THREE, x east / y north / z up). The only DOM this module
// touches is the host element handed to initView. Drives an endless TILE×TILE repeating world:
// shared displaced tile geometry re-centred in whole-tile snaps, instanced scenery, pooled
// clouds / thermal streaks / wind arrows, a ducted-fan drone with a fading trail, and a chase
// camera with OrbitControls that can never go underground.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { buildAirframeParts } from '../eagle-ray/solids.js';
import { defaults } from '../core/spec.js';

const TAU = Math.PI * 2;
const SEG = 64;                    // terrain segments per tile edge (65² verts, 8192 tris)
const DRAW = 400;                  // scenery / cloud draw distance, m
const CAM_DIST = 26, CAM_ALT = 10; // chase camera: behind and above the drone
const clamp = (x, a, b) => x < a ? a : (x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;
const hash01 = i => { const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453; return s - Math.floor(s); };
const wrapRel = (v, p, T) => (((v - p + T / 2) % T) + T) % T - T / 2;

// ───────────── world3d.js — dynamic import with a flat-world stub fallback ─────────────
function makeStub(){
    const SCENERY3 = [], CLOUDS3 = [];
    for (let i = 0; i < 44; i++)
        SCENERY3.push({ x: (i * 137.3 + 41) % 500, y: (i * 61.7 + 17) % 500, tree: i % 4 !== 3 });
    for (let i = 0; i < 12; i++)
        CLOUDS3.push({ x: (i * 77 + 23) % 500, y: (i * 131 + 55) % 500,
                       z: 90 + 14 * Math.sin(i * 2.3), s: 8 + 4 * Math.sin(i * 1.7) });
    return {
        groundH3: () => 0.5, lift3: () => 0, thermalW3: () => 0,
        windV3: () => ({ x: 1.5, y: 0.2, z: 0 }),
        SCENERY3, CLOUDS3, TILE: 500,
        sunFrac: () => 1, DAY: 360,
        hazards: () => [],
    };
}
let W = makeStub();
let TILE = W.TILE || 500;
let worldVersion = 0;
const WORLD_URL = new URL('./world3d.js', import.meta.url);
import(WORLD_URL.href).then(m => {
    if (m && typeof m.groundH3 === 'function'){
        W = m;
        TILE = m.TILE || 500;
        worldVersion++;
    }
}, () => { /* world3d.js absent — keep the stub, still render a flat world */ });

// defensive adapters — real world3d functions when present, safe fallbacks otherwise
const groundAt = (x, y) => { try { return W.groundH3(x, y); } catch { return 0.5; } };
const liftAt3 = (x, y, z, t, gust) => { try { return W.lift3(x, y, z, t, gust) || 0; } catch { return 0; } };
const VWIND = new THREE.Vector3(1.5, 0.2, 0);
function windAt3(x, y, z, t, gust){
    try {
        const v = W.windV3(x, y, z, t, gust);
        if (Array.isArray(v)) return VWIND.set(v[0], v[1], v[2]);
        if (v && typeof v.x === 'number') return VWIND.set(v.x, v.y, v.z);
    } catch { /* fall through to the default breeze */ }
    return VWIND.set(1.5, 0.2, 0);
}

// ───────────── initView(host) → { update(vs), resize() } ─────────────
export function initView(host){
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x9cc3e4);            // daytime sky
    scene.fog = new THREE.Fog(0xa9c9e6, 160, 560);           // hazy daylight distance

    const cam = new THREE.PerspectiveCamera(58, 1, 0.1, 2400);
    cam.up.set(0, 0, 1);                                     // z-up world
    cam.position.set(20, -30, 32);
    cam.lookAt(0, 0, 18);

    let rend = null;
    try {
        rend = new THREE.WebGLRenderer({ antialias: true });
        rend.setPixelRatio(Math.min(2, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1));
        rend.domElement.style.display = 'block';
        host.appendChild(rend.domElement);
    } catch (e){ rend = null; }                              // headless / no WebGL → scene graph only

    // ── post chain: filmic tone mapping, bloom for the glows, a soft vignette ──
    let composer = null;
    if (rend){
        rend.toneMapping = THREE.ACESFilmicToneMapping;
        rend.toneMappingExposure = 1.05;
        try {
            composer = new EffectComposer(rend);
            composer.addPass(new RenderPass(scene, cam));
            composer.addPass(new UnrealBloomPass(new THREE.Vector2(1024, 1024), 0.42, 0.55, 0.82));
            composer.addPass(new ShaderPass({
                uniforms: { tDiffuse: { value: null } },
                vertexShader: 'varying vec2 vUv;\nvoid main(){ vUv = uv;'
                    + ' gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
                fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv;\n'
                    + 'void main(){ vec2 d = vUv - 0.5; float vig = 1.0 - dot(d, d)*0.85;\n'
                    + ' vec3 c = texture2D(tDiffuse, vUv).rgb;\n'
                    + ' gl_FragColor = vec4(c*(0.16 + 0.84*vig), 1.0); }',
            }));
            composer.addPass(new OutputPass());
        } catch (e){ composer = null; }
    }

    let ctrl = null, interacting = false;
    if (rend && typeof host.addEventListener === 'function'){
        try {
            ctrl = new OrbitControls(cam, rend.domElement);
            ctrl.enableDamping = true; ctrl.dampingFactor = 0.08;
            ctrl.minDistance = 6; ctrl.maxDistance = 220;
            ctrl.minPolarAngle = 0.06; ctrl.maxPolarAngle = Math.PI / 2 - 0.06;
            ctrl.target.set(0, 0, 18);
            ctrl.addEventListener('start', () => { interacting = true; });
            ctrl.addEventListener('end', () => { interacting = false; });
        } catch (e){ ctrl = null; }
    }

    const hemi = new THREE.HemisphereLight(0xd8ecff, 0x5a7a4a, 1.15);   // sky→ground gradient
    const sun = new THREE.DirectionalLight(0xffffff, 2.0);
    sun.position.set(140, 90, 260);
    scene.add(hemi, sun, sun.target);
    // real shadows: the sun casts, the world receives
    if (rend){
        rend.shadowMap.enabled = true;
        rend.shadowMap.type = THREE.PCFShadowMap;
    }
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -110; sun.shadow.camera.right = 110;
    sun.shadow.camera.top = 110; sun.shadow.camera.bottom = -110;
    sun.shadow.camera.near = 100; sun.shadow.camera.far = 2400;
    sun.shadow.bias = -0.0004;

    // ── sky: a gradient dome (top → horizon), tinted through the day-night cycle ──
    const skyDome = new THREE.Mesh(
        new THREE.SphereGeometry(1500, 24, 12),
        new THREE.ShaderMaterial({
            side: THREE.BackSide, depthWrite: false,
            uniforms: {
                uTop: { value: new THREE.Color(0x3d6f9e) },
                uHor: { value: new THREE.Color(0x9cc3e4) },
            },
            vertexShader: 'varying vec3 vDir;\nvoid main(){ vDir = normalize(position);'
                + ' gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
            fragmentShader: 'uniform vec3 uTop; uniform vec3 uHor; varying vec3 vDir;\n'
                + 'void main(){ float h = clamp(vDir.z, 0.0, 1.0);'
                + ' vec3 c = mix(uHor, uTop, pow(h, 0.55));'
                + ' gl_FragColor = vec4(c, 1.0); }',
        }));
    skyDome.frustumCulled = false;
    scene.add(skyDome);
    // sun / moon glow sprites
    function glowTexture(){
        if (typeof document === 'undefined' || !document.createElement) return null;  // headless smoke
        const c = document.createElement('canvas'); c.width = c.height = 128;
        const g = c.getContext('2d');
        if (!g) return null;
        const gr = g.createRadialGradient(64, 64, 4, 64, 64, 60);
        gr.addColorStop(0, 'rgba(255,255,255,0.95)');
        gr.addColorStop(0.35, 'rgba(255,240,200,0.35)');
        gr.addColorStop(1, 'rgba(255,230,180,0)');
        g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
        return new THREE.CanvasTexture(c);
    }
    const glowTex = glowTexture();
    const sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTex, color: 0xfff2d0, transparent: true, opacity: 0.9,
        depthWrite: false, blending: THREE.AdditiveBlending }));
    sunGlow.scale.setScalar(340);
    scene.add(sunGlow);
    const moonGlow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTex, color: 0xaac4e8, transparent: true, opacity: 0,
        depthWrite: false, blending: THREE.AdditiveBlending }));
    moonGlow.scale.setScalar(200);
    scene.add(moonGlow);

    // ── aurora: wavy green-teal bands, only visible at night ──
    const auroraMat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: { uTime: { value: 0 }, uA: { value: 0 } },
        vertexShader: 'varying vec2 vUv;\nvoid main(){ vUv = uv;'
            + ' gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'uniform float uTime; uniform float uA; varying vec2 vUv;\n'
            + 'float band(float y, float w, float ph){ float d = abs(vUv.y - y);'
            + '  return exp(-d*d/(w*w)) * (0.5 + 0.5*sin(vUv.x*36.0 + uTime*0.7 + ph)); }\n'
            + 'void main(){ vec3 c = vec3(0.0);\n'
            + '  c += vec3(0.05, 0.55, 0.35) * band(0.42, 0.16, 0.0) * 0.8;\n'
            + '  c += vec3(0.10, 0.42, 0.60) * band(0.56, 0.22, 2.1) * 0.6;\n'
            + '  c += vec3(0.36, 0.20, 0.62) * band(0.30, 0.20, 4.2) * 0.4;\n'
            + '  gl_FragColor = vec4(c * uA, uA); }',
    });
    const aurora = new THREE.Mesh(new THREE.PlaneGeometry(2600, 1000), auroraMat);
    aurora.rotation.x = -Math.PI/2;
    aurora.position.z = 620;
    aurora.frustumCulled = false;
    scene.add(aurora);

    // ── wind, shared with the swaying trees ──
    const windUniform = { value: 0 };

    const mat = (c, op) => new THREE.MeshStandardMaterial({
        color: c, roughness: 0.5, metalness: 0.25,
        transparent: op < 1, opacity: op ?? 1,
    });

    // ── water: flat shader tiles wherever the terrain dips below the water level ──
    const WATER_GLSL = [
        'float gh(vec2 p){',
        '  float u = 6.2831853*p.x/500.0, v = 6.2831853*p.y/500.0;',
        '  float h = 3.0 + 6.0*sin(2.0*u + 1.3)*cos(v + 0.4)',
        '    + 3.2*sin(3.0*u - 2.0*v + 0.7)',
        '    + 2.4*sin(u + 2.0*v + 2.1)*cos(2.0*u - v + 1.1)',
        '    + 1.5*sin(5.0*u + 1.9)*cos(3.0*v + 2.4)',
        '    + 0.9*sin(7.0*u - 3.0*v + 0.6);',
        '  return max(0.6, h);',
        '}',
    ].join('\n');
    const WATER_LEVEL = 1.35;
    const waterMat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false,
        uniforms: { uTime: { value: 0 }, uSun: { value: 1 } },
        vertexShader: 'varying vec3 vWP;\nvoid main(){ vWP = (modelMatrix * vec4(position, 1.0)).xyz;'
            + ' gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'uniform float uTime; uniform float uSun; varying vec3 vWP;\n' + WATER_GLSL
            + 'void main(){\n'
            + '  float w = 1.35 - gh(vWP.xy);\n'
            + '  if (w < 0.0) discard;\n'
            + '  float shore = clamp(w / 0.35, 0.0, 1.0);\n'
            + '  float t = uTime;\n'
            + '  float r1 = sin(vWP.x*0.9 + t*1.7)*cos(vWP.y*0.8 - t*1.3);\n'
            + '  float r2 = sin((vWP.x + vWP.y)*0.55 - t*0.9);\n'
            + '  float rx = r1*0.09 + r2*0.06;\n'
            + '  vec3 c = mix(vec3(0.10, 0.30, 0.44), vec3(0.015, 0.04, 0.08), 1.0 - uSun);\n'
            + '  c += mix(vec3(0.16, 0.30, 0.40), vec3(0.0, 0.01, 0.03), 1.0 - uSun)*0.3;\n'
            + '  float glint = pow(max(0.0, 1.0 - abs(rx)), 7.0)*uSun;\n'
            + '  c += vec3(0.95, 0.88, 0.72)*glint*0.55;\n'
            + '  gl_FragColor = vec4(c, 0.62*shore);\n'
            + '}',
    });
    const waterRoot = new THREE.Group();
    scene.add(waterRoot);
    let waterTiles = [], waterGeo = null;
    function buildWaterTiles(){
        for (const m of waterTiles){ waterRoot.remove(m); }
        waterTiles = [];
        waterGeo = new THREE.PlaneGeometry(TILE, TILE, 24, 24);
        waterGeo.rotateX(-Math.PI/2);
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++){
            const m = new THREE.Mesh(waterGeo, waterMat);
            m.receiveShadow = true;
            m.position.z = WATER_LEVEL;          // the surface rides at the water level
            waterRoot.add(m); waterTiles.push(m);
        }
    }
    buildWaterTiles();

    const C_LOW = new THREE.Color(0x4f8a3a), C_MID = new THREE.Color(0x8a9a58),
          C_HIGH = new THREE.Color(0x9a8a78), C_TMP = new THREE.Color();
    const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
    const terrainRoot = new THREE.Group();
    scene.add(terrainRoot);
    let tiles = [], gridX = null, gridY = null, terrainGeo = null;
    function buildTerrainGeometry(){
        const geo = new THREE.PlaneGeometry(TILE, TILE, SEG, SEG);
        const pos = geo.attributes.position;
        const colors = new Float32Array(pos.count * 3);
        let hmin = 1e9, hmax = -1e9;
        for (let i = 0; i < pos.count; i++){
            const h = groundAt(pos.getX(i), pos.getY(i));
            pos.setZ(i, h);
            if (h < hmin) hmin = h;
            if (h > hmax) hmax = h;
        }
        const span = (hmax - hmin) || 1;                     // green valley → rock ridge, then slope shade
        for (let i = 0; i < pos.count; i++){
            const t = (pos.getZ(i) - hmin) / span;
            if (t < 0.45) C_TMP.lerpColors(C_LOW, C_MID, t / 0.45);
            else C_TMP.lerpColors(C_MID, C_HIGH, (t - 0.45) / 0.55);
            colors[i * 3] = C_TMP.r; colors[i * 3 + 1] = C_TMP.g; colors[i * 3 + 2] = C_TMP.b;
        }
        geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        geo.computeVertexNormals();
        const nrm = geo.attributes.normal;
        for (let i = 0; i < pos.count; i++){
            const f = 0.72 + 0.28 * nrm.getZ(i);
            colors[i * 3] *= f; colors[i * 3 + 1] *= f; colors[i * 3 + 2] *= f;
        }
        return geo;
    }
    function resetTiles(){
        terrainRoot.clear();
        tiles = [];
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++){
            const m = new THREE.Mesh(terrainGeo, terrainMat);
            m.receiveShadow = true;
            terrainRoot.add(m); tiles.push(m);
        }
        gridX = gridY = null;
    }
    function recenterTiles(vs){
        const ox = Math.floor(vs.x / TILE) * TILE - TILE;
        const oy = Math.floor(vs.y / TILE) * TILE - TILE;
        if (ox === gridX && oy === gridY) return;
        gridX = ox; gridY = oy;
        let k = 0;
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++){
            tiles[k++].position.set(ox + i * TILE, oy + j * TILE, 0);
        }
        k = 0;
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++){
            waterTiles[k++].position.set(ox + i * TILE, oy + j * TILE, WATER_LEVEL);
        }
    }

    // ── scenery: trees + rocks, instanced from SCENERY3 at wrapped nearest images ──
    const dummy = new THREE.Object3D();
    const treeTrunkGeo = new THREE.CylinderGeometry(0.45, 0.75, 4.6, 6);
    const treeCrownGeo = new THREE.ConeGeometry(2.6, 7.5, 8);
    treeTrunkGeo.rotateX(Math.PI/2);                    // three builds these Y-up; the world is Z-up
    treeCrownGeo.rotateX(Math.PI/2);                    // stand the trees upright
    const rockGeo = new THREE.DodecahedronGeometry(1.6, 0);
    const treeTrunkMat = mat(0x6b4a30), treeCrownMat = mat(0x3e7a35, 0.95), rockMat = mat(0x8a8a92);
    // the crowns sway with the wind — a cheap vertex-shader bend on the standard material
    treeCrownMat.onBeforeCompile = (sh)=>{
        sh.uniforms.uWind = windUniform;
        sh.uniforms.uTime = { value: 0 };
        sh.vertexShader = 'uniform float uWind; uniform float uTime;\n' + sh.vertexShader.replace(
            '#include <begin_vertex>',
            '#include <begin_vertex>\n'
            + 'vec4 wp = instanceMatrix * vec4(transformed, 1.0);\n'
            + 'float sw = uWind * (sin(wp.x*0.35 + uTime*1.8) + sin(wp.y*0.3 - uTime*1.4)) * 0.5;\n'
            + 'transformed.x += sw * 0.30;\n'
            + 'transformed.y += sw * sw * 0.18;\n');
    };
    let trunkMesh = null, crownMesh = null, rockMesh = null;
    let treeData = [], rockData = [], treeScale = [], rockScale = [], treeCount = 0, rockCount = 0;
    function buildScenery(){
        for (const m of [trunkMesh, crownMesh, rockMesh]) if (m){ scene.remove(m); m.dispose(); }
        trunkMesh = crownMesh = rockMesh = null;
        treeData = (W.SCENERY3 || []).filter(s => s && s.tree);
        rockData = (W.SCENERY3 || []).filter(s => s && !s.tree);
        treeCount = treeData.length; rockCount = rockData.length;
        treeScale = []; rockScale = [];
        for (let i = 0; i < treeCount; i++) treeScale.push(0.72 + 0.55 * hash01(i));
        for (let i = 0; i < rockCount; i++) rockScale.push(0.8 + 1.0 * hash01(i * 3 + 5));
        if (treeCount){
            trunkMesh = new THREE.InstancedMesh(treeTrunkGeo, treeTrunkMat, treeCount);
            crownMesh = new THREE.InstancedMesh(treeCrownGeo, treeCrownMat, treeCount);
            trunkMesh.frustumCulled = false; crownMesh.frustumCulled = false;
            trunkMesh.castShadow = true; crownMesh.castShadow = true;
            scene.add(trunkMesh, crownMesh);
        }
        if (rockCount){
            rockMesh = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
            rockMesh.frustumCulled = false;
            rockMesh.castShadow = true;
            scene.add(rockMesh);
        }
    }
    function placeScenery(vs){
        for (let i = 0; i < treeCount; i++){
            const it = treeData[i];
            const rx = wrapRel(it.x, vs.x, TILE), ry = wrapRel(it.y, vs.y, TILE);
            const s = treeScale[i];
            if (Math.abs(rx) <= DRAW && Math.abs(ry) <= DRAW){
                const wx = vs.x + rx, wy = vs.y + ry, g = groundAt(wx, wy);
                dummy.rotation.set(0, 0, hash01(i * 7 + 1) * TAU);
                dummy.scale.set(s, s, s);
                dummy.position.set(wx, wy, g + 2.3 * s);
                dummy.updateMatrix();
                trunkMesh.setMatrixAt(i, dummy.matrix);
                dummy.position.set(wx, wy, g + 8.35 * s);
                dummy.updateMatrix();
                crownMesh.setMatrixAt(i, dummy.matrix);
            } else {
                dummy.position.set(0, 0, -1e4); dummy.rotation.set(0, 0, 0); dummy.scale.set(0, 0, 0);
                dummy.updateMatrix();
                trunkMesh.setMatrixAt(i, dummy.matrix);
                crownMesh.setMatrixAt(i, dummy.matrix);
            }
        }
        for (let i = 0; i < rockCount; i++){
            const it = rockData[i];
            const rx = wrapRel(it.x, vs.x, TILE), ry = wrapRel(it.y, vs.y, TILE);
            const s = rockScale[i];
            if (Math.abs(rx) <= DRAW && Math.abs(ry) <= DRAW){
                const wx = vs.x + rx, wy = vs.y + ry, g = groundAt(wx, wy);
                dummy.rotation.set(hash01(i * 3 + 2) * TAU, hash01(i * 3 + 4) * TAU, 0);
                dummy.position.set(wx, wy, g + 1.1 * s);
                dummy.scale.set(s, s * 0.8, s * 0.7);
                dummy.updateMatrix();
                rockMesh.setMatrixAt(i, dummy.matrix);
            } else {
                dummy.position.set(0, 0, -1e4); dummy.rotation.set(0, 0, 0); dummy.scale.set(0, 0, 0);
                dummy.updateMatrix();
                rockMesh.setMatrixAt(i, dummy.matrix);
            }
        }
        if (trunkMesh) trunkMesh.instanceMatrix.needsUpdate = true;
        if (crownMesh) crownMesh.instanceMatrix.needsUpdate = true;
        if (rockMesh) rockMesh.instanceMatrix.needsUpdate = true;
    }

    // ── clouds: fluffy groups from CLOUDS3, drifting with the wind ──
    const puffGeo = new THREE.SphereGeometry(1, 10, 8);
    const cloudMat = new THREE.MeshLambertMaterial({
        color: 0xffffff, transparent: true, opacity: 0.8, depthWrite: false });
    let cloudPool = [], cloudData = [], cloudCount = 0, cloudShadows = [];
    {
        for (let i = 0; i < 18; i++){
            const s = new THREE.Sprite(new THREE.SpriteMaterial({
                map: glowTex, color: 0x000000, transparent: true, opacity: 0, depthWrite: false }));
            s.scale.setScalar(90);
            s.visible = false;
            scene.add(s); cloudShadows.push(s);
        }
    }
    function buildClouds(){
        for (const g of cloudPool) scene.remove(g);
        cloudPool = [];
        cloudData = W.CLOUDS3 || [];
        cloudCount = cloudData.length;
        for (let i = 0; i < cloudCount; i++){
            const it = cloudData[i];
            const g = new THREE.Group();
            for (let k = 0; k < 3; k++){
                const puff = new THREE.Mesh(puffGeo, cloudMat);
                const a = (k / 3) * TAU + hash01(i * 5 + k) * 1.4;
                const r = it.s * 1.9;
                puff.position.set(Math.cos(a) * r, Math.sin(a) * r, hash01(i * 3 + k) * it.s * 0.8);
                puff.scale.setScalar(it.s * (1.5 + 0.6 * hash01(i * 7 + k)));
                g.add(puff);
            }
            g.visible = false;
            scene.add(g); cloudPool.push(g);
        }
    }
    function placeClouds(vs){
        const sf = typeof W.sunFrac === 'function' ? W.sunFrac(vs.t ?? 0) : 1;
        for (let i = 0; i < cloudCount; i++){
            const it = cloudData[i];
            const v = windAt3(it.x, it.y, it.z, vs.t, vs.gust);
            const rx = wrapRel(it.x + v.x * vs.t * 0.35, vs.x, TILE);
            const ry = wrapRel(it.y + v.y * vs.t * 0.35, vs.y, TILE);
            const g = cloudPool[i];
            if (Math.abs(rx) <= DRAW + 120 && Math.abs(ry) <= DRAW + 120){
                g.visible = true;
                g.position.set(vs.x + rx, vs.y + ry, it.z + 3 * Math.sin(vs.t * 0.05 + it.x * 0.7));
                // its shadow rides the terrain under it
                const sh = cloudShadows[i];
                if (sh){
                    sh.visible = sf > 0.08;
                    sh.position.set(vs.x + rx, vs.y + ry, groundAt(it.x, it.y) + 0.4);
                    sh.scale.setScalar(70 + it.s*7);
                    sh.material.opacity = 0.15*sf;
                }
            } else { g.visible = false; if (cloudShadows[i]) cloudShadows[i].visible = false; }
        }
    }

    // ── thermals: translucent blue streaks wherever lift3 > 0.3 near the drone ──
    const NTH = 20;
    const streaks = [];
    const probes = [];
    const probeCmp = (a, b) => b.w - a.w;
    {
        const streakGeo = new THREE.CylinderGeometry(4.5, 8, 700, 10, 1, true);
        streakGeo.rotateX(Math.PI/2);                   // Z-up world — vertical updraft columns
        for (let i = 0; i < NTH; i++){
            const m = new THREE.Mesh(streakGeo, new THREE.MeshBasicMaterial({
                color: 0x3399ff, transparent: true, opacity: 0.05,
                blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
            m.visible = false;
            scene.add(m); streaks.push(m);
        }
        for (let i = 0; i < 25; i++) probes.push({ x: 0, y: 0, w: 0 });
    }
    // heat-haze: rising shimmer inside the strongest lift columns
    const HAZE_N = 150;
    const hazeGeo = new THREE.BufferGeometry();
    const hazePos = new Float32Array(HAZE_N*3);
    hazeGeo.setAttribute('position', new THREE.BufferAttribute(hazePos, 3));
    const haze = new THREE.Points(hazeGeo, new THREE.PointsMaterial({
        color: 0xbfdcd0, size: 1.1, transparent: true, opacity: 0.2,
        depthWrite: false, blending: THREE.AdditiveBlending }));
    haze.frustumCulled = false;
    haze.visible = false;
    scene.add(haze);
    function placeThermals(vs){
        let n = 0;
        for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++){
            const px = vs.x + (i - 2) * 70, py = vs.y + (j - 2) * 70;
            const w = liftAt3(px, py, vs.z, vs.t, vs.gust);
            if (w > 0.3){ probes[n].x = px; probes[n].y = py; probes[n].w = w; n++; }
        }
        probes.sort(probeCmp);
        const m = Math.min(n, NTH);
        for (let k = 0; k < m; k++){
            const p = probes[k];
            const st = streaks[k];
            st.visible = true;
            st.position.set(p.x, p.y, groundAt(p.x, p.y) + 130);            const s = 0.5 + 0.8 * p.w;
            st.scale.set(s, s, 0.75 + 0.5 * p.w);
            st.material.opacity = clamp(0.04 + 0.09 * p.w + 0.02 * Math.sin(vs.t * 0.7 + k * 1.7), 0.03, 0.18);
        }
        for (let k = m; k < NTH; k++) streaks[k].visible = false;
        // heat-haze: rising shimmer inside the strongest columns, sun-driven
        const sf = typeof W.sunFrac === 'function' ? W.sunFrac(vs.t ?? 0) : 1;
        if (m > 0 && sf > 0.12){
            haze.visible = true;
            for (let k = 0; k < HAZE_N; k++){
                const p = probes[k % m];
                const a = hash01(k*1.7)*Math.PI*2;
                const d = Math.sqrt(hash01(k*2.3))*9;
                const rise = (vs.t*(6 + p.w*5) + hash01(k*3.1)*90) % 90;
                hazePos[k*3] = p.x + Math.cos(a)*d;
                hazePos[k*3+1] = p.y + Math.sin(a)*d;
                hazePos[k*3+2] = groundAt(p.x, p.y) + 6 + rise;
            }
            hazeGeo.attributes.position.needsUpdate = true;
        } else haze.visible = false;
    }

    // ── wind: 3D streak arrows aligned with windV3 direction and magnitude ──
    const NW = 12;
    const windArrows = [];
    const FWD = new THREE.Vector3(1, 0, 0);
    const VDIR = new THREE.Vector3();
    {
        const shaftGeo = new THREE.BoxGeometry(9, 0.34, 0.34);
        const headGeo = new THREE.ConeGeometry(0.95, 2.4, 6);
        const wmat = new THREE.MeshBasicMaterial({ color: 0x2a6a9a, transparent: true, opacity: 0.75 });
        for (let i = 0; i < NW; i++){
            const g = new THREE.Group();
            const shaft = new THREE.Mesh(shaftGeo, wmat);
            shaft.position.x = 3.5;
            const head = new THREE.Mesh(headGeo, wmat);
            head.rotation.z = -Math.PI / 2;
            head.position.x = 8.9;
            g.add(shaft, head);
            g.visible = false;
            scene.add(g); windArrows.push(g);
        }
    }
    function placeWind(vs){
        const hzList = (typeof W.hazards === 'function' ? W.hazards(vs.t ?? 0) : []) || [];
        for (let i = 0; i < NW; i++){
            const ang = (i / NW) * TAU + 0.25 * Math.sin(vs.t * 0.12);
            const px = vs.x + 90 * Math.cos(ang), py = vs.y + 90 * Math.sin(ang);
            const v = windAt3(px, py, vs.z + 8, vs.t, vs.gust);
            const mag = v.length();
            const a = windArrows[i];
            // inside a tornado's circulation the wind vector rotates through 360° and the arrow
            // spins like a propeller — hide it there; the rotating funnel tells that story
            let inVortex = false;
            for (const h of hzList){
                if (h.type !== 'tornado') continue;
                const dx = ((((px - h.x + TILE/2) % TILE) + TILE) % TILE) - TILE/2;
                const dy = ((((py - h.y + TILE/2) % TILE) + TILE) % TILE) - TILE/2;
                if (dx*dx + dy*dy < (h.r*2.4)**2){ inVortex = true; break; }
            }
            if (mag > 0.05 && !inVortex){
                a.visible = true;
                a.position.set(px, py, Math.max(vs.z + 14, groundAt(px, py) + 7));
                VDIR.copy(v).divideScalar(mag);
                a.quaternion.setFromUnitVectors(FWD, VDIR);
                a.scale.set(0.7 + 0.45 * mag, 1, 1);
            } else a.visible = false;
        }
    }

    // ── wingtip vortex wake: two curling condensation streamers shed from the manta's tips ──
    const VORT_N = 46;
    function makeVortex(phase){
        const geo = new THREE.BufferGeometry();
        const pos = new Float32Array(VORT_N*3);
        const alpha = new Float32Array(VORT_N);
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
        const line = new THREE.Line(geo, new THREE.ShaderMaterial({
            uniforms: { uColor: { value: new THREE.Color(0xffffff) } },
            vertexShader: 'attribute float aAlpha; varying float vA;\n'
                + 'void main(){ vA = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
            fragmentShader: 'uniform vec3 uColor; varying float vA;\n'
                + 'void main(){ gl_FragColor = vec4(uColor, vA); }',
            transparent: true, depthWrite: false }));
        line.frustumCulled = false;
        scene.add(line);
        return { line, geo, phase, n: 0,
                 ox: new Float32Array(VORT_N), oy: new Float32Array(VORT_N),
                 oz: new Float32Array(VORT_N), age: new Float32Array(VORT_N) };
    }
    const vortexL = makeVortex(0), vortexR = makeVortex(Math.PI);
    const tipL = new THREE.Vector3(), tipR = new THREE.Vector3();
    function stepVortex(v, tip, dt, intensity){
        for (let k = VORT_N - 1; k > 0; k--){
            v.ox[k] = v.ox[k - 1]; v.oy[k] = v.oy[k - 1]; v.oz[k] = v.oz[k - 1];
            v.age[k] = v.age[k - 1] + dt;
        }
        v.age[0] = 0;
        v.n = Math.min(v.n + 1, VORT_N);
        for (let k = 1; k < v.n; k++){
            const a = v.age[k];
            const spread = a*0.5, spin = a*3.8 + v.phase;
            v.ox[k] = Math.cos(spin)*spread*0.45;
            v.oy[k] = Math.sin(spin)*spread;
            v.oz[k] = -a*1.15;
        }
        const pa = v.geo.attributes.position.array, aa = v.geo.attributes.aAlpha.array;
        for (let k = 0; k < v.n; k++){
            pa[k*3] = tip.x + v.ox[k];
            pa[k*3+1] = tip.y + v.oy[k];
            pa[k*3+2] = tip.z + v.oz[k];
            aa[k] = 0.5*(1 - v.age[k]/7)*intensity;
        }
        v.geo.setDrawRange(0, v.n);
        v.geo.attributes.position.needsUpdate = true;
        v.geo.attributes.aAlpha.needsUpdate = true;
    }
    function pushVortices(vs, dt){
        const spd = Math.hypot(vs.vx ?? 0, vs.vy ?? 0, vs.vz ?? 0);
        const intensity = clamp((spd - 5)/11, 0, 1);
        if (intensity < 0.03){ vortexL.n = 0; vortexR.n = 0; return; }
        tipL.set(0.3, 3.8, 0); drone.localToWorld(tipL);
        tipR.set(0.3, -3.8, 0); drone.localToWorld(tipR);
        stepVortex(vortexL, tipL, dt, intensity);
        stepVortex(vortexR, tipR, dt, intensity);
    }
    const MANTA_MM = 16/1000;                       // mm → sim units (≈8-unit span at the 500 mm default)
    function buildManta(){
        try {
            const parts = buildAirframeParts(defaults());
            const g = new THREE.Group();
            const keep = new Set(['wing-skins', 'motor-pod', 'nacelle', 'collar',
                'tail-vane', 'elevons', 'port-flaps', 'fuselage-pod']);
            for (const part of parts){
                if (!keep.has(part.name)) continue;
                const col = part.name === 'wing-skins' ? 0xc9ced8
                    : (part.name === 'elevons' || part.name === 'port-flaps') ? 0xff8833
                    : part.name === 'fuselage-pod' ? 0x8a8aa8
                    : 0x4a4a5e;
                for (const s of part.solids){
                    if (!s || !s.V || !s.I || !s.V.length) continue;
                    const n = s.V.length/3;
                    const pos = new Float32Array(n*3);
                    for (let i = 0; i < n; i++){
                        // manta frame mm (+x span, +y up, +z chord-aft) → sim (+x fwd, +y lateral, +z up)
                        pos[i*3]     =  s.V[i*3 + 2]*MANTA_MM;   // forward = −chord
                        pos[i*3 + 1] = -s.V[i*3 + 0]*MANTA_MM;   // lateral = −span
                        pos[i*3 + 2] =  s.V[i*3 + 1]*MANTA_MM;   // up = +y
                    }
                    const geo = new THREE.BufferGeometry();
                    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
                    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(s.I), 1));
                    geo.computeVertexNormals();
                    g.add(new THREE.Mesh(geo, mat(col, 1)));
                }
            }
            if (g.children.length) return g;
        } catch(e){ /* fall back to the generic form */ }
        return null;
    }
    function buildGeneric(){
        const g = new THREE.Group();
        const hull = mat(0x8a8aa8);
        const rim = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.42, 10, 26), mat(0xb0b0c4));
        rim.rotation.y = Math.PI/2; rim.position.x = 1.3;
        const body = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.45, 4.8, 14), hull);
        body.rotation.z = -Math.PI/2; body.position.x = -0.7;
        const fan = new THREE.Mesh(new THREE.CylinderGeometry(1.95, 1.95, 0.5, 14), mat(0x4a4a5e, 0.65));
        fan.rotation.z = -Math.PI/2; fan.position.x = 1.3;
        const wing = new THREE.Mesh(new THREE.BoxGeometry(1.7, 11.5, 0.26), mat(0xff8833));
        wing.position.x = 0.4;
        const stab = new THREE.Mesh(new THREE.BoxGeometry(0.9, 3.4, 0.22), hull);
        stab.position.set(-2.4, 0, 0);
        const fin = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.26, 3.0), hull);
        fin.position.set(-2.4, 0, 1.5);
        const nose = new THREE.Mesh(new THREE.ConeGeometry(1.5, 2.4, 14), hull);
        nose.rotation.z = -Math.PI/2; nose.position.x = 3.6;
        g.add(rim, body, fan, wing, stab, fin, nose);
        return g;
    }
    const drone = buildManta() || buildGeneric();
    scene.add(drone);
    drone.traverse(o => { if (o.isMesh) o.castShadow = true; });
    // stern glow — the engine's jet, brighter as the airspeed climbs
    const engineGlow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTex, color: 0xffa050, transparent: true, opacity: 0,
        depthWrite: false, blending: THREE.AdditiveBlending }));
    engineGlow.scale.setScalar(4.2);
    engineGlow.position.set(-3.6, 0, 0);
    drone.add(engineGlow);

    // ── sky state: day / night / cycle — the sun's elevation drives everything ──
    let skyMode = 'cycle';
    const COL_DAY = new THREE.Color(0x9cc3e4), COL_NIGHT = new THREE.Color(0x06070f);
    const FOG_DAY = new THREE.Color(0xa9c9e6), FOG_NIGHT = new THREE.Color(0x06070f);
    const SKY_DAY = new THREE.Color(0xd8ecff), SKY_NIGHT = new THREE.Color(0x161a2c);
    const GND_DAY = new THREE.Color(0x5a7a4a), GND_NIGHT = new THREE.Color(0x0a0c12);
    const SUN_DAY = new THREE.Color(0xffffff), SUN_NIGHT = new THREE.Color(0x8899cc);
    const starGeo = new THREE.BufferGeometry();
    {
        const N = 420, pos = new Float32Array(N * 3);
        for (let i = 0; i < N; i++){
            const th = Math.random() * Math.PI * 2, ph = Math.acos(Math.random() * 0.92 + 0.05);
            const r = 900;
            pos[i * 3] = r * Math.sin(ph) * Math.cos(th);
            pos[i * 3 + 1] = r * Math.sin(ph) * Math.sin(th);
            pos[i * 3 + 2] = r * Math.cos(ph) * 0.6 + 120;
        }
        starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    }
    const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({
        color: 0xcfe0ff, size: 2.2, transparent: true, opacity: 0, depthWrite: false }));
    stars.frustumCulled = false;
    scene.add(stars);
    const navLight = new THREE.PointLight(0xff6633, 0, 26);
    navLight.position.set(-2.2, 0, 0.4);
    drone.add(navLight);
    function applySky(vs){
        const t = vs.t ?? 0;
        const f = skyMode === 'cycle'
            ? (typeof W.sunFrac === 'function' ? W.sunFrac(t) : 1)
            : skyMode === 'night' ? 0 : 1;
        const n = 1 - f;
        // warm horizon at dawn/dusk
        const warm = clamp(1 - Math.abs(f - 0.5)*4, 0, 1);
        scene.background.copy(COL_DAY).lerp(COL_NIGHT, n);
        if (scene.fog){
            scene.fog.color.copy(FOG_DAY).lerp(FOG_NIGHT, n);
            scene.fog.near = 160 - 80 * n; scene.fog.far = 560 - 240 * n;
        }
        sun.intensity = (2.0 - 1.4*warm) * f + 0.2 * n;
        sun.color.copy(SUN_DAY).lerp(SUN_NIGHT, n).lerp(new THREE.Color(0xff8844), warm*0.65);
        hemi.intensity = 1.15 * f + 0.18 * n;
        hemi.color.copy(SKY_DAY).lerp(SKY_NIGHT, n).lerp(new THREE.Color(0xffb070), warm*0.4);
        hemi.groundColor.copy(GND_DAY).lerp(GND_NIGHT, n);
        stars.material.opacity = 0.9 * n;
        navLight.intensity = 1.6 * n;
        cloudMat.color.setRGB(1 - 0.8*n - 0.25*warm, 1 - 0.78*n - 0.18*warm, 1 - 0.7*n);
        // the sun actually moves with the cycle — and the light + glow + shadows follow it
        const az = 0.6 + t*0.002;
        const el = (f - 0.5)*Math.PI*0.72;
        const sdx = Math.cos(az)*Math.cos(el), sdy = Math.sin(az)*Math.cos(el), sdz = Math.sin(el);
        sun.position.set(vs.x + sdx*900, vs.y + sdy*900, sdz*900);
        sun.target.position.set(vs.x, vs.y, 0);
        sunGlow.position.copy(sun.position);
        sunGlow.material.opacity = clamp(f*1.5, 0, 1);
        moonGlow.position.set(vs.x - sdx*900, vs.y - sdy*900, Math.max(60, -sdz*900));
        moonGlow.material.opacity = n*0.85;
        // sky dome palette
        skyDome.material.uniforms.uTop.value.copy(new THREE.Color(0x3d6f9e))
            .lerp(new THREE.Color(0x02030a), n);
        skyDome.material.uniforms.uHor.value.copy(new THREE.Color(0x9cc3e4))
            .lerp(new THREE.Color(0x0b0f1e), n)
            .lerp(new THREE.Color(0xd8905a), warm*0.55);
        // the engine jet glows with airspeed
        const spd = Math.hypot(vs.vx ?? 0, vs.vy ?? 0, vs.vz ?? 0);
        engineGlow.material.opacity = clamp((spd - 4)/12, 0, 0.85)*(0.35 + 0.65*f);
        // water + aurora + sway follow the light
        waterMat.uniforms.uTime.value = t;
        waterMat.uniforms.uSun.value = f;
        auroraMat.uniforms.uTime.value = t;
        auroraMat.uniforms.uA.value = 0.85*n;
        aurora.position.set(vs.x, vs.y, 620);
        const wmag = windAt3(vs.x, vs.y, vs.z, t, vs.gust).length();
        windUniform.value = clamp(wmag/9, 0, 1.6);
        if (treeCrownMat.userData.shader) treeCrownMat.userData.shader.uniforms.uTime.value = t;
    }
    const XAX = new THREE.Vector3(1, 0, 0), YAX = new THREE.Vector3(0, 1, 0), ZAX = new THREE.Vector3(0, 0, 1);
    const qYaw = new THREE.Quaternion(), qPitch = new THREE.Quaternion(), qRoll = new THREE.Quaternion();
    let lastPsi = null, bank = 0, pitch = 0;
    function poseDrone(vs, dt){
        const vh = Math.hypot(vs.vx, vs.vy);
        pitch = lerp(pitch, clamp(Math.atan2(vs.vz, vh || 1), -0.7, 0.7), 1 - Math.pow(0.02, dt));
        if (lastPsi !== null){
            const dpsi = Math.atan2(Math.sin(vs.psi - lastPsi), Math.cos(vs.psi - lastPsi));
            bank = lerp(bank, clamp(-dpsi / Math.max(dt, 1e-3) * 0.9, -1.05, 1.05), 1 - Math.pow(0.02, dt));
        }
        lastPsi = vs.psi;
        qYaw.setFromAxisAngle(ZAX, vs.psi);
        qPitch.setFromAxisAngle(YAX, -pitch);          // climb = nose up
        qRoll.setFromAxisAngle(XAX, bank);             // left turn = left wing down
        drone.quaternion.copy(qYaw).multiply(qPitch).multiply(qRoll);
        drone.position.set(vs.x, vs.y, vs.z);
    }

    // ── fading trail: ring-buffer line, per-vertex alpha ──
    const TRAIL_N = 64;
    const trailPos = new Float32Array(TRAIL_N * 3);
    const trailAlpha = new Float32Array(TRAIL_N);
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
    trailGeo.setAttribute('aAlpha', new THREE.BufferAttribute(trailAlpha, 1));
    const trail = new THREE.Line(trailGeo, new THREE.ShaderMaterial({
        uniforms: { uColor: { value: new THREE.Color(0xff8833) } },
        vertexShader: 'attribute float aAlpha; varying float vA;\n'
            + 'void main(){ vA = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'uniform vec3 uColor; varying float vA;\n'
            + 'void main(){ gl_FragColor = vec4(uColor, vA); }',
        transparent: true, depthWrite: false }));
    trail.frustumCulled = false;
    scene.add(trail);
    const trailLast = new THREE.Vector3();
    let trailHead = 0, trailCount = 0;
    function pushTrail(vs){
        const dx = vs.x - trailLast.x, dy = vs.y - trailLast.y, dz = vs.z - trailLast.z;
        if (dx * dx + dy * dy + dz * dz < 0.36) return;
        trailLast.set(vs.x, vs.y, vs.z);
        trailPos[trailHead * 3] = vs.x;
        trailPos[trailHead * 3 + 1] = vs.y;
        trailPos[trailHead * 3 + 2] = vs.z;
        trailAlpha[trailHead] = 0.55;
        trailHead = (trailHead + 1) % TRAIL_N;
        trailCount = Math.min(trailCount + 1, TRAIL_N);
        for (let c = 1; c < trailCount; c++){
            const f = 1 - c / trailCount;
            trailAlpha[(trailHead - 1 - c + 2 * TRAIL_N) % TRAIL_N] = 0.55 * f * f;
        }
        trailGeo.setDrawRange(0, trailCount);
        trailGeo.attributes.position.needsUpdate = true;
        trailGeo.attributes.aAlpha.needsUpdate = true;
    }

    // ── chase camera: smooth lerp behind the drone, orbitable, never below ground ──
    const camTarget = new THREE.Vector3(), camDesired = new THREE.Vector3(), fwd = new THREE.Vector3();
    function updateCamera(vs, dt){
        camTarget.set(vs.x, vs.y, vs.z);
        if (ctrl) ctrl.target.lerp(camTarget, 1 - Math.pow(0.0005, dt));
        const gC = groundAt(cam.position.x, cam.position.y);
        if (cam.position.z < gC + 1.2) cam.position.z = gC + 1.2;
        if (!interacting){
            fwd.set(Math.cos(vs.psi), Math.sin(vs.psi), 0);
            camDesired.set(vs.x - fwd.x * CAM_DIST, vs.y - fwd.y * CAM_DIST, vs.z + CAM_ALT);
            cam.position.lerp(camDesired, 1 - Math.pow(0.02, dt));
        }
        if (ctrl) ctrl.update();
        else cam.lookAt(camTarget);
        // cinematic: FOV kicks with speed, the camera shakes in violent air
        const spd = Math.hypot(vs.vx ?? 0, vs.vy ?? 0, vs.vz ?? 0);
        const fovT = 58 + clamp((spd - 6)*0.7, 0, 9);
        cam.fov += (fovT - cam.fov)*Math.min(1, dt*2.5);
        cam.updateProjectionMatrix();
        const wmag = windAt3(vs.x, vs.y, vs.z, vs.t, vs.gust).length();
        const shake = clamp((wmag - 5)/18, 0, 1);
        if (shake > 0.02){
            cam.position.x += (Math.random() - 0.5)*shake*1.5;
            cam.position.y += (Math.random() - 0.5)*shake*1.5;
            cam.position.z += (Math.random() - 0.5)*shake*0.8;
        }
    }

    // ── first build + swap to the real world3d module when it lands ──
    terrainGeo = buildTerrainGeometry();
    resetTiles();
    buildScenery();
    buildClouds();
    const builtVersion = worldVersion;
    import(WORLD_URL.href).then(() => {
        if (worldVersion <= builtVersion) return;
        const old = terrainGeo;
        terrainGeo = buildTerrainGeometry();
        for (const t of tiles) t.geometry = terrainGeo;
        if (old) old.dispose();
        buildScenery();
        buildClouds();
    }, () => {});

    // ── hazards: storm clouds, tornado funnels, rain streaks, lightning flashes ──
    const hazClouds = [];
    for (let i = 0; i < 3; i++){
        const g = new THREE.Group();
        for (let k = 0; k < 4; k++){
            const puff = new THREE.Mesh(new THREE.SphereGeometry(30, 10, 8),
                mat(0x22242e, 0.82));
            puff.position.set((k - 1.5)*26, (hash01(i*7 + k) - 0.5)*14, (hash01(i*5 + k) - 0.5)*8);
            g.add(puff);
        }
        g.visible = false;
        scene.add(g); hazClouds.push(g);
    }
    const funnels = [];
    for (let i = 0; i < 2; i++){
        const fn = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 14, 260, 14, 1, true),
            mat(0x8899aa, 0.34));
        fn.rotation.x = Math.PI/2;
        fn.visible = false;
        scene.add(fn); funnels.push(fn);
    }
    const RAIN_N = 260;
    const rainGeo = new THREE.BufferGeometry();
    const rainPos = new Float32Array(RAIN_N*3);
    rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
    const rain = new THREE.Points(rainGeo, new THREE.PointsMaterial({
        color: 0x88aacc, size: 0.8, transparent: true, opacity: 0.55, depthWrite: false }));
    rain.frustumCulled = false;
    rain.visible = false;
    scene.add(rain);
    let flashT = 0;
    // lightning: a jagged bolt flashes from the storm base
    const bolt = new THREE.Line(new THREE.BufferGeometry(),
        new THREE.LineBasicMaterial({ color: 0xdfe8ff, transparent: true, opacity: 0.92 }));
    bolt.frustumCulled = false; bolt.visible = false;
    scene.add(bolt);
    let boltT = 0;
    // tornado debris: a spinning ring of dirt at the funnel base
    const DEBRIS_N = 36;
    const debrisGeo = new THREE.BufferGeometry();
    const debrisPos = new Float32Array(DEBRIS_N*3);
    debrisGeo.setAttribute('position', new THREE.BufferAttribute(debrisPos, 3));
    const debris = new THREE.Points(debrisGeo, new THREE.PointsMaterial({
        color: 0x8a8270, size: 1.6, transparent: true, opacity: 0.85, depthWrite: false }));
    debris.frustumCulled = false; debris.visible = false;
    scene.add(debris);
    function placeHazards(vs, dt){
        const list = (typeof W.hazards === 'function' ? W.hazards(vs.t ?? 0) : []) || [];
        let ci = 0, fi = 0, rainHazards = [];
        for (const hz of list){
            const rx = wrapRel(hz.x, vs.x, TILE), ry = wrapRel(hz.y, vs.y, TILE);
            if (Math.abs(rx) > 600 || Math.abs(ry) > 600) continue;
            if (hz.type === 'storm' || hz.type === 'rain'){
                rainHazards.push(hz);
                if (ci < hazClouds.length){
                    const c = hazClouds[ci++];
                    c.visible = true;
                    c.position.set(rx, ry, 330 + 30*Math.sin(vs.t*0.4 + hz.ph));
                    c.scale.setScalar(0.7 + 0.4*hz.w);
                }
            }
            if (hz.type === 'tornado'){
                if (ci < hazClouds.length){
                    const c = hazClouds[ci++];
                    c.visible = true;
                    c.position.set(rx, ry, 380);
                    c.scale.setScalar(0.45 + 0.3*hz.w);
                }
                if (fi < funnels.length){
                    const fn = funnels[fi++];
                    fn.visible = true;
                    fn.position.set(rx, ry, groundAt(hz.x, hz.y) + 130);
                    fn.scale.setScalar(0.55 + 0.45*hz.w);
                    fn.rotation.z = vs.t*2.6 + hz.ph;
                }
                // spinning debris ring at the base
                debris.visible = true;
                for (let k = 0; k < DEBRIS_N; k++){
                    const a = k/DEBRIS_N*TAU + vs.t*5.5*(0.6 + 0.4*hash01(k*3.1)) + hz.ph;
                    const d = 5 + hash01(k*7.7)*hz.r*0.8;
                    debrisPos[k*3] = rx + Math.cos(a)*d;
                    debrisPos[k*3+1] = ry + Math.sin(a)*d;
                    debrisPos[k*3+2] = groundAt(hz.x, hz.y) + 1 + hash01(k*5.3)*16*hz.w;
                }
                debrisGeo.attributes.position.needsUpdate = true;
            }
        }
        if (!list.some(hz => hz.type === 'tornado')) debris.visible = false;
        for (; ci < hazClouds.length; ci++) hazClouds[ci].visible = false;
        for (; fi < funnels.length; fi++) funnels[fi].visible = false;
        // rain streaks fall inside the rain + storm regions
        if (rainHazards.length){
            rain.visible = true;
            let p = 0;
            for (const hz of rainHazards){
                const n = Math.floor(RAIN_N/rainHazards.length);
                const rx = wrapRel(hz.x, vs.x, TILE), ry = wrapRel(hz.y, vs.y, TILE);
                for (let k = 0; k < n && p < RAIN_N; k++, p++){
                    const a = hash01(p*13.7)*Math.PI*2, d = Math.sqrt(hash01(p*7.1))*hz.r;
                    const fall = ((vs.t*34 + hash01(p*3.3)*320) % 320);
                    rainPos[p*3] = rx + Math.cos(a)*d;
                    rainPos[p*3+1] = ry + Math.sin(a)*d;
                    rainPos[p*3+2] = 350 - fall;
                }
            }
            for (; p < RAIN_N; p++) rainPos[p*3+2] = -999;   // hide the unused tail
            rainGeo.attributes.position.needsUpdate = true;
        } else rain.visible = false;
        // lightning: a jagged bolt + a brief sky flash when a storm peaks
        const storm = list.find(hz => hz.type === 'storm' && hz.w > 0.7);
        if (storm && Math.random() < 0.045){ boltT = 0.14; flashT = 0.16; }
        if (boltT > 0){
            boltT -= dt;
            bolt.visible = true;
            if (storm){
                const rx = wrapRel(storm.x, vs.x, TILE), ry = wrapRel(storm.y, vs.y, TILE);
                const n = 9, pts = new Float32Array(n*3);
                let x = rx + (hash01(boltT*137) - 0.5)*storm.r*0.7;
                let y = ry + (hash01(boltT*173 + 3) - 0.5)*storm.r*0.7;
                let z = 330;
                for (let i = 0; i < n; i++){
                    pts[i*3] = x; pts[i*3+1] = y; pts[i*3+2] = z;
                    x += (Math.random() - 0.5)*15; y += (Math.random() - 0.5)*15;
                    z -= 320/(n - 1);
                }
                bolt.geometry.setAttribute('position', new THREE.BufferAttribute(pts, 3));
            }
        } else bolt.visible = false;
        if (flashT > 0){
            flashT -= dt;
            hemi.intensity = 2.4;
            sun.intensity = 2.4;
        }
    }

    // ── per-frame entry ──
    const timer = new THREE.Timer();
    function update(vs){
        timer.update();
        const dt = clamp(timer.getDelta(), 0.0001, 0.1);
        applySky(vs);
        recenterTiles(vs);
        poseDrone(vs, dt);
        pushVortices(vs, dt);
        pushTrail(vs);
        placeScenery(vs);
        placeClouds(vs);
        placeThermals(vs);
        placeWind(vs);
        placeHazards(vs, dt);
        updateCamera(vs, dt);
        if (composer) composer.render();
        else if (rend) rend.render(scene, cam);
    }
    function resize(){
        const w = host.clientWidth || 1, h = host.clientHeight || 1;
        cam.aspect = w / h;
        cam.updateProjectionMatrix();
        if (rend) rend.setSize(w, h);
        if (composer) composer.setSize(w, h);
    }
    resize();
    function setSky(mode){ skyMode = (mode === 'day' || mode === 'night' || mode === 'cycle') ? mode : 'cycle'; }
    return { update, resize, setSky };
}
