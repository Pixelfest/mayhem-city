/**
 * Driving: cars on the lane graph (lanes.ts) and the rules they keep. No three.js and no physics,
 * so tests can drive whole towns; the cars module draws the result and moves the colliders.
 *
 * Each step a driver looks ahead along its route (its lane, the next link, the lane after that)
 * and takes the most careful of several accelerations (an intelligent-driver model): the speed
 * limit of what lies ahead (slow before a turn), the car or person in its lane, a crossing with
 * people on it, and the stop line of a junction it may not enter yet. Junctions: priority to the
 * right; turning left gives way to oncoming traffic; when everyone waits for everyone, the one who
 * waited longest goes. A car that is in a junction holds its way through (no one crosses it).
 */
import type { Point } from '../core/geometry2d';
import type { Rng } from '../core/rng';
import { KERB_OFFSET } from '../world/roads/derive';
import { corners, pointAt, rightOf, sampleAt, type LaneGraph, type Segment } from './lanes';
import type { CarSettings } from './settings';

export type DriverState = 'drive' | 'yield' | 'stopped' | 'pass' | 'stunned' | 'flee';

export interface Driver {
  index: number;
  id: string;
  halfLength: number;
  halfWidth: number;
  wheelbase: number;
  /** Shared-lane speed cap for a bicycle. */
  bicycleSpeed?: number;
  /** A frightened cyclist uses a higher speed cap while keeping ordinary traffic rules. */
  bicycleEscape?: { speed: number; remaining: number };
  /** The segment it is on, how far along, and the segments after it (at least the next link and lane). */
  seg: number;
  s: number;
  route: number[];
  /** A service route ends on this lane instead of extending randomly. */
  destination?: { lane: number; s: number };
  /** Speed (m/s) and acceleration (m/s²) in the last step. */
  v: number;
  acc: number;
  /** How far right of its lane's middle it drives (negative: over in the other lane, passing). */
  lateral: number;
  pass: { until: number } | null;
  overtake?: {
    bicycle: Driver;
    phase: 'out' | 'alongside' | 'return' | 'abort';
    target: number;
  };
  /** The junction link it may drive (it holds that way through the junction). */
  committed: number | null;
  /** Link still occupied by the back of the vehicle after its centre left. */
  clearing?: number;
  /** Seconds standing still; seconds standing behind someone in the lane. */
  wait: number;
  blocked: number;
  /** Seconds left standing still after a blast. */
  stun: number;
  /**
   * Seconds left fleeing (after any stun): up to `flee.speed`, through junctions and crossings
   * without stopping, and through people.
   */
  flee: number;
  /** A service vehicle on its way: drives `service.speed` where others drive the limit, and keeps the traffic rules. */
  rush?: boolean;
  /** Off the road for good (blown up): no longer drives, and nobody waits for it. */
  gone: boolean;
  state: DriverState;
  /** What it brakes for: `car`, `person`, `crossing`, `junction`, `turn` (slowing for a bend) or `free`. */
  cause: string;
  /** -1 left indicator, 1 right, 0 none; brake lights. */
  signal: -1 | 0 | 1;
  braking: boolean;
  /** Where it is (its middle) and which way it points (unit vector). */
  x: number;
  z: number;
  heading: Point;
  /** Front wheels' turn (radians, positive to the right) and the wheels' roll (m driven). */
  steer: number;
  rolled: number;
  rng: Rng;
}

export type TrafficObstacle = Pick<Driver, 'x' | 'z' | 'heading' | 'halfLength' | 'halfWidth' | 'v'>;

interface Entry {
  x: number;
  z: number;
  car: TrafficObstacle | null;
}

interface Approach {
  front: number;
  back: number;
  v: number;
}

const CELL = 4;
const key = (x: number, z: number) => (Math.floor(x / CELL) + 5000) * 10000 + Math.floor(z / CELL) + 5000;
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];
/** Lane-ahead samples see what is within this distance along the lane of a sample point. */
const SAMPLE_ALONG = 0.76;
const NONE: readonly never[] = [];

export class Traffic {
  readonly drivers: Driver[] = [];
  time = 0;
  /** Drivers holding a way through each junction. */
  private readonly reserved = new Map<string, Set<Driver>>();
  /** One cyclist overtake at a time per two-way street. */
  private readonly passing = new Map<number, Driver>();
  /** Until when a walker keeps each crossing. */
  private readonly claims = new Map<number, number>();
  /** Cars coming up to each crossing in the last step: distance from the car's front to the crossing, from its back past it, speed. */
  private readonly approaching = new Map<number, Approach[]>();
  private readonly approachLists: Approach[][] = [];
  private readonly approachPool: Approach[] = [];
  private approachUsed = 0;
  /**
   * Who stands where, in cells of CELL metres: refilled every step, but the cell lists and the
   * entries are kept and reused (cleared lists stay, empty). Cells over the lanes (and a margin)
   * are a flat array, cell (cx, cz) at (cx - x0) * rows + cz - z0; any further out are in `far`.
   */
  private readonly cells: (Entry[] | undefined)[];
  private readonly x0: number;
  private readonly z0: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly far = new Map<number, Entry[]>();
  /** Per segment id: `corners(segment)`. */
  private readonly bends: Float64Array[];
  private readonly filled: Entry[][] = [];
  private readonly entries: Entry[] = [];
  private entriesUsed = 0;
  /** The widest car or obstacle in the grid this step (half width). */
  private widest = 0;
  /** Drivers per segment id (this step), and which lists hold any. */
  private readonly bySeg: Driver[][] = [];
  private readonly segsFilled: number[] = [];
  private readonly occupied = new Map<number, boolean>();
  /** Scratch for a step: who drives, their accelerations, a route with its first segment, a lane sample. */
  private readonly on: Driver[] = [];
  private readonly accs: number[] = [];
  private readonly path: number[] = [];
  private readonly at = new Float64Array(4);

