/**
 * A car's broken windows, in the car's own frame so they move with it: the jagged glass left
 * standing round a pane that fell out, and the web of cracks of a splintered windscreen.
 *
 * Pure: no scene, no physics, no clock. The same pane and seeds give the same glass.
 */
import * as THREE from 'three';
import type { Rng } from '../core/rng';
import type { CarSettings } from './settings';

type GlassSettings = CarSettings['damage']['glass'];

/** One flat, convex pane: its frame (side × up = normal), size, and outline in (side, up) from the centre. */
export interface PaneShape {
  centre: THREE.Vector3;
  normal: THREE.Vector3;
  side: THREE.Vector3;
  up: THREE.Vector3;
  width: number;
  height: number;
  outline: THREE.Vector2[];
}

/** The pane in vertices `start` to `start + count` of a body geometry. */
export function paneShape(position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, start: number, count: number): PaneShape {
  const points = Array.from({ length: count }, (_, i) => new THREE.Vector3().fromBufferAttribute(position, start + i));
  const normal = new THREE.Vector3().subVectors(points[1], points[0]).cross(new THREE.Vector3().subVectors(points[2], points[0])).normalize();
  const up = new THREE.Vector3(0, 1, 0).addScaledVector(normal, -normal.y).normalize();
  const side = new THREE.Vector3().crossVectors(up, normal);
  const corners = points.filter((p, i) => points.findIndex((q) => q.distanceToSquared(p) < 1e-6) === i);
  const flat = corners.map((p) => new THREE.Vector2(p.dot(side), p.dot(up)));
  const low = new THREE.Vector2(Math.min(...flat.map((p) => p.x)), Math.min(...flat.map((p) => p.y)));
  const high = new THREE.Vector2(Math.max(...flat.map((p) => p.x)), Math.max(...flat.map((p) => p.y)));
  const middle = low.clone().add(high).multiplyScalar(0.5);
  const centre = new THREE.Vector3().addScaledVector(side, middle.x).addScaledVector(up, middle.y)
    .addScaledVector(normal, points[0].dot(normal));
  const outline = flat.map((p) => p.sub(middle)).sort((a, b) => Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x));
  return { centre, normal, side, up, width: high.x - low.x, height: high.y - low.y, outline };
}

/** Triangles given in the pane's (side, up), standing `lift` proud of it. */
function onPane(pane: PaneShape, points: THREE.Vector2[], lift: number): THREE.BufferGeometry {
  const at = points.flatMap((p) => pane.centre.clone().addScaledVector(pane.side, p.x).addScaledVector(pane.up, p.y)
    .addScaledVector(pane.normal, lift).toArray());
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** The jagged pieces left in the frame: along every edge of the outline, pointing in. */
export function teethGeometry(pane: PaneShape, s: GlassSettings, rng: Rng): THREE.BufferGeometry {
  const points: THREE.Vector2[] = [];
  const middle = pane.outline.reduce((m, p) => m.add(p), new THREE.Vector2()).divideScalar(pane.outline.length);
  pane.outline.forEach((a, i) => {
    const b = pane.outline[(i + 1) % pane.outline.length];
    const edge = b.clone().sub(a);
    const count = Math.max(1, Math.round(edge.length() / s.toothWidth));
    for (let k = 0; k < count; k++) {
      const from = a.clone().addScaledVector(edge, k / count);
      const to = a.clone().addScaledVector(edge, (k + 1) / count);
      const base = from.clone().lerp(to, rng.range(0.2, 0.8));
      const tip = base.clone().addScaledVector(middle.clone().sub(base).normalize(), rng.range(...s.toothLength));
      points.push(from, to, tip);
    }
  });
  return onPane(pane, points, s.lift);
}

/** How far from `from` along `direction` the outline lies. */
function toEdge(pane: PaneShape, from: THREE.Vector2, direction: THREE.Vector2): number {
  let best = Infinity;
  pane.outline.forEach((a, i) => {
    const e = pane.outline[(i + 1) % pane.outline.length].clone().sub(a);
    const cross = direction.cross(e);
    if (Math.abs(cross) < 1e-9) return;
    const ap = a.clone().sub(from);
    const t = ap.cross(e) / cross;
    const u = ap.cross(direction) / cross;
    if (t > 0 && u >= -1e-6 && u <= 1 + 1e-6) best = Math.min(best, t);
  });
  return Number.isFinite(best) ? best : 0;
}

/** A web of cracks round a bullet's hole at `hit`: spokes out to the frame, and rings between them. */
export function crackGeometry(pane: PaneShape, hit: THREE.Vector3, s: GlassSettings, rng: Rng): THREE.BufferGeometry {
  const offset = hit.clone().sub(pane.centre);
  const from = new THREE.Vector2(offset.dot(pane.side), offset.dot(pane.up));
  const points: THREE.Vector2[] = [];
  /** A crack from a to b, tapering from `wide` to `thin`. */
  const line = (a: THREE.Vector2, b: THREE.Vector2, wide: number, thin: number) => {
    const across = b.clone().sub(a).normalize();
    across.set(-across.y, across.x);
    const a0 = a.clone().addScaledVector(across, wide / 2);
    const a1 = a.clone().addScaledVector(across, -wide / 2);
    const b0 = b.clone().addScaledVector(across, thin / 2);
    const b1 = b.clone().addScaledVector(across, -thin / 2);
    points.push(a1, b1, b0, a1, b0, a0);
  };
  const turn = rng.range(0, Math.PI * 2);
  const spokes = Array.from({ length: s.spokes }, (_, i) => {
    const angle = turn + ((i + rng.range(-0.3, 0.3)) / s.spokes) * Math.PI * 2;
    const direction = new THREE.Vector2(Math.cos(angle), Math.sin(angle));
    const length = toEdge(pane, from, direction) * rng.range(...s.spokeLength);
    // A bend halfway, so no spoke is ruled.
    const middle = from.clone().addScaledVector(direction, length / 2)
      .add(new THREE.Vector2(-direction.y, direction.x).multiplyScalar(rng.range(-0.06, 0.06) * length));
    const end = from.clone().addScaledVector(direction, length);
    line(from, middle, s.crack, s.crack * 0.7);
    line(middle, end, s.crack * 0.7, s.crack * 0.3);
    return { direction, length };
  });
  for (const ring of s.rings) {
    const at = spokes.map((k) => from.clone().addScaledVector(k.direction, Math.min(k.length, ring * rng.range(0.8, 1.2))));
    at.forEach((a, i) => line(a, at[(i + 1) % at.length], s.crack * 0.6, s.crack * 0.6));
  }
  return onPane(pane, points, s.lift);
}
