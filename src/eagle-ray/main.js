// extracted from eagleray.html
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { P, ENG, WING, DUCT, HULL, portLabel } from './model.js';
import { solve } from './aero.js';
import { report, rose } from './report.js';
import { build3D, group, BOUNDS } from './build.js';
import { floorHalf, roofAt, wingBand } from './geometry/floor.js';
import { host, scene, cam, rend, ctrl } from './scene.js';
import { hydrateManta, collectManta, loadDevice } from '../core/device.js';
import { css } from '../ui/dom-util.js';
import { mountShell } from '../ui/shell.js';
import { mountSpecDrawer } from '../ui/spec-drawer.js';
import { mountDiags, setDiags } from '../ui/diags.js';
import { mountExportPanel } from '../ui/export-panel.js';
import { mountViewportTools } from '../ui/viewport-tools.js';
import { buildAirframeParts } from './solids.js';
import { massCgFast } from './mass.js';

let lastDiags = [];
let inputLock = false;

function render(){
    const S = solve();
    lastDiags = S.diags || [];
    setDiags(lastDiags);
    report(S); rose(S); build3D(S);
    // D3.5 live rollup: all-up mass, solved CG and battery position (L0 parametric —
    // the export's union-based rollup is the exact one)
    try {
        const rc = massCgFast(P, WING, DUCT);
        const mEl = document.getElementById('v-mass'), cEl = document.getElementById('v-cgz'), bEl = document.getElementById('v-batz');
        if (mEl) mEl.textContent = rc.totalMassG;
        if (cEl) cEl.textContent = rc.cgZ;
        if (bEl) bEl.textContent = rc.batteryZ;
    } catch (e) { /* readout must never kill the view */ }
    if (typeof renderBounds === 'function') renderBounds();
    if (typeof saveP === 'function') saveP();
    if (typeof saveRoutes === 'function') saveRoutes();
    if (typeof showRouteSize === 'function') showRouteSize();
    if (typeof drawSel === 'function' && typeof selId !== 'undefined') drawSel();
    window.__MANTA = { P, S, cam, ctrl, group, WING, ENG, DUCT,
                       BOUNDS, render, saveP, drawSel };   // exposed so the view can be checked
}
function resize(){
    const w = host.clientWidth, h = host.clientHeight;
    cam.aspect = w/h; cam.updateProjectionMatrix(); rend.setSize(w, h);
}
addEventListener('resize', resize);

// ═════════ controls ═════════
const BIND = [['p-dp','dp',0], ['p-v','vAir',0], ['p-bal','balance',2], ['p-cc','ccGain',0],
              ['p-m','massG',0], ['p-span','span',0], ['p-ch','chord',0], ['p-tc','tc',1], ['p-le','leFull',0],
              ['p-cg','cgBelow',0], ['p-n','n',0], ['p-occ','portOpen',0], ['p-bl','motorLen',0], ['p-re','motorPos',0],
              ['p-dr','motorDrop',0],
              ['p-pw','podWall',1],
              ['p-pmt','podMidT',2], ['p-pnf','podNoseF',2], ['p-ptr','podTailR',2], ['p-pk','podKeel',0],
              ['p-tl','tailLen',0], ['p-tw','tailW',0], ['p-td','tailDef',0], ['p-ta','tailAz',0],
              ['p-ed','elevonDef',0], ['p-ct','camTilt',0]];
function syncOne(id, key, dec){
    const el = document.getElementById(id), lab = document.getElementById('v-' + id.slice(2));
    if (!el) return;                                     // stale cached HTML without this slider must
                                                         // not kill the whole app — skip, don't throw
    el.value = P[key];
    if (Number.isFinite(+el.value) && +el.value !== P[key]) P[key] = +el.value;   // slider is the authority
    lab.textContent = (+el.value).toFixed(dec);
}
for (const [id, key, dec] of BIND){
    syncOne(id, key, dec);
    const el = document.getElementById(id);
    if (!el) continue;
    el.oninput = e => {
        P[key] = parseFloat(e.target.value);
        document.getElementById('v-' + id.slice(2)).textContent = P[key].toFixed(dec);
        if (key === 'n'){ P.portsTop = []; P.portsBot = []; sectorButtons(); }
        render();
    };
}
{
    const sel = document.getElementById('p-fsel');
    if (sel){
        sel.value = P.fuselageSel || 'standard';
        sel.onchange = () => { P.fuselageSel = sel.value; render(); };
    }
}
function sectorButtons(){
    const box = document.getElementById('sect');
    box.innerHTML = '';
    box.style.gridTemplateColumns = 'repeat(2, 1fr)';
    // One label per wing intake, top-down: P1/P2 upper (inner→outer), P3/P4 lower (inner→outer),
    // S1..S4 mirrored on the starboard wing. Upper ports feed the like-numbered ring sector; the lower pair
    // is crossed (P3 → ring 4, P4 → ring 3), so the tooltip names the destination rather than assuming it.
    for (const [sgn, surf] of [[1, 'top'], [-1, 'bottom']]){
        for (let i = 0; i < P.n; i++){
            for (const side of [-1, 1]){
                const key = side*100 + i;
                const arr = sgn > 0 ? P.portsTop : P.portsBot;
                const label = portLabel(side, sgn, i, P.n);
                const ring = (side < 0 ? 'P' : 'S') + DUCT.sectorFor(i, P.n, sgn);
                const b = document.createElement('button');
                b.textContent = label;
                b.title = (side < 0 ? 'port' : 'starboard') + ' ' + surf + ' '
                        + (i === 0 ? 'inner' : i === P.n - 1 ? 'outer' : 'station ' + (i + 1))
                        + ' intake · feeds ring ' + ring;
                if (arr.includes(key)) b.className = 'on';
                b.onclick = ()=>{
                    const k = arr.indexOf(key);
                    if (k >= 0) arr.splice(k, 1); else arr.push(key);
                    sectorButtons(); render();
                };
                box.appendChild(b);
            }
        }
    }
}
document.getElementById('b-clear').onclick = ()=>{ P.portsTop = []; P.portsBot = []; sectorButtons(); render(); };
document.getElementById('b-roll').onclick = ()=>{
    // blow over ONE wing's upper surface: more lift that side, roll away from it
    P.portsTop = []; P.portsBot = [];
    for (let i = 0; i < P.n; i++) P.portsTop.push(100 + i);
    sectorButtons(); render();
};
document.getElementById('b-pitch').onclick = ()=>{
    // both surfaces on one wing: short the pressures together and DUMP that side's lift
    P.portsTop = []; P.portsBot = [];
    for (let i = 0; i < P.n; i++){ P.portsTop.push(-100 + i); P.portsBot.push(-100 + i); }
    sectorButtons(); render();
};
document.getElementById('b-lift').onclick = ()=>{
    // symmetric: pure lift change, zero roll — the null case for the sign
    P.portsTop = []; P.portsBot = [];
    for (const side of [-1, 1]) for (let i = 0; i < P.n; i++) P.portsTop.push(side*100 + i);
    sectorButtons(); render();
};

