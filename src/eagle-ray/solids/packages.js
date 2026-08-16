// ─────────────────────────────────────────────────────────────────────────────
// CENTER FUSELAGE PACKAGES — the swappable pod variants (D1.8)
//
// The center fuselage is ONE pod (the teardrop), sitting at wing height with a
// radius larger than the wing's half-thickness so its upper part draws outside the
// wing's bounds into clean air. The pod carries a package: the battery stack, the
// electronics, and the air-data sensors, all from one registry so the CG solve, the
// print and the export read the same content. `noseOverhang` is how far the pod's
// nose extends past the root leading edge (longer packages overhang the front).
//
// The pod shape is a parametric teardrop (solids/pod.js); this module only owns
// WHAT goes inside/on it and WHERE the dock sits. Keeping the registry a leaf keeps
// pod.js and fuselage.js from importing each other.
// ─────────────────────────────────────────────────────────────────────────────
import { battery } from '../../core/registries.js';

export const FUSELAGE_PACKAGES = {
    slim: {
        label: 'Slim (2S)',
        batteries: ['B2S450'], escSel: 'ESC10', fc: true, rx: true,
        gps: true, pitot: true, camera: false, sensorPads: 1,
        r: 32, noseOverhang: 6,
    },
    standard: {
        label: 'Standard (3S)',
        batteries: ['B3S1300'], escSel: 'ESC20', fc: true, rx: true,
        gps: true, pitot: true, camera: true, sensorPads: 2,
        r: 34, noseOverhang: 28,
    },
    sensor: {
        label: 'Sensor nose',
        batteries: ['B3S850'], escSel: 'ESC10', fc: true, rx: true,
        gps: true, pitot: true, camera: true, sensorPads: 4,
        r: 36, noseOverhang: 64,
    },
    endurance: {
        label: 'Endurance (2×3S)',
        batteries: ['B3S1300', 'B3S850'], escSel: 'ESC20', fc: true, rx: true,
        gps: true, pitot: true, camera: false, sensorPads: 0,
        r: 38, noseOverhang: 44,
    },
};

/** @returns {object} the selected package (never undefined — falls back to standard). */
export function resolveFuselagePackage(spec){
    const sel = (spec && spec.airframe && spec.airframe.fuselageSel)
        || (spec && spec.fuselageSel) || 'standard';
    return FUSELAGE_PACKAGES[sel] || FUSELAGE_PACKAGES.standard;
}

/** The battery stack length (end-to-end) — the mass solve's travel span along the pod. */
export function fuselageBatterySpan(pkg){
    let L = 0;
    for (const id of pkg.batteries){ const p = battery(id); L += p ? p.dimsMm[0] : 72; }
    return L;
}
