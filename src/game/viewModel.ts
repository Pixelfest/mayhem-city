import * as THREE from 'three';
import { clamp } from '../core/math';
import { TUBE_MOUTH, type LauncherModule } from '../weapon/launcher';
import { buildLauncher, type LauncherModel } from '../weapon/launcherModel';
import { MUZZLE, type PistolModule } from '../weapon/pistol';
import { buildPistol, type PistolModel } from '../weapon/pistolModel';

const SLIDE_TRAVEL = 0.045;
const RECOIL_TIME = 0.1;
const FLASH_TIME = 0.04;
/** Where the gun turns when it kicks or dips: in the grip. */
const PIVOT = new THREE.Vector3(0, -0.06, 0.18);

/**
 * The gun you hold, in first person. It lives in its own scene with its own camera at the origin
 * and is drawn over the world, so it never pokes into a wall or a person. The pose follows the
 * pistol's simulation state, so pause and slow motion apply to it too.
 */
export type Weapon = 'pistol' | 'launcher';

export class ViewModel {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(55, 1, 0.01, 10);
  private readonly sun = new THREE.DirectionalLight(0xfff4e0, 2.4);
  private readonly model: PistolModel;
  private readonly body = new THREE.Group();
  private readonly launcher: LauncherModel;
  private readonly pistolHolder = new THREE.Group();
  private readonly launcherHolder = new THREE.Group();
  private emptied = false;

  constructor(skin: number, sleeve: number) {
    this.model = buildPistol(skin, sleeve);
    // `root` sits at the muzzle; `body` turns everything about the grip.
    const holder = this.pistolHolder;
    holder.position.copy(MUZZLE);
    holder.rotation.y = 0.05;
    this.body.position.copy(PIVOT);
    this.model.root.position.copy(PIVOT).negate();
    this.body.add(this.model.root);
    holder.add(this.body);
    this.launcher = buildLauncher(skin, sleeve);
    this.launcherHolder.position.copy(TUBE_MOUTH);
    this.launcherHolder.add(this.launcher.root);
    this.scene.add(holder, this.launcherHolder, new THREE.HemisphereLight(0xdcecff, 0x5d6b40, 1.3), this.sun);
  }

  /** `world` is the first-person camera: same lens, and its turn says where the sun is. */
  update(weapon: Weapon, pistol: PistolModule, launcher: LauncherModule, world: THREE.PerspectiveCamera, sunDirection: THREE.Vector3): void {
    if (this.camera.aspect !== world.aspect || this.camera.fov !== world.fov) {
      this.camera.aspect = world.aspect;
      this.camera.fov = world.fov;
      this.camera.updateProjectionMatrix();
    }
    this.sun.position.copy(sunDirection).applyQuaternion(world.quaternion.clone().invert());
    this.pistolHolder.visible = weapon === 'pistol';
    this.launcherHolder.visible = weapon === 'launcher';
    if (weapon === 'launcher') this.poseLauncher(launcher);
    else this.posePistol(pistol);
  }

  /** The kick on firing, and loading: the tube comes in and the left hand pushes a rocket into it. */
  private poseLauncher(launcher: LauncherModule): void {
    const { root, rocket, leftHand } = this.launcher;
    const p = launcher.progress;
    const loading = !launcher.loaded;
    const kick = launcher.sinceShot < 0.25 ? 1 - launcher.sinceShot / 0.25 : 0;
    // 0 → 1 → 0: the tube is pulled in across you so you can reach its mouth.
    const dip = loading ? clamp(Math.min(p / 0.2, (1 - p) / 0.15), 0, 1) : 0;
    root.position.set(-0.07 * dip, -0.02 * dip, 0.08 * kick + 0.12 * dip);
    root.rotation.set(0.08 * kick + 0.12 * dip, 0.32 * dip, 0);
    // The hand goes down for the next rocket (0.2…0.4), brings it in front (0.4…0.65) and pushes
    // it in (0.65…0.85), then returns to its grip.
    const fetch = clamp((p - 0.4) / 0.25, 0, 1);
    const push = clamp((p - 0.65) / 0.2, 0, 1);
    const back = clamp((p - 0.85) / 0.15, 0, 1);
    rocket.visible = !loading || p > 0.4;
    const low = loading ? 1 - fetch : 0;
    const outFront = loading ? 1 - push : 0;
    rocket.position.set(-0.12 * low, -0.22 * low, 0.02 - 0.3 * outFront);
    // The hand holds the rocket just behind its head.
    const toRocket = new THREE.Vector3(rocket.position.x, rocket.position.y + 0.075, rocket.position.z - 0.46);
    const away = new THREE.Vector3(-0.12, -0.22, -0.3);
    leftHand.position.set(0, 0, 0);
    if (!loading) return;
    if (p < 0.4) leftHand.position.lerp(away, clamp((p - 0.2) / 0.2, 0, 1));
    else leftHand.position.copy(toRocket).lerp(new THREE.Vector3(), back);
  }

  private posePistol(pistol: PistolModule): void {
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
