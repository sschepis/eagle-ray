// Tiny DOM helpers shared by every UI module. Browser-only: nothing here touches
// `document` until a function is called, so importing this module in node is safe.
// No bundler features, no CSS imports — pure ESM that runs under Vite or raw static hosting.

/**
 * Create an element in one expression.
 * @param {string} tag
 * @param {object} [attrs] properties — {class:'x', id:'y', style:'…', html:'…', type, value, onclick, title, href, target, ...}
 * @param {...(string|Node)} children strings become text nodes, Nodes are appended
 * @returns {HTMLElement} the element
 */
export function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
        if (v === undefined || v === null) continue;
        if (k === 'class') node.className = v;
        else if (k === 'html') node.innerHTML = v;
        else if (k === 'style') {
            if (typeof v === 'string') node.style.cssText = v;
            else Object.assign(node.style, v);
        } else if (k in node) node[k] = v;
        else node.setAttribute(k, v);
    }
    for (const c of children) {
        if (c === undefined || c === null || c === false || c === true) continue;
        if (c instanceof Node) node.appendChild(c);
        else node.appendChild(document.createTextNode(String(c)));
    }
    return node;
}

/**
 * Inject `<style data-ui="{id}">` into head exactly once per id.
 * @returns {HTMLStyleElement} the existing or newly-created style tag
 */
export function css(id, text) {
    const existing = document.head.querySelector('style[data-ui="' + id + '"]');
    if (existing) return existing;
    const tag = el('style', { 'data-ui': id });
    tag.textContent = text;
    document.head.appendChild(tag);
    return tag;
}

/**
 * Append node to document.querySelector(selector); throw if the selector matches nothing.
 * @returns {Node} the node, for chaining
 */
export function mount(selector, node) {
    const host = document.querySelector(selector);
    if (!host) throw new Error('mount: no element matches "' + selector + '"');
    host.appendChild(node);
    return node;
}

/**
 * addEventListener on the first match; silent no-op when the selector matches nothing.
 * @returns {Element|null} the element, or null when absent
 */
export function on(selector, event, fn) {
    const target = document.querySelector(selector);
    if (target) target.addEventListener(event, fn);
    return target;
}

/**
 * Compact number formatting: v ≥ 1000 → '1.00k' style; otherwise toFixed(d) with
 * trailing zeros trimmed ('3.00' → '3', '3.50' → '3.5').
 */
export function fmt(v, d = 2) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return String(v);
    if (Math.abs(v) >= 1000) return (v / 1000).toFixed(2) + 'k';
    return v.toFixed(d).replace(/\.?0+$/, '');
}
