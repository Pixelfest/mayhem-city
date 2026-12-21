import { PALETTE } from '../world/palette';
/**
 * Car models: a design (settings.ts) made into low-poly triangles, as named parts so a wreck can
 * later lose its wheels, doors or roof. Pure: no physics, no scene.
 *
 * The body is the side profile (bumper to bumper, wheel arches cut out) pushed out across the
 * width; above the belt line the sides lean in (tumblehome). Glass, lights, plates, bumpers,
 * mirrors and wheels are separate shapes standing a little proud of the body.
 *
 * Built along +x from the front bumper, then turned so the car's front points north (-z) and its
 * middle is at the origin, wheels on y = 0, like a person with facing 0.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { offsetPolygon, type Point } from '../core/geometry2d';
import { carLength, type CarDesign, type CarSettings } from './settings';

/** What a part is, for a wreck to find it later. */
export type CarPartName =
  | 'body' | 'bed' | 'glass' | 'bumpers' | 'lights' | 'indicators' | 'plates' | 'grille' | 'mirrors' | 'rails' | 'cladding' | 'wells'
  | 'equipment-body' | 'roller-shutters' | 'roof-ladder' | 'water-monitor'
  | 'service-livery' | 'service-lightbar' | 'service-panels'
  | 'wheel-fl' | 'wheel-fr' | 'wheel-rl' | 'wheel-rr';

export interface CarPart {
  name: CarPartName;
  geometry: THREE.BufferGeometry;
  /** Takes the car's paint (vertex colour white, the paint is the instance colour). */
  painted: boolean;
}

export interface CarModel {
  parts: CarPart[];
  /** Overall size without mirrors and roof rails (m). */
  length: number;
  width: number;
  height: number;
  /** Wheel middles, in the model's frame: front left, front right, rear left, rear right. */
  wheels: THREE.Vector3[];
  /** One wheel (tyre and hub) with its middle at the origin, the hub towards +x (the right side). */
  wheel: THREE.BufferGeometry;
  /** Lights that come on, as boxes in the model's frame: brake lights, and each side's indicators. */
  signals: { brake: LightBox[]; left: LightBox[]; right: LightBox[] };
}

/** A light that can come on: its middle and size, in the model's frame. */
export interface LightBox {
  centre: THREE.Vector3;
  size: THREE.Vector3;
}

const WHITE = 0xffffff;
/** Glass and lights stand this far proud of the surface they sit on (m). */
const PROUD = 0.012;

function paint(geo: THREE.BufferGeometry, color: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  const c = new THREE.Color(color);
  const cols = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < cols.length; i += 3) c.toArray(cols, i);
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.computeVertexNormals();
  return g;
}

/** A box from corner to corner, in the build frame (x along the car, y up, z across). */
function box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return paint(g, color);
}

/** A box on both sides of the car, mirrored across z = 0 (z0 < z1, both ≥ 0). */
const pair = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: number): THREE.BufferGeometry[] => [
  box(x0, x1, y0, y1, z0, z1, color),
  box(x0, x1, y0, y1, -z1, -z0, color),
];

/** Triangles from a flat list of points, each turned so it faces `out`. */
function faces(tris: THREE.Vector3[], color: number, out: (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => THREE.Vector3): THREE.BufferGeometry {
  const pos: number[] = [];
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  for (let i = 0; i < tris.length; i += 3) {
    let [a, b, c] = [tris[i], tris[i + 1], tris[i + 2]];
    const n = e1.subVectors(b, a).cross(e2.subVectors(c, a));
    if (n.dot(out(a, b, c)) < 0) [b, c] = [c, b];
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return paint(g, color);
}

const area = (p: readonly Point[]): number => p.reduce((s, a, i) => {
  const b = p[(i + 1) % p.length];
  return s + a[0] * b[1] - b[0] * a[1];
}, 0) / 2;

/** Keeps the part of a polygon where `inside` holds, cutting edges at `cut` (Sutherland–Hodgman). */
function clip(poly: Point[], inside: (p: Point) => boolean, cut: (a: Point, b: Point) => Point): Point[] {
  const out: Point[] = [];
  poly.forEach((b, i) => {
    const a = poly[(i + poly.length - 1) % poly.length];
    if (inside(b)) {
      if (!inside(a)) out.push(cut(a, b));
      out.push(b);
    } else if (inside(a)) out.push(cut(a, b));
  });
  return out;
}
const atX = (x: number) => (a: Point, b: Point): Point => [x, a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])];
const atY = (y: number) => (a: Point, b: Point): Point => [a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]), y];
const clipX = (p: Point[], x0: number, x1: number) => clip(clip(p, (q) => q[0] >= x0, atX(x0)), (q) => q[0] <= x1, atX(x1));
const clipY = (p: Point[], y0: number, y1: number) => clip(clip(p, (q) => q[1] >= y0, atY(y0)), (q) => q[1] <= y1, atY(y1));

