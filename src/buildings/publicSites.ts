import { breakSolid, type Solid } from './shatter';
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { dist } from '../core/geometry2d';
import { TOWN_SHADOW_LAYER } from '../core/layers';
import type { World } from '../core/world';
import { PALETTE } from '../world/palette';
import type { Blown, Damage } from './buildingsModule';
import { Mesher } from './model';
import type { LotPlan, PublicPartPlan, PublicSitePlan, PublicVolumePlan } from './plan';
import type { BuildingSettings } from './settings';

interface Fixture {
  plan: PublicPartPlan;
  mesh: Mesher;
  centre: THREE.Vector3;
  handles: number[];
  shots: number;
  /** Each volume as a closed convex solid, to break into chunks when it comes off. */
  solids: Solid[];
}

interface Rotor {
  mesh: THREE.Mesh;
  pivot: THREE.Vector3;
  axis: THREE.Vector3;
  angle: number;
  speed: number;
}

interface Site {
  rotor: Rotor | null;
  plan: PublicSitePlan;
  building: string | null;
  mesh: THREE.Mesh;
  parts: Fixture[];
}

type ThrowPiece = (position: Float32Array, color: Float32Array, long: boolean, velocity: THREE.Vector3, spin: THREE.Vector3) => void;

/** Civic fixtures share one mesh per site and each owns its actual convex collision shape. */
export class PublicSites {
  private readonly sites: Site[] = [];
  private readonly rotatingSites: Site[] = [];
  private readonly byCollider = new Map<number, { site: Site; part: Fixture }>();
  /** Told when a fixture is shot or blown off: the site, the part and how. The fuel station catches fire from this. */
  readonly onHit: ((site: string, part: string, how: 'shot' | 'blast') => void)[] = [];

  constructor(
    private readonly world: World,
    private readonly settings: BuildingSettings['publicSites'],
    private readonly ground: number,
    group: THREE.Group,
    material: THREE.Material,
    lots: LotPlan[],
    private readonly throwPiece: ThrowPiece,
    private readonly changed: () => void,
  ) {
    for (const lot of lots) {
      const plan = lot.publicSite;
      if (!plan) continue;
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
      mesh.name = plan.id;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.layers.enable(TOWN_SHADOW_LAYER);
      const rotor = plan.rotor ? {
        mesh: new THREE.Mesh(new THREE.BufferGeometry(), material),
        pivot: new THREE.Vector3(plan.rotor.pivot[0], ground + plan.rotor.pivot[1], plan.rotor.pivot[2]),
        axis: new THREE.Vector3(plan.rotor.axis[0], 0, plan.rotor.axis[1]),
        angle: plan.rotor.phase,
        speed: plan.rotor.speed,
      } : null;
      const site: Site = { plan, building: lot.building?.id ?? null, mesh, parts: [], rotor };
      for (const part of plan.parts) {
        const fixture = this.build(part);
        site.parts.push(fixture);
        for (const handle of fixture.handles) this.byCollider.set(handle, { site, part: fixture });
      }
      this.redraw(site);
      this.sites.push(site);
      group.add(mesh);
      if (rotor) {
        rotor.mesh.name = `${plan.id}-rotor`;
        rotor.mesh.castShadow = rotor.mesh.receiveShadow = true;
        group.add(rotor.mesh);
        this.rotatingSites.push(site);
        this.poseRotor(site, rotor);
      }
    }
  }

  private build(plan: PublicPartPlan): Fixture {
    const mesh = new Mesher();
    const volumes = (plan.volumes ?? [plan]).map((volume) => this.buildVolume(plan.id, volume, mesh));
    return { plan, mesh, centre: volumes[0].centre, handles: volumes.map(({ handle }) => handle), shots: 0, solids: volumes.map(({ solid }) => solid) };
  }

