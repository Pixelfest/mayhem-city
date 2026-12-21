import type { IncidentRegistry } from '../incidents/registry';
import * as THREE from 'three';
import type { BlastModule } from '../blast/blastModule';
import type { BuildingsModule } from '../buildings/buildingsModule';
import { round } from '../core/math';
import type { GameModule } from '../core/module';
import type { Rng } from '../core/rng';
import type { World } from '../core/world';
import type { PeopleModule } from '../people/people';
import type { PlayerModule } from '../player/player';
import { PALETTE } from '../world/palette';
import { castShot, type Target } from './cast';
import { launcherSettings, type LauncherSettings } from './settings';

/** Where the front of the tube is, seen from the eyes (x right, y up, z back), in metres. */
export const TUBE_MOUTH = new THREE.Vector3(0.17, -0.09, -0.8);

export interface LauncherSnapshot {
  loaded: boolean;
  reloading: boolean;
  shots: number;
  rockets: { x: number; y: number; z: number; speed: number }[];
}

interface Rocket {
  position: THREE.Vector3;
  direction: THREE.Vector3;
  speed: number;
  age: number;
  travelled: number;
  /** Metres since the last puff of the trail. */
  trail: number;
  mesh: THREE.Group;
}

/** A rocket with its pointed head at the front (-z), about 90 cm long. */
export function buildRocket(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'rocket';
  const head = new THREE.MeshStandardMaterial({ color: PALETTE.weapon.olive, flatShading: true, roughness: 0.7 });
  const dark = new THREE.MeshStandardMaterial({ color: PALETTE.weapon.black, flatShading: true, roughness: 0.5 });
  const add = (geo: THREE.BufferGeometry, material: THREE.Material, z: number) => {
    const m = new THREE.Mesh(geo.rotateX(-Math.PI / 2), material);
    m.position.z = z;
    group.add(m);
  };
  add(new THREE.ConeGeometry(0.043, 0.17, 8), head, -0.22);
  add(new THREE.CylinderGeometry(0.043, 0.025, 0.09, 8).rotateX(Math.PI), head, -0.09);
  add(new THREE.CylinderGeometry(0.018, 0.018, 0.4, 6), dark, 0.155);
  for (const a of [0, Math.PI / 2]) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.004, 0.07), dark);
    fin.rotation.z = a;
    fin.position.z = 0.33;
    group.add(fin);
  }
  return group;
}

/**
 * The rocket launcher (an RPG-7): one rocket in the tube, loaded again after each shot, and the
 * rockets in the air. The simulation only; what you hold is game/viewModel.ts. A rocket flies
 * straight, speeding up, and explodes on whatever it meets (blast/). Add it after the player and
 * the blast.
 */
export class LauncherModule implements GameModule {
  readonly id = 'launcher';
  settings!: LauncherSettings;
  /** Where you look up (+) or down, in radians. The game copies it from the camera. */
  pitch = 0;
  shots = 0;
  /** Seconds since the last shot. */
  sinceShot = Infinity;
  /** Seconds left of loading; 0 when a rocket is in the tube. */
  reloadLeft = 0;
  /** In your hands: the building you aim at is broken up ahead of time, off the page's thread. */
  held = false;
  private sinceAimCheck = 0;
  private triggerPulled = false;
  private readonly rockets: Rocket[] = [];
  private readonly group = new THREE.Group();
  private model!: THREE.Group;
  private rng!: Rng;

  constructor(
    private readonly player: PlayerModule,
    private readonly people: PeopleModule,
    private readonly blast: BlastModule,
    private readonly buildings: BuildingsModule,
  ) {}

  init(world: World): void {
    this.settings = launcherSettings(world.city);
    this.rng = world.rng.fork('launcher');
    this.model = buildRocket();
    this.group.name = 'launcher';
    world.scene.add(this.group);
  }

  get loaded(): boolean {
    return this.reloadLeft <= 0;
  }

  /** How far the loading is, 0…1 (0 when loaded). */
  get progress(): number {
    return this.loaded ? 0 : 1 - this.reloadLeft / this.settings.reload;
  }

  /** Pull the trigger once. The shot happens in the next simulation step. */
  pull(): void {
    this.triggerPulled = true;
  }

  clearTrigger(): void {
    this.triggerPulled = false;
  }

