/**
 * The nuke: dropped on a spot with a yield, it goes off after a countdown (game time). Then the
 * flash, the fireball growing into a mushroom cloud, and a shockwave that runs out from ground
 * zero and reaches, nearest first:
 *
 * - buildings, in four rings: within the vaporise radius gone; out to the blow radius blown away
 *   as dust; out to the flatten radius blown away as dust, leaving burning stumps; out to the
 *   edge cut down, everything above a height that grows outward blown away as dust, the rest
 *   left standing as scorched chunks. Nothing collides: the chunks are the building's parts
 *   (made in the background during the countdown), cut where they straddle the cut and closed
 *   again, drawn in cells of the town (ruins.ts); the dust flies on the graphics card (bits.ts) and is
 *   gone before it could come down;
 * - windows out to the glass radius, people (vaporised, torn apart, thrown, then only panic),
 *   cars (gone, then burnt out), trees and bushes (gone, felled and blown apart, burning).
 *
 * All the numbers come from the yield (effects.ts) and `settings.nuke`. What each building turns
 * into is worked out during the countdown (by its id, from the bomb's random numbers: the same
 * whether it is worked out ahead or at the blast), so the blast itself has little left to do.
 * Add it after the blast module.
 */
import type { IncidentRegistry } from '../incidents/registry';
import { ruinFirePosition } from '../fire/ruinFire';
import * as THREE from 'three';
import type { BlastModule } from '../blast/blastModule';
import type { BicyclesModule } from '../bicycles/bicyclesModule';
import type { BuildingsModule } from '../buildings/buildingsModule';
import type { CarsModule } from '../cars/carsModule';
import type { DetailSettings } from '../core/detail';
import { round } from '../core/math';
import type { GameModule } from '../core/module';
import type { Rng } from '../core/rng';
import type { World } from '../core/world';
import type { FoliageModule } from '../foliage/foliageModule';
import { canBeWounded } from '../people/damage';
import type { PeopleModule, Person } from '../people/people';
import { Bits, type Flame, type Flyer } from './bits';
import { Clouds, type Cloud } from './cloud';
import { arrival, arrivalTable, bitSpeed, clampYield, front, jag, nukeEffects, scorchAt, standingShare, throwSpeed, type NukeEffects } from './effects';
import { Ruins } from './ruins';
import { nukeSettings, type NukeSettings } from './settings';
import { cutSolid, sampleSurface, surfaceArea, withoutFaces, type Triangles } from './shapes';

interface Pending {
  x: number;
  z: number;
  kt: number;
  /** Seconds to go. */
  left: number;
  /** Random numbers for what each building turns into (by its id: the same whether worked out ahead or at the blast). */
  rng: Rng;
  /** Buildings still to get ready while it counts down, nearest first, and what is ready. */
  todo: { id: string; distance: number }[];
  ready: Map<string, Ready>;
  heights: Map<string, number>;
  /** About how much surface (m²) each building's parts have: for how much dust it will make, before it is worked out. */
  surfaces: Map<string, number>;
}

/** What a building turns into, worked out from its triangles while it was whole. */
type Ready =
  | { ring: 'gone' }
  | { ring: 'blow'; points: Float32Array }
  /** What stays (its parts, cut and closed), and the dust that blows away (points, as for 'blow'). */
  | { ring: 'stump'; below: Triangles; points: Float32Array; box: THREE.Box3 }
  /** Cut down: the same, and how high its footprint still stands in the way (m). */
  | { ring: 'cut'; below: Triangles; points: Float32Array; low: number; height: number };

interface Bomb {
  n: number;
  /** Its `explosion` incident (`IncidentRegistry`). */
  incident?: number;
  origin: THREE.Vector3;
  fx: NukeEffects;
  /** Seconds since the flash. */
  age: number;
  front: number;
  rng: Rng;
  cloud: Cloud;
  /** Simulation time (s) of the flash, and when (s after it) the wave reaches a distance (m). */
  flashed: number;
  arrives: (d: number) => number;
  /**
   * The share of the planned dust that is written (all of a bomb's dust is in the air at about the
   * same time and must fit in the motes' buffer, else motes still flying would be written over),
   * and how much bigger each mote is for it, so the cloud covers as much on every detail level.
   */
  share: number;
  grow: number;
  /** Buildings in the inner three rings, still to be turned into bits (ahead of the wave: the bits wait for it). */
  inner: { id: string; distance: number }[];
  /** What was worked out during the countdown (and is as the workers finish), what is still to do, the random numbers for it, and how high each building is. */
  ready: Map<string, Ready>;
  todo: { id: string; distance: number }[];
  prepRng: Rng;
  heights: Map<string, number>;
  /** Buildings of the outer ring the wave has still to reach, nearest first, and how far each is. */
  buildings: { id: string; distance: number }[];
  people: { person: Person; distance: number }[];
  panes: ReturnType<BuildingsModule['panesWithin']>;
  /** How far the wave has already come for cars and plants. */
  carsTo: number;
  plantsTo: number;
  burning: number;
  fireCells: Set<string>;
  /** Seconds since the wave was done (-1 while it runs). */
  done: number;
  /** What it did: buildings gone, blown to dust, left as stumps, cut down. */
  vaporised: number;
  blown: number;
  stumped: number;
  broken: number;
  killed: number;
  hurt: number;
  panicked: number;
  cars: number;
  trees: number;
}

