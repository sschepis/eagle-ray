// extracted from kenodyne2.html
import { clamp } from '../lib/math.js';
import { P, PSTORE, rBody, matRho, fitBodyToRotor, CROWNISH } from './params.js';
import { MOTORS, motorDims, kGenOf } from './catalog.js';
import { computeLayout, sternConeClash, rotorNoseClash } from './layout.js';
import { buildBody } from './body.js';
import { solidVolume } from '../lib/solid.js';
import { validateParts } from './validate.js';
import { buildSTLBuffer, downloadBlob } from '../lib/stl.js';
import { buildReadme } from './readme.js';
import { auditJoint, FLOW, EXV, setExploded, syncExplodeUI, applyExplode, initFlow, applyCutaway } from './preview.js';
import { SIM, simResolveTargets, simRender, simReset } from './sim.js';
import { setStatus, fitReadout, rebuild } from './dom.js';
import { hasBlock } from '../core/diagnostics.js';

function applyMotor(id){
    P.motorSel = id;
    const m = motorDims(id);
    if (m && id !== 'custom'){
        Object.assign(P, { outrunner: m.outrunner, mountStyle: m.mountStyle, motorD: m.motorD, motorL: m.motorL, shaftD: m.shaftD, motorShaftL: m.motorShaftL, kv: m.kv, battV: m.battV, mountBC: m.mountBC, mountHole: m.mountHole, bossD: m.bossD, baseD: m.baseD, motorTotalH: m.totalH, dimTier: m.dimTier, dimSrc: m.dimSrc });
        const rpm = Math.round(m.kv*m.battV*0.72/100)*100;   // ~72% of KV·V loaded
        P.impRpm = clamp(rpm, 3000, 60000);
        document.getElementById('out-tog').checked = m.outrunner;
    }
    document.querySelectorAll('.mp-slider').forEach(el => el.style.display = (P.motorSel === 'custom') ? '' : 'none');
    // The stern end follows the nose end — same battery, opposite job, not independent choices.
    const fit = fitSternStack();
    syncSliders(); rebuild();
    if (fit && !fit.failed)
        setStatus('stern auto-fit → ' + fit.name + '  ·  Slot Z ' + fit.slotZ + '  ·  Cone ' + fit.coneH);
    else if (fit && fit.failed)
        setStatus('stern auto-fit: no clean stack across ' + fit.tried + ' cans — stern unchanged. Blocking: '
            + (fit.blockers[0] ? fit.blockers[0].split(' — ')[0].slice(0, 90) : 'unknown'));
}
// ══ STERN STACK AUTO-FIT ══ changing the nose motor changes the pack, which changes the volts
// the stern can must make, which changes the can, which changes the axial depth the stack needs.
// Leaving the user to chase that across four sliders by hand is how the rotor ended up inside
// the motor. This searches can × Slot Z × Cone height and applies the FIRST combination that
// computes with NO warnings — shortest can first, because axial depth is what binds. If nothing
// clean exists it restores what was there rather than guessing badly, and says so.
function fitSternStack(){
    if (!(P.sternOn && P.rotorType === 'regen')) return null;
    const save = { sternSel: P.sternSel, sternMotorD: P.sternMotorD, sternMotorL: P.sternMotorL,
                   sternKv: P.sternKv, slotZ: P.slotZ, coneH: P.coneH };
    const cans = Object.entries(MOTORS)
        .filter(([k, m]) => k !== 'custom' && m.kv && m.outrunner && m.massG <= 11)
        .sort((a, b) => a[1].motorL - b[1].motorL || a[1].massG - b[1].massG);
    let hit = null, closest = null;
    for (const [id, m] of cans){
        for (const dz of [0, 2, 4, 6, 8, 11, 14, 17, 20, 24, 28]){
            for (const dc of [0, -2, -4, -6, 2, 4]){
                P.sternSel = id; P.sternMotorD = m.motorD; P.sternMotorL = m.motorL; P.sternKv = m.kv;
                P.slotZ = clamp(save.slotZ + dz, 30, 160);
                P.coneH = clamp(save.coneH + dc, 4, 60);
                let L = null;
                try { L = computeLayout(P); } catch(e){ continue; }
                if (!L) continue;
                // structured gate, not the string array (D0.3): warn-or-worse diags from
                // the same sites — the stern-fit strings are already block diags upstream
                const nBad = (L.diags || []).filter(d => d.severity !== 'info').length;
                if (!closest || nBad < closest.nBad)
                    closest = { warns: L.warn.slice(), name: m.name, nBad };
                if (nBad === 0){
                    hit = { id, name: m.name, slotZ: P.slotZ, coneH: P.coneH, canL: m.motorL, kv: m.kv };
                    break;
                }
            }
            if (hit) break;
        }
        if (hit) break;
    }
    if (!hit){
        Object.assign(P, save);
        // Say WHY. This search only moves the stern can, Slot Z and Cone height, so if what is
        // blocking is a nose-side warning (an underpowered motor, a fouling rotor) no stern
        // choice can clear it — naming the closest attempt's first warning is the useful answer.
        return { failed: true, blockers: closest ? closest.warns : [], tried: cans.length };
    }
    document.querySelectorAll('.stern-slider').forEach(el => el.style.display = 'none');
    const ss = document.getElementById('stern-sel'); if (ss) ss.value = P.sternSel;
    return hit;
}
function applySternMotor(id){
    P.sternSel = id;
    const m = MOTORS[id];
    if (m && id !== 'custom' && id !== 'auto') Object.assign(P, { sternMotorD: m.motorD, sternMotorL: m.motorL, sternKv: m.kv });
    document.querySelectorAll('.stern-slider').forEach(el => el.style.display = (id === 'custom') ? '' : 'none');
    syncSliders(); rebuild();
}
// ───────────── UI ─────────────
const SECTIONS = [
    ['Body', [
        ['bodyL','Length',60,420,2,'mm'], ['rMax','R max',8,110,0.5,'mm'],
        ['wall','Wall',0.8,2.4,0.1,'mm'], ['noseP','Nose fullness',1.0,1.8,0.05,''],
        ['domeFit','Nose⇄cap joint fit',0.2,0.8,0.05,'mm'],
    ]],
    ['Slot & struts', [
        ['slotZ','Slot Z',30,160,1,'mm'], ['slotGap','Slot gap',4,20,0.5,'mm'],
        ['strutN','Struts',3,7,1,''], ['strutT','Strut thick',1.8,5,0.1,'mm'], ['strutH','Strut height',8,40,1,'mm'],
    ]],
    ['Duct & throat', [
        ['ductD','Duct ⌀',48,175,1,'mm'], ['throatD','Throat ⌀',22,150,1,'mm'], ['coneH','Cone height',10,60,1,'mm'],
        ['augD','Aug exit ⌀',30,160,1,'mm'], ['augLen','Aug length',10,80,1,'mm'],
        ['scoopR','Scoop flare',0,40,1,'mm'], ['scoopH','Scoop rise',3,25,0.5,'mm'],
    ]],
    ['Bench / tunnel', [
        ['vFwd','Tunnel speed',0,60,1,'m/s'],
        ['ramA','Airframe feed area',0,40000,250,'mm\u00b2'],
        ['ramEta','Feed duct \u03b7',0.3,0.95,0.05,''],
        ['airframeG','Airframe mass share',0,400,5,'g'],
    ]],
    ['Stern turbine (2nd motor)', [
        ['sternTipD','Stern rotor ⌀',20,120,1,'mm'], ['sternBladeN','Stern blades',2,11,1,''],
        ['sternRpm','Stern RPM (0 = matched)',0,60000,500,''], ['sternKv','Stern KV',500,22000,250,''],
        ['sternMotorD','Stern can \u2300',8,26,0.1,'mm'], ['sternMotorL','Stern can L',6,30,0.5,'mm'],
        ['eggClear','Tip clearance',0.4,2,0.1,'mm'],
    ]],
    ['Motor & power', [
        ['motorD','Motor ⌀',6,30,0.1,'mm'], ['motorL','Motor length',6,40,1,'mm'], ['motorShaftL','Shaft length',3,12,0.5,'mm'], ['shaftD','Shaft ⌀',0.8,4,0.01,'mm'], ['shaftFit','Bore fit',-0.1,0.4,0.01,'mm'],
        ['powerW','Power budget',3,220,1,'W'],
        ['kv','Motor KV',500,32000,100,''], ['battV','Battery V',3.7,16.8,0.1,'V'],
        ['mountBC','Bolt circle \u2300',4,16,0.1,'mm'], ['mountHole','Screw hole \u2300',1.2,3.6,0.1,'mm'], ['bossD','Boss \u2300',3,10,0.1,'mm'],
        ['payloadG','Payload mass',5,260,5,'g'],
    ]],
    ['Nose rotor (crown impeller)', [
        ['impTipD','Rotor env ⌀',16,150,1,'mm'], ['impBladeN','Nose blades',2,13,1,''],
        ['impBeta','Blade β',18,45,1,'°'], ['vaneT','Blade thick',0.8,4,0.1,'mm'],
        ['impB2','Exit height',3,15,0.5,'mm'], ['impRpm','Nose RPM',3000,45000,500,''],
        ['crownStages','Nested shells',1,5,1,''],
        ['crownExt','Screw tail',0,90,2,'mm'], ['crownWrap','Screw wrap',30,720,10,'°'],
    ]],
];
function buildControls(){
    const root = document.getElementById('controls');
    for (const [title, rows] of SECTIONS){
        const sec = document.createElement('div'); sec.className = 'section';
        const hdr = document.createElement('div'); hdr.className = 'section-hdr'; hdr.textContent = title;
        hdr.onclick = ()=>hdr.classList.toggle('collapsed');
        const body = document.createElement('div'); body.className = 'section-body';
        if (title === 'Stern turbine (2nd motor)'){
            const opts = '<option value="auto"' + ((P.sternSel || 'auto') === 'auto' ? ' selected' : '') + '>auto — matched to the nose motor</option>'
                + Object.entries(MOTORS).filter(([k2, v]) => k2 === 'custom' || (v.massG && v.massG <= 11))
                .map(([k2, v]) => '<option value="' + k2 + '"' + (k2 === P.sternSel ? ' selected' : '') + '>' + v.name + '</option>').join('');
            const dd = document.createElement('div');
            dd.innerHTML = '<div class="param-row"><label>Stern can</label><select id="stern-sel" style="flex:1">' + opts + '</select></div>'
                + '<div class="hint">Leave this on <b>auto</b>: set the nose motor and the stern can is matched to it. The stern motor is TURNED BY the flow, so back-EMF (rpm/KV) has to beat the pack voltage before it charges anything — the match wants the LOWEST KV that passes the bore, which is the opposite of what driving a prop wants. Named picks and custom override it.</div>';
            while (dd.firstChild) body.appendChild(dd.firstChild);
        }
        if (title === 'Motor & power'){
            const mkSel = (id, lab, cat, cur) => '<div class="param-row"><label>' + lab + '</label><select id="' + id + '" style="flex:1">' +
                Object.entries(cat).map(([k2, v]) => '<option value="' + k2 + '"' + (k2 === cur ? ' selected' : '') + '>' + v.name + '</option>').join('') + '</select></div>';
            const dd = document.createElement('div');
            dd.innerHTML = mkSel('motor-sel', 'Motor', MOTORS, P.motorSel) +
                '<div class="hint mp-hint">Datasheet numbers load into the model — mount style, shaft, KV, cell count. Pick <b>custom</b> to unlock the raw sliders. <b>Power</b> is the electrical budget the crown rotor is throttled against, and it stays editable: this craft has no propeller, so nothing else sets it.</div>';
            while (dd.firstChild) body.appendChild(dd.firstChild);
        }
        // sliders the dropdowns already answer — hidden unless a 'custom' pick unlocks them
        // powerW is deliberately NOT in here: with the prop catalogue gone it is the only place
        // the power budget can be set, so hiding it behind a 'custom' pick would strand it.
        const MP_KEYS = ['motorD','motorL','motorShaftL','shaftD','kv','battV','mountBC','mountHole','bossD'];
        const STERN_KEYS = ['sternMotorD','sternMotorL','sternKv'];
        for (const [k, label, min, max, step, unit] of rows){
            const row = document.createElement('div'); row.className = 'param-row';
            row.id = 'f-' + k;   // stable row id: diag-jump uses paramElementId(path) = 'f-'+key
            row.innerHTML = '<label>' + label + '</label><input type="range" min="'+min+'" max="'+max+'" step="'+step+'"><span class="val"></span><span class="unit">'+unit+'</span>';
            const inp = row.querySelector('input'), val = row.querySelector('.val');
            setRowValue(inp, val, k);
            inp.oninput = ()=>{
                P[k] = parseFloat(inp.value); val.textContent = inp.value;
                // Rotor ⌀ is an INPUT on crown/regen when rotor-led: solve R max around it and
                // push the solved value back into its own slider so the panel never lies.
                if (k === 'impTipD') applyRotorLed();
                rebuild();
            };
            if (MP_KEYS.includes(k)){ row.classList.add('mp-slider'); if (P.motorSel !== 'custom') row.style.display = 'none'; }
            if (STERN_KEYS.includes(k)){ row.classList.add('stern-slider'); if (P.sternSel !== 'custom') row.style.display = 'none'; }
            body.appendChild(row);
        }
        sec.appendChild(hdr); sec.appendChild(body); root.appendChild(sec);
    }
    const sec = document.createElement('div'); sec.className = 'section';
    sec.innerHTML = '<div class="section-hdr">Preview</div><div class="section-body">' +
        '<div class="toggle-row" style="display:none"><label></label><label class="toggle"><input type="checkbox" id="out-tog"><span></span></label></div>' +
        '<div class="param-row"><label>Material</label><select id="mat-sel"><option value="pla">PLA (1.24)</option><option value="pla-cf" selected>PLA-CF (1.29)</option><option value="abs-cf">ABS-CF (1.11)</option><option value="pa-cf">PA-CF (1.16)</option><option value="petg-cf">PETG-CF (1.27)</option></select></div>' +
        '<div class="toggle-row"><label>Ejector augmentor</label><label class="toggle"><input type="checkbox" id="aug-tog"><span></span></label></div>' +
        '<div class="toggle-row"><label>Cutaway</label><label class="toggle"><input type="checkbox" id="cut-tog"><span></span></label></div>' +
        '<div class="param-row"><label>Exploded view</label><input type="range" id="explode-sl" min="0" max="1" step="0.01" value="0"><span class="val" id="explode-val">0</span><span class="unit"></span></div>' +
        '<div id="legend"></div>' +
        '<div class="toggle-row"><label>Break-away support rings</label><label class="toggle"><input type="checkbox" id="ring-tog" checked><span></span></label></div>' +
        '<div class="toggle-row"><label>Rotor leads (body adapts)</label><label class="toggle"><input type="checkbox" id="rled-tog"><span></span></label></div>' +
        '<div class="hint">On: <b>Rotor \u2300</b> is the input and <b>R max</b> is solved so the dome closes around it. Off: the body leads and the rotor takes whatever the dome allows \u2014 which leaves Rotor \u2300 inert on the crown and regen rotors.</div>' +
        '<div class="toggle-row"><label>Airflow parcels</label><label class="toggle"><input type="checkbox" id="flow-tog" checked><span></span></label></div>' +
        '<div class="param-row"><label>Parcels</label><input type="range" id="flow-n" min="100" max="800" step="25" value="350"><span class="val" id="flow-n-val">350</span><span class="unit"></span></div>' +
        '<div class="hint">Parcels are colored by flow stage: <b style="color:#59c7ff">blue</b> skin ride → <b style="color:#ffd24a">amber</b> slot turn → <b style="color:#ff8833">orange</b> duct swirl → <b style="color:#ff5445">red</b> throat (fastest) → fading plume. Enable Cutaway to watch the slot turn and duct swirl in section.</div>' +
        '<div class="hint"><b>Flow path</b>: air rides the nose skin → annular slot at the shoulder → worked by the <b>crown impeller inside the dome</b>, just above the slot → down the duct → through the <b>stern screw</b> → out the throat, slow and wide. Neither rotor ever sees free air: the nose rotor maintains the depression against the skin, and the stern screw recovers the exit energy that depression throws away. Strut count snaps to the nearest prime (2/3/5/7). <b>Orange</b> nose (with motor mount + press skirt) · <b>blue</b> stern (duct + throat).</div>' +
        '</div>';
    root.appendChild(sec);
    document.getElementById('cut-tog').checked = P.cutaway;
    document.getElementById('cut-tog').onchange = e => { P.cutaway = e.target.checked; applyCutaway(); };
    document.getElementById('explode-sl').value = P.explode || 0;
    document.getElementById('explode-val').textContent = (P.explode || 0).toFixed(2);
    document.getElementById('explode-sl').oninput = e => { P.explode = parseFloat(e.target.value); document.getElementById('explode-val').textContent = P.explode.toFixed(2); EXV.anim = false; applyExplode(); syncExplodeUI(); };
    document.getElementById('ring-tog').checked = P.breakRings !== false;
    document.getElementById('ring-tog').onchange = e => { P.breakRings = e.target.checked; rebuild(); };
    document.getElementById('rled-tog').checked = P.rotorLed !== false;
    document.getElementById('rled-tog').onchange = e => {
        P.rotorLed = e.target.checked;
        // Turning it ON adopts the current rotor size rather than resizing the craft underneath
        // the user; turning it OFF just hands control back to R max.
        // Turning it ON adopts the rotor the body currently implies, so the craft does not resize
        // under the user; turning it OFF just hands control back to R max.
        if (P.rotorLed && CROWNISH(P.rotorType)){
            try { const L0 = computeLayout(P); if (L0.rCrown > 0) P.impTipD = Math.round(2*L0.rCrown); } catch(err){}
        }
        syncSliders(); rebuild();
    };
    {
        const ss = document.getElementById('stern-sel');
        if (ss){ ss.value = P.sternSel; ss.onchange = e => applySternMotor(e.target.value); }
    }
    P.sternOn = true;   // the stern stage IS the second half of this engine — not optional here
    document.getElementById('aug-tog').checked = P.augOn;
    document.getElementById('aug-tog').onchange = e => { P.augOn = e.target.checked; rebuild(); };
    document.getElementById('mat-sel').value = P.mat;
    document.getElementById('mat-sel').onchange = e => { P.mat = e.target.value; rebuild(); };
    document.getElementById('flow-tog').checked = P.flowOn;
    document.getElementById('flow-tog').onchange = e => { P.flowOn = e.target.checked; if (FLOW.pts) FLOW.pts.visible = P.flowOn; };
    document.getElementById('flow-n').value = P.parcels;
    document.getElementById('flow-n-val').textContent = P.parcels;
    document.getElementById('flow-n').oninput = e => { P.parcels = parseInt(e.target.value); document.getElementById('flow-n-val').textContent = P.parcels; initFlow(); };
    document.getElementById('out-tog').checked = P.outrunner;
    document.getElementById('out-tog').onchange = e => { P.outrunner = e.target.checked; rebuild(); };
    // A2212 pick also scales the airframe up (it was a whole-craft preset before)
    document.getElementById('motor-sel').onchange = e => {
        if (e.target.value === 'a2212' && P.ductD < 100)
            Object.assign(P, { ductD: 132, throatD: 80, coneH: 40, rMax: 95, bodyL: 340, slotZ: 110, slotGap: 14, strutN: 3, strutT: 3.2, strutH: 24, wall: 1.6, payloadG: 165, powerW: 80 });   // the A2212 preset scales the whole airframe; its power budget comes with it
        applyMotor(e.target.value);
    };
    // ── bench sim section ──
    // Hand-built rather than added to SECTIONS: those sliders call rebuild(), which re-runs
    // buildBody and the mesh audit. Throttle changes no geometry, so dragging it through a rebuild
    // per frame would stall the very loop it is meant to drive. These controls only re-solve the sim.
    {
        const ssec = document.createElement('div'); ssec.className = 'section';
        ssec.innerHTML = '<div class="section-hdr">Bench sim (live)</div><div class="section-body">'
            + '<div class="toggle-row"><label>Power on</label><label class="toggle"><input type="checkbox" id="sim-tog"><span></span></label></div>'
            + '<div class="toggle-row"><label>Tunnel mode (held)</label><label class="toggle"><input type="checkbox" id="sim-tun"><span></span></label></div>'
            + '<div class="param-row"><label>Throttle</label><input type="range" id="sim-thr" min="0" max="100" step="1"><span class="val" id="sim-thr-val">0</span><span class="unit">%</span></div>'
            + '<div class="param-row"><label>Motor \u03b7</label><input type="range" id="sim-eta" min="0.15" max="0.95" step="0.01"><span class="val" id="sim-eta-val">0.62</span><span class="unit"></span></div>'
            + '<div class="param-row"><label>Body Cd</label><input type="range" id="sim-cd" min="0.05" max="2.5" step="0.05"><span class="val" id="sim-cd-val">0.9</span><span class="unit"></span></div>'
            + '<div class="param-row"><label>Stern load</label><input type="range" id="sim-sd" min="-0.9" max="1.5" step="0.05"><span class="val" id="sim-sd-val">0</span><span class="unit">brake\u2194drive</span></div>'
            + '<div class="param-row"><label>Beat coupling</label><input type="range" id="sim-bk" min="0" max="0.95" step="0.05"><span class="val" id="sim-bk-val">0.3</span><span class="unit"></span></div>'
            + '<div class="param-row"><label>Gust</label><input type="range" id="sim-gust" min="0" max="12" step="0.5"><span class="val" id="sim-gust-val">0</span><span class="unit">m/s</span></div>'
            + '<div class="param-row"><label>Gust period</label><input type="range" id="sim-gustt" min="0.5" max="15" step="0.5"><span class="val" id="sim-gustt-val">4</span><span class="unit">s</span></div>'
            + '<canvas id="sim-chart"></canvas>'
            + '<div id="sim-out"></div>'
            + '<div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap"><button id="sim-reset" class="secondary sbtn">reset run</button>'
            + '<button id="sim-drop" class="secondary sbtn">drop test</button></div>'
            + '<div class="hint">Throttle spans 0 to the highest rpm the power budget can actually deliver (<b id="sim-ceil"></b>) \u2014 NOT the motor\u2019s KV\u00d7V ceiling, which lies past the point where the crown pins at the budget and extra rpm starts costing thrust. Airspeed is INTEGRATED, not looked up: thrust accelerates the craft, drag builds with v\u00b2, and it settles where they meet \u2014 and that airspeed is the same headwind the ram model already consumes, so the stern stage starts generating as the craft speeds up. <b>Tunnel mode</b> holds the craft in a jig and blows air past it at the level-flight speed \u2014 gravity and altitude suspended, forces still reported \u2014 which is the forward-speed question kept separate from the vertical one. Green is altitude, blue climb rate, amber the gust, red electrical draw; dashed lines hold each peak. <b>The craft weathercocks</b>, so air enters the FRONT intake whichever way it travels \u2014 falling, it turns over and goes down nose-first. There are two ways in: the front intake ahead of the crown, and the SIDE SLOT behind the crown but ahead of the stern screw. The slot only breathes when the stern screw pulls more than the crown delivers; that makes the inter-rotor volume sub-ambient and unloads the crown, which is the whole control mechanism. Set <b>Stern RPM</b> away from 0 to drive the two ends independently and watch <b>stern / crown</b>.</div>'
            + '</div>';
        const hdr2 = ssec.querySelector('.section-hdr');
        hdr2.onclick = ()=>hdr2.classList.toggle('collapsed');
        root.appendChild(ssec);
        const bind = (id, key, lo, hi, dec) => {
            const el = ssec.querySelector('#' + id), lab = ssec.querySelector('#' + id + '-val');
            el.value = P[key];
            if (Number.isFinite(+el.value) && +el.value !== P[key]) P[key] = +el.value;   // slider is the authority
            lab.textContent = (dec !== undefined) ? (+el.value).toFixed(dec) : el.value;
            el.oninput = ()=>{
                P[key] = parseFloat(el.value);
                lab.textContent = (dec !== undefined) ? P[key].toFixed(dec) : el.value;
                SIM.nextSolve = 0; simResolveTargets(); simRender();
            };
        };
        bind('sim-thr', 'simThrottle', 0, 100);
        bind('sim-eta', 'simEta', 0.15, 0.95, 2);
        bind('sim-cd', 'simCd', 0.05, 2.5, 2);
        bind('sim-sd', 'simSternDrive', -0.9, 1.5, 2);
        bind('sim-bk', 'simBeatK', 0, 0.95, 2);
        bind('sim-gust', 'simGust', 0, 12, 1);
        bind('sim-gustt', 'simGustT', 0.5, 15, 1);
        const tog = ssec.querySelector('#sim-tog');
        tog.checked = !!P.simOn;
        tog.onchange = e => { P.simOn = e.target.checked; SIM.nextSolve = 0; simResolveTargets(); simRender(); };
        ssec.querySelector('#sim-reset').onclick = resetSimRun;
        // Skips the settling transient: useful when you want the STEADY numbers at a throttle
        // setting without waiting out the acceleration.
        const tun = ssec.querySelector('#sim-tun');
        tun.checked = !!P.simTunnel;
        tun.onchange = e => {
            P.simTunnel = e.target.checked;
            SIM.vz = 0; SIM.alt = 0; SIM.landed = !P.simTunnel;
            SIM.nextSolve = 0; SIM.solveClock = 0;
            simResolveTargets(); simRender();
        };
        // DROP TEST: the gravity-capture case in one click — lift it, cut the power, and watch what
        // the stern screw takes back on the way down.
        ssec.querySelector('#sim-drop').onclick = ()=>{
            P.simTunnel = false;                                  // a drop needs vertical freedom
            const tt = document.getElementById('sim-tun'); if (tt) tt.checked = false;
            SIM.alt = 50; SIM.vz = 0; SIM.landed = false;
            P.simOn = false;
            const t = document.getElementById('sim-tog'); if (t) t.checked = false;
            simResolveTargets(); simRender();
            setStatus('drop test: released from 50 m with the power off — watch captured J');
        };
        // NOT solved here: buildControls runs before the boot reconciliation re-solves P.rMax, and
        // the knee is strongly rMax-sensitive. The first solve happens after that block instead.
    }
    // optimizer section
    const osec = document.createElement('div'); osec.className = 'section';
    osec.innerHTML = '<div class="section-hdr">Optimizer — thrust / weight</div><div class="section-body">' +
        '<div class="param-row"><label>Optimize for</label><select id="opt-goal"><option value="tw">thrust / weight (one point)</option><option value="window">operating window (a range)</option></select></div>' +
        '<div class="param-row"><label>Window target</label><input type="range" id="opt-win" min="4" max="40" step="1" value="12"><span class="val" id="opt-win-val">12</span><span class="unit">m/s</span></div>' +
        '<div class="param-row"><label>T/W target</label><input type="range" id="opt-tw" min="1" max="2" step="0.05" value="1.25"><span class="val" id="opt-tw-val">1.25</span><span class="unit"></span></div>' +
        '<div class="param-row"><label>Min suction</label><input type="range" id="opt-suct" min="0" max="60" step="5" value="0"><span class="val" id="opt-suct-val">0</span><span class="unit">%</span></div>' +
        '<div class="param-row"><label>Iterations</label><input type="range" id="opt-iters" min="200" max="10000" step="200" value="1000"><span class="val" id="opt-iters-val">1000</span><span class="unit"></span></div>' +
        '<div class="param-row"><button id="btn-opt" style="flex:1;background:var(--accent);color:#fff;border:none;border-radius:4px;padding:6px;font-size:11px;font-weight:600;cursor:pointer">Maximize T/W</button>' +
        '<button id="btn-opt-stop" style="background:var(--card);color:var(--text);border:1px solid var(--border);border-radius:4px;padding:6px 10px;font-size:11px;cursor:pointer">Stop</button></div>' +
        '<div class="hint" id="opt-status">idle</div>' +
        '<div class="hint" id="opt-best" style="color:#9db8e8">—</div>' +
        '<div class="hint">Holds your bought hardware fixed (both cans, power budget, payload) and searches everything printed: body (length, R max, wall, nose fullness, slot, duct, throat, cone), struts (count/thickness/height), the augmentor when ON, the nose rotor\u2019s geometry + RPM, and the whole stern stage — screw RPM, tip \u2300, blade count and tip clearance. With <b>Rotor leads</b> on, R max drops out of the search and is solved from the rotor \u2300 instead. Candidates are accepted only if they raise ZERO warnings — what the optimizer applies is what you print. Objective: climb to the <b>T/W target</b> (1.25 flies with margin), then spend everything above it on suction share — the most kenodyne craft that still flies. <b>Min suction</b> remains a hard floor.</div>' +
        '<div id="opt-ui"></div>' +
        '</div>';
    root.appendChild(osec);
    const rsec = document.createElement('div'); rsec.className = 'section';
    rsec.innerHTML = '<div class="section-hdr">Saved device</div><div class="section-body">' +
        '<div class="param-row"><button id="btn-reset-settings" style="flex:1;background:var(--card);color:var(--text);border:1px solid var(--border);border-radius:4px;padding:6px;font-size:11px;font-weight:600;cursor:pointer">Reset to factory defaults</button></div>' +
        '<div class="hint">Every change is saved to this browser and restored on reload. Reset forgets the saved device and reloads the stock configuration.</div>' +
        '</div>';
    root.appendChild(rsec);
    document.getElementById('btn-reset-settings').onclick = resetDevice;
    document.getElementById('btn-opt').onclick = runOpt;
    document.getElementById('btn-opt-stop').onclick = ()=>{ OPT.stop = true; };
    document.getElementById('opt-iters').value = P.optIters; document.getElementById('opt-iters-val').textContent = P.optIters;
    document.getElementById('opt-suct').value = P.minSuction; document.getElementById('opt-suct-val').textContent = P.minSuction;
    document.getElementById('opt-tw').value = P.twTarget; document.getElementById('opt-tw-val').textContent = P.twTarget.toFixed(2);
    document.getElementById('opt-iters').oninput = e => { P.optIters = parseInt(e.target.value); document.getElementById('opt-iters-val').textContent = P.optIters; };
    document.getElementById('opt-suct').oninput = e => { P.minSuction = parseInt(e.target.value); document.getElementById('opt-suct-val').textContent = P.minSuction; };
    document.getElementById('opt-tw').oninput = e => { P.twTarget = parseFloat(e.target.value); document.getElementById('opt-tw-val').textContent = P.twTarget.toFixed(2); };
    document.getElementById('opt-goal').value = P.optGoal || 'tw';
    document.getElementById('opt-goal').onchange = e => { P.optGoal = e.target.value; };
    document.getElementById('opt-win').value = P.winTarget; document.getElementById('opt-win-val').textContent = P.winTarget;
    document.getElementById('opt-win').oninput = e => { P.winTarget = parseInt(e.target.value); document.getElementById('opt-win-val').textContent = P.winTarget; };
}
function resetDevice(){
    if (!confirm('Forget the saved device and reload factory defaults?')) return;
    try { localStorage.removeItem(PSTORE); } catch(e){}
    location.reload();
}
// ───────────── Export ─────────────
function exportPart(which){
    {   // refuse before doing any work — an empty download is worse than an error
        const probe = buildBody(P, computeLayout(P))
            .filter(p => p.name === which || (which === 'nose' && p.name === 'nose-support'));
        if (!probe.length || !probe.some(p => p.solids.length)){
            setStatus('⚠ nothing to export: "' + which + '" is not in the current build — switch it on first');
            return;
        }
    }
    setStatus('Building STL — merging solids into one body…');
    requestAnimationFrame(()=>{ try {
        const L = computeLayout(P);
        const parts = buildBody(P, L).filter(p => p.name === which || (which === 'nose' && p.name === 'nose-support'));
        if (which === 'stern')   // export INVERTED (exhaust-up): the flared flank becomes an inward-leaning dome (support-free) and the ramp WORKING faces print as clean top surfaces instead of scarred overhangs
            for (const p of parts) for (const s of p.solids)
                for (let i = 0; i < s.V.length; i += 3){ s.V[i+1] = -s.V[i+1]; s.V[i+2] = -s.V[i+2]; }
        // drop the part to the bed (its own lowest feature at z = 0) and centre it in x/y
        let minZ = Infinity, mnX = 1e9, mxX = -1e9, mnY = 1e9, mxY = -1e9;
        for (const p of parts) for (const s of p.solids)
            for (let i = 0; i < s.V.length; i += 3){
                if (s.V[i] < mnX) mnX = s.V[i];
                if (s.V[i] > mxX) mxX = s.V[i];
                if (s.V[i+1] < mnY) mnY = s.V[i+1];
                if (s.V[i+1] > mxY) mxY = s.V[i+1];
                if (s.V[i+2] < minZ) minZ = s.V[i+2];
            }
        if (isFinite(minZ)){
            const cx = (mnX + mxX)/2, cy = (mnY + mxY)/2;
            for (const p of parts) for (const s of p.solids)
                for (let i = 0; i < s.V.length; i += 3){ s.V[i] -= cx; s.V[i+1] -= cy; s.V[i+2] -= minZ; }
        }
        // UNION FIRST, then export the merged body. validateParts does the boolean
        // (and caches it on each part), so the STL is exactly what was audited.
        const bad = validateParts(parts, { csg: { budgetMs: 30000, totalMs: 90000, maxTris: 400000 } });
        const csgNote = parts.map(p => {
            const U = p.csg;
            if (!U) return p.name + ': no CSG';
            if (!U.ok) return p.name + ': NOT unioned — ' + U.reason + ' (' + p.solids.length + ' loose solids exported)';
            return p.name + ': ' + p.solids.length + ' solids → ' + (p.csgAudit ? p.csgAudit.shells + ' shell' : '?')
                + ', ' + U.tin.toLocaleString() + '→' + U.tout.toLocaleString() + ' tris, ' + Math.round(U.ms) + ' ms'
                + ' (T-junctions repaired ' + U.repaired + ', seams stitched ' + U.stitched + ', coincident faces dropped ' + U.dropped + ')';
        }).join(' · ');
        console.log('CSG · ' + csgNote);
        const rawTris = parts.reduce((n,p)=>n + p.solids.reduce((m,s)=>m + s.I.length/3, 0), 0);
        const rawSolids = parts.reduce((n,p)=>n + p.solids.length, 0);
        for (const p of parts) if (p.csg && p.csg.ok) p.solids = [p.csg.mesh];
        const { buf, triCount } = buildSTLBuffer(parts, 0);
        const d = new Date(), rev = (d.getMonth()+1).toString().padStart(2,'0') + d.getDate().toString().padStart(2,'0') + '-' + d.getHours().toString().padStart(2,'0') + d.getMinutes().toString().padStart(2,'0');
        downloadBlob(new Blob([buf], { type: 'application/octet-stream' }),
            'kenodyne-' + which + '-' + P.ductD + 'duct-' + P.throatD + 'throat-r' + rev + '.stl');
        const unionOk = parts.every(p => p.csg && p.csg.ok);
        const shells = parts.reduce((n,p)=>n + (p.csgAudit ? p.csgAudit.shells : 0), 0);
        // A union looks identical in a mesh viewer — the outer surface is unchanged by
        // definition. The numbers are the only visible proof, so state them: solids in,
        // shells out, and the triangle count, which rises because the boolean splits
        // every face it clips.
        const unionTag = unionOk
            ? ' · UNIONED: ' + rawSolids + ' overlapping solids → ' + shells + ' closed shell' + (shells === 1 ? '' : 's')
              + ' · ' + rawTris.toLocaleString() + ' → ' + triCount.toLocaleString() + ' tris'
            : ' · NOT UNIONED — ' + parts.filter(p => !(p.csg && p.csg.ok)).map(p => p.name + ': ' + (p.csg ? p.csg.reason : '?')).join('; ') + ' — exported as ' + rawSolids + ' overlapping solids for the slicer to fuse';
        setStatus(bad.length
            ? 'Exported ' + which + unionTag + ' — BUT: ' + bad.join(' · ')
            : 'Exported ' + which + unionTag + ' · print-check passed' + (which === 'stern' ? ' \u00b7 print AS IMPORTED (exhaust-up) \u2014 NO supports of any kind' : ''));
    } catch(e){ console.error('export failed:', e); setStatus('EXPORT ERROR: ' + e.message); } });
}
document.getElementById('btn-stl-stern').onclick = ()=>exportPart('stern');
document.getElementById('btn-stl-aug').onclick = ()=>{ if (!P.augOn){ setStatus('Augmentor is OFF — enable the toggle first'); return; } exportPart('aug'); };
document.getElementById('btn-stl-nose').onclick = ()=>exportPart('nose');
document.getElementById('btn-stl-cap').onclick = ()=>exportPart('nose-cap');
document.getElementById('btn-stl-disc').onclick = ()=>exportPart('disc');
document.getElementById('btn-stl-disc-stern').onclick = ()=>exportPart('disc-stern');   // a DIFFERENT part now: each can has its own bolt circle
document.getElementById('btn-stl-stern-rotor').onclick = ()=>{
    const L0 = computeLayout(P);
    // The screw runs DOWN the cone's open interior on purpose now, conforming to its
    // wall with 0.9 mm tip clearance — so "is it inside the cone" is no longer the
    // question. What matters is that there is length to wrap a flight around.
    if (L0.zSternHub !== undefined && L0.zSternHub < 6){
        setStatus('BLOCKED: the stern screw has only ' + L0.zSternHub.toFixed(1) + ' mm of exhaust to work in — raise Slot Z or shorten the cone.');
        return;
    }
    exportPart('stern-rotor');
};
document.getElementById('btn-stl-crown').onclick = ()=>exportPart('crown');
document.getElementById('msg-toggle').onclick = ()=>{
    const m = document.getElementById('msgs');
    m.classList.toggle('collapsed');
    document.getElementById('msg-toggle').textContent = m.classList.contains('collapsed') ? 'notes ▾' : 'notes ▴';
    // Expanding the notes grows the toolbar, which lowers the readout's ceiling. Called directly
    // rather than left to the ResizeObserver: observer callbacks are delivered with the rendering
    // steps, so they are throttled whenever the page is not visible.
    fitReadout();
};
document.getElementById('btn-readme').onclick = ()=>{
    downloadBlob(new Blob([buildReadme(computeLayout(P))], { type: 'text/plain' }), 'kenodyne-README.txt');
};
document.getElementById('btn-reset-params').onclick = resetDevice;
document.getElementById('btn-explode').onclick = () => setExploded((P.explode || 0) <= 0.5);
syncExplodeUI();
function setRowValue(inp, val, k){
    inp.value = P[k];
    if (Number.isFinite(+inp.value) && +inp.value !== P[k]) P[k] = +inp.value;
    if (val) val.textContent = inp.value;
}
// ── shared-UI helpers ──
// Stable element id for a param row, matching the id scheme buildControls assigns
// ('f-' + key). The diag panel's jump uses this to scroll the offending slider.
export function paramElementId(path){ return 'f-' + path; }
// The shared 'reset run' action (cockpit R key and the bench-sim button): the whole
// sim reset is simReset(); extracted so external callers do not reach into the button.
export function resetSimRun(){ simReset(); }
// Rotor-led reconciliation, in ONE place. It was previously inlined in the Rotor ⌀ handler and
// half-duplicated in a one-time boot seed — and once rotorLed lived in the saved device the seed
// stopped firing, so boot reconciled NOTHING and the panel's rotor ⌀ could disagree with the
// rotor actually built. Every caller now uses this identical rule.
// Keeps the Stern rotor ⌀ slider showing the diameter that is actually built when the bore, not
// the slider, is the limit.
function syncSternTip(){
    if (P.sternFill === false) return;
    try { const L = computeLayout(P);
        if (L.rSternTip > 0){ const d = Math.round(2*L.rSternTip); if (d !== P.sternTipD) P.sternTipD = d; }
    } catch(e){}
}
function applyRotorLed(opts){
    if (!(P.rotorLed !== false && CROWNISH(P.rotorType))) return null;
    const f = fitBodyToRotor();
    if (!f) return null;
    // A requested ⌀ the dome cannot close around does not exist: adopt what was achieved rather
    // than leaving a slider that lies about the geometry.
    if (f.stuck) P.impTipD = Math.round(2*f.rCrown);
    if (opts && opts.quiet !== true && f.stuck)
        setStatus('rotor ⌀ limited to ' + (2*f.rCrown).toFixed(0) + ' mm — R max is at its '
            + f.rMax.toFixed(0) + ' mm floor and the dome cannot close tighter');
    syncSliders();
    return f;
}
function syncSliders(){
    document.querySelectorAll('#controls input[type=range]').forEach(inp => {
        const row = inp.closest('.param-row');
        if (!row || !row.querySelector('.val')) return;
        for (const [t, rows] of SECTIONS) for (const [k, label] of rows)
            if (row.querySelector('label') && row.querySelector('label').textContent === label)
                setRowValue(inp, row.querySelector('.val'), k);
    });
}
// ───────────── Optimizer — maximize thrust/weight ─────────────
const OPT = { running: false, stop: false };
// Live-UI hooks the shared optimizer panel plugs into. iterHook fires from the runOpt
// search loop with (bestScore, infeasible); appliedHook fires at the site where runOpt
// copies the winning candidate into P with (P-before, P-after).
let iterHook = null;
let appliedHook = null;
export function setIterHook(fn){ iterHook = fn; }
export function setAppliedHook(fn){ appliedHook = fn; }
const OPT_VARS = [
    { k:'bodyL',  lo:70,  hi:420, step:8 },
    { k:'rMax',   lo:10,  hi:110, step:2 },
    { k:'wall',   lo:0.8, hi:2.4, step:0.1 },
    { k:'noseP',  lo:1.0, hi:1.8, step:0.05 },
    { k:'slotZ',  lo:30,  hi:160, step:3 },
    { k:'slotGap',lo:4,   hi:20,  step:0.5 },
    { k:'ductD',  lo:48,  hi:175, step:2 },
    { k:'throatD',lo:22,  hi:150, step:2 },
    { k:'coneH',  lo:10,  hi:60,  step:2 },
    { k:'augD',   lo:30,  hi:160, step:2, ifAug: true },
    { k:'augLen', lo:10,  hi:80,  step:2, ifAug: true },
    // struts — printed mass + stiffness, always searchable
    { k:'strutN', lo:3,   hi:7,   step:1 },
    { k:'strutT', lo:1.8, hi:3.5, step:0.1 },
    { k:'strutH', lo:8,   hi:20,  step:1 },
    // rotor geometry — searched only for the active rotor type (printed, not bought)
    { k:'impTipD',   lo:16,  hi:150, step:2,   ifRotor:'imp crown regen' },
    { k:'crownStages',lo:1,  hi:5,   step:1,   ifRotor:'crown regen' },
    { k:'crownExt',  lo:0,   hi:90,  step:2,   ifRotor:'crown regen' },
    { k:'crownWrap', lo:30,  hi:720, step:10,  ifRotor:'crown regen' },
    { k:'impBladeN', lo:2,   hi:13,  step:1,   ifRotor:'imp crown regen' },
    { k:'impBeta',   lo:18,  hi:45,  step:1,   ifRotor:'imp crown regen' },
    { k:'impB2',     lo:3,   hi:15,  step:0.5, ifRotor:'imp crown regen' },
    { k:'impRpm',    lo:3000,hi:45000,step:500, ifRotor:'imp crown regen' },
    { k:'eggClear',  lo:1.0, hi:1.5, step:0.1, ifStern: true },
    // ── stern stage ── searched only when it is switched on. Stern RPM is the lever the
    // generator match actually depends on: it sets the screw pitch, and pitch sets the
    // back-EMF the pack gates on. Without it in here the optimizer could see the
    // "cannot charge" warning and have no way to act on it.
    { k:'sternRpm',   lo:6000, hi:50000, step:500, ifStern: true },
    { k:'sternTipD',  lo:20,   hi:120,   step:2,   ifStern: true },
    { k:'sternBladeN',lo:2,    hi:11,    step:1,   ifStern: true },
];
// augmentor dims only searched when the augmentor is ON; rotor dims only for the active rotor
const ROTOR_LED = ()=> P.rotorLed !== false && CROWNISH(P.rotorType);
const optVarsActive = ()=> OPT_VARS.filter(v => (!v.ifAug || P.augOn)
    && (!v.ifStern || (P.sternOn && P.rotorType === 'regen'))
    // When the rotor leads, R max is DERIVED from the rotor ⌀ — searching both would let the
    // optimizer propose a pair the solver immediately overwrites, wasting most of its evals.
    && !(v.k === 'rMax' && ROTOR_LED())
    && (!v.ifRotor || v.ifRotor.includes(P.rotorType)));
