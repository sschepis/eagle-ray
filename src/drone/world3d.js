// KENODYNE drone 3D world — pure-math environment: terrain, thermals, wind, ridge lift.
// Coordinates: x east, y north, z up (m). The world is an endless 500 m × 500 m tile that
// repeats in x AND y — every probe is wrap-aware. Deterministic, no DOM, no dependencies.
const TAU = Math.PI*2;
export const TILE = 500;
export const DAY = 360;                    // one full day-night cycle, seconds
const wrap = (x, n)=> ((x % n) + n) % n;
const clamp01 = x => x < 0 ? 0 : (x > 1 ? 1 : x);

// ───────────── the sun: 0 at midnight → 1 at solar noon — drives thermals and the sky ─────────────
export function sunFrac(t){
    const s = Math.sin(Math.PI*(((t % DAY) + DAY) % DAY)/DAY);
    return clamp01(s*s);
}
const hash01 = i => { const s = Math.sin(i*12.9898 + 78.233)*43758.5453; return s - Math.floor(s); };

// ───────────── hazards: occasional thunderstorms, tornadoes, heavy rain ─────────────
// Deterministic schedule: a hazard slot every 100 s, typed and placed by hashes, each with a
// smooth spawn→peak→die envelope. They live in the same endless tile and probe wrap-aware.
export function hazards(t){
    const out = [];
    const slot = Math.floor(t/100);
    for (let i = slot - 1; i <= slot; i++){
        if (i < 0) continue;
        const h1 = hash01(i*3 + 1), h2 = hash01(i*3 + 2), h3 = hash01(i*3 + 3);
        const type = ['storm', 'tornado', 'rain'][Math.floor(h1*3)];
        const start = i*100 + h2*45;
        const life = 55 + h3*65;
        const tt = t - start;
        if (tt < 0 || tt > life) continue;
        out.push({
            type,
            x: (h2*TILE + h1*140) % TILE,
            y: (h3*TILE + h2*200) % TILE,
            r: type === 'tornado' ? 30 : type === 'storm' ? 120 : 90,
            w: Math.sin(Math.PI*tt/life),           // 0→1→0 envelope
            ph: h1*6.283,
        });
    }
    return out;
}
function hazardWind(x, y, t){
    let u = 0, v = 0;
    for (const hz of hazards(t)){
        let dx = x - hz.x; dx = ((dx + TILE/2) % TILE + TILE) % TILE - TILE/2;
        let dy = y - hz.y; dy = ((dy + TILE/2) % TILE + TILE) % TILE - TILE/2;
        const d2 = dx*dx + dy*dy;
        if (hz.type === 'tornado' && d2 < (hz.r*2.4)**2){
            const d = Math.sqrt(d2) + 1e-6;
            const spd = 30*hz.w*Math.exp(-d2/(2*(hz.r*0.45)**2));   // violent tangential wind
            u += (-dy/d)*spd;
            v += (dx/d)*spd;
        } else if (hz.type === 'storm' && d2 < hz.r*hz.r){
            const d = Math.sqrt(d2) + 1e-6;
            const spd = 7*hz.w*Math.sin(t*1.7 + hz.ph)*Math.exp(-d2/(hz.r*hz.r));
            u += (dx/d)*spd; v += (dy/d)*spd;                        // gusting outflow
        }
    }
    return { u, v };
}
function hazardLift(x, y, t){
    let w = 0;
    for (const hz of hazards(t)){
        let dx = x - hz.x; dx = ((dx + TILE/2) % TILE + TILE) % TILE - TILE/2;
        let dy = y - hz.y; dy = ((dy + TILE/2) % TILE + TILE) % TILE - TILE/2;
        const d2 = dx*dx + dy*dy;
        if (hz.type === 'tornado' && d2 < hz.r*hz.r)
            w += 12*hz.w*Math.exp(-d2/(hz.r*hz.r*0.5));             // the core sucks upward
        else if (hz.type === 'storm' && d2 < hz.r*hz.r)
            w += 5*hz.w*Math.sin(t*1.3 + hz.ph)*Math.exp(-d2/(hz.r*hz.r));
        else if (hz.type === 'rain' && d2 < hz.r*hz.r)
            w -= 1.5*hz.w*Math.exp(-d2/(hz.r*hz.r));                 // rain drags the air down
    }
    return w;
}

