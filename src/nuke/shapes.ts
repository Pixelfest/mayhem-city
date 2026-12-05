/**
 * Turning a building's triangles into what a nuke makes of it (pure: no three.js, no state).
 * Triangles come as flat arrays: 9 numbers (three corners) per triangle, world coordinates, and a
 * colour (r, g, b) per corner.
 */
import type { Rng } from '../core/rng';

export interface Triangles {
  position: Float32Array;
  color: Float32Array;
}

const area = (p: ArrayLike<number>, i: number): number => {
  const ax = p[i + 3] - p[i];
  const ay = p[i + 4] - p[i + 1];
  const az = p[i + 5] - p[i + 2];
  const bx = p[i + 6] - p[i];
  const by = p[i + 7] - p[i + 1];
  const bz = p[i + 8] - p[i + 2];
  const cx = ay * bz - az * by;
  const cy = az * bx - ax * bz;
  const cz = ax * by - ay * bx;
  return Math.sqrt(cx * cx + cy * cy + cz * cz) / 2;
};

/** The surface area (m²) of the triangles. */
export function surfaceArea(t: Triangles): number {
  let sum = 0;
  for (let i = 0; i < t.position.length; i += 9) sum += area(t.position, i);
  return sum;
}

/**
 * `count` points spread over the surface (more on bigger triangles), each with the colour where it
 * lies: x, y, z, r, g, b per point.
 */
export function sampleSurface(t: Triangles, count: number, rng: Rng): Float32Array {
  const n = t.position.length / 9;
  const out = new Float32Array(count * 6);
  if (!n || count <= 0) return out.subarray(0, 0);
  const cumulative = new Float64Array(n);
  let sum = 0;
  for (let k = 0; k < n; k++) cumulative[k] = sum += area(t.position, k * 9);
  if (sum <= 0) return out.subarray(0, 0);
  for (let j = 0; j < count; j++) {
    // Which triangle (by area), then a point in it.
    const x = rng.next() * sum;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cumulative[mid] < x) lo = mid + 1;
      else hi = mid;
    }
    let u = rng.next();
    let v = rng.next();
    if (u + v > 1) {
      u = 1 - u;
      v = 1 - v;
    }
    const w = 1 - u - v;
    const i = lo * 9;
    for (let c = 0; c < 3; c++) {
      out[j * 6 + c] = w * t.position[i + c] + u * t.position[i + 3 + c] + v * t.position[i + 6 + c];
      out[j * 6 + 3 + c] = w * t.color[i + c] + u * t.color[i + 3 + c] + v * t.color[i + 6 + c];
    }
  }
  return out;
}

/**
 * Triangles cut at height `y` (or at `y(x, z)`, a cut that goes up and down): what lies below it
 * and what lies above.
 */
export function splitAt(t: Triangles, y: number | ((x: number, z: number) => number)): { below: Triangles; above: Triangles } {
  const P = t.position;
  const C = t.color;
  const n = P.length / 9;
  // A triangle cut in two gives a triangle and a four-cornered piece (two triangles): at most 18
  // numbers a side per triangle. Written straight into typed arrays (this runs over whole buildings).
  const out = { below: { p: new Float32Array(n * 18), c: new Float32Array(n * 18), n: 0 }, above: { p: new Float32Array(n * 18), c: new Float32Array(n * 18), n: 0 } };
  const cutAt = typeof y === 'number' ? null : y;
  const flat = typeof y === 'number' ? y : 0;
  // The corners of the piece below and above (at most four each): x, y, z, r, g, b.
  const low = new Float64Array(24);
  const high = new Float64Array(24);
  const h = [0, 0, 0];
  const put = (poly: Float64Array, k: number, i: number) => {
    for (let c = 0; c < 3; c++) {
      poly[k * 6 + c] = P[i + c];
      poly[k * 6 + 3 + c] = C[i + c];
    }
  };
  // Where the edge from corner i to j crosses the cut (linear in how far above it each end is).
  const cross = (poly: Float64Array, k: number, i: number, j: number, f: number) => {
    for (let c = 0; c < 3; c++) {
      poly[k * 6 + c] = P[i + c] + (P[j + c] - P[i + c]) * f;
      poly[k * 6 + 3 + c] = C[i + c] + (C[j + c] - C[i + c]) * f;
    }
  };
  // A convex polygon (in order) into a fan of triangles.
  const fan = (poly: Float64Array, corners: number, to: { p: Float32Array; c: Float32Array; n: number }) => {
    for (let k = 1; k + 1 < corners; k++)
      for (const q of [0, k, k + 1])
        for (let c = 0; c < 3; c++) {
          to.p[to.n] = poly[q * 6 + c];
          to.c[to.n++] = poly[q * 6 + 3 + c];
        }
  };
  for (let i = 0; i < P.length; i += 9) {
    for (let k = 0; k < 3; k++) {
      const j = i + k * 3;
      h[k] = P[j + 1] - (cutAt ? cutAt(P[j], P[j + 2]) : flat);
    }
    let nl = 0;
    let nh = 0;
    for (let k = 0; k < 3; k++) {
      const kb = (k + 1) % 3;
      const aLow = h[k] <= 0;
      const bLow = h[kb] <= 0;
      if (aLow) put(low, nl++, i + k * 3);
      else put(high, nh++, i + k * 3);
      if (aLow !== bLow) {
        const f = h[k] / (h[k] - h[kb]);
        cross(low, nl++, i + k * 3, i + kb * 3, f);
        cross(high, nh++, i + k * 3, i + kb * 3, f);
      }
    }
    if (nl >= 3) fan(low, nl, out.below);
    if (nh >= 3) fan(high, nh, out.above);
  }
  const make = (x: { p: Float32Array; c: Float32Array; n: number }): Triangles => ({ position: x.p.slice(0, x.n), color: x.c.slice(0, x.n) });
  return { below: make(out.below), above: make(out.above) };
}

