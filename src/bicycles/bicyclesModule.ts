import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { nearestLane } from '../cars/lanes';
import type { CarsModule } from '../cars/carsModule';
import type { Driver, TrafficObstacle } from '../cars/traffic';
import type { GameModule } from '../core/module';
import type { Rng } from '../core/rng';
import { mergeSettings } from '../core/settings';
import type { World } from '../core/world';
import { MovingGrid } from '../core/spatial';
import type { IncidentRegistry } from '../incidents/registry';
import { personCapsule, type Person, type PeopleModule } from '../people/people';
import type { Gun } from '../people/damage';
import { rigOf } from '../people/personModel';
import type { Impact } from '../weapon/gun';
import { bicycleEscapeSpeed, bicycleHitResponse } from './damage';
import { BICYCLE_SETTINGS } from './settings';

interface Bicycle {
  rider: Person;
  driver: Driver;
  model: ReturnType<BicyclesModule['model']>;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  rng: Rng;
  hits: number;
  frameHits: number;
  health: number;
  removed: boolean;
  wreck?: TrafficObstacle;
  /**
   * Simulation LOD, as for cars: a frame on level 2 has its body off (`idle`); `rest` is where its
   * collider stood at the last physics step and whether it was off then; `wokeAt` the step an
   * incident close by switched it on.
   */
  idle?: boolean;
  rest?: { position: THREE.Vector3; quaternion: THREE.Quaternion; idle: boolean };
  wokeAt?: number;
}

