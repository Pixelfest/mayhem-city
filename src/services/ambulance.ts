import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { BuildingsModule } from '../buildings/buildingsModule';
import type { ServiceStall } from '../buildings/plan';
import type { CarsModule, Car } from '../cars/carsModule';
import { findLaneRoute, garageExitPath, laneAtFrontage, nearbyLanePositions, pointAt, type LanePosition, type Segment } from '../cars/lanes';
import type { CombatEvent } from '../core/combatEvents';
import { dist, type Point } from '../core/geometry2d';
import type { GameModule } from '../core/module';
import type { World } from '../core/world';
import { personCapsule, type PeopleModule, type Person } from '../people/people';
import { blend, capture } from '../people/reactions';
import { PALETTE } from '../world/palette';
import { planGarageTrip } from './garage';
import { AMBULANCE_SETTINGS } from './settings';
import { BLAST_SETTINGS } from '../blast/settings';
import { mergeSettings } from '../core/settings';
import type { PedestriansModule } from '../people/pedestrians/pedestriansModule';
import { footRoute, type FootStep } from './footRoute';

interface Bay {
  hospital: string;
  door: Point;
  stall: ServiceStall;
  connection: LanePosition;
  merge: LanePosition;
  apron: Segment;
  owner?: Ambulance;
}

type Settings = typeof AMBULANCE_SETTINGS;
type Phase = 'available' | 'reserved' | 'approaching' | 'stretcher' | 'aboard' | 'parking' |
  'handover' | 'delivered' | 'out-of-service' | 'waiting-hospital' | 'regrouping';

export class AmbulanceService implements GameModule {
  readonly id = 'ambulance';
  readonly calls = new Map<Person, number>();
  readonly units: Ambulance[] = [];
  readonly bays: Bay[] = [];
  delivered = 0;
  /** Simulation seconds each call has left before a pickup can be agreed. */
  private readonly fleeing = new Map<Person, number>();
  settings = AMBULANCE_SETTINGS;
  private retry = 0;

  constructor(readonly buildings: BuildingsModule, readonly cars: CarsModule, readonly people: PeopleModule) {}

  init(world: World): void {
    this.settings = mergeSettings(AMBULANCE_SETTINGS, world.city.settings?.ambulance, 'settings.ambulance');
    const lanes = this.cars.lanes!;
    for (const { building, publicSite } of this.buildings.lots) {
      if (!building || publicSite?.kind !== 'hospital') continue;
      for (const stall of publicSite.serviceStalls ?? []) {
        const angle = stall.facing * Math.PI / 180;
        const connection = laneAtFrontage(lanes, stall.exit, [Math.sin(angle), -Math.cos(angle)]);
        if (!connection) continue;
        const merge = { lane: connection.lane, s: connection.s + this.cars.settings.police.turnReach };
        if (merge.s >= lanes.segments[merge.lane].length) continue;
        const e = this.buildings.settings.publicSites.emergency;
        const lateral = Math.sign((building.door.x - stall.at[0]) * Math.cos(angle) +
          (building.door.z - stall.at[1]) * Math.sin(angle)) * e.aisle;
        const depth = e.stallDepth / 2 + e.stallInset - this.settings.handle - e.signDepth;
        const door: Point = [stall.at[0] + lateral * Math.cos(angle) - depth * Math.sin(angle),
          stall.at[1] + lateral * Math.sin(angle) + depth * Math.cos(angle)];
        const bay: Bay = { hospital: building.id, door, stall, connection, merge,
          apron: garageExitPath(lanes, stall.at, stall.exit, merge) };
        this.bays.push(bay);
        const car = this.cars.cars.find(c => c.id === publicSite.id + '-' + stall.id);
        if (!car) continue;
        bay.owner = new Ambulance(this, world, car, bay);
        this.units.push(bay.owner);
      }
    }
    if (!this.units.length) throw new Error('Hospital needs a usable lane connection');
  }

