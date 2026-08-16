// KENODYNE drone controller — full 3D. A small neural-net policy (policy.js) is trained online
// against the flight3d simulator and rendered by the render3d view. Training runs continuously
// in the background, tracks its own loss (TD error), and auto-deploys once it beats the heuristics.
import { newState3, stepSimC3, heuristicC3, EMAX } from './flight3d.js';
import { sunFrac, hazards } from './world3d.js';
import * as P from './policy.js';
import { initView } from './render3d.js';

const clamp = (x, a, b)=> x<a?a:(x>b?b:x);

// ───────────── live flight state ─────────────
let mode = 'heuristic';
let gust = 2.5;
let timeScale = 1;
let paused = false;
const simDt = 0.1;
let fly = newState3();

// ───────────── continuous training ─────────────
const TRAIN = { ep: 0, eps: 0.9, best: -Infinity, hist: [], tdHist: [], eval: [], deployed: false };
let heurBaseline = -Infinity;

function drawCurve(){
    const cv = document.getElementById('curve'), c = cv.getContext('2d');
    c.fillStyle = '#0d0d1a'; c.fillRect(0, 0, cv.width, cv.height);
    if (!TRAIN.hist.length) return;
    const n = TRAIN.hist.length;
    let mn = 0, mx = 1;
    for (const v of TRAIN.hist){ mn = Math.min(mn, v); mx = Math.max(mx, v); }
    for (const p of TRAIN.eval){ mn = Math.min(mn, p.v); mx = Math.max(mx, p.v); }
    const y = v => cv.height - ((v - mn)/((mx - mn) || 1))*cv.height*0.86 - cv.height*0.06;
    // episode reward — the noisy training trace
    c.strokeStyle = '#40b860'; c.lineWidth = 1;
    c.beginPath();
    for (let i = 0; i < n; i++){
        const x = i/(n - 1)*cv.width;
        i ? c.lineTo(x, y(TRAIN.hist[i])) : c.moveTo(x, y(TRAIN.hist[i]));
    }
    c.stroke();
    // greedy-policy evaluation — the clean "how well is it learning" line
    if (TRAIN.eval.length > 1){
        c.strokeStyle = '#3399ff'; c.lineWidth = 2;
        c.beginPath();
        TRAIN.eval.forEach((p, i)=>{
            const x = p.ep/TRAIN.ep*cv.width;
            i ? c.lineTo(x, y(p.v)) : c.moveTo(x, y(p.v));
        });
        c.stroke();
        c.fillStyle = '#3399ff';
        for (const p of TRAIN.eval){
            c.beginPath(); c.arc(p.ep/TRAIN.ep*cv.width, y(p.v), 2.2, 0, Math.PI*2); c.fill();
        }
    }
    // TD error (the loss) — own scale, shrinks as the value function converges
    if (TRAIN.tdHist.length > 1){
        let tmx = 0.001;
        for (const v of TRAIN.tdHist) tmx = Math.max(tmx, v);
        c.strokeStyle = '#ff8833'; c.lineWidth = 1;
        c.beginPath();
        for (let i = 0; i < TRAIN.tdHist.length; i++){
            const x = i/(TRAIN.tdHist.length - 1)*cv.width;
            const yy = cv.height - (TRAIN.tdHist[i]/tmx)*cv.height*0.38 - cv.height*0.04;
            i ? c.lineTo(x, yy) : c.moveTo(x, yy);
        }
        c.stroke();
    }
    c.font = '10px system-ui';
    c.fillStyle = '#40b860'; c.fillText('— episode reward (J/s)', 4, 12);
    c.fillStyle = '#3399ff'; c.fillText('— greedy policy (J/s)', 4, 24);
    c.fillStyle = '#ff8833'; c.fillText('— TD error δ (loss)', 4, 36);
    c.fillStyle = '#6f6f8c';
    c.fillText('best ' + TRAIN.best.toFixed(1) + ' J/s', cv.width - 86, 12);
}

