import type { IncidentRegistry } from '../incidents/registry';
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { World } from '../core/world';
import type { Person, PeopleModule } from '../people/people';
import type { PlayerModule } from '../player/player';
import { castShot } from '../weapon/cast';
import { applyPose } from '../people/personModel';
import { Magazine } from '../weapon/magazine';
import { PALETTE } from '../world/palette';
import type { POLICE_SETTINGS } from './settings';
import type { CarsModule } from '../cars/carsModule';
import type { PedestriansModule } from '../people/pedestrians/pedestriansModule';
import { footRoute, type FootStep } from './footRoute';
import type { Point } from '../core/geometry2d';

interface OfficerState {
  aim: number;
  magazine: Magazine;
  route: FootStep[];
  retry: number;
  goal?: Point;
}

export class Officers {
  private readonly walkers: PedestriansModule | undefined;
  private readonly cars: CarsModule | undefined;
  private readonly controller: RAPIER.KinematicCharacterController;
  private readonly states = new Map<Person, OfficerState>();
  private readonly material = new THREE.MeshBasicMaterial({ color: PALETTE.police.shotLight });
  private readonly geometry = new THREE.BoxGeometry(1, 1, 1);
  private readonly traces: { mesh: THREE.Mesh; left: number }[] = [];
  shots = 0;
  hits = 0;
  seen: Point | null = null;

  constructor(
    private readonly world: World, private readonly people: PeopleModule,
    private readonly player: PlayerModule, private readonly settings: typeof POLICE_SETTINGS, private readonly automatic = false,
  ) {
    this.walkers = world.modules.find((module): module is PedestriansModule => module.id === 'pedestrians');
    this.cars = world.modules.find((module): module is CarsModule => module.id === 'cars');
    this.controller = world.physics.createCharacterController(0.02);
    this.controller.enableAutostep(0.25, 0.16, false);
    this.controller.enableSnapToGround(0.25);
  }

  update(dt: number, crew: Person[], target: Point | null, regroup?: ReadonlyMap<Person, Point>): void {
    this.seen = null;
    for (let i = this.traces.length - 1; i >= 0; i--) {
      const trace = this.traces[i];
      trace.left -= dt;
      if (trace.left > 0) continue;
      trace.mesh.removeFromParent();
      this.traces.splice(i, 1);
    }
    for (const person of crew) {
      if (person.away || person.gone || person.wounded) continue;
      const at = person.body!.translation();
      person.mesh.position.set(at.x, at.y - person.look.height / 2, at.z);
      const state = this.states.get(person) ?? { aim: 0, route: [], retry: 0,
        magazine: new Magazine(this.automatic ? this.settings.rifleMagazine : this.settings.patrolMagazine) };
      this.states.set(person, state);
      state.magazine.update(dt);
      state.retry -= dt;
      const rally = regroup?.get(person);
      const moving = rally ? this.walk(person, rally, dt, this.settings.boardingRoom) :
        target ? this.respond(person, state, target, dt) : false;
      const pose = moving ? 'walking' : 'standing';
      if (person.pose !== pose) {
        person.pose = pose;
        applyPose(person.mesh, pose);
      }
      person.revision++;
    }
  }

  private respond(person: Person, state: OfficerState, target: Point, dt: number): boolean {
    const { world, player, settings } = this;
    if (!player.health.alive) return false;
    const foot = person.mesh.position;
    const from = foot.clone().add(new THREE.Vector3(0, person.look.height * 0.72, 0));
    const box = player.rigidBody.translation();
    const aim = new THREE.Vector3(box.x, box.y, box.z).sub(from);
    const distance = aim.length();
    const visible = distance > 0 && distance <= settings.searchRange &&
      castShot(world, player, this.people, from, aim.normalize(), distance, person)?.collider === player.rigidBody.collider(0).handle;
    if (visible) {
      this.seen = [box.x, box.z];
      person.mesh.rotation.y = Math.atan2(-aim.x, -aim.z);
      state.aim += dt;
      if (state.aim >= settings.aimTime && state.magazine.fire()) {
        this.shots++;
        this.hits++;
        player.health.hit('police', person.id + ':' + this.shots, 1);
        world.sound.emit(this.automatic ? 'rifle' : 'pistol', from.x, from.y, from.z);
        world.reportCombat({ kind: 'shot' }, from, person.id, person.id);
        world.find<IncidentRegistry>('incidents')?.shots(person.id, from.x, from.z);
        world.reportCombat({ kind: 'player-hit' }, box, person.id, person.id);
        this.trace(from, new THREE.Vector3(box.x, box.y, box.z));
      }
      return false;
    }
    state.aim = 0;
    const origin: Point = [foot.x, foot.z];
    const clear = (a: Point, b: Point) => {
      const direction = new THREE.Vector3(b[0] - a[0], 0, b[1] - a[1]);
      const length = direction.length();
      return length === 0 || !world.physics.castRay(new RAPIER.Ray({ x: a[0], y: from.y, z: a[1] }, direction.divideScalar(length)),
        length, true, undefined, undefined, undefined, player.rigidBody,
        (collider) => !this.people.isPersonBody(collider.parent()?.handle ?? -1));
    };
    if (!this.walkers || clear(origin, target)) {
      state.route = [];
      state.retry = 0;
      return this.walk(person, target, dt, settings.standOff);
    }
    const movedGoal = !state.goal || Math.hypot(target[0] - state.goal[0], target[1] - state.goal[1]) > settings.boardingRoom;
    if (state.retry <= 0 && (!state.route.length || movedGoal)) {
      state.goal = target;
      state.route = footRoute(this.walkers.network, origin, target, clear);
      state.retry = settings.routeRetry;
    }
    while (state.route.length && Math.hypot(foot.x - state.route[0].at[0], foot.z - state.route[0].at[1]) <= settings.boardingRoom + 1e-5)
      state.route.shift();
    const step = state.route[0];
    if (!step || (step.way && this.cars && !this.cars.mayCross(step.way, person))) return false;
    return this.walk(person, step.at, dt, settings.boardingRoom);
  }

  private walk(person: Person, target: Point, dt: number, margin: number): boolean {
    const foot = person.mesh.position;
    const dx = target[0] - foot.x;
    const dz = target[1] - foot.z;
    const distance = Math.hypot(dx, dz);
    if (distance <= margin) return false;
    const step = Math.min(distance - margin, this.settings.walkSpeed * dt) / distance;
    person.mesh.rotation.y = Math.atan2(-dx, -dz);
    const collider = person.body!.collider(0);
    this.controller.computeColliderMovement(collider, { x: dx * step, y: -dt, z: dz * step });
    const moved = this.controller.computedMovement();
    const at = person.body!.translation();
    person.body!.setNextKinematicTranslation({ x: at.x + moved.x, y: at.y + moved.y, z: at.z + moved.z });
    return Math.hypot(moved.x, moved.z) > 0.001;
  }

  private trace(from: THREE.Vector3, to: THREE.Vector3): void {
    if (this.traces.length >= this.settings.trace.cap) this.traces.shift()?.mesh.removeFromParent();
    const mesh = new THREE.Mesh(this.geometry, this.material);
    const { width, seconds } = this.settings.trace;
    mesh.position.copy(from).lerp(to, 0.5);
    mesh.scale.set(width, width, from.distanceTo(to));
    mesh.lookAt(to);
    this.world.scene.add(mesh);
    this.traces.push({ mesh, left: seconds });
  }

  dispose(): void {
    this.world.physics.removeCharacterController(this.controller);
    for (const { mesh } of this.traces) mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
