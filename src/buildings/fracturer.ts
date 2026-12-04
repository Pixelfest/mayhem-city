/**
 * Asks for buildings to be broken up ahead of time, in a Web Worker (fractureWorker.ts), and hands
 * out the parts. When the worker is not done (or there is none, as in unit tests) the parts are made
 * right away with the same code: the result is the same either way, only the wait differs, so the
 * game stays repeatable.
 *
 * The worker gets one building at a time, so what matters most goes first: what a rocket or your
 * aim is on (`expect`), then the buildings around you (`prefetch`). Made parts are kept only for
 * those, so the cache stays small.
 */
import { fracture, type Fractured } from './fracture';
import type { BuildingPlan } from './plan';
import type { BuildingSettings } from './settings';

/** Most recently aimed-at buildings whose parts are kept until hit. */
const KEEP_AIMED = 4;

export class Fracturer {
  private worker: Worker | null = null;
  private readonly ready = new Map<string, Fractured>();
  /** The building the worker is on now. */
  private busy: string | null = null;
  /** Aimed at, the latest first: next for the worker, and kept until hit. */
  private aimed: BuildingPlan[] = [];
  /** Around you, nearest first: for the worker when nothing is aimed at. */
  private around: BuildingPlan[] = [];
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
    try {
      this.worker = new Worker(new URL('./fractureWorker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<Fractured>) => {
        const { id } = e.data;
        this.busy = null;
        if (!this.taken.has(id) && this.wanted(id)) this.ready.set(id, e.data);
        this.pump();
      };
      this.worker.onerror = () => {
        this.worker?.terminate();
        this.worker = null;
      };
    } catch {
      this.worker = null;
    }
  }

  /** It may be hit soon: break it up in the background, before anything else. */
  expect(plan: BuildingPlan): void {
    if (!this.worker || this.taken.has(plan.id)) return;
    this.aimed = [plan, ...this.aimed.filter((p) => p.id !== plan.id)].slice(0, KEEP_AIMED);
    this.pump();
  }

  /** These are around you, nearest first: break them up when the worker has nothing more urgent. */
  prefetch(plans: BuildingPlan[]): void {
    if (!this.worker) return;
    this.around = plans.filter((p) => !this.taken.has(p.id));
    for (const id of this.ready.keys()) if (!this.wanted(id)) this.ready.delete(id);
    this.pump();
  }

  /** The parts, now: from the worker if it is done, else made here. */
  take(plan: BuildingPlan): Fractured {
    this.taken.add(plan.id);
    this.aimed = this.aimed.filter((p) => p.id !== plan.id);
    this.around = this.around.filter((p) => p.id !== plan.id);
    const done = this.ready.get(plan.id);
    this.ready.delete(plan.id);
    if (done) this.early++;
    else this.late++;
    return done ?? fracture(plan, this.settings, this.ground);
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
  }

  private wanted(id: string): boolean {
    return this.aimed.some((p) => p.id === id) || this.around.some((p) => p.id === id);
  }

  /** Give the worker the next building, if it is free. */
  private pump(): void {
    if (!this.worker || this.busy) return;
    const next = [...this.aimed, ...this.around].find((p) => !this.ready.has(p.id));
    if (!next) return;
    this.busy = next.id;
    this.worker.postMessage({ plan: next, settings: this.settings, ground: this.ground });
  }
}