export class NukeModule implements GameModule {
  readonly id = 'nuke';
  settings!: NukeSettings;
  private readonly group = new THREE.Group();
  private rng!: Rng;
  private clouds!: Clouds;
  private bits: Bits | null = null;
  private bitsFor = '';
  /** How much dust a building makes (the detail level's `blastDetail`), and how many motes fit (`blastBits`). */
  private fine = 1;
  private moteRoom = 0;
  private clock!: World['clock'];
  /** Stumps and cut-down buildings: what is left standing. */
  private ruins!: Ruins;
  private pending: Pending | null = null;
  private bombs: Bomb[] = [];
  private dropped = 0;

  constructor(
    private readonly people: PeopleModule,
    private readonly buildings: BuildingsModule,
    private readonly foliage: FoliageModule,
    private readonly cars: CarsModule,
    private readonly blast: BlastModule,
    private readonly fires?: IncidentRegistry,
    private readonly bicycles?: BicyclesModule,
  ) {}

  private world!: World;

  init(world: World): void {
    this.world = world;
    this.settings = nukeSettings(world.city);
    this.rng = world.rng.fork('nuke');
    this.group.name = 'nuke';
    this.clock = world.clock;
    this.clouds = new Clouds(this.group, this.settings.cloud, this.settings.most);
    this.ruins = new Ruins('nuke-ruins', this.settings.buildings.ruinCell);
    this.group.add(this.ruins.group);
    world.scene.add(this.group);
  }

  applyDetail(detail: DetailSettings): void {
    this.clouds.setPuffs(detail.maxParticles / 6);
    this.fine = detail.blastDetail;
    // The bits' buffers, as big as the level allows (made again when it changes: what flies goes).
    const key = `${detail.blastBits}`;
    if (key !== this.bitsFor) {
      this.bitsFor = key;
      if (this.bits) {
        this.group.remove(this.bits.group);
        this.bits.dispose();
      }
      const b = this.settings.bits;
      const motes = Math.round(detail.blastBits);
      this.moteRoom = motes;
      this.bits = new Bits(
        { motes: { drag: b.drag, fall: b.fall, shrink: b.shrink }, cool: b.cool, glow: b.glow, hot: b.hot, heat: this.settings.cloud.heat },
        { motes, flames: Math.round(motes * b.flameShare) },
      );
      this.group.add(this.bits.group);
    }
  }

  /** The numbers of a bomb of this yield (for the panel). */
  effects(kt: number): NukeEffects {
    return nukeEffects(clampYield(kt, this.settings), this.settings);
  }

  /**
   * Drop a bomb on (x, z): it goes off after `countdown` s of game time (the settings' by
   * default; 0: at once). Replaces one still counting down. What the buildings it reaches turn
   * into is worked out meanwhile, nearest first.
   */
  drop(x: number, z: number, kt: number, countdown = this.settings.countdown): void {
    kt = clampYield(kt, this.settings);
    const fx = this.effects(kt);
    const list = this.buildings.list();
    const heights = new Map(list.map((b) => [b.id, b.height]));
    // Walls and floors, outside and in (each part has two faces): about twice the shell.
    const surfaces = new Map(list.map((b) => [b.id, 2 * (perimeter(b.outline) * b.height + 2 * b.storeys * footprintArea(b.outline))]));
    const todo = this.buildings.within(x, z, this.breakReach(fx));
    this.pending = { x, z, kt, left: Math.max(0, countdown), rng: this.rng.fork(`ready-${this.dropped}`), todo, ready: new Map(), heights, surfaces };
    // Those that leave chunks standing need their parts: the worker makes them meanwhile.
    this.buildings.prepareParts(todo.filter((t) => t.distance > fx.blow).map((t) => t.id));
    if (countdown <= 0) this.goOff();
  }

  /** How far (m) from ground zero, by its middle, a building can be and still be cut down. */
  private breakReach(fx: NukeEffects): number {
    const s = this.settings.buildings;
    return fx.flatten + s.breakTo * (fx.edge - fx.flatten) + s.spare;
  }

  /** Stop the countdown: nothing happens. */
  cancel(): void {
    this.pending = null;
    this.buildings.prepareParts([]);
  }

  /** The bomb counting down, if any: where, how big, seconds to go. */
  get countdown(): Readonly<Pending> | null {
    return this.pending;
  }

  update(dt: number): void {
    const p = this.pending;
    if (!p) return;
    p.left -= dt;
    if (p.left <= 0) this.goOff();
    else this.getReady(this.effects(p.kt), new THREE.Vector3(p.x, 0, p.z), p.todo, p.ready, p.rng, p.heights);
  }

