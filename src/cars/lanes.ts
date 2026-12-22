/**
 * Where cars drive: lanes along the streets and links through junctions and bends, derived from
 * the road graph. No three.js, so tests can check whole towns.
 *
 * Every street has a lane each way, `laneOffset` right of its centre line (cars keep right). A lane
 * runs from just past the zebra at one end to the stop line before the zebra at the other (at a
 * bend that is no junction: to where the bend starts). Links join the end of a lane to the start
 * of each other lane leaving that node (no U-turns), as curves.
 */
import { dist, segmentsCross, type Point } from '../core/geometry2d';
import type { RoadGraph } from '../core/roads';
import { KERB_OFFSET, neighbours, streetEnds } from '../world/roads/derive';
import type { CarSettings } from './settings';

export type Turn = 'straight' | 'left' | 'right';

export interface Segment {
  id: number;
  kind: 'lane' | 'link';
  /** The polyline and, per point, the distance along it. */
  pts: Point[];
  cum: number[];
  length: number;
  /** Fastest allowed here (m/s). */
  limit: number;
  /** Segments that can follow this one (a lane: its links; a link: its lane). */
  next: number[];
  /** Crossings this segment runs over, from `s0` to `s1` metres along it. */
  crossings: { crossing: number; s0: number; s1: number }[];
  /** Lanes: the street (index into the graph's edges), the node it leads to, the lane the other way. */
  street: number;
  to: string;
  reverse: number;
  /** Links: the node, the lane it comes from, the turn, and whether the node is a junction (3+ arms). */
  node: string;
  from: number;
  turn: Turn;
  junction: boolean;
  /** Track or connection reserved for bicycles. */
  bicycleOnly?: boolean;
  /** This protected connection ends on a shared lane. */
  bicycleMerge?: boolean;
  /** Parallel track to use instead of this motor lane. */
  bicycleLane?: number;
}

/** A zebra or a mid-block crossing: a rectangle over the road. */
export interface Crossing {
  id: number;
  kind: 'zebra' | 'jaywalk';
  centre: Point;
  /** Unit vector along the street, and half the crossing's size along it and across the road. */
  along: Point;
  halfAlong: number;
  halfAcross: number;
}

export interface Junction {
  node: string;
  at: Point;
  links: number[];
  /** Link ids that may not be driven at the same time, as "a b" with a < b. */
  conflicts: Set<string>;
  hasCycleTracks?: boolean;
}

export interface LaneGraph {
  segments: Segment[];
  lanes: number[];
  crossings: Crossing[];
  junctions: Map<string, Junction>;
}

/** The lanes alone, without what joins them (`buildLaneLines`). */
export type LaneLines = Pick<LaneGraph, 'segments' | 'lanes'>;

const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const add = (a: Point, b: Point, k = 1): Point => [a[0] + b[0] * k, a[1] + b[1] * k];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Point, b: Point) => a[0] * b[1] - a[1] * b[0];
const unit = (a: Point): Point => {
  const l = Math.hypot(a[0], a[1]) || 1;
  return [a[0] / l, a[1] / l];
};
/** Right of a heading (x east, z south): north (0, -1) has east (1, 0) on its right. */
export const rightOf = (d: Point): Point => [-d[1], d[0]];

function polyline(pts: Point[]): { pts: Point[]; cum: number[]; length: number } {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  return { pts, cum, length: cum[cum.length - 1] };
}

/** Point and unit direction `s` metres along a segment. */
export function pointAt(seg: Pick<Segment, 'pts' | 'cum' | 'length'>, s: number): { p: Point; d: Point } {
  sampleAt(seg, s, scratch);
  return { p: [scratch[0], scratch[1]], d: [scratch[2], scratch[3]] };
}

const scratch = new Float64Array(4);

