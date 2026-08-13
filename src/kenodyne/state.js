// Live render state for the KENODYNE preview. Kept dependency-free (no THREE, no
// DOM) so the sim and the mesh validator can read `lastLayout` without pulling in
// the whole renderer. ES modules forbid reassigning an *imported* binding, so the
// module that mutates these (preview.js) goes through the setter functions; readers
// keep the bare `let` bindings.

export let meshes = [];
export let lastLayout = null;
export let propMesh = null;
export let motorMesh = null;

export function setMeshes(v) { meshes = v; }
export function setLastLayout(v) { lastLayout = v; }
export function setPropMesh(v) { propMesh = v; }
export function setMotorMesh(v) { motorMesh = v; }
