import type { IncidentRegistry } from '../incidents/registry';
import type { BicyclesModule } from '../bicycles/bicyclesModule';
import * as THREE from 'three';
import type { BuildingsModule, Blown } from '../buildings/buildingsModule';
import type { DetailSettings } from '../core/detail';
import { round } from '../core/math';
import type { GameModule } from '../core/module';
import type { Rng } from '../core/rng';
import type { World } from '../core/world';
import type { FoliageModule, Plant } from '../foliage/foliageModule';
import { blastEffect, canBeWounded } from '../people/damage';
import type { GoreModule } from '../people/gore';
import type { PeopleModule, Person } from '../people/people';
import { peopleSettings, type PeopleSettings } from '../people/settings';
import type { PlayerModule } from '../player/player';
import type { GunModule } from '../weapon/gun';
import { Fireball } from './fireball';
import { Particles } from './particles';
import { Scatter } from './scatter';
import { blastSettings, type BlastSettings } from './settings';

/** Room for the most any detail level allows. */
const MAX_REMAINS = 30000;
const MAX_RUBBLE = 5000;
const MAX_GLOW = 3000;
const MAX_SOFT = 9000;
const MAX_BALLS = 600;
const MAX_SCORCH = 250;
/** Size (m) of the cells in which gone building parts are noted, for what lay on them. */
const GONE_CELL = 2;
/** People this much further than the widest radius are looked at too: they move meanwhile. */
const SPARE = 1;

export interface Explosion {
  point: THREE.Vector3;
  /** Out of what was hit. */
  normal: THREE.Vector3;
  /** The collider that was hit, or null (a person, the air). */
  collider: number | null;
  /** How much bigger than an ordinary blast: reach, hole, fireball, flash and shake (default 1). */
  scale?: number;
}

/** A shockwave on its way: what it has still to reach, nearest first. */
interface Wave {
  origin: THREE.Vector3;
  from: THREE.Vector3;
  age: number;
  people: { person: Person; distance: number }[];
  panes: ReturnType<BuildingsModule['panesWithin']>;
  bicycles: ReturnType<BicyclesModule['blastTargets']>;
}

interface Shake {
  age: number;
  strength: number;
}

/**
 * Explosions: what a rocket does when it arrives. The hole, the scorch and the bushes are at once;
 * people and windows are reached by a shockwave over the next steps (damage rules in
 * people/damage.ts). Also the fire and smoke, what is thrown about, and the camera shake. Add it
 * after everything it blows up.
 */
export class BlastModule implements GameModule {
  readonly id = 'blast';
  settings!: BlastSettings;
  private peopleSettings!: PeopleSettings;
  private readonly group = new THREE.Group();
  private rng!: Rng;
  private groundFireRng!: Rng;
  private world!: World;
  private glow!: Particles;
  private soft!: Particles;
  private fireball!: Fireball;
  private remains!: Scatter;
  private rubble!: Scatter;
  private scorch!: THREE.InstancedMesh;
  private scorches = 0;
  private maxScorches = 60;
  private light!: THREE.PointLight;
  private flash = Infinity;
  private flashFrom = new THREE.Vector3();
  private waves: Wave[] = [];
  /** This module's explosion incidents still going (`IncidentRegistry`). */
  private incidents: number[] = [];
  private shakes: Shake[] = [];
  /** Who rubble now in the air may fly into. */
  private bystanders: { people: Person[]; from: THREE.Vector3 } = { people: [], from: new THREE.Vector3() };
  private explosions = 0;
  /** People crushed by parts of buildings. */
  private crushed = 0;
  /** Where parts of buildings went this step (cells of GONE_CELL m): what lay on them comes down. */
  private gone = new Set<string>();
  private obliterated = 0;
  /** Reused lists of what the index found near a blast (`core/spatial.ts`). */
  private readonly near: number[] = [];

  constructor(
    private readonly people: PeopleModule,
    private readonly player: PlayerModule,
    private readonly buildings: BuildingsModule,
    private readonly foliage: FoliageModule,
    private readonly gore: GoreModule,
    private readonly guns: readonly GunModule[],
    private readonly fires?: IncidentRegistry,
    private readonly bicycles?: BicyclesModule,
  ) {}

  /** Others that react to an explosion (cars stop). */
  readonly onExplode: ((at: THREE.Vector3, scale: number) => void)[] = [];