  /**
   * While it counts down, a few buildings a step get worked out, nearest first (they stay whole
   * meanwhile); those that need parts once the workers have made them (any still not made by the
   * time the wave gets there are made then).
   */
  private getReady(fx: NukeEffects, origin: THREE.Vector3, todo: { id: string; distance: number }[], ready: Map<string, Ready>, rng: Rng, heights: Map<string, number>): void {
    let work = 0;
    for (let i = 0; i < todo.length && work < this.settings.buildings.readyPerStep; ) {
      const t = todo[i];
      if (t.distance > fx.blow && !this.buildings.partsReady(t.id)) {
        i++;
        continue;
      }
      todo.splice(i, 1);
      work++;
      if (!this.buildings.isWhole(t.id)) continue;
      const r = this.workOut(fx, origin, t.id, t.distance, rng, heights);
      if (!r) continue;
      ready.set(t.id, r);
      // Room in the ruins' buffers for what will stand, made now: growing them during the wave
      // would copy many triangles in one step.
      if (r.ring === 'stump' || r.ring === 'cut') this.ruins.plan(r.below);
    }
  }

  /** How high (m over the ground) a building `height` m high still stands at (x, z). */
  private keep(fx: NukeEffects, origin: THREE.Vector3, height: number): (x: number, z: number) => number {
    return (x, z) => {
      const d = Math.hypot(x - origin.x, z - origin.z);
      return d >= fx.edge ? Infinity : standingShare(d, fx, this.settings) * height + jag(x, z, this.settings.buildings.jagged);
    };
  }

  /** What a whole building turns into (from its triangles, or its parts; nothing changes yet). */
  private workOut(fx: NukeEffects, origin: THREE.Vector3, id: string, distance: number, base: Rng, heights: Map<string, number>): Ready | null {
    if (distance <= fx.vaporise) return { ring: 'gone' };
    const rng = base.fork(id);
    const s = this.settings.bits;
    const fine = this.fine;
    if (distance <= fx.blow) {
      const t = this.buildings.triangles(id);
      if (!t) return null;
      const count = Math.round(Math.min(s.motes.most, surfaceArea(t) / s.motes.per) * fine);
      return { ring: 'blow', points: sampleSurface(t, count, rng) };
    }
    const made = this.buildings.parts(id);
    if (!made?.parts.length) return null;
    const { parts, touching } = made;
    const box = new THREE.Box3();
    for (const p of parts) box.union(new THREE.Box3().set(new THREE.Vector3(p.box[0], p.box[1], p.box[2]), new THREE.Vector3(p.box[3], p.box[4], p.box[5])));
    const ground = box.min.y;
    const height = heights.get(id) ?? this.settings.buildings.height;
    const keep = this.keep(fx, origin, height);
    const stump = distance <= fx.flatten;
    // Each part (a closed chunk) stays whole below the cut, goes whole above it, or is cut through
    // where the cut leans a little its own way, and closed with a lid: jagged chunks are left.
    const d = s.dust;
    const lid = new THREE.Color(d.lid);
    const kept: Triangles[] = [];
    const gone: Triangles[] = [];
    // Which parts stay whole: their faces against another part of the same plate that stays whole
    // are inside the ruin, never seen, so they are left out (about half its triangles).
    const whole: number[] = [];
    parts.forEach((part, i) => {
      const [cx, , cz] = part.centre;
      // (Beyond the edge it would stand whole: the cut stays above its top there, never at infinity.)
      const h = stump ? s.stump * rng.range(...s.stumpVary) : Math.min(keep(cx, cz), height + 50);
      const cut = { y: ground + h, cx, cz, ax: rng.range(-d.lean, d.lean), az: rng.range(-d.lean, d.lean) };
      const box = part.box;
      // How far the leaning cut can be off its middle height within the part's box.
      const reach = (d.lean * (box[3] - box[0] + box[5] - box[2])) / 2;
      const tri = { position: part.position, color: part.color };
      if (box[4] <= cut.y - reach) whole.push(i);
      else if (box[1] >= cut.y + reach) gone.push(tri);
      else {
        const r = cutSolid(tri, part.hull, cut, [lid.r, lid.g, lid.b]);
        kept.push(r.below);
        gone.push(r.above);
      }
    });
    const stays = new Set(whole);
    for (const i of whole) {
      const a = parts[i];
      const inside: number[] = [];
      for (const j of touching[i]) {
        const b = parts[j];
        if (!stays.has(j) || b.kind !== a.kind || b.side !== a.side || (a.side < 0 && b.storey !== a.storey)) continue;
        // A face of `a` that `b` has too, the other way round.
        for (let p = 0; p < a.planes.length; p += 4)
          for (let q = 0; q < b.planes.length; q += 4)
            if (a.planes[p] * b.planes[q] + a.planes[p + 1] * b.planes[q + 1] + a.planes[p + 2] * b.planes[q + 2] < -0.999 && Math.abs(a.planes[p + 3] + b.planes[q + 3]) < 0.02)
              inside.push(a.planes[p], a.planes[p + 1], a.planes[p + 2], a.planes[p + 3]);
      }
      kept.push(withoutFaces({ position: a.position, color: a.color }, inside));
    }
    const below = joined(...kept);
    const dark = stump ? s.stumpDark : scorchAt(distance, fx, this.settings);
    for (let i = 0; i < below.color.length; i++) below.color[i] *= dark;
    // The rest: dust (sampled over its surface, more on higher detail levels), a little scorched.
    const above = joined(...gone);
    const count = Math.round(Math.min(d.most, surfaceArea(above) / d.per) * fine);
    const points = sampleSurface(above, count, rng);
    const singe = 0.5 + 0.5 * dark;
    for (let i = 0; i < points.length; i += 6) for (let c = 3; c < 6; c++) points[i + c] *= singe;
    if (stump) return { ring: 'stump', below, points, box };
    // What is left stands in the way up to the lowest point of the cut.
    const b = box;
    const low = Math.max(this.settings.buildings.ruinLeast, Math.min(keep(b.min.x, b.min.z), keep(b.min.x, b.max.z), keep(b.max.x, b.min.z), keep(b.max.x, b.max.z)));
    return { ring: 'cut', below, points, low: Math.min(low, height), height };
  }