/** Drops points closer than 1 cm to the one before. */
const dedupe = (p: Point[]): Point[] => p.filter((q, i) => {
  const r = p[(i + p.length - 1) % p.length];
  return Math.hypot(q[0] - r[0], q[1] - r[1]) > 0.01;
});

/** The body's side profile, counter-clockwise (front on the left): bumper to bumper, arches cut out. */
function profile(d: CarDesign, s: CarSettings): Point[] {
  const L = carLength(d);
  const b = s.bumper.proud;
  const low = d.clearance;
  const pts: Point[] = [[b + 0.06, low]];
  // Over each wheel: half an octagon, from the front round to the back.
  for (const ax of [d.frontOverhang, d.frontOverhang + d.wheelbase]) {
    const A = d.tyreRadius + s.archGap;
    pts.push([ax - A, low]);
    // Round: half an octagon. Square: straight up, slanted corners, flat top.
    for (const k of d.arches === 'square' ? [4, 3, 1, 0] : [4, 3, 2, 1, 0]) {
      const a = (k / 4) * Math.PI;
      const r = d.arches === 'square' && (k === 3 || k === 1) ? A * 1.2 : A;
      pts.push([ax + r * Math.cos(a), d.tyreRadius + r * Math.sin(a)]);
    }
    pts.push([ax + A, low]);
  }
  pts.push([L - b - 0.06, low], [L - b, low + 0.08], [L - b, d.tailHeight], d.deck, [d.roofRear, d.height], [d.roofFront, d.height]);
  if (d.brow) pts.push(d.brow);
  pts.push(d.cowl, [b + 0.1, d.noseHeight], [b, d.noseHeight - 0.07], [b, low + 0.08]);
  const p = dedupe(pts);
  return area(p) < 0 ? p.reverse() : p;
}

/** Half the body's width at height y: full below the belt, leaning in to the roof above it. */
const halfWidth = (d: CarDesign, y: number): number =>
  d.width / 2 - (y <= d.belt ? 0 : (d.tumblehome * (y - d.belt)) / (d.height - d.belt));

/** The side profile pushed out across the width, sides leaning in above the belt. */
function body(d: CarDesign, prof: Point[]): THREE.BufferGeometry {
  const v = (p: Point, side: number) => new THREE.Vector3(p[0], p[1], side * halfWidth(d, p[1]));
  const tris: THREE.Vector3[] = [];
  const outs: THREE.Vector3[] = [];
  const tri = THREE.ShapeUtils.triangulateShape(prof.map(([x, y]) => new THREE.Vector2(x, y)), []);
  for (const side of [1, -1])
    for (const t of tri) {
      tris.push(...t.map((i) => v(prof[i], side)));
      outs.push(new THREE.Vector3(0, 0, side));
    }
  // Round the outline: each edge a quad between the two sides, facing out of the profile.
  prof.forEach((a, i) => {
    const b = prof[(i + 1) % prof.length];
    const out = new THREE.Vector3(b[1] - a[1], -(b[0] - a[0]), 0);
    tris.push(v(a, 1), v(b, 1), v(b, -1), v(a, 1), v(b, -1), v(a, -1));
    outs.push(out, out);
  });
  let n = 0;
  return faces(tris, WHITE, () => outs[n++]);
}

/** A flat pane between four corners, facing `out` and standing PROUD of them. */
function pane(corners: THREE.Vector3[], out: THREE.Vector3, color: number): THREE.BufferGeometry {
  const o = out.clone().normalize().multiplyScalar(PROUD);
  const [a, b, c, e] = corners.map((p) => p.clone().add(o));
  return faces([a, b, c, a, c, e], color, () => out);
}

