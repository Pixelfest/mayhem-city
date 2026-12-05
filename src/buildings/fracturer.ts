/**
 * Asks for buildings to be broken up ahead of time, in a Web Worker (fractureWorker.ts), and hands
 * out the parts. When the worker is not done (or there is none, as in unit tests) the parts are made
 * right away with the same code: the result is the same either way, only the wait differs, so the
 * game stays repeatable.
 *
 * A few workers (one per spare core, at most `MOST_WORKERS`) each get one building at a time, so
 * what matters most goes first: what a nuke is coming for (`reserve`), what a rocket or your aim
 * is on (`expect`), then the buildings around you (`prefetch`). Made parts are kept only for
 * those, so the cache stays small.
 */
import { fracture, type Fractured } from './fracture';
import type { BuildingPlan } from './plan';
import type { BuildingSettings } from './settings';

/** Most recently aimed-at buildings whose parts are kept until hit. */
const KEEP_AIMED = 4;
/** Most workers, however many cores there are. */
const MOST_WORKERS = 4;

export class Fracturer {
  private workers: Worker[] = [];
  private readonly ready = new Map<string, Fractured>();
  /** The building each worker is on now (null: free). */
  private readonly busy = new Map<Worker, string | null>();
  /** Aimed at, the latest first: next for the worker, and kept until hit. */
  private aimed: BuildingPlan[] = [];
  /** Around you, nearest first: for the worker when nothing is aimed at. */
  private around: BuildingPlan[] = [];
  /** In reach of a nuke that is coming, nearest first: before anything else, and kept until hit. */
  private reserved: BuildingPlan[] = [];
  /** Already hit: anything the worker still sends for them is not needed. */
  private readonly taken = new Set<string>();
  /** Made by the worker, and made on the spot because it was late (for tests and speed checks). */
  early = 0;
  late = 0;

  constructor(
    private readonly settings: BuildingSettings,
    private readonly ground: number,
  ) {
    if (typeof Worker === 'undefined') return;
    const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;
    const count = Math.max(1, Math.min(MOST_WORKERS, cores - 1));
    for (let i = 0; i < count; i++) {
      try {
        const worker = new Worker(new URL('./fractureWorker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = (e: MessageEvent<Fractured>) => {
          const { id } = e.data;
          this.busy.set(worker, null);
          if (!this.taken.has(id) && this.wanted(id)) this.ready.set(id, e.data);
          this.pump();
        };
        worker.onerror = () => {
          worker.terminate();
          this.workers = this.workers.filter((w) => w !== worker);
          this.busy.delete(worker);
        };
        this.workers.push(worker);
        this.busy.set(worker, null);
      } catch {
        break;
      }
    }
  }

  /** It may be hit soon: break it up in the background, before anything else. */
  expect(plan: BuildingPlan): void {
    if (!this.workers.length || this.taken.has(plan.id)) return;
    this.aimed = [plan, ...this.aimed.filter((p) => p.id !== plan.id)].slice(0, KEEP_AIMED);
    this.pump();
  }

  /** These are around you, nearest first: break them up when the worker has nothing more urgent. */
  prefetch(plans: BuildingPlan[]): void {
    if (!this.workers.length) return;
    this.around = plans.filter((p) => !this.taken.has(p.id));
    for (const id of this.ready.keys()) if (!this.wanted(id)) this.ready.delete(id);
    this.pump();
  }

  /**
   * A nuke is coming: break these up first, nearest first, and keep them until hit (aiming the
   * launcher meanwhile does not push them out). An empty list lets go of them.
   */
  reserve(plans: BuildingPlan[]): void {
    if (!this.workers.length) return;
    this.reserved = plans.filter((p) => !this.taken.has(p.id));
    for (const id of this.ready.keys()) if (!this.wanted(id)) this.ready.delete(id);
    this.pump();
  }

  /** A worker has broken this one up already (taking it costs nothing). */
  isReady(id: string): boolean {
    return this.ready.has(id);
  }

  /** The parts, now: from a worker if it is done, else made here. */
  take(plan: BuildingPlan): Fractured {
    this.taken.add(plan.id);
    this.aimed = this.aimed.filter((p) => p.id !== plan.id);
    this.around = this.around.filter((p) => p.id !== plan.id);
    this.reserved = this.reserved.filter((p) => p.id !== plan.id);
    const done = this.ready.get(plan.id);
    this.ready.delete(plan.id);
    if (done) this.early++;
    else this.late++;
    return done ?? fracture(plan, this.settings, this.ground);
  }

  /**
   * The parts, now, to look at or cut up elsewhere (a nuke): the building is not taken, so it can
   * still be broken up again later (if a countdown is stopped and a rocket hits it).
   */
  peek(plan: BuildingPlan): Fractured {
    this.reserved = this.reserved.filter((p) => p.id !== plan.id);
    const done = this.ready.get(plan.id);
    this.ready.delete(plan.id);
    if (done) this.early++;
    else this.late++;
    return done ?? fracture(plan, this.settings, this.ground);
  }

  dispose(): void {
    for (const w of this.workers) w.terminate();
    this.workers = [];
  }

  private wanted(id: string): boolean {
    return this.aimed.some((p) => p.id === id) || this.around.some((p) => p.id === id) || this.reserved.some((p) => p.id === id);
  }

  /** Give each free worker the next building no worker is on yet. */
  private pump(): void {
    const free = this.workers.filter((w) => !this.busy.get(w));
    if (!free.length) return;
    const on = new Set(this.busy.values());
    const queue = [...this.reserved, ...this.aimed, ...this.around];
    let k = 0;
    for (const worker of free) {
      while (k < queue.length && (this.ready.has(queue[k].id) || on.has(queue[k].id))) k++;
      if (k >= queue.length) return;
      const next = queue[k++];
      on.add(next.id);
      this.busy.set(worker, next.id);
      worker.postMessage({ plan: next, settings: this.settings, ground: this.ground });
    }
  }
}
