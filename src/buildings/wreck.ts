/**
 * A building that has been hit: it is drawn as its parts (fracture.ts), one mesh per storey, and
 * keeps which parts still stand and which are cracked. The rules for what gives way (all numbers in
 * `settings.damage`):
 *
 * - **Sides:** where one side of a storey has lost its walls down to `storeyFails` (cracked parts
 *   count `crackedHolds`), that side gives way: what is left of its walls there, and the floor above it up to
 *   `sideReach` m in, crumble. What it held up then falls by the support rule: part of the building
 *   comes down.
 * - **Storeys:** a storey with two sides gone, or with all its walls down to `storeyFails`, gives
 *   way altogether: its walls and its ceiling crumble. The ground floor leaves a jagged stump.
 * - **The whole building:** with less than `standingLeast` of its parts standing, the ground floor
 *   gives way, and everything above comes down.
 * - **Support:** a part stands when it hangs together with the ground through standing parts, and
 *   its cheapest way down (sideways metres only) is at most `span` longer than when the building was
 *   whole (`floorSpan` for a floor), and it is held by more than one standing neighbour (or stands
 *   on the ground). What fails falls as connected sections.
 * - **Crushing:** a section that drops `crushDrop` m onto a storey and weighs at least `crushShare`
 *   of it crushes that storey too and falls on: a building pancakes down.
 *
 * Colliders and the pieces that fly are the module's (buildingsModule.ts, debris.ts).
 */
import * as THREE from 'three';
import { WALL, supportCost, type DamageSettings, type Fractured } from './fracture';
import type { BuildingPlan } from './plan';

export class Wreck {
  readonly standing: boolean[];
  readonly cracked: Uint8Array;
  /** Collider handle per part, -1 when it has none (any more). */
  readonly colliders: Float64Array;
  /** Per storey: gave way; and per storey and side. */
  readonly failed: boolean[];
  readonly sideFailed: boolean[][];
  /** Seconds to the next look at what still stands; Infinity when all is quiet. */
  next = Infinity;
  /** All of it came down. */
  down = false;
  /** Its footprint (x0, z0, x1, z1), round all its parts. */
  readonly area: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  /** Where it was last hit: sections lean towards it. */
  last: THREE.Vector3 | null = null;
  private readonly meshes: THREE.Mesh[] = [];
  private readonly dirty = new Set<number>();
  private readonly grid = new Map<number, number[]>();
  private readonly storeyArea: number[];
  private readonly storeys: number;
  /** The parts of each storey, in order. */
  private readonly byStorey: number[][];

  constructor(
    readonly plan: BuildingPlan,
    readonly f: Fractured,
    private readonly group: THREE.Group,
    material: THREE.Material,
    private readonly s: DamageSettings,
  ) {
    const n = f.parts.length;
    this.standing = new Array(n).fill(true);
    this.cracked = new Uint8Array(n);
    this.colliders = new Float64Array(n).fill(-1);
    this.storeys = f.levels.length - 1;
    this.failed = new Array(this.storeys).fill(false);
    this.sideFailed = f.sideArea.map((sides) => sides.map(() => false));
    this.storeyArea = new Array(this.storeys).fill(0);
    this.byStorey = Array.from({ length: Math.max(this.storeys, 1) }, () => []);
    f.parts.forEach((p, i) => {
      this.storeyArea[p.storey] += p.area;
      (this.byStorey[p.storey] ??= []).push(i);
      const b = p.box;
      this.area[0] = Math.min(this.area[0], b[0]);
      this.area[1] = Math.min(this.area[1], b[2]);
      this.area[2] = Math.max(this.area[2], b[3]);
      this.area[3] = Math.max(this.area[3], b[5]);
      for (let x = Math.floor(b[0]); x <= Math.floor(b[3]); x++)
        for (let z = Math.floor(b[2]); z <= Math.floor(b[5]); z++) {
          const key = gridKey(x, z);
          const list = this.grid.get(key);
          if (list) list.push(i);
          else this.grid.set(key, [i]);
        }
    });
    for (let k = 0; k < this.storeys; k++) {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
      mesh.name = `wreck-${plan.id}-${k}`;
      mesh.castShadow = mesh.receiveShadow = true;
      this.meshes.push(mesh);
      group.add(mesh);
      this.dirty.add(k);
    }
    // Drawn with the next frame (`redraw`).
  }

