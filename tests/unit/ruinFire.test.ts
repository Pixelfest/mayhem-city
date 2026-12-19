import { expect, it } from 'vitest';
import { Rng } from '../../src/core/rng';
import { ruinFirePosition } from '../../src/fire/ruinFire';

it('selects a seeded point on low upward-facing ruin geometry', () => {
  const mesh = new Float32Array([
    0, 0.5, 0, 0, 0.5, 3, 3, 0.5, 0,
    4, 0.8, 0, 4, 0.8, 3, 7, 0.8, 0,
    0, 5, 0, 0, 5, 3, 3, 5, 0,
    0, 0, 0, 3, 0, 0, 0, 0, 3,
    0, 0, 0, 0, 1, 0, 3, 0, 0,
  ]);
  const pick = () => ruinFirePosition(mesh, 2.2, 0.75, new Rng(12));
  expect(pick()).toEqual(pick());
  expect([0.5, Math.fround(0.8)]).toContain(pick()?.y);
  expect(ruinFirePosition(mesh, 0.4, 0.75, new Rng(12))).toBeNull();
});
