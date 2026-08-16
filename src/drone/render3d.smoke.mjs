// render3d.smoke.mjs — headless contract check: no DOM, no WebGL — initView must still return
// { update, resize } and update() must run against a fake viewState with a stubbed document.
function canvasStub(){
    return {
        style: {},
        width: 0, height: 0,
        addEventListener(){}, removeEventListener(){},
        getContext: () => null,
    };
}
globalThis.document = {
    createElement: () => canvasStub(),
    createElementNS: () => canvasStub(),
};
const host = {
    clientWidth: 800, clientHeight: 600,
    appendChild(){}, removeChild(){},
    style: {},
    addEventListener(){}, removeEventListener(){},
};

const { initView } = await import('./render3d.js');
const err = console.error;
console.error = () => {};          // WebGL context failure is the expected headless path
const view = initView(host);
console.error = err;
if (!view || typeof view.update !== 'function' || typeof view.resize !== 'function')
    throw new Error('initView must return { update, resize }');
view.resize();

const vs = { x: 0, y: 0, z: 60, vx: 6, vy: 0.5, vz: 0.3, psi: 0.4, t: 1.2, gust: 2.5, lastLift: 0.8 };
for (let i = 0; i < 8; i++){
    vs.x += 4; vs.y += 2.5; vs.z += Math.sin(i) * 0.4; vs.t += 0.05; vs.psi += 0.03;
    view.update(vs);
}
console.log('PASS');
