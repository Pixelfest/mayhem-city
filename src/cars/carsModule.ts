import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { BuildingsModule } from '../buildings/buildingsModule';
import type { ParkingSpot } from '../buildings/plan';
import { CAR_STYLES, carClass, type CarPaint, type CarSpec, type CarStyle } from '../core/city';
import type { Point } from '../core/geometry2d';
import { facingToYaw, round, yawToFacing } from '../core/math';
import type { GameModule } from '../core/module';
import { hash32, Rng } from '../core/rng';
import { mergeSettings } from '../core/settings';
import type { World } from '../core/world';
import type { PeopleModule, Person } from '../people/people';
import type { PedestriansModule } from '../people/pedestrians/pedestriansModule';
import { isCrossing, type Way } from '../people/pedestrians/network';
import type { PlayerModule } from '../player/player';
import type { RoadsModule } from '../world/roads/roadsModule';
import { ROAD_SETTINGS } from '../world/roads/settings';
import { buildLanes, nearestLane, type LaneGraph } from './lanes';
import { buildCar, carGeometries, type CarModel, type LightBox } from './model';
import { CAR_SETTINGS, type CarSettings } from './settings';
import { Traffic, type Driver } from './traffic';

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
  /** Caught by a nuke: burnt out (stands for good), or gone altogether. */
  wrecked?: 'burnt' | 'gone';
}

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
 * driving ones kinematic boxes that follow them. Damage comes later.
 */
export class CarsModule implements GameModule {
  readonly id = 'cars';
  readonly group = new THREE.Group();
  readonly cars: Car[] = [];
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

  constructor(
    private readonly crowd: PeopleModule | null = null,
    private readonly player: PlayerModule | null = null,
  ) {}

  init(world: World): void {
    this.world = world;
    this.settings = mergeSettings(CAR_SETTINGS, world.city.settings?.cars, 'settings.cars');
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
          return { centre: [(a.x + b.x) / 2, (a.z + b.z) / 2] as Point, across: [(b.x - a.x) / l, (b.z - a.z) / l] as Point };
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
    const car = (n: number) => {
      const style = pick(s.mix, looks);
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

  private addParked(id: string, style: CarStyle, paint: CarPaint | 'steel', colour: number, x: number, y: number, z: number, facing: number): void {
    const d = this.settings.models[style];
    const m = this.model(style);
    const body = this.fixedBody();
    const h = (d.height - d.clearance) / 2;
    const q = new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, facingToYaw(facing));
    const collider = this.world.physics.createCollider(RAPIER.ColliderDesc.cuboid(m.width / 2, h, m.length / 2).setTranslation(x, y + d.clearance + h, z).setRotation(q), body);
    const car: Car = { id, style, paint, colour, x, y, z, facing, driver: null, collider: collider.handle, body: null };
    this.cars.push(car);
    this.byCollider.set(collider.handle, car);
  }

  private addDriver(id: string, style: CarStyle, paint: CarPaint | 'steel', colour: number, driver: Driver): void {
    const d = this.settings.models[style];
    const m = this.model(style);
    const h = (d.height - d.clearance) / 2;
    const body = this.world.physics.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(driver.x, d.clearance + h, driver.z));
    const collider = this.world.physics.createCollider(RAPIER.ColliderDesc.cuboid(m.width / 2, h, m.length / 2), body);
    const car: Car = { id, style, paint, colour, x: driver.x, y: 0, z: driver.z, facing: 0, driver, collider: collider.handle, body };
    this.cars.push(car);
    this.byCollider.set(collider.handle, car);
    this.follow(car, true);
  }

  private fixedBodyRef: RAPIER.RigidBody | null = null;
  private fixedBody(): RAPIER.RigidBody {
    return (this.fixedBodyRef ??= this.world.physics.createRigidBody(RAPIER.RigidBodyDesc.fixed()));
  }

  /** A driving car's place, facing and collider from its driver. */
  private follow(car: Car, now = false): void {
    const d = car.driver!;
    car.x = d.x;
    car.z = d.z;
    car.facing = yawToFacing(Math.atan2(-d.heading[0], -d.heading[1]));
    const design = this.settings.models[car.style];
    const h = (design.height - design.clearance) / 2;
    const pos = { x: d.x, y: design.clearance + h, z: d.z };
    const q = new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, facingToYaw(car.facing));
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