/**
 * A pane on the sloping window between two profile points `top` and `bottom` (windscreen or rear
 * window): `frame` in from every edge, from z0 to z1 across (fractions of the half width there).
 */
function slopeGlass(d: CarDesign, top: Point, bottom: Point, out: THREE.Vector3, frame: number, from: number, to: number, color: number): THREE.BufferGeometry {
  const len = Math.hypot(top[0] - bottom[0], top[1] - bottom[1]);
  const at = (t: number): Point => [bottom[0] + (top[0] - bottom[0]) * t, bottom[1] + (top[1] - bottom[1]) * t];
  const lo = at(frame / len);
  const hi = at(1 - frame / len);
  const z = (p: Point, f: number) => f * (halfWidth(d, p[1]) - frame);
  return pane(
    [
      new THREE.Vector3(lo[0], lo[1], z(lo, from)),
      new THREE.Vector3(lo[0], lo[1], z(lo, to)),
      new THREE.Vector3(hi[0], hi[1], z(hi, to)),
      new THREE.Vector3(hi[0], hi[1], z(hi, from)),
    ],
    out,
    color,
  );
}

/** Side windows: the profile above the belt, in by a frame, cut by the pillars, on both sides. */
function sideGlass(d: CarDesign, prof: Point[], s: CarSettings): THREE.BufferGeometry[] {
  const top = d.glassTop ?? d.height;
  let green = clipY(prof, d.belt, top);
  green = clipX(green, 0, d.glassTo);
  if (green.length < 3) return [];
  let inset = offsetPolygon(green, s.frame);
  if (Math.abs(area(inset)) > Math.abs(area(green))) inset = offsetPolygon(green, -s.frame);
  // The windscreen's edge has its own frame; keep side glass behind the cowl.
  inset = clipX(inset, d.cowl[0] + s.frame, Infinity);
  const cuts = [...d.pillars].sort((a, b) => a[0] - b[0]);
  const spans: [number, number][] = [];
  let x = -Infinity;
  for (const [px, w] of cuts) {
    spans.push([x, px - w / 2]);
    x = px + w / 2;
  }
  spans.push([x, Infinity]);
  const out: THREE.BufferGeometry[] = [];
  for (const [x0, x1] of spans) {
    const piece = clipX(inset, x0, x1);
    if (piece.length < 3 || Math.abs(area(piece)) < 0.02) continue;
    for (const side of [1, -1]) {
      const pts = piece.map(([px, py]) => new THREE.Vector3(px, py, side * (halfWidth(d, py) + PROUD)));
      const tris: THREE.Vector3[] = [];
      for (let i = 1; i < pts.length - 1; i++) tris.push(pts[0], pts[i], pts[i + 1]);
      out.push(faces(tris, s.colours.glass, () => new THREE.Vector3(0, 0, side)));
    }
  }
  return out;
}

/** Point on the segment a–b at height y (a and b on either side of it). */
const onSegmentAtY = (a: Point, b: Point, y: number): Point => atY(y)(a, b);

/** A wheel in the build frame, its middle at the origin and its hub towards +z. */
function wheelShape(d: CarDesign, s: CarSettings): THREE.BufferGeometry {
  const r = d.tyreRadius;
  const w = d.tyreWidth;
  const tyre = new THREE.CylinderGeometry(r, r, w, s.wheelSides);
  tyre.rotateX(Math.PI / 2);
  const rim = new THREE.CylinderGeometry(r * s.rimShare, r * s.rimShare, 0.03, s.wheelSides);
  rim.rotateX(Math.PI / 2);
  rim.translate(0, 0, w / 2 - 0.005 + 0.015);
  return mergeGeometries([paint(tyre, s.colours.tyre), paint(rim, s.colours.rim)]);
}

/** Where a wheel's middle is, in the build frame. */
const wheelAt = (d: CarDesign, x: number, side: number) => new THREE.Vector3(x, d.tyreRadius, side * (d.width / 2 - 0.025 - d.tyreWidth / 2));

function wheel(d: CarDesign, s: CarSettings, x: number, side: number): THREE.BufferGeometry {
  const g = wheelShape(d, s);
  if (side < 0) g.rotateY(Math.PI);
  const at = wheelAt(d, x, side);
  return g.translate(at.x, at.y, at.z);
}