  afterPhysics(dt: number, world: World): void {
    this.sinceShot += dt;
    if (this.reloadLeft > 0) this.reloadLeft = this.reloadLeft - dt > 1e-9 ? this.reloadLeft - dt : 0;
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      if (this.fly(this.rockets[i], dt, world)) continue;
      this.group.remove(this.rockets[i].mesh);
      this.rockets.splice(i, 1);
    }
    // What you aim at may be hit soon. (Only asks for work in the background: changes nothing here.)
    this.sinceAimCheck += dt;
    if (this.held && this.sinceAimCheck >= this.settings.aimCheck) {
      this.sinceAimCheck = 0;
      const look = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.pitch, this.player.yaw, 0, 'YXZ'));
      const aim = castShot(world, this.player, this.people, this.player.eyePosition(new THREE.Vector3()), new THREE.Vector3(0, 0, -1).applyQuaternion(look), this.settings.aimRange);
      if (aim?.collider != null) this.buildings.expect(aim.collider);
      const you = this.player.position;
      this.buildings.prefetchNear(you.x, you.z);
    }
    // A pull while loading is lost.
    const pulled = this.triggerPulled;
    this.triggerPulled = false;
    if (pulled && this.loaded) this.shoot(world);
  }

  private shoot(world: World): void {
    this.shots++;
    this.sinceShot = 0;
    this.reloadLeft = this.settings.reload;
    const look = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.pitch, this.player.yaw, 0, 'YXZ'));
    const eye = this.player.eyePosition(new THREE.Vector3());
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(look);
    const mouth = TUBE_MOUTH.clone().applyQuaternion(look).add(eye);
    world.sound.emit('launch', mouth.x, mouth.y, mouth.z);
    this.backblast(eye, forward, look);

    // Pressed up against something: the rocket cannot start past it.
    const reach = mouth.clone().sub(eye);
    const blocked = castShot(world, this.player, this.people, eye, reach.clone().normalize(), reach.length());
    if (blocked) return this.explode(blocked, forward);
    const aim = castShot(world, this.player, this.people, eye, forward, this.settings.aimRange);
    // Break the building up while the rocket flies (in a worker).
    if (aim?.collider != null) this.buildings.expect(aim.collider);
    const target = aim ? aim.point : forward.clone().multiplyScalar(this.settings.aimRange).add(eye);
    const direction = target.clone().sub(mouth);
    if (aim && direction.dot(forward) <= 0.05) return this.explode(aim, forward);
    direction.normalize();

    const mesh = this.model.clone();
    mesh.position.copy(mouth);
    mesh.lookAt(mouth.clone().sub(direction));
    this.group.add(mesh);
    this.rockets.push({ position: mouth, direction, speed: this.settings.speed, age: 0, travelled: 0, trail: 0, mesh });
    if (world.onCombat) world.reportCombat({ kind: 'shot' }, mouth, this.id, 'player');
    world.find<IncidentRegistry>('incidents')?.shots(this.id, mouth.x, mouth.z);
  }

  private backblast(eye: THREE.Vector3, forward: THREE.Vector3, look: THREE.Quaternion): void {
    const { puffs, size, speed } = this.settings.backblast;
    const tail = new THREE.Vector3(TUBE_MOUTH.x, TUBE_MOUTH.y, 0.6).applyQuaternion(look).add(eye);
    for (let i = 0; i < puffs; i++) {
      const velocity = forward.clone().multiplyScalar(-speed * this.rng.range(0.3, 1));
      velocity.add(new THREE.Vector3(this.rng.range(-1, 1), this.rng.range(-0.5, 1), this.rng.range(-1, 1)));
      this.blast.smoke(tail.clone(), velocity, size * this.rng.range(0.6, 1.4), this.rng.range(0.4, 0.9), this.settings.trail.color);
    }
  }

  /** Move a rocket one step, checking the whole way for something in it. False when it is gone. */
  private fly(r: Rocket, dt: number, world: World): boolean {
    const s = this.settings;
    r.speed = Math.min(s.top, r.speed + s.acceleration * dt);
    const length = r.speed * dt;
    const hit = castShot(world, this.player, this.people, r.position, r.direction, length);
    const flown = hit ? hit.point.distanceTo(r.position) : length;
    this.leaveTrail(r, flown);
    // Children are not hit: it goes by them, and they run.
    this.people.nearMiss(r.position, r.position.clone().addScaledVector(r.direction, flown), this.player.position);
    if (hit) {
      this.explode(hit, r.direction);
      return false;
    }
    r.position.addScaledVector(r.direction, length);
    r.travelled += length;
    r.age += dt;
    r.mesh.position.copy(r.position);
    return r.age < s.life && r.position.y > -1;
  }

  /** Small puffs along the way flown, none close to your eyes. */
  private leaveTrail(r: Rocket, flown: number): void {
    const t = this.settings.trail;
    const start = r.trail;
    for (let d = t.every - start; d <= flown; d += t.every) {
      if (r.travelled + d < t.from) continue;
      const at = r.position.clone().addScaledVector(r.direction, d);
      const velocity = new THREE.Vector3(this.rng.range(-0.15, 0.15), t.rise * this.rng.range(0.5, 1.5), this.rng.range(-0.15, 0.15));
      this.blast.smoke(at, velocity, t.size * this.rng.range(0.7, 1.3), t.life * this.rng.range(0.6, 1), t.color);
    }
    r.trail = (start + flown) % t.every;
  }

  private explode(hit: Target, direction: THREE.Vector3): void {
    // A person has no surface worth the name: out of them, back the way it came.
    const normal = hit.person ? direction.clone().negate().setY(Math.max(0.5, -direction.y)).normalize() : hit.normal;
    this.blast.explode({ point: hit.point, normal, collider: hit.collider });
  }

  /** Where the rockets in flight are now (for their sound). */
  inFlight(): readonly THREE.Vector3[] {
    return this.rockets.map((r) => r.position);
  }

  snapshot(): LauncherSnapshot {
    return {
      loaded: this.loaded,
      reloading: !this.loaded,
      shots: this.shots,
      rockets: this.rockets.map(({ position: p, speed }) => ({ x: round(p.x), y: round(p.y), z: round(p.z), speed: round(speed, 1) })),
    };
  }

  dispose(world: World): void {
    world.scene.remove(this.group);
  }
}
