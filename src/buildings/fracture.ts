/**
 * Breaking a building up into irregular parts, before anything happens to it. Every outer wall and
 * every floor is a flat plate; each plate is cut by a Voronoi pattern of seeds on a jittered grid,
 * so the parts are irregular, convex and together exactly the plate. The building's own triangles
 * (facade, frames, balconies, roof) are clipped into the wall or roof part they belong to;
 * each part gets its inside faces (plaster, floor, broken concrete). Then which parts touch, and
 * how far each one's load has to travel sideways to the ground (support.ts uses that).
 *
 * Pure: no scene, no physics, no clock. The same plan and settings always give the same parts, so
 * it can run in a Web Worker (fractureWorker.ts) or, when the worker is late, right here.
 */
import * as THREE from 'three';
import { contains, dist, type Point } from '../core/geometry2d';
import { Rng } from '../core/rng';
import { buildBuilding, Facade } from './model';
import type { BuildingPlan } from './plan';
import type { BuildingSettings } from './settings';

export type DamageSettings = BuildingSettings['damage'];

export const WALL = 0;
export const SLAB = 1;

/** One part: its triangles, its solid (a convex prism) and what it is. */
export interface Part {
  kind: typeof WALL | typeof SLAB;
  /** For a wall: which side of the building (index into `sides`); -1 for a floor. */
  side: number;
  /** The storey it belongs to: walls by their middle, a floor to the storey below it (the roof to the top one). */
  storey: number;
  /** Out of its face (the plate's normal). */
  normal: [number, number, number];
  /** Its middle, and the area of its face (m²). */
  centre: [number, number, number];
  area: number;
  /** Corners of the prism (x, y, z, …), for its collider. */
  hull: Float32Array;
  /** The prism's faces as planes (nx, ny, nz, d per plane; inside is n·p + d ≤ 0). */
  planes: Float32Array;
  /** Triangles, world coordinates, and a colour per corner. */
  position: Float32Array;
  color: Float32Array;
  /** Bounding box: min x, y, z, max x, y, z. */
  box: Float32Array;
  /** Stands on the ground. */
  grounded: boolean;
  /** Part of a pitched roof or a gable end (it rests on the walls under it). */
  cover: boolean;
}

export interface Fractured {
  id: string;
  parts: Part[];
  /** Indices of the parts each part touches. */
  touching: number[][];
  /** Per part: sideways metres its load travels to the ground while the building is whole. */
  baseline: Float64Array;
  /** Height above the ground where each storey starts, and the top (storeys + 1 values). */
  levels: number[];
  /** Wall area per storey, whole; and per storey and side. */
  wallArea: number[];
  sideArea: number[][];
  /** The sides: their ends on the ground (x, z). */
  sides: [Point, Point][];
  ground: number;
}

/** A flat plate: polygon in (u, v) at `origin`, thickness from `-back` to 0 along n = u × v. */
interface Plate {
  kind: typeof WALL | typeof SLAB;
  origin: THREE.Vector3;
  u: THREE.Vector3;
  v: THREE.Vector3;
  n: THREE.Vector3;
  polygon: Point[];
  back: number;
  /** For a floor: its storey. For a wall: its side. */
  storey: number;
  side: number;
  /** The roof: the building's triangles above go into its parts, and it has no floor face of its own. */
  roof: boolean;
  /** A pitched roof's face or a gable end: drawn by the building's own triangles outside, inside below. */
  cover: boolean;
  size: number;
}

interface Cell {
  plate: Plate;
  polygon: Point[];
  /** Cuts against the neighbouring seeds (2D: n · p ≤ d), for clipping the building's triangles. */
  cuts: [number, number, number][];
  /** (u, v) box; open towards the plate's edge, as the triangles there belong to it too. */
  open: [number, number, number, number];
  position: number[];
  color: number[];
}

const EPS = 1e-6;
/** How far (m) a part's broken side on the edge of its plate is drawn into the part. */
const EDGE_IN = 0.02;

/** Whether the segment a–b lies on an edge of the polygon. */
function onEdge(polygon: Point[], a: Point, b: Point): boolean {
  return polygon.some((p, i) => {
    const q = polygon[(i + 1) % polygon.length];
    return toSegment(a, p, q) < 1e-3 && toSegment(b, p, q) < 1e-3;
  });
}

