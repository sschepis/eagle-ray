// The KENODYNE viewport scene: THREE renderer, orbit controls, lights, grid
// and the cutaway clip plane. Dependency-light so the exploded-view module can
// read the camera/controls without a cycle.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { P } from '../params.js';

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a0a16);
const camera = new THREE.PerspectiveCamera(45, 1, 1, 2000);
camera.position.set(160, -190, 140); camera.up.set(0,0,1);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.localClippingEnabled = true;
document.getElementById('viewport').appendChild(renderer.domElement);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0, P.bodyL/2);
scene.add(new THREE.HemisphereLight(0xbbccff, 0x221100, 0.9));
const dl = new THREE.DirectionalLight(0xffffff, 1.1); dl.position.set(60, -80, 160); scene.add(dl);
const grid = new THREE.GridHelper(200, 20, 0x223, 0x1a1a30); grid.rotation.x = Math.PI/2; scene.add(grid);
const clipPlane = new THREE.Plane(new THREE.Vector3(0,1,0), 0);
function resize(){
    const el = document.getElementById('viewport');
    renderer.setSize(el.clientWidth, el.clientHeight, false);
    camera.aspect = el.clientWidth/el.clientHeight;
    camera.updateProjectionMatrix();
}

export { scene, camera, renderer, controls, clipPlane, resize };
