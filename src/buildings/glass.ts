/**
 * Breaking glass: a pane that is shot goes all at once. A spray of small fast bits leaves the
 * bullet hole and the rest of the pane falls out, every piece moving and tumbling from the moment
 * of the shot (pieces that wait in the frame read as a pane of chunks, not as glass); they catch
 * the sun, bounce, slide and stay on the ground; jagged pieces stay in the frame.
 * All on the simulation clock and the seeded rng. Shards are one InstancedMesh (a flat triangle
 * per shard), remnants another; both are capped by the detail level (`DETAIL.maxShards`).
 */
import * as THREE from 'three';
import type { Rng } from '../core/rng';
import { GRAVITY } from '../core/world';
import type { Pane } from './model';
import type { BuildingSettings } from './settings';
import { SOUND_SETTINGS } from '../audio/settings';

export type GlassSettings = BuildingSettings['breaking'];

interface Shard {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  rotation: THREE.Euler;
  spin: THREE.Vector3;
  scale: THREE.Vector3;
  color: THREE.Color;
  age: number;
  /** Height of the ground below where it will land. */
  floor: number;
  rest: boolean;
}

/** A flat triangle, its base on the x axis and its tip up, facing +z. */
function triangle(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.1, 1, 0], 3));
  geo.computeVertexNormals();
  return geo;
}

/** What breaks: a building's upright pane, or a sloping one (a windscreen) with its own `up`. */
export type ShatterPane = Pick<Pane, 'centre' | 'normal' | 'width' | 'height'> & { up?: THREE.Vector3 };

export interface ShatterOptions {
  /** Share of the usual number of shards. */
  density?: number;
  /** Whether jagged pieces stay where the pane was (only for panes that never move). */
  remnants?: boolean;
  /** Shard size, as a share of a building pane's. */
  scale?: number;
  /** Height the shards come to lie at; without it, what is below them. */
  floor?: number;
  /** Velocity of what the pane sits on (m/s). */
  drift?: THREE.Vector3;
}

const Y = new THREE.Vector3(0, 1, 0);

export class GlassDebris {
  private shards: Shard[] = [];
  private remnants: THREE.Matrix4[] = [];
  private readonly shardMesh: THREE.InstancedMesh;
  private readonly remnantMesh: THREE.InstancedMesh;
  private budget = 0;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private dirty = false;
  /** Told now and then when shards hit the ground (one in `SOUND_SETTINGS.cues.shardsPerTinkle`), for their sound. */
  landed: ((x: number, y: number, z: number) => void) | null = null;
  private landings = 0;

