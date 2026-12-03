/**
 * Blowing a hole in a building: everything inside a prism standing on the wall (or roof) is cut out
 * of the triangles (wall, bands, pillars, balconies, awnings, frames, and what an earlier hole
 * left), and a dark hollow with a ragged, scorched rim takes its place. Only what is seen changes;
 * the collider stays. No scene or physics here, so it is easy to test.
 */
import * as THREE from 'three';
import type { BlastSettings } from '../blast/settings';
import type { Rng } from '../core/rng';
import type { Mesher } from './model';

export type HoleSettings = BlastSettings['hole'];

/** Where a hole goes: on the surface at `centre`, `u` and `v` along it (u × v = normal). */
export interface HoleSpot {
  centre: THREE.Vector3;
  normal: THREE.Vector3;
  u: THREE.Vector3;
  v: THREE.Vector3;
  radius: number;
  /** How far the surface goes from the centre, along u and v: the rim stays within. */
  bounds: { uMin: number; uMax: number; vMin: number; vMax: number };
}

/** A bit of what was cut out. */
export interface Removed {
  point: THREE.Vector3;
  color: THREE.Color;
  area: number;
}

type Corner = [number, number];

/** The ragged outline (u, v), counter-clockwise and convex. */
export function holeOutline(radius: number, corners: number, rng: Rng): Corner[] {
  const points: Corner[] = [];
  for (let i = 0; i < corners; i++) {
    const a = ((i + rng.range(-0.25, 0.25)) / corners) * Math.PI * 2;
    const r = radius * rng.range(0.94, 1.04);
    points.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  // The convex hull (monotone chain).
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: Corner, a: Corner, b: Corner) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: Corner[]) => {
    const out: Corner[] = [];
    for (const p of list) {
      while (out.length > 1 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(points), ...half(points.slice().reverse())];
}

const at = (s: HoleSpot, u: number, v: number, o: number): THREE.Vector3 => s.centre.clone().addScaledVector(s.u, u).addScaledVector(s.v, v).addScaledVector(s.normal, o);

/** The sides of the prism, their normals pointing out of it: from `-back` to `front` m off the surface. */
export function holePlanes(spot: HoleSpot, outline: Corner[], back: number, front: number): THREE.Plane[] {
  const planes = outline.map(([u, v], i) => {
    const [u1, v1] = outline[(i + 1) % outline.length];
    const normal = new THREE.Vector3().addScaledVector(spot.u, v1 - v).addScaledVector(spot.v, u - u1).normalize();
    return new THREE.Plane().setFromNormalAndCoplanarPoint(normal, at(spot, u, v, 0));
  });
  planes.push(new THREE.Plane().setFromNormalAndCoplanarPoint(spot.normal, at(spot, 0, 0, front)));
  planes.push(new THREE.Plane().setFromNormalAndCoplanarPoint(spot.normal.clone().negate(), at(spot, 0, 0, -back)));
  return planes;
}

/** The part of a convex polygon on one side of a plane (`keep` +1: outside, -1: inside). */
function clip(polygon: THREE.Vector3[], plane: THREE.Plane, keep: 1 | -1): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const da = plane.distanceToPoint(a) * keep;
    const db = plane.distanceToPoint(b) * keep;
    if (da >= 0) out.push(a);
    if (da >= 0 !== db >= 0) out.push(a.clone().lerp(b, da / (da - db)));
  }
  return out;
}

/**
 * Cut everything inside the planes out of a triangle soup (as `Mesher` holds it), in place.
 * `bounds` encloses the planes: only triangles that reach into it are looked at, so a hole costs
 * what is near it and not the whole block. Their order changes. Returns what was taken.
 */
