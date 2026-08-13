export const SEVERITY = { info: 0, warn: 1, block: 2 };

/**
 * Create a frozen diagnostic object.
 * @param {string} code - machine-readable diagnostic code
 * @param {'info'|'warn'|'block'} severity - diagnostic severity
 * @param {string} path - subject path
 * @param {*} value - offending value (if any)
 * @param {string} hint - human-readable hint
 * @returns {{code:string, severity:string, path:string, value:*, hint:string}}
 */
export function diag(code, severity, path, value, hint) {
  return Object.freeze({ code, severity, path, value, hint });
}

/** @param {Array<{severity:string}>} list @returns {boolean} true if any diagnostic blocks */
export function hasBlock(list) {
  return list.some((d) => d.severity === 'block');
}

/** @param {Array<{severity:string}>} list @param {string} sev @returns {Array} diagnostics at or above the given severity */
export function filterDiags(list, sev) {
  const min = SEVERITY[sev];
  return list.filter((d) => SEVERITY[d.severity] >= min);
}

/** @param {Array<{severity:string}>} list @returns {string} human summary, e.g. "3 diagnostics · 1 block · 2 warn" */
export function summarize(list) {
  const n = list.length;
  const counts = { block: 0, warn: 0, info: 0 };
  for (const d of list) counts[d.severity]++;
  const parts = [`${n} diagnostic${n === 1 ? '' : 's'}`];
  for (const sev of ['block', 'warn', 'info']) {
    if (counts[sev] > 0) parts.push(`${counts[sev]} ${sev}`);
  }
  return parts.join(' · ');
}
