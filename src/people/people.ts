import RAPIER, { type RigidBody } from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { DEFAULT_STYLE, type BodyKind, type HairStyle, type PersonSpec, type PersonStyle, type Pose } from '../core/city';
import { facingToYaw, round, yawToFacing } from '../core/math';
import type { DetailSettings } from '../core/detail';
import type { GameModule } from '../core/module';
import { Rng } from '../core/rng';
import type { World } from '../core/world';
import { MovingGrid } from '../core/spatial';
import { castModel, type ModelHit } from './anatomy';
import { PeopleBatches } from './batches';
import { Casualties, type Action, type BlastForce } from './casualties';
import type { DeathKind } from './deaths';
import { canBeWounded, condition, type Condition, type Gun, type Loss } from './damage';
import type { InjurySource } from '../core/combatEvents';
import { MISSION_SKIN } from './look';
import { WALK_CADENCE, applyWalk, buildPerson, randomLook, rigOf, type PersonLook } from './personModel';

export const PERSON_RADIUS = 0.28;

export interface Person {
  id: string;
  kind: BodyKind;
  pose: Pose;
  look: PersonLook;
  mesh: THREE.Group;
  /**
   * Their capsule, there to be bumped into. Null for a walker nobody can bump into (further than
   * `bodyRange` from you, or indoors): Rapier pays for every body each step, also a disabled one.
   * Whoever is hit or frightened gets one (`giveBody`) and keeps it; everyone who is not a walker
   * (placed people, crews, riders) has theirs from `spawn` on.
   */
  body: RigidBody | null;
  /** The way the capsule is turned (yaw): theirs when they were made. */
  readonly bodyYaw: number;
  /** Where in the stride a walking person is, in radians. */
  phase: number;
  /** Hit or frightened: posed and moved by casualties.ts from then on. */
  wounded: boolean;
  /** Medical transport owns the pose and position. */
  inCare?: boolean;
  /** Responders are in sight. Pause flight while they approach. */
  awaitingAid?: boolean;
  /** Goes up whenever the model is re-posed or moved, so it is drawn again. */
  revision: number;
  /** Indoors (pedestrians): not there to be seen, hit or frightened. */
  away: boolean;
  /** A bicycle driver already represents this person in the traffic index. */
  cycling?: boolean;
  /** A mounted rider delegates the response after the normal injury has been applied. */
  mountedHit?: (forced: boolean) => void;
  /** Blown to pieces: not there at all any more. */
  gone: boolean;
}

/** A person hit by a ray: which one, and where on their model. */
export interface PersonHit extends ModelHit {
  person: Person;
}

/** One person as tests see them: found by `id` (`window.mc.target(id)`). */
export interface PersonSnapshot {
  id: string;
  kind: BodyKind;
  pose: Pose;
  style: PersonStyle;
  /** Hair or hat. */
  hair: HairStyle;
  x: number;
  y: number;
  z: number;
  facing: number;
  height: number;
  skin: number;
  /** `panic` runs, `crawl` drags themselves away. */
  condition: Condition;
  /** What they are doing; null until something happens to them. */
  action: Action | null;
  /** How they are dying, or died; null when alive, or down already when it happened. */
  death: DeathKind | null;
  /** Wound marks on them. */
  wounds: number;
  torsoHits: number;
  /** Damage points (damage.ts: 6 kill). */
  damage: number;
  /** Parts shot off, from there down. */
  lost: Loss[];
  /** Gone indoors: not in the world for now. */
  indoors: boolean;
  /** Blown to pieces. */
  gone: boolean;
}

/**
 * A capsule for a person of this height, centred at half the height. Smaller people get a
 * thinner capsule, so a child does not take up as much room as an adult.
 */
export function personCapsule(height: number): { halfHeight: number; radius: number; centerY: number } {
  const radius = Math.min(PERSON_RADIUS, height * 0.18);
  return { halfHeight: Math.max(0.05, height / 2 - radius), radius, centerY: height / 2 };
}

/** The joint angles of one person, for tests (`mc.joints(id)`). */
export interface JointSnapshot {
  hipL: number;
  hipR: number;
  kneeL: number;
  kneeR: number;
  shoulderL: number;
  shoulderR: number;
  /** How far the body is lowered from standing height, in metres (0 or negative). */
  bob: number;
}

/**
 * The other people in the world. Those of the city file stay where they are (fixed capsules, so
 * you can bump into them; walking ones walk on the spot); pedestrians/ moves the town's walkers.
 * Each has a model (`mesh`: rig and named parts)
 * that is posed here but not drawn itself; `batches` draws everyone with a few draw calls.
 */
