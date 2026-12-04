import type { StepProbe } from '../core/world';
import { realMs } from './loop';

/** What the timing overlay shows: averages over the last half second or so. */
export interface PerfReport {
  /** Real milliseconds between drawn frames, and frames per second. */
  frameMs: number;
  fps: number;
  /** Simulation steps per drawn frame (1 at 60 fps keeps up with real time). */
  stepsPerFrame: number;
  /** Simulated time per real time, at the chosen time scale (1: the world keeps up). */
  worldSpeed: number;
  /** The most steps the step budget allowed per frame. */
  stepLimit: number;
  /** Milliseconds per step, by part: `update <module>`, `physics rapier`, `after <module>`. */
  step: Record<string, number>;
  stepTotal: number;
  /** Milliseconds per drawn frame, by part (processor time; the graphics card works after). */
  draw: Record<string, number>;
  drawTotal: number;
  /** Milliseconds per frame on the graphics card; null when the browser does not tell. */
  gpu: number | null;
  /** Milliseconds per frame spent neither stepping nor drawing: the browser, waiting for the graphics card. */
  other: number;
  drawCalls: number;
  triangles: number;
}

/** How much real time one report covers (seconds). */
const WINDOW = 0.5;

/**
 * Times the parts of every step (as the world's `probe`) and of every drawn frame, and sums them
 * into a report every half second. Page side: it reads real time through `realMs`.
 */
export class PerfMeter implements StepProbe {
  report: PerfReport | null = null;
  private t = 0;
  private readonly stepSums = new Map<string, number>();
  private readonly drawSums = new Map<string, number>();
  private steps = 0;
  private draws = 0;
  private frames = 0;
  private real = 0;
  private sim = 0;
  private limit = 0;
  private readonly gpu: GpuTimer | null;

  constructor(gl: WebGL2RenderingContext | null) {
    this.gpu = gl ? GpuTimer.create(gl) : null;
  }

  begin(): void {
    this.steps++;
    this.t = realMs();
  }

  mark(part: 'update' | 'physics' | 'after', id: string): void {
    this.t = add(this.stepSums, `${part} ${id}`, this.t);
  }

  /** Start timing a drawn frame. */
  drawBegin(): void {
    this.draws++;
    this.t = realMs();
  }

  /** End one part of drawing the frame. */
  drawMark(label: string): void {
    this.t = add(this.drawSums, label, this.t);
  }

  gpuBegin(): void {
    this.gpu?.begin();
  }

  gpuEnd(): void {
    this.gpu?.end();
  }

  /**
   * One frame of the loop: `realDt` real seconds since the last, `simDt` simulated seconds run
   * (already divided by the time scale), `limit` the steps the budget allowed. Returns true when
   * a new report is ready.
   */
  frame(realDt: number, simDt: number, limit: number, counts: { drawCalls: number; triangles: number }): boolean {
    this.frames++;
    this.real += realDt;
    this.sim += simDt;
    this.limit += Math.min(limit, 99);
    this.gpu?.poll();
    if (this.real < WINDOW) return false;
    const per = (sums: Map<string, number>, n: number) => {
      const out: Record<string, number> = {};
      let total = 0;
      for (const [k, v] of [...sums].sort((a, b) => b[1] - a[1])) {
        const ms = n ? v / n : 0;
        total += ms;
        out[k] = round(ms);
      }
      return { out, total };
    };
    const step = per(this.stepSums, this.steps);
    const draw = per(this.drawSums, this.draws);
    const frameMs = (this.real * 1000) / this.frames;
    const stepsPerFrame = this.steps / this.frames;
    this.report = {
      frameMs: round(frameMs),
      fps: round(this.frames / this.real),
      stepsPerFrame: round(stepsPerFrame),
      worldSpeed: round(this.sim / this.real),
      stepLimit: round(this.limit / this.frames),
      step: step.out,
      stepTotal: round(step.total),
      draw: draw.out,
      drawTotal: round(draw.total),
      gpu: this.gpu?.take() ?? null,
      other: round(Math.max(0, frameMs - stepsPerFrame * step.total - (this.draws / this.frames) * draw.total)),
      ...counts,
    };
    this.stepSums.clear();
    this.drawSums.clear();
    this.steps = this.draws = this.frames = 0;
    this.real = this.sim = this.limit = 0;
    return true;
  }

  /** The report as the overlay's text. */
  text(): string {
    const r = this.report;
    if (!r) return 'Timing… (I hides this)';
    const rows = (o: Record<string, number>) =>
      Object.entries(o)
        .filter(([, ms]) => ms >= 0.05)
        .slice(0, 12)
        .map(([k, ms]) => `  ${k.padEnd(24)}${ms.toFixed(2).padStart(7)}`);
    return [
      `${r.fps.toFixed(0)} fps · ${r.frameMs.toFixed(1)} ms a frame`,
      `${r.stepsPerFrame.toFixed(2)} steps a frame (budget ${r.stepLimit >= 99 ? 'any' : r.stepLimit.toFixed(1)}) · world at ${Math.round(r.worldSpeed * 100)}%`,
      '',
      `Per step (ms)${r.stepTotal.toFixed(2).padStart(24)}`,
      ...rows(r.step),
      '',
      `Per frame, drawing (ms)${r.drawTotal.toFixed(2).padStart(14)}`,
      ...rows(r.draw),
      `Graphics card (ms)${r.gpu === null ? '   not available' : r.gpu.toFixed(2).padStart(19)}`,
      `Other: browser, waiting (ms)${r.other.toFixed(2).padStart(9)}`,
      '',
      `${r.drawCalls} draw calls · ${(r.triangles / 1000).toFixed(0)}k triangles`,
    ].join('\n');
  }
}

function add(sums: Map<string, number>, key: string, since: number): number {
  const now = realMs();
  sums.set(key, (sums.get(key) ?? 0) + now - since);
  return now;
}

function round(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Time spent on the graphics card, from `EXT_disjoint_timer_query_webgl2` where the browser offers
 * it. Results arrive a few frames late; at most one query runs at a time.
 */
class GpuTimer {
  private active: WebGLQuery | null = null;
  private readonly pending: WebGLQuery[] = [];
  private total = 0;
  private count = 0;

  private constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number },
  ) {}

  static create(gl: WebGL2RenderingContext): GpuTimer | null {
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
    return ext ? new GpuTimer(gl, ext) : null;
  }

  begin(): void {
    // A few results still to come: skip this frame rather than pile up queries.
    if (this.active || this.pending.length >= 4) return;
    const q = this.gl.createQuery();
    if (!q) return;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.active = q;
  }

  end(): void {
    if (!this.active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(this.active);
    this.active = null;
  }

  poll(): void {
    const { gl } = this;
    while (this.pending.length) {
      const q = this.pending[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      if (!gl.getParameter(this.ext.GPU_DISJOINT_EXT)) {
        this.total += gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
        this.count++;
      }
      gl.deleteQuery(q);
      this.pending.shift();
    }
  }

  /** The average since the last call, or null when nothing came back. */
  take(): number | null {
    const v = this.count ? round(this.total / this.count) : null;
    this.total = this.count = 0;
    return v;
  }
}
