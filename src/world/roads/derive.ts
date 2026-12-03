/**
 * Everything that follows from a road graph: blocks (the faces of the graph), lots, and numbers
 * about the junctions. No three.js, so the generator, tests and later the editor can use it.
 */
import { area, centroid, clip, contains, dist, offsetPolygon, orientedBox, positive, type Point, type Shape } from '../../core/geometry2d';
import { ROAD_TYPES, type LandUse, type RoadGraph } from '../../core/roads';
import { Rng, hash32 } from '../../core/rng';
import { ROAD_SETTINGS } from './settings';

const LOTS = ROAD_SETTINGS.lots;

const { road: ROAD, sidewalk: SIDEWALK } = ROAD_TYPES.normal;
/** Centre line to kerb, and centre line to the edge of the lots. */
export const KERB_OFFSET = ROAD / 2;
export const LOT_OFFSET = ROAD / 2 + SIDEWALK;

export interface Block {
  id: string;
  use: 'lots' | LandUse;
  /** Along the road centre lines, then at the kerb, then at the back of the sidewalk. */
  outline: Point[];
  kerb: Point[];
  inner: Point[];
}

export interface Lot {
  id: string;
  block: string;
  points: Point[];
  /** Per edge (from point i to i + 1): whether it lies along a street. */
  street: boolean[];
  area: number;
  /** Metres of street frontage. */
  frontage: number;
  /** Where a front door goes: the middle of the longest street side, facing the street. */
  door: { x: number; z: number; facing: number };
}

export interface Town {
  graph: RoadGraph;
  blocks: Block[];
  lots: Lot[];
  /** The outside of the town: centre line, kerb and back of the outer sidewalk. */
  rim: { outline: Point[]; kerb: Point[]; inner: Point[] };
  /** The radius zones are shares of: the graph's `radius`, else the furthest the back of the outer sidewalk lies from (0, 0). */
  radius: number;
}

/** For each node, its neighbours sorted by direction. */
export function neighbours(graph: RoadGraph): Map<string, string[]> {
  const at = new Map(graph.nodes.map((n) => [n.id, n]));
  const next = new Map<string, string[]>(graph.nodes.map((n) => [n.id, []]));
  for (const e of graph.edges) {
    next.get(e.a)!.push(e.b);
    next.get(e.b)!.push(e.a);
  }
  for (const [id, list] of next) {
    const o = at.get(id)!;
    const angle = (other: string) => Math.atan2(at.get(other)!.z - o.z, at.get(other)!.x - o.x);
    list.sort((a, b) => angle(a) - angle(b));
  }
  return next;
}

/** Walks the faces of the (planar) graph. Inner faces come out positive, the outer one negative. */
export function faces(graph: RoadGraph): { ids: string[]; points: Point[] }[] {
  const at = new Map(graph.nodes.map((n) => [n.id, [n.x, n.z] as Point]));
  const next = neighbours(graph);
  const used = new Set<string>();
  const out: { ids: string[]; points: Point[] }[] = [];
  for (const e of graph.edges) {
    for (const [from, to] of [[e.a, e.b], [e.b, e.a]]) {
      const ids: string[] = [];
      let a = from;
      let b = to;
      while (!used.has(`${a} ${b}`)) {
        used.add(`${a} ${b}`);
        ids.push(a);
        // At b, turn to the next street clockwise from the one we came by.
        const list = next.get(b)!;
        const c = list[(list.indexOf(a) + list.length - 1) % list.length];
        a = b;
        b = c;
      }
      if (ids.length) out.push({ ids, points: ids.map((id) => at.get(id)!) });
    }
  }
  return out;
}

/** A zebra crossing on the street from `a` to `b`: from `at` metres along it, `length` metres of it. */
export interface Zebra {
  a: Point;
  b: Point;
  at: number;
  length: number;
}

/**
 * Per street: where it is clear of its junctions (`from` to `to` metres along it), and its zebra
 * crossings, just past the crossing street's asphalt at every end that is a junction with room.
 */
export function streetEnds(graph: RoadGraph): { a: Point; b: Point; length: number; from: number; to: number; zebras: Zebra[] }[] {
  const at = new Map(graph.nodes.map((n) => [n.id, [n.x, n.z] as Point]));
  const next = neighbours(graph);
  const zebra = ROAD_SETTINGS.zebraLength;
  /** How far from node `id` the crossing street's asphalt reaches along the street to `to`. */
  const setback = (id: string, to: string): number => {
    const o = at.get(id)!;
    const angle = (n: string) => Math.atan2(at.get(n)![1] - o[1], at.get(n)![0] - o[0]);
    let sharpest = Math.PI;
    for (const other of next.get(id)!) {
      if (other === to) continue;
      const d = Math.abs(angle(other) - angle(to));
      sharpest = Math.min(sharpest, d, Math.PI * 2 - d);
    }
    return KERB_OFFSET / Math.tan(sharpest / 2);
  };
  return graph.edges.map((e) => {
    const a = at.get(e.a)!;
    const b = at.get(e.b)!;
    const length = dist(a, b);
    const street = { a, b, length, from: 0, to: length, zebras: [] as Zebra[] };
    for (const [id, other, start] of [[e.a, e.b, true], [e.b, e.a, false]] as const) {
      if (next.get(id)!.length < 3) continue;
      const clear = setback(id, other) + 1;
      let used = clear;
      if (clear + zebra < length / 2) {
        street.zebras.push({ a, b, at: start ? clear : length - clear - zebra, length: zebra });
        used += zebra + 1;
      }
      if (start) street.from = used;
      else street.to = length - used;
    }
    return street;
  });
}

