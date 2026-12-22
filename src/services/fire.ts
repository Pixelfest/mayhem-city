import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { ClearRoutes, type Work } from '../cars/clearRoutes';
import { garageExitPath, laneAtFrontage, minimumTurnRadius, nearbyLanePositions, pointAt, type LanePosition, type Segment } from '../cars/lanes';
import type { Car, CarsModule } from '../cars/carsModule';
import type { BuildingsModule } from '../buildings/buildingsModule';
import type { ServiceStall } from '../buildings/plan';
import type { GameModule } from '../core/module';
import type { Point } from '../core/geometry2d';
import type { World } from '../core/world';
import { groupFires } from '../fire/dispatch';
import type { IncidentRegistry, FireSource } from '../incidents/registry';
import { FIRE_SETTINGS } from '../fire/settings';
import { WaterStream } from '../fire/waterStream';

/** Where a search plans from: the engine's place on the road, or the road end of its bay. */
interface Departure {
  merge: LanePosition;
  path?: Segment;
  routes: ClearRoutes;
}

interface Trip {
  from: Departure;
  destination: LanePosition;
  segments: number[];
}

/** What a search ends with; `source` without a trip is a fire the engine reaches from where it stands. */
interface Found {
  source?: string;
  trip?: Trip;
  /** The call a dispatch takes on. */
  call?: string[];
  home?: boolean;
}

/**
 * One search for a way to go, spread over steps (`searchPerStep`). It holds what it was started for:
 * the engine moving on, or another call or target, ends it.
 */
interface Search {
  kind: 'exercise' | 'dispatch' | 'reroute' | 'blocked';
  work: Work<Found | null>;
  /** What the next piece of work costs. */
  due: number;
  steps: number;
  target?: string;
  driver: Car['driver'];
  lane?: number;
  redirect: boolean;
}

export class FireService implements GameModule {
  readonly id = 'fire-service';
  private world!: World;
  private baseId?: string;
  private vehicle?: Car;
  private stall?: ServiceStall;
  private exercise = false;
  private exerciseRun = false;
  private trip: { merge: LanePosition; destination: LanePosition; segments: number[] } | null = null;
  private home?: { merge: LanePosition; path: ReturnType<typeof garageExitPath> };
  private returning: 'returning' | 'parking' | null = null;
  private returnBlocked = false;
  private retired = false;
  private active?: { id: string; members: Set<string> };
  private target?: string;
  private stream?: WaterStream;
  private spray: { target: string; from: THREE.Vector3; to: THREE.Vector3; contact: boolean } | null = null;
  private blocked = 0;
  private retry = 0;
  private reroutes = 0;
  private search: Search | null = null;
  /** Per road segment: whether its bends are wide enough for the engine. */
  private readonly wide = new Map<Segment, boolean>();

  constructor(private readonly buildings: BuildingsModule, private readonly cars: CarsModule, private readonly fires?: IncidentRegistry) {}

  private get settings() { return this.fires?.settings.response ?? FIRE_SETTINGS.response; }

  init(world: World): void {
    this.world = world;
    const lot = this.buildings.lots.find(({ publicSite }) => publicSite?.kind === 'fire-station');
    this.baseId = lot?.building?.id;
    this.stall = lot?.publicSite?.serviceStalls?.[0];
    this.vehicle = this.cars.cars.find(({ id }) => id === `${lot?.publicSite?.id}-fire-engine`);
    if (this.vehicle && this.fires) this.stream = new WaterStream(world.scene);
  }

  startExercise(): ServiceStall | undefined {
    this.exercise = true;
    return this.stall;
  }

  apronTurnStart(stall: ServiceStall): Point {
    const angle = stall.facing * Math.PI / 180;
    const reach = this.cars.settings.fireEngine.turnRadius;
    return [stall.exit[0] - Math.sin(angle) * reach, stall.exit[1] + Math.cos(angle) * reach];
  }

  private frontage() {
    const { stall } = this;
    const { lanes } = this.cars;
    if (!stall || !lanes) return null;
    const angle = stall.facing * Math.PI / 180;
    return laneAtFrontage(lanes, stall.exit, [Math.sin(angle), -Math.cos(angle)]);
  }

