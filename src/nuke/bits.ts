/**
 * What a nuke turns buildings into, moved on the graphics card: nothing here is touched per frame
 * but one number, the simulation time (`setTime`). Each bit is written once, with where it starts,
 * when it goes (game time), how fast and how long it lives; the vertex shader works out where it
 * is. Bits wait where they are until their moment (the shockwave reaching them), so a building
 * still looks whole until the wave goes through it. They never collide with anything and shrink
 * away rather than fade (nothing to sort).
 *
 * - motes: small lit cubes, in the colours of the building they were (a building blown to dust),
 *   blown along and shrinking away in a few seconds, before they come down;
 * - flames: unlit cubes rising from what is left, over and over, dying down after a while.
 *
 * One (empty) bit of each kind is drawn with the first frame, so its shader is compiled with the
 * town and not at the blast; then they are hidden until something is written.
 *
 * Each kind lives in a ring buffer: when it is full the oldest go first.
 */
import * as THREE from 'three';

export interface BitsSettings {
  /** Motes: slowed by e^(−drag·t), pulled down (m/s², less than gravity: blown along), shrinking as (1 − t/life)^shrink. */
  motes: { drag: number; fall: number; shrink: number };
  /** How long (s) a bit glows (the heat it left with), and how bright. */
  cool: number;
  glow: number;
  /** The glow's colour. */
  hot: number;
  /** The colours of a flame from where it starts to where it is smoke. */
  heat: readonly number[];
}

/** One bit that flies: where it starts, its velocity, when it goes, how long it lives, its size and spin. */
export interface Flyer {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  t0: number;
  life: number;
  size: number;
  spin: number;
}

/** One flame that keeps rising from a spot: from `t0` for `burn` s, `size` m, one rise every `period` s. */
export interface Flame {
  x: number;
  y: number;
  z: number;
  t0: number;
  burn: number;
  size: number;
  period: number;
  /** How far (m) it drifts sideways and rises in one go, and where in its cycle it starts (0…1). */
  drift: number;
  rise: number;
  phase: number;
}

const COMMON = /* glsl */ `
uniform float uTime;
uniform float uDrag;
uniform float uFall;
uniform float uCool;
attribute vec3 iStart;
attribute vec3 iVel;
attribute vec4 iTime;
varying float vHeat;
vec3 turnAbout(vec3 v, vec3 axis, float a) {
  return v * cos(a) + cross(axis, v) * sin(a) + axis * dot(axis, v) * (1.0 - cos(a));
}
`;

/** Motes: blown along, falling a little, shrinking away. */
const MOTE_MOVE = /* glsl */ `
float age = max(uTime - iTime.x, 0.0);
float left = (iTime.y <= 0.0 || age > iTime.y) ? 0.0 : pow(1.0 - age / iTime.y, uShrink);
vec3 axis = normalize(vec3(sin(iStart.x * 1.7 + iStart.y), 0.8, cos(iStart.z * 1.3 + iStart.y)));
vHeat = uTime > iTime.x ? exp(-age / uCool) : 0.0;
vec3 transformed = turnAbout(position * iTime.z * left, axis, iTime.w * age) + iStart
  + iVel * (1.0 - exp(-uDrag * age)) / uDrag - vec3(0.0, 0.5 * uFall * age * age, 0.0);
`;