// ───────────── terrain — periodic harmonics of 1/500 in both axes, seam-continuous ─────────────
export function groundH3(x, y){
    const u = TAU*x/TILE, v = TAU*y/TILE;
    const h = 3
        + 6*Math.sin(2*u + 1.3)*Math.cos(v + 0.4)
        + 3.2*Math.sin(3*u - 2*v + 0.7)
        + 2.4*Math.sin(u + 2*v + 2.1)*Math.cos(2*u - v + 1.1)
        + 1.5*Math.sin(5*u + 1.9)*Math.cos(3*v + 2.4)
        + 0.9*Math.sin(7*u - 3*v + 0.6);
    return Math.max(0.6, h);
}

// ───────────── thermals — 12 columns per tile, lifecycled so fresh lift always exists ─────────────
const THERMALS3 = [];
{
    const W = [1.2, 2.8, 1.6, 2.4, 1.4, 2.1, 1.8, 2.6, 1.3, 2.3, 1.5, 2.7];
    for (let i = 0; i < 12; i++)
        THERMALS3.push({
            x: (i*173 + 61) % TILE,        // core anchor, 0..500
            y: (i*97 + 31) % TILE,
            w: W[i],                       // peak updraft 1.2–2.8 m/s
            r: 13 + ((i*5) % 7),           // horizontal radius 13–19 m
            cz: 260 + 30*Math.sin(i*1.9),  // column centre altitude — lift climbs toward cloud base
            rz: 160 + ((i*3) % 5)*30,      // vertical spread — useful for hundreds of metres
            ph: i*1.3,                     // drift phase
            off: i*7.5,                    // lifecycle offset — 12 × 7.5 s spans the 90 s period
            life: 90,
        });
}
const SHIFTS = [-TILE, 0, TILE];
export function thermalW3(x, y, z, t){
    // wrap-aware probe: the 8 neighbour tile images enter as min distance over ±TILE shifts
    const xi = wrap(x, TILE), yi = wrap(y, TILE);
    let w = 0;
    for (const th of THERMALS3){
        const env = Math.max(0, Math.sin(Math.PI*(((t + th.off) % th.life)/th.life)));
        if (env < 0.02) continue;
        const cx = th.x + 14*Math.sin(t*0.02 + th.ph);
        const cy = th.y + 11*Math.cos(t*0.017 + th.ph*1.7);
        let d = Infinity;
        for (const dx of SHIFTS) for (const dy of SHIFTS){
            const q = (xi - cx - dx)**2 + (yi - cy - dy)**2;
            if (q < d) d = q;
        }
        w += th.w*env*Math.exp(-d/(th.r*th.r))*Math.exp(-(((z - th.cz)/th.rz)**2))
            *(0.04 + 0.96*sunFrac(t));      // the sun drives the lift — thermals die at night
    }
    return w;
}

// ───────────── wind — slowly varying base vector (1–2 m/s) + smooth tile-invariant gusts ─────────────
export function windV3(x, y, z, t, gust){
    const base = 1.5 + 0.5*Math.sin(t*0.02) + 0.7*Math.sin(TAU*t/DAY + 1.1);  // the wind breathes with the day
    const dir = 0.8 + 0.7*Math.sin(t*0.008 + 2.2);
    const g = Math.max(0, gust*Math.sin(t*0.045 + 0.7)*Math.sin(t*0.011 + 1.3));
    const hz = hazardWind(x, y, t);
    const spd = base + g;
    return { u: spd*Math.cos(dir) + hz.u, v: spd*Math.sin(dir) + hz.v };
}

// ───────────── ridge lift — upwind slopes shed orographic lift ≈ 1.9·wind·max(0, dh∥wind)·e^(−AGL/12) ─────────────
function ridgeLift3(x, y, z, t, gust){
    const w = windV3(x, y, z, t, gust);
    const spd = Math.hypot(w.u, w.v) + 1e-6;
    const ex = w.u/spd, ey = w.v/spd;
    const dh = (groundH3(x + ex, y + ey) - groundH3(x - ex, y - ey))/2;
    const AGL = Math.max(0, z - groundH3(x, y));
    return 1.9*spd*Math.max(0, dh)*Math.exp(-AGL/12);
}
export const lift3 = (x, y, z, t, gust)=> thermalW3(x, y, z, t) + ridgeLift3(x, y, z, t, gust) + hazardLift(x, y, t);

// ───────────── deterministic scenery & clouds within one tile ─────────────
export const SCENERY3 = [];
for (let i = 0; i < 60; i++)
    SCENERY3.push({ x: (i*137.3 + 41) % TILE, y: (i*89.7 + 23) % TILE, tree: i % 4 !== 3 });
export const CLOUDS3 = [];
for (let i = 0; i < 15; i++)
    CLOUDS3.push({ x: (i*77 + 23) % TILE, y: (i*121 + 57) % TILE, z: 620 + 80*Math.sin(i*2.3), s: 6 + ((i*7) % 9) });
