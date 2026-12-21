/**
 * Where the town's walkers go: a graph of straight ways. The sidewalks round every block and the
 * town, the zebra crossings, a few spots to cross mid-block, the paths to front doors and into
 * parks, and ways across park blocks and squares. No three.js, so tests can check whole towns.
 */
import { area, centroid, dist, lerp, offsetPolygon, segmentsCross, type Point } from '../../core/geometry2d';
import { hash32, Rng } from '../../core/rng';
import { entrance, frameOf, toLocal, toWorld, type BuildingPlan, type LotPlan } from '../../buildings/plan';
import { KERB_OFFSET, streetEnds, type Town } from '../../world/roads/derive';
import { ROAD_SETTINGS } from '../../world/roads/settings';
import type { PeopleSettings } from '../settings';

export type WayKind = 'sidewalk' | 'zebra' | 'jaywalk' | 'path' | 'parkPath' | 'park' | 'square';

export interface WalkNode {
  x: number;
  z: number;
  /** Indices into `ways`. */
  ways: number[];
  /** This is a front door: the index into `doors`. */
  door?: number;
  /** A corner of a walkway round a block or the town. */
  corner?: boolean;
}

export interface Way {
  a: number;
  b: number;
  kind: WayKind;
  length: number;
  /** Crossings: metres from `a` to the middle of the road. */
  middle?: number;
  /** Road half-width at a crossing on a widened street. */
  halfAcross?: number;
}

export interface Door {
  node: number;
  building: string;
  publicSite?: boolean;
  /** The building's floor space (m²): bigger buildings let more people out. */
  floor: number;
}

export interface WalkNetwork {
  nodes: WalkNode[];
  ways: Way[];
  doors: Door[];
}

export const isCrossing = (kind: WayKind): boolean => kind === 'zebra' || kind === 'jaywalk';

/** The height someone stands at, `along` metres from `a` on a way: the road lies below the rest. */
export function heightOn(way: Way, along: number): number {
  const [middle, half] = roadAcross(way);
  return heightAt(middle, half, along);
}

/** Where a way crosses a road: the road's middle along it (NaN: it crosses none) and its half width. */
export function roadAcross(way: Way): [number, number] {
  return [way.middle ?? NaN, way.halfAcross ?? KERB_OFFSET];
}

/** `heightOn` with the way's `roadAcross` worked out beforehand. */
export function heightAt(middle: number, half: number, along: number): number {
  return Math.abs(along - middle) < half ? 0 : ROAD_SETTINGS.kerbHeight;
}

/** One side of a walkway round a block, with the spots other ways join it. */
interface Side {
  a: number;
  b: number;
  joins: { t: number; node: number }[];
  kind: WayKind;
  /** Which walkway round a block (or the town) it is part of. */
  ring: number;
}

/** Whether a way from p to q stays clear of every tree trunk. */
const clearOf = (p: Point, q: Point, trunks: readonly Point[], room: number) =>
  trunks.every((c) => {
    const dx = q[0] - p[0];
    const dz = q[1] - p[1];
    const t = Math.max(0, Math.min(1, ((c[0] - p[0]) * dx + (c[1] - p[1]) * dz) / (dx * dx + dz * dz || 1)));
    return Math.hypot(p[0] + dx * t - c[0], p[1] + dz * t - c[1]) > room;
  });

const crosses = (p: Point, q: Point, outline: readonly Point[]) => outline.some((a, i) => segmentsCross(p, q, a, outline[(i + 1) % outline.length]));

/** Floor space of a building: its footprint (less a courtyard) times its storeys. */
export function floorSpace(b: BuildingPlan): number {
  const f = b.footprint;
  return Math.max(0, area(f.outline) - (f.hole ? area(f.hole) : 0)) * b.storeys;
}

