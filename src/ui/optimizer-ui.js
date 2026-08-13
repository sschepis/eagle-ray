// Optimizer UI: sensitivity tornado (±15% one-at-a-time deltas), live search sparkline,
// and an applied-candidate diff table. Browser-only DOM built inside mountOptimizerUI —
// importing this module in node is safe. Top-level imports are local src/ modules only,
// so it runs under Vite AND raw static hosting (no chart libs, plain DOM/canvas).

import { el, css, fmt } from './dom-util.js';

const ROOT_ID = 'ui-opt';
const STAGGER_MS = 20;
const LABEL_CH = 18;
const MAX_DIFF_ROWS = 30;
const SPARK_H = 40;
const FRAC = 0.15;

const OPT_CSS = `
#ui-opt{background:#10101e;color:#c8cfe0;border:1px solid #242438;border-radius:4px;
  padding:8px 10px;display:flex;flex-direction:column;gap:8px;
  font:11px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
#ui-opt .ui-sec{display:flex;flex-direction:column;gap:4px}
#ui-opt .ui-sec-head{display:flex;align-items:center;gap:6px}
#ui-opt .ui-sec-title{font-weight:700;color:#59c7ff;letter-spacing:.04em;flex:1}
#ui-opt .ui-btn{background:#1e1e2e;color:#a0a0b8;border:1px solid #2a2a3d;border-radius:3px;
  padding:1px 8px;font:inherit;font-size:10.5px;cursor:pointer}
#ui-opt .ui-btn:hover{border-color:#57e389;color:#e8e8f0}
#ui-opt .ui-btn:disabled{opacity:.45;cursor:default}
#ui-opt .ui-progress{color:#8a8aa0;font-size:10.5px;min-height:14px}
#ui-opt .ui-best{color:#8a8aa0;font-size:10.5px;white-space:nowrap}
#ui-opt .ui-rows{display:flex;flex-direction:column;gap:2px}
#ui-opt .ui-trow{display:grid;grid-template-columns:176px 1fr 118px;gap:6px;align-items:center}
#ui-opt .ui-tlabel{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#b8b8cc}
#ui-opt .ui-tlabel .ui-tag{color:#565f78}
#ui-opt .ui-track{position:relative;height:10px;background:#17172a;border-radius:2px}
#ui-opt .ui-mid{position:absolute;left:50%;top:-1px;bottom:-1px;width:1px;background:#30304a}
#ui-opt .ui-bar{position:absolute;top:0;bottom:0;border-radius:1px}
#ui-opt .ui-bar.pos{background:#57e389;left:50%}
#ui-opt .ui-bar.neg{background:#ff5a5a;right:50%}
#ui-opt .ui-tval{color:#e8e8f0;white-space:nowrap;text-align:left}
#ui-opt .ui-block{color:#ff5a5a;border:1px solid #ff5a5a;border-radius:2px;padding:0 3px;
  font-size:9px;margin-left:4px}
#ui-opt .ui-terr{color:#6b6b85;font-size:10.5px}
#ui-opt .ui-spark{width:100%;height:40px;background:#17172a;border-radius:2px;display:block}
#ui-opt .ui-empty{color:#6b6b85}
#ui-opt .ui-diff table{width:100%;border-collapse:collapse;table-layout:fixed;
  font-size:10.5px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
#ui-opt .ui-diff td{padding:1px 4px;border-bottom:1px solid #ffffff0d;color:#b8b8cc;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ui-opt .ui-dpath{color:#9fe8ff}
#ui-opt .ui-dmore{color:#6b6b85;border-bottom:none}
`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errMsg = (e) => (e && e.message) ? e.message : String(e);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const trunc = (s, n = LABEL_CH) => String(s).length > n ? String(s).slice(0, n - 1) + '\u2026' : String(s);
const num = (v) => (typeof v === 'number' && Number.isFinite(v)) ? v : NaN;
const valFmt = (v) => {
    if (typeof v === 'number') return Number.isFinite(v) ? fmt(v, 3) : String(v);
    if (typeof v === 'string') return v;
    if (v === null) return 'null';
    if (v === undefined) return 'undefined';
    try { return JSON.stringify(v); } catch (e) { return String(v); }
};

