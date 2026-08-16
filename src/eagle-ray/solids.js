// ─────────────────────────────────────────────────────────────────────────────
// EAGLE RAY AIRFRAME → PRINTABLE SOLIDS (barrel)
//
// Canonical closed solids {V: Float32Array, I: Uint32Array} in the eagle-ray
// model frame (mm: +x span, +y up, +z chord), built from lib/solid primitives
// plus raw vertex grids copied 1:1 from build.js / geometry/floor.js with
// THREE stripped. No THREE anywhere in these modules.
//
// The parts live in ./solids/*, one cohesive module per family:
//   model.js     mkModel — the THREE-free derived model (ENG/WING/DUCT closures)
//   shared.js    floor/roof band functions, rigid transforms, hinge knuckle,
//                sample-driven wall solid, camber/x mirror utilities
//   chambers.js  chamberFootprints — the station layout every duct/box/flap reads
//   controls.js  elevons, flap horn / bellcrank linkage, wall statements, servos
//   ducts.js     the straight-shot collector tubes + duct-run health metrics
//   wing.js      wing skins, floor plates, plenum boxes, mouth walls, port flaps
//   engine.js    motor pod, nacelle, collar, tail vane
//   pod.js       body pod (teardrop), nose cap, sled
//   avionics.js  aft dorsal spine + battery/ESC/FC/camera/pitot/GPS bays, servo bays
//
// This barrel re-exports the public surface and wires the spec-driven builders
// so the viewport and the printer share one geometry path.
// ─────────────────────────────────────────────────────────────────────────────

import { mkModel } from './solids/model.js';
import { floorHalf, rotX } from './solids/shared.js';
import { chamberFootprints } from './solids/chambers.js';
import {
    elevonBand, elevonRimT, SHELL_WALL, DUCT_WALL, shellSheets,
    SERVO_TRAY, servoArmPivotY, flapHornPoint, BELLCRANK, bellcrankLayout,
    elevonHingeY, elevons, elevonServos,
} from './solids/controls.js';
import { ductGates, ductRuns, ductRunHealth } from './solids/ducts.js';
import { wingSkins, floorPlates, plenumBoxes, mouthWalls, portFlaps } from './solids/wing.js';
import { motorPod, nacelle, collar, tailVane } from './solids/engine.js';
import { sled } from './solids/pod.js';
import { pressureTaps, servoBays } from './solids/avionics.js';
import { FUSELAGE_PACKAGES, resolveFuselagePackage, fuselageBatterySpan } from './solids/packages.js';
import { fuselageBayRaw, fuselageBay, fuselageSocket, fuselagePod } from './solids/fuselage.js';

export {
    mkModel, floorHalf, rotX,
    elevonBand, elevonRimT, SHELL_WALL, DUCT_WALL, shellSheets,
    SERVO_TRAY, servoArmPivotY, flapHornPoint, BELLCRANK, bellcrankLayout, elevonHingeY,
    chamberFootprints, ductGates, ductRunHealth,
    fuselageBayRaw, fuselageBay, fuselageBatterySpan, resolveFuselagePackage, FUSELAGE_PACKAGES,
};
// spec-driven wrappers for the viewport, so screen and printer share one builder
export function buildSled(spec){ return sled(mkModel(spec)); }
export function buildFuselageSocket(spec){ return fuselageSocket(mkModel(spec), resolveFuselagePackage(spec)); }
export function buildFuselagePod(spec){ return fuselagePod(mkModel(spec), resolveFuselagePackage(spec)); }
// The elevons AS DEFLECTED: the print part is neutral, the visual rotates the body and
// its horn about the hinge line by elevonDef (positive = TE down). The knuckles stay on
// the hinge — they belong to the pin, not the surface.
export function buildElevons(spec){
    const m = mkModel(spec);
    const def = (m.P.elevonDef || 0)*Math.PI/180;
    const solids = elevons(m);
    if (Math.abs(def) > 1e-6){
        const { WING } = m;
        const S2 = m.P.span/2;
        const { e0, e1 } = elevonBand();
        const clAx = 0.4/S2, tRim = elevonRimT(WING);
        const axS = (e0 + clAx + e1 - clAx)/2;
        const yH = elevonHingeY(m, axS);
        const zH = WING.zLE(axS) - WING.chord(axS)*tRim;
        for (const sSign of [1, -1]){
            const base = sSign > 0 ? 0 : 5;              // per side: body, 3 knuckles, horn
            for (const idx of [base, base + 4]){
                const s = solids[idx];
                for (let i = 0; i < s.V.length; i += 3){
                    const y = s.V[i + 1] - yH, z = s.V[i + 2] - zH;
                    s.V[i + 1] = yH + y*Math.cos(-def) - z*Math.sin(-def);
                    s.V[i + 2] = zH + y*Math.sin(-def) + z*Math.cos(-def);
                }
            }
        }
    }
    return solids;
}
export function buildAirframeParts(spec){
    const m = mkModel(spec);
    const pkg = resolveFuselagePackage(spec);
    return [
        { name: 'wing-skins',   solids: wingSkins(m) },
        { name: 'motor-pod',    solids: [motorPod(m)] },
        { name: 'nacelle',      solids: [nacelle(m)] },
        { name: 'collar',       solids: collar(m) },
        { name: 'tail-vane',    solids: tailVane(m) },
        { name: 'floor-plates', solids: floorPlates(m) },
        { name: 'plenum-boxes', solids: plenumBoxes(m) },
        { name: 'duct-runs',    solids: ductRuns(m) },
        { name: 'mouth-walls',  solids: mouthWalls(m) },
        { name: 'port-flaps',   solids: portFlaps(m) },
        { name: 'elevons',      solids: elevons(m) },
        { name: 'elevon-servos', solids: elevonServos(m) },
        { name: 'servo-bays',   solids: servoBays(m) },
        { name: 'fuselage-socket', solids: fuselageSocket(m, pkg) },
        { name: 'fuselage-pod',    solids: fuselagePod(m, pkg) },
        { name: 'pressure-taps', solids: pressureTaps(m) },
        { name: 'sled',         solids: sled(m) },
    ];
}
