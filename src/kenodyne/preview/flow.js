// Airflow tracer parcels: a Points cloud whose particles ride the predicted
// velocity field (skin → slot → duct → throat → plume). Purely visual.
import * as THREE from 'three';
import { TAU, clamp } from '../../lib/math.js';
import { P, rBody } from '../params.js';
import { computeLayout } from '../layout.js';
import { lastLayout } from '../state.js';
import { scene } from './scene.js';

// ───────────── Airflow tracer parcels ─────────────
const FLOW = { pts: null, geo: null, arr: [] };
function respawn(p, L){
    p.z = P.bodyL + 12 + Math.random()*40;
    p.r = Math.sqrt(Math.random())*(P.rMax + 12);
    p.th = Math.random()*TAU;
    p.off = 1.5 + Math.random()*5;   // boundary-layer standoff on the skin
}
function initFlow(){
    if (FLOW.pts){ scene.remove(FLOW.pts); FLOW.geo.dispose(); FLOW.pts.material.dispose(); }
    FLOW.arr = [];
    const L = lastLayout || computeLayout(P);
    for (let i = 0; i < P.parcels; i++){
        const p = { r:0, th:0, z:0, off:0 };
        respawn(p, L);
        p.z = -60 + Math.random()*(P.bodyL + 100);   // stagger the first pass
        FLOW.arr.push(p);
    }
    FLOW.geo = new THREE.BufferGeometry();
    FLOW.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P.parcels*3), 3));
    FLOW.geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(P.parcels*3), 3));
    FLOW.pts = new THREE.Points(FLOW.geo, new THREE.PointsMaterial({ vertexColors: true, size: 2.0, transparent: true, opacity: 0.9 }));
    FLOW.pts.visible = P.flowOn;
    scene.add(FLOW.pts);
}
function stepFlow(dt){
    const L = lastLayout;
    if (!L || !FLOW.pts || !P.flowOn) return;
    // display speeds (mm/s) scaled from the predicted physics
    const vSkin  = clamp(L.vSlot, 0.5, 8)*9;
    const vSlotD = clamp(L.vSlot, 0.5, 8)*16;
    const vDuct  = clamp(L.Q/(L.aDuct*1e-6), 0.3, 6)*16;
    const vThr   = clamp(L.vThroat, 1, 12)*16;
    const pos = FLOW.geo.attributes.position.array;
    const col = FLOW.geo.attributes.color.array;
    for (let i = 0; i < FLOW.arr.length; i++){
        const p = FLOW.arr[i];
        let cr, cg, cb;
        if (p.z > L.zSlot1){
            // ride the nose skin tailward, hugging the boundary layer
            const rT = rBody(Math.min(p.z, P.bodyL - 0.5)) + p.off;
            p.r += (rT - p.r)*Math.min(1, 5*dt);
            p.z -= vSkin*(0.7 + 0.6*p.off/6.5)*dt;
            cr = 0.35; cg = 0.78; cb = 1.0;                    // skin ride — cool blue
        } else if (p.z > L.zSlot0){
            // the slot: turn the corner, dive inward toward the duct
            p.r += ((L.rd - 5) - p.r)*Math.min(1, 6*dt);
            p.z -= vSlotD*dt;
            cr = 1.0; cg = 0.82; cb = 0.29;                    // slot turn — amber
        } else if (p.z > P.coneH){
            // duct: prop swirl + axial acceleration
            p.r += ((L.rd*0.55) - p.r)*Math.min(1, 1.5*dt);
            p.th += 3.2*dt*(p.z < (L.zCrownRef||L.zSlot0) ? 1 : 0.15);
            p.z -= vDuct*(p.z < (L.zCrownRef||L.zSlot0) ? 1.5 : 1)*dt;
            cr = 1.0; cg = 0.53; cb = 0.20;                    // duct swirl — orange
        } else if (p.z > 0){
            // converging cone → throat
            const f = p.z/P.coneH;
            p.r += ((L.rt*0.7 + (L.rd*0.55 - L.rt*0.7)*f) - p.r)*Math.min(1, 5*dt);
            p.th += 1.2*dt;
            p.z -= vThr*dt;
            cr = 1.0; cg = 0.33; cb = 0.27;                    // throat — fastest, red-hot
        } else {
            // exit plume: slow, wide, de-swirled
            p.r += 6*dt;
            p.th += 0.3*dt;
            p.z -= vThr*0.45*dt;
            const fade = clamp(1 + p.z/70, 0.12, 1);           // plume cools back to blue and dims
            cr = 0.4*fade; cg = 0.65*fade; cb = 0.9*fade;
            if (p.z < -70) respawn(p, L);
        }
        pos[i*3]   = p.r*Math.cos(p.th);
        pos[i*3+1] = p.r*Math.sin(p.th);
        pos[i*3+2] = p.z;
        col[i*3] = cr; col[i*3+1] = cg; col[i*3+2] = cb;
    }
    FLOW.geo.attributes.position.needsUpdate = true;
    FLOW.geo.attributes.color.needsUpdate = true;
    // The ghost rotor used to spin at a fixed 28 rad/s, which bore no relation to the modelled
    // rpm and read as motion for its own sake. Static now — and its VISIBILITY is deliberately
    // NOT tied to the flow toggle any more: the rotor shape is geometry you need to see, not an
    // animation. Only the parcels follow that toggle.
}

export { FLOW, respawn, initFlow, stepFlow };
