import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { GameModule } from '../core/module';
import { centroid, dist, type Point } from '../core/geometry2d';
import type { World } from '../core/world';
import type { FoliageModule } from '../foliage/foliageModule';
import type { Inventory } from '../game/inventory';
import type { PlayerModule } from '../player/player';
import { buildPistol } from '../weapon/pistolModel';
import { buildRifle } from '../weapon/rifleModel';
import { buildLauncher } from '../weapon/launcherModel';
import { WEAPONS, type Weapon } from '../weapon/weapon';
import { PALETTE } from '../world/palette';
import { KERB_HEIGHT, type RoadsModule } from '../world/roads/roadsModule';
import { outerSites, publicSites, type PickupSite } from './placement';
import { pickupSettings, type PickupSettings } from './settings';
import type { WeaponPickupSpec } from './spec';

interface Pickup {
  spec: WeaponPickupSpec;
  y: number;
  available: boolean;
  root: THREE.Group;
  model: THREE.Group;
  approach: { sidewalk: Point; street: Point } | null;
}

function modelFor(weapon: Weapon, settings: PickupSettings): THREE.Group {
  const { root } = weapon === 'pistol' ? buildPistol(0, 0) : weapon === 'rifle' ? buildRifle(0, 0) : buildLauncher(0, 0);
  root.getObjectByName('leftHand')?.removeFromParent();
  root.getObjectByName('rightHand')?.removeFromParent();
  root.getObjectByName('flash')?.removeFromParent();
  if (weapon === 'pistol') root.scale.setScalar(settings.pistolScale);
  // Clone the retained geometry so these display models own what they dispose.
  root.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      object.geometry = object.geometry.clone();
      object.castShadow = false;
    }
  });
  const centre = new THREE.Box3().setFromObject(root).getCenter(new THREE.Vector3());
  root.position.sub(centre);
  return new THREE.Group().add(root);
}

export class PickupsModule implements GameModule {
  readonly id = 'pickups';
  private readonly items = new Map<string, Pickup>();
  private settings!: PickupSettings;
  private ring!: THREE.RingGeometry;
  private marker!: Record<'ready' | 'locked', THREE.MeshBasicMaterial>;
  private elapsed = 0;
  hint: string | null = null;
  start: { x: number; z: number; facing: number } | null = null;

  constructor(
    private readonly inventory: Inventory,
    private readonly roads: RoadsModule,
    private readonly foliage: FoliageModule,
    private readonly player: PlayerModule,
    private readonly equip: (weapon: Weapon) => void,
    private readonly enabled: boolean,
  ) {}

