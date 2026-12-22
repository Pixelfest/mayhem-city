import * as THREE from 'three';
import { BLAST_SETTINGS } from '../blast/settings';
import type { Car, CarsModule } from '../cars/carsModule';
import type { CityData } from '../core/city';
import type { GameModule } from '../core/module';
import type { Game } from '../game/game';
import type { PedestriansModule } from '../people/pedestrians/pedestriansModule';
import type { AmbulanceService } from '../services/ambulance';
import type { FireService } from '../services/fire';
import type { PoliceService } from '../services/police';
import { townRadius } from '../world/roads/voronoi';

/**
 * The measuring scenarios (docs/plans/PERFORMANCE.md, "Meten"): the sandbox's town with only a part
 * of what lives in it, or with trouble going on all over it. `tests/perf/baseline.spec.ts` picks
 * them with `BASELINE_CASES`.
 */

/** The sandbox's town with `perLot` walkers and `carsPerLot` cars in every zone (undefined: as in the sandbox). */
export function measureCity(city: CityData, perLot?: number, carsPerLot?: number): CityData {
  const settings = { ...city.settings };
  if (perLot !== undefined) settings.people = { ...(settings.people as object), perLot };
  if (carsPerLot !== undefined)
    settings.cars = { ...(settings.cars as object), perLot: { core: carsPerLot, inner: carsPerLot, outskirts: carsPerLot } };
  return { ...city, publicSites: true, settings };
}

/** Walkers per lot for a crowd of about 8,000 (10 at 800 lots; the most a lot can have). */
export const densePerLot = (city: CityData): number => Math.max(1, Math.min(10, Math.round(8000 / (city.town?.lots ?? 800))));

/** The same town with one hospital, as a player would get it (`service-exits`). */
export const serviceTown = (city: CityData): CityData => ({ ...chaosCity(city), secondHospital: false });

/** The town of the chaos scenarios: the sandbox with a police station, a fire station and two hospitals. */
export const chaosCity = (city: CityData): CityData =>
  ({ ...measureCity(city), policeStation: true, fireStation: true, hospital: true, secondHospital: true });

const CHAOS = {
  /** Burning cars at any time, spread on a circle of this share of the town's radius. */
  fires: 5,
  fireRadius: 0.6,
  /** Wounded walkers the ambulances are called for. */
  patients: 4,
  /** Every this many seconds: you shoot (the police keeps coming) and the fleeing driver panics again. */
  every: 5,
  /**
   * Trees this near (m) the fire station's exit are felled. The engine no longer needs it (station
   * exits are kept free of trees); it stays so the measured town is the same as in earlier measurements.
   */
  clearTrees: 12,
  /** A fleeing car that got less far than this (m) in that time is stuck: another one takes over. */
  stuck: 5,
  /** Buildings damaged in the variant with wrecks, and their least number of storeys. */
  wrecks: 16,
  storeys: 5,
};

/**
 * Keeps the town busy on the simulation clock, with what the game already does: cars burning (a fire
 * engine puts them out, and another one catches fire), wounded walkers for the ambulances, shots for
 * the police and a car that keeps fleeing. It also counts what is going on, for the measurement.
 */
export class ChaosDirector implements GameModule {
  readonly id = 'measure-director';
  private time = 0;
  private next = 0;
  private started = false;
  private readonly fires: { at: [number, number]; car?: Car }[] = [];
  private readonly used = new Set<Car>();
  private flight?: { car: Car; from: [number, number] };
  private readonly flightPoint: [number, number];
  private readonly last = new Map<Car, [number, number]>();
  private minFires = Infinity;
  private fleeingSteps = 0;
  private steps = 0;
  private flown = 0;
  private readonly driven = new Map<string, number>();
  /** Buildings the director damaged (the variant with wrecks). */
  private damaged: string[] = [];

