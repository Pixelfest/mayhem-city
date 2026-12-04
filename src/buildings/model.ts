/**
 * Turns a building plan into triangles: walls, floor bands, pillars, balconies, galleries, timber,
 * shutters, awnings, roofs and dormers (`base`, always drawn), window frames, sills and door frames
 * (`detail`, near only), and the glass panes (instances, so a single pane can break). What a
 * facade is made of comes from the building's look (its style, drawn for it: `plan.look`).
 * Faces that are always hidden (where a frame's post meets its top bar or sill) are left out.
 * Everything is flat-shaded vertex colour.
 */
import * as THREE from 'three';
import { contains, dist, lerp, type Point } from '../core/geometry2d';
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

  /**
   * A box against the wall whose top and bottom are hidden (by what it stands on and carries):
   * front and sides only. A side may reach higher (`top0`, `top1`) to close the end of what it carries.
   */
  post(m: Mesher, s0: number, s1: number, y0: number, y1: number, o0: number, o1: number, color: number, top0 = y1, top1 = y1): void {
    const c = (s: number, y: number, o: number) => this.at(s, y, o);
    const along = this.along;
    m.face([c(s0, y0, o1), c(s1, y0, o1), c(s1, y1, o1), c(s0, y1, o1)], color, this.out);
    m.face([c(s0, y0, o0), c(s0, top0, o0), c(s0, top0, o1), c(s0, y0, o1)], color, along.clone().negate());
    m.face([c(s1, y0, o0), c(s1, top1, o0), c(s1, top1, o1), c(s1, y0, o1)], color, along);
  }

  /** A box against the wall whose ends are hidden (by the posts it rests on): front, top and bottom. */
  rail(m: Mesher, s0: number, s1: number, y0: number, y1: number, o0: number, o1: number, color: number): void {
    const c = (s: number, y: number, o: number) => this.at(s, y, o);
    m.face([c(s0, y0, o1), c(s1, y0, o1), c(s1, y1, o1), c(s0, y1, o1)], color, this.out);
    m.face([c(s0, y1, o0), c(s1, y1, o0), c(s1, y1, o1), c(s0, y1, o1)], color, UP);
    m.face([c(s0, y0, o0), c(s1, y0, o0), c(s1, y0, o1), c(s0, y0, o1)], color, DOWN);
  }

  /** A beam `w` wide from (s0, y0) to (s1, y1) on the wall, standing `d` out: its front and long sides (the ends go into posts and rails). */
  beam(m: Mesher, s0: number, y0: number, s1: number, y1: number, w: number, d: number, color: number): void {
    const l = Math.hypot(s1 - s0, y1 - y0) || 1;
    const ns = (-(y1 - y0) / l) * (w / 2);
    const ny = ((s1 - s0) / l) * (w / 2);
    const a = (k: number, o: number) => this.at(s0 + ns * k, y0 + ny * k, o);
    const b = (k: number, o: number) => this.at(s1 + ns * k, y1 + ny * k, o);
    m.face([a(-1, d), b(-1, d), b(1, d), a(1, d)], color, this.out);
    for (const k of [-1, 1]) {
      const side = this.along.multiplyScalar(ns * k).add(new THREE.Vector3(0, ny * k, 0));
      m.face([a(k, 0), b(k, 0), b(k, d), a(k, d)], color, side);
    }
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

/**
 * A frame round `group` windows side by side (`w` wide each, a mullion apart) from `y0` up `h`, and
 * its sill: one top bar, one sill, a post at each end and a mullion between windows. 28 triangles
 * for a single window (40 when every part was a whole box), 6 more per extra window of a group. `o`: how far
 * out the wall it stands on is (a bay window's front); `fr`: the frame's width.
 */
function windowFrame(f: Facade, m: Mesher, c: number, y0: number, w: number, h: number, s: BuildingSettings, color: number, group = 1, o = 0, fr = s.window.frame): void {
  const { out, mullion } = s.window;
  const half = (group * w + (group - 1) * mullion) / 2;
  const [l, r] = [c - half, c + half];
  f.rail(m, l - fr, r + fr, y0 + h, y0 + h + fr, o, o + out, color);
  f.post(m, l - fr, l, y0, y0 + h, o, o + out, color, y0 + h + fr);
  f.post(m, r, r + fr, y0, y0 + h, o, o + out, color, y0 + h, y0 + h + fr);
  for (let k = 1; k < group; k++) {
    const x = l + k * (w + mullion);
    f.post(m, x - mullion, x, y0, y0 + h, o, o + out, color);
  }
  f.box(m, l - fr - 0.05, r + fr + 0.05, y0 - 0.1, y0, o, o + out + 0.12, color);
}

function pane(f: Facade, panes: Pane[], c: number, y0: number, w: number, h: number, o = 0): void {
  panes.push({ centre: f.at(c, y0 + h / 2, o + 0.025), normal: f.out, along: f.along, width: w, height: h });
}

/** `group` panes side by side in one frame (see windowFrame). */
function windows(f: Facade, parts: BuildingParts, c: number, y0: number, w: number, h: number, s: BuildingSettings, color: number, group: number, o = 0, fr = s.window.frame): void {
  const half = (group * w + (group - 1) * s.window.mullion) / 2;
  for (let k = 0; k < group; k++) pane(f, parts.panes, c - half + w / 2 + k * (w + s.window.mullion), y0, w, h, o);
  windowFrame(f, parts.detail, c, y0, w, h, s, color, group, o, fr);
}

/** Where along this side the door is, if it is on it. */
function doorOn(plan: BuildingPlan, f: Facade, index: number, hole: boolean): number | null {
  if (hole || plan.door.side !== index) return null;
  return (plan.door.x - f.a[0]) * f.e[0] + (plan.door.z - f.a[1]) * f.e[1];
}

/** The bottom of storey k (the ground floor is 0). */
const floorY = (plan: BuildingPlan, k: number) => (k === 0 ? 0 : plan.groundFloorHeight + (k - 1) * plan.floorHeight);

/** The entrance of a glass facade: a dark door and a canopy over it. */
function entrance(plan: BuildingPlan, f: Facade, c: number, parts: BuildingParts, s: BuildingSettings): void {
  const E = s.entrance;
  f.box(parts.base, c - E.width / 2, c + E.width / 2, 0, E.height, 0, 0.06, s.core);
  f.box(parts.detail, c - E.width / 2 - 0.1, c + E.width / 2 + 0.1, E.height, E.height + 0.15, 0, 0.12, plan.colors.trim);
  f.box(parts.base, c - E.canopyWidth / 2, c + E.canopyWidth / 2, E.canopyHeight, E.canopyHeight + 0.3, 0, E.canopyDepth, plan.colors.trim);
}

/** Glass between pillars (or fins) and floor bands; a pane may span several bays. */
function curtain(plan: BuildingPlan, f: Facade, side: Side, door: number | null, parts: BuildingParts, s: BuildingSettings): void {
  const { base, panes } = parts;
  const L = plan.look;
  const n = Math.max(1, Math.round(f.length / L.pillarBay));
  const step = f.length / n;
  const wall = plan.colors.wall;
  for (let i = 0; i <= n; i++) f.box(base, i * step - L.pillar / 2, i * step + L.pillar / 2, 0, plan.height, 0, L.pillarDepth, wall);
  for (let k = 1; k < plan.storeys; k++) {
    const y = floorY(plan, k);
    f.box(base, 0, f.length, y - 0.25, y - 0.25 + L.band, 0, L.bandDepth, wall);
  }
  if (side === 'party') return;
  const doorBay = door === null ? -1 : Math.min(n - 1, Math.max(0, Math.floor(door / step)));
  for (let k = 0; k < plan.storeys; k++) {
    const y0 = k === 0 ? 0.15 : floorY(plan, k) - 0.25 + L.band + 0.05;
    const h = k === 0 ? plan.groundFloorHeight - 0.5 : plan.floorHeight - L.band - 0.1;
    for (let i = 0; i < n; ) {
      if (k === 0 && i === doorBay) {
        entrance(plan, f, (i + 0.5) * step, parts, s);
        i++;
        continue;
      }
      let j = i + 1;
      while (j < n && j - i < L.span && !(k === 0 && j === doorBay)) j++;
      pane(f, panes, ((i + j) / 2) * step, y0, (j - i) * step - L.pillar - 0.1, h);
      i = j;
    }
  }
}

/** Glass from `a` to `b` along the wall, cut into equal panes no wider than the look's `span`, with mullions between. */
function glassRun(plan: BuildingPlan, f: Facade, parts: BuildingParts, a: number, b: number, y0: number, y1: number, s: BuildingSettings): void {
  const w = b - a;
  if (w < 0.6 || y1 - y0 < 0.5) return;
  const m = Math.ceil(w / plan.look.span);
  const pw = w / m;
  const mu = s.ribbon.mullion;
  for (let q = 0; q < m; q++) {
    pane(f, parts.panes, a + (q + 0.5) * pw, y0, pw - mu, y1 - y0);
    if (q > 0) f.post(parts.detail, a + q * pw - mu / 2, a + q * pw + mu / 2, y0, y1, 0, s.window.out, plan.colors.frame);
  }
}

/** A band of glass along every storey between spandrels, posts at the corners. */
function ribbon(plan: BuildingPlan, f: Facade, side: Side, door: number | null, parts: BuildingParts, s: BuildingSettings): void {
  const { base } = parts;
  const L = plan.look;
  const wall = plan.colors.wall;
  const p = Math.min(L.pillar, f.length / 4);
  const top = plan.height - s.ribbon.top;
  f.box(base, 0, p, 0, plan.height, 0, L.bandDepth, wall);
  f.box(base, f.length - p, f.length, 0, plan.height, 0, L.bandDepth, wall);
  for (let k = 1; k < plan.storeys; k++) {
    const y = floorY(plan, k) - 0.3;
    f.box(base, p, f.length - p, y, y + L.band, 0, L.bandDepth, wall);
  }
  f.box(base, p, f.length - p, top, plan.height, 0, L.bandDepth, wall);
  if (side === 'party') return;
  for (let k = 0; k < plan.storeys; k++) {
    const y0 = k === 0 ? 0.15 : floorY(plan, k) - 0.3 + L.band;
    const y1 = k + 1 < plan.storeys ? floorY(plan, k + 1) - 0.3 : top;
    if (k === 0 && door !== null) {
      const E = s.entrance;
      entrance(plan, f, door, parts, s);
      glassRun(plan, f, parts, p, door - E.width / 2 - 0.3, y0, Math.min(y1, E.canopyHeight - 0.1), s);
      glassRun(plan, f, parts, door + E.width / 2 + 0.3, f.length - p, y0, Math.min(y1, E.canopyHeight - 0.1), s);
    } else glassRun(plan, f, parts, p, f.length - p, y0, y1, s);
  }
}

/** Windows in a wall, on a grid of bays, with whatever the look adds: bands, timber, shutters, bay windows, balconies, galleries. */
function punched(plan: BuildingPlan, f: Facade, side: Side, door: number | null, parts: BuildingParts, s: BuildingSettings, rng: Rng): void {
  const { base, detail, panes } = parts;
  const L = plan.look;
  const C = plan.colors;
  const F = s.features;
  const g = plan.groundFloorHeight;
  const len = f.length;
  // What stands out of the wall stops under a pitched roof's eaves (it would poke through them).
  const slope = plan.roof === 'flat' ? 0 : Math.tan((plan.roofPitch * Math.PI) / 180);
  const under = (out: number) => plan.height - out * slope - 0.02;
  // A band between the ground floor and the rest, at every floor if the look has them, and a plinth.
  if (plan.storeys > 1) f.box(base, 0, len, g - s.band.height, g, 0, s.band.depth, C.trim);
  if (L.floorBands) for (let k = 2; k < plan.storeys; k++) f.box(base, 0, len, floorY(plan, k) - F.floorBand.height, floorY(plan, k), 0, F.floorBand.depth, C.trim);
  f.box(base, 0, len, 0, s.plinth.height, 0, s.plinth.depth, C.trim);
  if (L.quoins > 0 && len > 2 * L.quoins + 1) {
    f.post(base, 0, L.quoins, s.plinth.height, under(F.quoin), 0, F.quoin, C.trim);
    f.post(base, len - L.quoins, len, s.plinth.height, under(F.quoin), 0, F.quoin, C.trim);
  }
  if (L.cornice > 0) {
    // Under eaves: no deeper than the roof reaches out.
    const d = plan.roof === 'flat' ? L.cornice : Math.min(L.cornice, L.overhang - 0.05);
    if (d > 0.05) f.box(base, -d, len + d, under(d) - F.cornice, under(d), 0, d, C.trim);
  }
  if (side === 'party' || len < s.minFacade) return;

  let n = Math.max(1, Math.floor((len - 0.6) / L.bay));
  if (L.centreDoor && door !== null && n % 2 === 0) n = Math.max(1, n - 1);
  const step = len / n;
  // Windows per bay share a frame; fewer of them where the bay is narrow.
  const fr = L.surround || s.window.frame;
  const frame = L.surround ? C.trim : C.frame;
  const room = step - 0.5 - 2 * fr;
  let group = L.group;
  const widthFor = (k: number) => Math.min(L.windowWidth, (room - (k - 1) * s.window.mullion) / k);
  while (group > 1 && widthFor(group) < 0.45) group--;
  const ww = widthFor(group);
  const total = group * ww + (group - 1) * s.window.mullion;
  // On a street every column has windows; elsewhere only a share of them.
  const cols = Array.from({ length: n }, () => side === 'street' || rng.chance(L.plainWindows));
  const has = (i: number, k: number) => cols[i] && (!L.stagger || (i + k) % 2 === 0);
  const doorBay = door === null ? -1 : Math.min(n - 1, Math.max(0, Math.floor(door / step)));
  const street = side === 'street';
  const heightAt = (k: number, sill: number) => Math.min(L.windowHeight, (k === 0 ? g : plan.floorHeight) - sill - 0.35);
  const shutters = (c: number, y0: number, h: number) => {
    if (!L.shutters || !street) return;
    const sw = Math.min(F.shutter.width, total / 2);
    if (total / 2 + fr + sw + 0.05 > step / 2) return;
    for (const k of [-1, 1]) {
      const x = c + k * (total / 2 + fr + 0.02 + sw / 2);
      f.box(base, x - sw / 2, x + sw / 2, y0, y0 + h, 0, F.shutter.depth, C.accent);
    }
  };
  const T = F.timber;
  const brace = (i: number, k: number) => {
    if (!L.timber) return;
    const y0 = floorY(plan, k) + (k === 0 ? s.plinth.height + T.rail : 0);
    const y1 = k + 1 < plan.storeys ? floorY(plan, k + 1) - s.band.height : under(T.depth) - T.rail;
    const flip = (i + k) % 2 ? -1 : 1;
    const [a, b] = [i * step + T.beam, (i + 1) * step - T.beam];
    f.beam(base, flip > 0 ? a : b, y0, flip > 0 ? b : a, y1, T.beam, T.depth, C.trim);
  };

  // Half-timbering: posts at the bays' edges, rails at the foot, the floors and the top.
  if (L.timber) {
    for (let i = 0; i <= n; i++) {
      const x = Math.min(len - T.beam, Math.max(0, i * step - T.beam / 2));
      f.post(base, x, x + T.beam, s.plinth.height, under(T.depth), 0, T.depth, C.trim);
    }
    f.box(base, 0, len, s.plinth.height, s.plinth.height + T.rail, 0, T.depth, C.trim);
    f.box(base, 0, len, under(T.depth) - T.rail, under(T.depth), 0, T.depth, C.trim);
  }

  // Ground floor: shops on the street, otherwise windows; the door replaces the nearest bay.
  if (door !== null) {
    const { width: dw, height: dh, canopyDepth } = s.door;
    const sill = s.plinth.height;
    f.box(base, door - dw / 2, door + dw / 2, sill, sill + dh, 0, 0.05, plan.shops ? s.core : C.accent);
    windowFrame(f, detail, door, sill, dw, dh, s, frame);
    f.box(base, door - dw, door + dw, sill + dh + 0.35, sill + dh + 0.5, 0, canopyDepth, C.trim);
  }
  const erker = L.bayWindow && door !== null && n > 1 ? (doorBay + 1 < n ? doorBay + 1 : doorBay - 1) : -1;
  if (plan.shops && street) {
    const m = Math.max(1, Math.floor(len / s.shop.bay));
    const sb = len / m;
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
      if (i === erker) {
        // A bay window: a box out of the wall with a row of windows in its front and a flat top.
        const B = F.bayWindow;
        const ew = Math.min(B.width, step - 0.4);
        const top = Math.min(g - 0.3, L.sill + heightAt(0, L.sill) + 0.4);
        f.box(base, c - ew / 2, c + ew / 2, 0, top, 0, B.depth, C.wall);
        f.box(base, c - ew / 2 - 0.1, c + ew / 2 + 0.1, top, top + 0.2, 0, B.depth + 0.12, C.trim);
        const k = Math.max(2, group);
        const w = (ew - 0.5 - (k - 1) * s.window.mullion) / k;
        windows(f, parts, c, L.sill, w, top - L.sill - 0.3, s, frame, k, B.depth);
        continue;
      }
      if (!has(i, 0)) {
        brace(i, 0);
        continue;
      }
      const h = heightAt(0, L.sill);
      windows(f, parts, c, L.sill, ww, h, s, frame, group, 0, fr);
      shutters(c, L.sill, h);
    }

  // Upper floors. On the street side: galleries or strip balconies along the storey, or balconies,
  // and a tall stair window over a portiek door.
  const run = street && plan.storeys > 1 ? (L.gallery ? F.gallery : L.balcony === 'strip' ? { depth: F.strip.depth, slab: F.strip.slab, balustrade: F.strip.railing } : null) : null;
  const stair = L.stairBay && street && door !== null;
  const B = s.balcony;
  for (let k = 1; k < plan.storeys; k++) {
    const y = floorY(plan, k);
    if (run) {
      f.box(base, 0, len, y - run.slab, y, 0, run.depth, C.trim);
      f.box(base, 0, len, y, y + run.balustrade, run.depth - 0.1, run.depth, C.trim, true);
      // Closed at both ends.
      f.box(base, 0, 0.1, y, y + run.balustrade, 0, run.depth - 0.1, C.trim, true);
      f.box(base, len - 0.1, len, y, y + run.balustrade, 0, run.depth - 0.1, C.trim, true);
    }
    for (let i = 0; i < n; i++) {
      const c = (i + 0.5) * step;
      if (stair && i === doorBay) continue;
      if (L.gallery && street && i % F.gallery.doorEvery === 0) {
        f.box(base, c - s.door.width / 2, c + s.door.width / 2, y, y + s.door.height, 0, 0.05, C.accent);
        continue;
      }
      if (!L.gallery && L.balcony === 'slab' && street && i % 2 === 1 && step >= B.width) {
        pane(f, panes, c, y + 0.05, B.doorWidth, B.doorHeight);
        windowFrame(f, detail, c, y + 0.05, B.doorWidth, B.doorHeight, s, frame);
        const bw = Math.min(B.width, step - 0.3) / 2;
        f.box(base, c - bw, c + bw, y - B.slab, y, 0, B.depth, C.trim);
        f.box(base, c - bw, c + bw, y, y + B.railing, B.depth - 0.07, B.depth, C.trim, true);
        f.box(base, c - bw, c - bw + 0.07, y, y + B.railing, 0, B.depth - 0.07, C.trim, true);
        f.box(base, c + bw - 0.07, c + bw, y, y + B.railing, 0, B.depth - 0.07, C.trim, true);
        continue;
      }
      if (!has(i, k)) {
        brace(i, k);
        continue;
      }
      if (street && !L.gallery && (L.balcony === 'strip' || L.balcony === 'french')) {
        // Tall windows to the balcony, or behind a railing.
        const h = Math.min(B.doorHeight, plan.floorHeight - 0.45);
        windows(f, parts, c, y + 0.05, ww, h, s, frame, group, 0, fr);
        if (L.balcony === 'french') f.box(detail, c - total / 2 - fr, c + total / 2 + fr, y + 0.05, y + F.french.railing, s.window.out, s.window.out + F.french.depth, C.frame, true);
        continue;
      }
      const h = heightAt(k, L.sill);
      windows(f, parts, c, y + L.sill, ww, h, s, frame, group, 0, fr);
      shutters(c, y + L.sill, h);
    }
  }
  if (stair && plan.storeys > 1) {
    const y0 = g + 0.4;
    windows(f, parts, door!, y0, F.stair.width, plan.height - 0.6 - y0, s, frame, 1, 0, fr);
  }
}

/** A wall face, in bands of the trim colour every `stripes` metres when the look has them (marl in brick). */
function wallFace(plan: BuildingPlan, f: Facade, m: Mesher, color: number, s: BuildingSettings): void {
  const quad = (y0: number, y1: number, c: number) => m.face([f.at(0, y0, 0), f.at(f.length, y0, 0), f.at(f.length, y1, 0), f.at(0, y1, 0)], c, f.out);
  const every = plan.look.facade === 'punched' ? plan.look.stripes : 0;
  if (every <= 0) return quad(0, plan.height, color);
  let y = 0;
  for (let b = every; b + s.features.stripe < plan.height - 0.3; b += every) {
    quad(y, b, color);
    quad(b, b + s.features.stripe, plan.colors.trim);
    y = b + s.features.stripe;
  }
  quad(y, plan.height, color);
}

/** Triangulated polygon (with an optional hole) lying flat at height y, facing up. */
function flat(m: Mesher, outline: Point[], hole: Point[] | null, y: number, color: number): void {
  const shape = outline.map(([x, z]) => new THREE.Vector2(x, z));
  const holes = hole ? [hole.map(([x, z]) => new THREE.Vector2(x, z))] : [];
  const all = [...outline, ...(hole ?? [])];
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(shape, holes)) m.face([all[i], all[j], all[k]].map(([x, z]) => v3(x, y, z)), color, UP);
}

