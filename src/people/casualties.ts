import RAPIER, { type KinematicCharacterController } from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { DEG } from '../core/math';
import { hash32, type Rng } from '../core/rng';
import type { Sound } from '../core/sound';
import { GRAVITY, type World } from '../core/world';
import type { Point } from '../core/geometry2d';
import { addWound, exitOf, sever, type ModelHit } from './anatomy';
import { death, deathTime, goLimp, poseDeath, type Death, type DeathCause, type DeathKind } from './deaths';
import type { InjurySource } from '../core/combatEvents';
import { ARM_ZONES, LEG_ZONES, canBeWounded, condition, healthy, severs, takeHit, type BlastEffect, type Gun, type Health, type Side, type Zone } from './damage';
import type { GoreModule } from './gore';
import type { Person } from './people';
import { blend, capture, crawling, flinching, jolt, running, type Posture } from './reactions';
import { peopleSettings, type PeopleSettings } from './settings';
import { applyPose, applyWalk, rigOf } from './walk';
import { SOUND_SETTINGS } from '../audio/settings';
import { castSolid } from '../weapon/cast';

/**
 * Everyone who has been hit, or frightened: what they are doing, where they go, how they are
 * posed and where they bleed. The rules are in damage.ts; this acts them out.
 */
/** `calm` is an unhurt runner stopping; `gone` is blown to pieces. */
export type Action = 'flinch' | 'flee' | 'wait' | 'fall' | 'crawl' | 'die' | 'dead' | 'calm' | 'gone';

/** The parts that can be torn off, per limb. */
const LIMBS: readonly { zones: readonly Zone[]; side: Side }[] = [
  { zones: ARM_ZONES, side: 'L' },
  { zones: ARM_ZONES, side: 'R' },
  { zones: LEG_ZONES, side: 'L' },
  { zones: LEG_ZONES, side: 'R' },
];
/** How a blast treats someone it reaches (`BLAST_SETTINGS.people`). */
export interface BlastForce {
  /** Share of those knocked down who die; the rest lose one limb. */
  knockdownDie: number;
  /** Limbs torn off when dismembered, at least and at most. */
  dismemberLimbs: [number, number];
  /** Metres the dead are thrown, at least and at most. */
  throw: [number, number];
  /** How much faster than a shot-off limb these fly. */
  limbSpeed: number;
  /** Seconds the unhurt run before they stop, at least and at most. */
  calm: [number, number];
  /** Seconds they take to stop and stand. */
  stopping: number;
  /** Drops of blood sprayed out of someone caught in the blast, and hit by rubble. */
  blood: { blast: number; rubble: number };
}

const RUN_SPEED = 4.2;
const WOUNDED_SPEED = 2.8;
const CRAWL_SPEED = 0.4;
/** Stride cycles per second. */
const RUN_CADENCE = 1.8;
const CRAWL_CADENCE = 0.6;
const FLINCH_TIME = 0.35;
const FALL_TIME = 0.7;
/** How long a wound keeps spurting, and a body keeps dripping, in seconds. */
const BLEED_TIME = 7;
/** Drips from a runner and the trail behind a crawler stop this long after the last wound. */
const TRAIL_TIME = 25;
/** How close a bullet must pass to frighten a child. */
const SCARE_RADIUS = 2.5;
/** How close to a point on the way to a pickup spot counts as there (m). */
const ARRIVE = 0.6;
/** Seconds someone who ran into something keeps their new way before aiming again. */
const DETOUR = 0.6;

export interface Casualty {
  person: Person;
  health: Health;
  action: Action;
  /** Seconds in this action. */
  time: number;
  /** The pose it started from, to move on from smoothly. */
  from: Posture;
  /** Which way to get away, as a yaw. */
  heading: number;
  phase: number;
  /** How they are dying, or died. */
  dying: Death | null;
  /** Which way the fall carries them (stagger), and how far it has so far. */
  way: THREE.Vector2;
  travelled: number;
  /** The shove of the last bullet: seconds since, and its way as the person faces. */
  shove: { age: number; x: number; z: number } | null;
  /** Wound marks on them. */
  wounds: number;
  /** Stumps, and how long ago each was made. */
  stumps: { mesh: THREE.Object3D; age: number }[];
  grounded: boolean;
  fallSpeed: number;
  /** Seconds since the last wound. */
  sinceHit: number;
  /** Seconds of hardly getting anywhere while running. */
  stuck: number;
  sinceDrip: number;
  sinceSpurt: number;
  trail: THREE.Vector2;
  /** Seconds of running after which they stop, when unhurt; null runs on. */
  calm: number | null;
  /** The way on foot to where an ambulance will pick them up; empty once there. */
  path: Point[] | null;
  /** Seconds left going round an obstacle. */
  detour: number;
}

