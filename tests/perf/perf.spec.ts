import { test } from '@playwright/test';
import { DETAIL } from '../../src/core/detail';

/**
 * Prints what a step of the simulation and updating the crowd's instances cost (CPU time, averaged).
 * It asserts nothing: compare the table before and after a change, on the same machine. Drawing on
 * the graphics card is not measured: this browser renders in software.
 */
const CASES = [
  'scenario=town-buildings&people=0',
  'scenario=town-buildings&people=4',
  'scenario=town-buildings&people=10',
  'scenario=town-buildings&people=10&lots=400',
  'scenario=town-crowd',
];

test('speed', async ({ page }) => {
  const rows: Record<string, Record<string, number>> = {};
  for (const query of CASES) {
    await page.goto(`/?${query}&paused=1&detail=medium`);
    await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 200_000 });
    rows[query] = await page.evaluate((distance) => {
      const mc = window.mc!;
      const { game } = mc;
      const { world, people, rig } = game;
      const step = () => world.step(world.clock.tick());
      const time = (n: number, f: () => void) => {
        const t = performance.now();
        for (let i = 0; i < n; i++) f();
        return (performance.now() - t) / n;
      };
      // Warm up, then measure.
      time(60, step);
      const stepMs = time(300, step);
      // The worst case for the crowd: everyone seen from far above, nobody left out of view.
      rig.distance = 450;
      rig.placeTop();
      game.render();
      let crowd = 0;
      for (let i = 0; i < 60; i++) {
        step();
        crowd += time(1, () => people.batches.sync({ eye: rig.camera.position, distance, stride: people.stride }));
      }
      const round = (v: number) => Math.round(v * 100) / 100;
      return { people: people.people.length, 'step (ms)': round(stepMs), 'crowd update per frame (ms)': round(crowd / 60) };
    }, DETAIL.medium.peopleDetailDistance);
  }
  console.table(rows);
});
