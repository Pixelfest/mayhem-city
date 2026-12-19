/**
 * What comes off a building: its own parts. A loose part flies (no physics body: gravity, a spin,
 * one bounce) until it lands on the ground, on the heap of parts already lying there, or on a part
 * of a building that still stands, and then lies still. A section that gives way falls as one block,
 * leaning, until it hits something: it then breaks into its parts or, heavy enough, crushes the
 * storey it lands on (the caller decides). Flying parts are one mesh, rewritten once per drawn
 * frame (`sync`) into buffers that are kept; parts lying still go into batches that are only
 * rebuilt when one of them has to move again. A part in flight looks up what is under it only now
 * and then, and every step once it is close.
 */
import * as THREE from 'three';
import type { DamageSettings, Part } from './fracture';

/** What a part landed on: the ground, the heap, or a standing part of a building (`owner`, `part`). */
export interface Floor {
  y: number;
  owner: unknown;
  part: number;
}

export interface Piece {
  /** Triangle corners and hull corners around `at`, unturned; a colour per corner. */
  local: Float32Array;
  color: Float32Array;
  hull: Float32Array;
  at: THREE.Vector3;
  turn: THREE.Quaternion;
  velocity: THREE.Vector3;
  /** Turning speed (rad/s) about each axis. */
  spin: THREE.Vector3;
  bounced: boolean;
  /** Its area, for how hard it lands; out of its broad face, unturned. */
  area: number;
  normal: THREE.Vector3;
  /** The ground or floor whose heap it lies on. */
  surface?: number;
  /** Lying on a standing part: moves again when that part goes. */
  on: { owner: unknown; part: number } | null;
  batch: Batch | null;
  /** In flight: what is under it (looked up now and then), and seconds to the next look. */
  below?: { floor: Floor; top: number };
  lookIn?: number;
  /** Lying still: where it lies (kept until it moves again). */
  lies?: Extent;
  /** A tagged collapse piece can carry a source only while at rest. */
  onRest?: (position: THREE.Vector3 | null) => void;
  /** Debris that never lies: gone after `left` s, shrinking away over the last `fade` s. */
  life?: { left: number; fade: number };
}