/** The part of a convex polygon (3D) where `n · p + d ≤ 0`. */
export function clipBelow(polygon: THREE.Vector3[], n: THREE.Vector3, d: number): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const da = n.dot(a) + d;
    const db = n.dot(b) + d;
    if (da <= 0) out.push(a);
    if (da <= 0 !== db <= 0) out.push(a.clone().lerp(b, da / (da - db)));
  }
  return out;
}

/** The part of a convex polygon (2D) where `n · p ≤ d`. */
function clip2(p: Point[], nx: number, ny: number, d: number): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    const da = nx * a[0] + ny * a[1] - d;
    const db = nx * b[0] + ny * b[1] - d;
    if (da <= 0) out.push(a);
    if (da <= 0 !== db <= 0) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

const area2 = (p: Point[]): number => {
  let s = 0;
  for (let i = 0; i < p.length; i++) s += p[i][0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * p[i][1];
  return s / 2;
};

/** Seeds on a jittered grid inside the polygon, and each one's Voronoi cell. */
export function voronoi(polygon: Point[], size: number, jitter: number, rng: Rng): { polygon: Point[]; cuts: [number, number, number][] }[] {
  const xs = polygon.map((p) => p[0]);
  const ys = polygon.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const nx = Math.max(1, Math.round((x1 - x0) / size));
  const ny = Math.max(1, Math.round((y1 - y0) / size));
  const sx = (x1 - x0) / nx;
  const sy = (y1 - y0) / ny;
  const seeds: Point[] = [];
  const grid = new Map<number, number[]>();
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++) {
      const p: Point = [x0 + (i + 0.5 + rng.range(-jitter, jitter)) * sx, y0 + (j + 0.5 + rng.range(-jitter, jitter)) * sy];
      if (!inside(polygon, p)) continue;
      grid.set(i * 100003 + j, [...(grid.get(i * 100003 + j) ?? []), seeds.length]);
      seeds.push(p);
    }
  if (!seeds.length) seeds.push(polyCentre(polygon));
  return seeds.map((s, k) => {
    let cell = polygon;
    const cuts: [number, number, number][] = [];
    const ci = Math.floor((s[0] - x0) / sx);
    const cj = Math.floor((s[1] - y0) / sy);
    const near: number[] = [];
    if (grid.size) {
      for (let i = ci - 2; i <= ci + 2; i++) for (let j = cj - 2; j <= cj + 2; j++) for (const q of grid.get(i * 100003 + j) ?? []) near.push(q);
    }
    for (const q of near.length ? near : seeds.map((_, i) => i)) {
      if (q === k) continue;
      const o = seeds[q];
      const dx = o[0] - s[0];
      const dy = o[1] - s[1];
      const d = dx * (s[0] + o[0]) * 0.5 + dy * (s[1] + o[1]) * 0.5;
      // Every near one counts, also where it only cuts beyond the plate's edge (overhangs).
      cuts.push([dx, dy, d]);
      if (cell.length >= 3) cell = clip2(cell, dx, dy, d);
    }
    return { polygon: cell, cuts };
  });
}

/** Whether a point is inside a convex or concave polygon, either winding. */
function inside(p: Point[], q: Point): boolean {
  return contains(p, q);
}

function polyCentre(p: Point[]): Point {
  return [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length];
}

const at = (pl: Plate, a: number, b: number, o: number): THREE.Vector3 => pl.origin.clone().addScaledVector(pl.u, a).addScaledVector(pl.v, b).addScaledVector(pl.n, o);

/** Where a storey starts (m above the ground), for 0…storeys. */
export function levelsOf(plan: BuildingPlan): number[] {
  const levels = [0];
  for (let k = 1; k < plan.storeys; k++) levels.push(plan.groundFloorHeight + (k - 1) * plan.floorHeight);
  levels.push(plan.height);
  return levels;
}

/** Distance from a point to a segment, in 2D. */
function toSegment(q: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const l = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dz) / l));
  return Math.hypot(q[0] - a[0] - dx * t, q[1] - a[1] - dz * t);
}

