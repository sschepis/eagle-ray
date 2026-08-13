// Shared header bar both apps mount: badge, page title, device hash, action
// buttons, the app-switcher link, and a single-at-a-time overlay panel system.
// All DOM work happens inside functions — importing this module in node is safe.
// Top-level imports are local src/ modules only; styles are injected as a JS string.
import { el, css, mount } from './dom-util.js';
import { loadDevice } from '../core/device.js';

const BAR_ID = 'ui-shell';

// Fixed top bar, 40px, semi-transparent, blurred, z-index 4000 — above everything
// the apps put up (their sidebars/readouts live around z 5–20). The bar itself is
// pointer-transparent so it only overlays the top of the viewport; only its
// interactive children take pointer events. Body padding is NOT touched.
const SHELL_CSS = `
#ui-shell{position:fixed;top:0;left:0;right:0;height:40px;display:flex;align-items:center;gap:12px;
padding:0 12px;background:#10101ecc;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
border-bottom:1px solid #ffffff14;z-index:4000;pointer-events:none;
font:12px/1 ui-monospace,SFMono-Regular,Menlo,monospace;color:#e8e8f0;}
#ui-shell .ui-badge{font-weight:700;letter-spacing:.12em;font-size:11px;color:#59c7ff;}
#ui-shell .ui-title{color:#8a8aa0;font-size:11px;}
#ui-shell .ui-info{color:#6b6b85;font-size:10.5px;flex:1;min-width:0;overflow:hidden;
text-overflow:ellipsis;white-space:nowrap;}
#ui-shell .ui-actions{display:flex;gap:6px;align-items:center;margin-left:auto;flex:0 0 auto;}
#ui-shell button,#ui-shell a.ui-btn{pointer-events:auto;background:#1e1e2e;color:#e8e8f0;
border:1px solid #2a2a3d;border-radius:3px;padding:4px 10px;font:inherit;font-size:11px;
cursor:pointer;text-decoration:none;line-height:1.4;}
#ui-shell button:hover,#ui-shell a.ui-btn:hover{border-color:#59c7ff;}
#ui-shell button.ui-on{background:#59c7ff;color:#08131c;border-color:#59c7ff;font-weight:600;}
#ui-shell .ui-panel{position:fixed;top:48px;right:0;width:380px;max-height:calc(100vh - 60px);
overflow:auto;background:#14142acc;border-left:1px solid #ffffff22;z-index:3900;padding:12px;
color:#e8e8f0;font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;pointer-events:auto;}
`;

/**
 * 6-hex-char FNV-1a (24-bit slice of the 32-bit hash) of JSON.stringify(spec).
 * Deterministic across pages: the same saved device always hashes the same.
 */
export function deviceHash(spec) {
    const s = JSON.stringify(spec);
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++)
        h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
    return (h & 0xffffff).toString(16).padStart(6, '0');
}

/**
 * Mount the shared header bar.
 * @param {{app: 'motor'|'airframe', switchUrl: string, title: string}} opts
 *   app        drives the badge: 'motor' → KENODYNE, 'airframe' → MANTA
 *   switchUrl  RELATIVE url of the other app (e.g. './kenodyne.html' / './index.html')
 *   title      page subtitle shown next to the badge
 * @returns {object} { panel, button, link, setInfo }
 */
export function mountShell({ app = 'airframe', switchUrl = '', title = '' } = {}) {
    css('ui-shell', SHELL_CSS);
    const badgeText = app === 'motor' ? 'KENODYNE' : 'MANTA';
    const otherApp = app === 'motor' ? 'airframe' : 'motor';
    const info = el('span', { class: 'ui-info' });
    const actions = el('span', { class: 'ui-actions' });
    mount('body', el('div', { id: BAR_ID },
        el('span', { class: 'ui-badge' }, badgeText),
        el('span', { class: 'ui-title' }, title),
        info,
        actions));

    const spec = loadDevice();
    const baseInfo = '#' + deviceHash(spec) + ' \u00b7 spec v' + spec.specVersion;
    let extraInfo = '';
    const renderInfo = () => {
        info.textContent = extraInfo ? baseInfo + ' \u00b7 ' + extraInfo : baseInfo;
    };
    renderInfo();

    const panels = [];
    const closePanel = (rec) => {
        rec.open = false;
        rec.host.style.display = 'none';
        rec.btn.classList.remove('ui-on');
    };

    const api = {
        /**
         * Register a toggle button whose overlay panel shows makeNode()'s node.
         * The node is built ONCE and returned every call; only one panel is open
         * at a time — opening one closes the others.
         * @returns {Node} the cached panel node
         */
        panel(label, makeNode) {
            const btn = el('button', { type: 'button' }, label);
            const host = el('div', { class: 'ui-panel' });
            host.style.display = 'none';
            const node = makeNode();
            host.appendChild(node);
            mount('body', host);
            const rec = { btn, host, open: false };
            btn.onclick = () => {
                for (const p of panels)
                    if (p !== rec && p.open) closePanel(p);
                rec.open = !rec.open;
                rec.host.style.display = rec.open ? 'block' : 'none';
                rec.btn.classList.toggle('ui-on', rec.open);
            };
            panels.push(rec);
            actions.appendChild(btn);
            return node;
        },

        /** Add a plain action button. */
        button(label, onClick) {
            const b = el('button', { type: 'button' }, label);
            b.onclick = onClick;
            actions.appendChild(b);
            return b;
        },

        /** Add an <a> styled as a button — used for the app switcher. */
        link(label, url) {
            const a = el('a', { class: 'ui-btn', href: url }, label);
            actions.appendChild(a);
            return a;
        },

        /** Append text to the info span (after the device hash · spec version). */
        setInfo(text) {
            extraInfo = text == null ? '' : String(text);
            renderInfo();
        },
    };

    if (switchUrl) api.link('Switch to ' + otherApp, switchUrl);
    return api;
}