document.getElementById('p-gh').checked = !!P.ghost;
document.getElementById('p-gh').onchange = e => { P.ghost = e.target.checked; render(); };
document.getElementById('p-an').checked = !!P.annot;
document.getElementById('p-an').onchange = e => { P.annot = e.target.checked; render(); };

const SHOWB = [['s-wing','wing'], ['s-ports','ports'], ['s-duct','duct'], ['s-floor','floor'],
               ['s-collar','collar'], ['s-nac','nacelle'], ['s-motor','motor'], ['s-tail','tail'],
               ['s-eng','engine'], ['s-av','avionics'], ['s-wire','wiring']];
function syncShow(){
    for (const [id, k] of SHOWB) document.getElementById(id).checked = P.show[k] !== false;
}
for (const [id, k] of SHOWB){
    document.getElementById(id).onchange = e => { P.show[k] = e.target.checked; render(); };
}
const setShow = on => { for (const [, k] of SHOWB) P.show[k] = on; };
document.getElementById('b-all').onclick = ()=>{ setShow(true); syncShow(); render(); };
document.getElementById('b-none').onclick = ()=>{ setShow(false); syncShow(); render(); };
document.getElementById('b-ducts').onclick = ()=>{
    setShow(false); P.show.duct = true; P.show.collar = true;
    syncShow(); render();
};
syncShow();

// ───── cross-section ─────
// Planes are WORLD space, and the model group is rotated +90° about x to fly level, so model (x,y,z) maps
// to world (x, −z, y). Every plane below is written from that mapping rather than guessed.
const CUTAX = {
    off:   null,
    span:  { lo: 0,    hi: 160, n: [-1, 0, 0] },      // model x — the classic wing section
    chord: { lo: -100, hi: 110, n: [0, 1, 0] },       // model z, +z forward
    water: { lo: -70,  hi: 35,  n: [0, 0, -1] },      // model y, +y up
};
const CLIP = [];
function cutAtMm(){
    const a = CUTAX[P.cut.axis]; if (!a) return 0;
    return a.lo + (a.hi - a.lo)*P.cut.at/100;
}
function applyClip(){
    if (typeof saveP === 'function') saveP();
    CLIP.length = 0;
    if (P.cut.half)
        CLIP.push(new THREE.Plane(new THREE.Vector3(P.cut.halfFlip ? -1 : 1, 0, 0), 0));
    const a = CUTAX[P.cut.axis];
    if (a){
        const f = P.cut.flip ? -1 : 1, d = cutAtMm();
        CLIP.push(new THREE.Plane(new THREE.Vector3(a.n[0]*f, a.n[1]*f, a.n[2]*f), d*f));
    }
    const on = CLIP.length > 0;
    if (!group) return;
    group.traverse(o => {
        if (!o.material) return;
        for (const m of (Array.isArray(o.material) ? o.material : [o.material])){
            if (m.__side === undefined) m.__side = m.side;
            m.clippingPlanes = on ? CLIP : null;
            // A cut exposes the inside of every shell, so backfaces have to draw or the sliced bodies
            // read as holes rather than cavities.
            m.side = on ? THREE.DoubleSide : m.__side;
            m.needsUpdate = true;
        }
    });
}
const CUTB = [['x-off','off'], ['x-span','span'], ['x-chord','chord'], ['x-water','water']];
function syncCut(){
    for (const [id, k] of CUTB) document.getElementById(id).classList.toggle('on', P.cut.axis === k);
    const a = CUTAX[P.cut.axis];
    document.getElementById('x-at').disabled = !a;
    document.getElementById('v-xat').textContent = a ? Math.round(cutAtMm()) : '—';
    document.getElementById('x-at').value = P.cut.at;
    document.getElementById('x-half').checked = P.cut.half;
    document.getElementById('x-flip').checked = P.cut.flip;
}
for (const [id, k] of CUTB)
    document.getElementById(id).onclick = () => { P.cut.axis = k; syncCut(); applyClip(); };
document.getElementById('x-at').oninput = e => { P.cut.at = +e.target.value; syncCut(); applyClip(); };
document.getElementById('x-half').onchange = e => { P.cut.half = e.target.checked; applyClip(); };
document.getElementById('x-flip').onchange = e => { P.cut.flip = e.target.checked; applyClip(); };
syncCut();

