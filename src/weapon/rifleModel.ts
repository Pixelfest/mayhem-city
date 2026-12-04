import * as THREE from 'three';
import { BOX, joint, part } from '../people/parts';
import { PALETTE as P } from '../world/palette';
import { forearm } from './pistolModel';

/**
 * Where the muzzle is, seen from the eyes (x right, y up, z back), in metres. The view model puts
 * the barrel exactly here, so bullets leave the gun you see.
 */
export const RIFLE_MUZZLE = new THREE.Vector3(0.17, -0.17, -1.02);

/**
 * A low-poly AK-47, to scale (870 mm long, a 415 mm barrel), with the hands holding it. The origin
 * is the muzzle and it points to -z. What gives it away: the gas tube over the barrel, the wooden
 * handguard and stock, the tall front sight and the curved magazine.
 */
export interface RifleModel {
  root: THREE.Group;
  /** The curved magazine; it drops out and the left hand brings the next. */
  magazine: THREE.Group;
  /** The charging handle on the right; pulled back after an empty magazine, and on every shot. */
  bolt: THREE.Group;
  /** The supporting hand, on the handguard. */
  leftHand: THREE.Group;
  /** The muzzle flash, hidden except just after a shot. */
  flash: THREE.Group;
}

/** Where the magazine hangs, under the front of the receiver. */
export const MAGAZINE_WELL = new THREE.Vector3(0, -0.035, 0.49);

