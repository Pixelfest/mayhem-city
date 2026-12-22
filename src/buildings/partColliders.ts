import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { Part } from './fracture';
import type { Wreck } from './wreck';

/** A wreck whose parts are getting their colliders. */
interface Raising {
  wreck: Wreck;
  /** The colliders of the whole building: they stay until every part has its own. */
  standIns: number[];
  /** Its parts in the order they get theirs, and how far that is. */
  order: number[];
  next: number;
  /** 1 while Rapier's queries do not find the part: no collider yet, or one made since the last physics step. */
  waiting: Uint8Array;
  /** Made since the last physics step. */
  made: number[];
  /** Hit in this very step: until the next one only shots meet its waiting parts (`cast`). */
  fresh: boolean;
}

const NO_TURN = { x: 0, y: 0, z: 0, w: 1 };
const ORIGIN = { x: 0, y: 0, z: 0 };
/** Up to this many 1 m cells, the wreck's grid finds the parts near a ray; beyond, every part's box is tried. */
const GRID_CELLS = 16;
/** Play (m) in the box tests ahead of Rapier's exact one. */
const PLAY = 0.01;

/**
 * Gives the parts of a building that was hit their colliders over a number of steps: making the
 * 1,200 to 1,900 of a building at once took most of the step a rocket hit in. A fixed number per
 * step (`damage.collidersPerStep`) over all buildings together, the building hit first first, and
 * in it the parts nearest the impact first. Parts that fall before their turn never get one.
 *
 * Until its last part has its collider, the colliders of the whole building stay as *stand-ins*:
 * nobody walks into it or drops through its roof. They are a solid block, without the hole and with
 * the rubble inside it, so rays leave them out (`isStandIn`) and meet the parts still waiting
 * through `cast` and `project`, with Rapier's own shape test: they find what they would have
 * found with all colliders made at once.
 */
export class PartColliders {
  private readonly raising: Raising[] = [];
  private readonly standIns = new Set<number>();

  constructor(
    private readonly physics: RAPIER.World,
    /** A part got its collider. */
    private readonly onMade: (wreck: Wreck, part: number, collider: number) => void,
    /** A stand-in is about to go. */
    private readonly onStandInGone: (wreck: Wreck, collider: number) => void,
  ) {}

  /** A building became a wreck, hit at `at`: its parts are to get colliders, `standIns` stay until then. */
  start(wreck: Wreck, standIns: number[], at: THREE.Vector3): void {
    const { parts } = wreck.f;
    const box = new THREE.Box3();
    const distance = parts.map(({ box: b }) => {
      box.min.set(b[0], b[1], b[2]);
      box.max.set(b[3], b[4], b[5]);
      return box.distanceToPoint(at);
    });
    const order = parts.map((_, i) => i).sort((a, b) => distance[a] - distance[b] || a - b);
    this.raising.push({ wreck, standIns: [...standIns], order, next: 0, waiting: new Uint8Array(parts.length).fill(1), made: [], fresh: true });
    for (const handle of standIns) this.standIns.add(handle);
  }

  isStandIn(collider: number): boolean {
    return this.standIns.has(collider);
  }

  /** Parts still to be looked at, over all wrecks (0: every wreck has its own colliders). */
  get left(): number {
    return this.raising.reduce((n, r) => n + r.order.length - r.next, 0);
  }

  /** Before the physics step: the next `count` colliders. */
  update(count: number): void {
    let room = count;
    for (const r of this.raising) {
      r.fresh = false;
      while (room > 0 && r.next < r.order.length) {
        const i = r.order[r.next++];
        if (!r.wreck.standing[i]) continue;
        const desc = describePart(r.wreck.f.parts[i]);
        if (!desc) {
          r.waiting[i] = 0;
          continue;
        }
        const { handle } = this.physics.createCollider(desc);
        r.wreck.colliders[i] = handle;
        r.made.push(i);
        this.onMade(r.wreck, i, handle);
        room--;
      }
    }
  }

  /** After the physics step: Rapier finds the new colliders now, so a wreck that has them all loses its stand-ins. */
  afterPhysics(): void {
    for (let k = 0; k < this.raising.length; k++) {
      const r = this.raising[k];
      for (const i of r.made) r.waiting[i] = 0;
      r.made.length = 0;
      if (r.next < r.order.length) continue;
      for (const handle of r.standIns) {
        this.onStandInGone(r.wreck, handle);
        this.standIns.delete(handle);
        this.physics.removeCollider(this.physics.getCollider(handle), false);
      }
      this.raising.splice(k--, 1);
    }
  }

  /** The building is taken away, and its owner removes its colliders: nothing more to make. */
  forget(wreck: Wreck): void {
    const k = this.raising.findIndex((r) => r.wreck === wreck);
    if (k < 0) return;
    for (const handle of this.raising[k].standIns) this.standIns.delete(handle);
    this.raising.splice(k, 1);
  }

