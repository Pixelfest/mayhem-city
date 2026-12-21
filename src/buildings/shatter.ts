/**
 * Breaking a civic fixture into solid chunks as it comes off, the way every other building breaks:
 * each of its convex volumes is cut by a Voronoi pattern of seeds on a jittered 3D grid, so the chunks
 * are irregular, closed and convex, and together exactly the volume. Cut faces show the inside
 * (broken concrete); the outside keeps the fixture's colours.
 *
 * Pure: no scene, no physics, no clock. The same solid and seeds give the same chunks.
 */
import type { Rng } from '../core/rng';

type Vec = [number, number, number];

/** One flat face of a solid: corners in order, and its colour. */
export interface Face {
  points: Vec[];
  color: Vec;
}

/** A convex solid as its faces. */
export type Solid = Face[];

/** A chunk: a closed convex solid, its middle, and which way its neighbours were (for the push). */
export interface Chunk {
  faces: Solid;
  centre: Vec;
}

const EPS = 1e-7;
const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** Keeps the part of a convex solid with n·p ≤ d, closing the cut with a face of `inside` colour. */
function clip(solid: Solid, n: Vec, d: number, inside: Vec): Solid {
  const out: Solid = [];
  const edge: Vec[] = [];
  const touch = (p: Vec) => {
    if (!edge.some((q) => Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]) + Math.abs(q[2] - p[2]) < 1e-5)) edge.push(p);
  };
  for (const face of solid) {
    const kept: Vec[] = [];
    const pts = face.points;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const da = dot(n, a) - d;
      const db = dot(n, b) - d;
      if (da <= EPS) {
        kept.push(a);
        if (Math.abs(da) <= EPS) touch(a);
      }
      if ((da < -EPS && db > EPS) || (da > EPS && db < -EPS)) {
        const t = da / (da - db);
        const p: Vec = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
        kept.push(p);
        touch(p);
      }
    }
    if (kept.length >= 3) out.push({ points: kept, color: face.color });
  }
  if (edge.length >= 3) {
    // The cut face: its corners in order round their middle.
    const mid: Vec = [0, 0, 0];
    for (const p of edge) for (let k = 0; k < 3; k++) mid[k] += p[k] / edge.length;
    const u = sub(edge[0], mid);
    const w: Vec = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
    edge.sort((a, b) => Math.atan2(dot(sub(a, mid), w), dot(sub(a, mid), u)) - Math.atan2(dot(sub(b, mid), w), dot(sub(b, mid), u)));
    out.push({ points: edge, color: inside });
  }
  return out;
}

const centreOf = (solid: Solid): Vec => {
  const c: Vec = [0, 0, 0];
  let count = 0;
  for (const f of solid) for (const p of f.points) {
    for (let k = 0; k < 3; k++) c[k] += p[k];
    count++;
  }
  return [c[0] / count, c[1] / count, c[2] / count];
};

/**
 * The chunks of a convex solid, each about `size` across and at most about `max` of them (the grid
 * widens to keep to that). `inside` is the colour of the cut faces.
 */
export function breakSolid(solid: Solid, size: number, max: number, inside: Vec, rng: Rng): Chunk[] {
  const low: Vec = [Infinity, Infinity, Infinity];
  const high: Vec = [-Infinity, -Infinity, -Infinity];
  for (const f of solid) for (const p of f.points) for (let k = 0; k < 3; k++) {
    low[k] = Math.min(low[k], p[k]);
    high[k] = Math.max(high[k], p[k]);
  }
  let step = size;
  const counts = (s: number) => [0, 1, 2].map((k) => Math.max(1, Math.round((high[k] - low[k]) / s)));
  while (counts(step).reduce((a, b) => a * b, 1) > max) step *= 1.12;
  const n = counts(step);
  if (n[0] * n[1] * n[2] === 1) return [{ faces: solid, centre: centreOf(solid) }];
  const seeds: Vec[] = [];
  for (let i = 0; i < n[0]; i++) for (let j = 0; j < n[1]; j++) for (let k = 0; k < n[2]; k++) {
    const cell = [i, j, k];
    seeds.push([0, 1, 2].map((a) => {
      const width = (high[a] - low[a]) / n[a];
      return low[a] + (cell[a] + 0.5 + rng.range(-0.35, 0.35)) * width;
    }) as Vec);
  }
  const chunks: Chunk[] = [];
  seeds.forEach((s, i) => {
    let cell = solid;
    // Nearest others first: they cut most, so the work ends sooner.
    const others = seeds.map((t, j) => ({ t, j, d: (t[0] - s[0]) ** 2 + (t[1] - s[1]) ** 2 + (t[2] - s[2]) ** 2 })).filter(({ j }) => j !== i).sort((a, b) => a.d - b.d);
    for (const { t } of others) {
      const normal = sub(t, s);
      cell = clip(cell, normal, dot(normal, [(s[0] + t[0]) / 2, (s[1] + t[1]) / 2, (s[2] + t[2]) / 2]), inside);
      if (cell.length < 4) return;
    }
    chunks.push({ faces: cell, centre: centreOf(cell) });
  });
  return chunks;
}