const UP = new THREE.Vector3(0, 1, 0);

/** The yaw that faces along (x, z); a model faces -z. */
const yawTowards = (x: number, z: number) => Math.atan2(-x, -z);

export class Casualties {
  stayAtInjurySite: string | null = null;

  private reportInjury(c: Casualty, source: InjurySource, sourceId: string = source, actorId: string | null = null): void {
    if (!this.world.onCombat) return;
    this.world.reportCombat(
      { kind: c.health.dead ? 'death' : 'injury', targetId: c.person.id, source },
      c.person.mesh.position, sourceId, actorId,
    );
  }
  readonly all = new Map<Person, Casualty>();
  /** How many people have been taken over (hit or frightened) so far: others check it to see that someone was. */
  taken = 0;
  private controller!: KinematicCharacterController;
  private rng!: Rng;
  private world!: World;
  /** Seconds a runner takes to stop and stand (the blast says). */
  private stopping = 0.5;
  gore: GoreModule | null = null;
  settings!: PeopleSettings;
  /** Someone who is to die one particular way (scenarios and tests). */
  readonly preset = new Map<Person, DeathKind>();
  /** Told when parts are added to or taken off a model from here. */
  changed: (person: Person) => void = () => {};
  /** Told when someone is to be drawn the ordinary way again. */
  redraw: (person: Person) => void = () => {};
  private readonly marks: { mesh: THREE.Mesh; owner: Casualty }[] = [];
  private maxWounds = 200;
  /** Bodies that are not ground: people and the player. */
  isBody: (handle: number) => boolean = () => false;
  /** Someone's body, switched on with its middle at `centre` (a far walker has none until then). */
  giveBody!: (person: Person, centre: RAPIER.Vector) => RAPIER.RigidBody;

  init(world: World): void {
    this.world = world;
    this.rng = world.rng.fork('casualties');
    this.settings = peopleSettings(world.city);
    this.controller = world.physics.createCharacterController(0.02);
    this.controller.enableAutostep(0.35, 0.2, true);
    this.controller.enableSnapToGround(0.4);
    this.controller.setMaxSlopeClimbAngle(50 * DEG);
  }

  dispose(world: World): void {
    world.physics.removeCharacterController(this.controller);
    this.all.clear();
    this.marks.length = 0;
  }

  /** How many wound marks may stay (from the detail level). */
  limitWounds(max: number): void {
    this.maxWounds = max;
    this.trimWounds();
  }

  private trimWounds(): void {
    while (this.marks.length > this.maxWounds) {
      const { mesh, owner } = this.marks.shift()!;
      owner.wounds--;
      // It may have left with a severed limb; then there is nothing to take off the body.
      let o: THREE.Object3D | null = mesh;
      while (o && o !== owner.person.mesh) o = o.parent;
      mesh.removeFromParent();
      if (o) this.changed(owner.person);
    }
  }

  /** Marks where the bullet went in and came out, as far as the part is still on them. */
  private wound(c: Casualty, hit: ModelHit, direction: THREE.Vector3): void {
    const { mesh, normal, point } = hit;
    if (!mesh?.isMesh || !normal) return;
    let o: THREE.Object3D | null = mesh;
    while (o && o !== c.person.mesh) o = o.parent;
    if (!o) return;
    const { entryWound, exitWound } = this.settings.impact;
    const out = exitOf(mesh, point, direction);
    for (const mark of [addWound(mesh, point, normal, entryWound), out && addWound(mesh, out.point, out.normal, exitWound)]) {
      if (!mark) continue;
      this.marks.push({ mesh: mark, owner: c });
      c.wounds++;
    }
    this.trimWounds();
  }

  /** The height of the ground (or kerb, or roof) under a point. */
  groundAt(x: number, y: number, z: number): number {
    const ray = new RAPIER.Ray({ x, y: y + 0.6, z }, { x: 0, y: -1, z: 0 });
    const hit = castSolid(this.world, ray, 30, (c) => !c.isSensor() && !this.isBody(c.parent()?.handle ?? -1));
    return hit ? y + 0.6 - hit.timeOfImpact : 0;
  }

