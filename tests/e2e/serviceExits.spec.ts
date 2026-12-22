import { expect, test } from '@playwright/test';

/**
 * Emergency vehicles get out of their stations in a large, busy town, without any help from the
 * scenario. Each of these towns had one that never left: 1200 lots a tree in the fire engine's turn
 * and a patrol car that locked itself in with the traffic at its exit; 800 lots a hospital whose
 * exits had no way onto the lane in front of them.
 */
const TOWNS = [
  { lots: 1200, styles: ['truck-fire', 'sedan-police'] },
  { lots: 800, styles: ['van-ambulance'] },
];

for (const { lots, styles } of TOWNS) {
  test(`the emergency vehicles leave their stations in a town of ${lots} lots`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto(`/?scenario=service-exits&seed=1&lots=${lots}&paused=1&detail=low`);
    await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 90_000 });
    expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
    const out = await page.evaluate((wanted) => {
      const mc = window.mc!;
      /** Style to the second a car of it first drove on the road. */
      const left: Record<string, number> = {};
      for (let second = 1; second <= 45 && wanted.some((style) => !(style in left)); second++) {
        mc.step(60);
        for (const car of mc.cars()) if (wanted.includes(car.style) && !['parked', 'burning', 'wrecked'].includes(car.state)) left[car.style] ??= second;
      }
      return left;
    }, styles);
    expect(Object.keys(out).sort()).toEqual([...styles].sort());
  });
}