  private goOff(): void {
    const p = this.pending!;
    this.pending = null;
    const fx = this.effects(p.kt);
    const ground = this.people.casualties.groundAt(p.x, 0.5, p.z);
    const origin = new THREE.Vector3(p.x, ground, p.z);
    this.world.sound.emit('nuke', p.x, ground + fx.flatten * 0.5, p.z, p.kt);
    const rng = this.rng.fork(this.dropped);
    const n = this.dropped++;
    const reach = fx.panic;
    const people = this.people.people
      .filter((x) => !x.away && !x.gone)
      .map((person) => ({ person, distance: Math.hypot(person.mesh.position.x - p.x, person.mesh.position.z - p.z) }))
      .filter((x) => x.distance <= reach)
      .sort((a, b) => a.distance - b.distance);
    // Windows beyond the stumps ring (within it they go with their buildings): by how far they
    // are from the fireball, low over the ground.
    const panes = this.buildings
      .panesWithin(origin.clone().setY(ground + fx.flatten * this.settings.glassFrom), fx.glass)
      .filter((x) => Math.hypot(x.pane.centre.x - p.x, x.pane.centre.z - p.z) > fx.flatten)
      .sort((a, b) => a.distance - b.distance);
    const near = this.buildings.within(p.x, p.z, this.breakReach(fx));
    const share = this.dustShare(p, fx, near);
    const bomb: Bomb = {
      share,
      grow: Math.min(this.settings.bits.growMost, Math.max(this.settings.bits.growLeast, 1 / Math.sqrt(share * this.fine))),
      n,
      origin,
      fx,
      age: 0,
      front: 0,
      rng,
      cloud: this.clouds.make(p.x, p.z, ground, fx.cloud, fx.edge, this.smokeRing(fx), rng.fork('cloud')),
      flashed: this.clock.time,
      arrives: arrivalTable(fx, this.settings.wave.delay, this.settings.wave.beyond, fx.glass),
      inner: near.filter((b) => b.distance <= fx.flatten),
      ready: p.ready,
      todo: p.todo,
      prepRng: p.rng,
      heights: p.heights,
      buildings: near.filter((b) => b.distance > fx.flatten),
      people,
      panes,
      carsTo: 0,
      plantsTo: 0,
      burning: 0,
      fireCells: new Set(),
      done: -1,
      vaporised: 0,
      blown: 0,
      stumped: 0,
      broken: 0,
      killed: 0,
      hurt: 0,
      panicked: 0,
      cars: 0,
      trees: 0,
    };
    this.bombs.push(bomb);
    // An explosion as wide as its windows break, until its wave has done everything (then `hold`).
    if (this.fires) bomb.incident = this.fires.report('explosion', `nuke-${n}`, p.x, p.z, fx.glass);
    // A newer bomb pushes out the oldest cloud.
    if (this.bombs.length > this.settings.most) this.bombs.shift();
  }

  /**
   * How much of the dust planned for these buildings fits in the motes' buffer (at most 1): what
   * is worked out already, the rest guessed from their size; and their windows' glass dust.
   */
  private dustShare(p: Pending, fx: NukeEffects, near: { id: string; distance: number }[]): number {
    const d = this.settings.bits.dust;
    let planned = 0;
    for (const { id, distance } of near) {
      if (distance <= fx.vaporise) continue;
      const r = p.ready.get(id);
      if (r && r.ring !== 'gone') planned += r.points.length / 6;
      else if (!r) planned += Math.min(distance <= fx.blow ? this.settings.bits.motes.most : d.most, (p.surfaces.get(id) ?? 0) / d.per) * this.fine;
    }
    planned += this.buildings.panesWithin(new THREE.Vector3(p.x, 0, p.z), fx.edge).length * Math.max(1, Math.round(d.perPane * this.fine)) * d.glassGoes;
    const room = this.moteRoom * this.settings.bits.room;
    return planned > room ? room / planned : 1;
  }