/**
 * How far one person can move in one step (m) beyond what the index has sorted: a walk or a run is
 * well under 0.2 m a step at 60 steps a second; a metre is several times that. Teleports call `moved()`.
 */
const PEOPLE_SLACK = 1;

export class PeopleModule implements GameModule {
  readonly id = 'people';
  readonly people: Person[] = [];
  readonly batches = new PeopleBatches();
  readonly casualties = new Casualties();
  private readonly bodies = new Set<number>();
  /** Whose body was switched off in this step: removed after physics, in this order (`dropBody`). */
  private readonly dropped: Person[] = [];
  /** Off: a dropped body is only switched off, not removed (a test compares the two). */
  removeBodies = true;
  private children: Person[] = [];
  private missionTarget: string | null = null;
  /** The `people` layer of the spatial index: everyone's feet, sorted on the first query of a step. */
  private layer: MovingGrid | null = null;
  private world: World | null = null;
  private readonly found: number[] = [];

  reserveMissionTarget(id: string): void {
    if (this.missionTarget !== null || this.people.some((person) => person.id === id))
      throw new Error('Mission target must be reserved before spawning');
    this.missionTarget = id;
    this.casualties.stayAtInjurySite = id;
  }
  /** The stride every walker advances by: each one's phase is this plus their own offset. */
  stride = 0;

  init(world: World): void {
    this.world = world;
    world.scene.add(this.batches.group);
    this.casualties.init(world);
    this.casualties.changed = (person) => this.batches.refit(person);
    this.casualties.redraw = (person) => this.batches.redraw(person);
    this.casualties.isBody = (handle) => this.bodies.has(handle);
    this.casualties.giveBody = (person, centre) => this.giveBody(person, centre);
    // Before anyone is spawned: each spawn widens the layer's reach to a tall person's head.
    this.layer = world.spatial.register('people', new MovingGrid(world.spatial.bounds, this.layerSource(), {
      tick: () => world.clock.frame,
      reach: 0,
      slack: PEOPLE_SLACK,
    }));
    for (const spec of world.city.people) this.spawn(world, spec);
  }

  /** Feet of everyone who is in the world (NaN: away or gone), read when the layer sorts them. */
  private layerSource() {
    return {
      count: () => this.people.length,
      positions: (xs: Float64Array, zs: Float64Array, n: number) => {
        for (let i = 0; i < n; i++) {
          const p = this.people[i];
          if (p.away || p.gone) continue;
          xs[i] = p.mesh.position.x;
          zs[i] = p.mesh.position.z;
        }
      },
    };
  }

  /** Someone was moved further than a walk or a drive in one step (teleported, put in a car): the index sorts anew. */
  moved(): void {
    this.layer?.invalidate();
  }

  /** `solid` false: without a body, until `giveBody` (the town's walkers). */
  spawn(world: World, spec: PersonSpec, uniform?: Pick<PersonLook, 'shirt' | 'pants' | 'cap'>, solid = true): Person {
    const rng = spec.seed !== undefined ? new Rng(spec.seed) : world.rng.fork(`person:${spec.id}`);
    const kind = spec.kind ?? 'male';
    const pose = spec.pose ?? 'standing';
    const look = { ...randomLook(rng, kind, spec.style ?? DEFAULT_STYLE[kind]), ...uniform };
    // Replaced after drawing, so naming one changes nothing else about the person.
    if (spec.hair) look.hairStyle = spec.hair;
    if (spec.id === this.missionTarget) {
      if (this.people.some((person) => person.id === spec.id)) throw new Error('Mission target already exists');
      look.skin = MISSION_SKIN;
    }
    // People with the same seed walk in step (handy for comparing models); others do not.
    const phaseRng = spec.seed !== undefined ? new Rng(spec.seed) : world.rng.fork(`walk:${spec.id}`);
    const phase = phaseRng.range(0, Math.PI * 2);
    const mesh = buildPerson(look, pose);
    if (pose === 'walking') applyWalk(mesh, phase);
    mesh.name = `person:${spec.id}`;
    const yaw = facingToYaw(spec.facing);
    mesh.position.set(spec.x, 0, spec.z);
    mesh.rotation.y = yaw;

    const person: Person = { id: spec.id, kind, pose, look, mesh, body: null, bodyYaw: yaw, phase, wounded: false, revision: 0, away: false, gone: false };
    // Fixed while nobody moves: thousands of movable bodies cost time every step even standing
    // still. Whatever moves someone (walking about, being hit) changes the body's type then.
    if (solid) this.makeBody(world, person, RAPIER.RigidBodyDesc.fixed(), { x: spec.x, y: personCapsule(look.height).centerY, z: spec.z });
    if (!canBeWounded(kind)) this.children.push(person);
    this.people.push(person);
    this.layer?.widen(look.height);
    this.batches.add(person);
    return person;
  }