function renderBounds(){
    const el = document.getElementById('bnds');
    if (!el) return;
    const f1 = n => (n >= 0 ? ' ' : '') + n.toFixed(1);
    el.innerHTML = BOUNDS.map(d => {
        const ringName = typeof d.sector === 'number' ? 'S' + d.sector : d.sector;
        if (d.drawn){
            const S = P.span/2, b = d.boxes[0];
            return '<div class="d"><div class="h">' + d.id + ' · drawn bound · ' + d.surface + '</div>'
                 + '<table><tr><td>footprint</td><td class="n">'
                 + Math.round((b[1] - b[0])*S) + ' × '
                 + Math.round((b[3] - b[2])*WING.chord((b[0] + b[1])/2)) + ' mm</td></tr>'
                 + '<tr><td>span</td><td class="n">' + Math.round(b[0]*S) + ' – ' + Math.round(b[1]*S)
                 + ' mm</td></tr><tr><td>ring</td><td class="n">' + ringName + '</td></tr></table></div>';
        }
        const rows = d.gates.map(g =>
            '<tr><td class="g">' + g.tag + '</td>'
          + '<td class="n">' + f1(g.c[0]) + '</td><td class="n">' + f1(g.c[1]) + '</td>'
          + '<td class="n">' + f1(g.c[2]) + '</td>'
          + '<td class="n">' + g.wMm.toFixed(1) + '×' + g.hMm.toFixed(1) + '</td>'
          + '<td class="n">' + g.areaMm2 + '</td></tr>').join('');
        return '<div class="d"><div class="h">' + (d.label || d.id) + ' · ' + d.surface
             + ' ' + d.station + ' · → ring ' + ringName + '</div>'
             + '<table><tr><td>gate</td><td class="n">x</td><td class="n">y</td><td class="n">z</td>'
             + '<td class="n">w×h</td><td class="n">mm²</td></tr>' + rows + '</table>'
             + '<table><tr><td>mouth</td><td class="n">' + d.mouth.spanMm + ' span · '
             + d.mouth.chordMm + ' chord</td></tr>'
             + '<tr><td>run</td><td class="n">' + d.run.lengthMm + ' mm · min '
             + d.run.areaMinMm2 + ' mm² at ' + d.run.minAtPct + '%</td></tr>'
             + '<tr><td>port</td><td class="n">' + d.termination.sectorDeg + '° · arc '
             + d.termination.arcMm + ' × ' + d.termination.radialMm + '</td></tr>'
             + '<tr><td>mesh</td><td class="n">' + d.mesh.rings + ' rings × ' + d.mesh.ptsPerRing
             + ' · ' + d.mesh.points + ' pts · ±' + d.mesh.tolMm + ' mm</td></tr></table></div>';
    }).join('');
}
function showRouteSize(){
    const el = document.getElementById('rsz');
    if (!el) return;
    const raw = localStorage.getItem(ROUTE_KEY);
    if (!raw){ el.textContent = 'not saved'; return; }
    const gates = BOUNDS.reduce((a, d) => a + d.framesRaw.length, 0);
    el.textContent = BOUNDS.length + '×' + (BOUNDS[0] ? BOUNDS[0].framesRaw.length : 0)
        + ' gates · ' + Math.round(raw.length/1024) + ' kB saved';
    void gates;
}
document.getElementById('b-json').onclick = () => {    // the same document that is in storage, so what you copy is what is saved
    const t = localStorage.getItem(ROUTE_KEY) || JSON.stringify(BOUNDS, null, 2);
    let pretty = t;
    try { pretty = JSON.stringify(JSON.parse(t), null, 2); } catch (e) {}
    navigator.clipboard && navigator.clipboard.writeText(pretty);
    const b = document.getElementById('b-json');
    b.textContent = 'copied'; setTimeout(() => { b.textContent = 'copy route JSON'; }, 1200);
};

// ───── persistence ─────
// Everything the user can change lives in P, so the whole of P is the save file. Written on every render and
// on every clip change, which is every path a control can take.
const SAVE_KEY = 'manta.settings.v6';   // v6: post straight-shot ducts / pod / sled — old saves
                                        // carried pre-rewrite edits that no longer apply
// THE ROUTES ARE WRITTEN OUT IN FULL, not as deltas. P holds only what the user CHANGED — gateEdits and
// gateDrops — which is the right authority (the route stays derived, so moving the motor still reroutes),
// but it means an untouched model stores literally "{}" for its routing. The complete bounds array is the
// document the ducts are defined by, so it is serialised on every build: every duct, every gate, its centre,
// its axes, its four corners and its area, in millimetres, next to the airframe numbers they were derived
// from. Written, never read back — reading it would freeze routes that must follow the parameters.
const ROUTE_KEY = 'manta.routes.v1';
function saveRoutes(){
    if (saveHold || !BOUNDS.length) return;
    const r3 = v => Math.round(v*1000)/1000;
    const corners = f => {
        const [cx, cy, cz] = f.c, [wx, wy, wz] = f.w, [hx, hy, hz] = f.h;
        return [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([sw, sh]) => [
            r3(cx + wx*sw*f.hw + hx*sh*f.hh),
            r3(cy + wy*sw*f.hw + hy*sh*f.hh),
            r3(cz + wz*sw*f.hw + hz*sh*f.hh)]);
    };
    try {
        localStorage.setItem(ROUTE_KEY, JSON.stringify({
            savedAt: new Date().toISOString(),
            units: 'mm',
            note: 'Complete duct routing. A passage is the ordered rectangles it passes through; '
                + 'gate 1 is the aperture the vestibule terminates on, the last is the ring sector. '
                + 'Starboard only — the port wing is this mirrored in X.',
            airframe: { span: P.span, chord: P.chord, tc: P.tc, leFull: P.leFull, n: P.n,
                        portOpen: P.portOpen, motorLen: P.motorLen, motorPos: P.motorPos,
                        motorDrop: P.motorDrop },
            handEdits: { movedCorners: P.gateEdits, deletedGates: P.gateDrops, movedPlenums: P.boxEdits },
            drawnBounds: P.drawn,
            ducts: BOUNDS.filter(d => !d.drawn).map(d => ({
                id: d.id, sector: d.sector, surface: d.surface, station: d.station,
                mouth: d.mouth, run: d.run, termination: d.termination,
                gates: d.framesRaw.map((f, i) => ({
                    n: i + 1, key: d.id + '|' + f.oi, tag: f.tag,
                    centre: f.c.map(r3), wAxis: f.w.map(r3), hAxis: f.h.map(r3),
                    wMm: r3(f.hw*2), hMm: r3(f.hh*2), areaMm2: Math.round(4*f.hw*f.hh),
                    corners: corners(f),
                    edited: !!P.gateEdits[d.id + '|' + f.oi],
                })),
            })),
        }));
    } catch (e) {}
}
let saveHold = false;
function saveP(){
    if (saveHold) return;
    try {
        localStorage.setItem(SAVE_KEY, JSON.stringify(P));
        collectManta(P);
        // Superseded save files are dead weight and a trap: a stale one shadows a new default the moment its
        // key is reused. Clear them on the first successful write of the current key.
        for (let i = localStorage.length - 1; i >= 0; i--){
            const k = localStorage.key(i);
            if (k && k.indexOf('manta.settings.') === 0 && k !== SAVE_KEY) localStorage.removeItem(k);
        }
    } catch (e) {}
}
function loadP(){
    let raw = null, fromV5 = false;
    try {
        raw = localStorage.getItem(SAVE_KEY);
        if (!raw){                                       // v5 → v6 migration: the duct rewrite only
            raw = localStorage.getItem('manta.settings.v5');   // invalidated the ROUTE EDITS — every other
            fromV5 = !!raw;                              // setting the user chose is still theirs to keep
        }
    } catch (e) {}
    if (!raw) return;
    let o = null;
    try { o = JSON.parse(raw); } catch (e) { return; }
    if (!o || typeof o !== 'object') return;
    if (fromV5){ delete o.gateEdits; delete o.gateDrops; delete o.boxEdits; delete o.drawn; }
    // Merge rather than replace: a stored file from an older build must not delete keys this build needs.
    // VISIBILITY IS NOT RESTORED. It is a viewing state, not a setting, and a session that ended with parts
    // hidden should not open with an invisible aircraft — which is exactly what happened.
    delete o.show;
    for (const k of ['gateEdits', 'gateDrops', 'boxEdits', 'drawn']){
        if (k === 'drawn'){ P.drawn = Array.isArray(o.drawn) ? JSON.parse(JSON.stringify(o.drawn)) : []; delete o.drawn; continue; }
        P[k] = (o[k] && typeof o[k] === 'object') ? JSON.parse(JSON.stringify(o[k])) : {};
        delete o[k];
    }
    for (const k of Object.keys(P)){
        if (!(k in o)) continue;
        const a = P[k], b = o[k];
        if (Array.isArray(a) && Array.isArray(b)) P[k] = b.slice();
        else if (a && typeof a === 'object' && b && typeof b === 'object') Object.assign(P[k], b);
        else if (typeof a === typeof b) P[k] = b;
    }
    // The shared device record wins over this page's own save: it is the newer source of truth.
    hydrateManta(P);
    // Sliders are clamped to their control's range, so a stored value from a wider range cannot strand one.
    for (const [id, key] of BIND){
        const el = document.getElementById(id);
        if (!el) continue;
        const lo = +el.min, hi = +el.max;
        if (typeof P[key] === 'number') P[key] = Math.min(hi, Math.max(lo, P[key]));
    }
}

