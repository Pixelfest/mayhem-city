import RAPIER, { type World as PhysicsWorld } from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { CityData } from './city';
import type { CombatEffect, CombatEvent } from './combatEvents';
import { SimClock } from './clock';
import type { GameModule } from './module';
import { Rng } from './rng';
import { SoundCues } from './sound';
import { SpatialLayers, missingFromIndex } from './spatial';

export const GRAVITY = -9.81;

/**
 * Something that times the parts of a step (the page's timing overlay). `begin` starts a step,
 * `mark` ends one part: a module's `update` or `afterPhysics`, or the physics step.
 */
export interface StepProbe {
  begin(): void;
  mark(part: 'update' | 'physics' | 'after', id: string): void;
}

let rapierReady: Promise<void> | null = null;
/** Loads Rapier's WebAssembly once. */
export function initPhysics(): Promise<void> {
  rapierReady ??= RAPIER.init();
  return rapierReady;
}

/**
 * The simulation: clock, random numbers, physics, the three.js scene and the modules.
 * It knows nothing about the page (no DOM, no input, no rendering), so it stays testable.
 */
export class World {
  readonly clock = new SimClock();
  readonly scene = new THREE.Scene();
  readonly modules: GameModule[] = [];
  /** What made a noise (`core/sound.ts`); the page plays it. */
  readonly sound = new SoundCues();
  onCombat?: (event: CombatEvent) => void;
  private combatOrder = 0;
  /** Times each part of a step while set (the timing overlay); it never changes what happens. */
  probe: StepProbe | null = null;
  /** The spatial index's layers (`core/spatial.ts`), by name; each module registers its own in `init`. */
  readonly spatial: SpatialLayers;
  /**
   * `?spatialCheck=1`: every index answer is also compared with a scan of everything (`checkSpatial`).
   * Counts only: nothing the world does depends on it.
   */
  readonly spatialAudit = { on: false, checks: 0, mismatches: 0 };
  /**
   * `?simLodCheck=1`: the rules simulation LOD must keep, checked every step (`incidents/lodCheck.ts`;
   * modules with agents on a rhythm add their own). Counts only: nothing the world does depends on it.
   * - `overlap`: two cars on one segment overlap (not passing or overtaking, not fleeing).
   * - `zebra`: a car's box stands over someone on a zebra crossing (not a fleeing car).
   * - `slack`: an item of a moving spatial layer moved further in one step than its `slack`.
   * - `late`: an agent went longer without a turn than its coarsest period.
   * - `full`: an agent that is always on full rate missed a turn.
   */
  readonly lodAudit = { on: false, steps: 0, violations: { overlap: 0, zebra: 0, slack: 0, late: 0, full: 0 } };

  private constructor(
    readonly city: CityData,
    readonly seed: number,
    readonly rng: Rng,
    readonly physics: PhysicsWorld,
  ) {
    const half = city.ground.size / 2;
    this.spatial = new SpatialLayers({ x0: -half, z0: -half, x1: half, z1: half });
  }

  /**
   * With the audit on: what an index answer missed, against a scan of all `count` items (`wanted` is
   * the asker's own pure test). See `missingFromIndex`.
   */
  checkSpatial(found: readonly number[], count: number, wanted: (id: number) => boolean): void {
    this.spatialAudit.checks++;
    this.spatialAudit.mismatches += missingFromIndex(found, count, wanted);
  }

  static async create(city: CityData, seed = city.seed): Promise<World> {
    await initPhysics();
    const physics = new RAPIER.World({ x: 0, y: GRAVITY, z: 0 });
    return new World(city, seed, new Rng(seed), physics);
  }

  async add<M extends GameModule>(module: M): Promise<M> {
    if (this.modules.some((m) => m.id === module.id)) throw new Error(`Module "${module.id}" added twice`);
    this.modules.push(module);
    await module.init?.(this);
    return module;
  }

  get<M extends GameModule>(id: string): M {
    const m = this.modules.find((x) => x.id === id);
    if (!m) throw new Error(`No module "${id}"`);
    return m as M;
  }

  /** The module, or undefined when this world has none (a test world without it). */
  find<M extends GameModule>(id: string): M | undefined {
    return this.modules.find((x) => x.id === id) as M | undefined;
  }

  /** Register a gameplay effect in this tick's production order. */
  reportCombat(effect: CombatEffect, position: CombatEvent['position'], sourceId: string, actorId: string | null): void {
    this.onCombat?.({ tick: this.clock.frame, order: this.combatOrder++, position: { x: position.x, y: position.y, z: position.z }, sourceId, actorId, effect });
  }

  /** One simulation step of `dt` seconds (from `clock.tick()`). */
  step(dt: number): void {
    this.sound.newStep();
    this.combatOrder = 0;
    this.spatial.beginStep();
    const probe = this.probe;
    if (probe) return this.probedStep(dt, probe);
    for (const m of this.modules) m.update?.(dt, this);
    this.physics.timestep = dt;
    this.physics.step();
    for (const m of this.modules) m.afterPhysics?.(dt, this);
    this.spatial.endStep();
  }

  /** The same step, timed part by part. */
  private probedStep(dt: number, probe: StepProbe): void {
    probe.begin();
    for (const m of this.modules)
      if (m.update) {
        m.update(dt, this);
        probe.mark('update', m.id);
      }
    this.physics.timestep = dt;
    this.physics.step();
    probe.mark('physics', 'rapier');
    for (const m of this.modules)
      if (m.afterPhysics) {
        m.afterPhysics(dt, this);
        probe.mark('after', m.id);
      }
    this.spatial.endStep();
  }

  dispose(): void {
    for (const m of [...this.modules].reverse()) m.dispose?.(this);
    this.modules.length = 0;
    this.onCombat = undefined;
    this.physics.free();
  }
}
