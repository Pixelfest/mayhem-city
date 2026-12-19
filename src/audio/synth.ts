/**
 * The synthesiser: every sound in the game is made here, from noise, a few oscillators, filters
 * and envelopes. No samples, no DOM, no Web Audio nodes: plain maths on numbers, so it runs inside
 * the AudioWorklet (on the audio thread, `worklet.ts`) and in unit tests alike.
 *
 * A `Recipe` makes one mono sound, one sample per `tick()`. One-shots (a shot, a scream) end by
 * themselves; beds (people talking, an engine, fire, wind) run until told to stop and take one control
 * value `a` (0…1: how dense, how fast). Placing a sound (gain left and right, muffling, echo) is the
 * mixer's job (`Mixer`, below). The numbers in the recipes are the shape of each sound, like the
 * measurements in a model file: what it is, not how the world behaves.
 *
 * Variation comes from the voice's own seed (xorshift), never from the simulation's random numbers.
 */
import type { Sound } from '../core/sound';

const TAU = Math.PI * 2;

/**
 * sin(2π·p) for a phase in cycles, by a parabola corrected once (error under 0.1%): no
 * transcendental call, since dozens of voices each want several every sample.
 */
export function fsin(p: number): number {
  let x = p - Math.floor(p);
  if (x >= 0.5) x -= 1;
  const y = 8 * x - 16 * x * (x < 0 ? -x : x);
  return 0.225 * (y * (y < 0 ? -y : y) - y) + y;
}

/** e^x for x ≤ 0, as (1 + x/256)^256: close enough for envelopes, and only multiplications. */
export function fexp(x: number): number {
  if (x < -40) return 0;
  let y = 1 + x / 256;
  if (y < 0) return 0;
  y *= y;
  y *= y;
  y *= y;
  y *= y;
  y *= y;
  y *= y;
  y *= y;
  y *= y;
  return y;
}

/** xorshift32: the synthesiser's own random numbers. */
export class Noise {
  private s: number;
  constructor(seed: number) {
    this.s = seed | 0 || 0x9e3779b9;
  }
  /** -1…1 */
  next(): number {
    let x = this.s;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.s = x;
    return (x >>> 0) / 2147483648 - 1;
  }
  /** 0…1 */
  unit(): number {
    return (this.next() + 1) * 0.5;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.unit();
  }
}

/** State-variable filter (Chamberlin): low, band and high pass from one state. */
export class Svf {
  low = 0;
  band = 0;
  high = 0;
  private f = -1;
  private g = 0;
  /** `f` Hz, `damp` 2…0.05 (high damp: broad; low: ringing). */
  run(x: number, f: number, damp: number, sr: number): void {
    // The coefficient only changes with the frequency, which mostly stays put.
    if (f !== this.f) {
      this.f = f;
      this.g = 2 * fsin(Math.min(f, sr / 6) / sr / 2);
    }
    const g = this.g;
    this.low += g * this.band;
    this.high = x - this.low - damp * this.band;
    this.band += g * this.high;
  }
}

/** A sound being made. `tick()` gives the next sample; `alive` goes false when it is over. */
export abstract class Recipe {
  /** Seconds since it started (sound time: slow motion makes it pass slower). */
  t = 0;
  life = 1;
  protected readonly dt: number;
  protected readonly rnd: Noise;
  /** Beds: 0…1, how dense or fast (set from outside, smoothed here). */
  a = 0;
  aTarget = 0;

  constructor(
    protected readonly sr: number,
    seed: number,
    /** Playback speed: slow motion plays sounds slower and lower. */
    rate: number,
    /** How big (1: the usual); recipes use it for length and weight. */
    protected readonly size: number,
  ) {
    this.dt = rate / sr;
    this.rnd = new Noise(seed);
  }

  get alive(): boolean {
    return this.t < this.life;
  }

  tick(): number {
    this.a += (this.aTarget - this.a) * 0.0005;
    const v = this.sample();
    this.t += this.dt;
    return v;
  }

  protected abstract sample(): number;
}

const decay = (t: number, tau: number): number => fexp(-t / tau);
/** Rises in `attack` seconds, then falls away with time constant `tau`. */
const ad = (t: number, attack: number, tau: number): number => (t < attack ? t / attack : fexp(-(t - attack) / tau));

/**
 * A ringing partial: a sine that turns by rotating a phasor (four multiplications a sample) and
 * dies away by one multiplication. Its frequency and decay are fixed at the start.
 */
class Ring {
  private s = 0;
  private c = 1;
  private readonly cr: number;
  private readonly sr: number;
  private readonly k: number;
  amp: number;
  constructor(freq: number, tau: number, amp: number, dt: number) {
    // Exact, once: a rotation that is not exactly one would grow or die away by itself.
    this.cr = Math.cos(TAU * freq * dt);
    this.sr = Math.sin(TAU * freq * dt);
    this.k = fexp(-dt / tau);
    this.amp = amp;
  }
  next(): number {
    const s = this.s * this.cr + this.c * this.sr;
    this.c = this.c * this.cr - this.s * this.sr;
    this.s = s;
    this.amp *= this.k;
    return s * this.amp;
  }
}
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

// ---------------------------------------------------------------- weapons

