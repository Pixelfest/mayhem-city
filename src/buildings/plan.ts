/**
 * What stands on every lot: a building (type, footprint, storeys, roof, colours, door) and what
 * fills the rest (garden, park, car park, paving, plants). No three.js, so tests can check every
 * lot of many towns. A lot's plan depends only on the seed, its own id and shape, and the
 * town's radius, so changing one street leaves the buildings elsewhere alone.
 */
import { BUILDING_TYPES, type BuildingSpec, type BuildingType, type CityData, type LotUse } from '../core/city';
import { mergeSettings } from '../core/settings';
import { area, centroid, clip, contains, dist, lerp, offsetPolygon, orientedBox, positive, type Point, type Shape } from '../core/geometry2d';
import { hash32, Rng } from '../core/rng';
import type { Clearance, PlantSpot } from '../foliage/placement';
import { scatter } from '../foliage/placement';
import type { Lot, Town } from '../world/roads/derive';
import { zoneAt, type Zone, type ZoneSettings } from '../world/zones';
import { BUILDING_SETTINGS, type BuildingSettings, type TypeSettings } from './settings';
import type { BalconyKind, FacadeKind, Ridge, StyleSettings } from './styles';

/** Lot coordinates: `s` along the front street from `o`, `t` into the lot (`v`). */
export interface Frame {
  o: Point;
  u: Point;
  v: Point;
}
export const toWorld = (f: Frame, s: number, t: number): Point => [f.o[0] + f.u[0] * s + f.v[0] * t, f.o[1] + f.u[1] * s + f.v[1] * t];
export function toLocal(f: Frame, p: Point): [number, number] {
  const d = [p[0] - f.o[0], p[1] - f.o[1]];
  return [d[0] * f.u[0] + d[1] * f.u[1], d[0] * f.v[0] + d[1] * f.v[1]];
}

export type ShapeKind = 'rect' | 'L' | 'U' | 'court' | 'lot';
export type Roof = 'flat' | 'gable' | 'hip' | 'halfhip';
/** A facade side faces a street, stands against the neighbour (no windows), or is plain. */
export type Side = 'street' | 'party' | 'plain';

export interface Rect {
  s0: number;
  s1: number;
  t0: number;
  t1: number;
}

export interface Footprint {
  /** Positive polygon (see geometry2d). */
  outline: Point[];
  /** Per outline edge (point i to i + 1). */
  sides: Side[];
  /** An open courtyard inside, positive, or null. */
  hole: Point[] | null;
  /** Convex pieces that together cover the building, for colliders. */
  parts: Point[][];
}

/** A style's ranges and chances, drawn for one building: what its facades and roof are made of. */
export interface Look {
  facade: FacadeKind;
  bay: number;
  group: number;
  windowWidth: number;
  windowHeight: number;
  sill: number;
  stagger: boolean;
  plainWindows: number;
  surround: number;
  span: number;
  pillarBay: number;
  pillar: number;
  pillarDepth: number;
  band: number;
  bandDepth: number;
  floorBands: boolean;
  /** Marl bands every this many metres, 0 for none. */
  stripes: number;
  quoins: number;
  cornice: number;
  timber: boolean;
  shutters: boolean;
  bayWindow: boolean;
  balcony: BalconyKind | null;
  gallery: boolean;
  stairBay: boolean;
  centreDoor: boolean;
  ridge: Ridge;
  overhang: number;
  hipShare: number;
  chimney: boolean;
  dormers: number;
}

export interface BuildingPlan {
  id: string;
  lot: string;
  type: BuildingType;
  /** Its style (`settings.styles`), and what was drawn from it for this building. */
  style: string;
  look: Look;
  zone: Zone;
  shape: ShapeKind;
  storeys: number;
  groundFloorHeight: number;
  floorHeight: number;
  /** Top of the walls above the lot (m); a flat roof's parapet and a pitched roof go above it. */
  height: number;
  roof: Roof;
  roofPitch: number;
  footprint: Footprint;
  frame: Frame;
  /** The rectangle in lot coordinates for a plain block (pitched roofs need it), else null. */
  rect: Rect | null;
  /** The front door: where, facing which way (degrees), on which outline edge. */
  door: { x: number; z: number; facing: number; side: number };
  colors: { wall: number; trim: number; roof: number; frame: number; accent: number };
  shops: boolean;
  /** For everything drawn from chance later (windows, roof boxes, awnings). */
  seed: number;
}

export type Rest = 'garden' | 'park' | 'parking' | 'paving';

