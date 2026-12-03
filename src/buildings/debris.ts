/**
 * What comes off a building: its own parts. A loose part flies (no physics body: gravity, a spin,
 * one bounce) until it lands on the ground, on the heap of parts already lying there, or on a part
 * of a building that still stands, and then lies still. A section that gives way falls as one block,
 * leaning, until it hits something: it then breaks into its parts or, heavy enough, crushes the
 * storey it lands on (the caller decides). Flying parts are one mesh rewritten every step; parts
 * lying still go into batches that are only rebuilt when one of them has to move again.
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
  /** Lying on a standing part: moves again when that part goes. */
  on: { owner: unknown; part: number } | null;
  batch: Batch | null;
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
  return {
    local: around(part.position),
    color: part.color,
    hull: around(part.hull),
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

/** Triangles of pieces where they are now, as one geometry. */
function placed(pieces: Iterable<Piece>): THREE.BufferGeometry {
  let n = 0;
  for (const p of pieces) n += p.local.length;
  const position = new Float32Array(n);
  const color = new Float32Array(n);
  let k = 0;
  for (const p of pieces) {
    m4.compose(p.at, p.turn, v.set(1, 1, 1));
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
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(color, 3));
  geo.computeBoundingSphere();
  return geo;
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

export class Debris {
  private flying: Piece[] = [];
  private blocks: Block[] = [];
  private batches: Batch[] = [];
  private settled: Piece[] = [];
  private resting = 0;
  private maxResting = 4000;
  private readonly flyingMesh: THREE.Mesh;
  private readonly pile = new Map<string, number>();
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
  ) {
    this.flyingMesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    this.flyingMesh.name = 'wreck-flying';
    this.flyingMesh.frustumCulled = false;
    this.flyingMesh.castShadow = true;
    group.add(this.flyingMesh);
  }

  get flyingCount(): number {
    return this.flying.length + this.blocks.reduce((s, b) => s + b.pieces.length, 0);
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
    if (this.flying.length >= this.s.maxFlying) {
      this.drop(p);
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

  /** Pieces lying on this standing part move again (it is going). */
  wake(owner: unknown, part: number): void {
    const woken: Piece[] = [];
    for (const b of this.batches)
      for (const p of b.pieces)
        if (p.on && p.on.owner === owner && p.on.part === part) {
          b.pieces.delete(p);
          woken.push(p);
          this.rebuild(b);
        }
    this.settled = this.settled.filter((p) => {
      if (!(p.on && p.on.owner === owner && p.on.part === part)) return true;
      woken.push(p);
      return false;
    });
    for (const p of woken) {
      this.resting -= p.batch ? 1 : 0;
      p.batch = null;
      p.on = null;
      p.bounced = true;
      this.throw(p);
    }
  }

  update(dt: number): void {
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
      p.velocity.y -= GRAVITY * dt;
      p.at.addScaledVector(p.velocity, dt);
      p.turn.multiply(q.setFromEuler(e.set(p.spin.x * dt, p.spin.y * dt, p.spin.z * dt)));
      const low = lowest(p);
      const floor = this.floorAt(p.at.x, low + 0.3, p.at.z);
      const y = Math.max(floor.y, this.heapUnder(p, floor.y));
      if (low > y) return true;
      p.at.y += y - low;
      const speed = p.velocity.length();
      this.onLand(p.at, Math.sqrt(p.area), speed);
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

    // The flying ones, drawn where they are.
    const geo = this.flyingMesh.geometry;
    if (this.flying.length || geo.getAttribute('position')) {
      this.flyingMesh.geometry = this.flying.length ? placed(this.flying) : new THREE.BufferGeometry();
      geo.dispose();
    }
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
    p.at.y += floor - lowest(p);
  }

  /** `floor`: where it lies; `surface`: the ground or floor its heap stands on. */
  private settle(p: Piece, floor?: number, surface?: number): void {
    this.landed++;
    p.velocity.set(0, 0, 0);
    if (floor !== undefined) this.layDown(p, floor);
    // It raises the heap under it, by half its height: parts lie on and between each other.
    let lo = Infinity;
    let hi = -Infinity;
    let x0 = Infinity;
    let x1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    for (let i = 0; i < p.hull.length; i += 3) {
      v.set(p.hull[i], p.hull[i + 1], p.hull[i + 2]).applyQuaternion(p.turn).add(p.at);
      lo = Math.min(lo, v.y);
      hi = Math.max(hi, v.y);
      x0 = Math.min(x0, v.x);
      x1 = Math.max(x1, v.x);
      z0 = Math.min(z0, v.z);
      z1 = Math.max(z1, v.z);
    }
    if (surface !== undefined) {
      // The heap under it, on that surface, rises by a layer: rubble piles up, without gaps under it.
      const c = this.s.pileCell;
      const level = Math.round(surface * 2);
      for (let x = Math.floor(x0 / c); x <= Math.floor(x1 / c); x++)
        for (let z = Math.floor(z0 / c); z <= Math.floor(z1 / c); z++) {
          const key = `${x},${z},${level}`;
          // Each cell on its own: as high as the parts lying on it, a layer each.
          this.pile.set(key, Math.max(this.pile.get(key) ?? -Infinity, surface) + this.s.layer);
        }
    }
    void hi;
    this.settled.push(p);
  }

  /** The heap's height under a piece: the highest of the cells under its middle and its corners, a little in. */
  private heapUnder(p: Piece, surface: number): number {
    // The middle and the corners, averaged: a part rests across the heap, it does not climb it.
    let sum = this.heap(p.at.x, p.at.z, surface);
    let n = 1;
    for (let i = 0; i < p.hull.length; i += 3) {
      v.set(p.hull[i] * 0.6, 0, p.hull[i + 2] * 0.6).applyQuaternion(p.turn);
      sum += this.heap(p.at.x + v.x, p.at.z + v.z, surface);
      n++;
    }
    return sum / n;
  }

  /** The heap on a surface (the ground, or a floor) at (x, z). */
  private heap(x: number, z: number, surface: number): number {
    const c = this.s.pileCell;
    return this.pile.get(`${Math.floor(x / c)},${Math.floor(z / c)},${Math.round(surface * 2)}`) ?? surface;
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
