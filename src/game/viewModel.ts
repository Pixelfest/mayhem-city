import * as THREE from 'three';
import { clamp } from '../core/math';
import { TUBE_MOUTH, type LauncherModule } from '../weapon/launcher';
import { buildLauncher, type LauncherModel } from '../weapon/launcherModel';
import type { GunModule } from '../weapon/gun';
import { PISTOL_MUZZLE, buildPistol, type PistolModel } from '../weapon/pistolModel';
import { RIFLE_MUZZLE, buildRifle, type RifleModel } from '../weapon/rifleModel';

const SLIDE_TRAVEL = 0.045;
const RECOIL_TIME = 0.1;
const FLASH_TIME = 0.04;
/** Where the gun turns when it kicks or dips: in the grip. */
const PIVOT = new THREE.Vector3(0, -0.06, 0.18);
/** Where the AK turns when it kicks or tips for a reload: at the pistol grip (from the muzzle). */
const RIFLE_PIVOT = new THREE.Vector3(0, -0.06, 0.62);
/** How far the charging handle travels back. */
const BOLT_TRAVEL = 0.07;
/**
 * The AK's reload, as shares of it: the gun tips (0…tip, back from 1-tip), the old magazine drops
 * out, the left hand goes down and brings the new one up into the well, and after an empty
 * magazine the hand pulls the charging handle.
 */
const RIFLE_LOAD = {
  tip: 0.15,
  out: [0.12, 0.3],
  fetch: [0.32, 0.5],
  in: [0.5, 0.68],
  charge: [0.72, 0.86],
} as const;
/** Where the launcher turns while loading: in the right hand, on the trigger grip (from the tube mouth). */
const GRIP = new THREE.Vector3(0, -0.08, 0.31);
/**
 * The loading, as shares of the reload. The right hand turns the launcher in across you, muzzle left
 * and a little down, so the left hand can reach the mouth; the left hand drops for a rocket, brings
 * it up in front of the mouth, pushes it in and goes back to its grip; then the launcher turns back.
 */
const LOAD = {
  /** The launcher turns in (0…turnIn) and back (turnBack…1). */
  turnIn: 0.22,
  turnBack: 0.8,
  /** The left hand lets go and drops out of sight. */
  drop: [0.08, 0.3],
  /** It comes up with the rocket, in front of the mouth. */
  fetch: [0.3, 0.56],
  /** It pushes the rocket in. */
  push: [0.58, 0.74],
  /** And goes back to its grip. */
  back: [0.74, 0.9],
} as const;
/** How far the launcher turns when loading (radians): muzzle left, down, canted; and how far it comes in (m). */
const TURN = { yaw: 0.62, pitch: -0.2, roll: 0.35 };
const TURN_SHIFT = new THREE.Vector3(-0.05, -0.03, 0.1);
/** Where the left hand goes for a rocket, and where the rocket is then (in the launcher's frame). */
const DROPPED = new THREE.Vector3(-0.12, -0.38, 0.1);
/** The rocket, held out in front of the mouth before it goes in. */
const OUT_FRONT = -0.36;
/** Where on the rocket the left palm holds it, from the rocket's origin. */
const HOLD = new THREE.Vector3(0, -0.06, -0.02);
/** The left palm's place when on its grip (launcherModel.ts). */
const LEFT_PALM = new THREE.Vector3(-0.008, -0.085, 0.46);

