/**
 * The shared spatial index (performance plan B, phase 2): what is near a point, a box or a line, so
 * a blast, a bullet or a fleeing car looks at what is close instead of at the whole town. Pure: no
 * three.js, no world. Everything is in (x, z); height is for the one asking.
 *
 * An item is a whole number, its index in its owner's list (`people.people`, `cars.cars`, …). Those
 * lists only grow (gone is a flag), so an index stays an item's id. Every query lists the ids it
 * finds once each, in ascending order: a filter over a query gives the same list, in the same
 * order, as the same filter over the whole list. The index only narrows things down; whoever asks
 * still does its own exact test.
 *
 * - `StaticGrid`: things that stay put (buildings, plants), each a box, put in by hand.
 * - `MovingGrid`: things that move (people, cars). Sorted into cells on the first query of a step,
 *   from their owner's positions, with a counting sort into flat arrays; later queries in the same
 *   step widen by `slack`, how far anything moves in a step.
 *
 * Layers are registered by name in a `SpatialLayers` (one per world), so a blast can ask for
 * `people` without knowing the module that has them. See docs/plans/archive/PERFORMANCE-LOG.md ("Ontwerp fase 2").
 */

/**
 * Side of a cell (m). It changes no result (every query lists the same ids at any size), only how
 * fast. Measured on the sandbox at 1200 lots (tests/perf/spatial.spec.ts): queries cost 1–8 µs at
 * 8, 16 and 32 m alike; sorting into cells costs more the more cells there are (8 m: about twice
 * 16 m). Sorting the people is the same at 16 and 32 m (within the noise); 32 m was cheaper for
 * sorting the cars, the bullet's line and the nearest buildings.
 */
export const SPATIAL_CELL = 32;

/** The area the cells cover; anything outside counts as in the nearest edge cell. */
export interface SpatialBounds {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** What every layer answers. `out` is filled (and its length set) and returned. */
export interface SpatialLayer {
  /** Items within `r` of (x, z). */
  queryRadius(x: number, z: number, r: number, out: number[]): number[];
  /** Items touching the box from (x0, z0) to (x1, z1). */
  queryBounds(x0: number, z0: number, x1: number, z1: number, out: number[]): number[];
  /** Items within `pad` of the line from (ax, az) to (bx, bz). */
  querySegment(ax: number, az: number, bx: number, bz: number, pad: number, out: number[]): number[];
  /**
   * The `n` nearest items to (x, z) that `accept` takes (all, without it): nearest first, the lower
   * id first when two are as far. `distances`, when given, gets each one's distance.
   */
  nearest(x: number, z: number, n: number, out: number[], accept?: (id: number) => boolean, distances?: number[]): number[];
  /** Queries answered, and (moving layers) times sorted into cells, since the start. */
  readonly stats: { queries: number; bins: number };
  /** How many items are in the layer now (not those left out). Only reads: no sorting, no stats. */
  count(): number;
  /**
   * The items per cell now, for the debug view: `out[row * nx + col]` (the numbering of the
   * incidents' active cells; `out` is `nx * nz` long, on `SpatialCells` over the same bounds and
   * cell). A box counts in every cell it touches. Only reads: no sorting, no stats. Returns
   * `count()`.
   */
  countCells(out: Int32Array): number;
}

/** Distance from (x, z) to the box [x0, x1] × [z0, z1] (0 inside). */
export function boxDistance(x: number, z: number, x0: number, z0: number, x1: number, z1: number): number {
  const dx = x < x0 ? x0 - x : x > x1 ? x - x1 : 0;
  const dz = z < z0 ? z0 - z : z > z1 ? z - z1 : 0;
  return Math.sqrt(dx * dx + dz * dz);
}

/** Distance from (x, z) to the line from (ax, az) to (bx, bz). */
export function segmentDistance(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const ll = dx * dx + dz * dz;
  const t = ll > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / ll)) : 0;
  const ex = ax + t * dx - x;
  const ez = az + t * dz - z;
  return Math.sqrt(ex * ex + ez * ez);
}