class Gunshot extends Recipe {
  private readonly hp = new Svf();
  private readonly lp = new Svf();
  private phase = 0;
  constructor(sr: number, seed: number, rate: number, size: number, private readonly heavy: boolean) {
    super(sr, seed, rate, size);
    this.life = heavy ? 0.9 : 0.6;
  }
  protected sample(): number {
    const t = this.t;
    const n = this.rnd.next();
    this.hp.run(n, 2500, 0.6, this.sr);
    this.lp.run(n, this.heavy ? 700 : 1100, 1.2, this.sr);
    const f = (this.heavy ? 38 : 50) + 140 * decay(t, 0.015);
    this.phase += f * this.dt;
    const crack = this.hp.high * decay(t, this.heavy ? 0.012 : 0.008) * 1.4;
    const body = this.lp.low * decay(t, this.heavy ? 0.09 : 0.05) * 2.2;
    const thump = fsin(this.phase) * decay(t, this.heavy ? 0.12 : 0.07) * (this.heavy ? 1.1 : 0.8);
    return crack + body + thump;
  }
}

/** Short metallic clicks at given times (in parts of `length`), each its own pitch. */
class Clicks extends Recipe {
  private readonly svf = new Svf();
  private readonly at: number[];
  private readonly pitch: number[];
  constructor(sr: number, seed: number, rate: number, size: number, times: number[], pitches: number[], length: number) {
    super(sr, seed, rate, size);
    this.at = times.map((x) => x * length);
    this.pitch = pitches.map((p) => p * this.rnd.range(0.9, 1.1));
    this.life = this.at[this.at.length - 1] + 0.15;
  }
  protected sample(): number {
    let k = -1;
    for (let i = 0; i < this.at.length; i++) if (this.t >= this.at[i]) k = i;
    if (k < 0) return 0;
    const s = this.t - this.at[k];
    this.svf.run(this.rnd.next(), this.pitch[k], 0.15, this.sr);
    return this.svf.band * decay(s, 0.012) * 2.5 + this.rnd.next() * decay(s, 0.002) * 0.5;
  }
}

class Launch extends Recipe {
  private readonly bp = new Svf();
  private phase = 0;
  life = 1.6;
  protected sample(): number {
    const t = this.t;
    const f = 300 + 2200 * clamp01(t / 0.35);
    this.bp.run(this.rnd.next(), f, 0.7, this.sr);
    this.phase += (45 + 80 * decay(t, 0.03)) * this.dt;
    return this.bp.band * ad(t, 0.02, 0.35) * 1.6 + fsin(this.phase) * decay(t, 0.12) * 0.9 + this.rnd.next() * decay(t, 0.01) * 0.6;
  }
}

// ---------------------------------------------------------------- bullets arriving

class HitHard extends Recipe {
  private readonly hp = new Svf();
  private readonly lp = new Svf();
  private readonly ricochet: boolean;
  private phase = 0;
  life = 0.4;
  constructor(sr: number, seed: number, rate: number, size: number) {
    super(sr, seed, rate, size);
    this.ricochet = this.rnd.unit() < 0.3;
  }
  protected sample(): number {
    const t = this.t;
    const n = this.rnd.next();
    this.hp.run(n, 3000, 0.7, this.sr);
    this.lp.run(n, 900, 1, this.sr);
    let v = this.hp.high * decay(t, 0.004) * 1.5 + this.lp.low * decay(t, 0.04) * 0.6;
    if (this.ricochet) {
      this.phase += (1300 + 1700 * decay(t, 0.12)) * this.dt;
      v += fsin(this.phase) * ad(t, 0.005, 0.1) * 0.25;
    }
    return v;
  }
}

/** A few inharmonic partials that ring: struck metal. */
class Metal extends Recipe {
  private readonly rings: Ring[] = [];
  private readonly lp = new Svf();
  constructor(sr: number, seed: number, rate: number, size: number, private readonly crunch: boolean) {
    super(sr, seed, rate, size);
    const base = this.rnd.range(500, 900) / Math.sqrt(size);
    [1, 2.32, 3.67, 5.1].forEach((r, i) => this.rings.push(new Ring(base * r * this.rnd.range(0.97, 1.03), 0.18 / (1 + i * 0.6), 1, this.dt)));
    this.life = crunch ? 1.0 : 0.6;
  }
  protected sample(): number {
    const t = this.t;
    let ring = 0;
    for (const r of this.rings) ring += r.next();
    const n = this.rnd.next();
    this.lp.run(n, this.crunch ? 1400 : 3000, 1, this.sr);
    if (!this.crunch) return ring * 0.3 + n * decay(t, 0.003) * 0.8;
    const grind = this.lp.low * ad(t, 0.005, 0.12) * (0.6 + 0.4 * fsin(31 * t)) * 2;
    return ring * 0.25 + grind + this.lp.low * decay(t, 0.03) * 2;
  }
}

class Knock extends Recipe {
  private readonly bp = new Svf();
  private readonly f: number;
  life = 0.25;
  constructor(sr: number, seed: number, rate: number, size: number) {
    super(sr, seed, rate, size);
    this.f = this.rnd.range(330, 520);
  }
  protected sample(): number {
    const t = this.t;
    this.bp.run(this.rnd.next() * decay(t, 0.004), this.f, 0.08, this.sr);
    return this.bp.band * 4 * decay(t, 0.05) + this.rnd.next() * decay(t, 0.002) * 0.4;
  }
}

/** A dull thump, with a wet edge when `wet`. */
class Thud extends Recipe {
  private readonly lp = new Svf();
  private readonly bp = new Svf();
  private phase = 0;
  private readonly second: number;
  constructor(sr: number, seed: number, rate: number, size: number, private readonly wet: number, private readonly low: number, private readonly tau: number, bounce: boolean) {
    super(sr, seed, rate, size);
    this.second = bounce ? this.rnd.range(0.12, 0.22) : Infinity;
    this.life = Math.min(this.second + 0.3, 1);
    if (!bounce) this.life = tau * 6 + 0.05;
  }
  protected sample(): number {
    const t = this.t;
    const n = this.rnd.next();
    this.lp.run(n, this.low, 1.2, this.sr);
    const s = t >= this.second ? t - this.second : t;
    const k = t >= this.second ? 0.45 : 1;
    this.phase += (55 + 40 * decay(s, 0.02)) * this.dt;
    let v = (this.lp.low * 3 + fsin(this.phase) * 0.8) * decay(s, this.tau) * k;
    if (this.wet > 0) {
      this.bp.run(n, 400 + 1100 * decay(t, 0.04), 0.3, this.sr);
      // Gated, so it bubbles.
      const gate = fsin(70 * t) > -0.2 ? 1 : 0.2;
      v += this.bp.band * decay(t, 0.06) * this.wet * gate * 1.5;
    }
    return v;
  }
}

