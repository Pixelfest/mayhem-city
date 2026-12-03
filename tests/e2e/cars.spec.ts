import { expect, test } from '@playwright/test';

test('car options: seventeen cars at real size, in four classes, solid to walk into', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/?scenario=car-styles&paused=1&detail=low');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.mcFatal), 'game failed to start').toBeUndefined();
  await page.screenshot({ path: 'test-results/car-styles.png' });
  const cars = await page.evaluate(() => window.mc!.snapshot().cars);
  expect(cars.count).toBe(17);
  const perClass = cars.cars.reduce<Record<string, number>>((n, c) => ({ ...n, [c.class]: (n[c.class] ?? 0) + 1 }), {});
  expect(perClass).toEqual({ sedan: 5, mpv: 5, pickup: 4, van: 3 });
  for (const c of cars.cars) expect(c.length / c.width, c.id).toBeGreaterThan(2.2);
  // Walk square into the side of the front-row middle car (sedan-long at x 0, z -6, facing 135°,
  // so its side faces 45°): you stop against it instead of walking through (or sliding round) it.
  const r = await page.evaluate(() => {
    const mc = window.mc!;
    mc.teleport(3 * Math.SQRT1_2, -6 - 3 * Math.SQRT1_2, 225);
    mc.setInput({ forward: 1, facing: 225 });
    mc.wait(3);
    mc.clearInput();
    return mc.snapshot().player;
  });
  // Still on the side you came from, at least half the car's width out from its middle.
  expect((r.x - (r.z + 6)) * Math.SQRT1_2).toBeGreaterThan(0.9);
  expect(errors).toEqual([]);
});