  exercisePoint(): Point {
    const lanes = this.cars.lanes!;
    const link = lanes.segments[this.units[0].bay.connection.lane].next[0];
    const road = lanes.segments[lanes.segments[link].next[0]];
    const { p, d } = pointAt(road, road.length / 2);
    return [p[0] - d[1] * this.settings.sidewalk, p[1] + d[0] * this.settings.sidewalk];
  }

  record({ effect, tick }: CombatEvent): void {
    if (effect.kind !== 'injury' && effect.kind !== 'death') return;
    const person = this.people.byId(effect.targetId);
    if (effect.kind === 'death') this.calls.delete(person);
    else if (!this.calls.has(person)) {
      this.calls.set(person, tick);
      this.fleeing.set(person, this.settings.pickupDelay);
    }
  }

  hitBed(handle: number) {
    const unit = this.units.find(u => u.bedCollider?.handle === handle);
    if (!unit) return null;
    unit.breakBed();
    return { target: unit.car.id, part: 'stretcher', ownMark: true };
  }

  blast(point: THREE.Vector3): void {
    for (const unit of this.units) {
      const centre = unit.bedCollider?.translation();
      if (centre && Math.hypot(point.x - centre.x, point.y - centre.y, point.z - centre.z) <= this.settings.bedBlast)
        unit.breakBed();
    }
  }

  private queue() {
    return [...this.calls].map(([person, tick]) => ({
      person, tick, priority: Number(this.people.describe(person).condition !== 'crawl'),
    })).sort((a, b) => a.priority - b.priority || a.tick - b.tick || a.person.id.localeCompare(b.person.id))
      .map(entry => entry.person);
  }

  afterPhysics(dt: number): void {
    for (const [person, left] of this.fleeing) {
      if (!this.calls.has(person) || left <= dt) this.fleeing.delete(person);
      else this.fleeing.set(person, left - dt);
    }
    // Give the highest priority call first use of a shared apron.
    for (const unit of this.units) unit.advance(dt);
    this.retry -= dt;
    if (!this.calls.size || this.retry > 0 || !this.units.some(unit => unit.available)) return;
    this.retry = this.settings.retry;
    const queue = this.queue();
    for (const patient of queue) {
      if (!this.units.some(unit => unit.available)) break;
      if (this.fleeing.has(patient) || patient.away || patient.gone || patient.cycling || this.units.some(unit => unit.patient === patient)) continue;
      const offers = this.units.flatMap(unit => {
        const offer = unit.offer(patient);
        return offer ? [{ unit, ...offer }] : [];
      });
      offers.sort((a, b) => a.trip.seconds - b.trip.seconds || a.unit.car.id.localeCompare(b.unit.car.id));
      if (offers.length) offers[0].unit.reserve(patient, offers[0]);
    }
  }

  snapshot() {
    const units = this.units.map(unit => unit.snapshot());
    const queue = this.queue();
    return { ...(units.find(unit => unit.patientId) ?? units.find(unit => unit.phase === 'delivered') ?? units[0]),
      delivered: this.delivered, calls: queue.map(p => p.id), units,
      hospitals: this.bays.filter(b => b.stall.id === 'ambulance').map(b => ({
        id: b.hospital, entranceOpen: this.bays.some(other => other.hospital === b.hospital &&
          this.buildings.intakeOpen(other.hospital, other.stall.id)),
        wingStanding: this.buildings.publicEntranceOpen(b.hospital),
      })),
      queue: queue.map(p => ({ id: p.id, tick: this.calls.get(p), condition: this.people.describe(p).condition,
        x: p.mesh.position.x, z: p.mesh.position.z,
        vehicle: this.units.find(u => u.patient === p)?.car.id ?? null })) };
  }

  dispose(): void {
    for (const unit of this.units) unit.dispose();
  }
}

