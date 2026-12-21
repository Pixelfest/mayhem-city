import type { IncidentRegistry } from '../incidents/registry';
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { TOWN_SHADOW_LAYER } from '../core/layers';
import { hash32, Rng } from '../core/rng';
import { StaticGrid } from '../core/spatial';
import type { GameModule } from '../core/module';
import { mergeSettings } from '../core/settings';
import type { World } from '../core/world';
import type { RoadsModule } from '../world/roads/roadsModule';
import { ROAD_SETTINGS } from '../world/roads/settings';
import { zoneSettings } from '../world/zones';
import { parkPlants, streetTrees, type Clearance, type PlantSpot } from './placement';
import { FOLIAGE_SETTINGS, type FoliageSettings } from './settings';
import { fellPieces, type TreePiece } from './fell';
import { buildShapes, SPECIES, type Shape, type Species } from './species';

/** What a module added before foliage can ask for: plants, and spots street trees must keep clear of. */
export interface PlantSource {
  plantsWanted?(): PlantSpot[];
  keepClear?(): Clearance[];
}

export interface Plant {
  id: string;
  species: Species;
  variant: number;
  x: number;
  y: number;
  z: number;
  /** Turn about the upright axis (radians) and size. */
  turn: number;
  scale: number;
  matrix: THREE.Matrix4;
  color: THREE.Color;
  /** Blown away by an explosion, felled, or burnt away (a bush). */
  gone?: boolean;
  /** Seconds its crown has been burning; once `burn.time` it is burnt: only the charred wood stays. */
  burning?: number;
  burnt?: boolean;
  /** Its trunk's collider. */
  trunkCollider?: number;
  /** Centre and radius of a sphere around it, for the view test. */
  centre: THREE.Vector3;
  radius: number;
}

export interface FoliageView {
  eye: THREE.Vector3;
  frustum: THREE.Frustum;
  /** Plants further away than this are drawn simple. */
  distance: number;
}

/** Room around a plant's sphere so its shadow is drawn while the plant itself is just out of view. */
const SHADOW_MARGIN = 8;

/** Plants are kept in square chunks of this size (m), looked at as a whole before plant by plant. */
export const PLANT_CHUNK = 48;

/** The instanced meshes of one species variant. */
interface Meshes {
  near: THREE.InstancedMesh;
  far: THREE.InstancedMesh;
  bare: THREE.InstancedMesh | null;
  crown: THREE.InstancedMesh;
}

/** The plain standing plants of one variant in one chunk, their instance data packed ready to copy. */
interface Block {
  meshes: Meshes;
  plants: Plant[];
  matrices: Float32Array;
  colors: Float32Array;
}

/** How a chunk was drawn: not at all, whole and near, whole and far, or plant by plant. */
const enum Drawn { Hidden, Near, Far, Mixed }

interface Chunk {
  plants: Plant[];
  /** The box round the plants' centres, and the largest sphere in it (with the shadow margin). */
  box: THREE.Box3;
  reach: number;
  blocks: Block[];
  /** Burning or burnt plants: drawn one by one. */
  charred: Plant[];
  /** Plants that are not gone. */
  count: number;
  /** A plant changed: the blocks are packed again. */
  stale: boolean;
  drawn: Drawn;
}

/** Sends the first `count` instances of an attribute to the GPU with the next frame. */
function upload(attribute: THREE.InstancedBufferAttribute, count: number): void {
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, count * attribute.itemSize);
  attribute.needsUpdate = true;
}

/**
 * Trees and bushes for the whole city: the plant library (species.ts) planted where the city file,
 * the town (parks, street trees) and other modules (gardens, PlantSource) ask. Every variant of a
 * species is one shape drawn as two InstancedMeshes (near and far); `sync` puts each plant in the
 * right one, or in neither when it is out of view. Tree trunks are fixed colliders; bushes are not.
 */
