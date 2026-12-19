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

/** What a shot meets first: a part of a person, or something solid. Your own body is left out. */
export function castShot(world: World, player: PlayerModule, people: PeopleModule, from: THREE.Vector3, direction: THREE.Vector3, length: number, shooter?: Person): Target | null {
  // People's capsules are only for bumping into; their models are what is hit.
  const solid = world.physics.castRayAndGetNormal(new RAPIER.Ray(from, direction), length, true, undefined, undefined, undefined, shooter?.body ?? player.rigidBody, (c) => !people.isPersonBody(c.parent()?.handle ?? -1));
  const person = people.cast(from, direction, solid ? solid.timeOfImpact : length, shooter);
  if (person) return { point: person.point, normal: direction.clone().negate(), person, collider: null };
  if (!solid) return null;
  return {
    point: direction.clone().multiplyScalar(solid.timeOfImpact).add(from),
    normal: new THREE.Vector3(solid.normal.x, solid.normal.y, solid.normal.z),
    person: null,
    collider: solid.collider.handle,
  };
}
