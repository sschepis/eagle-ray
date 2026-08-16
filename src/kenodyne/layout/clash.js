// Assembly-impossibility tests on built meshes (extracted from computeLayout so the
// optimizer can call them without pulling the whole solver): rotor-vs-nose and
// stern-screw-vs-duct-wall interference.
function sternConeClash(parts){
    const sols = nm => (parts.find(p => p.name === nm) || { solids: [] }).solids;
    const scr = sols('stern-rotor'), cn = sols('stern');   // the cone is gone; the duct wall is what the screw can rub
    if (!scr.length || !cn.length) return { cells: 0 };
    const CELL = 0.4, key = (r, z) => Math.floor(r/CELL) + ',' + Math.floor(z/CELL);
    const ras = ss => { const set = new Set();
        for (const s of ss){ const V = s.V, I = s.I;
            for (let t = 0; t < I.length; t += 3){
                const a = I[t]*3, b = I[t+1]*3, c = I[t+2]*3;
                for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4 - i; j++){
                    const u = i/4, v = j/4, w = 1 - u - v;
                    const x = V[a]*w + V[b]*u + V[c]*v, y = V[a+1]*w + V[b+1]*u + V[c+1]*v;
                    set.add(key(Math.hypot(x, y), V[a+2]*w + V[b+2]*u + V[c+2]*v));
                }
            }
        }
        return set; };
    const cs = ras(cn), sc = ras(scr);
    let cells = 0, zLo = 1e9, zHi = -1e9, rLo = 1e9, rHi = 0;
    for (const k of sc) if (cs.has(k)){
        cells++;
        const p = k.split(','), r = (+p[0])*CELL, z = (+p[1])*CELL;
        if (z < zLo) zLo = z; if (z > zHi) zHi = z;
        if (r < rLo) rLo = r; if (r > rHi) rHi = r;
    }
    return { cells, zLo, zHi, rLo, rHi };
}
function rotorNoseClash(parts, P, L){
    const sols = nm => (parts.find(p => p.name === nm) || { solids: [] }).solids;
    const rotor = [].concat(sols('crown'), sols('rotor'));
    if (!rotor.length) return { cells: 0 };
    const dz = L.zCrownRef;
    const CELL = 0.5, key = (r, z) => Math.floor(r/CELL) + ',' + Math.floor(z/CELL);
    let rzA = 1e9, rzB = -1e9;
    for (const s of rotor) for (let i = 2; i < s.V.length; i += 3){
        const z = s.V[i] + dz; if (z < rzA) rzA = z; if (z > rzB) rzB = z; }
    const raster = (ss, into, zA, zB, off) => {
        for (const s of ss){ const V = s.V, I = s.I;
            for (let t = 0; t < I.length; t += 3){
                const a = I[t]*3, b = I[t+1]*3, c = I[t+2]*3;
                if (Math.max(V[a+2], V[b+2], V[c+2]) + off < zA || Math.min(V[a+2], V[b+2], V[c+2]) + off > zB) continue;
                for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4 - i; j++){
                    const u = i/4, v = j/4, w = 1 - u - v;
                    const x = V[a]*w + V[b]*u + V[c]*v, y = V[a+1]*w + V[b+1]*u + V[c+1]*v;
                    into.add(key(Math.hypot(x, y), V[a+2]*w + V[b+2]*u + V[c+2]*v + off));
                }
            }
        }
    };
    const rs = new Set(), ns = new Set();
    raster(rotor, rs, -1e9, 1e9, dz);
    raster(sols('nose'), ns, rzA - 1, rzB + 1, 0);
    raster(sols('nose-cap'), ns, rzA - 1, rzB + 1, 0);
    let cells = 0, rLo = 1e9, rHi = 0, zLo = 1e9, zHi = -1e9;
    for (const k of ns) if (rs.has(k)){
        cells++;
        const p = k.split(','), r = (+p[0])*CELL, z = (+p[1])*CELL;
        if (r < rLo) rLo = r; if (r > rHi) rHi = r;
        if (z < zLo) zLo = z; if (z > zHi) zHi = z;
    }
    let rr = 0;
    for (const s of rotor) for (let i = 0; i < s.V.length; i += 3) rr = Math.max(rr, Math.hypot(s.V[i], s.V[i+1]));
    return { cells, rLo, rHi, zLo, zHi, rTip: rr, rzA, rzB };
}

export { sternConeClash, rotorNoseClash };
