import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { World } from '../core/world';
import type { PeopleModule, Person, PersonHit } from '../people/people';
import type { PlayerModule } from '../player/player';

/** The first thing along a ray. */
export interface Target {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  person: PersonHit | null;
  /** The collider that was hit, when it was not a person. */
  collider: number | null;
}

/**
 * A module whose things far away have their Rapier body off (simulation LOD: the cars and the
 * bicycles' frames), so Rapier's queries do not find them: it casts at them itself, where their
 * colliders stood at the last physics step, as Rapier would with their bodies on. The buildings do
 * the same for the parts of one that was just hit, which have no collider yet (`partColliders.ts`).
 */
export interface IdleTargets {
  /** The first of them along the ray within `length`, and its collider (for the module's `resolve`). `shot`: a bullet or rocket, or the aim of one. */
  castIdle(from: THREE.Vector3, direction: THREE.Vector3, length: number, shot?: boolean): { toi: number; normal: RAPIER.Vector; collider: number } | null;
  /** Whether Rapier's queries must leave this collider out (`castIdle` tests it instead). */
  isIdle(collider: number): boolean;
}

const IDLE_MODULES = ['cars', 'bicycles', 'buildings'];

/** The modules with things Rapier's queries may not find. */
function idleTargets(world: World): IdleTargets[] {
  const idle: IdleTargets[] = [];
  for (const id of IDLE_MODULES) {
    const m = world.find<IdleTargets & { id: string }>(id);
    if (m) idle.push(m);
  }
  return idle;
}

/**
 * `world.physics.castRay` (solid) that also meets the cars and bicycle frames whose body is off
 * (simulation LOD), as it would with their bodies on: the distance to the first collider `filter`
 * accepts, or null. For rays that may run far from the player in the step of an incident, before
 * the bodies it switched on are in Rapier's queries (the people a blast throws).
 */
export function castSolid(world: World, ray: RAPIER.Ray, length: number, filter: (c: RAPIER.Collider) => boolean): { timeOfImpact: number } | null {
  const idle = idleTargets(world);
  const hit = world.physics.castRay(ray, length, true, undefined, undefined, undefined, undefined, (c) => filter(c) && !idle.some((m) => m.isIdle(c.handle)));
  let reach = hit ? hit.timeOfImpact : length;
  let found = !!hit;
  const from = new THREE.Vector3(ray.origin.x, ray.origin.y, ray.origin.z);
  const direction = new THREE.Vector3(ray.dir.x, ray.dir.y, ray.dir.z);
  for (const m of idle) {
    const far = m.castIdle(from, direction, reach);
    if (far && far.toi < reach && filter(world.physics.getCollider(far.collider))) {
      reach = far.toi;
      found = true;
    }
  }
  return found ? { timeOfImpact: reach } : null;
}

/** What a shot meets first: a part of a person, or something solid. Your own body is left out. */
export function castShot(world: World, player: PlayerModule, people: PeopleModule, from: THREE.Vector3, direction: THREE.Vector3, length: number, shooter?: Person): Target | null {
  const idle = idleTargets(world);
  // People's capsules are only for bumping into; their models are what is hit. Cars and frames
  // whose body is off (or was at the last physics step) are cast at on their own.
  const solid = world.physics.castRayAndGetNormal(new RAPIER.Ray(from, direction), length, true, undefined, undefined, undefined, shooter ? shooter.body! : player.rigidBody,
    (c) => !people.isPersonBody(c.parent()?.handle ?? -1) && !idle.some((m) => m.isIdle(c.handle)));
  let reach = solid ? solid.timeOfImpact : length;
  let far: ReturnType<IdleTargets['castIdle']> = null;
  for (const m of idle) {
    const hit = m.castIdle(from, direction, reach, true);
    if (hit && hit.toi < reach) {
      far = hit;
      reach = hit.toi;
    }
  }
  const person = people.cast(from, direction, reach, shooter);
  if (person) return { point: person.point, normal: direction.clone().negate(), person, collider: null };
  if (far) {
    return {
      point: direction.clone().multiplyScalar(far.toi).add(from),
      normal: new THREE.Vector3(far.normal.x, far.normal.y, far.normal.z),
      person: null,
      collider: far.collider,
    };
  }
  if (!solid) return null;
  return {
    point: direction.clone().multiplyScalar(solid.timeOfImpact).add(from),
    normal: new THREE.Vector3(solid.normal.x, solid.normal.y, solid.normal.z),
    person: null,
    collider: solid.collider.handle,
  };
}
