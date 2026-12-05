import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/core/rng';
import { arrival, arrivalTable, clampYield, front, jag, nukeEffects, standingShare, throwSpeed } from '../../src/nuke/effects';
import { cutSolid, sampleSurface, splitAt, surfaceArea, withoutFaces } from '../../src/nuke/shapes';
import { dustLife } from '../../src/nuke/nukeModule';
import { NUKE_SETTINGS as S } from '../../src/nuke/settings';

describe('nuke effects', () => {
  it('grow with the cube root of the yield, in order', () => {
    const one = nukeEffects(1, S);
    const eight = nukeEffects(8, S);
    expect(eight.flatten / one.flatten).toBeCloseTo(2, 6);
    expect(eight.edge / one.edge).toBeCloseTo(2, 6);
    for (const fx of [nukeEffects(0.02, S), one, eight]) {
      expect(fx.vaporise).toBeLessThan(fx.blow);
      expect(fx.blow).toBeLessThan(fx.flatten);
      expect(fx.flatten).toBeLessThan(fx.edge);
      expect(fx.edge).toBeLessThan(fx.glass);
      expect(fx.cloud).toBeLessThanOrEqual(S.cloud.most);
    }
  });

  it('fit the town: the biggest bomb reaches about 220 m', () => {
    expect(nukeEffects(S.yield.most, S).edge).toBeGreaterThan(150);
    expect(nukeEffects(S.yield.most, S).edge).toBeLessThan(300);
  });

  it('keep the yield within what the panel allows', () => {
    expect(clampYield(1000, S)).toBe(S.yield.most);
    expect(clampYield(0, S)).toBe(S.yield.least);
    expect(clampYield(Number.NaN, S)).toBe(S.yield.start);
  });

  it('send the shockwave out, slowing down, to the edge on time and on past it', () => {
    const fx = nukeEffects(2, S);
    const d = S.wave.delay;
    expect(front(0, fx, d)).toBe(0);
    expect(front(d + fx.wave, fx, d)).toBeCloseTo(fx.edge, 6);
    const at = [0.25, 0.5, 0.75, 1].map((k) => front(d + k * fx.wave, fx, d));
    const steps = at.map((x, i) => x - (at[i - 1] ?? 0));
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeLessThan(steps[i - 1]);
    expect(front(d + fx.wave + 1, fx, d)).toBeGreaterThan(fx.edge);
    expect(front(d + fx.wave + 1, fx, d, S.wave.beyond)).toBeGreaterThanOrEqual(fx.edge + S.wave.beyond - 1e-9);
  });

  it('leave less of a building standing the closer it is, and throw harder', () => {
    const fx = nukeEffects(1, S);
    expect(standingShare(fx.flatten - 1, fx, S)).toBe(0);
    expect(standingShare(fx.edge + 1, fx, S)).toBe(1);
    const mid = standingShare((fx.flatten + fx.edge) / 2, fx, S);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(S.buildings.ruinShare);
    expect(throwSpeed(fx.flatten, fx, S)).toBeGreaterThan(throwSpeed(fx.edge - 1, fx, S));
  });

  it('give a jagged top the same way every time, within its bounds', () => {
    expect(jag(3, 4, 2)).toBe(jag(3, 4, 2));
    for (let x = -20; x < 20; x += 1.7) for (let z = -20; z < 20; z += 2.3) expect(Math.abs(jag(x, z, 2))).toBeLessThanOrEqual(2);
  });

  it('know when the wave gets somewhere: front the other way round', () => {
    const fx = nukeEffects(2, S);
    const { delay, beyond } = S.wave;
    for (const d of [5, 30, fx.edge, fx.edge + 20]) expect(front(arrival(d, fx, delay, beyond), fx, delay, beyond)).toBeCloseTo(d, 3);
    const table = arrivalTable(fx, delay, beyond, fx.flatten);
    expect(table(17.3)).toBeCloseTo(arrival(17.3, fx, delay, beyond), 2);
  });
});

/** A wall 10 m long and 6 m high (two triangles), all one grey. */
const wall = () => ({
  position: new Float32Array([0, 0, 0, 10, 0, 0, 10, 6, 0, 0, 0, 0, 10, 6, 0, 0, 6, 0]),
  color: new Float32Array(18).fill(0.5),
});

