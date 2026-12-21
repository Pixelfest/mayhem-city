import { expect, test } from '@playwright/test';

/**
 * The debug view of the spatial index (phase 2, step 5): `spatial-grid` draws the cells, their
 * counts and the active cells; the snapshot has per layer the items, and the sorts and queries,
 * also of the last step alone. Looking changes nothing: drawing neither sorts nor queries.
 */
test('spatial view: cells, counts per layer and the active cells, without touching the index', async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto('/?scenario=spatial-grid&paused=1&detail=low');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 90_000 });
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    const scene = mc.game.world.scene;
    const view = scene.getObjectByName('spatial-view')!;
    const sheets = view.getObjectByName('spatial-view-active') as unknown as { count: number; instanceMatrix: { array: ArrayLike<number> } };
    /** The middle of each highlighted cell. */
    const marked = () => Array.from({ length: sheets.count }, (_, k) => [sheets.instanceMatrix.array[k * 16 + 12], sheets.instanceMatrix.array[k * 16 + 14]]);
    /** Whether (x, z) lies in a highlighted cell (32 m). */
    const covered = (x: number, z: number) => marked().some(([cx, cz]) => Math.abs(cx - x) <= 16 && Math.abs(cz - z) <= 16);
    mc.step(2);
    const quiet = mc.snapshot();
    // Far from the player and the fire, and off the diagonal (so swapped columns and rows show).
    const p = mc.game.player.position;
    const at = { x: p.x - 130, z: p.z + 70 };
    const before = covered(at.x, at.z);
    mc.blast(at.x, 0.5, at.z);
    mc.step(1);
    const after = mc.snapshot();
    const hit = covered(at.x, at.z);
    const stats = () => JSON.stringify(mc.game.world.spatial.names().map((n) => mc.game.world.spatial.get(n).stats));
    const was = stats();
    for (let i = 0; i < 3; i++) mc.render();
    const same = was === stats();
    const labels = view.children.filter((c) => c.type === 'Sprite' && c.visible).length;
    mc.grid(false);
    mc.render();
    const hidden = !view.visible;
    return {
      quiet: quiet.spatial.layers, active: after.incidents.active.length, sheets: sheets.count, before, hit, same, labels, hidden,
      items: {
        people: after.spatial.layers.people.items,
        cars: after.spatial.layers.cars.items,
        buildings: after.spatial.layers.buildings.items,
        standing: mc.game.world.get<any>('cars').cars.filter((c: any) => c.nuked !== 'gone').length,
      },
    };
  });
  for (const name of ['people', 'cars', 'drivers', 'bicycles', 'buildings', 'plants']) expect(result.quiet[name], name).toBeDefined();
  expect(result.quiet.people.items).toBeGreaterThan(0);
  expect(result.quiet.buildings).toMatchObject({ bins: 0, step: { bins: 0 } });
  // Moving layers are sorted at most once a step; walkers and traffic ask in every step.
  expect(result.quiet.people.step.bins).toBeLessThanOrEqual(1);
  expect(result.quiet.people.bins).toBeGreaterThanOrEqual(result.quiet.people.step.bins);
  expect(result.quiet.people.queries).toBeGreaterThanOrEqual(result.quiet.people.step.queries);
  expect(result.items.cars).toBe(result.items.standing);
  expect(result.items.buildings).toBeGreaterThan(0);
  expect(result.before).toBe(false);
  expect(result.hit).toBe(true);
  expect(result.sheets).toBe(result.active);
  expect(result.labels).toBeGreaterThan(0);
  expect(result.same, 'drawing the view sorted or queried the index').toBe(true);
  expect(result.hidden).toBe(true);
});