export class FoliageModule implements GameModule {
  readonly id = 'foliage';
  readonly group = new THREE.Group();
  readonly plants: Plant[] = [];
  settings!: FoliageSettings;
  private shapes = {} as Record<Species, Shape[]>;
  private meshes = new Map<string, Meshes>();
  private chunks: Chunk[] = [];
  /** The chunk of each plant, by its index in `plants`. */
  private chunkOf: Chunk[] = [];
  /** Plants whose crown burns now. */
  private readonly burning: Plant[] = [];
  private fellRng!: Rng;
  private felled = 0;
  private burnt = 0;
  private readonly material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.92 });
  private world!: World;
  /** The `plants` layer of the spatial index: each plant's ground point, by its index in `plants`. */
  private index: StaticGrid | null = null;
  /** Reused list of what the index found (`core/spatial.ts`). */
  private readonly nearby: number[] = [];
  private body: RAPIER.RigidBody | null = null;
  /** Collider handles of tree trunks, for the pistol. */
  readonly trunks = new Set<number>();
  private built = 0;
  private counts = { near: 0, far: 0, hidden: 0 };
  private lastEye = new THREE.Vector3(Infinity, 0, 0);
  private lastView = new THREE.Matrix4();
  private readonly sphere = new THREE.Sphere();
  private skipped = 0;
  /** Squares of soil under street trees: two triangles each, drawn as one mesh. */
  private readonly pits: number[] = [];
  private pitMesh: THREE.Mesh | null = null;
  /** Shadow-only copies of every plant, for the town shadow (never drawn by the camera). */
  private townShadow: THREE.InstancedMesh[] = [];
  private townShadowDirty = true;
  /** Goes up whenever `townShadow` changes: the town shadow is drawn again. */
  shadowVersion = 0;
  private readonly planted: Record<Species, number> = { tree: 0, bush: 0 };

  constructor(private readonly fireRegistry?: IncidentRegistry) {}

  init(world: World): void {
    this.world = world;
    // Before any plant: each one is put in by its index in `plants`.
    this.index = world.spatial.register('plants', new StaticGrid(world.spatial.bounds));
    this.settings = mergeSettings(FOLIAGE_SETTINGS, world.city.settings?.foliage, 'settings.foliage');
    const rng = world.rng.fork('foliage');
    for (const s of SPECIES) this.shapes[s] = buildShapes(s, this.settings[s].variants, rng.fork(s), this.settings);
    this.fellRng = rng.fork('fell');
    this.group.name = 'foliage';
    world.scene.add(this.group);

    const town = world.modules.find((m): m is RoadsModule => m.id === 'roads')?.town ?? null;
    const ground = town ? ROAD_SETTINGS.kerbHeight : 0;
    for (const p of world.city.plants ?? []) this.plant({ ...p, seed: p.seed ?? hash32(`${world.seed}:plant:${p.x}:${p.z}`), y: ground });
    const sources = world.modules as (GameModule & PlantSource)[];
    for (const m of sources) for (const p of m.plantsWanted?.() ?? []) this.plant({ y: ground, ...p });
    if (town) {
      for (const p of parkPlants(town, this.settings, rng.fork('parks'))) this.plant({ ...p, y: ground });
      const keep = sources.flatMap((m) => m.keepClear?.() ?? []);
      for (const p of streetTrees(town, this.settings, zoneSettings(world.city), world.seed, keep)) this.plant({ ...p, y: ground });
    }
  }

  /** Plants one tree or bush now. Returns null when the species has reached its maximum. */
  plant(spot: PlantSpot): Plant | null {
    const max = spot.species === 'tree' ? this.settings.maxTrees : this.settings.maxBushes;
    if (this.planted[spot.species] >= max) {
      this.skipped++;
      return null;
    }
    const rng = new Rng(spot.seed);
    const shapes = this.shapes[spot.species];
    const variant = rng.int(0, shapes.length - 1);
    const shape = shapes[variant];
    const turn = rng.range(0, Math.PI * 2);
    const scale = rng.range(...this.settings.scale);
    const y = spot.y ?? 0;
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(spot.x, y, spot.z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn),
      new THREE.Vector3(scale, scale, scale),
    );
    const t = this.settings.tint;
    const color = new THREE.Color(1, 1, 1).multiplyScalar(1 + rng.range(-t, t));
    const plant: Plant = {
      id: String(this.plants.length),
      species: spot.species, variant, x: spot.x, y, z: spot.z, turn, scale, matrix, color,
      centre: new THREE.Vector3(spot.x, y + (shape.height * scale) / 2, spot.z),
      radius: Math.max(shape.radius, shape.height / 2) * scale,
    };
    this.plants.push(plant);
    this.index!.insert(this.plants.length - 1, spot.x, spot.z, spot.x, spot.z);
    if (spot.pit !== undefined) {
      const h = this.settings.street.pit / 2;
      const c = Math.cos(spot.pit) * h;
      const s = Math.sin(spot.pit) * h;
      const corner = (a: number, b: number) => [spot.x + c * a - s * b, y + 0.01, spot.z + s * a + c * b];
      // Wound to face up.
      this.pits.push(...corner(-1, -1), ...corner(-1, 1), ...corner(1, 1), ...corner(-1, -1), ...corner(1, 1), ...corner(1, -1));
    }
    this.planted[spot.species]++;
    if (shape.trunk) {
      this.body ??= this.world.physics.createRigidBody(RAPIER.RigidBodyDesc.fixed());
      const h = (shape.trunk.height * scale) / 2;
      const desc = RAPIER.ColliderDesc.cylinder(h, shape.trunk.radius * scale).setTranslation(spot.x, y + h, spot.z);
      plant.trunkCollider = this.world.physics.createCollider(desc, this.body).handle;
      this.trunks.add(plant.trunkCollider);
    }
    return plant;
  }

  /** (Re)creates the instanced meshes when plants were added since the last time. */
  private build(): void {
    if (this.built === this.plants.length) return;
    this.built = this.plants.length;
    this.townShadowDirty = true;
    if (this.pitMesh) this.group.remove(this.pitMesh);
    if (this.pits.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pits, 3));
      geo.computeVertexNormals();
      this.pitMesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: this.settings.soil, roughness: 1, side: THREE.DoubleSide }));
      this.pitMesh.name = 'tree-pits';
      this.pitMesh.receiveShadow = true;
      this.group.add(this.pitMesh);
    }
    for (const pair of this.meshes.values())
      for (const m of [pair.near, pair.far, pair.bare, pair.crown]) {
        if (!m) continue;
        this.group.remove(m);
        m.dispose();
      }
    this.meshes.clear();
    for (const species of SPECIES)
      this.shapes[species].forEach((shape, v) => {
        const n = this.plants.filter((p) => p.species === species && p.variant === v).length;
        if (!n) return;
        const make = (geo: THREE.BufferGeometry, name: string) => {
          const m = new THREE.InstancedMesh(geo, this.material, n);
          m.name = name;
          m.castShadow = m.receiveShadow = true;
          m.frustumCulled = false; // sync already left out what is not in view
          m.setColorAt(0, new THREE.Color(1, 1, 1));
          m.count = 0;
          this.group.add(m);
          return m;
        };
        this.meshes.set(`${species}-${v}`, {
          near: make(shape.near, `${species}-${v}-near`),
          far: make(shape.far, `${species}-${v}-far`),
          bare: shape.bare ? make(shape.bare, `${species}-${v}-bare`) : null,
          crown: make(shape.crown, `${species}-${v}-burning`),
        });
      });
    this.buildChunks();
    this.lastEye.set(Infinity, 0, 0);
  }

  /** Bins every plant in its chunk. */
  private buildChunks(): void {
    const chunks = new Map<string, Chunk>();
    this.chunkOf = [];
    for (const p of this.plants) {
      const key = `${Math.floor(p.x / PLANT_CHUNK)}:${Math.floor(p.z / PLANT_CHUNK)}`;
      let c = chunks.get(key);
      if (!c) chunks.set(key, (c = { plants: [], box: new THREE.Box3(), reach: 0, blocks: [], charred: [], count: 0, stale: true, drawn: Drawn.Hidden }));
      c.plants.push(p);
      c.box.expandByPoint(p.centre);
      c.reach = Math.max(c.reach, p.radius + SHADOW_MARGIN);
      this.chunkOf.push(c);
    }
    this.chunks = [...chunks.values()];
  }

  /** Packs a chunk's standing, unburnt plants per variant; the burning and burnt ones are listed apart. */
  private pack(chunk: Chunk): void {
    const plain = new Map<Meshes, Plant[]>();
    chunk.charred = [];
    chunk.count = 0;
    for (const p of chunk.plants) {
      if (p.gone) continue;
      chunk.count++;
      if (p.burning !== undefined || p.burnt) {
        chunk.charred.push(p);
        continue;
      }
      const meshes = this.meshes.get(`${p.species}-${p.variant}`)!;
      (plain.get(meshes) ?? plain.set(meshes, []).get(meshes)!).push(p);
    }
    chunk.blocks = [...plain].map(([meshes, plants]) => {
      const matrices = new Float32Array(plants.length * 16);
      const colors = new Float32Array(plants.length * 3);
      plants.forEach((p, i) => {
        p.matrix.toArray(matrices, i * 16);
        p.color.toArray(colors, i * 3);
      });
      return { meshes, plants, matrices, colors };
    });
    chunk.stale = false;
  }

  /** A plant burns, burnt out or is gone: its chunk is packed again and drawn anew. */
  private changed(p: Plant): void {
    const chunk = this.chunkOf[Number(p.id)];
    if (chunk) chunk.stale = true;
    this.lastEye.set(Infinity, 0, 0);
  }

  /**
   * Puts every plant in its near or far mesh, or leaves it out when it is out of view. Once per
   * drawn frame. A chunk that is wholly out of view, or wholly in view and on one side of the
   * detail distance, is settled at once; only the chunks on an edge are gone through plant by plant.
   */
  sync(view: FoliageView, viewMatrix: THREE.Matrix4): void {
    this.build();
    this.syncTownShadow();
    // Nothing to do when the camera has not moved (and nothing burns or changed).
    if (!this.burning.length && view.eye.distanceToSquared(this.lastEye) < 0.01 && viewMatrix.equals(this.lastView)) return;
    const dirty = this.burning.length > 0 || this.lastEye.x === Infinity;
    this.lastEye.copy(view.eye);
    this.lastView.copy(viewMatrix);
    const far2 = view.distance * view.distance;
    // When every chunk is settled as a whole and as before, the buffers already hold the answer.
    let same = !dirty;
    for (const chunk of this.chunks) {
      if (chunk.stale) this.pack(chunk);
      const drawn = this.judge(chunk, view, far2);
      if (drawn !== chunk.drawn || drawn === Drawn.Mixed) same = false;
      chunk.drawn = drawn;
    }
    if (same) return;
    for (const m of this.meshes.values()) {
      m.near.count = m.far.count = m.crown.count = 0;
      if (m.bare) m.bare.count = 0;
    }
    this.counts = { near: 0, far: 0, hidden: 0 };
    for (const chunk of this.chunks) {
      if (chunk.drawn === Drawn.Hidden) this.counts.hidden += chunk.count;
      else if (chunk.drawn === Drawn.Mixed) this.drawMixed(chunk, view, far2);
      else {
        const near = chunk.drawn === Drawn.Near;
        for (const block of chunk.blocks) {
          const mesh = near ? block.meshes.near : block.meshes.far;
          mesh.instanceMatrix.array.set(block.matrices, mesh.count * 16);
          mesh.instanceColor!.array.set(block.colors, mesh.count * 3);
          mesh.count += block.plants.length;
          this.counts[near ? 'near' : 'far'] += block.plants.length;
        }
        for (const p of chunk.charred) this.drawCharred(p);
      }
    }
    for (const pair of this.meshes.values())
      for (const m of [pair.near, pair.far, pair.bare, pair.crown]) {
        if (!m) continue;
        // An empty InstancedMesh still costs a draw call.
        m.visible = m.count > 0;
        if (!m.count) continue;
        // Only the part in use goes to the GPU.
        upload(m.instanceMatrix, m.count);
        if (m.instanceColor) upload(m.instanceColor, m.count);
      }
  }

  /** Looks at a chunk as a whole: agrees with what the per-plant tests would say of every plant in it. */
  private judge(chunk: Chunk, view: FoliageView, far2: number): Drawn {
    const { min, max } = chunk.box;
    let whole = true;
    for (const { normal: n, constant } of view.frustum.planes) {
      // The corners of the box furthest along the plane's normal and furthest against it.
      const front = n.x * (n.x > 0 ? max.x : min.x) + n.y * (n.y > 0 ? max.y : min.y) + n.z * (n.z > 0 ? max.z : min.z) + constant;
      if (front < -chunk.reach) return Drawn.Hidden;
      const back = n.x * (n.x > 0 ? min.x : max.x) + n.y * (n.y > 0 ? min.y : max.y) + n.z * (n.z > 0 ? min.z : max.z) + constant;
      if (back < 0) whole = false;
    }
    if (!whole) return Drawn.Mixed;
    const { x, y, z } = view.eye;
    const closest = Math.max(min.x - x, 0, x - max.x) ** 2 + Math.max(min.y - y, 0, y - max.y) ** 2 + Math.max(min.z - z, 0, z - max.z) ** 2;
    if (closest >= far2) return Drawn.Far;
    const furthest = Math.max(x - min.x, max.x - x) ** 2 + Math.max(y - min.y, max.y - y) ** 2 + Math.max(z - min.z, max.z - z) ** 2;
    return furthest < far2 ? Drawn.Near : Drawn.Mixed;
  }

  /** The plants of a chunk on the edge of the view or of the detail distance, one by one. */
  private drawMixed(chunk: Chunk, view: FoliageView, far2: number): void {
    const sphere = this.sphere;
    for (const block of chunk.blocks) {
      const { plants, matrices, colors, meshes } = block;
      for (let i = 0; i < plants.length; i++) {
        const p = plants[i];
        sphere.set(p.centre, p.radius + SHADOW_MARGIN);
        if (!view.frustum.intersectsSphere(sphere)) {
          this.counts.hidden++;
          continue;
        }
        const near = p.centre.distanceToSquared(view.eye) < far2;
        const mesh = near ? meshes.near : meshes.far;
        const to = mesh.instanceMatrix.array;
        for (let k = 0, at = mesh.count * 16; k < 16; k++) to[at + k] = matrices[i * 16 + k];
        const tint = mesh.instanceColor!.array;
        for (let k = 0, at = mesh.count * 3; k < 3; k++) tint[at + k] = colors[i * 3 + k];
        mesh.count++;
        this.counts[near ? 'near' : 'far']++;
      }
    }
    for (const p of chunk.charred) {
      sphere.set(p.centre, p.radius + SHADOW_MARGIN);
      if (view.frustum.intersectsSphere(sphere)) this.drawCharred(p);
      else this.counts.hidden++;
    }
  }

  /** A burning or burnt plant: charred wood, and the crown while it burns: darker and smaller as it goes. */
  private drawCharred(p: Plant): void {
    const meshes = this.meshes.get(`${p.species}-${p.variant}`)!;
    const b = this.settings.burn;
    const char = new THREE.Color();
    if (meshes.bare) {
      meshes.bare.setMatrixAt(meshes.bare.count, p.matrix);
      meshes.bare.setColorAt(meshes.bare.count++, char.copy(p.color).multiplyScalar(b.char));
    }
    if (p.burning !== undefined) {
      const t = p.burning / b.time;
      const c = this.shapes[p.species][p.variant].crownCentre;
      const k = Math.max(0.02, 1 - t);
      const crownMatrix = new THREE.Matrix4().makeTranslation(c.x, c.y, c.z).multiply(new THREE.Matrix4().makeScale(k, k, k)).multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z)).premultiply(p.matrix);
      meshes.crown.setMatrixAt(meshes.crown.count, crownMatrix);
      meshes.crown.setColorAt(meshes.crown.count++, char.copy(p.color).multiplyScalar(1 - (1 - b.char) * Math.min(1, t / b.charring)));
    }
    this.counts.near++;
  }

  /**
   * The plants' town shadow: every plant that stands, whole (its far shape) or as charred wood,
   * whether in view or not. On the town shadow layer only, so only that shadow map draws it.
   */
  private syncTownShadow(): void {
    if (!this.townShadowDirty) return;
    this.townShadowDirty = false;
    for (const m of this.townShadow) {
      this.group.remove(m);
      m.dispose();
    }
    this.townShadow = [];
    const byShape = new Map<THREE.BufferGeometry, THREE.Matrix4[]>();
    for (const p of this.plants) {
      if (p.gone) continue;
      const shape = this.shapes[p.species][p.variant];
      const geo = p.burnt ? shape.bare : shape.far;
      if (!geo) continue;
      (byShape.get(geo) ?? byShape.set(geo, []).get(geo)!).push(p.matrix);
    }
    for (const [geo, matrices] of byShape) {
      const m = new THREE.InstancedMesh(geo, this.material, matrices.length);
      m.name = 'plants-town-shadow';
      matrices.forEach((x, i) => m.setMatrixAt(i, x));
      m.castShadow = true;
      m.frustumCulled = false;
      m.layers.set(TOWN_SHADOW_LAYER);
      this.group.add(m);
      this.townShadow.push(m);
    }
    this.shadowVersion++;
  }

  /**
   * An explosion at `at` (each reach in m): bushes within `bushes` are blown away; trees within
   * `fell` are felled (the caller breaks them up with `fell`); trees and bushes within `burn` catch
   * fire; trees within `leaves` lose some leaves.
   */
  blast(at: THREE.Vector3, r: { bushes: number; fell: number; burn: number; leaves: number }): { blown: Plant[]; felled: Plant[]; lit: Plant[]; shaken: Plant[] } {
    const widest = Math.max(r.bushes, r.fell, r.burn, r.leaves);
    const near = (p: Plant, reach: number) => !p.gone && Math.hypot(p.x - at.x, p.z - at.z) <= reach && at.y - p.y < p.radius * 2 + reach;
    // The plants the index has within the widest reach, in list order: each pass below takes its own
    // (`near`, the same test as ever) from these. Nothing is ever un-gone, so none is missed.
    const ids = this.index!.queryRadius(at.x, at.z, widest, this.nearby);
    if (this.world.spatialAudit.on) this.world.checkSpatial(ids, this.plants.length, (id) => !this.plants[id].gone && Math.hypot(this.plants[id].x - at.x, this.plants[id].z - at.z) <= widest);
    const plants = ids.map((id) => this.plants[id]);
    const blown = plants.filter((p) => p.species === 'bush' && near(p, r.bushes));
    for (const p of blown) {
      p.gone = true;
      this.stopBurning(p);
    }
    const felled = plants.filter((p) => p.species === 'tree' && near(p, r.fell));
    for (const p of felled) {
      p.gone = true;
      this.stopBurning(p);
    }
    const lit = plants.filter((p) => near(p, r.burn) && p.burning === undefined && !p.burnt);
    for (const p of lit) {
      p.burning = 0;
      this.burning.push(p);
      this.fireRegistry?.ignite({ kind: p.species, id: p.id }, this.crownPosition(p), () => {
        this.stopBurning(p);
        this.townShadowDirty = true;
      });
      this.world.sound.emit('ignite', p.x, p.y + p.radius, p.z);
    }
    const shaken = plants.filter((p) => p.species === 'tree' && near(p, r.leaves) && !lit.includes(p));
    // Draw anew, though the camera has not moved.
    for (const p of [...blown, ...felled, ...lit]) this.changed(p);
    if (blown.length || felled.length) this.townShadowDirty = true;
    return { blown, felled, lit, shaken };
  }

  /** A felled tree in pieces (fell.ts); its trunk is no longer in the way. */
  fell(p: Plant): TreePiece[] {
    this.felled++;
    if (p.trunkCollider !== undefined) {
      this.world.physics.removeCollider(this.world.physics.getCollider(p.trunkCollider), false);
      this.trunks.delete(p.trunkCollider);
      p.trunkCollider = undefined;
    }
    this.stopBurning(p);
    return fellPieces(this.shapes[p.species][p.variant], p.matrix, p.color, this.fellRng, this.settings.fell, this.settings.leaves);
  }

  private crownPosition(p: Plant): THREE.Vector3 {
    return this.shapes[p.species][p.variant].crownCentre.clone().applyMatrix4(p.matrix);
  }

  private stopBurning(p: Plant, index = this.burning.indexOf(p)): void {
    if (index < 0) return;
    this.burning.splice(index, 1);
    p.burning = undefined;
    this.changed(p);
    this.fireRegistry?.remove({ kind: p.species, id: p.id });
  }

  /** Crowns that burn now: where their middle is, how big, and how far along (0…1). */
  fires(): { at: THREE.Vector3; radius: number; share: number }[] {
    return this.burning.map((p) => {
      const shape = this.shapes[p.species][p.variant];
      const share = p.burning! / this.settings.burn.time;
      return { at: this.crownPosition(p), radius: shape.radius * p.scale * 0.7 * (1 - share), share };
    });
  }

  update(dt: number): void {
    for (let i = this.burning.length - 1; i >= 0; i--) {
      const p = this.burning[i];
      p.burning! += dt;
      if (p.burning! < this.settings.burn.time) continue;
      // Burnt: a tree keeps its charred wood, a bush is gone.
      this.stopBurning(p, i);
      p.burnt = true;
      if (p.species === 'bush') p.gone = true;
      this.burnt++;
      this.townShadowDirty = true;
    }
  }

  /** A bullet that hits a trunk hit a `tree` (for the pistol). */
  resolve(collider: number): { target: string; sound: 'hitWood' } | null {
    return this.trunks.has(collider) ? { target: 'tree', sound: 'hitWood' } : null;
  }

  snapshot() {
    return {
      trees: this.planted.tree,
      bushes: this.planted.bush,
      /** Plants refused because a species reached its maximum. */
      skipped: this.skipped,
      /** Trees felled, crowns burning now and burnt out. */
      felled: this.felled,
      burning: this.burning.length,
      burnt: this.burnt,
      drawn: { ...this.counts },
    };
  }

  dispose(world: World): void {
    world.scene.remove(this.group);
    for (const pair of this.meshes.values()) for (const m of [pair.near, pair.far, pair.bare, pair.crown]) m?.dispose();
    for (const m of this.townShadow) m.dispose();
    this.material.dispose();
  }
}