class Step extends Recipe {
  private readonly lp = new Svf();
  private readonly f: number;
  life = 0.09;
  constructor(sr: number, seed: number, rate: number, size: number) {
    super(sr, seed, rate, size);
    this.f = this.rnd.range(500, 1100);
  }
  protected sample(): number {
    this.lp.run(this.rnd.next(), this.f, 0.9, this.sr);
    return this.lp.low * ad(this.t, 0.002, 0.014) * 2;
  }
}

// ---------------------------------------------------------------- voices

type Vowel = readonly [number, number, number];
const AA: Vowel = [850, 1250, 2850];
const EH: Vowel = [600, 1800, 2600];
const UH: Vowel = [520, 1050, 2450];
const AH: Vowel = [720, 1150, 2700];

/**
 * A voice: a buzz (the vocal cords) through three formant filters (the mouth). `f0` is a curve over
 * the sound's life; roughness adds breath and strain.
 */
class Vocal extends Recipe {
  private phase = 0;
  private readonly fm = [new Svf(), new Svf(), new Svf()];
  private readonly vowel: Vowel;
  private readonly vib: number;
  private jitter = 0;
  constructor(
    sr: number,
    seed: number,
    rate: number,
    size: number,
    private readonly f0: number,
    private readonly shape: 'scream' | 'pain' | 'gasp',
    formantScale: number,
    length: number,
  ) {
    super(sr, seed, rate, size);
    const vowels = shape === 'pain' ? [UH, AH] : shape === 'gasp' ? [AH, UH] : [AA, EH, AH];
    const v = vowels[Math.floor(this.rnd.unit() * vowels.length) % vowels.length];
    this.vowel = [v[0] * formantScale, v[1] * formantScale, v[2] * formantScale];
    this.vib = this.rnd.range(5, 8);
    this.life = length;
  }
  protected sample(): number {
    const t = this.t;
    const u = t / this.life;
    let f: number;
    let level: number;
    let breath: number;
    if (this.shape === 'scream') {
      // Up quickly, holds with a shake, falls at the end.
      f = this.f0 * (0.8 + 0.35 * clamp01(u * 5) - 0.3 * clamp01((u - 0.7) / 0.3));
      level = clamp01(t / 0.05) * clamp01((this.life - t) / 0.15);
      breath = 0.25;
    } else if (this.shape === 'pain') {
      f = this.f0 * (1.15 - 0.4 * u);
      level = clamp01(t / 0.015) * decay(t, this.life * 0.45);
      breath = 0.35;
    } else {
      f = this.f0 * (1 - 0.5 * u);
      level = clamp01(t / 0.03) * decay(t, this.life * 0.35);
      breath = 0.9;
    }
    this.jitter += (this.rnd.next() * 0.04 - this.jitter) * 0.01;
    f *= 1 + 0.03 * fsin(this.vib * t) + this.jitter;
    this.phase += f * this.dt;
    if (this.phase > 1) this.phase -= 1;
    const buzz = 1 - 2 * this.phase;
    const src = buzz * (1 - breath) + this.rnd.next() * breath;
    let v = 0;
    const gains = [1, 0.7, 0.35];
    for (let i = 0; i < 3; i++) {
      this.fm[i].run(src, this.vowel[i], 0.12, this.sr);
      v += this.fm[i].band * gains[i];
    }
    return v * level * 0.9;
  }
}

// ---------------------------------------------------------------- glass

/** A burst of noise, then many little pings of glass, more for a bigger `size`. */
class Glass extends Recipe {
  /** When each ping starts and stops (s), and the ping. */
  private readonly start: number[] = [];
  private readonly end: number[] = [];
  private readonly rings: Ring[] = [];
  private readonly hp = new Svf();
  constructor(sr: number, seed: number, rate: number, size: number, private readonly burst: boolean) {
    super(sr, seed, rate, size);
    const n = burst ? Math.min(16, Math.round(8 + 5 * size)) : Math.round(this.rnd.range(3, 6));
    const spread = burst ? 0.45 : 0.35;
    for (let i = 0; i < n; i++) {
      // Most early, a few late (pieces still landing).
      const start = spread * Math.pow(this.rnd.unit(), 2);
      const tau = this.rnd.range(0.015, 0.07);
      this.start.push(start);
      this.end.push(start + tau * 5);
      this.rings.push(new Ring(this.rnd.range(2200, 7200), tau, this.rnd.range(0.15, 0.5), this.dt));
    }
    this.life = spread + 0.4;
  }
  protected sample(): number {
    const t = this.t;
    let v = 0;
    for (let i = 0; i < this.rings.length; i++) if (t >= this.start[i] && t < this.end[i]) v += this.rings[i].next();
    if (this.burst && t < 0.25) {
      this.hp.run(this.rnd.next(), 4000, 0.5, this.sr);
      v += this.hp.high * decay(t, 0.035) * 1.6;
    }
    return v;
  }
}

// ---------------------------------------------------------------- fire, blasts and collapse

