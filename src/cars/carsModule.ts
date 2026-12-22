import type { IncidentRegistry } from '../incidents/registry';
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { BuildingsModule } from '../buildings/buildingsModule';
import type { ParkingSpot } from '../buildings/plan';
import { CAR_STYLES, carClass, type CarPaint, type CarSpec, type CarStyle } from '../core/city';
import { distanceToLine, type Point } from '../core/geometry2d';
import { facingToYaw, round, yawToFacing } from '../core/math';
import type { GameModule } from '../core/module';
import { hash32, Rng } from '../core/rng';
import { mergeSettings } from '../core/settings';
import type { World } from '../core/world';
import type { PeopleModule, Person } from '../people/people';
import type { PedestriansModule } from '../people/pedestrians/pedestriansModule';
import { isCrossing, type Way } from '../people/pedestrians/network';
import { RUN_SPEED, type PlayerModule } from '../player/player';
import type { RoadsModule } from '../world/roads/roadsModule';
import { ROAD_SETTINGS } from '../world/roads/settings';
import { serviceStyle, sweep, sweptLanes, type Stretch } from './serviceExit';
import { buildLanes, nearestLane, pointAt, reverseGaragePath, type LaneGraph, type LanePosition, type Segment } from './lanes';
import type { DetailSettings } from '../core/detail';
import type { BlastForce } from '../people/casualties';
import { canBeWounded, type Gun } from '../people/damage';
import type { Impact } from '../weapon/gun';
import { crackGeometry, paneShape, teethGeometry, type PaneShape } from './glass';
import { buildCar, carGeometries, partAt, type CarModel, type LightBox, type PartRange } from './model';
import { CAR_SETTINGS, type CarSettings } from './settings';
import { Traffic, type Driver, type TrafficObstacle, type TrafficRhythm } from './traffic';
import { checkPeriods, LEVELS } from '../incidents/rhythm';
import { MovingGrid } from '../core/spatial';

export interface Car {
  id: string;
  style: CarStyle;
  /** Its paint (a name, or `steel`) and the colour. */
  paint: CarPaint | 'steel';
  colour: number;
  /** Parked: where it stands. Driving: where it is now (kept up to date). */
  x: number;
  y: number;
  z: number;
  facing: number;
  driver: Driver | null;
  /** Its collider: fixed when parked, a kinematic body's when driving. */
  collider: number;
  body: RAPIER.RigidBody | null;
  /**
   * Simulation LOD: a driving car on level 2 has its body switched off (`idle`): it is not moved in
   * Rapier, and shots find it through the `cars` layer (`castIdle`). `rest`: where its collider
   * stood at the last physics step, and whether it was off then. `wokeAt`: the step an incident
   * close by switched it on; it stays on in that step.
   */
  idle?: boolean;
  rest?: { x: number; z: number; facing: number; idle: boolean };
  wokeAt?: number;
  damage: CarDamage;
  monitor?: { barrel: THREE.Mesh; yaw: number; pitch: number; broken: boolean };
  emergency?: { siren: boolean; light: boolean; broken: boolean };
  /** Caught by a nuke: burnt out (stands for good), or gone altogether. */
  nuked?: 'burnt' | 'gone';
}

/** What has happened to a car. */
export interface CarDamage {
  health: number;
  /** Bullets that struck it. */
  hits: number;
  /** Its broken glass panes (model.ts `PartRange.pane`). */
  broken: Set<number>;
  /** Cracks webs on its windscreen, while that is splintered but still in. */
  webs: number;
  /** Whether the car is producing fire. */
  burning: boolean;
  /** Seconds to explosion in timed profiles. */
  explosionFuse: number | null;
  extinguished?: boolean;
  /** Blown to pieces: gone from the street. */
  wrecked: boolean;
  /** Its own meshes, once it is damaged (see `Own`). */
  own: Own | null;
  /** Smoke and flames owed (fractions of a puff carried over to the next step). */
  owed: { smoke: number; flames: number; soot: number };
  /** Its alarm has gone off (parked cars, once). */
  alarm: boolean;
}

/**
 * A damaged car leaves the batch for meshes of its own: a copy of its body (paint in the vertex
 * colours) whose broken windows turn black, four wheels, its bullet holes and what is left of its
 * glass (glass.ts), which then move with it.
 */
interface Own {
  group: THREE.Group;
  body: THREE.Mesh;
  wheels: THREE.Mesh[];
  /** Jagged glass and cracks, by pane. */
  glass: { pane: number; mesh: THREE.Mesh }[];
}

/** What each style's body is made of: its geometry (for the batch and for copies), its parts, and a picker for bullets. */
interface Shape {
  body: THREE.BufferGeometry;
  wheel: THREE.BufferGeometry;
  ranges: PartRange[];
  /** Body and wheels in one geometry, drawn nowhere: bullets are cast against it. Vertices past `body` are wheels. */
  picker: THREE.Mesh;
}

/** What else the cars need from the game: smoke and flames (the blast module's) and an explosion. */
export interface CarEffects {
  smoke(at: THREE.Vector3, velocity: THREE.Vector3, size: number, life: number, color: number): void;
  flame(at: THREE.Vector3, velocity: THREE.Vector3, size: number, life: number, color: number): void;
  explode(at: THREE.Vector3): void;
  /** It will blow up here: buildings close by are broken up ahead (in the background). */
  expect?(at: THREE.Vector3): void;
}

const UP = new THREE.Vector3(0, 1, 0);
/** Cells (m) of the index of people `runOver` builds; a cell's key. */
/** How far (m) someone may have moved since the index was made, within one step. */
const RUN_SLACK = 2;

/** Where a car is in the batch: its body and its four wheels (fl, fr, rl, rr). */
interface Drawn {
  car: Car;
  model: CarModel;
  body: number;
  wheels: number[];
}

/**
 * The car material: the batch colour (the paint) only where `paintMask` is 1; glass, tyres,
 * lights and trim keep their own colours.
 */
function paintMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.6, metalness: 0.1 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float paintMask;')
      .replace(
        '#include <color_vertex>',
        THREE.ShaderChunk.color_vertex.replace(
          'vColor *= getBatchingColor( getIndirectIndex( gl_DrawID ) );',
          'vColor.rgb *= mix( vec3( 1.0 ), getBatchingColor( getIndirectIndex( gl_DrawID ) ).rgb, paintMask );',
        ),
      );
  };
  material.customProgramCacheKey = () => 'car-paint';
  return material;
}

/** Picks a key of `weights` by its share. */
function pick<K extends string>(weights: Record<K, number>, rng: Rng): K {
  const entries = Object.entries(weights) as [K, number][];
  let x = rng.next() * entries.reduce((s, [, w]) => s + w, 0);
  for (const [k, w] of entries) if ((x -= w) < 0) return k;
  return entries[entries.length - 1][0];
}

/**
 * Cars: in a town, `perLot` per lot, of which `drivingShare` drive the streets (traffic.ts on the
 * lane graph of lanes.ts) and the rest park on their own lot (driveway, then car park) or the
 * nearest free bay; plus any the city file places by hand. Each style is built once (model.ts)
 * and drawn as InstancedMeshes (painted parts, the rest, the wheels); brake lights and indicators
 * that are on are one more InstancedMesh for all cars. Parked cars have fixed box colliders,
 * driving ones kinematic boxes that follow them. Damage: holes, broken glass, fire, blowing up and running people over (docs/cars.md#damage).
 */
interface GarageDeparture {
  path: Segment;
  /** The way out of the bay: `path` itself, or what it is the reverse of. */
  out: Segment;
  /** Seconds it has stood at the kerb, waiting for the road. */
  waited?: number;
  merge: LanePosition;
  route: number[];
  destination: LanePosition;
  travelled: number;
  phase: 'waiting' | 'leaving';
  reverse?: boolean;
  baseOpen?: () => boolean;
  blocker?: 'person' | 'vehicle' | 'solid';
}

/** What a way between a bay and the road needs of the road (`CarsModule.roadRoom`). */
interface RoadRoom {
  /** The stretches of lane others keep clear. */
  stretches: Stretch[];
  /** How far along the path the vehicle can come without being in anyone's way. */
  hold: number;
  /** The ground it drives over from there on. */
  swept: { x: number; z: number }[];
}