/** The lights that can come on, in the build frame (x0, x1, y0, y1, z0, z1 boxes, z ≥ 0 is the left). */
function signalBoxes(d: CarDesign, s: CarSettings): { brake: number[][]; left: number[][]; right: number[][] } {
  const L = carLength(d);
  const W = d.width / 2;
  const b = s.bumper.proud;
  const rl = d.rearLights;
  const by1 = d.clearance + 0.06 + s.bumper.height;
  const hy0 = Math.max(by1 + 0.02, d.noseHeight - 0.1 - s.headlight.height);
  const iw = s.indicator.width;
  const ih = s.indicator.height;
  const front = [b - 0.035, b + 0.01, hy0, hy0 + ih, W - 0.01 - iw, W - 0.01];
  const rear = [L - b - 0.01, L - b + 0.035, rl.low - ih - 0.02, rl.low - 0.02, W - 0.05 - iw, W - 0.05];
  const brake = [L - b + 0.03, L - b + 0.04, rl.low + 0.01, rl.high - 0.01, W - 0.03 - rl.width, W - 0.04];
  const mirror = (q: number[]) => [q[0], q[1], q[2], q[3], -q[5], -q[4]];
  return { brake: [brake, mirror(brake)], left: [front, rear], right: [mirror(front), mirror(rear)] };
}

