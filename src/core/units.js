export const MM = 0.001;
export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;

/** @param {number} mm @returns {number} meters */
export const toM = (mm) => mm * MM;
/** @param {number} m @returns {number} millimeters */
export const toMM = (m) => m / MM;
/** @param {number} d @returns {number} radians */
export const degToRad = (d) => d * DEG;
/** @param {number} r @returns {number} degrees */
export const radToDeg = (r) => r * RAD;

/** Format a number with trailing zeros trimmed, falling back to exponential for very small values. */
export function fmt(v, digits = 3) {
  if (!Number.isFinite(v)) return String(v);
  if (v === 0) return '0';
  const r = +v.toFixed(digits);
  return r === 0 ? v.toExponential(1) : String(r);
}

/** Format a value with a unit suffix, e.g. "12.34 mm". */
export function fmtUnit(v, unit, digits = 2) {
  return `${fmt(v, digits)} ${unit}`;
}

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