export function cut(position: number[], color: number[], planes: THREE.Plane[], bounds: THREE.Box3): Removed[] {
  const removed: Removed[] = [];
  const added: number[] = [];
  const addedColor: number[] = [];
  const triangle = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const { min, max } = bounds;
  const apart = (i: number, axis: number, low: number, high: number) => {
    const a = position[i + axis];
    const b = position[i + 3 + axis];
    const c = position[i + 6 + axis];
    return (a < low && b < low && c < low) || (a > high && b > high && c > high);
  };
  // From the end, so the last triangle can fill the place of one that is cut.
  for (let i = position.length - 9; i >= 0; i -= 9) {
    if (apart(i, 0, min.x, max.x) || apart(i, 1, min.y, max.y) || apart(i, 2, min.z, max.z)) continue;
    for (let k = 0; k < 3; k++) triangle[k].fromArray(position, i + k * 3);
    if (planes.some((p) => triangle.every((v) => p.distanceToPoint(v) > -1e-6))) continue;
    const [r, g, b] = [color[i], color[i + 1], color[i + 2]];
    let inside = triangle.map((v) => v.clone());
    for (const plane of planes) {
      const part = clip(inside, plane, 1);
      for (let k = 1; k < part.length - 1; k++)
        for (const v of [part[0], part[k], part[k + 1]]) {
          added.push(v.x, v.y, v.z);
          addedColor.push(r, g, b);
        }
      inside = clip(inside, plane, -1);
      if (inside.length < 3) break;
    }
    for (let k = 1; k < inside.length - 1; k++) {
      const t = new THREE.Triangle(inside[0], inside[k], inside[k + 1]);
      const area = t.getArea();
      if (area > 1e-5) removed.push({ point: t.getMidpoint(new THREE.Vector3()), color: new THREE.Color(r, g, b), area });
    }
    const last = position.length - 9;
    for (let k = 0; k < 9; k++) {
      position[i + k] = position[last + k];
      color[i + k] = color[last + k];
    }
    position.length = color.length = last;
  }
  for (const v of added) position.push(v);
  for (const v of addedColor) color.push(v);
  return removed;
}

/** The box around a hole's prism. */
export function holeBounds(spot: HoleSpot, outline: Corner[], back: number, front: number): THREE.Box3 {
  return new THREE.Box3().setFromPoints(outline.flatMap(([u, v]) => [at(spot, u, v, -back), at(spot, u, v, front)]));
}

/** The dark hollow behind a hole, the jagged edge of the wall and the scorched rim around it. */
export function addHole(m: Mesher, spot: HoleSpot, outline: Corner[], wall: number, s: HoleSettings, rng: Rng): void {
  const { normal, radius, bounds } = spot;
  const back = outline.map(([u, v]) => at(spot, u, v, -s.depth));
  m.face(back, s.colors.hollow, normal);
  const edge = new THREE.Color(wall).multiplyScalar(0.55).getHex();
  const within = (u: number, v: number): Corner => [Math.min(bounds.uMax, Math.max(bounds.uMin, u)), Math.min(bounds.vMax, Math.max(bounds.vMin, v))];
  const rim = outline.map(([u, v]) => {
    // Very uneven, so it reads as scorching and not as a frame.
    const k = 1 + s.rim * rng.range(0.1, 1.5);
    return within(u * k, v * k);
  });
  outline.forEach(([u, v], i) => {
    const j = (i + 1) % outline.length;
    const [u1, v1] = outline[j];
    const a = at(spot, u, v, 0);
    // The sides of the hollow face its middle.
    m.face([a, at(spot, u1, v1, 0), back[j], back[i]], s.colors.side, at(spot, 0, 0, -s.depth / 2).sub(a));
    // A tooth of wall still sticking into the hole.
    const k = 1 - (rng.range(0.2, 1) * s.ragged * radius) / Math.hypot((u + u1) / 2, (v + v1) / 2);
    const t = rng.range(0.25, 0.75);
    m.face([at(spot, u, v, 0.01), at(spot, u1, v1, 0.01), at(spot, (u + (u1 - u) * t) * k, (v + (v1 - v) * t) * k, 0.01)], edge, normal);
    // Scorch, just proud of the glass.
    m.face([at(spot, u, v, 0.035), at(spot, rim[i][0], rim[i][1], 0.035), at(spot, rim[j][0], rim[j][1], 0.035), at(spot, u1, v1, 0.035)], i % 3 ? s.colors.scorch : s.colors.rim, normal);
  });
}