// ───── selection & gizmo ─────
// A duct is selected by clicking it; its routing gates then show as rectangles with a handle at each corner.
// Dragging a handle rewrites that gate and the passage re-lofts through the new rectangle — the gizmo edits
// the ROUTE, never the mesh.
const SEL = new THREE.Group();
SEL.rotation.x = Math.PI/2;                 // the model group's own orientation, so gates land where drawn
scene.add(SEL);
const gizmo = new TransformControls(cam, rend.domElement);
gizmo.setSpace('world');
gizmo.setSize(0.7);
scene.add(gizmo.getHelper());
const handleProxy = new THREE.Object3D();
scene.add(handleProxy);
let selId = null, selGate = -1, selCorner = -1, selLabel = null;

const HMAT = new THREE.MeshBasicMaterial({ color: 0x6fd3ff });
const HMAT_ON = new THREE.MeshBasicMaterial({ color: 0xffb347 });
const LMAT = new THREE.LineBasicMaterial({ color: 0x6fd3ff, transparent: true, opacity: 0.9 });
const LMAT_DIM = new THREE.LineBasicMaterial({ color: 0x3a7fa8, transparent: true, opacity: 0.55 });
const handles = [], lines = [];

function gateCorners(f){
    const c = new THREE.Vector3(f.c[0], f.c[1], f.c[2]);
    const w = new THREE.Vector3(f.w[0], f.w[1], f.w[2]);
    const hv = new THREE.Vector3(f.h[0], f.h[1], f.h[2]);
    return [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([sw, sh]) =>
        c.clone().addScaledVector(w, sw*f.hw).addScaledVector(hv, sh*f.hh));
}
function clearSel(){
    while (SEL.children.length){ const o = SEL.children.pop();
        if (o.geometry) o.geometry.dispose(); }
    handles.length = 0; lines.length = 0;
}
// Dim everything that is not the selection. The mirrored twin of the selected duct stays bright with it —
// they are one passage, drawn twice.
function applyDim(){
    if (!group) return;
    group.traverse(o => {
        if (!o.isMesh || !o.material) return;
        const m = o.material;
        if (!m.userData.baseOpacity){
            m.userData.baseOpacity = m.opacity;
            m.userData.baseTransparent = m.transparent;
        }
        const mine = selId && o.userData.pick === selId;
        // Only the OTHER passages drop back. The airframe stays as it is: it is the context you judge a route
        // against, and the skin is already translucent — dimming it too just deletes the reference.
        const dim = selId && !mine && o.userData.pick;
        m.transparent = dim ? true : m.userData.baseTransparent;
        m.opacity = dim ? 0.14 : m.userData.baseOpacity;
        m.depthWrite = dim ? false : true;
        m.needsUpdate = true;
    });
}

