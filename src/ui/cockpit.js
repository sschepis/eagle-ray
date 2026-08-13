// Flight cockpit HUD + keyboard controls. Browser-only at call time: nothing touches
// `document` at import time, so this module is safe to import under node.
import { el, css, fmt } from './dom-util.js';
import { telemetrySnapshot, saveRun, telemetryLoad } from './telemetry.js';
import { loadDevice } from '../core/device.js';

const ROWS = [
    ['ALT', 'alt'],
    ['CLIMB', 'climb'],
    ['AIRSPEED', 'vAir'],
    ['ENERGY', 'energy'],
    ['T/W', 'tw'],
    ['THROTTLE', 'throttle'],
    ['ATTITUDE', 'attitude'],
];

const COCKPIT_CSS = `
#ui-cockpit{position:fixed;top:48px;right:400px;z-index:60;pointer-events:none;
  background:rgba(6,8,18,.72);border:1px solid #242438;border-radius:4px;
  padding:6px 10px;color:#c8cfe0;min-width:190px;
  font:11px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
#ui-cockpit .hud-grid{display:grid;grid-template-columns:auto 1fr;column-gap:12px;row-gap:2px}
#ui-cockpit .hud-row{display:contents}
#ui-cockpit .hud-label{color:#6f7890}
#ui-cockpit .hud-val{color:#9fe8ff;text-align:right}
#ui-cockpit .hud-recrow{display:flex;align-items:center;margin-bottom:4px}
#ui-cockpit .hud-rec{pointer-events:auto;cursor:pointer;background:none;
  border:1px solid #3a3f55;color:#6f7890;border-radius:3px;padding:1px 7px;
  font:10px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
#ui-cockpit .hud-rec:hover{border-color:#57e389;color:#bff5d2}
#ui-cockpit .hud-legend{margin-top:5px;padding-top:4px;border-top:1px solid #242438;
  color:#565f78;font-size:10px}
`;

let cells = null;
let recBtn = null;
let recording = false;
let keyBound = false;
let cbs = {};

function fmtVal(v){
    if (typeof v === 'number' && Number.isFinite(v)) return fmt(v, 1);
    if (v === undefined || v === null || v === '') return '\u2014';
    return String(v);
}

function updateRecUI(){
    if (!recBtn) return;
    recBtn.textContent = recording ? 'REC \u25CF' : 'REC';
    recBtn.style.color = recording ? '#ff5a5a' : '';
    recBtn.style.borderColor = recording ? '#ff5a5a' : '';
}

function toggleRecord(){
    if (recording){
        let snap = null;
        try { snap = telemetrySnapshot(); } catch (e) { snap = null; }
        recording = false;
        updateRecUI();
        if (!snap) return;
        try {
            const name = 'flight ' + new Date().toLocaleTimeString();
            saveRun(name, loadDevice(), snap);
            telemetryLoad(snap);
        } catch (e){
            console.warn('cockpit: could not save/load recorded flight:', e);
        }
    } else {
        recording = true;
        updateRecUI();
    }
}

function onKey(e){
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA'
        || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (k === 'w' || k === 'W'){ if (typeof cbs.onThrottle === 'function') cbs.onThrottle(1); }
    else if (k === 's' || k === 'S'){ if (typeof cbs.onThrottle === 'function') cbs.onThrottle(-1); }
    else if (k === 't' || k === 'T'){ if (typeof cbs.onTunnel === 'function') cbs.onTunnel(); }
    else if (k === 'r' || k === 'R'){ if (typeof cbs.onReset === 'function') cbs.onReset(); }
    else if (k === ' '){ e.preventDefault(); if (!e.repeat) toggleRecord(); }
}

export function hudSet(state){
    if (!cells || !state || typeof state !== 'object') return;
    for (const [, key] of ROWS){
        const c = cells[key];
        if (c) c.textContent = fmtVal(state[key]);
    }
}

export function mountCockpit({ getState, onThrottle, onTunnel, onReset } = {}){
    cbs = { onThrottle, onTunnel, onReset };
    css('ui-cockpit', COCKPIT_CSS);

    const cellMap = {};
    const rows = [];
    for (const [label, key] of ROWS){
        const val = el('span', { class: 'hud-val' }, '\u2014');
        cellMap[key] = val;
        rows.push(el('div', { class: 'hud-row' }, el('span', { class: 'hud-label' }, label), val));
    }

    recBtn = el('button', { class: 'hud-rec', title: 'record (space)', onclick: toggleRecord }, 'REC');

    const root = el('div', { id: 'ui-cockpit' },
        el('div', { class: 'hud-recrow' }, recBtn),
        el('div', { class: 'hud-grid' }, ...rows),
        el('div', { class: 'hud-legend' }, 'W/S throttle \u00B7 T tunnel \u00B7 R reset \u00B7 Space record'));

    cells = cellMap;
    updateRecUI();

    if (typeof getState === 'function'){
        try { hudSet(getState()); } catch (e) {}
    }

    if (!keyBound){
        keyBound = true;
        window.addEventListener('keydown', onKey);
    }
    return root;
}