  /** A bullet from `gun` in someone. `hit` comes from their posed model; `from` is who fired. */
  shoot(person: Person, hit: ModelHit, direction: THREE.Vector3, from: THREE.Vector3, gun: Gun = 'pistol'): void {
    if (!canBeWounded(person.kind)) return;
    const c = this.of(person, from);
    const wasDead = c.health.dead;
    const { position } = person.mesh;
    const ground = this.groundAt(position.x, position.y, position.z);
    const cut = severs(hit.zone) ? sever(person.mesh, person.look, hit) : null;
    if (cut) {
      c.stumps.push({ mesh: cut.stump, age: 0 });
      this.gore?.fling(cut.piece, cut.position, cut.quaternion, direction, ground);
    }
    const head = hit.zone === 'head' || (hit.zone === 'neck' && !!cut);
    this.gore?.spray(hit.point, direction, ground, head ? 45 : cut ? 35 : 18);
    const { impact } = this.settings;
    this.gore?.burst(hit.point, direction, head ? impact.burst.head : impact.burst.body, impact);
    // What came off takes no mark: there is a stump instead.
    if (!cut) this.wound(c, hit, direction);
    // A hit on a stump hurts, but takes nothing more off.
    if (!severs(hit.zone) || cut) {
      takeHit(c.health, hit.zone, hit.side, gun);
      if (!wasDead) this.reportInjury(c, gun === 'pistol' ? 'player-pistol' : 'player-rifle', gun, 'player');
    }
    this.react(c, hit.zone, direction, from, wasDead);
  }

  /** Flying rubble: counts as a hit in the head or the body, and takes nothing off. */
  strike(person: Person, zone: 'head' | 'torso', at: THREE.Vector3, direction: THREE.Vector3, from: THREE.Vector3, drops: number): void {
    if (!canBeWounded(person.kind) || person.gone) return;
    const c = this.of(person, from);
    if (c.health.dead) return;
    const ground = this.groundAt(at.x, at.y, at.z);
    this.gore?.spray(at, direction, ground, drops);
    this.gore?.burst(at, direction, this.settings.impact.burst.body, this.settings.impact);
    takeHit(c.health, zone, 'L');
    this.reportInjury(c, 'rubble');
    this.react(c, zone, direction, from, false);
  }

  /** What a hit does next: jolt, get away from `from`, and fall, flinch or die. */
  private react(c: Casualty, zone: Zone, direction: THREE.Vector3, from: THREE.Vector3, wasDead: boolean): void {
    const { person } = c;
    const { position } = person.mesh;
    person.revision++;
    c.sinceHit = 0;

    // The bullet's way as they face: +z comes from the front, +x goes to their right.
    const local = direction.clone().applyAxisAngle(UP, -person.mesh.rotation.y);
    c.shove = { age: 0, x: local.x, z: local.z };
    c.heading = yawTowards(position.x - from.x, position.z - from.z) + this.rng.range(-0.5, 0.5);
    if (wasDead) return;
    const state = condition(c.health);
    const down = c.action === 'fall' || c.action === 'crawl';
    if (state === 'dead') {
      const sideways = Math.abs(local.x) > Math.abs(local.z);
      const cause: DeathCause = zone === 'head' || zone === 'neck' ? 'head' : sideways ? 'side' : zone === 'torso' ? 'torso' : 'limb';
      this.die(c, cause, local, down);
    } else if (state === 'crawl') {
      if (!down) this.begin(c, 'fall');
    } else this.begin(c, 'flinch');
  }

