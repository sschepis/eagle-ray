// Format conversion hub: canonical solids ↔ THREE / manifold-3d / JSCAD / STL / STEP.
//
// Canonical solid format (see src/lib/solid.js):
//   { V: Float32Array|number[] (xyz triplets), I: Uint32Array|number[] (triangle indices) }
import * as THREE from 'three';
import modeling from '@jscad/modeling';
import { stlSerializer, m3fSerializer, amfSerializer, dxfSerializer } from '@jscad/io';
import { getManifoldModule } from 'manifold-3d/lib/wasm.js';
import { solidVolume, solidAABB } from '../lib/solid.js';
import { buildSTLBuffer } from '../lib/stl.js';

// ───────────── THREE ─────────────

/**
 * Convert one canonical solid to an indexed THREE.BufferGeometry.
 * @param {{V: Float32Array|number[], I: Uint32Array|number[]}} solid - canonical solid
 * @returns {THREE.BufferGeometry} indexed geometry with computed vertex normals
 */
export function solidsToThree(solid) {
  const positions = new Float32Array(solid.V);
  const index = new Uint32Array(solid.I);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.computeVertexNormals();
  return geo;
}

// ───────────── manifold-3d ─────────────

/**
 * Union canonical solids via manifold-3d (WASM). The Manifold constructor accepts
 * a Mesh-shaped object `{ numProp, vertProperties, triVerts }` where vertProperties
 * is an interleaved xyz-per-vertex Float32Array and triVerts is a Uint32Array of
 * vertex indices per triangle — the canonical format maps onto it 1:1.
 * `getMesh()` returns the same shape (indexed), so positions are derived from
 * vertProperties (first 3 props per vertex) and indices are triVerts.
 * @param {Array<{V: Float32Array|number[], I: Uint32Array|number[]}>} solids - solids to union
 * @returns {Promise<{volume: number, mesh: {positions: Float32Array, indices: Uint32Array}}>}
 */
export async function unionSolidsManifold(solids) {
  const list = Array.isArray(solids) ? solids : [solids];
  if (list.length === 0) throw new Error('unionSolidsManifold: no solids given');
  const wasm = await getManifoldModule();
  const { Manifold } = wasm;
  let u = null;
  for (const s of list) {
    let m;
    try {
      m = new Manifold({
        numProp: 3,
        vertProperties: Float32Array.from(s.V),
        triVerts: Uint32Array.from(s.I),
      });
    } catch (e) {
      throw new Error(`unionSolidsManifold: solid is not a watertight 2-manifold (${e.message})`);
    }
    if (String(m.status()) !== 'NoError') throw new Error(`unionSolidsManifold: manifold status ${String(m.status())}`);
    u = u ? u.add(m) : m;
  }
  const mesh = u.getMesh();
  const numVert = mesh.vertProperties.length / mesh.numProp;
  const positions = new Float32Array(numVert * 3);
  for (let v = 0; v < numVert; v++) {
    positions[v * 3] = mesh.vertProperties[v * mesh.numProp];
    positions[v * 3 + 1] = mesh.vertProperties[v * mesh.numProp + 1];
    positions[v * 3 + 2] = mesh.vertProperties[v * mesh.numProp + 2];
  }
  return { volume: u.volume(), mesh: { positions, indices: mesh.triVerts } };
}

// ───────────── JSCAD ─────────────

/**
 * Convert canonical solids to an array of JSCAD Geom3 (one per solid).
 * Degenerate (zero-area) triangles are skipped.
 * @param {Array<{V: Float32Array|number[], I: Uint32Array|number[]}>} solids - canonical solids
 * @returns {Array} array of Geom3 geometries
 */
export function solidsToJscad(solids) {
  const { geometries } = modeling;
  return solids.map((s) => {
    const polygons = [];
    const V = s.V, I = s.I;
    for (let i = 0; i < I.length; i += 3) {
      const a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3;
      const p = geometries.poly3.create([
        [V[a], V[a + 1], V[a + 2]],
        [V[b], V[b + 1], V[b + 2]],
        [V[c], V[c + 1], V[c + 2]],
      ]);
      const plane = geometries.poly3.plane(p);
      if (plane[0] || plane[1] || plane[2]) polygons.push(p);
    }
    return geometries.geom3.create(polygons);
  });
}

/**
 * Collect serializer output into one Uint8Array. The @jscad/io serializers do NOT
 * return Blobs — they return arrays of ArrayBuffers for binary output (e.g. STL
 * binary = [header(80B), count(4B), triangles]) and arrays of strings for text
 * output. Blobs are accepted defensively in case the wrapper path is used.
 * @param {Array<string|ArrayBuffer|ArrayBufferView|Blob>} parts - serializer output parts
 * @returns {Promise<Uint8Array>} concatenated bytes
 */