  /** Motes of a bomb: its share of `points` (a random sample of them: they are in random order), flying as `fly` says. */
  private motes(b: Bomb, points: Float32Array, fly: (f: Flyer) => void): void {
    const n = Math.round((points.length / 6) * b.share);
    if (n > 0) this.bits?.addMotes(points.subarray(0, n * 6), (_, f) => fly(f));
  }

  afterPhysics(dt: number): void {
    for (const b of this.bombs) {
      b.age += dt;
      b.front = front(b.age, b.fx, this.settings.wave.delay, this.settings.wave.beyond);
      // Those the wave has not reached yet, as the workers finish them.
      if (b.todo.length) this.getReady(b.fx, b.origin, b.todo, b.ready, b.prepRng, b.heights);
      this.turnToBits(b);
      this.reachBuildings(b);
      this.reachPeople(b);
      this.reachPanes(b);
      this.reachPlants(b);
      const f = Math.min(b.front, b.fx.edge);
      if (f > b.carsTo) {
        if (b.carsTo < b.fx.flatten)
          this.buildings.publicSitesWave(b.origin, b.carsTo, Math.min(f, b.fx.flatten), b.fx.vaporise);
        b.cars += this.cars.nuke(b.origin.x, b.origin.z, b.carsTo, f, b.fx.vaporise);
        this.bicycles?.nuke(b.origin, b.carsTo, f, b.fx.vaporise);
        b.carsTo = f;
      }
      if (b.done >= 0) b.done += dt;
      else if (b.front >= b.fx.glass && !b.inner.length && !b.buildings.length && !b.people.length && !b.panes.length) {
        b.done = 0;
        if (b.incident !== undefined) this.fires?.finish(b.incident, this.fires.incidentSettings.hold.explosion);
        // The workers need not make parts for this bomb any more.
        if (!this.pending) this.buildings.prepareParts([]);
      }
    }
    this.ruins.upload();
    this.bits?.setTime(this.clock.time);
    this.bits?.upload();
    this.clouds.draw(this.bombs.filter((b) => this.clouds.alive(b.age)).map((b) => ({ cloud: b.cloud, t: b.age, ring: b.front - this.settings.cloud.ring.lag * Math.cbrt(b.fx.kt) })));
  }

  /** What was worked out for a building (during the countdown, unless something hit it since), or worked out now. */
  private readyFor(b: Bomb, id: string, distance: number): Ready | null {
    return (this.buildings.isWhole(id) ? b.ready.get(id) : undefined) ?? this.workOut(b.fx, b.origin, id, distance, b.prepRng, b.heights);
  }

  /**
   * The outer ring: a building is cut down a little before the wave reaches its middle (its dust
   * waits until the wave reaches each mote). Its windows above the cut go as glass dust.
   */
  private reachBuildings(b: Bomb): void {
    const s = this.settings.buildings;
    const { fx, origin } = b;
    for (let work = 0; b.buildings.length && b.buildings[0].distance - s.spare <= b.front && work < s.perStep; work++) {
      const { id, distance } = b.buildings.shift()!;
      const ready = this.readyFor(b, id, distance);
      if (!ready || ready.ring !== 'cut') continue;
      const keep = this.keep(fx, origin, ready.height);
      // (A pane stays only well under the cut, so none is left over a chunk that went.)
      const lean = this.settings.bits.dust.lean;
      const panes = this.buildings.cutDown(id, ready.low, (x, y, z) => y < keep(x, z) - lean);
      if (!panes) continue;
      this.ruins.add(ready.below);
      this.ruinFire(b, id, ready.below);
      this.throwDust(b, ready.points);
      const d = this.settings.bits.dust;
      if (panes.length) this.throwDust(b, panePoints(panes, Math.max(1, Math.round(d.perPane * this.fine)), d.glass, b.rng));
      b.broken++;
      b.ready.delete(id);
    }
  }

  /**
   * The inner three rings: a building is turned into bits a little before the wave reaches its
   * middle (they wait where they were until the wave reaches each, so it looks whole until then).
   * Spread over the steps the wave takes to get there, so the flash itself has little to do.
   */
  private turnToBits(b: Bomb): void {
    const s = this.settings.buildings;
    for (let k = 0; k < s.stripPerStep && b.inner.length && b.inner[0].distance - s.spare <= b.front; k++) {
      const { id, distance } = b.inner.shift()!;
      const ready = this.readyFor(b, id, distance);
      if (!ready || ready.ring === 'cut' || !this.buildings.strip(id)) continue;
      if (ready.ring !== 'stump') this.fires?.remove({ kind: 'ruin', id });
      if (ready.ring === 'gone') b.vaporised++;
      else if (ready.ring === 'blow') {
        const m = this.settings.bits.motes;
        this.motes(b, ready.points, (f) => this.flyFrom(b, f, m.life, m.size));
        b.blown++;
      } else {
        this.leaveStump(b, ready.below, ready.points, ready.box);
        this.ruinFire(b, id, ready.below);
        b.stumped++;
      }
      b.ready.delete(id);
    }
  }