  private buildVolume(id: string, plan: PublicVolumePlan, mesh: Mesher) {
    const bottom = plan.footprint.map(([x, z]) => new THREE.Vector3(x, this.ground + plan.bottom, z));
    const centre = bottom.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(bottom.length);
    const profile = plan.profile ?? [[1, plan.taper ?? 1]];
    const rings = [bottom, ...profile.map(([height, radius]) => {
      const y = this.ground + plan.bottom + (plan.top - plan.bottom) * height;
      return radius === 0 ? [centre.clone().setY(y)] : bottom.map((p) => p.clone().lerp(centre, 1 - radius).setY(y));
    })];
    centre.y = this.ground + (plan.bottom + plan.top) / 2;
    const solid: Solid = [];
    const rgb = new THREE.Color(plan.color);
    const face = (points: THREE.Vector3[]) => {
      const out = points.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(points.length).sub(centre);
      mesh.face(points, plan.color, out);
      solid.push({ points: points.map((p) => p.toArray() as [number, number, number]), color: [rgb.r, rgb.g, rgb.b] });
    };
    face(bottom);
    for (let layer = 1; layer < rings.length; layer++) {
      const lower = rings[layer - 1];
      const upper = rings[layer];
      lower.forEach((p, i) => {
        const j = (i + 1) % lower.length;
        face(upper.length === 1 ? [p, lower[j], upper[0]] : [p, lower[j], upper[j], upper[i]]);
      });
    }
    const top = rings[rings.length - 1];
    if (top.length > 1) face(top);
    if (id === 'clock') this.clock(mesh, bottom[0], bottom[1], centre.y);
    if (id === 'station-sign' || id === 'fire-sign' || id === 'hospital-sign')
      this.stationSign(mesh, bottom[0], bottom[1], centre.y, plan.top - plan.bottom, id);
    const hull = new Float32Array(rings.flat(1).flatMap((p) => p.toArray()));
    const desc = RAPIER.ColliderDesc.convexHull(hull);
    if (!desc) throw new Error(`Invalid convex fixture "${id}"`);
    const handle = this.world.physics.createCollider(desc).handle;
    return { centre, handle, solid };
  }

  private clock(mesh: Mesher, left: THREE.Vector3, right: THREE.Vector3, y: number): void {
    const along = right.clone().sub(left).normalize();
    const out = new THREE.Vector3(along.z, 0, -along.x);
    const centre = left.clone().lerp(right, 0.5).setY(y).addScaledVector(out, 0.01);
    const radius = this.settings.portico.clockWidth * 0.4;
    const sides = this.settings.portico.clockSides;
    const point = (x: number, y: number) => centre.clone().addScaledVector(along, x * radius).add(new THREE.Vector3(0, y * radius, 0));
    mesh.face(Array.from({ length: sides }, (_, i) => point(Math.cos(i * 2 * Math.PI / sides), Math.sin(i * 2 * Math.PI / sides))), PALETTE.plaster.white, out);
    const hand = (x: number, y: number) => {
      const points = [point(-0.06, -0.06), point(0.06, 0.06), point(x, y)].map((p) => p.addScaledVector(out, 0.01));
      mesh.face(points, PALETTE.metal.dark, out);
    };
    hand(0, 0.8);
    hand(0.55, -0.3);
  }