async function partsToBytes(parts) {
  const chunks = [];
  for (const p of parts) {
    let buf;
    if (typeof p === 'string') buf = new TextEncoder().encode(p);
    else if (p && typeof p.arrayBuffer === 'function') buf = await p.arrayBuffer();
    else if (p instanceof ArrayBuffer) buf = p;
    else if (ArrayBuffer.isView(p)) buf = p.buffer.slice(p.byteOffset, p.byteOffset + p.byteLength);
    else throw new Error('unexpected serializer output part');
    chunks.push(new Uint8Array(buf));
  }
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

/**
 * Serialize Geom3 list to STL.
 * @param {Array} geom3List - Geom3 geometries
 * @param {{binary?: boolean}} [opts] - binary (default) or ASCII
 * @returns {Promise<Uint8Array|string>} binary STL bytes or ASCII STL text
 */
export async function jscadToSTL(geom3List, { binary = true } = {}) {
  const parts = stlSerializer.serialize({ binary }, geom3List);
  if (binary) return partsToBytes(parts);
  return parts.join('');
}

/**
 * Serialize Geom3 list to 3MF (zip-compressed XML by default → Uint8Array;
 * if the serializer returns text, that text is returned).
 * @param {Array} geom3List - Geom3 geometries
 * @returns {Promise<Uint8Array|string>} 3MF package bytes or XML text
 */
export async function jscadTo3MF(geom3List) {
  const parts = m3fSerializer.serialize({}, geom3List);
  if (parts.some((p) => typeof p !== 'string')) return partsToBytes(parts);
  return parts.join('');
}

/**
 * Serialize Geom3 list to AMF (XML text).
 * @param {Array} geom3List - Geom3 geometries
 * @returns {Promise<Uint8Array|string>} AMF XML text
 */
export async function jscadToAMF(geom3List) {
  const parts = amfSerializer.serialize({}, geom3List);
  if (parts.some((p) => typeof p !== 'string')) return partsToBytes(parts);
  return parts.join('');
}

/**
 * Serialize to DXF. NOTE: the DXF serializer only supports 2D geometries
 * (path2/geom2) and will throw for Geom3 input.
 * @param {Array} geom3List - geometries to serialize
 * @returns {Promise<Uint8Array|string>} DXF text (or bytes if the serializer emits binary)
 */
export async function jscadToDXF(geom3List) {
  const parts = dxfSerializer.serialize({}, geom3List);
  if (parts.some((p) => typeof p !== 'string')) return partsToBytes(parts);
  return parts.join('');
}

// ───────────── STL (native) ─────────────

/**
 * Binary STL bytes straight from canonical solids (uses src/lib/stl.js).
 * @param {Array<{V: Float32Array|number[], I: Uint32Array|number[]}>} solids - canonical solids
 * @returns {Uint8Array} binary STL file bytes
 */
export function solidsToSTL(solids) {
  const { buf } = buildSTLBuffer([{ name: 'export', solids }]);
  return new Uint8Array(buf);
}

// ───────────── STEP (browser-only) ─────────────

/**
 * Write a box to STEP via OpenCascade.js. BROWSER-ONLY: cad-occt.js imports a
 * .wasm asset URL that has no Node equivalent, so this function only exists to
 * prove the STEP channel works in the browser. Arbitrary mesh→B-rep conversion
 * (sewing tessellated triangles into a shell) is future work.
 * @param {[number, number, number]} dims - box [x, y, z]
 * @returns {Promise<Uint8Array>} STEP file bytes
 */
export async function occtBoxToStep([x, y, z]) {
  const { getOC } = await import('../lib/cad-occt.js');
  const oc = await getOC();
  const shape = new oc.BRepPrimAPI_MakeBox_1(x, y, z).Shape();
  const w = new oc.STEPControl_Writer_1();
  const mode = oc.STEPControl_AsIs ?? oc.STEPControl_StepModelType?.STEPControl_AsIs;
  w.Transfer(shape, mode, true);
  if (w.Write('export.step') !== 0) throw new Error('STEPControl_Writer.Write failed');
  const data = oc.FS.readFile('export.step');
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

// ───────────── bounds / volume ─────────────

/**
 * AABB of all solids as [minX, minY, minZ, maxX, maxY, maxZ].
 * @param {Array<{V: Float32Array|number[]}>} solids - canonical solids
 * @returns {[number, number, number, number, number, number]} combined bounds
 */
export function solidsBounds(solids) {
  const b = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
  for (const s of solids) {
    const ab = solidAABB(s);
    for (let k = 0; k < 3; k++) {
      if (ab[k] < b[k]) b[k] = ab[k];
      if (ab[3 + k] > b[3 + k]) b[3 + k] = ab[3 + k];
    }
  }
  return b;
}

/**
 * Sum of |signed volume| over all solids.
 * @param {Array<{V: Float32Array|number[], I: Uint32Array|number[]}>} solids - canonical solids
 * @returns {number} total volume
 */
export function solidsVolume(solids) {
  let v = 0;
  for (const s of solids) v += Math.abs(solidVolume(s));
  return v;
}