  /** A blast: cars close by stop and stand still for a while. */
  blast(at: THREE.Vector3): void {
    this.traffic?.blast(at.x, at.z);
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
      if (distance < from || distance >= to || car.wrecked === 'gone') continue;
      caught++;
      if (car.driver) car.driver.stun = Infinity;
      if (distance < vaporise) {
        car.wrecked = 'gone';
        if (car.collider >= 0) {
          this.world.physics.removeCollider(this.world.physics.getCollider(car.collider), false);
          this.byCollider.delete(car.collider);
          car.collider = -1;
        }
        for (const id of [d.body, ...d.wheels]) batch?.setVisibleAt(id, false);
      } else if (!car.wrecked) {
        car.wrecked = 'burnt';
        batch?.setColorAt(d.body, burnt);
        for (const w of d.wheels) batch?.setColorAt(w, charred);
      }
    }
    return caught;
  }

  /** What a bullet hit, when it was a car. */
  resolve(collider: number): { target: string } | null {
    const car = this.byCollider.get(collider);
    return car ? { target: car.id } : null;
  }

  update(dt: number): void {
    if (!this.traffic || !this.traffic.drivers.length) return;
    this.people.length = 0;
    for (const p of this.crowd?.people ?? []) if (!p.away && !p.gone) this.people.push({ x: p.mesh.position.x, z: p.mesh.position.z });
    if (this.player) this.people.push({ x: this.player.position.x, z: this.player.position.z });
    this.traffic.step(dt, this.people);
    for (const car of this.cars) if (car.driver) this.follow(car);
    this.sync();
  }

  // ---- Drawing ----

  private draw(): void {
    if (this.cars.length) {
      const used = CAR_STYLES.filter((style) => this.cars.some((c) => c.style === style));
      const geos = new Map(used.map((style) => [style, carGeometries(this.model(style))]));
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
      for (const g of geos.values()) {
        g.body.dispose();
        g.wheel.dispose();
      }
      this.group.add(batch);
    }
    const drivers = this.cars.filter((c) => c.driver).length;
    if (drivers) {
      this.signals = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ toneMapped: false }), drivers * 4);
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

  /** Puts every car, its wheels and the lights that are on where they are now. */
  private sync(all = false): void {
    const { m, w, q, e, v, one } = this;
    const batch = this.batch;
    if (!batch) return;
    let lit = 0;
    const blinkOn = this.traffic ? Math.floor(this.traffic.time * this.settings.traffic.blink * 2) % 2 === 0 : false;
    for (const { car: c, model, body, wheels } of this.drawn) {
      const d = c.driver;
      if (!d && !all) continue;
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, facingToYaw(c.facing));
      m.compose(v.set(c.x, d ? ROAD_SETTINGS.asphaltY : c.y, c.z), q, one);
      batch.setMatrixAt(body, m);
      const roll = d ? -d.rolled / this.settings.models[c.style].tyreRadius : 0;
      model.wheels.forEach((at, k) => {
        const front = k < 2;
        const left = k % 2 === 0;
        // Left wheels are turned round (hub outwards); their roll then turns the other way.
        e.set(left ? -roll : roll, (front && d ? -d.steer : 0) + (left ? Math.PI : 0), 0, 'YXZ');
        w.compose(at, q.setFromEuler(e), one);
        batch.setMatrixAt(wheels[k], w.premultiply(m));
      });
      if (!d || !this.signals) continue;
      const boxes: LightBox[] = [];
      if (d.braking) boxes.push(...model.signals.brake);
      if (d.signal !== 0 && blinkOn) boxes.push(...(d.signal < 0 ? model.signals.left : model.signals.right));
      for (const b of boxes) {
        w.compose(b.centre, q.identity(), b.size);
        this.signals.setMatrixAt(lit, w.premultiply(m));
        this.signals.setColorAt(lit, this.colour.setHex(model.signals.brake.includes(b) ? this.settings.colours.brakeOn : this.settings.colours.indicatorOn));
        lit++;
      }
    }
    if (this.signals) {
      this.signals.count = lit;
      this.signals.instanceMatrix.needsUpdate = true;
      if (this.signals.instanceColor) this.signals.instanceColor.needsUpdate = true;
      this.signals.computeBoundingSphere();
    }
  }

  /** Every car as tests see it. */
  list() {
    return this.cars.map((c) => {
      const d = c.driver;
      return {
        id: c.id,
        style: c.style,
        class: carClass(c.style),
        paint: c.paint,
        x: round(c.x, 3),
        z: round(c.z, 3),
        facing: round(c.facing, 1),
        driving: !!d,
        speed: d ? round(d.v, 3) : 0,
        state: d ? d.state : ('parked' as const),
        cause: d ? d.cause : null,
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
      classes: count((c) => carClass(c.style)),
      paints: count((c) => c.paint),
      /** Burnt out or gone (a nuke). */
      wrecked: this.cars.filter((c) => c.wrecked).length,
      cars: this.cars.map((c) => ({ id: c.id, style: c.style, class: carClass(c.style), x: round(c.x, 3), z: round(c.z, 3), facing: round(c.facing, 1), length: round(m(c).length, 3), width: m(c).width, height: m(c).height })),
    };
  }
}
