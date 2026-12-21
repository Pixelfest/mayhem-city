import type { GameModule } from '../core/module';
import { mergeSettings } from '../core/settings';
import { SpatialCells } from '../core/spatial';
import type { World } from '../core/world';
import { FIRE_SETTINGS } from '../fire/settings';
import { INCIDENT_SETTINGS } from './settings';

type Position = { x: number; y: number; z: number };
export type FireOwner = { kind: 'car' | keyof typeof FIRE_SETTINGS.strength; id: string };

export interface FireSource {
  id: string;
  owner: FireOwner;
  position: Position;
  strength: number;
  state: 'burning';
  reservedUnit: string | null;
}

/**
 * Something happening somewhere: what wakes the town up around it (phase 4, simulation LOD).
 * - `fire`: a burning car, plant, heap of rubble, ruin or building, for as long as it burns.
 * - `explosion`: a blast, until its wave and rubble have come to rest (and `hold` after).
 * - `shots`: a few seconds round whoever fires and where the bullets land.
 * - `crash`: a car that ran someone over.
 * - `service`: an emergency vehicle out on a call, following it.
 * - `flee`: a car fleeing (after a shot or a blast), following it until the flight is over.
 */
export type IncidentKind = 'fire' | 'explosion' | 'shots' | 'crash' | 'service' | 'flee';

export interface Incident {
  /** From one counter, in the order incidents were reported. */
  id: number;
  kind: IncidentKind;
  /** Who reported it, as that owner names it (the fire's id, the gun, the car). */
  source: string;
  x: number;
  z: number;
  radius: number;
  /** Simulation seconds. `end` null: open until its owner closes it. */
  start: number;
  end: number | null;
}

/**
 * The register of incidents, one per world (`world.get('incidents')`), and with it of the fires:
 * a fire is an incident whose owner (the car, the plant, the rubble, the ruin) also needs its
 * strength and the fire engine reserved for it.
 *
 * Producers report in step order. A module added last (`Game.create`) calls `settle()` at the end
 * of each step: incidents that ran out go, and the active cells are worked out on the spatial
 * index's grid (`SpatialCells`), round the player and every incident, and from them the level of
 * every cell (simulation LOD, see `rhythm.ts`). Whoever reads them does so during the next step, so
 * the answer is the same however the modules are ordered.
 */
export class IncidentRegistry implements GameModule {
  readonly id = 'incidents';
  settings = FIRE_SETTINGS;
  incidentSettings = INCIDENT_SETTINGS;
  /** Where the player is; the cells round it are always active. */
  focus: { readonly position: { readonly x: number; readonly z: number } } | null = null;

  private readonly sources = new Map<string, FireSource>();
  private readonly onExtinguished = new Map<string, () => void>();
  /** The incident of each fire, by the fire's id. */
  private readonly fireIncident = new Map<string, number>();
  /** Open and running incidents, by id; a `Map` keeps them in report order. */
  private readonly incidents = new Map<number, Incident>();
  private nextId = 1;
  private world: World | null = null;
  private cells: SpatialCells | null = null;
  /** One flag per cell, and the active cells in ascending order. */
  private activeFlags = new Uint8Array(0);
  private activeList: number[] = [];
  /**
   * The level of each cell (0 full, 1 edge, 2 far; see `INCIDENT_SETTINGS.levels`), and the edge
   * cells in ascending order. All 0 until the first `settle`, and always with the levels off: an
   * agent that does not know better acts every step.
   */
  private levelOf = new Uint8Array(0);
  private edgeList: number[] = [];
  /** Cells per level at the last `settle`. */
  private readonly perLevel = [0, 0, 0];
  /** Told of every report (`report`, `reportNear`) as it comes: where and how far. */
  private readonly listeners: ((x: number, z: number, radius: number) => void)[] = [];

  init(world: World): void {
    this.world = world;
    this.settings = mergeSettings(FIRE_SETTINGS, world.city.settings?.fire, 'settings.fire');
    this.incidentSettings = mergeSettings(INCIDENT_SETTINGS, world.city.settings?.incidents, 'settings.incidents');
    const ring = this.incidentSettings.levels.ring;
    if (!Number.isInteger(ring) || ring < 0) throw new Error('Invalid city file:\n- settings.incidents.levels.ring: expected a whole number of cells, 0 or more');
    this.cells = new SpatialCells(world.spatial.bounds);
    this.activeFlags = new Uint8Array(this.cells.nx * this.cells.nz);
    this.levelOf = new Uint8Array(this.cells.nx * this.cells.nz);
    this.perLevel[0] = this.levelOf.length;
  }

  /** Whether cells have levels (`levels.on`); off, every cell is on level 0. */
  get levelsOn(): boolean {
    return this.incidentSettings.levels.on;
  }

  private get now(): number {
    return this.world?.clock.time ?? 0;
  }

  // ---- Incidents ----