export interface Area {
  points: Point[];
  color: number;
  /** Lies this far above the lot ground (m), so later layers cover earlier ones. */
  lift: number;
}

export interface LotPlan {
  lot: string;
  zone: Zone;
  use: LotUse;
  rest: Rest | null;
  building: BuildingPlan | null;
  areas: Area[];
  /** Painted lines (parking bays) as quads. */
  marks: Point[][];
  plants: PlantSpot[];
  /** Where no street tree may stand: driveways. */
  clear: Clearance[];
  /** Where a car can park: the middle of each bay and driveway, and which way a car there faces (degrees). */
  parking: ParkingSpot[];
}

export interface ParkingSpot {
  x: number;
  z: number;
  facing: number;
  kind: 'bay' | 'driveway';
}

/** Compass facing (degrees, 0 north) of the direction from a to b. */
const facingOf = (a: Point, b: Point): number => ((Math.atan2(b[0] - a[0], -(b[1] - a[1])) * 180) / Math.PI + 360) % 360;

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/** How far in front of a front door you stand when you go to a building's entrance. */
export const ENTRANCE_DISTANCE = 0.8;

/** Where you stand at an entrance: just outside the door, your back to it, facing the street. */
export function entrance({ x, z, facing }: { x: number; z: number; facing: number }): { x: number; z: number; facing: number } {
  const a = (facing * Math.PI) / 180;
  return { x: x + Math.sin(a) * ENTRANCE_DISTANCE, z: z - Math.cos(a) * ENTRANCE_DISTANCE, facing };
}

function pickWeighted<K extends string>(weights: Record<K, number>, rng: Rng): K | null {
  const entries = (Object.entries(weights) as [K, number][]).filter(([, w]) => w > 0);
  const total = entries.reduce((s, [, w]) => s + w, 0);
  if (total <= 0) return null;
  let x = rng.next() * total;
  for (const [k, w] of entries) if ((x -= w) < 0) return k;
  return entries[entries.length - 1][0];
}