interface Extent {
  lo: number;
  hi: number;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

export interface Block {
  /** The parts, as pieces around the block's middle. */
  pieces: Piece[];
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  /** Lean: axis (horizontal) and speed (rad/s). */
  axis: THREE.Vector3;
  leanSpeed: number;
  leaned: number;
  /** Height at which it started falling, or last hit something. */
  from: number;
  area: number;
  owner: unknown;
}

interface Batch {
  mesh: THREE.Mesh;
  pieces: Set<Piece>;
}

const GRAVITY = 9.81;
/** A heap cell's key: its column, row and surface level (half metres), as one number. */
const cellKey = (x: number, z: number, level: number): number => ((x + 32768) * 65536 + (z + 32768)) * 4096 + (level + 2048);
/** A cell of `restackCell` m's key. */
/** Every how many numbers of a hull to look at, to look at no more than `most` corners. */
const hullStride = (p: { hull: ArrayLike<number> }, most: number): number => 3 * Math.max(1, Math.ceil(p.hull.length / 3 / most));
const zoneKey = (x: number, z: number): number => (x + 32768) * 65536 + (z + 32768);
const cellOf = (key: number): [number, number] => {
  const xz = Math.floor(key / 4096);
  return [Math.floor(xz / 65536) - 32768, (xz % 65536) - 32768];
};
const m4 = new THREE.Matrix4();
const v = new THREE.Vector3();
const q = new THREE.Quaternion();
const e = new THREE.Euler();

/** A piece made of a part, around its middle. */
export function pieceOf(part: Part): Piece {
  const [cx, cy, cz] = part.centre;
  const around = (a: Float32Array) => {
    const out = new Float32Array(a.length);
    for (let i = 0; i < a.length; i += 3) {
      out[i] = a[i] - cx;
      out[i + 1] = a[i + 1] - cy;
      out[i + 2] = a[i + 2] - cz;
    }
    return out;
  };
  const local = around(part.position);
  return {
    local,
    color: part.color,
    hull: withBox(around(part.hull), local),
    at: new THREE.Vector3(cx, cy, cz),
    turn: new THREE.Quaternion(),
    velocity: new THREE.Vector3(),
    spin: new THREE.Vector3(),
    bounced: false,
    area: part.area,
    normal: new THREE.Vector3(...part.normal),
    on: null,
    batch: null,
  };
}

/**
 * Several parts that come off together as one piece (a chunk of a section that broke up): their
 * triangles round their joint middle; it lies down on the broad face of its biggest part.
 */
export function chunkOf(parts: Part[]): Piece {
  if (parts.length === 1) return pieceOf(parts[0]);
  let area = 0;
  const c = new THREE.Vector3();
  for (const p of parts) {
    c.x += p.centre[0] * p.area;
    c.y += p.centre[1] * p.area;
    c.z += p.centre[2] * p.area;
    area += p.area;
  }
  c.divideScalar(area || 1);
  const join = (key: 'position' | 'hull') => {
    const out = new Float32Array(parts.reduce((n, p) => n + p[key].length, 0));
    let k = 0;
    for (const p of parts) {
      const a = p[key];
      for (let i = 0; i < a.length; i += 3) {
        out[k++] = a[i] - c.x;
        out[k++] = a[i + 1] - c.y;
        out[k++] = a[i + 2] - c.z;
      }
    }
    return out;
  };
  const colors = new Float32Array(parts.reduce((n, p) => n + p.color.length, 0));
  let k = 0;
  for (const p of parts) {
    colors.set(p.color, k);
    k += p.color.length;
  }
  const local = join('position');
  const biggest = parts.reduce((a, b) => (b.area > a.area ? b : a));
  return {
    local,
    color: colors,
    hull: withBox(join('hull'), local),
    at: c,
    turn: new THREE.Quaternion(),
    velocity: new THREE.Vector3(),
    spin: new THREE.Vector3(),
    bounced: false,
    area,
    normal: new THREE.Vector3(...biggest.normal),
    on: null,
    batch: null,
  };
}

/**
 * A piece of something else (a tree), from its triangles in the world. `long`: it lies down along
 * its length, else upright as it is.
 */
export function pieceFromTriangles(position: Float32Array, color: Float32Array, long: boolean): Piece {
  const box = new THREE.Box3().setFromArray(position);
  const centre = box.getCenter(new THREE.Vector3());
  const local = new Float32Array(position.length);
  for (let i = 0; i < position.length; i += 3) {
    local[i] = position[i] - centre.x;
    local[i + 1] = position[i + 1] - centre.y;
    local[i + 2] = position[i + 2] - centre.z;
  }
  const size = box.getSize(new THREE.Vector3());
  // Wood lies along the ground: a way across its length goes up. Its length: the two corners
  // furthest apart (of a few).
  let normal = new THREE.Vector3(0, 1, 0);
  if (long) {
    const step = Math.max(3, Math.floor(local.length / 3 / 40)) * 3;
    let best = 0;
    const axis = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < local.length; i += step)
      for (let j = i + step; j < local.length; j += step) {
        const d = (local[i] - local[j]) ** 2 + (local[i + 1] - local[j + 1]) ** 2 + (local[i + 2] - local[j + 2]) ** 2;
        if (d > best) {
          best = d;
          axis.set(local[i] - local[j], local[i + 1] - local[j + 1], local[i + 2] - local[j + 2]);
        }
      }
    normal = axis.clone().cross(Math.abs(axis.y) < 0.9 * axis.length() ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize();
  }
  return {
    local,
    color,
    hull: withBox(new Float32Array(0), local),
    at: centre,
    turn: new THREE.Quaternion(),
    velocity: new THREE.Vector3(),
    spin: new THREE.Vector3(),
    bounced: false,
    area: size.x * size.z + size.y * Math.max(size.x, size.z),
    normal,
    on: null,
    batch: null,
  };
}

/**
 * A piece's corners: its own, and those of the box round all it carries (a balcony, a frame that
 * sticks out), so what it lands on and what lands on it know its whole size.
 */
export function withBox(hull: Float32Array, local: Float32Array): Float32Array {
  if (!local.length) return hull;
  const box = new THREE.Box3().setFromArray(local);
  const out = new Float32Array(hull.length + 24);
  out.set(hull);
  let k = hull.length;
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) out.set([x, y, z], (k += 3) - 3);
  return out;
}

/** Triangles of pieces where they are now, as one geometry. */
function placed(pieces: Iterable<Piece>): THREE.BufferGeometry {
  let n = 0;
  for (const p of pieces) n += p.local.length;
  const position = new Float32Array(n);
  const color = new Float32Array(n);
  placeInto(pieces, position, color);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(color, 3));
  geo.computeBoundingSphere();
  return geo;
}

