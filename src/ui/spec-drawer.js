// Device-spec drawer: view/edit/validate the shared DeviceSpec, apply it to the live
// app, and manage presets. Import-safe (no document/localStorage access at import);
// everything is built at mount time with dom-util's el/css.

import { defaults, validate, PRESETS } from '../core/spec.js';
import { loadDevice, saveDevice } from '../core/device.js';
import { el, css } from './dom-util.js';
import { deviceHash } from './shell.js';

const PRESET_KEY = 'eagle-ray.presets.v1';
const MAX_ERRORS = 8;
const MAX_DIFF = 30;

const CSS = `
.ui-spec-drawer { background:#10101e; border:1px solid #2b2b4a; border-radius:8px;
  padding:12px; color:#d8d8e8; font:12px/1.45 ui-sans-serif, system-ui, sans-serif;
  display:flex; flex-direction:column; gap:8px; box-sizing:border-box; }
.ui-spec-drawer * { box-sizing:border-box; }
.sd-heading { margin:0; color:#c0f0d0; font-size:14px; letter-spacing:.04em; }
.sd-row { display:flex; gap:6px; align-items:center; flex-wrap:wrap; }
.sd-select { background:#0b0b16; color:#d8d8e8; border:1px solid #2b2b4a; border-radius:4px;
  padding:3px 6px; font-size:12px; max-width:190px; }
.sd-btn { background:#1a1a30; color:#c0f0d0; border:1px solid #33335c; border-radius:4px;
  padding:4px 10px; font-size:12px; cursor:pointer; }
.sd-btn:hover { background:#23234a; border-color:#4a4a7a; }
.sd-primary { background:#14301f; border-color:#2f6b45; color:#a0e8bc; }
.sd-textarea { width:100%; height:240px; resize:vertical; background:#0b0b16; color:#c8f0d8;
  border:1px solid #2b2b4a; border-radius:4px; padding:8px;
  font-family:ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size:12px; line-height:1.4; tab-size:2; white-space:pre; }
.sd-textarea:focus { outline:none; border-color:#c0f0d0; }
.sd-line { min-height:18px; font-family:ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size:11.5px; word-break:break-word; }
.sd-ok { color:#7fe0a8; }
.sd-err { color:#ff8a8a; }
.sd-err-item { color:#ff8a8a; }
.sd-actions { display:flex; gap:6px; flex-wrap:wrap; }
.sd-flash { min-height:16px; font-size:12px; }
.sd-diff { font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:11.5px;
  color:#a8b8d8; max-height:240px; overflow:auto; }
.sd-diff-title { color:#c0f0d0; margin-bottom:2px; }
.ui-spec-drawer.shake { animation:sd-shake .3s ease; }
@keyframes sd-shake {
  0%,100% { transform:translateX(0); }
  25% { transform:translateX(-6px); }
  75% { transform:translateX(6px); }
}
`;

function loadUserPresets() {
    try {
        const raw = localStorage.getItem(PRESET_KEY);
        if (!raw) return {};
        const o = JSON.parse(raw);
        return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
    } catch (e) { return {}; }
}

function saveUserPresets(obj) {
    try { localStorage.setItem(PRESET_KEY, JSON.stringify(obj)); } catch (e) {}
}

function showVal(v) {
    if (v === undefined) return '\u2014';
    return typeof v === 'string' ? `'${v}'` : JSON.stringify(v);
}

function countParams(spec) {
    let n = 0;
    for (const [k, v] of Object.entries(spec)) {
        if (k !== 'specVersion' && v && typeof v === 'object') n += Object.keys(v).length;
    }
    return n;
}

/** Collects changed dot paths between two specs; `a → b` means a's value became b's. */
function diffSpecs(a, b) {
    const out = [];
    const groups = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
    for (const g of groups) {
        if (g === 'specVersion') continue;
        const A = a && typeof a === 'object' && a[g] && typeof a[g] === 'object' ? a[g] : {};
        const B = b && typeof b === 'object' && b[g] && typeof b[g] === 'object' ? b[g] : {};
        const keys = new Set([...Object.keys(A), ...Object.keys(B)]);
        for (const k of keys) {
            if (!Object.is(A[k], B[k])) out.push(`${g}.${k}: ${showVal(A[k])} \u2192 ${showVal(B[k])}`);
        }
    }
    return out;
}

