/**
 * Turns a building plan into triangles: walls, floor bands, pillars, balconies, awnings and roofs
 * (`base`, always drawn), window frames, sills and door frames (`detail`, near only), and the
 * glass panes (instances, so a single pane can break). Everything is flat-shaded vertex colour.
 */
import * as THREE from 'three';
import { dist, lerp, type Point } from '../core/geometry2d';
import { Rng } from '../core/rng';
import { toLocal, toWorld, type BuildingPlan, type Side } from './plan';
import type { BuildingSettings } from './settings';

/** Collects triangles with a colour each; every face is turned to face its `out` hint. */
export class Mesher {
  readonly position: number[] = [];
  readonly color: number[] = [];
  private readonly c = new THREE.Color();
  private readonly n = new THREE.Vector3();
  private readonly e1 = new THREE.Vector3();
  private readonly e2 = new THREE.Vector3();

  get triangles(): number {
    return this.position.length / 9;
  }

  /** A convex face (3 or more corners, in order either way), turned to face `out`. */
  face(p: THREE.Vector3[], color: number, out: THREE.Vector3): void {
    this.e1.subVectors(p[1], p[0]);
    this.e2.subVectors(p[2], p[0]);
    const flip = this.n.crossVectors(this.e1, this.e2).dot(out) < 0;
    const q = flip ? p.slice().reverse() : p;
    this.c.set(color);
    for (let i = 1; i < q.length - 1; i++)
      for (const v of [q[0], q[i], q[i + 1]]) {
        this.position.push(v.x, v.y, v.z);
        this.color.push(this.c.r, this.c.g, this.c.b);
      }
  }

  geometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(faceNormals(this.position), 3));
    geo.computeBoundingSphere();
    return geo;
  }
}

/**
 * Each triangle's normal for its three corners. As `computeVertexNormals`, many times faster: a
 * hole rebuilds a whole block's mesh in the middle of a frame.
 */
function faceNormals(p: number[]): Float32Array {
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 9) {
    const ax = p[i + 6] - p[i + 3];
    const ay = p[i + 7] - p[i + 4];
    const az = p[i + 8] - p[i + 5];
    const bx = p[i] - p[i + 3];
    const by = p[i + 1] - p[i + 4];
    const bz = p[i + 2] - p[i + 5];
    const x = ay * bz - az * by;
    const y = az * bx - ax * bz;
    const z = ax * by - ay * bx;
    const k = 1 / (Math.hypot(x, y, z) || 1);
    for (let j = i; j < i + 9; j += 3) {
      out[j] = x * k;
      out[j + 1] = y * k;
      out[j + 2] = z * k;
    }
  }
  return out;
}

const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);
const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** One side of a building: `s` along it from `a`, `o` out of the wall, `y` up from the lot. */
export class Facade {
  readonly e: Point;
  readonly n: Point;
  readonly length: number;
  constructor(
    readonly a: Point,
    b: Point,
    /** +1 for the outline (out is away from the building), -1 for a courtyard. */
    sign: number,
    readonly ground: number,
  ) {
    this.length = dist(a, b);
    this.e = [(b[0] - a[0]) / this.length, (b[1] - a[1]) / this.length];
    this.n = [this.e[1] * sign, -this.e[0] * sign];
  }

  at(s: number, y: number, o: number): THREE.Vector3 {
    return v3(this.a[0] + this.e[0] * s + this.n[0] * o, this.ground + y, this.a[1] + this.e[1] * s + this.n[1] * o);
  }

  get out(): THREE.Vector3 {
    return v3(this.n[0], 0, this.n[1]);
  }

  get along(): THREE.Vector3 {
    return v3(this.e[0], 0, this.e[1]);
  }