/** Break a building up into parts (see the top of this file). */
export function fracture(plan: BuildingPlan, settings: BuildingSettings, ground: number): Fractured {
  const s = settings.damage;
  const rng = new Rng(plan.seed).fork('fracture');
  const levels = levelsOf(plan);
  const { outline, hole, parts: pieces } = plan.footprint;
  const rings: [Point[], number][] = [[outline, 1], ...(hole ? [[hole, -1] as [Point[], number]] : [])];

  // How big the parts are: smaller with more detail, bigger for big buildings.
  const sides: { facade: Facade; a: Point; b: Point }[] = [];
  for (const [ring, sign] of rings)
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      const facade = new Facade(a, b, sign, ground);
      if (facade.length >= 0.05) sides.push({ facade, a, b });
    });
  const wallArea = sides.reduce((sum, x) => sum + x.facade.length, 0) * plan.height;
  const floorArea = pieces.reduce((sum, p) => sum + Math.abs(area2(p)), 0) * plan.storeys;
  let size = s.partSize / Math.sqrt(Math.max(0.05, s.detail));
  const count = wallArea / size ** 2 + floorArea / (size * s.slabFactor) ** 2;
  const most = s.maxParts * Math.max(0.05, s.detail);
  if (count > most) size *= Math.sqrt(count / most);

  const built = buildBuilding(plan, settings, ground);
  // The plates.
  const plates: Plate[] = [];
  const wallOf: Plate[] = [];
  for (const [side, { facade }] of sides.entries()) {
    const plate: Plate = { kind: WALL, origin: facade.at(0, 0, 0), u: facade.along, v: new THREE.Vector3(0, 1, 0), n: facade.out, polygon: [[0, 0], [facade.length, 0], [facade.length, plan.height], [0, plan.height]], back: s.wall, storey: 0, side, roof: false, cover: false, size };
    plates.push(plate);
    wallOf.push(plate);
  }
  // Floors: each convex piece of the footprint, its sides on the outline moved in by the wall.
  const onRing = (a: Point, b: Point) => sides.some((x) => toSegment(a, x.a, x.b) < 1e-3 && toSegment(b, x.a, x.b) < 1e-3);
  const inset = pieces.map((piece) => {
    let p = area2(piece) < 0 ? piece.slice().reverse() : piece.slice();
    const edges = p.map((a, i) => [a, p[(i + 1) % p.length]] as [Point, Point]);
    for (const [a, b] of edges) {
      if (!onRing(a, b)) continue;
      // Positive winding: the inside is to the left of a → b in (x, z).
      const l = dist(a, b) || 1;
      const nx = (b[1] - a[1]) / l;
      const nz = -(b[0] - a[0]) / l;
      p = clip2(p, nx, nz, nx * a[0] + nz * a[1] - s.wall);
    }
    return p;
  });
  for (let k = 1; k <= plan.storeys; k++)
    for (const p of inset) {
      if (p.length < 3) continue;
      // u = x, v = -z, so n = u × v is up; (x, z) → (x, -z).
      plates.push({ kind: SLAB, origin: new THREE.Vector3(0, ground + levels[k], 0), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 0, -1), n: new THREE.Vector3(0, 1, 0), polygon: p.map(([x, z]) => [x, -z]), back: s.slab, storey: k - 1, side: -1, roof: k === plan.storeys, cover: false, size: size * s.slabFactor });
    }
  // A pitched roof: each face, and each gable end, a plate of its own, thick inwards.
  const covers: Plate[] = [];
  for (const face of built.roofFaces) {
    const [p0, p1, p2] = face.points;
    const u = p1.clone().sub(p0).normalize();
    const n = p1.clone().sub(p0).cross(p2.clone().sub(p0)).normalize();
    if (n.dot(face.out) < 0) n.negate();
    const v = n.clone().cross(u);
    const plate: Plate = {
      kind: SLAB,
      origin: p0.clone(),
      u,
      v,
      n,
      polygon: face.points.map((q) => {
        const d = q.clone().sub(p0);
        return [d.dot(u), d.dot(v)] as Point;
      }),
      back: face.gable ? s.wall : s.roofThickness,
      storey: plan.storeys - 1,
      side: -1,
      roof: false,
      cover: true,
      size: size * s.slabFactor,
    };
    plates.push(plate);
    covers.push(plate);
  }

  // Cut every plate.
  const cells: Cell[] = [];
  const byPlate = new Map<Plate, Cell[]>();
  for (const plate of plates) {
    const poly = area2(plate.polygon) < 0 ? plate.polygon.slice().reverse() : plate.polygon;
    const us = poly.map((p) => p[0]);
    const vs = poly.map((p) => p[1]);
    const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
    const list: Cell[] = [];
    for (const c of voronoi(poly, plate.size, s.jitter, rng)) {
      if (c.polygon.length < 3 || Math.abs(area2(c.polygon)) < 1e-4) continue;
      const cu = c.polygon.map((p) => p[0]);
      const cv = c.polygon.map((p) => p[1]);
      const box = [Math.min(...cu), Math.max(...cu), Math.min(...cv), Math.max(...cv)];
      const open: [number, number, number, number] = [box[0] - u0 < 1e-3 ? -Infinity : box[0], u1 - box[1] < 1e-3 ? Infinity : box[1], box[2] - v0 < 1e-3 ? -Infinity : box[2], v1 - box[3] < 1e-3 ? Infinity : box[3]];
      const cell: Cell = { plate, polygon: c.polygon, cuts: c.cuts, open, position: [], color: [] };
      list.push(cell);
      cells.push(cell);
    }
    byPlate.set(plate, list);
  }

  // The building's own triangles go into the parts they are in.
  const tri: number[] = [];
  const col: number[] = [];
  for (const m of [built.base, built.detail]) {
    for (const v of m.position) tri.push(v);
    for (const v of m.color) col.push(v);
  }
  // The glass stays the building module's: panes that still break, on the part they sit on.
  const roof = plates.filter((p) => p.roof);
  const corners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const plane = new THREE.Vector3();
  for (let i = 0; i < tri.length; i += 9) {
    for (let k = 0; k < 3; k++) corners[k].fromArray(tri, i + k * 3);
    const cx = (corners[0].x + corners[1].x + corners[2].x) / 3;
    const cy = (corners[0].y + corners[1].y + corners[2].y) / 3;
    const cz = (corners[0].z + corners[1].z + corners[2].z) / 3;
    const q: Point = [cx, cz];
    let nearest = 0;
    let best = Infinity;
    sides.forEach((x, j) => {
      const d = toSegment(q, x.a, x.b);
      if (d < best) {
        best = d;
        nearest = j;
      }
    });
    const within = inside(outline, q) && !(hole && inside(hole, q));
    // On the roof: inside, away from the walls, at the top.
    let targets: Plate[];
    if (covers.length && cy > ground + plan.height + 0.02) {
      // Above the walls of a pitched roof: the roof face (or gable) it lies in, or nearest to.
      const c = new THREE.Vector3(cx, cy, cz);
      let pick = covers[0];
      let score = Infinity;
      for (const pl of covers) {
        const d = c.clone().sub(pl.origin);
        const off = Math.abs(d.dot(pl.n)) + (inside(pl.polygon, [d.dot(pl.u), d.dot(pl.v)]) ? 0 : 100);
        if (off < score) {
          score = off;
          pick = pl;
        }
      }
      targets = [pick];
    } else if (within && best > s.wall + 0.05 && cy > ground + plan.height - 0.5 && roof.length) {
      const holding = roof.filter((r) => inside(r.polygon.map(([x, mz]) => [x, -mz] as Point), q));
      targets = holding.length ? holding : [roof.reduce((a, r) => (Math.abs(area2(r.polygon)) > Math.abs(area2(a.polygon)) ? r : a))];
    } else targets = [wallOf[nearest]];
    const [r, g, b] = [col[i], col[i + 1], col[i + 2]];
    for (const pl of targets) {
      const local = corners.map((c) => {
        const d = c.clone().sub(pl.origin);
        return [d.dot(pl.u), d.dot(pl.v)];
      });
      const lu = [Math.min(...local.map((l) => l[0])), Math.max(...local.map((l) => l[0]))];
      const lv = [Math.min(...local.map((l) => l[1])), Math.max(...local.map((l) => l[1]))];
      for (const cell of byPlate.get(pl) ?? []) {
        const [a0, a1, b0, b1] = cell.open;
        if (lu[1] < a0 || lu[0] > a1 || lv[1] < b0 || lv[0] > b1) continue;
        let poly = corners.map((c) => c.clone());
        for (const [nu, nv, d] of cell.cuts) {
          // In 3D: (nu·u + nv·v) · (p − origin) ≤ d.
          plane.copy(pl.u).multiplyScalar(nu).addScaledVector(pl.v, nv);
          poly = clipBelow(poly, plane, -d - plane.dot(pl.origin));
          if (poly.length < 3) break;
        }
        for (let k = 1; k < poly.length - 1; k++)
          for (const v of [poly[0], poly[k], poly[k + 1]]) {
            cell.position.push(v.x, v.y, v.z);
            cell.color.push(r, g, b);
          }
      }
    }
  }

  // Each part's own faces, its prism and what it is.
  const plaster = new THREE.Color(s.colors.plaster);
  const floor = new THREE.Color(s.colors.floor);
  const concrete = new THREE.Color(s.colors.concrete);
  const face = (cell: Cell, pts: THREE.Vector3[], c: THREE.Color, out: THREE.Vector3) => {
    const e1 = pts[1].clone().sub(pts[0]);
    const e2 = pts[2].clone().sub(pts[0]);
    const q = e1.cross(e2).dot(out) < 0 ? pts.slice().reverse() : pts;
    for (let k = 1; k < q.length - 1; k++)
      for (const v of [q[0], q[k], q[k + 1]]) {
        cell.position.push(v.x, v.y, v.z);
        cell.color.push(c.r, c.g, c.b);
      }
  };
  const parts: Part[] = cells.map((cell) => {
    const pl = cell.plate;
    const front = cell.polygon.map(([a, b]) => at(pl, a, b, 0));
    const back = cell.polygon.map(([a, b]) => at(pl, a, b, -pl.back));
    const wall = pl.kind === WALL;
    // The inside face of a wall; a floor's top (not the roof's: the roof is drawn) and its ceiling.
    // Under a roof face: its boards (the floor colour); behind a gable: plaster.
    if (wall || pl.cover) face(cell, back, pl.cover && pl.back !== s.wall ? floor : plaster, pl.n.clone().negate());
    else {
      if (!pl.roof) face(cell, front, floor, pl.n);
      face(cell, back, plaster, pl.n.clone().negate());
    }
    // The broken sides, concrete.
    const mid = front.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(front.length);
    const planes: number[] = [];
    for (let i = 0; i < front.length; i++) {
      const j = (i + 1) % front.length;
      const out = front[i].clone().add(front[j]).multiplyScalar(0.5).sub(mid);
      // Not the bottom of a wall that stands on the ground.
      const [a, b] = [cell.polygon[i], cell.polygon[j]];
      if (!(wall && a[1] < 1e-3 && b[1] < 1e-3)) {
        // On the plate's edge it may lie in another surface (a wall's end in the facade round the
        // corner): a little into the part, so the two do not flicker.
        const edge = onEdge(pl.polygon, a, b) ? out.clone().normalize().multiplyScalar(-EDGE_IN) : new THREE.Vector3();
        face(cell, [front[i], front[j], back[j], back[i]].map((v) => v.clone().add(edge)), concrete, out);
      }
      const n = new THREE.Vector3().subVectors(front[j], front[i]).cross(pl.n).normalize();
      if (n.dot(out) < 0) n.negate();
      planes.push(n.x, n.y, n.z, -n.dot(front[i]));
    }
    planes.push(pl.n.x, pl.n.y, pl.n.z, -pl.n.dot(front[0]));
    const nb = pl.n.clone().negate();
    planes.push(nb.x, nb.y, nb.z, -nb.dot(back[0]));
    const hull = new Float32Array([...front, ...back].flatMap((v) => [v.x, v.y, v.z]));
    const box = new THREE.Box3().setFromArray(hull);
    const area = Math.abs(area2(cell.polygon));
    const centre = mid.addScaledVector(pl.n, -pl.back / 2);
    let storey = pl.storey;
    if (wall) for (let k = 0; k < plan.storeys; k++) if (centre.y - ground >= levels[k]) storey = k;
    return {
      kind: pl.kind,
      side: pl.side,
      normal: [pl.n.x, pl.n.y, pl.n.z],
      storey,
      centre: [centre.x, centre.y, centre.z],
      area,
      hull,
      planes: new Float32Array(planes),
      position: new Float32Array(cell.position),
      color: new Float32Array(cell.color),
      box: new Float32Array([box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z]),
      grounded: wall && box.min.y < ground + 0.05,
      cover: pl.cover,
    };
  });

  const touching = touchingParts(parts);
  // A roof face rests on the tops of the walls (and the attic floor) along a line, where its
  // underside is a little above them: it rests on those that at least two of its corners, or theirs,
  // come close to.
  const top = plan.storeys - 1;
  const close = (a: Part, b: Part) => {
    let n = 0;
    for (let k = 0; k < a.hull.length; k += 3) if (near(b, a.hull[k], a.hull[k + 1], a.hull[k + 2], s.roofRest)) n++;
    return n;
  };
  parts.forEach((a, i) => {
    if (!a.cover) return;
    parts.forEach((b, j) => {
      if (b.cover || b.storey !== top) return;
      const [p, q] = [a.box, b.box];
      const m = s.roofRest;
      if (p[0] > q[3] + m || q[0] > p[3] + m || p[1] > q[4] + m || q[1] > p[4] + m || p[2] > q[5] + m || q[2] > p[5] + m) return;
      if (close(a, b) + close(b, a) < 2) return;
      if (!touching[i].includes(j)) touching[i].push(j);
      if (!touching[j].includes(i)) touching[j].push(i);
    });
  });
  const wallAreas = levels.slice(0, -1).map(() => 0);
  const sideArea = levels.slice(0, -1).map(() => sides.map(() => 0));
  for (const p of parts)
    if (p.kind === WALL) {
      wallAreas[p.storey] += p.area;
      sideArea[p.storey][p.side] += p.area;
    }
  return { id: plan.id, parts, touching, baseline: supportCost(parts, touching, parts.map(() => true)), levels, wallArea: wallAreas, sideArea, sides: sides.map((x) => [x.a, x.b]), ground };
}