class Explosion extends Recipe {
  private readonly lp = new Svf();
  private readonly hp = new Svf();
  private phase = 0;
  private pop = 0;
  private readonly scale: number;
  constructor(sr: number, seed: number, rate: number, size: number) {
    super(sr, seed, rate, size);
    this.scale = Math.pow(Math.max(0.2, size), 0.35);
    this.life = 3.5 * this.scale;
  }
  protected sample(): number {
    const t = this.t;
    const k = this.scale;
    const n = this.rnd.next();
    this.lp.run(n, 70 + 500 * decay(t, 0.25 * k), 0.9, this.sr);
    this.hp.run(n, 2500, 0.8, this.sr);
    this.phase += (26 + 70 * decay(t, 0.08 * k)) * this.dt;
    const boom = fsin(this.phase) * decay(t, 0.5 * k) * 1.6;
    const rumble = this.lp.low * ad(t, 0.01, 0.7 * k) * 3.2;
    const crack = this.hp.high * decay(t, 0.025) * 1.5;
    // Crackle: things still falling and burning.
    if (this.rnd.unit() < 0.0012 * decay(t, 1.2 * k)) this.pop = 1;
    this.pop *= 0.992;
    return boom + rumble + crack + this.pop * n * 0.5;
  }
}

class Ignite extends Recipe {
  private readonly bp = new Svf();
  life = 1.1;
  protected sample(): number {
    const t = this.t;
    this.bp.run(this.rnd.next(), 180 + 700 * clamp01(t / 0.3), 0.8, this.sr);
    return this.bp.band * ad(t, 0.12, 0.3) * 2;
  }
}

/** Many small knocks and some grit: falling rubble. Long and low for a collapse. */
class Rubble extends Recipe {
  private readonly lp = new Svf();
  private readonly hit = new Svf();
  private knock = 0;
  private knockF = 200;
  constructor(sr: number, seed: number, rate: number, size: number, private readonly collapse: boolean) {
    super(sr, seed, rate, size);
    this.life = collapse ? 3 + Math.min(3, size) : 0.9;
  }
  protected sample(): number {
    const t = this.t;
    const n = this.rnd.next();
    const fade = this.collapse ? ad(t, 0.3, this.life * 0.35) : decay(t, 0.25);
    if (this.rnd.unit() < (this.collapse ? 0.0025 : 0.0015) * fade) {
      this.knock = this.rnd.range(0.4, 1);
      this.knockF = this.rnd.range(120, 520);
    }
    this.knock *= 0.996;
    this.hit.run(n * this.knock, this.knockF, 0.3, this.sr);
    this.lp.run(n, this.collapse ? 160 : 400, 1, this.sr);
    const rumble = this.lp.low * fade * (this.collapse ? 3.5 : 0.8) * (0.7 + 0.3 * fsin(0.7 * t));
    return rumble + this.hit.band * 2.5;
  }
}

/** Crack, splinters, the rush of leaves, then the trunk hitting the ground. */
class TreeBreak extends Recipe {
  private readonly hp = new Svf();
  private readonly bp = new Svf();
  private readonly lp = new Svf();
  private readonly snaps: number[] = [];
  private readonly land: number;
  private phase = 0;
  life = 2.4;
  constructor(sr: number, seed: number, rate: number, size: number) {
    super(sr, seed, rate, size);
    for (let i = 0; i < 7; i++) this.snaps.push(this.rnd.range(0, 0.35));
    this.land = this.rnd.range(1.3, 1.7);
  }
  protected sample(): number {
    const t = this.t;
    const n = this.rnd.next();
    this.hp.run(n, 1800, 0.5, this.sr);
    let v = this.hp.high * decay(t, 0.02) * 1.5;
    for (const s of this.snaps) if (t >= s && t < s + 0.03) v += this.hp.high * decay(t - s, 0.006) * 1.2;
    // Creak of the trunk going over.
    this.bp.run(n, 2500, 0.4, this.sr);
    const rush = clamp01((t - 0.3) / (this.land - 0.3)) * (t < this.land ? 1 : decay(t - this.land, 0.15));
    v += this.bp.band * rush * 0.8;
    if (t >= this.land) {
      const s = t - this.land;
      this.lp.run(n, 160, 1, this.sr);
      this.phase += (45 + 30 * decay(s, 0.02)) * this.dt;
      v += (this.lp.low * 3 + fsin(this.phase)) * decay(s, 0.18);
    }
    return v;
  }
}

// ---------------------------------------------------------------- cars

/** Two-tone horn: one long press or two short ones. */
class Horn extends Recipe {
  private readonly f: [number, number];
  private readonly lp = new Svf();
  private readonly presses: [number, number][];
  private p1 = 0;
  private p2 = 0;
  constructor(sr: number, seed: number, rate: number, size: number) {
    super(sr, seed, rate, size);
    const base = this.rnd.range(330, 480);
    this.f = [base, base * this.rnd.range(1.2, 1.27)];
    const long = this.rnd.range(0.3, 0.8);
    this.presses = this.rnd.unit() < 0.4 ? [[0, 0.12], [0.2, 0.33]] : [[0, long]];
    this.life = this.presses[this.presses.length - 1][1] + 0.05;
  }
  protected sample(): number {
    const t = this.t;
    let on = 0;
    for (const [a, b] of this.presses) if (t >= a && t < b) on = clamp01((t - a) / 0.01) * clamp01((b - t) / 0.02);
    this.p1 = (this.p1 + this.f[0] * this.dt) % 1;
    this.p2 = (this.p2 + this.f[1] * this.dt) % 1;
    const sq = (p: number) => (p < 0.5 ? 1 : -1);
    this.lp.run(sq(this.p1) + sq(this.p2), 2200, 0.8, this.sr);
    return this.lp.low * on * 0.45;
  }
}

