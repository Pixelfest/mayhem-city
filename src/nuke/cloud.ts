/**
 * The mushroom cloud, the fireball it grows out of and the ring of dust that rolls out with the
 * shockwave: a few hundred low-poly lumps per bomb, each placed from its age every step (no
 * physics, no state but the age). Hot lumps glow (unlit), cooled ones are smoke (lit); nothing is
 * see-through. The lumps of every cloud share two InstancedMeshes made once, so the first bomb
 * compiles no shaders.
 *
 * The shape follows the cloud of the userscript nuke: a cap that rolls outward over its top, a
 * boiling middle, a stem with smoke rising up it and a skirt of dust round its foot. It starts as
 * the fireball, rises and spreads, cools from white-hot through orange and red to smoke, and after
 * `linger` s lifts off and drifts away with the wind.
 */
import * as THREE from 'three';
import { lumpGeometry } from '../blast/particles';
import type { Rng } from '../core/rng';
import type { NukeSettings } from './settings';

type Kind = 'ball' | 'cap' | 'top' | 'stem' | 'skirt' | 'ring';

interface Lump {
  kind: Kind;
  /** Angle round the stem, a second angle (where in the roll of the cap), and three shares 0…1. */
  phi: number;
  theta: number;
  r: number;
  y0: number;
  /** How fast it moves on its own, and how big it is, against the others. */
  sp: number;
  sz: number;
  smoke: THREE.Color;
}

/** One bomb's cloud: where, how big, and its lumps. */
export interface Cloud {
  x: number;
  z: number;
  ground: number;
  /** Height (m) when grown, and the edge of the damage (m). */
  height: number;
  edge: number;
  /** The ring of smoke the shockwave raises: how far it rolls out (m), and when (s after the flash) it gets there and fans out. */
  ringStop: number;
  ringFanAt: number;
  lumps: Lump[];
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => {
  x = clamp01(x);
  return x * x * (3 - 2 * x);
};
const m4 = new THREE.Matrix4();
const pos = new THREE.Vector3();
const scl = new THREE.Vector3();
const turn = new THREE.Quaternion();
const color = new THREE.Color();
const other = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);

export class Clouds {
  private readonly glow: THREE.InstancedMesh;
  private readonly smoke: THREE.InstancedMesh;
  private readonly heat: THREE.Color[];
  private readonly dust: THREE.Color;
  /** Lumps per cloud on this detail level. */
  private puffs: number;

