import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/core/rng';
import {
  MovingGrid,
  SpatialLayers,
  missingFromIndex,
  SpatialCells,
  StaticGrid,
  boxDistance,
  segmentBoxDistance,
  segmentDistance,
  type SpatialBounds,
} from '../../src/core/spatial';

/** Every query is checked against a scan of everything: same ids, ascending, once each. */
const BOUNDS: SpatialBounds = { x0: -200, z0: -150, x1: 200, z1: 150 };

const ascendingOnce = (ids: number[]) => ids.every((id, i) => i === 0 || id > ids[i - 1]);

/** People-like points: most in the field, some clustered, a few far outside it, some left out. */
function points(rng: Rng, n: number): { x: number[]; z: number[] } {
  const x: number[] = [];
  const z: number[] = [];
  for (let i = 0; i < n; i++) {
    const r = rng.next();
    if (r < 0.05) {
      x.push(NaN);
      z.push(0);
    } else if (r < 0.1) {
      x.push(rng.range(-600, 600));
      z.push(rng.range(-600, 600));
    } else if (r < 0.3) {
      x.push(30 + rng.range(-3, 3));
      z.push(-20 + rng.range(-3, 3));
    } else {
      x.push(rng.range(-200, 200));
      z.push(rng.range(-150, 150));
    }
  }
  return { x, z };
}

function moving(p: { x: number[]; z: number[] }, options: { tick?: () => number; reach?: number; slack?: number; cell?: number } = {}) {
  const grid = new MovingGrid(
    BOUNDS,
    {
      count: () => p.x.length,
      positions: (xs, zs, n) => {
        for (let i = 0; i < n; i++) {
          xs[i] = p.x[i];
          zs[i] = p.z[i];
        }
      },
    },
    { tick: options.tick ?? (() => 0), reach: options.reach, slack: options.slack, cell: options.cell },
  );
  return grid;
}

function boxes(rng: Rng, n: number): [number, number, number, number][] {
  return Array.from({ length: n }, () => {
    const x = rng.range(-260, 260);
    const z = rng.range(-200, 200);
    // Mostly building-sized, some points, some long (a row of houses).
    const k = rng.next();
    const w = k < 0.2 ? 0 : k < 0.9 ? rng.range(4, 30) : rng.range(40, 120);
    const d = k < 0.2 ? 0 : rng.range(4, 30);
    return [x, z, x + w, z + d];
  });
}

describe('distances', () => {
  it('to a box, a line and from a line to a box', () => {
    expect(boxDistance(0, 0, 3, -1, 5, 1)).toBe(3);
    expect(boxDistance(4, 0, 3, -1, 5, 1)).toBe(0);
    expect(boxDistance(8, 5, 3, -1, 5, 1)).toBe(5);
    expect(segmentDistance(5, 3, 0, 0, 10, 0)).toBe(3);
    expect(segmentDistance(-3, 4, 0, 0, 10, 0)).toBe(5);
    expect(segmentDistance(3, 4, 0, 0, 0, 0)).toBe(5);
    // Through the box, beside it, past its corner, and a line of no length inside it.
    expect(segmentBoxDistance(-10, 0, 10, 0, -1, -1, 1, 1)).toBe(0);
    expect(segmentBoxDistance(-10, 3, 10, 3, -1, -1, 1, 1)).toBe(2);
    expect(segmentBoxDistance(4, 0, 0, 4, -1, -1, 1, 1)).toBeCloseTo(Math.SQRT2);
    expect(segmentBoxDistance(0, 0, 0, 0, -1, -1, 1, 1)).toBe(0);
  });

  it('from a line to a box matches sampling the line', () => {
    const rng = new Rng(5);
    for (let k = 0; k < 300; k++) {
      const [ax, az, bx, bz] = [0, 0, 0, 0].map(() => rng.range(-20, 20));
      const x0 = rng.range(-10, 5);
      const z0 = rng.range(-10, 5);
      const [x1, z1] = [x0 + rng.range(0, 8), z0 + rng.range(0, 8)];
      let best = Infinity;
      for (let i = 0; i <= 2000; i++) {
        const t = i / 2000;
        best = Math.min(best, boxDistance(ax + (bx - ax) * t, az + (bz - az) * t, x0, z0, x1, z1));
      }
      expect(segmentBoxDistance(ax, az, bx, bz, x0, z0, x1, z1)).toBeCloseTo(best, 1);
    }
  });
});