/** Distance from the line (ax, az)–(bx, bz) to the box [x0, x1] × [z0, z1] (0 when they touch). */
export function segmentBoxDistance(ax: number, az: number, bx: number, bz: number, x0: number, z0: number, x1: number, z1: number): number {
  // Does the line cross the box? (Clip it to the box's slabs.)
  const dx = bx - ax;
  const dz = bz - az;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number) => {
    if (p === 0) return q >= 0;
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    return t0 <= t1;
  };
  if (clip(-dx, ax - x0) && clip(dx, x1 - ax) && clip(-dz, az - z0) && clip(dz, z1 - az)) return 0;
  // Apart: two convex shapes are nearest at a corner of one of them.
  return Math.min(
    boxDistance(ax, az, x0, z0, x1, z1),
    boxDistance(bx, bz, x0, z0, x1, z1),
    segmentDistance(x0, z0, ax, az, bx, bz),
    segmentDistance(x1, z0, ax, az, bx, bz),
    segmentDistance(x0, z1, ax, az, bx, bz),
    segmentDistance(x1, z1, ax, az, bx, bz),
  );
}

/**
 * The cells over the ground: which column and row a point is in. The index's layers use it, and so
 * does anything that marks cells of its own on the same grid (the incidents' active cells), so the
 * two always agree on where a cell is.
 */
export class SpatialCells {
  readonly cell: number;
  /** 1 / cell, and the grid's west and north edge (m). */
  readonly inv: number;
  readonly x0: number;
  readonly z0: number;
  /** First cell column and row (in whole cells), and how many of each. */
  readonly i0: number;
  readonly j0: number;
  readonly nx: number;
  readonly nz: number;

  constructor(bounds: SpatialBounds, cell = SPATIAL_CELL) {
    this.cell = cell;
    this.inv = 1 / cell;
    this.i0 = Math.floor(bounds.x0 * this.inv);
    this.j0 = Math.floor(bounds.z0 * this.inv);
    this.nx = Math.max(1, Math.floor(bounds.x1 * this.inv) - this.i0 + 1);
    this.nz = Math.max(1, Math.floor(bounds.z1 * this.inv) - this.j0 + 1);
    this.x0 = this.i0 * cell;
    this.z0 = this.j0 * cell;
  }

  /**
   * The column of x, kept inside the grid. Binning and every query work it out the same way (and
   * it never goes down as x goes up), so they always agree on which cells to look in. Compared
   * before it is cut to a whole number, so a huge x cannot wrap round.
   */
  col(x: number): number {
    const u = (x - this.x0) * this.inv;
    return u <= 0 ? 0 : u >= this.nx ? this.nx - 1 : u | 0;
  }

  row(z: number): number {
    const v = (z - this.z0) * this.inv;
    return v <= 0 ? 0 : v >= this.nz ? this.nz - 1 : v | 0;
  }
}

/** The cells and the query shapes both kinds share; a kind says how its cells hold items. */
abstract class Grid extends SpatialCells implements SpatialLayer {
  readonly stats = { queries: 0, bins: 0 };
  /** Found ids before sorting, and the distances `nearest` sorts by. */
  private found = new Int32Array(64);
  private foundCount = 0;
  private near: number[] = [];
  private nearD: number[] = [];

  constructor(bounds: SpatialBounds, cell: number) {
    super(bounds, cell);
  }

  abstract count(): number;
  abstract countCells(out: Int32Array): number;

  /** Before a query: brings the cells up to date. */
  protected abstract prepare(): void;
  /** How far beyond its point or box each item may reach (m). */
  protected abstract margin(): number;
  /** Calls `visit` for each item in the cells (i0…i1, j0…j1), each at most once per query. */
  protected abstract scan(i0: number, i1: number, j0: number, j1: number, visit: (id: number) => void): void;
  /** Starts a query: what `scan` uses to list an item once. */
  protected abstract begin(): void;
  /** Distances from an item to a point and a line, and whether it touches a box (margin left out). */
  protected abstract pointDistance(id: number, x: number, z: number): number;
  protected abstract lineDistance(id: number, ax: number, az: number, bx: number, bz: number): number;
  protected abstract touches(id: number, x0: number, z0: number, x1: number, z1: number): boolean;
  /** The box around every item (empty: x0 > x1). */
  protected abstract extent(): SpatialBounds;

