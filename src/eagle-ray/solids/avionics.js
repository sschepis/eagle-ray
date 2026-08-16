// The wing-mounted avionics: the plenum ΔP tap barbs (D4.4) and the flap servo
// bays (D2.3). The battery/ESC/FC and the air-data sensors moved to the removable
// center fuselage (solids/fuselage.js) — the exposed pod they now mount on.
import { box, revolveZ, transXY } from '../../lib/solid.js';
import { actuator } from '../../core/registries.js';
import { floorHalf, roofAt, rotX, sampleWallSolid, mirrorAboutCamber } from './shared.js';
import { chamberFootprints } from './chambers.js';
import { SERVO_TRAY, BELLCRANK, bellcrankLayout } from './controls.js';

// ───────────── pressure taps (D4.4) ─────────────
// One barb per chamber roof, straight up from the roof crown — the control scheme
// runs on plenum ΔP, so the instrument IS the control signal. These stay on the
// wing: they read the plenum, which lives inside it.
function pressureTaps(m){
    const solids = [];
    for (const st of chamberFootprints(m)){
        const { WING } = m;
        const ax = (st.ax0 + st.ax1)/2;
        const t = (st.boxes[0][2] + st.boxes[0][3])/2;
        const g = WING.gull(ax);
        const yR = g + st.sgn*Math.max(floorHalf(m, ax, t) + 2, roofAt(m, ax, t) - 0.6);
        const boss = revolveZ([[0, 0], [2.2, 0], [2.2, 3], [0, 3]], 12);
        rotX(boss, Math.PI/2);
        transXY(boss, (m.P.span/2)*ax, yR - 3*st.sgn/3, WING.zLE(ax) - WING.chord(ax)*t);
        solids.push(boss);
    }
    return solids;
}

// ───────────── servo bays (D2.3): the flap actuators, mounted where they act ─────────────
// One HK-5330 per FLAP (8 total — the chamber is only ~12 mm tall, so the servo lies
// FLAT on the floor plate, shaft up; per-surface servos also match the aero model's
// independent top/bottom port states). The tray is registry-dimensioned: pocket walls at
// the servo's own dims, lug bosses at its mount spacing. Upper trays sit on the floor
// plate, lower ones are the mirror about the camber. The servo arm (drawn, spline bore
// drilled at assembly) reaches forward toward the flap horn; the pushrod is ROD_06 stock.
function servoBays(m){
    const { WING } = m;
    const S2 = m.P.span/2;
    const sv = actuator('SV_HK5330');
    const L = sv.dimsMm[0], W = sv.dimsMm[1], H = sv.dimsMm[2], mnt = sv.mountSpacingMm;
    const tS = SERVO_TRAY.tS, wall = SERVO_TRAY.wall;
    const solids = [];
    for (const st of chamberFootprints(m)){
        // Lower stations get the upper tray MIRRORED about the camber: same footprint,
        // hung under the septum, arm reaching down toward the lower flap horn. (The skip
        // that used to sit here cited this mirror without performing it — the printed
        // craft had 4 trays for 8 flaps and the lower flaps were undriven.)
        const ax = (st.ax0 + st.ax1)/2;
        const c = WING.chord(ax), g = WING.gull(ax), zS = WING.zLE(ax) - c*tS;
        const yBase = g + floorHalf(m, ax, tS);
        for (const sgnX of [1, -1]){
            const x = sgnX*S2*ax;
            const tray = [];
            // floor slab, two side rails, aft wall (open forward: arm + wires)
            tray.push(box(x - L/2 - wall, x + L/2 + wall, yBase, yBase + wall, zS - H/2 - wall, zS + H/2 + wall));
            tray.push(box(x - L/2 - wall, x - L/2, yBase, yBase + wall + W, zS - H/2 - wall, zS + H/2 + wall));
            tray.push(box(x + L/2, x + L/2 + wall, yBase, yBase + wall + W, zS - H/2 - wall, zS + H/2 + wall));
            tray.push(box(x - L/2 - wall, x + L/2 + wall, yBase, yBase + wall + W, zS + H/2, zS + H/2 + wall));
            // lug bosses at the servo's mount holes (screws go DOWN through the lugs)
            for (const s of [1, -1]){
                const boss = revolveZ([[0, 0], [2.2, 0], [2.2, wall + 1.4], [0, wall + 1.4]], 12);
                rotX(boss, Math.PI/2);                   // axis vertical
                transXY(boss, x, yBase, zS + s*mnt/2);
                tray.push(boss);
            }
            // THE LINKAGE (D2.4 PASS 2): bellcrank plate + pivot lugs + servo arm, all
            // from bellcrankLayout so the printed part IS the swept mechanism. The arm
            // installs armOff off its pushrod line at closed (a spline-angle choice the
            // sweep already accounted for); bores drilled at assembly.
            {
                const L2 = bellcrankLayout(m, ax);
                // bellcrank plate: the two arms as walls in the (y, z) plane, 2 mm thick
                // spanwise, meeting at the pivot
                const wP = pt => ({ x: pt.y, z: pt.z, yT: x + 1, yB: x - 1 });
                tray.push(sampleWallSolid([wP({ y: L2.yP, z: L2.zP }), wP(L2.T0)], 2));
                tray.push(sampleWallSolid([wP({ y: L2.yP, z: L2.zP }), wP(L2.I0)], 2));
                // two pivot lugs straddling the plate, drilled for the PIN_10 pin
                for (const dx of [1.4, -1.4])
                    tray.push(box(x + dx - 1, x + dx + 1, L2.yP - 4, L2.yP + 1, L2.zP - 1.5, L2.zP + 1.5));
                // servo arm: 6 mm from the spline at th0, tip hole drilled for ROD_06
                const arm = box(x - 1.5, x + 1.5, L2.yS, L2.yS + 1.5, L2.zS + 1, L2.zS + 1 + BELLCRANK.armLen);
                transXY(arm, -x, -L2.yS, -L2.zS);
                rotX(arm, -L2.th0);
                transXY(arm, x, L2.yS, L2.zS);
                tray.push(arm);
            }
            for (const s of tray) solids.push(st.sgn < 0 ? mirrorAboutCamber(s, m) : s);
        }
    }
    return solids;
}

export { pressureTaps, servoBays };
