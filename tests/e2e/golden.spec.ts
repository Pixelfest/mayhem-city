import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

/**
 * The golden run: a whole town (traffic, walkers, cyclists, services) stepped for ten seconds of
 * game time must end in exactly the state it ended in before. It guards changes that should
 * leave behaviour alone, such as speed work: a different hash means the simulation now does
 * something else. When that is meant (new behaviour, new city content), say so in the commit and
 * write the new hashes with `UPDATE_GOLDEN=1 npx playwright test golden`.
 *
 * Twice: with simulation LOD on (the game) and off (`simLod=0`: everyone acts every step), both with
 * its rules checked every step (`simLodCheck=1`, none may break). A speed step of phase 4 keeps both
 * hashes; one that changes what far agents do (a new rhythm) changes only `lod-on`.
 */
const FILE = 'tests/e2e/fixtures/golden.json';
const RUNS = [
  { id: 'sandbox-200-seed1-lod-on', query: 'scenario=sandbox&seed=1&lots=200', steps: 600, lod: true },
  { id: 'sandbox-200-seed1-lod-off', query: 'scenario=sandbox&seed=1&lots=200&simLod=0', steps: 600, lod: false },
];

for (const run of RUNS) {
  test(`golden: ${run.id} after ${run.steps} steps`, async ({ page }) => {
    test.setTimeout(120_000); // software WebGL
    // With the spatial index's audit on: every index answer is also compared with a scan (see below).
    await page.goto(`/?${run.query}&paused=1&detail=medium&spatialCheck=1&simLodCheck=1`);
    await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 90_000 });
    expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
    const { state, spatial, lod } = await page.evaluate((steps) => {
      const mc = window.mc!;
      mc.step(steps);
      // The world's own state; not the camera, the picture, the detail level or the spatial index's
      // counters (those depend on the frame rate: the soundscape asks every frame). The incidents
      // and the levels are in it: from phase 4 on they change what the town does.
      const { camera: _c, graphics: _g, detail: _d, spatial: _s, ...world } = mc.snapshot() as unknown as Record<string, unknown> & { spatial: { checks: number; mismatches: number; on: boolean } };
      return {
        state: JSON.stringify({ world, cars: mc.cars(), walkers: mc.walkers() }),
        spatial: { on: _s.on, checks: _s.checks, mismatches: _s.mismatches },
        lod: mc.snapshot().lod,
      };
    }, run.steps);
    // Every index answer during the run agreed with a scan of everything (spatial.spec.ts checks blasts too).
    expect(spatial.on).toBe(true);
    expect(spatial.mismatches, 'the spatial index missed something a scan finds').toBe(0);
    // Simulation LOD as asked, and none of its rules broken in any step.
    expect(lod.on).toBe(run.lod);
    expect(lod.check).toMatchObject({ on: true, steps: run.steps });
    expect(lod.check.violations, 'a rule of simulation LOD broke (see World.lodAudit)').toMatchObject({ total: 0 });
    if (run.lod) expect(Math.min(...lod.walkers), 'walkers on every level').toBeGreaterThan(0);
    else expect(lod.walkers.slice(1)).toEqual([0, 0]);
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
