/**
 * Fuel stations that burn and explode. A shot (or blasted) pump catches fire; after a while it
 * blows up and sets the next pump alight; once the last is gone the whole station goes up in one
 * enormous fireball with secondary blasts all over the lot (settings.ts). Everything runs on
 * simulation time, and the randomness is seeded from the station.
 */
import * as THREE from 'three';
import type { BlastModule } from '../blast/blastModule';
import type { BuildingsModule } from '../buildings/buildingsModule';
import type { GameModule } from '../core/module';
import type { Rng } from '../core/rng';
import type { World } from '../core/world';
import { FUEL_SETTINGS, type FuelSettings } from './settings';

type Phase = 'idle' | 'burning' | 'waiting' | 'detonating' | 'burnt';

interface Pump {
  id: string;
  /** Seconds left before it blows up (when burning). */
  fuse: number | null;
  gone: boolean;
}

interface Station {
  id: string;
  kind: 'fuel-station';
  phase: Phase;
  pumps: Pump[];
  /** Seconds into the current phase. */
  age: number;
  rng: Rng;
  /** Scheduled blasts: seconds after the main detonation, and where (and how big). */
  queue: { at: number; point: THREE.Vector3; scale: number }[];
  /** Centre of the forecourt and its radius, for the aftermath. */
  centre: THREE.Vector3;
  shop: THREE.Vector3 | null;
  /** Time since the main detonation. */
  since: number;
}

const up = new THREE.Vector3(0, 1, 0);

export class FuelModule implements GameModule {
  readonly id = 'fuel-stations';
  private stations: Station[] = [];

  constructor(private readonly buildings: BuildingsModule, private readonly blast: BlastModule, readonly settings: FuelSettings = FUEL_SETTINGS) {}

  init(world: World): void {
    for (const site of this.buildings.publicSitesSnapshot().sites) {
      if (site.kind !== 'fuel-station') continue;
      const pumps = site.parts.filter(({ id }) => id.startsWith('pump-')).map(({ id }) => ({ id, fuse: null, gone: false }));
      if (!pumps.length) continue;
      const lot = this.buildings.lots.find(({ publicSite }) => publicSite?.id === site.id);
      const outline = lot?.building?.footprint.outline;
      const ground = this.ground;
      const centreOf = (points: readonly (readonly number[])[]) =>
        new THREE.Vector3(points.reduce((sum, p) => sum + p[0], 0) / points.length, ground, points.reduce((sum, p) => sum + p[1], 0) / points.length);
      const canopy = site.parts.find(({ id }) => id === 'canopy');
      this.stations.push({
        id: site.id, kind: 'fuel-station', phase: 'idle', pumps, age: 0, queue: [], since: 0,
        rng: world.rng.fork(site.id).fork('fuel'),
        centre: canopy ? new THREE.Vector3(canopy.at[0], ground, canopy.at[2]) : new THREE.Vector3(site.at[0], ground, site.at[1]),
        shop: outline ? centreOf(outline) : null,
      });
    }
    this.buildings.onFixtureHit((site, part, how) => this.hit(site, part, how));
  }

  private get ground(): number {
    // The ground is flat at 0 (buildings/buildingsModule.ts).
    return 0;
  }

  /** A pump that is shot or blasted catches fire. */
  private hit(siteId: string, partId: string, how: 'shot' | 'blast'): void {
    const station = this.stations.find((s) => s.id === siteId);
    if (!station || station.phase === 'detonating' || station.phase === 'burnt') return;
    const pump = station.pumps.find((p) => p.id === partId);
    if (!pump || pump.gone) return;
    if (pump.fuse === null) {
      pump.fuse = how === 'blast' ? station.rng.range(...this.settings.chain) : station.rng.range(...this.settings.fuse);
      if (station.phase === 'idle') {
        station.phase = 'burning';
        station.age = 0;
        // The tanks and their after-blasts will go: buildings in their reach are broken up ahead.
        const s = this.settings;
        this.blast.expect(station.centre.clone().setY(this.ground + s.main.height), s.main.scale);
        this.blast.expect(station.centre, s.secondary.scale, s.secondary.spread);
      }
    }
  }

  afterPhysics(dt: number): void {
    for (const station of this.stations) {
      if (station.phase === 'idle' || station.phase === 'burnt') continue;
      station.age += dt;
      if (station.phase === 'burning') this.burn(station, dt);
      else if (station.phase === 'waiting') {
        // The tanks heat up: the ground glows and smokes.
        if (station.age >= this.settings.pause) this.detonate(station);
      } else if (station.phase === 'detonating') this.aftermath(station, dt);
    }
  }

  private burn(station: Station, dt: number): void {
    const s = this.settings;
    const snapshot = this.buildings.publicSitesSnapshot().sites.find(({ id }) => id === station.id);
    for (const pump of station.pumps) {
      if (pump.gone) continue;
      const part = snapshot?.parts.find(({ id }) => id === pump.id);
      const at = part ? new THREE.Vector3(part.at[0], part.at[1] + 0.6, part.at[2]) : null;
      // Shot to pieces by the player: it goes up at once.
      if (!part || !part.standing) {
        pump.gone = true;
        pump.fuse = null;
        if (at) this.pumpBlows(station, pump, at, false);
        continue;
      }
      if (pump.fuse === null || !at) continue;
      this.flames(station, at, dt, s.flames.rate, s.smoke.rate);
      pump.fuse -= dt;
      if (pump.fuse <= 0) {
        pump.gone = true;
        pump.fuse = null;
        this.pumpBlows(station, pump, at, true);
      }
    }
    if (station.pumps.every((p) => p.gone)) {
      station.phase = 'waiting';
      station.age = 0;
    }
  }

