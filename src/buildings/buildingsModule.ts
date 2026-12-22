import type { FireOwner, IncidentRegistry } from '../incidents/registry';
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { BUILDING_TYPES } from '../core/city';
import type { DetailSettings } from '../core/detail';
import { TOWN_SHADOW_LAYER } from '../core/layers';
import { round } from '../core/math';
import type { GameModule } from '../core/module';
import type { Rng } from '../core/rng';
import { mergeSettings } from '../core/settings';
import { GRAVITY, type World } from '../core/world';
import { StaticGrid } from '../core/spatial';
import type { PlayerModule } from '../player/player';
import { chunkOf, Debris, pieceFromTriangles, pieceOf, type Block, type Floor, type Piece } from './debris';
import { near, WALL, type Part } from './fracture';
import { Fracturer } from './fracturer';
import { GlassDebris, type ShatterOptions, type ShatterPane } from './glass';
import { PartColliders, projectOnPart } from './partColliders';
import { Wreck } from './wreck';
import type { Clearance, PlantSpot } from '../foliage/placement';
import type { RoadsModule } from '../world/roads/roadsModule';
import { ROAD_SETTINGS } from '../world/roads/settings';
import { zoneSettings } from '../world/zones';
import { buildBuilding, Mesher, paneMatrix, topOf, type Pane } from './model';
import { planTownLayout, type BuildingPlan, type LotPlan, type PublicSiteKind, type ServiceStall } from './plan';
import { PublicSites } from './publicSites';
import { BUILDING_SETTINGS, type BuildingSettings } from './settings';
import { SOUND_SETTINGS } from '../audio/settings';
import { buildLaneLines, type LaneLines } from '../cars/lanes';
import { serviceExit, serviceStyle, sweep, type ServiceExit } from '../cars/serviceExit';
import { CAR_SETTINGS, carLength, type CarSettings } from '../cars/settings';

