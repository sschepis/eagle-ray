// KENODYNE — regenerative dual-motor. Entry point: wires the DOM, owns the render
// loop, and exposes the debug surface. All geometry, physics and rendering live in
// the sibling modules.

import { P, PSTORE, SEED_ROTOR, CROWNISH } from './params.js';
import { rBody, fitBodyToRotor } from './params.js';
import { hydrateKenodyne, collectKenodyne } from '../core/device.js';
import { computeLayout, sternConeClash, rotorNoseClash } from './layout.js';
import { buildBody } from './body.js';
import { validateParts, VALID } from './validate.js';
import { unionSolids, meshAudit, csgFinish, weldSolid, repairTJunctions, stitchHoles } from '../lib/csg.js';
import { solidVolume } from '../lib/solid.js';
import { downloadBlob } from '../lib/stl.js';
import { MOTORS, pickSternCan, findMotorPairs } from './catalog.js';
import { buildReadme } from './readme.js';
import { drainPending, setStatus, fitReadout, rebuild } from './dom.js';
import { lastLayout } from './state.js';
import { mountShell } from '../ui/shell.js';
import { mountSpecDrawer } from '../ui/spec-drawer.js';
import { mountDiags, setDiags } from '../ui/diags.js';
import { mountExportPanel } from '../ui/export-panel.js';
import { mountCockpit, hudSet } from '../ui/cockpit.js';
import { mountTelemetry, mountRuns, telemetryTick } from '../ui/telemetry.js';
import { css } from '../ui/dom-util.js';
import {
    scene, camera, renderer, controls, resize, updatePreview, applyCutaway, applyExplode,
    stepFlow, stepExplode, layoutXLabels, initFlow, setExploded, syncExplodeUI,
    explodedFrame, EXV, auditJoint,
} from './preview.js';
import { SIM, simStep, simRender, simResolveTargets, simReset, simLayout, simSolveEq, simSolveVmax, simRpmCeil, simMassG, simDragG, simThrustG, simTelemetry } from './sim.js';
import {
    buildControls, applyRotorLed, syncSternTip, syncSliders, exportPart, resetDevice,
    estMassG, optEval, optVarsActive, fitSternStack, OPT_VARS, paramElementId, resetSimRun, mountOptUI,
} from './ui.js';

// ── keyboard: X toggles the exploded view ──
window.addEventListener('keydown', e => {
    if (e.key !== 'x' && e.key !== 'X') return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
    setExploded((P.explode || 0) <= 0.5);
});

// ── resize + the two ResizeObservers that keep the readout ceiling honest ──
window.addEventListener('resize', () => {
    resize(); fitReadout();
    // the fit is aspect- and panel-dependent, so a resized window needs a fresh one
    if ((P.explode || 0) > 0.5) {
        const f = explodedFrame();
        if (f) { EXV.camTo = f.pos; EXV.tgtTo = f.target; EXV.target = 1; EXV.anim = true; }
    }
});
if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => fitReadout());
    for (const id of ['toolbar', 'main']) { const el = document.getElementById(id); if (el) ro.observe(el); }
}
requestAnimationFrame(() => fitReadout());
if (typeof ResizeObserver !== 'undefined') {
    const obs = new ResizeObserver(() => fitReadout());
    for (const id of ['toolbar', 'warn', 'info']) {
        const el = document.getElementById(id);
        if (el) obs.observe(el);
    }
}
window.addEventListener('load', () => { fitReadout(); setTimeout(fitReadout, 60); });

// ── boot: build the panel, reconcile the saved device, then draw ──
// The shared device record wins over this page's own save: it is the newer source of truth.
hydrateKenodyne(P);

// ── shared UI shell + panels ──
// Cockpit and Telemetry mount from the shared src/ui modules via a guarded loader:
// src/ui/telemetry.js (and its sibling optimizer-ui.js) are not yet in this tree, and
// cockpit.js imports telemetry.js — so each panel falls back to a local shim honouring
// the same contract until the modules land, and the static bundle never depends on them.
const shell = mountShell({ app: 'motor', switchUrl: './index.html', title: 'κενόν + δύναμις — void-force' });

let specNode = null, diagsNode = null, exportNode = null, cockpitNode = null, telemetryNode = null, runsNode = null;
let lastDiags = [];

function applySpec(spec){ Object.assign(P, spec.motor); rebuild(); }
specNode = mountSpecDrawer({ applySpec });
shell.panel('Spec', () => specNode);

css('diag-flash', 'body .diag-flash { animation: dflash 1.2s; } @keyframes dflash { 0% { outline: 2px solid #ff5a5a; } 100% { outline: none; } }');
function scrollToParam(path){
    if (!path) return;
    const el = document.getElementById(paramElementId(path));
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('diag-flash');
    setTimeout(() => el.classList.remove('diag-flash'), 1200);
}
// lastLayout.diags (layout) + VALID.diags (print audit) are the two fresh sources; this
// is the one place they meet, pushed into the shared diags panel.
function pushDiags(){
    lastDiags = ((lastLayout && lastLayout.diags) || []).concat(VALID.diags || []);
    setDiags(lastDiags);
}
diagsNode = mountDiags({ getDiags: () => lastDiags, onJump: (d) => scrollToParam(d && d.path) });
shell.panel('Diags', () => diagsNode);