  private flames(station: Station, at: THREE.Vector3, dt: number, flameRate: number, smokeRate: number): void {
    const f = this.settings.flames;
    const m = this.settings.smoke;
    const r = station.rng;
    for (let n = r.chance((flameRate * dt) % 1) ? 1 : 0, i = 0; i < Math.floor(flameRate * dt) + n; i++) {
      const way = new THREE.Vector3(r.range(-f.spread, f.spread), r.range(...f.rise), r.range(-f.spread, f.spread));
      this.blast.flame(at.clone().add(new THREE.Vector3(r.range(-0.2, 0.2), r.range(0, 0.3), r.range(-0.2, 0.2))), way, r.range(...f.size), r.range(...f.life), r.chance(0.35) ? f.hot : f.color);
    }
    for (let n = r.chance((smokeRate * dt) % 1) ? 1 : 0, i = 0; i < Math.floor(smokeRate * dt) + n; i++) {
      const way = new THREE.Vector3(r.range(-0.4, 0.4), r.range(...m.rise), r.range(-0.4, 0.4));
      this.blast.smoke(at.clone().add(new THREE.Vector3(0, 0.6, 0)), way, r.range(...m.size), r.range(...m.life), m.color);
    }
  }

  /** One pump goes up: its pieces fly, and the pumps near it catch fire a moment later. */
  private pumpBlows(station: Station, pump: Pump, at: THREE.Vector3, throwIt: boolean): void {
    const s = this.settings;
    const r = station.rng;
    if (throwIt) {
      const away = new THREE.Vector3(r.range(-1, 1), 0, r.range(-1, 1)).normalize().multiplyScalar(s.pump.throw);
      away.y = s.pump.lift;
      this.buildings.breakFixture(station.id, pump.id, away);
    }
    this.blast.explode({ point: at, normal: up, collider: null, scale: s.pump.scale });
    for (const other of station.pumps) if (!other.gone && other.fuse === null) other.fuse = r.range(...s.chain);
  }

  /** The tanks go. */
  private detonate(station: Station): void {
    const s = this.settings;
    const r = station.rng;
    station.phase = 'detonating';
    station.age = 0;
    station.since = 0;
    const middle = station.centre.clone().setY(this.ground + s.main.height);
    this.buildings.explodeSite(station.id, middle, s.main.throw, s.main.lift);
    this.blast.explode({ point: middle, normal: up, collider: null, scale: s.main.scale });
    let t = 0;
    for (let i = 0; i < s.secondary.count; i++) {
      t += r.range(...s.secondary.gap);
      const angle = r.range(0, Math.PI * 2);
      const out = Math.sqrt(r.range(0.05, 1)) * s.secondary.spread;
      const point = new THREE.Vector3(station.centre.x + Math.cos(angle) * out, this.ground + r.range(...s.secondary.height), station.centre.z + Math.sin(angle) * out);
      station.queue.push({ at: t, point, scale: s.secondary.scale * r.range(0.8, 1.3) });
    }
    if (station.shop) station.queue.push({ at: s.shop.delay, point: station.shop.clone().setY(this.ground + 1.5), scale: s.shop.scale });
    station.queue.sort((a, b) => a.at - b.at);
  }

  private aftermath(station: Station, dt: number): void {
    const s = this.settings.aftermath;
    const r = station.rng;
    station.since += dt;
    while (station.queue.length && station.queue[0].at <= station.since) {
      const next = station.queue.shift()!;
      this.blast.explode({ point: next.point, normal: up, collider: null, scale: next.scale });
    }
    const base = station.centre;
    if (station.since < s.fire) {
      const fade = 1 - station.since / s.fire;
      const count = Math.floor(s.flameRate * dt * fade) + (r.chance((s.flameRate * dt * fade) % 1) ? 1 : 0);
      for (let i = 0; i < count; i++) {
        const angle = r.range(0, Math.PI * 2);
        const out = Math.sqrt(r.next()) * s.radius;
        const at = new THREE.Vector3(base.x + Math.cos(angle) * out, this.ground + 0.3, base.z + Math.sin(angle) * out);
        this.blast.flame(at, new THREE.Vector3(r.range(-1, 1), r.range(...s.flameRise), r.range(-1, 1)), r.range(...s.flameSize), r.range(...s.flameLife), r.chance(0.4) ? this.settings.flames.hot : this.settings.flames.color);
      }
    }
    if (station.since < s.smoke) {
      const fade = 1 - station.since / s.smoke;
      const count = Math.floor(s.smokeRate * dt * (0.4 + fade)) + (r.chance((s.smokeRate * dt) % 1) ? 1 : 0);
      for (let i = 0; i < count; i++) {
        const angle = r.range(0, Math.PI * 2);
        const out = Math.sqrt(r.next()) * s.radius * 0.7;
        this.blast.smoke(new THREE.Vector3(base.x + Math.cos(angle) * out, this.ground + 1, base.z + Math.sin(angle) * out),
          new THREE.Vector3(r.range(-1, 1), r.range(...s.smokeRise), r.range(-1, 1)), r.range(...s.smokeSize) * (0.6 + fade * 0.6), r.range(...s.smokeLife), this.settings.smoke.color);
      }
    } else if (!station.queue.length) station.phase = 'burnt';
  }

  snapshot() {
    return this.stations.map((s) => ({ id: s.id, phase: s.phase, pumps: s.pumps.map((p) => ({ id: p.id, burning: p.fuse !== null, gone: p.gone })), since: s.since }));
  }
}
