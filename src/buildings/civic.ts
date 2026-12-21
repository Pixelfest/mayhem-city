/**
 * Designs of civic sites that are built from fixtures: the church's tower, porch and apse, the
 * windmill (all of it) and the fuel station's canopy, pumps and pylon. Pure, like the rest of the
 * plan: they add parts to a list in lot coordinates and say whether the lot has room.
 *
 * A fixture is a convex volume: a polygon on the ground, a bottom and a top, optionally tapering
 * to a point (`profile`, `taper`). A part with several volumes has one damage state.
 */
import type { Rng } from '../core/rng';
import type { Point } from '../core/geometry2d';
import type { Clearance } from '../foliage/placement';
import type { BuildingPlan, Frame, PublicPartPlan, PublicRotorPlan, PublicVolumePlan, Rect } from './plan';
import type { BuildingSettings } from './settings';

type Support = Partial<PublicPartPlan>;
type Sites = BuildingSettings['publicSites'];

const at = (f: Frame, s: number, t: number): Point => [f.o[0] + f.u[0] * s + f.v[0] * t, f.o[1] + f.u[1] * s + f.v[1] * t];

/**
 * Helpers that put volumes on a site in its own terms: `x` across the front (0 in the middle of
 * the site), `t` into the lot from `depth` (negative towards the street).
 */
export function makeKit(frame: Frame, mid: number, depth: number, parts: PublicPartPlan[]) {
  const corners = (x: number, t: number, w: number, d: number): Point[] =>
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => at(frame, mid + x + (a * w) / 2, depth + t + (b * d) / 2));
  /** A box on the ground plan, from `bottom` to `top` (m). */
  const volume = (x: number, t: number, w: number, d: number, bottom: number, top: number, color: number, extra: Partial<PublicVolumePlan> = {}): PublicVolumePlan =>
    ({ footprint: corners(x, t, w, d), bottom, top, color, ...extra });
  /** A box turned by `angle` (radians): its width runs along the direction (-sin, cos) of the angle. */
  const turned = (x: number, t: number, w: number, d: number, angle: number, bottom: number, top: number, color: number): PublicVolumePlan => {
    const n = [Math.cos(angle), Math.sin(angle)];
    const tangent = [-n[1], n[0]];
    const footprint = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) =>
      at(frame, mid + x + tangent[0] * a * w / 2 + n[0] * b * d / 2, depth + t + tangent[1] * a * w / 2 + n[1] * b * d / 2));
    return { footprint, bottom, top, color };
  };
  /** A regular polygon round (x, t); the first corner is half a step round, so a flat side faces the street. */
  const ngon = (x: number, t: number, radius: number, sides: number): Point[] =>
    Array.from({ length: sides }, (_, i) => {
      const angle = (2 * Math.PI * (i + 0.5)) / sides;
      return at(frame, mid + x + Math.cos(angle) * radius, depth + t + Math.sin(angle) * radius);
    });
  const polygon = (points: [number, number][]): Point[] => points.map(([x, t]) => at(frame, mid + x, depth + t));
  const box = (id: string, x: number, t: number, w: number, d: number, bottom: number, top: number, color: number, support: Support = {}) => {
    parts.push({ id, ...volume(x, t, w, d, bottom, top, color), ...support });
  };
  /** Several volumes with one damage state; the first sets the outline. */
  const group = (id: string, volumes: PublicVolumePlan[], support: Support = {}) => {
    parts.push({ ...volumes[0], id, bottom: Math.min(...volumes.map((v) => v.bottom)), top: Math.max(...volumes.map((v) => v.top)), volumes, ...support });
  };
  /** A point on the building (or on this site's standing part), relative to lot ground. */
  const wallAt = (x: number, height: number, t = 0): [number, number, number] => {
    const [px, pz] = at(frame, mid + x, depth + t);
    return [px, height, pz];
  };
  const world = (x: number, t: number): Point => at(frame, mid + x, depth + t);
  return { volume, turned, ngon, polygon, box, group, wallAt, world, parts };
}

export type Kit = ReturnType<typeof makeKit>;

export interface SiteContext {
  kit: Kit;
  frame: Frame;
  rect: Rect;
  mid: number;
  depth: number;
  building: BuildingPlan | null;
  settings: Sites;
  rng: Rng;
  /** Whether every point (world coordinates) lies inside the lot. */
  inside(points: readonly Point[]): boolean;
  lotInset: number;
  doorHeight: number;
}