  /**
   * Caught in a blast at `at`: limbs torn off or knocked down (`gib` and `panic` have their own
   * calls). The model must be posed. Returns the stumps' places, for the mess.
   */
  blast(person: Person, effect: Extract<BlastEffect, 'dismember' | 'knockdown'>, at: THREE.Vector3, force: BlastForce, source: InjurySource, sourceId: string): void {
    if (!canBeWounded(person.kind) || person.gone) return;
    const c = this.of(person, at);
    const wasDead = c.health.dead;
    const down = c.action === 'fall' || c.action === 'crawl';
    const { position } = person.mesh;
    const ground = this.groundAt(position.x, position.y, position.z);
    const away = new THREE.Vector3(position.x - at.x, 0, position.z - at.z);
    if (away.lengthSq() < 1e-6) away.set(0, 0, 1);
    away.normalize();
    const chest = new THREE.Vector3(position.x, position.y + person.look.height * 0.65, position.z);
    this.gore?.burst(chest, away, this.settings.impact.burst.head, this.settings.impact);
    this.gore?.spray(chest, away, ground, force.blood.blast);

    const dies = effect === 'dismember' || (!wasDead && this.rng.chance(force.knockdownDie));
    const wanted = effect === 'dismember' ? this.rng.int(...force.dismemberLimbs) : dies || wasDead ? 0 : 1;
    const left = LIMBS.filter((l) => !c.health.lost.some((x) => x.side === l.side && l.zones.includes(x.zone)));
    let lost: Zone | null = null;
    for (let i = 0; i < wanted && left.length; i++) {
      const [limb] = left.splice(this.rng.int(0, left.length - 1), 1);
      // Dismembered is the whole limb; knocked down, it may be only a hand or a foot.
      const zone = effect === 'dismember' ? limb.zones[0] : this.rng.pick(limb.zones);
      person.mesh.updateMatrixWorld(true);
      const cut = sever(person.mesh, person.look, { zone, side: limb.side });
      if (!cut) continue;
      c.stumps.push({ mesh: cut.stump, age: 0 });
      this.gore?.fling(cut.piece, cut.position, cut.quaternion, away, ground, force.limbSpeed);
      takeHit(c.health, zone, limb.side);
      lost = zone;
    }
    if (dies) c.health.dead = true;
    if (!wasDead && (c.health.dead || lost)) this.reportInjury(c, source, sourceId);
    person.revision++;
    c.sinceHit = 0;
    c.calm = null;
    c.heading = yawTowards(away.x, away.z) + this.rng.range(-0.5, 0.5);
    const local = away.clone().applyAxisAngle(UP, -person.mesh.rotation.y);
    c.shove = { age: 0, x: local.x, z: local.z };
    if (wasDead) return;
    if (c.health.dead) this.thrown(c, away, down, force);
    else if (condition(c.health) === 'crawl') {
      if (!down) this.begin(c, 'fall');
    } else if (lost) this.begin(c, 'flinch');
  }

  /** Thrown off their feet, dead: over backwards or forwards, carried away from the blast. */
  private thrown(c: Casualty, away: THREE.Vector3, down: boolean, force: BlastForce): void {
    const { person } = c;
    this.begin(c, 'die');
    if (down) {
      c.dying = goLimp(person.look, this.settings.death.limp);
      return;
    }
    const rig = rigOf(person.mesh)!;
    // Over backwards when the blast is in front of them, on the face when it is behind.
    const back = away.clone().applyAxisAngle(UP, -person.mesh.rotation.y).z > 0;
    const dying = death('plank', person.look, rig, back, this.rng.chance(0.5) ? 1 : -1, this.settings.death, this.rng);
    const far = this.rng.range(...force.throw);
    const end = deathTime(dying);
    for (const key of dying.keys) key.travel = far * Math.min(1, (key.t / end) * 1.3);
    c.way.set(away.x, away.z);
    c.travelled = 0;
    // A wall in the way: they drop where they are.
    const ray = new RAPIER.Ray({ x: person.mesh.position.x, y: person.mesh.position.y + 0.5, z: person.mesh.position.z }, away);
    const wall = castSolid(this.world, ray, far + person.look.height, (col) => !this.isBody(col.parent()?.handle ?? -1));
    if (wall) for (const key of dying.keys) key.travel = Math.min(key.travel, Math.max(0, wall.timeOfImpact - person.look.height));
    c.dying = dying;
  }

  /** Blown to pieces: nothing is left of them but what the blast module throws about. */
  obliterate(person: Person, at: THREE.Vector3, source: InjurySource = 'blast'): void {
    if (!canBeWounded(person.kind) || person.gone) return;
    const c = this.of(person, at);
    const wasDead = c.health.dead;
    c.health.dead = true;
    if (!wasDead) this.reportInjury(c, source);
    c.action = 'gone';
    c.shove = null;
    person.gone = true;
    person.body!.setEnabled(false);
    const { position } = person.mesh;
    this.world.sound.emit('splat', position.x, position.y + 1, position.z, 2);
    this.gore?.pool(position.x, this.groundAt(position.x, position.y + 1, position.z), position.z, 0.7);
  }