/** The corners without repeats (a hip roof's faces lose a corner, a gable roof's too). */
function dedupe(q: THREE.Vector3[]): THREE.Vector3[] {
  return q.filter((v, i) => v.distanceTo(q[(i + 1) % q.length]) > 1e-4);
}

/**
 * A pitched roof on a plain rectangle: gable, hip, or half-hipped (a gable with a small hip at its
 * top), with a chimney, dormers on the street side and a window in a high gable. Every roof is one
 * shape: the hip starts at height `hs` (the eaves for a hip roof, the ridge for a gable).
 */
function pitchedRoof(plan: BuildingPlan, parts: BuildingParts, ground: number, s: BuildingSettings): THREE.Vector3[] {
  const m = parts.base;
  const faces = parts.roofFaces;
  const r = plan.rect!;
  const f = plan.frame;
  const L = plan.look;
  const over = L.overhang;
  // Ridge along the street (the s axis), into the lot, or along the longer side.
  const alongS = L.ridge === 'street' ? true : L.ridge === 'deep' ? false : r.s1 - r.s0 >= r.t1 - r.t0;
  const P = (a: number, b: number, y: number) => {
    const [x, z] = alongS ? toWorld(f, a, b) : toWorld(f, b, a);
    return v3(x, ground + plan.height + y, z);
  };
  const [L0, L1, D0, D1] = alongS ? [r.s0, r.s1, r.t0, r.t1] : [r.t0, r.t1, r.s0, r.s1];
  const mid = (D0 + D1) / 2;
  const tan = Math.tan((plan.roofPitch * Math.PI) / 180);
  const drop = -over * tan;
  const h = ((D1 - D0) / 2) * tan;
  const hs = plan.roof === 'gable' ? h : plan.roof === 'hip' ? drop : h * (1 - L.hipShare);
  const dh = (h - hs) / tan;
  const run = Math.min(dh, (L1 - L0) / 2 + over);
  const [Lm, Lp] = [L0 - over, L1 + over];
  const lc = (L0 + L1) / 2;
  const color = plan.colors.roof;
  const corners: THREE.Vector3[] = [];
  const centre = P(lc, mid, 0);
  const outward = (q: THREE.Vector3[]) => q.reduce((a, b) => a.add(b), v3(0, 0, 0)).divideScalar(q.length).sub(centre).setY(0.5);
  const roofFace = (q: THREE.Vector3[]) => {
    q = dedupe(q);
    if (q.length < 3) return;
    corners.push(...q);
    m.face(q, color, outward(q));
    faces.push({ points: q, out: outward(q), gable: false });
  };
  for (const [De, Dh] of [[D0 - over, mid - dh], [D1 + over, mid + dh]]) roofFace([P(Lm, De, drop), P(Lp, De, drop), P(Lp, Dh, hs), P(Lp - run, mid, h), P(Lm + run, mid, h), P(Lm, Dh, hs)]);
  if (run > 1e-3) {
    roofFace([P(Lm, mid - dh, hs), P(Lm, mid + dh, hs), P(Lm + run, mid, h)]);
    roofFace([P(Lp, mid - dh, hs), P(Lp, mid + dh, hs), P(Lp - run, mid, h)]);
  }
  thicken(faces.filter((x) => !x.gable), m, s.damage.roofThickness, s.roof.soffit, color);
  if (hs > 1e-3) {
    // Gable ends in the wall colour, on the wall line, up to where the hip starts.
    for (const end of [L0, L1]) {
      const q = dedupe([P(end, D0, 0), P(end, D1, 0), P(end, mid + dh, hs), P(end, mid - dh, hs)]);
      m.face(q, plan.colors.wall, outward(q));
      faces.push({ points: q, out: outward(q), gable: true });
      // A window in a gable high enough for an attic.
      const W = s.features.gable;
      if (hs < Math.max(W.from, W.sill + W.height + 0.3)) continue;
      const fc = gableFacade(P(end, D0, 0), P(end, D1, 0), centre, ground);
      const half = Math.min(W.width / 2, (D1 - D0) / 2 - (W.sill + W.height) / tan - 0.3);
      if (half > 0.25) windows(fc, parts, fc.length / 2, plan.height + W.sill, half * 2, W.height, s, plan.colors.frame, 1);
    }
  }
  const rng = new Rng(plan.seed).fork('chimney');
  if (L.chimney) {
    const cl = lc + (L1 - L0) * rng.range(-0.25, 0.25);
    const cd = mid + (D1 - D0) * rng.range(-0.15, 0.15);
    const base = P(cl, cd, 0);
    const top = h + s.roof.chimney.above;
    const cs = s.roof.chimney.size / 2;
    const cc = s.roof.chimney.color;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const o = v3(dx, 0, dz);
      const side = v3(-dz, 0, dx);
      const c = (k: number, y: number) => base.clone().addScaledVector(o, cs).addScaledVector(side, cs * k).setY(base.y + y);
      m.face([c(-1, 0), c(1, 0), c(1, top), c(-1, top)], cc, o);
    }
    m.face([-1, 1].flatMap((a) => [-1, 1].map((b) => base.clone().add(v3(a * cs, top, b * cs * a)))), cc, UP);
  }
  if (L.dormers > 0 && alongS) dormers(plan, parts, ground, s, { P, L0, L1, Lm, D0, mid, tan, h, hs, run }, rng.fork('dormers'));
  return corners;
}

