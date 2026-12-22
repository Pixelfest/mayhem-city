import { test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';

/**
 * Performance baseline (plan B, phase 0): the sandbox at 200–1200 lots, step by step and module by
 * module, plus a step-and-draw frame, what a frame draws and what a rocket on a building costs. It
 * asserts nothing: compare the tables before and after a change, on the same machine. Headless
 * Chromium renders in software, so render times here are CPU-side only (draw calls and triangles
 * are real counts). See docs/plans/PERFORMANCE.md.
 *
 * 800 lots by default; `BASELINE_LOTS=all` measures 200, 400, 800 and 1200 (at the start and end of
 * a phase), `BASELINE_LOTS=200,800` picks sizes, `BASELINE_SEED=7` the seed. Results also go to
 * `perf-results/baseline-seed<seed>.json`, which `npm run perf:compare` sets beside the reference.
 *
 * Simulation LOD is on, as in the game. `BASELINE_SIMLOD=0` measures with it off (`simLod=0`, rows
 * "… lots LOD off"), `BASELINE_SIMLOD=both` each size on and then off in the same run: what LOD wins,
 * without the drift of the machine between two runs.
 *
 * `BASELINE_CASES` picks what is measured (comma-separated, default `sandbox`): `buildings`,
 * `walkers`, `traffic`, `dense` (8,000 walkers at 800 lots), `chaos` (cars burning, the emergency
 * services out, a car fleeing) and `chaos-wrecks` (chaos with 16 damaged buildings), rows such as
 * "800 lots chaos"; see `src/scenarios/measure.ts`. Only the sandbox case fires rockets. The chaos
 * cases run 20 s of game time before the measured steps, and a second table says what went on
 * during those steps.
 *
 * Rockets: `cold (ms)` and `prepared (ms)` are the median of `BASELINE_BLASTS` hits (default 3) on
 * buildings of 5 to 7 storeys, the same targets every run. The hits of one size share a page, so
 * later ones run among the debris of earlier ones.
 */
const LOTS_ARG = process.env.BASELINE_LOTS ?? '800';
const LOTS = (LOTS_ARG === 'all' ? '200,400,800,1200' : LOTS_ARG).split(',').map(Number);
const SEED = Number(process.env.BASELINE_SEED ?? 1);
const STEPS = 300;
/** How many rocket hits of each kind per size: the table shows their median, min and max. */
const BLASTS = Number(process.env.BASELINE_BLASTS ?? 3);
/** The storeys a target building has, so hits compare between sizes (the cost grows with them). */
const STOREYS = [5, 7] as const;
const SIMLOD = process.env.BASELINE_SIMLOD ?? '1';
/** The runs per size: LOD on (the game), off, or both. */
const VARIANTS = (SIMLOD === 'both' ? [true, false] : [SIMLOD !== '0']).map((on) => ({
  query: on ? '' : '&simLod=0',
  label: on ? '' : ' LOD off',
  column: on ? '' : ' off',
}));

/** What `BASELINE_CASES` can pick: the scenario, and the steps before the measured ones. */
const ALL_CASES: Record<string, { scenario: string; settle: number }> = {
  sandbox: { scenario: 'sandbox', settle: 60 },
  buildings: { scenario: 'measure-buildings', settle: 60 },
  walkers: { scenario: 'measure-walkers', settle: 60 },
  traffic: { scenario: 'measure-traffic', settle: 60 },
  dense: { scenario: 'measure-dense', settle: 60 },
  chaos: { scenario: 'measure-chaos', settle: 1200 },
  'chaos-wrecks': { scenario: 'measure-wrecks', settle: 1200 },
};
const CASES = (process.env.BASELINE_CASES || 'sandbox').split(',').map((name) => {
  const found = ALL_CASES[name.trim()];
  if (!found) throw new Error(`Unknown case "${name}" in BASELINE_CASES. Known: ${Object.keys(ALL_CASES).join(', ')}`);
  return { name: name.trim(), ...found };
});

test('baseline', async ({ context }) => {
  test.setTimeout(Math.max(600_000, 150_000 * LOTS.length * CASES.length * VARIANTS.length));
  const checks: Record<string, Record<string, number | string>> = {};
  const summary: Record<string, Record<string, number | string>> = {};
  const modules: Record<string, Record<string, number>> = {};
  // A throwaway city first: the first page of a fresh dev server steps up to 30% slower.
  const warmup = await context.newPage();
  await warmup.goto(`/?scenario=sandbox&seed=${SEED}&lots=200&paused=1&detail=medium`);
  await warmup.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 600_000 });
  await warmup.evaluate(() => { const { world } = window.mc!.game; for (let i = 0; i < 300; i++) world.step(world.clock.tick()); });
  await warmup.close();
  for (const lots of LOTS) for (const kind of CASES) for (const variant of VARIANTS) {
    const size = `${lots} lots${kind.name === 'sandbox' ? '' : ` ${kind.name}`}${variant.label}`;
    const column = `${lots}${kind.name === 'sandbox' ? '' : ` ${kind.name}`}${variant.column}`;
    // A fresh page per size, so a load never pays for tearing down the city before it.
    const page = await context.newPage();
    const t0 = Date.now();
    await page.goto(`/?scenario=${kind.scenario}&seed=${SEED}&lots=${lots}&paused=1&detail=medium${variant.query}`);
    await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 600_000 });
    const loadS = (Date.now() - t0) / 1000;

    const r = await page.evaluate(({ steps, settle }) => {
      const mc = window.mc!;
      const { game } = mc;
      const { world, rig } = game;
      const g = game as unknown as Record<string, any>;
      const now = () => performance.now();
      const round = (v: number) => Math.round(v * 100) / 100;
      const pct = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))];
      const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;

      const parts: Record<string, number> = {};
      let last = 0;
      const probe = {
        begin: () => { last = now(); },
        mark: (part: 'update' | 'physics' | 'after', id: string) => {
          const t = now();
          const key = part === 'physics' ? 'rapier' : `${id}.${part}`;
          parts[key] = (parts[key] ?? 0) + (t - last);
          last = t;
        },
      };
      const step = () => world.step(world.clock.tick());
      for (let i = 0; i < settle; i++) step();
      // What goes on in the chaos scenarios, counted over the measured steps only.
      const director = world.find('measure-director') as unknown as { reset(): void; report(): Record<string, unknown> } | undefined;
      director?.reset();

      // Plain steps (no probe overhead), then the same with the probe for the breakdown.
      const times: number[] = [];
      for (let i = 0; i < steps; i++) { const t = now(); step(); times.push(now() - t); }
      world.probe = probe;
      for (let i = 0; i < steps; i++) step();
      world.probe = null;
      const perModule: Record<string, number> = {};
      for (const [k, v] of Object.entries(parts)) if (v / steps >= 0.02) perModule[k] = round(v / steps);
      const check = director?.report();

      // A frame at normal speed: one step and one picture, so work moved between the two nets out.
      mc.view('fps');
      const frames: number[] = [];
      for (let i = 0; i < 60; i++) { const t = now(); step(); game.render(); frames.push(now() - t); }

      // What a frame draws: first person and from far above.
      const draw = (place: () => void) => {
        place();
        game.render();
        const t = now();
        for (let i = 0; i < 5; i++) game.render();
        const d = mc.drawing();
        return { ms: round((now() - t) / 5), calls: d.drawCalls, tris: d.triangles };
      };
      const fps = draw(() => mc.view('fps'));
      const top = draw(() => { mc.view('top'); rig.distance = 450; rig.placeTop(); });
      mc.view('fps');

      const phys = world.physics;
      return {
        summary: {
          people: g.people?.people?.length ?? 0,
          buildings: mc.buildings().length,
          plants: g.foliage?.plants?.length ?? 0,
          colliders: phys.colliders.len(),
          bodies: phys.bodies.len(),
          'step avg (ms)': round(mean(times)),
          'step p95 (ms)': round(pct(times, 0.95)),
          'step p99 (ms)': round(pct(times, 0.99)),
          'frame avg (ms)': round(mean(frames)),
          'render fps (ms)': fps.ms, 'calls fps': fps.calls, 'tris fps': fps.tris,
          'render top (ms)': top.ms, 'calls top': top.calls, 'tris top': top.tris,
        } as Record<string, number | string>,
        perModule,
        check,
      };
    }, { steps: STEPS, settle: kind.settle });

    // The JS heap after a forced garbage collection, before any explosion, through the DevTools
    // protocol (performance.memory is coarse in headless).
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('Performance.enable');
    const { metrics } = await cdp.send('Performance.getMetrics');
    const heap = metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? 0;
    await cdp.detach();

    // Rockets on the west wall of fixed target buildings (STOREYS high, spread over the city), BLASTS
    // of each kind per size. Cold: nothing broken up ahead (a car or fuel blast beside a building);
    // all cold hits go first, so no worker has made any of them. Prepared: as when you hold the
    // launcher, the worker has broken up the target and its neighbours. A miss of the wall (the
    // building stays whole) or a hit of the wrong kind is dropped and the next candidate tried.
    const blasts = kind.name !== 'sandbox' ? {} : await page.evaluate(async ({ count, lo, hi }) => {
      const mc = window.mc!;
      const g = mc.game as unknown as Record<string, any>;
      const world = mc.game.world;
      const now = () => performance.now();
      const step = () => world.step(world.clock.tick());
      const steps = (n: number) => {
        const t: number[] = [];
        for (let i = 0; i < n; i++) { const t0 = now(); step(); t.push(now() - t0); }
        return t;
      };
      const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
      type Box = { min: { x: number; y: number; z: number }; max: { x: number; z: number } };
      type B = { plan: { id: string; storeys: number }; box: Box; wreck?: unknown; gone?: boolean };
      const all = g.buildings.buildings as B[];
      const fr = g.buildings.fracturer as { late: number; prefetch(plans: B['plan'][]): void };
      const centre = (b: B) => [(b.box.min.x + b.box.max.x) / 2, (b.box.min.z + b.box.max.z) / 2];
      const gap = (a: B, b: B) => Math.hypot(centre(a)[0] - centre(b)[0], centre(a)[1] - centre(b)[1]);
      const whole = (b: B) => !b.wreck && !b.gone;

      // Candidates from the middle out, in an order that does not depend on what was hit. Farthest
      // apart first choice: a target within `apart` m of an earlier hit goes to the back.
      const pool = all.filter((b) => b.plan.storeys >= lo && b.plan.storeys <= hi)
        .sort((p, q) => Math.hypot(...(centre(p) as [number, number])) - Math.hypot(...(centre(q) as [number, number])) || p.plan.id.localeCompare(q.plan.id));
      const used: B[] = [];
      const pick = () => {
        for (let apart = 60; apart >= 0; apart -= 15) {
          const b = pool.find((c) => !used.includes(c) && whole(c) && used.every((u) => gap(u, c) >= apart));
          if (b) return b;
        }
        return null;
      };

      const hit = async (prepared: boolean) => {
        for (let b = pick(); b; b = pick()) {
          used.push(b);
          if (prepared) {
            const near = all.filter((o) => o !== b && whole(o)).sort((p, q) => gap(b!, p) - gap(b!, q)).slice(0, 5);
            const wanted = [b, ...near];
            fr.prefetch(wanted.map((o) => o.plan));
            for (let i = 0; i < 400 && !wanted.every((o) => g.buildings.partsReady(o.plan.id)); i++) await new Promise((r) => setTimeout(r, 25));
            if (!g.buildings.partsReady(b.plan.id)) continue;
          }
          steps(60);
          const late = fr.late;
          const t0 = now();
          mc.blast(b.box.min.x - 0.05, b.box.min.y + 1.5, centre(b)[1], [-1, 0, 0]);
          const call = now() - t0;
          if (g.buildings.isWhole(b.plan.id)) continue;
          const made = fr.late - late;
          if (prepared ? made !== 0 : made === 0) continue;
          const after = steps(120);
          return { call, made, storeys: b.plan.storeys, avg: mean(after), max: Math.max(...after) };
        }
        return null;
      };

      const median = (a: number[]) => {
        const s = [...a].sort((x, y) => x - y);
        return (s[Math.floor((s.length - 1) / 2)] + s[Math.ceil((s.length - 1) / 2)]) / 2;
      };
      const round = (v: number, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
      const show = async (kind: 'cold' | 'prepared') => {
        const hits: NonNullable<Awaited<ReturnType<typeof hit>>>[] = [];
        for (let i = 0; i < count; i++) {
          const h = await hit(kind === 'prepared');
          if (h) hits.push(h);
        }
        const out: Record<string, number | string> = { [`${kind} hits`]: hits.length };
        if (!hits.length) return out;
        const of = (f: (h: (typeof hits)[number]) => number) => hits.map(f);
        out[`${kind} (ms)`] = round(median(of((h) => h.call)));
        out[`${kind} min (ms)`] = round(Math.min(...of((h) => h.call)));
        out[`${kind} max (ms)`] = round(Math.max(...of((h) => h.call)));
        out[`${kind} storeys`] = of((h) => h.storeys).join(' ');
        out[`${kind} made on the spot`] = of((h) => h.made).join(' ');
        out[`after ${kind} avg`] = round(median(of((h) => h.avg)));
        out[`after ${kind} max`] = round(median(of((h) => h.max)));
        return out;
      };
      const cold = await show('cold');
      const prepared = await show('prepared');
      return { ...cold, ...prepared };
    }, { count: BLASTS, lo: STOREYS[0], hi: STOREYS[1] });

    if (r.check) checks[size] = Object.fromEntries(Object.entries(r.check).map(([k, v]) => [k, typeof v === 'number' ? v : JSON.stringify(v)]));
    summary[size] = { 'load (s)': Math.round(loadS * 10) / 10, 'heap (MB)': Math.round(heap / 1e6), ...r.summary, ...blasts };
    for (const [k, v] of Object.entries(r.perModule)) (modules[k] ??= {})[column] = v;
    await page.close();
  }
  console.log('\nSummary (seed ' + SEED + ', detail medium)');
  console.table(summary);
  console.log('\nStep time per module, ms (>= 0.02 ms)');
  console.table(modules);
  if (Object.keys(checks).length) {
    console.log('\nWhat went on during the measured steps');
    console.log(JSON.stringify(checks, null, 1));
  }
  mkdirSync('perf-results', { recursive: true });
  writeFileSync(`perf-results/baseline-seed${SEED}.json`, JSON.stringify({ seed: SEED, summary, modules, ...(Object.keys(checks).length ? { checks } : {}) }, null, 1));
});
