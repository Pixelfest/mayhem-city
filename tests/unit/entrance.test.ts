import { describe, expect, it } from 'vitest';
import { entrance } from '../../src/buildings/plan';

describe('entrance', () => {
  it('is just outside the door, facing the way the door does (the street)', () => {
    for (const [facing, x, z] of [[0, 5, -3.8], [90, 5.8, -3], [180, 5, -2.2], [270, 4.2, -3]]) {
      const at = entrance({ x: 5, z: -3, facing });
      expect(at.x).toBeCloseTo(x);
      expect(at.z).toBeCloseTo(z);
      expect(at.facing).toBe(facing);
    }
  });
});