  /**
   * Run for it without a scratch: `heading` is the way, as a yaw. Those who are unhurt stop after
   * a while; the hurt and the fallen go on as they were.
   */
  panic(person: Person, from: THREE.Vector3, heading: number, force: BlastForce): void {
    if (person.gone || person.cycling || person.id === this.stayAtInjurySite) return;
    const c = this.of(person, from);
    this.stopping = force.stopping;
    if (c.health.dead || c.action === 'fall' || c.action === 'crawl') return;
    c.heading = heading;
    if (condition(c.health) === 'fine') c.calm = this.rng.range(...force.calm);
    this.begin(c, 'flee');
  }

  /**
   * Go to an agreed spot along `path` and wait there, instead of running away. `null` calls it off.
   */
  appoint(person: Person, path: readonly Point[] | null): void {
    const c = this.all.get(person);
    if (!c || c.health.dead) return;
    c.path = path && [...path];
    c.detour = 0;
    if (c.action === 'wait') this.begin(c, 'flee');
  }

  /** Aim for the next point of the way to the pickup spot; stop at the end of it. */
  private follow(c: Casualty, dt: number): void {
    const { position } = c.person.mesh;
    const path = c.path!;
    while (path.length && Math.hypot(path[0][0] - position.x, path[0][1] - position.z) <= ARRIVE) path.shift();
    if (!path.length) {
      if (c.action === 'flee') this.begin(c, 'wait');
      return;
    }
    c.detour -= dt;
    if (c.detour <= 0) c.heading = yawTowards(path[0][0] - position.x, path[0][1] - position.z);
  }

  /** Resume ordinary casualty posing at ground level, preserving any injury action. */
  dismount(person: Person, calmTime: number): void {
    applyPose(person.mesh, 'standing');
    const casualty = this.all.get(person);
    if (casualty) casualty.from = capture(person.mesh);
    else {
      const { position, rotation } = person.mesh;
      const mobile = this.of(person, position);
      mobile.heading = rotation.y;
      mobile.calm = calmTime;
      this.begin(mobile, 'flee');
    }
  }

  /** Done running: an ordinary standing person again. */
  private release(c: Casualty): void {
    const { person } = c;
    const { mesh, look } = person;
    const body = person.body!;
    this.all.delete(person);
    person.pose = 'standing';
    person.wounded = false;
    mesh.rotation.x = mesh.rotation.z = 0;
    const rig = rigOf(mesh)!;
    rig.body.rotation.set(0, 0, 0);
    rig.body.position.set(0, 0, 0);
    applyPose(mesh, 'standing');
    body.setBodyType(RAPIER.RigidBodyType.Fixed, true);
    body.setTranslation({ x: mesh.position.x, y: mesh.position.y + look.height / 2, z: mesh.position.z }, true);
    person.revision++;
    this.redraw(person);
  }

  /** Pick how they go and start on it. */
  private die(c: Casualty, cause: DeathCause, local: THREE.Vector3, down: boolean): void {
    const { person } = c;
    const settings = this.settings.death;
    // Shot through the head, there is no last breath.
    if (cause !== 'head') this.cry(person, 'death');
    this.begin(c, 'die');
    if (down) {
      c.dying = goLimp(person.look, settings.limp);
      return;
    }
    const rig = rigOf(person.mesh)!;
    // Hit from the front: over backwards, the way the bullet was going.
    const back = local.z > 0;
    const side = this.rng.chance(0.5) ? 1 : -1;
    const preset = this.preset.get(person);
    let kind = preset ?? (this.rng.pick(settings.choose[cause]) as DeathKind);
    let dying = death(kind, person.look, rig, back, side, settings, this.rng);
    // The way the fall goes, in the world.
    const way = new THREE.Vector3(0, 0, back ? 1 : -1).applyAxisAngle(UP, person.mesh.rotation.y);
    c.way.set(way.x, way.z);
    if (!preset && kind !== 'crumple' && !this.hasRoom(person, dying)) dying = death('crumple', person.look, rig, back, side, settings, this.rng);
    c.dying = dying;
  }

