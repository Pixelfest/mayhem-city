import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { BUILDING_TYPES } from '../core/city';
import type { DetailSettings } from '../core/detail';
import { TOWN_SHADOW_LAYER } from '../core/layers';
import { round } from '../core/math';
import type { GameModule } from '../core/module';
import type { Rng } from '../core/rng';
import { mergeSettings } from '../core/settings';
import type { World } from '../core/world';
import { chunkOf, Debris, pieceFromTriangles, pieceOf, type Block, type Floor } from './debris';
import { near } from './fracture';
import { Fracturer } from './fracturer';
import { GlassDebris } from './glass';
import { Wreck } from './wreck';
import type { Clearance, PlantSpot } from '../foliage/placement';
import type { RoadsModule } from '../world/roads/roadsModule';
import { ROAD_SETTINGS } from '../world/roads/settings';
import { zoneSettings } from '../world/zones';
import { buildBuilding, Mesher, paneMatrix, topOf, type Pane } from './model';
import { planTown, type BuildingPlan, type LotPlan } from './plan';
import { BUILDING_SETTINGS, type BuildingSettings } from './settings';

/** What a bullet that hits a building did: which building, glass or wall, and whether it left a mark. */
export interface BuildingHit {
  /** The building's id. */
  target: string;
  /** `part`: a part of a building that was hit before (it has been broken up). */
  part: 'glass' | 'wall' | 'part';
  /** Index of the pane on its building. */
  pane?: number;
}

interface PaneRef extends Pane {
  chunk: Chunk;
  /** Instance index in the chunk's glass mesh. */
  slot: number;
  broken: boolean;
  /** Blown out with the wall around it: not even a dark pane is left. */
  gone: boolean;
}

/**
 * Whole buildings around you broken up ahead of time while you hold the launcher (parts of a big
 * one take a few megabytes; this bounds what is kept).
 */
const PREFETCH_MOST = 6;

interface Built {
  plan: BuildingPlan;
  panes: PaneRef[];
  /** Its colliders while whole. */
  colliders: number[];
  /** Around it, up to its top. */
  box: THREE.Box3;
  /** Its triangles in its chunk's `base` and `detail` (start, end), while whole. */
  chunk: Chunk | null;
  ranges: [[number, number], [number, number]];
  /** Once hit: its parts. */
  wreck: Wreck | null;
}

/** Something that damages buildings: an explosion of some size, at a point. */
export interface Damage {
  point: THREE.Vector3;
  /** Out of the surface that was hit (up for the air or the ground). */
  normal: THREE.Vector3;
  /** Parts within this far (m) go, give or take a quarter; further out, to `crack` × it, they crack. */
  radius: number;
  /** How fast (m/s) what goes is thrown, close by. */
  power: number;
}

/** What came off buildings in one hit: where and what colour, for dust and rubble. */
export interface Blown {
  centre: THREE.Vector3;
  normal: THREE.Vector3;
  radius: number;
  removed: { point: THREE.Vector3; color: THREE.Color; area: number }[];
}

interface Chunk {
  key: string;
  /** The triangles of `base` and `detail`, kept so a building can be taken out of them when it is hit. */
  shells: [Mesher, Mesher];
  base: THREE.Mesh;
  detail: THREE.Mesh;
  glass: THREE.InstancedMesh;
  centre: THREE.Vector3;
  radius: number;
}

/** Room for the most glass shards any detail level allows. */
const MAX_SHARD_SLOTS = 10000;

/**
 * Buildings and what else stands on the lots (gardens, parks, car parks), from `plan.ts`. Shells
 * are merged per square chunk (`settings.chunk` m) into a `base` mesh (always drawn) and a `detail`
 * mesh (frames and sills, near only), with the chunk's glass panes as instances so one pane can
 * break. Each building's footprint parts are fixed colliders. Plants are asked of the foliage
 * module (`plantsWanted`), so add this module before it.
 */
