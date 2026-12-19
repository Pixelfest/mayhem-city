import * as THREE from 'three';
import { BLAST_SETTINGS } from '../blast/settings';
import type { PlayerModule } from '../player/player';
import { mergeSettings } from '../core/settings';
import { Officers } from './officers';
import { POLICE_SETTINGS } from './settings';
import RAPIER from '@dimforge/rapier3d-compat';
import { ROAD_SETTINGS } from '../world/roads/settings';
import { findLaneRoute, garageExitPath, laneAtFrontage, nearbyLanePositions, pointAt, type LanePosition, type Segment } from '../cars/lanes';
import type { Car, CarsModule } from '../cars/carsModule';
import type { BuildingsModule } from '../buildings/buildingsModule';
import type { ServiceStall } from '../buildings/plan';
import type { GameModule } from '../core/module';
import type { Point } from '../core/geometry2d';
import { personCapsule, type Person, type PeopleModule } from '../people/people';
import type { CombatEvent } from '../core/combatEvents';
import type { World } from '../core/world';

type Phase = 'available' | 'waiting' | 'leaving' | 'en-route' | 'arrived' | 'regrouping' | 'returning' | 'parking' | 'out-of-service';

export class PoliceService implements GameModule {
  readonly id = 'police';
  private base: {
    id: string;
    building: string;
    bays: { id: string; vehicle: string; connection: LanePosition | null }[];
  } | null = null;
  private vehicle: Car | undefined;
  private response: PoliceService | null = null;
  private escalated = false;
  private stall: ServiceStall | undefined;
  private crew: Person[] = [];
  private officers: Officers | null = null;
  private settings = POLICE_SETTINGS;
  private readonly boarding = new Map<Person, Point>();
  private phase: Phase = 'available';
  private apron: Segment | null = null;
  private inspection = 0;
  private routeRetry = 0;
  private destinationReport = 0;
  private returnTrip: ReturnType<typeof findLaneRoute> = null;
  private latestShot: { position: Point; count: number } | null = null;
  private active: ReturnType<PoliceService['planTrip']> = null;

  constructor(
    private readonly buildings: BuildingsModule,
    private readonly cars: CarsModule,
    private readonly people?: PeopleModule,
    private readonly player?: PlayerModule,
    private readonly role: Exclude<ServiceStall['id'], 'fire-engine'> = 'patrol',
  ) {}

  init(world: World): void {
    const lot = this.buildings.lots.find(({ publicSite }) => publicSite?.kind === 'police-station');
    if (!lot?.building || !lot.publicSite?.serviceStalls) return;
    const site = lot.publicSite;
    const lanes = this.cars.lanes;
    this.base = {
      id: site.id, building: lot.building.id,
      bays: lot.publicSite.serviceStalls.map((stall) => {
        const angle = stall.facing * Math.PI / 180;
        const outward: Point = [Math.sin(angle), -Math.cos(angle)];
        return { id: stall.id, vehicle: `${site.id}-${stall.id}`,
          connection: lanes ? laneAtFrontage(lanes, stall.exit, outward) : null };
      }),
    };
    this.stall = lot.publicSite.serviceStalls.find(({ id }) => id === this.role);
    const bay = this.base.bays.find(({ id }) => id === this.role);
    this.vehicle = this.cars.cars.find(({ id }) => id === bay?.vehicle);
    if (!this.vehicle || !this.people) return;
    this.settings = mergeSettings(POLICE_SETTINGS, world.city.settings?.police, 'settings.police');
    const response = this.role === 'response-van';
    if (this.player) this.officers = new Officers(world, this.people, this.player, this.settings, response);
    const car = this.vehicle;
    const count = response ? this.settings.responseCrew : this.settings.patrolCrew;
    this.crew = Array.from({ length: count }, (_, index) => {
      const person = this.people!.spawn(world,
        { id: `${car.id}-officer-${index + 1}`, x: car.x, z: car.z, facing: car.facing, hair: 'cap' },
        response ? this.settings.responseUniform : this.settings.patrolUniform);
      person.away = true;
      person.body.setEnabled(false);
      return person;
    });
    if (!response) {
      this.response = new PoliceService(this.buildings, this.cars, this.people, this.player, 'response-van');
      this.response.init(world);
    }
  }

  planTrip(destination: LanePosition) {
    const lanes = this.cars.lanes;
    const bay = this.base?.bays.find(({ id }) => id === this.role);
    if (!this.base || !lanes || !bay?.connection || !this.buildings.serviceGarageOpen(this.base.building)) return null;
    const car = this.vehicle;
    if (!car || car.nuked || car.damage.wrecked || car.damage.burning) return null;
    const section = lanes.segments[bay.connection.lane];
    const merge = { lane: section.id, s: bay.connection.s + this.cars.settings.police.turnReach };
    if (merge.s + this.cars.model(car.style).length / 2 >= section.length) return null;
    const route = findLaneRoute(lanes, merge, destination);
    return route ? { vehicle: bay.vehicle, from: bay.connection, merge, to: destination, ...route } : null;
  }