  get standingCount(): number {
    return this.standing.reduce((s, x) => s + (x ? 1 : 0), 0);
  }

  /** It no longer stands (the module takes its collider and sends it flying). */
  take(i: number): void {
    this.standing[i] = false;
    this.dirty.add(this.f.parts[i].storey);
    this.next = Math.min(this.next, this.s.wave);
  }

  crack(i: number): void {
    if (this.cracked[i]) return;
    this.cracked[i] = 1;
    this.next = Math.min(this.next, this.s.wave);
  }

  /**
   * Redraw the storeys that changed. Only drawing: the module calls it once per drawn frame, and
   * nothing in the simulation reads the meshes.
   */
  redraw(): void {
    const box = new THREE.Box3();
    for (const k of this.dirty) {
      const parts = this.byStorey[k] ?? [];
      let n = 0;
      box.makeEmpty();
      for (const i of parts) {
        if (!this.standing[i]) continue;
        const p = this.f.parts[i];
        n += p.position.length;
        const b = p.box;
        box.expandByPoint(new THREE.Vector3(b[0], b[1], b[2])).expandByPoint(new THREE.Vector3(b[3], b[4], b[5]));
      }
      const position = new Float32Array(n);
      const color = new Float32Array(n);
      let at = 0;
      for (const i of parts) {
        if (!this.standing[i]) continue;
        const p = this.f.parts[i];
        position.set(p.position, at);
        color.set(p.color, at);
        at += p.position.length;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(color, 3));
      // Round the parts' boxes: much cheaper than over every corner, a little larger at most.
      geo.boundingSphere = n ? box.getBoundingSphere(new THREE.Sphere()) : new THREE.Sphere();
      this.meshes[k].geometry.dispose();
      this.meshes[k].geometry = geo;
    }
    this.dirty.clear();
  }

  /** Every part whose footprint cell (1 m) lies in x0…x1, z0…z1, standing or not, in order. */
  partsIn(x0: number, z0: number, x1: number, z1: number): number[] {
    const found = new Set<number>();
    for (let x = Math.floor(x0); x <= Math.floor(x1); x++)
      for (let z = Math.floor(z0); z <= Math.floor(z1); z++) for (const i of this.grid.get(gridKey(x, z)) ?? []) found.add(i);
    return [...found].sort((a, b) => a - b);
  }

  /** The top of the highest standing part under (x, z) that is no higher than y. */
  topBelow(x: number, z: number, y: number): { y: number; part: number } | null {
    const list = this.grid.get(gridKey(Math.floor(x), Math.floor(z)));
    if (!list) return null;
    let best: { y: number; part: number } | null = null;
    for (const i of list) {
      if (!this.standing[i]) continue;
      const b = this.f.parts[i].box;
      if (x < b[0] - 0.05 || x > b[3] + 0.05 || z < b[2] - 0.05 || z > b[5] + 0.05 || b[4] > y) continue;
      if (!best || b[4] > best.y) best = { y: b[4], part: i };
    }
    return best;
  }

  /** What is left of a storey's outer walls, 0…1; cracked parts count `crackedHolds`. */
  wallShare(k: number): number {
    let left = 0;
    this.f.parts.forEach((p, i) => {
      if (p.kind === WALL && p.storey === k && this.standing[i]) left += this.cracked[i] ? p.area * this.s.crackedHolds : p.area;
    });
    return this.f.wallArea[k] > 0 ? left / this.f.wallArea[k] : 1;
  }

  /** What is left of one side of a storey's walls, 0…1; cracked parts count `crackedHolds`. */
  sideShare(k: number, side: number): number {
    let left = 0;
    this.f.parts.forEach((p, i) => {
      if (p.kind === WALL && p.storey === k && p.side === side && this.standing[i]) left += this.cracked[i] ? p.area * this.s.crackedHolds : p.area;
    });
    const whole = this.f.sideArea[k][side];
    return whole > 0 ? left / whole : 1;
  }