/** Whether a point is within `eps` of a part's prism. */
export function near(part: Part, x: number, y: number, z: number, eps: number): boolean {
  const pl = part.planes;
  for (let i = 0; i < pl.length; i += 4) if (pl[i] * x + pl[i + 1] * y + pl[i + 2] * z + pl[i + 3] > eps) return false;
  return true;
}

/** Which parts touch: a corner of one lies on (or in) the other. */
export function touchingParts(parts: Part[], eps = 0.03): number[][] {
  const cell = 2;
  const grid = new Map<string, number[]>();
  parts.forEach((p, i) => {
    const b = p.box;
    for (let x = Math.floor((b[0] - eps) / cell); x <= Math.floor((b[3] + eps) / cell); x++)
      for (let y = Math.floor((b[1] - eps) / cell); y <= Math.floor((b[4] + eps) / cell); y++)
        for (let z = Math.floor((b[2] - eps) / cell); z <= Math.floor((b[5] + eps) / cell); z++) {
          const key = `${x},${y},${z}`;
          const list = grid.get(key);
          if (list) list.push(i);
          else grid.set(key, [i]);
        }
  });
  const out: Set<number>[] = parts.map(() => new Set());
  const corner = (a: Part, b: Part) => {
    const h = a.hull;
    for (let k = 0; k < h.length; k += 3) if (near(b, h[k], h[k + 1], h[k + 2], eps)) return true;
    return false;
  };
  for (const list of grid.values())
    for (let x = 0; x < list.length; x++)
      for (let y = x + 1; y < list.length; y++) {
        const i = list[x];
        const j = list[y];
        if (out[i].has(j)) continue;
        const a = parts[i].box;
        const b = parts[j].box;
        if (a[0] > b[3] + eps || b[0] > a[3] + eps || a[1] > b[4] + eps || b[1] > a[4] + eps || a[2] > b[5] + eps || b[2] > a[5] + eps) continue;
        if (corner(parts[i], parts[j]) || corner(parts[j], parts[i])) {
          out[i].add(j);
          out[j].add(i);
        }
      }
  return out.map((s) => [...s].sort((a, b) => a - b));
}

