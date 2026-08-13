// Export panel: grouped part checklist (motor + airframe), STL/3MF export,
// manifold audit, and a checked-total summary. Browser-only DOM built inside
// mountExportPanel — importing this module in node is safe. Top-level imports
// are local src/ modules only, so it runs under Vite AND raw static hosting;
// the npm wasm stack (3MF serialization / manifold) is pulled in lazily via
// import('../core/convert.js') inside the click handlers.

import { el, css, on, fmt } from './dom-util.js';
import { buildSTLBuffer, downloadBlob } from '../lib/stl.js';
import { solidVolume } from '../lib/solid.js';
import { material } from '../core/registries.js';
import { loadDevice } from '../core/device.js';

const ROOT_ID = 'ui-export';
const VITE_NOTICE = '3MF/manifold needs Vite dev/build \u2014 unavailable on raw static hosting';
const STAGGER_MS = 30;

const EXPORT_CSS = `
#ui-export{display:flex;flex-direction:column;gap:8px;font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:#e8e8f0;}
#ui-export .ui-group{display:flex;flex-direction:column;gap:2px;}
#ui-export .ui-group-head{display:flex;align-items:center;gap:6px;margin:2px 0;}
#ui-export .ui-group-title{font-weight:700;color:#59c7ff;letter-spacing:.04em;flex:1;}
#ui-export .ui-mini{background:#1e1e2e;color:#a0a0b8;border:1px solid #2a2a3d;border-radius:3px;padding:1px 8px;font:inherit;font-size:10.5px;cursor:pointer;}
#ui-export .ui-mini:hover{border-color:#59c7ff;color:#e8e8f0;}
#ui-export .ui-rows{display:flex;flex-direction:column;gap:1px;}
#ui-export .ui-row{display:grid;grid-template-columns:16px 1fr auto auto;gap:6px;align-items:center;padding:2px 4px;border-radius:3px;}
#ui-export .ui-row:hover{background:#ffffff0d;}
#ui-export .ui-row input{accent-color:#59c7ff;margin:0;}
#ui-export .ui-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
#ui-export .ui-num{color:#8a8aa0;font-size:11px;min-width:56px;text-align:right;}
#ui-export .ui-mass{min-width:50px;}
#ui-export .ui-fmt{display:flex;gap:10px;align-items:center;border-top:1px solid #ffffff14;padding-top:8px;}
#ui-export .ui-fmt label{display:flex;gap:4px;align-items:center;color:#b8b8cc;cursor:pointer;}
#ui-export .ui-fmt input{accent-color:#59c7ff;margin:0;}
#ui-export .ui-main{background:#1e1e2e;color:#e8e8f0;border:1px solid #2a2a3d;border-radius:3px;padding:5px 10px;font:inherit;font-size:11.5px;cursor:pointer;}
#ui-export .ui-main:hover{border-color:#59c7ff;}
#ui-export .ui-main:disabled{opacity:.5;cursor:default;}
#ui-export .ui-log{display:flex;flex-direction:column;gap:1px;max-height:120px;overflow:auto;border-top:1px solid #ffffff14;padding-top:6px;}
#ui-export .ui-line{color:#8a8aa0;font-size:10.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
#ui-export .ui-line.ui-err{color:#ff7b7b;}
#ui-export .ui-total{border-top:1px solid #ffffff14;padding-top:6px;color:#59c7ff;font-weight:600;}
#ui-export .ui-audit{overflow:auto;max-height:170px;}
#ui-export table.ui-audit-table{width:100%;border-collapse:collapse;font-size:10.5px;}
#ui-export table.ui-audit-table th{color:#6b6b85;text-align:left;font-weight:600;border-bottom:1px solid #ffffff22;padding:2px 4px;white-space:nowrap;}
#ui-export table.ui-audit-table td{padding:2px 4px;border-bottom:1px solid #ffffff0d;color:#b8b8cc;white-space:nowrap;}
#ui-export table.ui-audit-table .ui-ok{color:#7be08a;}
#ui-export table.ui-audit-table .ui-bad{color:#ff7b7b;}
#ui-export table.ui-audit-table .ui-num{text-align:right;color:#8a8aa0;}
`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const partVolumeMm3 = (part) => {
    let v = 0;
    for (const s of part.solids) v += Math.abs(solidVolume(s));
    return v;
};

const statusFromError = (e) => {
    const m = /manifold status (\S+)/.exec((e && e.message) || '');
    return m ? m[1] : 'Error';
};

