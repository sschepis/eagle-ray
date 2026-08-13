// extracted from eagleray.html
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

// ═════════ 3-D ═════════
const host = document.getElementById('view');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0d0d1a);
const cam = new THREE.PerspectiveCamera(42, 1, 1, 4000);
cam.up.set(0, 0, 1); cam.position.set(340, 430, 220);
const rend = new THREE.WebGLRenderer({ antialias: true });
rend.setPixelRatio(Math.min(devicePixelRatio, 2));
rend.localClippingEnabled = true;
host.appendChild(rend.domElement);
const ctrl = new OrbitControls(cam, rend.domElement);
ctrl.enableDamping = true;
scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x141420, 1.05));
const dl = new THREE.DirectionalLight(0xffffff, 1.1); dl.position.set(200, -300, 400); scene.add(dl);
const grid = new THREE.GridHelper(800, 16, 0x243, 0x1a1a2c); grid.rotation.x = Math.PI/2; scene.add(grid);

export { host, scene, cam, rend, ctrl };