describe('MovingGrid', () => {
  for (const cell of [4, 16, 64]) {
    it(`answers like a scan of everything (cells of ${cell} m)`, () => {
      const rng = new Rng(cell);
      const p = points(rng, 3000);
      const reach = 1.5;
      const grid = moving(p, { reach, cell });
      const live = p.x.map((_, i) => i).filter((i) => !Number.isNaN(p.x[i]));
      const out: number[] = [];
      for (let q = 0; q < 200; q++) {
        const x = rng.range(-300, 300);
        const z = rng.range(-250, 250);
        const r = rng.pick([0, 1, 4, 10, 25, 90]);
        grid.queryRadius(x, z, r, out);
        expect(out).toEqual(live.filter((i) => Math.hypot(p.x[i] - x, p.z[i] - z) <= r + reach));
        expect(ascendingOnce(out)).toBe(true);

        const [x1, z1] = [x + rng.range(-40, 40), z + rng.range(-40, 40)];
        grid.queryBounds(x, z, x1, z1, out);
        expect(out).toEqual(live.filter((i) => p.x[i] >= Math.min(x, x1) - reach && p.x[i] <= Math.max(x, x1) + reach && p.z[i] >= Math.min(z, z1) - reach && p.z[i] <= Math.max(z, z1) + reach));

        // Long shots, straight along an axis, and none at all (straight down).
        const shape = rng.pick(['long', 'east', 'south', 'none']);
        const len = shape === 'none' ? 0 : rng.range(5, 400);
        const a = rng.range(0, Math.PI * 2);
        const [dx, dz] = shape === 'east' ? [len, 0] : shape === 'south' ? [0, len] : [Math.cos(a) * len, Math.sin(a) * len];
        const pad = rng.pick([0, 0.5, 2]);
        grid.querySegment(x, z, x + dx, z + dz, pad, out);
        expect(out).toEqual(live.filter((i) => segmentDistance(p.x[i], p.z[i], x, z, x + dx, z + dz) <= pad + reach));
      }
    });
  }

  it('sorts into cells once a step, and anew after invalidate or a new step', () => {
    let tick = 0;
    const p = { x: [0, 50], z: [0, 0] };
    const grid = moving(p, { tick: () => tick, slack: 2 });
    const out: number[] = [];
    expect(grid.queryRadius(50, 0, 1, out)).toEqual([1]);
    expect(grid.stats.bins).toBe(1);
    // Moved within the same step: found by the slack, from where it was sorted.
    p.x[1] = 51.5;
    expect(grid.queryRadius(51.5, 0, 0, out)).toEqual([1]);
    expect(grid.queryRadius(54, 0, 0, out)).toEqual([]);
    expect(grid.stats.bins).toBe(1);
    // Teleported: the owner says so.
    p.x[1] = 150;
    grid.invalidate();
    expect(grid.queryRadius(150, 0, 0, out)).toEqual([1]);
    expect(grid.stats.bins).toBe(2);
    // A new step, and someone new at the end of the list.
    tick++;
    p.x.push(-80);
    p.z.push(10);
    expect(grid.queryRadius(-80, 10, 0, out)).toEqual([2]);
    expect(grid.stats.bins).toBe(3);
    // Left out (away): not found.
    p.x[0] = NaN;
    tick++;
    expect(grid.queryRadius(0, 0, 500, out)).toEqual([1, 2]);
  });

  it('finds whoever moved up to the slack since it sorted', () => {
    const rng = new Rng(9);
    const p = points(rng, 2000);
    const slack = 0.6;
    const grid = moving(p, { slack });
    const out: number[] = [];
    grid.queryRadius(0, 0, 1, out);
    for (let i = 0; i < p.x.length; i++) {
      const a = rng.range(0, Math.PI * 2);
      p.x[i] += Math.cos(a) * slack * 0.99;
      p.z[i] += Math.sin(a) * slack * 0.99;
    }
    for (let q = 0; q < 100; q++) {
      const x = rng.range(-200, 200);
      const z = rng.range(-150, 150);
      const found = new Set(grid.queryRadius(x, z, 6, out));
      for (let i = 0; i < p.x.length; i++) if (Math.hypot(p.x[i] - x, p.z[i] - z) <= 6) expect(found.has(i)).toBe(true);
    }
  });

  it('lists the nearest, nearest first, the lower id first on a tie', () => {
    const rng = new Rng(3);
    const p = points(rng, 1500);
    // Two at the same distance.
    p.x.push(100, 100);
    p.z.push(100, 100);
    const grid = moving(p, { reach: 0.5 });
    const out: number[] = [];
    const d: number[] = [];
    const live = p.x.map((_, i) => i).filter((i) => !Number.isNaN(p.x[i]));
    for (let q = 0; q < 100; q++) {
      const x = q === 0 ? 100 : rng.range(-700, 700);
      const z = q === 0 ? 100 : rng.range(-700, 700);
      const n = rng.pick([1, 3, 10, 40]);
      const accept = q % 3 === 0 ? (id: number) => id % 2 === 0 : undefined;
      const want = live
        .filter((i) => !accept || accept(i))
        .map((i) => ({ i, d: Math.max(0, Math.hypot(p.x[i] - x, p.z[i] - z) - 0.5) }))
        .sort((a, b) => a.d - b.d || a.i - b.i)
        .slice(0, n);
      grid.nearest(x, z, n, out, accept, d);
      expect(out).toEqual(want.map((w) => w.i));
      expect(d.map((v) => +v.toFixed(9))).toEqual(want.map((w) => +w.d.toFixed(9)));
    }
    // More asked for than there are.
    expect(moving({ x: [1, 2], z: [0, 0] }).nearest(0, 0, 5, out)).toEqual([0, 1]);
    expect(moving({ x: [], z: [] }).nearest(0, 0, 5, out)).toEqual([]);
  });
});

