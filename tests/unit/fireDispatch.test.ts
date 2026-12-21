import { expect, it } from 'vitest';
import { groupFires } from '../../src/fire/dispatch';
import { IncidentRegistry } from '../../src/incidents/registry';

it('groups connected fires and applies water to only the selected source', () => {
  const fires = new IncidentRegistry();
  let extinguished = 0;
  [0, 7, 14, 30].forEach((x, i) => fires.ignite({ kind: 'car', id: String(i) }, { x, y: 1, z: 0 },
    () => { extinguished++; }));
  const groups = groupFires(fires.fires(), 8).map((group) => group.map(({ id }) => id));
  expect(groups).toEqual([['car:0', 'car:1', 'car:2'], ['car:3']]);
  fires.reserve(new Set(groups[0]), 'engine');
  expect(fires.fire('car:0')?.reservedUnit).toBe('engine');
  expect(fires.fire('car:3')?.reservedUnit).toBeNull();
  fires.applyWater('car:0', 0.25);
  expect(fires.fire('car:0')?.strength).toBe(0.75);
  expect(fires.fire('car:1')?.strength).toBe(1);
  fires.applyWater('car:0', 1);
  fires.applyWater('car:0', 1);
  expect(extinguished).toBe(1);
  expect(fires.fire('car:0')).toBeUndefined();
  fires.reserve(new Set(), 'engine');
  expect(fires.fire('car:1')?.reservedUnit).toBeNull();
});
