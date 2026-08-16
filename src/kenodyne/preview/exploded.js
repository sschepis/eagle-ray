// Cutaway + exploded view: applyCutaway/applyExplode slide the parts apart, and
// the callout machinery (XPARTS/XL/EXV, anchor sampling, SVG leaders, camera dolly)
// names each part in assembly order.
import * as THREE from 'three';
import { P, PSTORE } from '../params.js';
import { meshes, propMesh, motorMesh } from '../state.js';
import { camera, controls, clipPlane } from './scene.js';

function applyCutaway(){
    for (const m of meshes) m.material.clippingPlanes = P.cutaway ? [clipPlane] : null;
    // The motor ghosts are deliberately NOT clipped. They are an x-ray overlay whose whole job
    // is to show the cans at true size wherever you are looking; clipping them in cutaway
    // removed the very thing the cutaway was opened to see.
    if (motorMesh) motorMesh.traverse(o => { if (o.material) o.material.clippingPlanes = null; });
}
function applyExplode(){
    const d = (P.explode || 0)*Math.max(40, P.bodyL*0.45);
    for (const m of meshes){
        const e = m.userData.explode || { z: 0, x: 0 };
        m.position.z = e.z*d;
        m.position.x = e.x*d;
    }
    if (typeof propMesh !== 'undefined' && propMesh) propMesh.position.z = 0.25*d + (propMesh.userData.z0 || 0);
    if (typeof motorMesh !== 'undefined' && motorMesh) motorMesh.position.z = 0.25*d;
    layoutXLabels(true);
}
// ═════ EXPLODED VIEW ═════
// applyExplode() already slides each part along the assembly axis; on its own that is a
// separated model, not an exploded VIEW — nothing on screen says which part is which or
// what order they go together in. This adds the two missing halves: a one-press animated
// separation (with the camera easing out so the spread stack still frames), and a numbered
// callout per part in ASSEMBLY order, leader-lined to the part it names.
// Labels live in a single left-hand column on purpose: the readout owns the top right and
// the toolbar the bottom, so a two-sided fan would have to dodge both every frame.
const XPARTS = {
    nose:            { n: 1, role: 'nose shell — motor cartridge drops in from the top' },
    'nose-cap':      { n: 2, role: 'nose cap — closes the shell once the leads are out' },
    crown:           { n: 3, role: 'rotor — presses onto the nose motor shaft' },
    rotor:           { n: 3, role: 'rotor — presses onto the nose motor shaft' },
    disc:            { n: 4, role: 'nose lock disc — traps the cartridge, sets the slot gap' },
    cone:            { n: 5, role: 'slot cone — the entrainment slot forms against it' },
    stern:           { n: 6, role: 'stern duct + generator mount (prints upside-down)' },
    'stern-rotor':   { n: 7, role: 'ram screw — drops into the stern bore' },
    'disc-stern':    { n: 8, role: 'stern lock disc — retains the generator can' },
    aug:             { n: 9, role: 'ejector augmentor — slips over the stern skirt' },
    'nose-support':  { n: 0, role: 'break-away rings — snap off before assembly' },
    motor:           { n: 0, role: 'motor cans — x-ray overlay, not printed' },
};
const XL = { items: [], sig: '', t: 0, box: new THREE.Box3(), v: new THREE.Vector3(), m: new THREE.Matrix4() };
const EXV = { anim: false, target: 0, camTo: null, camHome: null, tgtTo: null, tgtHome: null };
// A bbox CENTRE is the wrong anchor here: these parts are concentric, so nose/disc/crown
// centres project within a few pixels of each other and the leaders all point at one blob.
// Instead every object carries a sparse cloud of its OWN surface points (local space), and the
// leader lands on whichever of them reads best: left-ish, on-frame, and far from the anchors
// already placed. That puts each line on the silhouette of the solid it names.
function sampleObj(o){
    const out = [], v = new THREE.Vector3();
    o.updateMatrixWorld(true);
    XL.m.copy(o.matrixWorld).invert();
    o.traverse(ch => {
        if (!ch.isMesh || !ch.geometry) return;
        const pa = ch.geometry.attributes.position;
        if (!pa) return;
        const stride = Math.max(1, Math.floor(pa.count/70));
        for (let i = 0; i < pa.count; i += stride){
            v.fromBufferAttribute(pa, i).applyMatrix4(ch.matrixWorld).applyMatrix4(XL.m);
            out.push(v.x, v.y, v.z);
        }
    });
    return new Float32Array(out);
}
function anchorFor(o, samples, W, H, placed, strict){
    const v = XL.v;
    let best = null, bestC = 1e18;
    const n = samples.length/3, stride = Math.max(1, Math.floor(n/160));
    for (let i = 0; i < n; i += stride){
        v.set(samples[i*3], samples[i*3+1], samples[i*3+2]).applyMatrix4(o.matrixWorld).project(camera);
        if (v.z > 1) continue;
        const sx = (v.x*0.5 + 0.5)*W, sy = (-v.y*0.5 + 0.5)*H;
        if (sx < 4 || sx > W - 4 || sy < 6 || sy > H - 6) continue;
        if (strict && sx < 244) continue;               // never under the callout column
        let dmin = 1e9;
        for (const p of placed){ const d = Math.hypot(p.x - sx, p.y - sy); if (d < dmin) dmin = d; }
        const cost = sx - 1.6*Math.min(dmin, 80);       // left-ish, but pushed off its neighbours
        if (cost < bestC){ bestC = cost; best = { x: sx, y: sy }; }
    }
    return best;
}
function buildXLabels(){
    const host = document.getElementById('xlabels');
    if (!host) return;
    const objs = [];
    for (const m of meshes) if (m.userData.partName) objs.push({ name: m.userData.partName, obj: m, color: m.material.color.getHexString() });
    if (typeof propMesh !== 'undefined' && propMesh) objs.push({ name: 'crown', obj: propMesh, color: 'cc99bb' });
    if (typeof motorMesh !== 'undefined' && motorMesh) objs.push({ name: 'motor', obj: motorMesh, color: 'cfd6e4' });
    objs.sort((a, b) => ((XPARTS[a.name] || {}).n || 99) - ((XPARTS[b.name] || {}).n || 99));
    const sig = objs.map(o => o.name).join('|');
    // Rebuilding the DOM every geometry rebuild would restart the CSS backdrop each debounce
    // tick while a slider is being dragged; the part LIST is what the labels depend on.
    if (sig !== XL.sig){
        XL.sig = sig;
        host.innerHTML = objs.map(o => {
            const meta = XPARTS[o.name] || { n: 0, role: '' };
            return '<div class="xlab" style="--sw:#' + o.color + '">'
                 + '<span class="xn' + (meta.n ? '' : ' ghost') + '">' + (meta.n || '·') + '</span>'
                 + '<span class="xt">' + o.name + (meta.role ? '<em>' + meta.role + '</em>' : '') + '</span></div>';
        }).join('');
    }
    const els = host.querySelectorAll('.xlab');
    XL.items = objs.map((o, i) => ({ obj: o.obj, el: els[i], samples: sampleObj(o.obj) })).filter(it => it.el);
    layoutXLabels(true);
}
function layoutXLabels(force){
    const host = document.getElementById('xlabels'), sv = document.getElementById('xleads');
    if (!host || !sv) return;
    const on = (P.explode || 0) > 0.02 && XL.items.length > 0;
    host.style.display = on ? '' : 'none';
    sv.style.display = on ? '' : 'none';
    if (!on) return;
    const now = performance.now();
    if (!force && now - XL.t < 40) return;      // ~25 Hz: an innerHTML per frame is what makes a HUD stutter
    XL.t = now;
    const vp = document.getElementById('viewport'), tb = document.getElementById('toolbar');
    const W = vp.clientWidth, H = vp.clientHeight;
    const bot = H - (tb ? tb.getBoundingClientRect().height : 60) - 12;
    sv.setAttribute('width', W); sv.setAttribute('height', H);
    sv.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    const pts = [], placed = [];
    for (const it of XL.items){
        const o = it.obj;
        if (!o || !o.visible || !o.parent || !it.samples || !it.samples.length){ it.el.style.display = 'none'; continue; }
        o.updateMatrixWorld(true);
        const a = anchorFor(o, it.samples, W, H, placed, true) || anchorFor(o, it.samples, W, H, placed, false);
        if (!a){ it.el.style.display = 'none'; continue; }   // off-frame or behind the camera
        it.el.style.display = '';
        placed.push(a);
        pts.push({ it, sx: a.x, sy: a.y });
    }
    pts.sort((a, b) => a.sy - b.sy);
    // Fit the whole column between the top edge and the toolbar, dropping detail rather than
    // letting callouts overlap: full two-line roles, then one clipped line, then names only.
    // ly is a CENTRE (the label is translateY(-50%)), so both ends carry half a label height.
    const n = pts.length;
    const TIERS = [['', 48, 46], ['tight', 30, 32], ['compact', 22, 22]];
    let sel = TIERS[TIERS.length - 1];
    for (const t of TIERS) if (12 + t[2] + (n - 1)*t[1] <= bot){ sel = t; break; }
    if (host.className !== sel[0]) host.className = sel[0];
    const top = 12 + sel[2]/2, floor = bot - sel[2]/2;
    const GAP = n > 1 ? Math.min(sel[1], Math.max(14, (floor - top)/(n - 1))) : sel[1];
    let prev = -1e9;
    for (const p of pts){ p.ly = Math.max(p.sy, prev + GAP); prev = p.ly; }
    for (let i = n - 1; i >= 0; i--) pts[i].ly = Math.min(pts[i].ly, floor - (n - 1 - i)*GAP);
    for (let i = 0; i < n; i++) pts[i].ly = Math.max(pts[i].ly, top + i*GAP);
    let s = '';
    for (const p of pts){
        p.it.el.style.left = '14px';
        p.it.el.style.top = p.ly + 'px';
        const ex = 232, ey = p.ly;                     // label right edge + a stub
        s += '<polyline points="226,' + ey.toFixed(1) + ' ' + ex + ',' + ey.toFixed(1) + ' '
           + p.sx.toFixed(1) + ',' + p.sy.toFixed(1) + '" fill="none" stroke="#7b7ba0" stroke-width="1.1"/>'
           + '<circle cx="' + p.sx.toFixed(1) + '" cy="' + p.sy.toFixed(1) + '" r="2.4" fill="#ff8833"/>';
    }
    sv.innerHTML = s;
}
// A fixed dolly-out cannot know how tall the spread stack is — at 150 mm body the nose cap
// left the frame. Fit the ACTUAL exploded bounds instead, in the orbit direction the user is
// already looking from, and leave margin for the callout column and the readout panel.
function explodedFrame(){
    const b = XL.box.makeEmpty();
    for (const m of meshes) if (m.visible) b.expandByObject(m);
    if (typeof propMesh !== 'undefined' && propMesh) b.expandByObject(propMesh);
    if (typeof motorMesh !== 'undefined' && motorMesh) b.expandByObject(motorMesh);
    if (b.isEmpty()) return null;
    const c = b.getCenter(new THREE.Vector3());
    const r = Math.max(20, b.getBoundingSphere(new THREE.Sphere()).radius);
    const vp = document.getElementById('viewport');
    const W = Math.max(200, vp ? vp.clientWidth : 800), H = Math.max(200, vp ? vp.clientHeight : 600);
    const vF = camera.fov*Math.PI/360;
    // usable frame: the callout column eats ~240 px on the left and the readout ~270 on the right;
    // the toolbar eats ~160 px of height. Fit against what is actually clear.
    const uW = Math.max(0.3, (W - 500)/W), uH = Math.max(0.4, (H - 160)/H);
    const hF = Math.atan(Math.tan(vF)*camera.aspect*uW);
    const dist = 1.1*r/Math.tan(Math.max(0.12, Math.min(Math.atan(Math.tan(vF)*uH), hF)));
    const dir = camera.position.clone().sub(controls.target);
    if (dir.lengthSq() < 1e-6) dir.set(160, -190, 140);
    dir.normalize();
    return { pos: c.clone().add(dir.multiplyScalar(dist)), target: c };
}
function setExploded(on){
    if (on && !EXV.camHome){ EXV.camHome = camera.position.clone(); EXV.tgtHome = controls.target.clone(); }
    EXV.target = on ? 1 : 0;
    EXV.anim = true;
    if (on){
        // the fit has to be measured on the SEPARATED model, not the assembled one
        const keep = P.explode;
        P.explode = 1; applyExplode();
        const f = explodedFrame();
        P.explode = keep; applyExplode();
        EXV.camTo = f ? f.pos : controls.target.clone().add(camera.position.clone().sub(controls.target).multiplyScalar(1.45));
        EXV.tgtTo = f ? f.target : null;
    } else {
        const t = controls.target;
        EXV.camTo = EXV.camHome || t.clone().add(camera.position.clone().sub(t).multiplyScalar(1/1.45));
        EXV.tgtTo = EXV.tgtHome || null;
        EXV.camHome = null; EXV.tgtHome = null;
    }
    syncExplodeUI();
}
function syncExplodeUI(){
    const b = document.getElementById('btn-explode');
    if (b) b.textContent = (EXV.anim ? EXV.target > 0.5 : (P.explode || 0) > 0.5) ? 'assembled' : 'exploded view';
}
function stepExplode(dt){
    if (!EXV.anim) return;
    const k = Math.min(1, dt*5.5);
    P.explode += (EXV.target - P.explode)*k;
    const pDone = Math.abs(P.explode - EXV.target) < 0.004;
    if (pDone) P.explode = EXV.target;
    if (EXV.camTo) camera.position.lerp(EXV.camTo, k);
    if (EXV.tgtTo) controls.target.lerp(EXV.tgtTo, k);
    // the camera settles on its own clock: a refit fired at full explode (window resize) has
    // nothing left to separate, and ending the animation on the spread alone froze it mid-dolly
    if (pDone && (!EXV.camTo || camera.position.distanceTo(EXV.camTo) < 0.5)) EXV.anim = false;
    applyExplode();
    const sl = document.getElementById('explode-sl'), vv = document.getElementById('explode-val');
    if (sl) sl.value = P.explode;
    if (vv) vv.textContent = P.explode.toFixed(2);
    if (!EXV.anim){ syncExplodeUI(); try { localStorage.setItem(PSTORE, JSON.stringify(P)); } catch(e){} }
}

export { applyCutaway, applyExplode, XPARTS, XL, EXV, sampleObj, anchorFor, buildXLabels, layoutXLabels, explodedFrame, setExploded, syncExplodeUI, stepExplode };