describe('what a building turns into', () => {
  it('cut at a height: below and above together are the whole, nothing crosses the cut', () => {
    const { below, above } = splitAt(wall(), 0.5);
    expect(surfaceArea(below)).toBeCloseTo(5, 5);
    expect(surfaceArea(above)).toBeCloseTo(55, 5);
    for (let i = 1; i < below.position.length; i += 3) expect(below.position[i]).toBeLessThanOrEqual(0.5 + 1e-6);
    for (let i = 1; i < above.position.length; i += 3) expect(above.position[i]).toBeGreaterThanOrEqual(0.5 - 1e-6);
  });

  it('blown to dust: points on its surface in its colours, the same from the same seed', () => {
    const a = sampleSurface(wall(), 200, new Rng(3));
    expect(a.length).toBe(200 * 6);
    for (let i = 0; i < a.length; i += 6) {
      expect(a[i]).toBeGreaterThanOrEqual(0);
      expect(a[i]).toBeLessThanOrEqual(10);
      expect(a[i + 2]).toBe(0);
      expect(a[i + 3]).toBeCloseTo(0.5, 5);
    }
    expect(Array.from(sampleSurface(wall(), 200, new Rng(3)))).toEqual(Array.from(a));
  });
});

describe('chunks and dust', () => {
  // A closed box 2 × 3 × 2 m standing on y = 0, its corners as a hull.
  const box = (): { t: { position: Float32Array; color: Float32Array }; hull: Float32Array } => {
    const c = [0, 1].flatMap((x) => [0, 1].flatMap((y) => [0, 1].map((z) => [x * 2, y * 3, z * 2])));
    const faces = [
      [0, 1, 3, 2],
      [4, 6, 7, 5],
      [0, 4, 5, 1],
      [2, 3, 7, 6],
      [0, 2, 6, 4],
      [1, 5, 7, 3],
    ];
    const p: number[] = [];
    for (const [a, b, cc, d] of faces) for (const k of [a, b, cc, a, cc, d]) p.push(...c[k]);
    return { t: { position: new Float32Array(p), color: new Float32Array(p.length).fill(1) }, hull: new Float32Array(c.flat()) };
  };

  it('cuts a solid and closes what stays with a lid', () => {
    const { t, hull } = box();
    const { below, above } = cutSolid(t, hull, { y: 1, cx: 1, cz: 1, ax: 0, az: 0 }, [0.5, 0.5, 0.5]);
    // Below: the floor (4), the four walls 1 m high (8) and the lid (4).
    expect(surfaceArea(below)).toBeCloseTo(16, 3);
    expect(surfaceArea(above)).toBeCloseTo(4 + 16, 3);
    for (let i = 1; i < below.position.length; i += 3) expect(below.position[i]).toBeLessThanOrEqual(1 + 1e-5);
  });

  it('a leaning cut gives a leaning lid', () => {
    const { t, hull } = box();
    const { below } = cutSolid(t, hull, { y: 1.5, cx: 1, cz: 1, ax: 0.5, az: 0 }, [0.5, 0.5, 0.5]);
    let low = Infinity;
    let high = -Infinity;
    for (let i = 1; i < below.position.length; i += 3) if (below.position[i] > 0) [low, high] = [Math.min(low, below.position[i]), Math.max(high, below.position[i])];
    expect(low).toBeCloseTo(1, 3);
    expect(high).toBeCloseTo(2, 3);
  });

  it('dust is gone before it comes down to the ground', () => {
    for (const [h, vy] of [
      [0.3, 0],
      [5, 0],
      [20, 12],
      [40, 30],
    ]) {
      const life = dustLife(h, vy, 0.9, 3);
      const y = h + (vy * (1 - Math.exp(-0.9 * life))) / 0.9 - 1.5 * life * life;
      expect(life).toBeGreaterThan(0);
      expect(y).toBeGreaterThan(0);
      expect(dustLife(h, vy, 0.9, 3) / 0.85).toBeLessThan(Math.sqrt((2 * (h + vy / 0.9)) / 3) + 0.01);
    }
  });
});

describe('faces between chunks', () => {
  it('leaves out the triangles that lie in the given planes, keeps the rest', () => {
    // Two triangles in x = 1 and one in y = 0.
    const position = new Float32Array([1, 0, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1, 0, 1, 1, 1, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2]);
    const t = { position, color: new Float32Array(position.length).fill(0.5) };
    const out = withoutFaces(t, [1, 0, 0, -1]);
    expect(out.position.length).toBe(9);
    for (let i = 1; i < 9; i += 3) expect(out.position[i]).toBe(0);
    expect(withoutFaces(t, [])).toBe(t);
  });
});