  /** A box against the wall; its back (against the wall) is left out. */
  box(m: Mesher, s0: number, s1: number, y0: number, y1: number, o0: number, o1: number, color: number, back = false): void {
    const c = (s: number, y: number, o: number) => this.at(s, y, o);
    const out = this.out;
    const along = this.along;
    m.face([c(s0, y0, o1), c(s1, y0, o1), c(s1, y1, o1), c(s0, y1, o1)], color, out);
    if (back) m.face([c(s0, y0, o0), c(s1, y0, o0), c(s1, y1, o0), c(s0, y1, o0)], color, out.clone().negate());
    m.face([c(s0, y1, o0), c(s1, y1, o0), c(s1, y1, o1), c(s0, y1, o1)], color, UP);
    m.face([c(s0, y0, o0), c(s1, y0, o0), c(s1, y0, o1), c(s0, y0, o1)], color, DOWN);
    m.face([c(s0, y0, o0), c(s0, y1, o0), c(s0, y1, o1), c(s0, y0, o1)], color, along.clone().negate());
    m.face([c(s1, y0, o0), c(s1, y1, o0), c(s1, y1, o1), c(s1, y0, o1)], color, along);
  }
}

/** A glass pane: drawn as an instance, hit-tested by the module. */
export interface Pane {
  centre: THREE.Vector3;
  /** Out of the wall, and along it. */
  normal: THREE.Vector3;
  along: THREE.Vector3;
  width: number;
  height: number;
}

const Y = new THREE.Vector3(0, 1, 0);
const _side = new THREE.Vector3();
const _basis = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _size = new THREE.Vector3();

/**
 * Where a unit plane (facing +z) goes to become this pane. The axes must be right-handed
 * (side × up = normal): a mirrored basis is no rotation, and panes came out turned.
 */
export function paneMatrix(p: Pane, out = new THREE.Matrix4()): THREE.Matrix4 {
  _basis.makeBasis(_side.crossVectors(Y, p.normal), Y, p.normal);
  return out.compose(p.centre, _q.setFromRotationMatrix(_basis), _size.set(p.width, p.height, 1));
}

export interface BuildingParts {
  base: Mesher;
  detail: Mesher;
  panes: Pane[];
  /** The corners of a pitched roof, for its collider; null for a flat one. */
  roof: THREE.Vector3[] | null;
  /** A pitched roof's faces and gable ends (corners in order, and which way is out), so they can be broken up. */
  roofFaces: { points: THREE.Vector3[]; out: THREE.Vector3; gable: boolean }[];
}

/** Colliders: each convex part of the footprint, from the ground to this height. */
export const topOf = (plan: BuildingPlan, s: BuildingSettings): number => plan.height + (plan.roof === 'flat' ? s.parapet.height : 0);

function windowFrame(f: Facade, m: Mesher, c: number, y0: number, w: number, h: number, s: BuildingSettings, color: number): void {
  const { frame: fr, out } = s.window;
  f.box(m, c - w / 2 - fr, c + w / 2 + fr, y0 + h, y0 + h + fr, 0, out, color);
  f.box(m, c - w / 2 - fr, c - w / 2, y0, y0 + h, 0, out, color);
  f.box(m, c + w / 2, c + w / 2 + fr, y0, y0 + h, 0, out, color);
  f.box(m, c - w / 2 - fr - 0.05, c + w / 2 + fr + 0.05, y0 - 0.1, y0, 0, out + 0.12, color);
}

function pane(f: Facade, panes: Pane[], c: number, y0: number, w: number, h: number): void {
  panes.push({ centre: f.at(c, y0 + h / 2, 0.025), normal: f.out, along: f.along, width: w, height: h });
}

/** Where along this side the door is, if it is on it. */
function doorOn(plan: BuildingPlan, f: Facade, index: number, hole: boolean): number | null {
  if (hole || plan.door.side !== index) return null;
  return (plan.door.x - f.a[0]) * f.e[0] + (plan.door.z - f.a[1]) * f.e[1];
}

