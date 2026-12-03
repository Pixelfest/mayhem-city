/** Who the town's walkers are and who walks together. No three.js. */
import type { BodyKind } from '../../core/city';
import type { Rng } from '../../core/rng';
import type { PeopleSettings } from '../settings';

export type GroupType = 'alone' | 'pair' | 'family';

export interface GroupPlan {
  type: GroupType;
  /** The adults first: the first one leads. */
  kinds: BodyKind[];
}

const ADULTS: readonly BodyKind[] = ['male', 'female', 'neutral'];
const CHILDREN: readonly BodyKind[] = ['boy', 'girl', 'child'];

/**
 * `total` walkers in groups: the children (`childShare` of everyone) each with one or two adults,
 * then `pairShare` of the other adults in twos, and the rest alone.
 */
export function planGroups(total: number, s: PeopleSettings, rng: Rng): GroupPlan[] {
  const groups: GroupPlan[] = [];
  const adult = () => rng.pick(ADULTS);
  let children = Math.round(total * s.childShare);
  let adults = total - children;
  while (children > 0 && adults > 0) {
    const size = Math.min(children, rng.int(...s.childrenPerGroup));
    const grown = adults > 1 && rng.chance(s.secondAdultShare) ? 2 : 1;
    const kinds = Array.from({ length: grown }, adult);
    for (let i = 0; i < size; i++) kinds.push(rng.pick(CHILDREN));
    groups.push({ type: 'family', kinds });
    children -= size;
    adults -= grown;
  }
  for (let pairs = Math.round((adults * s.pairShare) / 2); pairs > 0; pairs--) {
    groups.push({ type: 'pair', kinds: [adult(), adult()] });
    adults -= 2;
  }
  while (adults-- > 0) groups.push({ type: 'alone', kinds: [adult()] });
  return groups;
}
