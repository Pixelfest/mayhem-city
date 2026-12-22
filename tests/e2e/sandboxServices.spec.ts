import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page, query: string): Promise<void> {
  await page.goto(`/?scenario=sandbox&paused=1&detail=low&${query}`);
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 90_000 });
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
}

test('an ordinary city has its emergency services, and they come when you shoot someone and a car burns', async ({ page }) => {
  test.setTimeout(240_000);
  await boot(page, 'seed=1&lots=200&cheats=1');
  const start = await page.evaluate(() => {
    const mc = window.mc!;
    const { x, z } = mc.snapshot().player;
    const near = (a: { x: number; z: number }) => Math.hypot(a.x - x, a.z - z);
    const victim = mc.walkers().filter((w) => mc.target(w.id).kind !== 'child' && !mc.target(w.id).indoors)
      .sort((a, b) => near(a) - near(b))[0];
    const car = mc.cars().filter((c) => c.state === 'parked' && !/police|ambulance|fire/.test(c.style))
      .sort((a, b) => near(a) - near(b))[0];
    mc.weapon('pistol');
    mc.fire();
    mc.step(1);
    mc.shoot(victim.id, 'shin', 'L');
    mc.blast(car.x, 0.5, car.z);
    const vehicles = mc.cars().filter((c) => c.style === 'van-ambulance' || c.style === 'truck-fire').map(({ id, style, x, z }) => ({ id, style, x, z }));
    return { sites: mc.snapshot().publicSites.sites.map(({ kind }) => kind as string), victim: victim.id, vehicles };
  });
  expect(start.sites).toEqual(expect.arrayContaining(['police-station', 'fire-station', 'hospital']));

  const seen = { police: false, ambulance: false, fire: false };
  for (let i = 0; i < 90 && !Object.values(seen).every(Boolean); i++) {
    const on = await page.evaluate((vehicles) => {
      const mc = window.mc!;
      mc.wait(2);
      // Well clear of its bay: out on the road, not just at the kerb.
      const out = (style: string) => mc.cars().some((c) => vehicles.some((v) => v.id === c.id && v.style === style && Math.hypot(c.x - v.x, c.z - v.z) > 30));
      return { police: mc.snapshot().police!.phase === 'arrived', ambulance: out('van-ambulance'), fire: out('truck-fire') };
    }, start.vehicles);
    for (const k of ['police', 'ambulance', 'fire'] as const) seen[k] ||= on[k];
  }
  const why = await page.evaluate((id) => {
    const { ambulance, fire } = window.mc!.snapshot();
    return JSON.stringify({ victim: window.mc!.target(id), ambulance, fire }).slice(0, 3000);
  }, start.victim);
  expect(seen, why).toEqual({ police: true, ambulance: true, fire: true });
});

test('a city too small for a station still starts, without it', async ({ page }) => {
  await boot(page, 'seed=1&lots=20&cheats=1');
  const state = await page.evaluate(() => {
    const mc = window.mc!;
    // A shot, a casualty and a fire, with nobody to send: past the time after which a van would leave.
    const victim = mc.walkers().find((w) => mc.target(w.id).kind !== 'child' && !mc.target(w.id).indoors)!;
    const car = mc.cars()[0];
    mc.weapon('pistol');
    mc.fire();
    mc.step(1);
    mc.shoot(victim.id, 'shin', 'L');
    mc.blast(car.x, 0.5, car.z);
    mc.wait(25);
    const { publicSites, police, ambulance } = mc.snapshot();
    return { sites: publicSites.sites.map(({ kind }) => kind as string), police, units: ambulance!.units };
  });
  expect(state.sites).not.toContain('police-station');
  expect(state.sites).not.toContain('hospital');
  expect(state.sites).not.toContain('fire-station');
  expect(state.police).toBeNull();
  expect(state.units).toEqual([]);
});