/**
 * Builds the drawer panel and returns its root node. The host mounts it and passes
 * applySpec(spec), called after a successful Apply (saveDevice runs first, here).
 * @param {{applySpec: (spec: object) => void}} opts
 * @returns {HTMLElement} panel root
 */
export function mountSpecDrawer({ applySpec }) {
    css('ui-spec-drawer', CSS);

    const presetSel = el('select', { id: 'spec-preset', class: 'sd-select' });
    const loadBtn = el('button', { type: 'button', class: 'sd-btn' }, 'Load');
    const saveBtn = el('button', { type: 'button', class: 'sd-btn' }, 'Save as preset');
    const delBtn = el('button', { type: 'button', class: 'sd-btn' }, 'Delete preset');

    const ta = el('textarea', {
        id: 'spec-json', class: 'sd-textarea', spellcheck: false,
        autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', wrap: 'off',
    });
    ta.spellcheck = false;
    ta.value = JSON.stringify(loadDevice(), null, 2);

    const vLine = el('div', { id: 'spec-validation', class: 'sd-line' });
    const applyBtn = el('button', { type: 'button', class: 'sd-btn sd-primary' }, 'Apply to device');
    const copyBtn = el('button', { type: 'button', class: 'sd-btn' }, 'Copy');
    const pasteBtn = el('button', { type: 'button', class: 'sd-btn' }, 'Paste');
    const resetBtn = el('button', { type: 'button', class: 'sd-btn' }, 'Reset to stock');
    const diffBtn = el('button', { type: 'button', class: 'sd-btn' }, 'Diff vs device');
    const flashEl = el('div', { class: 'sd-flash' });
    const diffOut = el('div', { class: 'sd-diff' });

    const root = el('div', { class: 'ui-spec-drawer' },
        el('h3', { class: 'sd-heading' }, 'Device spec'),
        el('div', { class: 'sd-row' }, presetSel, loadBtn, saveBtn, delBtn),
        ta,
        vLine,
        el('div', { class: 'sd-actions' }, applyBtn, copyBtn, pasteBtn, resetBtn, diffBtn),
        flashEl,
        diffOut,
    );

    let vTimer = 0, flashTimer = 0;

    function flash(text, kind) {
        flashEl.className = 'sd-flash' + (kind === 'ok' ? ' sd-ok' : kind === 'err' ? ' sd-err' : '');
        flashEl.textContent = text;
        clearTimeout(flashTimer);
        if (kind === 'ok') flashTimer = setTimeout(() => { flashEl.textContent = ''; }, 4000);
    }

    function shake() {
        root.classList.remove('shake');
        void root.offsetWidth;
        root.classList.add('shake');
    }

    function renderValidation() {
        let spec;
        try { spec = JSON.parse(ta.value); } catch (e) {
            vLine.className = 'sd-line sd-err';
            vLine.replaceChildren(el('div', {}, `Parse error: ${e.message}`));
            return null;
        }
        const { ok, errors } = validate(spec);
        if (ok) {
            vLine.className = 'sd-line sd-ok';
            vLine.replaceChildren(el('div', {}, `spec OK (${countParams(spec)} params)`));
        } else {
            vLine.className = 'sd-line sd-err';
            const kids = [el('div', {}, 'spec invalid')];
            for (const e of errors.slice(0, MAX_ERRORS))
                kids.push(el('div', { class: 'sd-err-item' }, `${e.path}: ${e.message}`));
            const more = errors.length - MAX_ERRORS;
            if (more > 0) kids.push(el('div', { class: 'sd-err-item' }, `+${more} more`));
            vLine.replaceChildren(...kids);
        }
        return spec;
    }

    function scheduleValidation() {
        clearTimeout(vTimer);
        vTimer = setTimeout(renderValidation, 300);
    }

    function rebuildPresets() {
        const opts = [el('option', { value: '' }, '\u2014 presets \u2014'),
            el('option', { value: 'stock' }, 'stock'),
            el('option', { value: 'soarer' }, 'soarer')];
        for (const name of Object.keys(loadUserPresets()).sort())
            opts.push(el('option', { value: name }, name));
        presetSel.replaceChildren(...opts);
    }

    ta.addEventListener('input', () => {
        diffOut.replaceChildren();
        scheduleValidation();
    });

    presetSel.addEventListener('change', () => {
        delBtn.disabled = !presetSel.value || presetSel.value === 'stock' || presetSel.value === 'soarer';
    });

    loadBtn.addEventListener('click', () => {
        const v = presetSel.value;
        if (!v) return flash('No preset selected', 'err');
        let spec = null;
        if (v === 'stock' || v === 'soarer') spec = PRESETS[v];
        else spec = loadUserPresets()[v];
        if (!spec) return flash(`Preset '${v}' not found`, 'err');
        ta.value = JSON.stringify(spec, null, 2);
        diffOut.replaceChildren();
        renderValidation();
        flash(`Loaded preset '${v}' \u2014 not applied`, 'ok');
    });

    saveBtn.addEventListener('click', () => {
        const name = (prompt('Preset name:') || '').trim();
        if (!name) return;
        if (name === 'stock' || name === 'soarer') return flash(`'${name}' is a built-in preset name`, 'err');
        const user = loadUserPresets();
        user[name] = loadDevice();
        saveUserPresets(user);
        rebuildPresets();
        presetSel.value = name;
        delBtn.disabled = false;
        flash(`Saved current device as '${name}'`, 'ok');
    });

    delBtn.addEventListener('click', () => {
        const v = presetSel.value;
        if (!v || v === 'stock' || v === 'soarer') return flash('Select a user preset to delete', 'err');
        const user = loadUserPresets();
        if (!(v in user)) return flash(`Preset '${v}' not found`, 'err');
        delete user[v];
        saveUserPresets(user);
        rebuildPresets();
        delBtn.disabled = true;
        flash(`Deleted preset '${v}'`, 'ok');
    });

    applyBtn.addEventListener('click', () => {
        const spec = renderValidation();
        if (!spec) return;
        const { ok } = validate(spec);
        if (!ok) { shake(); return; }
        saveDevice(spec);
        try { if (typeof applySpec === 'function') applySpec(spec); } catch (e) {}
        let suffix = '';
        try {
            const h = deviceHash(spec);
            if (typeof h === 'string' && h) suffix = ` \u00b7 ${h}`;
        } catch (e) {}
        flash(`Applied to device${suffix}`, 'ok');
    });

    copyBtn.addEventListener('click', () => {
        const text = ta.value;
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text)
                .then(() => flash('Copied', 'ok'),
                    () => legacyCopy(text));
        } else legacyCopy(text);
    });

    function legacyCopy(text) {
        let ok = false;
        try {
            ta.focus();
            ta.select();
            ok = document.execCommand('copy');
        } catch (e) { ok = false; }
        flash(ok ? 'Copied' : 'Copy failed', ok ? 'ok' : 'err');
    }

    pasteBtn.addEventListener('click', () => {
        if (navigator.clipboard && navigator.clipboard.readText) {
            navigator.clipboard.readText()
                .then(text => { ta.value = text; diffOut.replaceChildren(); renderValidation(); flash('Pasted', 'ok'); },
                    () => promptPaste());
        } else promptPaste();
    });

    function promptPaste() {
        const text = prompt('Paste JSON:');
        if (text != null) {
            ta.value = text;
            diffOut.replaceChildren();
            renderValidation();
        }
    }

    resetBtn.addEventListener('click', () => {
        ta.value = JSON.stringify(defaults(), null, 2);
        diffOut.replaceChildren();
        renderValidation();
        flash('Reset to stock defaults \u2014 not applied', 'ok');
    });

    diffBtn.addEventListener('click', () => {
        let spec;
        try { spec = JSON.parse(ta.value); } catch (e) {
            diffOut.replaceChildren(el('div', { class: 'sd-err-item' }, `Parse error: ${e.message}`));
            return;
        }
        const lines = diffSpecs(spec, loadDevice());
        if (lines.length === 0) {
            diffOut.replaceChildren(el('div', { class: 'sd-ok' }, '(identical)'));
            return;
        }
        const kids = [el('div', { class: 'sd-diff-title' }, `textarea \u2192 device (${lines.length} changed)`)];
        for (const line of lines.slice(0, MAX_DIFF)) kids.push(el('div', { class: 'sd-diff-item' }, line));
        const more = lines.length - MAX_DIFF;
        if (more > 0) kids.push(el('div', { class: 'sd-diff-item' }, `+${more} more`));
        diffOut.replaceChildren(...kids);
    });

    rebuildPresets();
    delBtn.disabled = true;
    renderValidation();
    return root;
}