// A plenum corner in world space: planform (ax, t) lifted to just under the skin — the same surface the
// chamber roof is built from, so the handles ride the wing wherever the bound is dragged.
function boxCornerWorld(rec, b, ci){
    const S = P.span/2;
    const ax = [b[0], b[1], b[1], b[0]][ci];
    const t = [b[2], b[2], b[3], b[3]][ci];
    const y = WING.gull(ax) + rec.sgn*Math.max(floorHalf(ax, t) + 0.4, roofAt(ax, t));
    return new THREE.Vector3(rec.sgnX*S*ax, y, WING.zLE(ax) - WING.chord(ax)*t);
}
function drawSel(){
    clearSel();
    applyDim();
    if (!selId) return;
    const rec = BOUNDS.find(b => b.id === selId);
    if (!rec) return;
    lines.length = 0;
    // THE PLENUM BOUNDS — the walled footprint on the wing, drawn at roof height. Sides sampled so the
    // outline follows the skin, corners carry handles. Same interaction grammar as the gates.
    (rec.boxes || []).forEach((b, bi) => {
        const pts = [];
        const seg = (c0, c1) => {
            for (let q = 0; q < 8; q++){
                const f = q/8;
                const ax = c0[0] + (c1[0] - c0[0])*f, t = c0[1] + (c1[1] - c0[1])*f;
                const y = WING.gull(ax) + rec.sgn*Math.max(floorHalf(ax, t) + 0.4, roofAt(ax, t));
                pts.push(new THREE.Vector3(rec.sgnX*(P.span/2)*ax, y, WING.zLE(ax) - WING.chord(ax)*t));
            }
        };
        const cs = [[b[0], b[2]], [b[1], b[2]], [b[1], b[3]], [b[0], b[3]]];
        for (let e = 0; e < 4; e++) seg(cs[e], cs[(e + 1)%4]);
        pts.push(pts[0].clone());
        const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
            (selBox === bi && selGate < 0) ? LMAT : LMAT_DIM);
        ln.userData.box = bi;
        SEL.add(ln); lines.push(ln);
        for (let ci = 0; ci < 4; ci++){
            const m = new THREE.Mesh(new THREE.SphereGeometry(2.1, 10, 8),
                (selBox === bi && selBoxCorner === ci) ? HMAT_ON : HMAT);
            m.position.copy(boxCornerWorld(rec, b, ci));
            m.userData.box = bi; m.userData.boxCorner = ci;
            SEL.add(m); handles.push(m);
        }
    });
    rec.framesRaw.forEach((f, gi) => {
        const q = gateCorners(f);
        const g = new THREE.BufferGeometry().setFromPoints([q[0], q[1], q[2], q[3], q[0]]);
        const ln = new THREE.Line(g, gi === selGate ? LMAT : LMAT_DIM);
        ln.userData.gate = gi;
        SEL.add(ln); lines.push(ln);
        q.forEach((p, ci) => {
            const m = new THREE.Mesh(new THREE.SphereGeometry(1.9, 10, 8),
                (gi === selGate && ci === selCorner) ? HMAT_ON : HMAT);
            m.position.copy(p);
            m.userData.gate = gi; m.userData.corner = ci;
            SEL.add(m); handles.push(m);
        });
    });
    if (selGate >= 0 && selCorner >= 0){
        const q = gateCorners(rec.framesRaw[selGate])[selCorner];
        handleProxy.position.copy(SEL.localToWorld(q.clone()));
        gizmo.showY = true; gizmo.showZ = true;
        gizmo.attach(handleProxy);
    } else if (selBox >= 0 && selBoxCorner >= 0){
        const b = (rec.boxes || [])[selBox];
        if (b){
            handleProxy.position.copy(SEL.localToWorld(boxCornerWorld(rec, b, selBoxCorner)));
            // The vertical is not the user's to move: a plenum bound lives on the planform and its height
            // tracks the skin. The model group is rotated x = π/2, so CRAFT-vertical is WORLD-Z — the blue
            // arrow — and craft-chord is world-Y. Hide Z, show X and Y: span and chord stay draggable.
            gizmo.showZ = false; gizmo.showY = true;
            gizmo.attach(handleProxy);
        } else gizmo.detach();
    } else gizmo.detach();
}
function commitHandle(){
    if (!selId) return;
    const rec = BOUNDS.find(b => b.id === selId);
    if (!rec) return;
    if (selBox >= 0 && selBoxCorner >= 0){ commitBoxHandle(rec); return; }
    if (selGate < 0 || selCorner < 0) return;
    const f = rec.framesRaw[selGate];
    const key = selId + '|' + f.oi;
    // A GATE IS A RECTANGLE, so dragging a corner RESIZES it about the opposite corner — it does not move one
    // point of a free quad. Storing four independent corners and re-deriving the axes from their averages
    // meant a 5 mm nudge on one corner rotated, sheared and rescaled the whole gate: one drag turned a
    // 40 × 17 mm rectangle into a 78 × 52 mm skewed quad, and the channel through it collapsed to 12 mm².
    // Here the gate's own axes are kept, the opposite corner is held, and the drag sets the two half-extents.
    const w = new THREE.Vector3(f.w[0], f.w[1], f.w[2]);
    const hv = new THREE.Vector3(f.h[0], f.h[1], f.h[2]);
    const c0 = new THREE.Vector3(f.c[0], f.c[1], f.c[2]);
    const S4 = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
    const [sw, sh] = S4[selCorner], opp = S4[(selCorner + 2)%4];
    const fixed = c0.clone().addScaledVector(w, opp[0]*f.hw).addScaledVector(hv, opp[1]*f.hh);
    const p = SEL.worldToLocal(handleProxy.position.clone());
    // In the gate's own plane: distance from the held corner along each axis, halved.
    const d = new THREE.Vector3().subVectors(p, fixed);
    const hw2 = Math.max(1.5, Math.abs(d.dot(w))/2);
    const hh2 = Math.max(0.8, Math.abs(d.dot(hv))/2);
    const cN = fixed.clone().addScaledVector(w, sw*hw2).addScaledVector(hv, sh*hh2);
    let q = S4.map(([a, b]) => {
        const v = cN.clone().addScaledVector(w, a*hw2).addScaledVector(hv, b*hh2);
        return [v.x, v.y, v.z];
    });
    // THE WING CONSTRAINS EVERY GATE EDIT the way it constrains the derived route. An upper channel lives
    // between the skin and the floor: its ceiling clamps to just under the top skin, its floor to just above
    // the septum plate. A lower channel is the same band mirrored — floor down to just above the under-skin,
    // ceiling up to just under the plate. Applied per corner, so a drag can slide a gate around inside the
    // wing band but can never pull it out of it; corners past the planform (the collar approach) are free.
    q = q.map(([x, y, z]) => {
        const y2 = wingBand(rec.sgn, x, y, z);
        return [x, y2 === null ? y : y2, z];
    });
    P.gateEdits[key] = q;
    saveP();                                   // route edits are the one thing a slider cannot recreate,
                                               // so they are written the moment they are made
    render();
    drawSel();
}
let selBox = -1, selBoxCorner = -1;
// A PLENUM BOUND IS A PLANFORM RECTANGLE. The drag lands somewhere in world space; only its span (ax) and
// chord (t) components are taken — Y is read back off the wing, which is what "tracks right below the skin"
// means mechanically. Resizes about the opposite corner, like the gates; the feed box's forward edge is
// pinned to the intake row inside the layout code.
function commitBoxHandle(rec){
    const b = (rec.boxes || [])[selBox];
    if (!b) return;
    const S = P.span/2;
    const p = SEL.worldToLocal(handleProxy.position.clone());
    const ax = Math.max(WING.xRoot()/S + 0.012, Math.min(0.975, Math.abs(p.x)/S));
    const tRaw = (WING.zLE(ax) - p.z)/WING.chord(ax);
    const t = Math.max(0.05, Math.min(0.965, tRaw));
    const axOpp = [b[1], b[0], b[0], b[1]][selBoxCorner];
    const tOpp = [b[3], b[3], b[2], b[2]][selBoxCorner];
    const nb = [Math.min(ax, axOpp), Math.max(ax, axOpp), Math.min(t, tOpp), Math.max(t, tOpp)];
    if (nb[1] - nb[0] < 0.02 || nb[3] - nb[2] < 0.03) return;      // refuses degenerate slivers
    if (rec.drawn) P.drawn[rec.di].box = nb;       // a drawn bound IS user state — edit it directly
    else P.boxEdits[selId + '|' + selBox] = nb;
    saveP();
    render();
    drawSel();
}
let dragFrom = null;
gizmo.addEventListener('dragging-changed', e => {
    ctrl.enabled = !e.value;
    if (e.value){ dragFrom = handleProxy.position.clone(); return; }
    if (dragFrom && handleProxy.position.distanceTo(dragFrom) > 0.05) commitHandle();
    dragFrom = null;
});
gizmo.addEventListener('objectChange', () => { handleProxy.updateMatrixWorld(); });