  /** Where the engine can plan from now; null when it could not take a new route anyway. */
  private *departure(vehicle: Car): Work<Departure | null> {
    const { stall, baseId, cars } = this;
    const { lanes } = cars;
    if (!lanes || this.unavailable(vehicle)) return null;
    const { turnReach, turnRadius } = cars.settings.fireEngine;
    const driver = vehicle.driver;
    let merge: LanePosition;
    let path: Segment | undefined;
    if (driver) {
      if (!cars.canRedirect(vehicle)) return null;
      merge = { lane: driver.seg, s: driver.s };
    } else {
      const frontage = this.frontage();
      if (!frontage || !stall || !baseId || cars.departurePhase(vehicle)) return null;
      const lane = lanes.segments[frontage.lane];
      merge = { lane: lane.id, s: frontage.s + turnReach };
      if (merge.s + cars.model(vehicle.style).length / 2 > lane.length) return null;
      path = garageExitPath(lanes, stall.at, this.apronTurnStart(stall), merge);
      if (minimumTurnRadius(path) < turnRadius) return null;
      yield cars.servicePathSamples(path.length);
      if (!cars.servicePathClear(vehicle, path)) return null;
    }
    const routes = new ClearRoutes(lanes, merge, {
      allows: (segment) => {
        let wide = this.wide.get(segment);
        if (wide === undefined) this.wide.set(segment, wide = minimumTurnRadius(segment) >= turnRadius);
        return wide;
      },
      samples: (metres) => cars.servicePathSamples(metres),
      clear: (segment, start, end) => cars.servicePathClear(vehicle, segment, start, end),
    });
    return { merge, path, routes };
  }

  private *plan(vehicle: Car, from: Departure, destination: LanePosition, headingHome = false): Work<Trip | null> {
    const halfLength = this.cars.model(vehicle.style).length / 2;
    const goal = this.cars.lanes?.segments[destination.lane];
    if (goal?.kind !== 'lane' || destination.s < halfLength || destination.s + halfLength > goal.length ||
        (!headingHome && this.passing(vehicle, destination))) return null;
    const route = yield* from.routes.to(destination);
    return route && { from, destination, segments: route.segments };
  }

  /** Whether a stop on the engine's own lane is behind it or almost beside it. */
  private passing(vehicle: Car, { lane, s }: LanePosition): boolean {
    return vehicle.driver?.seg === lane && s - vehicle.driver.s < this.settings.minimumMove;
  }

  /** Sends the engine on its way. */
  private depart(vehicle: Car, { from, destination, segments }: Trip, headingHome = false): boolean {
    const { merge, path } = from;
    const assigned = path ? this.cars.queueDeparture(vehicle, path, merge, segments, destination,
      () => this.buildings.serviceGarageOpen(this.baseId!)) : this.cars.redirectServiceCar(vehicle, segments, destination);
    if (!assigned) return false;
    this.trip = { merge, destination, segments };
    if (path) this.home = { merge, path };
    this.cars.setEmergency(vehicle, !headingHome, !headingHome);
    return true;
  }

  private unavailable(car: Car): boolean {
    return this.retired || !!(car.nuked || car.damage.wrecked || car.damage.burning || car.monitor?.broken ||
      (this.baseId && !this.buildings.serviceGarageOpen(this.baseId)));
  }

  private followReturn(car: Car): boolean {
    if (!this.returning || !this.home) return false;
    if (this.returning === 'returning' && car.driver?.cause === 'destination' &&
        this.cars.backIntoStall(car, this.home.path)) {
      this.returning = 'parking';
    } else if (this.returning === 'parking' && !this.cars.departurePhase(car)) {
      this.returning = null;
      this.trip = null;
      this.home = undefined;
    }
    return true;
  }

  private clearSpray(): void {
    this.stream?.hide();
    this.spray = null;
  }

  private release(car: Car): void {
    this.active = undefined;
    this.target = undefined;
    this.fires?.reserve(new Set(), car.id);
    this.cars.aimMonitor(car, 0);
    this.blocked = 0;
    this.clearSpray();
  }

