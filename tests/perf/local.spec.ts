import { test } from '@playwright/test';

/**
 * What local events cost per city size (plan B, phase 2): a blast, a bullet and a fleeing car only
 * touch what is near them, so their cost should not grow with the city. Each row is the average of
 * `LOCAL_REPEAT` calls (four rounds) at fixed points over the town, in ms per call. The blasts are
 * high in the air (nothing in reach), so what they cost is only finding what is near. `soundscape`
 * is the look round the listener that runs every drawn frame. Prints a table, asserts nothing.
 * `LOCAL_LOTS=400,1200` (default) picks the sizes. See docs/plans/archive/PERFORMANCE-LOG.md (phase 2).
 *
 * The page is thrown away after: `traffic.blast` looks only at (x, z), so the blasts in the air still
 * stop the cars under them, and the fleeing car may knock people down. `expectNear` and
 * `prefetchNear` ask the worker for real work; they go last so its answers fall in no other row.
 *
 * Once the spatial index is in (phase 2, step 3): a moving layer is binned by the first query of a
 * step, so every timed call starts with the moving layers' `invalidate()`, or all but the first look
 * free (the sort is counted in each call); and binning the `people` layer gets a row of its own.
 */
const LOTS = (process.env.LOCAL_LOTS ?? '400,1200').split(',').map(Number);
const REPEAT = Number(process.env.LOCAL_REPEAT ?? 25);

test('local events per city size', async ({ page }) => {
  const rows: Record<string, Record<string, number>> = {};
  for (const lots of LOTS) {
    await page.goto(`/?scenario=sandbox&seed=1&lots=${lots}&paused=1&detail=medium`);
    await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 600_000 });
    await page.evaluate(() => window.mc!.step(60));
    const row = await page.evaluate(async (repeat) => {
      const mc = window.mc!;
      const { game } = mc;
      const g = game as unknown as Record<string, any>;
      const V = game.player.position.constructor as new (x?: number, y?: number, z?: number) => any;
      const cars = game.world.get<any>('cars');
      const bicycles = game.world.get<any>('bicycles');
      const blastS = game.blast.settings;
      // Fixed points over the town: where people are, spread over the whole crowd.
      const people = game.people.people.filter((p) => !p.away && !p.gone);
      const points = Array.from({ length: repeat }, (_, i) => people[Math.floor(((i + 0.5) / repeat) * people.length)].mesh.position.clone());
      // Each call once to warm up, then all of them `ROUNDS` times: the average per call (the
      // page's clock rounds to 0.1 ms, too coarse for one call).
      const ROUNDS = 4;
      const timed = (f: (p: any, i: number) => void) => {
        const call = (p: any, i: number) => { invalidate(); f(p, i); };
        for (let i = 0; i < points.length; i++) call(points[i], i);
        const t = performance.now();
        for (let r = 0; r < ROUNDS; r++) for (let i = 0; i < points.length; i++) call(points[i], i);
        return Math.round(((performance.now() - t) / (ROUNDS * points.length)) * 1000) / 1000;
      };
      // Every timed call starts as a game's first query of a step does: the moving layers sort anew
      // (the sort is part of the cost), instead of the rest of the calls sharing one sort for free.
      const moving = ['people', 'cars', 'drivers', 'bicycles'].map((name) => game.world.spatial.find(name) as any).filter(Boolean);
      const invalidate = () => { for (const layer of moving) layer.invalidate(); };
      const high = (p: any) => new V(p.x, 120, p.z);
      const up = new V(0, 1, 0);
      const out: Record<string, number> = {
        people: people.length,
        buildings: game.buildings.snapshot().buildings,
        cars: cars.cars.length,
      };
      // Sorting the people into cells alone: what the first query of a step pays for them.
      out['people layer: sort'] = timed(() => (game.world.spatial.get('people') as any).bin());
      out['panesWithin'] = timed((p) => game.buildings.panesWithin(new V(p.x, 2, p.z), blastS.glass.radius));
      out['buildings.damage (air)'] = timed((p) => game.buildings.damage({ point: high(p), normal: up, radius: blastS.hole.radius, power: blastS.hole.power }));
      out['foliage.blast (air)'] = timed((p) => game.foliage.blast(high(p), blastS.plants));
      out['cars.blast (air)'] = timed((p) => cars.blast(high(p)));
      if (bicycles) out['bicycles.blastTargets'] = timed((p) => bicycles.blastTargets(new V(p.x, 1, p.z), blastS.people.radii.gib, () => false, () => undefined));
      out['explode (air, whole)'] = timed((p) => game.blast.explode({ point: high(p), normal: up, collider: null }));
      const dir = new V(1, 0, 0);
      out['people.cast (100 m)'] = timed((p) => game.people.cast(new V(p.x - 50, 1.5, p.z), dir, 100));
      // One fleeing car: the crowd is binned whenever any car flees.
      const driver = cars.cars.find((c: any) => c.driver && !c.driver.gone)?.driver;
      if (driver) {
        const was = { flee: driver.flee, stun: driver.stun, v: driver.v };
        Object.assign(driver, { flee: 10, stun: 0, v: 20 });
        out['cars.runOver (1 fleeing)'] = timed(() => (cars as any).runOver());
        Object.assign(driver, was);
      }
      // The look round the listener (every frame): the camera over each point in turn.
      const cam = game.rig.camera;
      const heard = { world: game.world, people: game.people, cars, foliage: game.foliage, launcher: game.launcher };
      out['soundscape.lookAround'] = timed((p) => {
        cam.position.set(p.x, 1.7, p.z);
        cam.updateMatrixWorld();
        (g.sound as any).listen(cam);
        (g.sound as any).lookAround(heard);
      });
      out['expectNear'] = timed((p) => game.buildings.expectNear(new V(p.x, 2, p.z), blastS.hole.radius));
      out['prefetchNear'] = timed((p) => game.buildings.prefetchNear(p.x, p.z));
      void g;
      return out;
    }, REPEAT);
    for (const [k, v] of Object.entries(row)) (rows[k] ??= {})[`${lots} lots`] = v;
  }
  console.log(`\nLocal events, ms per call (average over ${REPEAT} points)`);
  console.table(rows);
});