const ray = new THREE.Raycaster();
// ───── DRAW MODE ─────
// Click-drag paints a duct bound onto the wing you are LOOKING AT: from above it lands on the upper
// surface, from below on the lower. Starting the drag on the collar ring instead anchors the bound at that
// sector and tags it as the destination. The rectangle lives on the planform; its roof and floor are the
// wing band's, exactly like a plenum — the drawing can never leave the skin.
let drawMode = false, drawA = null, drawSurf = 1, drawSector = null, drawLine = null;
const drawBtn = document.getElementById('b-draw');
drawBtn.onclick = () => {
    drawMode = !drawMode;
    drawBtn.textContent = drawMode ? '✏ drawing… (click-drag on wing)' : '✏ draw bound';
    drawBtn.style.background = drawMode ? '#2b4a66' : '';
    ctrl.enabled = !drawMode;
};
// A ray → planform coordinates, via the craft's own frame. The plan plane is craft y = 0 (world z after the
// group's rotation), which is exact for picking span/chord no matter the camber under the cursor.
function planPick(e){
    const r = rend.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left)/r.width)*2 - 1,
                                        -((e.clientY - r.top)/r.height)*2 + 1), cam);
    // RING INPUTS FIRST. The four sector bosses per side are tagged {sector, surf}; starting the drag on
    // one anchors the bound to that input and FORCES its surface — the top two inputs route to topside
    // plenums, the bottom two to bottom plenums, always. The first tagged hit within 8 mm of the frontmost
    // hit counts, so the translucent skin over the collar doesn't swallow the click.
    if (!group) return null;
    const hits = ray.intersectObjects(group.children, true);
    let sector = null, sectorSurf = null;
    for (const hh2 of hits){
        if (hh2.distance - hits[0].distance > 8) break;
        if (hh2.object.userData && hh2.object.userData.sectorInput !== undefined){
            // the same side rule as duct selection: top inputs pick from above, bottom ones from below
            if (hh2.object.userData.sectorSurf !== (cam.position.z >= 0 ? 1 : -1)) continue;
            sector = hh2.object.userData.sectorInput;
            sectorSurf = hh2.object.userData.sectorSurf;
            break;
        }
    }
    // the planform point under the cursor, from the craft-plane intersection
    const o = SEL.worldToLocal(ray.ray.origin.clone());
    const dv = SEL.worldToLocal(ray.ray.origin.clone().add(ray.ray.direction)).sub(o);
    if (Math.abs(dv.y) < 1e-9) return null;
    const tt = -o.y/dv.y;
    const pl = o.addScaledVector(dv, tt);
    const S = P.span/2;
    const ax = Math.max(WING.xRoot()/S + 0.012, Math.min(0.975, Math.abs(pl.x)/S));
    const t = Math.max(0.05, Math.min(0.965, (WING.zLE(ax) - pl.z)/WING.chord(ax)));
    return { ax, t, sector, sectorSurf, camAbove: cam.position.z >= 0 };
}
rend.domElement.addEventListener('pointerdown', e => {
    if (inputLock) return;
    if (!drawMode) return;
    const p = planPick(e);
    if (!p) return;
    e.stopImmediatePropagation();
    drawA = p;
    drawSurf = p.sectorSurf !== null && p.sectorSurf !== undefined ? p.sectorSurf : (p.camAbove ? 1 : -1);
    drawSector = p.sector;
}, true);
rend.domElement.addEventListener('pointermove', e => {
    if (!drawMode || !drawA) return;
    const p = planPick(e);
    if (!p) return;
    const b = [Math.min(drawA.ax, p.ax), Math.max(drawA.ax, p.ax),
               Math.min(drawA.t, p.t), Math.max(drawA.t, p.t)];
    if (drawLine){ SEL.remove(drawLine); drawLine.geometry.dispose(); }
    const S = P.span/2, pts = [];
    const cs = [[b[0], b[2]], [b[1], b[2]], [b[1], b[3]], [b[0], b[3]], [b[0], b[2]]];
    for (const [ax, t] of cs){
        const y = WING.gull(ax) + drawSurf*Math.max(floorHalf(ax, t) + 0.4, roofAt(ax, t));
        pts.push(new THREE.Vector3(S*ax, y, WING.zLE(ax) - WING.chord(ax)*t));
    }
    drawLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), LMAT);
    SEL.add(drawLine);
}, true);
rend.domElement.addEventListener('pointerup', e => {
    if (inputLock) return;
    if (!drawMode || !drawA) return;
    e.stopImmediatePropagation();
    const p = planPick(e);
    if (drawLine){ SEL.remove(drawLine); drawLine.geometry.dispose(); drawLine = null; }
    if (p){
        const b = [Math.min(drawA.ax, p.ax), Math.max(drawA.ax, p.ax),
                   Math.min(drawA.t, p.t), Math.max(drawA.t, p.t)];
        if (b[1] - b[0] >= 0.02 && b[3] - b[2] >= 0.03){
            P.drawn.push({ surf: drawSurf, box: b, sector: drawSector || (p.sector || null) });
            saveP(); render();
            selId = 'D' + P.drawn.length; selGate = -1; selCorner = -1; selBox = 0; selBoxCorner = -1;
            drawSel(); say();
        }
    }
    drawA = null;
}, true);
let downAt = null;
rend.domElement.addEventListener('pointerdown', e => { if (inputLock) return; downAt = [e.clientX, e.clientY]; });
rend.domElement.addEventListener('pointerup', e => {
    if (inputLock) return;
    if (!downAt) return;
    const moved = Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]);
    downAt = null;
    if (moved > 4) return;                  // a drag is an orbit, not a click
    const r = rend.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left)/r.width)*2 - 1,
                                        -((e.clientY - r.top)/r.height)*2 + 1), cam);
    // handles first — they sit on top of the geometry they belong to
    const hh = ray.intersectObjects(handles, false);
    if (hh.length){
        const ud = hh[0].object.userData;
        if (ud.box !== undefined){
            selBox = ud.box; selBoxCorner = ud.boxCorner; selGate = -1; selCorner = -1;
        } else {
            selGate = ud.gate; selCorner = ud.corner; selBox = -1; selBoxCorner = -1;
        }
        drawSel(); say(); return;
    }
    // then the gate outlines. A line is one pixel wide, so picking one needs a tolerance in WORLD units —
    // scaled off the camera distance, otherwise the same 3 mm is unclickable zoomed out and grabs everything
    // zoomed in.
    ray.params.Line.threshold = Math.max(1.5, cam.position.distanceTo(ctrl.target)*0.012);
    const lh = ray.intersectObjects(lines, false);
    if (lh.length){
        const ud = lh[0].object.userData;
        if (ud.box !== undefined){ selBox = ud.box; selBoxCorner = -1; selGate = -1; }
        else { selGate = ud.gate; selBox = -1; selBoxCorner = -1; }
        selCorner = -1;
        drawSel(); say(); return;
    }
    if (!group) return;
    // YOU SELECT THE SIDE YOU ARE LOOKING AT. From above, only topside ducts pick; from under the plane,
    // only bottom ones — so a click can never grab the hidden surface through the wing.
    const camSide = cam.position.z >= 0 ? 1 : -1;
    const all = ray.intersectObjects(group.children, false)
        .filter(i => i.object.userData && i.object.userData.pick);
    const picks = all.filter(i => {
        const rec = BOUNDS.find(b => b.id === i.object.userData.pick);
        return !rec || rec.sgn === camSide;
    });
    if (!picks.length && all.length){
        selId = null; selLabel = null; selGate = -1; selCorner = -1; selBox = -1; selBoxCorner = -1; drawSel();
        const el = document.getElementById('selinfo');
        if (el) el.textContent = camSide > 0
            ? 'that duct is on the underside — orbit under the plane to select it'
            : 'that duct is on the top side — orbit above the plane to select it';
        return;
    }
    if (picks.length){
        const o = picks[0].object;
        const id = o.userData.pick;
        if (id !== selId){
            selId = id; selLabel = o.userData.pickLabel || null;
            selGate = -1; selCorner = -1; selBox = -1; selBoxCorner = -1;
        }
        console.log('[PICK]', id, selLabel ? '· ' + selLabel : '', JSON.stringify(meshInfo(o)));
        drawSel(); say();
    } else {
        selId = null; selLabel = null; selGate = -1; selCorner = -1; selBox = -1; selBoxCorner = -1; drawSel(); say();
    }
});
function meshInfo(o){
    o.geometry.computeBoundingBox();
    const b = o.geometry.boundingBox;
    const size = [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z].map(v => +v.toFixed(1));
    const c = o.material && o.material.color ? '#' + o.material.color.getHexString() : '?';
    return { name: o.name, sizeMm: size, color: c, verts: o.geometry.attributes.position.count };
}
function say(){
    const el = document.getElementById('selinfo');
    if (!el) return;
    if (!selId){ el.textContent = 'nothing selected — click a part or duct'; return; }
    const rec = BOUNDS.find(b => b.id === selId);
    if (!rec){
        el.textContent = (selLabel || selId) + ' — selected · see console for details';
        return;
    }
    const lab = rec.label || selId;
    const n = rec ? rec.framesRaw.length : 0;
    const nEd = Object.keys(P.gateEdits).filter(k => k.indexOf(selId + '|') === 0).length;
    const nDr = (P.gateDrops[selId] || []).length;
    const badge = (nEd || nDr)
        ? ' · ' + (nEd ? nEd + ' moved' : '') + (nEd && nDr ? ', ' : '') + (nDr ? nDr + ' deleted' : '')
        : ' · unedited';
    if (selBox >= 0 || rec.drawn){
        const b = (rec.boxes || [])[Math.max(0, selBox)], S = P.span/2;
        const w = b ? ((b[1] - b[0])*S).toFixed(0) : '?';
        const d = b ? ((b[3] - b[2])*WING.chord((b[0] + b[1])/2)).toFixed(0) : '?';
        el.textContent = lab + (rec.drawn ? ' · drawn bound' : ' · plenum ' + (selBox + 1) + '/'
            + (rec.boxes || []).length)
            + ' · ' + w + '×' + d + ' mm footprint'
            + (rec.drawn && typeof rec.sector === 'number' ? ' · → ring S' + rec.sector : '')
            + (selBoxCorner >= 0 ? ' · corner ' + (selBoxCorner + 1)
               + ' — drag in span/chord; height tracks the skin' : '')
            + (rec.drawn ? ' · Delete removes it' : '');
        return;
    }
    if (selGate < 0){
        el.textContent = lab + ' — ' + n + ' gates' + badge + '. Click a gate outline or a corner.';
        return;
    }
    const f = rec && rec.framesRaw[selGate];
    const last = selGate === 0 || selGate === n - 1;
    el.textContent = lab + ' · gate ' + (selGate + 1) + '/' + n + ' “' + (f ? f.tag : '?') + '”'
        + (f ? ' · ' + (f.hw*2).toFixed(1) + '×' + (f.hh*2).toFixed(1) + ' mm' : '')
        + (selCorner >= 0 ? ' · corner ' + (selCorner + 1) + ' (drag resizes about the opposite corner)' : '')
        + (last ? ' · fixed mate, cannot delete' : ' · Delete removes it');
}
document.getElementById('b-clear-edits').onclick = () => {
    P.gateEdits = {}; P.gateDrops = {}; P.boxEdits = {}; saveP();
    selGate = -1; selCorner = -1; selBox = -1; selBoxCorner = -1; render(); drawSel(); say();
};
document.getElementById('b-clear-one').onclick = () => {
    if (!selId) return;
    for (const k of Object.keys(P.gateEdits)) if (k.indexOf(selId + '|') === 0) delete P.gateEdits[k];
    for (const k of Object.keys(P.boxEdits)) if (k.indexOf(selId + '|') === 0) delete P.boxEdits[k];
    delete P.gateDrops[selId];
    saveP(); selGate = -1; selCorner = -1; selBox = -1; selBoxCorner = -1; render(); drawSel(); say();
};
document.addEventListener('keydown', e => {
    if (e.key === 'Escape'){ selId = null; selGate = -1; selCorner = -1; selBox = -1; selBoxCorner = -1;
        drawSel(); say(); return; }
    if (e.key !== 'Delete' && e.key !== 'Backspace') return;
    const tn = (e.target && e.target.tagName) || '';
    if (tn === 'INPUT' || tn === 'TEXTAREA') return;      // typing in a field, not editing the route
    if (!selId) return;
    const rec = BOUNDS.find(b => b.id === selId);
    if (!rec) return;
    if (rec.drawn){
        e.preventDefault();
        P.drawn.splice(rec.di, 1);
        selId = null; selBox = -1; selBoxCorner = -1;
        saveP(); render(); drawSel(); say();
        return;
    }
    if (selGate < 0) return;
    const n = rec.framesRaw.length;
    if (selGate === 0 || selGate === n - 1) return;       // the mates are not droppable
    e.preventDefault();
    const oi = rec.framesRaw[selGate].oi;
    const list = (P.gateDrops[selId] || []).slice();
    if (list.indexOf(oi) < 0) list.push(oi);
    P.gateDrops[selId] = list;
    saveP();
    selCorner = -1;
    selGate = Math.min(selGate, n - 3);                   // keep a live gate selected after the removal
    render(); drawSel(); say();
});

