import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { BUILDING_TYPES } from '../core/city';
import type { DetailSettings } from '../core/detail';
import { round } from '../core/math';
import type { GameModule } from '../core/module';
import type { Rng } from '../core/rng';
import { mergeSettings } from '../core/settings';
import type { World } from '../core/world';
import { GlassDebris } from './glass';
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
  part: 'glass' | 'wall';
  /** Index of the pane on its building. */
  pane?: number;
}

interface PaneRef extends Pane {
  chunk: Chunk;
  /** Instance index in the chunk's glass mesh. */
  slot: number;
  broken: boolean;
}

interface Built {
  plan: BuildingPlan;
  panes: PaneRef[];
}

interface Chunk {
  key: string;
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
  private rng!: Rng;
  private ground = 0;

  init(world: World): void {
    this.settings = mergeSettings(BUILDING_SETTINGS, world.city.settings?.buildings, 'settings.buildings');
    this.rng = world.rng.fork('buildings');
    const town = world.modules.find((m): m is RoadsModule => m.id === 'roads')?.town ?? null;
    if (!town || world.city.town?.buildings === false) {
      if (world.city.buildings?.length) throw new Error('Invalid city file:\n- buildings: there are no lots (no streets, or town.buildings is false)');
      return;
    }
    this.ground = ROAD_SETTINGS.kerbHeight;
    this.lots = planTown(town, this.settings, zoneSettings(world.city), world.seed, world.city.buildings);
    this.group.name = 'buildings';
    this.build(world);
    world.scene.add(this.group);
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
    const body = world.physics.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    for (const lot of this.lots) {
      const plan = lot.building;
      if (!plan) continue;
      const parts = buildBuilding(plan, s, this.ground);
      const [cx, cz] = plan.footprint.outline.reduce((a, q) => [a[0] + q[0] / plan.footprint.outline.length, a[1] + q[1] / plan.footprint.outline.length], [0, 0]);
      const key = `${Math.floor(cx / s.chunk)},${Math.floor(cz / s.chunk)}`;
      const g = groups.get(key) ?? groups.set(key, { base: new Mesher(), detail: new Mesher(), panes: [], built: [] }).get(key)!;
      append(g.base, parts.base);
      append(g.detail, parts.detail);
      const built: Built = { plan, panes: [] };
      for (const p of parts.panes) {
        const ref = { ...p, chunk: null as unknown as Chunk, slot: g.panes.length, broken: false };
        g.panes.push(ref);
        built.panes.push(ref);
      }
      g.built.push(built);
      this.buildings.push(built);
      // Colliders: each convex part from the ground to the top of the walls (and parapet).
      const top = this.ground + topOf(plan, s);
      for (const part of plan.footprint.parts) {
        const pts = new Float32Array(part.flatMap(([x, z]) => [x, this.ground, z, x, top, z]));
        const desc = RAPIER.ColliderDesc.convexHull(pts);
        if (!desc) continue;
        this.byCollider.set(world.physics.createCollider(desc, body).handle, built);
      }
    }
    const unit = new THREE.PlaneGeometry(1, 1);
    const m = new THREE.Matrix4();
    for (const [key, g] of groups) {
      const base = new THREE.Mesh(g.base.geometry(), this.material);
      base.name = `buildings-${key}`;
      base.castShadow = base.receiveShadow = true;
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
      const chunk: Chunk = { key, base, detail, glass, centre: sphere.center.clone(), radius: sphere.radius };
      for (const p of g.panes) p.chunk = chunk;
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
  }

  /** Near chunks show their frames and sills. Once per drawn frame. */
  sync(eye: THREE.Vector3, distance: number): void {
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
      if (!p.broken) this.breakPane(p, point, direction);
      return { target: built.plan.id, part: 'glass', pane: i };
    }
    return { target: built.plan.id, part: 'wall' };
  }

  /** Breaks one pane: it goes dark (the room behind) and its glass comes down (glass.ts). */
  breakPane(p: PaneRef, hit?: THREE.Vector3, direction?: THREE.Vector3): void {
    p.broken = true;
    this.broken++;
    p.chunk.glass.setColorAt(p.slot, new THREE.Color(this.settings.brokenGlass));
    p.chunk.glass.instanceColor!.needsUpdate = true;
    this.glass?.shatter(p, hit, direction);
  }

  afterPhysics(dt: number): void {
    this.glass?.update(dt);
  }

  /** One line per building, for tests (`mc.buildings()`). */
  list() {
    return this.buildings.map(({ plan: b, panes }) => ({
      id: b.id,
      lot: b.lot,
      type: b.type,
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
      remnants: this.glass?.remnantCount ?? 0,
      chunks: this.chunks.length,
    };
  }

  dispose(world: World): void {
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

function append(to: Mesher, from: Mesher): void {
  for (const v of from.position) to.position.push(v);
  for (const v of from.color) to.color.push(v);
}

function flatPolygon(m: Mesher, points: [number, number][], y: number, color: number, up: THREE.Vector3): void {
  const shape = points.map(([x, z]) => new THREE.Vector2(x, z));
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(shape, [])) m.face([points[i], points[j], points[k]].map(([x, z]) => new THREE.Vector3(x, y, z)), color, up);
}