  /**
   * Calls `listener` at every report, in the step of the report (cells change level only at the end
   * of the step): the cars switch on the bodies of those within reach at once (simulation LOD).
   */
  onReport(listener: (x: number, z: number, radius: number) => void): void {
    this.listeners.push(listener);
  }

  /** An incident that ends `hold` s from now (none: open until `close`). Returns its id. */
  report(kind: IncidentKind, source: string, x: number, z: number, radius: number, hold?: number): number {
    const id = this.nextId++;
    const start = this.now;
    this.incidents.set(id, { id, kind, source, x, z, radius, start, end: hold === undefined ? null : start + hold });
    for (const listener of this.listeners) listener(x, z, radius);
    return id;
  }

  /**
   * Like `report`, but an open incident of the same kind and source within `join` m is extended
   * instead (to end `hold` s from now, and at least as wide), so a burst of fire is one incident.
   */
  reportNear(kind: IncidentKind, source: string, x: number, z: number, radius: number, hold: number, join: number): number {
    for (const incident of this.incidents.values()) {
      if (incident.kind !== kind || incident.source !== source || incident.end === null) continue;
      if (Math.hypot(incident.x - x, incident.z - z) > join) continue;
      incident.end = Math.max(incident.end, this.now + hold);
      incident.radius = Math.max(incident.radius, radius);
      for (const listener of this.listeners) listener(x, z, radius);
      return incident.id;
    }
    return this.report(kind, source, x, z, radius, hold);
  }

  /** Gunfire, at a shooter or where a bullet lands: a burst from one gun near one place is one incident. */
  shots(source: string, x: number, z: number): number {
    const s = this.incidentSettings;
    return this.reportNear('shots', source, x, z, s.radius.shots, s.hold.shots, s.join.shots);
  }

  /** Car `source` ran into someone at (x, z). */
  crash(source: string, x: number, z: number): number {
    const s = this.incidentSettings;
    return this.reportNear('crash', source, x, z, s.radius.crash, s.hold.crash, s.join.crash);
  }

  /** Keeps incident `id` going until `hold` s from now (no change to one that is open). */
  extend(id: number, hold: number): void {
    const incident = this.incidents.get(id);
    if (incident && incident.end !== null) incident.end = Math.max(incident.end, this.now + hold);
  }

  /** An open incident ends `hold` s from now. */
  finish(id: number, hold: number): void {
    const incident = this.incidents.get(id);
    if (incident && incident.end === null) incident.end = this.now + hold;
  }

  move(id: number, x: number, z: number): void {
    const incident = this.incidents.get(id);
    if (!incident) return;
    incident.x = x;
    incident.z = z;
  }

  /** Incident `id` is over (nothing when it already is). */
  close(id: number): void {
    this.incidents.delete(id);
  }

  has(id: number): boolean {
    return this.incidents.has(id);
  }

  /** The incidents going on, in report order. */
  list(): IterableIterator<Readonly<Incident>> {
    return this.incidents.values();
  }

  /** Ends what ran out and works out the active cells. Once, at the end of each step. */
  settle(): void {
    const now = this.now;
    for (const [id, incident] of this.incidents) if (incident.end !== null && incident.end <= now) this.incidents.delete(id);
    const cells = this.cells;
    if (!cells) return;
    for (const c of this.activeList) this.activeFlags[c] = 0;
    this.activeList.length = 0;
    const focus = this.focus?.position;
    if (focus) this.mark(cells, focus.x, focus.z, this.incidentSettings.playerRadius);
    for (const incident of this.incidents.values()) this.mark(cells, incident.x, incident.z, incident.radius);
    this.activeList.sort((a, b) => a - b);
    if (this.incidentSettings.levels.on) this.grade(cells);
  }

  /** The levels from the active cells: 0 for those, 1 within `ring` cells of one, 2 for the rest. */
  private grade(cells: SpatialCells): void {
    const { nx, nz } = cells;
    const levels = this.levelOf;
    const ring = this.incidentSettings.levels.ring;
    levels.fill(2);
    for (const c of this.activeList) levels[c] = 0;
    const edge = this.edgeList;
    edge.length = 0;
    for (const c of this.activeList) {
      const i = c % nx;
      const j = (c - i) / nx;
      for (let b = Math.max(0, j - ring); b <= Math.min(nz - 1, j + ring); b++)
        for (let a = Math.max(0, i - ring); a <= Math.min(nx - 1, i + ring); a++) {
          const k = b * nx + a;
          if (levels[k] !== 2) continue;
          levels[k] = 1;
          edge.push(k);
        }
    }
    edge.sort((a, b) => a - b);
    this.perLevel[0] = this.activeList.length;
    this.perLevel[1] = edge.length;
    this.perLevel[2] = levels.length - this.activeList.length - edge.length;
  }