/** A car alarm: a few seconds each of warble, whoop and beeps. */
class Alarm extends Recipe {
  private phase = 0;
  private readonly lp = new Svf();
  life = 9;
  protected sample(): number {
    const t = this.t;
    const part = Math.floor(t / 3) % 3;
    const s = t % 3;
    let f: number;
    let on = 1;
    if (part === 0) f = 1000 + 450 * fsin(4 * s);
    else if (part === 1) f = 600 + 900 * ((s * 1.5) % 1);
    else {
      f = 1500;
      on = (s * 4) % 1 < 0.5 ? 1 : 0;
    }
    this.phase = (this.phase + f * this.dt) % 1;
    this.lp.run(this.phase < 0.5 ? 1 : -1, 3000, 0.9, this.sr);
    return this.lp.low * on * 0.35 * clamp01((this.life - t) / 0.2);
  }
}

// ---------------------------------------------------------------- the nuke

/** The bomb: a crack, then a long, deep roar that swells and rolls away. */
class Nuke extends Recipe {
  private readonly lp = new Svf();
  private readonly lp2 = new Svf();
  private readonly bp = new Svf();
  private phase = 0;
  private gust = 0;
  constructor(sr: number, seed: number, rate: number, size: number) {
    super(sr, seed, rate, size);
    this.life = 12 + 4 * Math.min(2, Math.pow(size, 0.3));
  }
  protected sample(): number {
    const t = this.t;
    const n = this.rnd.next();
    this.lp.run(n, 40 + 300 * decay(t, 1.5), 0.7, this.sr);
    this.lp2.run(this.lp.low, 90, 1, this.sr);
    this.phase += (18 + 40 * decay(t, 0.3)) * this.dt;
    this.gust += (this.rnd.next() - this.gust) * 0.00005;
    this.bp.run(n, 380 + 250 * this.gust, 0.6, this.sr);
    const crack = n * decay(t, 0.04) * 1.2;
    const sub = fsin(this.phase) * ad(t, 0.05, 3) * 1.6;
    const roar = (this.lp.low * 3 + this.lp2.low * 4) * ad(t, 0.08, 4.5) * (0.8 + 0.2 * fsin(0.3 * t));
    const wind = this.bp.band * ad(t, 1.2, 3.5) * 1.4;
    return (crack + sub + roar + wind) * clamp01((this.life - t) / 2);
  }
}

// ---------------------------------------------------------------- beds (they run until stopped)

abstract class Bed extends Recipe {
  life = Infinity;
}

/**
 * A few people talking together, one at a time: a phrase of a few syllables, a pause, sometimes
 * the next one answers, now and then a long silence. Too soft and muffled for words: a voice is a
 * soft buzz (vocal cords) through two formants that glide from vowel to vowel. `a`: how many are in
 * the group (a quarter each, at most four voices).
 */
class Talk extends Bed {
  private readonly voices: { f0: number; formants: number }[] = [];
  private speaker = 0;
  /** In a phrase: syllables left, and when the current one started and ends. */
  private syllables = 0;
  private sylStart = 0;
  private sylEnd = 0;
  /** Silent until then. */
  private quietUntil: number;
  private phraseLength = 1;
  private phase = 0;
  private buzz = 0;
  private f1 = 500;
  private f2 = 1500;
  private to1 = 500;
  private to2 = 1500;
  private readonly fa = new Svf();
  private readonly fb = new Svf();
  private readonly lp = new Svf();
  constructor(sr: number, seed: number, rate: number, size: number) {
    super(sr, seed, rate, size);
    for (let i = 0; i < 4; i++) {
      const low = this.rnd.unit() < 0.5;
      this.voices.push({ f0: low ? this.rnd.range(95, 135) : this.rnd.range(175, 235), formants: low ? 1 : 1.15 });
    }
    this.speaker = Math.floor(this.rnd.unit() * 4) % 4;
    // Groups do not all start at once.
    this.quietUntil = this.rnd.range(0.5, 3);
  }
  private nextSyllable(): void {
    const t = this.t;
    if (this.syllables <= 0) {
      // The phrase is over: a short pause and maybe an answer, or a long silence.
      const people = Math.max(1, Math.min(4, Math.round(this.a * 4)));
      if (people > 1 && this.rnd.unit() < 0.6) this.speaker = (this.speaker + 1 + Math.floor(this.rnd.unit() * (people - 1))) % people;
      this.quietUntil = t + (this.rnd.unit() < 0.3 ? this.rnd.range(2.5, 7) : this.rnd.range(0.35, 1.3));
      this.syllables = Math.round(this.rnd.range(2, 9));
      this.phraseLength = this.syllables;
      return;
    }
    const length = this.rnd.range(0.11, 0.24);
    this.sylStart = Math.max(t, this.quietUntil);
    this.sylEnd = this.sylStart + length;
    this.syllables--;
    const k = this.voices[this.speaker].formants;
    this.to1 = this.rnd.range(320, 780) * k;
    this.to2 = this.rnd.range(950, 2100) * k;
  }
  protected sample(): number {
    const t = this.t;
    if (t >= this.sylEnd + 0.03) this.nextSyllable();
    // Each syllable swells and fades (no clicks); silence between them and between phrases.
    let level = 0;
    if (t >= this.sylStart && t < this.sylEnd) {
      const u = (t - this.sylStart) / (this.sylEnd - this.sylStart);
      level = fsin(u * 0.5);
      level *= level;
    }
    // Glide to the syllable's vowel.
    this.f1 += (this.to1 - this.f1) * 0.002;
    this.f2 += (this.to2 - this.f2) * 0.002;
    let src = 0;
    if (level > 0) {
      // Speech falls in pitch over a phrase, with a little lift at its start.
      const along = clamp01((this.phraseLength - this.syllables) / this.phraseLength);
      const f0 = this.voices[this.speaker].f0 * (1.08 - 0.2 * along + 0.03 * fsin(4.5 * t));
      this.phase += f0 * this.dt;
      if (this.phase > 1) this.phase -= 1;
      // A soft buzz: the saw rounded off, with some breath.
      this.buzz += ((1 - 2 * this.phase) - this.buzz) * 0.12;
      src = (this.buzz * 0.85 + this.rnd.next() * 0.15) * level;
    }
    this.fa.run(src, this.f1, 0.3, this.sr);
    this.fb.run(src, this.f2, 0.3, this.sr);
    this.lp.run(this.fa.band + this.fb.band * 0.45, 1300, 1, this.sr);
    return this.lp.low * 0.6;
  }
}