  private add = (id: number) => {
    if (this.foundCount === this.found.length) {
      const more = new Int32Array(this.found.length * 2);
      more.set(this.found);
      this.found = more;
    }
    this.found[this.foundCount++] = id;
  };

  /** The found ids, ascending, into `out`. */
  private finish(out: number[]): number[] {
    const list = this.found.subarray(0, this.foundCount);
    list.sort();
    out.length = this.foundCount;
    for (let k = 0; k < this.foundCount; k++) out[k] = list[k];
    this.foundCount = 0;
    return out;
  }

  queryRadius(x: number, z: number, r: number, out: number[]): number[] {
    this.prepare();
    this.stats.queries++;
    this.begin();
    const reach = r + this.margin();
    this.scan(this.col(x - reach), this.col(x + reach), this.row(z - reach), this.row(z + reach), (id) => {
      if (this.pointDistance(id, x, z) <= reach) this.add(id);
    });
    return this.finish(out);
  }

  queryBounds(x0: number, z0: number, x1: number, z1: number, out: number[]): number[] {
    this.prepare();
    this.stats.queries++;
    this.begin();
    const m = this.margin();
    const [ax, bx] = x0 <= x1 ? [x0 - m, x1 + m] : [x1 - m, x0 + m];
    const [az, bz] = z0 <= z1 ? [z0 - m, z1 + m] : [z1 - m, z0 + m];
    this.scan(this.col(ax), this.col(bx), this.row(az), this.row(bz), (id) => {
      if (this.touches(id, ax, az, bx, bz)) this.add(id);
    });
    return this.finish(out);
  }

  querySegment(ax: number, az: number, bx: number, bz: number, pad: number, out: number[]): number[] {
    this.prepare();
    this.stats.queries++;
    this.begin();
    const p = pad + this.margin();
    const visit = (id: number) => {
      if (this.lineDistance(id, ax, az, bx, bz) <= p) this.add(id);
    };
    const dx = bx - ax;
    const dz = bz - az;
    // Column by column: the part of the line within p of the column, widened by p, gives its rows.
    // (Anything within p of the line is within p of it along x and along z.)
    const c0 = this.col(Math.min(ax, bx) - p);
    const c1 = this.col(Math.max(ax, bx) + p);
    for (let i = c0; i <= c1; i++) {
      // The column's x, as far as anything in it can lie (the edge columns hold all beyond), with
      // a hair to spare for rounding at its edges.
      const hair = this.cell * 1e-9;
      const lo = i === 0 ? -Infinity : (i + this.i0) * this.cell - p - hair;
      const hi = i === this.nx - 1 ? Infinity : (i + this.i0 + 1) * this.cell + p + hair;
      let t0 = 0;
      let t1 = 1;
      if (dx === 0) {
        if (ax < lo || ax > hi) continue;
      } else {
        const ta = (lo - ax) / dx;
        const tb = (hi - ax) / dx;
        t0 = Math.max(0, Math.min(ta, tb));
        t1 = Math.min(1, Math.max(ta, tb));
        if (t0 > t1) continue;
      }
      const za = az + t0 * dz;
      const zb = az + t1 * dz;
      this.scan(i, i, this.row(Math.min(za, zb) - p), this.row(Math.max(za, zb) + p), visit);
    }
    return this.finish(out);
  }

  nearest(x: number, z: number, n: number, out: number[], accept?: (id: number) => boolean, distances?: number[]): number[] {
    out.length = 0;
    if (distances) distances.length = 0;
    if (n <= 0) return out;
    this.prepare();
    const e = this.extent();
    if (e.x0 > e.x1) return out;
    const m = this.margin();
    // Beyond this every item is in reach: the farthest corner of the box round them all.
    const all = Math.hypot(Math.max(Math.abs(x - e.x0), Math.abs(x - e.x1)), Math.max(Math.abs(z - e.z0), Math.abs(z - e.z1))) + m;
    const ids = this.near;
    const ds = this.nearD;
    // Wider and wider until it holds n. A radius query lists exactly what is within r (cells only
    // narrow it down), so anything it left out is further than all it found: those n are the nearest.
    for (let r = this.cell; ; r *= 2) {
      this.queryRadius(x, z, r, ids);
      ds.length = 0;
      let k = 0;
      for (const id of ids) {
        if (accept && !accept(id)) continue;
        ids[k++] = id;
        ds.push(Math.max(0, this.pointDistance(id, x, z) - m));
      }
      ids.length = k;
      if (k < n && r < all) continue;
      const order = ids.map((_, i) => i).sort((a, b) => ds[a] - ds[b] || ids[a] - ids[b]);
      for (let i = 0; i < Math.min(n, k); i++) {
        out.push(ids[order[i]]);
        distances?.push(ds[order[i]]);
      }
      return out;
    }
  }
}

