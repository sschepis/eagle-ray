import { el, css, fmt } from './dom-util.js';

const ROOT_ID = 'ui-telemetry';
const CAP = 1200;
const REDRAW_MS = 100;
const CHART_H = 180;
const RUNS_KEY = 'eagle-ray.runs.v1';
const RUNS_MAX = 20;
const VITE_NOTICE = 'uPlot needs Vite dev/build (unavailable on raw static hosting)';

const KEYS = ['alt', 'climb', 'vAir', 'energy', 'throttle', 'tw'];

const SERIES = [
    { key: 'alt', label: 'alt', color: '#57e389' },
    { key: 'climb', label: 'climb', color: '#5aa0ff' },
    { key: 'vAir', label: 'vAir', color: '#b58cff' },
    { key: 'energy', label: 'energy', color: '#ffd75a' },
    { key: 'throttle', label: 'throttle', color: '#ff9e5a' },
    { key: 'tw', label: 'tw', color: '#ff5a8c' },
];
const COLORS = SERIES.map((s) => s.color);
const DASHES = [[6, 4], [3, 3], [8, 2, 2, 2], [1, 4]];

const UPLOT_CSS = '.uplot { font-family: monospace } .uplot .u-title { font-weight: bold }'
    + ' .uplot .u-wrap { padding: 4px } .uplot canvas { background: transparent }';

const TP_CSS = `
#ui-telemetry{display:flex;flex-direction:column;gap:6px;background:#10101e;
  border:1px solid #242438;border-radius:4px;padding:8px;color:#c8cfe0;
  font:11px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
#ui-telemetry .tp-head{font-weight:700;color:#59c7ff;letter-spacing:.05em;font-size:11px}
#ui-telemetry .tp-chart{height:180px;overflow:hidden}
#ui-telemetry .tp-legend{display:flex;flex-wrap:wrap;gap:4px 12px}
#ui-telemetry .tp-item{display:flex;align-items:center;gap:4px}
#ui-telemetry .tp-dot{width:7px;height:7px;border-radius:50%;flex:0 0 auto}
#ui-telemetry .tp-lname{color:#6f7890}
#ui-telemetry .tp-lval{color:#9fe8ff;min-width:44px;text-align:right}
#ui-telemetry .tp-actions{display:flex;gap:6px}
#ui-telemetry button{background:#1e1e2e;color:#c8cfe0;border:1px solid #2a2a3d;
  border-radius:3px;padding:2px 9px;font:inherit;font-size:10.5px;cursor:pointer}
#ui-telemetry button:hover{border-color:#57e389;color:#fff}
#ui-telemetry .tp-runs{display:flex;flex-direction:column;gap:2px}
#ui-telemetry .tp-runs-tools{display:flex;align-items:center;gap:8px;
  border-top:1px solid #242438;padding-top:4px;margin-top:2px}
#ui-telemetry .tp-run{display:grid;grid-template-columns:14px 1fr auto auto auto auto;
  gap:5px;align-items:center;padding:2px 4px;border-radius:3px}
#ui-telemetry .tp-run:hover{background:#ffffff0d}
#ui-telemetry .tp-run input{accent-color:#57e389;margin:0}
#ui-telemetry .tp-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#ui-telemetry .tp-time{color:#6f7890;font-size:10px;white-space:nowrap}
#ui-telemetry .tp-empty{color:#6f7890}
#ui-telemetry .tp-note{color:#ff7b7b;padding:4px 0}
`;

class Ring {
    constructor(cap) {
        this.cap = cap;
        this.buf = new Array(cap);
        this.head = 0;
        this.len = 0;
    }
    push(v) {
        if (this.len < this.cap) {
            this.buf[(this.head + this.len) % this.cap] = v;
            this.len++;
        } else {
            this.buf[this.head] = v;
            this.head = (this.head + 1) % this.cap;
        }
    }
    clear() {
        this.len = 0;
        this.head = 0;
    }
    last() {
        return this.len ? this.buf[(this.head + this.len - 1) % this.cap] : undefined;
    }
    toArray() {
        const out = new Array(this.len);
        for (let i = 0; i < this.len; i++) out[i] = this.buf[(this.head + i) % this.cap];
        return out;
    }
    replaceFrom(arr) {
        this.clear();
        for (const v of arr.slice(-this.cap)) this.push(v);
    }
}