/** The lot's frame: along its door's street side, pointing into the lot. */
export function frameOf(lot: Lot): Frame {
  let best = 0;
  let bestD = Infinity;
  lot.points.forEach((a, i) => {
    if (!lot.street[i]) return;
    const m = lerp(a, lot.points[(i + 1) % lot.points.length], 0.5);
    const d = dist(m, [lot.door.x, lot.door.z]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  const a = lot.points[best];
  const b = lot.points[(best + 1) % lot.points.length];
  const l = dist(a, b) || 1;
  const u: Point = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  return { o: a, u, v: [-u[1], u[0]] };
}

/** Where the line `t` crosses a polygon given in lot coordinates: [lowest s, highest s], or null. */
function across(p: readonly Point[], t: number): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    if ((a[1] - t) * (b[1] - t) > 0 || a[1] === b[1]) continue;
    const s = a[0] + ((b[0] - a[0]) * (t - a[1])) / (b[1] - a[1]);
    lo = Math.min(lo, s);
    hi = Math.max(hi, s);
  }
  return lo <= hi ? [lo, hi] : null;
}

const rectPoints = (r: Rect): Point[] => [[r.s0, r.t0], [r.s1, r.t0], [r.s1, r.t1], [r.s0, r.t1]];

/** All corners and side midpoints inside (lots are nearly convex, so this is enough). */
function inside(world: readonly Point[], f: Frame, pts: Point[]): boolean {
  const ring = pts.flatMap((q, i) => [q, lerp(q, pts[(i + 1) % pts.length], 0.5)]);
  return ring.every(([s, t]) => contains(world, toWorld(f, s, t)));
}

/**
 * The largest rectangle at the front of the allowed area, at most `width` × `depth`, centred on
 * `centre` where it can be. Null when it cannot be `minWidth` wide and `minDepth` deep.
 */
export function fitRect(allowed: Point[], f: Frame, local: Point[], centre: number, width: number, depth: number, minWidth: number, minDepth: number): Rect | null {
  const ts = local.map((q) => q[1]);
  const t0 = Math.min(...ts) + 0.02;
  let d = Math.min(depth, Math.max(...ts) - t0 - 0.02);
  for (let k = 0; k < 8 && d >= minDepth; k++, d *= 0.9) {
    const a = across(local, t0 + 0.01);
    const b = across(local, t0 + d);
    if (!a || !b) continue;
    const lo = Math.max(a[0], b[0]) + 0.02;
    const hi = Math.min(a[1], b[1]) - 0.02;
    const w = Math.min(width, hi - lo);
    if (w < minWidth) continue;
    const s0 = clamp(centre - w / 2, lo, hi - w);
    const r = { s0, s1: s0 + w, t0, t1: t0 + d };
    if (inside(allowed, f, rectPoints(r))) return r;
  }
  return null;
}

/**
 * Moves every side of a convex positive polygon in by `d`, cutting sharp corners off rather than
 * letting them poke out (offsetPolygon's mitres can, at very sharp corners).
 */
export function inset(p: readonly Point[], d: number): Point[] {
  let shape: Shape = { p: p.slice(), street: p.map(() => false) };
  p.forEach((a, i) => {
    const b = p[(i + 1) % p.length];
    const l = dist(a, b);
    if (l < 1e-6) return;
    const n: Point = [(b[1] - a[1]) / l, -(b[0] - a[0]) / l]; // outward
    shape = clip(shape, n, n[0] * a[0] + n[1] * a[1] - d);
  });
  return shape.p;
}

/** The area a building may use: the lot minus its side, front and back distances. */
function allowedArea(lot: Lot, f: Frame, front: number, side: number, back: number): Point[] | null {
  let p = side > 0 ? inset(lot.points, side) : lot.points.slice();
  if (p.length < 3) return null;
  if (area(p) < 20) return null;
  const tMax = Math.max(...lot.points.map((q) => toLocal(f, q)[1]));
  let shape: Shape = { p, street: p.map(() => false) };
  const t = (k: number) => k + f.v[0] * f.o[0] + f.v[1] * f.o[1];
  // Keep t >= front and t <= tMax - back.
  if (front > side) shape = clip(shape, [-f.v[0], -f.v[1]], -t(front));
  if (back > side) shape = clip(shape, f.v, t(tMax - back));
  p = shape.p;
  return p.length > 2 && area(p) > 20 ? p : null;
}

/** Distance from a point to segment ab. */
function toSegment(p: Point, a: Point, b: Point): number {
  const l2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 || 1;
  const k = clamp(((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l2, 0, 1);
  return dist(p, lerp(a, b, k));
}

/** Which way each outline side faces: a street (within `reach`), a neighbour right against it, or neither. */
function sidesOf(outline: Point[], lot: Lot, reach: number, partyGap: number): Side[] {
  return outline.map((a, i) => {
    const b = outline[(i + 1) % outline.length];
    const m = lerp(a, b, 0.5);
    const l = dist(a, b) || 1;
    let side: Side = 'plain';
    lot.points.forEach((c, j) => {
      const d = lot.points[(j + 1) % lot.points.length];
      const ld = dist(c, d) || 1;
      const parallel = Math.abs(((b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0])) / (l * ld)) < 0.2;
      if (!parallel) return;
      const gap = toSegment(m, c, d);
      if (lot.street[j] && gap < reach) side = 'street';
      else if (!lot.street[j] && gap < partyGap && side !== 'street') side = 'party';
    });
    return side;
  });
}

function door(outline: Point[], sides: Side[], lot: Lot, margin: number, centre: boolean): BuildingPlan['door'] {
  const want: Point = [lot.door.x, lot.door.z];
  let best = -1;
  let score = Infinity;
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length];
    if (dist(a, b) < 2 * margin) return;
    const s = toSegment(want, a, b) - (sides[i] === 'street' ? 1000 : 0);
    if (s < score) {
      score = s;
      best = i;
    }
  });
  const a = outline[best];
  const b = outline[(best + 1) % outline.length];
  const l = dist(a, b);
  const k = centre ? 0.5 : clamp(((want[0] - a[0]) * (b[0] - a[0]) + (want[1] - a[1]) * (b[1] - a[1])) / (l * l), margin / l, 1 - margin / l);
  const [x, z] = lerp(a, b, k);
  // Outward normal of a positive polygon's edge, as a compass facing.
  const nx = (b[1] - a[1]) / l;
  const nz = -(b[0] - a[0]) / l;
  return { x, z, facing: ((Math.atan2(nx, -nz) * 180) / Math.PI + 360) % 360, side: best };
}