export class CarsModule implements GameModule {
  readonly id = 'cars';
  readonly group = new THREE.Group();
  readonly cars: Car[] = [];
  /** The `cars` and `drivers` layers of the spatial index (positions read when they sort). */
  private carLayer: MovingGrid | null = null;
  private driverLayer: MovingGrid | null = null;
  /** Reused lists of what the index found (`core/spatial.ts`). */
  private readonly nearCars: number[] = [];
  private readonly nearDrivers: number[] = [];
  private readonly nearPeople: number[] = [];
  private readonly departures = new Map<Car, GarageDeparture>();
  /** Service vehicles on their way back, with the way out of the bay they will back into. */
  private readonly homeward = new Map<Car, Segment>();
  private readonly roadRooms = new WeakMap<Segment, RoadRoom>();
  private readonly parkedDrivers = new WeakMap<Car, Driver>();
  private readonly serviceCars: Car[] = [];
  /** The `service` incident of each emergency vehicle out on a call. */
  private readonly serviceIncidents = new Map<Car, number>();
  /** The `flee` incident of each car fleeing. */
  private readonly fleeIncidents = new Map<Car, number>();
  /** When drivers decide (simulation LOD): the clock and the levels, given to `Traffic.step`. */
  private rhythm!: TrafficRhythm;
  private readonly stoppedTraffic = new Set<Car>();
  readonly bicycleWrecks = new Set<TrafficObstacle>();
  private readonly trafficObstacles: TrafficObstacle[] = [];
  settings!: CarSettings;
  readonly models = new Map<CarStyle, CarModel>();
  lanes: LaneGraph | null = null;
  traffic: Traffic | null = null;
  /** Town cars that found no place to park. */
  unplaced = 0;
  /** Every car's body and wheels, all styles in one draw call. */
  private batch: THREE.BatchedMesh | null = null;
  private drawn: Drawn[] = [];
  private signals: THREE.InstancedMesh | null = null;
  private readonly byCollider = new Map<number, Car>();
  /** The crossing (lanes.ts) of each crossing way of the walkers' network. */
  private readonly crossingOf = new Map<Way, number>();
  private world!: World;
  private ground = 0;
  private readonly people: { x: number; z: number }[] = [];
  private drawnOf = new Map<Car, Drawn>();
  private readonly shapes = new Map<CarStyle, Shape>();
  /** Bullet holes on cars, oldest first, at most `maxMarks`. */
  private readonly marks: { car: Car; mesh: THREE.Mesh }[] = [];
  private maxMarks = 60;
  private markGeometry!: THREE.BufferGeometry;
  private markMaterial!: THREE.MeshBasicMaterial;
  /** The material of damaged cars' own meshes (paint in the vertex colours). */
  private readonly ownMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.6, metalness: 0.1 });
  private readonly pickMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  private damageRng!: Rng;
  private glassRng!: Rng;
  private shardMaterial!: THREE.MeshStandardMaterial;
  private crackMaterial!: THREE.MeshBasicMaterial;
  /** Panes that may still throw shards this step (a blast breaks many at once). */
  private shardPanes = 0;
  private buildings: BuildingsModule | null = null;
  /** Smoke, flames and explosions: set by the game (the blast module comes after the cars). */
  effects: CarEffects | null = null;
  /** People run over, cars blown up, pieces thrown. */
  ranOver = 0;
  blownUp = 0;
  pieces = 0;

  constructor(
    private readonly crowd: PeopleModule | null = null,
    private readonly player: PlayerModule | null = null,
    private readonly fires: IncidentRegistry | null = null,
    private readonly persistentFire = false,
  ) {}

  init(world: World): void {
    this.world = world;
    this.settings = mergeSettings(CAR_SETTINGS, world.city.settings?.cars, 'settings.cars');
    checkPeriods(this.settings.traffic.decideEvery, LEVELS, 'settings.cars.traffic.decideEvery');
    const incidents = this.fires;
    incidents?.onReport((x, z, r) => this.wakeNear(x, z, r));
    this.rhythm = {
      frame: 0,
      time: 0,
      level: incidents ? (x, z) => incidents.level(x, z) : () => 0,
      periods: this.settings.traffic.decideEvery,
      audit: null,
    };
    // Two moving layers: the cars (their centres; widened by half a car's diagonal as each is added) and
    // the traffic's drivers (blasts stop them). A car or driver moves at most a service car's top speed
    // in one step, and a step is at most 1/60 s.
    const top = Math.max(this.settings.traffic.flee.speed, this.settings.traffic.service.speed) * world.clock.baseStep;
    const tick = () => world.clock.frame;
    this.carLayer = world.spatial.register('cars', new MovingGrid(world.spatial.bounds, {
      count: () => this.cars.length,
      positions: (xs, zs, n) => {
        for (let i = 0; i < n; i++) {
          const car = this.cars[i];
          if (car.nuked === 'gone') continue;
          xs[i] = car.x;
          zs[i] = car.z;
        }
      },
    }, { tick, slack: top }));
    this.driverLayer = world.spatial.register('drivers', new MovingGrid(world.spatial.bounds, {
      count: () => this.traffic?.drivers.length ?? 0,
      positions: (xs, zs, n) => {
        const drivers = this.traffic?.drivers ?? [];
        for (let i = 0; i < n; i++) {
          xs[i] = drivers[i].x;
          zs[i] = drivers[i].z;
        }
      },
    }, { tick, slack: top }));
    this.damageRng = world.rng.fork('car-damage');
    this.buildings = world.modules.find((m): m is BuildingsModule => m.id === 'buildings') ?? null;
    const dmg = this.settings.damage;
    this.markGeometry = new THREE.CircleGeometry(dmg.holeSize, 7).rotateX(-Math.PI / 2);
    this.markMaterial = new THREE.MeshBasicMaterial({ color: dmg.colours.hole });
    this.glassRng = world.rng.fork('car-glass');
    this.shardMaterial = new THREE.MeshStandardMaterial({ color: dmg.colours.shard, roughness: 0.15, metalness: 0, emissive: 0x2a3a3e, side: THREE.DoubleSide, flatShading: true });
    this.crackMaterial = new THREE.MeshBasicMaterial({ color: dmg.colours.crack, side: THREE.DoubleSide });
    this.shardPanes = dmg.glass.panesPerStep;
    this.group.name = 'cars';
    world.scene.add(this.group);
    const town = world.modules.find((m): m is RoadsModule => m.id === 'roads')?.town ?? null;
    this.ground = town ? ROAD_SETTINGS.kerbHeight : 0;
    const rng = world.rng.fork('cars');
    if (town) {
      const walkers = world.modules.find((m): m is PedestriansModule => m.id === 'pedestrians');
      const net = walkers?.network;
      const jaywalks = (net?.ways ?? [])
        .filter((w) => w.kind === 'jaywalk')
        .map((w) => {
          const a = net!.nodes[w.a];
          const b = net!.nodes[w.b];
          const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
          return { centre: [(a.x + b.x) / 2, (a.z + b.z) / 2] as Point, across: [(b.x - a.x) / l, (b.z - a.z) / l] as Point, halfAcross: w.halfAcross };
        });
      this.lanes = buildLanes(town.graph, this.settings, jaywalks);
      this.traffic = new Traffic(this.lanes, this.settings);
      if (net)
        for (const w of net.ways) {
          if (!isCrossing(w.kind)) continue;
          const a = net.nodes[w.a];
          const b = net.nodes[w.b];
          const mid: Point = [(a.x + b.x) / 2, (a.z + b.z) / 2];
          const c = this.lanes.crossings.find((x) => Math.hypot(x.centre[0] - mid[0], x.centre[1] - mid[1]) < 3);
          if (c) this.crossingOf.set(w, c.id);
        }
      this.townCars(world, rng);
    }
    let hospitalStaffed = false;
    for (const { publicSite } of this.buildings?.lots ?? []) {
      if (!publicSite) continue;
      if (publicSite.kind === 'hospital') {
        if (hospitalStaffed) continue;
        hospitalStaffed = true;
      }
      for (const stall of publicSite.serviceStalls ?? []) {
        const style = serviceStyle(stall.id);
        const paint = this.paintFor(style, rng.fork(stall.id), style === 'truck-fire' ? 'red' : 'white');
        const colour = style === 'truck-fire' ? this.settings.fireEngine.colour : paint.colour;
        const car = this.addParked(`${publicSite.id}-${stall.id}`, style, paint.paint, colour,
          stall.at[0], this.ground, stall.at[1], stall.facing);
        car.emergency = { siren: false, light: false, broken: false };
        if (style === 'truck-fire') car.monitor = this.addMonitor(car);
        this.serviceCars.push(car);
      }
    }
    for (const spec of world.city.cars ?? []) this.placeByHand(spec, world);
    this.draw();
  }

  /** The model of a style, built on first use. */
  model(style: CarStyle): CarModel {
    let m = this.models.get(style);
    if (!m) {
      m = buildCar(this.settings.models[style], this.settings);
      this.models.set(style, m);
    }
    return m;
  }

  /** A paint for a car of this style: steel for the wedge, vans often white, else the colour mix. */
  private paintFor(style: CarStyle, rng: Rng, asked?: CarPaint): { paint: CarPaint | 'steel'; colour: number } {
    const s = this.settings;
    if (s.models[style].steel) return { paint: 'steel', colour: s.steel[rng.int(0, s.steel.length - 1)] };
    const paint = asked ?? (carClass(style) === 'van' && rng.chance(s.vanWhite) ? 'white' : pick(s.paintMix, rng));
    return { paint, colour: s.paints[paint] };
  }

  /** The town's own cars: how many per lot, which drive, where the others park. */
  private townCars(world: World, rng: Rng): void {
    const town = world.modules.find((m): m is RoadsModule => m.id === 'roads')!.town!;
    const plans = world.modules.find((m): m is BuildingsModule => m.id === 'buildings')?.lots ?? [];
    const planOf = new Map(plans.map((p) => [p.lot, p]));
    const s = this.settings;
    const count = rng.fork('count');
    // How many cars each lot has: the whole part of its zone's number, and the rest by chance.
    const owners: string[] = [];
    for (const lot of town.lots) {
      const per = s.perLot[planOf.get(lot.id)?.zone ?? 'inner'] ?? 0;
      const n = Math.floor(per) + (count.chance(per - Math.floor(per)) ? 1 : 0);
      for (let i = 0; i < n; i++) owners.push(lot.id);
    }
    const order = rng.fork('order');
    for (let i = owners.length - 1; i > 0; i--) {
      const j = order.int(0, i);
      [owners[i], owners[j]] = [owners[j], owners[i]];
    }
    const driving = Math.round(owners.length * s.drivingShare);
    const looks = rng.fork('looks');
    const { 'sedan-police': _patrol, 'van-police': _response, 'truck-fire': _fire, 'van-ambulance': _ambulance, ...civilianMix } = s.mix;
    const car = (n: number) => {
      const style = pick(civilianMix, looks);
      return { id: `car-${n}`, style, ...this.paintFor(style, looks) };
    };

    // Driving: spread over the lanes, `startGap` apart.
    const traffic = this.traffic!;
    const lanes = this.lanes!;
    const total = lanes.lanes.reduce((sum, id) => sum + lanes.segments[id].length, 0);
    const where = rng.fork('start');
    const taken: { x: number; z: number }[] = [];
    let n = 0;
    for (let i = 0; i < driving; i++) {
      const c = car(n++);
      const m = this.model(c.style);
      let placed = false;
      for (let attempt = 0; attempt < 40 && !placed; attempt++) {
        let at = where.next() * total;
        const lane = lanes.lanes.find((id) => (at -= lanes.segments[id].length) < 0) ?? lanes.lanes[0];
        const seg = lanes.segments[lane];
        if (seg.length < m.length + 2) continue;
        const along = where.range(m.length / 2 + 1, seg.length - m.length / 2 - 1);
        const p = seg.pts[0];
        const q = seg.pts[1];
        const x = p[0] + ((q[0] - p[0]) * along) / seg.length;
        const z = p[1] + ((q[1] - p[1]) * along) / seg.length;
        if (taken.some((t) => Math.hypot(t.x - x, t.z - z) < s.startGap)) continue;
        taken.push({ x, z });
        this.addDriver(c.id, c.style, c.paint, c.colour, traffic.add(c.id, { length: m.length, width: m.width, wheelbase: s.models[c.style].wheelbase }, lane, along, rng.fork(c.id)));
        placed = true;
      }
      if (!placed) this.unplaced++;
    }

    // Parked: own lot first (driveway, then a bay), else the nearest free bay within reach.
    const free = new Map<string, ParkingSpot[]>();
    const all: { lot: string; spot: ParkingSpot }[] = [];
    for (const p of plans) {
      const spots = [...p.parking].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'driveway' ? -1 : 1));
      free.set(p.lot, spots);
      for (const spot of spots) all.push({ lot: p.lot, spot });
    }
    const used = new Set<ParkingSpot>();
    const centre = new Map(town.lots.map((l) => [l.id, [l.door.x, l.door.z] as Point]));
    for (const lot of owners.slice(driving)) {
      const c = car(n++);
      const fits = (q: ParkingSpot) => q.kind === 'bay' || this.model(c.style).length <= s.drivewayLength;
      let spot = (free.get(lot) ?? []).find((q) => !used.has(q) && fits(q));
      if (!spot) {
        const [x, z] = centre.get(lot)!;
        let near = s.parkingReach;
        for (const q of all) {
          if (used.has(q.spot) || q.spot.kind !== 'bay') continue;
          const d = Math.hypot(q.spot.x - x, q.spot.z - z);
          if (d < near) {
            near = d;
            spot = q.spot;
          }
        }
      }
      if (!spot) {
        this.unplaced++;
        continue;
      }
      used.add(spot);
      // Not quite in the middle of the bay, not quite straight.
      const jitter = rng.fork(c.id);
      const turn = jitter.range(-s.parkJitter.turn, s.parkJitter.turn);
      const side = jitter.range(-s.parkJitter.side, s.parkJitter.side);
      const a = (spot.facing * Math.PI) / 180;
      this.addParked(c.id, c.style, c.paint, c.colour, spot.x + Math.cos(a) * side, this.ground + 0.02, spot.z + Math.sin(a) * side, spot.facing + turn);
    }
  }

  private placeByHand(spec: CarSpec, world: World): void {
    const rng = new Rng(spec.seed ?? hash32(`${world.seed}:car:${spec.id}`));
    const { paint, colour } = this.paintFor(spec.style, rng, spec.paint);
    if (spec.drive && this.traffic && this.lanes) {
      const yaw = facingToYaw(spec.facing);
      const f = -yaw;
      const near = nearestLane(this.lanes, spec.x, spec.z, [Math.sin(f), -Math.cos(f)]);
      if (near) {
        const m = this.model(spec.style);
        const d = this.traffic.add(spec.id, { length: m.length, width: m.width, wheelbase: this.settings.models[spec.style].wheelbase }, near.lane, near.s, rng.fork('drive'));
        this.addDriver(spec.id, spec.style, paint, colour, d);
        return;
      }
    }
    this.addParked(spec.id, spec.style, paint, colour, spec.x, 0, spec.z, spec.facing);
  }

  private addParked(id: string, style: CarStyle, paint: CarPaint | 'steel', colour: number, x: number, y: number, z: number, facing: number): Car {
    const d = this.settings.models[style];
    const m = this.model(style);
    const body = this.fixedBody();
    const h = (m.height - d.clearance) / 2;
    const q = new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, facingToYaw(facing));
    const collider = this.world.physics.createCollider(RAPIER.ColliderDesc.cuboid(m.width / 2, h, m.length / 2).setTranslation(x, y + d.clearance + h, z).setRotation(q), body);
    const car: Car = { id, style, paint, colour, x, y, z, facing, driver: null, collider: collider.handle, body: null, damage: this.freshDamage() };
    this.cars.push(car);
    this.noteCar(car);
    this.byCollider.set(collider.handle, car);
    return car;
  }

  /** A car is in the list: the layer's reach must cover its half-diagonal (its box, from its centre). */
  private noteCar(car: Car): void {
    const m = this.model(car.style);
    this.carLayer?.widen(Math.hypot(m.length / 2, m.width / 2));
  }

  private addDriver(id: string, style: CarStyle, paint: CarPaint | 'steel', colour: number, driver: Driver): void {
    const d = this.settings.models[style];
    const m = this.model(style);
    const h = (m.height - d.clearance) / 2;
    const body = this.world.physics.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(driver.x, d.clearance + h, driver.z));
    const collider = this.world.physics.createCollider(RAPIER.ColliderDesc.cuboid(m.width / 2, h, m.length / 2), body);
    const car: Car = { id, style, paint, colour, x: driver.x, y: 0, z: driver.z, facing: 0, driver, collider: collider.handle, body, damage: this.freshDamage() };
    this.cars.push(car);
    this.noteCar(car);
    this.byCollider.set(collider.handle, car);
    this.follow(car, true);
    car.rest = { x: car.x, z: car.z, facing: car.facing, idle: false };
  }

  // ---- Bodies far away (simulation LOD) ----

  /**
   * Whether a driving car on level 2 has its body off (simulation LOD). It changes nothing the
   * world does, only what Rapier works on: a test sets it false to compare a shot with and without.
   */
  idleBodies = true;
  /** Cars with their body off now, and at the last physics step (none: nothing to look at). */
  private idleNow = 0;
  private idleAtRest = 0;
  /** The step in which `update` last moved the bodies of the driving cars. */
  private followedAt = -1;
  /** Per style: its box, for casting at a car whose body is off. */
  private readonly boxes = new Map<CarStyle, RAPIER.Cuboid>();
  private readonly wakeList: number[] = [];
  private readonly castList: number[] = [];
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });

  private box(style: CarStyle): RAPIER.Cuboid {
    let box = this.boxes.get(style);
    if (!box) {
      const m = this.model(style);
      box = new RAPIER.Cuboid(m.width / 2, (m.height - this.settings.models[style].clearance) / 2, m.length / 2);
      this.boxes.set(style, box);
    }
    return box;
  }

  /** Where a driving car's collider stands for a pose: the middle of its box, and its turn. */
  private bodyPose(car: Car, x: number, z: number, facing: number): { pos: RAPIER.Vector; q: THREE.Quaternion } {
    const design = this.settings.models[car.style];
    const h = (this.model(car.style).height - design.clearance) / 2;
    return {
      pos: { x, y: design.clearance + h, z },
      q: new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, facingToYaw(facing)),
    };
  }

  /** Far away: its body off (not moved, not in Rapier's queries from the next physics step). */
  private sleep(car: Car): void {
    car.body!.setEnabled(false);
    car.idle = true;
    this.idleNow++;
  }

  /**
   * Its body back on, as if it had never been off: where it stood at the last physics step, and
   * (when the driving cars have moved already this step) on its way to where it is now.
   */
  private wake(car: Car): void {
    const body = car.body!;
    const r = car.rest!;
    const { pos, q } = this.bodyPose(car, r.x, r.z, r.facing);
    body.setTranslation(pos, false);
    body.setRotation(q, false);
    body.setEnabled(true);
    car.idle = false;
    this.idleNow--;
    if (this.followedAt === this.world.clock.frame) this.moveBody(car, false);
  }

  /** Something was reported at (x, z): the cars within `r` get their bodies now, in this step. */
  private wakeNear(x: number, z: number, r: number): void {
    if (!this.idleNow || !this.carLayer) return;
    const frame = this.world.clock.frame;
    // The index has their centres (each box within its margin); their bodies stand where they stood a step ago.
    for (const id of this.carLayer.queryRadius(x, z, r + this.carLayer.slack, this.wakeList)) {
      const car = this.cars[id];
      if (!car.idle) continue;
      car.wokeAt = frame;
      this.wake(car);
    }
  }

  /** Whether this collider is a car's that Rapier's queries may not hold where it is: `castIdle` tests it. */
  isIdle(collider: number): boolean {
    const car = this.byCollider.get(collider);
    return !!car && (!!car.idle || !!car.rest?.idle);
  }

  /**
   * The first car whose body is off (or was at the last physics step) along a ray, as Rapier would
   * find it with its body on: its box where it stood at the last physics step (`castShot`).
   */
  castIdle(from: THREE.Vector3, direction: THREE.Vector3, length: number): { toi: number; normal: RAPIER.Vector; collider: number } | null {
    if ((!this.idleNow && !this.idleAtRest) || !this.carLayer) return null;
    const to = direction.clone().multiplyScalar(length).add(from);
    const near = this.carLayer.querySegment(from.x, from.z, to.x, to.z, this.carLayer.slack, this.castList);
    const ray = this.ray;
    ray.origin = { x: from.x, y: from.y, z: from.z };
    ray.dir = { x: direction.x, y: direction.y, z: direction.z };
    let best: { toi: number; normal: RAPIER.Vector; collider: number } | null = null;
    for (const id of near) {
      const car = this.cars[id];
      const r = car.rest;
      if (!r || !(car.idle || r.idle) || !car.body || car.collider < 0) continue;
      const { pos, q } = this.bodyPose(car, r.x, r.z, r.facing);
      const hit = this.box(car.style).castRayAndGetNormal(ray, pos, q, best ? best.toi : length, true);
      if (hit && (!best || hit.timeOfImpact < best.toi)) best = { toi: hit.timeOfImpact, normal: { ...hit.normal }, collider: car.collider };
    }
    return best;
  }

  /**
   * Whether a shape overlaps a car whose body is off (or was at the last physics step), at its rest
   * pose: what a Rapier overlap query cannot see. `car`, if given, is left out; `reach` is how far
   * from `centre` the shape goes.
   */
  idleOverlap(car: Car | null, centre: RAPIER.Vector, rotation: THREE.Quaternion, shape: RAPIER.Shape, reach: number): boolean {
    if ((!this.idleNow && !this.idleAtRest) || !this.carLayer) return false;
    for (const id of this.carLayer.queryRadius(centre.x, centre.z, reach + this.carLayer.slack, this.castList)) {
      const other = this.cars[id];
      const r = other.rest;
      if (other === car || !r || !(other.idle || r.idle) || !other.body) continue;
      const { pos, q } = this.bodyPose(other, r.x, r.z, r.facing);
      if (shape.intersectsShape(centre, rotation, this.box(other.style), pos, q)) return true;
    }
    return false;
  }

  private freshDamage(): CarDamage {
    return { health: this.settings.damage.health, hits: 0, broken: new Set(), webs: 0, burning: false, explosionFuse: null, wrecked: false, own: null, owed: { smoke: 0, flames: 0, soot: 0 }, alarm: false };
  }

  private fixedBodyRef: RAPIER.RigidBody | null = null;
  private fixedBody(): RAPIER.RigidBody {
    return (this.fixedBodyRef ??= this.world.physics.createRigidBody(RAPIER.RigidBodyDesc.fixed()));
  }

  private addMonitor(car: Car): NonNullable<Car['monitor']> {
    const f = this.settings.fireEngine;
    const geometry = new THREE.BoxGeometry(f.barrelWidth, f.barrelWidth, f.barrelLength);
    geometry.translate(0, 0, -f.barrelLength / 2);
    const colours = new Float32Array(geometry.attributes.position.count * 3);
    const colour = new THREE.Color(this.settings.colours.trim);
    for (let i = 0; i < colours.length; i += 3) colour.toArray(colours, i);
    geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    const barrel = new THREE.Mesh(geometry, this.ownMaterial);
    barrel.name = `${car.id}-water-monitor`;
    this.group.add(barrel);
    return { barrel, yaw: 0, pitch: 0, broken: false };
  }

  aimMonitor(car: Car, yaw: number, pitch = 0): void {
    if (!car.monitor || car.monitor.broken) return;
    car.monitor.yaw = yaw;
    car.monitor.pitch = pitch;
  }

  monitorPosition(car: Car, x = car.x, z = car.z, yaw = facingToYaw(car.facing)): THREE.Vector3 {
    const f = this.settings.fireEngine;
    const pivot = f.bodyFront + f.monitorAt - this.model(car.style).length / 2;
    return new THREE.Vector3(Math.sin(yaw) * pivot,
      (car.driver ? ROAD_SETTINGS.asphaltY : car.y) + this.settings.models[car.style].height + f.monitorHeight - f.barrelWidth / 2,
      Math.cos(yaw) * pivot).add(new THREE.Vector3(x, 0, z));
  }

  /** Whether `redirectServiceCar` could take effect now: standing still, with no junction claimed. */
  canRedirect(car: Car): boolean {
    return !!car.driver && !!this.traffic?.canAssign(car.driver);
  }

  redirectServiceCar(car: Car, route: number[], destination: LanePosition): boolean {
    return !!car.driver && !!this.traffic?.assign(car.driver, route, destination);
  }

  serviceStopClear(car: Car, point: Point, heading: Point): boolean {
    return !this.exitBlocked(car, point, heading, this.model(car.style).length, this.settings.fireEngine.exitClearance);
  }

  haltServiceCar(car: Car): void {
    const onApron = (this.departures.get(car)?.travelled ?? 0) > 0;
    this.departures.delete(car);
    this.homeward.delete(car);
    this.traffic?.keepClear(car.id, null);
    if (car.driver && !car.driver.gone) this.traffic?.remove(car.driver);
    if ((car.driver || onApron) && !car.damage.wrecked && car.nuked !== 'gone') this.stoppedTraffic.add(car);
    this.setEmergency(car, false, false);
  }

  /**
   * An emergency vehicle with its siren or lights on, driving or leaving its bay, is a `service`
   * incident that goes with it; parked, back in its bay or with everything off, it is over.
   */
  private trackCall(car: Car): void {
    const fires = this.fires;
    if (!fires) return;
    const e = car.emergency;
    const out = !!e && (e.siren || e.light) && ((!!car.driver && !car.driver.gone) || this.departures.has(car));
    const id = this.serviceIncidents.get(car);
    const x = car.driver?.x ?? car.x;
    const z = car.driver?.z ?? car.z;
    if (out && id === undefined) this.serviceIncidents.set(car, fires.report('service', car.id, x, z, fires.incidentSettings.radius.service));
    else if (out) fires.move(id!, x, z);
    else if (id !== undefined) {
      fires.close(id);
      this.serviceIncidents.delete(car);
    }
  }

  /**
   * A fleeing car is a `flee` incident that goes with it, so the part of town it drives into wakes
   * up from the next step (simulation LOD); it ends with the flight, or when the car is gone.
   */
  private trackFlight(): void {
    const fires = this.fires;
    const traffic = this.traffic;
    if (!fires || !traffic) return;
    for (const [car, id] of this.fleeIncidents) {
      const d = car.driver;
      if (d && traffic.fleeing(d) && !car.damage.wrecked) continue;
      fires.close(id);
      this.fleeIncidents.delete(car);
    }
    for (const car of this.cars) {
      const d = car.driver;
      if (!d || !traffic.fleeing(d) || car.damage.wrecked) continue;
      const id = this.fleeIncidents.get(car);
      if (id === undefined) this.fleeIncidents.set(car, fires.report('flee', car.id, d.x, d.z, fires.incidentSettings.radius.flee));
      else fires.move(id, d.x, d.z);
    }
  }

  setEmergency(car: Car, siren: boolean, light: boolean): void {
    if (!car.emergency) return;
    const working = !car.nuked && !car.damage.wrecked && !car.damage.burning;
    car.emergency.siren = working && siren;
    car.emergency.light = working && light && !car.emergency.broken;
  }

  queueDeparture(car: Car, path: Segment, merge: LanePosition, route: number[], destination: LanePosition, baseOpen?: () => boolean): boolean {
    if (!this.traffic || car.driver || this.departures.has(car) || car.nuked || car.damage.wrecked) return false;
    this.departures.set(car, { path, out: path, merge, route: route.slice(1), destination, travelled: 0, phase: 'waiting', baseOpen });
    return true;
  }

  departurePhase(car: Car): GarageDeparture['phase'] | null {
    return this.departures.get(car)?.phase ?? null;
  }

  /**
   * A service vehicle drives back to the road end of `path` (its bay's way out), so the others leave
   * it the room to back in: without it, whoever stops behind it stands in its way for good. Null when
   * it has no bay to go to (for now). A change of bay gives back the room asked for at the old one.
   */
  headHome(car: Car, path: Segment | null): void {
    if (this.homeward.get(car) !== path && !this.departures.has(car)) this.traffic?.keepClear(car.id, null);
    if (path) this.homeward.set(car, path);
    else this.homeward.delete(car);
  }

  /** What `path` (from a bay to the lane it joins) needs of the road; worked out once. */
  private roadRoom(car: Car, path: Segment): RoadRoom {
    let room = this.roadRooms.get(path);
    if (room) return room;
    const { length, width } = this.model(car.style);
    const { keepClear } = this.settings.traffic;
    const widest = Math.max(...Object.values(this.settings.models).map((design) => design.width));
    const all = sweep(path, length);
    const lanes = this.lanes!;
    // A way out carries the id of the lane it joins (`garageExitPath`).
    const joined = lanes.segments[path.id];
    const reach = (width + widest) / 2 + keepClear.room;
    // The first place where it would be too close to a lane someone drives in.
    const streets = [joined.id, joined.reverse, joined.bicycleLane, lanes.segments[joined.reverse].bicycleLane]
      .filter((id) => id !== undefined).map((id) => lanes.segments[id].pts);
    const first = all.find(({ x, z }) => streets.some((pts) => distanceToLine([x, z], pts[0], pts[pts.length - 1]) < reach));
    const hold = Math.max(0, (first?.at ?? path.length) - 0.5);
    const swept = all.filter(({ at }) => at >= hold);
    this.roadRooms.set(path, room = { hold, swept, stretches: sweptLanes(lanes, joined.id, swept, reach) });
    return room;
  }

  /** Whether the road part of the way is free: nobody on it, and nobody coming who will not wait. */
  private roadClear(car: Car, { swept }: RoadRoom): boolean {
    const { keepClear } = this.settings.traffic;
    const { length, width } = this.model(car.style);
    const half = width / 2 + keepClear.room;
    const reachOf = Math.max(...swept.map(({ x, z }) => Math.hypot(x - swept[0].x, z - swept[0].z))) + half + length;
    const onIt = (o: TrafficObstacle) => {
      if (Math.hypot(o.x - swept[0].x, o.z - swept[0].z) > reachOf + o.halfLength) return false;
      const n = Math.max(1, Math.ceil(o.halfLength * 2));
      const reach = half + o.halfWidth;
      const near = reach + o.halfLength;
      return swept.some(({ x, z }) => {
        if (Math.abs(x - o.x) > near || Math.abs(z - o.z) > near) return false;
        for (let i = 0; i <= n; i++) {
          const k = o.halfLength * (2 * i / n - 1);
          if (Math.hypot(o.x + o.heading[0] * k - x, o.z + o.heading[1] * k - z) < reach) return true;
        }
        return false;
      });
    };
    return !this.traffic!.keptBusy(car.id) && !this.traffic!.drivers.some((d) => !d.gone && d.id !== car.id && onIt(d));
  }

  /** Asks for the road a returning vehicle needs once it is the next to come there. */
  private expectHome(): void {
    for (const [car, path] of this.homeward) {
      const d = car.driver;
      if (this.departures.has(car)) continue;
      const end = path.pts[path.pts.length - 1];
      const goal = d?.destination && pointAt(this.lanes!.segments[d.destination.lane], d.destination.s).p;
      if (!d || d.gone || !goal || Math.hypot(goal[0] - end[0], goal[1] - end[1]) > 0.1) {
        this.homeward.delete(car);
        this.traffic!.keepClear(car.id, null);
        continue;
      }
      const { stretches } = this.roadRoom(car, path);
      if (!d.route.length && this.traffic!.nextInto(d, stretches)) this.traffic!.keepClear(car.id, stretches);
    }
  }

  /** Back through the same apron after arriving stopped at its road end. */
  backIntoStall(car: Car, path: Segment): boolean {
    const driver = car.driver;
    if (!driver?.destination || driver.cause !== 'destination' || this.departures.has(car) || !this.traffic) return false;
    this.traffic.remove(driver);
    this.parkedDrivers.set(car, driver);
    car.driver = null;
    this.departures.set(car, {
      path: reverseGaragePath(path), out: path, merge: driver.destination, route: [], destination: driver.destination,
      travelled: 0, phase: 'waiting', reverse: true,
    });
    return true;
  }

  departureBlocker(car: Car): GarageDeparture['blocker'] {
    return this.departures.get(car)?.blocker;
  }

  /** How many poses `servicePathClear` tests over this many metres. */
  servicePathSamples(metres: number): number {
    return Math.ceil(metres / this.settings.fireEngine.checkStep) + 1;
  }

  /** Check the oriented truck envelope along a path against fixed scenery. */
  servicePathClear(car: Car, segment: Segment, start = 0, end = segment.length): boolean {
    const { width, height, length } = this.model(car.style);
    const bottom = this.settings.models[car.style].clearance;
    const { exitClearance } = this.settings.fireEngine;
    const shape = new RAPIER.Cuboid(width / 2 + exitClearance, (height - bottom) / 2, length / 2 + exitClearance);
    const y = car.y + (height + bottom) / 2;
    const rotation = new THREE.Quaternion();
    const samples = this.servicePathSamples(end - start) - 1;
    for (let i = 0; i <= samples; i++) {
      const { p, d } = pointAt(segment, start + (end - start) * i / Math.max(1, samples));
      rotation.setFromAxisAngle(UP, Math.atan2(-d[0], -d[1]));
      if (this.world.physics.intersectionWithShape({ x: p[0], y, z: p[1] }, rotation, shape,
        RAPIER.QueryFilterFlags.ONLY_FIXED, undefined, undefined, undefined,
        (hit) => !this.byCollider.has(hit.handle) && hit.shapeType() !== RAPIER.ShapeType.Capsule)) return false;
    }
    return true;
  }

  /** A full-width sweep of the garage corridor, and an oriented check at the next pose. */
  private exitBlocked(car: Car, point: Point, heading: Point, length: number, extra: number): GarageDeparture['blocker'] {
    const model = this.model(car.style);
    const y = car.y + (model.height + this.settings.models[car.style].clearance) / 2;
    const shape = new RAPIER.Cuboid(model.width / 2, (model.height - this.settings.models[car.style].clearance) / 2,
      length / 2 + extra);
    const rotation = new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, Math.atan2(-heading[0], -heading[1]));
    const hit = this.world.physics.intersectionWithShape({ x: point[0], y, z: point[1] }, rotation, shape,
      undefined, undefined, this.world.physics.getCollider(car.collider), undefined, (c) => !this.isIdle(c.handle));
    // A driving car far away has its body off: tested on its own (a departure without lights is no incident).
    if (!hit) return this.idleOverlap(car, { x: point[0], y, z: point[1] }, rotation, shape, Math.hypot(length / 2 + extra, model.width / 2)) ? 'vehicle' : undefined;
    if (this.byCollider.has(hit.handle)) return 'vehicle';
    return hit.shapeType() === RAPIER.ShapeType.Capsule ? 'person' : 'solid';
  }

  private advanceDepartures(dt: number): void {
    const traffic = this.traffic!;
    this.expectHome();
    for (const [car, trip] of this.departures) {
      if (car.nuked || car.damage.wrecked || car.damage.burning ||
          (trip.travelled === 0 && trip.baseOpen && !trip.baseOpen())) {
        this.departures.delete(car);
        traffic.keepClear(car.id, null);
        continue;
      }
      const model = this.model(car.style);
      const design = this.settings.models[car.style];
      const settings = car.monitor ? this.settings.fireEngine : this.settings.police;
      if (trip.travelled === 0 && !trip.reverse) {
        const [start, gate] = trip.path.pts;
        const length = trip.path.cum[1];
        const heading: Point = [(gate[0] - start[0]) / length, (gate[1] - start[1]) / length];
        const midpoint: Point = [(start[0] + gate[0]) / 2, (start[1] + gate[1]) / 2];
        trip.blocker = this.exitBlocked(car, midpoint, heading, length + model.length, settings.exitClearance);
        if (trip.blocker) {
          traffic.keepClear(car.id, null);
          continue;
        }
      }
      const next = Math.min(trip.path.length, trip.travelled + settings.exitSpeed * dt);
      // The others leave it the room it needs on the road (unless something solid stands there: then
      // they need not wait for it); it goes onto the road when that is free.
      const room = this.roadRoom(car, trip.out);
      const inRoad = (at: number) => (trip.reverse ? trip.path.length - at : at) > room.hold;
      const letBy = Math.floor((trip.waited ?? 0) / this.settings.traffic.keepClear.turn) % 2 === 1;
      if (letBy) traffic.keepClear(car.id, null);
      const wanted = trip.blocker !== 'solid' && !letBy && (!trip.reverse || inRoad(trip.travelled));
      const granted = wanted && traffic.keepClear(car.id, room.stretches);
      const entering = inRoad(next) && (trip.travelled === 0 || !inRoad(trip.travelled));
      if ((trip.travelled === 0 && !granted) || (entering && !this.roadClear(car, room))) {
        trip.blocker = 'vehicle';
        // Stuck behind a jam, it lets the others by for a while: they may be what the jam waits for.
        if (!trip.reverse && trip.travelled > 0) trip.waited = (trip.waited ?? 0) + dt;
        continue;
      }
      const pose = pointAt(trip.path, next);
      let heading: Point = trip.reverse ? [-pose.d[0], -pose.d[1]] : pose.d;
      if (trip.reverse && next === trip.path.length) {
        const last = trip.path.pts.length - 1;
        const [x, z] = trip.path.pts[last];
        const [beforeX, beforeZ] = trip.path.pts[last - 1];
        const straight = trip.path.length - trip.path.cum[last - 1];
        heading = [(beforeX - x) / straight, (beforeZ - z) / straight];
      }
      trip.blocker = this.exitBlocked(car, pose.p, heading, model.length, settings.exitClearance);
      if (trip.blocker === 'solid' || (trip.reverse && !inRoad(next))) traffic.keepClear(car.id, null);
      if (trip.blocker) continue;
      if (!car.body) {
        const old = this.world.physics.getCollider(car.collider);
        this.world.physics.removeCollider(old, false);
        this.byCollider.delete(car.collider);
        const h = (model.height - design.clearance) / 2;
        car.body = this.world.physics.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased()
          .setTranslation(car.x, car.y + design.clearance + h, car.z)
          .setRotation(new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, facingToYaw(car.facing))));
        car.collider = this.world.physics.createCollider(RAPIER.ColliderDesc.cuboid(model.width / 2, h, model.length / 2), car.body).handle;
        this.byCollider.set(car.collider, car);
      }
      trip.travelled = next;
      trip.phase = 'leaving';
      car.x = pose.p[0];
      car.z = pose.p[1];
      car.facing = yawToFacing(Math.atan2(-heading[0], -heading[1]));
      const apron = trip.reverse ? next / trip.path.cum[trip.path.cum.length - 2] :
        (trip.path.length - next) / (trip.path.length - trip.path.cum[1]);
      car.y = this.ground * Math.min(1, apron);
      car.body.setNextKinematicTranslation({ x: car.x, y: car.y + (model.height + design.clearance) / 2, z: car.z });
      car.body.setNextKinematicRotation(new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, facingToYaw(car.facing)));
      if (next < trip.path.length) continue;
      traffic.keepClear(car.id, null);
      if (trip.reverse) {
        this.departures.delete(car);
        continue;
      }
      const driver = this.traffic!.add(car.id, { length: model.length, width: model.width, wheelbase: design.wheelbase },
        trip.merge.lane, trip.merge.s, this.world.rng.fork(car.id), { route: trip.route, destination: trip.destination },
        this.parkedDrivers.get(car));
      this.parkedDrivers.delete(car);
      driver.rolled = trip.travelled;
      driver.rush = true;
      car.driver = driver;
      this.departures.delete(car);
    }
  }

  /** A driving car's place and facing from its driver, and its collider (unless its body is off). */
  private follow(car: Car, now = false): void {
    const d = car.driver!;
    car.x = d.x;
    car.z = d.z;
    car.facing = yawToFacing(Math.atan2(-d.heading[0], -d.heading[1]));
    if (!car.idle) this.moveBody(car, now);
  }

  /** A driving car's body to where the car is (`now`: at once; else in the next physics step). */
  private moveBody(car: Car, now: boolean): void {
    const { pos, q } = this.bodyPose(car, car.x, car.z, car.facing);
    if (now) {
      car.body!.setTranslation(pos, false);
      car.body!.setRotation(q, false);
    } else {
      car.body!.setNextKinematicTranslation(pos);
      car.body!.setNextKinematicRotation(q);
    }
  }

  /** Whether a walker may step onto this crossing now (the walkers ask before crossing). */
  mayCross(way: Way, person: Person): boolean {
    void person;
    const c = this.crossingOf.get(way);
    return c === undefined || !this.traffic || this.traffic.mayCross(c);
  }

  /**
   * A blast: cars close by stop and stand still for a while. Those it reaches are hurt (the closer,
   * the harder), lose their windows, and their drivers flee after a moment. The closest catch fire.
   */
  blast(at: THREE.Vector3, scale = 1): void {
    const base = this.settings.damage.blast;
    const b = { ...base, reach: base.reach * scale, glass: base.glass * scale, wreck: base.wreck * scale };
    if (this.traffic) {
      const t = this.settings.traffic;
      const drivers = this.traffic.drivers;
      const near = this.driverLayer!.queryRadius(at.x, at.z, t.blastReach, this.nearDrivers);
      if (this.world.spatialAudit.on) this.world.checkSpatial(near, drivers.length, (id) => drivers[id].stun !== Infinity && Math.hypot(drivers[id].x - at.x, drivers[id].z - at.z) < t.blastReach);
      this.traffic.blast(at.x, at.z, near);
    }
    // The cars whose centre the index has within reach (a car's box is at most its half-diagonal off).
    const near = this.carLayer!.queryRadius(at.x, at.z, b.reach, this.nearCars);
    const reached = (car: Car) => !car.damage.wrecked && !car.nuked && this.distanceToCar(car, at) <= b.reach;
    if (this.world.spatialAudit.on) this.world.checkSpatial(near, this.cars.length, (id) => reached(this.cars[id]));
    for (const id of near) {
      const car = this.cars[id];
      const dm = car.damage;
      if (dm.wrecked || car.nuked) continue;
      const d = this.distanceToCar(car, at);
      if (d > b.reach) continue;
      if (d < b.glass) for (const r of this.shape(car.style).ranges) if (r.pane >= 0) this.breakPane(car, r.pane, { from: at });
      if (d < b.wreck) {
        dm.health = 0;
        this.ignite(car, b.fuse);
        continue;
      }
      this.hurt(car, b.power * (1 - d / b.reach));
      if (car.driver && !dm.burning && this.traffic) {
        car.driver.stun = Math.min(car.driver.stun, this.settings.traffic.shock);
        this.traffic.panic(car.driver);
      }
    }
  }

  /** From a point to the nearest part of a car's box (0 inside). */
  private distanceToCar(car: Car, at: THREE.Vector3): number {
    const m = this.model(car.style);
    const design = this.settings.models[car.style];
    const local = at.clone().applyMatrix4(this.matrixOf(car, new THREE.Matrix4()).invert());
    const dx = Math.max(0, Math.abs(local.x) - m.width / 2);
    const dz = Math.max(0, Math.abs(local.z) - m.length / 2);
    const dy = Math.max(0, -local.y, local.y - design.height);
    return Math.hypot(dx, dy, dz);
  }

  /**
   * A nuke's shockwave passes the cars between `from` and `to` m of (x, z): every one stops for
   * good, those within `vaporise` m are gone (not drawn, nothing to bump into), the others burnt out.
   * Returns how many it caught.
   */
  nuke(x: number, z: number, from: number, to: number, vaporise: number): number {
    const batch = this.batch;
    let caught = 0;
    const burnt = new THREE.Color(this.settings.colours.burnt);
    const charred = new THREE.Color(this.settings.colours.charred);
    for (const d of this.drawn) {
      const car = d.car;
      const distance = Math.hypot(car.x - x, car.z - z);
      if (distance < from || distance >= to || car.nuked === 'gone' || car.damage.wrecked) continue;
      caught++;
      if (car.driver) car.driver.stun = Infinity;
      // Past its own fire: a nuked car is done, and does not blow up after.
      this.clearFire(car);
      const own = car.damage.own;
      if (distance < vaporise) {
        car.nuked = 'gone';
        this.stoppedTraffic.delete(car);
        if (own) own.group.visible = false;
        if (car.collider >= 0) {
          this.world.physics.removeCollider(this.world.physics.getCollider(car.collider), false);
          this.byCollider.delete(car.collider);
          car.collider = -1;
        }
        for (const id of [d.body, ...d.wheels]) batch?.setVisibleAt(id, false);
      } else if (!car.nuked) {
        car.nuked = 'burnt';
        if (car.driver) this.stoppedTraffic.add(car);
        batch?.setColorAt(d.body, burnt);
        for (const w of d.wheels) batch?.setColorAt(w, charred);
        if (own) this.burnOut(own, burnt, charred);
      }
    }
    return caught;
  }

  /** A damaged car's own meshes, burnt out: the body all one colour, the wheels another. */
  private burnOut(own: Own, body: THREE.Color, wheels: THREE.Color): void {
    this.clearGlass(own);
    const colour = own.body.geometry.attributes.color as THREE.BufferAttribute;
    for (let i = 0; i < colour.count; i++) colour.setXYZ(i, body.r, body.g, body.b);
    colour.needsUpdate = true;
    // The wheels share one geometry with every other damaged car's: a plain material instead.
    const material = this.ownMaterial.clone();
    material.vertexColors = false;
    material.color.copy(wheels);
    for (const w of own.wheels) w.material = material;
  }

  /**
   * What a bullet hit, when it was a car. The collider is a box, so the shot is followed on into
   * the car's real shape: glass breaks, the body takes a hole (that moves with the car) and
   * damage, and the driver flees. Through the empty corner of the box it hits nothing.
   */
  resolve(collider: number, point: THREE.Vector3, direction: THREE.Vector3, gun: Gun): Impact | null {
    const car = this.byCollider.get(collider);
    if (!car) return null;
    if (car.damage.wrecked) return { target: car.id, nothing: true };
    // Burnt out by a nuke: a shell, the gun marks it as it would a wall.
    if (car.nuked) return { target: car.id };
    const hit = this.pick(car, point, direction);
    if (car.driver && !car.damage.burning) this.traffic?.panic(car.driver);
    if (!hit) return { target: car.id, part: 'none', nothing: true };
    const { range, at, normal } = hit;
    this.soundAlarm(car);
    if (!range) return { target: car.id, part: 'wheel', point: at, normal, ownMark: true, sound: 'hitWood' };
    if (range.pane >= 0) {
      this.breakPane(car, range.pane, { at, direction });
      return { target: car.id, part: 'glass', pane: range.pane, point: at, normal };
    }
    car.damage.hits++;
    if (range.name === 'service-lightbar' && car.emergency) {
      car.emergency.broken = true;
      car.emergency.light = false;
    }
    if (range.name === 'water-monitor' && car.monitor) car.monitor.broken = true;
    this.mark(car, at, normal);
    this.hurt(car, this.settings.damage.bullet[gun]);
    return { target: car.id, part: range.name, point: at, normal, ownMark: true, sound: 'hitMetal' };
  }

  /** A parked car that is shot at: its alarm goes off, once. */
  private soundAlarm(car: Car): void {
    if (!this.settings.alarm || car.driver || car.damage.alarm) return;
    car.damage.alarm = true;
    this.world.sound.emit('carAlarm', car.x, car.y + 1, car.z);
  }

  /** Drivers who have stood still a long time honk now and then (the same ones every run). */
  private honk(dt: number): void {
    const h = this.settings.honk;
    for (const car of this.cars) {
      const d = car.driver;
      if (!d || d.gone || car.damage.wrecked || car.damage.burning || d.stun > 0 || d.wait < h.after) continue;
      if ((hash32(car.id) % 1000) / 1000 >= h.share) continue;
      // A honk each time the wait passes after, after + every, after + 2 × every…
      const was = Math.floor((d.wait - dt - h.after) / h.every);
      const now = Math.floor((d.wait - h.after) / h.every);
      if (now > was) this.world.sound.emit('horn', d.x, 1, d.z);
    }
  }

  /**
   * A spot to aim at on the side of a car that faces `from`, as it stands now: the middle of a
   * front door, or of its front side window. For tests.
   */
  spotOn(id: string, part: 'door' | 'window', from: THREE.Vector3): THREE.Vector3 {
    const car = this.cars.find((c) => c.id === id);
    if (!car) throw new Error(`no car "${id}"`);
    const d = this.settings.models[car.style];
    const model = this.model(car.style);
    const m = this.matrixOf(car, new THREE.Matrix4());
    const local = from.clone().applyMatrix4(m.clone().invert());
    const side = local.x >= 0 ? 1 : -1;
    // Build frame x (from the front bumper) to the model's z (front at -z).
    const front = d.pillars.length ? (d.roofFront + d.pillars[0][0]) / 2 : (d.roofFront + d.glassTo) / 2;
    const y = part === 'door' ? (d.clearance + d.belt) / 2 : (d.belt + (d.glassTop ?? d.height)) / 2;
    // Above the belt the side leans in (tumblehome).
    const lean = part === 'door' ? 0 : (d.tumblehome * (y - d.belt)) / (d.height - d.belt);
    return new THREE.Vector3(side * (model.width / 2 - lean), y, front - model.length / 2).applyMatrix4(m);
  }

  /** How many bullet holes may stay (from the detail level). */
  applyDetail(detail: DetailSettings): void {
    this.maxMarks = detail.maxMarks;
    this.trimMarks();
  }

  private playerImpact = 0;
  private readonly playerContact = new Set<Car>();
  private readonly previousPlayerTraffic = new Map<Car, THREE.Vector3>();

  private hitPlayer(dt: number): void {
    const player = this.player;
    if (!player?.health.alive || dt <= 0 || !this.previousPlayerTraffic.size) return;
    const playerDelta = player.position.clone().sub(player.stepStart);
    for (const [car, previous] of this.previousPlayerTraffic) {
      if (car.damage.wrecked || car.nuked) {
        this.playerContact.delete(car);
        continue;
      }
      const movement = new THREE.Vector3(car.x, car.y, car.z).sub(previous);
      const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), facingToYaw(car.facing));
      const m = this.model(car.style);
      const bounds = new THREE.Box3().setFromCenterAndSize(
        previous.clone().add(new THREE.Vector3(0, m.height / 2, 0)), new THREE.Vector3(m.width, m.height, m.length));
      const speed = movement.clone().sub(playerDelta).length() / dt;
      if (movement.lengthSq() > 0 && speed > player.health.settings.trafficMin && !this.playerContact.has(car)
        && player.sweptBy(bounds, movement, rotation)) {
        player.health.hit('traffic', car.id + ':' + (++this.playerImpact), speed);
        this.playerContact.add(car);
      }
      if (this.playerContact.has(car)) {
        bounds.translate(movement);
        if (!player.sweptBy(bounds, new THREE.Vector3(), rotation, false)) this.playerContact.delete(car);
      }
    }
  }

  private emergencyTime = 0;
  private physicsReady = false;
  private readonly burningCars = new Set<Car>();

  afterPhysics(dt: number): void {
    this.hitPlayer(dt);
    this.physicsReady = true;
    // Where each body stands now (a car's whose body is off: where it would): `castIdle` and `wake` read it.
    let idle = 0;
    for (const car of this.cars) {
      if (!car.body) continue;
      // Every car with a body, also one that got it leaving a garage.
      const r = (car.rest ??= { x: car.x, z: car.z, facing: car.facing, idle: false });
      r.x = car.x;
      r.z = car.z;
      r.facing = car.facing;
      r.idle = !!car.idle;
      if (r.idle) idle++;
    }
    this.idleAtRest = idle;
    if (!this.fires) return;
    for (const car of this.serviceCars) this.trackCall(car);
    this.trackFlight();
    for (const car of this.burningCars)
      this.fires.moveFire({ kind: 'car', id: car.id }, this.firePosition(car));
  }

  update(dt: number): void {
    this.shardPanes = this.settings.damage.glass.panesPerStep;
    this.previousPlayerTraffic.clear();
    const player = this.player;
    if (player?.health.enabled && player.health.alive) {
      const { x, z } = player.position;
      const traffic = this.settings.traffic;
      const movement = dt * (RUN_SPEED + Math.max(traffic.maxSpeed, traffic.flee.speed));
      for (const car of this.cars) {
        if (!car.driver && !this.departures.has(car) && !this.playerContact.has(car)) continue;
        const design = this.settings.models[car.style];
        const radius = Math.hypot(design.width, this.model(car.style).length) / 2 + player.look.height / 2 + movement;
        if (Math.abs(car.x - x) <= radius && Math.abs(car.z - z) <= radius) {
          this.previousPlayerTraffic.set(car, new THREE.Vector3(car.x, car.y, car.z));
        } else {
          this.playerContact.delete(car);
        }
      }
    }
    this.emergencyTime += dt;
    this.burnAndSmoke(dt);
    for (const car of this.serviceCars) {
      if (car.nuked || car.damage.wrecked || car.damage.burning) this.setEmergency(car, false, false);
    }
    if (!this.traffic) return;
    // A car that no longer drives (stopped, backing into its bay) has its body back before anything moves it.
    if (this.idleNow) for (const car of this.cars) if (car.idle && (!car.driver || car.driver.gone || car.damage.wrecked)) this.wake(car);
    if (this.physicsReady) this.advanceDepartures(dt);
    if (!this.traffic.drivers.length) {
      if (this.departures.size || this.serviceCars.length) this.syncStep();
      return;
    }
    this.people.length = 0;
    for (const p of this.crowd?.people ?? []) if (!p.away && !p.gone && !p.cycling) this.people.push({ x: p.mesh.position.x, z: p.mesh.position.z });
    if (this.player) this.people.push({ x: this.player.position.x, z: this.player.position.z });
    this.trafficObstacles.length = 0;
    const addObstacle = (car: Car) => {
      const model = this.model(car.style);
      const yaw = car.facing * Math.PI / 180;
      this.trafficObstacles.push({ x: car.x, z: car.z, heading: [Math.sin(yaw), -Math.cos(yaw)],
        halfLength: model.length / 2, halfWidth: model.width / 2, v: 0 });
    };
    for (const car of this.stoppedTraffic) addObstacle(car);
    for (const wreck of this.bicycleWrecks) this.trafficObstacles.push(wreck);
    for (const [car, trip] of this.departures) if (trip.travelled > 0 || trip.reverse) addObstacle(car);
    const rhythm = this.rhythm;
    rhythm.frame = this.world.clock.frame;
    rhythm.time = this.world.clock.time;
    rhythm.audit = this.world.lodAudit.on ? this.world.lodAudit.violations : null;
    this.traffic.step(dt, this.people, this.trafficObstacles, rhythm);
    this.honk(dt);
    // Simulation LOD: a driving car on level 2 has its body off (unless an incident woke it in this step).
    const levels = this.idleBodies && !!this.fires?.levelsOn;
    const frame = this.world.clock.frame;
    for (const car of this.cars) {
      if (!car.body) continue;
      const d = car.driver;
      const off = levels && !!car.rest && !!d && !d.gone && !car.damage.wrecked && d.level === 2 && car.wokeAt !== frame;
      if (off && !car.idle) this.sleep(car);
      else if (!off && car.idle) this.wake(car);
    }
    for (const car of this.cars) if (car.driver && !car.damage.wrecked) this.follow(car);
    this.followedAt = frame;
    this.runOver();
    this.syncStep();
  }

  // ---- Damage ----

  /** A style's body geometry, its parts and its picker, made on first use. */
  private shape(style: CarStyle): Shape {
    let shape = this.shapes.get(style);
    if (shape) return shape;
    const model = this.model(style);
    const { body, wheel, ranges } = carGeometries(model);
    // The picker: the body and the four wheels where they stand, positions only.
    const parts = [body, ...model.wheels.map((w) => wheel.clone().translate(w.x, w.y, w.z))];
    const count = parts.reduce((n, g) => n + g.attributes.position.count, 0);
    const position = new Float32Array(count * 3);
    let at = 0;
    for (const g of parts) {
      position.set(g.attributes.position.array as Float32Array, at);
      at += g.attributes.position.array.length;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.computeBoundingSphere();
    const picker = new THREE.Mesh(geometry, this.pickMaterial);
    picker.matrixAutoUpdate = false;
    shape = { body, wheel, ranges, picker };
    this.shapes.set(style, shape);
    return shape;
  }

  /** The car as it is drawn now: where it stands and which way it faces. */
  private matrixOf(car: Car, out: THREE.Matrix4): THREE.Matrix4 {
    const q = new THREE.Quaternion().setFromAxisAngle(UP, facingToYaw(car.facing));
    return out.compose(new THREE.Vector3(car.x, car.driver ? ROAD_SETTINGS.asphaltY : car.y, car.z), q, new THREE.Vector3(1, 1, 1));
  }

  private readonly raycaster = new THREE.Raycaster();

  /** Where a shot that met the car's box strikes its real shape: the part (null: a wheel), the point and the surface's way out. */
  private pick(car: Car, point: THREE.Vector3, direction: THREE.Vector3): { range: PartRange | null; at: THREE.Vector3; normal: THREE.Vector3 } | null {
    const shape = this.shape(car.style);
    const m = this.matrixOf(car, new THREE.Matrix4());
    shape.picker.matrixWorld.copy(m);
    // From a little before the box (mirrors stick out of it) through the whole car.
    const back = this.settings.mirror.reach + 0.1;
    const model = this.model(car.style);
    this.raycaster.set(point.clone().addScaledVector(direction, -back), direction);
    this.raycaster.far = back + Math.hypot(model.length, model.width, model.height);
    const hits = this.raycaster.intersectObject(shape.picker, false);
    const first = hits[0];
    if (!first || !first.face) return null;
    const vertex = first.face.a;
    const range = vertex < shape.body.attributes.position.count ? partAt(shape.ranges, vertex) : null;
    const q = new THREE.Quaternion().setFromAxisAngle(UP, facingToYaw(car.facing));
    const normal = first.face.normal.clone().applyQuaternion(q);
    if (normal.dot(direction) > 0) normal.negate();
    return { range, at: first.point.clone(), normal };
  }

  /** The car's own meshes (out of the batch), made on its first damage. */
  private own(car: Car): Own {
    const dm = car.damage;
    if (dm.own) return dm.own;
    const shape = this.shape(car.style);
    // Its own copy of the body, the paint put into the colours where the mask says so.
    const geo = shape.body.clone();
    const colour = geo.attributes.color as THREE.BufferAttribute;
    const mask = geo.attributes.paintMask as THREE.BufferAttribute;
    const paint = new THREE.Color(car.colour);
    for (let i = 0; i < colour.count; i++)
      if (mask.getX(i) > 0.5) colour.setXYZ(i, colour.getX(i) * paint.r, colour.getY(i) * paint.g, colour.getZ(i) * paint.b);
    geo.deleteAttribute('paintMask');
    const group = new THREE.Group();
    group.name = `car-${car.id}`;
    group.matrixAutoUpdate = false;
    const body = new THREE.Mesh(geo, this.ownMaterial);
    const wheels = [0, 1, 2, 3].map(() => {
      const w = new THREE.Mesh(shape.wheel, this.ownMaterial);
      w.matrixAutoUpdate = false;
      return w;
    });
    for (const mesh of [body, ...wheels]) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
    group.add(body, ...wheels);
    this.group.add(group);
    dm.own = { group, body, wheels, glass: [] };
    const drawn = this.drawnOf.get(car);
    if (drawn && this.batch) for (const id of [drawn.body, ...drawn.wheels]) this.batch.setVisibleAt(id, false);
    this.place(car);
    return dm.own;
  }

  /** Puts one car (in the batch, or its own meshes) where it is now. */
  private place(car: Car): void {
    const drawn = this.drawnOf.get(car);
    if (drawn) this.syncOne(drawn, false, null);
  }

  /** A car's pane as it stands now, in the world. */
  paneOf(id: string, pane: number): PaneShape {
    const car = this.cars.find((c) => c.id === id);
    const shape = car && this.shape(car.style);
    const range = shape?.ranges.find((r) => r.pane === pane);
    if (!car || !shape || !range) throw new Error(`no pane ${pane} of car "${id}"`);
    return this.toWorld(car, paneShape(shape.body.attributes.position, range.start, range.count));
  }

  private toWorld(car: Car, p: PaneShape): PaneShape {
    const m = this.matrixOf(car, new THREE.Matrix4());
    const turn = (v: THREE.Vector3) => v.clone().transformDirection(m);
    return { ...p, centre: p.centre.clone().applyMatrix4(m), normal: turn(p.normal), side: turn(p.side), up: turn(p.up) };
  }

  /**
   * A pane breaks, by a bullet (`at`, `direction`) or a blast (`from`). A bullet splinters the
   * windscreen (pane 0), which stays in; anything else, and a blast, takes the pane out: shards,
   * a dark opening and jagged glass left in the frame.
   */
  private breakPane(car: Car, pane: number, cause: { at?: THREE.Vector3; direction?: THREE.Vector3; from?: THREE.Vector3 }): void {
    const dm = car.damage;
    const s = this.settings.damage.glass;
    const splintered = pane === 0 && dm.webs > 0;
    const bullet = !!cause.at;
    if (dm.wrecked || (dm.broken.has(pane) && !(splintered && !bullet))) {
      // Another bullet in a splintered windscreen: another web.
      if (!dm.wrecked && splintered && bullet && dm.webs < s.webs) this.crack(car, cause.at!, cause.direction!);
      return;
    }
    const range = this.shape(car.style).ranges.find((r) => r.pane === pane);
    if (!range) return;
    dm.broken.add(pane);
    this.world.sound.emit('glass', car.x, car.y + 1.1, car.z, 0.4);
    const own = this.own(car);
    const colour = own.body.geometry.attributes.color as THREE.BufferAttribute;
    const paint = (c: THREE.Color) => {
      for (let i = range.start; i < range.start + range.count; i++) colour.setXYZ(i, c.r, c.g, c.b);
      colour.needsUpdate = true;
    };
    if (pane === 0 && bullet) {
      const frosted = new THREE.Color().fromBufferAttribute(colour, range.start);
      paint(frosted.lerp(new THREE.Color(this.settings.damage.colours.crack), s.frost));
      this.crack(car, cause.at!, cause.direction!);
      return;
    }
    dm.webs = 0;
    this.clearGlass(own, pane);
    paint(new THREE.Color(this.settings.damage.colours.brokenGlass));
    const local = paneShape(own.body.geometry.attributes.position, range.start, range.count);
    this.addGlass(own, pane, new THREE.Mesh(teethGeometry(local, s, this.glassRng), this.shardMaterial));
    if (this.shardPanes <= 0) return;
    this.shardPanes--;
    const world = this.toWorld(car, local);
    const d = car.driver;
    this.buildings?.shatterGlass(world, cause.at, cause.direction ?? world.centre.clone().sub(cause.from!).normalize(), {
      density: bullet ? s.shards : s.blastShards,
      remnants: false,
      scale: s.shardSize,
      // On the street, not on the car's own box collider.
      floor: d ? ROAD_SETTINGS.asphaltY : car.y,
      drift: d && !d.gone ? new THREE.Vector3(d.heading[0] * d.v, 0, d.heading[1] * d.v) : undefined,
    });
  }

  /** A web of cracks and a hole where a bullet meets the windscreen. */
  private crack(car: Car, at: THREE.Vector3, direction: THREE.Vector3): void {
    const own = this.own(car);
    const range = this.shape(car.style).ranges.find((r) => r.pane === 0)!;
    const local = paneShape(own.body.geometry.attributes.position, range.start, range.count);
    const inverse = this.matrixOf(car, new THREE.Matrix4()).invert();
    // Where the shot's line meets the glass.
    const origin = at.clone().applyMatrix4(inverse);
    const along = direction.clone().transformDirection(inverse);
    const slope = along.dot(local.normal);
    const hit = Math.abs(slope) < 1e-6 ? origin : origin.addScaledVector(along, local.centre.clone().sub(origin).dot(local.normal) / slope);
    car.damage.webs++;
    this.addGlass(own, 0, new THREE.Mesh(crackGeometry(local, hit, this.settings.damage.glass, this.glassRng), this.crackMaterial));
    const hole = new THREE.Mesh(this.markGeometry, this.markMaterial);
    hole.quaternion.setFromUnitVectors(UP, local.normal);
    hole.position.copy(hit).addScaledVector(local.normal, this.settings.damage.glass.lift * 2);
    this.addGlass(own, 0, hole);
    this.world.sound.emit('glass', at.x, at.y, at.z, 0.2);
  }

  private addGlass(own: Own, pane: number, mesh: THREE.Mesh): void {
    mesh.name = 'glass-bits';
    own.group.add(mesh);
    own.glass.push({ pane, mesh });
  }

  /** Takes away a pane's jagged glass and cracks (all panes' without one). */
  private clearGlass(own: Own, pane?: number): void {
    own.glass = own.glass.filter((x) => {
      if (pane !== undefined && x.pane !== pane) return true;
      x.mesh.removeFromParent();
      if (x.mesh.geometry !== this.markGeometry) x.mesh.geometry.dispose();
      return false;
    });
  }

  /** A bullet hole where it struck, on the car's own meshes, so it goes where the car goes. */
  private mark(car: Car, at: THREE.Vector3, normal: THREE.Vector3): void {
    const own = this.own(car);
    const inverse = this.matrixOf(car, new THREE.Matrix4()).invert();
    const q = new THREE.Quaternion().setFromAxisAngle(UP, -facingToYaw(car.facing));
    const n = normal.clone().applyQuaternion(q);
    const mesh = new THREE.Mesh(this.markGeometry, this.markMaterial);
    mesh.name = 'hole';
    mesh.quaternion.setFromUnitVectors(UP, n);
    // Just proud of the paint, so it is not lost in it.
    mesh.position.copy(at).applyMatrix4(inverse).addScaledVector(n, 0.006);
    own.group.add(mesh);
    this.marks.push({ car, mesh });
    this.trimMarks();
  }

  private trimMarks(): void {
    while (this.marks.length > this.maxMarks) this.marks.shift()!.mesh.removeFromParent();
  }

  /** Takes health; at none it catches fire. */
  private hurt(car: Car, amount: number): void {
    const dm = car.damage;
    if (dm.wrecked || amount <= 0) return;
    dm.health = Math.max(0, dm.health - amount);
    if (dm.health > 0 || dm.burning) return;
    this.ignite(car, this.settings.damage.burn.time);
  }

  private ignite(car: Car, duration: [number, number]): void {
    const dm = car.damage;
    if (!this.persistentFire) {
      const fuse = this.damageRng.range(...duration);
      dm.explosionFuse = dm.explosionFuse === null ? fuse : Math.min(dm.explosionFuse, fuse);
    }
    if (dm.burning) return;
    dm.burning = true;
    dm.extinguished = false;
    this.burningCars.add(car);
    const position = this.firePosition(car);
    if (!this.persistentFire) this.effects?.expect?.(new THREE.Vector3(position.x, position.y, position.z));
    this.fires?.ignite({ kind: 'car', id: car.id }, position, () => {
      this.clearFire(car);
      dm.extinguished = true;
    });
    this.world.sound.emit('ignite', position.x, position.y, position.z);
    this.stall(car);
  }

  private firePosition(car: Car) {
    return { x: car.x, y: car.y + this.settings.models[car.style].height * this.settings.damage.middle, z: car.z };
  }

  private clearFire(car: Car): void {
    if (!car.damage.burning) return;
    car.damage.burning = false;
    this.burningCars.delete(car);
    car.damage.explosionFuse = null;
    this.fires?.remove({ kind: 'car', id: car.id });
  }

  /** It burns: the driver stops where they are and goes nowhere any more. */
  private stall(car: Car): void {
    const d = car.driver;
    if (!d) return;
    d.flee = 0;
    d.stun = Infinity;
  }

  /** Damaged engines smoke; burning cars burn and, when their time is up, blow up. */
  private burnAndSmoke(dt: number): void {
    const s = this.settings.damage;
    const fx = this.effects;
    const r = this.damageRng;
    const owe = (dm: CarDamage, key: keyof CarDamage['owed'], rate: number) => {
      dm.owed[key] += rate * dt;
      const n = Math.floor(dm.owed[key]);
      dm.owed[key] -= n;
      return n;
    };
    for (const car of this.cars) {
      const dm = car.damage;
      if (dm.wrecked || (!dm.burning && (dm.extinguished || dm.health >= s.smokeBelow))) continue;
      const m = this.matrixOf(car, new THREE.Matrix4());
      const model = this.model(car.style);
      const design = this.settings.models[car.style];
      // The bonnet: just behind the front, at the nose's height.
      const bonnet = new THREE.Vector3(0, design.noseHeight, -model.length / 2 + design.frontOverhang * s.bonnet).applyMatrix4(m);
      const middle = new THREE.Vector3(0, design.height * s.middle, 0).applyMatrix4(m);
      if (!dm.burning) {
        const { spread, drift } = s.smoke;
        for (let i = owe(dm, 'smoke', s.smoke.rate * (1 - dm.health / s.smokeBelow)); i > 0; i--)
          fx?.smoke(bonnet.clone().add(new THREE.Vector3(r.range(-spread, spread), 0, r.range(-spread, spread))), new THREE.Vector3(r.range(-drift, drift), r.range(...s.smoke.rise), r.range(-drift, drift)), r.range(...s.smoke.size), r.range(...s.smoke.life), s.smoke.color);
        continue;
      }
      const b = s.burn;
      // Anywhere over the car (spread along the world's axes: near enough, seen through the smoke).
      const x = (model.width / 2) * b.across;
      const z = (model.length / 2) * b.along;
      const inside = (from: THREE.Vector3) => from.clone().add(new THREE.Vector3(r.range(-x, x), r.range(0, b.above), r.range(-z, z)));
      const sideways = () => r.range(-b.drift, b.drift);
      for (let i = owe(dm, 'flames', b.flames); i > 0; i--)
        fx?.flame(inside(r.chance(0.5) ? bonnet : middle), new THREE.Vector3(sideways(), r.range(...b.flameRise), sideways()), r.range(...b.flameSize), r.range(...b.flameLife), r.pick(b.flameColors));
      for (let i = owe(dm, 'soot', b.smoke); i > 0; i--)
        fx?.smoke(inside(middle).setY(middle.y + b.above), new THREE.Vector3(sideways(), r.range(...b.smokeRise), sideways()), r.range(...b.smokeSize), r.range(...b.smokeLife), b.smokeColor);
      if (dm.explosionFuse !== null) {
        dm.explosionFuse -= dt;
        if (dm.explosionFuse <= 0) this.blowUp(car);
      }
    }
  }

  /** It blows up: an explosion where it stood, its body and wheels thrown about in pieces that vanish, and it is gone. */
  private blowUp(car: Car): void {
    const dm = car.damage;
    const s = this.settings.damage.pieces;
    const r = this.damageRng;
    const m = this.matrixOf(car, new THREE.Matrix4());
    const model = this.model(car.style);
    const design = this.settings.models[car.style];
    const shape = this.shape(car.style);
    const own = this.own(car);
    const centre = new THREE.Vector3(0, design.height / 2, 0).applyMatrix4(m);
    dm.wrecked = true;
    this.clearFire(car);
    this.stoppedTraffic.delete(car);
    this.blownUp++;

    // Off the street: collider, body, driver, meshes and holes.
    this.byCollider.delete(car.collider);
    const collider = this.world.physics.getCollider(car.collider);
    if (collider) this.world.physics.removeCollider(collider, false);
    if (car.idle) {
      car.idle = false;
      this.idleNow--;
    }
    if (car.body) this.world.physics.removeRigidBody(car.body);
    car.body = null;
    if (car.driver) this.traffic?.remove(car.driver);
    this.clearGlass(own);
    own.group.removeFromParent();
    for (let i = this.marks.length - 1; i >= 0; i--) if (this.marks[i].car === car) this.marks.splice(i, 1);

    // The body in pieces: its triangles sorted into boxes by where they are; no glass.
    const geo = own.body.geometry;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const col = geo.attributes.color as THREE.BufferAttribute;
    const glass = shape.ranges.filter((x) => x.pane >= 0);
    const cells = s.along * s.across * s.high;
    const lists: { pos: number[]; col: number[] }[] = Array.from({ length: cells }, () => ({ pos: [], col: [] }));
    const a = new THREE.Vector3();
    const c = new THREE.Vector3();
    const cell = (v: number, size: number, n: number) => Math.min(n - 1, Math.max(0, Math.floor((v / size + 0.5) * n)));
    for (let t = 0; t < pos.count; t += 3) {
      if (glass.some((g) => t >= g.start && t < g.start + g.count)) continue;
      c.set(0, 0, 0);
      for (let k = 0; k < 3; k++) c.add(a.fromBufferAttribute(pos, t + k));
      c.divideScalar(3);
      const index = (cell(c.z, model.length, s.along) * s.across + cell(c.x, model.width, s.across)) * s.high + cell(c.y - design.height / 2, design.height, s.high);
      for (let k = 0; k < 3; k++) {
        a.fromBufferAttribute(pos, t + k).applyMatrix4(m);
        lists[index].pos.push(a.x, a.y, a.z);
        lists[index].col.push(col.getX(t + k) * s.char, col.getY(t + k) * s.char, col.getZ(t + k) * s.char);
      }
    }
    const wheel = shape.wheel.attributes.position as THREE.BufferAttribute;
    const wheelColour = shape.wheel.attributes.color as THREE.BufferAttribute;
    for (const at of model.wheels) {
      const list = { pos: [] as number[], col: [] as number[] };
      for (let i = 0; i < wheel.count; i++) {
        a.fromBufferAttribute(wheel, i).add(at).applyMatrix4(m);
        list.pos.push(a.x, a.y, a.z);
        list.col.push(wheelColour.getX(i) * s.char, wheelColour.getY(i) * s.char, wheelColour.getZ(i) * s.char);
      }
      lists.push(list);
    }
    for (const list of lists) {
      if (!list.pos.length) continue;
      const box = new THREE.Box3().setFromArray(list.pos);
      const middle = box.getCenter(new THREE.Vector3());
      const away = middle.clone().sub(centre).setY(0);
      if (away.lengthSq() < 1e-4) away.set(r.range(-1, 1), 0, r.range(-1, 1));
      const velocity = away.normalize().multiplyScalar(r.range(...s.speed));
      velocity.y = r.range(...s.lift);
      const spin = new THREE.Vector3(r.range(-s.spin, s.spin), r.range(-s.spin, s.spin), r.range(-s.spin, s.spin));
      // Flying debris only: it shrinks away and nothing of the car is left lying.
      const life = { left: r.range(...s.life), fade: s.fade };
      this.buildings?.throwPiece(new Float32Array(list.pos), new Float32Array(list.col), false, velocity, spin, life);
      this.pieces++;
    }
    this.world.sound.emit('crash', centre.x, centre.y, centre.z, 1.5);
    this.effects?.explode(centre);
  }

  /** Fleeing cars do not stop for people: those in the way are knocked down, or killed when it is fast. */
  private runOver(): void {
    const crowd = this.crowd;
    if (!crowd || !this.traffic) return;
    const s = this.settings.damage.runOver;
    const fast = (car: Car) => {
      const d = car.driver;
      return !!d && !d.gone && this.traffic!.fleeing(d) && d.v >= s.from;
    };
    // Usually no car flees: then nothing to look at.
    if (!this.cars.some(fast)) return;
    const layer = this.world.spatial.get('people');
    for (const car of this.cars) {
      if (!fast(car)) continue;
      const d = car.driver!;
      const m = this.model(car.style);
      const halfL = m.length / 2 + s.margin;
      const halfW = m.width / 2 + s.margin;
      const [hx, hz] = d.heading;
      const r = Math.hypot(halfL, halfW) + RUN_SLACK;
      // The people the index has within the car's reach, in the crowd's order.
      const near = layer.queryRadius(d.x, d.z, r, this.nearPeople);
      const inRoad = (person: Person) => {
        const { position } = person.mesh;
        const rx = position.x - d.x;
        const rz = position.z - d.z;
        return Math.abs(rx * hx + rz * hz) <= halfL && Math.abs(rx * -hz + rz * hx) <= halfW;
      };
      if (this.world.spatialAudit.on) this.world.checkSpatial(near, crowd.people.length, (i) => !crowd.people[i].away && !crowd.people[i].gone && inRoad(crowd.people[i]));
      for (const i of near) {
        const person = crowd.people[i];
        if (person.away || person.gone) continue;
        const { position } = person.mesh;
        const rx = position.x - d.x;
        const rz = position.z - d.z;
        if (!inRoad(person)) continue;
        const casualty = crowd.casualties.all.get(person);
        const action = casualty?.action;
        if (action === 'dead' || action === 'die' || action === 'fall' || action === 'crawl') continue;
        // Behind them, on the car's way: they are thrown along it.
        const from = new THREE.Vector3(position.x - hx, position.y, position.z - hz);
        const force: BlastForce = {
          knockdownDie: d.v >= s.kill ? 1 : s.slowDie,
          dismemberLimbs: [0, 0],
          throw: s.throw,
          limbSpeed: s.limbSpeed,
          calm: s.calm,
          stopping: s.stopping,
          blood: { blast: s.blood, rubble: s.blood },
        };
        if (!canBeWounded(person.kind)) {
          crowd.casualties.panic(person, from, Math.atan2(-rx, -rz), force);
          continue;
        }
        crowd.blast(person, 'knockdown', from, force, 'traffic', car.id);
        this.fires?.crash(car.id, d.x, d.z);
        this.world.sound.emit('crash', position.x, position.y + 0.6, position.z, 0.4);
        this.ranOver++;
      }
    }
  }

  // ---- Drawing ----

  private draw(): void {
    if (this.cars.length) {
      const used = CAR_STYLES.filter((style) => this.cars.some((c) => c.style === style));
      const geos = new Map(used.map((style) => [style, this.shape(style)]));
      let vertices = 0;
      for (const g of geos.values()) vertices += g.body.attributes.position.count + g.wheel.attributes.position.count;
      const batch = (this.batch = new THREE.BatchedMesh(this.cars.length * 5, vertices, 0, paintMaterial()));
      batch.name = 'cars';
      batch.castShadow = true;
      batch.receiveShadow = true;
      // Each instance is culled on its own; the whole batch moves too much for one bounding sphere.
      batch.frustumCulled = false;
      const ids = new Map([...geos].map(([style, g]) => [style, { body: batch.addGeometry(g.body), wheel: batch.addGeometry(g.wheel) }]));
      const white = new THREE.Color(1, 1, 1);
      const paint = new THREE.Color();
      this.drawn = this.cars.map((car) => {
        const id = ids.get(car.style)!;
        const body = batch.addInstance(id.body);
        batch.setColorAt(body, paint.setHex(car.colour));
        const wheels = [0, 1, 2, 3].map(() => {
          const w = batch.addInstance(id.wheel);
          batch.setColorAt(w, white);
          return w;
        });
        return { car, model: this.model(car.style), body, wheels };
      });
      this.drawnOf = new Map(this.drawn.map((x) => [x.car, x]));
      this.group.add(batch);
    }
    const drivers = this.cars.filter((c) => c.driver || c.emergency).length;
    if (drivers) {
      this.signals = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ toneMapped: false }), drivers * 5);
      this.signals.name = 'cars-signals';
      this.signals.count = 0;
      this.signals.setColorAt(0, new THREE.Color());
      this.group.add(this.signals);
    }
    this.sync(true);
  }

  private readonly m = new THREE.Matrix4();
  private readonly w = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly v = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly colour = new THREE.Color();

  /** Whether cars moved since they were last drawn (`syncDrawing`). */
  private drawDue = false;

  /**
   * After a step: what the simulation itself reads is brought up to date now (damaged cars on
   * their own meshes, with the bullet holes on them, and a fire engine's monitor); the batch and
   * the lights wait for the next drawn frame, however many steps run before it.
   */
  private syncStep(): void {
    this.drawDue = true;
    for (const drawn of this.drawn) {
      const c = drawn.car;
      if ((c.driver || c.emergency) && (c.damage.own || c.monitor)) this.syncOne(drawn, false, null);
    }
  }

  /** Once per drawn frame, before drawing: puts the batch and the lights where the cars are now. */
  syncDrawing(): void {
    if (!this.drawDue) return;
    this.drawDue = false;
    this.sync();
  }

  /** Puts every car, its wheels and the lights that are on where they are now. */
  private sync(all = false): void {
    if (!this.batch) return;
    const blinkOn = this.traffic ? Math.floor(this.traffic.time * this.settings.traffic.blink * 2) % 2 === 0 : false;
    const lights = { lit: 0 };
    for (const drawn of this.drawn) if (drawn.car.driver || drawn.car.emergency || all) this.syncOne(drawn, blinkOn, lights);
    if (this.signals) {
      this.signals.count = lights.lit;
      this.signals.instanceMatrix.needsUpdate = true;
      if (this.signals.instanceColor) this.signals.instanceColor.needsUpdate = true;
      this.signals.computeBoundingSphere();
    }
  }

  /** One car: its body and wheels (in the batch, or its own meshes) and its lights that are on. */
  private syncOne({ car: c, model, body, wheels }: Drawn, blinkOn: boolean, lights: { lit: number } | null): void {
    const { m, w, q, e, v, one } = this;
    const batch = this.batch!;
    const d = c.driver;
    q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, facingToYaw(c.facing));
    m.compose(v.set(c.x, d ? ROAD_SETTINGS.asphaltY : c.y, c.z), q, one);
    if (c.monitor) {
      const { barrel, yaw, pitch, broken } = c.monitor;
      barrel.visible = !broken && !c.nuked && !c.damage.wrecked;
      barrel.position.copy(this.monitorPosition(c));
      barrel.rotation.set(pitch, facingToYaw(c.facing) + yaw, 0, 'YXZ');
    }
    const own = c.damage.own;
    if (c.damage.wrecked) return;
    if (own) {
      own.group.matrix.copy(m);
      own.group.matrixWorldNeedsUpdate = true;
    } else batch.setMatrixAt(body, m);
    const trip = this.departures.get(c);
    const distance = d?.rolled ?? (trip ? (trip.reverse ? -1 : 1) * trip.travelled : 0);
    const roll = -distance / this.settings.models[c.style].tyreRadius;
    model.wheels.forEach((at, k) => {
      const front = k < 2;
      const left = k % 2 === 0;
      // Left wheels are turned round (hub outwards); their roll then turns the other way.
      e.set(left ? -roll : roll, (front && d ? -d.steer : 0) + (left ? Math.PI : 0), 0, 'YXZ');
      w.compose(at, q.setFromEuler(e), one);
      if (own) own.wheels[k].matrix.copy(w);
      else batch.setMatrixAt(wheels[k], w.premultiply(m));
    });
    if (!this.signals || !lights || d?.gone) return;
    const write = (box: LightBox, color: number) => {
      if (lights.lit >= this.signals!.instanceMatrix.count) return;
      w.compose(box.centre, q.identity(), box.size);
      this.signals!.setMatrixAt(lights.lit, w.premultiply(m));
      this.signals!.setColorAt(lights.lit, this.colour.setHex(color));
      lights.lit++;
    };
    if (d?.braking) for (const box of model.signals.brake) write(box, this.settings.colours.brakeOn);
    if (d?.signal && blinkOn) {
      for (const box of d.signal < 0 ? model.signals.left : model.signals.right) write(box, this.settings.colours.indicatorOn);
    }
    if (c.emergency?.light) {
      const p = this.settings.police;
      const design = this.settings.models[c.style];
      const side = Math.floor(this.emergencyTime * p.flashRate) % 2 ? -1 : 1;
      write({
        centre: new THREE.Vector3(side * p.barWidth / 3, design.height + p.barHeight / 2,
          ((design.barAt ?? (design.roofFront + design.roofRear) / 2) * 2 - model.length) / 2),
        size: new THREE.Vector3(p.barWidth / 3 + 0.02, p.barHeight + 0.02, p.barDepth + 0.02),
      }, c.monitor ? this.settings.fireEngine.flash : p.flashColor);
    }
  }

  /** Simulation LOD in traffic, for tests (`mc.traffic()`). */
  rhythmState() {
    const t = this.traffic;
    return {
      perLevel: t ? [...t.perLevel] : [0, 0, 0],
      clamped: t?.clamped ?? 0,
      drivers: (t?.drivers ?? []).map((d) => ({ id: d.id, level: d.level, turn: d.turnFrame, full: !d.gone && t!.alwaysFull(d), gone: d.gone })),
    };
  }

  /** Every car as tests see it. */
  list() {
    return this.cars.map((c) => {
      const d = c.driver;
      return {
        id: c.id,
        style: c.style,
        ...(c.emergency ? { emergency: { ...c.emergency } } : {}),
        class: carClass(c.style),
        paint: c.paint,
        x: round(c.x, 3),
        z: round(c.z, 3),
        facing: round(c.facing, 1),
        driving: !!d,
        speed: d && !d.gone ? round(d.v, 3) : 0,
        state: c.damage.wrecked ? ('wrecked' as const) : c.damage.burning ? ('burning' as const) : d ? d.state : ('parked' as const),
        health: round(c.damage.health, 1),
        hits: c.damage.hits,
        broken: c.damage.broken.size,
        /** Webs of cracks on a windscreen that is splintered but still in. */
        webs: c.damage.webs,
        panes: this.shape(c.style).ranges.filter((r) => r.pane >= 0).length,
        /** Its bullet holes where they are now, in the world. */
        holes: this.marks.filter((x) => x.car === c).map(({ mesh }) => {
          const p = mesh.getWorldPosition(new THREE.Vector3());
          return { x: round(p.x, 3), y: round(p.y, 3), z: round(p.z, 3) };
        }),
        cause: d ? d.cause : null,
        ...(d?.overtake ? { overtaking: { rider: d.overtake.bicycle.id, phase: d.overtake.phase } } : {}),
        signal: d ? d.signal : 0,
        braking: d ? d.braking : false,
        on: d ? this.lanes!.segments[d.seg].kind : null,
      };
    });
  }

  snapshot() {
    const list = this.list();
    const m = (c: Car) => this.model(c.style);
    const count = <K extends string>(f: (c: Car) => K) => this.cars.reduce<Record<string, number>>((n, c) => ((n[f(c)] = (n[f(c)] ?? 0) + 1), n), {});
    return {
      count: this.cars.length,
      driving: list.filter((c) => c.driving).length,
      parked: list.filter((c) => !c.driving).length,
      unplaced: this.unplaced,
      moving: list.filter((c) => c.driving && c.speed > 0.1).length,
      waiting: list.filter((c) => c.state === 'yield').length,
      fleeing: list.filter((c) => c.state === 'flee').length,
      damaged: this.cars.filter((c) => c.damage.own).length,
      burning: list.filter((c) => c.state === 'burning').length,
      wrecked: this.blownUp,
      pieces: this.pieces,
      ranOver: this.ranOver,
      holes: this.marks.length,
      classes: count((c) => carClass(c.style)),
      paints: count((c) => c.paint),
      /** Burnt out or gone (a nuke). */
      nuked: this.cars.filter((c) => c.nuked).length,
      cars: this.cars.map((c) => ({ id: c.id, style: c.style, class: carClass(c.style), x: round(c.x, 3), z: round(c.z, 3), facing: round(c.facing, 1), length: round(m(c).length, 3), width: m(c).width, height: m(c).height })),
    };
  }
}
