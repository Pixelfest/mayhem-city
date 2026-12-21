import type { IncidentRegistry } from '../incidents/registry';
import * as THREE from 'three';
import type { DetailSettings } from '../core/detail';
import { DEG, round } from '../core/math';
import type { GameModule } from '../core/module';
import type { Sound } from '../core/sound';
import type { Rng } from '../core/rng';
import { GRAVITY, type World } from '../core/world';
import type { Gun, Zone } from '../people/damage';
import type { PeopleModule } from '../people/people';
import type { PlayerModule } from '../player/player';
import { castShot, type Target } from './cast';
import { Magazine } from './magazine';
import { gunSettings, type GunSettings } from './settings';

const BULLET_LIFE = 2.5;
const TRACER_LENGTH = 1.2;
const PUFF_LIFE = 0.35;
const KEPT_HITS = 20;

export interface Hit {
  /**
   * What was hit: a person's id, `ground`, `wall` (the invisible edge of the field), or what a
   * resolver names (a building's id, `tree`).
   */
  target: string;
  /** Which part of the person. */
  zone?: Zone;
  /** Which part of a building (`glass`, `wall`), and which pane. */
  part?: string;
  pane?: number;
  x: number;
  y: number;
  z: number;
}

export interface GunSnapshot {
  rounds: number;
  reloading: boolean;
  /** Shots fired since the start. */
  shots: number;
  /** How far the next shot may go off the aim, in degrees. */
  spread: number;
  /** Bullets in the air. */
  bullets: { x: number; y: number; z: number }[];
  /** The last hits, oldest first. */
  hits: Hit[];
}

interface Bullet {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  travelled: number;
  age: number;
  /** Where it was fired from: people run away from there. */
  from: THREE.Vector3;
  mesh: THREE.Group;
  tracer: THREE.Mesh;
}

/** What a module says a bullet hit, when the collider is one of its own. */
export interface Impact {
  target: string;
  part?: string;
  pane?: number;
  /**
   * Where the bullet really struck and the surface's way out, when that is not the collider's
   * (a car's box is bigger than the car): the puff comes from there.
   */
  point?: THREE.Vector3;
  normal?: THREE.Vector3;
  /** The owner leaves the mark itself (a car's marks move with it); the gun leaves none. */
  ownMark?: boolean;
  /** Nothing to show: the bullet struck no surface (the empty corner of a car's box). */
  nothing?: boolean;
  /** What it sounded like (`hitHard`, the default, for stone and ground). */
  sound?: Sound;
}
/** Asked about every hit that is not a person; the first answer that is not null counts. */
export type ImpactResolver = (collider: number, point: THREE.Vector3, direction: THREE.Vector3, gun: Gun) => Impact | null;

interface Puff {
  mesh: THREE.Group;
  velocities: THREE.Vector3[];
  age: number;
}

const BULLET_GEOMETRY = new THREE.CylinderGeometry(0.004, 0.0055, 0.028, 6).rotateX(-Math.PI / 2);
/** One metre long, ending at the origin and reaching back (+z). */
const TRACER_GEOMETRY = new THREE.BoxGeometry(0.004, 0.004, 1).translate(0, 0, 0.5);
const CHIP_GEOMETRY = new THREE.TetrahedronGeometry(0.025);
const MARK_GEOMETRY = new THREE.CircleGeometry(0.04, 7).rotateX(-Math.PI / 2);
const UP = new THREE.Vector3(0, 1, 0);

/**
 * A gun that fires bullets (the Beretta 92F and the AK-47, one module each): trigger, magazine and
 * the bullets in the air. The simulation only; the gun you see is game/viewModel.ts. Add it after
 * the player, so shots leave from where you are now.
 *
 * Aiming works like a 3D shooter: a ray from the eyes through the crosshair finds what you look
 * at, and the bullet flies from the muzzle to that point, with just enough lift to make up for
 * gravity on the way.
 */
