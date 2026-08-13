import { SEVERITY, summarize } from '../core/diagnostics.js';
import { el, css, fmt } from './dom-util.js';

const SEV_ORDER = ['block', 'warn', 'info'];

const DIAGS_CSS = `
.diags{background:#10101e;color:#c6cbe0;display:flex;flex-direction:column;width:100%;
  font:12px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;min-height:0}
.diags-head{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:8px 10px;border-bottom:1px solid #ffffff14}
.diags-count{background:none;border:0;color:#cdd2e6;font:inherit;font-weight:600;cursor:pointer;
  padding:2px 5px;border-radius:4px}
.diags-count:hover{background:#ffffff12}
.diags-chips{display:flex;gap:6px;margin-left:auto;flex-wrap:wrap}
.diags-chip{background:#ffffff0d;color:#aeb4ca;border:1px solid #ffffff1f;border-radius:10px;
  padding:1px 9px;font:inherit;cursor:pointer}
.diags-chip:hover{background:#ffffff1a;color:#dfe3f2}
.diags-chip.block.active{background:#ff5a5a26;color:#ff5a5a;border-color:#ff5a5a}
.diags-chip.warn.active{background:#ffb84d26;color:#ffb84d;border-color:#ffb84d}
.diags-chip.info.active{background:#4db8ff26;color:#4db8ff;border-color:#4db8ff}
.diags-list{max-height:55vh;overflow-y:auto;padding:4px 6px;display:flex;flex-direction:column;gap:2px}
.diags-row{display:flex;align-items:flex-start;gap:7px;background:none;border:0;
  border-bottom:1px solid #ffffff0d;color:inherit;font:inherit;text-align:left;cursor:pointer;
  padding:6px 4px;border-radius:4px;width:100%}
.diags-row:hover{background:#ffffff0f}
.diags-dot{flex:0 0 auto;width:8px;height:8px;border-radius:50%;margin-top:5px}
.sev-block .diags-dot{background:#ff5a5a}
.sev-warn .diags-dot{background:#ffb84d}
.sev-info .diags-dot{background:#4db8ff}
.diags-code{flex:0 0 auto;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  color:#e6e9f4;font-weight:600}
.diags-hint{flex:1 1 auto;color:#9aa1b9;font-size:11px;overflow-wrap:anywhere}
.diags-path{flex:0 0 auto;background:#ffffff12;border:1px solid #ffffff1f;color:#8f97b4;
  font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10px;
  border-radius:4px;padding:0 5px;margin-top:1px;max-width:38%;overflow:hidden;
  text-overflow:ellipsis;white-space:nowrap}
.diags-empty{color:#7f87a3;padding:14px 10px;text-align:center}
.diags-foot{display:flex;justify-content:flex-end;padding:7px 10px;border-top:1px solid #ffffff14}
.diags-copy{background:#ffffff0d;border:1px solid #ffffff1f;color:#aeb4ca;border-radius:6px;
  padding:3px 12px;font:inherit;cursor:pointer}
.diags-copy:hover{background:#ffffff1a;color:#e6e9f4}
`;

const instances = [];
let lastList = [];

function rank(d){
    const s = SEVERITY[d.severity];
    return typeof s === 'number' ? s : -1;
}

function sorted(list){
    return [...list].sort((a, b) => rank(b) - rank(a));
}

function render(inst){
    const list = inst.list;
    const n = list.length;
    const counts = { block: 0, warn: 0, info: 0 };
    for (const d of list) if (counts[d.severity] !== undefined) counts[d.severity]++;

    inst.countEl.textContent = `${n} diagnostic${n === 1 ? '' : 's'}`;
    inst.countEl.title = n ? summarize(list) : 'no diagnostics';
    inst.countEl.classList.toggle('all-clear', n === 0);

    for (const sev of SEV_ORDER){
        const chip = inst.chips[sev];
        chip.textContent = `${sev} ${fmt(counts[sev], 0)}`;
        chip.classList.toggle('active', inst.filter === sev);
    }

    inst.listEl.innerHTML = '';
    if (n === 0){
        const empty = el('div', { class: 'diags-empty' });
        empty.textContent = 'all clear \u2014 no diagnostics';
        inst.listEl.appendChild(empty);
        return;
    }
    const visible = inst.filter === 'all'
        ? sorted(list)
        : sorted(list.filter((d) => d.severity === inst.filter));
    for (const d of visible) inst.listEl.appendChild(rowEl(inst, d));
}

function rowEl(inst, d){
    const code = el('span', { class: 'diags-code' });
    code.textContent = d.code || '';
    const hint = el('span', { class: 'diags-hint' });
    hint.textContent = d.hint || '';
    const row = el('button', { class: `diags-row sev-${d.severity}` },
        el('span', { class: 'diags-dot' }), code, hint);
    row.title = d.code || '';
    row.addEventListener('click', () => { if (typeof inst.onJump === 'function') inst.onJump(d); });
    if (d.path){
        const path = el('span', { class: 'diags-path' });
        path.textContent = d.path;
        row.appendChild(path);
    }
    return row;
}

function toggleFilter(inst, sev){
    inst.filter = inst.filter === sev ? 'all' : sev;
    render(inst);
}

function fallbackCopy(text){
    try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, text.length);
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
    } catch {
        return false;
    }
}

function copyText(text){
    const clip = typeof navigator !== 'undefined' && navigator.clipboard;
    if (clip && typeof clip.writeText === 'function'){
        return clip.writeText(text).then(() => true, () => fallbackCopy(text));
    }
    return Promise.resolve(fallbackCopy(text));
}

export function mountDiags({ getDiags, onJump } = {}){
    css('ui-diags', DIAGS_CSS);

    const listEl = el('div', { class: 'diags-list' });

    let inst;
    const countEl = el('button', { class: 'diags-count' });
    countEl.addEventListener('click', () => { inst.filter = 'all'; render(inst); });

    const chips = {};
    const chipEls = SEV_ORDER.map((sev) => {
        const chip = el('button', { class: `diags-chip ${sev}` });
        chip.addEventListener('click', () => toggleFilter(inst, sev));
        chips[sev] = chip;
        return chip;
    });

    const copyBtn = el('button', { class: 'diags-copy' });
    copyBtn.textContent = 'Copy JSON';
    copyBtn.addEventListener('click', () => {
        copyText(JSON.stringify(inst.list, null, 2)).then((ok) => {
            const old = copyBtn.textContent;
            copyBtn.textContent = ok ? 'Copied' : 'Copy failed';
            setTimeout(() => { copyBtn.textContent = old; }, 1200);
        });
    });

    const root = el('div', { class: 'diags' },
        el('div', { class: 'diags-head' },
            countEl,
            el('div', { class: 'diags-chips' }, ...chipEls)),
        listEl,
        el('div', { class: 'diags-foot' }, copyBtn));

    const fresh = typeof getDiags === 'function' ? getDiags() : undefined;
    inst = {
        getDiags,
        onJump,
        filter: 'all',
        list: Array.isArray(fresh) ? fresh : lastList,
        countEl,
        chips,
        listEl,
        copyBtn,
    };
    instances.push(inst);
    render(inst);
    return root;
}

export function setDiags(list){
    if (list !== undefined) lastList = list;
    for (const inst of instances){
        if (list !== undefined){
            inst.list = list;
        } else if (typeof inst.getDiags === 'function'){
            const fresh = inst.getDiags();
            if (Array.isArray(fresh)) inst.list = fresh;
        }
        render(inst);
    }
}