  /** Is there space around them for this fall, with no wall in the way? */
  private hasRoom(person: Person, dying: Death): boolean {
    const { position, rotation } = person.mesh;
    const reach = person.look.height * this.settings.death.room;
    const travel = dying.keys[dying.keys.length - 1].travel;
    // A spin lands to a side, the others along the way they face.
    const along = dying.kind === 'spin' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
    along.applyAxisAngle(UP, rotation.y);
    return [1, -1].every((sign) => {
      const direction = { x: along.x * sign, y: 0, z: along.z * sign };
      const length = reach + travel;
      const ray = new RAPIER.Ray({ x: position.x, y: position.y + 0.5, z: position.z }, direction);
      return !castSolid(this.world, ray, length, (col) => !this.isBody(col.parent()?.handle ?? -1));
    });
  }

  /** A bullet went from `a` to `b`: children near it run. */
  scare(children: readonly Person[], a: THREE.Vector3, b: THREE.Vector3, from: THREE.Vector3): void {
    const segment = new THREE.Line3(a, b);
    const chest = new THREE.Vector3();
    const near = new THREE.Vector3();
    for (const person of children) {
      if (person.away || person.gone || this.all.has(person)) continue;
      const p = person.mesh.position;
      chest.set(p.x, p.y + person.look.height * 0.6, p.z);
      if (segment.closestPointToPoint(chest, true, near).distanceTo(chest) > SCARE_RADIUS) continue;
      const c = this.of(person, from);
      c.heading = yawTowards(p.x - from.x, p.z - from.z) + this.rng.range(-0.5, 0.5);
      this.begin(c, 'flee');
    }
  }

  /** The record of someone, made the first time something happens to them. */
  private of(person: Person, from: THREE.Vector3): Casualty {
    let c = this.all.get(person);
    if (c) return c;
    const p = person.mesh.position;
    // Someone walking about may not have been posed (drawn as boxes), and their body may lag
    // behind, be switched off or not be there: bring both to how and where they are now.
    if (person.pose === 'walking') applyWalk(person.mesh, person.phase);
    const body = this.giveBody(person, { x: p.x, y: p.y + person.look.height / 2, z: p.z });
    c = {
      person,
      health: healthy(),
      action: 'flee',
      time: 0,
      from: capture(person.mesh),
      heading: yawTowards(p.x - from.x, p.z - from.z),
      phase: person.phase,
      dying: null,
      way: new THREE.Vector2(),
      travelled: 0,
      shove: null,
      wounds: 0,
      stumps: [],
      grounded: true,
      fallSpeed: 0,
      sinceHit: 0,
      stuck: 0,
      sinceDrip: 0,
      sinceSpurt: 0,
      trail: new THREE.Vector2(p.x, p.z),
      calm: null,
      path: null,
      detour: 0,
    };
    this.all.set(person, c);
    person.wounded = true;
    this.taken++;
    // From standing furniture to someone who moves.
    body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    const t = body.translation();
    body.setTranslation({ x: t.x, y: t.y + 0.02, z: t.z }, true);
    body.setNextKinematicTranslation({ x: t.x, y: t.y + 0.02, z: t.z });
    return c;
  }

  private begin(c: Casualty, action: Action): void {
    if (action === 'flee' && (c.action !== 'flee' || c.time === 0)) this.scream(c.person);
    else if ((action === 'flinch' || action === 'fall') && c.action !== 'fall' && c.action !== 'crawl') this.cry(c.person, 'pain');
    c.action = action;
    c.time = 0;
    c.from = capture(c.person.mesh);
    // Down on the ground you no longer stand in anyone's way.
    if (action === 'fall' || action === 'die') c.person.body!.setEnabled(false);
  }

  /** A sound from someone's mouth. */
  private cry(person: Person, sound: Sound): void {
    const p = person.mesh.position;
    this.world.sound.emit(sound, p.x, p.y + person.look.height * 0.9, p.z);
  }

  /** Off they run, screaming: every child, and some grown-ups (the same ones every run). */
  private scream(person: Person): void {
    if (!canBeWounded(person.kind)) this.cry(person, 'screamChild');
    else if ((hash32(person.id) % 1000) / 1000 < SOUND_SETTINGS.cues.grownUpsScream) this.cry(person, 'scream');
  }