  private ruinFire(bomb: Bomb, id: string, ruin: Triangles): void {
    const fires = this.fires;
    if (!fires) return;
    const owner = { kind: 'ruin', id } as const;
    fires.remove(owner);
    const { count, cell, reachHeight, up } = fires.settings.ruins;
    if (bomb.fireCells.size >= count) return;
    const rng = this.world.rng.fork(`ruin-fire:${bomb.n}:${id}`);
    const position = ruinFirePosition(ruin.position, bomb.origin.y + reachHeight, up, rng);
    if (!position) return;
    const key = `${Math.floor(position.x / cell)},${Math.floor(position.z / cell)}`;
    if (bomb.fireCells.has(key)) return;
    bomb.fireCells.add(key);
    fires.ignite(owner, position);
  }

  /** How a mote at (x, y, z) flies: when the wave reaches it, outward from ground zero, a little up and to the side. */
  private flyFrom(b: Bomb, f: Flyer, life: readonly [number, number], size: readonly [number, number]): void {
    const s = this.settings.bits;
    const rng = b.rng;
    const dx = f.x - b.origin.x;
    const dz = f.z - b.origin.z;
    const d = Math.hypot(dx, dz) || 1;
    const speed = bitSpeed(d, b.fx, s.speed) * rng.range(...s.vary);
    f.t0 = b.flashed + b.arrives(d);
    f.vx = (dx / d) * speed + rng.range(-s.scatter, s.scatter);
    f.vz = (dz / d) * speed + rng.range(-s.scatter, s.scatter);
    f.vy = speed * rng.range(...s.lift);
    f.life = rng.range(...life);
    f.size = rng.range(...size) * b.grow;
    f.spin = rng.range(-s.spin, s.spin);
  }

  /**
   * Dust (rings 3 and 4): each mote goes when the wave reaches it, outward (fast in the stumps
   * ring, slower out to the edge), a little up, and is gone before it could come down to the
   * ground (its life is cut to the time it would take to fall there).
   */
  private throwDust(b: Bomb, points: Float32Array): void {
    const s = this.settings.bits;
    const d = s.dust;
    const { fx, origin, rng } = b;
    this.motes(b, points, (f) => {
      const dx = f.x - origin.x;
      const dz = f.z - origin.z;
      const r = Math.hypot(dx, dz) || 1;
      const inner = r <= fx.flatten;
      const speed = inner ? bitSpeed(r, fx, s.speed) * rng.range(...s.vary) : throwSpeed(r, fx, this.settings) * rng.range(...this.settings.buildings.vary);
      f.t0 = b.flashed + b.arrives(r);
      f.vx = (dx / r) * speed + rng.range(-s.scatter, s.scatter);
      f.vz = (dz / r) * speed + rng.range(-s.scatter, s.scatter);
      f.vy = speed * rng.range(...(inner ? s.lift : this.settings.buildings.lift));
      f.life = Math.min(rng.range(...d.life), dustLife(f.y - origin.y, f.vy, s.drag, s.fall));
      f.size = rng.range(...d.size) * b.grow;
      f.spin = rng.range(-s.spin, s.spin);
    });
  }

  /** The flatten ring: burning chunks are left; everything above them is blown away as dust. */
  private leaveStump(b: Bomb, below: Triangles, points: Float32Array, box: THREE.Box3): void {
    const s = this.settings.bits;
    const rng = b.rng;
    this.ruins.add(below);
    this.throwDust(b, points);
    // Fire on what is left, from when the wave gets there.
    const fl = s.flames;
    const size = box.getSize(new THREE.Vector3());
    const middle = box.getCenter(new THREE.Vector3());
    const top = box.min.y + s.stump;
    const count = Math.max(fl.least, Math.min(fl.most, Math.round((size.x * size.z) / fl.per)));
    const lit = b.flashed + b.arrives(Math.hypot(middle.x - b.origin.x, middle.z - b.origin.z));
    const flames: Flame[] = [];
    for (let i = 0; i < count; i++)
      flames.push({
        x: rng.range(box.min.x, box.max.x),
        y: top,
        z: rng.range(box.min.z, box.max.z),
        t0: lit + rng.range(0, 1.5),
        burn: rng.range(...fl.burn),
        size: rng.range(...fl.size),
        period: rng.range(...fl.period),
        drift: rng.range(0, fl.drift),
        rise: rng.range(...fl.rise),
        phase: rng.next(),
      });
    this.bits?.addFlames(flames);
  }

