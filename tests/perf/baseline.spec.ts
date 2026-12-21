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
 */
const LOTS_ARG = process.env.BASELINE_LOTS ?? '800';
const LOTS = (LOTS_ARG === 'all' ? '200,400,800,1200' : LOTS_ARG).split(',').map(Number);
const SEED = Number(process.env.BASELINE_SEED ?? 1);
const STEPS = 300;
/** How many buildings, nearest first, a hit is tried on before giving up (some west faces miss). */
const TRIES = 8;

test('baseline', async ({ context }) => {
  const summary: Record<string, Record<string, number | string>> = {};
  const modules: Record<string, Record<string, number>> = {};
  for (const lots of LOTS) {
    // A fresh page per size, so a load never pays for tearing down the city before it.
    const page = await context.newPage();
    const t0 = Date.now();
    await page.goto(`/?scenario=sandbox&seed=${SEED}&lots=${lots}&paused=1&detail=medium`);
    await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 600_000 });
    const loadS = (Date.now() - t0) / 1000;

    const r = await page.evaluate((steps) => {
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
      for (let i = 0; i < 60; i++) step();

      // Plain steps (no probe overhead), then the same with the probe for the breakdown.
      const times: number[] = [];
      for (let i = 0; i < steps; i++) { const t = now(); step(); times.push(now() - t); }
      world.probe = probe;
      for (let i = 0; i < steps; i++) step();
      world.probe = null;
      const perModule: Record<string, number> = {};
      for (const [k, v] of Object.entries(parts)) if (v / steps >= 0.02) perModule[k] = round(v / steps);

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
      };
    }, STEPS);

    // The JS heap after a forced garbage collection, before any explosion, through the DevTools
    // protocol (performance.memory is coarse in headless).
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('Performance.enable');
    const { metrics } = await cdp.send('Performance.getMetrics');
    const heap = metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? 0;
    await cdp.detach();

    // Rockets on the west wall of a building, the whole one nearest to a spot, the next one when
    // the wall is missed (the building stays whole). Cold: nothing broken up ahead (a car or fuel
    // blast beside a building). Prepared: as when you hold the launcher, the worker has broken up
    // the nearest buildings first. Each hit names the building's storeys, which drive the cost.
    const blasts = await page.evaluate(async (tries) => {
      const mc = window.mc!;
      const g = mc.game as unknown as Record<string, any>;
      const world = mc.game.world;
      const now = () => performance.now();
      const round = (v: number) => Math.round(v * 10) / 10;
      const step = () => world.step(world.clock.tick());
      type Box = { min: { x: number; y: number; z: number }; max: { x: number; z: number } };
      type B = { plan: { id: string; storeys: number }; box: Box; wreck?: unknown; gone?: boolean };
      const all = g.buildings.buildings as B[];
      const centre = (b: B) => [(b.box.min.x + b.box.max.x) / 2, (b.box.min.z + b.box.max.z) / 2];
      const nearest = (x: number, z: number) =>
        all.filter((b) => !b.wreck && !b.gone)
          .map((b) => ({ b, d: Math.hypot(centre(b)[0] - x, centre(b)[1] - z) }))
          .sort((p, q) => p.d - q.d)
          .map(({ b }) => b);
      // Buildings of 4 storeys or more, so the cold and prepared hits are alike at every size.
      const tall = (from: B[]) => from.filter((b) => b.plan.storeys >= 4);
      const fr = g.buildings.fracturer as { late: number };
      const hit = (from: B[]) => {
        for (const b of from.slice(0, tries)) {
          const late = fr.late;
          const t0 = now();
          mc.blast(b.box.min.x - 0.05, b.box.min.y + 1.5, centre(b)[1], [-1, 0, 0]);
          const call = now() - t0;
          if (g.buildings.isWhole(b.plan.id)) continue;
          const after: number[] = [];
          for (let i = 0; i < 120; i++) { const t = now(); step(); after.push(now() - t); }
          return { call: round(call), avg: round(after.reduce((a, c) => a + c, 0) / after.length), max: round(Math.max(...after)), storeys: b.plan.storeys, cold: fr.late - late };
        }
        return null;
      };
      const cold = hit(tall(nearest(0, 0)));
      // Far from the first hit, so its debris is not in the way. The worker breaks up the nearest
      // buildings around that spot (prefetchNear); hit the first of them that is ready.
      const near = tall(nearest(120, 120));
      const [x, z] = centre(near[0]);
      g.buildings.prefetchNear(x, z);
      for (let i = 0; i < 400 && !g.buildings.partsReady(near[0].plan.id); i++) await new Promise((r) => setTimeout(r, 25));
      await new Promise((r) => setTimeout(r, 500));
      const prepared = hit(near.filter((b) => g.buildings.partsReady(b.plan.id)));
      const show = (h: ReturnType<typeof hit>, key: string) =>
        h ? { [`${key} (ms)`]: h.call, [`${key} storeys`]: h.storeys, [`${key} made on the spot`]: h.cold, [`after ${key} avg`]: h.avg, [`after ${key} max`]: h.max } : { [`${key} (ms)`]: 'no hit' };
      return { ...show(cold, 'cold'), ...show(prepared, 'prepared') };
    }, TRIES);

    summary[`${lots} lots`] = { 'load (s)': Math.round(loadS * 10) / 10, 'heap (MB)': Math.round(heap / 1e6), ...r.summary, ...blasts };
    for (const [k, v] of Object.entries(r.perModule)) (modules[k] ??= {})[`${lots}`] = v;
    await page.close();
  }
  console.log('\nSummary (seed ' + SEED + ', detail medium)');
  console.table(summary);
  console.log('\nStep time per module, ms (>= 0.02 ms)');
  console.table(modules);
  mkdirSync('perf-results', { recursive: true });
  writeFileSync(`perf-results/baseline-seed${SEED}.json`, JSON.stringify({ seed: SEED, summary, modules }, null, 1));
});