  constructor(
    group: THREE.Group,
    private readonly s: GlassSettings,
    private readonly rng: Rng,
    /** Height of whatever is below (x, z), looking down from y. */
    private readonly groundAt: (x: number, y: number, z: number) => number,
    /** Room for the most shards any detail level allows. */
    readonly capacity: number,
  ) {
    // Not metallic: with nothing to reflect, metal looks dark. A little glow keeps shards visible in the shade.
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.15, metalness: 0, emissive: 0x2a3a3e, side: THREE.DoubleSide, flatShading: true });
    this.shardMesh = new THREE.InstancedMesh(triangle(), material, capacity);
    this.shardMesh.name = 'glass-shards';
    this.shardMesh.count = 0;
    this.shardMesh.frustumCulled = false;
    this.shardMesh.setColorAt(0, new THREE.Color());
    this.remnantMesh = new THREE.InstancedMesh(triangle(), material, Math.ceil(capacity / 4));
    this.remnantMesh.name = 'glass-remnants';
    this.remnantMesh.count = 0;
    this.remnantMesh.frustumCulled = false;
    this.remnantMesh.setColorAt(0, new THREE.Color(s.color));
    group.add(this.shardMesh, this.remnantMesh);
  }

  setBudget(n: number): void {
    this.budget = Math.min(this.capacity, n);
    while (this.shards.length > this.budget) this.shards.shift();
    while (this.remnants.length > this.remnantMesh.instanceMatrix.count) this.remnants.shift();
    this.dirty = true;
  }

  get count(): number {
    return this.shards.length;
  }

  get remnantCount(): number {
    return this.remnants.length;
  }

  /** Breaks a pane, hit at `hit` (or in its middle) by something travelling along `direction`. */
  shatter(p: ShatterPane, hit?: THREE.Vector3, direction?: THREE.Vector3, { density = 1, remnants = true, scale = 1, floor, drift }: ShatterOptions = {}): void {
    const s = this.s;
    const r = this.rng;
    const up = p.up ?? Y;
    const side = new THREE.Vector3().crossVectors(up, p.normal);
    const hole = hit ? new THREE.Vector2(hit.clone().sub(p.centre).dot(side), hit.clone().sub(p.centre).dot(up)) : new THREE.Vector2(0, 0);
    hole.x = THREE.MathUtils.clamp(hole.x, -p.width / 2, p.width / 2);
    hole.y = THREE.MathUtils.clamp(hole.y, -p.height / 2, p.height / 2);
    const count = Math.min(s.maxPerPane, Math.round(p.width * p.height * s.perSquareMetre * density));
    const through = direction ? direction.clone().normalize() : p.normal.clone().negate();
    for (let i = 0; i < count; i++) {
      const spray = i < count * s.spray;
      // Spray bits start at the hole; the rest anywhere on the pane.
      const at = spray
        ? hole.clone().add(new THREE.Vector2(r.range(-0.15, 0.15), r.range(-0.15, 0.15)))
        : new THREE.Vector2(r.range(-0.5, 0.5) * p.width, r.range(-0.5, 0.5) * p.height);
      const position = p.centre.clone().addScaledVector(side, at.x).addScaledVector(up, at.y).addScaledVector(p.normal, 0.03);
      const velocity = new THREE.Vector3();
      if (spray) {
        // Mostly back out towards the shooter, with some along the bullet; fast and wide.
        velocity.copy(p.normal).multiplyScalar(r.range(...s.spraySpeed)).addScaledVector(through, r.range(0, 1.5));
        velocity.add(new THREE.Vector3(r.range(-1, 1), r.range(-0.5, 1.5), r.range(-1, 1)).multiplyScalar(s.spraySpeed[0]));
        // What goes into the room is out of sight: only spray out of the wall.
        const out = velocity.dot(p.normal);
        if (out < 0.5) velocity.addScaledVector(p.normal, 0.5 - out);
      } else {
        // The pane collapses: pieces are pushed out, apart and down, so it never hangs as a sheet.
        velocity.copy(p.normal).multiplyScalar(r.range(...s.fallSpeed));
        velocity.addScaledVector(side, r.range(-s.burst, s.burst)).add(new THREE.Vector3(0, -r.range(...s.drop), 0));
      }
      if (drift) velocity.add(drift);
      const big = !spray && r.chance(s.bigShare);
      const size = (big ? r.range(...s.bigSize) : r.range(...s.size) * (spray ? 0.6 : 1)) * scale;
      // Where it will come down, to know the ground there (sidewalk, road or lot).
      const fall = Math.sqrt((2 * Math.max(0.1, position.y)) / -GRAVITY);
      const land = position.clone().addScaledVector(velocity, fall);
      const shade = r.range(0.85, 1.15);
      this.add({
        position,
        velocity,
        // Tumbling from the start, so the pane never shows as a sheet of chunks.
        rotation: new THREE.Euler(r.range(0, Math.PI * 2), r.range(0, Math.PI * 2), r.range(0, Math.PI * 2)),
        spin: new THREE.Vector3(r.range(-14, 14), r.range(-10, 10), r.range(-14, 14)),
        scale: new THREE.Vector3(size * r.range(0.6, 1.4), size * r.range(0.6, 1.4), 1),
        color: new THREE.Color(s.color).multiplyScalar(r.chance(s.glints) ? 1.6 : shade),
        age: 0,
        floor: floor ?? this.groundAt(land.x, position.y, land.z),
        rest: false,
      });
    }
    // Jagged pieces left in the frame, along its sides, pointing in.
    const n = remnants ? r.int(...s.remnants) : 0;
    for (let i = 0; i < n; i++) {
      const edge = r.int(0, 3);
      const along = r.range(-0.4, 0.4);
      const horizontal = edge < 2;
      const length = horizontal ? p.width : p.height;
      const base = length * r.range(...s.remnantBase);
      const tip = Math.min(p.width, p.height) * r.range(...s.remnantTip);
      // Middle of the base on the frame, turned so the tip points into the hole.
      const x = horizontal ? along * p.width : (edge === 2 ? -1 : 1) * (p.width / 2);
      const y = horizontal ? (edge === 0 ? -1 : 1) * (p.height / 2) : along * p.height;
      const angle = horizontal ? (edge === 0 ? 0 : Math.PI) : edge === 2 ? -Math.PI / 2 : Math.PI / 2;
      const local = new THREE.Matrix4().compose(
        new THREE.Vector3(x, y, 0.02),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), angle),
        new THREE.Vector3(base, tip, 1),
      );
      const frame = new THREE.Matrix4().makeBasis(side, Y, p.normal).setPosition(p.centre);
      this.remnants.push(frame.multiply(local));
      if (this.remnants.length > this.remnantMesh.instanceMatrix.count) this.remnants.shift();
    }
    this.dirty = true;
  }

  /** Take away the jagged pieces within `radius` of a point (a hole was blown there). */
  clearRemnants(at: THREE.Vector3, radius: number): void {
    const where = new THREE.Vector3();
    const left = this.remnants.filter((m) => where.setFromMatrixPosition(m).distanceTo(at) > radius);
    if (left.length === this.remnants.length) return;
    this.remnants = left;
    this.dirty = true;
  }

  private add(shard: Shard): void {
    if (this.budget <= 0) return;
    if (this.shards.length >= this.budget) this.shards.shift();
    this.shards.push(shard);
  }

  /** One simulation step. */
  update(dt: number): void {
    const s = this.s;
    if (!this.shards.length && !this.dirty) return;
    const before = this.shards.length;
    this.shards = this.shards.filter((x) => (x.age += dt) < s.life);
    const fadeFrom = s.life - s.fade;
    // Glass lying still and not yet fading needs no new matrices.
    let changed = this.dirty || before !== this.shards.length;
    for (const x of this.shards) {
      if (x.age > fadeFrom) changed = true;
      if (x.rest) continue;
      changed = true;
      x.velocity.y += GRAVITY * dt;
      // Thin glass flutters: air slows it a little.
      x.velocity.multiplyScalar(1 - s.drag * dt);
      x.position.addScaledVector(x.velocity, dt);
      x.rotation.x += x.spin.x * dt;
      x.rotation.y += x.spin.y * dt;
      x.rotation.z += x.spin.z * dt;
      if (x.position.y > x.floor + 0.005) continue;
      x.position.y = x.floor + 0.005;
      if (x.velocity.y < -s.settle && this.landings++ % SOUND_SETTINGS.cues.shardsPerTinkle === 0) this.landed?.(x.position.x, x.position.y, x.position.z);
      if (Math.abs(x.velocity.y) > s.settle) {
        // Bounce and skid.
        x.velocity.set(x.velocity.x * s.friction, -x.velocity.y * s.bounce, x.velocity.z * s.friction);
        x.spin.multiplyScalar(0.5);
      } else {
        // Lie flat where it stopped.
        x.rest = true;
        x.rotation.set(-Math.PI / 2, 0, x.rotation.z);
      }
    }
    if (!changed) return;
    const mesh = this.shardMesh;
    this.shards.forEach((x, i) => {
      // Shrink away at the end of its life.
      const k = x.age > fadeFrom ? Math.max(0.001, (s.life - x.age) / s.fade) : 1;
      this.m.compose(x.position, this.q.setFromEuler(x.rotation), x.scale.clone().multiplyScalar(k));
      mesh.setMatrixAt(i, this.m);
      mesh.setColorAt(i, x.color);
    });
    mesh.count = this.shards.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    if (this.dirty) {
      const tint = new THREE.Color(s.color);
      this.remnants.forEach((r, i) => {
        this.remnantMesh.setMatrixAt(i, r);
        this.remnantMesh.setColorAt(i, tint);
      });
      if (this.remnantMesh.instanceColor) this.remnantMesh.instanceColor.needsUpdate = true;
      this.remnantMesh.count = this.remnants.length;
      this.remnantMesh.instanceMatrix.needsUpdate = true;
      this.dirty = false;
    }
  }
}
