/**
 * Routes a big vehicle fits through: the shortest legal route whose every stretch is free of fixed
 * scenery. Testing a stretch is what costs (a collision test per half metre), so a route is planned
 * first and only the stretches on it are tested; a blocked one is left out and the route planned
 * again. That ends with the same route as testing the whole town beforehand. No three.js.
 */
import type { LaneGraph, LanePosition, LaneRoute, Segment } from './lanes';

/**
 * Work that can be spread over steps: before each piece it yields what that piece costs (one per
 * lane looked at, segment planned over or pose tested), so whoever runs it can stop in time.
 */
export type Work<T> = Generator<number, T, void>;

/** Does all of it now. */
export function finish<T>(work: Work<T>): T {
  for (;;) {
    const result = work.next();
    if (result.done) return result.value;
  }
}

export interface PathTest {
  /** Whether the vehicle may use a segment at all (its bends); cheap, asked before anything else. */
  allows?(segment: Segment): boolean;
  /** How many poses `clear` tests over this many metres. */
  samples(metres: number): number;
  /** Whether it fits everywhere from `start` to `end` metres along the segment. */
  clear(segment: Segment, start: number, end: number): boolean;
}

/** Shortest travel times from one place, worked out only as far as the goals asked for. */
export class ClearRoutes {
  private costs = new Map<number, number>();
  private parents = new Map<number, number>();
  private pending = new Set<number>();
  private settled = new Set<number>();
  /** Segments tested from end to end, and the rest of the lane it starts on. */
  private readonly whole = new Map<number, boolean>();
  private startClear?: boolean;

  constructor(private readonly graph: LaneGraph, private readonly from: LanePosition, private readonly test: PathTest) {
    this.plant();
  }

  /** The same answer as `findLaneRoute` with every segment tested over the part the route uses. */
  *to(to: LanePosition): Work<LaneRoute | null> {
    const { graph, from, test } = this;
    const start = graph.segments[from.lane];
    const end = graph.segments[to.lane];
    if (!start || !end || !this.allows(start) || !this.allows(end) ||
        !(from.s >= 0 && from.s <= start.length && to.s >= 0 && to.s <= end.length)) return null;
    if (start === end && from.s <= to.s) {
      yield test.samples(to.s - from.s);
      return test.clear(start, from.s, to.s) ? { segments: [start.id], seconds: (to.s - from.s) / start.limit } : null;
    }
    if (this.startClear === undefined) {
      yield test.samples(start.length - from.s);
      this.startClear = test.clear(start, from.s, start.length);
    }
    if (!this.startClear) return null;
    yield test.samples(to.s);
    if (!test.clear(end, 0, to.s)) return null;
    for (;;) {
      while (!this.settled.has(end.id)) {
        if (!this.pending.size) return null;
        yield 1;
        this.settle();
      }
      const segments = this.trace(end.id);
      if (yield* this.fits(segments)) return { segments, seconds: this.costs.get(end.id)! + to.s / end.limit };
      this.plant();
    }
  }

  private allows(segment: Segment): boolean {
    return !segment.bicycleOnly && (this.test.allows?.(segment) ?? true);
  }

  /** Whether everything between the first and last segment is clear, up to the first that is not. */
  private *fits(segments: number[]): Work<boolean> {
    for (const id of segments.slice(1, -1)) {
      let clear = this.whole.get(id);
      if (clear === undefined) {
        const segment = this.graph.segments[id];
        yield this.test.samples(segment.length);
        clear = this.test.clear(segment, 0, segment.length);
        this.whole.set(id, clear);
      }
      if (!clear) return false;
    }
    return true;
  }

  /** Starts planning afresh, round the segments known to be blocked. */
  private plant(): void {
    this.costs = new Map();
    this.parents = new Map();
    this.pending = new Set();
    this.settled = new Set();
    const start = this.graph.segments[this.from.lane];
    for (const id of start?.next ?? []) this.enqueue(id, (start.length - this.from.s) / start.limit);
  }

  private enqueue(id: number, cost: number, parent?: number): void {
    if (cost >= (this.costs.get(id) ?? Infinity) || !this.allows(this.graph.segments[id])) return;
    this.costs.set(id, cost);
    if (parent !== undefined) this.parents.set(id, parent);
    this.pending.add(id);
  }

  /** Takes the nearest segment. A blocked one can still be a goal (the stop lies before the block). */
  private settle(): void {
    let id = -1;
    let cost = Infinity;
    for (const candidate of this.pending) {
      const time = this.costs.get(candidate)!;
      if (time < cost || (time === cost && candidate < id)) {
        id = candidate;
        cost = time;
      }
    }
    this.pending.delete(id);
    this.settled.add(id);
    if (id === this.from.lane || this.whole.get(id) === false) return;
    const segment = this.graph.segments[id];
    for (const next of segment.next) this.enqueue(next, cost + segment.length / segment.limit, id);
  }

  private trace(id: number): number[] {
    const segments = [id];
    while (this.parents.has(id)) segments.push(id = this.parents.get(id)!);
    segments.push(this.from.lane);
    return segments.reverse();
  }
}