/** Per piece i (from point i - 1 to i): the heading at its start and at its end, as x0 z0 x1 z1 at 4 i. */
interface Corners { pts: readonly Point[]; n: number; h: Float64Array }
const cornerCache = new WeakMap<object, Corners>();

/** The corner headings of a segment's pieces (see `sampleAt`), worked out once per segment. */
export function corners(seg: Pick<Segment, 'pts'>): Float64Array {
  const pts = seg.pts;
  const n = pts.length;
  const known = cornerCache.get(seg);
  if (known && known.pts === pts && known.n === n) return known.h;
  const h = new Float64Array(Math.max(2, n) * 4);
  for (let i = 1; i < n; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    // The heading turns smoothly: at a corner it is halfway between the pieces either side, and
    // in between it eases from one corner's heading to the next (a car turns, it does not jump).
    const d = unit(sub(b, a));
    let d0 = i > 1 ? unit(add(d, unit(sub(a, pts[i - 2])))) : null;
    let d1 = i < n - 1 ? unit(add(d, unit(sub(pts[i + 1], b)))) : null;
    // At the ends of a curve the heading runs on as far past the piece's own as it turns at the
    // other corner: the tangent, not the chord.
    d0 ??= d1 ? unit(add(add(d, d), d1, -1)) : d;
    d1 ??= unit(add(add(d, d), d0, -1));
    h[i * 4] = d0[0];
    h[i * 4 + 1] = d0[1];
    h[i * 4 + 2] = d1[0];
    h[i * 4 + 3] = d1[1];
  }
  cornerCache.set(seg, { pts, n, h });
  return h;
}

/**
 * `pointAt` without allocating: writes x, z, heading x, heading z into `out` and returns the piece
 * it fell on. `from` is a piece to start looking at (the one returned for a smaller `s` on the same
 * segment); the result is the same as without it. `h` is `corners(seg)`, for callers that keep it.
 */
export function sampleAt(seg: Pick<Segment, 'pts' | 'cum' | 'length'>, s: number, out: Float64Array | number[], from = 1,
  h = corners(seg)): number {
  const { pts, cum } = seg;
  const t = Math.max(0, Math.min(seg.length, s));
  let i = from > 1 && from < cum.length && cum[from - 1] < t ? from : 1;
  while (i < cum.length - 1 && cum[i] < t) i++;
  const a = pts[i - 1];
  const b = pts[i];
  const l = cum[i] - cum[i - 1] || 1;
  const k = (t - cum[i - 1]) / l;
  const d0x = h[i * 4], d0z = h[i * 4 + 1], d1x = h[i * 4 + 2], d1z = h[i * 4 + 3];
  const hx = d0x + (d1x - d0x) * k;
  const hz = d0z + (d1z - d0z) * k;
  const hl = Math.hypot(hx, hz) || 1;
  out[0] = a[0] + (b[0] - a[0]) * k;
  out[1] = a[1] + (b[1] - a[1]) * k;
  out[2] = hx / hl;
  out[3] = hz / hl;
  return i;
}

/** The heading at each end of a segment. */
const startDir = (s: Segment) => unit(sub(s.pts[1], s.pts[0]));
const endDir = (s: Segment) => unit(sub(s.pts[s.pts.length - 1], s.pts[s.pts.length - 2]));