  /** Marks the cells that the circle round (x, z) of radius r touches. */
  private mark(cells: SpatialCells, x: number, z: number, r: number): void {
    const { cell, x0, z0, nx } = cells;
    const i1 = cells.col(x + r);
    const j1 = cells.row(z + r);
    for (let j = cells.row(z - r); j <= j1; j++) {
      const top = z0 + j * cell;
      const dz = z < top ? top - z : z > top + cell ? z - top - cell : 0;
      for (let i = cells.col(x - r); i <= i1; i++) {
        const left = x0 + i * cell;
        const dx = x < left ? left - x : x > left + cell ? x - left - cell : 0;
        if (dx * dx + dz * dz <= r * r) this.flag(j * nx + i);
      }
    }
    // Its own cell, also when it is off the ground (then the edge cell, as in the index).
    this.flag(cells.row(z) * nx + cells.col(x));
  }

  private flag(c: number): void {
    if (this.activeFlags[c]) return;
    this.activeFlags[c] = 1;
    this.activeList.push(c);
  }

  /** Whether the cell of (x, z) was active at the end of the last step. */
  active(x: number, z: number): boolean {
    const cells = this.cells;
    return !!cells && this.activeFlags[cells.row(z) * cells.nx + cells.col(x)] === 1;
  }

  /** The cells (`row × nx + col` on `SpatialCells`) active at the end of the last step, ascending. */
  activeCells(): readonly number[] {
    return this.activeList;
  }

  /**
   * The level of the cell of (x, z) at the end of the last step: 0 full, 1 edge, 2 far (always 0
   * with the levels off). An agent takes the level of its own place, read during the step.
   */
  level(x: number, z: number): number {
    const cells = this.cells;
    return cells ? this.levelOf[cells.row(z) * cells.nx + cells.col(x)] : 0;
  }

  /** The cells on level 1 (edge) at the end of the last step, ascending; none with the levels off. */
  edgeCells(): readonly number[] {
    return this.edgeList;
  }

  /** How many cells are on each level (0, 1, 2) at the end of the last step. */
  levelCounts(): readonly number[] {
    return this.perLevel;
  }

  // ---- Fires ----

  fires(): IterableIterator<Readonly<FireSource>> {
    return this.sources.values();
  }

  fire(id: string): Readonly<FireSource> | undefined {
    return this.sources.get(id);
  }

  reserve(ids: ReadonlySet<string>, unit: string): void {
    for (const source of this.sources.values()) {
      if (ids.has(source.id) && source.reservedUnit === null) source.reservedUnit = unit;
      if (!ids.has(source.id) && source.reservedUnit === unit) source.reservedUnit = null;
    }
  }

  applyWater(id: string, amount: number): void {
    const source = this.sources.get(id);
    if (!source || amount <= 0) return;
    source.strength = Math.max(0, source.strength - amount);
    if (source.strength > 0) return;
    const finish = this.onExtinguished.get(id);
    this.remove(source.owner);
    finish?.();
  }

  /** Ground fires use their own particles and sound. */
  *groundFires(): IterableIterator<Readonly<FireSource>> {
    for (const source of this.sources.values()) {
      if (source.owner.kind === 'rubble' || source.owner.kind === 'ruin' || source.owner.kind === 'building') yield source;
    }
  }

  ignite(owner: FireOwner, position: Position, onExtinguished?: () => void): void {
    const id = `${owner.kind}:${owner.id}`;
    if (this.sources.has(id)) return;
    const strength = owner.kind === 'car' ? this.settings.carStrength : this.settings.strength[owner.kind];
    this.sources.set(id, { id, owner: { ...owner }, position: { ...position },
      strength, state: 'burning', reservedUnit: null });
    if (onExtinguished) this.onExtinguished.set(id, onExtinguished);
    this.fireIncident.set(id, this.report('fire', id, position.x, position.z, this.incidentSettings.radius.fire));
  }

  /** Moves a fire (a burning car that rolls). */
  moveFire(owner: FireOwner, position: Position): void {
    const id = `${owner.kind}:${owner.id}`;
    const fire = this.sources.get(id);
    if (!fire) return;
    Object.assign(fire.position, position);
    this.move(this.fireIncident.get(id)!, position.x, position.z);
  }

  remove(owner: FireOwner): void {
    const id = `${owner.kind}:${owner.id}`;
    this.sources.delete(id);
    this.onExtinguished.delete(id);
    const incident = this.fireIncident.get(id);
    if (incident !== undefined) this.close(incident);
    this.fireIncident.delete(id);
  }

  snapshot() {
    return {
      sources: [...this.sources.values()].map((fire) => ({
        ...fire, owner: { ...fire.owner }, position: { ...fire.position },
      })),
      incidents: [...this.incidents.values()].map((incident) => ({ ...incident })),
      active: [...this.activeList],
      edge: [...this.edgeList],
    };
  }

  dispose(): void {
    this.sources.clear();
    this.onExtinguished.clear();
    this.fireIncident.clear();
    this.incidents.clear();
    this.activeList.length = 0;
    this.activeFlags.fill(0);
    this.edgeList.length = 0;
    this.levelOf.fill(0);
  }
}