  private stationSign(mesh: Mesher, left: THREE.Vector3, right: THREE.Vector3, y: number, height: number, id: string): void {
    // Letters as 3 × 5 pixels: P O L I C E, F I R E, or the H of a hospital.
    const glyphs: Record<string, string[]> = {
      P: ['110', '101', '110', '100', '100'], O: ['111', '101', '101', '101', '111'], L: ['100', '100', '100', '100', '111'],
      I: ['111', '010', '010', '010', '111'], C: ['111', '100', '100', '100', '111'], E: ['111', '100', '110', '100', '111'],
      F: ['111', '100', '110', '100', '100'], R: ['110', '101', '110', '101', '101'], H: ['101', '101', '111', '101', '101'],
    };
    const word = id === 'hospital-sign' ? 'H' : id === 'fire-sign' ? 'FIRE' : 'POLICE';
    const letters = [...word].map((letter) => glyphs[letter]);
    const along = right.clone().sub(left).normalize();
    const out = new THREE.Vector3(along.z, 0, -along.x);
    const origin = left.clone().lerp(right, 0.5).setY(y).addScaledVector(out, 0.01);
    const columns = letters.length * 4 - 1;
    const pixel = Math.min(left.distanceTo(right) / (columns + 2), height / 7);
    const at = (col: number, row: number) => origin.clone()
      .addScaledVector(along, (columns / 2 - col) * pixel).add(new THREE.Vector3(0, (2.5 - row) * pixel, 0));
    for (const [letter, rows] of letters.entries()) {
      for (const [row, cells] of rows.entries()) {
        for (const [column, cell] of [...cells].entries()) {
          if (cell !== '1') continue;
          const x = letter * 4 + column;
          mesh.face([at(x, row), at(x + 1, row), at(x + 1, row + 1), at(x, row + 1)], PALETTE.plaster.white, out);
        }
      }
    }
  }

  update(dt: number): void {
    for (const site of this.rotatingSites) {
      const rotor = site.rotor!;
      if (!rotor.mesh.visible) continue;
      rotor.angle = (rotor.angle + rotor.speed * dt) % (2 * Math.PI);
      this.poseRotor(site, rotor);
    }
  }

  private poseRotor(site: Site, rotor: Rotor): void {
    const { mesh, axis, pivot } = rotor;
    mesh.quaternion.setFromAxisAngle(axis, rotor.angle);
    mesh.position.copy(pivot).applyQuaternion(mesh.quaternion).negate().add(pivot);
    for (const part of site.parts) {
      if (!part.plan.onRotor) continue;
      for (const handle of part.handles) {
        const collider = this.world.physics.getCollider(handle);
        collider.setRotation(mesh.quaternion);
        collider.setTranslation(mesh.position);
      }
    }
  }

  private redraw(site: Site): void {
    const fixed = new Mesher();
    const rotating = site.rotor ? new Mesher() : null;
    for (const part of site.parts) {
      if (!part.handles.length) continue;
      const batch = part.plan.onRotor ? rotating! : fixed;
      batch.position.push(...part.mesh.position);
      batch.color.push(...part.mesh.color);
    }
    const replace = (mesh: THREE.Mesh, batch: Mesher) => {
      mesh.geometry.dispose();
      mesh.geometry = batch.geometry();
      mesh.visible = batch.triangles > 0;
    };
    replace(site.mesh, fixed);
    if (site.rotor && rotating) replace(site.rotor.mesh, rotating);
  }

  private partCentre(site: Site, part: Fixture): THREE.Vector3 {
    const rotor = part.plan.onRotor && part.handles.length > 0 ? site.rotor : null;
    const centre = part.centre.clone();
    return rotor ? centre.applyQuaternion(rotor.mesh.quaternion).add(rotor.mesh.position) : centre;
  }