  /** Before physics: decide and move. */
  update(dt: number): void {
    for (const c of this.all.values()) {
      if (c.person.inCare || c.person.cycling || c.action === 'dead' || c.action === 'gone') continue;
      c.time += dt;
      if (c.action === 'flee' && c.calm !== null && c.time >= c.calm && condition(c.health) === 'fine') this.begin(c, 'calm');
      else if (c.action === 'calm' && c.time >= this.stopping) {
        this.release(c);
        continue;
      }
      if (c.action === 'flinch' && c.time >= FLINCH_TIME) this.begin(c, 'flee');
      else if (c.action === 'fall' && c.time >= FALL_TIME) this.begin(c, 'crawl');
      else if (c.action === 'die' && c.time >= deathTime(c.dying!)) this.finishDying(c);
      if (c.person.awaitingAid || c.person.id === this.stayAtInjurySite) continue;
      if (c.path && (c.action === 'flee' || c.action === 'crawl')) this.follow(c, dt);
      if (c.action === 'flee') this.run(c, dt);
      else if (c.action === 'crawl' && c.path?.length !== 0) this.crawl(c, dt);
    }
  }

  private turn(c: Casualty, dt: number): number {
    const mesh = c.person.mesh;
    // Back towards the middle before running into the edge of the field.
    const edge = this.world.city.ground.size / 2 - 3;
    const { x, z } = mesh.position;
    if (Math.max(Math.abs(x), Math.abs(z)) > edge) c.heading = yawTowards(-x, -z) + this.rng.range(-0.6, 0.6);
    const diff = Math.atan2(Math.sin(c.heading - mesh.rotation.y), Math.cos(c.heading - mesh.rotation.y));
    mesh.rotation.y += Math.sign(diff) * Math.min(Math.abs(diff), dt * 11);
    return mesh.rotation.y;
  }

  private run(c: Casualty, dt: number): void {
    const body = c.person.body!;
    const yaw = this.turn(c, dt);
    const top = c.health.torsoHits ? WOUNDED_SPEED : RUN_SPEED;
    // Turn round first: nobody runs towards the gun to get away from it.
    const off = Math.atan2(Math.sin(c.heading - yaw), Math.cos(c.heading - yaw));
    const speed = top * Math.max(0.1, Math.cos(off));
    c.phase = (c.phase + dt * RUN_CADENCE * (top / RUN_SPEED) * Math.PI * 2) % (Math.PI * 2);
    if (c.grounded) c.fallSpeed = 0;
    else c.fallSpeed += GRAVITY * dt;
    const collider = body.collider(0);
    this.controller.computeColliderMovement(collider, { x: -Math.sin(yaw) * speed * dt, y: c.fallSpeed * dt, z: -Math.cos(yaw) * speed * dt });
    const m = this.controller.computedMovement();
    c.grounded = this.controller.computedGrounded();
    // Something in the way: pick another direction.
    c.stuck = Math.hypot(m.x, m.z) < speed * dt * 0.4 ? c.stuck + dt : 0;
    if (c.stuck > 0.25) {
      c.heading += (this.rng.range(0, 1) < 0.5 ? -1 : 1) * this.rng.range(0.8, 1.8);
      c.stuck = 0;
      c.detour = DETOUR;
    }
    const t = body.translation();
    body.setNextKinematicTranslation({ x: t.x + m.x, y: t.y + m.y, z: t.z + m.z });
  }

  private crawl(c: Casualty, dt: number): void {
    const { mesh } = c.person;
    const yaw = this.turn(c, dt * 0.2);
    c.phase = (c.phase + dt * CRAWL_CADENCE * Math.PI * 2) % (Math.PI * 2);
    // In heaves: faster while an arm pulls. Hardly at all until turned away.
    const off = Math.atan2(Math.sin(c.heading - yaw), Math.cos(c.heading - yaw));
    const speed = CRAWL_SPEED * (0.4 + 1.2 * Math.abs(Math.cos(c.phase))) * Math.max(0.1, Math.cos(off));
    mesh.position.x -= Math.sin(yaw) * speed * dt;
    mesh.position.z -= Math.cos(yaw) * speed * dt;
    mesh.position.y = this.groundAt(mesh.position.x, mesh.position.y, mesh.position.z);
  }

  private finishDying(c: Casualty): void {
    c.action = 'dead';
    c.time = 0;
    const { mesh, look } = c.person;
    this.world.sound.emit('bodyFall', mesh.position.x, mesh.position.y + 0.2, mesh.position.z, look.height / 1.8);
    this.fallTo(c, poseDeath(mesh, c.from, c.dying!, deathTime(c.dying!)));
    c.person.revision++;
    mesh.updateMatrixWorld(true);
    const chest = (mesh.getObjectByName('torso') ?? mesh).getWorldPosition(new THREE.Vector3());
    this.gore?.pool(chest.x, this.groundAt(chest.x, chest.y, chest.z), chest.z, 0.25 + look.height * 0.2);
  }