  private trace(car: Car, target: Readonly<FireSource>, pivot: THREE.Vector3) {
    const direction = new THREE.Vector3().copy(target.position).sub(pivot);
    const length = direction.length();
    const barrel = this.cars.settings.fireEngine.barrelLength;
    if (length > this.settings.range || length <= barrel) return null;
    direction.divideScalar(length);
    const from = pivot.clone().addScaledVector(direction, barrel);
    const reach = length - barrel;
    const hit = this.world.physics.castRay(new RAPIER.Ray(from, direction), reach, true, undefined, undefined,
      this.world.physics.getCollider(car.collider));
    const owner = target.owner.kind === 'car' ? this.cars.cars.find(({ id }) => id === target.owner.id) : undefined;
    const buildingContact = hit && target.owner.kind === 'building' && this.fires &&
      reach - hit.timeOfImpact <= this.fires.settings.station.contactTolerance &&
      this.buildings.ownsCollider(hit.collider.handle, target.owner.id);
    const contact = !hit || (owner !== undefined && hit.collider.handle === owner.collider) || !!buildingContact;
    return { target: target.id, from, to: from.clone().addScaledVector(direction, hit?.timeOfImpact ?? reach), contact };
  }

  /** The road stops within the monitor's reach of a fire, nearest first. */
  private stopsNear(car: Car, target: Readonly<FireSource>) {
    const lanes = this.cars.lanes!;
    const margin = this.cars.model(car.style).length / 2 + this.cars.settings.fireEngine.exitClearance;
    const { x, z } = target.position;
    const { range, offsets, stopSpacing, minimumMove } = this.settings;
    const stop = this.trip?.destination;
    const old = stop && pointAt(lanes.segments[stop.lane], stop.s).p;
    const options = [];
    for (const nearest of nearbyLanePositions(lanes, [x, z], margin, range + offsets * stopSpacing)) {
      const lane = lanes.segments[nearest.lane];
      for (let offset = -offsets; offset <= offsets; offset++) {
        const s = nearest.s + offset * stopSpacing;
        if (s < margin || s > lane.length - margin) continue;
        const { p, d } = pointAt(lane, s);
        const distance = Math.hypot(x - p[0], z - p[1]);
        if (distance > range || (old && Math.hypot(p[0] - old[0], p[1] - old[1]) < minimumMove)) continue;
        options.push({ lane: lane.id, s, p, d, distance });
      }
    }
    return options.sort((a, b) => a.distance - b.distance || a.lane - b.lane || a.s - b.s);
  }

  /** Whether the engine fits at a stop and its water would reach the fire from there, as things are now. */
  private reaches(car: Car, source: string, { p, d }: { p: Point; d: Point }): boolean {
    const target = this.fires?.fire(source);
    if (!target || !this.cars.serviceStopClear(car, p, d)) return false;
    return !!this.trace(car, target, this.cars.monitorPosition(car, p[0], p[1], Math.atan2(-d[0], -d[1])))?.contact;
  }

  private *findStop(car: Car, source: string, from: Departure): Work<Trip | null> {
    const target = this.fires?.fire(source);
    if (!target) return null;
    yield this.cars.lanes!.lanes.length;
    for (const stop of this.stopsNear(car, target)) {
      yield 2;
      if (!this.reaches(car, source, stop)) continue;
      const trip = yield* this.plan(car, from, { lane: stop.lane, s: stop.s });
      // Steps may have passed since the stop and the way out of the bay were tested: once more, now.
      if (trip && this.reaches(car, source, stop) && !this.passing(car, stop) &&
          (!from.path || this.cars.servicePathClear(car, from.path))) return trip;
    }
    return null;
  }

  /** The first fire the engine can put out, from where it stands or from a stop; else the way home. */
  private *findCall(car: Car, calls: string[][], arrived: boolean): Work<Found | null> {
    const from = calls.length || arrived ? yield* this.departure(car) : null;
    for (const call of calls) {
      for (const source of call) {
        if (arrived) {
          yield 1;
          if (this.contact(car, source)) return { source, call };
        }
        const trip = from && (yield* this.findStop(car, source, from));
        if (trip) return { source, call, trip };
      }
    }
    if (!arrived || !this.home || this.exerciseRun) return null;
    const trip = from && (yield* this.plan(car, from, this.home.merge, true));
    return { home: true, trip: trip ?? undefined };
  }

