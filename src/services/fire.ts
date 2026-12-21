import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { findLaneRoute, garageExitPath, laneAtFrontage, minimumTurnRadius, nearbyLanePositions, pointAt, type LanePosition } from '../cars/lanes';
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

  private request(destination: LanePosition, headingHome = false): boolean {
    const { vehicle, stall, baseId } = this;
    const { lanes } = this.cars;
    if (!vehicle || !lanes || this.unavailable(vehicle)) return false;
    const { turnReach, turnRadius } = this.cars.settings.fireEngine;
    const halfLength = this.cars.model(vehicle.style).length / 2;
    const goal = lanes.segments[destination.lane];
    if (goal?.kind !== 'lane' || destination.s < halfLength || destination.s + halfLength > goal.length) return false;

    const driver = vehicle.driver;
    let merge: LanePosition;
    let path: ReturnType<typeof garageExitPath> | undefined;
    if (driver) {
      merge = { lane: driver.seg, s: driver.s };
      if (!headingHome && driver.seg === destination.lane && destination.s - driver.s < this.settings.minimumMove) return false;
    } else {
      const frontage = this.frontage();
      if (!frontage || !stall || !baseId || this.cars.departurePhase(vehicle)) return false;
      const lane = lanes.segments[frontage.lane];
      merge = { lane: lane.id, s: frontage.s + turnReach };
      if (merge.s + halfLength > lane.length) return false;
      path = garageExitPath(lanes, stall.at, this.apronTurnStart(stall), merge);
      if (minimumTurnRadius(path) < turnRadius || !this.cars.servicePathClear(vehicle, path)) return false;
    }
    const loopsBack = merge.lane === destination.lane && merge.s > destination.s;
    const route = findLaneRoute(lanes, merge, destination, (segment) => {
      if (minimumTurnRadius(segment) < turnRadius) return false;
      if (loopsBack && segment === goal) {
        return this.cars.servicePathClear(vehicle, segment, merge.s) &&
          this.cars.servicePathClear(vehicle, segment, 0, destination.s);
      }
      const start = segment.id === merge.lane ? merge.s : 0;
      const end = segment === goal ? destination.s : segment.length;
      return this.cars.servicePathClear(vehicle, segment, start, end);
    });
    if (!route) return false;
    const assigned = path ? this.cars.queueDeparture(vehicle, path, merge, route.segments, destination,
      () => this.buildings.serviceGarageOpen(baseId!)) : this.cars.redirectServiceCar(vehicle, route.segments, destination);
    if (!assigned) return false;
    this.trip = { merge, destination, segments: route.segments };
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

  private findStop(car: Car, target: Readonly<FireSource>): boolean {
    const { lanes } = this.cars;
    if (!lanes) return false;
    const margin = this.cars.model(car.style).length / 2 + this.cars.settings.fireEngine.exitClearance;
    const { x, z } = target.position;
    const { range, offsets, stopSpacing, minimumMove } = this.settings;
    const stop = this.trip?.destination;
    const old = stop && pointAt(lanes.segments[stop.lane], stop.s).p;
    const options = [];
    for (const nearest of nearbyLanePositions(lanes, [x, z], margin)) {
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
    options.sort((a, b) => a.distance - b.distance || a.lane - b.lane || a.s - b.s);
    for (const { lane, s, p, d } of options) {
      if (!this.cars.serviceStopClear(car, p, d)) continue;
      const pivot = this.cars.monitorPosition(car, p[0], p[1], Math.atan2(-d[0], -d[1]));
      if (this.trace(car, target, pivot)?.contact && this.request({ lane, s })) return true;
    }
    return false;
  }

  afterPhysics(dt: number): void {
    const car = this.vehicle;
    if (!car) return;
    if (this.exercise) {
      this.exercise = false;
      const frontage = this.frontage();
      const lane = frontage && this.cars.lanes?.segments[frontage.lane];
      if (lane) this.exerciseRun = this.request({ lane: lane.id, s: lane.length - this.cars.model(car.style).length });
    }
    if (this.unavailable(car)) {
      if (!this.retired) {
        this.release(car);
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
      if (!this.active && !departure && (!car.driver || arrived)) {
        for (const group of groups) {
          const first = group.find((source) =>
            (arrived && this.trace(car, source, this.cars.monitorPosition(car))?.contact) || this.findStop(car, source));
          if (!first) continue;
          this.returnBlocked = false;
          this.exerciseRun = false;
          this.active = { id: group[0].id, members: new Set(group.map(({ id }) => id)) };
          this.target = first.id;
          fires.reserve(this.active.members, car.id);
          return;
        }
        if (arrived && this.home && !this.exerciseRun) {
          this.returnBlocked = !this.request(this.home.merge, true);
          if (!this.returnBlocked) this.returning = 'returning';
          return;
        }
      }
    }

    if (!arrived || !this.active) {
      this.clearSpray();
      const driver = car.driver;
      const source = this.target && fires.fire(this.target);
      if (searchNow && source && driver && driver.wait >= this.settings.blockedTime && driver.cause !== 'junction' &&
          this.findStop(car, source)) this.reroutes++;
      return;
    }
    const source = (this.target && fires.fire(this.target)) ||
      [...this.active.members].map((id) => fires.fire(id)).find((candidate) => candidate !== undefined);
    if (!source) {
      this.release(car);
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
      if (this.blocked >= this.settings.blockedTime && searchNow) {
        if (this.findStop(car, source)) {
          this.reroutes++;
          this.blocked = 0;
          this.clearSpray();
        } else {
          for (const id of this.active.members) {
            const next = id === source.id ? undefined : fires.fire(id);
            if (!next) continue;
            const canReach = this.trace(car, next, pivot)?.contact;
            if (!canReach && !this.findStop(car, next)) continue;
            if (!canReach) this.reroutes++;
            this.target = id;
            this.blocked = 0;
            this.clearSpray();
            break;
          }
        }
      }
    }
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
      blocker: vehicle && this.cars.departureBlocker(vehicle),
      destination: lane && trip ? pointAt(lane, trip.destination.s).p : null };
  }

  dispose(): void {
    this.stream?.dispose();
  }
}