function autoTrain(){
    // 2 episodes per tick, then yield — continuous, non-blocking, runs forever
    for (let k = 0; k < 2; k++){
        const s = newState3();
        let R = 0, steps = 0;
        while (!s.dead && steps < 4000){
            const ctrl = P.actC3(s, gust, true, TRAIN.eps);   // factored controls — the net flies each one
            const sPre = { ...s };                       // stepSimC3 mutates in place
            const r = stepSimC3(s, ctrl, simDt, gust);
            P.learnC3(sPre, ctrl, r*6, s, gust);         // amplified learning signal
            steps++; R += s.lastERate*simDt;
        }
        TRAIN.ep++;
        TRAIN.eps = Math.max(0.08, TRAIN.eps*0.992);
        TRAIN.hist.push(R/(steps || 1));
        if (R/(steps || 1) > TRAIN.best) TRAIN.best = R/(steps || 1);
        TRAIN.tdHist.push(P.getTdEma());
    }
    // persist the trained model every 50 episodes — reloads pick up where training left off
    if (TRAIN.ep % 50 === 0) P.savePolicy({ eps: TRAIN.eps, ep: TRAIN.ep, deployed: TRAIN.deployed });
    // every 20 episodes, measure the GREEDY policy headless — the clean "is it learning" number
    if (TRAIN.ep > 0 && TRAIN.ep % 20 === 0 && TRAIN.hist.length >= 20){
        let acc = 0;
        for (let e = 0; e < 3; e++){
            const s = newState3();
            let R = 0, steps = 0;
            while (!s.dead && steps < 4000){
                stepSimC3(s, P.actC3(s, gust, false, 0), simDt, gust);
                steps++; R += s.lastERate*simDt;
            }
            acc += R/(steps || 1);
        }
        TRAIN.eval.push({ ep: TRAIN.ep, v: acc/3 });
    }
    drawCurve();
    document.getElementById('hud-ep').textContent = TRAIN.ep;
    document.getElementById('train-status').innerHTML = 'training continuously — episode '+TRAIN.ep
        +' · mean energy rate '+TRAIN.hist[TRAIN.hist.length-1].toFixed(1)+' J/s · best '
        +TRAIN.best.toFixed(1)+' J/s · loss δ '+P.getTdEma().toFixed(3)
        +' · ε '+TRAIN.eps.toFixed(2)
        + (TRAIN.deployed ? ' · trained policy deployed' : '');
    // auto-deploy: once the trained policy's rolling mean beats the heuristic baseline, it flies
    if (!TRAIN.deployed && TRAIN.ep >= 25 && TRAIN.hist.length >= 20 && heurBaseline > -Infinity){
        let m = 0;
        for (let i = TRAIN.hist.length - 20; i < TRAIN.hist.length; i++) m += TRAIN.hist[i];
        m /= 20;
        if (m >= heurBaseline){
            TRAIN.deployed = true;
            mode = 'trained';
            syncMode();
        }
    }
    setTimeout(autoTrain, 200);
}

// ───────────── lifetime stats — all-time records, persisted across sessions ─────────────
const STATS_KEY = 'kenodyne-drone-stats.v1';
const STATS = { flightS: 0, minE: 1, minAGL: 1e9, flights: 0, dist: 0 };
try {
    const raw = localStorage.getItem(STATS_KEY);
    if (raw){
        const o = JSON.parse(raw);
        if (o && typeof o === 'object'){
            STATS.flightS = typeof o.flightS === 'number' ? o.flightS : 0;
            STATS.minE = typeof o.minE === 'number' ? o.minE : 1;
            STATS.minAGL = typeof o.minAGL === 'number' ? o.minAGL : 1e9;
            STATS.flights = typeof o.flights === 'number' ? o.flights : 0;
            STATS.dist = typeof o.dist === 'number' ? o.dist : 0;
        }
    }
} catch(e){ /* corrupted store — start the records fresh */ }
function saveStats(){
    try { localStorage.setItem(STATS_KEY, JSON.stringify(STATS)); } catch(e){}
}
function drawStats(){
    const h = STATS.flightS/3600;
    const hs = h >= 1 ? h.toFixed(1)+' h' : Math.round(STATS.flightS/60)+' min';
    document.getElementById('st-hours').textContent = hs;
    document.getElementById('st-batt').textContent = STATS.minE < 1 ? (STATS.minE*100).toFixed(1)+' %' : '—';
    document.getElementById('st-alt').textContent = STATS.minAGL < 1e8 ? STATS.minAGL.toFixed(1)+' m' : '—';
    document.getElementById('st-flights').textContent = STATS.flights;
    document.getElementById('st-dist').textContent = STATS.dist >= 1000
        ? (STATS.dist/1000).toFixed(2)+' km' : Math.round(STATS.dist)+' m';
}
let lastStatsSave = 0;

// ───────────── view ─────────────
const host = document.getElementById('view');
const view = initView(host);
addEventListener('resize', ()=> view.resize());

