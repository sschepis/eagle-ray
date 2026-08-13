// App-facing bridge over the shared reactive DeviceSpec store.
// kenodyne owns the `motor` group, eagle-ray owns the `airframe` group; each app
// hydrates its live P object from the shared record on boot and collects its P
// back into it on every save, so both persist into ONE device record.
import { loadDevice, saveDevice, saveGroup, applyGroup, subscribe } from './store.js';
export { loadDevice, saveDevice, saveGroup, applyGroup, subscribe };

/** @param {object} P kenodyne's mutable param object
 *  @returns {object} P, with the shared device's motor group applied */
export function hydrateKenodyne(P) {
    return applyGroup(P, 'motor');
}

/** @param {object} P eagle-ray's mutable param object
 *  @returns {object} P, with the shared device's airframe group applied */
export function hydrateManta(P) {
    return applyGroup(P, 'airframe');
}

/** @param {object} P kenodyne's P; persists only schema-known motor keys
 *  @returns {DeviceSpec} the updated, saved spec */
export function collectKenodyne(P) {
    return saveGroup('motor', P);
}

/** @param {object} P eagle-ray's P; persists only schema-known airframe keys
 *  @returns {DeviceSpec} the updated, saved spec */
export function collectManta(P) {
    return saveGroup('airframe', P);
}
