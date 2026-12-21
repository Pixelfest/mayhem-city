/**
 * The fireball of an explosion: a cluster of glowing balls that bursts out of what was hit, brakes
 * hard, swells and rolls upwards while it cools from white-hot through yellow, orange and red to
 * soot; each ball then goes on as a puff of black smoke of its size. Burning bits fly out on arcs
 * with smoke behind them, and the spot keeps sending up a column of smoke for a moment. Unlit, so it
 * glows; every ball has its own colour, worked out each step from how hot it still is. Smoke and
 * small fire go to the blast's `Particles` (`out`).
 */
import * as THREE from 'three';
import type { Rng } from '../core/rng';
import type { Puff } from './particles';
import type { BlastSettings } from './settings';

type Settings = BlastSettings['fireball'];

/** Where the fireball's smoke and small fire go. */
export interface FireOut {
  fire(puff: Puff): void;
  smoke(puff: Puff): void;
}

interface Ball {
  at: THREE.Vector3;
  velocity: THREE.Vector3;
  age: number;
  life: number;
  size: number;
  max: number;
  /** How hot it starts, 0…1. */
  hot: number;
  /** Upward pull (m/s²). */
  lift: number;
  flicker: number;
  spin: number;
}

interface Ember {
  at: THREE.Vector3;
  velocity: THREE.Vector3;
  age: number;
  ground: number;
  /** Seconds to the next puff of smoke. */
  smoke: number;
}

interface Column {
  at: THREE.Vector3;
  age: number;
  /** Puffs owed. */
  owed: number;
}

/** A ball of 80 faces, each a little lighter on top and a little different, so it reads as round. */
function ballGeometry(rng: Rng): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(0.5, 1);
  const p = geo.getAttribute('position');
  const colors: number[] = [];
  const mid = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    mid.set(0, 0, 0);
    for (let k = 0; k < 3; k++) mid.add(new THREE.Vector3().fromBufferAttribute(p, i + k));
    mid.normalize();
    const shade = (0.72 + 0.28 * (mid.y * 0.5 + 0.5)) * rng.range(0.88, 1);
    for (let k = 0; k < 3; k++) colors.push(shade, shade, shade);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geo;
}

const matrix = new THREE.Matrix4();
const turn = new THREE.Quaternion();
const scale = new THREE.Vector3();
const colour = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);

export class Fireball {
  private balls: Ball[] = [];
  private embers: Ember[] = [];
  private columns: Column[] = [];
  private readonly mesh: THREE.InstancedMesh;
  private readonly ramp: THREE.Color[];
  private limit: number;

