/**
 * Asks for buildings to be broken up ahead of time, in a Web Worker (fractureWorker.ts), and hands
 * out the parts. When the worker is not done (or there is none, as in unit tests) the parts are made
 * right away with the same code: the result is the same either way, only the wait differs, so the
 * game stays repeatable.
 */
import { fracture, type Fractured } from './fracture';
import type { BuildingPlan } from './plan';
import type { BuildingSettings } from './settings';

export class Fracturer {
  private worker: Worker | null = null;
  private readonly ready = new Map<string, Fractured>();
  private readonly asked = new Set<string>();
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
        if (!this.ready.has(e.data.id)) this.ready.set(e.data.id, e.data);
      };
      this.worker.onerror = () => {
        this.worker?.terminate();
        this.worker = null;
      };
    } catch {
      this.worker = null;
    }
  }

  /** It may be hit soon: break it up in the background. */
  expect(plan: BuildingPlan): void {
    if (!this.worker || this.asked.has(plan.id) || this.ready.has(plan.id)) return;
    this.asked.add(plan.id);
    this.worker.postMessage({ plan, settings: this.settings, ground: this.ground });
  }

  /** The parts, now: from the worker if it is done, else made here. */
  take(plan: BuildingPlan): Fractured {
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
}
