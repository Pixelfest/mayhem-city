/**
 * The numbers of one nuke, worked out from its yield (pure: no three.js, no state). Everything a
 * blast does follows from these: how far each kind of damage reaches, how fast the shockwave
 * runs, how high the cloud grows.
 */
import type { NukeSettings } from './settings';

export interface NukeEffects {
  /** Kilotonnes. */
  kt: number;
  /** Radii (m): nothing left; blown to dust; stumps; buildings break; windows break; people panic. */
  vaporise: number;
  blow: number;
  flatten: number;
  edge: number;
  glass: number;
  panic: number;
  /** Seconds the shockwave takes to reach the edge. */
  wave: number;
  /** Height (m) of the mushroom cloud when grown. */
  cloud: number;
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const clamp01 = (x: number) => clamp(x, 0, 1);

/** A yield within what the panel allows. */
export function clampYield(kt: number, s: NukeSettings): number {
  return clamp(Number.isFinite(kt) ? kt : s.yield.start, s.yield.least, s.yield.most);
}

export function nukeEffects(kt: number, s: NukeSettings): NukeEffects {
  const k3 = Math.cbrt(kt);
  const edge = s.perKt.edge * k3;
  return {
    kt,
    vaporise: s.perKt.vaporise * k3,
    blow: s.perKt.blow * k3,
    flatten: s.perKt.flatten * k3,
    edge,
    glass: edge * s.glass,
    panic: edge * s.panic,
    wave: clamp((edge / 100) * s.wave.per100, s.wave.least, s.wave.most),
    cloud: Math.min(s.cloud.most, edge * s.cloud.height),
  };
}

/**
 * How far (m) the shockwave has come `t` s after the flash: fast at first, slowing down, at the
 * edge after `fx.wave` s; on to the glass radius after that at the speed it had there (at least
 * `beyond` m/s).
 */
export function front(t: number, fx: NukeEffects, delay: number, beyond = 0): number {
  const a = Math.max(0, t - delay);
  const k = 3.5;
  const ease = (x: number) => (1 - Math.exp(-k * x)) / (1 - Math.exp(-k));
  if (a <= fx.wave) return fx.edge * ease(a / fx.wave);
  // Past the edge it keeps the speed it had there, or `beyond` if that is more.
  const speed = Math.max(beyond, (fx.edge * k * Math.exp(-k)) / (1 - Math.exp(-k)) / fx.wave);
  return fx.edge + speed * (a - fx.wave);
}

/**
 * How much of a building stands (share of its height) at `d` m from ground zero: none within the
 * flatten radius, growing to `ruinShare` at the edge, all of it beyond.
 */
export function standingShare(d: number, fx: NukeEffects, s: NukeSettings): number {
  if (d >= fx.edge) return 1;
  if (d <= fx.flatten) return 0;
  return s.buildings.ruinShare * Math.pow(clamp01((d - fx.flatten) / (fx.edge - fx.flatten)), s.buildings.curve);
}

/** How fast (m/s) parts are thrown at `d` m: full speed at the flatten radius, less to the edge. */
export function throwSpeed(d: number, fx: NukeEffects, s: NukeSettings): number {
  const k = Math.sqrt(Math.cbrt(fx.kt));
  return s.buildings.speed * k * Math.pow(1 - clamp01((d - fx.flatten) / (fx.edge - fx.flatten)), s.buildings.falloff) + 1;
}

/** How much colour what stands keeps (scorched): darkest close in, lightest at the edge. */
export function scorchAt(d: number, fx: NukeEffects, s: NukeSettings): number {
  const [near, far] = s.buildings.scorch;
  const f = clamp01(d / fx.edge);
  return near + (far - near) * f * f * (3 - 2 * f);
}

/** A jagged top: up and down by up to `jagged` m, from where it is (no random numbers). */
export function jag(x: number, z: number, jagged: number): number {
  return jagged * (0.6 * Math.sin(x * 0.9 + 1.3) * Math.sin(z * 0.7 + 0.4) + 0.4 * Math.sin((x + z) * 1.9 + 2.1));
}

/** When (s after the flash) the shockwave reaches `d` m out: `front` the other way round. */
export function arrival(d: number, fx: NukeEffects, delay: number, beyond = 0): number {
  if (d <= 0) return delay;
  let lo = delay;
  let hi = delay + fx.wave;
  while (front(hi, fx, delay, beyond) < d) hi += fx.wave;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (front(mid, fx, delay, beyond) < d) lo = mid;
    else hi = mid;
  }
  return hi;
}

/** How fast (m/s) bits fly at `d` m: `speed[0]` at the vaporise radius, `speed[1]` at the flatten radius, growing with the yield. */
export function bitSpeed(d: number, fx: NukeEffects, speed: readonly [number, number]): number {
  const f = clamp01((d - fx.vaporise) / Math.max(1e-6, fx.flatten - fx.vaporise));
  return (speed[0] + (speed[1] - speed[0]) * f) * Math.sqrt(Math.cbrt(fx.kt));
}

/** `arrival` looked up: worked out every `step` m out to `reach` once, then read in between. */
export function arrivalTable(fx: NukeEffects, delay: number, beyond: number, reach: number, step = 0.5): (d: number) => number {
  const n = Math.ceil(reach / step) + 1;
  const table = new Float64Array(n);
  for (let i = 0; i < n; i++) table[i] = arrival(i * step, fx, delay, beyond);
  return (d: number) => {
    const x = Math.max(0, d / step);
    const i = Math.floor(x);
    if (i >= n - 1) return arrival(d, fx, delay, beyond);
    return table[i] + (table[i + 1] - table[i]) * (x - i);
  };
}