export function buildNetwork(town: Town, lots: readonly LotPlan[], trunks: readonly Point[], s: PeopleSettings, seed: number): WalkNetwork {
  const nodes: WalkNode[] = [];
  const ways: Way[] = [];
  const doors: Door[] = [];
  const sides: Side[] = [];

  const node = (p: Point): number => nodes.push({ x: p[0], z: p[1], ways: [] }) - 1;
  const pos = (i: number): Point => [nodes[i].x, nodes[i].z];
  const link = (a: number, b: number, kind: WayKind, middle?: number, halfAcross?: number): void => {
    const length = dist(pos(a), pos(b));
    if (a === b || length < 0.05) return;
    const w = ways.push({ a, b, kind, length, middle, halfAcross }) - 1;
    nodes[a].ways.push(w);
    nodes[b].ways.push(w);
  };

  /** Which walkways can reach each other: one entry per ring, pointing towards its group's first. */
  const groups: number[] = [];
  const group = (r: number): number => (groups[r] === r ? r : (groups[r] = group(groups[r])));
  const ringOf = new Map<number, number>();
  const ring = (line: Point[]): void => {
    const id = groups.push(groups.length) - 1;
    const corners = line.map(node);
    for (const c of corners) {
      ringOf.set(c, id);
      nodes[c].corner = true;
    }
    corners.forEach((a, i) => sides.push({ a, b: corners[(i + 1) % corners.length], joins: [], kind: 'sidewalk', ring: id }));
  };
  for (const block of town.blocks) ring(offsetPolygon(block.kerb, s.lane));
  ring(offsetPolygon(town.rim.kerb, -s.lane));

  /** The node on the sidewalk nearest to a point (made if there is none there yet). */
  const join = (p: Point): number => {
    let best = sides[0];
    let at = 0;
    let near = Infinity;
    for (const side of sides) {
      const a = pos(side.a);
      const b = pos(side.b);
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
      const d = Math.hypot(a[0] + dx * t - p[0], a[1] + dz * t - p[1]);
      if (d < near) {
        near = d;
        best = side;
        at = t;
      }
    }
    const a = pos(best.a);
    const b = pos(best.b);
    const length = dist(a, b);
    if (at * length < 0.4) return best.a;
    if ((1 - at) * length < 0.4) return best.b;
    const old = best.joins.find((j) => Math.abs(j.t - at) * length < 0.4);
    if (old) return old.node;
    const n = node(lerp(a, b, at));
    best.joins.push({ t: at, node: n });
    ringOf.set(n, best.ring);
    return n;
  };

  // Crossings: from the sidewalk on one side of the street to the one on the other.
  const cross = (a: Point, b: Point, along: number, kind: 'zebra' | 'jaywalk', kerb: number, needed = false): void => {
    const l = dist(a, b);
    const n: Point = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
    const c = lerp(a, b, along / l);
    const reach = kerb + s.lane;
    const p: Point = [c[0] - n[0] * reach, c[1] - n[1] * reach];
    const q: Point = [c[0] + n[0] * reach, c[1] + n[1] * reach];
    if (kind === 'jaywalk' && !needed && !clearOf(p, q, trunks, s.treeSpace)) return;
    const from = join(p);
    const to = join(q);
    const [one, other] = [group(ringOf.get(from)!), group(ringOf.get(to)!)];
    // A needed crossing is only made where the two sides cannot reach each other yet.
    if (needed && one === other) return;
    groups[one] = other;
    link(from, to, kind, Math.max(0, Math.min(dist(pos(from), pos(to)), dist(pos(from), c))), kerb);
  };
  const streets = streetEnds(town.graph);
  for (const street of streets) {
    for (const z of street.zebras) cross(z.a, z.b, z.at + z.length / 2, 'zebra', street.kerb);
    if (street.track !== undefined || street.length < s.jaywalkStreet) continue;
    const rng = new Rng(hash32(`${seed}:jaywalk:${street.a.join()}:${street.b.join()}`));
    if (rng.chance(s.jaywalkShare)) cross(street.a, street.b, lerp([street.from, 0], [street.to, 0], rng.range(0.25, 0.75))[0], 'jaywalk', street.kerb);
  }

  // A block whose streets have no room for a crossing gets one in the middle of a street.
  for (const street of streets) cross(street.a, street.b, street.length / 2, 'jaywalk', street.kerb, true);

  const byId = new Map(town.lots.map((l) => [l.id, l]));
  for (const plan of lots) {
    const lot = byId.get(plan.lot)!;
    const f = frameOf(lot);
    if (plan.use === 'park') {
      // The path of a small park (as buildings/plan.ts draws it): in and back out again.
      const from = toWorld(f, toLocal(f, [lot.door.x, lot.door.z])[0], 0.2);
      const far = lot.points.reduce((best, q) => (dist(q, from) > dist(best, from) ? q : best), lot.points[0]);
      const end = lerp(from, far, 0.85);
      if (!clearOf(from, end, trunks, s.treeSpace)) continue;
      const gate = node(from);
      link(join(from), gate, 'parkPath');
      link(gate, node(end), 'parkPath');
      continue;
    }
    const b = plan.building;
    if (!b) continue;
    const step = entrance(b.door);
    const before: Point = [step.x, step.z];
    // The door itself, a step out of the wall.
    const sill = lerp([b.door.x, b.door.z], before, 0.2);
    // Down the front path (through the gap in the hedge) where that does not run into the building,
    // else straight to the nearest sidewalk.
    const local = toLocal(f, [b.door.x, b.door.z]);
    const front = toWorld(f, local[0], 0.2);
    const viaFront = local[1] > 1.5 && !crosses(before, front, b.footprint.outline);
    const out = viaFront ? front : before;
    const street = join(out);
    if (crosses(before, out, b.footprint.outline) || crosses(out, pos(street), b.footprint.outline)) continue;
    const door = node(sill);
    nodes[door].door = doors.push({ node: door, building: b.id, floor: floorSpace(b), ...(plan.publicSite && { publicSite: true }) }) - 1;
    // Door, doorstep, (front gate), sidewalk. A building right on its lot's edge has its doorstep
    // on the walkway itself: then that spot is the sidewalk's.
    let last = door;
    for (const p of viaFront ? [before, front] : [before]) {
      if (dist(p, pos(street)) < 0.1) break;
      const n = node(p);
      link(last, n, 'path');
      last = n;
    }
    link(last, street, 'path');
  }

  // Across park blocks and squares: in from the middle of each side, and a loop with a centre.
  for (const block of town.blocks) {
    if (block.use === 'lots' || Math.abs(area(block.inner)) < 100) continue;
    const kind = block.use;
    const middle = centroid(block.inner);
    const centre = node(middle);
    const open = (a: number, b: number) => {
      if (clearOf(pos(a), pos(b), trunks, s.treeSpace)) link(a, b, kind);
    };
    const hubs = block.inner.map((p, i) => {
      const m = lerp(p, block.inner[(i + 1) % block.inner.length], 0.5);
      const hub = node(lerp(middle, m, 0.5));
      open(join(m), hub);
      open(hub, centre);
      return hub;
    });
    hubs.forEach((h, i) => open(h, hubs[(i + 1) % hubs.length]));
  }

  // The sidewalks, cut where the other ways joined them.
  for (const side of sides) {
    let last = side.a;
    for (const j of side.joins.sort((p, q) => p.t - q.t)) {
      link(last, j.node, side.kind);
      last = j.node;
    }
    link(last, side.b, side.kind);
  }
  return { nodes, ways, doors };
}

/**
 * The sidewalks and how many walkers each draws: its length times the floor space of the buildings
 * with a door within `radius`, at least `least` of the busiest's per metre.
 */
export function crowdedSidewalks(net: WalkNetwork, crowd: PeopleSettings['crowd']): { w: Way; i: number; weight: number }[] {
  const { nodes, ways, doors } = net;
  const list = ways
    .map((w, i) => ({ w, i, weight: 0 }))
    .filter(({ w }) => w.kind === 'sidewalk');
  for (const s of list) {
    const x = (nodes[s.w.a].x + nodes[s.w.b].x) / 2;
    const z = (nodes[s.w.a].z + nodes[s.w.b].z) / 2;
    for (const d of doors) if (Math.hypot(nodes[d.node].x - x, nodes[d.node].z - z) < crowd.radius) s.weight += d.floor;
  }
  const most = list.reduce((m, s) => Math.max(m, s.weight), 0);
  for (const s of list) s.weight = s.w.length * (most ? Math.max(crowd.least, s.weight / most) : 1);
  return list;
}
