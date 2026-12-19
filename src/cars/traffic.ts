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
import { pointAt, rightOf, type LaneGraph, type Segment } from './lanes';
import type { CarSettings } from './settings';

export type DriverState = 'drive' | 'yield' | 'stopped' | 'pass' | 'stunned' | 'flee';

export interface Driver {
  index: number;
  id: string;
  halfLength: number;
  halfWidth: number;
  wheelbase: number;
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
  /** The junction link it may drive (it holds that way through the junction). */
  committed: number | null;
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

const CELL = 4;
const key = (x: number, z: number) => (Math.floor(x / CELL) + 5000) * 10000 + Math.floor(z / CELL) + 5000;
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];

export class Traffic {
  readonly drivers: Driver[] = [];
  time = 0;
  /** Drivers holding a way through each junction. */
  private readonly reserved = new Map<string, Set<Driver>>();
  /** Until when a walker keeps each crossing. */
  private readonly claims = new Map<number, number>();
  /** Cars coming up to each crossing in the last step: distance from the car's front to the crossing, from its back past it, speed. */
  private approaching = new Map<number, { front: number; back: number; v: number }[]>();
  private readonly grid = new Map<number, Entry[]>();
  private bySeg = new Map<number, Driver[]>();
  private occupied = new Map<number, boolean>();

  constructor(
    readonly g: LaneGraph,
    readonly s: CarSettings,
  ) {}