  /** People the wave reached. Vaporising and panic are cheap; tearing apart and throwing, a few per step. */
  private reachPeople(b: Bomb): void {
    const { fx, origin } = b;
    const s = this.settings.people;
    const force = { ...this.blast.settings.people, throw: s.throw };
    const knockdown = fx.flatten + (fx.edge - fx.flatten) * s.knockdown;
    let posed = 0;
    while (b.people.length && b.people[0].distance <= b.front) {
      const { person, distance } = b.people[0];
      if (person.gone || person.away) {
        b.people.shift();
        continue;
      }
      const adult = canBeWounded(person.kind);
      if (adult && distance <= fx.vaporise) {
        this.people.casualties.obliterate(person, origin, 'nuke');
        this.people.batches.redraw(person);
        b.killed++;
      } else if (adult && distance <= knockdown) {
        if (posed >= s.perStep) break;
        posed++;
        const was = this.people.casualties.all.get(person)?.health.dead;
        this.people.blast(person, distance <= fx.flatten ? 'dismember' : 'knockdown', origin, force, 'nuke');
        const now = this.people.casualties.all.get(person)?.health.dead;
        if (now && !was) b.killed++;
        else b.hurt++;
      } else {
        const { position } = person.mesh;
        // Away from ground zero, a little to either side (a heading is the way they face: they run
        // along (−sin, −cos) of it, as in casualties.ts).
        const heading = Math.atan2(-(position.x - origin.x), -(position.z - origin.z)) + b.rng.range(-s.spread, s.spread);
        this.people.casualties.panic(person, origin, heading, force);
        b.panicked++;
      }
      b.people.shift();
    }
  }

  /** Windows the wave reached: a few shatter into shards each step, the rest just break. */
  private reachPanes(b: Bomb): void {
    let shattered = 0;
    while (b.panes.length && b.panes[0].distance <= b.front) {
      const { pane } = b.panes.shift()!;
      if (pane.broken || pane.gone) continue;
      if (shattered++ < this.settings.glassPerStep) this.buildings.breakPane(pane, pane.centre, pane.centre.clone().sub(b.origin).normalize(), { density: this.settings.glassDensity, remnants: false });
      else this.buildings.crackPane(pane);
    }
  }

  /** Plants the wave reached: gone or felled within the flatten radius, crowns burning further out. */
  private reachPlants(b: Bomb): void {
    const { fx, origin } = b;
    const f = Math.min(b.front, fx.edge);
    if (f <= b.plantsTo) return;
    const burnTo = b.burning < this.settings.plants.burnMost ? Math.min(f, fx.edge * this.settings.plants.burn) : 0;
    const r = { bushes: Math.min(f, fx.flatten), fell: Math.min(f, fx.flatten), burn: burnTo, leaves: 0 };
    const { felled, lit } = this.foliage.blast(origin, r);
    b.burning += lit.length;
    b.plantsTo = f;
    for (const tree of felled) {
      b.trees++;
      this.world.sound.emit('treeBreak', tree.x, tree.y + 2, tree.z, tree.radius);
      const pieces = this.foliage.fell(tree);
      // In the core nothing is left of it; further out it is blown apart, as dust.
      if (Math.hypot(tree.x - origin.x, tree.z - origin.z) <= fx.vaporise) continue;
      const d = this.settings.bits.dust;
      for (const piece of pieces) {
        const count = Math.round(Math.min(d.most, surfaceArea(piece) / d.per) * this.fine);
        this.throwDust(b, sampleSurface(piece, count, b.rng));
      }
    }
  }

  /** How far the ring of smoke rolls out (m) and when (s after the flash) it gets there, `lag` behind the front. */
  private smokeRing(fx: NukeEffects): { stop: number; fanAt: number } {
    const g = this.settings.cloud.ring;
    const stop = g.reach * fx.edge;
    return { stop, fanAt: arrival(stop + g.lag * Math.cbrt(fx.kt), fx, this.settings.wave.delay, this.settings.wave.beyond) };
  }

  /** The newest shockwave still running out to the windows, for the ripple through the picture (renderer). */
  ripple(): { x: number; y: number; z: number; front: number; push: number; width: number; light: number } | null {
    const b = this.bombs[this.bombs.length - 1];
    if (!b || b.front <= 0 || b.front >= b.fx.glass) return null;
    const r = this.settings.ripple;
    // Dying down on its way out, to nothing at the glass radius.
    const u = b.front / b.fx.glass;
    const left = (1 - u) ** r.fade;
    const k = Math.cbrt(b.fx.kt);
    return { x: b.origin.x, y: b.origin.y, z: b.origin.z, front: b.front, push: r.push * k * left, width: r.width * k * (1 - (1 - r.narrow) * u), light: r.light * left };
  }

  /** How white the screen is now, 0…1 (the flash). */
  flash(): number {
    const f = this.settings.flash;
    let most = 0;
    for (const b of this.bombs) {
      const t = b.age;
      most = Math.max(most, t < f.white ? 1 : Math.max(0, 1 - (t - f.white) / f.fade) ** 2);
    }
    return most;
  }

  /** How many times brighter the scene's light is now (1: as always). */
  glow(): number {
    const f = this.settings.flash;
    let k = 1;
    for (const b of this.bombs) k += (f.boost - 1) * Math.exp(-b.age / f.glow) + f.afterglow * Math.exp(-b.age / f.afterTime);
    return k;
  }