/** Footsteps of many people: short taps at random, `a` times 14 a second. */
class Steps extends Bed {
  private readonly lp = new Svf();
  private tap = 0;
  private f = 800;
  protected sample(): number {
    if (this.rnd.unit() < this.a * 14 * this.dt) {
      this.tap = this.rnd.range(0.3, 1);
      this.f = this.rnd.range(500, 1300);
    }
    this.tap *= 0.9965;
    this.lp.run(this.rnd.next() * this.tap, this.f, 0.9, this.sr);
    return this.lp.low * 1.5;
  }
}

/** An engine: a low buzz rising with speed, tyre noise on top. `a`: speed, 0…1. */
class Engine extends Bed {
  private p = 0;
  private readonly lp = new Svf();
  private readonly tyre = new Svf();
  private readonly wobble: number;
  constructor(sr: number, seed: number, rate: number, size: number) {
    super(sr, seed, rate, size);
    this.wobble = this.rnd.range(0.85, 1.15);
  }
  protected sample(): number {
    const a = this.a;
    const f = (26 + 75 * a) * this.wobble;
    this.p = (this.p + f * this.dt) % 1;
    const buzz = (1 - 2 * this.p) + 0.5 * (1 - 2 * ((this.p * 2) % 1));
    this.lp.run(buzz, 140 + 500 * a, 0.7, this.sr);
    const n = this.rnd.next();
    this.tyre.run(n, 700, 1, this.sr);
    return this.lp.low * (0.5 + 0.3 * a) + this.tyre.band * a * 0.5;
  }
}

class Siren extends Bed {
  private phase = 0;

  protected sample(): number {
    const rate = this.a;
    const pitch = 650 + 200 * Math.sin(this.t * rate * Math.PI * 2);
    this.phase = (this.phase + pitch * rate * this.dt) % 1;
    return Math.sin(this.phase * Math.PI * 2) * 0.65 + Math.sin(this.phase * Math.PI * 4) * 0.18;
  }
}

/** Fire: a low roar and crackles. `a`: how much is burning. */
class Fire extends Bed {
  private readonly lp = new Svf();
  private readonly hp = new Svf();
  private pop = 0;
  private swell = 0;
  protected sample(): number {
    const n = this.rnd.next();
    this.swell += (this.rnd.next() - this.swell) * 0.0002;
    this.lp.run(n, 220, 1, this.sr);
    if (this.rnd.unit() < (20 * this.a) / this.sr) this.pop = this.rnd.range(0.3, 1);
    this.pop *= 0.985;
    this.hp.run(n * this.pop, 2500, 0.6, this.sr);
    return this.lp.low * (1.5 + this.swell * 3) * this.a + this.hp.high * 1.2;
  }
}

/** Wind and the hum of a town far away: always there, louder high up. `a`: how strong. */
class Wind extends Bed {
  private readonly lp = new Svf();
  private readonly bp = new Svf();
  private gust = 0;
  protected sample(): number {
    const n = this.rnd.next();
    this.gust += (this.rnd.next() - this.gust) * 0.00003;
    this.lp.run(n, 260, 1, this.sr);
    this.bp.run(n, 500 + 300 * this.gust, 0.4, this.sr);
    return (this.lp.low * 1.2 + this.bp.band * 0.6 * (0.6 + this.gust * 2)) * (0.3 + this.a);
  }
}

/** A rocket's motor in flight: a hiss and a roar. */
class Rocket extends Bed {
  private readonly bp = new Svf();
  private readonly lp = new Svf();
  protected sample(): number {
    const n = this.rnd.next();
    this.bp.run(n, 1600, 0.5, this.sr);
    this.lp.run(n, 300, 1, this.sr);
    return this.bp.band * 0.8 + this.lp.low * 1.2;
  }
}

export const BEDS = ['talk', 'steps', 'engine', 'fire', 'wind', 'rocket', 'siren'] as const;
export type BedKind = (typeof BEDS)[number];