  init(world: World): void {
    this.settings = pickupSettings(world.city);
    const town = this.roads.town;
    if (!this.enabled || (!town && !world.city.pickups?.length && !world.city.pickupStart)) return;

    // Populate Rapier's queries once with the static town, before adding people or traffic.
    const timestep = world.physics.timestep;
    world.physics.timestep = 0;
    world.physics.step();
    world.physics.timestep = timestep;
    const specs = new Map((world.city.pickups ?? []).map((spec) => [spec.weapon, spec]));
    const reserved = new Set([...specs.values()].map(({ id }) => id));
    const sites = town ? publicSites(town, this.settings) : [];
    const approaches = new Map<Weapon, PickupSite>();
    const place = (weapon: Weapon, point: Point, site?: PickupSite) => {
      let id = weapon as string;
      while (reserved.has(id)) id = `weapon-${id}`;
      reserved.add(id);
      specs.set(weapon, { kind: 'weapon', id, weapon, x: point[0], z: point[1] });
      if (site) approaches.set(weapon, site);
    };
    const clear = (site: PickupSite) => this.clearSite(world, site);
    if (!specs.has('pistol')) {
      const explicit = world.city.pickupStart;
      const square = town?.blocks.filter((block) => block.use === 'square')
        .sort((a, b) => Math.hypot(...centroid(a.inner)) - Math.hypot(...centroid(b.inner)))[0];
      const squares = sites.filter((site) => site.square && site.block === square?.id);
      squares.sort((a, b) => a.centreOffset! - b.centreOffset!);
      const central = [...sites].sort((a, b) => Math.hypot(...a.point) - Math.hypot(...b.point));
      if (explicit && !square) place('pistol', [explicit.x, explicit.z]);
      else {
        const site = squares.find(clear) ?? central.find(clear);
        if (!site) throw new Error('Pickups: no accessible location for the pistol');
        place('pistol', site.point, site);
        const [x, z] = dist(site.point, site.sidewalk) > this.settings.reach ? site.sidewalk : site.street;
        this.start = { x, z, facing: Math.atan2(site.point[0] - x, z - site.point[1]) * 180 / Math.PI };
      }
    }

    const pistol = specs.get('pistol')!;
    const missing = WEAPONS.filter((weapon) => !specs.has(weapon));
    if (missing.length) {
      const fixed = specs.get('rifle') ?? specs.get('launcher');
      const chosen = town && outerSites(sites, town.radius, [pistol.x, pistol.z], world.rng.fork('weapon-pickups'),
        this.settings, clear, fixed && [fixed.x, fixed.z]);
      if (!chosen) throw new Error(`Pickups: no accessible locations for ${missing.join(' and ')}`);
      missing.forEach((weapon, i) => place(weapon, chosen[i]!.point, chosen[i]));
    }

    const s = this.settings;
    this.ring = new THREE.RingGeometry(s.ringInner, s.ringOuter, s.ringSides).rotateX(-Math.PI / 2);
    this.marker = {
      ready: new THREE.MeshBasicMaterial({ color: PALETTE.pickup.ready }),
      locked: new THREE.MeshBasicMaterial({ color: PALETTE.pickup.locked }),
    };
    for (const weapon of WEAPONS) {
      const spec = specs.get(weapon)!;
      const y = this.surface(world, [spec.x, spec.z]);
      if (y === null || !this.free(world, [spec.x, spec.z], y)) throw new Error(`Pickups: blocked location for "${spec.id}"`);
      const root = new THREE.Group();
      root.name = `pickup:${spec.id}`;
      root.position.set(spec.x, y, spec.z);
      const model = modelFor(spec.weapon, s);
      model.position.y = s.floatHeight;
      const ring = new THREE.Mesh(this.ring, this.marker[this.inventory.canCollect(spec.weapon) ? 'ready' : 'locked']);
      ring.position.y = 0.02;
      root.add(model, ring);
      world.scene.add(root);
      const site = approaches.get(weapon);
      this.items.set(spec.id, { spec, y, available: true, root, model, approach: site ? { street: site.street, sidewalk: site.sidewalk } : null });
    }
  }

  private surface(world: World, point: Point): number | null {
    const ceiling = KERB_HEIGHT + 0.02;
    const ray = new RAPIER.Ray({ x: point[0], y: ceiling, z: point[1] }, { x: 0, y: -1, z: 0 });
    const hit = world.physics.castRay(ray, ceiling + 0.02, true, undefined, undefined, undefined, this.player.rigidBody);
    return hit ? ceiling - hit.timeOfImpact : null;
  }

  private free(world: World, point: Point, y: number): boolean {
    const { clearance, eyeHeight } = this.settings;
    if (Math.max(Math.abs(point[0]), Math.abs(point[1])) + clearance >= world.city.ground.size / 2) return false;
    const shape = new RAPIER.Cuboid(clearance, eyeHeight / 2, clearance);
    const centre = { x: point[0], y: y + eyeHeight / 2 + 0.02, z: point[1] };
    return !world.physics.intersectionWithShape(centre, { x: 0, y: 0, z: 0, w: 1 }, shape, undefined, undefined, undefined, this.player.rigidBody)
      && !this.foliage.plants.some((p) => Math.hypot(p.x - point[0], p.z - point[1]) < clearance + (p.species === 'bush' ? p.radius : 0));
  }

