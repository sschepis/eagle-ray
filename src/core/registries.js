// The registry JSONs (registries/*.json) are the canonical data. This loader imports the
// generated data module (`ray registries --emit`) so it also works on plain static hosting,
// where native browsers cannot import .json modules.
import {
    motorsData,
    materialsData,
    atmosphereData,
    hardwareData,
    printersData,
} from './registries-data.js';

/** Motor catalogue: id → motor data (extracted from src/kenodyne/catalog.js). */
export const MOTORS = motorsData.motors;
/** Measured-dimension overrides keyed by can family (from MOTOR_DIMS). */
export const MOTOR_DIMS = motorsData.dims;

/** @param {string} id @returns {object|null} motor entry or null if unknown */
export function motor(id) {
  return Object.prototype.hasOwnProperty.call(MOTORS, id) ? MOTORS[id] : null;
}

/** Material print profiles: id → density, mechanical limits, clearances. */
export const MATERIALS = materialsData.materials;

/** @param {string} id @returns {object|null} material profile or null if unknown */
export function material(id) {
  return Object.prototype.hasOwnProperty.call(MATERIALS, id) ? MATERIALS[id] : null;
}

/** ISA-1976 sea-level constants plus troposphere table (h = 0..5000 m, 500 m steps). */
export const ISA = atmosphereData;

/**
 * Atmosphere state at altitude h (m) by linear interpolation between table rows.
 * Clamped to the table bounds (0..5000 m). Returns { h, tK, pPa, rho }.
 * @param {number} h
 * @returns {{ h: number, tK: number, pPa: number, rho: number }}
 */
export function atmosphereAt(h) {
  const rows = ISA.table;
  if (h <= rows[0].h) return { ...rows[0], h };
  const last = rows[rows.length - 1];
  if (h >= last.h) return { ...last, h };
  let i = 0;
  while (i < rows.length - 1 && rows[i + 1].h <= h) i++;
  const a = rows[i], b = rows[i + 1];
  const f = (h - a.h) / (b.h - a.h);
  return {
    h,
    tK: a.tK + f * (b.tK - a.tK),
    pPa: a.pPa + f * (b.pPa - a.pPa),
    rho: a.rho + f * (b.rho - a.rho),
  };
}

/** Fastener registry: id → bolt / heat-set insert / nut geometry. */
export const HARDWARE = hardwareData.fasteners;

/** @param {string} id @returns {object|null} fastener entry or null if unknown */
export function hardware(id) {
  return Object.prototype.hasOwnProperty.call(HARDWARE, id) ? HARDWARE[id] : null;
}

/** Actuator registry (D2.1): id → micro servo (dims, torque, travel, spline, lugs). */
export const ACTUATORS = hardwareData.actuators;

/** @param {string} id @returns {object|null} actuator entry or null if unknown */
export function actuator(id) {
  return Object.prototype.hasOwnProperty.call(ACTUATORS, id) ? ACTUATORS[id] : null;
}

/** Raw-stock registry (D2.1): id → hinge pins, wheel axles, pushrod wire, horn plate. */
export const HARDWARE_STOCK = hardwareData.stock;

/** @param {string} id @returns {object|null} stock entry or null if unknown */
export function stock(id) {
  return Object.prototype.hasOwnProperty.call(HARDWARE_STOCK, id) ? HARDWARE_STOCK[id] : null;
}

/** Battery registry (D3.2): id → lipo pack (dims, mass, C-rating, connector). */
export const BATTERIES = hardwareData.batteries;

/** @param {string} id @returns {object|null} battery entry or null if unknown */
export function battery(id) {
  return Object.prototype.hasOwnProperty.call(BATTERIES, id) ? BATTERIES[id] : null;
}

/** ESC registry (D3.2): id → BLHeli module (dims, mass, current, BEC). */
export const ESCS = hardwareData.escs;

/** @param {string} id @returns {object|null} esc entry or null if unknown */
export function esc(id) {
  return Object.prototype.hasOwnProperty.call(ESCS, id) ? ESCS[id] : null;
}

/** Camera registry (D4.2): id → FPV module (dims, mass, lens, tilt range). */
export const CAMERAS = hardwareData.cameras;

/** @param {string} id @returns {object|null} camera entry or null if unknown */
export function camera(id) {
  return Object.prototype.hasOwnProperty.call(CAMERAS, id) ? CAMERAS[id] : null;
}

/** Flight-controller registry (D4.1): id → stack module (dims, mount pattern, mass). */
export const FLIGHT_CONTROLLERS = hardwareData.flightcontrollers;

/** @param {string} id @returns {object|null} flight-controller entry or null if unknown */
export function flightController(id) {
  return Object.prototype.hasOwnProperty.call(FLIGHT_CONTROLLERS, id) ? FLIGHT_CONTROLLERS[id] : null;
}

/** Printer registry: id → bed size and slicing limits. */
export const PRINTERS = printersData.printers;

/** @param {string} id @returns {object|null} printer entry or null if unknown */
export function printer(id) {
  return Object.prototype.hasOwnProperty.call(PRINTERS, id) ? PRINTERS[id] : null;
}

/** @returns {{ motors: number, motorDims: number, materials: number, atmosphereRows: number, fasteners: number, printers: number }} */
export function registrySummary() {
  return {
    motors: Object.keys(MOTORS).length,
    motorDims: Object.keys(MOTOR_DIMS).length,
    materials: Object.keys(MATERIALS).length,
    atmosphereRows: ISA.table.length,
    fasteners: Object.keys(HARDWARE).length,
    printers: Object.keys(PRINTERS).length,
    actuators: Object.keys(ACTUATORS).length,
    stock: Object.keys(HARDWARE_STOCK).length,
  };
}