/** Things that stay put, each a box (a point is a box of no size). Put in and taken out by hand. */
export class StaticGrid extends Grid {
  /** Each cell's ids, or undefined when it never had any. */
  private readonly cells: (number[] | undefined)[];
  private boxes = new Float64Array(0);
  private live = new Uint8Array(0);
  /** The query that last listed each id (to list it once). */
  private seen = new Uint32Array(0);
  private query = 0;
  private size = 0;
  private box: SpatialBounds | null = null;

  constructor(bounds: SpatialBounds, cell = SPATIAL_CELL) {
    super(bounds, cell);
    this.cells = new Array(this.nx * this.nz);
  }

  /** Puts in item `id`, the box from (x0, z0) to (x1, z1). An id already in is moved. */
  insert(id: number, x0: number, z0: number, x1: number, z1: number): void {
    if (id < 0 || !Number.isInteger(id)) throw new Error(`StaticGrid: id ${id} is not a whole number from 0`);
    if (id < this.size && this.live[id]) this.remove(id);
    this.grow(id + 1);
    const b = this.boxes;
    b[id * 4] = Math.min(x0, x1);
    b[id * 4 + 1] = Math.min(z0, z1);
    b[id * 4 + 2] = Math.max(x0, x1);
    b[id * 4 + 3] = Math.max(z0, z1);
    this.live[id] = 1;
    this.box = null;
    this.eachCell(id, (c) => (this.cells[c] ??= []).push(id));
  }

  /** Takes item `id` out (nothing when it is not in). */
  remove(id: number): void {
    if (id >= this.size || !this.live[id]) return;
    this.live[id] = 0;
    this.box = null;
    this.eachCell(id, (c) => {
      const list = this.cells[c]!;
      list.splice(list.indexOf(id), 1);
    });
  }

  has(id: number): boolean {
    return id < this.size && this.live[id] === 1;
  }

  private grow(n: number): void {
    if (n <= this.size) return;
    if (n > this.live.length) {
      const size = Math.max(n, this.live.length * 2, 16);
      const boxes = new Float64Array(size * 4);
      boxes.set(this.boxes);
      const live = new Uint8Array(size);
      live.set(this.live);
      const seen = new Uint32Array(size);
      seen.set(this.seen);
      [this.boxes, this.live, this.seen] = [boxes, live, seen];
    }
    this.size = n;
  }

  count(): number {
    let n = 0;
    for (let id = 0; id < this.size; id++) n += this.live[id];
    return n;
  }

  countCells(out: Int32Array): number {
    const { nx, nz } = this;
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) out[j * nx + i] = this.cells[i * nz + j]?.length ?? 0;
    return this.count();
  }

  private eachCell(id: number, f: (cell: number) => void): void {
    const b = this.boxes;
    const i0 = this.col(b[id * 4]);
    const i1 = this.col(b[id * 4 + 2]);
    const j0 = this.row(b[id * 4 + 1]);
    const j1 = this.row(b[id * 4 + 3]);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) f(i * this.nz + j);
  }

  protected prepare(): void {}

  protected margin(): number {
    return 0;
  }

  protected begin(): void {
    if (++this.query === 0xffffffff) {
      this.seen.fill(0);
      this.query = 1;
    }
  }

  protected scan(i0: number, i1: number, j0: number, j1: number, visit: (id: number) => void): void {
    const { seen, query } = this;
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        const list = this.cells[i * this.nz + j];
        if (!list) continue;
        for (const id of list) {
          if (seen[id] === query) continue;
          seen[id] = query;
          visit(id);
        }
      }
  }

  protected pointDistance(id: number, x: number, z: number): number {
    const b = this.boxes;
    return boxDistance(x, z, b[id * 4], b[id * 4 + 1], b[id * 4 + 2], b[id * 4 + 3]);
  }

  protected lineDistance(id: number, ax: number, az: number, bx: number, bz: number): number {
    const b = this.boxes;
    return segmentBoxDistance(ax, az, bx, bz, b[id * 4], b[id * 4 + 1], b[id * 4 + 2], b[id * 4 + 3]);
  }

  protected touches(id: number, x0: number, z0: number, x1: number, z1: number): boolean {
    const b = this.boxes;
    return b[id * 4] <= x1 && b[id * 4 + 2] >= x0 && b[id * 4 + 1] <= z1 && b[id * 4 + 3] >= z0;
  }

  protected extent(): SpatialBounds {
    if (this.box) return this.box;
    const e = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity };
    const b = this.boxes;
    for (let id = 0; id < this.size; id++) {
      if (!this.live[id]) continue;
      e.x0 = Math.min(e.x0, b[id * 4]);
      e.z0 = Math.min(e.z0, b[id * 4 + 1]);
      e.x1 = Math.max(e.x1, b[id * 4 + 2]);
      e.z1 = Math.max(e.z1, b[id * 4 + 3]);
    }
    return (this.box = e);
  }
}