function curtain(plan: BuildingPlan, f: Facade, side: Side, door: number | null, parts: BuildingParts, s: BuildingSettings): void {
  const { base, detail, panes } = parts;
  const { bay, pillar, pillarDepth, band, bandDepth, entrance: E } = s.curtain;
  const n = Math.max(1, Math.round(f.length / bay));
  const step = f.length / n;
  const wall = plan.colors.wall;
  for (let i = 0; i <= n; i++) f.box(base, i * step - pillar / 2, i * step + pillar / 2, 0, plan.height, 0, pillarDepth, wall);
  for (let k = 1; k < plan.storeys; k++) {
    const y = plan.groundFloorHeight + (k - 1) * plan.floorHeight;
    f.box(base, 0, f.length, y - 0.25, y - 0.25 + band, 0, bandDepth, wall);
  }
  if (side === 'party') return;
  for (let i = 0; i < n; i++) {
    const c = (i + 0.5) * step;
    const w = step - pillar - 0.1;
    if (door !== null && Math.abs(c - door) < step / 2) {
      // The entrance: a dark door and a canopy over it.
      f.box(base, c - E.width / 2, c + E.width / 2, 0, E.height, 0, 0.06, s.core);
      f.box(detail, c - E.width / 2 - 0.1, c + E.width / 2 + 0.1, E.height, E.height + 0.15, 0, 0.12, plan.colors.trim);
      f.box(base, c - E.canopyWidth / 2, c + E.canopyWidth / 2, E.canopyHeight, E.canopyHeight + 0.3, 0, E.canopyDepth, plan.colors.trim);
    } else pane(f, panes, c, 0.15, w, plan.groundFloorHeight - 0.5);
    for (let k = 1; k < plan.storeys; k++) {
      const y = plan.groundFloorHeight + (k - 1) * plan.floorHeight;
      pane(f, panes, c, y - 0.25 + band + 0.05, w, plan.floorHeight - band - 0.1);
    }
  }
}