/** Triangles of pieces where they are now, written into these arrays. */
function placeInto(pieces: Iterable<Piece>, position: Float32Array, color: Float32Array): void {
  let k = 0;
  for (const p of pieces) {
    const size = p.life ? Math.min(1, Math.max(0, p.life.left / Math.max(p.life.fade, 1e-3))) : 1;
    m4.compose(p.at, p.turn, v.set(size, size, size));
    const el = m4.elements;
    const a = p.local;
    for (let i = 0; i < a.length; i += 3) {
      const x = a[i];
      const y = a[i + 1];
      const z = a[i + 2];
      position[k + i] = el[0] * x + el[4] * y + el[8] * z + el[12];
      position[k + i + 1] = el[1] * x + el[5] * y + el[9] * z + el[13];
      position[k + i + 2] = el[2] * x + el[6] * y + el[10] * z + el[14];
    }
    color.set(p.color, k);
    k += a.length;
  }
}

/** The lowest corner of a piece's hull, turned and placed. */
function lowest(p: Piece): number {
  let low = Infinity;
  for (let i = 0; i < p.hull.length; i += 3) {
    v.set(p.hull[i], p.hull[i + 1], p.hull[i + 2]).applyQuaternion(p.turn);
    if (v.y < low) low = v.y;
  }
  return p.at.y + low;
}

/** The lowest point of a piece's own triangles (not its box), turned and placed. */
function lowestReal(p: Piece): number {
  let low = Infinity;
  for (let i = 0; i < p.local.length; i += 3) {
    v.set(p.local[i], p.local[i + 1], p.local[i + 2]).applyQuaternion(p.turn);
    if (v.y < low) low = v.y;
  }
  return p.local.length ? p.at.y + low : lowest(p);
}

/** A piece moving from where it landed to where it lies (it tips over, slides off a heap). */
interface Easing {
  p: Piece;
  fromAt: THREE.Vector3;
  fromTurn: THREE.Quaternion;
  toAt: THREE.Vector3;
  toTurn: THREE.Quaternion;
  age: number;
  time: number;
}

export class Debris {
  private flying: Piece[] = [];
  private easing: Easing[] = [];
  private blocks: Block[] = [];
  private batches: Batch[] = [];
  private settled: Piece[] = [];
  private resting = 0;
  private maxResting = 4000;
  private readonly flyingMesh: THREE.Mesh;
  /** Floats drawn of the flying ones last frame. */
  private drawnFlying = 0;
  private readonly pile = new Map<number, number>();
  /** Cells (`restackCell` m) where something under lying pieces went since the last look. */
  private unsettled = new Set<number>();
  private sinceBatch = 0;
  /** Parts that landed, for the snapshot. */
  landed = 0;

  constructor(
    private readonly group: THREE.Group,
    private readonly material: THREE.Material,
    private readonly s: DamageSettings,
    /** The highest thing under (x, z) that is no higher than y: ground, or a standing part. */
    private readonly floorAt: (x: number, y: number, z: number) => Floor,
    /** A part or a block hit something at this speed. A block: true when it goes on falling. */
    private readonly onLand: (at: THREE.Vector3, size: number, speed: number) => void,
    private readonly onBlock: (block: Block, floor: Floor) => boolean,
    /** Something solid (a wall, a part, a trunk) between two points: where, and its normal. */
    private readonly solid: (from: THREE.Vector3, to: THREE.Vector3) => { point: THREE.Vector3; normal: THREE.Vector3 } | null,
    /** How far to move a point that is inside something solid to get it out (zero when it is not). */
    private readonly outOf: (at: THREE.Vector3) => THREE.Vector3,
  ) {
    this.flyingMesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    this.flyingMesh.name = 'wreck-flying';
    this.flyingMesh.frustumCulled = false;
    this.flyingMesh.castShadow = true;
    group.add(this.flyingMesh);
  }

  get flyingCount(): number {
    return this.flying.length + this.easing.length + this.blocks.reduce((s, b) => s + b.pieces.length, 0);
  }

  get restingCount(): number {
    return this.resting + this.settled.length;
  }

  setLimit(most: number): void {
    this.maxResting = most;
    this.trim();
  }

  /** Send a piece flying. Too many in the air: it lands at once. */
  throw(p: Piece): void {
    p.lies = undefined;
    p.onRest?.(null);
    if (this.flying.length >= this.s.maxFlying) {
      // Debris that would vanish anyway just goes.
      if (!p.life) this.drop(p);
      return;
    }
    this.flying.push(p);
  }

