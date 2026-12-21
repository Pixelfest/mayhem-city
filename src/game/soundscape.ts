import type { IncidentRegistry } from '../incidents/registry';
/**
 * What you hear: each frame the sound cues of the steps that ran (`world.sound`) are placed around
 * the camera and sent to the synthesiser, with the beds that are always going (people talking in
 * groups, footsteps, engines, fire, wind, a rocket). From the camera: in the top view you are high
 * above it all, so the town is quiet and far off, and mostly wind.
 *
 * Page side: it reads the modules' state but changes nothing, and the variation it adds (which
 * fleeing person screams when) comes from its own random numbers, not the simulation's.
 */
import * as THREE from 'three';
import type { DetailSettings } from '../core/detail';
import type { World } from '../core/world';
import { SoundEngine } from '../audio/engine';
import type { SoundSettings } from '../audio/settings';
import { groupsOf, place, type Listener } from '../audio/space';
import { Noise, type BedMessage, type PlayMessage } from '../audio/synth';
import type { CarsModule } from '../cars/carsModule';
import type { FoliageModule } from '../foliage/foliageModule';
import { canBeWounded } from '../people/damage';
import type { PeopleModule, Person } from '../people/people';
import type { LauncherModule } from '../weapon/launcher';

/** What it listens to. */
export interface Heard {
  world: World;
  people: PeopleModule;
  cars: CarsModule;
  foliage: FoliageModule;
  launcher: LauncherModule;
}

/** The crowd and the fires are looked at this often (real seconds), not every frame. */
const LOOK_EVERY = 0.1;
/** Most people looked at for groups that talk: the nearest. */
const MOST_NEAR = 150;

export class Soundscape {
  readonly engine = new SoundEngine();
  muted: boolean;
  private readonly rnd = new Noise(0x51f15e);
  private readonly listener: Listener = { x: 0, y: 0, z: 0, rx: 1, ry: 0, rz: 0, fx: 0, fy: 0, fz: -1 };
  private sinceLook = Infinity;
  private crowdBeds: BedMessage[] = [];
  private fireBeds: BedMessage[] = [];
  /** Fleeing people within reach, for the screams. */
  private fleeing: { x: number; y: number; z: number; child: boolean }[] = [];
  /** The index's answer for the people round the listener (reused every frame). */
  private readonly heard: number[] = [];
  private maxVoices = 40;
  private readonly m = new THREE.Matrix4();
  private hidden = false;

  constructor(
    private readonly s: SoundSettings,
    muted = false,
  ) {
    this.muted = muted;
  }

  unlock(): void {
    if (!this.muted) this.engine.unlock();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (!muted) this.engine.unlock();
    this.engine.setSuspended(muted || this.hidden);
  }