/** Where a moving layer's items are: its owner's list, read when the layer sorts them into cells. */
export interface MovingSource {
  /** How many items there are now (ids 0 … count − 1). */
  count(): number;
  /** Writes each item's position; NaN for x leaves it out (away, gone). */
  positions(xs: Float64Array, zs: Float64Array, count: number): void;
}

export interface MovingOptions {
  /** The step now (`world.clock.frame`): the first query of a step sorts the items into cells. */
  tick: () => number;
  /** How far an item may reach beyond its point (m): a person lying down, a car's half length. */
  reach?: number;
  /** The most an item moves in one step (m): what later queries in the same step add. */
  slack?: number;
  cell?: number;
}

/** Things that move: sorted into cells from their owner's positions on the first query of a step. */
export class MovingGrid extends Grid {
  private readonly source: MovingSource;
  private readonly tick: () => number;
  private reach: number;
  /** The most an item moves in one step (m), as the owner promised (`MovingOptions.slack`). */
  readonly slack: number;
  /** Times `invalidate()` was called since the start: someone moved further than `slack` on purpose. */
  invalidations = 0;
  private xs = new Float64Array(0);
  private zs = new Float64Array(0);
  /** `count` and `countCells` read into these. */
  private readX = new Float64Array(0);
  private readZ = new Float64Array(0);
  /** Counting sort: cell c holds `order[start[c] … start[c + 1])`, each in ascending id. */
  private readonly start: Int32Array;
  private readonly cursor: Int32Array;
  private order = new Int32Array(0);
  /** Each item's cell as last sorted (−1: left out). */
  private cellOf = new Int32Array(0);
  private items = 0;
  private binnedAt = NaN;
  /** Whether the cells were sorted in this query (no slack needed: the positions are now). */
  private fresh = false;
  private box: SpatialBounds = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity };
  /** Whether `box` holds the items as last sorted. */
  private boxed = false;

  constructor(bounds: SpatialBounds, source: MovingSource, options: MovingOptions) {
    super(bounds, options.cell ?? SPATIAL_CELL);
    this.source = source;
    this.tick = options.tick;
    this.reach = options.reach ?? 0;
    this.slack = options.slack ?? 0;
    this.start = new Int32Array(this.nx * this.nz + 1);
    this.cursor = new Int32Array(this.nx * this.nz);
  }

  /** Someone was moved further than a step's walk or drive (teleported, put in a car): sort anew. */
  invalidate(): void {
    this.binnedAt = NaN;
    this.invalidations++;
  }

  /** A bigger reach for an item (a taller person): only ever widens what a query looks at. */
  widen(reach: number): void {
    if (reach > this.reach) this.reach = reach;
  }

  /**
   * Every item's position now, from the owner, into `xs` and `zs` (NaN for x: left out), grown when
   * too short; returns how many items. Only reads: no sorting, no stats (`?simLodCheck=1`).
   */
  peek(into: { xs: Float64Array; zs: Float64Array }): number {
    const n = this.source.count();
    if (n > into.xs.length) {
      into.xs = new Float64Array(Math.max(n, into.xs.length * 2, 16));
      into.zs = new Float64Array(into.xs.length);
    }
    into.xs.fill(NaN, 0, n);
    this.source.positions(into.xs, into.zs, n);
    return n;
  }

  /** Each item's position as last sorted (NaN: left out). For tests and the debug view. */
  position(id: number): [number, number] {
    return [this.xs[id], this.zs[id]];
  }

  /** Read straight from the owner into scratch arrays, so what the queries use is left alone. */
  private read(): number {
    const n = this.source.count();
    if (n > this.readX.length) {
      this.readX = new Float64Array(n);
      this.readZ = new Float64Array(n);
    }
    this.readX.fill(NaN, 0, n);
    this.source.positions(this.readX, this.readZ, n);
    return n;
  }

  count(): number {
    const n = this.read();
    let live = 0;
    for (let id = 0; id < n; id++) if (this.readX[id] === this.readX[id]) live++;
    return live;
  }

  countCells(out: Int32Array): number {
    const n = this.read();
    out.fill(0);
    let live = 0;
    for (let id = 0; id < n; id++) {
      const x = this.readX[id];
      if (x !== x) continue;
      out[this.row(this.readZ[id]) * this.nx + this.col(x)]++;
      live++;
    }
    return live;
  }

  /** Sorts every item into its cell now, whatever the step. */
  bin(): void {
    const n = this.source.count();
    if (n > this.xs.length) {
      const size = Math.max(n, this.xs.length * 2, 16);
      this.xs = new Float64Array(size);
      this.zs = new Float64Array(size);
      this.order = new Int32Array(size);
      this.cellOf = new Int32Array(size);
    }
    const { xs, zs, start, cursor } = this;
    const order = this.order;
    xs.fill(NaN, 0, n);
    this.source.positions(xs, zs, n);
    countingSort(xs, zs, n, this.x0, this.z0, this.inv, this.nx, this.nz, this.cellOf, start, cursor, order);
    this.items = n;
    this.boxed = false;
    this.binnedAt = this.tick();
    this.stats.bins++;
  }

  protected prepare(): void {
    // Anyone added since the last sort (a service spawns someone mid-step) is in no cell yet.
    this.fresh = this.binnedAt !== this.tick() || this.source.count() !== this.items;
    if (this.fresh) this.bin();
  }

  protected margin(): number {
    return this.reach + (this.fresh ? 0 : this.slack);
  }

  /** Items sit in one cell each: nothing to keep track of. */
  protected begin(): void {}

  protected scan(i0: number, i1: number, j0: number, j1: number, visit: (id: number) => void): void {
    const { start, order, nz } = this;
    for (let i = i0; i <= i1; i++) {
      // A column's cells follow each other: one run from its first row to its last.
      const to = start[i * nz + j1 + 1];
      for (let k = start[i * nz + j0]; k < to; k++) visit(order[k]);
    }
  }

  protected pointDistance(id: number, x: number, z: number): number {
    const dx = this.xs[id] - x;
    const dz = this.zs[id] - z;
    return Math.sqrt(dx * dx + dz * dz);
  }

  protected lineDistance(id: number, ax: number, az: number, bx: number, bz: number): number {
    return segmentDistance(this.xs[id], this.zs[id], ax, az, bx, bz);
  }

  protected touches(id: number, x0: number, z0: number, x1: number, z1: number): boolean {
    const x = this.xs[id];
    const z = this.zs[id];
    return x >= x0 && x <= x1 && z >= z0 && z <= z1;
  }

  protected extent(): SpatialBounds {
    if (this.boxed) return this.box;
    const b = this.box;
    b.x0 = b.z0 = Infinity;
    b.x1 = b.z1 = -Infinity;
    for (let id = 0; id < this.items; id++) {
      if (this.cellOf[id] < 0) continue;
      b.x0 = Math.min(b.x0, this.xs[id]);
      b.x1 = Math.max(b.x1, this.xs[id]);
      b.z0 = Math.min(b.z0, this.zs[id]);
      b.z1 = Math.max(b.z1, this.zs[id]);
    }
    this.boxed = true;
    return b;
  }
}