  private makeBody(world: World, person: Person, desc: RAPIER.RigidBodyDesc, centre: RAPIER.Vector): RigidBody {
    const cap = personCapsule(person.look.height);
    const body = world.physics.createRigidBody(
      desc.setTranslation(centre.x, centre.y, centre.z).setRotation(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, person.bodyYaw, 0))),
    );
    world.physics.createCollider(RAPIER.ColliderDesc.capsule(cap.halfHeight, cap.radius), body);
    this.bodies.add(body.handle);
    person.body = body;
    return body;
  }

  /**
   * Their body switched on at `centre` (the middle of the capsule), a new kinematic one when they
   * have none. Rapier's queries see it from the next physics step on, made or switched on alike.
   */
  giveBody(person: Person, centre: RAPIER.Vector): RigidBody {
    const { body } = person;
    if (!body) return this.makeBody(this.world!, person, RAPIER.RigidBodyDesc.kinematicPositionBased(), centre);
    body.setEnabled(true);
    body.setTranslation(centre, true);
    return body;
  }

  /**
   * Nobody can bump into this walker any more. Switched off now and removed after the physics
   * step: until then Rapier's queries still meet a body that was only switched off, but not one
   * that is gone, and what they meet must not depend on this. Being hit or coming near again in the
   * same step keeps it.
   */
  dropBody(person: Person): void {
    if (!person.body) return;
    person.body.setEnabled(false);
    if (this.removeBodies) this.dropped.push(person);
  }

  private removeDropped(): void {
    if (!this.dropped.length) return;
    for (const person of this.dropped) {
      const { body } = person;
      if (!body || body.isEnabled() || person.wounded) continue;
      this.bodies.delete(body.handle);
      this.world!.physics.removeRigidBody(body);
      person.body = null;
    }
    this.dropped.length = 0;
  }

  update(dt: number): void {
    const step = dt * WALK_CADENCE * Math.PI * 2;
    this.stride = (this.stride + step) % (Math.PI * 2);
    for (const p of this.people) {
      if (p.pose !== 'walking' || p.wounded) continue;
      p.phase = (p.phase + step) % (Math.PI * 2);
    }
    this.casualties.update(dt);
  }

  afterPhysics(dt: number): void {
    this.casualties.afterPhysics(dt);
    this.removeDropped();
  }

  /** Is this physics body a person's? Bullets test people by their model, not their capsule. */
  isPersonBody(handle: number): boolean {
    return this.bodies.has(handle);
  }

  /**
   * The first person a ray hits, tested against the parts of their posed model, so it knows a
   * hand from a head however they stand, run or lie. Children are not hit.
   */
  cast(from: THREE.Vector3, direction: THREE.Vector3, length: number, shooter?: Person): PersonHit | null {
    const ray = new THREE.Ray(from, direction);
    const centre = new THREE.Vector3();
    const along = new THREE.Vector3();
    // Roomy enough for outstretched arms, and for lying down.
    const roomy = (person: Person) => person.look.height * 0.85;
    const inLine = (person: Person) => {
      const { position } = person.mesh;
      centre.set(position.x, position.y + person.look.height * 0.4, position.z);
      return ray.distanceSqToPoint(centre) <= roomy(person) ** 2;
    };
    // The people whose feet are within reach of the line (the index), in list order.
    const end = from.clone().addScaledVector(direction, length);
    const ids = this.layer!.querySegment(from.x, from.z, end.x, end.z, 0, this.found);
    if (this.world?.spatialAudit.on) {
      // The line stops at `end`: someone in line but beyond it cannot be hit, and the index leaves them out.
      const line = new THREE.Line3(from, end);
      this.world.checkSpatial(ids, this.people.length, (id) => {
        const person = this.people[id];
        return person !== shooter && !person.away && !person.gone && canBeWounded(person.kind) && inLine(person) &&
          line.closestPointToPoint(centre, true, along).distanceTo(centre) <= roomy(person);
      });
    }
    let best: PersonHit | null = null;
    for (const id of ids) {
      const person = this.people[id];
      if (person === shooter || person.away || person.gone || !canBeWounded(person.kind)) continue;
      const radius = roomy(person);
      if (!inLine(person)) continue;
      if (ray.closestPointToPoint(centre, along).distanceTo(from) > (best?.distance ?? length) + radius) continue;
      const hit = castModel(this.posed(person), from, direction, best?.distance ?? length);
      if (hit) best = { ...hit, person };
    }
    return best;
  }

  /** A bullet from `gun`, fired from `from`, hits someone. */
  shoot(hit: PersonHit, direction: THREE.Vector3, from: THREE.Vector3, gun: Gun = 'pistol'): void {
    this.posed(hit.person);
    const parts = countParts(hit.person.mesh);
    this.casualties.shoot(hit.person, hit, direction, from, gun);
    // Parts came off or a stump appeared: sort them into batches again.
    if (parts !== countParts(hit.person.mesh)) this.batches.refit(hit.person);
    hit.person.mountedHit?.(false);
  }

  /** A blast at `at` tears limbs off someone or knocks them down. */
  blast(person: Person, effect: 'dismember' | 'knockdown', at: THREE.Vector3, force: BlastForce, source: InjurySource = 'blast', sourceId: string = source): void {
    this.posed(person);
    const parts = countParts(person.mesh);
    this.casualties.blast(person, effect, at, force, source, sourceId);
    if (parts !== countParts(person.mesh)) this.batches.refit(person);
    person.mountedHit?.(true);
  }

  /** What the detail level allows. */
  applyDetail(detail: DetailSettings): void {
    this.casualties.limitWounds(detail.maxWounds);
  }

  /** Flying rubble hits someone in the head or the body. */
  strike(person: Person, zone: 'head' | 'torso', at: THREE.Vector3, direction: THREE.Vector3, from: THREE.Vector3, drops: number): void {
    this.posed(person);
    this.casualties.strike(person, zone, at, direction, from, drops);
    person.mountedHit?.(false);
  }

  /** A bullet passed from `a` to `b`. */
  nearMiss(a: THREE.Vector3, b: THREE.Vector3, from: THREE.Vector3): void {
    this.casualties.scare(this.children, a, b, from);
  }

  /**
   * This person's model posed as they are right now, matrices included. Use it before anything
   * acts on the model (hits, breaking apart): people drawn as boxes or not at all are not posed.
   * After changing it, call `batches.redraw(person)`.
   */
  posed(person: Person): THREE.Group {
    if (person.pose === 'walking' && !person.wounded) applyWalk(person.mesh, person.phase);
    person.mesh.updateMatrixWorld(true);
    return person.mesh;
  }

  joints(id: string): JointSnapshot {
    const rig = rigOf(this.posed(this.byId(id)))!;
    const x = (g?: THREE.Group) => round(g?.rotation.x ?? 0);
    return {
      hipL: x(rig.hipL),
      hipR: x(rig.hipR),
      kneeL: x(rig.kneeL),
      kneeR: x(rig.kneeR),
      shoulderL: x(rig.shoulderL),
      shoulderR: x(rig.shoulderR),
      bob: round(rig.body.position.y),
    };
  }

  /** The person with this id (the ids come from the city file). Throws when there is none. */
  byId(id: string): Person {
    const p = this.people.find((x) => x.id === id);
    if (!p) throw new Error(`No person "${id}". Known: ${this.people.map((x) => x.id).join(', ')}`);
    return p;
  }

  snapshot(): PersonSnapshot[] {
    return this.people.map((p) => this.describe(p));
  }

  describe(p: Person): PersonSnapshot {
    const c = this.casualties.all.get(p);
    return {
      condition: c ? condition(c.health) : 'fine',
      action: c?.action ?? null,
      death: c?.dying?.kind ?? null,
      wounds: c?.wounds ?? 0,
      torsoHits: c?.health.torsoHits ?? 0,
      damage: c?.health.damage ?? 0,
      lost: c?.health.lost.map((l) => ({ zone: l.zone, side: l.side })) ?? [],
      indoors: p.away,
      gone: p.gone,
      id: p.id,
      kind: p.kind,
      pose: p.pose,
      style: p.look.style,
      hair: p.look.hairStyle,
      x: round(p.mesh.position.x),
      y: round(p.mesh.position.y),
      z: round(p.mesh.position.z),
      facing: round(yawToFacing(p.mesh.rotation.y), 2),
      height: round(p.look.height, 3),
      skin: p.look.skin,
    };
  }

  dispose(world: World): void {
    this.casualties.dispose(world);
    world.scene.remove(this.batches.group);
    this.batches.dispose();
  }
}

/** A fingerprint of which meshes a model has. */
function countParts(model: THREE.Object3D): string {
  const ids: number[] = [];
  model.traverse((o) => void ((o as THREE.Mesh).isMesh && ids.push(o.id)));
  return ids.join();
}