/** 0 → 1 between a and b, eased at both ends. */
const ease = (p: number, a: number, b: number): number => {
  const t = clamp((p - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * The gun you hold, in first person. It lives in its own scene with its own camera at the origin
 * and is drawn over the world, so it never pokes into a wall or a person. The pose follows the
 * pistol's simulation state, so pause and slow motion apply to it too.
 */
export type Weapon = 'pistol' | 'rifle' | 'launcher';
export const WEAPONS: readonly Weapon[] = ['pistol', 'rifle', 'launcher'];

export class ViewModel {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(55, 1, 0.01, 10);
  private readonly sun = new THREE.DirectionalLight(0xfff4e0, 2.4);
  private readonly model: PistolModel;
  private readonly body = new THREE.Group();
  private readonly launcher: LauncherModel;
  private readonly pistolHolder = new THREE.Group();
  private readonly rifle: RifleModel;
  private readonly rifleHolder = new THREE.Group();
  /** Turns the AK about its grip. */
  private readonly rifleBody = new THREE.Group();
  private rifleEmptied = false;
  private readonly launcherHolder = new THREE.Group();
  /** Turns the launcher about the right hand's grip. */
  private readonly launcherBody = new THREE.Group();
  private emptied = false;

  constructor(skin: number, sleeve: number) {
    this.model = buildPistol(skin, sleeve);
    // `root` sits at the muzzle; `body` turns everything about the grip.
    const holder = this.pistolHolder;
    holder.position.copy(PISTOL_MUZZLE);
    holder.rotation.y = 0.05;
    this.body.position.copy(PIVOT);
    this.model.root.position.copy(PIVOT).negate();
    this.body.add(this.model.root);
    holder.add(this.body);
    this.launcher = buildLauncher(skin, sleeve);
    this.launcherHolder.position.copy(TUBE_MOUTH);
    this.launcherBody.position.copy(GRIP);
    this.launcher.root.position.copy(GRIP).negate();
    this.launcherBody.add(this.launcher.root);
    this.launcherHolder.add(this.launcherBody);
    this.rifle = buildRifle(skin, sleeve);
    this.rifleHolder.position.copy(RIFLE_MUZZLE);
    this.rifleHolder.rotation.y = 0.07;
    this.rifleBody.position.copy(RIFLE_PIVOT);
    this.rifle.root.position.copy(RIFLE_PIVOT).negate();
    this.rifleBody.add(this.rifle.root);
    this.rifleHolder.add(this.rifleBody);
    this.scene.add(holder, this.rifleHolder, this.launcherHolder, new THREE.HemisphereLight(0xdcecff, 0x5d6b40, 1.3), this.sun);
  }

  /** `world` is the first-person camera: same lens, and its turn says where the sun is. */
  update(weapon: Weapon, pistol: GunModule, rifle: GunModule, launcher: LauncherModule, world: THREE.PerspectiveCamera, sunDirection: THREE.Vector3): void {
    if (this.camera.aspect !== world.aspect || this.camera.fov !== world.fov) {
      this.camera.aspect = world.aspect;
      this.camera.fov = world.fov;
      this.camera.updateProjectionMatrix();
    }
    this.sun.position.copy(sunDirection).applyQuaternion(world.quaternion.clone().invert());
    this.pistolHolder.visible = weapon === 'pistol';
    this.rifleHolder.visible = weapon === 'rifle';
    this.launcherHolder.visible = weapon === 'launcher';
    if (weapon === 'launcher') this.poseLauncher(launcher);
    else if (weapon === 'rifle') this.poseRifle(rifle);
    else this.posePistol(pistol);
  }

  /**
   * The kick on firing, and loading (see LOAD): the right hand turns the launcher in, the left hand
   * fetches a rocket, pushes it into the mouth and goes back to its grip.
   */
  private poseLauncher(launcher: LauncherModule): void {
    const { rocket, leftHand } = this.launcher;
    const body = this.launcherBody;
    const p = launcher.progress;
    const loading = !launcher.loaded;
    const kick = launcher.sinceShot < 0.25 ? (1 - launcher.sinceShot / 0.25) ** 2 : 0;
    const turn = loading ? ease(p, 0, LOAD.turnIn) * (1 - ease(p, LOAD.turnBack, 1)) : 0;
    body.position.copy(GRIP).addScaledVector(TURN_SHIFT, turn);
    body.position.z += 0.08 * kick;
    body.rotation.set(0.1 * kick + TURN.pitch * turn, TURN.yaw * turn, TURN.roll * turn, 'YXZ');

    leftHand.position.set(0, 0, 0);
    rocket.position.set(0, 0, 0.02);
    rocket.rotation.set(0, 0, 0);
    rocket.visible = true;
    if (!loading) return;
    const drop = ease(p, ...LOAD.drop);
    const fetch = ease(p, ...LOAD.fetch);
    const push = ease(p, ...LOAD.push);
    const back = ease(p, ...LOAD.back);
    // The rocket: below, tipped, then lined up in front of the mouth, then in.
    rocket.visible = p >= LOAD.fetch[0];
    rocket.position.copy(DROPPED).lerp(new THREE.Vector3(0, 0, OUT_FRONT), fetch);
    rocket.position.z += (0.02 - OUT_FRONT) * push;
    rocket.rotation.set(0.7 * (1 - fetch), 0, 0.4 * (1 - fetch));
    // The palm holds it just behind its head: it drops to where the rocket waits, then goes back.
    const onRocket = HOLD.clone().applyEuler(rocket.rotation).add(rocket.position).sub(LEFT_PALM);
    leftHand.position.copy(onRocket).multiplyScalar(p < LOAD.fetch[0] ? drop : 1 - back);
  }

  /**
   * A short kick per shot, and the reload (see RIFLE_LOAD): the gun rolls onto its right side, the
   * magazine drops out, the left hand brings the next and, after an empty one, works the handle.
   */
  private poseRifle(rifle: GunModule): void {
    const { magazine: ammo, sinceShot } = rifle;
    const { magazine, bolt, leftHand, flash } = this.rifle;
    const kick = sinceShot < RECOIL_TIME * 0.8 ? 1 - sinceShot / (RECOIL_TIME * 0.8) : 0;
    const p = ammo.progress;
    const reloading = ammo.reloading;
    const tip = reloading ? Math.min(1, p / RIFLE_LOAD.tip, (1 - p) / RIFLE_LOAD.tip) : 0;
    if (ammo.rounds === 0) this.rifleEmptied = true;
    if (!reloading) this.rifleEmptied = false;

    this.rifleBody.position.copy(RIFLE_PIVOT).add(new THREE.Vector3(-0.06 * tip, 0.05 * tip, 0.025 * kick));
    // A little climb and a shake that differs per shot.
    const shake = Math.sin(rifle.shots * 2.1) * 0.012 * kick;
    // For the reload it tips down and rolls onto its right side, so you see the magazine well.
    this.rifleBody.rotation.set(0.05 * kick - 0.15 * tip, shake + 0.25 * tip, -0.9 * tip, 'YXZ');

    const out = reloading ? ease(p, ...RIFLE_LOAD.out) : 0;
    const into = reloading ? ease(p, ...RIFLE_LOAD.in) : 0;
    const charge = this.rifleEmptied ? ease(p, ...RIFLE_LOAD.charge) : 0;
    const charged = this.rifleEmptied && p > RIFLE_LOAD.charge[1];
    // The old magazine drops; the new one comes from below with the hand and goes in.
    const fresh = reloading && p >= RIFLE_LOAD.fetch[0];
    magazine.position.set(0, fresh ? -0.3 * (1 - into) : -0.3 * out, fresh ? 0.05 * (1 - into) : 0);
    magazine.rotation.x = fresh ? -0.4 * (1 - into) : 0.3 * out;
    magazine.visible = !reloading || p < RIFLE_LOAD.out[1] || fresh;
    // The left hand: from the handguard down (out), with the magazine up into the well, to the
    // handle and back.
    const toMag = new THREE.Vector3(0.0, -0.16, 0.16);
    const down = reloading ? (fresh ? 1 - into : ease(p, RIFLE_LOAD.out[0], RIFLE_LOAD.fetch[0])) : 0;
    const handle = this.rifleEmptied ? Math.min(ease(p, RIFLE_LOAD.in[1], RIFLE_LOAD.charge[0]), 1 - ease(p, RIFLE_LOAD.charge[1], 0.98)) : 0;
    leftHand.position.copy(toMag).multiplyScalar(down);
    leftHand.position.add(new THREE.Vector3(0.05, 0.03, 0.18 + BOLT_TRAVEL * charge).multiplyScalar(handle));
    // The handle runs back on each shot, and when charged after an empty magazine.
    bolt.position.z = 0.52 + (kick > 0 ? BOLT_TRAVEL * kick : 0) + (charged ? 0 : BOLT_TRAVEL * charge);

    flash.visible = sinceShot < FLASH_TIME;
    flash.rotation.z = rifle.shots * 2.4;
  }

  private posePistol(pistol: GunModule): void {
    const { magazine: ammo, sinceShot } = pistol;
    const { slide, hammer, magazine, leftHand, flash } = this.model;
    const kick = sinceShot < RECOIL_TIME ? 1 - sinceShot / RECOIL_TIME : 0;
    const p = ammo.progress;
    // 0 → 1 → 0 over the reload: the gun comes up, in and tipped, so you see the magazine, and back.
    const dip = ammo.reloading ? Math.min(1, p / 0.15, (1 - p) / 0.15) : 0;
    if (ammo.rounds === 0) this.emptied = true;
    if (!ammo.reloading) this.emptied = false;

    this.body.position.copy(PIVOT).add(new THREE.Vector3(-0.045 * dip, 0.03 * dip, 0.018 * kick));
    this.body.rotation.set(0.13 * kick + 0.35 * dip, 0, 0.5 * dip);
    const locked = this.emptied && p < 0.85;
    slide.position.z = locked ? SLIDE_TRAVEL * 0.8 : sinceShot < RECOIL_TIME ? SLIDE_TRAVEL * kick : 0;
    hammer.rotation.x = sinceShot < 0.03 ? 0 : 0.35;

    // Old magazine out (0.15…0.35), new one in with the left hand (0.45…0.7).
    const out = ammo.reloading ? (p < 0.45 ? clamp((p - 0.15) / 0.2, 0, 1) : 1 - clamp((p - 0.45) / 0.25, 0, 1)) : 0;
    magazine.position.y = -0.2 * out;
    magazine.visible = !(ammo.reloading && p > 0.35 && p < 0.45);
    leftHand.position.set(-0.01 * out, -0.2 * out, 0.02 * out);

    flash.visible = sinceShot < FLASH_TIME;
    flash.rotation.z = pistol.shots * 2.4;
  }
}