  /** A section starts to fall. */
  fall(block: Omit<Block, 'mesh'>): void {
    const centre = new THREE.Vector3();
    let total = 0;
    for (const p of block.pieces) {
      centre.addScaledVector(p.at, p.area);
      total += p.area;
    }
    centre.divideScalar(total || 1);
    // Its pieces around the block's middle.
    const around: Piece[] = block.pieces.map((p) => ({ ...p, at: p.at.clone().sub(centre) }));
    const mesh = new THREE.Mesh(placed(around), this.material);
    mesh.name = 'wreck-falling';
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.position.copy(centre);
    this.group.add(mesh);
    this.blocks.push({ ...block, pieces: around, mesh });
  }

  /**
   * Pieces lying on this standing part move again (it is going): at the start of the next
   * `update`, for all parts that went meanwhile at once (one look over what lies about, however
   * many parts went).
   */
  wake(owner: unknown, part: number, box?: Float32Array): void {
    // Whatever lies over where it was is looked at again too (it may lie on what lay on it).
    if (box) this.unsettle(box[0], box[3], box[2], box[5]);
    (this.gone.get(owner) ?? this.gone.set(owner, new Set()).get(owner)!).add(part);
  }

  /** Parts that went since the last update (by owner): what lay on them falls. */
  private readonly gone = new Map<unknown, Set<number>>();

  private wakeAll(): void {
    if (!this.gone.size) return;
    const went = (p: Piece) => !!p.on && this.gone.get(p.on.owner)?.has(p.on.part) === true;
    const woken = new Set<Piece>();
    for (const b of this.batches) for (const p of b.pieces) if (went(p)) woken.add(p);
    for (const p of this.settled) if (went(p)) woken.add(p);
    // Still tipping into place on it: it falls from where it is now.
    this.easing = this.easing.filter((m) => {
      if (!went(m.p)) return true;
      m.p.on = null;
      m.p.bounced = true;
      this.throw(m.p);
      return false;
    });
    this.gone.clear();
    if (woken.size) this.release(woken);
  }

  /** Room for more in the air (below the most at once). */
  get room(): number {
    return Math.max(0, this.s.maxFlying - this.flying.length);
  }

  update(dt: number): void {
    this.wakeAll();
    // Blocks fall and lean; when one hits something it breaks up, or goes on through.
    for (const b of this.blocks.slice()) {
      b.velocity.y -= GRAVITY * dt;
      b.mesh.position.addScaledVector(b.velocity, dt);
      if (b.leaned < this.s.leanMost) {
        b.leanSpeed += this.s.lean * dt;
        const turn = Math.min(b.leanSpeed * dt, this.s.leanMost - b.leaned);
        b.leaned += turn;
        b.mesh.quaternion.premultiply(q.setFromAxisAngle(b.axis, turn));
      }
      // Not on what it just came off.
      if (b.from - b.mesh.position.y < 0.3) continue;
      const floor = this.blockFloor(b);
      if (!floor) continue;
      if (this.onBlock(b, floor)) {
        b.from = b.mesh.position.y;
        b.velocity.multiplyScalar(0.5);
        continue;
      }
      this.breakUp(b);
    }

    // Loose pieces.
    const still: Piece[] = [];
    const landedOn = new Map<Piece, [number, number]>();
    this.flying = this.flying.filter((p) => {
      if (p.life && (p.life.left -= dt) <= 0) return false;
      p.velocity.y -= GRAVITY * dt;
      const from = p.at.clone();
      p.at.addScaledVector(p.velocity, dt);
      // Not through walls, parts that stand or trunks: it bounces off.
      const wall = Math.abs(p.velocity.x) + Math.abs(p.velocity.z) > this.s.lookSideways ? this.solid(from, p.at) : null;
      if (wall && wall.normal.y < 0.7 && p.velocity.dot(wall.normal) < 0) {
        p.at.copy(wall.point).addScaledVector(wall.normal, this.s.clearance);
        p.velocity.addScaledVector(wall.normal, -2 * p.velocity.dot(wall.normal)).multiplyScalar(this.s.bounce);
      }
      p.turn.multiply(q.setFromEuler(e.set(p.spin.x * dt, p.spin.y * dt, p.spin.z * dt)));
      const low = lowest(p);
      // What is under it: looked up now and then, and every step once it is close.
      p.lookIn = (p.lookIn ?? 0) - dt;
      if (!p.below || p.lookIn <= 0 || low < p.below.top + this.s.lookClose) {
        const floor = this.floorAt(p.at.x, low + 0.3, p.at.z);
        p.below = { floor, top: Math.max(floor.y, this.heapUnder(p, floor.y)) };
        p.lookIn = this.s.lookEvery;
      }
      const floor = p.below.floor;
      const y = p.below.top;
      if (low > y) return true;
      p.below = undefined;
      p.at.y += y - low;
      const speed = p.velocity.length();
      if (!p.life || speed > this.s.rest) this.onLand(p.at, Math.sqrt(p.area), speed);
      // Vanishing debris never lies: it bounces, skids and tumbles on until it is gone.
      if (p.life) {
        p.velocity.y = Math.abs(p.velocity.y) * this.s.bounce;
        p.velocity.x *= this.s.bounce;
        p.velocity.z *= this.s.bounce;
        p.spin.multiplyScalar(this.s.bounce);
        return true;
      }
      if (speed > this.s.rest && !p.bounced) {
        p.bounced = true;
        p.velocity.y = Math.abs(p.velocity.y) * this.s.bounce;
        p.velocity.x *= this.s.bounce;
        p.velocity.z *= this.s.bounce;
        p.spin.multiplyScalar(this.s.bounce);
        return true;
      }
      p.on = floor.owner !== null ? { owner: floor.owner, part: floor.part } : null;
      still.push(p);
      landedOn.set(p, [y, floor.y]);
      return false;
    });
    for (const p of still) this.settle(p, ...landedOn.get(p)!);

    // Pieces tipping and sliding into place; then they lie.
    this.easing = this.easing.filter((m) => {
      m.age += dt;
      const t = Math.min(1, m.age / m.time);
      const k = t * t * (3 - 2 * t);
      m.p.at.lerpVectors(m.fromAt, m.toAt, k);
      m.p.turn.slerpQuaternions(m.fromTurn, m.toTurn, k);
      if (t < 1) return true;
      this.finishSettling(m.p);
      return false;
    });

    // What lost what it lay on falls again.
    this.restack();

    // Lying still: into a batch now and then, so batches stay few.
    this.sinceBatch += dt;
    if (this.settled.length && (this.sinceBatch > 0.25 || this.settled.length > 400)) {
      this.sinceBatch = 0;
      const batch: Batch = { mesh: new THREE.Mesh(placed(this.settled), this.material), pieces: new Set(this.settled) };
      batch.mesh.name = 'wreck-rubble';
      batch.mesh.castShadow = batch.mesh.receiveShadow = true;
      for (const p of this.settled) p.batch = batch;
      this.resting += this.settled.length;
      this.settled = [];
      this.batches.push(batch);
      this.group.add(batch.mesh);
      this.trim();
    }

  }