// the optimizer only accepts WARNING-FREE candidates — whatever it applies
// never needs hand-fixing afterwards
function estMassG(L){
    const parts = buildBody(P, L);
    let mass = 0;
    for (const p of parts){
        let vol = 0;
        for (const s of p.solids) vol += Math.abs(solidVolume(s));
        if (p.name !== 'nose-support')
            mass += vol*1e-3*matRho()*1e-3*(p.name==='nose' && P.vaseMode ? 0.55 : 1);
    }
    return mass + P.payloadG;
}
function optEval(cand){
    const save = {};
    for (const v of optVarsActive()){ save[v.k] = P[v.k]; P[v.k] = cand[v.k]; }
    // Same coupling the sliders apply: with the rotor leading, R max is solved around the
    // candidate's rotor ⌀ before anything is scored. rMax has to be saved separately because it
    // is no longer one of the searched vars.
    const saveRMax = P.rMax;
    if (ROTOR_LED()) fitBodyToRotor();
    let out = null;
    try {
        const L = computeLayout(P);
        const massG = estMassG(L);
        const tw = L.propTEffG/massG;
        const winLo = L.vWindowLo || 0, winHi = L.vWindowHi || 0;
        // TWO OBJECTIVES.
        // 'tw'     — satisficing on thrust: climb T/W to the flight target, then spend
        //            every further gain on suction share. A single-point optimum.
        // 'window' — optimize for a RANGE of operating conditions: the band between the
        //            speed where the stern stage covers the nose draw and the speed where
        //            net thrust dies. Inside it the machine regenerates; outside it it is
        //            energy-hungry. When the window is empty the score is the negative
        //            GAP, so the search can still climb toward closing it instead of
        //            sitting blind on a wall of equally-worthless candidates.
        let base;
        if (P.optGoal === 'window'){
            const lo = L.vWindowLo, hi = L.vWindowHi;
            if (!(lo > 0) || !(hi > 0)) base = -1000;
            else if (hi > lo){
                const w = hi - lo;
                // width first, then reward a LOWER entry speed (cheaper to reach the band)
                base = 100 + Math.min(w, P.winTarget)*10 + Math.max(0, w - P.winTarget) + Math.max(0, 60 - lo)*0.05;
            } else base = -(lo - hi);         // negative gap: smaller gap scores higher
        } else base = tw < P.twTarget ? tw : P.twTarget + L.suctionShare + tw*1e-3;
        const nBad = Array.isArray(L.diags) ? L.diags.filter(d => d.severity !== 'info').length : L.warn.length;
        const blockFree = Array.isArray(L.diags) ? !hasBlock(L.diags) : nBad === 0;
        let feasible = blockFree && L.suctionShare*100 >= P.minSuction
            && (P.optGoal !== 'window' || (L.vWindowLo > 0 && L.vWindowHi > L.vWindowLo));
        // Only now, on a candidate that would otherwise be ACCEPTED, pay for the mesh test.
        // Without this the search converges happily on parts that cannot be assembled.
        // null, not 0: both clash tests sit behind the feasibility gate as a cost optimisation, so a
        // candidate rejected on a layout warning is never geometrically checked. Reporting 0 there
        // would claim a clean result that was never measured.
        let foulCells = null;
        if (feasible){
            try {
                const built = buildBody(P, L);
                // Warnings raised by the BUILD itself (the dome register band, a trimmed cartridge rim)
                // do not exist until the meshes do. The layout gate above only catches them because
                // estMassG happens to build first — an ordering no future edit should have to preserve,
                // so the gate is re-applied here against the build that is actually being audited.
                if (!blockFree) feasible = false;
                for (const row of auditJoint(P, L, built)){
                    if (row.indexOf('FAIL') !== 0) continue;
                    feasible = false;
                    L.warn.push('JOINT ' + row.slice(6));
                }
                const sc = sternConeClash(built);
                if (sc.cells > 0){
                    feasible = false;
                    L.warn.push('STERN SCREW RUBS THE DUCT WALL at z ' + sc.zLo.toFixed(1) + '–' + sc.zHi.toFixed(1)
                        + ' mm, r ' + sc.rLo.toFixed(1) + '–' + sc.rHi.toFixed(1) + ' mm (' + sc.cells
                        + ' cells) — the flight tip is inside the duct wall');
                }
                const fc = rotorNoseClash(built, P, L);
                foulCells = fc.cells || 0;   // measured, so a real count
                if (foulCells > 0){
                    feasible = false;
                    L.warn.push('ROTOR FOULS THE NOSE — swept rotor ⌀' + (2*fc.rTip).toFixed(0)
                        + ' and nose material share r ' + fc.rLo.toFixed(1) + '–' + fc.rHi.toFixed(1)
                        + ' mm, z ' + fc.zLo.toFixed(1) + '–' + fc.zHi.toFixed(1) + ' mm ('
                        + foulCells + ' cells) — these two STLs cannot be assembled');
                }
            } catch(e){ feasible = false; L.warn.push('interference check threw: ' + e.message); }
        }
        // infeasible candidates stay comparable (the search can WALK through
        // warning territory) but always score below every feasible one
        const score = feasible ? 1000 + base
            : base - 3*nBad - 5*Math.max(0, P.minSuction/100 - L.suctionShare);
        out = { tw, massG, suction: L.suctionShare, warnN: nBad, warns: L.warn.slice(), feasible, score, winLo, winHi, foulCells,
            noseW: L.noseW || 0, bore: L.rFlangeIn || 0, ductD: P.ductD, throatD: P.throatD, rMax: P.rMax, bodyL: P.bodyL,
            sternCharges: L.sternBemf === undefined ? null : L.sternBemf >= L.sternVneed,
            sternCan: L.sternCanName || null, sternV: L.sternBemf || 0, sternRpm: L.sternRpmUsed || 0,
            sternWrap: L.sternWrapDegCalc || 0, sternRegenW: L.sternW || 0 };
    } catch(e){ /* degenerate geometry — reject */ }
    for (const v of optVarsActive()){ P[v.k] = save[v.k]; }
    P.rMax = saveRMax;
    return out;
}
function runOpt(){
    if (OPT.running) return;
    OPT.running = true; OPT.stop = false;
    const stat = document.getElementById('opt-status'), bestEl = document.getElementById('opt-best');
    const rnd = (v)=> v.lo + Math.random()*(v.hi - v.lo);
    const snap = (v, x)=> +clamp(Math.round(x/v.step)*v.step, v.lo, v.hi).toFixed(2);
    let best = null, bestC = null, bestF = null, bestFC = null, evals = 0;
    const cur = {}; for (const v of optVarsActive()) cur[v.k] = P[v.k];
    const r0 = optEval(cur);
    if (r0){ best = r0; bestC = { ...cur }; if (r0.feasible){ bestF = r0; bestFC = { ...cur }; } }
    let restart = 0, step = 0, c = { ...cur }, cScore = r0 ? r0.score : -1;
    const RESTARTS = Math.max(2, Math.round(P.optIters/45)), STEPS = 45;
    function batch(){
        for (let b = 0; b < 8; b++){
            if (OPT.stop || restart >= RESTARTS){ finish(); return; }
            if (step === 0){
                // seed: first restart continues from the overall best; later ones
                // jitter the best FEASIBLE config (staying near the feasible region)
                // with every third restart fully random for coverage
                if (restart % 3 === 2 || (!bestC && !bestFC)){ c = {}; for (const v of optVarsActive()) c[v.k] = snap(v, rnd(v)); }
                else {
                    c = { ...(bestFC || bestC) };
                    if (restart > 0) for (const v of optVarsActive())
                        c[v.k] = snap(v, c[v.k] + (Math.random()*2 - 1)*(v.hi - v.lo)*0.18);
                }
                cScore = -Infinity;
            }
            const t = { ...c };
            const nMut = 1 + Math.floor(Math.random()*3);
            for (let m = 0; m < nMut; m++){
                const AV = optVarsActive(); const v = AV[Math.floor(Math.random()*AV.length)];
                const span = (v.hi - v.lo)*(0.3*(1 - step/STEPS) + 0.04);
                t[v.k] = snap(v, t[v.k] + (Math.random()*2 - 1)*span);
            }
            const r = optEval(t); evals++;
            if (r && r.score > cScore){ cScore = r.score; c = t; }
            if (r && (!best || r.score > best.score)){ best = r; bestC = { ...t }; }
            if (r && r.feasible && (!bestF || r.score > bestF.score)){ bestF = r; bestFC = { ...t }; }
            if (iterHook) iterHook(best ? best.score : -Infinity, best ? !best.feasible : true);
            step++;
            if (step >= STEPS){ step = 0; restart++; }
        }
        stat.textContent = 'restart ' + (restart+1) + '/' + RESTARTS + ' · ' + evals + '/' + P.optIters + ' evals';
        const show = bestF || best;
        if (show && P.optGoal === 'window') bestEl.textContent = !bestF
            ? (best && best.winLo > 0 && best.winHi > 0
                ? 'closing the gap: needs ' + best.winLo.toFixed(0) + ' m/s to generate but dies at ' + best.winHi.toFixed(0) + ' — gap ' + (best.winLo - best.winHi).toFixed(0) + ' m/s'
                : 'searching for a config with any window at all… (' + (best ? best.warnN : '?') + ' warnings)')
            : 'window ' + show.winLo.toFixed(0) + '–' + show.winHi.toFixed(0) + ' m/s (' + (show.winHi - show.winLo).toFixed(0)
              + ' wide / ' + P.winTarget + ' target) · T/W ' + show.tw.toFixed(2) + ' · ' + show.massG.toFixed(0) + ' g';
        else if (show) bestEl.textContent = !bestF
            ? 'searching for a warning-free config… closest has ' + best.warnN + ' warning' + (best.warnN === 1 ? '' : 's') + ' (T/W ' + best.tw.toFixed(2) + ')'
            : show.tw < P.twTarget
            ? 'phase 1 — climbing T/W: ' + show.tw.toFixed(2) + ' / ' + P.twTarget.toFixed(2) + ' target · ' + show.massG.toFixed(0) + ' g'
            : 'phase 2 — target held (T/W ' + show.tw.toFixed(2) + ' ≥ ' + P.twTarget.toFixed(2) + ') · maximizing suction: ' + Math.round(show.suction*100) + '% · ' + show.massG.toFixed(0) + ' g';
        setTimeout(batch, 0);
    }
    function finish(){
        OPT.running = false;
        if (bestFC){
            const optBefore = Object.assign({}, P);
            Object.assign(P, bestFC);
            // RE-SOLVE THE BODY. With the rotor leading, optVarsActive drops rMax from the search
            // because optEval derives it from the candidate's impTipD via fitBodyToRotor — and then
            // restores the old value. So the winning candidate carries a new rotor ⌀ and NO rMax, and
            // applying it without re-solving pairs the new rotor with the OLD body. That is a
            // different machine from the one that was scored: T/W 1.74 became 1.19 on apply, and the
            // mass estimate 79 g became 97 g, because the geometry never followed the rotor.
            applyRotorLed({ quiet: true });
            syncSliders();
            rebuild();
            if (appliedHook) appliedHook(optBefore, Object.assign({}, P));
            // the voxel print-check is far too slow per candidate — run it once on
            // the winner so "what it applies is what you print" stays honest
            const Lap = computeLayout(P);
            const pv = validateParts(buildBody(P, Lap));
            const massAp = estMassG(Lap);
            const twAp = massAp > 0 ? Lap.propTEffG/massAp : 0;
            stat.textContent = P.optGoal === 'window'
                ? 'applied · ' + evals + ' evals · window ' + bestF.winLo.toFixed(0) + '–' + bestF.winHi.toFixed(0) + ' m/s (' + (bestF.winHi - bestF.winLo).toFixed(0) + ' wide) · T/W ' + twAp.toFixed(2) + ' · ' + massAp.toFixed(0) + ' g' + (pv.msgs.length ? ' · ⚠ ' + pv.msgs.length + ' mesh note(s)' : '')
                : (()=>{
                    // Quote what the DEVICE now is, and flag any gap against what was scored. A
                    // status line that only ever repeats the candidate's own numbers cannot reveal
                    // an apply-path bug — which is exactly how the rMax omission stayed invisible.
                    const twNow = twAp;
                    const gap = bestF.tw > 0 ? Math.abs(twNow - bestF.tw)/bestF.tw : 0;
                    return 'applied · ' + evals + ' evals · T/W ' + twNow.toFixed(2)
                        + (gap > 0.02 ? ' (scored ' + bestF.tw.toFixed(2) + ' — the rebuild disagrees; report this)' : '')
                        + (twNow >= P.twTarget ? ' — target met, suction maximized (' + Math.round(bestF.suction*100) + '%)' : ' — below the ' + P.twTarget.toFixed(2) + ' target')
                        + (pv.length ? ' · PRINT-CHECK FAILED: ' + pv.join(' · ') : ' · print-check passed');
                })();
        } else if (P.optGoal === 'window' && best && best.winLo > 0 && best.winHi > 0){
            // IMPOSSIBLE-WITH-THIS-HARDWARE diagnosis. The window closes when the
            // self-sustaining speed drops to the exhaust velocity. Self-sustain goes as
            // cube-root of nose shaft power and inversely with bore, so the two levers
            // are explicit and both are reportable as hardware requirements.
            const eta = 0.7, RHOa = 1.22;
            const kGen = kGenOf(best.bore, eta, RHOa);
            const maxNoseW = kGen*Math.pow(best.winHi, 3);
            const boreNeed = Math.sqrt(best.noseW/(kGenOf(1000, eta, RHOa)*Math.pow(best.winHi, 3)))*1000;
            stat.textContent = 'IMPOSSIBLE with this motor. Best of ' + evals + ' evals: generates from '
                + best.winLo.toFixed(0) + ' m/s but thrust dies at ' + best.winHi.toFixed(0) + ' ' + '—'
                + ' gap ' + (best.winLo - best.winHi).toFixed(0) + ' m/s. It needs EITHER a nose stage drawing '
                + '≤ ' + maxNoseW.toFixed(0) + ' W (you are at ' + best.noseW.toFixed(0) + ' W: a smaller or lower-KV can), '
                + 'OR a ' + '⌀' + (2*boreNeed).toFixed(0) + ' exhaust bore (best found ' + '⌀' + (2*best.bore).toFixed(0)
                + ', which needs Duct ' + '⌀' + ' ~' + (2*boreNeed + 10).toFixed(0) + ' and R max at least ' + (boreNeed + 8).toFixed(0) + ' mm). Cube-root scaling: halving nose watts only buys 21% on entry speed, so the BORE is the lever.';
        } else stat.textContent = (P.optGoal === 'window' ? 'no config with a usable operating window in ' : 'no warning-free candidate found in ') + evals + ' evals — closest had ' + (best ? best.warnN : '?') + ' warnings' + (best && best.warns ? ': ' + best.warns.slice(0, 2).map(w => w.split(' — ')[0].split(':')[0]).join('; ') : '') + '; raise Iterations, or loosen Min suction / hardware';
    }
    stat.textContent = 'searching…';
    batch();
}