function punched(plan: BuildingPlan, f: Facade, side: Side, door: number | null, parts: BuildingParts, s: BuildingSettings, rng: Rng): void {
  const { base, detail, panes } = parts;
  const W = s.window;
  const g = plan.groundFloorHeight;
  // A band between the ground floor and the rest, and a plinth.
  if (plan.storeys > 1) f.box(base, 0, f.length, g - s.band.height, g, 0, s.band.depth, plan.colors.trim);
  f.box(base, 0, f.length, 0, s.plinth.height, 0, s.plinth.depth, plan.colors.trim);
  if (side === 'party' || f.length < s.minFacade) return;
  const n = Math.max(1, Math.floor((f.length - 0.6) / W.bay));
  const step = f.length / n;
  const frame = plan.colors.frame;

  // Ground floor: shops on the street, otherwise windows; the door replaces the nearest bay.
  const doorBay = door === null ? -1 : Math.min(n - 1, Math.max(0, Math.floor(door / step)));
  if (door !== null) {
    const { width: dw, height: dh, canopyDepth } = s.door;
    const sill = s.plinth.height;
    f.box(base, door - dw / 2, door + dw / 2, sill, sill + dh, 0, 0.05, plan.shops ? s.core : rng.pick(s.accents));
    windowFrame(f, detail, door, sill, dw, dh, s, frame);
    f.box(base, door - dw, door + dw, sill + dh + 0.35, sill + dh + 0.5, 0, canopyDepth, plan.colors.trim);
  }
  if (plan.shops && side === 'street') {
    const m = Math.max(1, Math.floor(f.length / s.shop.bay));
    const sb = f.length / m;
    for (let i = 0; i < m; i++) {
      const c = (i + 0.5) * sb;
      if (door !== null && Math.abs(c - door) < sb / 2 + s.door.width / 2) continue;
      const w = sb - s.shop.glassInset;
      pane(f, panes, c, s.shop.sill, w, s.shop.glassHeight);
      windowFrame(f, detail, c, s.shop.sill, w, s.shop.glassHeight, s, s.core);
      const top = s.shop.sill + s.shop.glassHeight + 0.3;
      f.box(base, c - sb / 2 + 0.3, c + sb / 2 - 0.3, top, top + 0.12, 0, s.shop.awningDepth, rng.pick(s.accents));
      f.box(base, c - sb / 2 + 0.3, c + sb / 2 - 0.3, top - 0.35, top, s.shop.awningDepth - 0.05, s.shop.awningDepth, rng.pick(s.accents));
    }
  } else
    for (let i = 0; i < n; i++) {
      if (i === doorBay) continue;
      const c = (i + 0.5) * step;
      pane(f, panes, c, W.sill, W.width, Math.min(W.height, g - W.sill - 0.5));
      windowFrame(f, detail, c, W.sill, W.width, Math.min(W.height, g - W.sill - 0.5), s, frame);
    }

  // Upper floors: windows, and on the street side every other bay a balcony.
  const B = s.balcony;
  for (let k = 1; k < plan.storeys; k++) {
    const y = g + (k - 1) * plan.floorHeight;
    for (let i = 0; i < n; i++) {
      const c = (i + 0.5) * step;
      if (plan.balconies && side === 'street' && i % 2 === 1 && step >= B.width) {
        pane(f, panes, c, y + 0.05, B.doorWidth, B.doorHeight);
        windowFrame(f, detail, c, y + 0.05, B.doorWidth, B.doorHeight, s, frame);
        const bw = Math.min(B.width, step - 0.3) / 2;
        f.box(base, c - bw, c + bw, y - B.slab, y, 0, B.depth, plan.colors.trim);
        f.box(base, c - bw, c + bw, y, y + B.railing, B.depth - 0.07, B.depth, plan.colors.trim, true);
        f.box(base, c - bw, c - bw + 0.07, y, y + B.railing, 0, B.depth - 0.07, plan.colors.trim, true);
        f.box(base, c + bw - 0.07, c + bw, y, y + B.railing, 0, B.depth - 0.07, plan.colors.trim, true);
      } else {
        pane(f, panes, c, y + W.sill, W.width, W.height);
        windowFrame(f, detail, c, y + W.sill, W.width, W.height, s, frame);
      }
    }
  }
}

/** Triangulated polygon (with an optional hole) lying flat at height y, facing up. */
function flat(m: Mesher, outline: Point[], hole: Point[] | null, y: number, color: number): void {
  const shape = outline.map(([x, z]) => new THREE.Vector2(x, z));
  const holes = hole ? [hole.map(([x, z]) => new THREE.Vector2(x, z))] : [];
  const all = [...outline, ...(hole ?? [])];
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(shape, holes)) m.face([all[i], all[j], all[k]].map(([x, z]) => v3(x, y, z)), color, UP);
}

