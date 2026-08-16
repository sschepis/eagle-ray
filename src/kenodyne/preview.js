// extracted from kenodyne2.html
// KENODYNE preview (barrel): the viewport scene, flow tracers, joint audit,
// exploded-view machinery and the updatePreview orchestrator live in ./preview/*.
import * as THREE from 'three';
import { P, CROWNISH, matRho } from './params.js';
import { solidVolume } from '../lib/solid.js';
import { computeLayout } from './layout.js';
import { buildBody } from './body.js';
import { SIM, SIM_CACHE } from './sim.js';
import { meshes, propMesh, motorMesh, setMeshes, setLastLayout, setPropMesh, setMotorMesh } from './state.js';
import { VALID, paramSig, scheduleValidate } from './validate.js';
import { fitReadout, setStatus } from './dom.js';
import { scene, camera, renderer, controls, clipPlane, resize } from './preview/scene.js';
import { FLOW, respawn, initFlow, stepFlow } from './preview/flow.js';
import { auditJoint } from './preview/audit.js';
import {
    applyCutaway, applyExplode, XPARTS, XL, EXV, sampleObj, anchorFor,
    buildXLabels, layoutXLabels, explodedFrame, setExploded, syncExplodeUI, stepExplode,
} from './preview/exploded.js';

function updatePreview(){
    for (const m of meshes){ scene.remove(m); m.geometry.dispose(); m.material.dispose(); }
    setMeshes([]);
    SIM_CACHE.clear();   // the device just changed; every cached sim layout is now stale
    SIM.solveClock = 0;  // and force the knee / design-point marker to be re-solved
    const L = computeLayout(P);
    setLastLayout(L);
    const parts = buildBody(P, L);        // built ONCE per rebuild — ghosts reuse it
    try {
        L.joint = auditJoint(P, L, parts);
        for (const r of L.joint) if (r.indexOf('FAIL') === 0){
            L.warn.push('JOINT ' + r.slice(6));
            if (Array.isArray(L.diags))
                L.diags.push({ code: 'MOTOR.JOINT_FAIL', severity: 'block', path: 'assembly',
                               value: null, hint: 'JOINT ' + r.slice(6) });
        }
        console.log('[joint audit]\n' + L.joint.join('\n'));
    } catch (e){ L.warn.push('joint audit crashed: ' + e.message); }
    // ghost rotor (preview only — never exported)
    if (propMesh){ scene.remove(propMesh); propMesh.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); setPropMesh(null); }
    if (motorMesh){ scene.remove(motorMesh); motorMesh.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); setMotorMesh(null); }
    {   // MOTOR ghost — real dimensions from the picked motor, seated on its mount
        setMotorMesh(new THREE.Group());
        // These bodies sit fully INSIDE printed shells, so a depth-tested ghost is invisible by
        // construction — which is what "I don't see it" was. They draw through instead: depth
        // test off and a late renderOrder, so the cans read as an x-ray overlay at true size.
        // Nose can cool grey, stern can warm amber, so the two are never confused.
        const xray = c => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.92,
            depthTest: false, depthWrite: false });
        const mCan = xray(0xcfd6e4), mDark = xray(0x5b6172), mCu = xray(0xe08a3c);
        const zMB = L.zMotBot, zMT = L.zMotTop, up = L.rotorAbove, sL = P.motorShaftL || 5;
        const cyl = (r, z0, z1, mat, seg) => { const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, Math.abs(z1 - z0), seg || 32).rotateX(Math.PI/2), mat); c.position.z = (z0 + z1)/2; return c; }
        if (P.outrunner){
            // stator base bolts to the cartridge plate; the bell spins on the ROTOR
            // side and the shaft runs toward the rotor — both flip with L.rotorAbove
            // Shaped like a real outrunner rather than two stacked cylinders: a SQUAT BELL that
            // is the dominant mass, a narrow stator waist under it, and a thin wide foot carrying
            // the bolt circle. The old version drew a near-full-diameter base and a bell spanning
            // almost the whole height, which read as a barrel and badly overstated how much room
            // the can needs at its base.
            const D = P.motorD/2, hT = Math.max(4, zMT - zMB);
            if (up){
                const zFoot = zMB + Math.min(1.4, hT*0.09);
                const zWaist = zMB + hT*0.30, zCrownT = zMT - hT*0.10;
                motorMesh.add(cyl(D*0.80, zMB, zFoot, mDark, 20));          // mount plate / arms
                motorMesh.add(cyl(D*0.44, zFoot, zWaist, mDark, 20));       // stator waist
                motorMesh.add(cyl(D, zWaist, zCrownT, mCan));               // the bell
                motorMesh.add(cyl(D*0.80, zCrownT, zMT, mCan, 20));         // chamfered bell crown
                motorMesh.add(cyl(D*0.30, zMT, zMT + 0.8, mCu, 16));        // hub boss the prop sits on
                motorMesh.add(cyl(Math.max(0.6, P.shaftD/2), zMB, L.zShaftFace + sL, mCan, 16));
            } else {
                const zBase = zMT - 3;
                const zFoot = zBase - Math.min(1.4, hT*0.09);
                const zWaist = zBase - hT*0.30, zCrownT = zBase - P.motorL + hT*0.10;
                motorMesh.add(cyl(D*0.80, zFoot, zBase, mDark, 20));
                motorMesh.add(cyl(D*0.44, zWaist, zFoot, mDark, 20));
                motorMesh.add(cyl(D, zCrownT, zWaist, mCan));
                motorMesh.add(cyl(D*0.80, zBase - P.motorL, zCrownT, mCan, 20));
                motorMesh.add(cyl(D*0.30, zBase - P.motorL - 0.8, zBase - P.motorL, mCu, 16));
                motorMesh.add(cyl(Math.max(0.6, P.shaftD/2), L.zShaftFace - sL, zBase, mCan, 16));
            }
        } else {
            motorMesh.add(cyl(P.motorD/2, zMB + 1, zMB + 1 + P.motorL, mCan));         // coreless can in the cartridge tube
            motorMesh.add(up
                ? cyl(Math.max(0.4, P.shaftD/2), L.zShaftFace, L.zShaftFace + sL, mCan, 12)
                : cyl(Math.max(0.4, P.shaftD/2), L.zShaftFace - sL, L.zShaftFace, mCan, 12));
        }
        // STERN CAN ghost — a separate motor now, chosen independently, so it needs its own
        // body at its own diameter. Seeing the two side by side is the point: the nose can is
        // sized by the prop it drives, the stern can by the volts it has to make, and they are
        // rarely the same part. Drawn in a warmer tone so they read apart.
        if (L.sternActive && L.zSternHub !== undefined && L.sternMotorD > 0){
            const mGen = xray(0xffb057);
            const zTop = L.sternBolt !== undefined ? L.sternBolt : L.zSternHub + L.sternMotorL;
            const zBot = zTop - L.sternMotorL;
            const Ds = L.sternMotorD/2, hS = Math.max(4, zTop - zBot);
            const zsFoot = zTop - Math.min(1.4, hS*0.09);
            const zsWaist = zTop - hS*0.30, zsCrown = zBot + hS*0.10;
            motorMesh.add(cyl(Ds*0.80, zsFoot, zTop, mDark, 20));      // bolts up to the lock plate
            motorMesh.add(cyl(Ds*0.44, zsWaist, zsFoot, mDark, 20));   // stator waist
            motorMesh.add(cyl(Ds, zsCrown, zsWaist, mGen));            // bell, hanging down
            motorMesh.add(cyl(Ds*0.80, zBot, zsCrown, mGen, 20));      // chamfered crown
            motorMesh.add(cyl(Math.max(0.6, P.shaftD/2), L.zSternHub - 2, zBot, mGen, 16));
        }
        motorMesh.traverse(o => { if (o.isMesh) o.renderOrder = 990; });
        motorMesh.userData.explode = { z: 0.25, x: 0 };            // travels with the rotor group
        motorMesh.userData.partName = 'motor';
        scene.add(motorMesh);
    }
    if (CROWNISH(P.rotorType)){
        // ghost crown: the REAL exported rotor solids, placed in the dome
        setPropMesh(new THREE.Group());
        const m = new THREE.MeshStandardMaterial({ color: 0xcc99bb, roughness: 0.4, metalness: 0.3, transparent: true, opacity: 0.85, side: THREE.DoubleSide });
        const crownPart = parts.find(p => p.name === 'crown');
        if (crownPart) for (const s of crownPart.solids){
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.BufferAttribute(s.V, 3));
            g.setIndex(new THREE.BufferAttribute(s.I, 1));
            g.computeVertexNormals();
            propMesh.add(new THREE.Mesh(g, m));
        }
        propMesh.position.z = L.zCrownRef; propMesh.userData.z0 = L.zCrownRef;
        propMesh.userData.partName = 'crown';
        propMesh.visible = true;
        scene.add(propMesh);
    }
    let mass = 0;
    for (const p of parts){
        let nV = 0, nI = 0, vol = 0;
        for (const s of p.solids){ nV += s.V.length; nI += s.I.length; vol += Math.abs(solidVolume(s)); }
        // light-shell nose (2 perimeters, ~5% infill) — count ~55% of solid volume;
        // break-away support rings are removed before flight — zero mass
        mass += p.name === 'nose-support' ? 0 : vol*1e-3*matRho()*1e-3*(p.name==='nose' && P.vaseMode ? 0.55 : 1);
        // the crown rotor part is built in print coordinates (flat on its disc);
        // the rose ghost already shows it assembled — count its mass, skip its mesh
        if (p.name === 'crown') continue;
        const V = new Float32Array(nV), I = new Uint32Array(nI);
        let vo = 0, io = 0;
        for (const s of p.solids){
            V.set(s.V, vo);
            for (let i = 0; i < s.I.length; i++) I[io+i] = s.I[i] + vo/3;
            vo += s.V.length; io += s.I.length;
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(V, 3));
        g.setIndex(new THREE.BufferAttribute(I, 1));
        g.computeVertexNormals();
        const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.55, metalness: 0.1, side: THREE.DoubleSide }));
        // exploded view: each part slides along the assembly axis by its own factor
        // (assembly order: aug below stern, then cone, rotor between, nose above;
        // flat kit plates and the gore blank push sideways instead)
        // keys must match the pushed part NAMES exactly — the rotor is pushed as
        // 'crown', and a missing key silently pins that part at the origin
        const EXP = { aug: -1.1, stern: -0.55, cone: -0.18, crown: 0.62, rotor: 0.62, 'stern-rotor': -0.3,
            nose: 0.85, 'nose-support': 0.85, 'nose-cap': 1.2, disc: 0.95, 'disc-stern': 0.72 };
        mesh.userData.explode = { z: (EXP[p.name] !== undefined ? EXP[p.name] : 0), x: 0 };
        mesh.userData.partName = p.name;
        scene.add(mesh); meshes.push(mesh);
    }
    applyCutaway();
    applyExplode();
    buildXLabels();
    {   // WHAT YOU ARE LOOKING AT, and where the STL differs from it. The preview draws the raw
        // overlapping solids; the exporter unions them into one shell, drops the part to z = 0 and
        // centres it — and the stern is exported INVERTED so its ramps print as top surfaces. Same
        // geometry, different pose, and there was nothing on screen saying so.
        const POSE = {
            stern: 'exported UPSIDE-DOWN (ramps print as top faces)',
            'nose-support': 'ships inside the nose STL',
            nose: 'includes nose-support',
        };
        // Buttons follow the build. A visible export for a part that does not exist is a trap.
        const HAVE = new Set(parts.map(p => p.name));
        for (const [id, nm] of [['btn-stl-stern','stern'], ['btn-stl-aug','aug'], ['btn-stl-nose','nose'],
                                ['btn-stl-cap','nose-cap'], ['btn-stl-disc','disc'],
                                ['btn-stl-disc-stern','disc-stern'], ['btn-stl-crown','crown'],
                                ['btn-stl-stern-rotor','stern-rotor']]){
            const b = document.getElementById(id);
            if (b) b.style.display = HAVE.has(nm) ? '' : 'none';
        }
        const lg = document.getElementById('legend');
        if (lg) lg.innerHTML = '<div class="lg" style="color:var(--dim);margin-bottom:3px">'
            + '<span class="nm">parts in view</span><span class="qt">solids</span></div>'
            + parts.map(p => {
                const c = '#' + p.color.toString(16).padStart(6, '0');
                const pose = POSE[p.name];
                return '<div class="lg"><span class="sw" style="background:' + c + '"></span>'
                    + '<span class="nm">' + p.name + (pose ? ' <span class="warnpose">\u00b7 ' + pose + '</span>' : '')
                    + '</span><span class="qt">' + p.solids.length + '</span></div>';
            }).join('')
            + '<div class="lg" style="color:var(--dim);margin-top:4px"><span class="nm">'
            + 'STL exports the UNION of each part\u2019s solids \u2014 one closed shell, dropped to the bed. '
            + 'The motor bodies are an x-ray overlay, not parts.</span></div>';
    }
    L.massG = mass + P.payloadG + (P.airframeG || 0);   // + motor/ESC/battery/prop + this module's share of the airframe
    L.tw = L.propTEffG/L.massG;
    const r = document.getElementById('readout');
    let h = '<h4>Operating point (regenerative × body)</h4>';
    {
        h += '<div class="rrow"><span>pump × system Q</span><b>' + (L.Q*1000).toFixed(1) + ' L/s</b></div>';
        h += '<div class="rrow"><span>Δp at op point</span><b>' + (L.dpOp||0).toFixed(0) + ' Pa</b></div>';
        h += '<div class="rrow"><span>impeller power</span><b>' + (L.impPowerW||0).toFixed(1) + ' W</b></div>';
        h += '<div class="rrow"><span>exhaust thrust</span><b>' + L.propTEffG.toFixed(1) + ' g</b></div>';
    }
    h += '<div class="rrow"><span>slot inflow</span><b>' + L.vSlot.toFixed(1) + ' m/s</b></div>';
    h += '<div class="rrow"><span>core depression</span><b>' + L.dpCore.toFixed(0) + ' Pa</b></div>';
    h += '<div class="rrow"><span>suction on body</span><b>' + (L.suctionN/9.81e-3).toFixed(1) + ' g (' + Math.round(L.suctionShare*100) + '%)</b></div>';
    if (L.powerLimited) h += '<div class="rrow"><span>thrust (derated)</span><b style="color:var(--warn)">' + L.propTEffG.toFixed(0) + ' g</b></div>';
    h += '<div class="rsep"></div>';
    if (L.rotorBuiltD > 0)
        h += '<div class="rrow"><span>rotor ⌀ (built)</span><b>' + L.rotorBuiltD.toFixed(1)
           + ' <span style="color:var(--dim);font-weight:400">of ' + (2*(L.rCrown || 0)).toFixed(1) + ' env</span></b></div>';
    h += '<div class="rrow"><span>exhaust choke</span><b>' + L.choke.toFixed(2) + '× slot</b></div>';
    if (L.sternActive && L.sternMatchRpm){
        h += '<div class="rrow"><span>stern matched rpm</span><b>' + L.sternMatchRpm.toFixed(0) + '</b></div>';
        h += '<div class="rrow"><span>stern at</span><b>' + (100*L.sternMatchF).toFixed(0) + '% of match</b></div>';
        h += '<div class="rrow"><span>effective choke</span><b>' + L.chokeEff.toFixed(2) + '\u00d7 slot</b></div>';
        h += '<div class="rrow"><span>' + (L.sternW >= 0 ? 'stern recovers' : 'stern consumes') + '</span><b style="color:' + (L.sternW >= 0 ? 'var(--green)' : 'var(--red)') + '">' + Math.abs(L.sternW).toFixed(1) + ' W</b></div>';
    }
    h += '<div class="bootbig" style="color:' + (L.choke <= 1.0 && L.choke >= 0.35 ? 'var(--green)' : 'var(--red)') + '">' + (L.choke <= 1.0 && L.choke >= 0.35 ? 'loop closed' : 'loop OPEN') + '</div>';
    h += '<div class="rsep"></div>';
    h += '<div class="rrow"><span>craft mass (est)</span><b>' + L.massG.toFixed(0) + ' g</b></div>';
    h += '<div class="rrow"><span>thrust / weight</span><b>' + L.tw.toFixed(2) + '</b></div>';
    if (P.vFwd > 0 && L.netThrustG !== undefined){
        // static thrust already embeds exit velocity, so the forward-flight figure
        // REPLACES it \u2014 it is not static minus a separate drag term
        const twV = L.netThrustG/Math.max(1, L.massG);
        h += '<div class="rsep"></div>';
        h += '<div class="rrow"><span>airspeed</span><b>' + P.vFwd.toFixed(0) + ' m/s</b></div>';
        h += '<div class="rrow"><span>exhaust velocity</span><b>' + L.vExit.toFixed(1) + ' m/s</b></div>';
        h += '<div class="rrow"><span>net thrust @ V</span><b style="color:' + (L.netThrustG > 0 ? 'var(--accent2)' : 'var(--red)') + '">' + L.netThrustG.toFixed(0) + ' g</b></div>';
        h += '<div class="rrow"><span>T/W @ V</span><b style="color:' + (twV >= 1 ? 'var(--green)' : 'var(--red)') + '">' + twV.toFixed(2) + '</b></div>';
        if (L.netElecW !== undefined){
            h += '<div class="rsep"></div>';
            h += '<div class="rrow"><span>airframe feed</span><b>' + (L.ramSupplyQ*1000).toFixed(0) + ' L/s (' + L.ramRatio.toFixed(1) + '\u00d7 nose)</b></div>';
            h += '<div class="rrow"><span>nose draws</span><b style="color:var(--red)">' + L.noseW.toFixed(1) + ' W</b></div>';
            h += '<div class="rrow"><span>stern generates</span><b style="color:var(--green)">' + L.sternGenW.toFixed(1) + ' W</b></div>';
            h += '<div class="rrow"><span>net electrical</span><b style="color:' + (L.netElecW >= 0 ? 'var(--green)' : 'var(--red)') + '">' + (L.netElecW >= 0 ? '+' : '') + L.netElecW.toFixed(1) + ' W</b></div>';
            h += '<div class="bootbig" style="font-size:12px;color:' + (L.netElecW >= 0 ? 'var(--green)' : 'var(--accent2)') + '">'
               + (L.netElecW >= 0 ? 'NET GENERATING in the tunnel' : 'self-sustains from ' + (isFinite(L.vSelfSustain) ? L.vSelfSustain.toFixed(1) + ' m/s' : 'never')) + '</div>';
            h += '<div class="rrow"><span>bore passes</span><b>' + (L.sternQ*1000).toFixed(0) + ' L/s' + (L.ductFilled ? ' (' + (L.spillQ*1000).toFixed(0) + ' spills)' : '') + '</b></div>';
            h += '<div class="rrow"><span>costs airframe</span><b style="color:var(--red)">' + L.ramDragCostG.toFixed(0) + ' g drag</b></div>';
            h += '<div class="rsep"></div>';
            h += '<div class="rrow"><span>operating window</span><b style="color:' + (L.vWindow > 0 ? 'var(--green)' : 'var(--red)') + '">'
               + (L.vWindow > 0 ? L.vWindowLo.toFixed(0) + '\u2013' + L.vWindowHi.toFixed(0) + ' m/s (' + L.vWindow.toFixed(0) + ' wide)' : 'EMPTY') + '</b></div>';
            h += '<div class="hint" style="padding:2px 0 0">Bounded below by self-sustaining speed, above by exhaust velocity. Opening the duct lowers BOTH \u2014 generating sooner costs top speed. A narrow window is the efficient machine; a wide one survives more conditions.</div>';
            h += '<div class="hint" style="padding:2px 0 0">' + (L.ramRatio > 1 ? 'Stern stage is ram-driven \u2014 a real turbine. ' : 'Stern stage is still exhaust-driven \u2014 recovering nose waste only. ')
               + (L.ductFilled ? 'The \u2300' + (2*L.rFlangeIn).toFixed(0) + ' BORE is the bottleneck, not the scoop \u2014 break-even wants \u2300' + (2*Math.sqrt(L.aBoreNeeded/Math.PI)).toFixed(0) + '. ' : '')
               + 'On a bench the tunnel pays the drag; in free flight the airframe does.</div>';
        }
        h += '<div class="hint" style="padding:2px 0 0">Net = mass-flow \u00d7 (v<sub>exit</sub> − V). The figures above are the V = 0 case \u2014 do not also subtract ram drag from them.</div>';
    }
    if (L.tw < 1) h += '<div class="hint" style="padding:2px 0 0">T/W &lt; 1: pendulum + moving-arm testbed, not free flight — raise <b>Power budget</b>, grow <b>Rotor env \u2300</b> or <b>Nose RPM</b>, or thin <b>Wall</b>.</div>';
    r.innerHTML = h;
    document.getElementById('warn').textContent = L.warn.concat(VALID.msgs.filter(m => m.startsWith('⚠'))).join('  ·  ');
    fitReadout(); requestAnimationFrame(fitReadout);   // now, and again once the text has wrapped
    scheduleValidate(parts);
    document.getElementById('info').textContent = L.info.concat(VALID.msgs.filter(m => !m.startsWith('⚠'))).join('  ·  ');
    setStatus(parts.reduce((n,p)=>n + p.solids.reduce((m,s)=>m + s.I.length/3, 0), 0).toLocaleString() + ' tris · body ⌀' + (2*P.rMax).toFixed(0) + ' × ' + P.bodyL + ' mm'
        + (VALID.tag && VALID.sig === paramSig() ? '  ·  ' + VALID.tag : ''));
}

export { scene, camera, renderer, controls, clipPlane, FLOW, respawn, initFlow, stepFlow, auditJoint, updatePreview, applyCutaway, applyExplode, XPARTS, XL, EXV, sampleObj, anchorFor, buildXLabels, layoutXLabels, explodedFrame, setExploded, syncExplodeUI, stepExplode, resize };