// Euler-characteristic genus of a closed triangle mesh: g = c − (V − E + F)/2.
const genusFromMesh = ({ positions, indices }) => {
    const nV = positions.length / 3;
    const nF = indices.length / 3;
    const parent = new Int32Array(nV);
    for (let i = 0; i < nV; i++) parent[i] = i;
    const find = (x) => {
        while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
        return x;
    };
    const union = (x, y) => {
        const rx = find(x), ry = find(y);
        if (rx !== ry) parent[rx] = ry;
    };
    const edges = new Set();
    const used = new Set();
    for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i], b = indices[i + 1], c = indices[i + 2];
        used.add(a); used.add(b); used.add(c);
        edges.add(a < b ? a * 0x100000 + b : b * 0x100000 + a);
        edges.add(a < c ? a * 0x100000 + c : c * 0x100000 + a);
        edges.add(b < c ? b * 0x100000 + c : c * 0x100000 + b);
        union(a, b); union(a, c);
    }
    const roots = new Set();
    for (const v of used) roots.add(find(v));
    return Math.round(roots.size - (nV - edges.size + nF) / 2);
};

/**
 * Build the export panel root (the host mounts it).
 * @param {{getMotor?: () => ({parts: Array<{name: string, solids: Array}> , op: object|null})|null,
 *          getAirframe?: () => ({parts: Array<{name: string, solids: Array}>})|null,
 *          onStatus?: (msg: string) => void}} [opts]
 *   getMotor / getAirframe supply the part lists (may be cached); null hides the group.
 *   onStatus mirrors progress lines (e.g. to the host's status bar).
 * @returns {HTMLElement} the panel root
 */
