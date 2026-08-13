// Shared DOM / app-liveness helpers. Kept free of module cycles: these are the
// primitives the UI, validator and render loop all need.

export let pendingT = 0;

export function rebuild() {
    pendingT = performance.now() + 60;
}

// Returns and resets the pending-rebuild timestamp. Kept as a function so the render
// loop can consume it without reassigning an imported `let` binding.
export function drainPending() {
    const t = pendingT;
    pendingT = 0;
    return t;
}

export function setStatus(t) {
    const el = document.getElementById('status');
    if (el) el.textContent = t;
}

// The toolbar is absolutely positioned and its height changes as the warning text
// wraps, so the readout's ceiling has to be MEASURED, not assumed. z-index can never
// fix a geometric overlap — this removes the overlap itself.
export function fitReadout() {
    const ro = document.getElementById('readout'), tb = document.getElementById('toolbar'), mn = document.getElementById('main');
    if (!ro || !tb || !mn) return;
    // The toolbar's height depends on how far the warning text wraps, so this has to
    // run AFTER that text is written AND after layout settles — measuring the previous
    // frame left the panel ~84 px too tall and buried the last hints behind the bar.
    // Measure the ACTUAL gap between the readout's own top and the toolbar's top. Deriving it
    // from main's height and the toolbar's height silently ignores the readout's 10 px top
    // offset, which left a sliver of the last row under the opaque bar.
    const gap = tb.getBoundingClientRect().top - ro.getBoundingClientRect().top - 12;
    ro.style.maxHeight = Math.max(120, gap) + 'px';
}