/** A cut that leans a little: y = `y` + `ax`·(x − `cx`) + `az`·(z − `cz`). */
export interface Slope {
  y: number;
  cx: number;
  cz: number;
  ax: number;
  az: number;
}

const slopeAt = (s: Slope, x: number, z: number): number => s.y + s.ax * (x - s.cx) + s.az * (z - s.cz);

/**
 * A solid (closed, convex: a building's part, its corners `hull`) cut across by `cut`: what lies
 * below, closed again with a lid where it was cut (in `lid`'s colour, r g b), and what lies above.
 * The lid is where the cut goes through the part's hull: corner pairs on either side of it give
 * the points, and their outline (seen from above) the lid.
 */
export function cutSolid(t: Triangles, hull: ArrayLike<number>, cut: Slope, lid: readonly [number, number, number]): { below: Triangles; above: Triangles } {
  const { below, above } = splitAt(t, (x, z) => slopeAt(cut, x, z));
  const n = hull.length / 3;
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    const hi = hull[i * 3 + 1] - slopeAt(cut, hull[i * 3], hull[i * 3 + 2]);
    for (let j = i + 1; j < n; j++) {
      const hj = hull[j * 3 + 1] - slopeAt(cut, hull[j * 3], hull[j * 3 + 2]);
      if (hi <= 0 === hj <= 0) continue;
      const f = hi / (hi - hj);
      for (let c = 0; c < 3; c++) pts.push(hull[i * 3 + c] + (hull[j * 3 + c] - hull[i * 3 + c]) * f);
    }
  }
  const ring = outline(pts);
  if (ring.length < 3) return { below, above };
  const lidN = (ring.length - 2) * 9;
  const position = new Float32Array(below.position.length + lidN);
  const color = new Float32Array(below.color.length + lidN);
  position.set(below.position);
  color.set(below.color);
  let k = below.position.length;
  for (let q = 1; q + 1 < ring.length; q++)
    for (const r of [ring[0], ring[q], ring[q + 1]]) {
      position.set([pts[r], pts[r + 1], pts[r + 2]], k);
      color.set(lid, k);
      k += 3;
    }
  return { below: { position, color }, above };
}

/** The convex outline (seen from above: x, z) of points (x, y, z, …): their offsets into `p`, in order. */
function outline(p: number[]): number[] {
  const idx: number[] = [];
  for (let i = 0; i < p.length; i += 3) idx.push(i);
  idx.sort((a, b) => p[a] - p[b] || p[a + 2] - p[b + 2]);
  const turn = (o: number, a: number, b: number) => (p[a] - p[o]) * (p[b + 2] - p[o + 2]) - (p[a + 2] - p[o + 2]) * (p[b] - p[o]);
  const lower: number[] = [];
  for (const i of idx) {
    while (lower.length >= 2 && turn(lower[lower.length - 2], lower[lower.length - 1], i) <= 1e-9) lower.pop();
    lower.push(i);
  }
  const upper: number[] = [];
  for (let k = idx.length - 1; k >= 0; k--) {
    const i = idx[k];
    while (upper.length >= 2 && turn(upper[upper.length - 2], upper[upper.length - 1], i) <= 1e-9) upper.pop();
    upper.push(i);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/**
 * The triangles that do not lie in any of these planes (nx, ny, nz, d each: on it when
 * |n·p + d| ≤ `eps` for all three corners): a solid's faces against its neighbours left out.
 */
export function withoutFaces(t: Triangles, planes: ArrayLike<number>, eps = 0.02): Triangles {
  if (!planes.length) return t;
  const P = t.position;
  const keep = new Uint8Array(P.length / 9);
  let n = 0;
  for (let k = 0; k < keep.length; k++) {
    let on = false;
    for (let q = 0; q < planes.length && !on; q += 4) {
      on = true;
      for (let c = 0; c < 9 && on; c += 3) {
        const i = k * 9 + c;
        if (Math.abs(planes[q] * P[i] + planes[q + 1] * P[i + 1] + planes[q + 2] * P[i + 2] + planes[q + 3]) > eps) on = false;
      }
    }
    if (!on) {
      keep[k] = 1;
      n++;
    }
  }
  if (n === keep.length) return t;
  const position = new Float32Array(n * 9);
  const color = new Float32Array(n * 9);
  let j = 0;
  for (let k = 0; k < keep.length; k++)
    if (keep[k]) {
      position.set(P.subarray(k * 9, k * 9 + 9), j);
      color.set(t.color.subarray(k * 9, k * 9 + 9), j);
      j += 9;
    }
  return { position, color };
}
