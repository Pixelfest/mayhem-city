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
    // With the spatial index's audit on: every index answer is also compared with a scan (see below).
    await page.goto(`/?${run.query}&paused=1&detail=medium&spatialCheck=1`);
    await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 90_000 });
    expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
    const { state, spatial } = await page.evaluate((steps) => {
      const mc = window.mc!;
      mc.step(steps);
      // The world's own state; not the camera, the picture, the detail level or the spatial index's
      // counters (those depend on the frame rate: the soundscape asks every frame). Nor the
      // incidents: they only record what happened (phase 2 of the performance plan keeps this hash;
      // incidents.spec.ts checks them), until phase 4 lets them change what the town does.
      const { camera: _c, graphics: _g, detail: _d, spatial: _s, incidents: _i, ...world } = mc.snapshot() as unknown as Record<string, unknown> & { spatial: { checks: number; mismatches: number; on: boolean } };
      return {
        state: JSON.stringify({ world, cars: mc.cars(), walkers: mc.walkers() }),
        spatial: { on: _s.on, checks: _s.checks, mismatches: _s.mismatches },
      };
    }, run.steps);
    // Every index answer during the run agreed with a scan of everything (spatial.spec.ts checks blasts too).
    expect(spatial.on).toBe(true);
    expect(spatial.mismatches, 'the spatial index missed something a scan finds').toBe(0);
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
