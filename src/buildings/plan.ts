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
import { church as designChurch, fuelStation as designFuelStation, makeKit, windmill as designWindmill } from './civic';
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
  publicSite?: PublicSitePlan;
}

export type PublicSiteKind = 'hospital' | 'fire-station' | 'police-station' | 'town-hall' | 'library' | 'church' | 'mosque' | 'fuel-station' | 'windmill' | 'furniture-store' | 'fast-food' | 'terrace' | 'obelisk' | 'arch';

export interface PublicVolumePlan {
  footprint: Point[];
  bottom: number;
  top: number;
  color: number;
  /** Top width as a share of the base width. */
  taper?: number;
  /** Successive height and radius fractions above the base ring of a convex fixture. */
  profile?: readonly (readonly [number, number])[];
}

export interface PublicPartPlan extends PublicVolumePlan {
  id: string;
  /** Volumes sharing one damage state. The outer footprint reserves room for the whole item. */
  volumes?: PublicVolumePlan[];
  /** Any of these parts can hold this one up. */
  supports?: string[];
  /** A point on the supporting building, relative to lot ground. */
  wall?: [number, number, number];
  /** Rotates with the site's axle while this fixture is attached. */
  onRotor?: boolean;
  /** Shots it takes to break (default: the site's masonry or sculpture count). */
  shots?: number;
}

export interface PublicRotorPlan {
  pivot: [number, number, number];
  axis: Point;
  phase: number;
  speed: number;
}

export interface ServiceStall {
  id: 'ambulance' | 'reserve' | 'patrol' | 'response-van' | 'fire-engine';
  at: Point;
  exit: Point;
  facing: number;
}