/** The car's parts in the build frame (x along the car from the front bumper). */
function buildParts(d: CarDesign, s: CarSettings): CarPart[] {
  const L = carLength(d);
  const W = d.width / 2;
  const H = d.height;
  const b = s.bumper.proud;
  const c = s.colours;
  const prof = profile(d, s);
  const parts: CarPart[] = [{ name: 'body', geometry: body(d, prof), painted: true }];

  // Glass: windscreen, rear window(s), side windows.
  const top: Point = d.brow ?? [d.roofFront, H];
  const screenOut = new THREE.Vector3(top[1] - d.cowl[1], -(top[0] - d.cowl[0]), 0).negate();
  const glass = [slopeGlass(d, top, d.cowl, screenOut, s.frame, -1, 1, c.glass)];
  const rearTopOnBody: Point = d.glassTop ? onSegmentAtY([d.roofRear, H], d.deck, d.glassTop) : [d.roofRear, H];
  const rearFoot = onSegmentAtY([d.roofRear, H], d.deck, Math.max(d.deck[1], d.belt));
  const rearOut = new THREE.Vector3(d.deck[1] - H, -(d.deck[0] - d.roofRear), 0).negate();
  if (d.splitRear) glass.push(slopeGlass(d, rearTopOnBody, rearFoot, rearOut, s.frame, -1, -0.04, c.glass), slopeGlass(d, rearTopOnBody, rearFoot, rearOut, s.frame, 0.04, 1, c.glass));
  else glass.push(slopeGlass(d, rearTopOnBody, rearFoot, rearOut, s.frame, -1, 1, c.glass));
  glass.push(...sideGlass(d, prof, s));
  // One group per pane (windscreen, rear window, each side window), so a pane can break alone.
  parts.push({ name: 'glass', geometry: mergeGeometries(glass, true), painted: false });

  // Load bed: side walls, tailgate and a black floor.
  if (d.bed) {
    const t = 0.07;
    const floor = d.deck[1];
    parts.push({
      name: 'bed',
      painted: true,
      geometry: mergeGeometries([
        ...pair(d.deck[0], L - b, floor - 0.02, d.bed.rail, W - t, W, WHITE),
        box(L - b - t, L - b, floor - 0.02, d.bed.rail, -W + t, W - t, WHITE),
      ]),
    });
    parts.push({ name: 'wells', painted: false, geometry: box(d.deck[0] + 0.02, L - b - t, floor, floor + 0.012, -W + t, W - t, c.trim) });
  }

  // Bumpers, front and back, standing out at the ends.
  const by0 = d.clearance + 0.06;
  const by1 = by0 + s.bumper.height;
  parts.push({
    name: 'bumpers',
    painted: d.paintedBumpers,
    geometry: mergeGeometries([box(0, b + 0.12, by0, by1, -W + 0.01, W - 0.01, d.paintedBumpers ? WHITE : c.trim), box(L - b - 0.12, L, by0, by1, -W + 0.01, W - 0.01, d.paintedBumpers ? WHITE : c.trim)]),
  });

  // Lights: headlights either side of the grille, rear lights at the corners.
  const hy1 = d.noseHeight - 0.1;
  const hy0 = Math.max(by1 + 0.02, hy1 - s.headlight.height);
  const rl = d.rearLights;
  parts.push({
    name: 'lights',
    painted: false,
    geometry: mergeGeometries([
      ...(d.lightBar
        ? [box(b - 0.02, b + 0.04, d.noseHeight - 0.13, d.noseHeight - 0.08, -W + 0.06, W - 0.06, c.headlight)]
        : pair(b - 0.02, b + 0.02, hy0, hy1, W - 0.08 - s.headlight.width, W - 0.08, c.headlight)),
      ...pair(L - b - 0.02, L - b + 0.03, rl.low, rl.high, W - 0.04 - rl.width, W - 0.03, c.taillight),
    ]),
  });
  const sig = signalBoxes(d, s);
  parts.push({ name: 'indicators', painted: false, geometry: mergeGeometries([...sig.left, ...sig.right].map((q) => box(q[0], q[1], q[2], q[3], q[4], q[5], c.indicator))) });
  if (!d.lightBar) parts.push({ name: 'grille', painted: false, geometry: box(b - 0.02, b + 0.02, hy0, hy1, -s.grille / 2, s.grille / 2, c.trim) });
  const pw = s.plate.width / 2;
  const py = (by0 + by1) / 2;
  parts.push({
    name: 'plates',
    painted: false,
    geometry: mergeGeometries([
      box(-0.01, 0.01, py - s.plate.height / 2, py + s.plate.height / 2, -pw, pw, c.plate),
      box(L - 0.01, L + 0.01, py - s.plate.height / 2, py + s.plate.height / 2, -pw, pw, c.plate),
    ]),
  });

  // Mirrors at the foot of the front side window.
  const my = d.belt + 0.04;
  const mx = d.cowl[0] + 0.1;
  const mw = halfWidth(d, my);
  parts.push({ name: 'mirrors', painted: true, geometry: mergeGeometries(pair(mx, mx + s.mirror.length, my, my + s.mirror.height, mw - 0.02, mw + s.mirror.reach, WHITE)) });

  if (d.roofRails) {
    const rz = halfWidth(d, H) - 0.12;
    parts.push({ name: 'rails', painted: false, geometry: mergeGeometries(pair(d.roofFront + 0.2, d.roofRear - 0.15, H - 0.01, H + 0.08, rz - 0.03, rz + 0.03, c.trim)) });
  }
  if (d.cladding) {
    const A = d.tyreRadius + s.archGap;
    parts.push({
      name: 'cladding',
      painted: false,
      geometry: mergeGeometries(pair(d.frontOverhang + A, d.frontOverhang + d.wheelbase - A, d.clearance, d.clearance + 0.16, W - 0.02, W + 0.015, c.trim)),
    });
  }

  if (d.fireEngine) {
    const f = s.fireEngine;
    const rear = L - f.bodyRearInset;
    parts.push({ name: 'equipment-body', painted: true,
      geometry: box(f.bodyFront, rear, f.bodyBottom, H, -W, W, WHITE) });
    const panelStart = f.bodyFront + f.shutterBorder;
    const panelEnd = rear - f.shutterBorder;
    const mid = (panelStart + panelEnd) / 2;
    const panels = [[panelStart, mid - f.shutterGap / 2], [mid + f.shutterGap / 2, panelEnd]];
    const shutters = panels.flatMap(([start, end]) => {
      const strip = (f.panelTop - f.panelBottom) / f.shutterSeams;
      return Array.from({ length: f.shutterSeams }, (_, i) => {
        const y = f.panelBottom + i * strip;
        return pair(start, end, y, y + strip - PROUD, W, W + PROUD, c.trim);
      }).flat();
    });
    parts.push({ name: 'roller-shutters', painted: false, geometry: mergeGeometries(shutters) });
    const ladderStart = rear - f.ladderLength;
    const rail = f.ladderWidth / 2;
    const ladder = pair(ladderStart, rear, H, H + f.ladderRail, rail - f.ladderRail, rail, c.trim);
    for (let i = 0; i < f.rungs; i++) {
      const x = ladderStart + (f.ladderLength - f.ladderRail) * i / (f.rungs - 1);
      ladder.push(box(x, x + f.ladderRail, H, H + f.ladderRail, -rail, rail, c.trim));
    }
    parts.push({ name: 'roof-ladder', painted: false, geometry: mergeGeometries(ladder) });
    const pivot = f.bodyFront + f.monitorAt;
    const mount = paint(new THREE.CylinderGeometry(f.monitorRadius, f.monitorRadius, f.monitorHeight, 8), c.trim);
    mount.translate(pivot, H + f.monitorHeight / 2, 0);
    parts.push({ name: 'water-monitor', painted: false, geometry: mount });
  }
  if (d.police || d.ambulance || d.fireEngine) {
    const p = s.police;
    const stripe = d.fireEngine ? p.badge : p.stripe;
    const start = d.cowl[0] + p.badgeLength / 2;
    const end = d.roofRear;
    const top = d.belt - p.stripeHeight / 2;
    const width = halfWidth(d, top);
    // An ambulance also has a cross on each side of the load space.
    const cross: THREE.BufferGeometry[] = [];
    if (d.ambulance) {
      const cx = (d.glassTo + d.roofRear) / 2;
      const cy = (d.belt + d.height) / 2 + 0.1;
      const arm = 0.62;
      const thick = 0.24;
      const w = halfWidth(d, cy);
      cross.push(
        ...pair(cx - arm, cx + arm, cy - thick / 2, cy + thick / 2, w - PROUD, w + PROUD * 2, PALETTE.ambulance.stripe),
        ...pair(cx - thick / 2, cx + thick / 2, cy - arm, cy + arm, w - PROUD, w + PROUD * 2, PALETTE.ambulance.stripe));
    }
    parts.push({ name: 'service-livery', painted: false, geometry: mergeGeometries([
      ...pair(start, end, top - p.stripeHeight, top, width - PROUD, width + PROUD, d.ambulance ? PALETTE.ambulance.stripe : p.stripe),
      ...pair(start, start + p.badgeLength, top - p.badgeHeight, top, width, width + PROUD * 2, p.badge),
      ...cross,
    ]) });
    const bar = d.barAt ?? (d.roofFront + d.roofRear) / 2;
    parts.push({ name: 'service-lightbar', painted: false, geometry: mergeGeometries([
      ...pair(bar - p.barDepth / 2, bar + p.barDepth / 2, H, H + p.barHeight, p.barWidth / 6, p.barWidth / 2, stripe),
      box(bar - p.barDepth / 2, bar + p.barDepth / 2, H, H + p.barHeight, -p.barWidth / 6, p.barWidth / 6, p.light),
    ]) });
    if (d.reinforced) {
      parts.push({ name: 'service-panels', painted: false, geometry: mergeGeometries(pair(start, end,
        top - p.stripeHeight - p.protectionHeight, top - p.stripeHeight,
        width - PROUD, width + p.protectionReach, c.trim)) });
    }
  }

  // Wheel wells: dark behind the tyres, so the arches don't show through to the other side.
  const A = d.tyreRadius + s.archGap;
  const wz = W - d.tyreWidth - 0.05;
  for (const ax of [d.frontOverhang, d.frontOverhang + d.wheelbase])
    parts.push({ name: 'wells', painted: false, geometry: box(ax - A, ax + A, d.clearance - 0.02, d.tyreRadius + A * 0.95, -wz, wz, c.well) });

  const names: CarPartName[] = ['wheel-fl', 'wheel-fr', 'wheel-rl', 'wheel-rr'];
  [d.frontOverhang, d.frontOverhang + d.wheelbase].forEach((ax, i) =>
    // Left is +z in the build frame: after the turn the front points north and +z goes west.
    [1, -1].forEach((side, j) => parts.push({ name: names[i * 2 + j], painted: false, geometry: wheel(d, s, ax, side) })),
  );
  return parts;
}