/** A rectilinear outline (lot coordinates) for a shape on rectangle `r` with wings `w` wide reaching back to `back`. */
function rectilinear(kind: 'rect' | 'L' | 'U', r: Rect, bar: number, w: number, back: number, right: boolean): { outline: Point[]; parts: Point[][] } {
  const { s0, s1, t0, t1 } = r;
  const barT = kind === 'rect' ? t1 : t0 + bar;
  const front: Rect = { s0, s1, t0, t1: barT };
  if (kind === 'rect') return { outline: rectPoints(r), parts: [rectPoints(r)] };
  const wingR: Rect = { s0: s1 - w, s1, t0: barT, t1: back };
  const wingL: Rect = { s0, s1: s0 + w, t0: barT, t1: back };
  if (kind === 'L' && right) return { outline: [[s0, t0], [s1, t0], [s1, back], [s1 - w, back], [s1 - w, barT], [s0, barT]], parts: [rectPoints(front), rectPoints(wingR)] };
  if (kind === 'L') return { outline: [[s0, t0], [s1, t0], [s1, barT], [s0 + w, barT], [s0 + w, back], [s0, back]], parts: [rectPoints(front), rectPoints(wingL)] };
  return {
    outline: [[s0, t0], [s1, t0], [s1, back], [s1 - w, back], [s1 - w, barT], [s0 + w, barT], [s0 + w, back], [s0, back]],
    parts: [rectPoints(front), rectPoints(wingL), rectPoints(wingR)],
  };
}

interface Fitted {
  shape: ShapeKind;
  outline: Point[];
  hole: Point[] | null;
  parts: Point[][];
  rect: Rect | null;
}

/** A footprint of the wanted shape, or a simpler one when that does not fit. */
function footprint(lot: Lot, f: Frame, allowed: Point[], t: TypeSettings & StyleSettings, zone: Zone, rng: Rng, S: BuildingSettings['shapes']): Fitted | null {
  const local = allowed.map((q) => toLocal(f, q) as Point);
  const target = lot.area * rng.range(...t.coverage[zone]);
  const centre = toLocal(f, [lot.door.x, lot.door.z])[0];
  const d = rng.range(...t.depth);
  const world = (pts: Point[]) => pts.map(([s, tt]) => toWorld(f, s, tt));

  if (rng.chance(t.followLot)) {
    // The lot's own outline (minus the distances kept), with a courtyard when that would be too much.
    const outline = positive(allowed);
    const box = orientedBox(outline);
    if (box && box.short >= t.minWidth) {
      if (area(outline) <= target * S.lotCourtAbove) return { shape: 'lot', outline, hole: null, parts: [outline], rect: null };
      if (box.short > 2 * d + S.courtMargin) {
        const hole = offsetPolygon(outline, d);
        if (hole.length === outline.length && area(hole) > 60 && hole.every((q) => contains(inset(outline, d - 0.05), q)))
          return { shape: 'lot', outline, hole, parts: outline.map((a, i) => [a, outline[(i + 1) % outline.length], hole[(i + 1) % hole.length], hole[i]]), rect: null };
      }
    }
  }

  const kind = pickWeighted(t.shapes, rng) ?? 'rect';
  const tMax = Math.max(...local.map((q) => q[1]));
  if (kind === 'court') {
    const r = fitRect(allowed, f, local, centre, t.maxWidth, Math.max(d * 2 + S.courtMargin, rng.range(...S.court)), 2 * d + S.courtMargin, 2 * d + S.courtMargin);
    if (r) {
      const hole: Rect = { s0: r.s0 + d, s1: r.s1 - d, t0: r.t0 + d, t1: r.t1 - d };
      const parts: Rect[] = [
        { ...r, t1: r.t0 + d },
        { ...r, t0: r.t1 - d },
        { s0: r.s0, s1: r.s0 + d, t0: r.t0 + d, t1: r.t1 - d },
        { s0: r.s1 - d, s1: r.s1, t0: r.t0 + d, t1: r.t1 - d },
      ];
      return { shape: 'court', outline: world(rectPoints(r)), hole: world(rectPoints(hole)), parts: parts.map((p) => world(rectPoints(p))), rect: null };
    }
  }
  let r = fitRect(allowed, f, local, centre, t.maxWidth, d, t.minWidth, Math.min(t.depth[0], d));
  if (!r) return null;
  if (kind === 'L' || kind === 'U') {
    const w = clamp((r.s1 - r.s0) * rng.range(...S.wing), Math.min(t.depth[0], 8), (r.s1 - r.s0) / (kind === 'U' ? 2.5 : 1.6));
    const back = Math.min(tMax - 0.05, r.t1 + rng.range(...S.wingBack));
    const fit = rectilinear(kind, r, r.t1 - r.t0, w, back, rng.chance(0.5));
    if (back > r.t1 + 4 && inside(allowed, f, fit.outline)) return { shape: kind, outline: world(fit.outline), hole: null, parts: fit.parts.map(world), rect: null };
  }
  // A plain block, no bigger than the coverage allows: first less deep, then narrower.
  const w0 = r.s1 - r.s0;
  let dd = r.t1 - r.t0;
  if (w0 * dd > target) dd = Math.max(Math.min(t.depth[0], dd), target / w0);
  const w = w0 * dd > target ? Math.max(t.minWidth, target / dd) : w0;
  const s0 = clamp(centre - w / 2, r.s0, r.s1 - w);
  r = { s0, s1: s0 + w, t0: r.t0, t1: r.t0 + dd };
  const pts = rectPoints(r);
  return { shape: 'rect', outline: world(pts), hole: null, parts: [world(pts)], rect: r };
}

