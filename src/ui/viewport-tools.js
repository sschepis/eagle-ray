// Viewport tools panel: ruler, explode, bed fit, overhang overlay, STEP drop-in, BVH.
// Browser-only DOM built inside mountViewportTools — importing this module in node is
// safe. Top-level imports are local src/ modules only, so it runs under Vite AND raw
// static hosting; `three`, `three-mesh-bvh` and the STEP importer are pulled in lazily
// inside handlers.
import { el, css, fmt } from './dom-util.js';
import { printer } from '../core/registries.js';

const ROOT_ID = 'ui-vtools';
const STEP_VITE_NOTICE = 'STEP import needs Vite dev/build';
const BVH_NOTICE = 'BVH unavailable \u2014 could not load three-mesh-bvh';
const COS45 = Math.cos(Math.PI / 4);
const BED = printer('bambu_p2s') || { bedX: 256, bedY: 256, bedZ: 256 };

let THREE_PROMISE = null;
const three = () => (THREE_PROMISE || (THREE_PROMISE = import('three')));

const VTOOLS_CSS = `
#ui-vtools{display:flex;flex-direction:column;gap:9px;font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:#e8e8f0;}
#ui-vtools .vt-title{font-weight:700;color:#59c7ff;letter-spacing:.06em;font-size:11px;}
#ui-vtools .vt-status{color:#8a8aa0;min-height:15px;font-size:11px;}
#ui-vtools .vt-status.vt-err{color:#ff7b7b;}
#ui-vtools .vt-section{display:flex;flex-direction:column;gap:3px;border-top:1px solid #ffffff14;padding-top:7px;}
#ui-vtools .vt-head{font-weight:700;color:#59c7ff;letter-spacing:.04em;}
#ui-vtools .vt-hint{color:#6b6b85;font-size:10.5px;}
#ui-vtools .vt-row{display:flex;gap:8px;align-items:center;}
#ui-vtools button{background:#1e1e2e;color:#e8e8f0;border:1px solid #2a2a3d;border-radius:3px;padding:3px 10px;font:inherit;font-size:11.5px;cursor:pointer;white-space:nowrap;}
#ui-vtools button:hover{border-color:#59c7ff;}
#ui-vtools button:disabled{opacity:.5;cursor:default;}
#ui-vtools button.vt-on{border-color:#59c7ff;color:#59c7ff;background:#16303e;}
#ui-vtools input[type="range"]{accent-color:#59c7ff;flex:1;min-width:80px;margin:0;}
#ui-vtools table{width:100%;border-collapse:collapse;font-size:10.5px;}
#ui-vtools th{color:#6b6b85;text-align:left;font-weight:600;border-bottom:1px solid #ffffff22;padding:2px 4px;white-space:nowrap;}
#ui-vtools td{padding:2px 4px;border-bottom:1px solid #ffffff0d;color:#b8b8cc;white-space:nowrap;}
#ui-vtools .vt-ok{color:#7be08a;}
#ui-vtools .vt-bad{color:#ff7b7b;}
#ui-vtools .vt-num{text-align:right;color:#8a8aa0;}
`;

/**
 * Build the viewport tools panel root (the host mounts it).
 * @param {{scene: object, camera: object, renderer: object, group: object,
 *          suspendInput?: (bool: boolean) => void,
 *          nameOf?: (obj3d: object) => string,
 *          onMeasure?: (r: {a: object, b: object, dist: number}) => void}} opts
 *   scene/camera/renderer/group — the host's live THREE scene, camera, renderer and model group.
 *   suspendInput(bool) — host locks/unlocks its pointer interaction while the ruler is active.
 *   nameOf(obj3d) — host display name (falls back to obj3d.name).
 *   onMeasure — optional callback receiving {a, b, dist} when a measurement completes.
 * @returns {HTMLElement} the panel root
 */
