/**
 * Pieces that are thrown, land and stay: chunks of people and wall rubble. No physics bodies: a
 * piece flies along an arc down to a floor worked out when it was thrown, and once it lies it is
 * left alone (so thousands cost only their drawing) until what it lies on goes (`unsettle`). Each kind is one InstancedMesh per
 * layer, used as a ring: when it is full, the oldest makes way. They cast no shadows.
 */
import * as THREE from 'three';
import { GRAVITY } from '../core/world';

/** One mesh of a piece. Layers share the instance matrices; a tinted one takes each piece's colour. */
export interface Layer {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  tinted: boolean;
}

export interface Throw {
  at: THREE.Vector3;
  velocity: THREE.Vector3;
  size: THREE.Vector3;
  rotation: THREE.Euler;
  spin: THREE.Vector3;
  color: THREE.Color;
  /** Height of what it will land on. */
  floor: number;
  /** Metres it can go sideways before something is in the way. */
  room: number;
  /** May hurt someone it flies into (rubble). */
  harmful: boolean;
}

export interface Flying extends Throw {
  /** Metres gone sideways. */
  travelled: number;
  bounced: boolean;
}

const matrix = new THREE.Matrix4();
const quaternion = new THREE.Quaternion();

export class Scatter {
  private readonly meshes: THREE.InstancedMesh[];
  private readonly tinted: THREE.InstancedMesh[];
  /** Pieces in the air, by slot. */
  readonly flying = new Map<number, Flying>();
  /** Pieces lying still, by slot (for when what they lie on goes). */
  private readonly lying = new Map<number, Flying>();
  private limit: number;
  private next = 0;
  private used = 0;

  constructor(
    group: THREE.Group,
    name: string,
    layers: Layer[],
    private readonly capacity: number,
    /** Landing faster than this (m/s), a piece bounces once. */
    private readonly bounceFrom: number,
  ) {
    this.limit = capacity;
    this.meshes = layers.map(({ geometry, material }, i) => {
      const mesh = new THREE.InstancedMesh(geometry, material, i ? 1 : capacity);
      mesh.name = name;
      mesh.count = 0;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      group.add(mesh);
      return mesh;
    });
    for (const mesh of this.meshes.slice(1)) mesh.instanceMatrix = this.meshes[0].instanceMatrix;
    this.tinted = this.meshes.filter((_, i) => layers[i].tinted);
    for (const mesh of this.tinted) mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  }

  /** Pieces there are, flying or lying. */
  get count(): number {
    return this.used;
  }

  /** How many may stay; the newest are kept. */
  setLimit(limit: number): void {
    limit = Math.min(this.capacity, limit);
    if (limit === this.limit) return;
    // Everything comes down, then the ring starts afresh with the newest.
    for (const [slot, piece] of this.flying) this.settle(slot, piece);
    this.flying.clear();
    // Slots move: what lies is no longer followed.
    this.lying.clear();
    const keep = Math.min(this.used, limit);
    const oldest = this.used < this.limit ? 0 : this.next;
    const copy = (attribute: THREE.BufferAttribute) => {
      const from = attribute.array.slice();
      const size = attribute.itemSize;
      for (let i = 0; i < keep; i++) {
        const slot = (oldest + this.used - keep + i) % this.limit;
        attribute.array.set(from.subarray(slot * size, (slot + 1) * size), i * size);
      }
      attribute.clearUpdateRanges();
      attribute.needsUpdate = true;
    };
    copy(this.meshes[0].instanceMatrix);
    for (const mesh of this.tinted) copy(mesh.instanceColor!);
    this.limit = limit;
    this.used = keep;
    this.next = keep % Math.max(1, limit);
    for (const mesh of this.meshes) mesh.count = keep;
  }

  add(piece: Throw): void {
    if (this.limit <= 0) return;
    const slot = this.next;
    this.next = (this.next + 1) % this.limit;
    this.used = Math.min(this.used + 1, this.limit);
    const flying: Flying = { ...piece, travelled: 0, bounced: false };
    this.lying.delete(slot);
    this.flying.set(slot, flying);
    for (const mesh of this.meshes) mesh.count = this.used;
    for (const mesh of this.tinted) {
      mesh.setColorAt(slot, piece.color);
      mesh.instanceColor!.addUpdateRange(slot * 3, 3);
      mesh.instanceColor!.needsUpdate = true;
    }
    this.write(slot, flying);
  }

  update(dt: number): void {
    for (const [slot, p] of this.flying) {
      p.velocity.y += GRAVITY * dt;
      const sideways = Math.hypot(p.velocity.x, p.velocity.z) * dt;
      if (p.travelled + sideways > p.room) {
        // Off the wall: back a little.
        p.velocity.x *= -0.15;
        p.velocity.z *= -0.15;
        p.room = Infinity;
      }
      p.travelled += sideways;
      p.at.addScaledVector(p.velocity, dt);
      p.rotation.x += p.spin.x * dt;
      p.rotation.y += p.spin.y * dt;
      p.rotation.z += p.spin.z * dt;
      if (p.velocity.y < 0 && p.at.y <= p.floor + p.size.y * 0.3) {
        if (!p.bounced && -p.velocity.y > this.bounceFrom) {
          p.bounced = true;
          p.at.y = p.floor + p.size.y * 0.3;
          p.velocity.set(p.velocity.x * 0.4, -p.velocity.y * 0.25, p.velocity.z * 0.4);
          p.spin.multiplyScalar(0.5);
        } else {
          this.settle(slot, p);
          this.flying.delete(slot);
          continue;
        }
      }
      this.write(slot, p);
    }
  }

  /** Lie flat on the floor, turned any way. */
  private settle(slot: number, p: Flying): void {
    p.at.y = p.floor + p.size.y * 0.3;
    p.rotation.set(0, p.rotation.y, 0);
    this.lying.set(slot, p);
    this.write(slot, p);
  }

  /**
   * What lies where `near(x, z)` may have lost what it lay on: each piece there asks `floorAt`
   * again and, when that is lower, falls to it.
   */
  unsettle(near: (x: number, z: number) => boolean, floorAt: (x: number, y: number, z: number) => number): void {
    for (const [slot, p] of this.lying) {
      if (!near(p.at.x, p.at.z)) continue;
      const floor = floorAt(p.at.x, p.floor + 0.05, p.at.z);
      if (floor > p.floor - 0.05) continue;
      this.lying.delete(slot);
      this.flying.set(slot, { ...p, floor, velocity: new THREE.Vector3(), room: Infinity, travelled: 0, bounced: true });
    }
  }

  /** Only what changed is uploaded. */
  private write(slot: number, p: Throw): void {
    const attribute = this.meshes[0].instanceMatrix;
    this.meshes[0].setMatrixAt(slot, matrix.compose(p.at, quaternion.setFromEuler(p.rotation), p.size));
    attribute.addUpdateRange(slot * 16, 16);
    attribute.needsUpdate = true;
  }

  dispose(): void {
    for (const mesh of this.meshes) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    }
  }
}