  /** The flying ones, drawn where they are: once per drawn frame, into buffers that are kept. */
  sync(): void {
    const moving = this.easing.length ? [...this.flying, ...this.easing.map((m) => m.p)] : this.flying;
    let n = 0;
    for (const p of moving) n += p.local.length;
    if (!n && !this.drawnFlying) return;
    this.drawnFlying = n;
    const geo = this.flyingMesh.geometry;
    let position = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!position || position.array.length < n) {
      const size = Math.max(3 * 3 * 1024, n * 2);
      geo.dispose();
      const fresh = new THREE.BufferGeometry();
      position = new THREE.BufferAttribute(new Float32Array(size), 3).setUsage(THREE.DynamicDrawUsage);
      fresh.setAttribute('position', position);
      fresh.setAttribute('color', new THREE.BufferAttribute(new Float32Array(size), 3).setUsage(THREE.DynamicDrawUsage));
      this.flyingMesh.geometry = fresh;
    }
    const color = this.flyingMesh.geometry.getAttribute('color') as THREE.BufferAttribute;
    placeInto(moving, position.array as Float32Array, color.array as Float32Array);
    this.flyingMesh.geometry.setDrawRange(0, n / 3);
    position.clearUpdateRanges();
    color.clearUpdateRanges();
    position.addUpdateRange(0, n);
    color.addUpdateRange(0, n);
    position.needsUpdate = color.needsUpdate = true;
  }

  /** Lie down where it is, on what is below. */
  private drop(p: Piece): void {
    const low = lowest(p);
    const floor = this.floorAt(p.at.x, low + 0.3, p.at.z);
    const y = Math.max(floor.y, this.heapUnder(p, floor.y));
    p.at.y += y - low;
    p.on = floor.owner !== null ? { owner: floor.owner, part: floor.part } : null;
    this.settle(p, y, floor.y);
  }

  /**
   * A slab of wall or floor does not land on its edge and stay there: it tips over onto its broad
   * face, a little askew (from how it was turned, no random numbers), and lies on `floor`.
   */
  private layDown(p: Piece, floor: number): void {
    const n = p.normal.clone().applyQuaternion(p.turn);
    const up = new THREE.Vector3(0, n.y >= 0 ? 1 : -1, 0);
    const tilt = this.s.tilt * Math.sin(p.turn.x * 13 + p.turn.z * 7);
    const flat = new THREE.Quaternion().setFromUnitVectors(n, up.applyAxisAngle(new THREE.Vector3(1, 0, 0), tilt));
    p.turn.premultiply(flat);
    p.at.y += floor - lowestReal(p);
    // Not half in a wall: out of anything solid its corners are in, then down on what is there.
    for (let k = 0; k < 3; k++) {
      const push = new THREE.Vector3();
      for (let i = 0, by = hullStride(p, this.s.hullLooks); i < p.hull.length; i += by) {
        const out = this.outOf(v.set(p.hull[i], p.hull[i + 1], p.hull[i + 2]).applyQuaternion(p.turn).add(p.at).setY(p.at.y));
        if (out.lengthSq() > push.lengthSq()) push.copy(out);
      }
      if (push.lengthSq() < 1e-6) break;
      p.at.add(push.setY(0));
      const low = lowestReal(p);
      const under = this.floorAt(p.at.x, low + 0.3, p.at.z);
      p.at.y += Math.max(under.y, this.heapUnder(p, under.y)) - low;
    }
  }

  /** `floor`: where it lies; `surface`: the ground or floor its heap stands on. */
  private settle(p: Piece, floor?: number, surface?: number): void {
    this.landed++;
    p.lies = undefined;
    p.velocity.set(0, 0, 0);
    const fromAt = p.at.clone();
    const fromTurn = p.turn.clone();
    if (floor !== undefined && surface !== undefined) [floor, surface] = this.slide(p, floor, surface);
    if (floor !== undefined) this.layDown(p, floor);
    p.surface = surface;
    if (surface !== undefined) this.raise(p, surface);
    // It does not jump there: it tips over and slides into place in a moment.
    const way = fromAt.distanceTo(p.at) + fromTurn.angleTo(p.turn) * 0.5;
    if (way < 0.02) {
      this.finishSettling(p);
      return;
    }
    const e = this.s.ease;
    this.easing.push({ p, fromAt, fromTurn, toAt: p.at.clone(), toTurn: p.turn.clone(), age: 0, time: Math.min(e.most, e.least + e.perMetre * way) });
    p.at.copy(fromAt);
    p.turn.copy(fromTurn);
  }

  private finishSettling(piece: Piece): void {
    this.settled.push(piece);
    if (!piece.onRest) return;
    const top = new THREE.Vector3(piece.at.x, -Infinity, piece.at.z);
    for (let i = 0; i < piece.hull.length; i += 3) {
      v.fromArray(piece.hull, i).applyQuaternion(piece.turn).add(piece.at);
      if (v.y > top.y) top.copy(v);
    }
    piece.onRest(top);
  }

  /**
   * Rubble does not stack into towers: while the heap where it would lie is steeper than `repose`,
   * it slides to the lowest cell next to it (off a floor's edge too). Returns where it then lies,
   * and on what surface.
   */
  private slide(p: Piece, floor: number, surface: number): [number, number] {
    // It looks past its own edge: a heap is only lower beyond what it would lie on.
    const e = this.extent(p);
    const c = this.s.pileCell + Math.max(e.x1 - e.x0, e.z1 - e.z0) / 2;
    for (let k = 0; k < this.s.slideMost; k++) {
      const here = this.heap(p.at.x, p.at.z, surface);
      let best = here;
      let dx = 0;
      let dz = 0;
      for (const [ax, az] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const x = p.at.x + ax * c;
        const z = p.at.z + az * c;
        const under = this.floorAt(x, here + 0.3, z);
        const h = Math.max(under.y, this.heap(x, z, under.y));
        // Steeper than it can stand, or the heap here already as high as heaps get: anywhere lower.
        const drop = here - surface > this.s.pileMost ? 0 : this.s.repose * c * Math.hypot(ax, az);
        if (h < best - drop) {
          best = h;
          dx = ax * c;
          dz = az * c;
        }
      }
      if (!dx && !dz) break;
      // Not through a wall.
      const to = p.at.clone().add(new THREE.Vector3(dx, 0, dz));
      if (this.solid(p.at.clone().setY(here + 0.3), to.clone().setY(here + 0.3))) break;
      p.at.x = to.x;
      p.at.z = to.z;
      const under = this.floorAt(p.at.x, here + 0.3, p.at.z);
      surface = under.y;
      p.on = under.owner !== null ? { owner: under.owner, part: under.part } : null;
      floor = Math.max(under.y, this.heapUnder(p, under.y));
    }
    return [floor, surface];
  }

  /** Where a lying piece is: its lowest and highest point, and its box on the ground. */
  private extent(p: Piece): Extent {
    const e = { lo: Infinity, hi: -Infinity, x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
    for (let i = 0; i < p.hull.length; i += 3) {
      v.set(p.hull[i], p.hull[i + 1], p.hull[i + 2]).applyQuaternion(p.turn).add(p.at);
      e.lo = Math.min(e.lo, v.y);
      e.hi = Math.max(e.hi, v.y);
      e.x0 = Math.min(e.x0, v.x);
      e.x1 = Math.max(e.x1, v.x);
      e.z0 = Math.min(e.z0, v.z);
      e.z1 = Math.max(e.z1, v.z);
    }
    return e;
  }

  /**
   * The heap under a piece, on its surface, rises to what lies there now: as high as its top over
   * most of it and as low as its bottom at its edge, so the next lies on it, not in it.
   */
  private raise(p: Piece, surface: number): void {
    const { lo, hi, x0, x1, z0, z1 } = this.extent(p);
    const c = this.s.pileCell;
    const level = Math.round(surface * 2);
    const mx = (x0 + x1) / 2;
    const mz = (z0 + z1) / 2;
    const rx = Math.max(c / 2, (x1 - x0) / 2);
    const rz = Math.max(c / 2, (z1 - z0) / 2);
    for (let x = Math.floor(x0 / c); x <= Math.floor(x1 / c); x++)
      for (let z = Math.floor(z0 / c); z <= Math.floor(z1 / c); z++) {
        const d = Math.min(1, Math.hypot(((x + 0.5) * c - mx) / rx, ((z + 0.5) * c - mz) / rz));
        // Its full height over most of it, falling off only at its edge.
        // No higher than heaps get (where nothing is lower round about, what comes lies in it).
        const top = Math.min(surface + this.s.pileMost, lo + (hi - lo) * Math.min(1, (1 - d) / 0.25) - this.s.layer);
        const key = cellKey(x, z, level);
        this.pile.set(key, Math.max(this.pile.get(key) ?? surface, top));
      }
  }

  /**
   * Something under lying pieces went (a floor, a piece that fell again, rubble cleared away): the
   * heap there is built again from what still lies there, lowest first, and a piece with more than
   * `gapMost` of air under it falls again. Then the same again round those, until nothing moves.
   */
  private restack(): void {
    const dirty = this.unsettled;
    if (!dirty.size) return;
    this.unsettled = new Set();
    const c = this.s.pileCell;
    const d = this.s.restackCell;
    // Whether a box (on the ground) touches a cell where something went.
    const touches = (x0: number, x1: number, z0: number, z1: number) => {
      for (let x = Math.floor(x0 / d); x <= Math.floor(x1 / d); x++) for (let z = Math.floor(z0 / d); z <= Math.floor(z1 / d); z++) if (dirty.has(zoneKey(x, z))) return true;
      return false;
    };
    const lying: { p: Piece; e: Extent }[] = [];
    const look = (p: Piece) => {
      const e = (p.lies ??= this.extent(p));
      if (touches(e.x0 - c, e.x1 + c, e.z0 - c, e.z1 + c)) lying.push({ p, e });
    };
    for (const b of this.batches) for (const p of b.pieces) look(p);
    for (const p of this.settled) look(p);
    lying.sort((a, b) => a.e.lo - b.e.lo);
    // The heap there, cleared (on every surface).
    for (const key of [...this.pile.keys()]) {
      const [x, z] = cellOf(key);
      if (touches(x * c, (x + 1) * c, z * c, (z + 1) * c)) this.pile.delete(key);
    }
    const loose = new Set<Piece>();
    for (const { p, e } of lying) {
      const under = this.floorAt(p.at.x, e.lo + 0.3, p.at.z);
      const support = Math.max(under.y, this.heapUnder(p, under.y));
      if (e.lo - support > this.s.gapMost) loose.add(p);
      else if (p.surface !== undefined) this.raise(p, p.surface);
    }
    if (loose.size) this.release(loose);
  }

  /** These lying pieces fall again. */
  private release(pieces: Set<Piece>): void {
    for (const b of this.batches) {
      let changed = false;
      for (const p of b.pieces)
        if (pieces.has(p)) {
          b.pieces.delete(p);
          this.resting--;
          changed = true;
        }
      if (changed) this.rebuild(b);
    }
    this.settled = this.settled.filter((p) => !pieces.has(p));
    for (const p of pieces) {
      this.disturb(p);
      p.batch = null;
      p.on = null;
      p.bounced = true;
      this.throw(p);
    }
  }

  /** What lay where this piece lies has to be looked at again. */
  private disturb(p: Piece): void {
    const e = p.lies ?? this.extent(p);
    this.unsettle(e.x0, e.x1, e.z0, e.z1);
  }

  /** Something went from under this box (on the ground): what lies there is looked at again. */
  private unsettle(x0: number, x1: number, z0: number, z1: number): void {
    const d = this.s.restackCell;
    for (let x = Math.floor(x0 / d); x <= Math.floor(x1 / d); x++) for (let z = Math.floor(z0 / d); z <= Math.floor(z1 / d); z++) this.unsettled.add(zoneKey(x, z));
  }

  /** The heap's height under a piece (under at most `hullLooks` of its corners). */
  private heapUnder(p: Piece, surface: number): number {
    // Under its middle (twice) and its corners, a little in, averaged: it settles into the heap as
    // a whole. (The highest of them made the heap climb by a part's height each time.)
    let sum = 2 * this.heap(p.at.x, p.at.z, surface);
    let n = 2;
    for (let i = 0, by = hullStride(p, this.s.hullLooks); i < p.hull.length; i += by) {
      v.set(p.hull[i] * 0.7, 0, p.hull[i + 2] * 0.7).applyQuaternion(p.turn);
      sum += this.heap(p.at.x + v.x, p.at.z + v.z, surface);
      n++;
    }
    return sum / n;
  }

  /** The heap on a surface (the ground, or a floor) at (x, z). */
  private heap(x: number, z: number, surface: number): number {
    const c = this.s.pileCell;
    return this.pile.get(cellKey(Math.floor(x / c), Math.floor(z / c), Math.round(surface * 2))) ?? surface;
  }

  /** What a falling block has come down on, if anything yet. */
  private blockFloor(b: Block): Floor | null {
    const { position, quaternion } = b.mesh;
    let found: Floor | null = null;
    for (const p of b.pieces) {
      // Each piece's lowest corner.
      let low = Infinity;
      let lx = 0;
      let lz = 0;
      for (let i = 0; i < p.hull.length; i += 3) {
        v.set(p.hull[i] + p.at.x, p.hull[i + 1] + p.at.y, p.hull[i + 2] + p.at.z).applyQuaternion(quaternion).add(position);
        if (v.y < low) {
          low = v.y;
          lx = v.x;
          lz = v.z;
        }
      }
      const floor = this.floorAt(lx, low + 0.5, lz);
      const y = Math.max(floor.y, this.heap(lx, lz, floor.y));
      if (low <= y && (!found || y > found.y)) found = y > floor.y ? { y, owner: null, part: -1 } : floor;
    }
    return found;
  }

  /** A block hit something and comes apart: every part goes on on its own. */
  private breakUp(b: Block): void {
    this.blocks.splice(this.blocks.indexOf(b), 1);
    this.group.remove(b.mesh);
    b.mesh.geometry.dispose();
    const { position, quaternion } = b.mesh;
    let k = 0;
    for (const p of b.pieces) {
      const at = p.at.clone().applyQuaternion(quaternion).add(position);
      const piece: Piece = { ...p, at, turn: quaternion.clone(), velocity: b.velocity.clone(), spin: new THREE.Vector3(), bounced: false, on: null, batch: null };
      // A little each way, the same every time (no random numbers here).
      const a = k++ * 2.399;
      piece.velocity.x += Math.cos(a) * 1.2;
      piece.velocity.z += Math.sin(a) * 1.2;
      piece.velocity.y = Math.max(piece.velocity.y * -0.2, 0.5);
      piece.spin.set(Math.sin(a * 1.7), Math.cos(a * 0.9), Math.sin(a * 2.3)).multiplyScalar(2);
      this.throw(piece);
    }
    this.onLand(position, Math.sqrt(b.area), b.velocity.length());
  }

  private rebuild(b: Batch): void {
    b.mesh.geometry.dispose();
    b.mesh.geometry = placed(b.pieces);
  }

  /** Over the limit: the oldest batches go. */
  private trim(): void {
    while (this.resting > this.maxResting && this.batches.length > 1) {
      const old = this.batches.shift()!;
      this.resting -= old.pieces.size;
      for (const p of old.pieces) this.disturb(p);
      this.group.remove(old.mesh);
      old.mesh.geometry.dispose();
    }
  }

  dispose(): void {
    for (const b of this.batches) b.mesh.geometry.dispose();
    for (const b of this.blocks) b.mesh.geometry.dispose();
    this.flyingMesh.geometry.dispose();
  }
}