  private clearSite(world: World, { point, street, sidewalk }: PickupSite): boolean {
    const { clearance, eyeHeight, floatHeight } = this.settings;
    if (!this.free(world, point, KERB_HEIGHT) || !this.free(world, sidewalk, KERB_HEIGHT)) return false;
    const target = new THREE.Vector3(point[0], KERB_HEIGHT + floatHeight, point[1]);
    if (!this.visible(world, new THREE.Vector3(street[0], eyeHeight, street[1]), target)
      || !this.visible(world, new THREE.Vector3(sidewalk[0], KERB_HEIGHT + eyeHeight, sidewalk[1]), target)) return false;
    // Sweep standing room along both approach segments, just above the climbable kerb.
    const shape = new RAPIER.Cuboid(clearance, eyeHeight / 2, clearance);
    for (const [from, to] of [[street, sidewalk], [sidewalk, point]]) {
      const delta = { x: to[0] - from[0], y: 0, z: to[1] - from[1] };
      if (!delta.x && !delta.z) continue;
      const centre = { x: from[0], y: KERB_HEIGHT + eyeHeight / 2 + 0.02, z: from[1] };
      if (world.physics.castShape(centre, { x: 0, y: 0, z: 0, w: 1 }, delta, shape, 0, 1, true, undefined, undefined, undefined, this.player.rigidBody))
        return false;
      const segment = new THREE.Line3(new THREE.Vector3(from[0], 0, from[1]), new THREE.Vector3(to[0], 0, to[1]));
      const nearest = new THREE.Vector3();
      if (this.foliage.plants.some((p) => {
        if (p.species !== 'bush') return false;
        const at = new THREE.Vector3(p.x, 0, p.z);
        return segment.closestPointToPoint(at, true, nearest).distanceTo(at) < p.radius + clearance;
      })) return false;
    }
    return true;
  }

  private visible(world: World, from: THREE.Vector3, to: THREE.Vector3): boolean {
    const direction = to.clone().sub(from);
    const distance = direction.length();
    return !distance || !world.physics.castRay(new RAPIER.Ray(from, direction.normalize()), distance, true, undefined, undefined, undefined, this.player.rigidBody);
  }

  afterPhysics(dt: number, world: World): void {
    this.hint = null;
    if (!this.items.size) return;
    this.elapsed += dt;
    const s = this.settings;
    const { x, y, z } = this.player.position;
    for (const item of this.items.values()) {
      if (!item.available) continue;
      item.model.rotation.y = this.elapsed * s.spin;
      item.model.position.y = s.floatHeight + Math.sin(this.elapsed * s.bobRate) * s.bobHeight;
      const unlocked = this.inventory.canCollect(item.spec.weapon);
      (item.root.children[1] as THREE.Mesh).material = this.marker[unlocked ? 'ready' : 'locked'];
      if (Math.hypot(x - item.spec.x, z - item.spec.z) > s.reach || Math.abs(y - item.y) > s.heightTolerance) continue;
      const from = new THREE.Vector3(x, y + s.floatHeight, z);
      const to = new THREE.Vector3(item.spec.x, item.y + s.floatHeight, item.spec.z);
      if (!this.visible(world, from, to)) continue;
      if (this.inventory.collect(item.spec.weapon)) {
        this.remove(item);
        this.equip(item.spec.weapon);
        this.hint = null;
      } else {
        this.hint = 'Find the pistol first';
      }
    }
  }

  private remove(item: Pickup): void {
    item.available = false;
    item.root.removeFromParent();
  }

  settleWeapons(): void {
    for (const item of this.items.values()) if (item.available && this.inventory.canUse(item.spec.weapon)) this.remove(item);
    this.hint = null;
  }

  snapshot() {
    return [...this.items.values()].map(({ spec, y, available, approach }) => ({
      ...spec, y, available, locked: available && !this.inventory.canCollect(spec.weapon), approach,
    }));
  }

  dispose(): void {
    for (const item of this.items.values()) {
      item.root.removeFromParent();
      item.model.traverse((object) => {
        if (object instanceof THREE.Mesh) object.geometry.dispose();
      });
    }
    this.ring?.dispose();
    this.marker?.ready.dispose();
    this.marker?.locked.dispose();
    this.items.clear();
  }
}