// ───────────── live flight loop ─────────────
function stepLive(){
    if (paused) return;
    for (let i = 0; i < timeScale; i++){
        const ctrl = mode === 'trained'
            ? P.actC3(fly, gust, false, 0.02)
            : heuristicC3(fly, gust);
        stepSimC3(fly, ctrl, simDt, gust);
        // lifetime records: every live second counts, and the lows are all-time
        STATS.flightS += simDt;
        STATS.dist += Math.hypot(fly.vx, fly.vy)*simDt;   // ground distance travelled, m
        if (fly.E/EMAX < STATS.minE) STATS.minE = fly.E/EMAX;
        if (fly.agl < STATS.minAGL) STATS.minAGL = fly.agl;
        if (fly.dead){
            STATS.flights++;
            fly = newState3();
            saveStats(); drawStats();
        }
    }
    // persist + refresh the records on a ~5 s cadence
    const now = performance.now();
    if (now - lastStatsSave > 5000){ lastStatsSave = now; saveStats(); drawStats(); }
    document.getElementById('hud-alt').textContent = fly.z.toFixed(0);
    document.getElementById('hud-spd').textContent = Math.hypot(fly.vx, fly.vy, fly.vz).toFixed(1);
    document.getElementById('hud-e').textContent = ((fly.E/EMAX)*100).toFixed(1);
    const er = document.getElementById('hud-er');
    er.className = fly.lastERate >= 0 ? 'g' : 'r';
    er.textContent = (fly.lastERate >= 0 ? '+' : '') + fly.lastERate.toFixed(1) + ' J/s';
    const lf = document.getElementById('hud-lift');
    lf.className = fly.lastLift > 0.05 ? 'g' : (fly.lastLift < -0.05 ? 'r' : '');
    lf.textContent = (fly.lastLift >= 0 ? '+' : '') + fly.lastLift.toFixed(1) + ' m/s';
    document.getElementById('hud-sun').textContent = Math.round(sunFrac(fly.t)*100) + '%';
    // nearest active hazard — the atmosphere is occasionally hostile
    let haz = 'clear', hd = 1e9;
    for (const hz of hazards(fly.t)){
        const dx = ((fly.x - hz.x + 250) % 500 + 500) % 500 - 250;
        const dy = ((fly.y - hz.y + 250) % 500 + 500) % 500 - 250;
        const d = Math.hypot(dx, dy);
        if (d < hz.r && d < hd){ hd = d; haz = hz.type; }
    }
    document.getElementById('hud-haz').textContent = haz;
    document.getElementById('hud-haz').className = haz === 'clear' ? '' : 'r';
    view.update({ x: fly.x, y: fly.y, z: fly.z, vx: fly.vx, vy: fly.vy, vz: fly.vz,
                  psi: fly.psi, t: fly.t, gust, lastLift: fly.lastLift });
}
(function loop(){
    requestAnimationFrame(loop);
    stepLive();
})();
addEventListener('keydown', e=>{ if (e.code === 'Space') paused = !paused; });

// ───────────── UI wiring ─────────────
document.getElementById('m-heur').onclick = ()=>{ mode = 'heuristic'; syncMode(); };
document.getElementById('m-trained').onclick = ()=>{ mode = 'trained'; syncMode(); };
function syncMode(){
    document.getElementById('m-heur').className = mode === 'heuristic' ? 'on' : '';
    document.getElementById('m-trained').className = mode === 'trained' ? 'on' : '';
    document.getElementById('hud-mode').textContent = mode;
    document.getElementById('mode-note').innerHTML = mode === 'trained'
        ? 'Trained policy: a small neural net refined online by TD(0) Q-learning against the 3D '
          + 'simulator, seeded from the heuristics — airspeed regulation, gust hunting, thermal '
          + 'centring and ridge-soaring are learned behaviours. Auto-deployed once it beat the '
          + 'heuristic baseline.'
        : 'Heuristic rules: ride lift first, climb out low, bank altitude when the battery is rich, '
          + 'spend altitude as a dive-harvest when it is poor, harvest gusts, and by default cruise '
          + 'to hold altitude. Training runs on its own and takes over when it is better.';
}
document.getElementById('p-gust').oninput = e=>{ gust = +e.target.value; document.getElementById('v-gust').textContent = (+e.target.value).toFixed(2); };
document.getElementById('p-ts').oninput = e=>{ timeScale = +e.target.value; document.getElementById('v-ts').textContent = e.target.value; };
document.getElementById('b-reset').onclick = ()=>{ fly = newState3(); };
// day / night / cycle — the sun drives both the sky and the energy field
let skyMode = 'cycle';
document.getElementById('sk-day').onclick = ()=>{ skyMode = 'day'; view.setSky('day'); syncSky(); };
document.getElementById('sk-night').onclick = ()=>{ skyMode = 'night'; view.setSky('night'); syncSky(); };
document.getElementById('sk-cycle').onclick = ()=>{ skyMode = 'cycle'; view.setSky('cycle'); syncSky(); };
function syncSky(){
    document.getElementById('sk-day').className = skyMode === 'day' ? 'on' : '';
    document.getElementById('sk-night').className = skyMode === 'night' ? 'on' : '';
    document.getElementById('sk-cycle').className = skyMode === 'cycle' ? 'on' : '';
}
document.getElementById('p-gust').value = 2.5; document.getElementById('v-gust').textContent = '2.50';
document.getElementById('p-ts').value = 1; document.getElementById('v-ts').textContent = '1';

// ───────────── start ─────────────
const saved = P.loadPolicy();                       // pick up where the last session left off
if (!saved) P.initPolicy();
else {
    TRAIN.eps = saved.eps ?? 0.9;
    TRAIN.ep = saved.ep ?? 0;
    TRAIN.deployed = saved.deployed ?? false;
    if (TRAIN.deployed) mode = 'trained';
}
syncMode();
syncSky();
drawStats();
{
    heurBaseline = P.heurBaseline(gust, 10);
}
autoTrain();
// never lose the work: model + lifetime stats ride out on every exit
addEventListener('beforeunload', ()=>{
    saveStats();
    P.savePolicy({ eps: TRAIN.eps, ep: TRAIN.ep, deployed: TRAIN.deployed });
});
