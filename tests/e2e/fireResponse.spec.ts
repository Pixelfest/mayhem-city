import { expect, test } from '@playwright/test';

for (const detail of ['low', 'high']) {
  test(`a car fire persists past the old fuse and clears on external destruction at ${detail} detail`, async ({ page }) => {
    await page.goto(`/?scenario=fire-response&paused=1&detail=${detail}`);
    await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
    expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
    const result = await page.evaluate(() => {
      const mc = window.mc!;
      const car = () => mc.cars().find(({ id }) => id === 'fire-car')!;
      for (let shot = 0; shot < 20; shot++) {
        mc.shootCar('fire-car', 'door', 'rifle');
        mc.wait(0.2);
      }
      const lit = mc.snapshot();
      mc.shootCar('fire-car', 'door', 'rifle');
      mc.wait(mc.game.world.get<import('../../src/cars/carsModule').CarsModule>('cars').settings.damage.burn.time[1] + 1);
      const stillBurning = mc.snapshot();
      const burningCar = car();
      mc.nuke(burningCar.x, burningCar.z, undefined, 0);
      mc.wait(1);
      const destroyed = mc.snapshot();
      mc.wait(1);
      return { lit, stillBurning, burningCar, destroyed, later: mc.snapshot().fire.sources.filter(({ owner }) => owner.kind === 'car') };
    });
    expect(result.lit.fire.sources).toEqual([{
      id: 'car:fire-car', owner: { kind: 'car', id: 'fire-car' },
      position: { x: result.burningCar.x, y: expect.any(Number), z: result.burningCar.z },
      strength: 1, state: 'burning', reservedUnit: null,
    }]);
    expect(result.stillBurning.fire.sources).toEqual(result.lit.fire.sources);
    expect(result.burningCar.state).toBe('burning');
    expect(result.stillBurning.cars.wrecked).toBe(0);
    expect(result.destroyed.cars.burning).toBe(0);
    expect(result.destroyed.fire.sources.filter(({ owner }) => owner.kind === 'car')).toEqual([]);
    expect(result.later).toEqual([]);
  });
}

test('the legacy car-damage scenario clears its fire when the blast fuse expires', async ({ page }) => {
  await page.goto('/?scenario=car-damage&paused=1&detail=low');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    mc.blast(-9, 0.6, 30);
    const lit = mc.snapshot().fire.sources.map(({ id }) => id);
    mc.wait(9);
    return { lit, after: mc.snapshot().fire.sources.filter(({ owner }) => owner.kind === 'car'), wrecked: mc.snapshot().cars.wrecked };
  });
  expect(result.lit).toContain('car:parked');
  expect(result.after).toEqual([]);
  expect(result.wrecked).toBe(2);
});