  private *findExercise(car: Car): Work<Found | null> {
    const frontage = this.frontage();
    const lane = frontage && this.cars.lanes?.segments[frontage.lane];
    const from = lane && (yield* this.departure(car));
    if (!from) return null;
    const trip = yield* this.plan(car, from, { lane: lane.id, s: lane.length - this.cars.model(car.style).length });
    return trip && { trip };
  }

  /** Another stop for the target, else one for (or the reach of) another fire of the call. */
  private *findOther(car: Car, target: string, others: string[]): Work<Found | null> {
    const from = yield* this.departure(car);
    const trip = from && (yield* this.findStop(car, target, from));
    if (trip) return { source: target, trip };
    for (const source of others) {
      yield 1;
      if (this.contact(car, source)) return { source };
      const other = from && (yield* this.findStop(car, source, from));
      if (other) return { source, trip: other };
    }
    return null;
  }

  /** Whether the water would reach a fire from where the engine stands. */
  private contact(car: Car, source: string): boolean {
    const target = this.fires?.fire(source);
    return !!target && !!this.trace(car, target, this.cars.monitorPosition(car))?.contact;
  }

  private startSearch(car: Car, kind: Search['kind'], work: Search['work']): void {
    this.search = { kind, work, due: 0, steps: 0, target: this.target, driver: car.driver, lane: car.driver?.seg,
      redirect: this.cars.canRedirect(car) };
  }

  /** Whether what the search was started for still holds. */
  private searchHolds(car: Car, search: Search, needed: Search['kind'] | null): boolean {
    return search.driver === car.driver && search.lane === car.driver?.seg && search.target === this.target &&
      (!search.redirect || this.cars.canRedirect(car)) && !(!car.driver && this.cars.departurePhase(car)) &&
      search.kind === needed;
  }

  /** One step's share of the search: a count of work, never a time, so every run does the same. */
  private advanceSearch(car: Car): void {
    const { search } = this;
    if (!search) return;
    search.steps++;
    for (let spent = 0; ;) {
      // A single piece above the budget has a step of its own.
      if (spent > 0 && spent + search.due > this.settings.searchPerStep) return;
      spent += search.due;
      const result = search.work.next();
      if (result.done) {
        this.search = null;
        if (result.value) this.use(car, search.kind, result.value);
        return;
      }
      search.due = result.value;
    }
  }

  /**
   * Keeps the search the engine needs now going, and drops one that no longer fits. `work` starts a
   * new one (only given when it is time for the next attempt).
   */
  private seek(car: Car, needed: Search['kind'] | null, work?: () => Search['work']): void {
    if (this.search && !this.searchHolds(car, this.search, needed)) this.search = null;
    if (!this.search && needed && work) this.startSearch(car, needed, work());
    this.advanceSearch(car);
  }

  private use(car: Car, kind: Search['kind'], { source, trip, call, home }: Found): void {
    const sent = !!trip && this.depart(car, trip, home);
    if (kind === 'exercise') {
      this.exerciseRun = sent;
    } else if (home) {
      this.returnBlocked = !sent;
      if (sent) this.returning = 'returning';
    } else if (!trip || sent) {
      if (call) {
        const members = call.filter((id) => this.fires?.fire(id));
        this.returnBlocked = false;
        this.exerciseRun = false;
        this.active = { id: members[0], members: new Set(members) };
        this.fires?.reserve(this.active.members, car.id);
      } else {
        if (sent) this.reroutes++;
        this.blocked = 0;
        this.clearSpray();
      }
      this.target = source;
    }
  }