saveHold = true;
loadP();
// D3.1: the barrel follows the device's SELECTED MOTOR (kenodyne group) — the pod,
// collar, nacelle and sled all re-fit off ENG.r, so a motor swap re-rigs the craft.
{
    const dev = loadDevice();
    if (dev && dev.motor && dev.motor.motorD >= 14) P.motorD = dev.motor.motorD;
    // the whole motor group rides along so the viewport can build the REAL engine
    if (dev && dev.motor) P.motorSpec = { ...dev.motor };
    if (dev && dev.motor && dev.motor.ductD >= 30) P.ductD = dev.motor.ductD;
    if (dev && dev.motor && dev.motor.bodyL >= 60) P.motorLen = dev.motor.bodyL;
}
saveHold = false;
// Every control that mirrors P has to be re-read after the load. syncShow() runs at its own definition site,
// which is BEFORE loadP exists — so without this the checkboxes described the defaults while P held the stored
// values, and clicking a box that read "on" turned the part off again.
syncShow();
syncCut();
sectorButtons();
resize(); render();
saveP();

// ═════════ shared UI shell ═════════
const shell = mountShell({ app: 'airframe', switchUrl: './kenodyne.html',
    title: 'wing ports → circulation control' });
let specNode = null, diagsNode = null, exportNode = null, toolsNode = null;
function applySpec(spec){ Object.assign(P, spec.airframe); render(); }
specNode = mountSpecDrawer({ applySpec });
shell.panel('Spec', () => specNode);