/**
 * What an index answer missed (`?spatialCheck=1` compares it with a full scan): how many of the ids
 * in 0 … count − 1 that `wanted` takes are not in `found`, plus one for each place `found` is not
 * strictly ascending. `wanted` must be the consumer's own test, pure: no rng, no state, no meshes.
 */
export function missingFromIndex(found: readonly number[], count: number, wanted: (id: number) => boolean): number {
  let missing = 0;
  for (let k = 1; k < found.length; k++) if (found[k] <= found[k - 1]) missing++;
  let k = 0;
  for (let id = 0; id < count; id++) {
    if (!wanted(id)) continue;
    while (k < found.length && found[k] < id) k++;
    if (found[k] !== id) missing++;
  }
  return missing;
}

/**
 * Sorts points into cells (counting sort): cell c then holds `order[start[c] … start[c + 1])`, in
 * ascending id; `cellOf[id]` is −1 for a point left out (NaN). The same cell sums as `Grid.col` and
 * `Grid.row`. A plain function of typed arrays and numbers: it runs for everyone on every step that
 * asks, and stays fast this way.
 */
function countingSort(
  xs: Float64Array, zs: Float64Array, n: number, x0: number, z0: number, inv: number, nx: number, nz: number,
  cellOf: Int32Array, start: Int32Array, cursor: Int32Array, order: Int32Array,
): void {
  start.fill(0);
  for (let id = 0; id < n; id++) {
    const x = xs[id];
    const z = zs[id];
    if (x !== x || z !== z) {
      cellOf[id] = -1;
      continue;
    }
    const u = (x - x0) * inv;
    const v = (z - z0) * inv;
    const c = (u <= 0 ? 0 : u >= nx ? nx - 1 : u | 0) * nz + (v <= 0 ? 0 : v >= nz ? nz - 1 : v | 0);
    cellOf[id] = c;
    start[c + 1]++;
  }
  const cells = cursor.length;
  let sum = 0;
  for (let c = 0; c < cells; c++) {
    cursor[c] = sum;
    sum += start[c + 1];
    start[c + 1] = sum;
  }
  for (let id = 0; id < n; id++) {
    const c = cellOf[id];
    if (c >= 0) order[cursor[c]++] = id;
  }
}