/**
 * Gives roof faces their thickness: an underside `t` below each face, and an edge along every side
 * no other face shares (eaves, verges, the foot of a half-hip), so a roof seen from below or from the
 * side is solid, not a sheet that disappears.
 */
function thicken(faces: { points: THREE.Vector3[]; out: THREE.Vector3 }[], m: Mesher, t: number, under: number, edge: number): void {
  const key = (a: THREE.Vector3, b: THREE.Vector3) => [a, b].map((v) => `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`).sort().join('|');
  const count = new Map<string, number>();
  for (const f of faces) f.points.forEach((a, i) => count.set(key(a, f.points[(i + 1) % f.points.length]), (count.get(key(a, f.points[(i + 1) % f.points.length])) ?? 0) + 1));
  for (const f of faces) {
    const q = f.points;
    const n = q[1].clone().sub(q[0]).cross(q[2].clone().sub(q[0])).normalize();
    if (n.dot(f.out) < 0) n.negate();
    const low = q.map((v) => v.clone().addScaledVector(n, -t));
    m.face(low, under, n.clone().negate());
    const mid = q.reduce((a, b) => a.add(b), v3(0, 0, 0)).divideScalar(q.length);
    q.forEach((a, i) => {
      const b = q[(i + 1) % q.length];
      if ((count.get(key(a, b)) ?? 0) > 1) return;
      const out = a.clone().add(b).multiplyScalar(0.5).sub(mid);
      m.face([a, b, low[(i + 1) % q.length], low[i]], edge, out);
    });
  }
}