function suspendInput(lock){ inputLock = !!lock; }
function nameOf(m){ return (m && m.name) || 'part'; }
css('manta-diag-flash',
    '.diag-flash{ outline:2px solid #59c7ff; outline-offset:2px; animation:manta-diag-flash 1.2s ease-out; }'
  + '@keyframes manta-diag-flash{ 0%{ outline-color:#59c7ff; } 100%{ outline-color:transparent; outline-offset:9px; } }');
function onJump(d){
    if (!d || !d.path) return;
    let id = null;
    for (const [elId, key] of BIND){ if (key === d.path){ id = elId; break; } }
    const el = id ? document.getElementById(id) : null;
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('diag-flash');
    setTimeout(() => el.classList.remove('diag-flash'), 1200);
}
diagsNode = mountDiags({ onJump });
shell.panel('Diags', () => diagsNode);

function getAirframe(){ return { parts: buildAirframeParts(loadDevice()) }; }
exportNode = mountExportPanel({ getMotor: null, getAirframe, onStatus: say });
shell.panel('Export', () => exportNode);
shell.link('Kenodyne →', './kenodyne.html');
toolsNode = mountViewportTools({ scene, camera: cam, renderer: rend, group,
                                suspendInput, nameOf });
shell.panel('Tools', () => toolsNode);

(function loop(){ requestAnimationFrame(loop); ctrl.update(); rend.render(scene, cam); })();

export { render, resize };