  /** After physics: follow the bodies, pose the models and let the wounds bleed. */
  afterPhysics(dt: number): void {
    for (const c of this.all.values()) {
      const { person, action, time } = c;
      const { mesh, look } = person;
      const body = person.body!;
      if (person.inCare || action === 'gone') continue;
      if (person.cycling) {
        this.bleed(c, dt);
        continue;
      }
      if (body.isEnabled()) {
        const t = body.translation();
        mesh.position.set(t.x, t.y - look.height / 2 - 0.02, t.z);
      }
      if (c.shove) c.shove.age += dt;
      const shoved = c.shove !== null && c.shove.age < this.settings.impact.joltTime;
      if (action !== 'dead') {
        if (action === 'flinch') blend(mesh, c.from, flinching(), Math.min(1, time / 0.1));
        else if (action === 'flee') blend(mesh, c.from, running(c.phase, c.health), Math.min(1, time / 0.2));
        else if (action === 'fall') blend(mesh, c.from, crawling(look, c.phase), Math.min(1, time / FALL_TIME) ** 2);
        else if (action === 'crawl') blend(mesh, c.from, crawling(look, c.phase), 1);
        else if (action === 'calm' || action === 'wait') blend(mesh, c.from, { tip: 0, y: 0, z: 0 }, Math.min(1, time / this.stopping));
        else this.fallTo(c, poseDeath(mesh, c.from, c.dying!, time));
        this.shake(c);
        person.revision++;
      } else {
        c.time += dt;
        // The dead are only posed again for a twitch, and once more to lie still after it.
        if (c.shove) {
          poseDeath(mesh, c.from, c.dying!, deathTime(c.dying!));
          this.shake(c);
          person.revision++;
        }
      }
      if (c.shove && !shoved) c.shove = null;
      this.bleed(c, dt);
    }
  }

  /** Add the last bullet's shove to the pose just set. */
  private shake(c: Casualty): void {
    const { joltTime, joltStrength } = this.settings.impact;
    if (!c.shove || c.shove.age >= joltTime) return;
    const k = Math.sin((Math.PI * c.shove.age) / joltTime) * joltStrength;
    jolt(c.person.mesh, k, c.shove.x, c.shove.z, this.settings.impact);
  }

  /** Carry them as far along the fall as it has got by now. */
  private fallTo(c: Casualty, travel: number): void {
    const { mesh } = c.person;
    const moved = travel - c.travelled;
    if (!moved) return;
    c.travelled = travel;
    mesh.position.x += c.way.x * moved;
    mesh.position.z += c.way.y * moved;
    mesh.position.y = this.groundAt(mesh.position.x, mesh.position.y, mesh.position.z);
  }

  private bleed(c: Casualty, dt: number): void {
    const gore = this.gore;
    if (!gore || (!c.health.lost.length && !c.health.torsoHits && !c.health.dead)) return;
    const { mesh } = c.person;
    for (const s of c.stumps) s.age += dt;
    c.sinceSpurt += dt;
    c.sinceDrip += dt;
    c.sinceHit += dt;
    const at = new THREE.Vector3();
    if (c.sinceSpurt >= 0.07) {
      c.sinceSpurt = 0;
      const fresh = c.stumps.filter((s) => s.age < BLEED_TIME);
      if (fresh.length) mesh.updateMatrixWorld(true);
      for (const s of fresh) {
        s.mesh.getWorldPosition(at);
        // Spurts weaken as time goes on.
        gore.drip(at, mesh.position.y, 1.8 * (1 - s.age / BLEED_TIME));
      }
    }
    const moved = Math.hypot(mesh.position.x - c.trail.x, mesh.position.z - c.trail.y);
    if (c.sinceHit > TRAIL_TIME) return;
    if (c.action === 'crawl' && moved > 0.12) {
      c.trail.set(mesh.position.x, mesh.position.z);
      gore.splat(mesh.position.x, mesh.position.y, mesh.position.z, this.rng.range(0.07, 0.13));
    } else if (c.action === 'flee' && c.sinceDrip > 0.25) {
      c.sinceDrip = 0;
      at.set(mesh.position.x, mesh.position.y + c.person.look.height * 0.55, mesh.position.z);
      gore.drip(at, mesh.position.y);
    }
  }
}
