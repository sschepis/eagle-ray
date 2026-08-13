// extracted from kenodyne2.html
import { P } from './params.js';

// ───────────── README ─────────────
function buildReadme(L){
    const ln = [];
    ln.push('KENODYNE — void-force: a craft pulled by the absence it maintains');
    ln.push('===================================================================', '');
    ln.push('THE NAME: aerodyne = air-force, lifted by moving air through itself.');
    ln.push('Kenodyne = κενόν (the void) + δύναμις (force): lifted by a maintained');
    ln.push('emptiness. The rotor does not push the craft; it digs and upkeeps a');
    ln.push('depression, and the atmosphere — pressing on every other surface —');
    ln.push('does the pushing. Propulsion by organized absence (philosophy.md, coda).', '');
    ln.push('THE IDEA: a rocket/prop pushes at one end — all work goes into a fast,');
    ln.push('thin exhaust and the wake keeps the loss (KE ~ dV^2). This body inverts');
    ln.push('it: the prop only EVACUATES an internal duct; the intake is an annular');
    ln.push('slot at the stern shoulder that swallows the body\u2019s own boundary layer.');
    ln.push('The depression behind the shoulder acts on the nose base — the machine');
    ln.push('is pulled forward by atmospheric pressure on its own skin. Thrust as');
    ln.push('pressure on the body, not reaction at a nozzle. (Lineage: Lippisch');
    ln.push('aerodyne, boundary-layer ingestion — but self-made gradient, P1c.)', '');
    {
        ln.push('PARTS: stern (blue — print AS EXPORTED, exhaust-UP: the flank prints');
        ln.push('like a dome, NO supports of any kind) + nose (orange,');
        ln.push('print tip-up — SETTINGS MATTER, the tip is the failure mode:');
        ln.push('  walls: 3 · infill: 10% gyroid · top layers: 4 · bottom: 2');
        ln.push('  cooling: min layer time 8 s (Bambu: Slow down for better cooling');
        ln.push('  ON), part fan 100% past layer 3, aux fan ~70% — the tip layers are');
        ln.push('  seconds long and remelt without this');
        ln.push('  outer wall ≤ 60 mm/s above ~80% height · seam: rear or random');
        ln.push('  NO slicer supports — two break-away rings are built into the STL');
        ln.push('  (snap off at the 0.25 mm seam); the top ~' + Math.max(0, Math.round(P.bodyL - (L.zPlug || P.bodyL))) + ' mm is a SOLID plug in');
        ln.push('  the geometry so the shallow dome never prints as bare perimeters.');
        ln.push('Motor ⌀' + P.motorD + '×' + P.motorL + ' mm.');
    }
    if (L.rDomeBore){
        ln.push('TWO-PIECE DOME. A dome-filling rotor can never be threaded in through');
        ln.push('the spigot bore, so the dome parts at its widest station (z ' + L.zDomeCut.toFixed(0) + '):');
        ln.push('  nose BASE — struts, spigot, stern joint, threaded collar. Print rim-');
        ln.push('    down as exported.');
        ln.push('  nose CAP  — print rim-down too (opening on the bed): 3 trapezoid lugs,');
        ln.push('    ~50° flanks, no supports either way up.');
        if (L.domeJoint){
            const J = L.domeJoint;
            ln.push('JOINT FIT (Body > Nose⇄cap joint fit = ' + J.fit.toFixed(2) + ' mm):');
            ln.push('  cap bore ⌀' + (2*J.rB).toFixed(1) + ' over collar ⌀' + (2*J.rCol).toFixed(1)
                  + ' · ramp crest ⌀' + (2*J.rRamp).toFixed(1) + ' · stop crest ⌀' + (2*J.rStop).toFixed(1));
            ln.push('  the cap rim is ' + J.seam.toFixed(2) + ' mm SMALLER in ⌀ than the nose at the');
            ln.push('  seam — that shadow line is deliberate. Nothing on the nose above the split');
            ln.push('  comes within ' + (J.rB - J.rStop).toFixed(2) + ' mm of the cap bore, so the cap drops on dry.');
            ln.push('  If it still binds, raise that slider to 0.50 and reprint the CAP only.');
            ln.push('  ALIGN THE PIPS: one small rib on the nose just below the seam, one on the');
            ln.push('  cap just above it. Line them into a single rib — that is 1 of the 3 entry');
            ln.push('  angles — push straight down until the rims meet, then twist ' + (L.domeTwist||60)
                  + '° to the');
            ln.push('  stop. The pips finish ' + (L.domeTwist||60) + '° apart: that is the locked tell.');
        }
        ln.push('Order: motor+rotor onto the cartridge — cartridge into the base, twist');
        ln.push('42° — rotor drops through the ⌀' + (2*L.rDomeBore).toFixed(0) + ' opening — cap drops');
        ln.push('on (3 lugs through the 3 gaps, any of 3 positions), then twist 60° to');
        ln.push('the stop — then the whole nose twists onto the stern.', '');
    }
    ln.push('MOTOR CARTRIDGE (yellow) — the motor is NEVER assembled inside the');
    ln.push('nose. Build it in your hand: ' + (P.outrunner
        ? 'bolt the motor to the plate (can spins below it)'
        : 'slide the can into the tube from the top,\n  shaft down through the plate, CA it') + ', then press the rotor on');
    ln.push('the shaft. Then snap the can+disc pair onto its face of the plate —');
    ln.push('notches onto the 3 prongs, press until the hooks catch. Nose can goes');
    ln.push('in through the dome opening, stern can up through the spigot bore; the');
    ln.push('plate itself never moves, because it IS the nose base.');
    ln.push('The nose then fastens to the stern with a printed');
    ln.push('TWIST-SCREW: 3 helical ramp ledges inside the duct, 3×30° lugs on');
    ln.push('the nose SPIGOT wall. Sequence: drop the cone into the socket (it');
    ln.push('needs no clocking — nothing on it is wider than the ramps), insert the');
    ln.push('nose with lugs in the gaps between ledges, twist ~65° to the hard');
    ln.push('stop. The ~5° helix draws the nose down and lands its spigot rim');
    ln.push('on the cone flange, 360° of contact — cone, nose and stern');
    ln.push('become one clamped stack. The helix is below the friction angle, so');
    ln.push('the joint is self-locking; if vibration still backs it off, one drop');
    ln.push('of CA on a ledge makes it permanent.', '');
    ln.push('FITS — one connection at a time (P2S, 0.4 nozzle). Two slicer rules');
    ln.push('first: keep Elephant-foot compensation ON (0.15 mm), and never let');
    ln.push('supports touch a mating face — support scars ruin printed fits.');
    ln.push('1) STERN↔CONE — cone drops in base-first. 0.3 mm/side socket');
    ln.push('   clearance; its base edge carries a 0.5 mm chamfer so first-layer');
    ln.push('   flare lands in the chamfer, not the fit. Rattles until the nose');
    ln.push('   is on — by design (the nose feet clamp it at ~0.4 mm preload).');
    ln.push('2) STERN↔NOSE (twist-lock) — align the nose DOT with a stern CHEVRON,');
    ln.push('   drop straight in until it BOTTOMS (the feet land on the cone — the');
    ln.push('   only hard stop), then twist ~70° CW until the dot reaches the BAR.');
    ln.push('   Lugs run flat under the ledges at 0.15 mm; the last 12° is a');
    ln.push('   0.35 mm wedge that clamps nose+cone+stern in one stack. Hand force');
    ln.push('   only; squeaky wedge → one file pass on the lug tops. Fit coupon:');
    ln.push('   slicer-cut stern TOP 14 mm + nose BOTTOM 14 mm, print, dry-fit;');
    ln.push('   binds → raise Fit clearance 0.1 and recut.');
    ln.push('3) NOSE↔MOTOR — the bolt plate is INTEGRAL to the nose base, so no');
    ln.push('   removable joint carries motor thrust or reaction torque. What is');
    ln.push('   removable is the BACKING DISC, and screws are driven ON THE BENCH:');
    ln.push('   a. lay the ⌀' + (2*(L.rDisc || 0)).toFixed(0) + ' × ' + (L.tDisc || 1.4).toFixed(1) + ' mm disc on the can, notches anywhere (it is');
    ln.push('      symmetric — no near or far face), and drive 3 screws THROUGH the');
    ln.push('      disc into the can\u2019s own threads. The disc is thin for exactly');
    ln.push('      this reason: you cannot come at the can from its own side.');
    ln.push('      Screw length ' + ((L.tDisc||1.4)+2).toFixed(1) + '–' + ((L.tDisc||1.4)+3.5).toFixed(1) + ' mm — shorter cannot reach, longer');
    ln.push('      bottoms out. Holes are +0.15 for print shrink.');
    ln.push('   b. offer the can+disc pair to its face of the plate, notches onto');
    ln.push('      the 3 prongs, and press until the hooks snap over the disc. The');
    ln.push('      prongs sit IN the notches, so they carry the torque; the hooks');
    ln.push('      stop it lifting out. Tilt one edge under two hooks first, then');
    ln.push('      press the third past its 45° lead-in.');
    ln.push('   c. nose can enters through the dome opening, stern can up through');
    ln.push('      the spigot bore. Wires exit a spigot gap and follow a rib.');
    ln.push('   Print STL motor disc TWICE — one file serves both motors.');
    ln.push('4) ROTOR↔SHAFT — bore prints at shaft +0.07 mm minus closure = press');
    ln.push('   fit: ream ' + P.shaftD.toFixed(1) + ' mm, press on, one drop of CA on the tip.');
    ln.push('');
    if (P.outrunner && P.mountStyle === 'micro'){
        ln.push('POWER (micro brushless + ESC): the motor mounts to the CARTRIDGE on');
        ln.push('the bench — full procedure in FITS 3. Never chase screws through the');
        ln.push('dome: there is no topside access by design. Can spins below');
        ln.push('the plate, prop below the can. 6–12 A BLHeli ESC + 2S (7.4 V)');
        ln.push('300–450 mAh. KV 11000 tops out ~65 krpm loaded — the crown only');
        ln.push('needs ~20–25 k, so cruise sits low in the throttle band. Battery');
        ln.push('OUTSIDE on the body skin near the CG (tape) — never in the duct.', '');
    } else if (P.outrunner){
        ln.push('POWER (brushless outrunner + ESC): mount the motor on the nose plate');
        ln.push('with its own 16/19 mm M3 cross (drill the plate using the motor as the');
        ln.push('template), can spinning below, prop below the can. 20 A ESC + 2S–3S');
        ln.push('LiPo; throttle from a servo tester, RC receiver, or any 50 Hz PWM pin.');
        ln.push('Direction: swap any two of the three motor leads. ESC + battery ride');
        ln.push('OUTSIDE on the body skin near the CG (tape) — never in the duct.', '');
    } else {
        ln.push('POWER (brushed coreless): no ESC — 1S LiPo straight to the leads,');
        ln.push('slide switch inline. Polarity sets direction.', '');
    }
    ln.push('PREDICTED (' + P.powerW + ' W budget):');
    ln.push('  duct flow           ~' + (L.Q*1000).toFixed(1) + ' L/s');
    ln.push('  slot inflow         ~' + L.vSlot.toFixed(1) + ' m/s across ' + L.aSlot.toFixed(0) + ' mm²');
    ln.push('  core depression     ~' + L.dpCore.toFixed(0) + ' Pa');
    ln.push('  suction on the body ~' + (L.suctionN/9.81e-3).toFixed(1) + ' g  (' + Math.round(L.suctionShare*100) + '% of prop thrust re-routed through the skin)');
    ln.push('  exhaust choke       ' + L.choke.toFixed(2) + '× slot (window 0.35–1.0)', '');
    ln.push('TEST PROTOCOL (P5 — the bare prop is the reference, always A/B):');
    ln.push('  A. motor + prop alone on the pendulum: deflection angle -> thrust.');
    ln.push('  B. same motor + prop inside the body: same current, same timer.');
    ln.push('  Hang from a thread at the CG (balance point), measure horizontal');
    ln.push('  deflection x and length l: thrust = weight × x/l. Phone camera +');
    ln.push('  ruler behind it is plenty. Report grams-per-watt, A vs B.');
    ln.push('  The interesting number is B/A MOVING (swing it): wake ingestion only');
    ln.push('  pays when there is a wake — expect B to close on A statically and');
    ln.push('  beat it in motion.', '');
    ln.push('WHY THE THROAT MATTERS (exhaust-choke rule): the depression forms across');
    ln.push('whichever restriction chokes. Throat < slot -> gradient sits across the');
    ln.push('body (work extracted). Throat > slot -> the core vents and you built a');
    ln.push('fancy tube. The generator warns when the loop is open.');
    return ln.join('\n');
}

export { buildReadme };