/** A car model for a design, turned to face north with its middle at the origin. */
export function buildCar(d: CarDesign, s: CarSettings): CarModel {
  const L = carLength(d);
  // (x, y, z) → (z, y, x − L/2) turned the right way round: x along the car becomes z (north is
  // the front), z across becomes −x. A rotation, so faces keep facing out.
  const m = new THREE.Matrix4().set(0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, -L / 2, 0, 0, 0, 1);
  const parts = buildParts(d, s);
  for (const p of parts) {
    p.geometry.applyMatrix4(m);
    p.geometry.computeVertexNormals();
  }
  const wheels = [d.frontOverhang, d.frontOverhang + d.wheelbase].flatMap((ax) => [1, -1].map((side) => wheelAt(d, ax, side).applyMatrix4(m)));
  // Build frame +z (the hub) turns to -x; the drawn wheel has its hub towards +x (the right side).
  const wheelGeo = wheelShape(d, s).applyMatrix4(new THREE.Matrix4().makeRotationY(Math.PI / 2));
  const light = (q: number[]): LightBox => {
    const a = new THREE.Vector3(q[0], q[2], q[4]).applyMatrix4(m);
    const b = new THREE.Vector3(q[1], q[3], q[5]).applyMatrix4(m);
    return { centre: a.clone().add(b).multiplyScalar(0.5), size: b.sub(a).set(Math.abs(b.x), Math.abs(b.y), Math.abs(b.z)) };
  };
  const sig = signalBoxes(d, s);
  const signals = { brake: sig.brake.map(light), left: sig.left.map(light), right: sig.right.map(light) };
  if (d.fireEngine) {
    const f = s.fireEngine;
    return { parts, length: L, width: 2 * Math.max(d.width / 2, halfWidth(d, d.belt + 0.04) + s.mirror.reach),
      height: d.height + f.monitorHeight, wheels, wheel: wheelGeo, signals };
  }
  const sideExtra = d.reinforced ? s.police.protectionReach : d.police || d.ambulance ? PROUD * 2 : 0;
  return { parts, length: L, width: d.width + 2 * sideExtra,
    height: d.height + (d.police || d.ambulance ? s.police.barHeight : 0), wheels, wheel: wheelGeo, signals };
}

