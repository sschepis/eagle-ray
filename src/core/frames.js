/**
 * Single coordinate convention for the project, as pure math over plain [x,y,z] arrays.
 * Craft frame: origin at the nose, +x forward (thrust), +y starboard, +z up, units mm.
 */

export const CRAFT_FORWARD = [1, 0, 0];
export const CRAFT_STARBOARD = [0, 1, 0];
export const CRAFT_UP = [0, 0, 1];

/** Craft -> NED (north, east, down): negate z. */
export const craftToNED = ([x, y, z]) => [x, y, -z];
/** NED -> Craft: negate d. */
export const nedToCraft = ([n, e, d]) => [n, e, -d];

/** Craft -> Three.js scene frame (+y up): swap y and z. */
export const craftToThree = ([x, y, z]) => [x, z, y];
/** Three.js scene frame -> Craft: symmetric swap. */
export const threeToCraft = ([x, y, z]) => [x, z, y];

/**
 * Body 3-2-1 intrinsic Euler (yaw about craft z-up, then pitch about y-starboard,
 * then roll about x-forward), radians in, quaternion [x,y,z,w] out.
 */
export function quatFromEuler(roll, pitch, yaw) {
  const cr = Math.cos(roll / 2), sr = Math.sin(roll / 2);
  const cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2);
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2);
  return [
    sr * cp * cy - cr * sp * sy, // x
    cr * sp * cy + sr * cp * sy, // y
    cr * cp * sy - sr * sp * cy, // z
    cr * cp * cy + sr * sp * sy, // w
  ];
}

/** Rotate vector v by quaternion q (Hamilton convention, as used by three.js). */
export function rotateVecByQuat(q, v) {
  const [qx, qy, qz, qw] = q;
  const [vx, vy, vz] = v;
  const ix = qw * vx + qy * vz - qz * vy;
  const iy = qw * vy + qz * vx - qx * vz;
  const iz = qw * vz + qx * vy - qy * vx;
  const iw = -qx * vx - qy * vy - qz * vz;
  return [
    ix * qw + iw * -qx + iy * -qz - iz * -qy,
    iy * qw + iw * -qy + iz * -qx - ix * -qz,
    iz * qw + iw * -qz + ix * -qy - iy * -qx,
  ];
}