/** Sharpest corner, most arms and shortest street: what makes junctions and driving awkward. */
export function junctionStats(graph: RoadGraph): { junctions: number; maxArms: number; sharpest: number; shortest: number; length: number } {
  const at = new Map(graph.nodes.map((n) => [n.id, [n.x, n.z] as Point]));
  let junctions = 0;
  let maxArms = 0;
  let sharpest = 180;
  for (const [id, list] of neighbours(graph)) {
    maxArms = Math.max(maxArms, list.length);
    if (list.length < 3) continue;
    junctions++;
    const o = at.get(id)!;
    const angles = list.map((n) => Math.atan2(at.get(n)![1] - o[1], at.get(n)![0] - o[0]));
    angles.forEach((a, i) => {
      const b = i + 1 < angles.length ? angles[i + 1] : angles[0] + Math.PI * 2;
      sharpest = Math.min(sharpest, ((b - a) * 180) / Math.PI);
    });
  }
  const lengths = graph.edges.map((e) => dist(at.get(e.a)!, at.get(e.b)!));
  return { junctions, maxArms, sharpest, shortest: Math.min(...lengths), length: lengths.reduce((s, l) => s + l, 0) };
}

const frontage = (s: Shape): number => s.p.reduce((sum, a, i) => sum + (s.street[i] ? dist(a, s.p[(i + 1) % s.p.length]) : 0), 0);

/** Cuts a block into lots of about `size` m². A cut is only made when both halves keep street frontage. */
function cutLots(block: Point[], size: number, rng: Rng): Shape[] {
  const done: Shape[] = [];
  const todo: Shape[] = [{ p: block, street: block.map(() => true) }];
  while (todo.length) {
    const lot = todo.pop()!;
    const box = orientedBox(lot.p);
    let cut: Shape[] | null = null;
    if (box && Math.abs(area(lot.p)) > size * LOTS.cutAbove) {
      // Across the long side first; if that strands a half without a street, along it.
      for (const [axis, lo, hi] of [[box.u, box.u0, box.u1], [box.v, box.v0, box.v1]] as const) {
        const at = lo + (hi - lo) * rng.range(...LOTS.cutAt);
        const halves = [clip(lot, axis, at), clip(lot, [-axis[0], -axis[1]], -at)];
        const ok = (h: Shape) => h.p.length > 2 && frontage(h) >= LOTS.minFrontage && Math.abs(area(h.p)) > LOTS.minArea && (orientedBox(h.p)?.short ?? 0) >= LOTS.minWidth;
        if (halves.every(ok)) {
          cut = halves;
          break;
        }
      }
    }
    if (cut) todo.push(...cut);
    else done.push(lot);
  }
  return done;
}

function door(lot: Shape): Lot['door'] {
  let best = 0;
  let length = 0;
  lot.p.forEach((a, i) => {
    const l = dist(a, lot.p[(i + 1) % lot.p.length]);
    if (lot.street[i] && l > length) {
      best = i;
      length = l;
    }
  });
  const a = lot.p[best];
  const b = lot.p[(best + 1) % lot.p.length];
  const l = dist(a, b) || 1;
  // Outward normal of a positive polygon's edge, as a compass facing (0 north = -z, 90 east).
  const nx = (b[1] - a[1]) / l;
  const nz = -(b[0] - a[0]) / l;
  return { x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2, facing: ((Math.atan2(nx, -nz) * 180) / Math.PI + 360) % 360 };
}

/**
 * Blocks and lots for a road graph. A block's lot cut depends only on the seed, the block's own
 * corner ids and their positions, so changing one street leaves the lots elsewhere alone.
 */
export function deriveTown(graph: RoadGraph, seed: number): Town {
  const all = faces(graph);
  const blocks: Block[] = [];
  const lots: Lot[] = [];
  let rim: Town['rim'] = { outline: [], kerb: [], inner: [] };
  for (const face of all) {
    if (area(face.points) < 0) {
      const outline = positive(face.points);
      rim = { outline, kerb: offsetPolygon(outline, -KERB_OFFSET), inner: offsetPolygon(outline, -LOT_OFFSET) };
      continue;
    }
    const key = [...face.ids].sort().join(',');
    const id = `block-${hash32(key).toString(36)}`;
    const mark = graph.areas?.find((a) => contains(face.points, [a.x, a.z]));
    const block: Block = {
      id,
      use: mark?.use ?? 'lots',
      outline: face.points,
      kerb: offsetPolygon(face.points, KERB_OFFSET),
      inner: offsetPolygon(face.points, LOT_OFFSET),
    };
    blocks.push(block);
    if (block.use !== 'lots' || area(block.inner) < 100) continue;
    const rng = new Rng(hash32(`${seed}:${key}`));
    // Smaller lots near the middle of the map, bigger ones further out.
    const centre = Math.min(1, Math.hypot(...centroid(face.points)) / LOTS.farDistance);
    const size = graph.lotArea * (LOTS.sizeNear + (LOTS.sizeFar - LOTS.sizeNear) * centre) * rng.range(...LOTS.spread);
    cutLots(block.inner, size, rng).forEach((s, i) => {
      lots.push({ id: `${id}-${i}`, block: id, points: s.p, street: s.street, area: Math.abs(area(s.p)), frontage: frontage(s), door: door(s) });
    });
  }
  const radius = graph.radius ?? Math.max(0, ...rim.inner.map((p) => Math.hypot(p[0], p[1])));
  return { graph, blocks, lots, rim, radius };
}