  /** A hidden tab draws no frames: the beds would hang on as they were, so it all stops. */
  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    this.engine.setSuspended(this.muted || hidden);
  }

  applyDetail(detail: DetailSettings): void {
    this.maxVoices = detail.maxVoices;
  }

  /** One drawn frame: `realDt` real seconds since the last. */
  frame(realDt: number, camera: THREE.Camera, h: Heard): void {
    const cues = h.world.sound.drain();
    if (this.muted || !this.engine.running) return;
    this.listen(camera);
    const s = this.s;
    const clock = h.world.clock;
    const r = s.slowMotion;
    const rate = Math.min(r.rate[1], Math.max(r.rate[0], Math.pow(Math.max(clock.timeScale, 1e-3), r.power)));

    const play: PlayMessage[] = [];
    for (const c of cues) {
      const length = s.sizeIsLength.includes(c.sound);
      const loud = s.loudness[c.sound] * (length ? 1 : Math.pow(Math.max(c.size, 0.05), s.sizeLoudness));
      const p = place(this.listener, c.x, c.y, c.z, loud, s, s.carries[c.sound] ?? s.reference);
      if (Math.max(p.left, p.right) < s.quietest) continue;
      play.push({ sound: c.sound, size: c.size, rate, delay: p.delay / rate, seed: this.seed(), left: p.left, right: p.right, cutoff: p.cutoff, echo: p.echo });
    }

    this.keepLoudest(play);
    let beds: BedMessage[] = [];
    if (!clock.paused) {
      this.sinceLook += realDt;
      if (this.sinceLook >= LOOK_EVERY) {
        this.lookAround(h);
        this.sinceLook = 0;
      }
      beds = [...this.crowdBeds, ...this.fireBeds, ...this.engines(h.cars), ...this.sirens(h.cars, rate), ...this.rockets(h.launcher)];
      for (const f of this.fleeing) this.maybeScream(f, realDt * clock.timeScale, rate, play);
    }
    const height = Math.max(0, this.listener.y);
    const w = s.wind;
    const high = Math.min(1, height / w.top);
    beds.push(this.everywhere('wind', 'wind', w.loudness + (w.high - w.loudness) * high, high));
    this.engine.send({ play, beds, master: s.master, maxVoices: this.maxVoices });
  }

  /** Only the loudest few of each sound this frame: more of the same adds nothing you hear. */
  private keepLoudest(play: PlayMessage[]): void {
    if (play.length <= this.s.perFrame) return;
    play.sort((a, b) => b.left + b.right - (a.left + a.right));
    const count = new Map<string, number>();
    let k = 0;
    for (const p of play) {
      const n = count.get(p.sound) ?? 0;
      count.set(p.sound, n + 1);
      if (n < this.s.perFrame) play[k++] = p;
    }
    play.length = k;
  }

  private seed(): number {
    return (this.rnd.next() * 2147483647) | 0;
  }

  private listen(camera: THREE.Camera): void {
    camera.updateMatrixWorld();
    const e = this.m.copy(camera.matrixWorld).elements;
    const l = this.listener;
    l.x = e[12];
    l.y = e[13];
    l.z = e[14];
    // Right is the camera's x axis, ahead its -z; kept level, so looking down still has a left and right.
    const rl = Math.hypot(e[0], e[2]) || 1;
    l.rx = e[0] / rl;
    l.ry = 0;
    l.rz = e[2] / rl;
    l.fx = -e[8];
    l.fy = -e[9];
    l.fz = -e[10];
  }

  /** Not placed: the same in both ears. */
  private everywhere(id: string, kind: BedMessage['kind'], loudness: number, a: number): BedMessage {
    return { id, kind, a, left: loudness, right: loudness, cutoff: this.s.brightest, echo: 0 };
  }

  /**
   * The people around you. Footsteps: each walker too quiet to pick out, summed by energy per ear.
   * Talk: people within `talk.together` m of each other are a group; a group of two or more talks
   * (one at a time, in the recipe), someone alone is quiet. Only the nearest few groups are heard.
   */
  private lookAround(h: Heard): void {
    const s = this.s;
    const l = this.listener;
    const st = s.steps;
    const tk = s.talk;
    let stepL = 0;
    let stepR = 0;
    let walkers = 0;
    let far = 0;
    let weight = 0;
    this.fleeing.length = 0;
    const near: { id: string; x: number; y: number; z: number; d: number }[] = [];
    const casualties = h.people.casualties.all;
    const panic = s.panic.radius;
    const reach = Math.max(st.radius, tk.radius);
    // Further than this nobody counts for anything here: skip them before looking anything up.
    const farthest = Math.max(reach, panic);
    // Only the people the index has within `farthest` of the listener (in list order, as before).
    const ids = h.world.spatial.get('people').queryRadius(l.x, l.z, farthest, this.heard);
    const within = (person: Person) => {
      const p = person.mesh.position;
      const dx = p.x - l.x;
      const dz = p.z - l.z;
      return dx * dx + dz * dz <= farthest * farthest;
    };
    if (h.world.spatialAudit.on) h.world.checkSpatial(ids, h.people.people.length, (id) => !h.people.people[id].away && !h.people.people[id].gone && within(h.people.people[id]));
    for (const id of ids) {
      const person = h.people.people[id];
      if (person.away || person.gone) continue;
      const p = person.mesh.position;
      const dx = p.x - l.x;
      const dz = p.z - l.z;
      const flat = dx * dx + dz * dz;
      if (flat > farthest * farthest) continue;
      const hurt = casualties.get(person);
      if (hurt) {
        if (hurt.action === 'flee' && flat < panic * panic) this.fleeing.push({ x: p.x, y: p.y + person.look.height * 0.9, z: p.z, child: !canBeWounded(person.kind) });
        if (hurt.action !== 'calm') continue;
      }
      if (flat > reach * reach) continue;
      if (flat < tk.radius * tk.radius) near.push({ id: person.id, x: p.x, y: p.y + person.look.height * 0.9, z: p.z, d: Math.sqrt(flat) });
      if (person.pose !== 'walking' || flat > st.radius * st.radius) continue;
      const placed = place(l, p.x, p.y, p.z, 1, s);
      stepL += placed.left * placed.left;
      stepR += placed.right * placed.right;
      walkers++;
      far += placed.distance * (placed.left + placed.right);
      weight += placed.left + placed.right;
    }
    const beds: BedMessage[] = [];
    if (walkers > 0) {
      const d = far / weight;
      const cutoff = Math.max(s.dullest, s.brightest * Math.exp(-d / s.airDistance));
      const echo = (s.echo.most * d) / (d + s.echo.half);
      beds.push({ id: 'steps', kind: 'steps', a: Math.min(1, walkers / st.people), left: Math.min(1, Math.sqrt(stepL)) * st.loudness, right: Math.min(1, Math.sqrt(stepR)) * st.loudness, cutoff, echo });
    }
    // In a dense crowd, only the closest count (the grouping looks at every pair).
    if (near.length > MOST_NEAR) {
      near.sort((a, b) => a.d - b.d);
      near.length = MOST_NEAR;
    }
    for (const g of groupsOf(near, tk.together, tk.groups)) {
      const p = place(l, g.x, g.y, g.z, tk.loudness, s);
      if (Math.max(p.left, p.right) < s.quietest) continue;
      beds.push({ id: `talk:${g.id}`, kind: 'talk', a: Math.min(4, g.size) / 4, left: p.left, right: p.right, cutoff: p.cutoff, echo: p.echo });
    }
    this.crowdBeds = beds;

    // Fire: the nearest active fires.
    const f = s.fire;
    const fires: { x: number; y: number; z: number; size: number; d: number }[] = [];
    for (const fire of h.foliage.fires()) fires.push({ x: fire.at.x, y: fire.at.y, z: fire.at.z, size: Math.max(0.2, 1 - fire.share), d: 0 });
    for (const car of h.cars.cars) if (car.damage.burning && !car.damage.wrecked) fires.push({ x: car.x, y: car.y + 1, z: car.z, size: 1, d: 0 });
    for (const { position, strength } of h.world.get<IncidentRegistry>('incidents').groundFires()) fires.push({ ...position, size: strength, d: 0 });
    for (const x of fires) x.d = Math.hypot(x.x - l.x, x.z - l.z);
    this.fireBeds = fires
      .filter((x) => x.d < f.radius)
      .sort((a, b) => a.d - b.d)
      .slice(0, f.things)
      .map((x, i) => {
        const p = place(l, x.x, x.y, x.z, f.loudness, s);
        return { id: `fire${i}`, kind: 'fire', a: Math.min(1, x.size), left: p.left, right: p.right, cutoff: p.cutoff, echo: p.echo };
      });
  }

  /** The nearest moving cars each get an engine that follows them. */
  private engines(cars: CarsModule): BedMessage[] {
    const s = this.s;
    const t = s.traffic;
    const l = this.listener;
    const near: { id: string; x: number; z: number; v: number; d: number }[] = [];
    for (const car of cars.cars) {
      const d = car.driver;
      if (!d || d.gone || car.damage.wrecked || car.nuked || car.damage.burning) continue;
      const dist = Math.hypot(car.x - l.x, car.z - l.z);
      if (dist < t.radius) near.push({ id: car.id, x: car.x, z: car.z, v: d.v, d: dist });
    }
    near.sort((a, b) => a.d - b.d);
    return near.slice(0, t.engines).map((c) => {
      const p = place(l, c.x, 0.6, c.z, t.loudness, s);
      return { id: `engine:${c.id}`, kind: 'engine', a: Math.min(1, Math.abs(c.v) / t.topSpeed), left: p.left, right: p.right, cutoff: p.cutoff, echo: p.echo };
    });
  }

  private sirens(cars: CarsModule, rate: number): BedMessage[] {
    const s = this.s;
    return cars.cars.filter((car) => car.emergency?.siren && !car.nuked && !car.damage.wrecked).map((car) => {
      const p = place(this.listener, car.x, car.y + cars.model(car.style).height, car.z, s.siren.loudness, s, s.siren.reference);
      return { id: `siren:${car.id}`, kind: 'siren', a: rate, left: p.left, right: p.right, cutoff: p.cutoff, echo: p.echo };
    });
  }

  private rockets(launcher: LauncherModule): BedMessage[] {
    const s = this.s;
    return launcher.inFlight().map((r, i) => {
      const p = place(this.listener, r.x, r.y, r.z, s.rocket.loudness, s);
      return { id: `rocket${i}`, kind: 'rocket', a: 1, left: p.left, right: p.right, cutoff: p.cutoff, echo: p.echo };
    });
  }

  /** Someone running for it screams now and then. */
  private maybeScream(f: { x: number; y: number; z: number; child: boolean }, dt: number, rate: number, play: PlayMessage[]): void {
    const s = this.s;
    if (this.rnd.unit() >= s.panic.perSecond * dt) return;
    const sound = f.child ? 'screamChild' : 'scream';
    const p = place(this.listener, f.x, f.y, f.z, s.loudness[sound], s, s.carries[sound] ?? s.reference);
    if (Math.max(p.left, p.right) < s.quietest) return;
    play.push({ sound, size: 1, rate, delay: p.delay / rate, seed: this.seed(), left: p.left, right: p.right, cutoff: p.cutoff, echo: p.echo });
  }
}