function pitchedRoof(plan: BuildingPlan, m: Mesher, ground: number, s: BuildingSettings, faces: BuildingParts['roofFaces']): THREE.Vector3[] {
  const r = plan.rect!;
  const f = plan.frame;
  const over = s.roof.overhang;
  // Ridge along the longer side.
  const alongS = r.s1 - r.s0 >= r.t1 - r.t0;
  const P = (a: number, b: number, y: number) => {
    const [x, z] = alongS ? toWorld(f, a, b) : toWorld(f, b, a);
    return v3(x, ground + plan.height + y, z);
  };
  const [L0, L1, D0, D1] = alongS ? [r.s0, r.s1, r.t0, r.t1] : [r.t0, r.t1, r.s0, r.s1];
  const half = (D1 - D0) / 2 + over;
  const mid = (D0 + D1) / 2;
  const tan = Math.tan((plan.roofPitch * Math.PI) / 180);
  const h = half * tan;
  const ridge = plan.roof === 'hip' ? Math.max(0, (L1 - L0) / 2 + over - half) : (L1 - L0) / 2 + over;
  const lc = (L0 + L1) / 2;
  const drop = -over * tan;
  const color = plan.colors.roof;
  const corners: THREE.Vector3[] = [];
  const centre = P(lc, mid, 0);
  const outward = (q: THREE.Vector3[]) => q.reduce((a, b) => a.add(b), v3(0, 0, 0)).divideScalar(q.length).sub(centre).setY(0.5);
  const quad = (q: THREE.Vector3[]) => {
    corners.push(...q);
    m.face(q, color, outward(q));
    faces.push({ points: q, out: outward(q), gable: false });
  };
  quad([P(L0 - over, D0 - over, drop), P(L1 + over, D0 - over, drop), P(lc + ridge, mid, h + drop), P(lc - ridge, mid, h + drop)]);
  quad([P(L0 - over, D1 + over, drop), P(L1 + over, D1 + over, drop), P(lc + ridge, mid, h + drop), P(lc - ridge, mid, h + drop)]);
  if (plan.roof === 'hip') {
    quad([P(L0 - over, D0 - over, drop), P(L0 - over, D1 + over, drop), P(lc - ridge, mid, h + drop)]);
    quad([P(L1 + over, D0 - over, drop), P(L1 + over, D1 + over, drop), P(lc + ridge, mid, h + drop)]);
  } else {
    // Gable ends in the wall colour, on the wall line.
    const gh = ((D1 - D0) / 2) * tan;
    for (const L of [L0, L1]) {
      const q = [P(L, D0, 0), P(L, D1, 0), P(L, mid, gh)];
      m.face(q, plan.colors.wall, outward(q));
      faces.push({ points: q, out: outward(q), gable: true });
    }
  }
  // A chimney through the roof.
  const rng = new Rng(plan.seed).fork('chimney');
  const cl = lc + (L1 - L0) * rng.range(-0.25, 0.25);
  const cd = mid + (D1 - D0) * rng.range(-0.15, 0.15);
  const base = P(cl, cd, 0);
  const top = h + s.roof.chimney.above;
  const cs = s.roof.chimney.size / 2;
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const o = v3(dx, 0, dz);
    const side = v3(-dz, 0, dx);
    const c = (k: number, y: number) => base.clone().addScaledVector(o, cs).addScaledVector(side, cs * k).setY(base.y + y);
    m.face([c(-1, 0), c(1, 0), c(1, top), c(-1, top)], s.types.house.trims[0], o);
  }
  m.face([-1, 1].flatMap((a) => [-1, 1].map((b) => base.clone().add(v3(a * cs, top, b * cs * a)))), s.types.house.trims[0], UP);
  return corners;
}

function flatRoof(plan: BuildingPlan, m: Mesher, ground: number, s: BuildingSettings, rng: Rng): void {
  const { outline, hole } = plan.footprint;
  flat(m, outline, hole, ground + plan.height + 0.05, plan.colors.roof);
  const p = s.parapet;
  for (const [ring, sign] of [[outline, 1], ...(hole ? [[hole, -1]] : [])] as [Point[], number][])
    ring.forEach((a, i) => {
      const f = new Facade(a, ring[(i + 1) % ring.length], sign, ground);
      f.box(m, 0, f.length, plan.height, plan.height + p.height, -p.thickness, 0.05, plan.colors.trim, true);
    });
  const RB = s.roof.boxes;
  if (plan.storeys < RB.from) return;
  // Plant rooms and stair houses, inside the outline.
  const f = plan.frame;
  const local = outline.map((q) => toLocal(f, q));
  const [sMin, sMax] = [Math.min(...local.map((q) => q[0])), Math.max(...local.map((q) => q[0]))];
  const [tMin, tMax] = [Math.min(...local.map((q) => q[1])), Math.max(...local.map((q) => q[1]))];
  const boxes = rng.int(...RB.count);
  for (let b = 0; b < boxes; b++) {
    const w = rng.range(...RB.width);
    const d = rng.range(...RB.depth);
    const h = rng.range(...RB.height);
    const cs = rng.range(sMin + w, sMax - w);
    const ct = rng.range(tMin + d, tMax - d);
    const corners: Point[] = [toWorld(f, cs - w / 2, ct - d / 2), toWorld(f, cs + w / 2, ct - d / 2), toWorld(f, cs + w / 2, ct + d / 2), toWorld(f, cs - w / 2, ct + d / 2)];
    const ok = (q: Point) => outlineContains(outline, q, 1.2) && !(hole && outlineContains(hole, q, -1.2));
    if (!corners.every(ok) || !ok(lerp(corners[0], corners[2], 0.5))) continue;
    const y0 = ground + plan.height + 0.05;
    corners.forEach((a, i) => {
      const fc = new Facade(a, corners[(i + 1) % 4], positiveSign(corners), ground);
      fc.box(m, 0, fc.length, plan.height + 0.05, plan.height + 0.05 + h, -0.01, 0, s.types.office.trims[0]);
    });
    flat(m, positiveRing(corners), null, y0 + h, s.types.office.trims[0]);
  }
}