  constructor(
    readonly g: LaneGraph,
    readonly s: CarSettings,
  ) {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const seg of g.segments)
      for (const [x, z] of seg.pts) {
        minX = Math.min(minX, x);
        minZ = Math.min(minZ, z);
        maxX = Math.max(maxX, x);
        maxZ = Math.max(maxZ, z);
      }
    if (minX > maxX) minX = minZ = maxX = maxZ = 0;
    // A margin of a few cells: what stands just off the road is still in the array.
    this.x0 = Math.floor(minX / CELL) - 8;
    this.z0 = Math.floor(minZ / CELL) - 8;
    this.cols = Math.floor(maxX / CELL) + 9 - this.x0;
    this.rows = Math.floor(maxZ / CELL) + 9 - this.z0;
    // Filled, not `new Array(n)`: a big array with holes would be a slow dictionary.
    this.cells = Array.from({ length: this.cols * this.rows }, () => undefined);
    this.bends = g.segments.map((seg) => corners(seg));
  }

  /** The entries in cell (cx, cz), if any. */
  private cell(cx: number, cz: number): Entry[] | undefined {
    const i = cx - this.x0, j = cz - this.z0;
    if (i >= 0 && i < this.cols && j >= 0 && j < this.rows) return this.cells[i * this.rows + j];
    return this.far.get((cx + 5000) * 10000 + cz + 5000);
  }

  /** The entries in the cell around (x, z), if any. */
  private at2(x: number, z: number): Entry[] | undefined {
    return this.cell(Math.floor(x / CELL), Math.floor(z / CELL));
  }

  /** A car on `lane`, `s` metres along it. */
  add(id: string, size: { length: number; width: number; wheelbase: number; bicycleSpeed?: number }, lane: number, s: number, rng: Rng,
    trip?: { route: number[]; destination: NonNullable<Driver['destination']> }, previous?: Driver): Driver {
    const d: Driver = {
      index: previous?.index ?? this.drivers.length,
      id,
      halfLength: size.length / 2,
      halfWidth: size.width / 2,
      wheelbase: size.wheelbase,
      bicycleSpeed: size.bicycleSpeed,
      seg: lane,
      s,
      route: trip?.route ?? [],
      destination: trip?.destination,
      v: 0,
      acc: 0,
      lateral: 0,
      pass: null,
      committed: null,
      wait: 0,
      blocked: 0,
      stun: 0,
      flee: 0,
      gone: false,
      state: 'drive',
      cause: 'free',
      signal: 0,
      braking: false,
      x: 0,
      z: 0,
      heading: [0, -1],
      steer: 0,
      rolled: 0,
      rng,
    };
    if (previous) this.drivers[previous.index] = d;
    else this.drivers.push(d);
    if (!trip) this.extend(d, 60);
    this.place(d);
    return d;
  }

  /** Set the next fixed itinerary on an already stopped car. */
  assign(d: Driver, route: number[], destination: NonNullable<Driver['destination']>): boolean {
    if (d.gone || d.overtake || d.v >= 0.1 || route[0] !== d.seg || d.committed !== null) return false;
    d.route = route.slice(1);
    d.destination = destination;
    d.cause = 'free';
    return true;
  }

  /**
   * A blast at (x, z): cars close by stop hard and stand still for a while. `near` lists the drivers
   * (by index) the spatial index has close to (x, z), in index order; the test is the same as ever.
   */
  blast(x: number, z: number, near: readonly number[]): void {
    const t = this.s.traffic;
    for (const i of near) {
      const d = this.drivers[i];
      if (d.stun !== Infinity && Math.hypot(d.x - x, d.z - z) < t.blastReach) d.stun = t.blastStop;
    }
  }

  /** Hit or shaken: drive away as fast as it can for `flee.time` seconds (after any stun). */
  panic(d: Driver): void {
    if (!d.gone && !d.destination) d.flee = this.s.traffic.flee.time;
  }

  /** Whether it is fleeing now (not standing stunned first). */
  fleeing(d: Driver): boolean {
    return d.flee > 0 && d.stun <= 0 && !d.gone && !d.overtake;
  }

  /** Off the road for good: it lets go of any junction it holds and nobody waits for it. */
  remove(d: Driver): void {
    d.gone = true;
    d.v = 0;
    d.acc = 0;
    d.braking = false;
    d.signal = 0;
    d.pass = null;
    d.bicycleEscape = undefined;
    this.releaseOvertake(d);
    for (const set of this.reserved.values()) set.delete(d);
    d.committed = null;
    d.clearing = undefined;
  }

  /**
   * Whether a walker may step onto a crossing now: no car is on it, and none comes that could not
   * stop before it. A walker who may, keeps the crossing for a moment (cars wait for them).
   */
  mayCross(crossing: number): boolean {
    const brake = this.s.traffic.brake;
    for (const c of this.approaching.get(crossing) ?? NONE) {
      if (c.front < 0 && c.back > 0) return false;
      if (c.front >= 0 && c.front < (c.v * c.v) / (2 * brake) + 1) return false;
    }
    this.claims.set(crossing, this.time + this.s.traffic.claim);
    return true;
  }

  /** One step: everyone decides, then everyone moves. `people` are where people (and you) stand. */
  step(dt: number, people: readonly { x: number; z: number }[], obstacles: readonly TrafficObstacle[] = []): void {
    this.time += dt;
    this.index(people, obstacles);
    const on = this.on;
    const acc = this.accs;
    on.length = 0;
    for (const d of this.drivers) if (!d.gone) on.push(d);
    acc.length = on.length;
    for (let i = 0; i < on.length; i++) acc[i] = this.decide(on[i], dt);
    for (let i = 0; i < on.length; i++) this.move(on[i], acc[i], dt);
  }

  private put(x: number, z: number, car: TrafficObstacle | null): void {
    let e = this.entries[this.entriesUsed];
    if (!e) this.entries.push((e = { x, z, car }));
    else {
      e.x = x;
      e.z = z;
      e.car = car;
    }
    this.entriesUsed++;
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    const i = cx - this.x0, j = cz - this.z0;
    let list: Entry[] | undefined;
    if (i >= 0 && i < this.cols && j >= 0 && j < this.rows) {
      list = this.cells[i * this.rows + j];
      if (!list) this.cells[i * this.rows + j] = list = [];
    } else {
      const k = key(x, z);
      list = this.far.get(k);
      if (!list) this.far.set(k, (list = []));
    }
    if (!list.length) this.filled.push(list);
    list.push(e);
  }

  private putCar(d: TrafficObstacle): void {
    for (let k = -1; k <= 1; k++)
      this.put(d.x + d.heading[0] * d.halfLength * k * 0.9, d.z + d.heading[1] * d.halfLength * k * 0.9, d);
    if (d.halfWidth > this.widest) this.widest = d.halfWidth;
  }

  private index(people: readonly { x: number; z: number }[], obstacles: readonly TrafficObstacle[]): void {
    for (const list of this.filled) list.length = 0;
    this.filled.length = 0;
    this.entriesUsed = 0;
    this.widest = 0;
    for (const p of people) this.put(p.x, p.z, null);
    for (const d of this.drivers) if (!d.gone) this.putCar(d);
    for (const obstacle of obstacles) this.putCar(obstacle);
    for (const id of this.segsFilled) this.bySeg[id].length = 0;
    this.segsFilled.length = 0;
    for (const d of this.drivers) {
      if (d.gone) continue;
      let list = this.bySeg[d.seg];
      if (!list) this.bySeg[d.seg] = list = [];
      if (!list.length) this.segsFilled.push(d.seg);
      list.push(d);
    }
    this.occupied.clear();
    for (const list of this.approachLists) list.length = 0;
    this.approachLists.length = 0;
    this.approachUsed = 0;
  }

  /** Remember that a car comes up to `crossing` (read by `mayCross`). */
  private approach(crossing: number, front: number, back: number, v: number): void {
    let rec = this.approachPool[this.approachUsed];
    if (!rec) this.approachPool.push((rec = { front, back, v }));
    else {
      rec.front = front;
      rec.back = back;
      rec.v = v;
    }
    this.approachUsed++;
    let list = this.approaching.get(crossing);
    if (!list) this.approaching.set(crossing, (list = []));
    if (!list.length) this.approachLists.push(list);
    list.push(rec);
  }

  /** Whether people stand on a crossing (or a walker keeps it). */
  private isOccupied(id: number): boolean {
    const known = this.occupied.get(id);
    if (known !== undefined) return known;
    const c = this.g.crossings[id];
    const ax = c.along[0], az = c.along[1];
    const reach = this.s.traffic.zebraReach;
    let yes = (this.claims.get(id) ?? -1) > this.time;
    const r = c.halfAcross + reach + CELL;
    for (let gx = c.centre[0] - r; gx <= c.centre[0] + r && !yes; gx += CELL)
      for (let gz = c.centre[1] - r; gz <= c.centre[1] + r && !yes; gz += CELL)
        for (const e of this.at2(gx, gz) ?? NONE) {
          if (e.car) continue;
          const rx = e.x - c.centre[0], rz = e.z - c.centre[1];
          // Along the street, and across it (rightOf(along) is [-az, ax]).
          if (Math.abs(rx * ax + rz * az) <= c.halfAlong + 0.3 && Math.abs(rx * -az + rz * ax) <= c.halfAcross + reach) {
            yes = true;
            break;
          }
        }
    this.occupied.set(id, yes);
    return yes;
  }

  /** Make sure the route reaches at least `room` metres past the current segment. */
  private extend(d: Driver, room: number): void {
    const segs = this.g.segments;
    let ahead = d.route.reduce((sum, id) => sum + segs[id].length, 0);
    while (ahead < room) {
      const last = segs[d.route.length ? d.route[d.route.length - 1] : d.seg];
      const choice = last.kind === 'lane' ? this.choose(d, last) : last.next[0];
      if (choice === undefined) break;
      d.route.push(choice);
      ahead += segs[choice].length;
    }
  }

  /** Which way at the end of a lane: straight on more likely than each turn. */
  private choose(d: Driver, lane: Segment): number | undefined {
    const links = d.bicycleSpeed === undefined
      ? lane.next.filter(id => !this.g.segments[id].bicycleOnly)
      : lane.next.filter(id => this.g.segments[this.g.segments[id].next[0]].bicycleLane === undefined);
    if (!links.length) return undefined;
    const w = (id: number) => (this.g.segments[id].turn === 'straight' ? this.s.traffic.straightWeight : 1);
    let pick = d.rng.next() * links.reduce((sum, id) => sum + w(id), 0);
    return links.find((id) => (pick -= w(id)) < 0) ?? links[links.length - 1];
  }

  /** The acceleration a driver chooses now. */
  private decide(d: Driver, dt: number): number {
    const t = this.s.traffic;
    const segs = this.g.segments;
    const v = d.v;
    this.planOvertake(d);
    // Finish yielding and returning before a shaken driver can flee.
    const fleeing = this.fleeing(d);
    if (fleeing) d.flee -= dt;
    const escape = d.bicycleEscape;
    const bicycleLimit = escape && escape.remaining > 0 ? escape.speed : d.bicycleSpeed;
    if (escape) {
      escape.remaining -= dt;
      if (escape.remaining <= 0) d.bicycleEscape = undefined;
    }
    // Fleeing: flat out on a lane and straight over a junction (no caution), a bend taken `flee.turn` times as fast as usual.
    // A service vehicle on a call: the same, up to `service.speed`, but it stops for junctions and crossings like anyone.
    const limit = (seg: Segment) => {
      if (fleeing) return seg.limit >= t.maxSpeed - 0.01 || (seg.kind === 'link' && seg.turn === 'straight') ? t.flee.speed : seg.limit * t.flee.turn;
      if (d.rush && seg.kind !== 'link' && seg.limit >= t.maxSpeed - 0.01) return t.service.speed;
      if (d.rush && seg.kind === 'link') return seg.limit * t.service.turn;
      return Math.min(seg.limit, bicycleLimit ?? Infinity);
    };
    const look = t.lookAhead + (v * v) / (2 * t.brake) + d.halfLength;
    if (!d.destination) this.extend(d, look + 20);
    const path = this.path;
    path.length = 0;
    path.push(d.seg);
    for (const id of d.route) path.push(id);
    let best = 0;
    let cause = 'free';
    let personAhead = Infinity;
    // The braking term of the most pressing obstacle (the driving model adds it to the free-road term).
    const take = (a: number, why: string) => {
      if (a < best) {
        best = a;
        cause = why;
      }
    };
    const idm = (gap: number, vObs: number, gapMin: number, T: number) => {
      const sStar = gapMin + Math.max(0, v * T + (v * (v - vObs)) / (2 * Math.sqrt(t.accel * t.brake)));
      return -t.accel * (sStar / Math.max(gap, 0.05)) ** 2;
    };

    // How fast it may go: this segment's limit, and slow enough for what lies ahead.
    let v0 = limit(segs[d.seg]);
    const goal = d.destination;
    if (goal && !d.route.length && d.seg === goal.lane) {
      const remaining = goal.s - d.s;
      if (remaining <= 0) return -t.emergency;
      v0 = Math.min(v0, Math.sqrt(2 * t.brake * remaining));
    }
    if (d.pass) v0 = Math.min(v0, t.passSpeed);
    if (d.overtake) {
      const { phase, bicycle } = d.overtake;
      v0 = Math.min(v0, phase === 'out' ? bicycle.v : t.bicyclePass.speed);
    }
    let off = -d.s;
    let reach = 0;
    for (let k = 0; k < path.length; k++) {
      const seg = segs[path[k]];
      if (k > 0) {
        const room = Math.max(0, off - d.halfLength);
        // Fleeing, it leaves braking for a bend to the last moment.
        const allowed = Math.sqrt(limit(seg) ** 2 + 2 * (fleeing ? t.emergency : t.brake) * room);
        if (allowed < v0) v0 = allowed;
        // A vehicle waiting behind a zebra must not hold competing turns at a track junction.
        if (!fleeing && seg.kind === 'link' && this.g.junctions.get(seg.node)?.hasCycleTracks &&
          seg.crossings.some(h => h.s0 < seg.length / 2 && this.isOccupied(h.crossing))) {
          if (d.committed === seg.id) {
            this.reserved.get(seg.node)?.delete(d);
            d.committed = null;
          }
          take(idm(off - d.halfLength - t.stopRoom, 0, 0.05, 0), 'crossing');
          reach = off;
          break;
        }
        // A junction it may not enter yet: stop at the line (and look no further).
        if (seg.kind === 'link' && seg.junction && d.committed !== seg.id) {
          const stop = off - d.halfLength - t.stopRoom;
          // Fleeing, it goes whatever comes (the others see it hold its way and wait). It holds one
          // junction at a time: a later one it takes once it is through this one.
          if (fleeing && d.committed !== null) {
            // Nothing to brake for.
          } else if (fleeing || (stop <= t.decideAt + (v * v) / (2 * t.brake) && this.enter(d, seg))) {
            d.committed = seg.id;
            this.hold(seg.node).add(d);
          } else {
            take(idm(stop, 0, 0.05, 0), 'junction');
            reach = off;
            break;
          }
        }
      }
      // Crossings with people on them: stop a metre before.
      for (const h of seg.crossings) {
        const start = off + h.s0;
        const end = off + h.s1;
        const front = start - d.halfLength;
        if (front > look) continue;
        this.approach(h.crossing, front, end + d.halfLength, v);
        if (!fleeing && front > -0.3 && this.isOccupied(h.crossing)) take(idm(front - 1, 0, 0.05, 0.6), 'crossing');
      }
      off += seg.length;
      reach = off;
      if (off > look) break;
    }
    const free = (fleeing ? t.flee.accel : d.rush ? t.service.accel : t.accel) * (1 - (v / Math.max(v0, 0.1)) ** 4);

    // Cars and people in the lane ahead.
    const end = Math.min(look, reach);
    let k = 0;
    let base = -d.s;
    let piece = 1;
    const at = this.at;
    // Nothing further than this from a sample point can count (along or to the side), so cells
    // beyond it are skipped; the cells that are looked at, and their order, stay the same.
    const side0 = d.halfWidth + Math.max(0.5, this.widest - 0.15);
    const near = Math.sqrt(SAMPLE_ALONG * SAMPLE_ALONG + side0 * side0) + 1e-6;
    for (let dd = d.halfLength * 0.5; dd <= end; dd += 1.5) {
      while (k < path.length - 1 && dd > base + segs[path[k]].length) {
        base += segs[path[k++]].length;
        piece = 1;
      }
      piece = sampleAt(segs[path[k]], dd - base, at, piece, this.bends[path[k]]);
      const hx = at[2], hz = at[3];
      // rightOf(heading) is [-hz, hx].
      const lat = k === 0 ? d.lateral : 0;
      const px = at[0] + -hz * lat;
      const pz = at[1] + hx * lat;
      const lowX = Math.floor((px - near) / CELL), highX = Math.floor((px + near) / CELL);
      const lowZ = Math.floor((pz - near) / CELL), highZ = Math.floor((pz + near) / CELL);
      for (let gx = -1; gx <= 1; gx++) {
        const cx = Math.floor((px + gx * CELL) / CELL);
        if (cx < lowX || cx > highX) continue;
        for (let gz = -1; gz <= 1; gz++) {
          const cz = Math.floor((pz + gz * CELL) / CELL);
          if (cz < lowZ || cz > highZ) continue;
          const list = this.cell(cx, cz);
          if (!list) continue;
          for (let n = 0; n < list.length; n++) {
            const e = list[n];
            if (e.car === d) continue;
            const rx = e.x - px, rz = e.z - pz;
            const along = rx * hx + rz * hz;
            if (Math.abs(along) > SAMPLE_ALONG) continue;
            const side = Math.abs(rx * -hz + rz * hx);
            if (e.car) {
              if (side > d.halfWidth + e.car.halfWidth - 0.15) continue;
              const gap = dd + along - d.halfLength;
              if (gap < -d.halfLength) continue;
              take(idm(gap, Math.max(0, e.car.v * (e.car.heading[0] * hx + e.car.heading[1] * hz)), t.gapStop, t.gapTime), 'car');
            } else {
              if (fleeing || side > d.halfWidth + 0.5) continue;
              const gap = dd + along - d.halfLength - 0.3;
              if (gap < -0.5) continue;
              personAhead = Math.min(personAhead, gap);
              take(idm(gap, 0, t.personRoom, 0.6), 'person');
            }
          }
        }
      }
    }

    // What it brakes for: the most pressing obstacle when that holds it back, else a bend ahead, else nothing.
    const held = best < -0.3 || free + best < 0.05;
    d.cause = held && cause !== 'free' ? cause : v0 < limit(segs[d.seg]) - 0.01 && free < 0.5 ? 'turn' : 'free';
    cause = d.cause;
    if (cause === 'person' && v < 0.2) d.blocked += dt;
    else if (cause !== 'person') d.blocked = 0;
    if (d.blocked >= t.passAfter && !d.pass && !d.overtake && !fleeing && !d.destination && d.bicycleSpeed === undefined) this.tryPass(d, personAhead);
    const stunned = d.stun > 0;
    if (stunned) d.stun -= dt;
    if (d.overtake?.phase === 'abort') d.cause = 'abort-pass';
    if (stunned || d.overtake?.phase === 'abort') return -t.emergency;
    return Math.max(-t.emergency, Math.min(fleeing ? t.flee.accel : d.rush ? t.service.accel : t.accel, free + best));
  }

  private hold(node: string): Set<Driver> {
    let set = this.reserved.get(node);
    if (!set) this.reserved.set(node, (set = new Set()));
    return set;
  }

  private conflict(a: number, b: number): boolean {
    const j = this.g.junctions.get(this.g.segments[a].node);
    return !!j && j.conflicts.has(`${Math.min(a, b)} ${Math.max(a, b)}`);
  }

  /** Whether `d` may drive into the junction along `link` now. */
  private enter(d: Driver, link: Segment): boolean {
    const t = this.s.traffic;
    const segs = this.g.segments;
    for (const x of this.reserved.get(link.node) ?? []) {
      if (x === d) continue;
      const held = x.clearing ?? x.committed;
      if (held !== null && (this.conflict(link.id, held) || (link.bicycleMerge && link.id === held))) return false;
    }
    // Room on the other side, so it does not end up standing in the junction.
    for (const x of this.bySeg[link.next[0]] ?? NONE) {
      if (x.s - x.halfLength < d.halfLength * 2 + t.gapStop + (link.bicycleMerge ? d.v * t.gapTime : 0)
        && (link.bicycleMerge || x.v < 2)) return false;
    }
    const junction = this.g.junctions.get(link.node)!;
    const blockers: Driver[] = [];
    const lane = segs[link.from];
    for (const id of junction.links) {
      const other = segs[id];
      if (other.from === link.from || !this.conflict(link.id, id)) continue;
      // The first car on that lane, if it is close and means to take this link.
      const queue = this.bySeg[other.from];
      if (!queue?.length) continue;
      const x = queue.reduce((a, b) => (b.s > a.s ? b : a));
      if (x === d || x.route[0] !== id || x.committed === id) continue;
      const otherLane = segs[other.from];
      if (otherLane.length - x.s - x.halfLength > t.arriving) continue;
      // A bicycle entering a shared lane yields to moving traffic already approaching that exit.
      if (link.bicycleMerge && other.next[0] === link.next[0] && x.bicycleSpeed === undefined && x.v >= 0.3) return false;
      if (!this.hasPriority(x, other, d, link, lane, otherLane)) continue;
      // Standing still for something else (people, a blast): it does not hold anyone up.
      if (x.v < 0.3 && x.state !== 'yield') continue;
      blockers.push(x);
    }
    if (!blockers.length) return true;
    // Everyone waits for everyone: the one who waited longest goes.
    return d.wait >= t.deadlockAfter && blockers.every((x) => x.v < 0.3 && x.state === 'yield' && (d.wait > x.wait + 1e-6 || (Math.abs(d.wait - x.wait) <= 1e-6 && d.index < x.index)));
  }

  /** Whether x (coming along `xLink`) goes before d (along `dLink`). */
  private hasPriority(x: Driver, xLink: Segment, d: Driver, dLink: Segment, dLane: Segment, xLane: Segment): boolean {
    const n = dLane.pts.length;
    const hd: Point = [dLane.pts[n - 1][0] - dLane.pts[n - 2][0], dLane.pts[n - 1][1] - dLane.pts[n - 2][1]];
    const m = xLane.pts.length;
    // From the junction towards where x comes from.
    const rx: Point = [xLane.pts[m - 2][0] - xLane.pts[m - 1][0], xLane.pts[m - 2][1] - xLane.pts[m - 1][1]];
    const l = Math.hypot(...hd) * Math.hypot(...rx) || 1;
    const side = dot(rx, rightOf(hd)) / l;
    if (side > 0.35) return true;
    if (side < -0.35) return false;
    // Coming from the other way: turning left gives way.
    if (dLink.turn === 'left' && xLink.turn !== 'left') return true;
    if (xLink.turn === 'left' && dLink.turn !== 'left') return false;
    return x.index < d.index;
  }

  /** Pass someone standing in the lane, over in the other lane, when that is free. */
  private tryPass(d: Driver, personGap: number): void {
    const t = this.s.traffic;
    const seg = this.g.segments[d.seg];
    if (seg.kind !== 'lane' || this.passing.has(seg.street) || !Number.isFinite(personGap)) return;
    const at = d.s + d.halfLength + personGap + 0.3;
    if (at + d.halfLength + 12 > seg.length) return;
    const other = this.g.segments[seg.reverse];
    for (const x of this.bySeg[seg.reverse] ?? NONE) {
      const mine = other.length - x.s;
      if (mine > d.s - 5 && mine < at + t.passClear) return;
    }
    d.pass = { until: at + d.halfLength + 3 };
  }

  private releaseOvertake(d: Driver): void {
    if (!d.overtake) return;
    this.passing.delete(this.g.segments[d.seg].street);
    d.overtake = undefined;
  }

  /** Test a rectangle along a straight lane against the same local index used for following. */
  private passSpace(d: Driver, from: number, to: number, left: number, right: number, except?: Driver): boolean {
    const lane = this.g.segments[d.seg];
    const { p, d: forward } = pointAt(lane, d.s);
    const across = rightOf(forward);
    const x0 = p[0] + from * forward[0], x1 = p[0] + to * forward[0];
    const z0 = p[1] + from * forward[1], z1 = p[1] + to * forward[1];
    const reach = Math.max(Math.abs(left), Math.abs(right)) + CELL;
    for (let x = Math.min(x0, x1) - reach; x <= Math.max(x0, x1) + reach; x += CELL) {
      for (let z = Math.min(z0, z1) - reach; z <= Math.max(z0, z1) + reach; z += CELL) {
        for (const e of this.at2(x, z) ?? NONE) {
          const car = e.car;
          if (car === d || (except && car === except)) continue;
          const rel: Point = [(car?.x ?? e.x) - p[0], (car?.z ?? e.z) - p[1]];
          const longitudinal = dot(rel, forward), lateral = dot(rel, across);
          const radius = (axis: Point) => car
            ? Math.abs(dot(car.heading, axis)) * car.halfLength + Math.abs(dot(rightOf(car.heading), axis)) * car.halfWidth
            : this.s.traffic.bicyclePass.edgeRoom;
          const depth = radius(forward), width = radius(across);
          if (longitudinal + depth > from && longitudinal - depth < to && lateral + width > left && lateral - width < right) return false;
        }
      }
    }
    return true;
  }

  private planOvertake(d: Driver): void {
    if (d.bicycleSpeed !== undefined) return;
    const t = this.s.traffic;
    const rules = t.bicyclePass;
    const lane = this.g.segments[d.seg];
    const pass = d.overtake;
    const opposite = -2 * t.laneOffset;
    const speed = Math.min(lane.limit, rules.speed);
    if (!pass && (d.pass || d.stun > 0 || this.fleeing(d) || lane.kind !== 'lane' ||
      lane.bicycleLane !== undefined || this.passing.has(lane.street))) return;
    const bicycle = pass?.bicycle ?? this.bySeg[d.seg]?.reduce<Driver | undefined>((first, driver) =>
      driver.s > d.s && (!first || driver.s < first.s) ? driver : first, undefined);
    if (!bicycle || bicycle.bicycleSpeed === undefined) return;
    const gap = bicycle.s - d.s;
    const length = bicycle.halfLength + d.halfLength;
    const returnGap = t.gapStop + bicycle.v * rules.returnTime;
    const ownLaneFree = () => this.passSpace(d, -d.halfLength - returnGap, d.halfLength + returnGap,
      -d.halfWidth, d.halfWidth);
    const bicycleClear = bicycle.gone || bicycle.seg !== d.seg || gap <= -length - returnGap;
    const bicycleTop = bicycle.bicycleEscape?.speed ?? bicycle.bicycleSpeed;
    if (pass && pass.phase !== 'abort' && (pass.phase === 'return' || bicycleClear) && ownLaneFree()) {
      pass.phase = 'return';
      pass.target = 0;
      return;
    }
    if (pass?.phase === 'abort' || pass?.phase === 'return') {
      pass.phase = 'abort';
      pass.target = ownLaneFree() ? 0 : d.lateral;
      return;
    }
    const sideRoom = -opposite - bicycle.halfWidth - d.halfWidth - rules.sideRoom;
    if (!pass && (d.cause !== 'car' || gap > rules.followRange || gap < length + t.gapStop ||
      d.v > bicycle.v + t.accel || sideRoom < 0 || t.laneOffset + d.halfWidth + rules.edgeRoom > KERB_OFFSET ||
      speed <= bicycleTop)) return;
    const shiftTime = (Math.abs(opposite - d.lateral) - opposite) / rules.lateralSpeed;
    const relative = Math.max(Number.EPSILON, speed - bicycleTop);
    const duration = shiftTime + Math.max(0, gap + length + returnGap) / relative + Math.max(0, speed - d.v) / t.accel;
    const finish = speed * duration + d.halfLength + rules.junctionRoom;
    const end = Math.min(lane.length, d.destination?.lane === d.seg ? d.destination.s : Infinity);
    // Leave sight distance beyond the return point for a vehicle entering at the far junction.
    const sight = lane.limit * (shiftTime + d.v / t.emergency);
    const room = d.s - d.halfLength > rules.junctionRoom && d.s + finish < end && d.s + finish + sight < lane.length &&
      !lane.crossings.some(c => c.s1 >= d.s - d.halfLength && c.s0 <= d.s + finish);
    const oncoming = (this.bySeg[lane.reverse] ?? NONE).some(other => {
      const front = (d.x - other.x) * -d.heading[0] + (d.z - other.z) * -d.heading[1] - other.halfLength;
      const top = Math.max(other.v, this.fleeing(other) ? t.flee.speed : lane.limit);
      const advance = other.v > 0 ? Math.min(top * duration, other.v * duration + t.accel * duration ** 2 / 2) : 0;
      return front > -d.halfLength && front < finish + advance;
    });
    const clear = room && !oncoming && this.passSpace(d, -d.halfLength, finish,
      opposite - d.halfWidth, d.halfWidth, bicycle);
    if (!clear || (pass && (d.stun > 0 || d.flee > 0))) {
      if (pass) {
        pass.phase = 'abort';
        pass.target = ownLaneFree() ? 0 : d.lateral;
      }
      return;
    }
    if (!pass) {
      this.passing.set(lane.street, d);
      d.overtake = { bicycle, phase: 'out', target: opposite };
    } else if (-d.lateral >= -opposite - sideRoom) {
      pass.phase = 'alongside';
    }
  }

  private move(d: Driver, acc: number, dt: number): void {
    const t = this.s.traffic;
    const segs = this.g.segments;
    d.acc = acc;
    d.v = Math.max(0, d.v + acc * dt);
    // Braking at a crawl: stand still (the model alone only creeps up to a stop).
    if (acc < 0 && d.v < 0.15) d.v = 0;
    let ds = d.v * dt;
    if (d.overtake) {
      const room = Math.max(0, segs[d.seg].length - d.s - d.halfLength - t.bicyclePass.junctionRoom);
      if (ds >= room) {
        ds = room;
        d.v = 0;
        d.overtake.phase = 'abort';
      }
    }
    d.s += ds;
    d.rolled += ds;
    while (d.s > segs[d.seg].length) {
      const next = d.route[0];
      const nextSeg = next !== undefined ? segs[next] : null;
      if (!nextSeg || (nextSeg.kind === 'link' && nextSeg.junction && d.committed !== next)) {
        d.s = segs[d.seg].length;
        d.v = 0;
        break;
      }
      const leaving = segs[d.seg];
      if (leaving.kind === 'link' && d.committed === leaving.id) {
        if (this.g.junctions.get(leaving.node)?.hasCycleTracks) d.clearing = leaving.id;
        else this.reserved.get(leaving.node)?.delete(d);
        d.committed = null;
      }
      d.s -= leaving.length;
      d.seg = d.route.shift()!;
      if (segs[d.seg].kind === 'link') d.pass = null;
    }
    if (d.clearing !== undefined && d.s >= d.halfLength) {
      this.reserved.get(segs[d.clearing].node)?.delete(d);
      d.clearing = undefined;
    }
    if (d.destination && !d.route.length && d.seg === d.destination.lane && d.s >= d.destination.s) {
      d.s = d.destination.s;
      d.v = 0;
      d.cause = 'destination';
    }
    // Passing: out into the other lane, back in once past.
    const target = d.overtake?.target ?? (d.pass && d.s < d.pass.until && segs[d.seg].kind === 'lane' ? -2 * t.laneOffset : 0);
    if (d.pass && target === 0 && Math.abs(d.lateral) < 0.05) d.pass = null;
    const shift = Math.sign(target - d.lateral) * Math.min(Math.abs(target - d.lateral), (d.overtake ? t.bicyclePass.lateralSpeed : 1.2) * dt);
    d.lateral += shift;
    if (d.overtake && target === 0 && d.lateral === 0) this.releaseOvertake(d);

    d.wait = d.v < 0.1 ? d.wait + dt : 0;
    d.state = d.overtake ? 'pass' : d.stun > 0 ? 'stunned' : this.fleeing(d) ? 'flee' : d.pass ? 'pass' : d.cause === 'junction' && d.v < 0.5 ? 'yield' : d.v < 0.1 ? 'stopped' : 'drive';
    d.braking = acc < -0.5 || d.v < 0.05;
    // Indicators: before and through a turn, and when pulling out to pass.
    d.signal = 0;
    if (this.fleeing(d)) {
      // No time for indicators.
    } else if (shift < 0) d.signal = -1;
    else if (shift > 0) d.signal = 1;
    else {
      let off = -d.s;
      for (let j = -1; j < d.route.length; j++) {
        const seg = segs[j < 0 ? d.seg : d.route[j]];
        if (off > t.signalAhead) break;
        if (seg.kind === 'link' && seg.turn !== 'straight' && off + seg.length > 0) {
          d.signal = seg.turn === 'left' ? -1 : 1;
          break;
        }
        off += seg.length;
      }
    }
    const before = d.heading;
    this.place(d);
    // Front wheels follow the curve: turn rate per metre times the wheelbase.
    if (ds > 1e-4) {
      const turn = Math.atan2(before[0] * d.heading[1] - before[1] * d.heading[0], dot(before, d.heading));
      const want = Math.atan((d.wheelbase * turn) / ds);
      d.steer += (want - d.steer) * Math.min(1, dt * 8);
    }
  }

  private place(d: Driver): void {
    const at = this.at;
    sampleAt(this.g.segments[d.seg], d.s, at, 1, this.bends[d.seg]);
    // rightOf(heading) is [-hz, hx]. The heading is a new array: callers keep the old one.
    d.x = at[0] + -at[3] * d.lateral;
    d.z = at[1] + at[2] * d.lateral;
    d.heading = [at[2], at[3]];
  }
}
