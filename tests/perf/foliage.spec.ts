import { test } from '@playwright/test';

/**
 * What `FoliageModule.sync` costs while the camera moves (the baseline draws with a still camera,
 * where sync has nothing to do): 800 lots, a fixed sweep of camera positions seen from above and
 * at eye height. Prints a table, asserts nothing. See docs/plans/archive/PERFORMANCE-LOG.md (step 1f).
 */
const LOTS = Number(process.env.FOLIAGE_LOTS ?? 800);

test('foliage sync with a moving camera', async ({ page }) => {
  await page.goto(`/?scenario=sandbox&seed=1&lots=${LOTS}&paused=1&detail=medium`);
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 600_000 });
  const rows = await page.evaluate(async () => {
    const mc = window.mc!;
    const { game } = mc;
    const g = game as unknown as Record<string, any>;
    const distance = 80; // foliageDetailDistance at medium
    const frustum = g.frustum;
    const viewMatrix = g.viewMatrix;
    const rows: Record<string, Record<string, number>> = {};
    for (const view of ['top', 'fps'] as const) {
      mc.view(view);
      if (view === 'top') { game.rig.distance = 450; game.rig.placeTop(); }
      game.render();
      // The rig has a camera per view: ask after choosing it.
      const { camera } = game.rig;
      const eye = camera.position.clone();
      const turn = camera.quaternion.clone();
      const times: number[] = [];
      let drawn = 0;
      // Two rounds, the first to warm up: a slow pan while turning round once.
      for (let round = 0; round < 2; round++)
        for (let i = 0; i < 300; i++) {
          const a = (i / 300) * Math.PI * 2;
          camera.position.set(eye.x + Math.sin(a) * 60 + i * 0.2, eye.y, eye.z + Math.cos(a) * 60);
          camera.quaternion.copy(turn).premultiply(turn.clone().setFromAxisAngle(camera.position.clone().set(0, 1, 0), a));
          camera.updateMatrixWorld();
          frustum.setFromProjectionMatrix(viewMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
          const t = performance.now();
          game.foliage.sync({ eye: camera.position, frustum, distance }, viewMatrix);
          const took = performance.now() - t;
          if (!round) continue;
          times.push(took);
          const d = game.foliage.snapshot().drawn;
          drawn += d.near + d.far;
        }
      times.sort((x, y) => x - y);
      const round = (v: number) => Math.round(v * 1000) / 1000;
      rows[view] = {
        'avg (ms)': round(times.reduce((x, y) => x + y, 0) / times.length),
        'p95 (ms)': round(times[Math.floor(times.length * 0.95)]),
        'plants drawn (avg)': Math.round(drawn / times.length),
      };
    }
    return rows;
  });
  console.log(`\nfoliage.sync, ${LOTS} lots, moving camera`);
  console.table(rows);
});