/** What a bullet that hits a building did: which building, glass or wall, and whether it left a mark. */
export interface BuildingHit {
  /** The building's id. */
  target: string;
  /** `part`: a part of a building that was hit before (it has been broken up). */
  part: string;
  ownMark?: boolean;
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
/** How far (m) a pane may stand off its building's box: a sill, a recessed frame. */
const PANE_MARGIN = 1;

/** How far a pane is from a point (the test `panesWithin` uses). */
function paneDistance(pane: PaneRef, at: THREE.Vector3, d: THREE.Vector3): number {
  d.subVectors(at, pane.centre);
  const side = Math.max(0, Math.abs(d.dot(pane.along)) - pane.width / 2);
  return Math.hypot(side, Math.max(0, Math.abs(d.y) - pane.height / 2), d.dot(pane.normal));
}

interface Built {
  plan: BuildingPlan;
  panes: PaneRef[];
  /** Its colliders while whole; once hit they stand in until its parts have theirs (`partColliders.ts`). */
  colliders: number[];
  /** Around it, up to its top. */
  box: THREE.Box3;
  /** Its triangles in its chunk's `base` and `detail` (start, end), while whole. */
  chunk: Chunk | null;
  ranges: [[number, number], [number, number]];
  /** Once hit: its parts. */
  wreck: Wreck | null;
  /** Wiped out whole (a nuke's core): nothing of it is left. */
  gone: boolean;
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
  /** The triangles of `base` and `detail` as they were made (a building's are read back by `triangles`). */
  shells: [Mesher, Mesher];
  base: THREE.Mesh;
  detail: THREE.Mesh;
  glass: THREE.InstancedMesh;
  centre: THREE.Vector3;
  radius: number;
}

/** Room for the most glass shards any detail level allows. */
const MAX_SHARD_SLOTS = 10000;
/** `breakAt` of a pane that has not broken. */
const NEVER = 1e9;
/** A pane's matrix once it is gone: nothing to draw. */
const NOTHING = new THREE.Matrix4().makeScale(0, 0, 0);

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
  private readonly byId = new Map<string, Built>();
  /** Buildings wiped out whole, and cut down to ruins. */
  private vaporised = 0;
  private ruined = 0;
  private readonly material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.92 });
  private readonly glassMaterial = new THREE.MeshStandardMaterial({ roughness: 0.25, metalness: 0.2 });
  /** The glass shader's clock (the simulation's) and how a breaking pane looks (`glassLook`). */
  private readonly glassUniforms = { uTime: { value: 0 }, uBroken: { value: new THREE.Color() }, uGlint: { value: new THREE.Color() }, uGlintTime: { value: 0.4 } };
  private glass: GlassDebris | null = null;
  private maxShards = 0;
  private broken = 0;
  /** Hits that broke parts off a building. */
  private hits = 0;
  private rng!: Rng;
  private ground = 0;
  private world!: World;
  /** The `buildings` layer of the spatial index: each building's box, by its index in `buildings`. */
  private index: StaticGrid | null = null;
  /** Reused lists of what the index found (`core/spatial.ts`). */
  private readonly nearby: number[] = [];
  private fracturer: Fracturer | null = null;
  private debris: Debris | null = null;
  private player?: PlayerModule;
  private nextFall = 0;
  private falls: { id: string; bounds: THREE.Box3; fall: number; speed: number }[] = [];

  trackPlayerFalls(player: PlayerModule): void {
    this.player = player;
  }

  private updatePlayerFalls(dt: number): void {
    const player = this.player;
    if (!player?.health.alive || !this.falls.length) return;
    const position = player.rigidBody.translation();
    this.falls = this.falls.filter(section => {
      const { bounds } = section;
      // A section remains a hazard through its visual breakup. Its path ends at ground
      // level, and standing structure between it and the player still provides cover.
      const bottom = bounds.min.y - section.fall;
      section.speed += GRAVITY * dt;
      const motion = Math.max(section.speed * dt, -Math.max(0, bottom - this.ground));
      const radius = player.look.height / 2;
      if (motion < 0 && -section.speed >= player.health.settings.collapseMin
        && Math.max(position.x, player.stepStart.x) >= bounds.min.x - radius
        && Math.min(position.x, player.stepStart.x) <= bounds.max.x + radius
        && Math.max(position.z, player.stepStart.z) >= bounds.min.z - radius
        && Math.min(position.z, player.stepStart.z) <= bounds.max.z + radius
        && position.y + radius >= bottom + motion && position.y - radius <= bounds.max.y - section.fall) {
        const ceiling = this.floorAt(position.x, bounds.min.y, position.z).y;
        if (ceiling <= position.y + radius && player.sweptBy(
          bounds.clone().translate(new THREE.Vector3(0, -section.fall, 0)), new THREE.Vector3(0, motion, 0),
        )) {
          player.health.hit('collapse', section.id, -section.speed);
          return false;
        }
      }
      section.fall -= motion;
      return bottom + motion > this.ground;
    });
  }
  private publicSites: PublicSites | null = null;
  private skippedPublicSites: PublicSiteKind[] = [];
  private readonly wrecks: Wreck[] = [];
  /** Which building part a collider is. */
  private readonly partOf = new Map<number, { built: Built; i: number }>();
  /** Gives the parts of a building that was hit their colliders, a number per step. */
  private raising: PartColliders | null = null;
  private readonly groundCache = new Map<string, number>();
  /** Panes of broken-up buildings, by the part they sit on. */
  private readonly panesOn = new Map<object, PaneRef[]>();
  /** A part of a building went: what was on it (bullet marks) has to go too. Where, and how far around. */
  onPartGone: ((at: THREE.Vector3, radius: number) => void) | null = null;
  /** Panes shattered into shards this step (they are costly: a few per step). */
  private shatteredNow = 0;
  /** Something landed (a part, a falling section): where, how big (m) and how fast (m/s). */
  onImpact: ((at: THREE.Vector3, size: number, speed: number) => void) | null = null;

  private readonly collapses = new Map<string, number>();
  private station?: Built;
  private stationFire?: { supportOrder: number[]; heatToFailure: number; anchor: number; probe: THREE.Vector3 };

  constructor(private readonly fires?: IncidentRegistry) {}

  init(world: World): void {
    this.settings = mergeSettings(BUILDING_SETTINGS, world.city.settings?.buildings, 'settings.buildings');
    this.rng = world.rng.fork('buildings');
    // Before any building: each one is put in by its index in `buildings`.
    this.index = world.spatial.register('buildings', new StaticGrid(world.spatial.bounds));
    const town = world.modules.find((m): m is RoadsModule => m.id === 'roads')?.town ?? null;
    if (!town || world.city.town?.buildings === false) {
      if (world.city.buildings?.length) throw new Error('Invalid city file:\n- buildings: there are no lots (no streets, or town.buildings is false)');
      return;
    }
    this.ground = ROAD_SETTINGS.kerbHeight;
    this.world = world;
    this.raising = new PartColliders(
      world.physics,
      (wreck, i, handle) => {
        const built = this.byId.get(wreck.plan.id)!;
        this.byCollider.set(handle, built);
        this.partOf.set(handle, { built, i });
      },
      (wreck, handle) => {
        const built = this.byId.get(wreck.plan.id)!;
        this.byCollider.delete(handle);
        built.colliders = built.colliders.filter((c) => c !== handle);
      },
    );
    const city = world.city;
    const protectedPoints = [...(city.pickups ?? []), ...(city.food ?? []), ...(city.plants ?? []), ...(city.cars ?? []), city.player, ...(city.pickupStart ? [city.pickupStart] : [])];
    const layout = planTownLayout(town, this.settings, zoneSettings(city), world.seed, city.buildings, city.publicSites,
      protectedPoints.map(({ x, z }) => [x, z]), city.policeStation, city.fireStation, city.hospital, city.secondHospital,
      (stall) => this.exitOf(stall) !== null);
    const required = !city.servicesIfRoom;
    if (required && city.hospital && layout.skipped.includes('hospital'))
      throw new Error('Invalid city file: hospital needs room for two emergency bays');
    if (required && city.fireStation && layout.skipped.includes('fire-station'))
      throw new Error('Invalid city file: fireStation requires a free lot with room for its garage and apron');
    if (required && city.policeStation && layout.skipped.includes('police-station'))
      throw new Error('Invalid city file: policeStation requires a free lot with room for both garage bays');
    this.lots = layout.lots;
    this.skippedPublicSites = layout.skipped;
    this.group.name = 'buildings';
    this.build(world);
    const stationId = this.lots.find(({ publicSite }) => publicSite?.kind === 'fire-station')?.building?.id;
    if (stationId) this.station = this.byId.get(stationId);
    world.scene.add(this.group);
    this.fracturer = new Fracturer(this.settings, this.ground);
    this.debris = new Debris(
      this.group,
      this.material,
      this.settings.damage,
      (x, y, z) => this.floorAt(x, y, z),
      (at, size, speed) => {
        // Big pieces land with a roar, small ones clatter.
        const big = SOUND_SETTINGS.cues.collapseSize;
        if (speed > 0) world.sound.emit(size >= big ? 'collapse' : 'rubble', at.x, at.y, at.z, size >= big ? size / big : size);
        this.onImpact?.(at, size, speed);
      },
      (block, floor) => this.landed(block, floor),
      (from, to) => this.solidBetween(from, to),
      (at) => this.outOf(at),
    );
    this.debris.setLimit(this.maxWreck);
    if (city.publicSites) {
      this.publicSites = new PublicSites(world, this.settings.publicSites, this.ground, this.group, this.material, this.lots,
        (...args) => this.throwPiece(...args), () => this.shadowVersion++);
    }
  }

  private build(world: World): void {
    const s = this.settings;
    // Lot grounds, paths and car park lines: one mesh for the whole town.
    const lots = new Mesher();
    const up = new THREE.Vector3(0, 1, 0);
    for (const lot of this.lots) {
      for (const a of lot.areas) flatPolygon(lots, a.points, this.ground + a.lift, a.color, up);
      if (lot.publicSite) flatPolygon(lots, lot.publicSite.approach, this.ground + 0.02, s.colors.path, up);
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
      const built: Built = { plan, panes: [], colliders: [], box, chunk: null, ranges, wreck: null, gone: false };
      this.byId.set(plan.id, built);
      for (const p of parts.panes) {
        const ref = { ...p, chunk: null as unknown as Chunk, slot: g.panes.length, broken: false, gone: false };
        g.panes.push(ref);
        built.panes.push(ref);
      }
      g.built.push(built);
      this.buildings.push(built);
      this.index!.insert(this.buildings.length - 1, box.min.x, box.min.z, box.max.x, box.max.z);
      // Colliders: each convex part from the ground to the top of the walls (and parapet). No
      // body: on one shared fixed body, adding or taking away any collider made Rapier move all
      // of them in its broad phase that step (tens of ms with a nuke's broken buildings).
      const solid = (desc: RAPIER.ColliderDesc | null) => {
        if (!desc) return;
        const handle = world.physics.createCollider(desc).handle;
        this.byCollider.set(handle, built);
        built.colliders.push(handle);
      };
      for (const part of plan.footprint.parts) solid(RAPIER.ColliderDesc.convexHull(new Float32Array(part.flatMap(([x, z]) => [x, this.ground, z, x, top, z]))));
      // A pitched roof is solid too, up to its ridge.
      if (parts.roof) solid(RAPIER.ColliderDesc.convexHull(new Float32Array(parts.roof.flatMap((v) => [v.x, v.y, v.z]))));
    }
    const unit = new THREE.PlaneGeometry(1, 1);
    const m = new THREE.Matrix4();
    this.glassLook();
    for (const [key, g] of groups) {
      const base = new THREE.Mesh(g.base.geometry(), this.material);
      base.name = `buildings-${key}`;
      base.castShadow = base.receiveShadow = true;
      base.layers.enable(TOWN_SHADOW_LAYER);
      const detail = new THREE.Mesh(g.detail.geometry(), this.material);
      detail.name = `building-details-${key}`;
      detail.receiveShadow = true;
      // Each pane has its own geometry copy only for `breakAt`: when it broke (simulation time).
      const paneGeometry = unit.clone();
      paneGeometry.setAttribute('breakAt', new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, g.panes.length)).fill(NEVER), 1));
      const glass = new THREE.InstancedMesh(paneGeometry, this.glassMaterial, Math.max(1, g.panes.length));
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
      const hit = world.physics.castRay(down, 200, true, undefined, undefined, undefined, undefined, (c) => !this.byCollider.has(c.handle) && (c.parent()?.isFixed() ?? true));
      return hit ? down.origin.y - hit.timeOfImpact : 0;
    }, MAX_SHARD_SLOTS);
    this.glass.setBudget(this.maxShards);
    this.glass.landed = (x, y, z) => world.sound.emit('tinkle', x, y, z);
  }

  /** Lot plants for the foliage module (PlantSource). */
  plantsWanted(): PlantSpot[] {
    return this.lots.flatMap((l) => l.plants);
  }

  /** Driveways keep street trees away, and so does the way out of every service bay (PlantSource). */
  keepClear(): Clearance[] {
    return [...this.lots.flatMap((l) => l.clear), ...this.serviceExits()];
  }

  /** Where the lanes run, for the service bays: the cars and their whole lane graph come later. */
  private roadLanes: { settings: CarSettings; lines: LaneLines } | null = null;

  /** The way out of a service bay onto the road. */
  private exitOf(stall: ServiceStall): ServiceExit | null {
    if (!this.roadLanes) {
      const town = this.world.modules.find((m): m is RoadsModule => m.id === 'roads')!.town!;
      const settings = mergeSettings(CAR_SETTINGS, this.world.city.settings?.cars, 'settings.cars');
      this.roadLanes = { settings, lines: buildLaneLines(town.graph, settings) };
    }
    return serviceExit(this.roadLanes.lines, stall, this.roadLanes.settings);
  }

  /** The ground each service vehicle drives over between its bay and the road: round spots, close together. */
  private serviceExits(): Clearance[] {
    return this.lots.flatMap((l) => l.publicSite?.serviceStalls ?? []).flatMap((stall) => {
      const exit = this.exitOf(stall);
      const design = this.roadLanes!.settings.models[serviceStyle(stall.id)];
      const r = design.width / 2 + this.settings.publicSites.exitTreeRoom;
      return exit ? sweep(exit.path, carLength(design)).map(({ x, z }) => ({ x, z, r })) : [];
    });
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
    if (this.world) this.glassUniforms.uTime.value = this.world.clock.time; // (no world: a town without buildings)
    this.debris?.sync();
    // Wrecks are redrawn once per drawn frame, however many steps changed them.
    for (const w of this.wrecks) w.redraw();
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
    const fixture = this.publicSites?.shoot(collider, direction);
    if (fixture) return fixture;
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
    return { target: built.plan.id, part: this.partOf.has(collider) || this.raising?.isStandIn(collider) ? 'part' : 'wall' };
  }

  /** Breaks one pane: it goes dark (the room behind) and its glass comes down (glass.ts). */
  breakPane(p: PaneRef, hit?: THREE.Vector3, direction?: THREE.Vector3, options?: { density?: number; remnants?: boolean }): void {
    p.broken = true;
    this.broken++;
    this.markBroken(p);
    this.world.sound.emit('glass', p.centre.x, p.centre.y, p.centre.z, p.width * p.height);
    this.glass?.shatter(p, hit, direction, options);
  }

  /** Shards for glass that is not a building's (a car window): the same debris and budget. */
  shatterGlass(pane: ShatterPane, hit?: THREE.Vector3, direction?: THREE.Vector3, options?: ShatterOptions): void {
    this.glass?.shatter(pane, hit, direction, options);
  }

  /**
   * The whole panes within `radius` of a point, with how far each is, buildings in list order. The
   * index gives the buildings near the point; a pane is up to a few centimetres off its box (a sill,
   * a recessed frame), so the index is asked for 1 m more.
   */
  panesWithin(at: THREE.Vector3, radius: number): { pane: PaneRef; distance: number }[] {
    const found: { pane: PaneRef; distance: number }[] = [];
    const d = new THREE.Vector3();
    const near = this.index!.queryRadius(at.x, at.z, radius + PANE_MARGIN, this.nearby);
    // A building's panes all lie in one chunk: a chunk out of reach skips them all at once.
    let chunk: Chunk | null = null;
    let inReach = false;
    for (const id of near) {
      const { panes } = this.buildings[id];
      if (!panes.length) continue;
      if (panes[0].chunk !== chunk) {
        chunk = panes[0].chunk;
        inReach = chunk.centre.distanceTo(at) <= chunk.radius + radius;
      }
      if (!inReach) continue;
      for (const pane of panes) {
        if (pane.broken || pane.chunk.centre.distanceTo(at) > pane.chunk.radius + radius) continue;
        d.subVectors(at, pane.centre);
        const side = Math.max(0, Math.abs(d.dot(pane.along)) - pane.width / 2);
        const distance = Math.hypot(side, Math.max(0, Math.abs(d.y) - pane.height / 2), d.dot(pane.normal));
        if (distance <= radius) found.push({ pane, distance });
      }
    }
    if (this.world?.spatialAudit.on)
      this.world.checkSpatial(near, this.buildings.length, (id) => this.buildings[id].panes.some((pane) => !pane.broken && paneDistance(pane, at, new THREE.Vector3()) <= radius));
    return found;
  }

  /** Rays leave the stand-ins of a building that was just hit out (`IdleTargets`): `castIdle` tests its parts. */
  isIdle(collider: number): boolean {
    return this.raising?.isStandIn(collider) ?? false;
  }

  /** The first standing part along a ray that Rapier does not find yet (`partColliders.ts`). */
  castIdle(from: THREE.Vector3, direction: THREE.Vector3, length: number, shot = false): { toi: number; normal: RAPIER.Vector; collider: number } | null {
    return this.raising?.cast(from, direction, length, true, shot) ?? null;
  }

  /** A collider that is a building's own: whole, or a part (not a stand-in). */
  private isBuilding(collider: number): boolean {
    return this.byCollider.has(collider) && !this.isIdle(collider);
  }

  /** Is a building between these two points? */
  blocks(world: World, from: THREE.Vector3, to: THREE.Vector3): boolean {
    const way = to.clone().sub(from);
    const length = way.length();
    if (length < 1e-3) return false;
    way.divideScalar(length);
    return world.physics.castRay(new RAPIER.Ray(from, way), length, false, undefined, undefined, undefined, undefined,
      (c) => this.isBuilding(c.handle) || !!this.publicSites?.has(c.handle)) !== null || !!this.raising?.cast(from, way, length, false);
  }

  /** How far along the way from `from` to `to` a building is, or null when none is in it. */
  wallAlong(world: World, from: THREE.Vector3, to: THREE.Vector3): number | null {
    const way = to.clone().sub(from);
    const length = way.length();
    if (length < 1e-3) return null;
    way.divideScalar(length);
    const hit = world.physics.castRay(new RAPIER.Ray(from, way), length, false, undefined, undefined, undefined, undefined, (c) => this.isBuilding(c.handle));
    const reach = hit ? hit.timeOfImpact : length;
    return this.raising?.cast(from, way, reach, false)?.toi ?? hit?.timeOfImpact ?? null;
  }

  /** A rocket is on its way to this collider (or you aim at it): break its building up ahead, off the page's thread. */
  expect(collider: number): void {
    const built = this.byCollider.get(collider);
    if (built && !built.wreck) this.fracturer?.expect(built.plan);
  }

  /**
   * An explosion of `radius` (as `damage` takes it) is coming at `point`, give or take `spread` m
   * (a burning car, a fuel station): the whole buildings it would break up are broken up in the
   * background now, nearest first. Changes nothing here: the parts are the same either way.
   */
  expectNear(point: THREE.Vector3, radius: number, spread = 0): void {
    if (!this.fracturer) return;
    const reach = radius * 1.25 + spread;
    const ids = this.index!.queryRadius(point.x, point.z, reach, this.nearby);
    const near = ids
      .map((id) => this.buildings[id])
      .filter((b) => !b.wreck && !b.gone)
      .map((b) => ({ b, d: b.box.distanceToPoint(point) }))
      .filter(({ d }) => d <= reach)
      .sort((p, q) => q.d - p.d);
    // The last one asked for goes first.
    for (const { b } of near) this.fracturer.expect(b.plan);
  }

  /**
   * You hold the launcher at (x, z): the nearest whole buildings are broken up in the background,
   * nearest first, so the one a rocket hits is usually ready. Changes nothing here.
   */
  prefetchNear(x: number, z: number): void {
    if (!this.fracturer) return;
    // The nearest standing ones, nearest first (the index's ties go by list order, as the sort did).
    const ids = this.index!.nearest(x, z, PREFETCH_MOST, this.nearby, (id) => !this.buildings[id].wreck && !this.buildings[id].gone);
    this.fracturer.prefetch(ids.map((id) => this.buildings[id].plan));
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
    this.publicSites?.blast(d, removed);
    // The buildings whose box the index has within reach (their own box test below is the same as ever).
    const near = this.index!.queryRadius(d.point.x, d.point.z, reach, this.nearby);
    if (this.world?.spatialAudit.on) this.world.checkSpatial(near, this.buildings.length, (id) => !this.buildings[id].gone && this.buildings[id].box.distanceToPoint(d.point) <= reach);
    for (const id of near) {
      const built = this.buildings[id];
      if (built.gone) continue;
      const off = built.box.distanceToPoint(d.point);
      if (off > reach) continue;
      // A building only cracking stays whole until something actually breaks off it.
      if (!built.wreck && off > d.radius * 1.25) continue;
      const wreck = built.wreck ?? this.convert(built, d.point);
      const box = new THREE.Box3();
      const centre = new THREE.Vector3();
      const removedBefore = removed.length;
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
      if (built === this.station && removed.length > removedBefore) this.igniteStation(built, wreck, d.point);
    }
    if (!removed.length) return null;
    this.hits++;
    return { centre: d.point.clone(), normal: d.normal.clone(), radius: d.radius, removed };
  }

  private igniteStation(built: Built, wreck: Wreck, impact: THREE.Vector3): void {
    const fires = this.fires;
    if (!fires || this.stationFire || wreck.down) return;
    const { ignitionHeight, firstFailure } = fires.settings.station;
    const order = wreck.f.parts.flatMap((part, index) => {
      if (!wreck.standing[index] || part.kind !== WALL || part.storey !== 0) return [];
      return [{ index, distance: Math.hypot(part.centre[0] - impact.x, part.centre[2] - impact.z) }];
    }).sort((a, b) => b.distance - a.distance || b.index - a.index);
    if (!order.length) return;
    const anchor = order[order.length - 1].index;
    const probe = impact.clone().setY(this.ground + ignitionHeight);
    const position = this.stationFirePosition(wreck, anchor, probe);
    this.stationFire = { supportOrder: order.map(({ index }) => index), heatToFailure: firstFailure, anchor, probe };
    fires.ignite({ kind: 'building', id: built.plan.id }, position, () => { this.stationFire = undefined; });
    this.world.sound.emit('ignite', position.x, position.y, position.z);
  }

  private stationFirePosition(wreck: Wreck, index: number, probe: THREE.Vector3) {
    // (On the part itself: its collider may not be made yet.)
    const part = wreck.f.parts[index];
    return projectOnPart(part, probe)?.point ?? new THREE.Vector3(...part.centre);
  }

  private heatStation(dt: number): void {
    const built = this.station;
    const fire = this.stationFire;
    const wreck = built?.wreck;
    const registry = this.fires;
    if (!built || !fire || !wreck || !registry) return;
    const source = registry.fire(`building:${built.plan.id}`);
    if (!source) return;
    fire.heatToFailure -= source.strength * dt;
    while (fire.heatToFailure <= 0) {
      const index = fire.supportOrder.pop();
      if (index === undefined) break;
      if (!wreck.standing[index]) continue;
      this.takePart(built, index);
      fire.heatToFailure += registry.settings.station.supportFailure;
    }
    if (!wreck.standing[fire.anchor]) {
      // The next intact support nearest the original point becomes the visible fire.
      while (fire.supportOrder.length && !wreck.standing[fire.supportOrder[fire.supportOrder.length - 1]]) {
        fire.supportOrder.pop();
      }
      const next = fire.supportOrder[fire.supportOrder.length - 1];
      if (next !== undefined) {
        fire.anchor = next;
        registry.moveFire(source.owner, this.stationFirePosition(wreck, next, fire.probe));
      }
    }
  }

  private clearStationFire(built: Built): void {
    if (built !== this.station || !this.stationFire) return;
    this.fires?.remove({ kind: 'building', id: built.plan.id });
    this.stationFire = undefined;
  }

  ownsCollider(collider: number, building: string): boolean {
    return this.byCollider.get(collider)?.plan.id === building;
  }

  /** The buildings still there whose middle is within `radius` of (x, z), nearest first, with how far their middle is. */
  within(x: number, z: number, radius: number): { id: string; distance: number }[] {
    const c = new THREE.Vector3();
    return this.buildings
      .filter((b) => !b.gone)
      .map((b) => {
        b.box.getCenter(c);
        return { id: b.plan.id, distance: Math.hypot(c.x - x, c.z - z) };
      })
      .filter((b) => b.distance <= radius)
      .sort((a, b) => a.distance - b.distance);
  }


  /**
   * A copy of a building's triangles as they are now (world coordinates, a colour per corner):
   * its shell (`detailFrom`: where its details, many small triangles, start), or the standing parts
   * of a wreck. Null when it is gone.
   */
  triangles(id: string): { position: Float32Array; color: Float32Array; box: THREE.Box3; detailFrom: number; whole: boolean } | null {
    const built = this.byId.get(id);
    if (!built || built.gone) return null;
    const chunk = built.chunk;
    const wreck = built.wreck;
    // How many numbers, so they go straight into typed arrays.
    let size = 0;
    if (chunk) for (const [a, b] of built.ranges) size += b - a;
    if (wreck) wreck.f.parts.forEach((part, i) => wreck.standing[i] && (size += part.position.length));
    const position = new Float32Array(size);
    const color = new Float32Array(size);
    let n = 0;
    let detailFrom = -1;
    if (chunk)
      chunk.shells.forEach((shell, k) => {
        if (k === 1) detailFrom = n;
        const [a, b] = built.ranges[k];
        for (let i = a; i < b; i++, n++) {
          position[n] = shell.position[i];
          color[n] = shell.color[i];
        }
      });
    if (wreck)
      wreck.f.parts.forEach((part, i) => {
        if (!wreck.standing[i]) return;
        position.set(part.position, n);
        color.set(part.color, n);
        n += part.position.length;
      });
    return { position, color, box: built.box.clone(), detailFrom: detailFrom < 0 ? n : detailFrom, whole: !wreck };
  }

  /** Whether a building is still whole (never hit, not gone): what was worked out from its triangles still holds. */
  /**
   * A nuke is coming: these buildings (nearest first) are broken up into their parts in the
   * background before anything else, for `parts`. An empty list lets go of them.
   */
  prepareParts(ids: string[]): void {
    const plans = ids.map((id) => this.byId.get(id)).filter((b): b is Built => !!b && !b.gone && !b.wreck).map((b) => b.plan);
    this.fracturer?.reserve(plans);
  }

  /** Its parts are made already (`parts` costs nothing). */
  partsReady(id: string): boolean {
    return this.fracturer?.isReady(id) ?? false;
  }

  /**
   * A whole building's parts (closed solids, world coordinates) and which touch, to cut up as it
   * likes: the building itself is not changed. Made on the spot when no worker has made them yet.
   */
  parts(id: string): { parts: Part[]; touching: number[][] } | null {
    const built = this.byId.get(id);
    if (!built || built.gone || built.wreck || !this.fracturer) return null;
    const { parts, touching } = this.fracturer.peek(built.plan);
    return { parts, touching };
  }

  isWhole(id: string): boolean {
    const built = this.byId.get(id);
    return !!built && !built.gone && !built.wreck;
  }

  /**
   * Take a building away whole (a nuke's inner rings): out of the meshes, its colliders and glass
   * gone (without shards), a wreck's standing parts gone without pieces. It is never broken up, so
   * it costs little.
   */
  strip(id: string): boolean {
    const built = this.byId.get(id);
    if (!built || built.gone) return false;
    this.takeAway(built);
    for (const p of built.panes) if (!p.gone) this.hidePane(p);
    // Every pane is broken now, so nothing this building holds can be asked for: it leaves the index.
    this.index!.remove(this.buildings.indexOf(built));
    built.gone = true;
    this.vaporised++;
    return true;
  }

  /** Out of the meshes, its colliders gone, a wreck's standing parts gone without pieces. */
  private takeAway(built: Built): void {
    this.clearStationFire(built);
    this.publicSites?.strip(built.plan.id);
    this.outOfChunk(built);
    if (built.wreck) this.raising!.forget(built.wreck);
    for (const handle of built.colliders) {
      this.world.physics.removeCollider(this.world.physics.getCollider(handle), false);
      this.byCollider.delete(handle);
    }
    built.colliders = [];
    const wreck = built.wreck;
    if (wreck) {
      wreck.f.parts.forEach((_, i) => {
        if (wreck.standing[i]) this.takeQuietly(built, i);
      });
      wreck.next = Infinity;
      wreck.down = true;
    }
  }

  /** A pane is gone without glass flying (it goes with what it sat on). */
  private hidePane(p: PaneRef): void {
    if (!p.broken) this.broken++;
    p.broken = p.gone = true;
    p.chunk.glass.setMatrixAt(p.slot, NOTHING);
    p.chunk.glass.instanceMatrix.addUpdateRange(p.slot * 16, 16);
    p.chunk.glass.instanceMatrix.needsUpdate = true;
  }

  /**
   * Cut a building down to a ruin (a nuke's outer ring): it leaves the town's meshes (the nuke
   * draws what is left of it and throws the rest), its colliders become its footprint up to
   * `height` m, and its windows that `keeps` says no to go (returned, to be thrown as glass). It
   * is not broken into parts and is not hit as a building again.
   */
  cutDown(id: string, height: number, keeps: (x: number, y: number, z: number) => boolean): PaneRef[] | null {
    const built = this.byId.get(id);
    if (!built || built.gone) return null;
    this.takeAway(built);
    const top = this.ground + height;
    for (const part of built.plan.footprint.parts) {
      const desc = RAPIER.ColliderDesc.convexHull(new Float32Array(part.flatMap(([x, z]) => [x, this.ground, z, x, top, z])));
      if (!desc) continue;
      const handle = this.world.physics.createCollider(desc).handle;
      this.byCollider.set(handle, built);
      built.colliders.push(handle);
    }
    const gone: PaneRef[] = [];
    for (const p of built.panes) {
      if (p.gone || keeps(p.centre.x, p.centre.y - this.ground, p.centre.z)) continue;
      this.hidePane(p);
      gone.push(p);
    }
    built.gone = true;
    this.ruined++;
    return gone;
  }

  /** A pane breaks without shards (when too many break at once to throw glass for all). */
  crackPane(p: PaneRef): void {
    if (p.broken) return;
    p.broken = true;
    this.broken++;
    this.markBroken(p);
    this.world.sound.emit('glass', p.centre.x, p.centre.y, p.centre.z, p.width * p.height);
  }

  /** The pane is broken from now on: the glass shader lights it up a moment, then it is dark. */
  private markBroken(p: PaneRef): void {
    const at = p.chunk.glass.geometry.getAttribute('breakAt') as THREE.InstancedBufferAttribute;
    at.setX(p.slot, this.world.clock.time);
    at.addUpdateRange(p.slot, 1);
    at.needsUpdate = true;
  }

  /** Breaking panes in the glass shader: dark once broken, after a glint that fades. */
  private glassLook(): void {
    const s = this.settings;
    const u = this.glassUniforms;
    u.uBroken.value.set(s.brokenGlass);
    u.uGlint.value.set(s.glint.color).multiplyScalar(s.glint.strength);
    u.uGlintTime.value = s.glint.time;
    this.glassMaterial.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, u);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float breakAt;\nuniform float uTime;\nvarying float vBroke;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBroke = uTime - breakAt;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uBroken;\nuniform vec3 uGlint;\nuniform float uGlintTime;\nvarying float vBroke;')
        .replace('#include <color_fragment>', '#include <color_fragment>\nif (vBroke >= 0.0) diffuseColor.rgb = uBroken;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\nif (vBroke >= 0.0) totalEmissiveRadiance += uGlint * exp(-vBroke / uGlintTime);');
    };
    this.glassMaterial.customProgramCacheKey = () => 'breaking-glass';
  }

  /**
   * Something that is not a building comes apart and falls like its parts: triangles in the world
   * (a piece of a tree). `long`: it lies down along its length (a trunk), else as it is.
   * `life`: it never comes to lie, but is gone after `left` s, shrinking over the last `fade` s.
   */
  throwPiece(position: Float32Array, color: Float32Array, long: boolean, velocity: THREE.Vector3, spin: THREE.Vector3, life?: { left: number; fade: number }): void {
    const piece = pieceFromTriangles(position, color, long);
    piece.velocity.copy(velocity);
    piece.spin.copy(spin);
    piece.life = life;
    this.debris?.throw(piece);
  }

  /**
   * Out of its chunk's meshes: its triangles there are folded into one point (nothing to draw,
   * nor to cast a shadow), and only that range goes to the graphics card again. The meshes are
   * never made again, so taking 40 buildings away at once costs little and the ranges of the
   * others stay where they are.
   */
  private outOfChunk(built: Built): void {
    const chunk = built.chunk;
    if (!chunk) return;
    [chunk.base, chunk.detail].forEach((mesh, k) => {
      const [a, b] = built.ranges[k];
      if (b <= a) return;
      const attr = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const v = attr.array as Float32Array;
      for (let i = a + 3; i < b; i += 3) {
        v[i] = v[a];
        v[i + 1] = v[a + 1];
        v[i + 2] = v[a + 2];
      }
      attr.addUpdateRange(a, b - a);
      attr.needsUpdate = true;
    });
    this.shadowVersion++;
    built.chunk = null;
  }

  /**
   * A building is hit for the first time, at `at`: from now on it is its parts. They get their
   * colliders in the steps after this one, its own stand in until then (`partColliders.ts`).
   */
  private convert(built: Built, at: THREE.Vector3): Wreck {
    const f = this.fracturer!.take(built.plan);
    this.outOfChunk(built);
    const wreck = new Wreck(built.plan, f, this.group, this.material, this.settings.damage);
    // Each pane stays glass, on the wall parts it sits on (its middle, corners and the halfway
    // points between), and goes as soon as any of them goes: none is left hanging over a hole.
    for (const p of built.panes) {
      if (p.gone) continue;
      const side = p.along.clone().multiplyScalar(p.width / 2 - 0.05);
      const up = new THREE.Vector3(0, p.height / 2 - 0.05, 0);
      // Only wall parts whose box reaches the pane (a few of hundreds) are looked at closely.
      const reach = Math.max(p.width, p.height) / 2 + 0.2;
      const c = p.centre;
      const close: number[] = [];
      // The wreck's grid gives the parts round the pane (in order); their boxes are checked as before.
      for (const i of wreck.partsIn(c.x - reach, c.z - reach, c.x + reach, c.z + reach)) {
        const part = f.parts[i];
        const bx = part.box;
        if (part.side >= 0 && bx[0] <= c.x + reach && bx[3] >= c.x - reach && bx[1] <= c.y + reach && bx[4] >= c.y - reach && bx[2] <= c.z + reach && bx[5] >= c.z - reach) close.push(i);
      }
      const on = new Set<number>();
      for (const a of [-1, -0.5, 0, 0.5, 1])
        for (const b of [-1, -0.5, 0, 0.5, 1]) {
          const at = c.clone().addScaledVector(side, a).addScaledVector(up, b).addScaledVector(p.normal, -0.1);
          const i = close.find((k) => near(f.parts[k], at.x, at.y, at.z, 0.05));
          if (i !== undefined) on.add(i);
        }
      for (const i of on) (this.panesOn.get(f.parts[i]) ?? this.panesOn.set(f.parts[i], []).get(f.parts[i])!).push(p);
    }
    built.wreck = wreck;
    this.raising!.start(wreck, built.colliders, at);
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
  private chunksOf(wreck: Wreck, parts: number[], most = this.settings.damage.chunkParts, across = this.settings.damage.chunkSize): number[][] {
    const s = { chunkParts: most, chunkSize: across };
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
    const pieces = this.chunksOf(wreck, wreck.crumbling(k, side)).map((chunk) => this.takeChunk(built, chunk));
    this.collapseFires(built, pieces);
    for (const piece of pieces) {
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
      const area = group.reduce((sum, index) => sum + wreck.f.parts[index].area, 0);
      const health = this.player?.health;
      if (health?.alive && area >= health.settings.collapseArea) {
        const bounds = new THREE.Box3();
        for (const index of group) {
          const [x0, y0, z0, x1, y1, z1] = wreck.f.parts[index].box;
          bounds.expandByPoint(new THREE.Vector3(x0, y0, z0));
          bounds.expandByPoint(new THREE.Vector3(x1, y1, z1));
        }
        this.falls.push({ id: String(++this.nextFall), bounds, fall: 0, speed: 0 });
      }
      if (group.length === 1) {
        this.takePart(built, group[0]);
        continue;
      }
      const pieces = this.chunksOf(wreck, group).map((chunk) => this.takeChunk(built, chunk));
      this.collapseFires(built, pieces);
      const visualArea = pieces.reduce((s, p) => s + p.area, 0);
      const centre = pieces.reduce((c, p) => c.addScaledVector(p.at, p.area), new THREE.Vector3()).divideScalar(visualArea || 1);
      // It leans towards the hole, else outwards.
      const towards = (wreck.last ?? middle).clone().sub(centre).setY(0);
      if (towards.lengthSq() < 1) towards.copy(centre).sub(middle).setY(0);
      if (towards.lengthSq() < 1e-6) towards.set(1, 0, 0);
      const axis = new THREE.Vector3(0, 1, 0).cross(towards.normalize()).normalize();
      this.world.sound.emit('collapse', centre.x, centre.y, centre.z, Math.sqrt(visualArea) / SOUND_SETTINGS.cues.collapseSize);
      this.debris!.fall({ pieces, velocity: new THREE.Vector3(), axis, leanSpeed: 0, leaned: 0, from: centre.y, area: visualArea, owner: wreck });
    }
  }

  /** Seed each collapse independently; reserve sites only after their rubble has settled. */
  private collapseFires(built: Built, pieces: Piece[]): void {
    const fires = this.fires;
    if (!fires || !pieces.length) return;
    const { count, spacing, candidates, reachHeight } = fires.settings.rubble;
    const building = built.plan.id;
    const event = (this.collapses.get(building) ?? 0) + 1;
    this.collapses.set(building, event);
    const rng = this.world.rng.fork(`collapse-fire:${building}:${event}`);
    const settled = new Map<string, THREE.Vector3>();
    const ranked = pieces.map((piece, index) => ({ piece, index, rank: rng.next() }));
    ranked.sort((a, b) => a.rank - b.rank);
    for (const { piece, index } of ranked.slice(0, candidates)) {
      const owner: FireOwner = { kind: 'rubble', id: `${building}:${event}:${index}` };
      let extinguished = false;
      piece.onRest = (at) => {
        if (extinguished) return;
        if (!at) {
          if (settled.delete(owner.id)) fires.remove(owner);
          return;
        }
        if (settled.size >= count || [...settled.values()].some((p) => Math.hypot(p.x - at.x, p.z - at.z) < spacing)) return;
        const floor = this.floorAt(at.x, at.y, at.z);
        if (floor.owner !== null || at.y - floor.y > reachHeight ||
            this.solidBetween(at, at.clone().setY(floor.y + reachHeight))) return;
        settled.set(owner.id, at);
        fires.ignite(owner, at, () => {
          settled.delete(owner.id);
          // A piece that moves again cannot reignite this extinguished source.
          extinguished = true;
        });
      };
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
    const hit = this.world.physics.castRayAndGetNormal(new RAPIER.Ray(from, way), length, true, undefined, undefined, undefined, undefined, (c) => (c.parent()?.isFixed() ?? true) && !c.isSensor() && !this.isIdle(c.handle));
    const part = this.raising?.cast(from, way, hit ? hit.timeOfImpact : length, true);
    if (part && (!hit || part.toi < hit.timeOfImpact)) return { point: from.clone().addScaledVector(way, part.toi), normal: new THREE.Vector3(part.normal.x, part.normal.y, part.normal.z) };
    if (!hit) return null;
    return { point: from.clone().addScaledVector(way, hit.timeOfImpact), normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z) };
  }

  /** How far to move a point that is inside a building (whole, or a standing part) to get it out, sideways. */
  private outOf(at: THREE.Vector3): THREE.Vector3 {
    const found = this.world.physics.projectPoint(at, false, undefined, undefined, undefined, undefined,
      (c) => this.isBuilding(c.handle) || !!this.publicSites?.has(c.handle));
    const reach = found ? Math.hypot(found.point.x - at.x, found.point.y - at.y, found.point.z - at.z) : Infinity;
    const p = this.raising?.project(at, reach) ?? found;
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
      const hit = this.world.physics.castRay(down, 400, true, undefined, undefined, undefined, undefined,
        (c) => !this.byCollider.has(c.handle) && !this.publicSites?.has(c.handle) && (c.parent()?.isFixed() ?? true));
      ground = hit ? 300 - hit.timeOfImpact : 0;
      this.groundCache.set(key, ground);
    }
    let best: Floor = { y: ground, owner: null, part: -1 };
    for (const w of this.wrecks) {
      const a = w.area;
      if (x < a[0] - 0.1 || x > a[2] + 0.1 || z < a[1] - 0.1 || z > a[3] + 0.1) continue;
      const top = w.topBelow(x, z, y);
      if (top && top.y > best.y) best = { y: top.y, owner: w, part: top.part };
    }
    return best;
  }

  update(dt: number): void {
    this.publicSites?.update(dt);
    this.raising?.update(this.settings.damage.collidersPerStep);
  }

  afterPhysics(dt: number): void {
    this.raising?.afterPhysics();
    this.shatteredNow = 0;
    this.glass?.update(dt);
    this.heatStation(dt);
    // Buildings that were hit: look again at what holds, now and then, while things give way.
    for (const built of this.buildings) {
      const w = built.wreck;
      if (!w || w.next === Infinity) continue;
      w.next -= dt;
      if (w.next > 1e-9) continue;
      w.next = Infinity;
      this.settle(built);
      if (built === this.station && w.down) {
        this.clearStationFire(built);
        this.publicSites?.strip(built.plan.id, true);
      }
    }
    this.publicSites?.updateWallSupport((id, [x, y, z]) => this.wallStands(this.byId.get(id), x, y, z));
    this.debris?.update(dt);
    this.updatePlayerFalls(dt);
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
      gone: this.byId.get(b.id)!.gone,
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
        /** Wiped out whole (a nuke's inner rings), and cut down to ruins (its outer ring). */
        vaporised: this.vaporised,
        ruined: this.ruined,
      },
      remnants: this.glass?.remnantCount ?? 0,
      chunks: this.chunks.length,
    };
  }

  publicSitesSnapshot() {
    return {
      sites: this.publicSites?.snapshot().map((site) => {
        const built = site.building ? this.byId.get(site.building) : undefined;
        const wreck = built?.wreck;
        return {
          ...site,
          door: built?.plan.door ?? null,
          entranceOpen: built ? this.publicEntranceOpen(built.plan.id) : null,
          shell: built ? (built.gone || (wreck && !wreck.standing.some(Boolean)) ? 'gone' : wreck ? 'damaged' : 'whole') : null,
        };
      }) ?? [],
      skipped: this.skippedPublicSites.map((kind) => ({ kind, reason: 'no-suitable-lot' as const })),
    };
  }

  private wallStands(built: Built | undefined, x: number, y: number, z: number): boolean {
    if (!built || built.gone) return false;
    const wreck = built.wreck;
    return !wreck || wreck.f.parts.some((part, i) => wreck.standing[i] &&
      near(part, x, this.ground + y, z, this.settings.publicSites.damage.supportTolerance));
  }

  intakeOpen(id: string, stall: string): boolean {
    return this.serviceGarageOpen(id) && !!this.publicSites?.fixtureStanding(id, 'intake-' + stall);
  }

  serviceGarageOpen(id: string): boolean {
    return this.publicEntranceOpen(id) && !!this.publicSites?.fixtureStanding(id, 'garage-roof');
  }

  publicEntranceOpen(id: string): boolean {
    const built = this.byId.get(id);
    if (!built) return false;
    return this.wallStands(built, built.plan.door.x, this.settings.door.height, built.plan.door.z);
  }

  /** Listen for shots and blasts that hit a civic fixture (the fuel station catches fire from this). */
  onFixtureHit(listen: (site: string, part: string, how: 'shot' | 'blast') => void): void {
    this.publicSites?.onHit.push(listen);
  }

  /** Blow a whole civic site apart: its fixtures fly out from `origin`. */
  explodeSite(id: string, origin: THREE.Vector3, speed: number, lift: number): void {
    this.publicSites?.explodeSite(id, origin, speed, lift);
  }

  /** Remove one fixture and throw it. */
  breakFixture(site: string, part: string, velocity: THREE.Vector3): boolean {
    return this.publicSites?.breakPart(site, part, velocity) ?? false;
  }

  publicSitesWave(origin: THREE.Vector3, from: number, to: number, vaporise: number): void {
    this.publicSites?.wave(origin, from, to, vaporise);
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
    this.publicSites?.dispose();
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

function append(to: Mesher, from: Mesher): void {
  for (const v of from.position) to.position.push(v);
  for (const v of from.color) to.color.push(v);
}

function flatPolygon(m: Mesher, points: [number, number][], y: number, color: number, up: THREE.Vector3): void {
  const shape = points.map(([x, z]) => new THREE.Vector2(x, z));
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(shape, [])) m.face([points[i], points[j], points[k]].map(([x, z]) => new THREE.Vector3(x, y, z)), color, up);
}
