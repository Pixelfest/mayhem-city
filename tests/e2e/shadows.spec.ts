import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page, query: string) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(`/?${query}`);
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 90_000 });
  expect(await page.evaluate(() => window.mcFatal), 'game failed to start').toBeUndefined();
  return errors;
}

/** Draw `n` frames now (paused, so nothing moves). */
const frames = (page: Page, n: number) =>
  page.evaluate((n) => {
    for (let i = 0; i < n; i++) window.mc!.render();
  }, n);

test('town shadow: one map over the whole town, drawn again only after something in it changes', async ({ page }) => {
  test.setTimeout(180_000); // software WebGL
  const errors = await boot(page, 'scenario=town-buildings&paused=1&detail=high');
  await frames(page, 2);
  const first = await page.evaluate(() => window.mc!.shadows());
  expect(first.near.size).toBeGreaterThan(0);
  expect(first.town.size).toBe(4096);
  // Building chunks and the plants' shadow copies.
  expect(first.town.casters).toBeGreaterThan(10);
  // Fitted over the town: coarser than the near map, still well under half a metre.
  expect(first.town.texel).toBeGreaterThan(0.05);
  expect(first.town.texel).toBeLessThan(0.5);
  expect(first.town.drawnVersion).toBe(first.town.version);

  // Nothing changes: it is not drawn again.
  await frames(page, 30);
  expect((await page.evaluate(() => window.mc!.shadows())).town.drawnVersion).toBe(first.town.drawnVersion);

  // A rocket at a building: its shell changes, and the map follows once things have settled.
  await page.evaluate(() => {
    const b = window.mc!.buildings().find((x) => x.storeys >= 3)!;
    window.mc!.blast(b.door.x, 2, b.door.z);
    window.mc!.step(10);
  });
  await frames(page, 30);
  const after = await page.evaluate(() => window.mc!.shadows());
  expect(after.town.version).toBeGreaterThan(first.town.version);
  expect(after.town.drawnVersion).toBe(after.town.version);
  expect(errors).toEqual([]);
});

test('low detail: no shadow maps at all', async ({ page }) => {
  const errors = await boot(page, 'scenario=empty&paused=1&detail=low');
  await frames(page, 2);
  const s = await page.evaluate(() => window.mc!.shadows());
  expect(s.near.size).toBe(0);
  expect(s.town.size).toBe(0);
  expect(errors).toEqual([]);
});
