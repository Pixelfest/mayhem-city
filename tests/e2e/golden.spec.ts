import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

/**
 * The golden run: a whole town (traffic, walkers, cyclists, services) stepped for ten seconds of
 * game time must end in exactly the state it ended in before. It guards changes that should
 * leave behaviour alone, such as speed work: a different hash means the simulation now does
 * something else. When that is meant (new behaviour, new city content), say so in the commit and
 * write the new hashes with `UPDATE_GOLDEN=1 npx playwright test golden`.
 */
const FILE = 'tests/e2e/fixtures/golden.json';
const RUNS = [{ id: 'sandbox-200-seed1', query: 'scenario=sandbox&seed=1&lots=200', steps: 600 }];

for (const run of RUNS) {
  test(`golden: ${run.id} after ${run.steps} steps`, async ({ page }) => {
    test.setTimeout(120_000); // software WebGL
    await page.goto(`/?${run.query}&paused=1&detail=medium`);
    await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 90_000 });
    expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
    const state = await page.evaluate((steps) => {
      const mc = window.mc!;
      mc.step(steps);
      // The world's own state; not the camera, the picture or the detail level.
      const { camera: _c, graphics: _g, detail: _d, ...world } = mc.snapshot() as unknown as Record<string, unknown>;
      return JSON.stringify({ world, cars: mc.cars(), walkers: mc.walkers() });
    }, run.steps);
    const hash = createHash('sha256').update(state).digest('hex').slice(0, 16);
    const golden = JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, string>;
    if (process.env.UPDATE_GOLDEN) {
      golden[run.id] = hash;
      writeFileSync(FILE, `${JSON.stringify(golden, null, 2)}\n`);
      return;
    }
    expect(hash, `${run.id} ends in another state: if that is meant, run UPDATE_GOLDEN=1 npx playwright test golden`).toBe(golden[run.id]);
  });
}