/** A world's layers by name (`people`, `cars`, `bicycles`, `buildings`, `plants`). */
export class SpatialLayers {
  private readonly layers = new Map<string, SpatialLayer>();
  private readonly steps = new Map<string, { queries: number; bins: number }>();
  private readonly before = new Map<string, { queries: number; bins: number }>();

  constructor(readonly bounds: SpatialBounds) {}

  /** Adds a layer; a name is used once. */
  register<L extends SpatialLayer>(name: string, layer: L): L {
    if (this.layers.has(name)) throw new Error(`Spatial layer "${name}" registered twice`);
    this.layers.set(name, layer);
    this.steps.set(name, { queries: 0, bins: 0 });
    this.before.set(name, { queries: 0, bins: 0 });
    return layer;
  }

  get<L extends SpatialLayer = SpatialLayer>(name: string): L {
    const layer = this.layers.get(name);
    if (!layer) throw new Error(`No spatial layer "${name}". Known: ${[...this.layers.keys()].join(', ')}`);
    return layer as L;
  }

  /** The layer, or undefined when there is none (a city without bicycles). */
  find<L extends SpatialLayer = SpatialLayer>(name: string): L | undefined {
    return this.layers.get(name) as L | undefined;
  }

  /** A step starts and ends: what each layer's `stats` grew in between is `lastStep`. */
  beginStep(): void {
    for (const [name, layer] of this.layers) {
      const b = this.before.get(name)!;
      b.queries = layer.stats.queries;
      b.bins = layer.stats.bins;
    }
  }

  endStep(): void {
    for (const [name, layer] of this.layers) {
      const b = this.before.get(name)!;
      const s = this.steps.get(name)!;
      s.queries = layer.stats.queries - b.queries;
      s.bins = layer.stats.bins - b.bins;
    }
  }

  /** Queries and sorts during the last simulation step (not those of the page, between steps). */
  lastStep(name: string): Readonly<{ queries: number; bins: number }> {
    return this.steps.get(name)!;
  }

  names(): string[] {
    return [...this.layers.keys()];
  }
}
