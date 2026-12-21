import { expect, test } from '@playwright/test';

/**
 * The incident register (phase 2, step 4): a blast by two parked cars is an explosion and sets
 * them alight (two fires), the fire engine that comes is a service run until it heads home, a rifle shot is gunfire.
 * Each ends with what it belongs to, and the active cells cover the player and every incident.
 */
test('incidents: explosion, fires, service run and shots come and go with what they belong to', async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto('/?scenario=fire-dispatch&paused=1&detail=low');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    const incidents = () => mc.snapshot().incidents;
    const kinds = () => incidents().incidents.map(({ kind, source }) => `${kind}:${source}`);
    const cell = (x: number, z: number) => {
      // The spatial grid's cells (32 m) over the ground, as `SpatialCells` numbers them.
      const half = mc.game.world.city.ground.size / 2;
      const i0 = Math.floor(-half / 32);
      const nx = Math.floor(half / 32) - i0 + 1;
      return (Math.floor(z / 32) - i0) * nx + (Math.floor(x / 32) - i0);
    };
    mc.step(1);
    const quiet = incidents();
    mc.blast(18.5, 0.7, 43);
    mc.wait(0.25);
    const blasted = incidents();
    let service = false;
    for (let i = 0; i < 80 && !service; i++) {
      mc.wait(0.25);
      service = kinds().some((k) => k.startsWith('service:'));
    }
    const out = incidents();
    mc.fire();
    mc.step(1);
    const shot = kinds();
    // The engine puts the fires out and drives back into its bay.
    for (let i = 0; i < 200 && incidents().incidents.length; i++) mc.wait(0.5);
    return {
      quiet, blasted, service, out, shot, end: incidents(), engine: mc.snapshot().fire.phase,
      cells: { player: cell(mc.game.player.position.x, mc.game.player.position.z), blast: cell(18.5, 43) },
    };
  });
  // Nothing going on: only the cells round the player.
  expect(result.quiet.incidents).toEqual([]);
  expect(result.quiet.active).toContain(result.cells.player);
  // The blast, and the two cars it set alight, in the order they were reported.
  const blasted = result.blasted.incidents;
  expect(blasted[0]).toMatchObject({ id: 1, kind: 'explosion', x: 18.5, z: 43, end: expect.any(Number) });
  expect(blasted[0].radius).toBeGreaterThan(10);
  expect(blasted.filter(({ kind }) => kind === 'fire').map(({ source }) => source).sort()).toEqual(['car:blue-car', 'car:white-car']);
  expect(blasted.map(({ id }) => id)).toEqual([...blasted.map(({ id }) => id)].sort((a, b) => a - b));
  expect(result.blasted.active).toContain(result.cells.blast);
  expect(result.blasted.active).toEqual([...result.blasted.active].sort((a, b) => a - b));
  // The fire engine, out on its call.
  expect(result.service).toBe(true);
  expect(result.out.incidents.find(({ kind }) => kind === 'service')).toMatchObject({ end: null, radius: expect.any(Number) });
  // A rifle shot: gunfire at the player and where it landed.
  expect(result.shot).toContain('shots:rifle');
  // All over: fires out, the blast and the shot ran out, and the engine off its call: it drives
  // back with its lights off, which is no longer a service run.
  expect(result.end.incidents).toEqual([]);
  expect(result.engine).toBe('returning');
});
