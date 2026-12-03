/**
 * Short-lived low-poly puffs: fire, sparks, smoke, dust, leaves. Nothing is transparent: a puff
 * swells and then shrinks to nothing. One InstancedMesh per look, capped; the oldest goes first.
 */
import * as THREE from 'three';

export interface Puff {
  at: THREE.Vector3;
  velocity: THREE.Vector3;
  /** Added to the upward speed (m/s²), and the share of the speed lost per second. */
  gravity?: number;
  drag?: number;
  /** Seconds it is there, and seconds before it appears. */
  life: number;
  delay?: number;
  /** Width at its widest (m), reached after this share of its life. */
  size: number;
  grow?: number;
  /** It stops here (m): a leaf lies on the ground. */
  floor?: number;
  /** Share of `size` it is born with (default 0.3), and its height against its width (default 1). */
  start?: number;
  squash?: number;
  color: number;
}

interface Live extends Required<Puff> {
  age: number;
  turn: THREE.Quaternion;
}

/** A ball of 20 faces with its corners pushed in and out. */
export function lumpGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(0.5, 0);
  const p = geo.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const k = 1 + 0.3 * Math.sin(p.getX(i) * 91 + p.getY(i) * 47 + p.getZ(i) * 13);
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k);
  }
  geo.computeVertexNormals();
  return geo;
}

const matrix = new THREE.Matrix4();
const scale = new THREE.Vector3();
const colour = new THREE.Color();
const euler = new THREE.Euler();

export class Particles {
  private live: Live[] = [];
  private readonly mesh: THREE.InstancedMesh;
  private limit: number;
  private turned = 0;

  constructor(
    group: THREE.Group,
    name: string,
    material: THREE.Material,
    private readonly capacity: number,
  ) {
    this.mesh = new THREE.InstancedMesh(lumpGeometry(), material, capacity);
    this.mesh.name = name;
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.setColorAt(0, colour);
    this.limit = capacity;
    group.add(this.mesh);
  }

  get count(): number {
    return this.live.length;
  }

  setLimit(limit: number): void {
    this.limit = Math.min(this.capacity, limit);
    this.live.splice(0, this.live.length - this.limit);
  }

  emit(puff: Puff): void {
    if (this.limit <= 0) return;
    if (this.live.length >= this.limit) this.live.shift();
    // Each turned differently, without drawing on the random numbers.
    const turn = new THREE.Quaternion().setFromEuler(euler.set(this.turned * 2.4, this.turned * 3.7, this.turned * 1.9));
    this.turned++;
    this.live.push({ gravity: 0, drag: 0, delay: 0, grow: 0.2, start: 0.3, squash: 1, floor: -Infinity, ...puff, age: -(puff.delay ?? 0), turn });
  }

  update(dt: number): void {
    if (!this.live.length && !this.mesh.count) return;
    this.live = this.live.filter((p) => (p.age += dt) < p.life);
    let n = 0;
    for (const p of this.live) {
      if (p.age < 0) continue;
      p.velocity.y += p.gravity * dt;
      if (p.drag) p.velocity.multiplyScalar(Math.max(0, 1 - p.drag * dt));
      p.at.addScaledVector(p.velocity, dt);
      if (p.at.y < p.floor) {
        p.at.y = p.floor;
        p.velocity.set(0, 0, 0);
        p.gravity = 0;
      }
      const t = p.age / p.life;
      // Swells (eased) to its widest, then shrinks to nothing.
      const swell = 1 - (1 - Math.min(1, t / p.grow)) ** 2;
      const size = p.size * (t < p.grow ? p.start + (1 - p.start) * swell : (1 - t) / (1 - p.grow));
      this.mesh.setMatrixAt(n, matrix.compose(p.at, p.turn, scale.set(size, size * p.squash, size)));
      this.mesh.setColorAt(n, colour.set(p.color));
      n++;
    }
    this.mesh.count = n;
    // Only as far as the batch is in use.
    for (const attribute of [this.mesh.instanceMatrix, this.mesh.instanceColor!]) {
      attribute.clearUpdateRanges();
      if (!n) continue;
      attribute.addUpdateRange(0, n * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