const state = {
    t: new Ring(CAP),
    alt: new Ring(CAP),
    climb: new Ring(CAP),
    vAir: new Ring(CAP),
    energy: new Ring(CAP),
    throttle: new Ring(CAP),
    tw: new Ring(CAP),
    uPlot: null,
    promise: null,
    failed: false,
    plot: null,
    mode: 'live',
    lastSet: -Infinity,
    chartHost: null,
    noticeShown: false,
    legend: {},
    runsHost: null,
    runsRoot: null,
    runsRows: [],
    runsOnLoad: null,
};

const num = (v) => (typeof v === 'number' && Number.isFinite(v)) ? v : 0;

const fmtNum = (v) => (typeof v === 'number' && Number.isFinite(v)) ? fmt(v, 1) : '\u2014';

function lastValues() {
    const out = {};
    for (const k of KEYS) out[k] = state[k].last();
    return out;
}

function updateLegendValues(vals = {}) {
    for (const k of KEYS) {
        const item = state.legend[k];
        if (item) item.val.textContent = fmtNum(vals[k]);
    }
}

function liveData() {
    return [state.t.toArray(), ...KEYS.map((k) => state[k].toArray())];
}

function rawWidth() {
    if (!state.chartHost) return 0;
    try {
        const r = state.chartHost.getBoundingClientRect();
        return r && r.width ? Math.floor(r.width) : 0;
    } catch (e) {
        return 0;
    }
}

function chartWidth() {
    return Math.max(320, rawWidth()) || 600;
}

function showNotice() {
    if (state.noticeShown || !state.chartHost) return;
    state.noticeShown = true;
    state.chartHost.appendChild(el('div', { class: 'tp-note' }, VITE_NOTICE));
}

function ensureChart() {
    if (state.uPlot) return Promise.resolve(state.uPlot);
    if (state.failed) return Promise.resolve(null);
    if (!state.promise) {
        state.promise = import('uplot')
            .then((m) => {
                const U = m && (m.default || m.uPlot);
                if (typeof U !== 'function') throw new Error('uplot: unexpected module shape');
                state.uPlot = U;
                return U;
            })
            .catch(() => {
                state.failed = true;
                showNotice();
                return null;
            });
    }
    return state.promise;
}

function destroyPlot() {
    if (state.plot) {
        try { state.plot.destroy(); } catch (e) {}
        state.plot = null;
    }
}

function baseOpts(series, title) {
    const axis = { stroke: '#6f7890', grid: { stroke: '#ffffff1f', width: 1 }, ticks: { stroke: '#6f7890' } };
    return {
        title,
        width: chartWidth(),
        height: CHART_H,
        scales: { x: { time: false }, y: {} },
        series,
        axes: [axis, Object.assign({}, axis, { size: 52 })],
        legend: { show: false },
    };
}

function renderLive() {
    if (!state.uPlot || state.failed || !state.chartHost) return;
    const data = liveData();
    if (state.plot && state.mode === 'live') {
        try { state.plot.setData(data); } catch (e) { destroyPlot(); }
    }
    if (!state.plot) {
        destroyPlot();
        try {
            state.plot = new state.uPlot(baseOpts(
                [{}, ...SERIES.map((s) => ({ label: s.label, stroke: s.color, width: 1.4, points: { show: false } }))],
                'telemetry'), data, state.chartHost);
            state.mode = 'live';
        } catch (e) {
            console.warn('telemetry: uPlot live chart failed:', e);
            state.failed = true;
            showNotice();
        }
    }
    state.lastSet = performance.now();
}

function resample(srcT, srcV, dstT) {
    const n = dstT.length;
    const m = srcT.length;
    const out = new Array(n);
    let j = 0;
    for (let i = 0; i < n; i++) {
        const x = dstT[i];
        if (m === 0) { out[i] = 0; continue; }
        while (j < m - 1 && srcT[j + 1] < x) j++;
        if (j >= m - 1) { out[i] = srcV[m - 1]; continue; }
        const x0 = srcT[j];
        const x1 = srcT[j + 1];
        out[i] = x1 <= x0 ? srcV[j] : srcV[j] + (srcV[j + 1] - srcV[j]) * ((x - x0) / (x1 - x0));
    }
    return out;
}