function storeysFor(t: StyleSettings, closeness: number, rng: Rng, s: BuildingSettings): number {
  const k = clamp(closeness * s.storeyBias + rng.range(-s.storeyJitter, s.storeyJitter), 0, 1);
  return Math.round(t.storeys[0] + (t.storeys[1] - t.storeys[0]) * k);
}

const range = (rng: Rng, [a, b]: [number, number]) => (a === b ? a : rng.range(a, b));

/** One building's version of a style. */
export function lookOf(st: StyleSettings, storeys: number, rng: Rng): Look {
  return {
    facade: st.facade,
    bay: range(rng, st.bay),
    group: rng.int(...st.group),
    windowWidth: range(rng, st.windowWidth),
    windowHeight: range(rng, st.windowHeight),
    sill: st.sill,
    stagger: rng.chance(st.stagger),
    plainWindows: st.plainWindows,
    surround: st.surround,
    span: st.facade === 'curtain' ? rng.int(...st.span) : range(rng, st.span),
    pillarBay: range(rng, st.pillarBay),
    pillar: st.pillar,
    pillarDepth: st.pillarDepth,
    band: range(rng, st.band),
    bandDepth: st.bandDepth,
    floorBands: storeys > 2 && rng.chance(st.floorBands),
    stripes: range(rng, st.stripes),
    quoins: st.quoins,
    cornice: st.cornice,
    timber: rng.chance(st.timber),
    shutters: rng.chance(st.shutters),
    bayWindow: rng.chance(st.bayWindow),
    balcony: storeys > 1 && rng.chance(st.balconies) ? st.balcony : null,
    gallery: storeys > 2 && rng.chance(st.gallery),
    stairBay: storeys > 2 && rng.chance(st.stairBay),
    centreDoor: st.centreDoor,
    ridge: st.ridge,
    overhang: range(rng, st.overhang),
    hipShare: range(rng, st.hipShare),
    chimney: rng.chance(st.chimney),
    dormers: rng.int(...st.dormers),
  };
}

/** A building of `type` in `style` on the lot, or null when it does not fit. */
function planBuilding(lot: Lot, type: BuildingType, style: string, zone: Zone, closeness: number, s: BuildingSettings, rng: Rng, storeys?: number): BuildingPlan | null {
  const st = s.styles[style];
  const t = { ...s.types[type], ...st };
  const f = frameOf(lot);
  const front = rng.range(...t.front[zone]);
  const allowed = allowedArea(lot, f, front, t.side[zone], t.back);
  if (!allowed) return null;
  const fit = footprint(lot, f, allowed, t, zone, rng, s.shapes);
  if (!fit) return null;
  const outline = positive(fit.outline);
  const sides = sidesOf(outline, lot, front + t.side[zone] + s.streetReach, s.partyGap);
  const n = storeys ?? storeysFor(st, closeness, rng, s);
  const shops = zone === 'core' && rng.chance(t.shops);
  const ground = shops ? Math.max(st.groundFloorHeight, s.shop.floorHeight) : st.groundFloorHeight;
  const pitched = fit.shape === 'rect' ? pickWeighted(st.roofs, rng) ?? 'flat' : 'flat';
  const look = lookOf(st, n, rng.fork('look'));
  return {
    id: `building-${lot.id}`,
    lot: lot.id,
    type,
    style,
    look,
    zone,
    shape: fit.shape,
    storeys: n,
    groundFloorHeight: ground,
    floorHeight: st.floorHeight,
    height: ground + (n - 1) * st.floorHeight,
    roof: pitched,
    roofPitch: rng.range(...st.roofPitch),
    footprint: { outline, sides, hole: fit.hole ? positive(fit.hole) : null, parts: fit.parts.map(positive) },
    frame: f,
    rect: fit.rect,
    door: door(outline, sides, lot, s.door.margin, look.centreDoor),
    colors: { wall: rng.pick(st.walls), trim: rng.pick(st.trims), roof: rng.pick(st.roofColors), frame: rng.pick(st.frames), accent: rng.pick(st.accents) },
    shops,
    seed: rng.int(0, 2 ** 31),
  };
}