export class GunModule implements GameModule {
  settings!: GunSettings;
  magazine!: Magazine;
  /** Where you look up (+) or down, in radians. The game copies it from the camera. */
  pitch = 0;
  shots = 0;
  /** Seconds since the last shot (for the recoil and the flash). */
  sinceShot = Infinity;
  /** How far the next shot may go off the aim, in degrees. */
  spread = 0;
  private triggerPulled = false;
  /** The trigger is held down: an automatic keeps firing. */
  private held = false;
  private reloadAsked = false;
  private readonly bullets: Bullet[] = [];
  private readonly puffs: Puff[] = [];
  private readonly marks: THREE.Mesh[] = [];
  private readonly hits: Hit[] = [];
  private readonly group = new THREE.Group();
  private rng!: Rng;
  private maxMarks = 60;
  /** Modules that own colliders (buildings, trees) say what a hit on them was. */
  readonly resolvers: ImpactResolver[] = [];
  private readonly bulletMaterial = new THREE.MeshBasicMaterial({ color: 0xe0a85a });
  private readonly tracerMaterial = new THREE.MeshBasicMaterial({ color: 0xfff0b0, transparent: true, opacity: 0.55, depthWrite: false });
  private readonly dustMaterial = new THREE.MeshBasicMaterial({ color: 0xcdbb92 });
  private readonly markMaterial = new THREE.MeshBasicMaterial({ color: 0x2c2418 });

  /** `muzzle`: where it is, seen from the eyes (x right, y up, z back), in metres; the view model puts its barrel exactly there, so bullets leave the gun you see. */
  constructor(
    readonly id: Gun,
    private readonly muzzle: THREE.Vector3,
    private readonly player: PlayerModule,
    private readonly people: PeopleModule,
  ) {}

  init(world: World): void {
    this.settings = gunSettings(world.city, this.id);
    this.magazine = new Magazine(this.settings);
    this.rng = world.rng.fork(this.id);
    this.group.name = this.id;
    world.scene.add(this.group);
  }

  /** Pull the trigger once. The shot happens in the next simulation step. */
  pull(): void {
    this.triggerPulled = true;
  }

  /** Press the trigger and keep it down: an automatic fires until release(), anything else once. */
  hold(): void {
    this.held = true;
    this.triggerPulled = true;
  }

  release(): void {
    this.held = false;
  }

  reload(): void {
    this.reloadAsked = true;
  }

  clearTrigger(): void {
    this.triggerPulled = false;
    this.reloadAsked = false;
  }

  afterPhysics(dt: number, world: World): void {
    this.sinceShot += dt;
    this.magazine.update(dt);
    if (this.sinceShot >= this.settings.spread.recover) this.spread = 0;
    this.updateEffects(dt);
    for (let i = this.bullets.length - 1; i >= 0; i--) if (!this.fly(this.bullets[i], dt, world)) this.remove(i);

    if (this.reloadAsked && this.magazine.reload()) this.sound(world, 'reload', this.settings.reload);
    this.reloadAsked = false;
    if (!this.triggerPulled && !(this.held && this.settings.automatic)) return;
    // A pull during a reload is lost; one that comes just too soon waits for the gun to be ready.
    if (this.magazine.reloading) {
      if (this.triggerPulled) this.sound(world, 'dryFire');
      this.triggerPulled = false;
    } else if (this.magazine.fire()) {
      this.triggerPulled = false;
      this.shoot(world);
      // The last round starts the reload by itself.
      if (this.magazine.reloading) this.sound(world, 'reload', this.settings.reload);
    }
  }

  /** A sound of the gun itself, at your hands. */
  private sound(world: World, sound: Sound, size = 1): void {
    const at = this.player.eyePosition(new THREE.Vector3());
    world.sound.emit(sound, at.x, at.y - 0.3, at.z, size);
  }

