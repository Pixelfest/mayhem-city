import type * as THREE from 'three';
import type { PersonStyle, Pose } from '../core/city';
import type { PersonLook } from './look';
import { OUTFIT_BUILDERS } from './others';
import { jointed } from './styles';
import { applyPose } from './walk';
import { casual } from './women';

/**
 * Person models. `look.style` picks the model: the man (styles.ts), the woman (women.ts), the
 * neutral adult and the children (others.ts). Every model is built from separate named parts
 * (head, torso, arms, legs…) so they can later come apart, go ragdoll or be hit one by one, and
 * hangs them from the same joints so walk.ts can move any of them.
 */
export { personDims, randomLook, type HairStyle, type PersonLook } from './look';
export { flatMaterial } from './parts';
export { GAITS, WALK_CADENCE, WALK_PHASE, applyPose, applyWalk, rigOf, type PersonRig } from './walk';

const BUILDERS: Record<PersonStyle, (look: PersonLook) => THREE.Group> = { jointed, casual, ...OUTFIT_BUILDERS };

/** A low-poly person, feet at the origin, facing -z, in the given pose. */
export function buildPerson(look: PersonLook, pose: Pose = 'standing'): THREE.Group {
  const g = BUILDERS[look.style](look);
  applyPose(g, pose);
  return g;
}