/** The styles to try for a type: one drawn by weight first, then the others in order (a style may not fit the lot). */
function stylesFor(type: BuildingType, s: BuildingSettings, rng: Rng): string[] {
  const first = pickWeighted(s.types[type].styles, rng);
  const rest = Object.entries(s.types[type].styles).filter(([k, w]) => w > 0 && k !== first).map(([k]) => k);
  return first ? [first, ...rest] : rest;
}

/** A painted line from a to b, `w` wide, as a quad. */
function line(a: Point, b: Point, w: number): Point[] {
  const l = dist(a, b) || 1;
  const n: Point = [(-(b[1] - a[1]) / l) * (w / 2), ((b[0] - a[0]) / l) * (w / 2)];
  return [[a[0] + n[0], a[1] + n[1]], [b[0] + n[0], b[1] + n[1]], [b[0] - n[0], b[1] - n[1]], [a[0] - n[0], a[1] - n[1]]];
}

/** Rows of parking bays inside `region` (world), lines across the rows. */
function parkingBays(region: Point[], f: Frame, s: BuildingSettings, spots: ParkingSpot[]): Point[][] {
  const { bayWidth, bayDepth, aisle } = s.parking;
  const local = region.map((q) => toLocal(f, q) as Point);
  const ts = local.map((q) => q[1]);
  const marks: Point[][] = [];
  // Rows in pairs, back to back, with an aisle between pairs.
  for (let t = Math.min(...ts) + 0.5, row = 0; t + bayDepth < Math.max(...ts) - 0.3; t += bayDepth + (row % 2 ? aisle : 0), row++) {
    const a = across(local, t);
    const b = across(local, t + bayDepth);
    if (!a || !b) continue;
    const lo = Math.max(a[0], b[0]) + 0.3;
    const hi = Math.min(a[1], b[1]) - 0.3;
    if (hi - lo < bayWidth * 2) continue;
    for (let x = lo; x <= hi + 0.01; x += bayWidth) {
      marks.push(line(toWorld(f, x, t), toWorld(f, x, t + bayDepth), 0.12));
      if (x + bayWidth > hi + 0.01) continue;
      // Nose in: towards the row behind (the rows stand back to back), away from the aisle.
      const [cx, cz] = toWorld(f, x + bayWidth / 2, t + bayDepth / 2);
      const ahead = toWorld(f, x + bayWidth / 2, t + bayDepth / 2 + (row % 2 ? -1 : 1));
      spots.push({ x: cx, z: cz, facing: facingOf([cx, cz], ahead), kind: 'bay' });
    }
  }
  return marks;
}

const plantSeed = (lot: string, kind: string, i: number, seed: number) => hash32(`${seed}:${lot}:${kind}:${i}`);