export function mountExportPanel({ getMotor = null, getAirframe = null, onStatus = null } = {}) {
    css(ROOT_ID, EXPORT_CSS);

    const spec = loadDevice();
    const matEntry = material(spec.motor && spec.motor.mat);
    const density = matEntry && typeof matEntry.density === 'number' ? matEntry.density : null;

    let motor = null, airframe = null;
    if (getMotor) { try { motor = getMotor(); } catch (e) { motor = null; } }
    if (getAirframe) { try { airframe = getAirframe(); } catch (e) { airframe = null; } }

    const root = el('div', { id: ROOT_ID });
    const rows = [];

    const addLine = (text, isErr) => {
        const line = el('div', { class: 'ui-line' + (isErr ? ' ui-err' : '') }, text);
        log.appendChild(line);
        if (onStatus) { try { onStatus(text); } catch (e) { /* host status must never break export */ } }
        return line;
    };

    const log = el('div', { class: 'ui-log' });

    const updateTotal = () => {
        let vol = 0, mass = 0, n = 0;
        for (const r of rows) {
            if (!r.check.checked) continue;
            vol += r.volMm3;
            if (r.mass != null) mass += r.mass;
            n++;
        }
        totalEl.textContent = 'Total: ' + n + ' part(s) \u00b7 ' + fmt(vol / 1000) + ' cm\u00b3'
            + (density != null ? ' \u00b7 ' + fmt(mass) + ' g' : '');
    };

    const setGroup = (key, val) => {
        for (const r of rows) if (r.group === key) r.check.checked = val;
        updateTotal();
    };

    const makeGroup = (title, parts, key) => {
        if (!parts || !parts.length) return;
        const rowsWrap = el('div', { class: 'ui-rows' });
        root.appendChild(el('div', { class: 'ui-group' },
            el('div', { class: 'ui-group-head' },
                el('span', { class: 'ui-group-title' }, title),
                el('button', { type: 'button', class: 'ui-mini', onclick: () => setGroup(key, true) }, 'All'),
                el('button', { type: 'button', class: 'ui-mini', onclick: () => setGroup(key, false) }, 'None')),
            rowsWrap));
        for (const p of parts) {
            const volMm3 = partVolumeMm3(p);
            const mass = density != null ? volMm3 / 1000 * density : null;
            const check = el('input', { type: 'checkbox', checked: true });
            rows.push({ group: key, check, volMm3, mass, name: p.name, part: p });
            rowsWrap.appendChild(el('label', { class: 'ui-row' },
                check,
                el('span', { class: 'ui-name', title: p.name }, p.name),
                el('span', { class: 'ui-num' }, fmt(volMm3 / 1000) + ' cm\u00b3'),
                el('span', { class: 'ui-num ui-mass' }, mass != null ? fmt(mass) + ' g' : '\u2014')));
        }
    };

    makeGroup('Motor parts', motor && motor.parts, 'motor');
    makeGroup('Airframe parts', airframe && airframe.parts, 'airframe');

    const fmtRow = el('div', { class: 'ui-fmt' },
        el('span', {}, 'Format:'),
        el('label', {}, el('input', { type: 'radio', name: ROOT_ID + '-fmt', value: 'stl', checked: true }), 'STL'),
        el('label', {}, el('input', { type: 'radio', name: ROOT_ID + '-fmt', value: '3mf' }), '3MF'));
    root.appendChild(fmtRow);

    const currentFormat = () => {
        for (const r of root.querySelectorAll('input[type="radio"]')) if (r.checked) return r.value;
        return 'stl';
    };

    const exportBtn = el('button', { type: 'button', class: 'ui-main' }, 'Export selected');
    let busy = false;
    exportBtn.onclick = async () => {
        if (busy) return;
        const selected = rows.filter((r) => r.check.checked);
        if (!selected.length) { addLine('nothing selected', true); return; }
        busy = true;
        exportBtn.disabled = true;
        try {
            const as3mf = currentFormat() === '3mf';
            let convert = null;
            if (as3mf) {
                try {
                    convert = await import('../core/convert.js');
                } catch (e) {
                    addLine(VITE_NOTICE, true);
                    return;
                }
            }
            let done = 0;
            for (let i = 0; i < selected.length; i++) {
                if (i > 0) await sleep(STAGGER_MS);
                const r = selected[i];
                const msg = 'exporting ' + (i + 1) + '/' + selected.length + ': ' + r.name + '\u2026';
                const line = addLine(msg);
                try {
                    if (as3mf) {
                        const bytes = await convert.jscadTo3MF(convert.solidsToJscad(r.part.solids));
                        downloadBlob(new Blob([bytes]), r.name + '.3mf');
                    } else {
                        const { buf } = buildSTLBuffer([{ name: r.name, solids: r.part.solids }]);
                        downloadBlob(new Blob([buf]), r.name + '.stl');
                    }
                    line.textContent = msg + ' ok';
                    done++;
                } catch (e) {
                    line.classList.add('ui-err');
                    line.textContent = msg + ' \u2192 ' + ((e && e.message) || e);
                    if (onStatus) { try { onStatus(line.textContent); } catch (err) {} }
                }
            }
            addLine('exported ' + done + '/' + selected.length + ' part(s)');
        } finally {
            busy = false;
            exportBtn.disabled = false;
        }
    };
    root.appendChild(exportBtn);
    root.appendChild(log);

    if (airframe && airframe.parts && airframe.parts.length) {
        const auditBtn = el('button', { type: 'button', class: 'ui-main' }, 'Manifold audit (airframe)');
        const auditWrap = el('div', { class: 'ui-audit' });
        auditBtn.onclick = async () => {
            if (auditBtn.disabled) return;
            let convert;
            try {
                convert = await import('../core/convert.js');
            } catch (e) {
                addLine(VITE_NOTICE, true);
                return;
            }
            auditBtn.disabled = true;
            auditWrap.textContent = '';
            const table = el('table', { class: 'ui-audit-table' },
                el('thead', {}, el('tr', {},
                    el('th', {}, 'part'), el('th', {}, 'status'), el('th', {}, 'volume mm\u00b3'), el('th', {}, 'genus'))),
                el('tbody', {}));
            const tbody = table.querySelector('tbody');
            try {
                for (const p of airframe.parts) {
                    try {
                        const { volume, mesh } = await convert.unionSolidsManifold(p.solids);
                        tbody.appendChild(el('tr', {},
                            el('td', {}, p.name),
                            el('td', { class: 'ui-ok' }, 'NoError'),
                            el('td', { class: 'ui-num' }, fmt(volume, 1)),
                            el('td', { class: 'ui-num' }, String(genusFromMesh(mesh)))));
                    } catch (e) {
                        tbody.appendChild(el('tr', {},
                            el('td', {}, p.name),
                            el('td', { class: 'ui-bad' }, statusFromError(e)),
                            el('td', { class: 'ui-num' }, '\u2014'),
                            el('td', { class: 'ui-num' }, '\u2014')));
                    }
                }
            } catch (e) {
                addLine(VITE_NOTICE, true);
            }
            auditBtn.disabled = false;
        };
        root.appendChild(auditBtn);
        root.appendChild(auditWrap);
    }

    const totalEl = el('div', { class: 'ui-total' });
    root.appendChild(totalEl);

    on('body', 'change', (ev) => {
        const t = ev.target;
        if (!t || typeof t.closest !== 'function' || !t.closest('#' + ROOT_ID)) return;
        if (t.type === 'checkbox') updateTotal();
    });

    updateTotal();
    return root;
}