  private remove(site: Site, part: Fixture, velocity?: THREE.Vector3): void {
    if (!part.handles.length) return;
    const rotor = part.plan.onRotor ? site.rotor : null;
    if (rotor) part.centre.copy(this.partCentre(site, part));
    for (const handle of part.handles) {
      this.world.physics.removeCollider(this.world.physics.getCollider(handle), false);
      this.byCollider.delete(handle);
    }
    part.handles.length = 0;
    if (velocity) {
      const rng = this.world.rng.fork(site.plan.id).fork(part.plan.id);
      const spin = this.settings.damage.spin;
      const positions = new Float32Array(part.mesh.position);
      if (rotor) {
        const point = new THREE.Vector3();
        for (let i = 0; i < positions.length; i += 3) {
          point.fromArray(positions, i).applyQuaternion(rotor.mesh.quaternion).add(rotor.mesh.position).toArray(positions, i);
        }
        const radius = part.centre.clone().sub(rotor.pivot);
        velocity.add(radius.crossVectors(rotor.axis, radius).multiplyScalar(rotor.speed));
      }
      // Not one block: every volume is cut into closed convex chunks (shatter.ts), each with its own
      // push away from the middle of the fixture and its own spin.
      const d = this.settings.damage;
      const inside = new THREE.Color(PALETTE.interior.concrete);
      const middle = part.centre;
      const turn = (p: [number, number, number]): [number, number, number] => {
        if (!rotor) return p;
        const v = new THREE.Vector3(...p).applyQuaternion(rotor.mesh.quaternion).add(rotor.mesh.position);
        return [v.x, v.y, v.z];
      };
      for (const solid of part.solids) {
        const moved = rotor ? solid.map((f) => ({ ...f, points: f.points.map(turn) })) : solid;
        for (const chunk of breakSolid(moved, d.pieceSize, d.maxPieces, [inside.r, inside.g, inside.b], rng)) {
          const mesher = new Mesher();
          const here = new THREE.Vector3(...chunk.centre);
          for (const f of chunk.faces) {
            const out = f.points.reduce((sum, p) => sum.add(new THREE.Vector3(...p)), new THREE.Vector3()).divideScalar(f.points.length).sub(here);
            const start = mesher.position.length;
            mesher.face(f.points.map((p) => new THREE.Vector3(...p)), 0, out);
            for (let c = start / 3; c < mesher.position.length / 3; c++) mesher.color.splice(c * 3, 3, ...f.color);
          }
          const own = velocity.clone();
          const away = here.clone().sub(middle);
          if (away.lengthSq() > 1e-6) own.addScaledVector(away.normalize(), rng.range(0, d.scatter));
          own.y += rng.range(0, d.scatter * 0.5);
          this.throwPiece(new Float32Array(mesher.position), new Float32Array(mesher.color), false, own,
            new THREE.Vector3(rng.range(-spin, spin), rng.range(-spin, spin), rng.range(-spin, spin)));
        }
      }
    }
  }

  private settle(site: Site): void {
    for (const part of site.parts) {
      const supports = part.plan.supports;
      if (part.handles.length > 0 && supports && !site.parts.some((p) => p.handles.length > 0 && supports.includes(p.plan.id)))
        this.remove(site, part, new THREE.Vector3());
    }
    this.redraw(site);
    this.changed();
  }

  fixtureStanding(building: string, id: string): boolean {
    return this.sites.find((site) => site.building === building)?.parts
      .some((part) => part.plan.id === id && part.handles.length > 0) ?? false;
  }

  has(collider: number): boolean {
    return this.byCollider.has(collider);
  }

  shoot(collider: number, direction: THREE.Vector3) {
    const hit = this.byCollider.get(collider);
    if (!hit) return null;
    const { site, part } = hit;
    const shots = part.plan.shots ?? (site.building ? this.settings.damage.masonryShots : this.settings.damage.sculptureShots);
    for (const listen of this.onHit) listen(site.plan.id, part.plan.id, 'shot');
    if (++part.shots >= shots) {
      this.remove(site, part, direction.clone().multiplyScalar(this.settings.damage.bulletSpeed));
      this.settle(site);
    }
    return { target: site.plan.id, part: part.plan.id, ownMark: true };
  }

  blast(damage: Damage, removed: Blown['removed']): void {
    const point = new THREE.Vector3();
    for (const site of this.sites) {
      let changed = false;
      for (const part of site.parts) {
        const hit = part.handles.some((handle) => {
          const projected = this.world.physics.getCollider(handle).projectPoint(damage.point, true);
          return projected && point.copy(projected.point).distanceTo(damage.point) <= damage.radius;
        });
        if (!hit) continue;
        const centre = this.partCentre(site, part);
        for (const listen of this.onHit) listen(site.plan.id, part.plan.id, 'blast');
        const away = centre.clone().sub(damage.point).normalize().add(damage.normal).normalize();
        this.remove(site, part, away.multiplyScalar(damage.power));
        const [left, right] = part.plan.footprint;
        removed.push({ point: centre, color: new THREE.Color(part.plan.color), area: dist(left, right) * (part.plan.top - part.plan.bottom) });
        changed = true;
      }
      if (changed) this.settle(site);
    }
  }