/** A pointed top on a box: the tapering volume that sits on it. */
const pointed = (kit: Kit, x: number, t: number, w: number, d: number, bottom: number, height: number, color: number): PublicVolumePlan =>
  kit.volume(x, t, w, d, bottom, bottom + height, color, { taper: 0 });

// ── Church ───────────────────────────────────────────────────────────────────────────────────

/** The church's fixtures: tower with belfry, spire and cross, pinnacles, gable window and cross, porch, apse and buttresses. */
export function church(c: SiteContext): void {
  const { kit, rect, building, settings, rng } = c;
  if (!building) return;
  const p = settings.churchFixtures;
  const T = p.tower;
  const col = building.colors;
  const width = rect.s1 - rect.s0;
  const length = rect.t1 - rect.t0;
  const roof = building.height;
  const { box, group, wallAt, volume } = kit;

  // Tower on one side, standing out of the front.
  const tower = rng.fork('church-tower');
  const side = tower.chance(0.5) ? -1 : 1;
  const x = side * (width / 2 - T.width / 2);
  const t = -T.out + T.width / 2;
  const h = tower.range(...T.height);
  box('tower', x, t, T.width, T.width, 0, h, col.wall, { wall: wallAt(x, building.groundFloorHeight / 2), taper: T.taper });
  const top = T.width * T.taper;
  const belfry = top * T.belfryShrink;
  const b0 = h;
  const b1 = h + T.belfry;
  const lw = T.louvreWidth;
  const ly = b0 + (T.belfry - T.louvreHeight) / 2;
  group('tower-belfry', [
    volume(x, t, belfry, belfry, b0, b1, col.trim),
    volume(x, t - belfry / 2, lw, T.louvreDepth, ly, ly + T.louvreHeight, p.colors.belfry),
    volume(x, t + belfry / 2, lw, T.louvreDepth, ly, ly + T.louvreHeight, p.colors.belfry),
    volume(x - belfry / 2, t, T.louvreDepth, lw, ly, ly + T.louvreHeight, p.colors.belfry),
    volume(x + belfry / 2, t, T.louvreDepth, lw, ly, ly + T.louvreHeight, p.colors.belfry),
  ], { supports: ['tower'] });
  const spire = tower.range(...T.spire);
  kit.parts.push({ id: 'tower-spire', bottom: b1, top: b1 + spire, color: col.roof, footprint: kit.ngon(x, t, belfry * 0.62, T.spireSides),
    profile: [[1, 0]], supports: ['tower-belfry'] });
  const apex = b1 + spire;
  group('tower-cross', [
    volume(x, t, T.crossThickness, T.crossThickness, apex - 0.1, apex - 0.1 + T.cross, p.colors.cross),
    volume(x, t, T.crossArm, T.crossThickness, apex + T.cross * T.crossArmAt - 0.1 - T.crossThickness / 2, apex + T.cross * T.crossArmAt - 0.1 + T.crossThickness / 2, p.colors.cross),
  ], { supports: ['tower-spire'] });
  const corner = top / 2 - T.pinnacleInset - T.pinnacle / 2;
  for (const [i, [sx, st]] of [[-1, -1], [1, -1], [-1, 1], [1, 1]].entries())
    box(`tower-pinnacle-${i + 1}`, x + sx * corner, t + st * corner, T.pinnacle, T.pinnacle, h, h + T.pinnacleHeight, p.colors.pinnacle,
      { supports: ['tower'], taper: 0.35 });

  // Pointed window and cross on the front gable.
  const pitch = Math.tan((building.roofPitch * Math.PI) / 180);
  const gable = roof + (width / 2) * pitch;
  const R = p.rose;
  const w0 = roof + R.rise;
  const wh = Math.min(R.radius * 2.6, gable - w0 - 0.9);
  if (wh > 1.5) {
    const half = R.radius;
    group('gable-window', [
      volume(0, -0.05, half * 2 + R.ring * 2, R.depth, w0, w0 + wh, col.trim),
      pointed(kit, 0, -0.05, half * 2 + R.ring * 2, R.depth, w0 + wh, half * 1.2, col.trim),
      volume(0, -0.12, half * 2, R.depth * 0.6, w0 + R.ring, w0 + wh, p.colors.rose),
      pointed(kit, 0, -0.12, half * 2, R.depth * 0.6, w0 + wh, half * 1.2 - R.ring, p.colors.rose),
    ], { wall: wallAt(0, roof) });
  }
  const G = p.gableCross;
  group('gable-cross', [
    volume(0, 0, G.thickness, G.thickness, gable - G.sink, gable - G.sink + G.height, p.colors.cross),
    volume(0, 0, G.arm, G.thickness, gable - G.sink + G.height * 0.62 - G.thickness / 2, gable - G.sink + G.height * 0.62 + G.thickness / 2, p.colors.cross),
  ], { wall: wallAt(0, roof) });

  // Porch: two piers and a pyramid roof over the door.
  const P = p.porch;
  for (const s of [-1, 1]) box(`porch-${s < 0 ? 'left' : 'right'}-pier`, s * P.offset, -P.depth + P.pier / 2, P.pier, P.pier, P.step, P.height, col.trim, { supports: ['porch-step'] });
  box('porch-step', 0, -(P.depth + P.stepDepth) / 2 + 0.2, P.offset * 2 + P.pier + P.stepExtra, P.depth + P.stepDepth, 0, P.step, col.trim);
  box('porch-roof', 0, -P.depth / 2, P.offset * 2 + P.pier + P.overhang * 2, P.depth + P.overhang, P.height, P.height + P.roofRise, col.roof,
    { supports: ['porch-left-pier', 'porch-right-pier'], taper: 0 });

  // Buttresses along the nave.
  for (const s of [-1, 1]) {
    const wallOffset = (s * width) / 2;
    for (const [index, position] of p.buttressPositions.entries()) {
      const setback = length * position;
      box(`buttress-${s < 0 ? 'left' : 'right'}-${index + 1}`, wallOffset + (s * p.buttressDepth) / 2, setback, p.buttressDepth, p.buttressWidth,
        0, p.buttressHeight, col.trim, { wall: wallAt(wallOffset, p.buttressHeight / 2, setback), taper: p.buttressTaper });
    }
  }

  // Apse behind the nave, if the lot has room.
  const A = p.apse;
  const hw = (width / 2) * A.shrink;
  const wall = roof * A.wallShare;
  const edge = length - 0.1;
  const outline: [number, number][] = [[hw, edge]];
  for (let i = 1; i < 4 * (A.sides / 4) + 1; i++) {
    const a = (Math.PI * i) / A.sides;
    outline.push([hw * Math.cos(a), edge + A.depth * Math.sin(a)]);
  }
  const apsePoints = kit.polygon(outline);
  if (c.inside(apsePoints)) {
    kit.parts.push({ id: 'apse', footprint: apsePoints, bottom: 0, top: wall, color: col.wall, wall: wallAt(0, wall / 2, length) });
    kit.parts.push({ id: 'apse-roof', footprint: apsePoints, bottom: wall, top: wall + A.roofRise, color: col.roof, profile: [[1, 0]], supports: ['apse'] });
  }
}

