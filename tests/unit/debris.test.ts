import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Debris, pieceFromTriangles, type Floor } from '../../src/buildings/debris';
import { BUILDING_SETTINGS } from '../../src/buildings/settings';

/** A flat slab of 2 × 2 m, 0.3 thick, around (x, y, z): its top and bottom faces. */
function slab(x: number, y: number, z: number): Float32Array {
  const c = (dx: number, dy: number, dz: number) => [x + dx, y + dy, z + dz];
  return new Float32Array([
    ...c(-1, 0.15, -1), ...c(1, 0.15, -1), ...c(1, 0.15, 1),
    ...c(-1, 0.15, -1), ...c(1, 0.15, 1), ...c(-1, 0.15, 1),
    ...c(-1, -0.15, -1), ...c(1, -0.15, 1), ...c(1, -0.15, -1),
    ...c(-1, -0.15, -1), ...c(-1, -0.15, 1), ...c(1, -0.15, 1),
  ]);
}

describe('rubble', () => {
  it('falls again when what it lay on goes, and what lay on that too', () => {
    const owner = {};
    let floorUp = true;
    // A floor at 3 m under x < 5 (a standing part of `owner`), the ground at 0 everywhere else.
    const floorAt = (x: number, y: number): Floor => (floorUp && x < 5 && y >= 3 ? { y: 3, owner, part: 7 } : { y: 0, owner: null, part: -1 });
    const debris = new Debris(new THREE.Group(), new THREE.MeshBasicMaterial(), BUILDING_SETTINGS.damage, floorAt, () => {}, () => false, () => null, () => new THREE.Vector3());
    const drop = (y: number) => {
      const p = pieceFromTriangles(slab(2, y, 0), new Float32Array(36).fill(0.5), false);
      debris.throw(p);
      for (let i = 0; i < 240; i++) debris.update(1 / 60);
      return p;
    };
    const lowest = (p: ReturnType<typeof drop>) => p.at.y - 0.15;
    const a = drop(4);
    const b = drop(6);
    expect(lowest(a)).toBeCloseTo(3, 1);
    // B lies on A, not in it and not in the air.
    expect(lowest(b)).toBeGreaterThan(3.1);
    expect(lowest(b)).toBeLessThan(3.6);
    // The floor goes: both come down to the ground.
    floorUp = false;
    debris.wake(owner, 7, new Float32Array([0, 2.8, -2, 4, 3, 2]));
    for (let i = 0; i < 300; i++) debris.update(1 / 60);
    expect(lowest(a)).toBeLessThan(0.6);
    expect(lowest(b)).toBeLessThan(1);
    expect(debris.flyingCount).toBe(0);
  });

  it('spreads out instead of stacking into a tower', () => {
    const debris = new Debris(new THREE.Group(), new THREE.MeshBasicMaterial(), BUILDING_SETTINGS.damage, () => ({ y: 0, owner: null, part: -1 }), () => {}, () => false, () => null, () => new THREE.Vector3());
    const pieces = Array.from({ length: 40 }, () => {
      const p = pieceFromTriangles(slab(0, 6, 0), new Float32Array(36).fill(0.5), false);
      debris.throw(p);
      for (let k = 0; k < 90; k++) debris.update(1 / 60);
      return p;
    });
    for (let k = 0; k < 60; k++) debris.update(1 / 60);
    expect(debris.flyingCount).toBe(0);
    // Forty 0.3 m slabs of 2 × 2 m dropped on one spot (48 m³): a heap of about 2.5 m at a slope
    // of 0.6, not a tower of 12 m.
    expect(Math.max(...pieces.map((p) => p.at.y))).toBeLessThan(4);
    expect(Math.max(...pieces.map((p) => Math.hypot(p.at.x, p.at.z)))).toBeGreaterThan(2);
  });
});
