import RAPIER, { type Collider, type KinematicCharacterController, type RigidBody } from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { DEFAULT_STYLE } from '../core/city';
import { DEG, facingToYaw, round, yawToFacing } from '../core/math';
import type { GameModule } from '../core/module';
import { GRAVITY, type World } from '../core/world';
import { personCapsule } from '../people/people';
import { applyWalk, buildPerson, personDims, randomLook, type PersonLook } from '../people/personModel';
import { PlayerHealth } from './health';
import { SOUND_SETTINGS } from '../audio/settings';

export const WALK_SPEED = 5;
export const RUN_SPEED = 12;
export const JUMP_SPEED = 5;

/** What the player wants to do this step: from the keyboard, or set by a test (`mc.setInput`). */
export interface PlayerIntent {
  /** -1 back … 1 forward. */
  forward: number;
  /** -1 left … 1 right. */
  right: number;
  run: boolean;
  jump: boolean;
}

export const idleIntent = (): PlayerIntent => ({ forward: 0, right: 0, run: false, jump: false });

/** You: a person moved by Rapier's character controller (walks, collides, steps up, jumps). */
export class PlayerModule implements GameModule {
  readonly id = 'player';
  readonly health = new PlayerHealth();
  readonly stepStart = new THREE.Vector3();
  intent: PlayerIntent = idleIntent();
  /** Heading, three.js rotation.y in radians (0 = facing north). Set directly by mouse look. */
  yaw = 0;
  grounded = false;
  look!: PersonLook;
  mesh!: THREE.Group;
  private body!: RigidBody;
  private collider!: Collider;
  private controller!: KinematicCharacterController;
  private vy = 0;
  private centerY = 0;
  private eyeY = 0;
  /** Walk animation: where in the stride, and how much of it (0 standing). */
  private stride = 0;
  private swing = 0;
  private lastX = 0;
  private lastZ = 0;
  private world!: World;