/** A facade along a gable's foot from a to b, facing away from the roof's middle. */
function gableFacade(a: THREE.Vector3, b: THREE.Vector3, centre: THREE.Vector3, ground: number): Facade {
  const fc = new Facade([a.x, a.z], [b.x, b.z], 1, ground);
  return (centre.x - a.x) * fc.n[0] + (centre.z - a.z) * fc.n[1] > 0 ? new Facade([a.x, a.z], [b.x, b.z], -1, ground) : fc;
}

interface RoofFrame {
  P: (a: number, b: number, y: number) => THREE.Vector3;
  L0: number;
  L1: number;
  Lm: number;
  D0: number;
  mid: number;
  tan: number;
  h: number;
  hs: number;
  run: number;
}

/** Flat-topped dormers on the front roof face: a window front, two cheeks, a top. */
function dormers(plan: BuildingPlan, parts: BuildingParts, ground: number, s: BuildingSettings, R: RoofFrame, rng: Rng): void {
  const D = s.features.dormer;
  const { P, L0, L1, Lm, D0, mid, tan, h, hs, run } = R;
  const yb = D.setBack * tan;
  const yt = yb + D.height;
  if (yt > h - 0.4) return;
  const back = D0 + yt / tan;
  if (back > mid - 0.2) return;
  // Where the face is wide enough at the dormer's top (a hip narrows it).
  const inset = yt > hs && run > 0 ? Lm + (run * (yt - hs)) / Math.max(1e-3, h - hs) - L0 : 0;
  const lo = L0 + Math.max(0, inset) + D.gap;
  const hi = L1 - Math.max(0, inset) - D.gap;
  const w = rng.range(...D.width);
  const count = Math.min(plan.look.dormers, Math.floor((hi - lo + D.gap) / (w + D.gap)));
  if (count < 1) return;
  const m = parts.base;
  const bf = D0 + D.setBack;
  const front = P(0, bf - 1, 0).sub(P(0, bf, 0));
  const e = 0.1;
  for (let q = 0; q < count; q++) {
    const c = lo + ((hi - lo) * (q + 0.5)) / count;
    const [l0, l1] = [c - w / 2, c + w / 2];
    m.face([P(l0, bf, yb), P(l1, bf, yb), P(l1, bf, yt), P(l0, bf, yt)], D.body, front);
    m.face([P(l0, bf, yb), P(l0, bf, yt), P(l0, back, yt)], D.body, P(l0 - 1, bf, 0).sub(P(l0, bf, 0)));
    m.face([P(l1, bf, yb), P(l1, bf, yt), P(l1, back, yt)], D.body, P(l1 + 1, bf, 0).sub(P(l1, bf, 0)));
    const t = D.top;
    m.face([P(l0 - e, bf - e, yt), P(l1 + e, bf - e, yt), P(l1 + e, bf - e, yt + t), P(l0 - e, bf - e, yt + t)], plan.colors.trim, front);
    m.face([P(l0 - e, bf - e, yt + t), P(l1 + e, bf - e, yt + t), P(l1 + e, back, yt + t), P(l0 - e, back, yt + t)], D.roof, UP);
    // The window: on a facade along the dormer's front.
    const a = P(l0, bf, 0);
    const b = P(l1, bf, 0);
    let fc = new Facade([a.x, a.z], [b.x, b.z], 1, ground);
    if (fc.out.dot(front) < 0) fc = new Facade([a.x, a.z], [b.x, b.z], -1, ground);
    windows(fc, parts, w / 2, plan.height + yb + 0.25, w - 0.5, D.height - 0.5, s, plan.colors.frame, 1);
  }
}