  constructor(private readonly game: Game, private readonly withWrecks: boolean, private readonly fellTrees = true) {
    const radius = townRadius(game.world.city.town?.lots ?? 200);
    const around = (angle: number, share: number): [number, number] =>
      [Math.cos(angle) * radius * share, Math.sin(angle) * radius * share];
    for (let i = 0; i < CHAOS.fires; i++) this.fires.push({ at: around((i / CHAOS.fires) * Math.PI * 2, CHAOS.fireRadius) });
    this.flightPoint = around(Math.PI / CHAOS.fires, 0.5);
  }

  private get cars(): CarsModule {
    return this.game.world.get<CarsModule>('cars');
  }

  private nearest(at: [number, number], fits: (car: Car) => boolean): Car | undefined {
    let best: Car | undefined;
    let off = Infinity;
    for (const car of this.cars.cars) {
      const d = Math.hypot(car.x - at[0], car.z - at[1]);
      if (d < off && !car.emergency && !car.nuked && !car.damage.wrecked && !car.damage.burning && fits(car)) {
        best = car;
        off = d;
      }
    }
    return best;
  }

  /** Sets a parked car alight with a blast so small that nothing else takes damage. */
  private light(fire: { at: [number, number]; car?: Car }): void {
    fire.car = this.nearest(fire.at, (car) => !car.driver && !this.used.has(car));
    if (!fire.car) return;
    this.used.add(fire.car);
    this.cars.blast(new THREE.Vector3(fire.car.x, fire.car.y + 0.7, fire.car.z), 0.05);
  }

  private flee(): void {
    const traffic = this.cars.traffic;
    if (!traffic) return;
    let flight = this.flight;
    const driver = flight?.car.driver;
    const stuck = flight && Math.hypot(flight.car.x - flight.from[0], flight.car.z - flight.from[1]) < CHAOS.stuck;
    if (!flight || !driver || driver.gone || flight.car.damage.burning || stuck) {
      const old = flight?.car;
      const car = this.nearest(this.flightPoint, (c) => c !== old && !!c.driver && c.driver.bicycleSpeed === undefined);
      flight = car && { car, from: [car.x, car.z] };
    }
    if (!flight) return;
    flight.from = [flight.car.x, flight.car.z];
    this.flight = flight;
    traffic.panic(flight.car.driver!);
  }

  private injure(): void {
    const { people, world } = this.game;
    const walkers = world.get<PedestriansModule>('pedestrians').walkers();
    const outside = walkers.filter((w) => !w.indoors);
    const direction = new THREE.Vector3(1, 0, 0);
    for (let i = 0; i < CHAOS.patients && outside.length; i++) {
      const person = people.byId(outside[Math.floor((i + 0.5) * outside.length / CHAOS.patients)].id);
      const { x, z } = person.mesh.position;
      const chest = new THREE.Vector3(x, 1.2, z);
      people.strike(person, 'torso', chest, direction, chest.clone().sub(direction), 0);
    }
  }

  /** Fells the trees round the fire station's exit (`CHAOS.clearTrees`). */
  private clearExit(): void {
    const exit = this.game.buildings.lots.find((l) => l.publicSite?.kind === 'fire-station')?.publicSite?.serviceStalls?.[0]?.exit;
    if (!exit) return;
    const { foliage } = this.game;
    const at = new THREE.Vector3(exit[0], 0, exit[1]);
    for (const tree of foliage.blast(at, { bushes: 0, fell: CHAOS.clearTrees, burn: 0, leaves: 0 }).felled) foliage.fell(tree);
  }

