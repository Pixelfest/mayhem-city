import * as THREE from 'three';
import { PALETTE as P } from '../world/palette';
import { BOX, flatMaterial, frustum, joint, part } from '../people/parts';
import { buildRocket } from './launcher';

/**
 * A low-poly RPG-7 on your right shoulder, to scale (a 40 mm tube, 95 cm long), with your hands.
 * The origin is the front of the tube and it points to -z. The rocket sticks out of the front, and
 * the left hand brings the next one and pushes it in.
 */
export interface LauncherModel {
  root: THREE.Group;
  /** The rocket in the tube; moved while loading. */
  rocket: THREE.Group;
  /** The hand on the front grip; it fetches the next rocket. */
  leftHand: THREE.Group;
}

export function buildLauncher(skin: number, sleeve: number): LauncherModel {
  const root = new THREE.Group();
  root.name = 'rpg7';
  const tube = (name: string, color: number, radius: number, z0: number, z1: number, end = radius) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, end, z1 - z0, 8).rotateX(-Math.PI / 2), flatMaterial(color));
    m.name = name;
    m.position.z = (z0 + z1) / 2;
    root.add(m);
  };
  const add = (parent: THREE.Object3D, name: string, color: number, x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0) => {
    const m = part(name, BOX, color, x, y, z, sx, sy, sz);
    m.rotation.x = rx;
    parent.add(m);
    return m;
  };

  tube('muzzle', P.weapon.black, 0.032, 0, 0.04);
  tube('tube', P.weapon.olive, 0.028, 0.04, 0.34);
  // The wooden heat guard, then the thicker chamber and the flared tail.
  tube('guard', P.weapon.wood, 0.042, 0.34, 0.62);
  tube('chamber', P.weapon.olive, 0.033, 0.62, 0.8);
  tube('tail', P.weapon.black, 0.032, 0.8, 0.95, 0.065);
  add(root, 'frontSight', P.weapon.black, 0, 0.045, 0.12, 0.006, 0.04, 0.012);
  add(root, 'rearSight', P.weapon.black, 0, 0.055, 0.36, 0.014, 0.03, 0.012);
  add(root, 'grip', P.weapon.wood, 0, -0.08, 0.3, 0.026, 0.09, 0.034, -0.2);
  add(root, 'trigger', P.weapon.black, 0, -0.045, 0.27, 0.008, 0.03, 0.008);
  add(root, 'rearGrip', P.weapon.wood, 0, -0.08, 0.45, 0.026, 0.09, 0.034, -0.2);

  const rocket = buildRocket();
  // Its head stands out of the mouth; the tail is inside.
  rocket.position.z = 0.02;
  root.add(rocket);

  const rightHand = joint('rightHand', 0, 0, 0);
  add(rightHand, 'palm', skin, 0.01, -0.085, 0.31, 0.044, 0.07, 0.044, -0.2);
  rightHand.add(forearm(skin, sleeve, new THREE.Vector3(0.02, -0.11, 0.33), new THREE.Vector3(0.14, -0.24, 0.55)));
  root.add(rightHand);

  const leftHand = joint('leftHand', 0, 0, 0);
  add(leftHand, 'palm', skin, -0.008, -0.085, 0.46, 0.044, 0.07, 0.044, -0.2);
  leftHand.add(forearm(skin, sleeve, new THREE.Vector3(-0.025, -0.11, 0.47), new THREE.Vector3(-0.26, -0.26, 0.6)));
  root.add(leftHand);

  return { root, rocket, leftHand };
}

/** A wrist and a sleeve running from the hand off the bottom of the screen. */
function forearm(skin: number, sleeve: number, wrist: THREE.Vector3, elbow: THREE.Vector3): THREE.Group {
  const arm = new THREE.Group();
  arm.name = 'forearm';
  const way = elbow.clone().sub(wrist);
  const length = way.length();
  arm.position.copy(wrist);
  arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.normalize());
  const wristMesh = part('wrist', frustum(1.2), skin, 0, length * 0.1, 0, 0.042, length * 0.2, 0.038);
  const sleeveMesh = new THREE.Mesh(frustum(1.35), flatMaterial(sleeve));
  sleeveMesh.name = 'sleeve';
  sleeveMesh.position.y = length * 0.6;
  sleeveMesh.scale.set(0.06, length * 0.8, 0.056);
  arm.add(wristMesh, sleeveMesh);
  return arm;
}