/** Inside the polygon and at least `margin` from its sides (negative: up to that far outside). */
function outlineContains(p: Point[], q: Point, margin: number): boolean {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const a = p[i];
    const b = p[j];
    if (a[1] > q[1] !== b[1] > q[1] && q[0] < ((b[0] - a[0]) * (q[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  const near = p.some((a, i) => {
    const b = p[(i + 1) % p.length];
    const l2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 || 1;
    const k = Math.min(1, Math.max(0, ((q[0] - a[0]) * (b[0] - a[0]) + (q[1] - a[1]) * (b[1] - a[1])) / l2));
    return dist(q, lerp(a, b, k)) < Math.abs(margin);
  });
  return margin >= 0 ? inside && !near : inside || near;
}

const signedArea = (p: Point[]) => p.reduce((s, a, i) => s + a[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * a[1], 0) / 2;
const positiveSign = (p: Point[]) => (signedArea(p) >= 0 ? 1 : -1);
const positiveRing = (p: Point[]) => (signedArea(p) >= 0 ? p : p.slice().reverse());

/** All the triangles and panes of one building, standing on ground height `ground`. */
export function buildBuilding(plan: BuildingPlan, s: BuildingSettings, ground: number): BuildingParts {
  const parts: BuildingParts = { base: new Mesher(), detail: new Mesher(), panes: [], roof: null, roofFaces: [] };
  const rng = new Rng(plan.seed);
  const { outline, hole, sides } = plan.footprint;
  const curtainWall = s.types[plan.type].facade === 'curtain';
  const wallColor = curtainWall ? s.core : plan.colors.wall;
  const rings: [Point[], number, boolean][] = [[outline, 1, false], ...(hole ? [[hole, -1, true] as [Point[], number, boolean]] : [])];
  for (const [ring, sign, isHole] of rings)
    ring.forEach((a, i) => {
      const f = new Facade(a, ring[(i + 1) % ring.length], sign, ground);
      if (f.length < 0.05) return;
      parts.base.face([f.at(0, 0, 0), f.at(f.length, 0, 0), f.at(f.length, plan.height, 0), f.at(0, plan.height, 0)], wallColor, f.out);
      const side: Side = isHole ? 'plain' : sides[i];
      const door = doorOn(plan, f, i, isHole);
      if (curtainWall) curtain(plan, f, side, door, parts, s);
      else punched(plan, f, side, door, parts, s, rng.fork(`${isHole ? 'h' : 'o'}${i}`));
    });
  if (plan.roof === 'flat') flatRoof(plan, parts.base, ground, s, rng.fork('roof'));
  else {
    flat(parts.base, outline, null, ground + plan.height, plan.colors.trim);
    parts.roof = pitchedRoof(plan, parts.base, ground, s, parts.roofFaces);
  }
  return parts;
}