function getMotor(){
    const L = computeLayout(P);
    const parts = buildBody(P, L);
    validateParts(parts, { csg: false });
    return { parts, op: L };
}
exportNode = mountExportPanel({ getMotor, getAirframe: null, onStatus: setStatus });
shell.panel('Export', () => exportNode);

// cockpit callbacks — the live bench-sim fields (P.simThrottle %, P.simTunnel flag),
// mirrored from the existing sim-section handlers in ui.js
const cockpitCallbacks = {
    getState: () => simTelemetry(),
    onThrottle: (d) => {
        P.simThrottle = Math.min(100, Math.max(0, (P.simThrottle || 0) + d));
        const sl = document.getElementById('sim-thr'); if (sl) sl.value = P.simThrottle;
        const lab = document.getElementById('sim-thr-val'); if (lab) lab.textContent = P.simThrottle;
        SIM.nextSolve = 0; simResolveTargets(); simRender();
    },
    onTunnel: () => {
        P.simTunnel = !P.simTunnel;
        const tt = document.getElementById('sim-tun'); if (tt) tt.checked = !!P.simTunnel;
        SIM.vz = 0; SIM.alt = 0; SIM.landed = !P.simTunnel;
        SIM.nextSolve = 0; SIM.solveClock = 0;
        simResolveTargets(); simRender();
    },
    onReset: () => resetSimRun(),
};
function loadRun(run){
    if (run && run.spec && run.spec.motor) Object.assign(P, run.spec.motor);
    rebuild();
}
cockpitNode = mountCockpit(cockpitCallbacks);
shell.panel('Fly', () => cockpitNode);
telemetryNode = mountTelemetry();
telemetryNode.appendChild(mountRuns({ onLoad: loadRun }));
shell.panel('Telemetry', () => telemetryNode);
shell.link('Manta →', './index.html');

buildControls();
mountOptUI();
resize();
// Seed the rotor ⌀ from the body the user already has, so enabling rotor-led sizing is a no-op
// until they actually move the slider.
if (SEED_ROTOR && CROWNISH(P.rotorType)) {
    try { const L0 = computeLayout(P); if (L0.rCrown > 0) P.impTipD = Math.round(2 * L0.rCrown); } catch (e) {}
}
// EVERY run: reconcile the saved rotor ⌀ against the saved R max through the same rule the
// slider uses.
applyRotorLed({ quiet: true });
syncSternTip();
syncSliders();
// Only now is the device final — solve the throttle knee and paint the panel against it.
simResolveTargets(); simRender();
updatePreview();
pushDiags();
initFlow();

// ── render loop ──
let lastT = performance.now();
(function loop() {
    requestAnimationFrame(loop);
    const now = performance.now(), dt = Math.min(0.05, (now - lastT) / 1000); lastT = now;
    const pending = drainPending();
    if (pending && now > pending) {
        try {
            updatePreview();
            pushDiags();
            if (P.cutaway) applyCutaway();
            if (P.explode) applyExplode();
            try { localStorage.setItem(PSTORE, JSON.stringify(P)); collectKenodyne(P); } catch (e) {}
        } catch (e) {
            console.error('rebuild failed:', e);
            setStatus('REBUILD ERROR: ' + e.message);
        }
    }
    stepFlow(dt);
    stepExplode(dt);
    layoutXLabels(false);
    // The sim owns no geometry, so it runs every frame regardless of the rebuild debounce; the
    // readout is repainted at ~12 Hz because innerHTML on every frame is what makes a HUD stutter.
    simStep(dt);
    const st = simTelemetry();
    telemetryTick(now, st);
    hudSet(st);
    if (now - (SIM.paintT || 0) > 80) { SIM.paintT = now; simRender(); }
    controls.update();
    renderer.render(scene, camera);
})();

// Debug surface. The module scope is otherwise sealed, so a harness had to re-evaluate
// the whole geometry region with new Function to reach anything. This exposes the same
// objects the export path uses — including the LIVE P, so anything set here is what the
// next rebuild and the next STL actually see.
window.KEN = {
    P, VALID, computeLayout, buildBody, validateParts,
    unionSolids, meshAudit, rBody, estMassG, optEval, optVarsActive, pickSternCan, findMotorPairs,
    fitSternStack, fitBodyToRotor, rotorNoseClash, sternConeClash,
    SIM, simLayout, simStep, simResolveTargets, simSolveEq, simSolveVmax, simRpmCeil,
    simMassG, simDragG, simThrustG, simReset, MOTORS, OPT_VARS,
    csgFinish, solidVolume, weldSolid, repairTJunctions, stitchHoles,
    rebuild,
    auditJoint,
};