/** Everything on one lot. */
export function planLot(lot: Lot, town: Town, s: BuildingSettings, zones: ZoneSettings, seed: number, spec?: BuildingSpec): LotPlan {
  const rng = new Rng(hash32(`${seed}:${lot.id}`));
  const c = centroid(lot.points);
  const zone = zoneAt(c[0], c[1], town.radius, zones, rng);
  const closeness = 1 - clamp(Math.hypot(c[0], c[1]) / (town.radius || 1), 0, 1);
  let use: LotUse = spec?.use ?? pickWeighted(s.mix[zone], rng) ?? 'empty';
  let building: BuildingPlan | null = null;
  if ((BUILDING_TYPES as readonly string[]).includes(use)) {
    // Too small a lot for the type: try smaller ones (but never past what the city file asked for).
    // A fixed version (`seed`) draws everything about the building from its own seed.
    const brng = spec?.seed !== undefined ? new Rng(hash32(`version:${spec.seed}`)) : rng;
    for (let type: string | null = use; type && !building; type = spec ? null : s.smaller[type]) {
      if (type !== use && !(s.mix[zone][type as BuildingType] > 0)) continue;
      const styles = spec?.style ? [spec.style] : stylesFor(type as BuildingType, s, brng);
      for (const style of styles) {
        building = planBuilding(lot, type as BuildingType, style, zone, closeness, s, brng, spec?.storeys);
        if (building) break;
      }
      if (building) use = type as LotUse;
    }
    if (!building) use = 'park';
  }
  const plan: LotPlan = { lot: lot.id, zone, use, rest: null, building, areas: [], marks: [], plants: [], clear: [], parking: [] };
  const ground = inset(lot.points, s.lotInset);
  const f = frameOf(lot);
  const C = s.colors;
  let n = 0;
  const plant = (species: 'tree' | 'bush', [x, z]: Point) => plan.plants.push({ species, x, z, seed: plantSeed(lot.id, species, n++, seed) });
  const green = (region: Point[], taken: Point[] = []) => {
    const a = Math.abs(area(region)) / 100;
    const trees = scatter(region, Math.round(a * s.greenery.treesPer100 * rng.range(...s.greenery.spread)), s.greenery.treeGap, rng, taken);
    trees.forEach((q) => plant('tree', q));
    scatter(region, Math.round(a * s.greenery.bushesPer100 * rng.range(...s.greenery.spread)), s.greenery.bushGap, rng, [...taken, ...trees]).forEach((q) => plant('bush', q));
  };

  if (use === 'empty') return plan;
  if (use === 'park') {
    plan.areas.push({ points: ground, color: C.grass, lift: 0.01 });
    const inner = inset(lot.points, s.parkInset);
    const from = toWorld(f, toLocal(f, [lot.door.x, lot.door.z])[0], 0.2);
    const far = lot.points.reduce((best, q) => (dist(q, from) > dist(best, from) ? q : best), lot.points[0]);
    const path = line(from, lerp(from, far, 0.85), s.paths.parkWidth);
    plan.areas.push({ points: path, color: C.path, lift: 0.02 });
    if (area(inner) > 20) green(inner, [lerp(from, far, 0.3), lerp(from, far, 0.6)]);
    return plan;
  }
  if (use === 'parking') {
    plan.areas.push({ points: ground, color: C.asphalt, lift: 0.01 });
    const inner = inset(lot.points, s.parkingInset);
    if (area(inner) > 20) plan.marks.push(...parkingBays(inner, f, s, plan.parking));
    // A tree in each corner where there is room.
    lot.points.forEach((q, i) => {
      if (i % 2 === 0) plant('tree', lerp(q, centroid(lot.points), 0.12));
    });
    return plan;
  }

  // A building: the rest of the lot.
  const b = building!;
  const t = s.types[b.type];
  const rest = (plan.rest = b.zone === 'core' && t.coverage.core[0] >= 0.8 ? 'paving' : (pickWeighted(t.rest, rng) ?? 'paving'));
  plan.areas.push({ points: ground, color: rest === 'parking' || rest === 'paving' ? C.paving : C.grass, lift: 0.01 });
  // Behind the building: the region past its back, if there is enough of it.
  const backT = Math.max(...b.footprint.outline.map((q) => toLocal(f, q)[1]));
  const behind = clip({ p: ground, street: ground.map(() => false) }, [-f.v[0], -f.v[1]], -(backT + 1 + f.v[0] * f.o[0] + f.v[1] * f.o[1])).p;
  const room = behind.length > 2 && Math.abs(area(behind)) >= s.minRest;
  if (rest === 'parking' && room) {
    plan.areas.push({ points: behind, color: C.asphalt, lift: 0.02 });
    plan.marks.push(...parkingBays(behind, f, s, plan.parking));
  } else if ((rest === 'park' || rest === 'garden') && room) green(inset(behind, 0.8));
  else if (rest === 'paving' && room) green(inset(behind, 1));

  // Front: a path to the door, a hedge along the street, and for houses maybe a driveway.
  const doorLocal = toLocal(f, [b.door.x, b.door.z]);
  if (doorLocal[1] > 1.5) plan.areas.push({ points: line(toWorld(f, doorLocal[0], 0.2), [b.door.x, b.door.z], s.paths.width), color: C.path, lift: 0.02 });
  if (rest === 'garden' && b.rect) {
    const front = across(ground.map((q) => toLocal(f, q) as Point), 0.6);
    const by = across(ground.map((q) => toLocal(f, q) as Point), b.rect.t0 + 0.5);
    let drive: [number, number] | null = null;
    if (by && rng.chance(s.driveway.chance)) {
      const w = s.driveway.width;
      if (by[1] - b.rect.s1 >= w + 0.6) drive = [b.rect.s1 + 0.3, b.rect.s1 + 0.3 + w];
      else if (b.rect.s0 - by[0] >= w + 0.6) drive = [b.rect.s0 - 0.3 - w, b.rect.s0 - 0.3];
      // The lot may be narrower at the street than beside the house.
      if (drive && (!front || drive[0] < front[0] + 0.3 || drive[1] > front[1] - 0.3)) drive = null;
    }
    if (drive) {
      const end = b.rect.t0 + (b.rect.t1 - b.rect.t0) * 0.8;
      const pts: Point[] = [toWorld(f, drive[0], 0.2), toWorld(f, drive[1], 0.2), toWorld(f, drive[1], end), toWorld(f, drive[0], end)];
      plan.areas.push({ points: pts, color: C.paving, lift: 0.02 });
      const mid = toWorld(f, (drive[0] + drive[1]) / 2, 0);
      plan.clear.push({ x: mid[0], z: mid[1], r: s.driveway.width });
      // Room for a car, reversed in so it faces the street.
      if (end >= s.driveway.carLength + 0.6) {
        const at = toWorld(f, (drive[0] + drive[1]) / 2, 0.4 + s.driveway.carLength / 2);
        plan.parking.push({ x: at[0], z: at[1], facing: facingOf(at, toWorld(f, (drive[0] + drive[1]) / 2, 0)), kind: 'driveway' });
      }
    }
    if (front && b.rect.t0 > 2.5)
      for (let x = front[0] + 0.8; x < front[1] - 0.8; x += s.greenery.hedgeEvery) {
        if (Math.abs(x - doorLocal[0]) < 1.4) continue;
        if (drive && x > drive[0] - 0.6 && x < drive[1] + 0.6) continue;
        plant('bush', toWorld(f, x, s.greenery.hedgeFromStreet));
      }
  }
  return plan;
}