export class BuildingsModule implements GameModule {
  readonly id = 'buildings';
  readonly group = new THREE.Group();
  /** Goes up whenever the shells change (a building is hit): the town shadow is drawn again. */
  shadowVersion = 0;
  settings!: BuildingSettings;
  lots: LotPlan[] = [];
  readonly buildings: Built[] = [];
  private readonly chunks: Chunk[] = [];
  private readonly byCollider = new Map<number, Built>();
  private readonly material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.92 });
  private readonly glassMaterial = new THREE.MeshStandardMaterial({ roughness: 0.25, metalness: 0.2 });
  private glass: GlassDebris | null = null;
  private maxShards = 0;
  private broken = 0;
  /** Hits that broke parts off a building. */
  private hits = 0;
  private rng!: Rng;
  private ground = 0;
  private world!: World;
  private body!: RAPIER.RigidBody;
  private fracturer: Fracturer | null = null;
  private debris: Debris | null = null;
  private readonly wrecks: Wreck[] = [];
  /** Which building part a collider is. */
  private readonly partOf = new Map<number, { built: Built; i: number }>();
  private readonly groundCache = new Map<string, number>();
  /** Panes of broken-up buildings, by the part they sit on. */
  private readonly panesOn = new Map<object, PaneRef[]>();
  /** A part of a building went: what was on it (bullet marks) has to go too. Where, and how far around. */
  onPartGone: ((at: THREE.Vector3, radius: number) => void) | null = null;
  /** Panes shattered into shards this step (they are costly: a few per step). */
  private shatteredNow = 0;
  /** Something landed (a part, a falling section): where, how big (m) and how fast (m/s). */
  onImpact: ((at: THREE.Vector3, size: number, speed: number) => void) | null = null;

  init(world: World): void {
    this.settings = mergeSettings(BUILDING_SETTINGS, world.city.settings?.buildings, 'settings.buildings');
    this.rng = world.rng.fork('buildings');
    const town = world.modules.find((m): m is RoadsModule => m.id === 'roads')?.town ?? null;
    if (!town || world.city.town?.buildings === false) {
      if (world.city.buildings?.length) throw new Error('Invalid city file:\n- buildings: there are no lots (no streets, or town.buildings is false)');
      return;
    }
    this.ground = ROAD_SETTINGS.kerbHeight;
    this.world = world;
    this.lots = planTown(town, this.settings, zoneSettings(world.city), world.seed, world.city.buildings);
    this.group.name = 'buildings';
    this.build(world);
    world.scene.add(this.group);
    this.fracturer = new Fracturer(this.settings, this.ground);
    this.debris = new Debris(
      this.group,
      this.material,
      this.settings.damage,
      (x, y, z) => this.floorAt(x, y, z),
      (at, size, speed) => this.onImpact?.(at, size, speed),
      (block, floor) => this.landed(block, floor),
      (from, to) => this.solidBetween(from, to),
      (at) => this.outOf(at),
    );
    this.debris.setLimit(this.maxWreck);
  }

  private build(world: World): void {
    const s = this.settings;
    // Lot grounds, paths and car park lines: one mesh for the whole town.
    const lots = new Mesher();
    const up = new THREE.Vector3(0, 1, 0);
    for (const lot of this.lots) {
      for (const a of lot.areas) flatPolygon(lots, a.points, this.ground + a.lift, a.color, up);
      for (const m of lot.marks) flatPolygon(lots, m, this.ground + 0.03, s.colors.mark, up);
    }
    if (lots.triangles) {
      const mesh = new THREE.Mesh(lots.geometry(), this.material);
      mesh.name = 'lot-grounds';
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }

    // Shells per chunk.
    const groups = new Map<string, { base: Mesher; detail: Mesher; panes: PaneRef[]; built: Built[] }>();
    const body = (this.body = world.physics.createRigidBody(RAPIER.RigidBodyDesc.fixed()));
    for (const lot of this.lots) {
      const plan = lot.building;
      if (!plan) continue;
      const parts = buildBuilding(plan, s, this.ground);
      const [cx, cz] = plan.footprint.outline.reduce((a, q) => [a[0] + q[0] / plan.footprint.outline.length, a[1] + q[1] / plan.footprint.outline.length], [0, 0]);
      const key = `${Math.floor(cx / s.chunk)},${Math.floor(cz / s.chunk)}`;
      const g = groups.get(key) ?? groups.set(key, { base: new Mesher(), detail: new Mesher(), panes: [], built: [] }).get(key)!;
      const ranges: Built['ranges'] = [
        [g.base.position.length, g.base.position.length + parts.base.position.length],
        [g.detail.position.length, g.detail.position.length + parts.detail.position.length],
      ];
      append(g.base, parts.base);
      append(g.detail, parts.detail);
      const top = this.ground + topOf(plan, s);
      const box = new THREE.Box3().setFromPoints(plan.footprint.outline.flatMap(([x, z]) => [new THREE.Vector3(x, this.ground, z), new THREE.Vector3(x, top + (parts.roof ? s.damage.ridge : 0), z)]));
      const built: Built = { plan, panes: [], colliders: [], box, chunk: null, ranges, wreck: null };
      for (const p of parts.panes) {
        const ref = { ...p, chunk: null as unknown as Chunk, slot: g.panes.length, broken: false, gone: false };
        g.panes.push(ref);
        built.panes.push(ref);
      }
      g.built.push(built);
      this.buildings.push(built);
      // Colliders: each convex part from the ground to the top of the walls (and parapet).
      const solid = (desc: RAPIER.ColliderDesc | null) => {
        if (!desc) return;
        const handle = world.physics.createCollider(desc, body).handle;
        this.byCollider.set(handle, built);
        built.colliders.push(handle);
      };
      for (const part of plan.footprint.parts) solid(RAPIER.ColliderDesc.convexHull(new Float32Array(part.flatMap(([x, z]) => [x, this.ground, z, x, top, z]))));
      // A pitched roof is solid too, up to its ridge.
      if (parts.roof) solid(RAPIER.ColliderDesc.convexHull(new Float32Array(parts.roof.flatMap((v) => [v.x, v.y, v.z]))));
    }
    const unit = new THREE.PlaneGeometry(1, 1);
    const m = new THREE.Matrix4();
    for (const [key, g] of groups) {
      const base = new THREE.Mesh(g.base.geometry(), this.material);
      base.name = `buildings-${key}`;
      base.castShadow = base.receiveShadow = true;
      base.layers.enable(TOWN_SHADOW_LAYER);
      const detail = new THREE.Mesh(g.detail.geometry(), this.material);
      detail.name = `building-details-${key}`;
      detail.receiveShadow = true;
      const glass = new THREE.InstancedMesh(unit, this.glassMaterial, Math.max(1, g.panes.length));
      glass.name = `glass-${key}`;
      glass.count = g.panes.length;
      glass.receiveShadow = true;
      const color = new THREE.Color(s.glass);
      g.panes.forEach((p, i) => {
        glass.setMatrixAt(i, paneMatrix(p, m));
        glass.setColorAt(i, color);
      });
      glass.computeBoundingSphere();
      const sphere = base.geometry.boundingSphere!;
      const chunk: Chunk = { key, shells: [g.base, g.detail], base, detail, glass, centre: sphere.center.clone(), radius: sphere.radius };
      for (const p of g.panes) p.chunk = chunk;
      for (const b of g.built) b.chunk = chunk;
      this.chunks.push(chunk);
      this.group.add(base, detail, glass);
    }

    // Breaking glass. Shards land on what is below them, never on a building.
    const down = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
    this.glass = new GlassDebris(this.group, s.breaking, this.rng.fork('glass'), (x, y, z) => {
      down.origin = { x, y: Math.max(y, this.ground + 0.5), z };
      const hit = world.physics.castRay(down, 200, true, undefined, undefined, undefined, undefined, (c) => !this.byCollider.has(c.handle) && c.parent()?.isFixed() === true);
      return hit ? down.origin.y - hit.timeOfImpact : 0;
    }, MAX_SHARD_SLOTS);
    this.glass.setBudget(this.maxShards);
  }

  /** Lot plants for the foliage module (PlantSource). */
  plantsWanted(): PlantSpot[] {
    return this.lots.flatMap((l) => l.plants);
  }

  /** Driveways keep street trees away (PlantSource). */
  keepClear(): Clearance[] {
    return this.lots.flatMap((l) => l.clear);
  }

  applyDetail(detail: DetailSettings): void {
    this.maxShards = Math.min(MAX_SHARD_SLOTS, detail.maxShards);
    this.glass?.setBudget(this.maxShards);
    this.maxWreck = detail.maxWreckParts;
    this.debris?.setLimit(this.maxWreck);
  }

  private maxWreck = 4000;

  /** Near chunks show their frames and sills; flying rubble is drawn where it is. Once per drawn frame. */
  sync(eye: THREE.Vector3, distance: number): void {
    this.debris?.sync();
    for (const c of this.chunks) c.detail.visible = c.centre.distanceTo(eye) - c.radius < distance;
  }

  /** The first building along a ray (its walls or roof), and where the ray meets it. */
  along(world: World, ray: THREE.Ray, length = 3000): { plan: BuildingPlan; point: THREE.Vector3 } | null {
    const hit = world.physics.castRay(new RAPIER.Ray(ray.origin, ray.direction), length, true, undefined, undefined, undefined, undefined, (c) => this.byCollider.has(c.handle));
    if (!hit) return null;
    return { plan: this.byCollider.get(hit.collider.handle)!.plan, point: ray.at(hit.timeOfImpact, new THREE.Vector3()) };
  }

  /** What a bullet hit, when the collider is a building's; breaks the pane it went through. */
  resolve(collider: number, point: THREE.Vector3, direction: THREE.Vector3): BuildingHit | null {
    const built = this.byCollider.get(collider);
    if (!built) return null;
    const d = new THREE.Vector3();
    for (let i = 0; i < built.panes.length; i++) {
      const p = built.panes[i];
      d.subVectors(point, p.centre);
      if (Math.abs(d.dot(p.normal)) > 0.3) continue;
      if (Math.abs(d.dot(p.along)) > p.width / 2 + 0.03 || Math.abs(d.y) > p.height / 2 + 0.03) continue;
      if (p.gone) break;
      if (!p.broken) this.breakPane(p, point, direction);
      return { target: built.plan.id, part: 'glass', pane: i };
    }
    return { target: built.plan.id, part: this.partOf.has(collider) ? 'part' : 'wall' };
  }

  /** Breaks one pane: it goes dark (the room behind) and its glass comes down (glass.ts). */
  breakPane(p: PaneRef, hit?: THREE.Vector3, direction?: THREE.Vector3, options?: { density?: number; remnants?: boolean }): void {
    p.broken = true;
    this.broken++;
    p.chunk.glass.setColorAt(p.slot, new THREE.Color(this.settings.brokenGlass));
    p.chunk.glass.instanceColor!.needsUpdate = true;
    this.glass?.shatter(p, hit, direction, options);
  }

  /** The whole panes within `radius` of a point, with how far each is. */
  panesWithin(at: THREE.Vector3, radius: number): { pane: PaneRef; distance: number }[] {
    const found: { pane: PaneRef; distance: number }[] = [];
    const d = new THREE.Vector3();
    for (const { panes } of this.buildings)
      for (const pane of panes) {
        if (pane.broken || pane.chunk.centre.distanceTo(at) > pane.chunk.radius + radius) continue;
        d.subVectors(at, pane.centre);
        const side = Math.max(0, Math.abs(d.dot(pane.along)) - pane.width / 2);
        const distance = Math.hypot(side, Math.max(0, Math.abs(d.y) - pane.height / 2), d.dot(pane.normal));
        if (distance <= radius) found.push({ pane, distance });
      }
    return found;
  }

  /** Whether this collider is a building's. */
  owns(collider: number): boolean {
    return this.byCollider.has(collider);
  }

  /** Is a building between these two points? */
  blocks(world: World, from: THREE.Vector3, to: THREE.Vector3): boolean {
    const way = to.clone().sub(from);
    const length = way.length();
    if (length < 1e-3) return false;
    return world.physics.castRay(new RAPIER.Ray(from, way.divideScalar(length)), length, false, undefined, undefined, undefined, undefined, (c) => this.byCollider.has(c.handle)) !== null;
  }

  /** How far along the way from `from` to `to` a building is, or null when none is in it. */
  wallAlong(world: World, from: THREE.Vector3, to: THREE.Vector3): number | null {
    const way = to.clone().sub(from);
    const length = way.length();
    if (length < 1e-3) return null;
    const hit = world.physics.castRay(new RAPIER.Ray(from, way.divideScalar(length)), length, false, undefined, undefined, undefined, undefined, (c) => this.byCollider.has(c.handle));
    return hit ? hit.timeOfImpact : null;
  }

  /** A rocket is on its way to this collider (or you aim at it): break its building up ahead, off the page's thread. */
  expect(collider: number): void {
    const built = this.byCollider.get(collider);
    if (built && !built.wreck) this.fracturer?.expect(built.plan);
  }

  /**
   * You hold the launcher at (x, z): the nearest whole buildings are broken up in the background,
   * nearest first, so the one a rocket hits is usually ready. Changes nothing here.
   */
  prefetchNear(x: number, z: number): void {
    if (!this.fracturer) return;
    const at = new THREE.Vector3(x, 0, z);
    const near = this.buildings
      .filter((b) => !b.wreck)
      .map((b) => ({ b, d: b.box.distanceToPoint(at.setY(b.box.min.y)) }))
      .sort((p, q) => p.d - q.d)
      .slice(0, PREFETCH_MOST);
    this.fracturer.prefetch(near.map(({ b }) => b.plan));
  }

  /**
   * Damage buildings: every building within reach is broken up into its parts (once), the parts
   * within `radius` of the point go flying, those a little further crack, and what is left is
   * checked for what still holds (wreck.ts). Null when no building was in reach.
   */
  damage(d: Damage): Blown | null {
    const s = this.settings.damage;
    const reach = d.radius * s.crack;
    const removed: Blown['removed'] = [];
    for (const built of this.buildings) {
      const off = built.box.distanceToPoint(d.point);
      if (off > reach) continue;
      // A building only cracking stays whole until something actually breaks off it.
      if (!built.wreck && off > d.radius * 1.25) continue;
      const wreck = built.wreck ?? this.convert(built);
      const box = new THREE.Box3();
      const centre = new THREE.Vector3();
      wreck.f.parts.forEach((part, i) => {
        if (!wreck.standing[i]) return;
        const b = part.box;
        box.min.set(b[0], b[1], b[2]);
        box.max.set(b[3], b[4], b[5]);
        const distance = box.distanceToPoint(d.point);
        if (distance > reach) return;
        if (distance > d.radius * this.rng.range(0.75, 1.25)) {
          wreck.crack(i);
          return;
        }
        centre.set(...part.centre);
        const away = centre.clone().sub(d.point);
        const out = away.lengthSq() > 1e-6 ? away.normalize() : d.normal.clone();
        out.addScaledVector(d.normal, 0.6).normalize();
        const speed = d.power * this.rng.range(0.5, 1) * (1 - (0.5 * distance) / d.radius);
        const piece = this.takePart(built, i, out.multiplyScalar(speed));
        piece.spin.set(this.rng.range(-6, 6), this.rng.range(-6, 6), this.rng.range(-6, 6));
        // Its colour, from one of its triangles.
        const t = 9 * this.rng.int(0, Math.max(0, part.color.length / 9 - 1));
        removed.push({ point: centre.clone(), color: new THREE.Color(part.color[t] ?? 0.6, part.color[t + 1] ?? 0.6, part.color[t + 2] ?? 0.6), area: part.area });
      });
      wreck.last = d.point.clone();
    }
    if (!removed.length) return null;
    this.hits++;
    return { centre: d.point.clone(), normal: d.normal.clone(), radius: d.radius, removed };
  }

  /**
   * Something that is not a building comes apart and falls like its parts: triangles in the world
   * (a piece of a tree). `long`: it lies down along its length (a trunk), else as it is.
   */
  throwPiece(position: Float32Array, color: Float32Array, long: boolean, velocity: THREE.Vector3, spin: THREE.Vector3): void {
    const piece = pieceFromTriangles(position, color, long);
    piece.velocity.copy(velocity);
    piece.spin.copy(spin);
    this.debris?.throw(piece);
  }

  /** A building is hit for the first time: from now on it is its parts. */
  private convert(built: Built): Wreck {
    const world = this.world;
    const f = this.fracturer!.take(built.plan);
    // Out of its chunk's meshes, and the ranges of the buildings after it move up.
    const chunk = built.chunk;
    if (chunk) {
      chunk.shells.forEach((shell, k) => {
        const [a, b] = built.ranges[k];
        const n = b - a;
        if (!n) return;
        shell.position.splice(a, n);
        shell.color.splice(a, n);
        for (const other of this.buildings)
          if (other.chunk === chunk && other.ranges[k][0] >= b) {
            other.ranges[k][0] -= n;
            other.ranges[k][1] -= n;
          }
        const mesh = k ? chunk.detail : chunk.base;
        mesh.geometry.dispose();
        mesh.geometry = shell.geometry();
      });
      this.shadowVersion++;
      built.chunk = null;
    }
    // Each pane stays glass, on the wall parts it sits on (its middle, corners and the halfway
    // points between), and goes as soon as any of them goes: none is left hanging over a hole.
    for (const p of built.panes) {
      const side = p.along.clone().multiplyScalar(p.width / 2 - 0.05);
      const up = new THREE.Vector3(0, p.height / 2 - 0.05, 0);
      const on = new Set<number>();
      for (const a of [-1, -0.5, 0, 0.5, 1])
        for (const b of [-1, -0.5, 0, 0.5, 1]) {
          const at = p.centre.clone().addScaledVector(side, a).addScaledVector(up, b).addScaledVector(p.normal, -0.1);
          const i = f.parts.findIndex((part) => part.side >= 0 && near(part, at.x, at.y, at.z, 0.05));
          if (i >= 0) on.add(i);
        }
      for (const i of on) (this.panesOn.get(f.parts[i]) ?? this.panesOn.set(f.parts[i], []).get(f.parts[i])!).push(p);
    }
    for (const handle of built.colliders) {
      world.physics.removeCollider(world.physics.getCollider(handle), false);
      this.byCollider.delete(handle);
    }
    built.colliders = [];
    const wreck = new Wreck(built.plan, f, this.group, this.material, this.settings.damage);
    f.parts.forEach((part, i) => {
      const desc = RAPIER.ColliderDesc.convexMesh(part.hull, prismFaces(part.hull)) ?? RAPIER.ColliderDesc.convexHull(part.hull);
      if (!desc) return;
      const handle = world.physics.createCollider(desc, this.body).handle;
      wreck.colliders[i] = handle;
      this.byCollider.set(handle, built);
      this.partOf.set(handle, { built, i });
    });
    built.wreck = wreck;
    this.wrecks.push(wreck);
    return wreck;
  }

  /** A part no longer stands: its collider goes, what lay on it moves, and it becomes a piece. */
  private takePart(built: Built, i: number, velocity = new THREE.Vector3()): ReturnType<typeof pieceOf> {
    const wreck = built.wreck!;
    wreck.take(i);
    const handle = wreck.colliders[i];
    if (handle >= 0) {
      this.world.physics.removeCollider(this.world.physics.getCollider(handle), false);
      this.byCollider.delete(handle);
      this.partOf.delete(handle);
      wreck.colliders[i] = -1;
    }
    this.debris!.wake(wreck, i, wreck.f.parts[i].box);
    this.clearPart(wreck, i, velocity);
    const piece = pieceOf(wreck.f.parts[i]);
    piece.velocity.copy(velocity);
    this.debris!.throw(piece);
    return piece;
  }

  /** Parts of a building that give way all at once, without a throw of their own (a section). */
  private takeQuietly(built: Built, i: number): ReturnType<typeof pieceOf> {
    const wreck = built.wreck!;
    wreck.take(i);
    const handle = wreck.colliders[i];
    if (handle >= 0) {
      this.world.physics.removeCollider(this.world.physics.getCollider(handle), false);
      this.byCollider.delete(handle);
      this.partOf.delete(handle);
      wreck.colliders[i] = -1;
    }
    this.debris!.wake(wreck, i, wreck.f.parts[i].box);
    this.clearPart(wreck, i, null);
    return pieceOf(wreck.f.parts[i]);
  }

  /**
   * What sat on a part that goes: its panes shatter (blown out with it: fewer shards, as many go at
   * once) and are gone, and glass remnants and bullet marks on it go.
   */
  private clearPart(wreck: Wreck, i: number, velocity: THREE.Vector3 | null): void {
    const part = wreck.f.parts[i];
    const nothing = new THREE.Matrix4().makeScale(0, 0, 0);
    for (const p of this.panesOn.get(part) ?? []) {
      if (p.gone) continue;
      // A few shatter each step; with a whole storey going, the rest just go with their parts.
      if (!p.broken && this.shatteredNow < this.settings.damage.panesPerStep) {
        this.shatteredNow++;
        this.breakPane(p, undefined, velocity && velocity.lengthSq() > 0 ? velocity.clone().normalize() : p.normal.clone().negate(), { density: this.settings.damage.paneShards, remnants: false });
      } else if (!p.broken) {
        p.broken = true;
        this.broken++;
      }
      p.gone = true;
      p.chunk.glass.setMatrixAt(p.slot, nothing);
      p.chunk.glass.instanceMatrix.needsUpdate = true;
    }
    const b = part.box;
    const centre = new THREE.Vector3((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2);
    const radius = Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) / 2;
    this.glass?.clearRemnants(centre, radius);
    this.onPartGone?.(centre, radius);
  }

  /**
   * Parts that come off together, grouped into chunks of about `chunkParts` that touch and lie in
   * the same wall or floor (so a chunk is a flat plate that lies down flat), at most `chunkSize` m
   * across: each chunk goes on as one piece (far fewer pieces to fly and lie than parts).
   */
  private chunksOf(wreck: Wreck, parts: number[]): number[][] {
    const s = this.settings.damage;
    const all = wreck.f.parts;
    const left = new Set(parts);
    const out: number[][] = [];
    const flat = (a: number, b: number) => {
      const [p, q] = [all[a], all[b]];
      return p.side === q.side && p.kind === q.kind && p.cover === q.cover && p.normal[0] * q.normal[0] + p.normal[1] * q.normal[1] + p.normal[2] * q.normal[2] > 0.99 && Math.abs(p.centre[1] - q.centre[1]) < s.chunkSize && Math.hypot(p.centre[0] - q.centre[0], p.centre[2] - q.centre[2]) < s.chunkSize;
    };
    for (const start of parts) {
      if (!left.has(start)) continue;
      left.delete(start);
      const chunk = [start];
      for (let k = 0; k < chunk.length && chunk.length < s.chunkParts; k++)
        for (const j of wreck.f.touching[chunk[k]])
          if (left.has(j) && chunk.length < s.chunkParts && flat(start, j)) {
            left.delete(j);
            chunk.push(j);
          }
      out.push(chunk);
    }
    return out;
  }

  /** These parts no longer stand, and go on as one piece (not thrown yet). */
  private takeChunk(built: Built, chunk: number[]): ReturnType<typeof pieceOf> {
    for (const i of chunk) this.takeQuietly(built, i);
    return chunkOf(chunk.map((i) => built.wreck!.f.parts[i]));
  }

  /** A storey (or one side of it) gives way: its parts crumble outwards from the building's middle. */
  private crumble(built: Built, k: number, side: number | null = null): void {
    const wreck = built.wreck!;
    const s = this.settings.damage;
    const middle = built.box.getCenter(new THREE.Vector3());
    // In chunks of a few parts that hung together: fewer, bigger pieces.
    for (const chunk of this.chunksOf(wreck, wreck.crumbling(k, side))) {
      const piece = this.takeChunk(built, chunk);
      const out = new THREE.Vector3(piece.at.x - middle.x, 0, piece.at.z - middle.z);
      if (out.lengthSq() > 1e-6) out.normalize();
      piece.velocity.copy(out.multiplyScalar(this.rng.range(...s.crumble)).setY(this.rng.range(0, s.crumble[1])));
      piece.spin.set(this.rng.range(-2, 2), this.rng.range(-2, 2), this.rng.range(-2, 2));
      this.debris!.throw(piece);
      this.onImpact?.(piece.at.clone(), Math.sqrt(piece.area), 0);
    }
  }

  /** Look again at what still holds in a building, and let go of what does not. */
  private settle(built: Built): void {
    const wreck = built.wreck!;
    const failing = wreck.failing();
    if (failing) this.crumble(built, failing.storey, failing.side);
    const middle = built.box.getCenter(new THREE.Vector3());
    for (const group of wreck.unsupported()) {
      if (group.length === 1) {
        this.takePart(built, group[0]);
        continue;
      }
      const pieces = this.chunksOf(wreck, group).map((chunk) => this.takeChunk(built, chunk));
      const area = pieces.reduce((s, p) => s + p.area, 0);
      const centre = pieces.reduce((c, p) => c.addScaledVector(p.at, p.area), new THREE.Vector3()).divideScalar(area || 1);
      // It leans towards the hole, else outwards.
      const towards = (wreck.last ?? middle).clone().sub(centre).setY(0);
      if (towards.lengthSq() < 1) towards.copy(centre).sub(middle).setY(0);
      if (towards.lengthSq() < 1e-6) towards.set(1, 0, 0);
      const axis = new THREE.Vector3(0, 1, 0).cross(towards.normalize()).normalize();
      this.debris!.fall({ pieces, velocity: new THREE.Vector3(), axis, leanSpeed: 0, leaned: 0, from: centre.y, area, owner: wreck });
    }
  }

  /** A falling section hit a standing part: heavy enough, it crushes that storey and goes on. */
  private landed(block: Block, floor: Floor): boolean {
    if (!(floor.owner instanceof Wreck)) return false;
    const built = this.buildings.find((b) => b.wreck === floor.owner);
    const k = built ? floor.owner.crushed(floor.part, block.from - floor.y, block.area) : null;
    if (!built || k === null) return false;
    this.crumble(built, k);
    return true;
  }

  /** Something fixed between two points (a wall, a part, a trunk; not people): where, and its normal. */
  private solidBetween(from: THREE.Vector3, to: THREE.Vector3): { point: THREE.Vector3; normal: THREE.Vector3 } | null {
    const way = to.clone().sub(from);
    const length = way.length();
    if (length < 1e-4) return null;
    way.divideScalar(length);
    const hit = this.world.physics.castRayAndGetNormal(new RAPIER.Ray(from, way), length, true, undefined, undefined, undefined, undefined, (c) => c.parent()?.isFixed() === true && !c.isSensor());
    if (!hit) return null;
    return { point: from.clone().addScaledVector(way, hit.timeOfImpact), normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z) };
  }

  /** How far to move a point that is inside a building (whole, or a standing part) to get it out, sideways. */
  private outOf(at: THREE.Vector3): THREE.Vector3 {
    const p = this.world.physics.projectPoint(at, false, undefined, undefined, undefined, undefined, (c) => this.byCollider.has(c.handle));
    if (!p || !p.isInside) return new THREE.Vector3();
    const out = new THREE.Vector3(p.point.x - at.x, 0, p.point.z - at.z);
    const d = out.length();
    // Mostly above or below it (lying on a floor): leave it.
    if (d < 1e-4 || Math.abs(p.point.y - at.y) > d) return new THREE.Vector3();
    return out.multiplyScalar((d + this.settings.damage.clearance) / d);
  }

  /** The highest thing under (x, z) no higher than y: the ground, or a standing part of a building. */
  private floorAt(x: number, y: number, z: number): Floor {
    const key = `${Math.round(x * 2)},${Math.round(z * 2)}`;
    let ground = this.groundCache.get(key);
    if (ground === undefined) {
      const down = new RAPIER.Ray({ x, y: 300, z }, { x: 0, y: -1, z: 0 });
      const hit = this.world.physics.castRay(down, 400, true, undefined, undefined, undefined, undefined, (c) => !this.byCollider.has(c.handle) && c.parent()?.isFixed() === true);
      ground = hit ? 300 - hit.timeOfImpact : 0;
      this.groundCache.set(key, ground);
    }
    let best: Floor = { y: ground, owner: null, part: -1 };
    for (const w of this.wrecks) {
      const top = w.topBelow(x, z, y);
      if (top && top.y > best.y) best = { y: top.y, owner: w, part: top.part };
    }
    return best;
  }

  afterPhysics(dt: number): void {
    this.shatteredNow = 0;
    this.glass?.update(dt);
    // Buildings that were hit: look again at what holds, now and then, while things give way.
    for (const built of this.buildings) {
      const w = built.wreck;
      if (!w || w.next === Infinity) continue;
      w.next -= dt;
      if (w.next > 1e-9) continue;
      w.next = Infinity;
      this.settle(built);
    }
    this.debris?.update(dt);
    for (const w of this.wrecks) w.redraw();
  }

  /** One line per building, for tests (`mc.buildings()`). */
  list() {
    return this.buildings.map(({ plan: b, panes }) => ({
      id: b.id,
      lot: b.lot,
      type: b.type,
      style: b.style,
      zone: b.zone,
      shape: b.shape,
      storeys: b.storeys,
      height: round(b.height, 2),
      roof: b.roof,
      door: { x: round(b.door.x, 2), z: round(b.door.z, 2), facing: round(b.door.facing, 1) },
      outline: b.footprint.outline.map(([x, z]) => [round(x, 2), round(z, 2)]),
      panes: panes.length,
      broken: panes.filter((p) => p.broken).length,
    }));
  }

  /** A pane's middle and which way it faces, for aiming at it in tests. */
  pane(building: string, index: number): { x: number; y: number; z: number; facing: number } {
    const b = this.buildings.find((x) => x.plan.id === building);
    const p = b?.panes[index];
    if (!p) throw new Error(`No pane ${index} on "${building}"`);
    return { x: p.centre.x, y: p.centre.y, z: p.centre.z, facing: ((Math.atan2(p.normal.x, -p.normal.z) * 180) / Math.PI + 360) % 360 };
  }

  snapshot() {
    const count = (key: (l: LotPlan) => string) =>
      this.lots.reduce<Record<string, number>>((acc, l) => ((acc[key(l)] = (acc[key(l)] ?? 0) + 1), acc), {});
    return {
      buildings: this.buildings.length,
      byType: Object.fromEntries(BUILDING_TYPES.map((t) => [t, this.buildings.filter((b) => b.plan.type === t).length])),
      lots: count((l) => l.use),
      zones: count((l) => l.zone),
      panes: this.buildings.reduce((s, b) => s + b.panes.length, 0),
      broken: this.broken,
      shards: this.glass?.count ?? 0,
      /** Damage: hits that broke parts off, buildings broken up and how many parts they had and have, those that came down, parts flying and lying. */
      damage: {
        hits: this.hits,
        wrecks: this.wrecks.length,
        parts: this.wrecks.reduce((n, w) => n + w.f.parts.length, 0),
        standing: this.wrecks.reduce((n, w) => n + w.standingCount, 0),
        down: this.wrecks.filter((w) => w.down).length,
        failedStoreys: this.wrecks.reduce((n, w) => n + w.failed.filter(Boolean).length, 0),
        flying: this.debris?.flyingCount ?? 0,
        lying: this.debris?.restingCount ?? 0,
      },
      remnants: this.glass?.remnantCount ?? 0,
      chunks: this.chunks.length,
    };
  }

  /** How many buildings the worker had ready when hit, and how many were broken up on the spot (timing: not in the snapshot). */
  fractureStats(): { ready: number; late: number } {
    return { ready: this.fracturer?.early ?? 0, late: this.fracturer?.late ?? 0 };
  }

  /** One broken-up building, for tests: its parts, what stands, and how each storey's walls hold. */
  wreckOf(id: string) {
    const w = this.buildings.find((b) => b.plan.id === id)?.wreck;
    if (!w) return null;
    return {
      parts: w.f.parts.length,
      standing: w.standingCount,
      down: w.down,
      failed: w.failed.slice(),
      walls: w.failed.map((_, k) => round(w.wallShare(k), 2)),
    };
  }

  dispose(world: World): void {
    this.fracturer?.dispose();
    this.debris?.dispose();
    for (const w of this.wrecks) w.dispose();
    world.scene.remove(this.group);
    for (const c of this.chunks) {
      c.base.geometry.dispose();
      c.detail.geometry.dispose();
      c.glass.dispose();
    }
    this.material.dispose();
    this.glassMaterial.dispose();
  }
}