/**
 * Build the optimizer panel root (the host mounts it).
 * @param {{vars?: Array<{path: string, min: number, max: number}>,
 *          evalCandidate?: (patch: object) => ({score: number, block: boolean})|Promise<{score: number, block: boolean}>,
 *          noteApplied?: (before: object, after: object) => void,
 *          noteIteration?: (score: number, blocked: boolean) => void}} [opts]
 *   vars: search variables of the host optimizer. evalCandidate: objective function,
 *   score HIGHER is better, block=true marks an infeasible candidate. noteApplied /
 *   noteIteration: optional host hooks invoked alongside the panel's own rendering.
 * @returns {HTMLElement} the panel root. The host drives the live sections through
 *   root.noteApplied(before, after) (flat param objects; renders the diff table) and
 *   root.noteIteration(score, blocked) (feeds the sparkline).
 */
export function mountOptimizerUI({ vars = [], evalCandidate = null, noteApplied = null, noteIteration = null } = {}) {
    css(ROOT_ID, OPT_CSS);
    const list = Array.isArray(vars) ? vars.filter((v) => v && typeof v.path === 'string') : [];

    const root = el('div', { id: ROOT_ID });

    // ── Section 1: sensitivity tornado ──
    const tornadoRows = el('div', { class: 'ui-rows' });
    const progress = el('div', { class: 'ui-progress' }, '');
    const runBtn = el('button', { type: 'button', class: 'ui-btn' }, 'Run sensitivity (\u00b115%)');
    let running = false;

    const valCell = (e, delta) => {
        const cells = [el('span', {}, Number.isFinite(delta)
            ? (delta >= 0 ? '+' : '') + fmt(delta, 3) : '\u2014')];
        if (e && e.block) cells.push(el('span', { class: 'ui-block' }, 'BLOCK'));
        return el('span', { class: 'ui-tval' }, ...cells);
    };

    const renderTornado = (results, base) => {
        tornadoRows.textContent = '';
        const baseScore = num(base && base.score);
        let maxAbs = 0;
        for (const r of results) {
            for (const e of [r.lo, r.hi]) {
                if (e && !e.block && Number.isFinite(num(e.score)) && Number.isFinite(baseScore)) {
                    maxAbs = Math.max(maxAbs, Math.abs(e.score - baseScore));
                }
            }
        }
        if (!(maxAbs > 0)) maxAbs = 1;

        const baseVal = Number.isFinite(baseScore)
            ? (baseScore >= 0 ? '+' : '') + fmt(baseScore, 3) : '\u2014';
        const baseCells = [el('span', {}, baseVal)];
        if (base && base.block) baseCells.push(el('span', { class: 'ui-block' }, 'BLOCK'));
        tornadoRows.appendChild(el('div', { class: 'ui-trow' },
            el('span', { class: 'ui-tlabel' }, 'baseline'),
            el('div', { class: 'ui-track' }, el('div', { class: 'ui-mid' })),
            el('span', { class: 'ui-tval' }, ...baseCells)));

        for (const r of results) {
            const mkRow = (tag, e, err) => {
                if (err) {
                    tornadoRows.appendChild(el('div', { class: 'ui-terr' },
                        trunc(r.path) + ' ' + tag + ': ' + err));
                    return;
                }
                const score = num(e && e.score);
                const delta = Number.isFinite(score) && Number.isFinite(baseScore)
                    ? score - baseScore : NaN;
                let bar = null;
                if (Number.isFinite(delta) && delta !== 0) {
                    const half = 50 * Math.min(1, Math.abs(delta) / maxAbs);
                    bar = el('div', {
                        class: 'ui-bar',
                        style: delta > 0
                            ? { left: '50%', width: half + '%', background: '#57e389' }
                            : { right: '50%', width: half + '%', background: '#ff5a5a' },
                    });
                }
                tornadoRows.appendChild(el('div', { class: 'ui-trow' },
                    el('span', { class: 'ui-tlabel' }, trunc(r.path), ' ',
                        el('span', { class: 'ui-tag' }, tag)),
                    el('div', { class: 'ui-track' }, el('div', { class: 'ui-mid' }), bar),
                    valCell(e, delta)));
            };
            mkRow('\u221215%', r.lo, r.errLo);
            mkRow('+15%', r.hi, r.errHi);
        }
    };

    runBtn.onclick = async () => {
        if (running) return;
        if (typeof evalCandidate !== 'function') { progress.textContent = 'no evalCandidate provided'; return; }
        if (!list.length) { progress.textContent = 'no variables'; return; }
        running = true;
        runBtn.disabled = true;
        tornadoRows.textContent = '';
        let done = 0;
        const total = 1 + list.length * 2;
        const tick = () => { progress.textContent = 'evaluating ' + done + '/' + total; };
        const results = [];
        try {
            let base;
            try {
                base = await evalCandidate({});
            } catch (e) {
                tornadoRows.appendChild(el('div', { class: 'ui-terr' }, 'baseline failed: ' + errMsg(e)));
                return;
            }
            done++; tick();
            await sleep(STAGGER_MS);

            for (const v of list) {
                const lo = num(v.min), hi = num(v.max);
                if (!Number.isFinite(lo) || !Number.isFinite(hi)) continue;
                const mn = Math.min(lo, hi), mx = Math.max(lo, hi);
                const span = mx - mn;
                const loVal = clamp(lo + FRAC * span, mn, mx);
                const hiVal = clamp(hi - FRAC * span, mn, mx);
                const res = { path: v.path, lo: null, hi: null, errLo: null, errHi: null };
                try { res.lo = await evalCandidate({ [v.path]: loVal }); }
                catch (e) { res.errLo = errMsg(e); }
                done++; tick();
                await sleep(STAGGER_MS);
                try { res.hi = await evalCandidate({ [v.path]: hiVal }); }
                catch (e) { res.errHi = errMsg(e); }
                done++; tick();
                await sleep(STAGGER_MS);
                results.push(res);
                renderTornado(results, base);
            }
            progress.textContent = 'done \u2014 ' + total + ' evaluations';
        } finally {
            running = false;
            runBtn.disabled = false;
        }
    };

    root.appendChild(el('div', { class: 'ui-sec' },
        el('div', { class: 'ui-sec-head' },
            el('span', { class: 'ui-sec-title' }, 'Sensitivity tornado'), runBtn),
        progress, tornadoRows));

    // ── Section 2: live search sparkline ──
    const spark = el('canvas', { class: 'ui-spark' });
    const bestEl = el('span', { class: 'ui-best' }, 'best \u2014');
    const clearBtn = el('button', { type: 'button', class: 'ui-btn' }, 'Clear');
    const hist = [];

    const drawSpark = () => {
        const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
        const w = spark.clientWidth || 260;
        const h = SPARK_H;
        spark.width = Math.max(1, Math.round(w * dpr));
        spark.height = Math.max(1, Math.round(h * dpr));
        const ctx = spark.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        if (!hist.length) return;

        let minY = Infinity, maxY = -Infinity;
        for (const p of hist) { if (p.s < minY) minY = p.s; if (p.s > maxY) maxY = p.s; }
        let pad = (maxY - minY) * 0.1;
        if (!(pad > 0)) pad = 1;
        minY -= pad; maxY += pad;

        const px = 6, py = 4;
        const iw = Math.max(1, w - px * 2), ih = Math.max(1, h - py * 2);
        const xAt = (i) => px + (hist.length === 1 ? iw / 2 : iw * i / (hist.length - 1));
        const yAt = (v) => py + ih * (1 - (v - minY) / (maxY - minY));

        let best = -Infinity;
        ctx.strokeStyle = '#57e389';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        let started = false;
        for (let i = 0; i < hist.length; i++) {
            const s = hist[i].s;
            if (s > best) best = s;
            if (!started) { ctx.moveTo(xAt(i), yAt(best)); started = true; }
            else ctx.lineTo(xAt(i), yAt(best));
        }
        ctx.stroke();
        if (hist.length === 1) {
            ctx.fillStyle = '#57e389';
            ctx.beginPath();
            ctx.arc(xAt(0), yAt(best), 2.5, 0, Math.PI * 2);
            ctx.fill();
        }

        ctx.fillStyle = '#ff5a5a';
        for (let i = 0; i < hist.length; i++) {
            if (!hist[i].blocked) continue;
            ctx.beginPath();
            ctx.arc(xAt(i), yAt(hist[i].s), 2.5, 0, Math.PI * 2);
            ctx.fill();
        }

        ctx.fillStyle = '#565f78';
        ctx.font = '9px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';
        ctx.textBaseline = 'top';
        ctx.fillText(fmt(maxY - pad, 1), 2, 0);
        ctx.textBaseline = 'bottom';
        ctx.fillText(fmt(minY + pad, 1), 2, h);
    };

    const feedSpark = (score, blocked) => {
        hist.push({ s: Number.isFinite(num(score)) ? score : 0, blocked: !!blocked });
        let best = -Infinity;
        for (const p of hist) if (p.s > best) best = p.s;
        bestEl.textContent = 'best ' + fmt(best, 3);
        drawSpark();
    };

    clearBtn.onclick = () => {
        hist.length = 0;
        bestEl.textContent = 'best \u2014';
        drawSpark();
    };

    root.appendChild(el('div', { class: 'ui-sec' },
        el('div', { class: 'ui-sec-head' },
            el('span', { class: 'ui-sec-title' }, 'Live search sparkline'), bestEl, clearBtn),
        spark));

    // ── Section 3: applied diff ──
    const diffEl = el('div', { class: 'ui-diff' },
        el('div', { class: 'ui-empty' }, 'no candidate applied yet'));

    const renderDiff = (before, after) => {
        diffEl.textContent = '';
        const b = before && typeof before === 'object' ? before : {};
        const a = after && typeof after === 'object' ? after : {};
        const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])]
            .filter((k) => !Object.is(b[k], a[k]))
            .sort();
        if (!keys.length) {
            diffEl.appendChild(el('div', { class: 'ui-empty' }, 'applied \u2014 no changes'));
            return;
        }
        const rows = keys.slice(0, MAX_DIFF_ROWS).map((k) => el('tr', {},
            el('td', {}, el('span', { class: 'ui-dpath' }, k + ': '),
                valFmt(b[k]) + ' \u2192 ' + valFmt(a[k]))));
        if (keys.length > MAX_DIFF_ROWS) {
            rows.push(el('tr', {}, el('td', { class: 'ui-dmore' },
                '\u2026 +' + (keys.length - MAX_DIFF_ROWS) + ' more')));
        }
        diffEl.appendChild(el('table', {}, el('tbody', {}, ...rows)));
    };

    root.appendChild(el('div', { class: 'ui-sec' },
        el('div', { class: 'ui-sec-head' }, el('span', { class: 'ui-sec-title' }, 'Applied diff')),
        diffEl));

    const onApplied = (before, after) => {
        if (typeof noteApplied === 'function') { try { noteApplied(before, after); } catch (e) {} }
        renderDiff(before, after);
    };
    const onIteration = (score, blocked) => {
        if (typeof noteIteration === 'function') { try { noteIteration(score, blocked); } catch (e) {} }
        feedSpark(score, blocked);
    };
    root.noteApplied = onApplied;
    root.noteIteration = onIteration;

    if (typeof window !== 'undefined') window.addEventListener('resize', drawSpark);

    return root;
}