// ── shared optimizer UI mount ──
// Mounts the shared optimizer panel into #opt-ui (created by buildControls). The
// module is loaded lazily so a missing ../ui/optimizer-ui.js cannot break the app or
// the build; until it lands the container carries a notice and the built-in run stays
// the only path. evalCandidate clones P + patch so optEval never sees a live reference
// (optEval itself saves/restores the searched vars around every eval).
export async function mountOptUI(){
    const host = document.getElementById('opt-ui');
    if (!host) return;
    try {
        const rel = '../ui/optimizer-ui.js';
        const mod = await import(/* @vite-ignore */ rel);
        if (!mod || typeof mod.mountOptimizerUI !== 'function') throw new Error('no mountOptimizerUI export');
        host.replaceChildren(mod.mountOptimizerUI({
            vars: OPT_VARS.map(v => ({ path: v.k, min: v.lo, max: v.hi })),
            evalCandidate: (patch) => {
                const cand = Object.assign({}, P, patch);   // P is never mutated by the wrapper
                const r = optEval(cand);
                if (!r) return null;
                return { score: r.score, block: !r.feasible };
            },
            noteApplied: (before, after) => {
                // the panel changed the live device: re-solve the derived geometry, then
                // forward into the same hook runOpt's apply site uses
                applyRotorLed({ quiet: true });
                syncSliders();
                rebuild();
                if (appliedHook) appliedHook(before, after);
            },
            noteIteration: (score, blocked) => { if (iterHook) iterHook(score, blocked); },
        }));
    } catch (e) {
        const note = document.createElement('div');
        note.className = 'hint';
        note.textContent = 'optimizer UI (../ui/optimizer-ui.js) unavailable: ' + (e && e.message ? e.message : e);
        host.replaceChildren(note);
    }
}

export { applyMotor, fitSternStack, applySternMotor, SECTIONS, buildControls, exportPart, setRowValue, syncSternTip, applyRotorLed, syncSliders, resetDevice, OPT, OPT_VARS, ROTOR_LED, optVarsActive, estMassG, optEval, runOpt };