describe('StaticGrid', () => {
  for (const cell of [8, 16, 32]) {
    it(`answers like a scan of every box (cells of ${cell} m)`, () => {
      const rng = new Rng(100 + cell);
      const list = boxes(rng, 600);
      const grid = new StaticGrid(BOUNDS, cell);
      list.forEach(([x0, z0, x1, z1], id) => grid.insert(id, x0, z0, x1, z1));
      // Some come down, one is put back somewhere else.
      const gone = new Set<number>();
      for (let k = 0; k < 60; k++) {
        const id = rng.int(0, list.length - 1);
        grid.remove(id);
        gone.add(id);
      }
      const back = [...gone][0];
      gone.delete(back);
      list[back] = [10, 10, 12, 30];
      grid.insert(back, 12, 30, 10, 10);
      const live = list.map((_, i) => i).filter((i) => !gone.has(i));
      expect(live.every((i) => grid.has(i))).toBe(true);
      const out: number[] = [];
      for (let q = 0; q < 200; q++) {
        const x = rng.range(-300, 300);
        const z = rng.range(-250, 250);
        const r = rng.pick([0, 2, 9, 25, 120]);
        grid.queryRadius(x, z, r, out);
        expect(out).toEqual(live.filter((i) => boxDistance(x, z, ...list[i]) <= r));
        expect(ascendingOnce(out)).toBe(true);

        const [x1, z1] = [x + rng.range(-60, 60), z + rng.range(-60, 60)];
        grid.queryBounds(x1, z1, x, z, out);
        const [ax, bx, az, bz] = [Math.min(x, x1), Math.max(x, x1), Math.min(z, z1), Math.max(z, z1)];
        expect(out).toEqual(live.filter((i) => list[i][0] <= bx && list[i][2] >= ax && list[i][1] <= bz && list[i][3] >= az));

        const a = rng.range(0, Math.PI * 2);
        const len = rng.pick([0, 30, 300]);
        const pad = rng.pick([0, 1]);
        grid.querySegment(x, z, x + Math.cos(a) * len, z + Math.sin(a) * len, pad, out);
        expect(out).toEqual(live.filter((i) => segmentBoxDistance(x, z, x + Math.cos(a) * len, z + Math.sin(a) * len, ...list[i]) <= pad));

        // The nearest: past many candidates in the cells close by that are not the nearest.
        const n = rng.pick([1, 5, 12]);
        const accept = q % 2 ? (id: number) => id % 3 !== 0 : undefined;
        const want = live
          .filter((i) => !accept || accept(i))
          .map((i) => ({ i, d: boxDistance(x, z, ...list[i]) }))
          .sort((p, q2) => p.d - q2.d || p.i - q2.i)
          .slice(0, n)
          .map((w) => w.i);
        expect(grid.nearest(x, z, n, out, accept)).toEqual(want);
      }
    });
  }

  it('lists an id once however many cells its box covers', () => {
    const grid = new StaticGrid(BOUNDS, 4);
    grid.insert(0, -150, -100, 150, 100);
    grid.insert(1, 0, 0, 0, 0);
    expect(grid.queryRadius(0, 0, 60, [])).toEqual([0, 1]);
    expect(grid.querySegment(-190, -140, 190, 140, 0, [])).toEqual([0, 1]);
    grid.remove(0);
    grid.remove(0);
    expect(grid.queryBounds(-200, -200, 200, 200, [])).toEqual([1]);
    expect(() => grid.insert(-1, 0, 0, 0, 0)).toThrow();
  });
});