// ── Windmill ─────────────────────────────────────────────────────────────────────────────────

/** All of the windmill: tapering octagonal tower, gallery, cap, door, windows and four sails on an axle. */
export function windmill(c: SiteContext): PublicRotorPlan | null {
  const { kit, settings, rng, frame } = c;
  const p = settings.millFixtures;
  const { box, group, volume, turned, ngon } = kit;
  const colours = rng.fork('mill-colours');
  const baseColour = colours.pick(p.colors.base);
  const bodyColour = colours.pick(p.colors.body);
  const capColour = colours.pick(p.colors.cap);
  const sides = p.sides;
  const slope = Math.cos(Math.PI / sides);

  const r0 = p.base.radius;
  const r1 = r0 * p.base.taper;
  const r2 = r1 * p.body.taper;
  const yBase = p.base.height;
  const yBody = yBase + p.body.height;
  const yCap = yBody + p.cap.height;
  const capRadius = r2 + p.cap.overhang;

  kit.parts.push({ id: 'mill-base', bottom: 0, top: yBase, color: baseColour, footprint: ngon(0, 0, r0, sides), profile: [[1, p.base.taper]], shots: p.shots });
  kit.parts.push({ id: 'mill-body', bottom: yBase, top: yBody, color: bodyColour, footprint: ngon(0, 0, r1, sides), profile: [[1, p.body.taper]],
    supports: ['mill-base'], shots: p.shots });
  const G = p.gallery;
  kit.parts.push({ id: 'mill-gallery', bottom: yBase - 0.05, top: yBase - 0.05 + G.thickness, color: p.colors.gallery, footprint: ngon(0, 0, r1 + G.reach, sides),
    supports: ['mill-base'], shots: p.shots });
  kit.parts.push({ id: 'mill-cap', bottom: yBody, top: yCap, color: capColour, footprint: ngon(0, 0, capRadius, sides),
    profile: p.cap.profile.map(([height, radius]) => [height, radius] as [number, number]), supports: ['mill-body'], shots: p.shots });

  // Door on the street side, windows on every face of the body.
  const baseRadiusAt = (y: number) => r0 * (1 - (1 - p.base.taper) * (y / yBase));
  const bodyRadiusAt = (y: number) => r1 * (1 - (1 - p.body.taper) * ((y - yBase) / p.body.height));
  const D = p.door;
  const doorPlane = baseRadiusAt(D.height / 2) * slope;
  box('mill-door', 0, -doorPlane, D.width, D.depth * 2, 0, D.height, p.colors.door, { supports: ['mill-base'], shots: p.shots });
  const W = p.windows;
  const windows: PublicVolumePlan[] = [];
  for (const row of W.rows) {
    const bottom = yBase + p.body.height * row;
    const middle = bottom + W.height / 2;
    for (let face = 0; face < sides; face++) {
      const angle = (2 * Math.PI * face) / sides;
      const plane = bodyRadiusAt(middle) * slope;
      windows.push(turned(Math.cos(angle) * plane, Math.sin(angle) * plane, W.width, W.depth * 2, angle, bottom, bottom + W.height, p.colors.window));
    }
  }
  group('mill-windows', windows, { supports: ['mill-body'], shots: p.shots });

  // Axle through the cap, towards the street, and four sails on it.
  const A = p.axle;
  const yAxle = yBody + p.cap.height * A.height;
  const planeT = -(capRadius * 0.9 + A.reach);
  // The hub (outside the cap, where the sails join) and the shaft back into the cap: one part.
  group('axle', [
    volume(0, planeT, A.hub, 0.6, yAxle - A.hub / 2, yAxle + A.hub / 2, p.colors.trim),
    volume(0, planeT / 2, A.width, -planeT, yAxle - A.width / 2, yAxle + A.width / 2, p.colors.trim),
  ], { supports: ['mill-cap'], shots: p.sail.shots });
  const S = p.sail;
  const length = rng.fork('sail-length').range(...S.length);
  const sweep = Math.hypot(length, S.width / 2);
  const span = length - S.root;
  const reach = (length + S.root) / 2;
  if (yAxle - sweep < yBase + G.thickness + 0.4) return null;
  const sail = (id: string, vertical: boolean, side: number) => {
    const centre = vertical ? yAxle + side * reach : yAxle;
    const along = vertical ? 0 : side * reach;
    const blade = vertical
      ? volume(along, planeT, S.width, S.depth, centre - span / 2, centre + span / 2, p.colors.sail)
      : volume(along, planeT, span, S.depth, yAxle - S.width / 2, yAxle + S.width / 2, p.colors.sail);
    const spar = vertical
      ? volume(along, planeT, S.spar, S.sparDepth, centre - span / 2, centre + span / 2, p.colors.spar)
      : volume(along, planeT, span, S.sparDepth, yAxle - S.spar / 2, yAxle + S.spar / 2, p.colors.spar);
    const bars: PublicVolumePlan[] = [];
    for (let i = 0; i < S.bars; i++) {
      const offset = (i - (S.bars - 1) / 2) * (span / (S.bars + 0.5));
      bars.push(vertical
        ? volume(along, planeT, S.width + 0.1, S.barDepth, centre + offset - S.bar / 2, centre + offset + S.bar / 2, p.colors.spar)
        : volume(along + offset, planeT, S.bar, S.barDepth, yAxle - S.width / 2 - 0.05, yAxle + S.width / 2 + 0.05, p.colors.spar));
    }
    group(id, [blade, spar, ...bars], { onRotor: true, supports: ['axle'], shots: S.shots });
  };
  for (const side of [-1, 1]) {
    const label = side < 0 ? 'negative' : 'positive';
    sail(`sail-vertical-${label}`, true, side);
    sail(`sail-horizontal-${label}`, false, side);
  }
  const [x, z] = kit.world(0, planeT);
  return { pivot: [x, yAxle, z], axis: frame.v, phase: rng.fork('sail-phase').range(0, 2 * Math.PI), speed: rng.fork('sail-speed').range(...S.speed) };
}