function compareSeries(snaps) {
    const series = [{}];
    for (let i = 0; i < snaps.length; i++) {
        const suffix = snaps.length > 1 ? ' #' + (i + 1) : '';
        for (let k = 0; k < SERIES.length; k++) {
            const s = SERIES[k];
            series.push({
                label: s.label + suffix,
                stroke: COLORS[(k + i) % COLORS.length],
                width: i === 0 ? 1.6 : 1.2,
                dash: i === 0 ? undefined : DASHES[(i - 1) % DASHES.length],
                points: { show: false },
            });
        }
    }
    return series;
}

export function telemetryTick(t, s = {}) {
    state.t.push(+t);
    for (const k of KEYS) state[k].push(num(s[k]));
    updateLegendValues(lastValues());
    const host = state.chartHost;
    if (!host || state.failed) return;
    const now = performance.now();
    if (now - state.lastSet < REDRAW_MS) return;
    if (state.mode === 'compare') return;
    if (state.uPlot) {
        renderLive();
    } else if (!state.promise && rawWidth() > 0) {
        ensureChart().then(() => renderLive());
    }
}

export function telemetryClear() {
    state.t.clear();
    for (const k of KEYS) state[k].clear();
    state.mode = 'live';
    updateLegendValues({});
    if (state.uPlot && state.plot && state.chartHost) {
        try { state.plot.setData(liveData()); } catch (e) {}
        state.lastSet = performance.now();
    } else {
        state.lastSet = -Infinity;
    }
}

export function telemetrySnapshot() {
    const s = {};
    for (const k of KEYS) s[k] = state[k].toArray();
    return { t: state.t.toArray(), s };
}

export function telemetryLoad(snap) {
    if (!snap || !Array.isArray(snap.t)) return;
    state.t.replaceFrom(snap.t);
    const s = snap.s && typeof snap.s === 'object' ? snap.s : {};
    for (const k of KEYS) state[k].replaceFrom(Array.isArray(s[k]) ? s[k] : []);
    state.mode = 'live';
    state.lastSet = -Infinity;
    updateLegendValues(lastValues());
    if (state.chartHost) ensureChart().then(() => renderLive());
}

export async function telemetryCompare(snaps = []) {
    const valid = (snaps || []).filter((s) => s && Array.isArray(s.t) && s.s && typeof s.s === 'object');
    if (!valid.length || !state.chartHost) return;
    const U = await ensureChart();
    if (!U) return;
    const x = valid[0].t.slice();
    const data = [x];
    for (const snap of valid) {
        for (const k of KEYS) {
            const srcV = Array.isArray(snap.s[k]) ? snap.s[k] : [];
            data.push(resample(snap.t, srcV, x));
        }
    }
    destroyPlot();
    try {
        state.plot = new U(baseOpts(compareSeries(valid), 'compare ' + valid.length + ' runs'), data, state.chartHost);
        state.mode = 'compare';
        state.lastSet = performance.now();
    } catch (e) {
        console.warn('telemetry: compare chart failed:', e);
    }
}

export function mountTelemetry() {
    css(ROOT_ID, TP_CSS);
    css('uplot-min', UPLOT_CSS);

    const chartHost = el('div', { class: 'tp-chart' });
    state.chartHost = chartHost;

    const legend = el('div', { class: 'tp-legend' });
    for (const s of SERIES) {
        const val = el('span', { class: 'tp-lval' }, '\u2014');
        state.legend[s.key] = { val };
        legend.appendChild(el('span', { class: 'tp-item' },
            el('span', { class: 'tp-dot', style: { background: s.color } }),
            el('span', { class: 'tp-lname' }, s.label),
            val));
    }

    const runsHost = el('div', { class: 'tp-runs' });
    runsHost.style.display = 'none';
    state.runsHost = runsHost;
    if (state.runsRoot) runsHost.appendChild(state.runsRoot);

    const clearBtn = el('button', { type: 'button', onclick: () => telemetryClear() }, 'Clear');
    const runsBtn = el('button', { type: 'button', onclick: () => {
        const hidden = runsHost.style.display === 'none';
        runsHost.style.display = hidden ? '' : 'none';
        runsBtn.textContent = hidden ? 'Runs \u25b4' : 'Runs \u25be';
        if (hidden && state.runsRoot && !state.runsRoot.isConnected) runsHost.appendChild(state.runsRoot);
    } }, 'Runs \u25be');

    const root = el('div', { id: ROOT_ID },
        el('div', { class: 'tp-head' }, 'Telemetry'),
        chartHost,
        legend,
        el('div', { class: 'tp-actions' }, clearBtn, runsBtn),
        runsHost);

    if (state.failed) showNotice();
    if (!state.plot && rawWidth() > 0) ensureChart().then(() => renderLive());

    return root;
}