  /** How the camera is shaken right now (radians), or null when still. */
  shake(): { pitch: number; yaw: number; roll: number } | null {
    const s = this.settings.shake;
    let a = 0;
    let t = 0;
    for (const b of this.bombs) {
      const strength = Math.min(1.5, Math.cbrt(b.fx.kt));
      const arrive = Math.exp(-(((b.age - this.settings.wave.delay - 1.2) / 0.6) ** 2));
      const k = s.angle * strength * (Math.exp(-b.age / s.time) + s.wave * arrive);
      if (k > a) {
        a = k;
        t = b.age;
      }
    }
    if (a < 1e-4) return null;
    return { pitch: a * Math.sin(t * 47), yaw: a * 0.7 * Math.sin(t * 59 + 1), roll: a * 0.5 * Math.sin(t * 37 + 2) };
  }

  snapshot() {
    const p = this.pending;
    const last = this.bombs[this.bombs.length - 1];
    return {
      dropped: this.dropped,
      countdown: p ? { x: round(p.x, 2), z: round(p.z, 2), kt: p.kt, left: round(Math.max(0, p.left), 2) } : null,
      /** Lumps of cloud drawn. */
      cloud: this.clouds.count,
      /** Bits written (motes, flames). */
      bits: this.bits?.counts ?? { motes: 0, flames: 0, motesWritten: 0 },
      /** Triangles left standing (stumps and cut-down buildings, as chunks). */
      ruins: this.ruins.size / 9,
      /** The cells (meshes) they are drawn in. */
      ruinCells: this.ruins.cellCount,
      last: last
        ? {
            x: round(last.origin.x, 2),
            z: round(last.origin.z, 2),
            kt: last.fx.kt,
            age: round(last.age, 2),
            front: round(last.front, 1),
            radii: { vaporise: round(last.fx.vaporise, 1), flatten: round(last.fx.flatten, 1), edge: round(last.fx.edge, 1), glass: round(last.fx.glass, 1) },
            cloudHeight: round(last.fx.cloud, 1),
            waveDone: last.done >= 0,
            /** The share of its planned dust written (what fits in the motes' buffer). */
            dustShare: round(last.share, 3),
            vaporised: last.vaporised,
            blown: last.blown,
            stumped: last.stumped,
            broken: last.broken,
            killed: last.killed,
            hurt: last.hurt,
            panicked: last.panicked,
            cars: last.cars,
            trees: last.trees,
          }
        : null,
      flash: round(this.flash(), 2),
    };
  }

  dispose(world: World): void {
    world.scene.remove(this.group);
    this.clouds.dispose();
    this.bits?.dispose();
    this.ruins.dispose();
  }
}

/** Two lots of triangles as one. */
/**
 * How long (s) a mote `h` m over the ground, going up at `vy` m/s (slowed by e^(−drag·t), pulled
 * down at `fall` m/s²: as in the mote shader), takes to come down to it; a little less, so it is
 * gone before.
 */
export function dustLife(h: number, vy: number, drag: number, fall: number): number {
  const y = (t: number) => h + (vy * (1 - Math.exp(-drag * t))) / drag - 0.5 * fall * t * t;
  // It rises at most vy/drag above h, so it is down by the time that much fall has gone by.
  let lo = 0;
  let hi = Math.sqrt((2 * (Math.max(0, h) + Math.max(0, vy) / drag)) / fall) + 1e-3;
  for (let k = 0; k < 24; k++) {
    const mid = (lo + hi) / 2;
    if (y(mid) > 0) lo = mid;
    else hi = mid;
  }
  return 0.85 * lo;
}

/** Around an outline (m). */
function perimeter(outline: number[][]): number {
  let sum = 0;
  outline.forEach(([x, z], i) => {
    const [x2, z2] = outline[(i + 1) % outline.length];
    sum += Math.hypot(x2 - x, z2 - z);
  });
  return sum;
}

/** The area inside an outline (m²). */
function footprintArea(outline: number[][]): number {
  let sum = 0;
  outline.forEach(([x, z], i) => {
    const [x2, z2] = outline[(i + 1) % outline.length];
    sum += x * z2 - x2 * z;
  });
  return Math.abs(sum) / 2;
}

/** Triangles one after the other, in new arrays (those given are not changed). */
function joined(...all: Triangles[]): Triangles {
  let n = 0;
  for (const t of all) n += t.position.length;
  const position = new Float32Array(n);
  const color = new Float32Array(n);
  let k = 0;
  for (const t of all) {
    position.set(t.position, k);
    color.set(t.color, k);
    k += t.position.length;
  }
  return { position, color };
}

/** Windows as glass dust: `per` points spread over each, in the colour of glass (x, y, z, r, g, b each). */
function panePoints(panes: { centre: THREE.Vector3; along: THREE.Vector3; width: number; height: number }[], per: number, glass: number, rng: Rng): Float32Array {
  const out = new Float32Array(panes.length * per * 6);
  const c = new THREE.Color(glass);
  let k = 0;
  for (const p of panes)
    for (let i = 0; i < per; i++) {
      const u = rng.range(-0.5, 0.5) * p.width;
      const v = rng.range(-0.5, 0.5) * p.height;
      out.set([p.centre.x + p.along.x * u, p.centre.y + v, p.centre.z + p.along.z * u, c.r, c.g, c.b], k);
      k += 6;
    }
  return out;
}
