import { describe, expect, it } from 'vitest';
import { SLAB, WALL, fracture, supportCost, voronoi } from '../../src/buildings/fracture';
import { planTown, type BuildingPlan } from '../../src/buildings/plan';
import { BUILDING_SETTINGS } from '../../src/buildings/settings';
import { mergeSettings } from '../../src/core/settings';
import type { Point } from '../../src/core/geometry2d';
import { Rng } from '../../src/core/rng';
import * as THREE from 'three';
import { fellPieces } from '../../src/foliage/fell';
import { FOLIAGE_SETTINGS } from '../../src/foliage/settings';
import { buildShapes } from '../../src/foliage/species';
import { deriveTown } from '../../src/world/roads/derive';
import { generateTown } from '../../src/world/roads/voronoi';
import { ZONE_SETTINGS } from '../../src/world/zones';

const plans = (seed: number): BuildingPlan[] =>
  planTown(deriveTown(generateTown(new Rng(seed).fork('town'), { layout: 'voronoi', lots: 120 }, seed), seed), BUILDING_SETTINGS, ZONE_SETTINGS, seed)
    .map((l) => l.building)
    .filter((b): b is BuildingPlan => b !== null);

const area = (p: Point[]) => Math.abs(p.reduce((s, a, i) => s + a[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * a[1], 0) / 2);

describe('breaking buildings up', () => {
  it('cuts a plate into irregular convex parts that together are the plate', () => {
    const plate: Point[] = [[0, 0], [12, 0], [12, 9], [0, 9]];
    const cells = voronoi(plate, 1.7, 0.45, new Rng(3));
    expect(cells.length).toBeGreaterThan(25);
    expect(cells.reduce((s, c) => s + area(c.polygon), 0)).toBeCloseTo(108, 3);
    for (const { polygon: p } of cells) {
      // Convex: every turn the same way.
      const turns = p.map((a, i) => {
        const b = p[(i + 1) % p.length];
        const c = p[(i + 2) % p.length];
        return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      });
      expect(turns.every((t) => t >= -1e-9) || turns.every((t) => t <= 1e-9)).toBe(true);
    }
    // Not a grid: the parts differ in size and in number of corners.
    const sizes = cells.map((c) => area(c.polygon));
    expect(Math.max(...sizes) / Math.min(...sizes)).toBeGreaterThan(1.8);
    expect(new Set(cells.map((c) => c.polygon.length)).size).toBeGreaterThan(1);
  });

  it('breaks every kind of building into parts that stand on the ground, the same way every time', () => {
    const all = plans(4);
    const kinds = new Set<string>();
    for (const plan of all.filter((p) => !kinds.has(p.type + p.shape) && kinds.add(p.type + p.shape))) {
      const f = fracture(plan, BUILDING_SETTINGS, 0.15);
      expect(f.parts.length, plan.id).toBeGreaterThan(10);
      expect(f.parts.length, plan.id).toBeLessThanOrEqual(BUILDING_SETTINGS.damage.maxParts * 1.3);
      expect(f.parts.some((p) => p.kind === WALL) && f.parts.some((p) => p.kind === SLAB), plan.id).toBe(true);
      // Every part reaches the ground through the others.
      expect([...f.baseline].every(Number.isFinite), plan.id).toBe(true);
      expect(f.parts.every((p) => p.position.length % 9 === 0), plan.id).toBe(true);
    }
    const plan = all[0];
    const again = fracture(plan, BUILDING_SETTINGS, 0.15);
    expect(again.parts.map((p) => p.centre)).toEqual(fracture(plan, BUILDING_SETTINGS, 0.15).parts.map((p) => p.centre));
  });

  it('breaks a pitched roof up too: thick parts that rest on the walls', () => {
    const plan = plans(4).find((p) => p.roof !== 'flat')!;
    const f = fracture(plan, BUILDING_SETTINGS, 0.15);
    const roof = f.parts.filter((p) => p.cover);
    expect(roof.length).toBeGreaterThan(4);
    for (const p of roof) {
      // A solid with an inside: corners front and back, apart by the roof's (or a gable's) thickness.
      const n = p.hull.length / 6;
      const gap = Math.hypot(p.hull[0] - p.hull[n * 3], p.hull[1] - p.hull[n * 3 + 1], p.hull[2] - p.hull[n * 3 + 2]);
      expect(gap).toBeGreaterThan(0.15);
    }
    const all = f.parts.map(() => true);
    expect(roof.every((_, i) => Number.isFinite(f.baseline[f.parts.indexOf(roof[i])]))).toBe(true);
    expect(supportCost(f.parts, f.touching, all).every(Number.isFinite)).toBe(true);
  });

  it('breaks a tree into wood that lies down and closed clumps of leaves', () => {
    const shape = buildShapes('tree', 1, new Rng(5), FOLIAGE_SETTINGS)[0];
    const matrix = new THREE.Matrix4().makeTranslation(10, 0, 4);
    const pieces = fellPieces(shape, matrix, new THREE.Color(1, 1, 1), new Rng(2), FOLIAGE_SETTINGS.fell, FOLIAGE_SETTINGS.leaves);
    const wood = pieces.filter((p) => p.trunk);
    const leaves = pieces.filter((p) => !p.trunk);
    expect(wood.length).toBeGreaterThanOrEqual(FOLIAGE_SETTINGS.fell.trunk);
    expect(leaves).toHaveLength(FOLIAGE_SETTINGS.fell.crown);
    // All of the wood is there: as many triangles' worth of area as the bare tree.
    const area = (a: Float32Array) => {
      let sum = 0;
      for (let i = 0; i < a.length; i += 9) sum += new THREE.Triangle(...([0, 3, 6].map((k) => new THREE.Vector3().fromArray(a, i + k)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3])).getArea();
      return sum;
    };
    const bare = shape.bare!.index ? shape.bare!.toNonIndexed() : shape.bare!;
    expect(wood.reduce((s, p) => s + area(p.position), 0)).toBeCloseTo(area(bare.getAttribute('position').array as Float32Array), 1);
    // In the world where the tree stood.
    for (const p of pieces) expect(Math.abs(p.position[0] - 10)).toBeLessThan(shape.radius * 2);
  });

  it('makes more parts with more detail', () => {
    const plan = plans(4).find((p) => p.type === 'small-apartments')!;
    const count = (detail: number) => fracture(plan, mergeSettings(BUILDING_SETTINGS, { damage: { detail } }, 's'), 0.15).parts.length;
    expect(count(2)).toBeGreaterThan(count(1) * 1.6);
    expect(count(0.5)).toBeLessThan(count(1) * 0.7);
  });

  it('a wall part over a wide hole is no longer held up', () => {
    const plan = plans(4).find((p) => p.type === 'small-apartments')!;
    const f = fracture(plan, BUILDING_SETTINGS, 0.15);
    const standing = f.parts.map(() => true);
    // Take out the ground floor of one wall, 12 m wide.
    const first = f.parts.findIndex((p) => p.kind === WALL && p.grounded);
    const [x, , z] = f.parts[first].centre;
    f.parts.forEach((p, i) => {
      if (p.storey === 0 && p.kind === WALL && Math.hypot(p.centre[0] - x, p.centre[2] - z) < 6) standing[i] = false;
    });
    const cost = supportCost(f.parts, f.touching, standing);
    const failing = f.parts.filter((_, i) => standing[i] && cost[i] > f.baseline[i] + BUILDING_SETTINGS.damage.span);
    expect(failing.length).toBeGreaterThan(0);
  });
});