export interface PublicSitePlan {
  serviceStalls?: ServiceStall[];
  rotor?: PublicRotorPlan;
  id: string;
  kind: PublicSiteKind;
  lots: string[];
  at: Point;
  approach: Point[];
  /** Where you enter, and the way (degrees) you face walking in, also for a site without a building. */
  entry?: { x: number; z: number; facing: number };
  parts: PublicPartPlan[];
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
function planBuilding(lot: Lot, type: BuildingType, style: string, zone: Zone, closeness: number, s: BuildingSettings, rng: Rng, storeys?: number, civic?: BuildingSettings['publicSites']['hall']): BuildingPlan | null {
  const st = s.styles[style];
  const t = { ...s.types[type], ...st };
  if (civic) {
    t.maxWidth = rng.range(...civic.width);
    t.coverage = { ...t.coverage, [zone]: [1, 1] };
    t.shops = 0;
  }
  const f = frameOf(lot);
  const front = civic?.front ?? rng.range(...t.front[zone]);
  const allowed = allowedArea(lot, f, front, civic?.edge ?? t.side[zone], civic?.edge ?? t.back);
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
  return planTownLayout(town, s, zones, seed, specs).lots;
}

export function planTownLayout(town: Town, s: BuildingSettings, zones: ZoneSettings, seed: number, specs: BuildingSpec[] = [], publicSites = false, protectedPoints: Point[] = [], policeStation = false, fireStation = false, hospital = false, secondHospital = false,
  reachesRoad: (stall: ServiceStall) => boolean = () => true) {
  const byLot = new Map<string, BuildingSpec>();
  for (const spec of specs) {
    const lot = spec.lot !== undefined ? town.lots.find((l) => l.id === spec.lot) : town.lots.find((l) => contains(l.points, [spec.at!.x, spec.at!.z]));
    if (!lot) throw new Error(`Invalid city file:\n- buildings: no lot ${spec.lot !== undefined ? `"${spec.lot}"` : `at ${spec.at!.x}, ${spec.at!.z}`}`);
    if (spec.style !== undefined && !Object.hasOwn(s.styles, spec.style))
      throw new Error(`Invalid city file:\n- buildings: unknown style "${spec.style}" (known: ${Object.keys(s.styles).join(', ')})`);
    byLot.set(lot.id, spec);
  }
  const { reserved, skipped } = publicSites
    ? reservePublicLots(town, s, zones, seed, byLot, protectedPoints, policeStation, fireStation, hospital, secondHospital, reachesRoad)
    : { reserved: new Map<string, LotPlan>(), skipped: [] };
  const lots = town.lots.map((lot) => {
    const spec = byLot.get(lot.id);
    return reserved.get(lot.id) ?? planLot(spec?.facing !== undefined ? facingStreet(lot, spec.facing) : lot, town, s, zones, seed, spec);
  });
  return { lots, skipped };
}

function terraceFurniture(frame: Frame, centre: Point, settings: BuildingSettings['publicSites']['terrace'], rng: Rng): PublicPartPlan[] {
  const { table, chair, parasol, planter, seatingOffset, chairOffset, planterOffset, colors } = settings;
  const [mid, depth] = centre;
  const volume = (x: number, t: number, width: number, length: number, bottom: number, top: number, color: number): PublicVolumePlan => ({
    footprint: rectPoints({ s0: mid + x - width / 2, s1: mid + x + width / 2,
      t0: depth + t - length / 2, t1: depth + t + length / 2 }).map(([x, t]) => toWorld(frame, x, t)),
    bottom, top, color,
  });
  const result: PublicPartPlan[] = [];
  for (const side of [-1, 1]) {
    const label = side < 0 ? 'left' : 'right';
    const x = side * seatingOffset;
    const wood = rng.fork(label).pick(colors.wood);
    const top = volume(x, 0, table.width, table.width, table.height - table.top, table.height, wood);
    const legs = (x: number, t: number, span: number, leg: number, height: number) =>
      [-1, 1].flatMap((side) => [-1, 1].map((end) =>
        volume(x + side * span, t + end * span, leg, leg, 0, height, colors.frame)));
    result.push({ ...top, id: `table-${label}`, bottom: 0,
      volumes: [top, ...legs(x, 0, table.legOffset, table.leg, top.bottom)] });
    for (const row of [-1, 1]) {
      const t = row * chairOffset;
      const seat = volume(x, t, chair.width, chair.width, chair.height - chair.seat, chair.height, wood);
      const back = volume(x, t + row * (chair.width - chair.back) / 2, chair.width, chair.back,
        seat.top, chair.backHeight, wood);
      result.push({ ...seat, id: `chair-${label}-${row < 0 ? 'front' : 'back'}`, bottom: 0, top: back.top,
        volumes: [seat, back, ...legs(x, t, chair.legOffset, chair.leg, seat.bottom)] });
    }
    const pole = volume(x, parasol.offset, parasol.pole, parasol.pole, 0, parasol.height, colors.frame);
    const canopy = { ...volume(x, parasol.offset, parasol.radius * 2, parasol.radius * 2, pole.top,
      pole.top + parasol.rise, rng.fork(`parasol-${label}`).pick(colors.canopy)), taper: parasol.taper,
      footprint: Array.from({ length: parasol.sides }, (_, i) => {
        const angle = i * 2 * Math.PI / parasol.sides;
        return toWorld(frame, mid + x + Math.cos(angle) * parasol.radius, depth + parasol.offset + Math.sin(angle) * parasol.radius);
      }) };
    result.push({ ...canopy, id: `parasol-${label}`, bottom: 0, volumes: [canopy, pole] });
    const pot = volume(side * planterOffset, -chairOffset, planter.width, planter.depth, 0, planter.height, colors.pot);
    const leaves = { ...volume(side * planterOffset, -chairOffset, planter.width, planter.depth,
      pot.top, pot.top + planter.leaves, colors.leaves), taper: planter.taper };
    result.push({ ...pot, id: `planter-${label}`, top: leaves.top, volumes: [pot, leaves] });
  }
  return result;
}

function reservePublicLots(town: Town, s: BuildingSettings, zones: ZoneSettings, seed: number, manual: ReadonlyMap<string, BuildingSpec>, protectedPoints: Point[], policeStation: boolean, fireStation: boolean, hospital: boolean, secondHospital: boolean,
  reachesRoad: (stall: ServiceStall) => boolean) {
  const settings = s.publicSites;
  const squares = town.blocks.filter((block) => block.use === 'square').map((block) => centroid(block.inner));
  const candidates = town.lots.filter((lot) => !manual.has(lot.id) && !protectedPoints.some((q) => contains(lot.points, q)))
    .map((lot) => {
      const centre = centroid(lot.points);
      const rng = new Rng(hash32(`${seed}:public-site:${lot.id}`));
      const zone = zoneAt(...centre, town.radius, zones, new Rng(hash32(`${seed}:${lot.id}`)));
      const score = Math.min(...(squares.length ? squares : [[0, 0] as Point]).map((q) => dist(q, centre))) - lot.frontage;
      return { lot, centre, rng, zone, score, tie: rng.fork('rank').next() };
    })
    .sort((a, b) => a.score - b.score || a.tie - b.tie || a.lot.id.localeCompare(b.lot.id));
  const reserved = new Map<string, LotPlan>();
  const skipped: PublicSiteKind[] = [];
  const kinds: PublicSiteKind[] = ['town-hall', 'furniture-store', 'fuel-station', 'windmill', 'library', 'church', 'mosque', 'fast-food', 'obelisk'];
  if (policeStation) kinds.unshift('police-station');
  if (secondHospital) kinds.unshift('hospital');
  if (hospital) kinds.unshift('hospital');
  if (fireStation) kinds.unshift('fire-station');
  if (town.lots.length >= settings.lotsForSecondStatue) kinds.push('arch');
  kinds.push('terrace');
  for (const kind of kinds) {
    const before = reserved.size;
    let ranked = candidates;
    if (kind === 'fast-food') ranked = [...candidates].sort((a, b) =>
      b.lot.street.filter(Boolean).length - a.lot.street.filter(Boolean).length || a.score - b.score || a.tie - b.tie);
    if (kind === 'terrace') {
      const nearby = [...reserved.values()].find((lot) => lot.publicSite?.kind === 'fast-food')?.publicSite?.at;
      if (nearby) ranked = [...candidates].sort((a, b) => dist(a.centre, nearby) - dist(b.centre, nearby));
    }
    for (const { lot, centre, rng, zone } of ranked) {
      if (reserved.has(lot.id)) continue;
      const frame = frameOf(lot);
      const street = toLocal(frame, [lot.door.x, lot.door.z])[0];
      const civicBuildings = {
        hospital: settings.hospital, 'police-station': settings.policeStation, 'fire-station': settings.fireStation, 'town-hall': settings.hall, library: settings.library, church: settings.church,
        mosque: settings.mosque, 'fuel-station': settings.fuelStation, windmill: settings.windmill, 'furniture-store': settings.furnitureStore, 'fast-food': settings.fastFood,
      };
      const civic = kind === 'obelisk' || kind === 'arch' || kind === 'terrace' || kind === 'windmill' ? null : civicBuildings[kind];
      if (kind === 'fuel-station' && Math.hypot(...centre) < town.radius * settings.fuelFixtures.outerShare) continue;
      if (kind === 'windmill' && (Math.hypot(...centre) < town.radius * settings.millFixtures.outerShare || lot.frontage < settings.windmill.frontage)) continue;
      if (kind === 'furniture-store' && Math.hypot(...centre) < town.radius * settings.furnitureFixtures.outerShare) continue;
      if (civic && (lot.frontage < civic.frontage || Math.hypot(...centre) > town.radius * civic.centralShare)) continue;
      const building = civic ? planBuilding(lot, 'office', kind, zone, 0, s, rng.fork(kind), undefined, civic) : null;
      if (building && kind === 'hospital' && !building.rect) {
        // The first rectangle of a winged plan is its street-facing block.
        const front = building.footprint.parts[0].map(point => toLocal(frame, point));
        building.rect = { s0: Math.min(...front.map(p => p[0])), s1: Math.max(...front.map(p => p[0])),
          t0: Math.min(...front.map(p => p[1])), t1: Math.max(...front.map(p => p[1])) };
      }
      if (civic && !building?.rect) continue;
      const terrace = kind === 'terrace' ? settings.terrace : undefined;
      const mill = kind === 'windmill' ? settings.windmill : undefined;
      const width = terrace?.width ?? mill?.width ?? settings.statue.island;
      const length = terrace?.depth ?? mill?.depth ?? settings.statue.island;
      const front = terrace?.front ?? mill?.front ?? settings.statue.front;
      const edge = terrace?.edge ?? mill?.edge ?? settings.statue.edge;
      const allowed = building ? lot.points : allowedArea(lot, frame, front, edge, edge);
      if (!allowed) continue;
      const rect = building?.rect ?? fitRect(allowed, frame, allowed.map((q) => toLocal(frame, q)), street, width, length, width, length);
      if (!rect) continue;
      const mid = (rect.s0 + rect.s1) / 2;
      const depth = building ? rect.t0 : (rect.t0 + rect.t1) / 2;
      const at = toWorld(frame, mid, depth);
      if (building && dist(at, [building.door.x, building.door.z]) > s.lotInset) continue;
      if ([...reserved.values()].some((plan) => dist(plan.publicSite!.at, at) < settings.statue.gap)) continue;
      const id = `${kind}-${lot.id}`;
      const parts: PublicPartPlan[] = [];
      const kit = makeKit(frame, mid, depth, parts);
      const { box, volume, ngon, group, wallAt } = kit;
      const access: Clearance[] = [];
      let rotor: PublicRotorPlan | undefined;
      let serviceStalls: ServiceStall[] | undefined;
      const parking: ParkingSpot[] = [];
      const marks: Point[][] = [];
      if ((kind === 'hospital' || kind === 'police-station' || kind === 'fire-station') && building) {
        const p = kind === 'fire-station' ? settings.fireGarage
          : kind === 'hospital' ? settings.emergency : settings.policeGarage;
        const stalls: ServiceStall['id'][] = kind === 'fire-station' ? ['fire-engine']
          : kind === 'hospital' ? ['ambulance', 'reserve'] : ['patrol', 'response-van'];
        const farBay = p.firstBay + (stalls.length - 1) * p.bayWidth;
        const garageHalf = (stalls.length * p.bayWidth + p.post) / 2;
        const garageMid = (p.firstBay + farBay) / 2;
        const side = [1, -1].find((side) => {
          const offset = mid + side * garageMid;
          const envelope = { s0: offset - garageHalf, s1: offset + garageHalf, t0: s.lotInset, t1: depth };
          return rectPoints(envelope).every(([x, t]) => contains(lot.points, toWorld(frame, x, t)));
        });
        if (side === undefined) continue;
        const front = -p.depth;
        const posts = kind === 'fire-station' ? ['garage-inner-post', 'garage-outer-post']
          : ['garage-inner-post', 'garage-middle-post', 'garage-outer-post'];
        for (const [index, post] of posts.entries()) {
          const offset = side * (garageMid + (index - stalls.length / 2) * p.bayWidth);
          box(post, offset, front + p.post / 2, p.post, p.post, 0, p.height, building.colors.trim);
        }
        box('garage-roof', side * garageMid, front / 2, garageHalf * 2, p.depth, p.height, p.height + p.lintel,
          building.colors.accent, { supports: posts });
        serviceStalls = [];
        for (const [index, stall] of stalls.entries()) {
          const offset = side * (p.firstBay + index * p.bayWidth);
          box(`garage-${stall}-raised-door`, offset, front + p.post / 2, p.bayWidth - p.post,
            p.post, p.height - p.shutter, p.height, building.colors.trim, { supports: ['garage-roof'] });
          const at = toWorld(frame, mid + offset, depth - p.stallDepth / 2 - p.stallInset);
          const exit = toWorld(frame, mid + offset, 0);
          if (kind === 'hospital') {
            const e = settings.emergency;
            const intake = offset - side * e.aisle;
            const wall = toWorld(frame, mid + intake, depth);
            box('intake-' + stall, intake, -e.signDepth / 2, e.doorWidth, e.signDepth,
              0, e.doorHeight, building.colors.accent, { wall: [wall[0], e.doorHeight, wall[1]] });
          }
          serviceStalls.push({ id: stall, at, exit, facing: facingOf(at, exit) });
          access.push({ x: exit[0], z: exit[1], r: p.streetClearance });
          const half = p.bayWidth / 2 - p.stallInset;
          for (const edge of [-1, 1]) {
            const x = mid + offset + edge * half;
            marks.push(line(toWorld(frame, x, depth - p.stallInset), toWorld(frame, x, depth - p.stallInset - p.stallDepth), p.marking));
          }
        }
        // On a very short street a vehicle has no room to join the traffic: another lot then.
        if (!serviceStalls.every(reachesRoad)) continue;
        box(kind === 'hospital' ? 'hospital-sign' : kind === 'fire-station' ? 'fire-sign' : 'station-sign', 0, -p.signDepth / 2, p.signWidth, p.signDepth, p.signBottom, p.signBottom + p.signHeight,
          building.colors.accent, { wall: [at[0], p.signBottom, at[1]] });
        const frontWidth = rect.s1 - rect.s0;
        const roof = building.height;
        if (kind === 'police-station') {
          const q = settings.policeGarage;
          box('police-band', 0, -q.bandDepth / 2, frontWidth, q.bandDepth, building.groundFloorHeight,
            building.groundFloorHeight + q.bandHeight, building.colors.trim, { wall: wallAt(0, building.groundFloorHeight) });
          box('blue-lamp', q.lampOffset, -q.lampDepth / 2, q.lamp, q.lampDepth, q.lampHeight, q.lampHeight + q.lamp,
            q.lampColor, { wall: wallAt(q.lampOffset, q.lampHeight) });
          const mast = -side * q.antennaOffset;
          box('antenna', mast, (rect.t1 - rect.t0) / 2, q.antennaWidth, q.antennaWidth, roof, roof + q.antennaHeight,
            building.colors.trim, { wall: wallAt(mast, roof) });
        } else if (kind === 'fire-station') {
          const q = settings.fireGarage;
          box('fire-band', 0, -0.1, frontWidth, 0.2, building.groundFloorHeight, building.groundFloorHeight + q.bandHeight,
            building.colors.trim, { wall: wallAt(0, building.groundFloorHeight) });
          const offset = -side * (frontWidth / 2 - q.towerWidth / 2 - 0.3);
          const across = -q.towerOut + q.towerWidth / 2;
          const top = roof + q.towerRise;
          box('hose-tower', offset, across, q.towerWidth, q.towerWidth, 0, top, building.colors.wall,
            { wall: wallAt(offset, building.groundFloorHeight / 2) });
          box('tower-cap', offset, across, q.towerWidth + 0.3, q.towerWidth + 0.3, top, top + q.towerCap,
            building.colors.accent, { supports: ['hose-tower'], taper: 0 });
        } else {
          const e = settings.emergency;
          const cy = roof - e.crossDrop - e.cross / 2;
          group('hospital-cross', [
            volume(0, -0.1, e.crossArm, 0.2, cy - e.cross / 2, cy + e.cross / 2, e.crossColor),
            volume(0, -0.1, e.cross, 0.2, cy - e.crossArm / 2, cy + e.crossArm / 2, e.crossColor),
          ], { wall: wallAt(0, cy) });
          const pad = Math.min(e.pad, rect.t1 - rect.t0 - 0.8);
          const middle = (rect.t1 - rect.t0) / 2;
          const mark = roof + e.padHeight + 0.04;
          group('helipad', [
            volume(0, middle, pad, pad, roof, roof + e.padHeight, e.padColor),
            volume(-pad * 0.18, middle, e.padMark, pad * 0.5, roof + e.padHeight, mark, e.markColor),
            volume(pad * 0.18, middle, e.padMark, pad * 0.5, roof + e.padHeight, mark, e.markColor),
            volume(0, middle, pad * 0.36, e.padMark, roof + e.padHeight, mark, e.markColor),
          ], { wall: wallAt(0, roof) });
        }
      } else if (terrace) {
        parts.push(...terraceFurniture(frame, [mid, depth], terrace, rng.fork(kind)));
        if (parts.some((part) => part.footprint.some((point) =>
          Math.abs(toLocal(frame, point)[0] - mid) < terrace.walkWidth / 2))) continue;
      } else if (kind === 'fast-food' && building) {
        const p = settings.fastFoodFixtures;
        const width = rect.s1 - rect.s0 - p.fasciaInset * 2;
        const top = building.height;
        const anchor = (offset: number, height: number): [number, number, number] => {
          const [x, z] = toWorld(frame, mid + offset, depth);
          return [x, height, z];
        };
        box('roof-band', 0, -p.fasciaDepth / 2, width, p.fasciaDepth, top - p.fasciaHeight,
          top, building.colors.accent, { wall: anchor(0, top - p.fasciaHeight / 2) });
        box('grill-sign', 0, -p.fasciaDepth, p.signWidth, p.fasciaDepth, top - p.signHeight / 2,
          top + p.signHeight / 2, building.colors.trim, { supports: ['roof-band'] });
        box('awning', 0, -p.awningDepth / 2, p.awningWidth, p.awningDepth,
          p.awningHeight, p.awningHeight + p.awningThickness, building.colors.trim, { wall: anchor(0, p.awningHeight) });
        const sign = rng.fork('order-side').chance(0.5) ? -1 : 1;
        const offset = sign * p.counterOffset;
        box('order-counter', offset, -p.counterDepth / 2, p.counterWidth, p.counterDepth,
          p.counterHeight - p.counterThickness, p.counterHeight, building.colors.trim,
          { wall: anchor(offset, p.counterHeight) });
        const menu = offset - sign * (p.counterWidth + p.menuWidth) / 2;
        const bottom = p.counterHeight + p.menuClearance;
        box('menu-board', menu, -p.fasciaDepth / 2, p.menuWidth, p.fasciaDepth, bottom, bottom + p.menuHeight,
          building.colors.accent, { wall: anchor(menu, bottom + p.menuHeight / 2) });
        for (let row = 1; row <= p.menuRows; row++) {
          const height = bottom + p.menuHeight * row / (p.menuRows + 1);
          box(`menu-line-${row}`, menu, -p.fasciaDepth - p.markDepth / 2, p.markWidth * (row % 2 + 1),
            p.markDepth, height, height + p.markHeight, p.markColor, { supports: ['menu-board'] });
        }
      } else if (kind === 'furniture-store' && building) {
        const p = settings.furnitureFixtures;
        for (const side of [-1, 1]) {
          const label = side < 0 ? 'left' : 'right';
          box(`portal-${label}`, side * (p.portalWidth - p.pillar) / 2, -p.portalDepth / 2,
            p.pillar, p.portalDepth, 0, p.portalHeight, building.colors.accent);
          const inner = mid + side * p.walkwayHalfWidth;
          // As wide as the lot allows: the bays shrink inwards until they fit.
          let reach = Math.min(p.parkingHalfWidth, (rect.s1 - rect.s0) / 2);
          let region: Point[] = [];
          for (; reach > p.walkwayHalfWidth + 3.5; reach -= 1) {
            const outer = mid + side * reach;
            const bounds = { s0: Math.min(inner, outer), s1: Math.max(inner, outer),
              t0: p.parkingFront, t1: depth - p.parkingBackGap };
            region = rectPoints(bounds).map(([x, t]) => toWorld(frame, x, t));
            if (region.every((q) => contains(lot.points, q))) break;
          }
          const outer = mid + side * reach;
          if (reach > p.walkwayHalfWidth + 3.5) {
            marks.push(...parkingBays(region, frame, s, parking));
            const [x, z] = toWorld(frame, (inner + outer) / 2, 0);
            access.push({ x, z, r: s.driveway.width / 2 });
          }
        }
        if (!parking.length) continue;
        box('portal-header', 0, -p.portalDepth / 2, p.portalWidth, p.portalDepth, p.portalHeight,
          p.portalHeight + p.header, building.colors.accent, { supports: ['portal-left', 'portal-right'] });
        box('loading-platform', 0, rect.t1 - depth + p.dockDepth / 2,
          p.dockWidth, p.dockDepth, 0, p.dockHeight, building.colors.trim);
        box('roof-fascia', 0, -p.fasciaDepth / 2, rect.s1 - rect.s0, p.fasciaDepth, building.height - p.fasciaHeight,
          building.height, building.colors.trim, { wall: wallAt(0, building.height - p.fasciaHeight / 2) });
        const signAt = Math.min(p.signOffset, (rect.s1 - rect.s0) / 2 - p.signWidth / 2 - 0.5);
        box('sign-post', signAt, p.signSetback - depth, p.signPost, p.signPost,
          0, p.signHeight, building.colors.wall);
        box('sign-panel', signAt, p.signSetback - depth, p.signWidth, p.signPost,
          p.signHeight, p.signHeight + p.signPanel, building.colors.accent, { supports: ['sign-post'] });
      } else if (kind === 'windmill') {
        const planned = designWindmill({ kit, frame, rect, mid, depth, building, settings, rng, lotInset: s.lotInset, doorHeight: s.door.height,
          inside: (points) => points.every((q) => contains(lot.points, q)) });
        if (!planned) continue;
        rotor = planned;
      } else if (kind === 'fuel-station' && building) {
        const planned = designFuelStation({ kit, frame, rect, mid, depth, building, settings, rng, lotInset: s.lotInset, doorHeight: s.door.height,
          inside: (points) => points.every((q) => contains(lot.points, q)) });
        if (!planned) continue;
        access.push(...planned.access);
      } else if (kind === 'mosque' && building) {
        const p = settings.mosqueFixtures;
        const dome = rng.fork('mosque-dome');
        const radius = dome.range(...p.domeRadius);
        const middle = (rect.t0 + rect.t1) / 2;
        const centre = toWorld(frame, mid, middle);
        const base = building.height;
        parts.push({
          id: 'dome', bottom: base, top: base + dome.range(...p.domeHeight), color: building.colors.roof,
          footprint: Array.from({ length: p.domeSides }, (_, i) => {
            const angle = 2 * Math.PI * i / p.domeSides;
            return toWorld(frame, mid + Math.cos(angle) * radius, middle + Math.sin(angle) * radius);
          }),
          wall: [centre[0], base, centre[1]], profile: p.domeProfile,
        });
        const crown = parts[parts.length - 1].top;
        box('dome-crescent', 0, middle - depth, p.finialWidth, p.finialWidth, crown, crown + p.finialHeight, p.finialColor, { supports: ['dome'] });
        const pierTop = p.pierHeight;
        for (const side of [-1, 1]) {
          const label = side < 0 ? 'left' : 'right';
          const offset = side * p.pierOffset;
          box(`porch-${label}-pier`, offset, -p.porchDepth / 2, p.pierWidth, p.porchDepth, 0, pierTop, building.colors.trim);
          box(`porch-${label}-corbel`, offset - side * p.corbelInset, -p.porchDepth / 2,
            p.corbelWidth, p.porchDepth, pierTop, pierTop + p.corbelRise, building.colors.trim,
            { supports: [`porch-${label}-pier`] });
        }
        const corbelTop = pierTop + p.corbelRise;
        box('porch-crown', 0, -p.porchDepth / 2, p.lintelWidth, p.porchDepth, corbelTop,
          corbelTop + p.corbelRise, building.colors.trim, { supports: ['porch-left-corbel', 'porch-right-corbel'] });
        const m = p.minaret;
        const shaftHeight = rng.fork('minaret-height').range(...m.height);
        const half = (rect.s1 - rect.s0) / 2 - m.balconyWidth / 2;
        const out = -(m.balconyWidth / 2 - 0.3);
        const crescentBottom = shaftHeight + m.capHeight;
        for (const side of [-1, 1]) {
          const label = side < 0 ? 'left' : 'right';
          const offset = side * half;
          const hex = (radius: number) => ngon(offset, out, radius, m.sides);
          const shaftRadius = m.width / 2;
          const shaft = `minaret-${label}`;
          const balcony = `${shaft}-balcony`;
          const cap = `${shaft}-cap`;
          const balconyBottom = shaftHeight * m.balconyAt;
          parts.push({ id: shaft, bottom: 0, top: shaftHeight, color: building.colors.wall, footprint: hex(shaftRadius),
            profile: [[1, m.taper]], wall: wallAt(offset, building.groundFloorHeight / 2) });
          parts.push({ id: balcony, bottom: balconyBottom, top: balconyBottom + m.balconyThickness, color: building.colors.trim,
            footprint: hex(m.balconyWidth / 2), supports: [shaft] });
          parts.push({ id: cap, bottom: shaftHeight, top: crescentBottom, color: building.colors.roof,
            footprint: hex(m.capWidth), profile: [[1, 0]], supports: [shaft] });
          box(`${shaft}-crescent`, offset, out, m.crescentWidth, m.crescentWidth, crescentBottom, crescentBottom + m.crescentHeight,
            m.crescentColor, { supports: [cap] });
        }
      } else if (kind === 'church' && building) {
        designChurch({ kit, frame, rect, mid, depth, building, settings, rng, lotInset: s.lotInset, doorHeight: s.door.height,
          inside: (points) => points.every((q) => contains(lot.points, q)) });
      } else if (kind === 'library' && building) {
        const p = settings.libraryFixtures;
        const top = p.canopyHeight + p.canopyThickness;
        box('canopy', 0, -p.canopyDepth / 2, p.canopyWidth, p.canopyDepth, p.canopyHeight, top,
          building.colors.trim, { wall: [at[0], p.canopyHeight, at[1]] });
        for (const side of [-1, 1]) {
          const page = side * (p.bookWidth + p.bookGap) / 2;
          box(side < 0 ? 'book-left' : 'book-right', page, -p.bookDepth / 2, p.bookWidth, p.bookDepth,
            top, top + p.bookHeight, building.colors.accent, { supports: ['canopy'] });
          const offset = side * p.skylightSpacing / 2;
          const [x, z] = toWorld(frame, mid + offset, depth + p.skylightSetback);
          box(side < 0 ? 'skylight-left' : 'skylight-right', offset, p.skylightSetback, p.skylightWidth,
            p.skylightDepth, building.height, building.height + p.skylightHeight, p.skylightColor,
            { wall: [x, building.height, z], taper: 0.75 });
        }
      } else if (building) {
        const p = settings.portico;
        const width = p.halfSpan * 2 + p.column * 2;
        const trim = building.colors.trim;
        const beamY = building.groundFloorHeight;
        box('step', 0, -(p.depth + p.tread) / 2, width, p.depth + p.tread, 0, p.landing / 2, trim);
        box('landing', 0, -p.depth / 2, width, p.depth, p.landing / 2, p.landing, trim, { supports: ['step'] });
        for (const side of [-1, 1]) {
          box(side < 0 ? 'left-column' : 'right-column', side * p.halfSpan, -p.depth + p.column / 2,
            p.column, p.column, p.landing, beamY, trim, { supports: ['landing'] });
        }
        box('lintel', 0, -p.depth / 2, width, p.depth, beamY, beamY + p.lintel, trim, { supports: ['left-column', 'right-column'] });
        box('clock', 0, -p.column / 2, p.clockWidth, p.column, beamY + p.lintel, beamY + p.lintel + p.clockWidth, trim,
          { wall: [at[0], beamY + p.lintel + p.clockWidth / 2, at[1]] });
        const flag = settings.flagpole;
        const mastTop = building.height + flag.height;
        const [mastX, mastZ] = toWorld(frame, mid, depth + flag.setback);
        box('flagpole', 0, flag.setback, flag.pole, flag.pole, building.height, mastTop, building.colors.frame,
          { wall: [mastX, building.height, mastZ] });
        box('flag', (flag.pole + flag.flagWidth) / 2, flag.setback, flag.flagWidth, flag.flagDepth,
          mastTop - flag.flagHeight, mastTop, building.colors.accent, { supports: ['flagpole'] });
      } else {
        const p = settings.sculpture;
        const scale = rng.fork(kind).range(...settings.statue.scale);
        const color = rng.fork('sculpture-colour').pick(settings.colors[kind === 'obelisk' ? 'obelisk' : 'arch']);
        const plinth = p.plinth * scale;
        const base = p.plinthHeight * scale;
        box('plinth', 0, 0, plinth, plinth, 0, base, settings.colors.plinth);
        if (kind === 'obelisk') {
          box('spire', 0, 0, p.obeliskWidth * scale, p.obeliskWidth * scale, base, base + p.obeliskHeight * scale, color,
            { supports: ['plinth'], taper: 0.18 });
        } else {
          const height = base + p.archHeight * scale;
          for (const side of [-1, 1]) {
            box(side < 0 ? 'left-leg' : 'right-leg', side * p.archSpan * scale / 2, 0, p.archLeg * scale, p.archLeg * scale, base, height, color,
              { supports: ['plinth'] });
          }
          box('span', 0, 0, (p.archSpan + p.archLeg) * scale, p.archLeg * scale, height, height + p.archTop * scale, color,
            { supports: ['left-leg', 'right-leg'] });
        }
      }
      const fixtureArea = building ? lot.points : rectPoints(rect).map(([x, t]) => toWorld(frame, x, t));
      if (parts.some((part) => !part.footprint.every((q) => contains(fixtureArea, q)))) continue;
      const gate = toWorld(frame, mid, 0.2);
      const approach = line(gate, toWorld(frame, mid, terrace ? rect.t1 : building ? depth : rect.t0),
        terrace?.walkWidth ?? s.paths.width);
      if (!approach.every((q) => contains(lot.points, q))) continue;
      const entry = { x: gate[0], z: gate[1], facing: facingOf(gate, at) };
      const publicSite = { id, kind, lots: [lot.id], at, parts, approach, rotor, serviceStalls, entry };
      reserved.set(lot.id, {
        lot: lot.id, zone, use: building ? 'office' : 'empty', rest: 'paving', building,
        areas: [{ points: inset(lot.points, s.lotInset), color: s.colors.paving, lift: 0.01 }],
        plants: [], parking, marks,
        clear: [{ x: gate[0], z: gate[1], r: s.paths.width }, ...access], publicSite,
      });
      break;
    }
    if (reserved.size === before) skipped.push(kind);
  }
  return { reserved, skipped };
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