  afterPhysics(dt: number): void {
    const car = this.vehicle;
    if (!car) return;
    if (this.exercise) {
      this.exercise = false;
      this.startSearch(car, 'exercise', this.findExercise(car));
    }
    if (this.search?.kind === 'exercise') this.seek(car, 'exercise');
    if (this.unavailable(car)) {
      if (!this.retired) {
        this.release(car);
        this.search = null;
        this.cars.haltServiceCar(car);
        this.retired = true;
        this.returning = null;
        this.returnBlocked = false;
        this.trip = null;
      }
      return;
    }

    if (this.followReturn(car)) return;
    const arrived = car.driver?.cause === 'destination';
    if (arrived) this.cars.setEmergency(car, false, false);
    const fires = this.fires;
    if (!fires) return;
    this.retry -= dt;
    const departure = this.cars.departurePhase(car);
    if (this.trip && !car.driver && !departure) this.trip = null;

    const searchNow = this.retry <= 0;
    let calls: string[][] = [];
    if (searchNow) {
      this.retry = this.settings.retry;
      const groups = groupFires(fires.fires(), this.settings.groupRadius);
      if (this.active) {
        const active = this.active;
        const group = groups.find((sources) => sources.some(({ id }) => id === this.target)) ??
          groups.find((sources) => sources.some(({ id }) => active.members.has(id)));
        if (group) {
          active.members = new Set(group.map(({ id }) => id));
          fires.reserve(active.members, car.id);
        } else this.release(car);
      }
      calls = groups.map((group) => group.map(({ id }) => id));
    }
    // An exercise on its way out of the search goes first.
    if (this.search?.kind === 'exercise') return;
    if (!this.active && !departure && (!car.driver || arrived)) {
      this.clearSpray();
      this.seek(car, 'dispatch', searchNow ? () => this.findCall(car, calls, arrived) : undefined);
      return;
    }

    if (!arrived || !this.active) {
      this.clearSpray();
      const driver = car.driver;
      const target = this.target;
      const stuck = target && fires.fire(target) && driver && driver.wait >= this.settings.blockedTime && driver.cause !== 'junction';
      this.seek(car, stuck ? 'reroute' : null, searchNow && stuck ? () => this.findOther(car, target, []) : undefined);
      return;
    }
    const source = (this.target && fires.fire(this.target)) ||
      [...this.active.members].map((id) => fires.fire(id)).find((candidate) => candidate !== undefined);
    if (!source) {
      this.release(car);
      this.search = null;
      return;
    }
    this.target = source.id;
    const pivot = this.cars.monitorPosition(car);
    const trace = this.trace(car, source, pivot);
    if (trace) {
      const direction = new THREE.Vector3().copy(source.position).sub(pivot);
      const yaw = Math.atan2(-direction.x, -direction.z) + car.facing * Math.PI / 180;
      this.cars.aimMonitor(car, yaw, Math.atan2(direction.y, Math.hypot(direction.x, direction.z)));
      this.stream?.draw(trace.from, trace.to, true, dt, this.settings);
      this.spray = trace;
    } else this.clearSpray();

    if (trace?.contact) {
      this.blocked = 0;
      fires.applyWater(source.id, this.settings.power * dt);
      if (!fires.fire(source.id)) {
        this.active.members.delete(source.id);
        this.target = undefined;
        if (this.active.members.size === 0) this.release(car);
        else this.clearSpray();
      }
    } else {
      this.blocked += dt;
    }
    const others = [...this.active?.members ?? []].filter((id) => id !== source.id);
    this.seek(car, this.active && this.blocked >= this.settings.blockedTime ? 'blocked' : null,
      searchNow ? () => this.findOther(car, source.id, others) : undefined);
  }

  snapshot() {
    const { vehicle, stall, baseId, trip } = this;
    const phase = !vehicle || this.unavailable(vehicle) ? 'out-of-service' : this.returning ?? this.cars.departurePhase(vehicle) ??
      (vehicle.driver?.cause === 'destination' ? 'arrived' : vehicle.driver ? 'en-route' : 'available');
    const lane = trip && this.cars.lanes?.segments[trip.destination.lane];
    const pending = this.fires ? groupFires([...this.fires.fires()].filter(({ reservedUnit }) => !reservedUnit), this.settings.groupRadius) : [];
    const jobs = pending.map((group) => ({ id: group[0].id, sources: group.map(({ id }) => id), vehicle: null as string | null }));
    if (this.active) jobs.unshift({ id: this.active.id, sources: [...this.active.members], vehicle: vehicle?.id ?? null });
    const jet = this.spray && { ...this.spray, from: this.spray.from.clone(), to: this.spray.to.clone() };
    return { base: baseId, stall, vehicle: vehicle?.id, phase, trip, jobs, jet, reroutes: this.reroutes, returnBlocked: this.returnBlocked,
      search: this.search ? { kind: this.search.kind, steps: this.search.steps } : undefined,
      blocker: vehicle && this.cars.departureBlocker(vehicle),
      destination: lane && trip ? pointAt(lane, trip.destination.s).p : null };
  }

  dispose(): void {
    this.stream?.dispose();
  }
}