  request(destination: LanePosition): boolean {
    const { vehicle, stall, phase } = this;
    if (!vehicle || !stall || phase !== 'available' || !this.cars.lanes) return false;
    const trip = this.planTrip(destination);
    if (!trip) return false;
    const path = garageExitPath(this.cars.lanes, stall.at, stall.exit, trip.merge);
    const baseId = this.base!.building;
    if (!this.cars.queueDeparture(vehicle, path, trip.merge, trip.segments, destination,
      () => this.buildings.serviceGarageOpen(baseId))) return false;
    this.active = trip;
    this.destinationReport = this.latestShot?.count ?? 0;
    this.apron = path;
    this.phase = 'waiting';
    this.cars.setEmergency(vehicle, true, true);
    return true;
  }

  record(event: CombatEvent): void {
    if (event.actorId !== 'player') return;
    if (event.effect.kind === 'shot') {
      this.latestShot = { position: [event.position.x, event.position.z], count: (this.latestShot?.count ?? 0) + 1 };
      if (this.escalated && this.response?.latestShot) this.response.latestShot = { ...this.latestShot };
    } else if (event.effect.kind === 'death' &&
      (event.effect.source === 'player-pistol' || event.effect.source === 'player-rifle')) {
      const target = event.effect.targetId;
      if (!this.escalated && this.crew.some(({ id }) => id === target)) {
        this.escalated = true;
        if (this.response) this.response.latestShot = {
          position: this.latestShot?.position ?? [event.position.x, event.position.z], count: this.latestShot?.count ?? 0,
        };
      }
    }
  }

  update(dt: number): void {
    this.response?.update(dt);
    this.officers?.update(dt, this.crew, this.phase === 'arrived' ? this.latestShot?.position ?? null : null,
      this.phase === 'regrouping' ? this.boarding : undefined);
    if (this.latestShot && this.officers?.seen) {
      this.latestShot.position = this.officers.seen;
      this.inspection = this.cars.settings.police.inspectionTime;
    }
    if (!this.latestShot || !this.vehicle || !this.cars.lanes) return;
    this.routeRetry -= dt;
    if (this.routeRetry > 0) return;
    this.routeRetry = this.settings.routeRetry;
    const margin = this.cars.model(this.vehicle.style).length;
    const driver = this.vehicle.driver;
    if (this.phase === 'en-route' && this.active && driver &&
        driver.v < 0.1 && (driver.wait >= this.settings.detourWait || this.destinationReport !== this.latestShot.count)) {
      const origin = { lane: driver.seg, s: driver.s };
      const blocked = driver.wait >= this.settings.detourWait && driver.cause !== 'junction' ? driver.route[0] : undefined;
      const options = nearbyLanePositions(this.cars.lanes, this.latestShot.position, margin).slice(0, this.settings.destinationChoices);
      for (const stop of options) {
        const route = findLaneRoute(this.cars.lanes, origin, stop, (segment) => segment.id !== blocked);
        if (!route || !this.cars.traffic?.assign(driver, route.segments, stop)) continue;
        this.active = { ...this.active, to: stop, ...route };
        this.destinationReport = this.latestShot.count;
        break;
      }
    }
    if (this.phase !== 'available') return;
    for (const stop of nearbyLanePositions(this.cars.lanes, this.latestShot.position, margin).slice(0, this.settings.destinationChoices)) {
      if (this.request(stop)) return;
    }
  }

  /** Send the exercise around the first bend, so it tests a planned junction link. */
  startExercise(): boolean {
    const lanes = this.cars.lanes;
    const connection = this.base?.bays.find(({ id }) => id === this.role)?.connection;
    if (!lanes || !connection) return false;
    const road = lanes.segments[connection.lane];
    for (const link of road.next) {
      const next = lanes.segments[lanes.segments[link].next[0]];
      if (next && this.request({ lane: next.id, s: next.length / 2 })) return true;
    }
    return false;
  }