  constructor(
    group: THREE.Group,
    private readonly s: NukeSettings['cloud'],
    /** Clouds that can be up at once. */
    private readonly most: number,
  ) {
    const capacity = (s.puffs + s.ring.lumps) * most;
    const geo = lumpGeometry();
    // Fire is not lit, so its faces get their shading baked in: lighter on top, darker below.
    this.glow = new THREE.InstancedMesh(shaded(geo), new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, fog: false }), capacity);
    this.glow.name = 'nuke-fire';
    this.smoke = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 1, fog: false }), capacity);
    this.smoke.name = 'nuke-smoke';
    this.smoke.castShadow = true;
    for (const mesh of [this.glow, this.smoke]) {
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.setColorAt(0, color.set(0xffffff));
      group.add(mesh);
    }
    this.heat = s.heat.map((c) => new THREE.Color(c));
    this.dust = new THREE.Color(s.dust);
    this.puffs = s.puffs;
  }

  /** Lumps per cloud from now on (the detail level's share). */
  setPuffs(n: number): void {
    this.puffs = Math.max(40, Math.min(this.s.puffs, Math.floor(n)));
  }

  /** A new cloud at (x, z), its lumps drawn from `rng`. */
  make(x: number, z: number, ground: number, height: number, edge: number, ring: { stop: number; fanAt: number }, rng: Rng): Cloud {
    const n = this.puffs;
    const lumps: Lump[] = [];
    const smoke = this.s.smoke.map((c) => new THREE.Color(c));
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const kind: Kind = u < 0.06 ? 'ball' : u < 0.5 ? 'cap' : u < 0.62 ? 'top' : u < 0.86 ? 'stem' : 'skirt';
      lumps.push({ kind, phi: i * 2.39996, theta: rng.range(0, Math.PI * 2), r: rng.next(), y0: rng.next(), sp: rng.range(0.6, 1.4), sz: rng.range(0.75, 1.25), smoke: smoke[i % smoke.length] });
    }
    const m = this.s.ring.lumps;
    for (let i = 0; i < m; i++)
      lumps.push({ kind: 'ring', phi: ((i + rng.range(-0.4, 0.4)) / m) * Math.PI * 2, theta: 0, r: rng.next(), y0: rng.next(), sp: rng.range(0.6, 1.4), sz: rng.range(0.7, 1.3), smoke: this.dust });
    return { x, z, ground, height, edge, ringStop: ring.stop, ringFanAt: ring.fanAt, lumps };
  }

  /** Whether a cloud `t` s old is still to be seen. */
  alive(t: number): boolean {
    return t < this.s.linger + 38;
  }

  /**
   * Draw these clouds: each `t` s after its flash, its ring of smoke's outer edge `ring` m out
   * (behind the shockwave's front). Once per step.
   */
  draw(clouds: { cloud: Cloud; t: number; ring: number }[]): void {
    let g = 0;
    let k = 0;
    for (const { cloud, t, ring } of clouds.slice(-this.most)) {
      for (const lump of cloud.lumps) {
        const placed = this.place(cloud, lump, t, ring);
        if (!placed) continue;
        const [x, y, z, size, squash, heat] = placed;
        if (size < 0.05) continue;
        m4.compose(pos.set(x, y, z), turn.setFromAxisAngle(UP, lump.phi), scl.set(size, size * squash, size));
        if (heat > this.s.glowFrom && lump.kind !== 'ring') {
          this.glow.setMatrixAt(g, m4);
          this.glow.setColorAt(g, this.heatColor(heat));
          g++;
        } else {
          this.smoke.setMatrixAt(k, m4);
          // Cooling into smoke: from the last of the fire's colours to the lump's own.
          const c = lump.kind === 'ring' ? color.copy(lump.smoke) : color.copy(lump.smoke).lerp(this.heatColor(this.s.glowFrom), clamp01(heat / this.s.glowFrom) * 0.6);
          this.smoke.setColorAt(k, c);
          k++;
        }
      }
    }
    for (const [mesh, n] of [[this.glow, g], [this.smoke, k]] as const) {
      mesh.count = n;
      for (const a of [mesh.instanceMatrix, mesh.instanceColor!]) {
        a.clearUpdateRanges();
        if (!n) continue;
        a.addUpdateRange(0, n * a.itemSize);
        a.needsUpdate = true;
      }
    }
  }

  get count(): number {
    return this.glow.count + this.smoke.count;
  }

  /** White-hot (1) through yellow, orange and red to soot (0). */
  private heatColor(heat: number): THREE.Color {
    const h = this.heat;
    const f = (1 - clamp01(heat)) * (h.length - 1);
    const i = Math.min(h.length - 2, Math.floor(f));
    return other.copy(h[i]).lerp(h[i + 1], f - i);
  }

  /** Where a lump is `t` s after the flash: x, y, z, width (m), height against width, heat 0…1. */
  private place(c: Cloud, p: Lump, t: number, ring: number): [number, number, number, number, number, number] | null {
    const s = this.s;
    const H = c.height;
    // After `linger`: the whole cloud lifts off, drifts with the wind, spreads and thins out.
    const L = Math.max(0, t - s.linger);
    const lift = H * (0.05 * L + 0.004 * L * L);
    const cx = c.x + H * 0.06 * L;
    const cz = c.z + H * 0.02 * L;
    const grow = smooth(t / s.rise);
    const wide = smooth((t - 0.5) / s.spread);
    // Height of the cap, its radius, the radius of its roll, the stem's radius.
    const Hc = 0.12 * H + 0.88 * H * grow;
    const Rc = 0.06 * H + 0.3 * H * wide;
    const rt = 0.08 * H + 0.12 * H * wide;
    const stemR = 0.04 * H + 0.05 * grow * H;
    // At first everything is the fireball.
    const gather = smooth(t / 1.6);
    const fade = 1 - clamp01((L - 8) / 30);
    const stemFade = 1 - clamp01(L / 8);
    const spread = 1 + 0.035 * L;
    let x: number;
    let y: number;
    let z: number;
    let r: number;
    let squash = 0.85;
    let heat: number;
    switch (p.kind) {
      case 'ball': {
        // The fireball: swells fast, rises into the cap and fades into it.
        const fb = smooth(t / 0.8) * (1 - smooth((t - 2) / 3));
        if (fb < 0.01) return null;
        const R = 0.2 * H * fb;
        const a = p.theta;
        const b = Math.acos(2 * p.r - 1);
        const d = R * 0.55 * Math.cbrt(p.y0);
        const cy = 0.1 * H + (Hc - 0.1 * H) * smooth((t - 1) / 6);
        x = d * Math.sin(b) * Math.cos(a);
        z = d * Math.sin(b) * Math.sin(a);
        y = cy + d * Math.cos(b);
        r = R * 0.75 * p.sz;
        heat = 1 - clamp01(t / 4) * 0.5;
        return [c.x + x, c.ground + Math.max(r * 0.3, y), c.z + z, r * 2, 0.95, heat];
      }
      case 'ring': {
        // The smoke the shockwave raises: a wide band rolling out behind the front (the ripple
        // runs ahead of it) out to `ringStop`, then fanning out further, shrinking away.
        const g = s.ring;
        const stop = c.ringStop;
        const out = Math.min(ring, stop);
        if (out <= 0) return null;
        const grown = smooth(out / (stop * 0.3));
        const size = (g.size * c.edge) / 100;
        // Spread over the band behind its outer edge (more of them near the edge).
        let rr = out - g.width * stop * grown * p.r * p.r;
        r = size * p.sz * (0.45 + 0.55 * grown);
        let y2 = 0;
        const u = (t - c.ringFanAt) / g.fan;
        if (u > 0) {
          if (u >= 1) return null;
          // Each lump goes on outward at its own pace and lifts a little, shrinking to nothing.
          const e = 1 - (1 - u) * (1 - u);
          rr += g.fanOut * stop * e * (0.35 + 0.65 * p.y0) * p.sp;
          y2 = size * 0.6 * e * p.sp;
          r *= (1 + 0.5 * e) * (1 - u) ** 1.5;
        }
        return [c.x + rr * Math.cos(p.phi), c.ground + r * 0.35 + y2, c.z + rr * Math.sin(p.phi), r * 2, 0.5, 0];
      }
      case 'cap': {
        // Rolling outward over the top.
        const th = p.theta - t * 0.55 * p.sp;
        const rr = Rc + rt * Math.cos(th);
        x = rr * Math.cos(p.phi);
        z = rr * Math.sin(p.phi);
        y = Hc + rt * Math.sin(th) * 0.75;
        r = rt * 0.62 * p.sz;
        // Its underside stays hot longest.
        heat = clamp01(1 - t / s.hot.cap + (y < Hc ? 0.15 : 0) - p.r * 0.15);
        break;
      }
      case 'top': {
        // The middle of the cap boils: from the centre out into the roll, round and round.
        const f = (p.r + t * 0.035 * p.sp) % 1;
        const ph = p.phi + t * 0.06 * p.sp;
        const beat = t * 0.9 * p.sp + p.phi * 3;
        const rr = Rc * 0.9 * Math.sqrt(f);
        x = rr * Math.cos(ph);
        z = rr * Math.sin(ph);
        y = Hc + rt * (0.55 + 0.12 * Math.sin(beat) - 0.25 * f * f);
        r = rt * 0.7 * p.sz * (1 + 0.12 * Math.sin(beat * 1.3 + 1)) * (f < 0.1 ? 0.6 + 4 * f : 1);
        heat = clamp01(1 - t / s.hot.cap - p.r * 0.15);
        break;
      }
      case 'stem': {
        // Smoke rising up the stem, wider at its foot.
        const f = (p.y0 + t * 0.04 * p.sp) % 1;
        const rr = stemR * (1 + 1.6 * Math.pow(1 - f, 3)) * (0.3 + 0.7 * p.r);
        x = rr * Math.cos(p.phi);
        z = rr * Math.sin(p.phi);
        y = f * Math.max(0, Hc - rt * 0.4);
        r = stemR * (0.9 + 0.8 * (1 - f)) * p.sz * stemFade;
        heat = clamp01(1 - t / s.hot.cap - p.r * 0.15);
        break;
      }
      default: {
        // The skirt: dust that keeps rolling outward and swirling, drifts, slowly settles.
        const rr = (0.1 * H + 0.45 * H * smooth(t / 6) + 0.012 * H * t) * (0.75 + 0.5 * p.r);
        const ph = p.phi + t * 0.04 * p.sp;
        const wind = H * 0.012 * Math.max(0, t - 3);
        x = rr * Math.cos(ph) + wind;
        z = rr * Math.sin(ph) + wind * 0.3;
        y = 0.04 * H * p.r + 0.012 * H * Math.sin(t * 0.6 * p.sp + p.phi * 3) + 0.004 * H * t;
        r = 0.06 * H * (0.7 + 0.6 * p.r) * smooth(t / 1.2) * (1 + 0.02 * t) * (1 - smooth((t - 12) / 30));
        heat = clamp01(1 - t / s.hot.skirt - p.r * 0.15);
        squash = 0.6;
      }
    }
    // Gathered into the fireball at the start.
    x *= gather;
    z *= gather;
    y = 0.1 * H + (y - 0.1 * H) * gather;
    r *= fade * (0.35 + 0.65 * gather) * spread;
    x *= spread;
    z *= spread;
    if (p.kind !== 'skirt') y += lift * (p.kind === 'stem' ? 0.6 : 1);
    return [cx + x, c.ground + y, cz + z, r * 2, squash, heat];
  }

  dispose(): void {
    this.glow.geometry.dispose();
    this.smoke.geometry.dispose();
    for (const m of [this.glow, this.smoke]) {
      (m.material as THREE.Material).dispose();
      m.dispose();
    }
  }
}

/** A copy of a lump with a shade per face: full towards the sky and the sun, darker underneath. */
function shaded(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  const p = g.getAttribute('position');
  const light = new THREE.Vector3(0.35, 1, 0.25).normalize();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const colors = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1);
    c.fromBufferAttribute(p, i + 2);
    const n = b.sub(a).cross(c.sub(a)).normalize();
    const k = 0.62 + 0.38 * Math.max(0, n.dot(light));
    for (let j = 0; j < 9; j++) colors[i * 3 + j] = k;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}