  constructor(
    group: THREE.Group,
    private readonly s: Settings,
    private readonly rng: Rng,
    private readonly out: FireOut,
    private readonly capacity: number,
  ) {
    this.mesh = new THREE.InstancedMesh(ballGeometry(rng), new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }), capacity);
    this.mesh.name = 'blast-fireball';
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.setColorAt(0, colour);
    this.ramp = s.heat.map((c) => new THREE.Color(c));
    this.limit = capacity;
    group.add(this.mesh);
  }

  /** Balls, burning bits and columns still going. */
  get count(): number {
    return this.balls.length + this.embers.length + this.columns.length;
  }

  setLimit(limit: number): void {
    this.limit = Math.max(0, Math.min(this.capacity, limit));
    this.balls.splice(0, this.balls.length - this.limit);
  }

  /** A fireball at `at`, out of a surface facing `normal`; `ground` is the height under it. */
  burst(at: THREE.Vector3, normal: THREE.Vector3, ground: number, scale = 1): void {
    const s = this.s;
    const grow = Math.sqrt(scale);
    const r = this.rng;
    for (let k = 0; k < s.balls * scale && this.limit > 0; k++) {
      if (this.balls.length >= this.limit) this.balls.shift();
      // A way on the open side of the surface, leaning out of it and up.
      const way = new THREE.Vector3(r.range(-1, 1), r.range(-0.2, 1), r.range(-1, 1));
      if (way.dot(normal) < 0) way.addScaledVector(normal, -2 * way.dot(normal));
      way.addScaledVector(normal, 0.5).add(new THREE.Vector3(0, 0.35, 0)).normalize();
      const inner = r.chance(s.innerShare);
      const speed = r.range(...(inner ? s.innerSpeed : s.outerSpeed));
      const velocity = way.multiplyScalar(speed * grow);
      velocity.y = Math.max(0, velocity.y);
      this.balls.push({
        at: at.clone(),
        velocity,
        // One after the other, a few ms apart.
        age: -k * s.stagger,
        life: r.range(...s.life) * (inner ? 1.15 : 0.85),
        size: r.range(...s.startSize) * grow,
        max: r.range(...(inner ? s.innerSize : s.outerSize)) * grow,
        hot: inner ? 1 : r.range(0.8, 0.95),
        lift: r.range(...s.lift),
        flicker: r.range(0, 10),
        spin: r.range(0, Math.PI * 2),
      });
    }
    const e = s.embers;
    for (let k = 0; k < e.count * scale; k++) {
      const a = r.range(0, Math.PI * 2);
      const side = r.range(...e.speed);
      const velocity = new THREE.Vector3(Math.cos(a) * side, r.range(...e.lift), Math.sin(a) * side).addScaledVector(normal, e.out);
      this.embers.push({ at: at.clone(), velocity, age: 0, ground, smoke: 0 });
    }
    this.columns.push({ at: new THREE.Vector3(at.x, Math.max(at.y, ground + 0.3), at.z), age: 0, owed: 0 });
  }

  update(dt: number): void {
    const s = this.s;
    const r = this.rng;
    const brake = Math.exp(-s.brake * dt);
    let n = 0;
    const kept: Ball[] = [];
    for (const b of this.balls) {
      b.age += dt;
      if (b.age >= b.life) {
        // Burnt out: a puff of black smoke of its size goes on rising.
        const c = s.burnout;
        this.out.smoke({
          at: b.at,
          velocity: b.velocity.multiplyScalar(0.4).add(new THREE.Vector3(r.range(-0.4, 0.4), r.range(...c.rise), r.range(-0.4, 0.4))),
          gravity: c.buoyancy,
          drag: c.drag,
          life: r.range(...c.life),
          size: b.max * r.range(...c.grow),
          start: 1 / c.grow[1],
          grow: 0.6,
          color: r.pick(c.colors),
        });
        continue;
      }
      kept.push(b);
      if (b.age < 0) continue;
      const f = b.age / b.life;
      // Bursts out, brakes hard, then climbs and rolls up.
      b.velocity.x *= brake;
      b.velocity.z *= brake;
      b.velocity.y = b.velocity.y * brake + b.lift * (0.4 + f) * dt;
      b.at.addScaledVector(b.velocity, dt);
      const swell = 1 - (1 - Math.min(1, f / 0.35)) ** 3;
      const size = (b.size + (b.max - b.size) * swell) * (f > 0.85 ? 1 - ((f - 0.85) / 0.15) * 0.3 : 1);
      // Cools as it ages, and flickers.
      b.flicker += dt * 25;
      const heat = Math.max(0, b.hot * (1 - f ** 0.8) + Math.sin(b.flicker) * s.flicker);
      b.spin += dt * 0.6;
      turn.setFromAxisAngle(UP, b.spin);
      this.mesh.setMatrixAt(n, matrix.compose(b.at, turn, scale.setScalar(size)));
      this.mesh.setColorAt(n, this.heatColour(heat));
      n++;
    }
    this.balls = kept;
    this.mesh.count = n;
    for (const attribute of [this.mesh.instanceMatrix, this.mesh.instanceColor!]) {
      attribute.clearUpdateRanges();
      if (!n) continue;
      attribute.addUpdateRange(0, n * attribute.itemSize);
      attribute.needsUpdate = true;
    }

    // Burning bits: a flame on them, smoke behind them, a few sparks where they land.
    const e = s.embers;
    this.embers = this.embers.filter((m) => {
      m.age += dt;
      m.velocity.y -= 9.81 * dt;
      m.velocity.multiplyScalar(Math.max(0, 1 - e.drag * dt));
      m.at.addScaledVector(m.velocity, dt);
      this.out.fire({ at: m.at.clone(), velocity: new THREE.Vector3(0, r.range(0, 1), 0), life: r.range(...e.flameLife), size: r.range(...e.flame), color: r.pick(e.colors) });
      m.smoke -= dt;
      while (m.smoke <= 0) {
        m.smoke += e.smokeEvery;
        this.out.smoke({ at: m.at.clone(), velocity: new THREE.Vector3(0, e.smokeRise, 0), drag: 1.5, life: r.range(...e.smokeLife), size: r.range(...e.smokeSize), start: 0.4, grow: 0.3, color: e.smokeColor });
      }
      if (m.at.y > m.ground && m.age < e.time) return true;
      for (let k = 0; k < e.landSparks; k++)
        this.out.fire({ at: new THREE.Vector3(m.at.x, m.ground + 0.05, m.at.z), velocity: new THREE.Vector3(r.range(-2, 2), r.range(1, 4), r.range(-2, 2)), gravity: -9.81, life: r.range(0.3, 0.6), size: r.range(...e.flame), color: r.pick(e.colors) });
      return false;
    });

    // The column: thick at first, thinning out.
    const c = s.column;
    this.columns = this.columns.filter((col) => {
      col.age += dt;
      const f = (col.age - c.after) / c.time;
      if (f >= 1) return false;
      if (f < 0) return true;
      col.owed += dt * (c.rate * (1 - f) + c.rateEnd);
      for (; col.owed >= 1; col.owed--) {
        const a = r.range(0, Math.PI * 2);
        const d = r.range(0, c.spread);
        this.out.smoke({
          at: col.at.clone().add(new THREE.Vector3(Math.cos(a) * d, r.range(0, 1), Math.sin(a) * d)),
          velocity: new THREE.Vector3(Math.cos(a) * 0.8 + r.range(-0.3, 0.3), r.range(...c.rise), Math.sin(a) * 0.8 + r.range(-0.3, 0.3)),
          gravity: c.buoyancy,
          drag: c.drag,
          life: r.range(...c.life),
          size: r.range(...c.size) * (1 - f * 0.5),
          start: 0.3,
          grow: 0.6,
          color: r.pick(c.colors),
        });
      }
      return true;
    });
  }

  /** The colour of a ball this hot (0…1) along the ramp, from soot to white-hot. */
  private heatColour(heat: number): THREE.Color {
    const ramp = this.ramp;
    const t = Math.min(1, Math.max(0, 1 - heat)) * (ramp.length - 1);
    const i = Math.min(ramp.length - 2, Math.floor(t));
    return colour.copy(ramp[i]).lerp(ramp[i + 1], t - i);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