  afterPhysics(dt: number, world: World): void {
    this.response?.afterPhysics(dt, world);
    const car = this.vehicle;
    if (!car) return;
    if (car.nuked || car.damage.wrecked || car.damage.burning) {
      if (this.phase !== 'out-of-service') this.cars.haltServiceCar(car);
      this.phase = 'out-of-service';
    } else if (this.phase === 'waiting' && !car.driver && !this.cars.departurePhase(car)) {
      this.phase = 'out-of-service';
    }
    else if (this.phase === 'returning') {
      if (this.apron && car.driver?.cause === 'destination' && this.cars.backIntoStall(car, this.apron)) this.phase = 'parking';
    } else if (this.phase === 'parking') {
      if (!this.cars.departurePhase(car)) {
        this.phase = 'available';
        this.active = this.apron = this.returnTrip = this.latestShot = null;
        this.boarding.clear();
      }
    } else if (this.phase === 'arrived' || this.phase === 'regrouping') {
      this.inspection -= dt;
      if (this.inspection <= 0) this.beginReturn(car);
    } else if (this.active && this.phase !== 'out-of-service') {
      const driver = car.driver;
      if (driver?.cause === 'destination') {
        this.phase = 'arrived';
        this.inspection = this.cars.settings.police.inspectionTime;
      } else {
        this.phase = driver ? 'en-route' : this.cars.departurePhase(car) ?? 'waiting';
      }
    }
    const moving = this.phase === 'leaving' || this.phase === 'en-route';
    const responding = moving || this.phase === 'waiting';
    this.cars.setEmergency(car, responding, responding || this.phase === 'arrived' || this.phase === 'regrouping');
    if (this.escalated && this.phase === 'available' && this.response?.phase === 'available' &&
        !this.response.latestShot) this.escalated = false;
    const model = this.cars.model(car.style);
    const yaw = car.facing * Math.PI / 180;
    for (const [index, person] of this.crew.entries()) {
      if (!person.away || person.gone) continue;
      const side = (index === 0 ? -1 : 1) * model.width / 4;
      person.mesh.position.set(car.x + side * Math.cos(yaw), car.y, car.z + side * Math.sin(yaw));
      person.mesh.rotation.y = -yaw;
      if (this.phase === 'arrived') this.disembark(world, person, car, yaw, index);
      if (this.phase === 'out-of-service' && (car.nuked || car.damage.wrecked || car.damage.burning)) {
        this.disembark(world, person, car, yaw, index);
        if (!person.away && this.people && (car.nuked || car.damage.wrecked))
          this.people.blast(person, 'knockdown', new THREE.Vector3(car.x, car.y, car.z), BLAST_SETTINGS.people,
            car.nuked ? 'nuke' : 'blast', car.id);
      }
    }
  }

  private beginReturn(car: Car): void {
    this.inspection = this.cars.settings.police.returnRetry;
    const driver = car.driver;
    const graph = this.cars.lanes;
    const merge = this.active?.merge;
    if (!driver || !graph || !merge || !this.base) return;
    if (!this.buildings.serviceGarageOpen(this.base.building)) {
      this.phase = 'out-of-service';
      return;
    }

    if (!this.crew.some((person) => !person.wounded && !person.gone) && this.crew.length) {
      this.cars.haltServiceCar(car);
      this.phase = 'out-of-service';
      return;
    }
    const needsWalk = [...this.boarding].some(([person, at]) => !person.away && !person.gone &&
      Math.hypot(person.mesh.position.x - at[0], person.mesh.position.z - at[1]) > this.settings.boardingRoom + 1e-6);
    if (needsWalk) {
      this.phase = 'regrouping';
      return;
    }
    const route = findLaneRoute(graph, { lane: driver.seg, s: driver.s }, merge);
    if (!route || !this.cars.traffic?.assign(driver, route.segments, merge)) return;
    this.returnTrip = route;
    for (const person of this.crew) {
      if (person.gone || person.wounded) continue;
      person.away = true;
      person.body.setEnabled(false);
      person.revision++;
    }
    this.phase = 'returning';
  }

  private disembark(world: World, person: Person, car: Car, yaw: number, index: number): void {
    const { footClearance, footSpacing } = this.cars.settings.police;
    const lateral = this.cars.model(car.style).width / 2 + footClearance;
    const along = (index * 2 - (this.crew.length - 1)) * footSpacing;
    const x = car.x + lateral * Math.cos(yaw) + along * Math.sin(yaw);
    const z = car.z + lateral * Math.sin(yaw) - along * Math.cos(yaw);
    const cap = personCapsule(person.look.height);
    const foot = ROAD_SETTINGS.kerbHeight + 0.02;
    const position = { x, y: foot + cap.centerY, z };
    const shape = new RAPIER.Capsule(cap.halfHeight, cap.radius);
    if (world.physics.intersectionWithShape(position, { x: 0, y: 0, z: 0, w: 1 }, shape) != null ||
        this.crew.some((other) => !other.away && !other.gone &&
          Math.hypot(other.mesh.position.x - x, other.mesh.position.z - z) < cap.radius * 2)) return;
    this.boarding.set(person, [x, z]);
    person.mesh.position.set(x, foot, z);
    person.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, false);
    person.body.setTranslation(position, false);
    person.body.setNextKinematicTranslation(position);
    person.body.setEnabled(true);
    person.away = false;
    person.revision++;
  }

  private unitSnapshot() {
    return this.base && {
      ...this.base, phase: this.phase, blocker: this.vehicle ? this.cars.departureBlocker(this.vehicle) ?? null : null, trip: this.active, returnTrip: this.returnTrip, incident: this.latestShot,
      crew: this.crew.map((person) => ({ id: person.id, aboard: person.away, x: person.mesh.position.x, z: person.mesh.position.z })),
      shots: this.officers?.shots ?? 0, hits: this.officers?.hits ?? 0,
      destination: this.active && this.cars.lanes ? pointAt(this.cars.lanes.segments[this.active.to.lane], this.active.to.s).p : null,
    };
  }
  snapshot() {
    const unit = this.unitSnapshot();
    return unit && { ...unit, level: this.escalated ? 2 : this.latestShot ? 1 : 0,
      response: this.response?.unitSnapshot() ?? null };
  }

  dispose(): void {
    this.response?.dispose();
    this.officers?.dispose();
  }

}