describe('SpatialLayers', () => {
  it('finds layers by name, each name once', () => {
    const layers = new SpatialLayers(BOUNDS);
    const buildings = layers.register('buildings', new StaticGrid(BOUNDS));
    expect(layers.get('buildings')).toBe(buildings);
    expect(layers.find('bicycles')).toBeUndefined();
    expect(() => layers.get('bicycles')).toThrow(/Known: buildings/);
    expect(() => layers.register('buildings', new StaticGrid(BOUNDS))).toThrow();
    expect(layers.names()).toEqual(['buildings']);
  });
});

describe('audit and growth', () => {
  it('missingFromIndex counts wanted ids that are not listed, and unsorted lists', () => {
    const wanted = (id: number) => id % 3 === 0;
    expect(missingFromIndex([0, 3, 6, 9], 10, wanted)).toBe(0);
    // 6 is wanted and missing; a superset is fine.
    expect(missingFromIndex([0, 3, 9, 1], 10, wanted)).toBe(2);
    expect(missingFromIndex([3, 0, 6, 9], 10, wanted)).toBeGreaterThan(0);
    expect(missingFromIndex([], 0, wanted)).toBe(0);
  });

  it('rebins when someone is added after the sort in the same step', () => {
    const p = { x: [10, 500], z: [0, 0] };
    const grid = moving(p, { tick: () => 1, reach: 0, slack: 0, cell: 32 });
    expect(grid.queryRadius(10, 0, 5, [])).toEqual([0]);
    // Added mid-step (no new tick, no invalidate): found at once.
    p.x.push(12);
    p.z.push(0);
    expect(grid.queryRadius(10, 0, 5, [])).toEqual([0, 2]);
  });

  it('widen only ever grows the reach', () => {
    const p = { x: [0], z: [0] };
    const grid = moving(p, { tick: () => 1, reach: 2, slack: 0 });
    grid.widen(1);
    grid.widen(5);
    grid.widen(3);
    // Reach 5 m: a point 5 m away is still listed, one 7 m away is not.
    expect(grid.queryRadius(5, 0, 0, [])).toEqual([0]);
    expect(grid.queryRadius(7, 0, 0, [])).toEqual([]);
  });
});

describe('counting for the debug view', () => {
  const bounds = { x0: -64, z0: -64, x1: 64, z1: 64 };

  it('counts per cell, row by row, without sorting or counting a query', () => {
    // Off the diagonal, so swapped columns and rows show; one away.
    const at = [[40, -40], [41, -41], [-40, 10], [NaN, 0]];
    const grid = new MovingGrid(bounds, {
      count: () => at.length,
      positions: (xs, zs) => at.forEach(([x, z], i) => ([xs[i], zs[i]] = [x, z])),
    }, { tick: () => 0 });
    const cells = new SpatialCells(bounds);
    const counts = new Int32Array(cells.nx * cells.nz).fill(9);
    expect(grid.countCells(counts)).toBe(3);
    expect(grid.count()).toBe(3);
    expect(counts[cells.row(-40) * cells.nx + cells.col(40)]).toBe(2);
    expect(counts[cells.row(10) * cells.nx + cells.col(-40)]).toBe(1);
    expect(counts.reduce((a, b) => a + b)).toBe(3);
    expect(grid.stats).toEqual({ queries: 0, bins: 0 });
  });

  it('counts a box in every cell it touches, and each item once', () => {
    const grid = new StaticGrid(bounds);
    const cells = new SpatialCells(bounds);
    const counts = new Int32Array(cells.nx * cells.nz);
    grid.insert(0, 20, -50, 40, -45);
    grid.insert(2, 1, 1, 2, 2);
    expect(grid.countCells(counts)).toBe(2);
    expect(counts[cells.row(-50) * cells.nx + cells.col(20)]).toBe(1);
    expect(counts[cells.row(-50) * cells.nx + cells.col(40)]).toBe(1);
    expect(counts.reduce((a, b) => a + b)).toBe(3);
    grid.remove(0);
    expect(grid.countCells(counts)).toBe(1);
  });

  it('keeps the queries and sorts of the last step apart', () => {
    const layers = new SpatialLayers(bounds);
    const buildings = layers.register('buildings', new StaticGrid(bounds));
    buildings.queryRadius(0, 0, 1, []);
    layers.beginStep();
    buildings.queryRadius(0, 0, 1, []);
    buildings.queryRadius(0, 0, 1, []);
    layers.endStep();
    buildings.queryRadius(0, 0, 1, []);
    expect(layers.lastStep('buildings')).toEqual({ queries: 2, bins: 0 });
    expect(buildings.stats.queries).toBe(4);
  });
});