function flatRoof(plan: BuildingPlan, m: Mesher, ground: number, s: BuildingSettings, rng: Rng): void {
  const { outline, hole } = plan.footprint;
  flat(m, outline, hole, ground + plan.height + 0.05, plan.colors.roof);
  const p = s.parapet;
  const over = plan.look.overhang;
  for (const [ring, sign] of [[outline, 1], ...(hole ? [[hole, -1]] : [])] as [Point[], number][])
    ring.forEach((a, i) => {
      const f = new Facade(a, ring[(i + 1) % ring.length], sign, ground);
      if (over > 0 && sign > 0) {
        // A roof slab reaching out past the walls (past the corners where they turn outwards).
        const convex = (k: number) => {
          const q = ring[k];
          const prev = new Facade(ring[(k - 1 + ring.length) % ring.length], q, 1, ground);
          const next = new Facade(q, ring[(k + 1) % ring.length], 1, ground);
          return !contains(ring, [q[0] + (prev.n[0] + next.n[0]) * 0.05, q[1] + (prev.n[1] + next.n[1]) * 0.05]);
        };
        const s0 = convex(i) ? -over : 0;
        const s1 = convex((i + 1) % ring.length) ? f.length + over : f.length;
        f.box(m, s0, s1, plan.height - 0.05, plan.height + s.features.fascia, -0.05, over, plan.colors.trim, true);
      } else f.box(m, 0, f.length, plan.height, plan.height + p.height, -p.thickness, 0.05, plan.colors.trim, true);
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
      fc.box(m, 0, fc.length, plan.height + 0.05, plan.height + 0.05 + h, -0.01, 0, RB.color);
    });
    flat(m, positiveRing(corners), null, y0 + h, RB.color);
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
  const facade = plan.look.facade;
  const wallColor = facade === 'punched' ? plan.colors.wall : s.core;
  const rings: [Point[], number, boolean][] = [[outline, 1, false], ...(hole ? [[hole, -1, true] as [Point[], number, boolean]] : [])];
  for (const [ring, sign, isHole] of rings)
    ring.forEach((a, i) => {
      const f = new Facade(a, ring[(i + 1) % ring.length], sign, ground);
      if (f.length < 0.05) return;
      wallFace(plan, f, parts.base, wallColor, s);
      const side: Side = isHole ? 'plain' : sides[i];
      const door = doorOn(plan, f, i, isHole);
      if (facade === 'curtain') curtain(plan, f, side, door, parts, s);
      else if (facade === 'ribbon') ribbon(plan, f, side, door, parts, s);
      else punched(plan, f, side, door, parts, s, rng.fork(`${isHole ? 'h' : 'o'}${i}`));
    });
  if (plan.roof === 'flat') flatRoof(plan, parts.base, ground, s, rng.fork('roof'));
  else {
    flat(parts.base, outline, null, ground + plan.height, plan.colors.trim);
    parts.roof = pitchedRoof(plan, parts, ground, s);
  }
  return parts;
}