  /**
   * What gives way now, if anything (lowest storey first): a whole storey (`side` null) or one side
   * of it. It is marked as failed.
   */
  failing(): { storey: number; side: number | null } | null {
    const total = this.standingCount / this.standing.length;
    if (!this.failed[0] && total < this.s.standingLeast) return { storey: this.fail(0), side: null };
    for (let k = 0; k < this.storeys; k++) {
      if (this.failed[k]) continue;
      if (this.wallShare(k) < this.s.storeyFails || this.sideFailed[k].filter(Boolean).length >= 2) return { storey: this.fail(k), side: null };
      for (let side = 0; side < this.sideFailed[k].length; side++) {
        // Short sides (a corner cut off) do not count on their own.
        if (this.sideFailed[k][side] || this.f.sideArea[k][side] < this.s.sideLeast) continue;
        if (this.sideShare(k, side) < this.s.storeyFails) {
          this.sideFailed[k][side] = true;
          return { storey: k, side };
        }
      }
    }
    return null;
  }

  private fail(k: number): number {
    this.failed[k] = true;
    if (k === 0) this.down = true;
    return k;
  }

  /**
   * The standing parts of a storey that crumble when it gives way. The ground floor keeps a jagged
   * stump: walls whose top is below a height that differs from part to part (no random numbers:
   * from where each part is).
   */
  crumbling(k: number, side: number | null = null): number[] {
    const out: number[] = [];
    const { parts, ground, levels, sides } = this.f;
    const along = side === null ? null : sides[side];
    // The floor along a side that gives way comes down to the middle of the building (a floor
    // spans from wall to wall; it does not hang from one).
    const reach = along ? Math.max(this.s.sideReach, 0.5 * Math.max(...sides.flatMap(([a]) => [toLine(a[0], a[1], along)]))) : 0;
    parts.forEach((p, i) => {
      if (!this.standing[i] || p.storey !== k) return;
      if (along) {
        // One side: its walls, and the floor near it.
        if (p.kind === WALL ? p.side !== side : toLine(p.centre[0], p.centre[2], along) > reach) return;
      }
      if (k === 0 && p.kind === WALL) {
        const wobble = 0.5 + 0.5 * Math.sin(p.centre[0] * 1.7 + p.centre[2] * 2.3);
        if (p.box[4] - ground < this.s.stump * levels[1] * wobble) return;
      }
      out.push(i);
    });
    return out;
  }

  /** Standing parts that are no longer held up, as connected sections. */
  unsupported(): number[][] {
    const { parts, touching, baseline } = this.f;
    const cost = supportCost(parts, touching, this.standing);
    const loose = new Set<number>();
    parts.forEach((p, i) => {
      if (!this.standing[i]) return;
      // Floors rest on walls: they may carry their load less far sideways than walls.
      const span = p.kind === WALL || p.cover ? this.s.span : this.s.floorSpan;
      if (!(cost[i] <= baseline[i] + span)) loose.add(i);
      // A piece held by one neighbour only, beside or above it (not on the ground, not standing on
      // it), is a dangling bit: it breaks off.
      else if (!p.grounded) {
        const held = touching[i].filter((j) => this.standing[j]);
        if (held.length === 0 || (held.length === 1 && parts[held[0]].centre[1] > p.centre[1] - this.s.restsOn)) loose.add(i);
      }
    });
    const groups: number[][] = [];
    for (const start of loose) {
      const group = [start];
      loose.delete(start);
      for (let k = 0; k < group.length; k++)
        for (const j of touching[group[k]])
          if (loose.has(j)) {
            loose.delete(j);
            group.push(j);
          }
      groups.push(group);
    }
    return groups;
  }

  /**
   * A falling section landed on this part, having dropped `drop` m: does it crush the storey? Then
   * that storey gives way (returned), else null.
   */
  crushed(part: number, drop: number, area: number): number | null {
    const k = this.f.parts[part].storey;
    if (this.failed[k] || drop < this.s.crushDrop || area < this.s.crushShare * this.storeyArea[k]) return null;
    return this.fail(k);
  }

  dispose(): void {
    for (const m of this.meshes) {
      this.group.remove(m);
      m.geometry.dispose();
    }
  }
}

/** A 1 m cell's key, as one number. */
const gridKey = (x: number, z: number): number => (x + 32768) * 65536 + (z + 32768);

/** How far (x, z) is from a side, measured on the ground. */
function toLine(x: number, z: number, [a, b]: [[number, number], [number, number]]): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const l = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l));
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
}