/**
 * A model's body in one geometry (every part but the wheels) and its wheel, made to share one
 * BatchedMesh: no index, and a `paintMask` attribute, 1 where the car's paint goes, else 0.
 */
export function carGeometries(model: CarModel): { body: THREE.BufferGeometry; wheel: THREE.BufferGeometry; ranges: PartRange[] } {
  const masked = (g: THREE.BufferGeometry, paint: number) => {
    const out = g.index ? g.toNonIndexed() : g.clone();
    for (const name of Object.keys(out.attributes)) if (!['position', 'normal', 'color'].includes(name)) out.deleteAttribute(name);
    out.setAttribute('paintMask', new THREE.Float32BufferAttribute(new Float32Array(out.attributes.position.count).fill(paint), 1));
    return out;
  };
  const parts = model.parts.filter((p) => !p.name.startsWith('wheel-'));
  const ranges: PartRange[] = [];
  let at = 0;
  let pane = 0;
  for (const p of parts) {
    const count = p.geometry.attributes.position.count;
    // Glass: one range per pane (its merge groups count vertices too, the geometry has no index).
    if (p.name === 'glass' && p.geometry.groups.length) for (const g of p.geometry.groups) ranges.push({ name: 'glass', pane: pane++, start: at + g.start, count: g.count });
    else ranges.push({ name: p.name, pane: -1, start: at, count });
    at += count;
  }
  const body = mergeGeometries(parts.map((p) => masked(p.geometry, p.painted ? 1 : 0)));
  body.clearGroups();
  return { body, wheel: masked(model.wheel, 0), ranges };
}

/** Where a part (or one glass pane) is in the body geometry of `carGeometries`: vertices `start` to `start + count`. */
export interface PartRange {
  name: CarPartName;
  /** Which glass pane, counted from 0; -1 for other parts. */
  pane: number;
  start: number;
  count: number;
}

/** The range a vertex of the body geometry belongs to. */
export function partAt(ranges: readonly PartRange[], vertex: number): PartRange | null {
  return ranges.find((r) => vertex >= r.start && vertex < r.start + r.count) ?? null;
}