/** A lit, flat-shaded material whose vertices are moved by the shader above. */
function movingMaterial(uniforms: Record<string, THREE.IUniform>, key: string, color: boolean, head: string, move: string): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: color, flatShading: true, roughness: 0.95, side: THREE.DoubleSide });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${COMMON}\n${head}`).replace('#include <begin_vertex>', move);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uHot;\nuniform float uGlow;\nvarying float vHeat;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uHot * uGlow * vHeat;');
  };
  m.customProgramCacheKey = () => `nuke-${key}`;
  return m;
}

const FLAME_VERTEX = /* glsl */ `
uniform float uTime;
uniform vec3 uHeat[HEATS];
attribute vec3 iStart;
attribute vec4 iTime;
attribute vec3 iVel;
varying vec3 vColor;
void main() {
  float age = uTime - iTime.x;
  float alive = (iTime.y <= 0.0 || age < 0.0 || age > iTime.y) ? 0.0 : 1.0;
  float ph = fract(age / iTime.w + iVel.z);
  float fade = pow(max(0.0, 1.0 - age / max(iTime.y, 0.001)), 0.6);
  float size = iTime.z * fade * alive * sqrt(sin(3.14159 * ph)) * (0.5 + ph);
  float a = iVel.z * 6.2832 + age * 0.7;
  vec3 at = iStart + vec3(cos(a) * iVel.x * ph, iVel.y * ph, sin(a) * iVel.x * ph);
  float c = ph * float(HEATS - 1);
  int i = int(min(floor(c), float(HEATS - 2)));
  vColor = mix(uHeat[i], uHeat[i + 1], c - float(i));
  float t = ph * 2.0 + iVel.z * 9.0;
  vec3 p = position * size;
  p = vec3(p.x * cos(t) - p.z * sin(t), p.y, p.x * sin(t) + p.z * cos(t));
  gl_Position = projectionMatrix * viewMatrix * vec4(at + p, 1.0);
}`;

const FLAME_FRAGMENT = /* glsl */ `
varying vec3 vColor;
void main() {
  gl_FragColor = vec4(vColor, 1.0);
}`;

/** A ring buffer of slots: hands out runs of them, the oldest first once full; remembers what changed. */
class Slots {
  next = 0;
  used = 0;
  /** Taken in all (more than `size`: the oldest were written over). */
  written = 0;
  private lo = Infinity;
  private hi = -Infinity;
  private wrapped = false;

  constructor(readonly size: number) {}

  /** `n` slots in a row (fewer if there are not that many): the first one's index. */
  take(n: number): { at: number; n: number } {
    n = Math.min(n, this.size);
    this.written += n;
    if (this.next + n > this.size) this.next = 0;
    const at = this.next;
    this.next += n;
    this.used = Math.max(this.used, this.next);
    if (at < this.lo) this.lo = at;
    if (at + n > this.hi) this.hi = at + n;
    if (at === 0 && this.hi > n) this.wrapped = true;
    return { at, n };
  }

  /** Empty again (all it held is gone): from the start, nothing to draw or send. */
  clear(): void {
    this.next = this.used = 0;
    this.lo = Infinity;
    this.hi = -Infinity;
    this.wrapped = false;
  }

  /** What changed since the last call (slot range), or null. */
  changed(): [number, number] | null {
    if (this.hi < 0) return null;
    const r: [number, number] = this.wrapped ? [0, this.used] : [this.lo, this.hi];
    this.lo = Infinity;
    this.hi = -Infinity;
    this.wrapped = false;
    return r;
  }
}

/** Per-instance attributes on `geometry`, `count` of them. */
function instanced(geometry: THREE.BufferGeometry, count: number, names: [string, number][]): void {
  for (const [name, size] of names) {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, count) * size), size);
    a.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, a);
  }
}

export class Bits {
  readonly group = new THREE.Group();
  private readonly time = { value: 0 };
  private readonly motes: THREE.InstancedMesh;
  private readonly moteSlots: Slots;
  private readonly flames: THREE.InstancedMesh;
  private readonly flameSlots: Slots;
  private readonly materials: THREE.Material[] = [];
  /** When (simulation time) the last mote and the last flame written are gone. */
  private motesEnd = -Infinity;
  private flamesEnd = -Infinity;

  constructor(s: BitsSettings, counts: { motes: number; flames: number }) {
    this.group.name = 'nuke-bits';
    const glow = { uCool: { value: s.cool }, uHot: { value: new THREE.Color(s.hot) }, uGlow: { value: s.glow } };

    // Motes: cubes.
    const cube = new THREE.BoxGeometry(1, 1, 1);
    instanced(cube, counts.motes, [['iStart', 3], ['iVel', 3], ['iTime', 4]]);
    const moteUniforms = { uTime: this.time, uDrag: { value: s.motes.drag }, uFall: { value: s.motes.fall }, uShrink: { value: s.motes.shrink }, ...glow };
    const moteMaterial = movingMaterial(moteUniforms, 'motes', false, 'uniform float uShrink;', MOTE_MOVE);
    this.motes = new THREE.InstancedMesh(cube, moteMaterial, Math.max(1, counts.motes));
    this.motes.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, counts.motes) * 3), 3).setUsage(THREE.DynamicDrawUsage);
    // One (empty) of each is drawn from the start, so their shaders are compiled with the town, not at the blast.
    this.motes.count = 1;
    this.motes.name = 'nuke-motes';
    this.moteSlots = new Slots(counts.motes);

    // Flames: unlit cubes, their colour from how far up they are.
    const flameCube = new THREE.BoxGeometry(1, 1, 1);
    instanced(flameCube, counts.flames, [['iStart', 3], ['iVel', 3], ['iTime', 4]]);
    const flameUniforms = { uTime: this.time, uHeat: { value: s.heat.map((c) => new THREE.Color(c)) } };
    const flameMaterial = new THREE.ShaderMaterial({ uniforms: flameUniforms, vertexShader: FLAME_VERTEX, fragmentShader: FLAME_FRAGMENT, defines: { HEATS: s.heat.length } });
    this.flames = new THREE.InstancedMesh(flameCube, flameMaterial, Math.max(1, counts.flames));
    this.flames.count = 1;
    this.flames.name = 'nuke-flames';
    this.flameSlots = new Slots(counts.flames);

    for (const m of [this.motes, this.flames]) {
      // Drawn once with the town (its shader compiled then), hidden until bits are written.
      m.onAfterRender = () => {
        if (m.count <= 1 && (m === this.motes ? !this.moteSlots.used : !this.flameSlots.used)) m.visible = false;
      };
      m.frustumCulled = false;
      m.castShadow = false;
      m.receiveShadow = m !== this.flames;
      this.group.add(m);
    }
    this.materials.push(moteMaterial, flameMaterial);
  }

  /**
   * The simulation time (s): everything moves from it. Once all motes (or flames) are gone, their
   * buffer is emptied and they are not drawn any more, so a town after a bomb costs nothing here.
   */
  setTime(t: number): void {
    this.time.value = t;
    if (this.moteSlots.used && t > this.motesEnd) {
      this.moteSlots.clear();
      this.motes.count = 1;
      this.motes.visible = false;
    }
    if (this.flameSlots.used && t > this.flamesEnd) {
      this.flameSlots.clear();
      this.flames.count = 1;
      this.flames.visible = false;
    }
  }

  /** Motes: one per point (x, y, z, r, g, b in `points`), with how each flies from `fly`. */
  addMotes(points: Float32Array, fly: (i: number, out: Flyer) => void): number {
    const count = points.length / 6;
    const { at, n } = this.moteSlots.take(count);
    const g = this.motes.geometry;
    const start = g.getAttribute('iStart').array as Float32Array;
    const vel = g.getAttribute('iVel').array as Float32Array;
    const time = g.getAttribute('iTime').array as Float32Array;
    const color = this.motes.instanceColor!.array as Float32Array;
    const f = flyer();
    for (let i = 0; i < n; i++) {
      f.x = points[i * 6];
      f.y = points[i * 6 + 1];
      f.z = points[i * 6 + 2];
      fly(i, f);
      const k = at + i;
      start.set([f.x, f.y, f.z], k * 3);
      vel.set([f.vx, f.vy, f.vz], k * 3);
      time.set([f.t0, f.life, f.size, f.spin], k * 4);
      color.set(points.subarray(i * 6 + 3, i * 6 + 6), k * 3);
      if (f.t0 + f.life > this.motesEnd) this.motesEnd = f.t0 + f.life;
    }
    this.motes.count = Math.max(1, this.moteSlots.used);
    this.motes.visible = true;
    return n;
  }

  addFlames(flames: Flame[]): number {
    const { at, n } = this.flameSlots.take(flames.length);
    const g = this.flames.geometry;
    const start = g.getAttribute('iStart').array as Float32Array;
    const vel = g.getAttribute('iVel').array as Float32Array;
    const time = g.getAttribute('iTime').array as Float32Array;
    for (let i = 0; i < n; i++) {
      const f = flames[i];
      start.set([f.x, f.y, f.z], (at + i) * 3);
      vel.set([f.drift, f.rise, f.phase], (at + i) * 3);
      time.set([f.t0, f.burn, f.size, f.period], (at + i) * 4);
      if (f.t0 + f.burn > this.flamesEnd) this.flamesEnd = f.t0 + f.burn;
    }
    this.flames.count = Math.max(1, this.flameSlots.used);
    this.flames.visible = true;
    return n;
  }

  /** Send what was written since the last call to the graphics card (once per step, not per building). */
  upload(): void {
    const send = (mesh: THREE.InstancedMesh, names: string[], range: [number, number] | null) => {
      if (!range) return;
      const attributes = names.map((n) => mesh.geometry.getAttribute(n) as THREE.BufferAttribute);
      if (mesh.instanceColor) attributes.push(mesh.instanceColor);
      for (const a of attributes) {
        a.clearUpdateRanges();
        a.addUpdateRange(range[0] * a.itemSize, (range[1] - range[0]) * a.itemSize);
        a.needsUpdate = true;
      }
    };
    send(this.motes, ['iStart', 'iVel', 'iTime'], this.moteSlots.changed());
    send(this.flames, ['iStart', 'iVel', 'iTime'], this.flameSlots.changed());
  }

  /** How many of each have been written (in the ring buffers now). */
  get counts(): { motes: number; flames: number; motesWritten: number } {
    return { motes: this.moteSlots.used, flames: this.flameSlots.used, motesWritten: this.moteSlots.written };
  }

  dispose(): void {
    this.motes.geometry.dispose();
    this.flames.geometry.dispose();
    for (const m of this.materials) m.dispose();
  }
}

const flyer = (): Flyer => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, t0: 0, life: 0, size: 0, spin: 0 });