class Ambulance {
  private phase: Phase = 'available';
  patient?: Person;
  private retry = 0;
  private crew: Person[];
  private centre: Point = [0, 0];
  private boarding: Point = [0, 0];
  private readonly bed: THREE.Mesh<THREE.BoxGeometry, THREE.MeshLambertMaterial>;
  private readonly settings: Settings;
  private readonly cars: CarsModule;
  private readonly people: PeopleModule;
  private readonly walkers: PedestriansModule;
  private route: FootStep[] = [];
  private goal?: Point;
  private blocked = 0;
  private stop?: LanePosition;
  /** Where the patient has agreed to be. */
  private meeting?: Point;
  private departure?: NonNullable<ReturnType<typeof planGarageTrip>>;
  private reroutes = 0;
  bedCollider?: RAPIER.Collider;
  private broken = false;

  breakBed(): void {
    this.broken = true;
    this.hideBed();
  }

  private hideBed(): void {
    this.bed.visible = false;
    if (this.bedCollider) this.world.physics.removeCollider(this.bedCollider, false);
    this.bedCollider = undefined;
  }

  constructor(private fleet: AmbulanceService, private world: World, readonly car: Car, public bay: Bay) {
    this.cars = fleet.cars;
    this.people = fleet.people;
    this.walkers = world.get<PedestriansModule>('pedestrians');
    const settings = this.settings = fleet.settings;
    this.bed = new THREE.Mesh(new THREE.BoxGeometry(settings.width, settings.thickness, settings.length),
      new THREE.MeshLambertMaterial({ color: PALETTE.ambulance.bed }));
    this.crew = [1, 2].map(index => {
      const medic = this.people.spawn(world, { id: car.id + '-medic-' + index, x: car.x, z: car.z,
        facing: car.facing, hair: 'cap', pose: 'walking' }, settings.uniform);
      medic.body!.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, false);
      return medic;
    });
    this.board();
    world.scene.add(this.bed);
  }

  private stops(patient: Person) {
    const { x, z } = patient.mesh.position;
    const lanes = this.cars.lanes!;
    const length = this.cars.model(this.car.style).length;
    return nearbyLanePositions(lanes, [x, z], length).filter(stop => {
      const { p, d } = pointAt(lanes.segments[stop.lane], stop.s);
      return dist(p, [x, z]) <= this.settings.walkRange && this.cars.serviceStopClear(this.car, p, d) &&
        !this.fleet.units.some(u => u !== this && u.stop?.lane === stop.lane && Math.abs(u.stop.s - stop.s) < length);
    });
  }

  get available(): boolean {
    return (this.phase === 'available' || this.phase === 'delivered') && this.open();
  }

  /** Keep a fallen bicycle out of both the approach and the return itinerary. */
  private readonly routeFor = (from: LanePosition, to: LanePosition) => {
    const lanes = this.cars.lanes!;
    if (!this.cars.bicycleWrecks.size) return findLaneRoute(lanes, from, to);
    return findLaneRoute(lanes, from, to, segment => {
      if (segment.id === from.lane && segment.id === to.lane && from.s > to.s) {
        return this.cars.servicePathClear(this.car, segment, from.s)
          && this.cars.servicePathClear(this.car, segment, 0, to.s);
      }
      return this.cars.servicePathClear(this.car, segment, segment.id === from.lane ? from.s : 0,
        segment.id === to.lane ? to.s : segment.length);
    });
  };

  /** The sidewalk beside a stop, and the way there on foot; null when the patient cannot get there. */
  private meetingAt(patient: Person, stop: LanePosition): { at: Point; path: Point[] } | null {
    const { p, d } = pointAt(this.cars.lanes!.segments[stop.lane], stop.s);
    const at: Point = [p[0] - d[1] * this.settings.sidewalk, p[1] + d[0] * this.settings.sidewalk];
    const from: Point = [patient.mesh.position.x, patient.mesh.position.z];
    const direct = this.clear(from, at);
    if (direct && dist(from, at) <= this.settings.sidewalk) return { at, path: [at] };
    const route = footRoute(this.walkers.network, from, at, this.clear).map(step => step.at);
    return route.length || direct ? { at, path: [...route, at] } : null;
  }

  private agree(patient: Person, meeting: { at: Point; path: Point[] }): void {
    this.meeting = meeting.at;
    this.people.casualties.appoint(patient, meeting.path);
  }

  private callOff(): void {
    if (this.patient) this.people.casualties.appoint(this.patient, null);
    this.meeting = undefined;
  }

  offer(patient: Person) {
    if (!this.available) return null;
    for (const stop of this.stops(patient)) {
      const trip = planGarageTrip(this.fleet.buildings, this.cars, this.bay.hospital, this.car, this.bay.connection, stop, this.routeFor);
      if (!trip || !this.routeFor(stop, trip.merge)) continue;
      const meeting = this.meetingAt(patient, stop);
      if (meeting) return { trip, meeting };
    }
    return null;
  }

  reserve(patient: Person, { trip, meeting }: NonNullable<ReturnType<Ambulance['offer']>>): void {
    this.departure = trip;
    this.blocked = 0;
    this.stop = trip.to;
    this.patient = patient;
    this.agree(patient, meeting);
    this.phase = 'reserved';
    this.cars.setEmergency(this.car, true, true);
    this.tryDeparture();
  }

  private tryDeparture(): void {
    const trip = this.departure;
    if (!trip || this.apronBusy()) return;
    if (!this.open() || !this.cars.queueDeparture(this.car, this.bay.apron, trip.merge, trip.segments, trip.to, () => this.open()))
      return this.fail();
    this.departure = undefined;
  }

  private apronBusy(): boolean {
    return this.fleet.units.some(other => other !== this && other.bay.hospital === this.bay.hospital &&
      this.cars.departurePhase(other.car));
  }

  private open(bay = this.bay): boolean {
    return this.fleet.buildings.intakeOpen(bay.hospital, bay.stall.id);
  }

  private clear = (a: Point, b: Point): boolean => {
    const direction = new THREE.Vector3(b[0] - a[0], 0, b[1] - a[1]);
    const length = direction.length();
    if (length <= this.settings.reach) return true;
    direction.divideScalar(length);
    const half = this.settings.width / 2;
    return [-half, 0, half].every(offset => !this.world.physics.castRay(
      new RAPIER.Ray({ x: a[0] - direction.z * offset, y: this.settings.obstacleHeight,
        z: a[1] + direction.x * offset }, direction), length - this.settings.reach, true,
      undefined, undefined, undefined, undefined,
      collider => collider.handle !== this.bedCollider?.handle && !this.people.isPersonBody(collider.parent()?.handle ?? -1)));
  };

  private navigate(target: Point, dt: number): boolean {
    if (!this.goal || dist(this.goal, target) > this.settings.replan || !this.route.length) {
      this.goal = target;
      this.route = [];
      if (!this.clear(this.centre, target) || dist(this.centre, target) > this.settings.sidewalk) {
        this.route = footRoute(this.walkers.network, this.centre, target, this.clear);
        if (!this.route.length && !this.clear(this.centre, target)) {
          this.blocked += dt;
          return false;
        }
      }
      this.route.push({ at: target });
    }
    while (this.route.length > 1 && dist(this.centre, this.route[0].at) <= this.settings.reach) this.route.shift();
    const next = this.route[0];
    if (next.way && !this.cars.mayCross(next.way, this.crew[0])) return false;
    if (!this.clear(this.centre, next.at)) {
      this.blocked += dt;
      this.route = [];
      return false;
    }
    this.blocked = 0;
    if (!this.walk(next.at, dt) || this.route.length > 1) return false;
    this.route = [];
    return dist(this.centre, target) <= this.settings.reach;
  }

  private board(): void {
    this.hideBed();
    for (const medic of this.crew) {
      medic.away = true;
      medic.body!.setEnabled(false);
      medic.revision++;
    }
  }

  private walk(target: Point, dt: number): boolean {
    const distance = dist(this.centre, target);
    const step = Math.min(1, this.settings.speed * dt / (distance || 1));
    const x = this.centre[0] + (target[0] - this.centre[0]) * step;
    const z = this.centre[1] + (target[1] - this.centre[1]) * step;
    this.centre = [x, z];
    const yaw = this.car.facing * Math.PI / 180;
    this.bed.visible = true;
    this.bed.position.set(x, this.settings.height, z);
    this.bed.rotation.y = -yaw;
    this.bedCollider ??= this.world.physics.createCollider(RAPIER.ColliderDesc.cuboid(
      this.settings.width / 2, this.settings.thickness / 2, this.settings.length / 2));
    this.bedCollider.setTranslation(this.bed.position);
    this.bedCollider.setRotation(this.bed.quaternion);
    // The crew are set down at the bay, and the patient on the bed (teleports: the people index sorts anew).
    this.people.moved();
    for (const [i, medic] of this.crew.entries()) {
      const offset = (i ? 1 : -1) * this.settings.handle;
      const pos = medic.mesh.position.set(x + Math.sin(yaw) * offset, 0, z - Math.cos(yaw) * offset);
      medic.mesh.rotation.y = -yaw;
      const body = { x: pos.x, y: personCapsule(medic.look.height).centerY, z: pos.z };
      medic.body!.setEnabled(true);
      medic.body!.setTranslation(body, false);
      medic.body!.setNextKinematicTranslation(body);
      medic.away = false;
      medic.revision++;
    }
    return distance <= this.settings.speed * dt;
  }

  private carry(person: Person): void {
    if (!person.inCare) {
      person.away = person.inCare = true;
      person.body!.setEnabled(false);
      blend(person.mesh, capture(person.mesh), { tip: 0, y: 0, z: 0 }, 1);
      person.mesh.rotation.order = 'YXZ';
    }
    this.people.moved();
    if (!person.mesh.parent) this.world.scene.add(person.mesh);
    person.mesh.rotation.set(-Math.PI / 2, this.bed.rotation.y, 0);
    person.mesh.position.set(0, this.settings.thickness + this.settings.height, person.look.height / 2)
      .applyAxisAngle(THREE.Object3D.DEFAULT_UP, this.bed.rotation.y);
    person.mesh.position.x += this.centre[0];
    person.mesh.position.z += this.centre[1];
  }

  private release(person: Person, point: Point): void {
    if (person.gone || this.people.describe(person).condition === 'dead') return;
    this.people.moved();
    person.mesh.removeFromParent();
    person.mesh.rotation.set(0, 0, 0);
    person.away = person.inCare = false;
    person.mesh.position.set(point[0], 0, point[1]);
    const body = { x: point[0], y: personCapsule(person.look.height).centerY, z: point[1] };
    person.body!.setTranslation(body, false);
    person.body!.setNextKinematicTranslation(body);
    person.body!.setEnabled(true);
    person.revision++;
  }

  private side(sign: number): Point {
    const yaw = this.car.facing * Math.PI / 180;
    const offset = sign * (this.cars.model(this.car.style).width / 2 + this.settings.clearance);
    return [this.car.x + offset * Math.cos(yaw), this.car.z + offset * Math.sin(yaw)];
  }

  private fail(): void {
    const car = this.car;
    this.cars.haltServiceCar(car);
    this.phase = 'out-of-service';
    this.hideBed();
    if (this.patient) this.patient.awaitingAid = false;
    this.callOff();
    const passengers = this.crew.filter(p => p.away);
    if (this.patient?.inCare) {
      if (this.patient.mesh.parent) this.release(this.patient, this.centre);
      else passengers.push(this.patient);
    }
    const yaw = car.facing * Math.PI / 180;
    for (const [i, person] of passengers.entries()) {
      const [x, z] = this.side(i % 2 ? -1 : 1);
      const along = (i - 1) * this.settings.handle;
      this.release(person, [x + Math.sin(yaw) * along, z - Math.cos(yaw) * along]);
      if (car.damage.wrecked || car.nuked) {
        this.people.blast(person, 'knockdown', new THREE.Vector3(car.x, car.y, car.z),
          BLAST_SETTINGS.people, car.nuked ? 'nuke' : 'blast', car.id);
      }
    }
    this.patient = undefined;
    this.stop = undefined;
  }

  private returnTrip(): void {
    const driver = this.car.driver;
    if (this.retry > 0 || this.cars.departurePhase(this.car) || (driver && driver.v >= 0.1)) return;
    this.retry = this.settings.retry;
    const from = driver ? { lane: driver.seg, s: driver.s } : this.bay.merge;
    const options = this.fleet.bays.flatMap(bay => {
      if ((bay.owner && bay.owner !== this) || !this.open(bay)) return [];
      const route = this.routeFor(from, bay.merge);
      return route ? [{ bay, route }] : [];
    });
    options.sort((a, b) => Number(a.bay !== this.bay) - Number(b.bay !== this.bay) || a.route.seconds - b.route.seconds);
    for (const { bay, route } of options) {
      const assigned = driver ? this.cars.traffic?.assign(driver, route.segments, bay.merge)
        : !this.apronBusy() && this.cars.queueDeparture(this.car, this.bay.apron, from, route.segments, bay.merge);
      if (!assigned) continue;
      if (bay !== this.bay) {
        this.bay.owner = undefined;
        this.bay = bay;
        bay.owner = this;
        this.reroutes++;
      }
      this.phase = 'aboard';
      this.cars.setEmergency(this.car, !!this.patient, true);
      return;
    }
    this.phase = 'waiting-hospital';
    this.cars.setEmergency(this.car, false, true);
  }

  private changeStop(): boolean {
    const driver = this.car.driver;
    if (!driver || !this.patient || this.retry > 0) return false;
    this.retry = this.settings.retry;
    for (const stop of this.stops(this.patient)) {
      if (stop.lane === driver.seg && Math.abs(stop.s - driver.s) < this.settings.replan) continue;
      const route = this.routeFor({ lane: driver.seg, s: driver.s }, stop);
      const meeting = route && this.meetingAt(this.patient, stop);
      if (!meeting || !this.cars.traffic?.assign(driver, route!.segments, stop)) continue;
      this.stop = stop;
      this.patient.awaitingAid = false;
      this.agree(this.patient, meeting);
      this.phase = 'reserved';
      this.reroutes++;
      this.cars.setEmergency(this.car, true, true);
      return true;
    }
    return false;
  }

  advance(dt: number): void {
    const car = this.car;
    if (this.phase === 'out-of-service') return;
    for (const medic of this.crew) {
      if (medic.away) medic.mesh.position.set(car.x, car.y, car.z);
    }
    if (this.broken || car.damage.wrecked || car.damage.burning || car.nuked ||
        this.crew.some(p => p.gone || (p.wounded && this.people.describe(p).condition !== 'fine'))) {
      this.fail();
      return;
    }
    if (this.patient && !this.fleet.calls.has(this.patient)) {
      this.patient.mesh.removeFromParent();
      this.patient.awaitingAid = false;
      this.patient = undefined;
      if (this.phase === 'approaching' || this.phase === 'stretcher') this.phase = 'regrouping';
    }
    this.retry -= dt;
    const driver = car.driver;
    if (this.patient && !this.patient.inCare) {
      const { x, z } = this.patient.mesh.position;
      this.patient.awaitingAid ||= this.phase === 'approaching' && dist(this.centre, [x, z]) <= this.settings.walkRange;
    }
    if (this.phase === 'reserved') {
      if (this.departure) return this.tryDeparture();
      if (!driver && !this.cars.departurePhase(car)) return this.fail();
      if (driver?.cause !== 'destination') {
        if (driver && this.patient && driver.wait > this.settings.blocked && driver.v < 0.1 && this.stop) {
          const { x, z } = this.patient.mesh.position;
          const destination = pointAt(this.cars.lanes!.segments[this.stop.lane], this.stop.s).p;
          if (dist([x, z], destination) > this.settings.walkRange || this.cars.bicycleWrecks.size) this.changeStop();
        }
        return;
      }
      this.cars.setEmergency(car, false, true);
      this.centre = this.boarding = this.side(1);
      this.phase = this.patient ? 'approaching' : 'regrouping';
      this.route = [];
    }
    if (this.phase === 'approaching' && this.patient) {
      const { x, z } = this.patient.mesh.position;
      if (this.blocked >= this.settings.blocked || dist(this.boarding, [x, z]) > this.settings.walkRange) {
        this.phase = 'regrouping';
        this.route = [];
      } else {
        if (!this.navigate([x, z], dt)) return;
        this.phase = 'stretcher';
        this.carry(this.patient);
      }
    }
    if (this.phase === 'stretcher' || this.phase === 'regrouping') {
      const ready = this.navigate(this.boarding, dt);
      if (this.patient?.inCare) this.carry(this.patient);
      if (!ready) return;
      this.board();
      if (this.patient && !this.patient.inCare) {
        if (this.changeStop()) return;
        this.patient.awaitingAid = false;
        this.callOff();
        this.patient = undefined;
      }
      this.patient?.mesh.removeFromParent();
      this.stop = undefined;
      this.phase = 'waiting-hospital';
    }
    if (this.phase === 'aboard' || this.phase === 'parking' || this.phase === 'waiting-hospital') {
      if (this.patient) this.patient.mesh.position.set(car.x, car.y, car.z);
      if (this.phase === 'waiting-hospital' || (this.phase === 'aboard' && !this.open())) {
        this.returnTrip();
        return;
      }
      if (this.phase === 'aboard') {
        if (driver?.cause === 'destination' && !this.apronBusy() && this.cars.backIntoStall(car, this.bay.apron)) {
          this.phase = 'parking';
          this.cars.setEmergency(car, false, false);
        }
        return;
      }
      if (this.cars.departurePhase(car)) return;
      if (!this.open()) return this.returnTrip();
      const [x, z] = this.bay.door;
      const yaw = car.facing * Math.PI / 180;
      const lateral = (x - car.x) * Math.cos(yaw) + (z - car.z) * Math.sin(yaw);
      this.centre = this.boarding = [car.x + lateral * Math.cos(yaw), car.z + lateral * Math.sin(yaw)];
      this.phase = 'handover';
      this.route = [];
    }
    if (this.phase === 'handover' && !this.open()) {
      const ready = this.navigate(this.boarding, dt);
      if (this.patient) this.carry(this.patient);
      if (!ready) return;
      this.patient?.mesh.removeFromParent();
      this.board();
      this.phase = 'waiting-hospital';
      return;
    }
    if (this.phase === 'handover') {
      if (this.patient) {
        const arrived = this.navigate(this.bay.door, dt);
        this.carry(this.patient);
        if (!arrived) return;
        this.patient.mesh.removeFromParent();
        this.patient.awaitingAid = false;
        this.fleet.calls.delete(this.patient);
        this.fleet.delivered++;
        this.phase = 'delivered';
      } else this.phase = 'available';
      this.board();
      this.patient = undefined;
    }
  }

  snapshot() {
    return { phase: this.phase, patientId: this.patient?.id ?? null, destination: this.bay.hospital,
      open: this.open(), vehicle: this.car.id, meeting: this.patient ? this.meeting ?? null : null, reroutes: this.reroutes, route: this.route.map(s => s.at),
      crew: this.crew.map(p => ({ id: p.id, aboard: p.away })),
      stretcher: this.bed.visible, entranceOpen: this.open(),
      x: this.car.x, z: this.car.z, blocker: this.cars.departureBlocker(this.car),
      driving: this.cars.departurePhase(this.car) ?? this.car.driver?.cause ?? null };
  }

  dispose(): void {
    this.patient?.mesh.removeFromParent();
    this.hideBed();
    this.bed.removeFromParent();
    this.bed.geometry.dispose();
    this.bed.material.dispose();
  }
}
