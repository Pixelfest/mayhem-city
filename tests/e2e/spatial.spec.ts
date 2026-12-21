import { expect, test } from '@playwright/test';

/**
 * The spatial index under `?spatialCheck=1` (phase 2, step 3): blasts in the crowd and in the air,
 * a fleeing car running people over and a look round the listener each find what a scan of
 * everything finds, so the audit (`mc.snapshot().spatial.mismatches`) stays at 0. The blasts and
 * the run-over are also incidents.
 */
test('spatial index: blasts, run-overs and the look round agree with a scan', async ({ page }) => {
  test.setTimeout(180_000); // software WebGL
  await page.goto('/?scenario=sandbox&seed=1&lots=200&paused=1&detail=medium&spatialCheck=1');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 90_000 });
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  const { spatial, incidents, ranOver } = await page.evaluate(() => {
    const mc = window.mc!;
    const { game } = mc;
    const people = game.people.people.filter((p) => !p.away && !p.gone);
    // Blasts on the ground and in the air, close to people spread over the crowd.
    for (let i = 0; i < 12; i++) {
      const p = people[Math.floor(((i + 0.5) / 12) * people.length)].mesh.position;
      mc.blast(p.x, 0.5, p.z);
      mc.blast(p.x, 4, p.z);
    }
    // A fleeing car runs people over, and the look round the listener runs.
    const cars = game.world.get<any>('cars');
    const driver = cars.cars.find((c: any) => c.driver && !c.driver.gone)?.driver;
    if (driver) Object.assign(driver, { flee: 10, stun: 0, v: 20 });
    // Someone standing in its way, to be run over (a crash incident).
    if (driver) game.people.spawn(game.world, { id: 'in-the-way', x: driver.x + driver.heading[0] * 4, z: driver.z + driver.heading[1] * 4, facing: 0 });
    const V = game.player.position.constructor as new (x?: number, y?: number, z?: number) => any;
    game.people.cast(new V(people[0].mesh.position.x - 30, 1.5, people[0].mesh.position.z), new V(1, 0, 0), 100);
    mc.step(120);
    const { incidents } = mc.snapshot().incidents;
    const cam = game.rig.camera;
    cam.position.set(people[0].mesh.position.x, 1.7, people[0].mesh.position.z);
    cam.updateMatrixWorld();
    const g = game as unknown as Record<string, any>;
    g.sound.listen(cam);
    g.sound.lookAround({ world: game.world, people: game.people, cars, foliage: game.foliage, launcher: game.launcher });
    return { spatial: mc.snapshot().spatial, incidents, ranOver: mc.snapshot().cars.ranOver };
  });
  expect(spatial.on).toBe(true);
  expect(spatial.checks).toBeGreaterThan(0);
  expect(spatial.mismatches, 'the spatial index missed something a scan finds').toBe(0);
  // The blasts (rubble still settling) and the car that ran people over are incidents (phase 2, step 4).
  expect(incidents.filter(({ kind }) => kind === 'explosion').length).toBeGreaterThan(0);
  expect(ranOver).toBeGreaterThan(0);
  expect(incidents.some(({ kind }) => kind === 'crash')).toBe(true);
});
