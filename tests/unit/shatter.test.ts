import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/core/rng';
import { breakSolid, type Face, type Solid } from '../../src/buildings/shatter';

type Vec = [number, number, number];
const white: Vec = [1, 1, 1];
const grey: Vec = [0.5, 0.5, 0.5];

/** A box as six faces. */
function box(w: number, h: number, d: number): Solid {
  const [x, z] = [w / 2, d / 2];
  const c = (a: number, b: number, e: number): Vec => [a * x, b * h, e * z];
  const f = (...p: Vec[]): Face => ({ points: p, color: white });
  return [
    f(c(-1, 0, -1), c(1, 0, -1), c(1, 0, 1), c(-1, 0, 1)), f(c(-1, 1, -1), c(-1, 1, 1), c(1, 1, 1), c(1, 1, -1)),
    f(c(-1, 0, -1), c(-1, 1, -1), c(1, 1, -1), c(1, 0, -1)), f(c(-1, 0, 1), c(1, 0, 1), c(1, 1, 1), c(-1, 1, 1)),
    f(c(-1, 0, -1), c(-1, 0, 1), c(-1, 1, 1), c(-1, 1, -1)), f(c(1, 0, -1), c(1, 1, -1), c(1, 1, 1), c(1, 0, 1)),
  ];
}

/** Volume of a closed convex solid: cones from its middle to every face. */
function volume(solid: Solid): number {
  const m: Vec = [0, 0, 0];
  let n = 0;
  for (const f of solid) for (const p of f.points) { for (let k = 0; k < 3; k++) m[k] += p[k]; n++; }
  const c = m.map((v) => v / n);
  let v = 0;
  for (const f of solid) for (let i = 1; i < f.points.length - 1; i++) {
    const [a, b, e] = [f.points[0], f.points[i], f.points[i + 1]].map((p) => p.map((x, k) => x - c[k]));
    v += Math.abs(a[0] * (b[1] * e[2] - b[2] * e[1]) - a[1] * (b[0] * e[2] - b[2] * e[0]) + a[2] * (b[0] * e[1] - b[1] * e[0])) / 6;
  }
  return v;
}

describe('breakSolid', () => {
  it('cuts a tall tower into closed chunks that together fill it exactly', () => {
    const tower = box(4, 12, 4);
    const chunks = breakSolid(tower, 1.7, 30, grey, new Rng(3));
    expect(chunks.length).toBeGreaterThan(8);
    expect(chunks.length).toBeLessThanOrEqual(40);
    expect(chunks.reduce((sum, c) => sum + volume(c.faces), 0)).toBeCloseTo(volume(tower), 3);
    // Every chunk is a solid with at least four faces, and none is most of the tower.
    for (const c of chunks) {
      expect(c.faces.length).toBeGreaterThanOrEqual(4);
      expect(volume(c.faces)).toBeLessThan(volume(tower) / 4);
    }
    // The cut faces show the inside.
    expect(chunks.some((c) => c.faces.some((f) => f.color === grey))).toBe(true);
  });

  it('keeps a small volume whole, stays within the piece budget and is deterministic', () => {
    expect(breakSolid(box(0.3, 0.3, 0.3), 1.7, 30, grey, new Rng(1))).toHaveLength(1);
    const big = box(10, 40, 10);
    expect(breakSolid(big, 0.5, 20, grey, new Rng(1)).length).toBeLessThanOrEqual(30);
    const a = breakSolid(big, 2, 20, grey, new Rng(5)).map((c) => c.centre);
    expect(breakSolid(big, 2, 20, grey, new Rng(5)).map((c) => c.centre)).toEqual(a);
  });
});
