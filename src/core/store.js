// Versioned reactive DeviceSpec store: ONE shared device record that both legacy apps
// (kenodyne = motor group, eagle-ray = airframe group) read from and persist into.
// On first load the shared key is absent, so each app's legacy localStorage save is
// migrated once into the shared record through migrate() from spec.js. All localStorage
// access is wrapped in try/catch: a blocked or corrupted store degrades to defaults,
// never to a crash.
import { defaults, validate, migrate, SCHEMA } from './spec.js';

/** Single shared device record; both apps hydrate from and collect into this key. */
export const DEVICE_KEY = 'eagle-ray.device.v1';

// Legacy saves, in priority order per group. Key names are hardcoded (not imported from
// params.js) so the store keeps its import surface tiny: kenodyne PSTORE/PSTORE_LEGACY
// and the eagle-ray SAVE_KEY. Each entry migrates into one schema group.
const LEGACY = [
    { keys: ['kenodyne2-regen-v1', 'kenodyne-device-v1'], group: 'motor' },
    { keys: ['manta.settings.v6', 'manta.settings.v5'], group: 'airframe' },
];

/** @returns {DeviceSpec} the shared device; migrates legacy saves on first load; never throws */
export function loadDevice() {
    try {
        const raw = localStorage.getItem(DEVICE_KEY);
        if (raw) {
            const o = JSON.parse(raw);
            if (o && typeof o === 'object') return migrate(o);
        } else {
            const spec = defaults();
            for (const { keys, group } of LEGACY) {
                let legacyRaw = null;
                for (const k of keys) { legacyRaw = localStorage.getItem(k); if (legacyRaw) break; }
                if (!legacyRaw) continue;
                let legacy = null;
                try { legacy = JSON.parse(legacyRaw); } catch (e) { legacy = null; }
                if (!legacy || typeof legacy !== 'object') continue;
                // migrate() resolves which group the legacy save belongs to and overlays
                // the schema-known keys; the group we asked for is what we merge in.
                Object.assign(spec[group], migrate(legacy)[group]);
            }
            return spec;
        }
    } catch (e) {
        console.warn('device store: load failed, using defaults:', e.message);
    }
    return defaults();
}

/** @returns {DeviceSpec} the validated spec; warns on validation errors; never throws */
export function saveDevice(spec) {
    const { ok, errors } = validate(spec);
    if (!ok) console.warn('device store: validation failed', errors);
    try { localStorage.setItem(DEVICE_KEY, JSON.stringify(spec)); } catch (e) {}
    notify(spec);
    return spec;
}

/** @param {string} group a SCHEMA.groups key
 *  @param {object} patch a plain object (e.g. an app's P); only schema-known keys are copied
 *  @returns {DeviceSpec} the updated, saved spec */
export function saveGroup(group, patch) {
    const spec = loadDevice();
    const entries = SCHEMA.groups[group];
    if (entries && patch && typeof patch === 'object') {
        for (const e of entries) {
            if (patch[e.path] !== undefined) spec[group][e.path] = patch[e.path];
        }
    }
    return saveDevice(spec);
}

/** @param {object} target mutated in place with the stored group's keys
 *  @param {string} group a SCHEMA.groups key
 *  @returns {object} target */
export function applyGroup(target, group) {
    const stored = loadDevice()[group];
    if (stored && typeof stored === 'object') Object.assign(target, stored);
    return target;
}

const subs = [];

/** @param {(spec: DeviceSpec) => void} fn called with the saved spec after every save
 *  @returns {() => void} unsubscribe */
export function subscribe(fn) {
    subs.push(fn);
    return () => { const i = subs.indexOf(fn); if (i >= 0) subs.splice(i, 1); };
}

function notify(spec) {
    for (const fn of subs) { try { fn(spec); } catch (e) {} }
}