/**
 * For every standing part, the fewest sideways metres its load travels through standing parts to
 * the ground (Infinity when it does not reach it). Going straight down is free.
 */
export function supportCost(parts: Part[], touching: number[][], standing: boolean[]): Float64Array {
  const cost = new Float64Array(parts.length).fill(Infinity);
  // A small binary heap of [cost, index].
  const heap: [number, number][] = [];
  const push = (c: number, i: number) => {
    heap.push([c, i]);
    let k = heap.length - 1;
    while (k > 0) {
      const up = (k - 1) >> 1;
      if (heap[up][0] <= heap[k][0]) break;
      [heap[up], heap[k]] = [heap[k], heap[up]];
      k = up;
    }
  };
  const pop = (): [number, number] => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let k = 0;
      for (;;) {
        const l = k * 2 + 1;
        const r = l + 1;
        let m = k;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]];
        k = m;
      }
    }
    return top;
  };
  parts.forEach((p, i) => {
    if (standing[i] && p.grounded) {
      cost[i] = 0;
      push(0, i);
    }
  });
  while (heap.length) {
    const [c, i] = pop();
    if (c > cost[i]) continue;
    const a = parts[i].centre;
    for (const j of touching[i]) {
      if (!standing[j]) continue;
      const b = parts[j].centre;
      const next = c + Math.hypot(a[0] - b[0], a[2] - b[2]);
      if (next < cost[j] - EPS) {
        cost[j] = next;
        push(next, j);
      }
    }
  }
  return cost;
}