/** A recipe for a one-shot sound. `size` is the cue's size (for `reload`: its length in seconds). */
export function makeSound(sound: Sound, sr: number, seed: number, rate: number, size: number): Recipe {
  const r = new Noise(seed ^ 0x5bd1e995);
  switch (sound) {
    case 'pistol':
      return new Gunshot(sr, seed, rate, size, false);
    case 'rifle':
      return new Gunshot(sr, seed, rate, size, true);
    case 'dryFire':
      return new Clicks(sr, seed, rate, size, [0], [3200], 1);
    case 'switch':
      return new Clicks(sr, seed, rate, size, [0, 0.09], [1800, 2600], 1);
    case 'reload':
      // Magazine out, in, and the slide or bolt.
      return new Clicks(sr, seed, rate, size, [0.1, 0.55, 0.9], [1500, 2100, 2800], Math.max(0.3, size));
    case 'launch':
      return new Launch(sr, seed, rate, size);
    case 'hitHard':
      return new HitHard(sr, seed, rate, size);
    case 'hitMetal':
      return new Metal(sr, seed, rate, size, false);
    case 'hitWood':
      return new Knock(sr, seed, rate, size);
    case 'hitFlesh':
      return new Thud(sr, seed, rate, size, 1, 300, 0.03, false);
    case 'step':
      return new Step(sr, seed, rate, size);
    case 'land':
      return new Thud(sr, seed, rate, size, 0, 220, 0.04, false);
    case 'bodyFall':
      return new Thud(sr, seed, rate, size, 0, 160, 0.07, true);
    case 'splat':
      return new Thud(sr, seed, rate, size, 1.6, 250, 0.03, false);
    case 'limb':
      return new Thud(sr, seed, rate, size, 0.8, 200, 0.05, true);
    case 'scream':
      return new Vocal(sr, seed, rate, size, r.range(330, 560), 'scream', 1, r.range(0.7, 1.5));
    case 'screamChild':
      return new Vocal(sr, seed, rate, size, r.range(620, 900), 'scream', 1.25, r.range(0.6, 1.2));
    case 'pain':
      return new Vocal(sr, seed, rate, size, r.range(140, 260), 'pain', 1, r.range(0.2, 0.4));
    case 'death':
      return new Vocal(sr, seed, rate, size, r.range(120, 220), 'gasp', 1, r.range(0.4, 0.7));
    case 'glass':
      return new Glass(sr, seed, rate, size, true);
    case 'tinkle':
      return new Glass(sr, seed, rate, size, false);
    case 'explosion':
      return new Explosion(sr, seed, rate, size);
    case 'ignite':
      return new Ignite(sr, seed, rate, size);
    case 'rubble':
      return new Rubble(sr, seed, rate, size, false);
    case 'collapse':
      return new Rubble(sr, seed, rate, size, true);
    case 'treeBreak':
      return new TreeBreak(sr, seed, rate, size);
    case 'horn':
      return new Horn(sr, seed, rate, size);
    case 'crash':
      return new Metal(sr, seed, rate, size, true);
    case 'carAlarm':
      return new Alarm(sr, seed, rate, size);
    case 'nuke':
      return new Nuke(sr, seed, rate, size);
  }
}

export function makeBed(kind: BedKind, sr: number, seed: number): Recipe {
  switch (kind) {
    case 'talk':
      return new Talk(sr, seed, 1, 1);
    case 'steps':
      return new Steps(sr, seed, 1, 1);
    case 'engine':
      return new Engine(sr, seed, 1, 1);
    case 'siren':
      return new Siren(sr, seed, 1, 1);
    case 'fire':
      return new Fire(sr, seed, 1, 1);
    case 'wind':
      return new Wind(sr, seed, 1, 1);
    case 'rocket':
      return new Rocket(sr, seed, 1, 1);
  }
}

// ---------------------------------------------------------------- the mixer

/** Where a voice sits: what the page works out from the listener (`space.ts`). */
export interface Placement {
  /** Gain to the left and right ear. */
  left: number;
  right: number;
  /** Lowpass cutoff (Hz): far away and behind sound duller. */
  cutoff: number;
  /** Share sent to the echo of the street (0…1). */
  echo: number;
}

/** A one-shot to start: `delay` seconds before it is heard (sound is slower than light). */
export interface PlayMessage extends Placement {
  sound: Sound;
  size: number;
  rate: number;
  delay: number;
  seed: number;
}

/** A bed to keep going (or start): `id` is stable while it lasts. */
export interface BedMessage extends Placement {
  id: string;
  kind: BedKind;
  a: number;
}

/** What the page sends the audio thread each frame. */
export interface MixMessage {
  play?: PlayMessage[];
  /** Every bed that should sound now; any other fades out. */
  beds?: BedMessage[];
  master?: number;
  maxVoices?: number;
}

/** Two cascaded one-pole lowpasses (12 dB per octave). */
class Muffle {
  private y1 = 0;
  private y2 = 0;
  k = 1;
  set(cutoff: number, sr: number): void {
    this.k = 1 - Math.exp((-TAU * cutoff) / sr);
  }
  run(x: number): number {
    this.y1 += (x - this.y1) * this.k;
    this.y2 += (this.y1 - this.y2) * this.k;
    return this.y2;
  }
}

class Playing {
  readonly muffle = new Muffle();
  left = 0;
  right = 0;
  echo = 0;
  /** Beds glide to these. */
  toLeft = 0;
  toRight = 0;
  toEcho = 0;
  toCutoff = 0;
  cutoff = 0;
  /** Samples still to wait. */
  wait = 0;
  /** A bed no longer asked for: fades out, then goes. */
  leaving = false;
  constructor(readonly recipe: Recipe, p: Placement, sr: number, readonly bed: string | null) {
    this.left = this.toLeft = bed ? 0 : p.left;
    this.right = this.toRight = bed ? 0 : p.right;
    this.echo = this.toEcho = p.echo;
    this.cutoff = this.toCutoff = p.cutoff;
    this.muffle.set(p.cutoff, sr);
  }
  get loudness(): number {
    return Math.max(this.left, this.right, this.toLeft, this.toRight);
  }
}

/** Comb filter with damping (Freeverb). */
class Comb {
  private readonly buf: Float32Array;
  private i = 0;
  private store = 0;
  constructor(n: number) {
    this.buf = new Float32Array(n);
  }
  run(x: number, feedback: number, damp: number): number {
    const y = this.buf[this.i];
    this.store = y * (1 - damp) + this.store * damp;
    this.buf[this.i] = x + this.store * feedback;
    if (++this.i >= this.buf.length) this.i = 0;
    return y;
  }
}