  /** Damages ordinary buildings spread over the town, the same hit a rocket in a wall would do. */
  private wreck(): void {
    const { buildings } = this.game;
    const civic = new Set(buildings.lots.filter((l) => l.publicSite).map((l) => l.building?.id));
    const pool = buildings.list().filter((b) => b.storeys >= CHAOS.storeys && !civic.has(b.id));
    const stride = Math.max(1, Math.floor(pool.length / CHAOS.wrecks));
    const normal = new THREE.Vector3(-1, 0, 0);
    for (let first = 0; first < stride && this.damaged.length < CHAOS.wrecks; first++) {
      for (let i = first; i < pool.length && this.damaged.length < CHAOS.wrecks; i += stride) {
        const outline = pool[i].outline;
        const west = Math.min(...outline.map(([x]) => x));
        const middle = outline.reduce((sum, [, z]) => sum + z, 0) / outline.length;
        const point = new THREE.Vector3(west - 0.05, 1.5, middle);
        buildings.damage({ point, normal, radius: BLAST_SETTINGS.hole.radius, power: BLAST_SETTINGS.hole.power });
        if (!buildings.isWhole(pool[i].id)) this.damaged.push(pool[i].id);
      }
    }
  }

  update(dt: number): void {
    if (!this.started) {
      this.started = true;
      if (this.fellTrees) this.clearExit();
      this.injure();
      // The fire farthest from the station first: the engine is on its way the longest.
      const station = this.game.buildings.lots.find((l) => l.publicSite?.kind === 'fire-station')?.publicSite?.at;
      if (station) {
        const off = (f: { at: [number, number] }) => Math.hypot(f.at[0] - station[0], f.at[1] - station[1]);
        this.fires.sort((a, b) => off(b) - off(a));
      }
      if (this.withWrecks) this.wreck();
    }
    for (const fire of this.fires) if (!fire.car?.damage.burning) this.light(fire);
    if (this.time >= this.next) {
      this.next += CHAOS.every;
      this.flee();
      const { world, player } = this.game;
      world.reportCombat({ kind: 'shot' }, player.position, 'pistol', 'player');
    }
    this.time += dt;
  }

  afterPhysics(): void {
    this.steps++;
    this.minFires = Math.min(this.minFires, this.fires.filter((f) => f.car?.damage.burning).length);
    const fleeing = this.flight?.car.driver && this.cars.traffic?.fleeing(this.flight.car.driver);
    if (fleeing) this.fleeingSteps++;
    for (const car of this.cars.cars) {
      const flight = car === this.flight?.car;
      if (!car.emergency && !flight) continue;
      const at = this.last.get(car);
      const moved = at ? Math.hypot(car.x - at[0], car.z - at[1]) : 0;
      if (flight) this.flown += moved;
      else this.driven.set(car.id, (this.driven.get(car.id) ?? 0) + moved);
      this.last.set(car, [car.x, car.z]);
    }
  }

  /** Starts counting anew (a measurement calls it before the steps it times). */
  reset(): void {
    this.minFires = Infinity;
    this.fleeingSteps = this.steps = this.flown = 0;
    this.driven.clear();
    this.last.clear();
  }

  /** What went on since `reset`: fires, how far the vehicles came, what the services are doing. */
  report() {
    const { world, buildings } = this.game;
    const metres = (v: number) => Math.round(v);
    const police = world.find<PoliceService>('police')?.snapshot();
    return {
      steps: this.steps,
      minCarFires: this.minFires === Infinity ? 0 : this.minFires,
      fleeingSteps: this.fleeingSteps,
      fledMetres: metres(this.flown),
      drivenMetres: Object.fromEntries([...this.driven].filter(([, v]) => v >= 1).map(([id, v]) => [id, metres(v)])),
      fire: world.find<FireService>('fire-service')?.snapshot().phase,
      police: police ? [police.phase, police.response?.phase] : [],
      ambulances: world.find<AmbulanceService>('ambulance')?.snapshot().units.map((u) => u.phase) ?? [],
      wrecks: this.damaged.filter((id) => !buildings.isWhole(id)).length,
      colliders: world.physics.colliders.len(),
    };
  }

  dispose(): void {}
}

/** `fellTrees` false: leaves the trees round the fire station alone (`service-exits`). */
export async function startChaos(game: Game, withWrecks = false, fellTrees = true): Promise<void> {
  game.ground.grid.visible = false;
  await game.world.add(new ChaosDirector(game, withWrecks, fellTrees));
}