  init(world: World): void {
    this.world = world;
    this.settings = blastSettings(world.city);
    this.peopleSettings = peopleSettings(world.city);
    this.rng = world.rng.fork('blast');
    this.groundFireRng = world.rng.fork('ground-fire-visuals');
    this.group.name = 'blast';
    const glow = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const soft = new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 1 });
    this.glow = new Particles(this.group, 'blast-fire', glow, MAX_GLOW);
    this.soft = new Particles(this.group, 'blast-smoke', soft, MAX_SOFT);
    this.fireball = new Fireball(this.group, this.settings.fireball, world.rng.fork('fireball'), { fire: (p) => this.glow.emit(p), smoke: (p) => this.soft.emit(p) }, MAX_BALLS);

    // A chunk of a person: one face the colour they showed, the other three red and dark red.
    const corners = [
      [0, 0.55, 0],
      [-0.55, -0.35, 0.35],
      [0.55, -0.35, 0.35],
      [0, -0.3, -0.55],
    ].map((c) => new THREE.Vector3(...(c as [number, number, number])));
    const faces = (list: number[][], colors?: number[]) => {
      const geo = new THREE.BufferGeometry().setFromPoints(list.flatMap((f) => f.map((i) => corners[i])));
      if (colors) {
        const c = new THREE.Color();
        geo.setAttribute('color', new THREE.Float32BufferAttribute(colors.flatMap((hex) => [0, 1, 2].flatMap(() => c.set(hex).toArray())), 3));
      }
      geo.computeVertexNormals();
      return geo;
    };
    const [red, dark] = this.settings.remains.inside;
    const flesh = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ flatShading: true, roughness: 0.6, ...o });
    this.remains = new Scatter(
      this.group,
      'blast-remains',
      [
        { geometry: faces([[0, 1, 2]]), material: flesh({ color: 0xffffff }), tinted: true },
        { geometry: faces([[0, 2, 3], [0, 3, 1], [1, 3, 2]], [red, dark, red]), material: flesh({ vertexColors: true }), tinted: false },
      ],
      MAX_REMAINS,
      this.settings.bounceFrom,
    );
    this.rubble = new Scatter(this.group, 'blast-rubble', [{ geometry: chunkOfWall(), material: new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 0.92 }), tinted: true }], MAX_RUBBLE, this.settings.bounceFrom);

    this.scorch = new THREE.InstancedMesh(
      raggedDisc(),
      new THREE.MeshStandardMaterial({ color: this.settings.scorch.color, roughness: 1 }),
      MAX_SCORCH,
    );
    this.scorch.name = 'blast-scorch';
    this.scorch.count = 0;
    this.scorch.frustumCulled = false;
    this.scorch.receiveShadow = true;
    // Always in the scene, dark until needed: adding a light later would rebuild every shader.
    const { color, distance } = this.settings.flash;
    this.light = new THREE.PointLight(color, 0, distance);
    this.group.add(this.scorch, this.light);
    world.scene.add(this.group);
    this.buildings.onImpact = (at, size, speed) => this.landings.push({ at: at.clone(), size, speed });
    this.buildings.onPartGone = (at, radius) => {
      for (const gun of this.guns) gun.clearMarks(at, radius);
      // Rubble and chunks that lay on it come down (once per step, for all that went).
      for (let x = Math.floor((at.x - radius) / GONE_CELL); x <= Math.floor((at.x + radius) / GONE_CELL); x++)
        for (let z = Math.floor((at.z - radius) / GONE_CELL); z <= Math.floor((at.z + radius) / GONE_CELL); z++) this.gone.add(`${x},${z}`);
    };
  }

  applyDetail(detail: DetailSettings): void {
    this.remains.setLimit(detail.maxRemains);
    this.rubble.setLimit(detail.maxDebris);
    this.glow.setLimit(Math.min(MAX_GLOW, Math.ceil(detail.maxParticles / 4)));
    this.soft.setLimit(Math.min(MAX_SOFT, Math.ceil((detail.maxParticles * 3) / 4)));
    this.fireball.setLimit(Math.min(MAX_BALLS, Math.ceil(detail.maxParticles / 10)));
    this.maxScorches = Math.min(MAX_SCORCH, detail.maxMarks);
    this.scorches = Math.min(this.scorches, this.maxScorches);
    this.scorch.count = Math.min(this.scorch.count, this.maxScorches);
  }

  /** Smoke left behind something (a rocket's trail, its backblast). */
  smoke(at: THREE.Vector3, velocity: THREE.Vector3, size: number, life: number, color: number): void {
    this.soft.emit({ at, velocity, size, life, color, drag: 1.5 });
  }

  /** A flame (a burning car): glowing, rising and shrinking away. */
  flame(at: THREE.Vector3, velocity: THREE.Vector3, size: number, life: number, color: number): void {
    this.glow.emit({ at, velocity, drag: 1, life, size, grow: 0.3, color });
  }

  /**
   * An explosion of `scale` will come at `point` (give or take `spread` m): buildings it would break
   * up are broken up ahead, in the background, so the blast itself does not wait for that.
   */
  expect(point: THREE.Vector3, scale = 1, spread = 0): void {
    this.buildings.expectNear(point, this.settings.hole.radius * scale, spread);
  }

  explode({ point, normal, collider, scale = 1 }: Explosion): void {
    const s = this.settings;
    const id = String(++this.explosions);
    const origin = point.clone().addScaledVector(normal, s.sight);
    const centre = this.player.rigidBody.translation();
    const target = new THREE.Vector3(centre.x, centre.y, centre.z);
    const distance = target.distanceTo(point);
    if (this.player.health.enabled && distance < this.player.health.settings.blastRange * scale && !this.buildings.blocks(this.world, origin, target)) {
      this.player.health.hit('blast', id, distance / scale);
    }
    this.world.sound.emit('explosion', point.x, point.y, point.z);
    if (this.fires) {
      // As far as it does anything: the panic of people or the windows, whichever is wider.
      const radius = Math.max(...Object.values(s.people.radii), s.glass.radius) * scale;
      this.incidents.push(this.fires.report('explosion', id, point.x, point.z, radius, this.fires.incidentSettings.hold.explosion));
    }
    for (const listen of this.onExplode) listen(point, scale);
    this.damageSurroundings(point, normal, collider, scale);

    const reach = Math.max(...Object.values(s.people.radii)) * scale;
    // Only the people whose feet the index puts near the blast; the exact test is the same as ever.
    const ids = this.world.spatial.get('people').queryRadius(point.x, point.z, reach + SPARE, this.near);
    const inReach = (p: Person) => !p.away && !p.gone && Math.hypot(p.mesh.position.x - point.x, p.mesh.position.z - point.z) < reach + SPARE + p.look.height;
    if (this.world.spatialAudit.on) this.world.checkSpatial(ids, this.people.people.length, (id) => inReach(this.people.people[id]));
    const people = ids
      .map((id) => this.people.people[id])
      .filter(inReach)
      .map((person) => ({ person, distance: this.distanceTo(person, point) / scale }))
      .filter((x) => x.distance <= reach / scale)
      .sort((a, b) => a.distance - b.distance);
    const panes = this.buildings.panesWithin(point, s.glass.radius * scale).sort((a, b) => a.distance - b.distance);
    const from = this.player.position.clone();
    const bicycles = this.bicycles?.blastTargets(point, s.people.radii.gib,
      target => this.buildings.blocks(this.world, origin, target),
      rider => people.find(entry => entry.person === rider)?.distance) ?? [];
    this.waves.push({ origin, from, age: 0, people, panes, bicycles });
    // Rubble of an earlier blast may still be in the air: its bystanders stay.
    const earlier = this.rubble.flying.size ? this.bystanders.people : [];
    const near = people.map((x) => x.person).filter((p) => canBeWounded(p.kind));
    this.bystanders = { people: [...new Set([...earlier, ...near])], from: origin.clone() };

    this.effects(point, normal, scale);
  }

  /** What stands around: the wall that was hit (or one close by), the ground, the plants. */
  private damageSurroundings(point: THREE.Vector3, normal: THREE.Vector3, collider: number | null, scale = 1): void {
    const s = this.settings;
    void collider;
    const ground = this.groundUnder(point);
    const low = point.y - ground < 0.3;
    // Buildings in reach lose parts (buildings/wreck.ts): a wall hit, or one close to a hit on the ground.
    const blown = this.buildings.damage({ point, normal, radius: s.hole.radius * scale, power: s.hole.power * scale });
    if (blown) this.wreck(blown);
    if (low && normal.y > 0.7) this.scorchGround(point.x, ground, point.z);

    const { blown: bushes, shaken, felled } = this.foliage.blast(point, s.plants);
    for (const tree of felled) this.fell(tree, point);
    for (const p of [...bushes, ...shaken]) {
      const count = p.species === 'bush' ? s.plants.leavesPerTree / 2 : s.plants.leavesPerTree;
      for (let i = 0; i < count; i++) {
        const at = p.centre.clone().add(this.scattered(p.radius * 0.7));
        if (p.species === 'tree') at.y += p.radius * 0.5;
        const velocity = at.clone().sub(point).setY(0).normalize().multiplyScalar(this.rng.range(...s.plants.leafSpeed));
        velocity.y = this.rng.range(-0.5, 2);
        this.soft.emit({ at, velocity, gravity: -2, drag: 1, life: this.rng.range(...s.plants.leafLife), size: this.rng.range(...s.plants.leafSize), color: this.rng.pick(s.plants.leafBits), grow: 0.05 });
      }
    }
  }

  /** A tree close to the blast breaks up: its pieces are thrown and fall, and its leaves come down. */
  private fell(tree: Plant, from: THREE.Vector3): void {
    const s = this.settings.plants;
    const ground = this.groundUnder(new THREE.Vector3(tree.x, tree.y + 1, tree.z));
    this.world.sound.emit('treeBreak', tree.x, tree.y + 2, tree.z, tree.radius);
    for (const piece of this.foliage.fell(tree)) {
      const box = new THREE.Box3().setFromArray(piece.position);
      const middle = box.getCenter(new THREE.Vector3());
      const away = middle.clone().sub(from).setY(0);
      if (away.lengthSq() < 1e-6) away.set(1, 0, 0);
      // The higher, the harder it is thrown: the crown goes, the foot of the trunk tips over.
      const share = Math.min(1, (middle.y - tree.y) / Math.max(1, tree.radius * 2));
      const velocity = away.normalize().multiplyScalar(this.rng.range(...s.throw) * (0.3 + 0.7 * share));
      velocity.y = this.rng.range(...s.lift) * share;
      this.buildings.throwPiece(piece.position, piece.color, piece.trunk, velocity, this.scattered(piece.trunk ? 1.5 : 4));
    }
    // Loose leaves, drifting down from all over the crown, lying a while.
    for (let i = 0; i < s.fallingLeaves; i++) {
      const at = tree.centre.clone().add(this.scattered(tree.radius * 0.8));
      at.y = Math.max(at.y, tree.y + 1);
      const away = at.clone().sub(from).setY(0).normalize().multiplyScalar(this.rng.range(...s.leafSpeed));
      this.soft.emit({
        at,
        velocity: away.setY(this.rng.range(0, 2)),
        gravity: -s.leafFall * 2,
        drag: 2,
        life: this.rng.range(...s.leafLie),
        delay: this.rng.range(0, 0.6),
        size: this.rng.range(...s.leafSize) * 1.3,
        grow: 0.03,
        start: 1,
        squash: 0.25,
        floor: ground + 0.03,
        color: this.rng.pick(s.leafBits),
      });
    }
  }

  /** Crowns on fire: flames, smoke and glowing leaves, fewer as they burn down. */
  private burn(dt: number): void {
    const f = this.settings.plants.fire;
    for (const fire of this.foliage.fires()) {
      const left = 1 - fire.share;
      const owed = (n: number) => {
        const x = n * left * dt;
        return Math.floor(x) + (this.rng.next() < x - Math.floor(x) ? 1 : 0);
      };
      const inside = () => fire.at.clone().add(this.scattered(Math.max(0.3, fire.radius)));
      for (let i = owed(f.flames); i > 0; i--)
        this.glow.emit({ at: inside(), velocity: new THREE.Vector3(this.rng.range(-0.3, 0.3), this.rng.range(...f.flameRise), this.rng.range(-0.3, 0.3)), drag: 1, life: this.rng.range(...f.flameLife), size: this.rng.range(...f.flameSize) * (0.4 + 0.6 * left), grow: 0.3, color: this.rng.pick(f.colors) });
      for (let i = owed(f.smoke); i > 0; i--)
        this.soft.emit({ at: inside().add(new THREE.Vector3(0, fire.radius * 0.5, 0)), velocity: new THREE.Vector3(this.rng.range(-0.4, 0.4), this.rng.range(1.5, 3), this.rng.range(-0.4, 0.4)), gravity: 0.5, drag: 0.4, life: this.rng.range(...f.smokeLife), size: this.rng.range(...f.smokeSize), start: 0.3, grow: 0.5, color: this.rng.pick(f.smokeColors) });
      for (let i = owed(f.embers); i > 0; i--) {
        const at = inside();
        this.glow.emit({ at, velocity: new THREE.Vector3(this.rng.range(-1, 1), this.rng.range(-0.5, 0.5), this.rng.range(-1, 1)), gravity: -1.5, drag: 1.5, life: this.rng.range(1.5, 3), size: this.rng.range(0.06, 0.12), start: 1, grow: 0.05, squash: 0.3, floor: this.groundUnder(at) + 0.03, color: f.emberColor });
      }
    }
  }

  private burnGround(dt: number): void {
    if (!this.fires) return;
    const s = this.settings.groundFire;
    const rng = this.groundFireRng;
    for (const { position: p, strength } of this.fires.groundFires()) {
      if (!rng.chance(s.rate * strength * dt)) continue;
      const at = new THREE.Vector3(p.x + rng.range(-s.spread, s.spread), p.y, p.z + rng.range(-s.spread, s.spread));
      const up = new THREE.Vector3(0, s.rise, 0);
      this.flame(at, up, s.flameSize, s.flameLife, s.flameColor);
      if (rng.chance(s.smokeShare)) this.smoke(at, up, s.smokeSize, s.smokeLife, s.smokeColor);
    }
  }

  private groundUnder(at: THREE.Vector3): number {
    return this.people.casualties.groundAt(at.x, at.y, at.z);
  }

  /** Parts were blown off: `count` bits of small rubble come out with them, and old bullet marks go. */
  wreck({ centre, normal, radius, removed }: Blown, count = this.settings.rubble.perHole): void {
    const s = this.settings.rubble;
    for (const gun of this.guns) gun.clearMarks(centre, radius * 1.3);
    const total = removed.reduce((sum, r) => sum + r.area, 0);
    for (let i = 0; i < count; i++) {
      // From the parts that went, in their colours, by their size.
      let pick = this.rng.range(0, total);
      const from = removed.find((r) => (pick -= r.area) <= 0) ?? removed[0];
      const at = from.point.clone().add(this.scattered(0.4)).addScaledVector(normal, 0.2);
      const velocity = normal.clone().multiplyScalar(this.rng.range(...s.speed));
      velocity.add(this.scattered(1.5));
      velocity.y += this.rng.range(...s.lift);
      const size = this.rng.range(...s.size);
      this.throwPiece(this.rubble, at, velocity, new THREE.Vector3(size, size * this.rng.range(0.4, 0.8), size * this.rng.range(0.6, 1)), from.color.clone());
    }
  }

  /**
   * Building parts landed this step: dust where they hit hard, and who is under them is crushed
   * (children only run). Looked at once per step, for all of them.
   */
  private landings: { at: THREE.Vector3; size: number; speed: number }[] = [];

  private crush(): void {
    const s = this.settings.collapse;
    if (!this.landings.length) return;
    const list = this.landings;
    this.landings = [];
    // Dust: the biggest few.
    list.sort((a, b) => b.size * (b.speed + 1) - a.size * (a.speed + 1));
    for (const l of list.slice(0, s.dustPerStep)) {
      if (l.speed < s.dustFrom && l.size < s.dustSize) continue;
      const ground = this.groundUnder(l.at);
      for (let i = 0; i < s.dustPuffs; i++) {
        const a = this.rng.range(0, Math.PI * 2);
        const speed = this.rng.range(1, 3) * Math.min(3, 1 + l.size / 3);
        this.soft.emit({
          at: new THREE.Vector3(l.at.x, Math.min(l.at.y, ground + 1), l.at.z),
          velocity: new THREE.Vector3(Math.cos(a) * speed, this.rng.range(0.3, 1.2), Math.sin(a) * speed),
          drag: 0.8,
          gravity: 0.2,
          life: this.rng.range(...s.dustLife),
          size: this.rng.range(...s.dustSize2) * Math.min(1.8, 0.6 + l.size / 3),
          start: 0.2,
          grow: 0.5,
          color: s.dustColor,
        });
      }
    }
    // Crushed: anyone close under a part that lands fast enough.
    const hard = list.filter((l) => l.speed >= s.crushSpeed || l.size > s.crushSize);
    if (!hard.length) return;
    const cell = 4;
    const key = (x: number, z: number) => (x + 32768) * 65536 + (z + 32768);
    const grid = new Map<number, typeof hard>();
    // Only people near where something landed are looked at.
    let x0 = Infinity;
    let x1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    for (const l of hard) {
      const k = key(Math.floor(l.at.x / cell), Math.floor(l.at.z / cell));
      (grid.get(k) ?? grid.set(k, []).get(k)!).push(l);
      x0 = Math.min(x0, l.at.x);
      x1 = Math.max(x1, l.at.x);
      z0 = Math.min(z0, l.at.z);
      z1 = Math.max(z1, l.at.z);
    }
    const margin = cell * 2;
    const inBox = (position: THREE.Vector3) => position.x >= x0 - margin && position.x <= x1 + margin && position.z >= z0 - margin && position.z <= z1 + margin;
    // Only the people the index has inside the box (in list order, as before).
    const ids = this.world.spatial.get('people').queryBounds(x0 - margin, z0 - margin, x1 + margin, z1 + margin, this.near);
    if (this.world.spatialAudit.on) this.world.checkSpatial(ids, this.people.people.length, (id) => {
      const q = this.people.people[id];
      return !q.away && !q.gone && inBox(q.mesh.position);
    });
    for (const id of ids) {
      const person = this.people.people[id];
      const { position } = person.mesh;
      if (!inBox(position)) continue;
      if (person.away || person.gone) continue;
      const cx = Math.floor(position.x / cell);
      const cz = Math.floor(position.z / cell);
      let hit: (typeof hard)[number] | null = null;
      for (let x = cx - 1; x <= cx + 1 && !hit; x++)
        for (let z = cz - 1; z <= cz + 1 && !hit; z++)
          for (const l of grid.get(key(x, z)) ?? []) {
            const reach = Math.max(0.6, l.size * 0.6);
            if (Math.hypot(l.at.x - position.x, l.at.z - position.z) < reach && l.at.y < position.y + person.look.height + reach) {
              hit = l;
              break;
            }
          }
      if (!hit) continue;
      const action = this.people.casualties.all.get(person)?.action;
      if (action === 'dead' || action === 'die') continue;
      if (!canBeWounded(person.kind)) {
        this.people.casualties.panic(person, hit.at, this.rng.range(-Math.PI, Math.PI), this.settings.people);
        continue;
      }
      this.crushed++;
      this.people.strike(person, 'head', new THREE.Vector3(position.x, position.y + person.look.height, position.z), new THREE.Vector3(0, -1, 0), hit.at, this.settings.people.blood.rubble);
    }
  }

  private scorchGround(x: number, ground: number, z: number): void {
    const s = this.settings.scorch;
    const slot = this.scorches++ % Math.max(1, this.maxScorches);
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.rng.range(0, Math.PI * 2));
    const size = new THREE.Vector3(s.radius * this.rng.range(0.85, 1.15), 1, s.radius * this.rng.range(0.65, 0.95));
    this.scorch.setMatrixAt(slot, new THREE.Matrix4().compose(new THREE.Vector3(x, ground + 0.016 + (slot % 5) * 0.0007, z), turn, size));
    this.scorch.count = Math.min(this.scorches, this.maxScorches);
    this.scorch.instanceMatrix.needsUpdate = true;
    const soil = new THREE.Color(this.settings.scorch.color);
    for (let i = 0; i < this.settings.rubble.perGround; i++) {
      const a = this.rng.range(0, Math.PI * 2);
      const velocity = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(this.rng.range(...this.settings.rubble.soilSpeed));
      velocity.y = this.rng.range(...this.settings.rubble.soilLift);
      const size = this.rng.range(...this.settings.rubble.soilSize);
      this.throwPiece(this.rubble, new THREE.Vector3(x, ground + 0.1, z), velocity, new THREE.Vector3(size, size * 0.6, size), soil.clone(), false);
    }
  }

  private scattered(most: number): THREE.Vector3 {
    return new THREE.Vector3(this.rng.range(-most, most), this.rng.range(-most, most), this.rng.range(-most, most));
  }

  /** Send a piece flying, to land on what is below its landing spot and to stop at walls. */
  private throwPiece(into: Scatter, at: THREE.Vector3, velocity: THREE.Vector3, size: THREE.Vector3, color: THREE.Color, harmful = true): void {
    const g = 9.81;
    const speed = Math.hypot(velocity.x, velocity.z);
    const height = Math.max(0, at.y);
    const time = (velocity.y + Math.sqrt(velocity.y * velocity.y + 2 * g * height)) / g;
    let room = Infinity;
    if (speed > 0.1) {
      const to = new THREE.Vector3(at.x + (velocity.x / speed) * speed * time, at.y, at.z + (velocity.z / speed) * speed * time);
      const wall = this.buildings.wallAlong(this.world, at, to);
      if (wall !== null) room = Math.max(0, wall - size.x / 2);
    }
    const far = Math.min(room, speed * time);
    const k = speed > 0.1 ? far / speed : 0;
    const floor = this.people.casualties.groundAt(at.x + velocity.x * k, at.y, at.z + velocity.z * k);
    const turn = () => this.rng.range(0, Math.PI * 2);
    into.add({
      at,
      velocity,
      size,
      color,
      floor,
      room,
      rotation: new THREE.Euler(turn(), turn(), turn()),
      spin: this.scattered(10),
      harmful,
    });
  }

  /** From a point to the nearest part of someone: standing, the line from feet to head. */
  private distanceTo(person: Person, point: THREE.Vector3): number {
    const c = this.people.casualties.all.get(person);
    const { position } = person.mesh;
    if (c && (c.action === 'dead' || c.action === 'die' || c.action === 'crawl' || c.action === 'fall')) {
      const mesh = this.people.posed(person);
      return (mesh.getObjectByName('torso') ?? mesh).getWorldPosition(new THREE.Vector3()).distanceTo(point);
    }
    const y = THREE.MathUtils.clamp(point.y, position.y, position.y + person.look.height);
    return Math.hypot(position.x - point.x, y - point.y, position.z - point.z);
  }

  /** The wave reaches someone. */
  private reach(wave: Wave, person: Person, distance: number): void {
    const s = this.settings.people;
    if (person.away || person.gone) return;
    const { position } = person.mesh;
    const chest = new THREE.Vector3(position.x, position.y + person.look.height * 0.6, position.z);
    const shielded = this.buildings.blocks(this.world, wave.origin, chest);
    const effect = blastEffect(distance, s.radii, person.kind, shielded);
    if (effect === 'gib') this.blowUp(person, wave.origin);
    else if (effect === 'dismember' || effect === 'knockdown') this.people.blast(person, effect, wave.origin, s);
    else if (effect === 'panic') {
      // Half know where it came from and run from you; the others just run.
      const heading = this.rng.chance(s.awayShare) ? Math.atan2(-(position.x - wave.from.x), -(position.z - wave.from.z)) : this.rng.range(-Math.PI, Math.PI);
      this.people.casualties.panic(person, wave.origin, heading, s);
    }
  }

  /** Nothing left but chunks, the colours of what they wore. */
  private blowUp(person: Person, origin: THREE.Vector3): void {
    const s = this.settings.remains;
    const parts: { at: THREE.Vector3; color: THREE.Color; weight: number }[] = [];
    this.people.posed(person).traverse((o) => {
      const part = o as THREE.Mesh;
      if (!part.isMesh || part.name === 'wound' || part.name === 'stump') return;
      const color = (part.material as THREE.MeshStandardMaterial).color;
      // Roomier parts give more chunks.
      const weight = Math.cbrt(Math.abs(part.scale.x * part.scale.y * part.scale.z)) ** 2;
      parts.push({ at: part.getWorldPosition(new THREE.Vector3()), color, weight });
    });
    this.people.casualties.obliterate(person, origin);
    this.people.batches.redraw(person);
    this.obliterated++;
    const total = parts.reduce((sum, p) => sum + p.weight, 0);
    const { position } = person.mesh;
    for (let i = 0; i < s.perPerson; i++) {
      let pick = this.rng.range(0, total);
      const part = parts.find((p) => (pick -= p.weight) <= 0) ?? parts[0];
      const at = part.at.clone().add(this.scattered(0.12));
      const velocity = at.clone().sub(origin).add(this.scattered(0.5)).normalize().multiplyScalar(this.rng.range(...s.speed));
      velocity.y = Math.abs(velocity.y) * 0.5 + this.rng.range(...s.lift);
      const size = this.rng.range(...s.size);
      this.throwPiece(this.remains, at, velocity, new THREE.Vector3(size, size * this.rng.range(0.6, 1.1), size), part.color.clone(), false);
    }
    const middle = new THREE.Vector3(position.x, position.y + person.look.height / 2, position.z);
    for (let i = 0; i < 3; i++) this.gore.burst(middle, new THREE.Vector3(0, 1, 0), this.peopleSettings.impact.burst.head, this.peopleSettings.impact);
    for (let i = 0; i < s.splats; i++) {
      const x = position.x + this.rng.range(-s.spread, s.spread);
      const z = position.z + this.rng.range(-s.spread, s.spread);
      this.gore.splat(x, this.people.casualties.groundAt(x, position.y + 0.5, z), z, this.rng.range(...s.splatSize));
    }
  }

  /** The fireball and its smoke, sparks, the ring of dust, the flash and the shake. */
  private effects(point: THREE.Vector3, normal: THREE.Vector3, scale = 1): void {
    const s = this.settings;
    const { sparks, dust } = s;
    // A little out of what was hit.
    const centre = point.clone().addScaledVector(normal, 0.3);
    const ground = this.groundUnder(point);
    this.fireball.burst(centre, normal, ground, scale);
    for (let i = 0; i < sparks.count * Math.min(scale, 3); i++) {
      const way = this.scattered(1).normalize();
      if (way.dot(normal) < 0) way.reflect(normal);
      this.glow.emit({ at: centre.clone(), velocity: way.multiplyScalar(this.rng.range(...sparks.speed) * Math.sqrt(scale)), gravity: -9.81, drag: 1, life: this.rng.range(...sparks.life), size: this.rng.range(...sparks.size), color: sparks.color, grow: 0.05 });
    }
    if (point.y - ground < dust.height)
      for (let i = 0; i < dust.puffs; i++) {
        const a = ((i + this.rng.range(-0.3, 0.3)) / dust.puffs) * Math.PI * 2;
        const life = this.rng.range(...dust.life);
        // Rolls out fast and brakes, so it comes to rest about `radius` out.
        const speed = this.rng.range(0.8, 1.3) * s.wave;
        this.soft.emit({
          at: new THREE.Vector3(point.x + Math.cos(a) * 0.5, ground + 0.3, point.z + Math.sin(a) * 0.5),
          velocity: new THREE.Vector3(Math.cos(a) * speed, 0.4, Math.sin(a) * speed),
          drag: speed / dust.radius,
          life,
          size: this.rng.range(...dust.size),
          start: 0.15,
          grow: 0.5,
          squash: dust.squash,
          color: dust.color,
        });
      }
    this.flashFrom.copy(centre).addScaledVector(normal, 0.5);
    this.light.position.copy(this.flashFrom);
    this.flash = 0;
    this.light.intensity = s.flash.intensity * scale;
    const strength = 1 - this.player.position.distanceTo(point) / (s.shake.range * scale);
    if (strength > 0) this.shakes.push({ age: 0, strength });
  }

  afterPhysics(dt: number): void {
    const s = this.settings;
    for (const wave of this.waves) {
      wave.age += dt;
      const radius = wave.age * s.wave;
      while (wave.people.length && wave.people[0].distance <= radius) {
        const { person, distance } = wave.people.shift()!;
        this.reach(wave, person, distance);
      }
      while (wave.bicycles.length && wave.bicycles[0].distance <= radius) wave.bicycles.shift()!.reach();
      while (wave.panes.length && wave.panes[0].distance <= radius) {
        const { pane } = wave.panes.shift()!;
        if (!pane.broken) this.buildings.breakPane(pane, pane.centre, wave.origin.clone().sub(pane.centre).negate(), { density: s.glass.density });
      }
    }
    this.waves = this.waves.filter((w) => w.people.length || w.panes.length || w.bicycles.length);

    this.hurtWithRubble();
    this.crush();
    if (this.gone.size) {
      const gone = this.gone;
      this.gone = new Set();
      const near = (x: number, z: number) => gone.has(`${Math.floor(x / GONE_CELL)},${Math.floor(z / GONE_CELL)}`);
      const floorAt = (x: number, y: number, z: number) => this.people.casualties.groundAt(x, y, z);
      this.rubble.unsettle(near, floorAt);
      this.remains.unsettle(near, floorAt);
    }
    this.burn(dt);
    this.burnGround(dt);
    this.remains.update(dt);
    this.rubble.update(dt);
    this.glow.update(dt);
    this.soft.update(dt);
    this.fireball.update(dt);

    if (this.flash < s.flash.time) {
      // A bright spike, then the glow of the fire, fading as it rises.
      const f = s.flash;
      this.flash += dt;
      const glow = f.glow * Math.max(0, 1 - this.flash / f.time);
      this.light.intensity = this.flash < f.time ? f.intensity * ((1 - f.glow) * Math.exp(-this.flash / f.spike) + glow) : 0;
      this.light.position.copy(this.flashFrom).y += f.rise * Math.min(1, this.flash / f.time);
    }
    for (const shake of this.shakes) shake.age += dt;
    this.shakes = this.shakes.filter((x) => x.age < s.shake.time);
    this.holdIncidents();
  }

  /** Explosions last while a wave is on its way or rubble flies, and `hold` after that. */
  private holdIncidents(): void {
    const fires = this.fires;
    if (!fires || !this.incidents.length) return;
    if (this.waves.length || this.rubble.flying.size || this.remains.flying.size)
      for (const id of this.incidents) fires.extend(id, fires.incidentSettings.hold.explosion);
    this.incidents = this.incidents.filter((id) => fires.has(id));
  }

  /** Wall rubble still flying fast hits who it flies into, once each. */
  private hurtWithRubble(): void {
    const s = this.settings.rubble;
    if (!this.rubble.flying.size) return;
    for (const piece of this.rubble.flying.values()) {
      if (!piece.harmful || piece.velocity.length() < s.hurtSpeed) continue;
      for (const person of this.bystanders.people) {
        if (person.gone || person.away) continue;
        const { position } = person.mesh;
        const up = piece.at.y - position.y;
        if (up < 0 || up > person.look.height || Math.hypot(piece.at.x - position.x, piece.at.z - position.z) > s.hurtReach) continue;
        // Someone down is not standing in this line.
        const action = this.people.casualties.all.get(person)?.action;
        if (action === 'fall' || action === 'crawl' || action === 'die' || action === 'dead') continue;
        piece.harmful = false;
        const zone = up > person.look.height * s.headFrom ? 'head' : 'torso';
        this.people.strike(person, zone, piece.at.clone(), piece.velocity.clone().normalize(), this.bystanders.from, this.settings.people.blood.rubble);
        break;
      }
    }
  }

  /** How the camera is shaken right now (radians), or null when still. */
  shake(): { pitch: number; yaw: number; roll: number } | null {
    const s = this.settings.shake;
    let pitch = 0;
    let yaw = 0;
    let roll = 0;
    for (const { age, strength } of this.shakes) {
      const a = s.angle * strength * (1 - age / s.time) ** 2;
      pitch += a * Math.sin(age * 47);
      yaw += a * 0.7 * Math.sin(age * 59 + 1);
      roll += a * 0.5 * Math.sin(age * 37 + 2);
    }
    return this.shakes.length ? { pitch, yaw, roll } : null;
  }

  snapshot() {
    return {
      explosions: this.explosions,
      /** People blown to pieces. */
      obliterated: this.obliterated,
      crushed: this.crushed,
      chunks: this.remains.count,
      rubble: this.rubble.count,
      /** Pieces still in the air. */
      flying: this.remains.flying.size + this.rubble.flying.size,
      particles: this.glow.count + this.soft.count + this.fireball.count,
      scorches: this.scorch.count,
      waves: this.waves.length,
      shaking: this.shakes.length > 0,
      flash: round(this.light.intensity, 1),
    };
  }

  dispose(world: World): void {
    world.scene.remove(this.group);
    this.glow.dispose();
    this.soft.dispose();
    this.fireball.dispose();
    this.remains.dispose();
    this.rubble.dispose();
    this.scorch.geometry.dispose();
    (this.scorch.material as THREE.Material).dispose();
    this.scorch.dispose();
  }
}

/** A flat disc with an uneven edge, 1 m in radius. */
function raggedDisc(): THREE.BufferGeometry {
  const geo = new THREE.CircleGeometry(1, 17).rotateX(-Math.PI / 2);
  const p = geo.getAttribute('position');
  for (let i = 1; i < p.count; i++) {
    // The last corner is the first again: go by the direction, so they stay together.
    const a = Math.atan2(p.getZ(i), p.getX(i));
    const k = 1 + 0.22 * Math.sin(a * 5) + 0.14 * Math.sin(a * 11 + 2);
    p.setXYZ(i, p.getX(i) * k, 0, p.getZ(i) * k);
  }
  return geo;
}

/** A knocked-about box, one metre across. */
function chunkOfWall(): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
  const p = geo.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    // Corners shared by faces move together.
    const k = (a: number) => 1 + 0.35 * Math.sin(p.getX(i) * 7 * a + p.getY(i) * 11 + p.getZ(i) * 17 * a);
    p.setXYZ(i, p.getX(i) * k(1), p.getY(i) * k(2), p.getZ(i) * k(3));
  }
  geo.deleteAttribute('uv');
  geo.computeVertexNormals();
  return geo;
}