  updateWallSupport(supported: (id: string, anchor: NonNullable<PublicPartPlan['wall']>) => boolean): void {
    for (const site of this.sites) {
      let changed = false;
      for (const part of site.parts) {
        if (!part.handles.length || !part.plan.wall || supported(site.building!, part.plan.wall)) continue;
        this.remove(site, part, new THREE.Vector3());
        changed = true;
      }
      if (changed) this.settle(site);
    }
  }

  /** A whole site blown apart from `origin`: every part standing flies away at about `speed` m/s (and up). */
  explodeSite(id: string, origin: THREE.Vector3, speed: number, lift: number): void {
    const site = this.sites.find((s) => s.plan.id === id);
    if (!site) return;
    const rng = this.world.rng.fork(id).fork('explode');
    for (const part of site.parts) {
      if (!part.handles.length) continue;
      const centre = this.partCentre(site, part);
      const away = centre.clone().sub(origin).setY(0);
      if (away.lengthSq() < 1e-4) away.set(rng.range(-1, 1), 0, rng.range(-1, 1));
      const velocity = away.normalize().multiplyScalar(speed * rng.range(0.5, 1.2));
      velocity.y = lift * rng.range(0.6, 1.4);
      this.remove(site, part, velocity);
    }
    this.settle(site);
  }

  /** One part removed and thrown (a pump that blows up). */
  breakPart(id: string, partId: string, velocity: THREE.Vector3): boolean {
    const site = this.sites.find((s) => s.plan.id === id);
    const part = site?.parts.find((p) => p.plan.id === partId);
    if (!site || !part || !part.handles.length) return false;
    this.remove(site, part, velocity);
    this.settle(site);
    return true;
  }

  strip(building: string, fall = false): void {
    const site = this.sites.find((site) => site.building === building);
    if (!site || !site.parts.some((part) => part.handles.length > 0)) return;
    for (const part of site.parts) this.remove(site, part, fall ? new THREE.Vector3() : undefined);
    this.settle(site);
  }

  wave(origin: THREE.Vector3, from: number, to: number, vaporise: number): void {
    for (const site of this.sites) {
      if (site.building) continue;
      const [x, z] = site.plan.at;
      const distance = Math.hypot(x - origin.x, z - origin.z);
      if ((from > 0 && distance <= from) || distance > to) continue;
      if (!site.parts.some((part) => part.handles.length > 0)) continue;
      const velocity = distance <= vaporise ? undefined : new THREE.Vector3(x - origin.x, distance, z - origin.z).normalize().multiplyScalar(this.settings.damage.waveSpeed);
      for (const part of site.parts) this.remove(site, part, velocity);
      this.settle(site);
    }
  }

  snapshot() {
    return this.sites.map((site) => {
      const { plan, building, parts, rotor } = site;
      return {
        id: plan.id, kind: plan.kind, lots: plan.lots, at: plan.at, approach: plan.approach, entry: plan.entry ?? null, building,
        ...(plan.serviceStalls ? { serviceStalls: plan.serviceStalls } : {}),
        ...(rotor ? { rotor: { angle: rotor.angle, spinning: rotor.mesh.visible } } : {}),
        parts: parts.map((part) => ({
          id: part.plan.id, at: this.partCentre(site, part).toArray(), footprint: part.plan.footprint,
          standing: part.handles.length > 0, shots: part.shots,
        })),
      };
    });
  }

  dispose(): void {
    for (const site of this.sites) {
      for (const part of site.parts) this.remove(site, part);
      site.mesh.removeFromParent();
      site.mesh.geometry.dispose();
      site.rotor?.mesh.removeFromParent();
      site.rotor?.mesh.geometry.dispose();
    }
    this.rotatingSites.length = 0;
  }
}
