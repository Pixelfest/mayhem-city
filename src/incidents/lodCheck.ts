import type { CarsModule } from '../cars/carsModule';
import type { Crossing } from '../cars/lanes';
import type { Driver } from '../cars/traffic';
import type { GameModule } from '../core/module';
import { MovingGrid } from '../core/spatial';
import type { World } from '../core/world';
import type { PeopleModule } from '../people/people';

/** Scratch positions of one moving layer, as `MovingGrid.peek` fills them. */
interface Positions {
  xs: Float64Array;
  zs: Float64Array;
  n: number;
  /** The layer's `invalidations` when they were read. */
  invalidations: number;
}

/** Rounding to spare (m) before a rule counts as broken. */
const HAIR = 1e-6;

/**
 * `?simLodCheck=1`: at the end of every step, the rules simulation LOD must keep (phase 4 of
 * docs/plans/archive/PERFORMANCE-LOG.md), counted in `world.lodAudit` (`mc.snapshot().lod`). Like the spatial
 * audit it only reads: nothing the world does depends on it, and off it costs nothing.
 *
 * - `overlap`: two drivers on one segment overlap, unless one of them passes or overtakes (they
 *   stand beside a bicycle or a person on purpose) or flees.
 * - `zebra`: a driver's box stands over someone on a zebra crossing, unless it flees (it drives
 *   through people) or that someone rides it.
 * - `slack`: an item of a moving spatial layer moved further in one step than the layer's `slack`,
 *   unless the layer was told (`invalidate`): a teleport its owner reports.
 *
 * The modules with agents on a rhythm count their own rules (`late`, `full`) as they step them.
 */
export class LodCheck implements GameModule {
  readonly id = 'lod-check';
  private world: World | null = null;
  private zebras: Crossing[] = [];
  /** Per moving layer: its positions at the end of the last step (this one, once read), and spare arrays. */
  private readonly last = new Map<string, Positions>();
  private readonly spare = new Map<string, Positions>();
  private readonly bySeg = new Map<number, Driver[]>();

  init(world: World): void {
    this.world = world;
  }

  afterPhysics(): void {
    const world = this.world;
    if (!world?.lodAudit.on) return;
    world.lodAudit.steps++;
    const cars = world.find<CarsModule>('cars');
    if (cars?.lanes && !this.zebras.length) this.zebras = cars.lanes.crossings.filter((c) => c.kind === 'zebra');
    this.slack(world);
    const drivers = cars?.traffic?.drivers;
    if (!drivers) return;
    this.overlap(world, drivers);
    const people = this.last.get('people');
    const module = world.find<PeopleModule>('people');
    if (people && module) this.onZebras(world, drivers, people, module);
  }

  /** Reads every moving layer into its `last` positions, after comparing them with this step's. */
  private slack(world: World): void {
    const v = world.lodAudit.violations;
    for (const name of world.spatial.names()) {
      const layer = world.spatial.get(name);
      if (!(layer instanceof MovingGrid)) continue;
      const fresh = (): Positions => ({ xs: new Float64Array(0), zs: new Float64Array(0), n: -1, invalidations: 0 });
      const now = this.spare.get(name) ?? fresh();
      now.n = layer.peek(now);
      now.invalidations = layer.invalidations;
      const last = this.last.get(name);
      if (last && last.n >= 0 && last.invalidations === now.invalidations) {
        const most = layer.slack + HAIR;
        const n = Math.min(last.n, now.n);
        for (let id = 0; id < n; id++) {
          const dx = now.xs[id] - last.xs[id];
          const dz = now.zs[id] - last.zs[id];
          // NaN in either step (away, gone, not there yet) fails the test: not counted.
          if (dx * dx + dz * dz > most * most) v.slack++;
        }
      }
      // This step's positions are the next step's `last`; the older arrays are reused.
      this.last.set(name, now);
      this.spare.set(name, last ?? fresh());
    }
  }

  private overlap(world: World, drivers: readonly Driver[]): void {
    const bySeg = this.bySeg;
    for (const list of bySeg.values()) list.length = 0;
    for (const d of drivers) {
      if (d.gone) continue;
      let list = bySeg.get(d.seg);
      if (!list) bySeg.set(d.seg, (list = []));
      list.push(d);
    }
    const exempt = (d: Driver) => d.flee > 0 || !!d.overtake || !!d.pass;
    for (const list of bySeg.values()) {
      if (list.length < 2) continue;
      list.sort((a, b) => a.s - b.s || a.index - b.index);
      for (let k = 1; k < list.length; k++) {
        const a = list[k - 1];
        const b = list[k];
        if (b.s - a.s >= a.halfLength + b.halfLength - HAIR || exempt(a) || exempt(b)) continue;
        world.lodAudit.violations.overlap++;
      }
    }
  }

  private onZebras(world: World, drivers: readonly Driver[], people: Positions, module: PeopleModule): void {
    const zebras = this.zebras;
    if (!zebras.length) return;
    for (let id = 0; id < people.n; id++) {
      const x = people.xs[id];
      const z = people.zs[id];
      if (x !== x) continue;
      let on = false;
      for (const c of zebras) {
        const rx = x - c.centre[0];
        const rz = z - c.centre[1];
        // Along the street, and across it (right of `along` is [-az, ax]).
        if (Math.abs(rx * c.along[0] + rz * c.along[1]) <= c.halfAlong && Math.abs(-rx * c.along[1] + rz * c.along[0]) <= c.halfAcross) {
          on = true;
          break;
        }
      }
      if (!on) continue;
      const rides = `bicycle:${module.people[id].id}`;
      for (const d of drivers) {
        if (d.gone || d.flee > 0 || d.id === rides) continue;
        const rx = x - d.x;
        const rz = z - d.z;
        const [hx, hz] = d.heading;
        if (Math.abs(rx * hx + rz * hz) > d.halfLength || Math.abs(-rx * hz + rz * hx) > d.halfWidth) continue;
        world.lodAudit.violations.zebra++;
        break;
      }
    }
  }
}