  init(world: World): void {
    this.world = world;
    this.health.init(world);
    const spawn = world.city.player;
    this.look = randomLook(world.rng.fork('player'), 'male', DEFAULT_STYLE.male);
    this.mesh = buildPerson(this.look);
    this.mesh.name = 'player';
    world.scene.add(this.mesh);

    const cap = personCapsule(this.look.height);
    this.centerY = cap.centerY;
    this.eyeY = personDims(this.look).eyeY;
    this.body = world.physics.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, cap.centerY + 0.02, spawn.z),
    );
    this.collider = world.physics.createCollider(RAPIER.ColliderDesc.capsule(cap.halfHeight, cap.radius), this.body);
    this.controller = world.physics.createCharacterController(0.02);
    this.controller.enableAutostep(0.35, 0.2, true);
    this.controller.enableSnapToGround(0.4);
    this.controller.setMaxSlopeClimbAngle(50 * DEG);
    this.controller.setApplyImpulsesToDynamicBodies(true);
    this.yaw = facingToYaw(spawn.facing);
    this.syncMesh();
    this.rememberPosition();
  }

  update(dt: number): void {
    this.stepStart.copy(this.position);
    if (this.health.phase === 'dead' || (this.health.phase === 'dying' && this.grounded)) {
      this.body.setNextKinematicTranslation(this.body.translation());
      return;
    }
    const { forward, right, run, jump } = this.health.alive ? this.intent : idleIntent();
    let mx = 0;
    let mz = 0;
    const len = Math.hypot(forward, right);
    if (len > 0) {
      const speed = (run ? RUN_SPEED : WALK_SPEED) / Math.max(1, len);
      const s = Math.sin(this.yaw);
      const c = Math.cos(this.yaw);
      // forward = (-sin, -cos), right = (cos, -sin) for a model that faces -z
      mx = (-s * forward + c * right) * speed;
      mz = (-c * forward - s * right) * speed;
    }
    // On the ground: no downward push (snap-to-ground keeps us there). Rapier lets a purely
    // vertical move sink through the ground when standing still, so never ask for one there.
    if (this.grounded && this.vy <= 0) this.vy = 0;
    if (jump && this.grounded) this.vy = JUMP_SPEED;
    if (!this.grounded || this.vy > 0) this.vy += GRAVITY * dt;

    this.controller.computeColliderMovement(this.collider, { x: mx * dt, y: this.vy * dt, z: mz * dt });
    const m = this.controller.computedMovement();
    const wasGrounded = this.grounded;
    this.grounded = this.controller.computedGrounded();
    // Coming down hard enough to hear.
    if (this.grounded && !wasGrounded && this.vy < -SOUND_SETTINGS.cues.landSpeed) {
      const t = this.body.translation();
      this.world.sound.emit('land', t.x, t.y - this.centerY, t.z, Math.min(2, -this.vy / JUMP_SPEED));
    }
    const t = this.body.translation();
    this.body.setNextKinematicTranslation({ x: t.x + m.x, y: t.y + m.y, z: t.z + m.z });
  }

  afterPhysics(dt: number): void {
    this.syncMesh();
    this.animate(dt);
  }

  /** Walk the legs from how far you really moved, so they stop when something blocks you. */
  private animate(dt: number): void {
    if (dt <= 0) return;
    const speed = Math.hypot(this.mesh.position.x - this.lastX, this.mesh.position.z - this.lastZ) / dt;
    this.rememberPosition();
    const target = this.grounded ? Math.min(1.25, speed / 1.4) : 0;
    this.swing += (target - this.swing) * Math.min(1, dt * 10);
    const before = this.stride;
    this.stride = (this.stride + dt * Math.min(2.2, speed * 0.45) * Math.PI * 2) % (Math.PI * 2);
    // A foot comes down twice a stride: at 0 and at half way round.
    const half = (x: number) => Math.floor(x / Math.PI);
    if (this.grounded && this.swing > 0.3 && half(this.stride) !== half(before)) {
      const p = this.mesh.position;
      this.world.sound.emit('step', p.x, p.y, p.z, Math.min(1.5, speed / WALK_SPEED));
    }
    applyWalk(this.mesh, this.stride, this.swing < 0.01 ? 0 : this.swing);
  }

  private rememberPosition(): void {
    this.lastX = this.mesh.position.x;
    this.lastZ = this.mesh.position.z;
  }

  /** Put the player somewhere at once (double-click in the top view, tests). */
  teleport(x: number, z: number, facing?: number): void {
    if (!this.health.alive) return;
    const p = { x, y: this.groundHeight(x, z) + this.centerY + 0.02, z };
    this.body.setTranslation(p, true);
    this.body.setNextKinematicTranslation(p);
    this.vy = 0;
    if (facing !== undefined) this.yaw = facingToYaw(facing);
    this.syncMesh();
    this.rememberPosition();
  }

  /**
   * The spot itself, or the nearest one around it where you do not stand inside someone or
   * something. Falls back to the spot when everything within 3 m is taken.
   */
  freeSpot(x: number, z: number): { x: number; z: number } {
    const cap = personCapsule(this.look.height);
    const shape = new RAPIER.Capsule(cap.halfHeight, cap.radius);
    const upright = { x: 0, y: 0, z: 0, w: 1 };
    for (let r = 0; r <= 3; r += 0.5) {
      for (let i = 0; i < (r === 0 ? 1 : 12); i++) {
        const a = (i / 12) * Math.PI * 2;
        const at = { x: x + Math.cos(a) * r, z: z + Math.sin(a) * r };
        // A little above the ground, so the ground itself does not count.
        const centre = { x: at.x, y: this.groundHeight(at.x, at.z) + cap.centerY + 0.1, z: at.z };
        if (!this.world.physics.intersectionWithShape(centre, upright, shape, undefined, undefined, this.collider)) return at;
      }
    }
    return { x, z };
  }

  /**
   * How high the ground is there (sidewalks and lots lie above the road). People are capsules and
   * are looked through. Rays only see bodies after the first step; until then this is 0.
   */
  private groundHeight(x: number, z: number): number {
    const from = 1;
    const ray = new RAPIER.Ray({ x, y: from, z }, { x: 0, y: -1, z: 0 });
    const hit = this.world.physics.castRay(ray, from + 1, true, undefined, undefined, undefined, this.body, (c) => c.shapeType() !== RAPIER.ShapeType.Capsule);
    return hit ? from - hit.timeOfImpact : 0;
  }

  /** Sweep the player capsule and a moving box in the same step. */
  sweptBy(box: THREE.Box3, delta: THREE.Vector3, rotation = new THREE.Quaternion(), movingPlayer = true): boolean {
    const cap = personCapsule(this.look.height);
    const end = this.body.translation();
    const foot = new THREE.Vector3(end.x, end.y - cap.centerY, end.z);
    const start = movingPlayer ? this.stepStart : foot;
    const playerDelta = foot.clone().sub(start);
    const centre = box.getCenter(new THREE.Vector3());
    const half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    const body = start.clone().add(new THREE.Vector3(0, cap.centerY, 0));
    if (centre.distanceToSquared(body) > (half.length() + cap.centerY + delta.length() + playerDelta.length()) ** 2) return false;
    return new RAPIER.Capsule(cap.halfHeight, cap.radius).castShape(
      body, new THREE.Quaternion(), playerDelta, new RAPIER.Cuboid(half.x, half.y, half.z),
      centre, rotation, delta, 0, 1, true,
    ) !== null;
  }

  /** Your physics body, so your own bullets can leave it out. */
  get rigidBody(): RigidBody {
    return this.body;
  }

  /** World position of the eyes, for the first-person camera. */
  eyePosition(out: THREE.Vector3): THREE.Vector3 {
    const t = this.body.translation();
    return out.set(t.x, t.y - this.centerY + this.eyeY, t.z);
  }

  get position(): THREE.Vector3 {
    return this.mesh.position;
  }

  private syncMesh(): void {
    const t = this.body.translation();
    this.mesh.position.set(t.x, t.y - this.centerY, t.z);
    this.mesh.rotation.y = this.yaw;
  }

  snapshot() {
    const p = this.mesh.position;
    return {
      x: round(p.x),
      y: round(p.y),
      z: round(p.z),
      facing: round(yawToFacing(this.yaw), 2),
      grounded: this.grounded,
      height: round(this.look.height, 3),
      ...this.health.snapshot(),
    };
  }

  dispose(world: World): void {
    world.scene.remove(this.mesh);
    world.physics.removeCharacterController(this.controller);
  }
}