export function mountViewportTools({ scene, camera, renderer, group, suspendInput, nameOf, onMeasure } = {}) {
    css(ROOT_ID, VTOOLS_CSS);

    const root = el('div', { id: ROOT_ID });
    const statusEl = el('div', { class: 'vt-status' });
    const setStatus = (text, isErr) => {
        statusEl.textContent = text;
        statusEl.classList.toggle('vt-err', !!isErr);
    };

    const hostSuspend = typeof suspendInput === 'function' ? suspendInput : () => {};
    const displayName = typeof nameOf === 'function' ? nameOf : (o) => o.name;
    const reportMeasure = typeof onMeasure === 'function' ? onMeasure : null;

    const canvas = renderer.domElement;
    const directParts = () => group.children.filter((c) => c.name);
    const collectMeshes = (obj) => {
        const out = [];
        obj.traverse((o) => { if (o.isMesh && o.geometry && o.geometry.isBufferGeometry) out.push(o); });
        return out;
    };
    const removeSceneChild = (name) => {
        const o = scene.getObjectByName(name);
        if (o) scene.remove(o);
    };
    const section = (title, hint, ...children) =>
        el('div', { class: 'vt-section' },
            el('div', { class: 'vt-head' }, title),
            el('div', { class: 'vt-hint' }, hint),
            ...children);

    root.appendChild(el('div', { class: 'vt-title' }, 'VIEWPORT TOOLS'));
    root.appendChild(statusEl);

    // ── Ruler ──
    let measuring = false;
    let savedCursor = '';
    let ptA = null, ptB = null;

    const clearMeasure = () => {
        removeSceneChild('__measure__');
        ptA = null;
        ptB = null;
    };

    const makeMarker = (THREE, color) => new THREE.Mesh(
        new THREE.SphereGeometry(2, 16, 12),
        new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 }));

    const makeLabel = (THREE, text) => {
        const cvs = document.createElement('canvas');
        const ctx = cvs.getContext('2d');
        const font = '22px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.font = font;
        const w = Math.ceil(ctx.measureText(text).width) + 16;
        const h = 32;
        cvs.width = w;
        cvs.height = h;
        const c = cvs.getContext('2d');
        c.font = font;
        c.fillStyle = 'rgba(12,16,28,0.8)';
        c.fillRect(0, 0, w, h);
        c.strokeStyle = 'rgba(89,199,255,0.7)';
        c.strokeRect(0.5, 0.5, w - 1, h - 1);
        c.fillStyle = '#e8f8ff';
        c.textBaseline = 'middle';
        c.fillText(text, 8, h / 2 + 1);
        const tex = new THREE.CanvasTexture(cvs);
        tex.minFilter = THREE.LinearFilter;
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
        sprite.scale.set(w * 0.9, h * 0.9, 1);
        sprite.renderOrder = 10;
        return sprite;
    };

    const drawMeasure = (THREE, { a, b }) => {
        removeSceneChild('__measure__');
        const g = new THREE.Group();
        g.name = '__measure__';
        scene.add(g);
        if (a && ptA) {
            const m = makeMarker(THREE, 0xff4444);
            m.position.copy(ptA);
            m.renderOrder = 10;
            g.add(m);
        }
        if (b && ptB) {
            const m = makeMarker(THREE, 0x4488ff);
            m.position.copy(ptB);
            m.renderOrder = 10;
            g.add(m);
            const line = new THREE.Line(
                new THREE.BufferGeometry().setFromPoints([ptA, ptB]),
                new THREE.LineBasicMaterial({ color: 0x00ff88, depthTest: false }));
            line.renderOrder = 10;
            g.add(line);
            const label = makeLabel(THREE, fmt(ptA.distanceTo(ptB)) + ' mm');
            label.position.copy(ptA).add(ptB).multiplyScalar(0.5);
            g.add(label);
        }
    };

    const setMeasuring = (on) => {
        measuring = on;
        if (on) {
            savedCursor = canvas.style.cursor;
            canvas.style.cursor = 'crosshair';
            hostSuspend(true);
            measureBtn.classList.add('vt-on');
            measureBtn.textContent = 'Stop measure';
            setStatus('Measure on \u2014 click two points on the model (third click re-arms, Esc exits)');
        } else {
            canvas.style.cursor = savedCursor;
            hostSuspend(false);
            measureBtn.classList.remove('vt-on');
            measureBtn.textContent = 'Measure';
            clearMeasure();
            setStatus('Measure off');
        }
    };

    const measureBtn = el('button', { type: 'button', onclick: () => setMeasuring(!measuring) }, 'Measure');
    const clearBtn = el('button', { type: 'button', onclick: () => {
        if (!measuring) return;
        clearMeasure();
        setStatus('Measure cleared \u2014 click point A');
    } }, 'Clear');

    canvas.addEventListener('click', async (ev) => {
        if (!measuring) return;
        const THREE = await three();
        group.updateWorldMatrix(true, true);
        const rect = canvas.getBoundingClientRect();
        const ndc = new THREE.Vector2(
            ((ev.clientX - rect.left) / rect.width) * 2 - 1,
            -((ev.clientY - rect.top) / rect.height) * 2 + 1);
        const ray = new THREE.Raycaster();
        ray.setFromCamera(ndc, camera);
        const hit = ray.intersectObjects(collectMeshes(group), false)[0];
        if (!hit) { setStatus('Measure: click missed the model surface', true); return; }
        const p = hit.point.clone();
        if (!ptA) {
            ptA = p;
            drawMeasure(THREE, { a: true, b: false });
            setStatus('Point A set \u2014 now click point B');
        } else if (!ptB) {
            ptB = p;
            drawMeasure(THREE, { a: true, b: true });
            const dist = ptA.distanceTo(ptB);
            if (reportMeasure) reportMeasure({ a: ptA.clone(), b: ptB.clone(), dist });
            setStatus('Distance ' + fmt(dist) + ' mm \u2014 click again to re-arm, Esc to exit');
        } else {
            clearMeasure();
            setStatus('Measure re-armed \u2014 click point A');
        }
    });

    document.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape' && measuring) setMeasuring(false);
    });

    root.appendChild(section('Ruler',
        'Raycast measurement on the model surface \u2014 click two points, third click clears and re-arms.',
        el('div', { class: 'vt-row' }, measureBtn, clearBtn)));

    // ── Explode ──
    const explodeSlider = el('input', { type: 'range', min: '0', max: '1', step: '0.01', value: '0' });
    const applyExplode = (v) => {
        directParts().forEach((c, i) => { c.position.y = i * 24 * v; });
    };
    explodeSlider.addEventListener('input', () => applyExplode(parseFloat(explodeSlider.value)));
    const explodeReset = el('button', { type: 'button', onclick: () => {
        explodeSlider.value = '0';
        applyExplode(0);
    } }, 'Reset');

    root.appendChild(section('Explode',
        'Spreads direct children of the model group along +Y for inspection (24 mm per part).',
        el('div', { class: 'vt-row' }, explodeSlider, explodeReset)));

    // ── Bed fit ──
    const fitWrap = el('div', {});
    const fitBtn = el('button', { type: 'button', onclick: async () => {
        const THREE = await three();
        group.updateWorldMatrix(true, true);
        const tbody = el('tbody', {});
        for (const p of directParts()) {
            const s = new THREE.Box3().setFromObject(p).getSize(new THREE.Vector3());
            const fits = s.x <= BED.bedX && s.y <= BED.bedY && s.z <= BED.bedZ;
            tbody.appendChild(el('tr', {},
                el('td', {}, displayName(p)),
                el('td', { class: 'vt-num' }, fmt(s.x, 1) + '\u00d7' + fmt(s.y, 1) + '\u00d7' + fmt(s.z, 1)),
                el('td', { class: fits ? 'vt-ok' : 'vt-bad' }, fits ? 'FITS' : 'DOES NOT FIT')));
        }
        const ws = new THREE.Box3().setFromObject(group).getSize(new THREE.Vector3());
        const wfits = ws.x <= BED.bedX && ws.y <= BED.bedY && ws.z <= BED.bedZ;
        tbody.appendChild(el('tr', {},
            el('td', { style: 'color:#59c7ff' }, 'total craft'),
            el('td', { class: 'vt-num' }, fmt(ws.x, 1) + '\u00d7' + fmt(ws.y, 1) + '\u00d7' + fmt(ws.z, 1)),
            el('td', { class: wfits ? 'vt-ok' : 'vt-bad' }, wfits ? 'FITS' : 'DOES NOT FIT')));
        fitWrap.textContent = '';
        fitWrap.appendChild(el('table', {},
            el('thead', {}, el('tr', {}, el('th', {}, 'part'), el('th', {}, 'size x\u00d7y\u00d7z mm'), el('th', {}, 'bed'))),
            tbody));
        setStatus('Bed fit checked against ' + BED.bedX + '\u00d7' + BED.bedY + '\u00d7' + BED.bedZ + ' mm build volume');
    } }, 'Check bed fit');

    root.appendChild(section('Bed fit',
        'AABB of each part vs the Bambu P2S build volume (256 \u00d7 256 \u00d7 256 mm).',
        el('div', { class: 'vt-row' }, fitBtn), fitWrap));

    // ── Overhang check ──
    let overhangOn = false;
    const overBtn = el('button', { type: 'button' }, 'Show overhang');
    overBtn.onclick = async () => {
        if (overhangOn) {
            overhangOn = false;
            overBtn.classList.remove('vt-on');
            removeSceneChild('__overhang__');
            setStatus('Overhang overlay removed');
            return;
        }
        overBtn.disabled = true;
        try {
            const THREE = await three();
            scene.updateMatrixWorld(true);
            const out = [];
            const normalMatrix = new THREE.Matrix3();
            const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
            const wa = new THREE.Vector3(), wb = new THREE.Vector3(), wc = new THREE.Vector3();
            const ab = new THREE.Vector3(), ac = new THREE.Vector3(), n = new THREE.Vector3();
            for (const mesh of collectMeshes(group)) {
                const pos = mesh.geometry.getAttribute('position');
                if (!pos) continue;
                const index = mesh.geometry.getIndex();
                const triCount = ((index ? index.count : pos.count) / 3) | 0;
                normalMatrix.getNormalMatrix(mesh.matrixWorld);
                for (let i = 0; i < triCount; i++) {
                    const ia = index ? index.getX(i * 3) : i * 3;
                    const ib = index ? index.getX(i * 3 + 1) : i * 3 + 1;
                    const ic = index ? index.getX(i * 3 + 2) : i * 3 + 2;
                    a.fromBufferAttribute(pos, ia);
                    b.fromBufferAttribute(pos, ib);
                    c.fromBufferAttribute(pos, ic);
                    ab.subVectors(b, a);
                    ac.subVectors(c, a);
                    n.crossVectors(ab, ac).normalize().applyMatrix3(normalMatrix).normalize();
                    if (n.y < COS45) {
                        wa.copy(a).applyMatrix4(mesh.matrixWorld);
                        wb.copy(b).applyMatrix4(mesh.matrixWorld);
                        wc.copy(c).applyMatrix4(mesh.matrixWorld);
                        out.push(wa.x, wa.y, wa.z, wb.x, wb.y, wb.z, wc.x, wc.y, wc.z);
                    }
                }
            }
            const tris = (out.length / 9) | 0;
            if (!tris) {
                overhangOn = true;
                overBtn.classList.add('vt-on');
                setStatus('Overhang: no faces beyond 45\u00b0 from print-up');
                return;
            }
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
            const wire = new THREE.WireframeGeometry(geo);
            const mat = new THREE.LineBasicMaterial({ color: 0xff5a5a });
            mat.polygonOffset = true;
            mat.polygonOffsetFactor = -2;
            mat.polygonOffsetUnits = -2;
            const overlay = new THREE.Group();
            overlay.name = '__overhang__';
            overlay.add(new THREE.LineSegments(wire, mat));
            scene.add(overlay);
            overhangOn = true;
            overBtn.classList.add('vt-on');
            setStatus('Overhang: ' + fmt(tris, 0) + ' triangles beyond 45\u00b0 from print-up');
        } catch (err) {
            setStatus('Overhang overlay failed: ' + ((err && err.message) || err), true);
        } finally {
            overBtn.disabled = false;
        }
    };

    root.appendChild(section('Overhang check',
        'Faces whose world normal tilts more than 45\u00b0 from print-up (+Y) are drawn as a red wireframe \u2014 they need support material.',
        el('div', { class: 'vt-row' }, overBtn)));

    // ── STEP drop-in ──
    const stepRemoveBtn = el('button', { type: 'button', onclick: () => {
        removeSceneChild('__step__');
        setStatus('STEP overlay removed');
    } }, 'Remove STEP');

    canvas.addEventListener('dragover', (ev) => {
        ev.preventDefault();
        canvas.style.outline = '2px solid #59c7ff';
    });
    canvas.addEventListener('dragleave', () => {
        canvas.style.outline = '';
    });
    canvas.addEventListener('drop', async (ev) => {
        ev.preventDefault();
        canvas.style.outline = '';
        const file = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
        if (!file) return;
        if (!/\.(step|stp)$/i.test(file.name)) {
            setStatus('Drop a .step/.stp file \u2014 got "' + file.name + '"', true);
            return;
        }
        setStatus('STEP: importing ' + file.name + ' \u2026');
        try {
            const THREE = await three();
            let cadImport;
            try {
                cadImport = await import('../lib/cad-import.js');
            } catch (err) {
                setStatus(STEP_VITE_NOTICE, true);
                return;
            }
            const occt = await cadImport.getOCCT();
            const result = await occt.ReadStepFile(await file.arrayBuffer(), null);
            if (!result || !result.success || !result.meshes || !result.meshes.length
                || !result.meshes[0].attributes || !result.meshes[0].attributes.position) {
                setStatus('STEP: import reported failure', true);
                return;
            }
            const m = result.meshes[0];
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.BufferAttribute(m.attributes.position.array, 3));
            if (m.index && m.index.array) geo.setIndex(new THREE.BufferAttribute(m.index.array, 1));
            geo.computeVertexNormals();
            const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
                color: 0x00e5ff, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }));
            mesh.name = '__step__';
            removeSceneChild('__step__');
            scene.add(mesh);
            const index = geo.getIndex();
            const tris = ((index ? index.count : m.attributes.position.array.length) / 3) | 0;
            const s = new THREE.Box3().setFromObject(mesh).getSize(new THREE.Vector3());
            setStatus('STEP: ' + fmt(tris, 0) + ' triangles \u00b7 bbox '
                + fmt(s.x, 1) + '\u00d7' + fmt(s.y, 1) + '\u00d7' + fmt(s.z, 1) + ' mm');
        } catch (err) {
            setStatus(STEP_VITE_NOTICE, true);
        }
    });

    root.appendChild(section('STEP drop-in',
        'Drop a .step/.stp file onto the viewport to preview it as a cyan overlay.',
        el('div', { class: 'vt-row' }, stepRemoveBtn)));

    // ── BVH ──
    const bvhBtn = el('button', { type: 'button', onclick: async () => {
        if (bvhBtn.disabled) return;
        bvhBtn.disabled = true;
        try {
            const mod = await import('three-mesh-bvh');
            const { MeshBVH, acceleratedRaycast } = mod;
            let count = 0, tris = 0;
            for (const mesh of collectMeshes(group)) {
                if (mesh.geometry.boundsTree) continue;
                mesh.geometry.boundsTree = new MeshBVH(mesh.geometry);
                mesh.raycast = acceleratedRaycast;
                count++;
                const index = mesh.geometry.getIndex();
                tris += ((index ? index.count : mesh.geometry.getAttribute('position').count) / 3) | 0;
            }
            setStatus('BVH on ' + count + ' meshes (' + fmt(tris, 0) + ' tris)');
        } catch (err) {
            setStatus(BVH_NOTICE, true);
        } finally {
            bvhBtn.disabled = false;
        }
    } }, 'Enable fast picking');

    root.appendChild(section('BVH',
        'Builds a bounding volume hierarchy on every mesh to accelerate raycasts (speeds up the ruler).',
        el('div', { class: 'vt-row' }, bvhBtn)));

    return root;
}
