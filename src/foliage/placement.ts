/**
 * Where plants go in a town: park blocks and street trees. No three.js. Lots plant their own
 * gardens and parks (buildings/plan.ts) through the same `PlantSpot`s.
 */
import { area, contains, dist, lerp, offsetPolygon, type Point } from '../core/geometry2d';
import { hash32, type Rng } from '../core/rng';
import { KERB_OFFSET, type Town } from '../world/roads/derive';
import { zoneAt, type ZoneSettings } from '../world/zones';
import type { FoliageSettings } from './settings';
import type { Species } from './species';

export interface PlantSpot {
  species: Species;
  x: number;
  z: number;
  /** Picks the variant, turn, size and tint. */
  seed: number;
  /** Height of the ground there; defaults to the lot and sidewalk height in a town, else 0. */
  y?: number;
  /** A street tree: it stands in a square of soil turned this way (radians, along the street). */
  pit?: number;
}

/** A circle where no street tree may stand (a door, a driveway). */
export interface Clearance {
  x: number;
  z: number;
  r: number;
}

/** Random spots inside a polygon, at least `gap` apart from each other and from `taken`. */
export function scatter(p: readonly Point[], count: number, gap: number, rng: Rng, taken: Point[] = []): Point[] {
  const xs = p.map((q) => q[0]);
  const zs = p.map((q) => q[1]);
  const out: Point[] = [];
  for (let t = 0; t < count * 12 && out.length < count; t++) {
    const q: Point = [rng.range(Math.min(...xs), Math.max(...xs)), rng.range(Math.min(...zs), Math.max(...zs))];
    if (contains(p, q) && [...out, ...taken].every((o) => dist(o, q) >= gap)) out.push(q);
  }
  return out;
}

export function parkPlants(town: Town, s: FoliageSettings, rng: Rng): PlantSpot[] {
  const out: PlantSpot[] = [];
  for (const block of town.blocks) {
    if (block.use !== 'park') continue;
    const r = rng.fork(block.id);
    // Keep a metre off the sidewalk.
    const inner = offsetPolygon(block.inner, 1);
    const a = Math.abs(area(inner)) / 100;
    const trees = scatter(inner, Math.round(a * s.park.trees), s.park.minGap, r);
    const bushes = scatter(inner, Math.round(a * s.park.bushes), 1.5, r, trees);
    for (const [x, z] of trees) out.push({ species: 'tree', x, z, seed: r.int(0, 2 ** 31) });
    for (const [x, z] of bushes) out.push({ species: 'bush', x, z, seed: r.int(0, 2 ** 31) });
  }
  return out;
}

/** Trees along the sidewalks of blocks in the street zones, clear of junctions, doors and `keep`. */
export function streetTrees(town: Town, s: FoliageSettings, zones: ZoneSettings, seed: number, keep: Clearance[]): PlantSpot[] {
  const st = s.street;
  const out: PlantSpot[] = [];
  const doors: Clearance[] = town.lots.map((l) => ({ x: l.door.x, z: l.door.z, r: st.doorClear }));
  const clear = [...doors, ...keep];
  for (const block of town.blocks) {
    if (block.use === 'square') continue;
    // Along the line half a metre in from the kerb; corners of the block are junctions or bends.
    const line = offsetPolygon(block.outline, KERB_OFFSET + st.fromKerb);
    line.forEach((a, i) => {
      const b = line[(i + 1) % line.length];
      const length = dist(a, b);
      // Spacing from a hash of the block and side, so a block's trees stay put when others change.
      let h = hash32(`${seed}:${block.id}:${i}`);
      const next = () => ((h = hash32(String(h))) % 10000) / 10000;
      for (let d = st.junctionClear; d <= length - st.junctionClear; d += st.spacing[0] + (st.spacing[1] - st.spacing[0]) * next()) {
        const [x, z] = lerp(a, b, d / length);
        if (!st.zones.includes(zoneAt(x, z, town.radius, zones))) continue;
        if (clear.some((c) => Math.hypot(c.x - x, c.z - z) < c.r)) continue;
        out.push({ species: 'tree', x, z, seed: hash32(`${seed}:street:${block.id}:${i}:${Math.round(d)}`), pit: Math.atan2(b[1] - a[1], b[0] - a[0]) });
      }
    });
  }
  return out;
}
