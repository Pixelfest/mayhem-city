import type { FireSource } from '../incidents/registry';

/** Connected fires share a call even if the two ends of the group are further apart. */
export function groupFires(sources: Iterable<Readonly<FireSource>>, radius: number): Readonly<FireSource>[][] {
  const remaining = new Set(sources);
  const groups: Readonly<FireSource>[][] = [];
  for (const first of remaining) {
    const group = [first];
    remaining.delete(first);
    for (const { position: a } of group) {
      for (const source of remaining) {
        const b = source.position;
        if (Math.hypot(a.x - b.x, a.z - b.z) > radius) continue;
        group.push(source);
        remaining.delete(source);
      }
    }
    groups.push(group);
  }
  return groups;
}