function fmtTime(iso) {
    if (!iso) return '\u2014';
    try { return new Date(iso).toLocaleTimeString(); } catch (e) { return '\u2014'; }
}

function readRuns() {
    try {
        if (typeof localStorage === 'undefined') return [];
        const raw = localStorage.getItem(RUNS_KEY);
        if (!raw) return [];
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? arr.slice(0, RUNS_MAX) : [];
    } catch (e) {
        return [];
    }
}

function writeRuns(runs) {
    try {
        if (typeof localStorage === 'undefined') return;
        localStorage.setItem(RUNS_KEY, JSON.stringify(runs));
    } catch (e) {}
}

function renderRuns() {
    const root = state.runsRoot;
    if (!root) return;
    root.textContent = '';
    state.runsRows = [];
    const runs = readRuns();
    if (!runs.length) {
        root.appendChild(el('div', { class: 'tp-empty' }, 'no saved runs'));
        return;
    }
    const cmpBtn = el('button', { type: 'button', onclick: () => {
        const snaps = state.runsRows.filter((r) => r.check.checked).map((r) => r.run.snap);
        if (snaps.length) telemetryCompare(snaps);
    } }, 'compare \u25b7');
    root.appendChild(el('div', { class: 'tp-runs-tools' },
        el('span', { class: 'tp-time' }, runs.length + ' run(s)'),
        cmpBtn));
    for (const run of runs) {
        const check = el('input', { type: 'checkbox', class: 'tp-cmp', title: 'compare' });
        check.onchange = () => {
            if (state.runsRows.filter((r) => r.check.checked).length > 2) check.checked = false;
        };
        const row = { run, check };
        state.runsRows.push(row);
        const loadBtn = el('button', { type: 'button', onclick: () => {
            if (state.runsOnLoad) {
                try { state.runsOnLoad(run); } catch (e) { console.warn('telemetry: onLoad failed:', e); }
            }
        } }, 'load');
        const plotBtn = el('button', { type: 'button', onclick: () => telemetryLoad(run.snap) }, 'plot');
        const delBtn = el('button', { type: 'button', onclick: () => {
            writeRuns(readRuns().filter((r) => r.id !== run.id));
            renderRuns();
        } }, '\u00d7');
        root.appendChild(el('div', { class: 'tp-run' },
            check,
            el('span', { class: 'tp-name', title: run.id }, run.name || 'run'),
            el('span', { class: 'tp-time' }, fmtTime(run.savedAt)),
            loadBtn, plotBtn, delBtn));
    }
}

export function mountRuns({ onLoad } = {}) {
    state.runsOnLoad = typeof onLoad === 'function' ? onLoad : null;
    const root = el('div', { class: 'tp-runs-root' });
    state.runsRoot = root;
    if (state.runsHost) state.runsHost.appendChild(root);
    renderRuns();
    return root;
}

export function saveRun(name, spec, snap) {
    const id = (typeof crypto !== 'undefined' && crypto.randomUUID)
        ? crypto.randomUUID()
        : String(Date.now()) + String(Math.random());
    const run = { id, name: String(name == null ? '' : name), savedAt: new Date().toISOString(), spec, snap };
    const runs = readRuns();
    runs.unshift(run);
    writeRuns(runs.slice(0, RUNS_MAX));
    if (state.runsRoot) renderRuns();
    return run;
}

export function runsList() {
    return readRuns().map((r) => ({ ...r }));
}
