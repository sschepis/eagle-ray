// Shared scalar helpers. Kept dependency-free so every module can import them
// without pulling in the rest of the library graph.

export const TAU = Math.PI * 2;

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// Hermite smoothstep on [0,1] — the easing both lofts use at their sharp edges.
export const smoothstep = x => {
    const b = Math.max(0, Math.min(1, x));
    return b * b * (3 - 2 * b);
};

// Linear interpolation, unclamped.
export const lerp = (lo, hi, f) => lo + (hi - lo) * f;

// Linear interpolation with the fraction clamped to [0,1].
export const mix = (lo, hi, f) => lo + (hi - lo) * Math.min(1, Math.max(0, f));