/** Plans for every lot of a town. `specs` fix what stands on some lots (city file `buildings`). */
export function planTown(town: Town, s: BuildingSettings, zones: ZoneSettings, seed: number, specs: BuildingSpec[] = []): LotPlan[] {
  const byLot = new Map<string, BuildingSpec>();
  for (const spec of specs) {
    const lot = spec.lot !== undefined ? town.lots.find((l) => l.id === spec.lot) : town.lots.find((l) => contains(l.points, [spec.at!.x, spec.at!.z]));
    if (!lot) throw new Error(`Invalid city file:\n- buildings: no lot ${spec.lot !== undefined ? `"${spec.lot}"` : `at ${spec.at!.x}, ${spec.at!.z}`}`);
    if (spec.style !== undefined && !Object.hasOwn(s.styles, spec.style))
      throw new Error(`Invalid city file:\n- buildings: unknown style "${spec.style}" (known: ${Object.keys(s.styles).join(', ')})`);
    byLot.set(lot.id, spec);
  }
  return town.lots.map((lot) => {
    const spec = byLot.get(lot.id);
    return planLot(spec?.facing !== undefined ? facingStreet(lot, spec.facing) : lot, town, s, zones, seed, spec);
  });
}

/** The lot with its door moved to the middle of the street side that faces most nearly `facing` (degrees). */
export function facingStreet(lot: Lot, facing: number): Lot {
  let best: Lot['door'] | null = null;
  let turn = Infinity;
  for (let i = 0; i < lot.points.length; i++) {
    if (!lot.street[i]) continue;
    const a = lot.points[i];
    const b = lot.points[(i + 1) % lot.points.length];
    const l = dist(a, b) || 1;
    // Outward normal of a positive polygon's edge, as a compass facing.
    const f = ((Math.atan2((b[1] - a[1]) / l, (b[0] - a[0]) / l) * 180) / Math.PI + 360) % 360;
    const d = Math.abs(((f - facing + 540) % 360) - 180);
    if (d < turn) {
      turn = d;
      best = { x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2, facing: f };
    }
  }
  return best ? { ...lot, door: best } : lot;
}

/**
 * The city with every building of the types `style` belongs to (those whose `styles` list it, even at 0) built
 * in that style: in a town, and on lots the city file fixes (URL `&style=`). Each still draws its
 * own version.
 */
export function withStyle(city: CityData, style: string): CityData {
  const s = mergeSettings(BUILDING_SETTINGS, city.settings?.buildings, 'settings.buildings');
  if (!Object.hasOwn(s.styles, style)) throw new Error(`Unknown building style "${style}" (known: ${Object.keys(s.styles).join(', ')})`);
  const types = BUILDING_TYPES.filter((t) => Object.hasOwn(s.types[t].styles, style));
  const only = (t: BuildingType): TypeSettings => ({ ...s.types[t], styles: Object.fromEntries(Object.keys(s.types[t].styles).map((k) => [k, k === style ? 1 : 0])) });
  const settings: BuildingSettings = { ...s, types: { ...s.types, ...Object.fromEntries(types.map((t) => [t, only(t)])) } };
  const buildings = city.buildings?.map((b) => ((types as readonly string[]).includes(b.use) ? { ...b, style } : b));
  return { ...city, buildings, settings: { ...city.settings, buildings: settings } };
}