export class BicyclesModule implements GameModule {
  readonly id = 'bicycles';
  private readonly bikes: Bicycle[] = [];
  /** The `bicycles` layer of the spatial index (frames' ground points), set in init. */
  private frameLayer: MovingGrid | null = null;
  private readonly near: number[] = [];
  private readonly byCollider = new Map<number, Bicycle>();
  private readonly group = new THREE.Group();
  private settings = BICYCLE_SETTINGS;
  private shapes?: ReturnType<BicyclesModule['makeShapes']>;
  private world!: World;
  private incidents: IncidentRegistry | null = null;
  /** Whether a riding frame on level 2 has its body off (as `CarsModule.idleBodies`). */
  idleBodies = true;
  /** The frames' collider shape (one for all), for casting at frames whose body is off. */
  private frameShape: RAPIER.Shape | null = null;
  /** Frames with their body off now, and at the last physics step; the step `update` last moved them. */
  private idleNow = 0;
  private idleAtRest = 0;
  private movedAt = -1;
  private readonly castList: number[] = [];
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });

  constructor(private readonly cars: CarsModule, private readonly people: PeopleModule) {}

  init(world: World): void {
    this.world = world;
    const specs = world.city.bicycles ?? [];
    this.settings = mergeSettings(BICYCLE_SETTINGS, world.city.settings?.bicycles, 'settings.bicycles');
    // The frames' ground points, for blasts; a frame moves about as fast as its driver (at most the speed cap).
    const top = Math.max(this.settings.speed, this.settings.damage.escapeSpeed) * world.clock.baseStep;
    this.frameLayer = world.spatial.register('bicycles', new MovingGrid(world.spatial.bounds, {
      count: () => this.bikes.length,
      positions: (xs, zs, n) => {
        for (let i = 0; i < n; i++) {
          const bike = this.bikes[i];
          if (bike.removed) continue;
          xs[i] = bike.model.root.position.x;
          zs[i] = bike.model.root.position.z;
        }
      },
    }, { tick: () => world.clock.frame, slack: top }));
    if (!specs.length) return;
    this.incidents = world.find<IncidentRegistry>('incidents') ?? null;
    this.incidents?.onReport((x, z, r) => this.wakeNear(x, z, r));
    const traffic = this.cars.traffic;
    if (!traffic) throw new Error('Bicycles need a lane network');
    const s = this.settings;
    this.shapes = this.makeShapes();
    world.scene.add(this.group);
    let colliderShape: RAPIER.ColliderDesc | undefined;
    for (const { riderId } of specs) {
      const rider = this.people.byId(riderId);
      const yaw = rider.mesh.rotation.y;
      const { x, z } = rider.mesh.position;
      const lane = nearestLane(traffic.g, x, z, [-Math.sin(yaw), -Math.cos(yaw)], true);
      if (!lane) throw new Error(`No bicycle lane near ${riderId}`);
      const driver = traffic.add(`bicycle:${riderId}`, {
        length: s.wheelbase + 2 * s.wheelRadius, width: s.width, wheelbase: s.wheelbase, bicycleSpeed: s.speed,
      }, lane.lane, lane.s, world.rng.fork(`bicycle:${riderId}`));
      const model = this.model();
      model.root.name = driver.id;
      colliderShape ??= this.frameCollider(model.root);
      this.frameShape ??= colliderShape.shape;
      const body = world.physics.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
      const collider = world.physics.createCollider(colliderShape, body);
      const bike: Bicycle = {
        rider, driver, model, body, collider, rng: world.rng.fork(`bicycle-hits:${riderId}`),
        hits: 0, frameHits: 0, health: s.damage.health, removed: false,
      };
      rider.pose = 'standing';
      rider.cycling = true;
      rider.mountedHit = forced => this.react(bike, forced);
      rider.body!.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, false);
      this.bikes.push(bike);
      this.byCollider.set(collider.handle, bike);
      this.place(rider, driver, model);
      this.moveFrame(bike);
      body.setTranslation(model.root.position, false);
      body.setRotation(model.root.quaternion, false);
      rider.body!.setTranslation(rider.body!.nextTranslation(), false);
      bike.rest = { position: model.root.position.clone(), quaternion: model.root.quaternion.clone(), idle: false };
    }
  }

  update(): void {
    // Simulation LOD: a riding frame on level 2 has its body off (unless an incident woke it in this step).
    const levels = this.idleBodies && !!this.incidents?.levelsOn;
    const frame = this.world.clock.frame;
    for (const bike of this.bikes) {
      const { rider, driver, model } = bike;
      if (driver.gone) continue;
      if (rider.gone || rider.away) {
        this.fall(bike);
        continue;
      }
      this.place(rider, driver, model);
      const off = levels && driver.level === 2 && bike.wokeAt !== frame;
      if (off && !bike.idle) {
        bike.body.setEnabled(false);
        bike.idle = true;
        this.idleNow++;
      } else if (!off && bike.idle) this.wake(bike, false);
      if (!bike.idle) this.moveFrame(bike);
    }
    this.movedAt = frame;
  }

  afterPhysics(): void {
    // Where each frame's collider stands now (or would): `castIdle` and `wake` read it.
    let idle = 0;
    for (const bike of this.bikes) {
      const r = bike.rest;
      if (!r || bike.removed) continue;
      r.position.copy(bike.model.root.position);
      r.quaternion.copy(bike.model.root.quaternion);
      r.idle = !!bike.idle;
      if (r.idle) idle++;
    }
    this.idleAtRest = idle;
  }

  /** Its body back on where it stood at the last physics step (and on its way, if frames moved this step). */
  private wake(bike: Bicycle, move = this.movedAt === this.world.clock.frame): void {
    bike.body.setTranslation(bike.rest!.position, false);
    bike.body.setRotation(bike.rest!.quaternion, false);
    bike.body.setEnabled(true);
    bike.idle = false;
    this.idleNow--;
    if (move) this.moveFrame(bike);
  }

  /** Something was reported at (x, z): frames within `r` get their bodies now. */
  private wakeNear(x: number, z: number, r: number): void {
    if (!this.idleNow || !this.frameLayer) return;
    const frame = this.world.clock.frame;
    for (const id of this.frameLayer.queryRadius(x, z, r + this.reach(), this.castList)) {
      const bike = this.bikes[id];
      if (!bike.idle) continue;
      bike.wokeAt = frame;
      this.wake(bike);
    }
  }

  /** How far a frame's collider reaches from its ground point (m), and a step's travel. */
  private reach(): number {
    const s = this.settings;
    return s.wheelbase / 2 + s.wheelRadius + s.width + this.frameLayer!.slack;
  }

  /** Whether Rapier's queries must leave this collider out: a frame whose body is off (or was at the last physics step). */
  isIdle(collider: number): boolean {
    const bike = this.byCollider.get(collider);
    return !!bike && (!!bike.idle || !!bike.rest?.idle);
  }

  /** The first frame whose body is off along a ray, cast where its collider stood at the last physics step (`castShot`). */
  castIdle(from: THREE.Vector3, direction: THREE.Vector3, length: number): { toi: number; normal: RAPIER.Vector; collider: number } | null {
    if ((!this.idleNow && !this.idleAtRest) || !this.frameLayer || !this.frameShape) return null;
    const to = direction.clone().multiplyScalar(length).add(from);
    const ray = this.ray;
    ray.origin = { x: from.x, y: from.y, z: from.z };
    ray.dir = { x: direction.x, y: direction.y, z: direction.z };
    let best: { toi: number; normal: RAPIER.Vector; collider: number } | null = null;
    for (const id of this.frameLayer.querySegment(from.x, from.z, to.x, to.z, this.reach(), this.castList)) {
      const bike = this.bikes[id];
      const r = bike.rest;
      if (!r || bike.removed || !(bike.idle || r.idle)) continue;
      const hit = this.frameShape.castRayAndGetNormal(ray, r.position, r.quaternion, best ? best.toi : length, true);
      if (hit && (!best || hit.timeOfImpact < best.toi)) best = { toi: hit.timeOfImpact, normal: { ...hit.normal }, collider: bike.collider.handle };
    }
    return best;
  }

  /** One damage event per impact, with separate streams for each rider and hit. */
  private react(bike: Bicycle, forced: boolean): void {
    if (bike.driver.gone) return;
    const health = this.people.casualties.all.get(bike.rider)?.health;
    const hit = ++bike.hits;
    if (bicycleHitResponse(forced || bike.health === 0 || !!health?.dead || !!health?.lost.length,
      () => bike.rng.fork(hit).next()) === 'fall') {
      this.fall(bike);
    } else {
      const speed = bicycleEscapeSpeed(this.settings.damage.escapeSpeed);
      bike.driver.v = Math.min(bike.driver.v, speed);
      bike.driver.bicycleEscape = { speed, remaining: this.settings.damage.escapeTime };
    }
  }

  resolve(handle: number, gun: Gun): Impact | null {
    const bike = this.byCollider.get(handle);
    if (!bike) return null;
    bike.frameHits++;
    this.damageFrame(bike, this.settings.damage[gun]);
    this.react(bike, false);
    return { target: bike.driver.id, part: 'frame', ownMark: true };
  }

  /** Capture frame targets when the wave starts, just as the blast does for people. */
  blastTargets(at: THREE.Vector3, gibRadius: number, shielded: (point: THREE.Vector3) => boolean,
    riderDistance: (rider: Person) => number | undefined) {
    const pointOf = (bike: Bicycle) => {
      const point = bike.model.root.position.clone();
      point.y += bike.driver.gone ? 0 : this.settings.wheelRadius;
      return point;
    };
    // The frames the index has within reach of the blast (in list order), then the same tests as ever.
    const ids = this.frameLayer!.queryRadius(at.x, at.z, this.settings.damage.blastReach, this.near);
    if (this.world.spatialAudit.on) this.world.checkSpatial(ids, this.bikes.length, (id) => !this.bikes[id].removed && at.distanceTo(pointOf(this.bikes[id])) <= this.settings.damage.blastReach);
    return ids.flatMap(id => {
      const bike = this.bikes[id];
      if (bike.removed) return [];
      const point = pointOf(bike);
      const distance = at.distanceTo(point);
      if (distance > this.settings.damage.blastReach || shielded(point)) return [];
      // The rider's injury is resolved before this blast can move them off the frame.
      const arrival = Math.max(distance, bike.driver.gone ? 0 : riderDistance(bike.rider) ?? 0);
      return [{ distance: arrival, reach: () => {
        if (bike.removed) return;
        this.damageFrame(bike, bike.health);
        this.react(bike, true);
        if (distance <= gibRadius) this.removeFrame(bike);
      } }];
    }).sort((a, b) => a.distance - b.distance);
  }

  nuke(origin: THREE.Vector3, from: number, to: number, vaporise: number): void {
    for (const bike of this.bikes) {
      if (bike.removed) continue;
      const { x, z } = bike.model.root.position;
      const distance = Math.hypot(x - origin.x, z - origin.z);
      if (distance > to || (from > 0 && distance <= from)) continue;
      this.damageFrame(bike, bike.health);
      this.react(bike, true);
      if (distance <= vaporise) this.removeFrame(bike);
    }
  }

  private damageFrame(bike: Bicycle, damage: number): void {
    bike.health = Math.max(0, bike.health - damage);
    const { frame, damaged } = this.shapes!;
    bike.model.root.traverse(object => {
      if (object instanceof THREE.Mesh && object.material === frame) object.material = damaged;
    });
  }

  private fall(bike: Bicycle): void {
    const { rider, driver, model, collider, body } = bike;
    if (driver.gone) return;
    if (bike.idle) this.wake(bike, false);
    this.cars.traffic!.remove(driver);
    rider.cycling = false;
    rider.mountedHit = undefined;
    model.root.rotation.z = Math.PI / 2;
    const { x, z } = model.root.position;
    const ground = this.people.casualties.groundAt(x, model.root.position.y, z);
    model.root.position.y = ground + this.settings.width / 2;
    body.setBodyType(RAPIER.RigidBodyType.Fixed, false);
    body.setTranslation(model.root.position, false);
    body.setRotation(model.root.quaternion, false);
    collider.setSensor(false);
    const [dx, dz] = driver.heading;
    const halfWidth = this.settings.barHeight / 2;
    bike.wreck = { x: x + dz * halfWidth, z: z - dx * halfWidth, halfWidth, halfLength: driver.halfLength, heading: driver.heading, v: 0 };
    this.cars.bicycleWrecks.add(bike.wreck);
    if (rider.gone || rider.away) return;
    this.placeDismounted(bike, ground);
    this.people.casualties.dismount(rider, this.settings.damage.onFootTime);
    rider.revision++;
    this.people.batches.redraw(rider);
  }

  private placeDismounted({ rider, body, driver }: Bicycle, ground: number): void {
    const { dismountRoom, dismountSearch, dismountStep } = this.settings.damage;
    const [dx, dz] = driver.heading;
    const cap = personCapsule(rider.look.height);
    const shape = new RAPIER.Capsule(cap.halfHeight, cap.radius);
    const rotation = new THREE.Quaternion();
    const position = new THREE.Vector3(driver.x - dz * dismountRoom, ground, driver.z + dx * dismountRoom);
    const chosen = position.clone();
    const centre = new THREE.Vector3();
    search: for (let distance = 0; distance <= dismountSearch; distance += dismountStep) {
      for (const along of [-distance, distance]) {
        position.set(driver.x - dz * dismountRoom + dx * along, ground, driver.z + dx * dismountRoom + dz * along);
        position.y = this.people.casualties.groundAt(position.x, position.y, position.z);
        centre.copy(position).y += cap.centerY + 0.02;
        if (this.world.physics.intersectionWithShape(centre, rotation, shape, undefined, undefined, undefined, rider.body!,
          c => c.parent()?.handle !== body.handle && !c.isSensor())) continue;
        // A far car has no active body: Rapier does not see it, so test it at its rest pose.
        if (this.cars.idleOverlap(null, centre, rotation, shape, cap.radius + cap.halfHeight)) continue;
        chosen.copy(position);
        break search;
      }
    }
    rider.mesh.position.copy(chosen);
    // Set down a few metres off: not a walk, so the people index sorts them anew.
    this.people.moved();
    centre.copy(chosen).y += cap.centerY;
    rider.body!.setTranslation(centre, false);
    rider.body!.setNextKinematicTranslation(centre);
  }

  private removeFrame(bike: Bicycle): void {
    if (bike.wreck) this.cars.bicycleWrecks.delete(bike.wreck);
    this.byCollider.delete(bike.collider.handle);
    if (bike.idle) {
      bike.idle = false;
      this.idleNow--;
    }
    this.world.physics.removeRigidBody(bike.body);
    bike.model.root.removeFromParent();
    bike.removed = true;
  }

  private moveFrame({ body, model }: Bicycle): void {
    body.setNextKinematicTranslation(model.root.position);
    body.setNextKinematicRotation(model.root.quaternion);
  }

  /** Use the frame and wheel surfaces, leaving the empty spaces open to rays. */
  private frameCollider(root: THREE.Group): RAPIER.ColliderDesc {
    const vertices: number[] = [];
    const indices: number[] = [];
    const point = new THREE.Vector3();
    root.updateMatrixWorld(true);
    root.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      const positions = object.geometry.attributes.position;
      const index = object.geometry.index;
      const base = vertices.length / 3;
      for (let i = 0; i < positions.count; i++) {
        point.fromBufferAttribute(positions, i).applyMatrix4(object.matrixWorld);
        vertices.push(point.x, point.y, point.z);
      }
      for (let i = 0; i < (index?.count ?? positions.count); i++) indices.push(base + (index ? index.getX(i) : i));
    });
    return RAPIER.ColliderDesc.trimesh(Float32Array.from(vertices), Uint32Array.from(indices)).setSensor(true);
  }

  private place(rider: Person, driver: Driver, model: ReturnType<BicyclesModule['model']>): void {
    const s = this.settings;
    const [dx, dz] = driver.heading;
    const yaw = Math.atan2(-dx, -dz);
    model.root.position.set(driver.x, 0, driver.z);
    model.root.rotation.y = yaw;
    const spin = driver.rolled / s.wheelRadius;
    for (const wheel of model.wheels) wheel.rotation.x = spin;
    const phase = driver.rolled / s.pedalTravel * Math.PI * 2;
    model.crank.rotation.x = phase;

    const rig = rigOf(rider.mesh)!;
    rider.mesh.position.set(driver.x - dx * s.saddleBack, s.saddleHeight - rig.thigh - rig.shin, driver.z - dz * s.saddleBack);
    rider.mesh.rotation.y = yaw;
    rig.spine.rotation.x = s.lean;
    const swing = Math.cos(phase) * s.pedalSwing;
    rig.hipL.rotation.x = s.hip + swing;
    rig.hipR.rotation.x = s.hip - swing;
    rig.kneeL.rotation.x = s.knee - swing;
    rig.kneeR.rotation.x = s.knee + swing;
    rig.shoulderL.rotation.x = rig.shoulderR.rotation.x = s.shoulder;
    rig.elbowL.rotation.x = rig.elbowR.rotation.x = s.elbow;
    const { x, y, z } = rider.mesh.position;
    rider.body!.setNextKinematicTranslation({ x, y: y + personCapsule(rider.look.height).centerY, z });
    rider.revision++;
    this.people.batches.redraw(rider);
  }

  private makeShapes() {
    const s = this.settings;
    const frame = new THREE.MeshLambertMaterial({ color: s.colour.frame, flatShading: true });
    const damaged = new THREE.MeshLambertMaterial({ color: s.colour.damaged, flatShading: true });
    const rubber = new THREE.MeshLambertMaterial({ color: s.colour.rubber, flatShading: true });
    const metal = new THREE.MeshLambertMaterial({ color: s.colour.metal, flatShading: true });
    const box = new THREE.BoxGeometry();
    const tyre = new THREE.TorusGeometry(s.wheelRadius - s.tyreWidth / 2, s.tyreWidth / 2, 4, s.wheelSides);
    tyre.rotateY(Math.PI / 2);
    return { box, tyre, frame, damaged, rubber, metal };
  }

  private model() {
    const s = this.settings;
    const { box, tyre, frame, rubber, metal } = this.shapes!;
    const root = new THREE.Group();
    this.group.add(root);
    const bar = (a: THREE.Vector3, b: THREE.Vector3, material = frame) => {
      const mesh = new THREE.Mesh(box, material);
      const axis = b.clone().sub(a);
      mesh.position.copy(a).lerp(b, 0.5);
      mesh.scale.set(s.tube, axis.length(), s.tube);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.normalize());
      root.add(mesh);
      return mesh;
    };
    const front = new THREE.Vector3(0, s.wheelRadius, -s.wheelbase / 2);
    const rear = new THREE.Vector3(0, s.wheelRadius, s.wheelbase / 2);
    const hub = new THREE.Vector3(0, s.crankHeight, 0);
    const seat = new THREE.Vector3(0, s.saddleHeight, s.saddleBack);
    const stem = new THREE.Vector3(0, s.barHeight, -s.barForward);
    bar(front, stem);
    bar(stem, hub).name = 'down-tube';
    bar(stem, seat);
    bar(seat, hub);
    bar(seat, rear);
    bar(hub, rear);
    bar(stem.clone().setX(-s.width / 2), stem.clone().setX(s.width / 2), metal);
    const saddle = new THREE.Mesh(box, rubber);
    saddle.scale.set(s.saddleWidth, s.tube, s.saddleLength);
    saddle.position.copy(seat);
    root.add(saddle);
    const wheels = [front, rear].map(at => {
      const wheel = new THREE.Mesh(tyre, rubber);
      wheel.position.copy(at);
      root.add(wheel);
      for (let i = 0; i < s.wheelSides / 2; i++) {
        const spoke = new THREE.Mesh(box, metal);
        spoke.scale.set(s.tyreWidth / 6, 2 * (s.wheelRadius - s.tyreWidth / 2), s.tyreWidth / 6);
        spoke.rotation.x = i * Math.PI * 2 / s.wheelSides;
        wheel.add(spoke);
      }
      return wheel;
    });
    const crank = new THREE.Group();
    crank.position.copy(hub);
    root.add(crank);
    for (const side of [-1, 1]) {
      const pedal = new THREE.Mesh(box, metal);
      pedal.scale.set(s.saddleWidth, s.tube, s.tyreWidth);
      pedal.position.set(side * s.saddleWidth, side * s.crankRadius, 0);
      crank.add(pedal);
    }
    return { root, wheels, crank };
  }

  snapshot() {
    const segments = this.cars.lanes?.segments;
    return this.bikes.map(({ rider, driver: d, hits, frameHits, health, removed }) => ({
      id: d.id, riderId: rider.id, segment: d.seg, route: [...d.route], x: d.x, z: d.z,
      speed: d.v, state: removed ? 'gone' as const : d.gone ? 'fallen' as const : d.bicycleEscape ? 'flee' as const : d.state, cause: d.cause,
      hits, frameHits, health,
      onTrack: segments?.[d.seg].kind === 'lane' && segments[d.seg].bicycleOnly === true,
      merging: segments?.[d.seg].bicycleMerge === true,
    }));
  }

  dispose(): void {
    for (const bike of this.bikes) {
      if (!bike.removed) this.removeFrame(bike);
      bike.rider.mountedHit = undefined;
    }
    this.group.removeFromParent();
    if (!this.shapes) return;
    for (const resource of Object.values(this.shapes)) resource.dispose();
  }
}