/**
 * The faces of a part's prism (n front corners, then the n back ones), turned outwards: Rapier then
 * need not work out the hull itself. Which way the front goes round depends on the plate.
 */
const faces = new Map<string, Uint32Array>();
function prismFaces(hull: Float32Array): Uint32Array {
  const n = hull.length / 6;
  const c = (i: number) => new THREE.Vector3(hull[i * 3], hull[i * 3 + 1], hull[i * 3 + 2]);
  const front = c(1).sub(c(0)).cross(c(2).sub(c(0)));
  const out = c(0).sub(c(n));
  const turned = front.dot(out) < 0;
  const key = `${n}${turned}`;
  const known = faces.get(key);
  if (known) return known;
  const list: number[] = [];
  const tri = (a: number, b: number, d: number) => (turned ? list.push(a, d, b) : list.push(a, b, d));
  for (let i = 1; i < n - 1; i++) {
    tri(0, i, i + 1);
    tri(n, n + i + 1, n + i);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    tri(i, n + j, j);
    tri(i, n + i, n + j);
  }
  const array = new Uint32Array(list);
  faces.set(key, array);
  return array;
}

function append(to: Mesher, from: Mesher): void {
  for (const v of from.position) to.position.push(v);
  for (const v of from.color) to.color.push(v);
}

function flatPolygon(m: Mesher, points: [number, number][], y: number, color: number, up: THREE.Vector3): void {
  const shape = points.map(([x, z]) => new THREE.Vector2(x, z));
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(shape, [])) m.face([points[i], points[j], points[k]].map(([x, z]) => new THREE.Vector3(x, y, z)), color, up);
}