// ── Fuel station ─────────────────────────────────────────────────────────────────────────────

/** Canopy, pump islands, pumps, tank vents, pylon and the shop's band and awning. Null when the forecourt does not fit. */
export function fuelStation(c: SiteContext): { access: Clearance[] } | null {
  const { kit, rect, building, settings, rng, mid, depth, frame } = c;
  if (!building) return null;
  const p = settings.fuelFixtures;
  const forecourt = [[mid - p.accessOffset - p.accessWidth / 2, c.lotInset], [mid + p.accessOffset + p.accessWidth / 2, c.lotInset],
    [mid + p.accessOffset + p.accessWidth / 2, depth], [mid - p.accessOffset - p.accessWidth / 2, depth]].map(([s, t]) => at(frame, s, t));
  if (!c.inside(forecourt)) return null;
  const { box, group, volume, wallAt } = kit;
  const colors = p.colors;
  const T = (absolute: number) => absolute - depth;
  const row = T(p.canopySetback);
  const height = rng.fork('fuel-canopy').range(...p.canopyHeight);

  const posts: string[] = [];
  for (const [sx, label] of [[-1, 'left'], [1, 'right']] as const) {
    for (const [sz, end] of [[-1, 'front'], [1, 'back']] as const) {
      const id = `canopy-post-${label}-${end}`;
      posts.push(id);
      box(id, sx * (p.canopyWidth / 2 - p.postInset), row + sz * (p.canopyDepth / 2 - p.postInset), p.postWidth, p.postWidth, 0, height, colors.white);
    }
  }
  group('canopy', [
    volume(0, row, p.canopyWidth, p.canopyDepth, height, height + p.bandHeight, colors.red),
    volume(0, row, p.canopyWidth - p.roofInset * 2, p.canopyDepth - p.roofInset * 2, height + p.bandHeight, height + p.bandHeight + p.roofThickness, colors.white),
  ], { supports: posts });
  const L = p.lights;
  group('canopy-lights', [-1, 1].map((s) => volume(s * p.island.offset, row, L.width, L.depth, height - L.height, height, colors.light)), { supports: ['canopy'] });

  const access: Clearance[] = [];
  for (const [sx, label] of [[-1, 'left'], [1, 'right']] as const) {
    const I = p.island;
    box(`island-${label}`, sx * I.offset, row, I.width, I.depth, 0, I.height, colors.island);
    for (const [sz, end] of [[-1, 'front'], [1, 'back']] as const) {
      const P = p.pump;
      const t = row + sz * P.spacing;
      const x = sx * I.offset;
      group(`pump-${label}-${end}`, [
        volume(x, t, P.width, P.depth, I.height, I.height + P.height - P.head, colors.body),
        volume(x, t, P.width + P.headExtra, P.depth + P.headExtra, I.height + P.height - P.head, I.height + P.height, colors.red),
        volume(x, t - sz * (P.depth / 2), P.width * 0.55, 0.08, I.height + P.height - P.head - 0.62, I.height + P.height - P.head - 0.12, colors.display),
        volume(x + sx * (P.width / 2), t, P.holder, P.holder * 2, I.height + 0.7, I.height + 1.1, colors.board),
      ], { supports: [`island-${label}`] });
    }
    const [ax, az] = kit.world(sx * p.accessOffset, -depth);
    access.push({ x: ax, z: az, r: p.accessWidth / 2 });
    const V = p.vent;
    box(`tank-vent-${label}`, sx * V.offset, row + p.canopyDepth / 2 + V.behind, V.width, V.width, 0, V.height, colors.vent);
  }

  const side = rng.fork('pylon-side').chance(0.5) ? -1 : 1;
  const Y = p.pylon;
  const py = side * Y.offset;
  const pt = T(Y.setback);
  box('price-sign', py, pt, Y.post, Y.post, 0, Y.height, colors.white);
  const panelBottom = Y.height;
  group('price-panel', [
    volume(py, pt, Y.panelWidth, Y.panelDepth, panelBottom, panelBottom + Y.panelHeight, colors.red),
    ...Array.from({ length: Y.boardRows }, (_, i) => {
      const bottom = panelBottom + 0.2 + i * (Y.panelHeight - 0.4) / Y.boardRows;
      return volume(py, pt - Y.panelDepth / 2, Y.panelWidth * 0.78, Y.board, bottom, bottom + (Y.panelHeight - 0.4) / Y.boardRows - 0.12, colors.board);
    }),
  ], { supports: ['price-sign'] });

  // The shop.
  const S = p.shop;
  box('shop-band', 0, -S.bandDepth / 2, rect.s1 - rect.s0, S.bandDepth, building.height - S.bandHeight, building.height, colors.red,
    { wall: wallAt(0, building.height - S.bandHeight / 2) });
  box('shop-awning', 0, -S.awningDepth / 2, S.awningWidth, S.awningDepth, S.awningHeight, S.awningHeight + S.awningThickness, colors.red,
    { wall: wallAt(0, S.awningHeight) });
  return { access };
}