  /**
   * The first standing part along a ray that Rapier's queries do not find yet, as they would (with
   * a stand-in of its building as the collider); `solid` as in `World.castRay`. A building hit in
   * this very step counts only with `fresh` (a shot must not pass through it). The rubble and the
   * people of that blast do not see its parts before the next physics step, as with colliders made
   * in the step of the hit.
   */
  cast(from: THREE.Vector3, direction: THREE.Vector3, length: number, solid: boolean, fresh = false): { toi: number; normal: RAPIER.Vector; collider: number } | null {
    let best: { toi: number; normal: RAPIER.Vector; collider: number } | null = null;
    let ray: RAPIER.Ray | null = null;
    for (const r of this.raising) {
      if (r.fresh && !fresh) continue;
      const reach: number = best ? best.toi : length;
      const endX = from.x + direction.x * reach;
      const endZ = from.z + direction.z * reach;
      for (const i of this.near(r, Math.min(from.x, endX), Math.min(from.z, endZ), Math.max(from.x, endX), Math.max(from.z, endZ))) {
        const part = r.wreck.f.parts[i];
        const most: number = best ? best.toi : length;
        if (!meetsBox(part.box, from, direction, most)) continue;
        const shape = describePart(part)?.shape;
        ray ??= new RAPIER.Ray(from, direction);
        const hit = shape?.castRayAndGetNormal(ray, ORIGIN, NO_TURN, most, solid);
        if (hit && (!best || hit.timeOfImpact < best.toi)) best = { toi: hit.timeOfImpact, normal: hit.normal, collider: r.standIns[0] };
      }
    }
    return best;
  }

  /** The nearest point on the surface of a waiting part within `reach` of `at` (as `World.projectPoint`, not solid). */
  project(at: THREE.Vector3, reach: number): { point: RAPIER.Vector; isInside: boolean } | null {
    let best: { point: RAPIER.Vector; isInside: boolean } | null = null;
    let most = reach;
    for (const r of this.raising) {
      if (r.fresh) continue;
      const far = Number.isFinite(most) ? most : 1e6;
      for (const i of this.near(r, at.x - far, at.z - far, at.x + far, at.z + far)) {
        const part = r.wreck.f.parts[i];
        const b = part.box;
        const dx = Math.max(b[0] - at.x, 0, at.x - b[3]);
        const dy = Math.max(b[1] - at.y, 0, at.y - b[4]);
        const dz = Math.max(b[2] - at.z, 0, at.z - b[5]);
        if (Math.hypot(dx, dy, dz) >= most) continue;
        const hit = projectOnPart(part, at);
        if (!hit) continue;
        const d = Math.hypot(hit.point.x - at.x, hit.point.y - at.y, hit.point.z - at.z);
        if (d >= most) continue;
        most = d;
        best = hit;
      }
    }
    return best;
  }

  /** The waiting, standing parts of a wreck that may touch this rectangle on the ground. */
  private *near(r: Raising, x0: number, z0: number, x1: number, z1: number): Generator<number> {
    const { wreck, waiting } = r;
    const a = wreck.area;
    const left = Math.max(x0, a[0]) - PLAY;
    const top = Math.max(z0, a[1]) - PLAY;
    const right = Math.min(x1, a[2]) + PLAY;
    const bottom = Math.min(z1, a[3]) + PLAY;
    if (left > right || top > bottom) return;
    const cells = (Math.floor(right) - Math.floor(left) + 1) * (Math.floor(bottom) - Math.floor(top) + 1);
    if (cells <= GRID_CELLS) {
      for (const i of wreck.partsIn(left, top, right, bottom)) if (waiting[i] && wreck.standing[i]) yield i;
      return;
    }
    for (let i = 0; i < waiting.length; i++) if (waiting[i] && wreck.standing[i]) yield i;
  }
}

/** A part's collider: its prism as it is, else the hull of its corners. */
function describePart(part: Part): RAPIER.ColliderDesc | null {
  return RAPIER.ColliderDesc.convexMesh(part.hull, prismFaces(part.hull)) ?? RAPIER.ColliderDesc.convexHull(part.hull);
}

/** The nearest point on a part's surface, whether it has a collider yet or not. */
export function projectOnPart(part: Part, at: THREE.Vector3): { point: RAPIER.Vector; isInside: boolean } | null {
  return describePart(part)?.shape.projectPoint(ORIGIN, NO_TURN, at, false) ?? null;
}

/** Whether a ray meets a box (x0, y0, z0, x1, y1, z1), with a little play, within `length`. */
function meetsBox(b: ArrayLike<number>, from: THREE.Vector3, way: THREE.Vector3, length: number): boolean {
  let enter = 0;
  let leave = length;
  for (let k = 0; k < 3; k++) {
    const o = k === 0 ? from.x : k === 1 ? from.y : from.z;
    const d = k === 0 ? way.x : k === 1 ? way.y : way.z;
    const lo = b[k] - PLAY - o;
    const hi = b[k + 3] + PLAY - o;
    if (d === 0) {
      if (lo > 0 || hi < 0) return false;
      continue;
    }
    enter = Math.max(enter, Math.min(lo / d, hi / d));
    leave = Math.min(leave, Math.max(lo / d, hi / d));
    if (enter > leave) return false;
  }
  return true;
}

/**
 * The faces of a part's prism (n front corners, then the n back ones), turned outwards: Rapier then
 * need not work out the hull itself. Which way the front goes round depends on the plate.
 */
const faces = new Map<string, Uint32Array>();
function prismFaces(hull: Float32Array): Uint32Array {
  const n = hull.length / 6;
  const c = (i: number) => new THREE.Vector3(hull[i * 3], hull[i * 3 + 1], hull[i * 3 + 2]);
  const front = c(1).sub(c(0)).cross(c(2).sub(c(0)));
  const out = c(0).sub(c(n));
  const turned = front.dot(out) < 0;
  const key = `${n}${turned}`;
  const known = faces.get(key);
  if (known) return known;
  const list: number[] = [];
  const tri = (a: number, b: number, d: number) => (turned ? list.push(a, d, b) : list.push(a, b, d));
  for (let i = 1; i < n - 1; i++) {
    tri(0, i, i + 1);
    tri(n, n + i + 1, n + i);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    tri(i, n + j, j);
    tri(i, n + i, n + j);
  }
  const array = new Uint32Array(list);
  faces.set(key, array);
  return array;
}