  private shoot(world: World): void {
    this.shots++;
    this.sinceShot = 0;
    const look = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.pitch, this.player.yaw, 0, 'YXZ'));
    const eye = this.player.eyePosition(new THREE.Vector3());
    const forward = this.aimed().applyQuaternion(look);
    const { spread } = this.settings;
    this.spread = Math.min(spread.max, this.spread + spread.perShot);
    const muzzle = this.muzzle.clone().applyQuaternion(look).add(eye);
    world.sound.emit(this.id, muzzle.x, muzzle.y, muzzle.z);
    if (world.onCombat) world.reportCombat({ kind: 'shot' }, muzzle, this.id, 'player');
    world.find<IncidentRegistry>('incidents')?.shots(this.id, muzzle.x, muzzle.z);

    // Pressed up against something: the muzzle is past it, so the bullet cannot start there.
    const reach = muzzle.clone().sub(eye);
    const blocked = this.cast(world, eye, reach.clone().normalize(), reach.length());
    if (blocked) return this.impact(world, blocked, forward, eye);

    const range = this.settings.aimRange;
    const aim = this.cast(world, eye, forward, range);
    const target = aim ? aim.point : forward.clone().multiplyScalar(range).add(eye);
    const way = target.clone().sub(muzzle);
    // Closer than the muzzle: there is no flight to speak of.
    if (aim && way.dot(forward) <= 0.05) return this.impact(world, aim, forward, eye);

    const flight = way.length() / this.settings.bulletSpeed;
    const velocity = way.divideScalar(flight);
    velocity.y -= 0.5 * GRAVITY * flight;
    this.spawn(muzzle, velocity, eye);
  }

  /** Straight ahead as you look (-z), or off it by up to the spread: seeded, so a run repeats. */
  private aimed(): THREE.Vector3 {
    if (this.spread <= 0) return new THREE.Vector3(0, 0, -1);
    const off = Math.tan(this.spread * DEG * Math.sqrt(this.rng.next()));
    const turn = this.rng.range(0, 2 * Math.PI);
    return new THREE.Vector3(off * Math.cos(turn), off * Math.sin(turn), -1).normalize();
  }

  private spawn(position: THREE.Vector3, velocity: THREE.Vector3, from: THREE.Vector3): void {
    const mesh = new THREE.Group();
    mesh.name = 'bullet';
    const tracer = new THREE.Mesh(TRACER_GEOMETRY, this.tracerMaterial);
    tracer.scale.z = 0.001;
    mesh.add(new THREE.Mesh(BULLET_GEOMETRY, this.bulletMaterial), tracer);
    mesh.position.copy(position);
    mesh.lookAt(position.clone().sub(velocity));
    this.group.add(mesh);
    this.bullets.push({ position: position.clone(), velocity, travelled: 0, age: 0, from: from.clone(), mesh, tracer });
  }

  /** Move a bullet one step, checking the whole way for something in it. False when it is gone. */
  private fly(b: Bullet, dt: number, world: World): boolean {
    const next = b.position.clone().addScaledVector(b.velocity, dt);
    next.y += 0.5 * GRAVITY * dt * dt;
    const way = next.clone().sub(b.position);
    const length = way.length();
    const direction = way.divideScalar(length);
    const hit = this.cast(world, b.position, direction, length);
    this.people.nearMiss(b.position, hit ? hit.point : next, b.from);
    if (hit) {
      this.impact(world, hit, direction, b.from);
      return false;
    }
    b.position.copy(next);
    b.velocity.y += GRAVITY * dt;
    b.travelled += length;
    b.age += dt;
    b.mesh.position.copy(next);
    b.mesh.lookAt(next.clone().sub(b.velocity));
    // The tracer never reaches back past the muzzle.
    b.tracer.scale.z = Math.min(TRACER_LENGTH, b.travelled);
    return b.age < BULLET_LIFE && next.y > -1;
  }

  private cast(world: World, from: THREE.Vector3, direction: THREE.Vector3, length: number): Target | null {
    return castShot(world, this.player, this.people, from, direction, length);
  }

  private impact(world: World, hit: Target, direction: THREE.Vector3, from: THREE.Vector3): void {
    const { person } = hit;
    let { point, normal } = hit;
    world.find<IncidentRegistry>('incidents')?.shots(this.id, point.x, point.z);
    const half = world.city.ground.size / 2;
    const edge = Math.max(Math.abs(point.x), Math.abs(point.z)) > half - 0.01 && point.y > 0.01;
    let resolved: Impact | null = null;
    if (!person && hit.collider !== null)
      for (const r of this.resolvers) if ((resolved = r(hit.collider, point, direction, this.id))) break;
    if (resolved?.point) point = resolved.point;
    if (resolved?.normal) normal = resolved.normal;
    const target = person ? person.person.id : (resolved?.target ?? (edge ? 'wall' : 'ground'));
    this.hits.push({
      target,
      ...(person && { zone: person.zone }),
      ...(resolved?.part !== undefined && { part: resolved.part }),
      ...(resolved?.pane !== undefined && { pane: resolved.pane }),
      x: round(point.x),
      y: round(point.y),
      z: round(point.z),
    });
    if (this.hits.length > KEPT_HITS) this.hits.shift();
    this.people.nearMiss(point, point, from);
    const sound: Sound | null = person ? 'hitFlesh' : resolved?.nothing || resolved?.part === 'glass' ? null : (resolved?.sound ?? 'hitHard');
    if (sound) world.sound.emit(sound, point.x, point.y, point.z);
    // Blood comes from the person (gore.ts); the walls cannot be seen, so hitting one shows nothing.
    if (person) return this.people.shoot(person, direction, from, this.id);
    if (target === 'wall' && !resolved) return;
    // Glass breaks (the building module does that); it keeps no mark.
    if (resolved?.part === 'glass' || resolved?.nothing) return;
    this.puff(point, normal, this.dustMaterial);
    if (!resolved?.ownMark) this.mark(point, normal);
  }

  /** How many marks may stay (from the detail level). */
  applyDetail(detail: DetailSettings): void {
    this.maxMarks = detail.maxMarks;
    while (this.marks.length > this.maxMarks) this.group.remove(this.marks.shift()!);
  }

  /** Take off the marks within `radius` of a point: a hole was blown there. */
  clearMarks(at: THREE.Vector3, radius: number): void {
    for (let i = this.marks.length - 1; i >= 0; i--) {
      if (this.marks[i].position.distanceTo(at) > radius) continue;
      this.group.remove(this.marks[i]);
      this.marks.splice(i, 1);
    }
  }

  private puff(at: THREE.Vector3, normal: THREE.Vector3, material: THREE.Material): void {
    const mesh = new THREE.Group();
    mesh.position.copy(at);
    const velocities: THREE.Vector3[] = [];
    for (let i = 0; i < 5; i++) {
      mesh.add(new THREE.Mesh(CHIP_GEOMETRY, material));
      const v = new THREE.Vector3(this.rng.range(-1, 1), this.rng.range(-1, 1), this.rng.range(-1, 1));
      velocities.push(v.addScaledVector(normal, 1.5));
    }
    this.group.add(mesh);
    this.puffs.push({ mesh, velocities, age: 0 });
  }

  /** A dark spot on the surface, turned to lie flat on it. */
  private mark(at: THREE.Vector3, normal: THREE.Vector3): void {
    const mesh = new THREE.Mesh(MARK_GEOMETRY, this.markMaterial);
    mesh.quaternion.setFromUnitVectors(UP, normal);
    mesh.position.copy(at).addScaledVector(normal, 0.012);
    this.group.add(mesh);
    this.marks.push(mesh);
    while (this.marks.length > this.maxMarks) this.group.remove(this.marks.shift()!);
  }

  private updateEffects(dt: number): void {
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const puff = this.puffs[i];
      puff.age += dt;
      if (puff.age >= PUFF_LIFE) {
        this.group.remove(puff.mesh);
        this.puffs.splice(i, 1);
        continue;
      }
      puff.mesh.children.forEach((chip, j) => {
        const v = puff.velocities[j];
        v.y += GRAVITY * 0.4 * dt;
        chip.position.addScaledVector(v, dt);
        chip.scale.setScalar(1 - puff.age / PUFF_LIFE);
      });
    }
  }

  private remove(index: number): void {
    this.group.remove(this.bullets[index].mesh);
    this.bullets.splice(index, 1);
  }

  snapshot(): GunSnapshot {
    return {
      rounds: this.magazine.rounds,
      reloading: this.magazine.reloading,
      shots: this.shots,
      spread: round(this.spread, 2),
      bullets: this.bullets.map(({ position: p }) => ({ x: round(p.x), y: round(p.y), z: round(p.z) })),
      hits: this.hits.map((h) => ({ ...h })),
    };
  }

  dispose(world: World): void {
    world.scene.remove(this.group);
    for (const m of [this.bulletMaterial, this.tracerMaterial, this.dustMaterial, this.markMaterial]) m.dispose();
  }
}