class Allpass {
  private readonly buf: Float32Array;
  private i = 0;
  constructor(n: number) {
    this.buf = new Float32Array(n);
  }
  run(x: number): number {
    const b = this.buf[this.i];
    this.buf[this.i] = x + b * 0.5;
    if (++this.i >= this.buf.length) this.i = 0;
    return b - x;
  }
}

/** The street's echo: a small Freeverb, one per ear, the right a little longer. */
class Echo {
  private readonly combs: Comb[][];
  private readonly passes: Allpass[][];
  constructor(sr: number) {
    const k = sr / 44100;
    const combs = [1116, 1188, 1277, 1356];
    const passes = [556, 441];
    this.combs = [0, 23].map((d) => combs.map((n) => new Comb(Math.round((n + d) * k * 1.4))));
    this.passes = [0, 23].map((d) => passes.map((n) => new Allpass(Math.round((n + d) * k))));
  }
  run(x: number, side: 0 | 1): number {
    let y = 0;
    for (const c of this.combs[side]) y += c.run(x, 0.82, 0.35);
    for (const p of this.passes[side]) y = p.run(y);
    return y * 0.25;
  }
}

/** A soft limit, so a nuke on top of everything does not clip harshly. */
const limit = (x: number): number => {
  const a = Math.abs(x);
  return a < 0.7 ? x : Math.sign(x) * (0.7 + 0.3 * Math.tanh((a - 0.7) / 0.3));
};

/**
 * Plays everything at once: one-shots and beds, each placed in stereo and muffled, with the street's
 * echo on top. Lives on the audio thread; `render` fills one block.
 */
export class Mixer {
  private readonly playing: Playing[] = [];
  private readonly beds = new Map<string, Playing>();
  private readonly echo: Echo;
  private echoIn = new Float32Array(128);
  master = 0.8;
  private masterNow = 0;
  maxVoices = 48;

  constructor(private readonly sr: number) {
    this.echo = new Echo(sr);
  }

  get voices(): number {
    return this.playing.length;
  }

  take(m: MixMessage): void {
    if (m.master !== undefined) this.master = m.master;
    if (m.maxVoices !== undefined) this.maxVoices = m.maxVoices;
    for (const p of m.play ?? []) this.start(p);
    if (m.beds) {
      const asked = new Set<string>();
      for (const b of m.beds) {
        asked.add(b.id);
        let v = this.beds.get(b.id);
        if (!v) {
          v = new Playing(makeBed(b.kind, this.sr, hashId(b.id)), b, this.sr, b.id);
          this.beds.set(b.id, v);
          this.playing.push(v);
        }
        v.leaving = false;
        v.toLeft = b.left;
        v.toRight = b.right;
        v.toEcho = b.echo;
        v.toCutoff = b.cutoff;
        v.recipe.aTarget = b.a;
        if (v.recipe.t === 0) v.recipe.a = b.a;
      }
      for (const [id, v] of this.beds)
        if (!asked.has(id)) {
          v.leaving = true;
          v.toLeft = v.toRight = 0;
        }
    }
  }

  private start(p: PlayMessage): void {
    const v = new Playing(makeSound(p.sound, this.sr, p.seed, p.rate, p.size), p, this.sr, null);
    v.wait = Math.round(p.delay * this.sr);
    if (this.playing.length >= this.maxVoices) {
      // Steal the quietest one-shot, unless the new one is quieter still.
      let quietest = -1;
      for (let i = 0; i < this.playing.length; i++) {
        const q = this.playing[i];
        if (q.bed) continue;
        if (quietest < 0 || q.loudness < this.playing[quietest].loudness) quietest = i;
      }
      if (quietest < 0 || this.playing[quietest].loudness > v.loudness) return;
      this.playing.splice(quietest, 1);
    }
    this.playing.push(v);
  }

  /** Fill one block of both ears. */
  render(left: Float32Array, right: Float32Array): void {
    const n = left.length;
    if (this.echoIn.length < n) this.echoIn = new Float32Array(n);
    const echoIn = this.echoIn;
    echoIn.fill(0, 0, n);
    left.fill(0);
    right.fill(0);
    for (let k = this.playing.length - 1; k >= 0; k--) {
      const v = this.playing[k];
      const r = v.recipe;
      if (v.bed) {
        // Glide to where the bed should be over this block.
        const gl = (v.toLeft - v.left) / n;
        const gr = (v.toRight - v.right) / n;
        v.echo += (v.toEcho - v.echo) * 0.2;
        v.cutoff += (v.toCutoff - v.cutoff) * 0.2;
        v.muffle.set(v.cutoff, this.sr);
        for (let i = 0; i < n; i++) {
          const x = v.muffle.run(r.tick());
          v.left += gl;
          v.right += gr;
          left[i] += x * v.left;
          right[i] += x * v.right;
          echoIn[i] += x * (v.left + v.right) * 0.5 * v.echo;
        }
        if (v.leaving && v.loudness < 1e-4) {
          this.playing.splice(k, 1);
          this.beds.delete(v.bed);
        }
        continue;
      }
      let i = 0;
      if (v.wait > 0) {
        i = Math.min(n, v.wait);
        v.wait -= i;
      }
      const send = (v.left + v.right) * 0.5 * v.echo;
      for (; i < n && r.alive; i++) {
        const x = v.muffle.run(r.tick());
        left[i] += x * v.left;
        right[i] += x * v.right;
        echoIn[i] += x * send;
      }
      if (!r.alive) this.playing.splice(k, 1);
    }
    const step = (this.master - this.masterNow) / n;
    for (let i = 0; i < n; i++) {
      this.masterNow += step;
      const e = echoIn[i];
      left[i] = limit((left[i] + this.echo.run(e, 0)) * this.masterNow);
      right[i] = limit((right[i] + this.echo.run(e, 1)) * this.masterNow);
    }
  }
}

function hashId(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193);
  return h | 0;
}