/** A cubic curve from p (heading dp) to q (heading dq), in `n` pieces. */
function curve(p: Point, dp: Point, q: Point, dq: Point, n: number): Point[] {
  // Where the two headings meet gives a curve close to a circle; straight on, a third of the way.
  const den = cross(dp, dq);
  let k1 = dist(p, q) / 3;
  let k2 = k1;
  if (Math.abs(den) > 0.05) {
    const t = cross(sub(q, p), dq) / den;
    const w = cross(sub(q, p), dp) / den;
    if (t > 0 && w > 0 && t < dist(p, q) * 3 && w < dist(p, q) * 3) {
      k1 = t * 0.55;
      k2 = w * 0.55;
    }
  }
  const c1 = add(p, dp, k1);
  const c2 = add(q, dq, -k2);
  const out: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    out.push([
      u * u * u * p[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * q[0],
      u * u * u * p[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * q[1],
    ]);
  }
  return out;
}

const polylinesCross = (a: Point[], b: Point[], clearance = 0) => {
  const near = (p: Point, from: Point, to: Point) => {
    const along = sub(to, from);
    const fraction = Math.max(0, Math.min(1, dot(sub(p, from), along) / (dot(along, along) || 1)));
    return dist(p, add(from, along, fraction)) < clearance;
  };
  for (let i = 1; i < a.length; i++) for (let j = 1; j < b.length; j++) if (segmentsCross(a[i - 1], a[i], b[j - 1], b[j])) return true;
  if (clearance) {
    for (let i = 1; i < a.length; i++) if (b.some(p => near(p, a[i - 1], a[i]))) return true;
    for (let j = 1; j < b.length; j++) if (a.some(p => near(p, b[j - 1], b[j]))) return true;
  }
  return false;
};

/** Where a segment runs inside a crossing's rectangle: [s0, s1], or null. */
function overlap(seg: Segment, c: Crossing): [number, number] | null {
  const across = rightOf(c.along);
  let s0 = Infinity;
  let s1 = -Infinity;
  for (let s = 0; s <= seg.length; s += 0.25) {
    const { p } = pointAt(seg, s);
    const r = sub(p, c.centre);
    if (Math.abs(dot(r, c.along)) <= c.halfAlong && Math.abs(dot(r, across)) <= c.halfAcross) {
      s0 = Math.min(s0, s);
      s1 = Math.max(s1, s);
    }
  }
  return s0 <= s1 ? [s0, s1] : null;
}

/**
 * Only the lanes and bicycle tracks of a road graph, with the ids they have in `buildLanes`: a tenth
 * of the work, for whoever needs to know where the lanes run before the cars are there.
 */
export function buildLaneLines(graph: RoadGraph, s: CarSettings): LaneLines {
  const t = s.traffic;
  const at = new Map(graph.nodes.map((n) => [n.id, [n.x, n.z] as Point]));
  const next = neighbours(graph);
  const ends = streetEnds(graph);
  const segments: Segment[] = [];

  /** How far a street is kept back from a bend that is no junction: room for the curve. */
  const bendTrim = (id: string): number => {
    const o = at.get(id)!;
    const [x, y] = next.get(id)!;
    const d1 = unit(sub(at.get(x)!, o));
    const d2 = unit(sub(at.get(y)!, o));
    const angle = Math.acos(Math.max(-1, Math.min(1, dot(d1, d2))));
    // The turn is π − angle between the two streets.
    return t.laneOffset * Math.tan((Math.PI - angle) / 2) + t.bendTrim;
  };

  const lanes: number[] = [];
  graph.edges.forEach((e, i) => {
    const a = at.get(e.a)!;
    const b = at.get(e.b)!;
    const length = dist(a, b);
    const u = unit(sub(b, a));
    const r = rightOf(u);
    const end = ends[i];
    let trimA = next.get(e.a)!.length >= 3 ? end.from : bendTrim(e.a);
    let trimB = next.get(e.b)!.length >= 3 ? length - end.to : bendTrim(e.b);
    const room = length - 4;
    if (trimA + trimB > room) {
      const k = room / (trimA + trimB);
      trimA *= k;
      trimB *= k;
    }
    const make = (p: Point, q: Point, to: string, bicycleOnly = false): number => {
      const id = segments.length;
      segments.push({ ...blank, next: [], crossings: [], id, kind: 'lane', ...polyline([p, q]), limit: t.maxSpeed, street: i, to, bicycleOnly });
      if (!bicycleOnly) lanes.push(id);
      return id;
    };
    const ab = make(add(add(a, u, trimA), r, t.laneOffset), add(add(b, u, -trimB), r, t.laneOffset), e.b);
    const ba = make(add(add(b, u, -trimB), r, -t.laneOffset), add(add(a, u, trimA), r, -t.laneOffset), e.a);
    segments[ab].reverse = ba;
    segments[ba].reverse = ab;
    if (end.track !== undefined) {
      const start = add(a, u, Math.max(trimA, end.from));
      const finish = add(b, u, -Math.max(trimB, length - end.to));
      const forward = make(add(start, r, end.track), add(finish, r, end.track), e.b, true);
      const back = make(add(finish, r, -end.track), add(start, r, -end.track), e.a, true);
      segments[ab].bicycleLane = forward;
      segments[ba].bicycleLane = back;
      segments[forward].reverse = back;
      segments[back].reverse = forward;
    }
  });
  return { segments, lanes };
}

/** What a lane or link has before it is filled in. */
const blank = { next: [], crossings: [], street: -1, to: '', reverse: -1, node: '', from: -1, turn: 'straight' as Turn, junction: false };

/**
 * The lanes, links, crossings and junctions of a road graph. `jaywalks` are the mid-block crossings
 * walkers use (from their network), as the middle of each and its direction across the road.
 */
export function buildLanes(graph: RoadGraph, s: CarSettings, jaywalks: { centre: Point; across: Point; halfAcross?: number }[] = []): LaneGraph {
  const t = s.traffic;
  const at = new Map(graph.nodes.map((n) => [n.id, [n.x, n.z] as Point]));
  const next = neighbours(graph);
  const ends = streetEnds(graph);
  const { segments, lanes } = buildLaneLines(graph, s);

  // Links: from every lane into a node to every lane out of it, except straight back.
  const into = new Map<string, number[]>();
  const outOf = new Map<string, number[]>();
  for (const seg of segments) {
    const id = seg.id;
    const e = graph.edges[seg.street];
    const from = seg.to === e.b ? e.a : e.b;
    (into.get(seg.to) ?? into.set(seg.to, []).get(seg.to)!).push(id);
    (outOf.get(from) ?? outOf.set(from, []).get(from)!).push(id);
  }
  const junctions = new Map<string, Junction>();
  for (const [node, ins] of into) {
    const junction = next.get(node)!.length >= 3 || ins.some(id => segments[id].bicycleOnly);
    const links: number[] = [];
    for (const inId of ins) {
      const inSeg = segments[inId];
      for (const outId of outOf.get(node) ?? []) {
        const outSeg = segments[outId];
        if (outSeg.street === inSeg.street || (inSeg.bicycleOnly && outSeg.bicycleLane !== undefined)) continue;
        const bicycleOnly = inSeg.bicycleOnly || outSeg.bicycleOnly;
        const p = inSeg.pts[inSeg.pts.length - 1];
        const q = outSeg.pts[0];
        const dp = endDir(inSeg);
        const dq = startDir(outSeg);
        const angle = Math.atan2(cross(dp, dq), dot(dp, dq));
        const turn: Turn = Math.abs(angle) < (t.turnAngle * Math.PI) / 180 ? 'straight' : angle > 0 ? 'right' : 'left';
        const pts = curve(p, dp, q, dq, Math.abs(angle) < 0.1 && !bicycleOnly ? 2 : 10);
        const line = polyline(pts);
        // Fastest through the curve: sideways acceleration at most `turnGrip`.
        const radius = Math.abs(angle) < 0.05 ? Infinity : line.length / Math.abs(angle);
        const limit = Math.max(t.minTurnSpeed, Math.min(junction && turn === 'straight' ? t.junctionSpeed : t.maxSpeed, Math.sqrt(t.turnGrip * radius)));
        const id = segments.length;
        segments.push({ ...blank, next: [outId], crossings: [], id, kind: 'link', ...line, limit, node, from: inId, turn, junction,
          bicycleOnly, bicycleMerge: !!inSeg.bicycleOnly && !outSeg.bicycleOnly });
        inSeg.next.push(id);
        links.push(id);
      }
    }
    if (!junction) continue;
    const conflicts = new Set<string>();
    for (let i = 0; i < links.length; i++)
      for (let j = i + 1; j < links.length; j++) {
        const a = segments[links[i]];
        const b = segments[links[j]];
        const mixed = a.bicycleOnly || b.bicycleOnly;
        if (a.from === b.from && !mixed) continue;
        if (a.next[0] === b.next[0] || polylinesCross(a.pts, b.pts, mixed ? t.laneOffset : 0)) conflicts.add(`${Math.min(a.id, b.id)} ${Math.max(a.id, b.id)}`);
      }
    junctions.set(node, { node, at: at.get(node)!, links, conflicts, hasCycleTracks: links.some(id => segments[id].bicycleOnly) });
  }

  // Crossings: the zebras at junctions, and the mid-block ones walkers use.
  const crossings: Crossing[] = [];
  for (const street of ends)
    for (const z of street.zebras) {
      const u = unit(sub(street.b, street.a));
      crossings.push({ id: crossings.length, kind: 'zebra', centre: add(street.a, u, z.at + z.length / 2), along: u, halfAlong: z.length / 2, halfAcross: street.kerb });
    }
  for (const j of jaywalks) {
    if (crossings.some((c) => dist(c.centre, j.centre) < 2)) continue;
    crossings.push({ id: crossings.length, kind: 'jaywalk', centre: j.centre, along: [j.across[1], -j.across[0]], halfAlong: 0.75, halfAcross: j.halfAcross ?? KERB_OFFSET });
  }
  for (const seg of segments)
    for (const c of crossings) {
      const reach = seg.length + c.halfAlong + c.halfAcross;
      if (dist(seg.pts[0], c.centre) > reach) continue;
      const o = overlap(seg, c);
      if (o) seg.crossings.push({ crossing: c.id, s0: o[0], s1: o[1] });
    }
  return { segments, lanes, crossings, junctions };
}

/** The lane nearest to a point whose direction is within 60° of `heading`, and how far along it. */
export function nearestLane(g: LaneLines, x: number, z: number, heading: Point, bicycle = false): { lane: number; s: number } | null {
  let best: { lane: number; s: number } | null = null;
  let near = Infinity;
  for (const id of g.lanes) {
    const seg = g.segments[id];
    const a = seg.pts[0];
    const d = startDir(seg);
    if (dot(d, heading) < 0.5) continue;
    const s = Math.max(0, Math.min(seg.length, dot(sub([x, z], a), d)));
    const q = add(a, d, s);
    const off = dist(q, [x, z]);
    if (off < near) {
      near = off;
      best = { lane: id, s };
    }
  }
  const track = best && bicycle ? g.segments[best.lane].bicycleLane : undefined;
  if (track === undefined) return best;
  const seg = g.segments[track];
  return { lane: track, s: Math.max(0, Math.min(seg.length, dot(sub([x, z], seg.pts[0]), startDir(seg)))) };
}

export interface LanePosition {
  lane: number;
  s: number;
}

export interface LaneRoute {
  segments: number[];
  seconds: number;
}

/** Shortest travel time on directed lanes and their legal links. */
export function findLaneRoute(
  graph: LaneGraph,
  from: LanePosition,
  to: LanePosition,
  allows: (segment: Segment) => boolean = () => true,
): LaneRoute | null {
  const start = graph.segments[from.lane];
  const end = graph.segments[to.lane];
  if (!start || !end || start.bicycleOnly || end.bicycleOnly || !allows(start) || !allows(end) ||
      !(from.s >= 0 && from.s <= start.length && to.s >= 0 && to.s <= end.length)) return null;
  if (start.id === end.id && from.s <= to.s) return { segments: [start.id], seconds: (to.s - from.s) / start.limit };
  const costs = new Map<number, number>();
  const parents = new Map<number, number>();
  const pending = new Set<number>();
  const enqueue = (id: number, cost: number, parent?: number) => {
    if (graph.segments[id].bicycleOnly || cost >= (costs.get(id) ?? Infinity) || !allows(graph.segments[id])) return;
    costs.set(id, cost);
    if (parent !== undefined) parents.set(id, parent);
    pending.add(id);
  };
  for (const id of start.next) enqueue(id, (start.length - from.s) / start.limit);
  while (pending.size) {
    let id = -1;
    let cost = Infinity;
    for (const candidate of pending) {
      const time = costs.get(candidate)!;
      if (time < cost || (time === cost && candidate < id)) {
        id = candidate;
        cost = time;
      }
    }
    const segment = graph.segments[id];
    if (id === end.id) {
      const segments = [id];
      while (parents.has(id)) {
        id = parents.get(id)!;
        segments.push(id);
      }
      segments.push(start.id);
      return { segments: segments.reverse(), seconds: cost + to.s / end.limit };
    }
    pending.delete(id);
    for (const next of segment.next) enqueue(next, cost + segment.length / segment.limit, id);
  }
  return null;
}

/** Entry point from a roadside apron, on the nearer of the two traffic directions. */
export function laneAtFrontage(graph: LaneLines, gate: Point, outward: Point): LanePosition | null {
  const tangent = rightOf(outward);
  const a = nearestLane(graph, gate[0], gate[1], tangent);
  const b = nearestLane(graph, gate[0], gate[1], [-tangent[0], -tangent[1]]);
  if (!a || !b) return a ?? b;
  const ahead = pointAt(graph.segments[a.lane], a.s).p;
  const behind = pointAt(graph.segments[b.lane], b.s).p;
  return dist(gate, ahead) <= dist(gate, behind) ? a : b;
}

/** Drive straight out of the bay, then turn into the frontage lane. */
export function garageExitPath(graph: LaneLines, stall: Point, gate: Point, merge: LanePosition): Segment {
  const lane = graph.segments[merge.lane];
  const destination = pointAt(lane, merge.s);
  const pts = [stall, ...curve(gate, unit(sub(gate, stall)), destination.p, destination.d, 20)];
  return { ...lane, ...polyline(pts), next: [], crossings: [] };
}

/** Road positions nearest a point, in stable distance order, at most `within` metres from it. */
export function nearbyLanePositions(graph: LaneGraph, target: Point, margin: number, within = Infinity): LanePosition[] {
  return graph.lanes.flatMap((id) => {
    const lane = graph.segments[id];
    if (lane.length <= margin * 2) return [];
    const direction = startDir(lane);
    const s = Math.max(margin, Math.min(lane.length - margin, dot(sub(target, lane.pts[0]), direction)));
    const distance = dist(pointAt(lane, s).p, target);
    return distance > within ? [] : [{ lane: id, s, distance }];
  }).sort((a, b) => a.distance - b.distance || a.lane - b.lane).map(({ lane, s }) => ({ lane, s }));
}

/** Minimum turn radius of the sampled centreline, in metres. */
export function minimumTurnRadius(path: Pick<Segment, 'pts'>): number {
  let radius = Infinity;
  for (let i = 1; i < path.pts.length - 1; i++) {
    const a = path.pts[i - 1];
    const b = path.pts[i];
    const c = path.pts[i + 1];
    const area = Math.abs(cross(sub(b, a), sub(c, a)));
    if (area > Number.EPSILON) radius = Math.min(radius, dist(a, b) * dist(b, c) * dist(c, a) / (2 * area));
  }
  return radius;
}

/** Same apron in the opposite direction, for backing into the original stall. */
export function reverseGaragePath(path: Segment): Segment {
  return { ...path, ...polyline([...path.pts].reverse()) };
}