export function buildRifle(skin: number, sleeve: number): RifleModel {
  const root = new THREE.Group();
  root.name = 'ak47';
  const { steel, bluing, wood, black, orange } = P.weapon;
  const add = (parent: THREE.Object3D, name: string, color: number, x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0) => {
    const m = part(name, BOX, color, x, y, z, sx, sy, sz);
    m.rotation.x = rx;
    parent.add(m);
    return m;
  };
  const rod = (name: string, color: number, radius: number, y: number, z0: number, z1: number) => {
    const m = part(name, new THREE.CylinderGeometry(0.5, 0.5, 1, 7).rotateX(Math.PI / 2), color, 0, y, (z0 + z1) / 2, radius * 2, radius * 2, z1 - z0);
    root.add(m);
    return m;
  };

  // Barrel, muzzle nut, front sight and the gas tube over the barrel.
  rod('muzzleNut', black, 0.011, 0, 0, 0.03);
  rod('barrel', bluing, 0.0085, 0, 0.03, 0.42);
  add(root, 'frontSightBlock', bluing, 0, 0.004, 0.05, 0.022, 0.03, 0.03);
  for (const x of [-0.008, 0.008]) add(root, 'sightEar', bluing, x, 0.03, 0.05, 0.004, 0.035, 0.012);
  add(root, 'frontSight', black, 0, 0.03, 0.05, 0.003, 0.03, 0.004);
  add(root, 'gasBlock', bluing, 0, 0.014, 0.14, 0.02, 0.044, 0.03);
  rod('gasTube', bluing, 0.011, 0.028, 0.14, 0.26);

  // The wooden handguard, below the barrel and on top round the gas tube.
  add(root, 'handguard', wood, 0, -0.006, 0.33, 0.046, 0.044, 0.17);
  add(root, 'upperGuard', wood, 0, 0.029, 0.33, 0.032, 0.026, 0.15);
  add(root, 'guardRing', bluing, 0, 0.005, 0.25, 0.05, 0.07, 0.012);

  // Receiver, the ribbed dust cover over it, the rear sight in front of it.
  add(root, 'receiver', steel, 0, -0.004, 0.565, 0.044, 0.054, 0.31);
  add(root, 'dustCover', bluing, 0, 0.03, 0.59, 0.038, 0.018, 0.26);
  add(root, 'rearSightBlock', bluing, 0, 0.026, 0.43, 0.034, 0.026, 0.03);
  add(root, 'rearSight', black, 0, 0.042, 0.45, 0.024, 0.006, 0.07);
  add(root, 'selector', steel, 0.024, 0.006, 0.56, 0.004, 0.012, 0.13);

  // Trigger, guard and the pistol grip, leaning back.
  add(root, 'trigger', black, 0, -0.045, 0.59, 0.006, 0.024, 0.006, -0.3);
  add(root, 'guardBottom', bluing, 0, -0.068, 0.6, 0.012, 0.005, 0.085);
  add(root, 'grip', orange, 0, -0.085, 0.665, 0.03, 0.1, 0.038, -0.35);

  // The stock: narrow at the receiver, deep at the butt, dropping a little.
  const stock = new THREE.Group();
  stock.name = 'stock';
  stock.position.set(0, -0.01, 0.72);
  stock.rotation.x = 0.12;
  add(stock, 'wrist', wood, 0, -0.008, 0.04, 0.036, 0.05, 0.1);
  add(stock, 'stockBody', wood, 0, -0.025, 0.15, 0.04, 0.08, 0.14);
  add(stock, 'butt', wood, 0, -0.035, 0.24, 0.042, 0.11, 0.05);
  add(stock, 'buttPlate', black, 0, -0.035, 0.27, 0.044, 0.112, 0.008);
  root.add(stock);

  // The magazine curves forward as it goes down, in four pieces, each turned a little more.
  const well = new THREE.Group();
  well.name = 'magazineWell';
  well.position.copy(MAGAZINE_WELL);
  const magazine = new THREE.Group();
  magazine.name = 'magazine';
  let y = 0;
  let z = 0;
  const piece = 0.052;
  for (let i = 0; i < 4; i++) {
    const turn = 0.12 + i * 0.13;
    y -= Math.cos(turn) * piece * 0.5;
    z -= Math.sin(turn) * piece * 0.5;
    add(magazine, 'magazineBody', orange, 0, y, z, 0.026, piece + 0.004, 0.064 - i * 0.002, turn);
    y -= Math.cos(turn) * piece * 0.5;
    z -= Math.sin(turn) * piece * 0.5;
  }
  add(magazine, 'magazineLip', bluing, 0, -0.004, -0.002, 0.028, 0.012, 0.06);
  well.add(magazine);
  root.add(well);

  const bolt = joint('bolt', 0.026, 0.012, 0.52);
  add(bolt, 'chargingHandle', steel, 0.012, 0, 0, 0.022, 0.012, 0.014);
  root.add(bolt);

  // The right hand on the grip, finger on the trigger.
  const rightHand = joint('rightHand', 0, 0, 0);
  add(rightHand, 'palm', skin, 0.014, -0.08, 0.675, 0.036, 0.07, 0.044, -0.35);
  add(rightHand, 'fingers', skin, -0.004, -0.092, 0.64, 0.05, 0.056, 0.02, -0.35);
  add(rightHand, 'triggerFinger', skin, 0.019, -0.045, 0.6, 0.014, 0.014, 0.05);
  add(rightHand, 'thumb', skin, -0.022, -0.035, 0.64, 0.016, 0.018, 0.05);
  rightHand.add(forearm(skin, sleeve, new THREE.Vector3(0.016, -0.11, 0.7), new THREE.Vector3(0.12, -0.24, 0.94)));
  root.add(rightHand);

  // The left hand from below, round the handguard.
  const leftHand = joint('leftHand', 0, 0, 0);
  add(leftHand, 'palm', skin, -0.012, -0.034, 0.34, 0.03, 0.05, 0.08);
  add(leftHand, 'fingers', skin, 0.026, -0.012, 0.34, 0.016, 0.044, 0.07);
  add(leftHand, 'thumb', skin, -0.028, 0.012, 0.33, 0.014, 0.016, 0.05);
  leftHand.add(forearm(skin, sleeve, new THREE.Vector3(-0.02, -0.055, 0.36), new THREE.Vector3(-0.2, -0.24, 0.6)));
  root.add(leftHand);

  const flash = new THREE.Group();
  flash.name = 'flash';
  const glow = new THREE.MeshBasicMaterial({ color: 0xffc45a, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
  const star = new THREE.OctahedronGeometry(1, 0);
  for (const [sx, sy, sz] of [[0.018, 0.018, 0.09], [0.06, 0.008, 0.016], [0.008, 0.06, 0.016]]) {
    const m = new THREE.Mesh(star, glow);
    m.scale.set(sx, sy, sz);
    m.position.z = -sz * 0.6;
    flash.add(m);
  }
  flash.visible = false;
  root.add(flash);

  return { root, magazine, bolt, leftHand, flash };
}