  /** A car on `lane`, `s` metres along it. */
  add(id: string, size: { length: number; width: number; wheelbase: number }, lane: number, s: number, rng: Rng,
    trip?: { route: number[]; destination: NonNullable<Driver['destination']> }, previous?: Driver): Driver {
    const d: Driver = {
      index: previous?.index ?? this.drivers.length,
      id,
      halfLength: size.length / 2,
      halfWidth: size.width / 2,
      wheelbase: size.wheelbase,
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
    if (d.gone || d.v >= 0.1 || route[0] !== d.seg || d.committed !== null) return false;
    d.route = route.slice(1);
    d.destination = destination;
    d.cause = 'free';
    return true;
  }

  /** A blast at (x, z): cars close by stop hard and stand still for a while. */
  blast(x: number, z: number): void {
    const t = this.s.traffic;
    for (const d of this.drivers) {
      if (d.stun !== Infinity && Math.hypot(d.x - x, d.z - z) < t.blastReach) d.stun = t.blastStop;
    }
  }

  /** Hit or shaken: drive away as fast as it can for `flee.time` seconds (after any stun). */
  panic(d: Driver): void {
    if (!d.gone && !d.destination) d.flee = this.s.traffic.flee.time;
  }

  /** Whether it is fleeing now (not standing stunned first). */
  fleeing(d: Driver): boolean {
    return d.flee > 0 && d.stun <= 0 && !d.gone;
  }

  /** Off the road for good: it lets go of any junction it holds and nobody waits for it. */
  remove(d: Driver): void {
    d.gone = true;
    d.v = 0;
    d.acc = 0;
    d.braking = false;
    d.signal = 0;
    d.pass = null;
    for (const set of this.reserved.values()) set.delete(d);
    d.committed = null;
  }

  /**
   * Whether a walker may step onto a crossing now: no car is on it, and none comes that could not
   * stop before it. A walker who may, keeps the crossing for a moment (cars wait for them).
   */
  mayCross(crossing: number): boolean {
    const brake = this.s.traffic.brake;
    for (const c of this.approaching.get(crossing) ?? []) {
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
    const on = this.drivers.filter((d) => !d.gone);
    const acc = on.map((d) => this.decide(d, dt));
    on.forEach((d, i) => this.move(d, acc[i], dt));
  }

  private index(people: readonly { x: number; z: number }[], obstacles: readonly TrafficObstacle[]): void {
    this.grid.clear();
    const put = (e: Entry) => {
      const k = key(e.x, e.z);
      const list = this.grid.get(k);
      if (list) list.push(e);
      else this.grid.set(k, [e]);
    };
    for (const p of people) put({ x: p.x, z: p.z, car: null });
    const addCar = (d: TrafficObstacle) => {
      for (const k of [-1, 0, 1])
        put({ x: d.x + d.heading[0] * d.halfLength * k * 0.9, z: d.z + d.heading[1] * d.halfLength * k * 0.9, car: d });
    };
    for (const d of this.drivers) if (!d.gone) addCar(d);
    for (const obstacle of obstacles) addCar(obstacle);
    this.bySeg = new Map();
    for (const d of this.drivers) {
      if (d.gone) continue;
      const list = this.bySeg.get(d.seg);
      if (list) list.push(d);
      else this.bySeg.set(d.seg, [d]);
    }
    this.occupied.clear();
    this.approaching = new Map();
  }

  /** Whether people stand on a crossing (or a walker keeps it). */
  private isOccupied(id: number): boolean {
    const known = this.occupied.get(id);
    if (known !== undefined) return known;
    const c = this.g.crossings[id];
    const across = rightOf(c.along);
    const reach = this.s.traffic.zebraReach;
    let yes = (this.claims.get(id) ?? -1) > this.time;
    const r = c.halfAcross + reach + CELL;
    for (let gx = c.centre[0] - r; gx <= c.centre[0] + r && !yes; gx += CELL)
      for (let gz = c.centre[1] - r; gz <= c.centre[1] + r && !yes; gz += CELL)
        for (const e of this.grid.get(key(gx, gz)) ?? []) {
          if (e.car) continue;
          const rel: Point = [e.x - c.centre[0], e.z - c.centre[1]];
          if (Math.abs(dot(rel, c.along)) <= c.halfAlong + 0.3 && Math.abs(dot(rel, across)) <= c.halfAcross + reach) {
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
    const links = lane.next;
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
    const fleeing = this.fleeing(d);
    if (fleeing) d.flee -= dt;
    // Fleeing: flat out on a lane and straight over a junction (no caution), a bend taken `flee.turn` times as fast as usual.
    const limit = (seg: Segment) =>
      !fleeing ? seg.limit : seg.limit >= t.maxSpeed - 0.01 || (seg.kind === 'link' && seg.turn === 'straight') ? t.flee.speed : seg.limit * t.flee.turn;
    const look = t.lookAhead + (v * v) / (2 * t.brake) + d.halfLength;
    if (!d.destination) this.extend(d, look + 20);
    const path = [d.seg, ...d.route];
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
    let off = -d.s;
    let reach = 0;
    for (let k = 0; k < path.length; k++) {
      const seg = segs[path[k]];
      if (k > 0) {
        const room = Math.max(0, off - d.halfLength);
        // Fleeing, it leaves braking for a bend to the last moment.
        const allowed = Math.sqrt(limit(seg) ** 2 + 2 * (fleeing ? t.emergency : t.brake) * room);
        if (allowed < v0) v0 = allowed;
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
        const list = this.approaching.get(h.crossing);
        const rec = { front, back: end + d.halfLength, v };
        if (list) list.push(rec);
        else this.approaching.set(h.crossing, [rec]);
        if (!fleeing && front > -0.3 && this.isOccupied(h.crossing)) take(idm(front - 1, 0, 0.05, 0.6), 'crossing');
      }
      off += seg.length;
      reach = off;
      if (off > look) break;
    }
    const free = (fleeing ? t.flee.accel : t.accel) * (1 - (v / Math.max(v0, 0.1)) ** 4);

    // Cars and people in the lane ahead.
    const end = Math.min(look, reach);
    let k = 0;
    let base = -d.s;
    for (let dd = d.halfLength * 0.5; dd <= end; dd += 1.5) {
      while (k < path.length - 1 && dd > base + segs[path[k]].length) base += segs[path[k++]].length;
      const at = pointAt(segs[path[k]], dd - base);
      const h = at.d;
      const r = rightOf(h);
      const lat = k === 0 ? d.lateral : 0;
      const px = at.p[0] + r[0] * lat;
      const pz = at.p[1] + r[1] * lat;
      for (let gx = -1; gx <= 1; gx++)
        for (let gz = -1; gz <= 1; gz++)
          for (const e of this.grid.get(key(px + gx * CELL, pz + gz * CELL)) ?? []) {
            if (e.car === d) continue;
            const rel: Point = [e.x - px, e.z - pz];
            const along = dot(rel, h);
            if (Math.abs(along) > 0.76) continue;
            const side = Math.abs(dot(rel, r));
            if (e.car) {
              if (side > d.halfWidth + e.car.halfWidth - 0.15) continue;
              const gap = dd + along - d.halfLength;
              if (gap < -d.halfLength) continue;
              take(idm(gap, Math.max(0, e.car.v * dot(e.car.heading, h)), t.gapStop, t.gapTime), 'car');
            } else {
              if (fleeing || side > d.halfWidth + 0.5) continue;
              const gap = dd + along - d.halfLength - 0.3;
              if (gap < -0.5) continue;
              personAhead = Math.min(personAhead, gap);
              take(idm(gap, 0, t.personRoom, 0.6), 'person');
            }
          }
    }

    // What it brakes for: the most pressing obstacle when that holds it back, else a bend ahead, else nothing.
    const held = best < -0.3 || free + best < 0.05;
    d.cause = held && cause !== 'free' ? cause : v0 < limit(segs[d.seg]) - 0.01 && free < 0.5 ? 'turn' : 'free';
    cause = d.cause;
    if (cause === 'person' && v < 0.2) d.blocked += dt;
    else if (cause !== 'person') d.blocked = 0;
    if (d.blocked >= t.passAfter && !d.pass && !fleeing && !d.destination) this.tryPass(d, personAhead);
    if (d.stun > 0) {
      d.stun -= dt;
      return -t.emergency;
    }
    return Math.max(-t.emergency, Math.min(fleeing ? t.flee.accel : t.accel, free + best));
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
    for (const x of this.reserved.get(link.node) ?? []) if (x !== d && x.committed !== null && this.conflict(link.id, x.committed)) return false;
    // Room on the other side, so it does not end up standing in the junction.
    for (const x of this.bySeg.get(link.next[0]) ?? []) if (x.s - x.halfLength < d.halfLength * 2 + t.gapStop && x.v < 2) return false;
    const junction = this.g.junctions.get(link.node)!;
    const blockers: Driver[] = [];
    const lane = segs[link.from];
    for (const id of junction.links) {
      const other = segs[id];
      if (other.from === link.from || !this.conflict(link.id, id)) continue;
      // The first car on that lane, if it is close and means to take this link.
      const queue = this.bySeg.get(other.from);
      if (!queue) continue;
      const x = queue.reduce((a, b) => (b.s > a.s ? b : a));
      if (x === d || x.route[0] !== id || x.committed === id) continue;
      const otherLane = segs[other.from];
      if (otherLane.length - x.s - x.halfLength > t.arriving) continue;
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
    if (seg.kind !== 'lane' || !Number.isFinite(personGap)) return;
    const at = d.s + d.halfLength + personGap + 0.3;
    if (at + d.halfLength + 12 > seg.length) return;
    const other = this.g.segments[seg.reverse];
    for (const x of this.bySeg.get(seg.reverse) ?? []) {
      const mine = other.length - x.s;
      if (mine > d.s - 5 && mine < at + t.passClear) return;
    }
    d.pass = { until: at + d.halfLength + 3 };
  }

  private move(d: Driver, acc: number, dt: number): void {
    const t = this.s.traffic;
    const segs = this.g.segments;
    d.acc = acc;
    d.v = Math.max(0, d.v + acc * dt);
    // Braking at a crawl: stand still (the model alone only creeps up to a stop).
    if (acc < 0 && d.v < 0.15) d.v = 0;
    const ds = d.v * dt;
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
        this.reserved.get(leaving.node)?.delete(d);
        d.committed = null;
      }
      d.s -= leaving.length;
      d.seg = d.route.shift()!;
      if (segs[d.seg].kind === 'link') d.pass = null;
    }
    if (d.destination && !d.route.length && d.seg === d.destination.lane && d.s >= d.destination.s) {
      d.s = d.destination.s;
      d.v = 0;
      d.cause = 'destination';
    }
    // Passing: out into the other lane, back in once past.
    const target = d.pass && d.s < d.pass.until && segs[d.seg].kind === 'lane' ? -2 * t.laneOffset : 0;
    if (d.pass && target === 0 && Math.abs(d.lateral) < 0.05) d.pass = null;
    const shift = Math.sign(target - d.lateral) * Math.min(Math.abs(target - d.lateral), 1.2 * dt);
    d.lateral += shift;

    d.wait = d.v < 0.1 ? d.wait + dt : 0;
    d.state = d.stun > 0 ? 'stunned' : this.fleeing(d) ? 'flee' : d.pass ? 'pass' : d.cause === 'junction' && d.v < 0.5 ? 'yield' : d.v < 0.1 ? 'stopped' : 'drive';
    d.braking = acc < -0.5 || d.v < 0.05;
    // Indicators: before and through a turn, and when pulling out to pass.
    d.signal = 0;
    if (this.fleeing(d)) {
      // No time for indicators.
    } else if (shift < 0) d.signal = -1;
    else if (shift > 0) d.signal = 1;
    else {
      let off = -d.s;
      for (const id of [d.seg, ...d.route]) {
        const seg = segs[id];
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
    const at = pointAt(this.g.segments[d.seg], d.s);
    const r = rightOf(at.d);
    d.x = at.p[0] + r[0] * d.lateral;
    d.z = at.p[1] + r[1] * d.lateral;
    d.heading = at.d;
  }
}
