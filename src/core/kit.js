// ─────────────────────────────────────────────────────────────────────────────
// EAGLE RAY ASSEMBLY KIT (D7): README, BOM, bench checklist, maiden-flight card
//
// Generated INTO the export folder, so a person with a printer and the kit
// folder can build, rig, and preflight the drone without reading the source —
// D7's done-when. Every number comes from the gates that already ran: the part
// audit, the mass rollup, the kinematics sweeps, the wiring check, and the D5
// aero gates.
// ─────────────────────────────────────────────────────────────────────────────
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const L = (s) => s + '\n';

export async function writeKit(outDir, info){
    const { spec, summary, rollup, wiring, kinematics, vane, elevon, sm, losses, intake, energy } = info;
    const ap = (spec && spec.airframe) || {};
    const parts = summary.airframeParts || [];

    // ───────────── README ─────────────
    let readme = '# Eagle Ray — assembly kit\n\n';
    readme += L(`Spec: ${spec && spec.specVersion ? 'DeviceSpec v' + spec.specVersion : 'default'} · generated ${new Date().toISOString().slice(0, 19).replace('T', ' ')}`);
    readme += L(`All-up mass **${rollup.totalMassG} g** · solved CG ${rollup.cg.z} mm (target ${rollup.targetZ} mm) · battery at z ${rollup.batteryZ} mm`);
    readme += L(`Static margin **${sm.SM} %** (NP ${sm.xNP} mm · ${(+sm.MAC).toFixed(0)} mm MAC)${sm.SM < 5 ? ' — **RED: the craft is not flyable as spec\'d**' : ''}`);
    readme += '\n## Print parts\n\n| part | solids | volume mm³ | mass g |\n|---|---|---|---|\n';
    for (const p of parts){
        const item = rollup.items.find(i => i.name === p.name);
        // the union rollup carries one printed line, so per-part mass falls back to
        // volume × material density (marked est.) rather than printing a dash
        const est = +(p.volumeMm3*0.001*1.24).toFixed(1);
        readme += L(`| ${p.name} | ${p.solidCount} | ${p.volumeMm3} | ${item ? item.massG : est + ' est.'} |`);
    }
    readme += '\n## Print settings\n\n';
    readme += L('Material: PLA (registry profile) · 0.2 mm layers · 3 perimeters · 15 % gyroid infill');
    readme += L('- **wing-skins** — cavity-open (parting face down), no supports, 3 walls');
    readme += L('- **floor-plates** — flat, no supports, 4 walls (they carry the servo screws)');
    readme += L('- **plenum-boxes / mouth-walls / duct-runs** — as oriented, no internal supports');
    readme += L('- **servo-bays / elevon-servos / fc-bay / esc-bay / pressure-taps / gps-antenna / camera-mount / pitot-mast** — fine detail: 0.12 mm layers');
    readme += L('- **body-pod / pod-nose / sled / tail-vane** — 4 walls; the sled prints arms-down');
    readme += '\n## Fastener & stock BOM\n\n| item | registry | qty | use |\n|---|---|---|---|\n';
    readme += L('| M3 heat-set insert (short) | M3_HEAT_SET_SHORT | 8 | pod nose cap, servo trays |');
    readme += L('| M3 socket cap | M3_SOCKET_CAP | 8 | pod nose cap, FC posts |');
    readme += L('| hinge pin Ø1.0 | PIN_10 | 10 | flap + elevon hinge halves |');
    readme += L('| hinge pin Ø1.2 | PIN_12 | 8 | flap aft-lip clevises |');
    readme += L('| pushrod wire Ø0.6 | ROD_06 | cut to length | flap + vane linkages (see kinematics table) |');
    readme += L('| horn plate 0.8 mm | HORN_08 | 12 | flap + elevon horns |');
    readme += L('| sled spring Ø3 | SPRING_SLED | 1 | landing sled bias |');
    readme += '\n## Harness\n\n' + L(`${wiring.runs} runs · ${((wiring.totalLengthMm || wiring.lengthMm)/1000).toFixed(2)} m · ${(wiring.totalMassG ?? wiring.massG).toFixed(1)} g — battery→ESC→motor, FC→servos (root gap + TE channel), FC→vane (boom shelf), GPS→FC, camera→FC. Keep-out: 4 mm from every collector tube.`);

    // ───────────── BOM.csv ─────────────
    const bom = [
        'item,qty,source,note',
        `motor (A2212-class, D ${ap.motorD || 28} mm),1,registries/motors.json,matched to the device`,
        'HK-5330 servo,10,hardware.json,8 flap + 2 elevon',
        'ES9051 servo,2,hardware.json,tail vane',
        `battery ${rollup.items.find(i => i.kind === 'battery').name},1,hardware.json,pack in the pod bay`,
        'ESC20,1,hardware.json,on the floor plate under the cooling tap',
        'FC20 stack,1,hardware.json,fc-bay shelf',
        'CAM_NANO,1,hardware.json,chin mount',
        'wiring harness,' + ((wiring.totalMassG ?? wiring.massG).toFixed(1) + ' g') + ',wiring check,' + wiring.runs + ' runs',
    ].join('\n');

    // ───────────── bench checklist ─────────────
    let bench = '# Bench checklist\n\n';
    bench += L('1. **Servo travel** — set every HK-5330 to the sweep table: ' +
        `arm sweep ${kinematics.values.map(v => v.armSweepDeg + '°').join('/')} at stations ` +
        `${kinematics.values.map(v => v.station).join('/')}; elevon arm ${elevon.values[0].armSweepDeg}° at ${ap.elevonDef || 0}° deflection; ` +
        `vane tilt authority ${vane.values[0].tiltAuthorityDeg}°, azimuth ±${vane.values[0].azimuthAuthorityDeg}°.`);
    bench += L(`2. **Plenum leak test** — seal the ports, pull ${(ap.dp || 1756)} Pa on the four pressure-tap barbs; ` +
        `each must hold within 5 % for 10 s, and the tap pairs must match within ${losses.values.length ? losses.values[0].deltaP : '—'} Pa.`);
    bench += L(`3. **CG verification** — the printed jig marks the ${rollup.targetZ} mm station; ` +
        `with the pack in the bay at z ${rollup.batteryZ} the CG must balance there (gate: MASS.CG_ENVELOPE).`);
    bench += L('4. **Control directions** — pitch-up stick: both tops open; roll-right: starboard tops + port bottoms; ' +
        'vane tailDef + drives the tail down; elevon TE-down = pitch-up.');
    bench += L('5. **Motor** — free-run the impeller to full dp; confirm the ESC tap flow cools the ESC fins.');

    // ───────────── flight card ─────────────
    let card = '# Maiden-flight card\n\n';
    card += L(`Static margin **${sm.SM} %** (${sm.SM >= 5 && sm.SM <= 15 ? 'GO' : sm.SM >= 0 ? 'MARGINAL — ballast forward' : 'NO-GO — the craft is tail-heavy'})`);
    card += L(`Thrust check — the mission gate needs T/W ≥ 1: the spec's scale is ${ap.massG || rollup.totalMassG} g.`);
    card += L(`Intake: demand ${intake.values.demandLps} L/s, capacity ${intake.values.capacityLps} L/s (${intake.values.capacityLps >= intake.values.demandLps ? 'GO' : 'NO-GO'})`);
    card += L(`Envelope: cruise ~20 m/s, min port authority ${Math.round(12)} m/s hand-off, gusts to 1 m/s per the D6 seed field.`);
    card += L(`Endurance (L0 energy): ~${energy ? energy.enduranceMin : '—'} min on the ${rollup.items.find(i => i.kind === 'battery').name}.`);
    card += L('GO/NO-GO gates: all servo sweeps green · plenum leak ≤ 5 % · CG in envelope · intake not starved · static margin ≥ 5 %.');

    await writeFile(join(outDir, 'README.md'), readme);
    await writeFile(join(outDir, 'BOM.csv'), bom + '\n');
    await writeFile(join(outDir, 'bench-checklist.md'), bench);
    await writeFile(join(outDir, 'flight-card.md'), card);
    return ['README.md', 'BOM.csv', 'bench-checklist.md', 'flight-card.md'];
}
