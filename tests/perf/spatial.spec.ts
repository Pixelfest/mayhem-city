import { test } from '@playwright/test';

/**
 * The cell size of the spatial index (plan B, phase 2, step 2): `src/core/spatial.ts` filled with the
 * real people, cars, buildings and plants of the sandbox (`SPATIAL_LOTS`, default 1200), timed per
 * cell size (`SPATIAL_CELLS`, default 8,16,32) for sorting the people into cells and for the queries
 * the game will ask, next to a scan of the whole list. µs per call, averaged over fixed points where
 * people are. Prints a table, asserts nothing. See docs/plans/archive/PERFORMANCE-LOG.md ("Ontwerp fase 2").
 */
const LOTS = Number(process.env.SPATIAL_LOTS ?? 1200);
const CELLS = (process.env.SPATIAL_CELLS ?? '8,16,32').split(',').map(Number);

test('spatial index per cell size', async ({ page }) => {
  await page.goto(`/?scenario=sandbox&seed=1&lots=${LOTS}&paused=1&detail=medium`);
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 600_000 });
  await page.evaluate(() => window.mc!.step(60));
  const rows = await page.evaluate(async (cells) => {
    // The dev server serves the source: the same module the game will use.
    const S = await import(/* @vite-ignore */ '/src/core/spatial.ts' as string);
    const { game } = window.mc!;
    const half = game.world.city.ground.size / 2;
    const bounds = { x0: -half, z0: -half, x1: half, z1: half };
    const people = game.people.people;
    const cars = game.world.get<any>('cars').cars as { x: number; z: number }[];
    const buildings = (game.buildings as any).buildings as { box: { min: { x: number; z: number }; max: { x: number; z: number } }; gone?: boolean }[];
    const plants = game.foliage.plants;
    const live = people.filter((p) => !p.away && !p.gone);
    const points = Array.from({ length: 50 }, (_, i) => live[Math.floor(((i + 0.5) / 50) * live.length)].mesh.position);
    const ROUNDS = 20;
    const time = (f: (p: { x: number; z: number }) => unknown) => {
      for (const p of points) f(p);
      const t = performance.now();
      for (let r = 0; r < ROUNDS; r++) for (const p of points) f(p);
      return Math.round(((performance.now() - t) / (ROUNDS * points.length)) * 1e4) / 10;
    };
    const out: Record<string, Record<string, number>> = {};
    const row = (name: string, column: string, v: number) => ((out[name] ??= {})[column] = v);
    row('items', 'scan', people.length);
    // The whole list, as the game does it now.
    let sink = 0;
    row('people radius 10 m', 'scan', time((q) => { for (const p of people) if (!p.away && !p.gone && Math.hypot(p.mesh.position.x - q.x, p.mesh.position.z - q.z) <= 10) sink++; }));
    row('buildings radius 2 m (damage)', 'scan', time((q) => { for (const b of buildings) if (!b.gone && S.boxDistance(q.x, q.z, b.box.min.x, b.box.min.z, b.box.max.x, b.box.max.z) <= 2) sink++; }));
    row('plants radius 10 m (blast)', 'scan', time((q) => { for (const p of plants) if (!p.gone && Math.hypot(p.x - q.x, p.z - q.z) <= 10) sink++; }));
    for (const cell of cells) {
      const c = `${cell} m`;
      const tick = { now: 0 };
      const layer = new S.MovingGrid(bounds, {
        count: () => people.length,
        positions: (xs: Float64Array, zs: Float64Array, n: number) => {
          for (let i = 0; i < n; i++) {
            const p = people[i];
            if (p.away || p.gone) continue;
            xs[i] = p.mesh.position.x;
            zs[i] = p.mesh.position.z;
          }
        },
      }, { tick: () => tick.now, reach: 3, slack: 0.2, cell });
      const carLayer = new S.MovingGrid(bounds, {
        count: () => cars.length,
        positions: (xs: Float64Array, zs: Float64Array, n: number) => {
          for (let i = 0; i < n; i++) {
            xs[i] = cars[i].x;
            zs[i] = cars[i].z;
          }
        },
      }, { tick: () => tick.now, reach: 3, slack: 0.6, cell });
      const built = new S.StaticGrid(bounds, cell);
      buildings.forEach((b, i) => built.insert(i, b.box.min.x, b.box.min.z, b.box.max.x, b.box.max.z));
      const flora = new S.StaticGrid(bounds, cell);
      plants.forEach((p, i) => flora.insert(i, p.x, p.z, p.x, p.z));
      const ids: number[] = [];
      // Sorting into cells: what a step that asks pays first.
      row('people: sort into cells', c, time(() => layer.bin()));
      row('cars: sort into cells', c, time(() => carLayer.bin()));
      layer.bin();
      carLayer.bin();
      row('people radius 4 m (run over)', c, time((q) => layer.queryRadius(q.x, q.z, 4, ids)));
      row('people radius 10 m', c, time((q) => layer.queryRadius(q.x, q.z, 10, ids)));
      row('people radius 10 m', `${c} + sort`, time((q) => { layer.bin(); layer.queryRadius(q.x, q.z, 10, ids); }));
      row('people radius 40 m (sound)', c, time((q) => layer.queryRadius(q.x, q.z, 40, ids)));
      row('people line 100 m (bullet)', c, time((q) => layer.querySegment(q.x - 70, q.z - 70, q.x + 0.7, q.z + 0.7, 1.6, ids)));
      row('cars radius 25 m (stop)', c, time((q) => carLayer.queryRadius(q.x, q.z, 25, ids)));
      row('buildings radius 2 m (damage)', c, time((q) => built.queryRadius(q.x, q.z, 2, ids)));
      row('buildings nearest 6 (prefetch)', c, time((q) => built.nearest(q.x, q.z, 6, ids)));
      row('plants radius 10 m (blast)', c, time((q) => flora.queryRadius(q.x, q.z, 10, ids)));
      row('items', c, layer.nx * layer.nz);
    }
    void sink;
    return out;
  }, CELLS);
  console.log(`\nSpatial index, ${LOTS} lots, µs per call ("items": people, then cells per layer)`);
  console.table(rows);
});
