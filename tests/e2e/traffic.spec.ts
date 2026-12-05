import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, scenario: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(`/?scenario=${scenario}&paused=1&detail=low`);
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 60_000 });
  expect(await page.evaluate(() => window.mcFatal), 'game failed to start').toBeUndefined();
  return errors;
}

test('town traffic: cars drive the streets and park on the lots, and keep moving', async ({ page }) => {
  const errors = await open(page, 'town-traffic');
  const start = await page.evaluate(() => window.mc!.snapshot().cars);
  expect(start.driving).toBeGreaterThan(5);
  expect(start.parked).toBeGreaterThan(start.driving / 2);
  const after = await page.evaluate(() => {
    const mc = window.mc!;
    mc.wait(30);
    return { snap: mc.snapshot().cars, cars: mc.cars() };
  });
  await page.screenshot({ path: 'test-results/town-traffic.png' });
  // Most driving cars are moving at any time; none faster than 50 km/h.
  expect(after.snap.moving).toBeGreaterThan(after.snap.driving / 2);
  for (const c of after.cars) expect(c.speed * 3.6, c.id).toBeLessThanOrEqual(50.01);
  // Parked cars stay where they are.
  const parked = start.cars.filter((c) => !after.cars.find((d) => d.id === c.id)!.driving);
  for (const c of parked) {
    const now = after.cars.find((d) => d.id === c.id)!;
    expect([now.x, now.z], c.id).toEqual([c.x, c.z]);
  }
  expect(errors).toEqual([]);
});

test('junction: four cars at once all get through, one after another', async ({ page }) => {
  const errors = await open(page, 'junction');
  const r = await page.evaluate(() => {
    const mc = window.mc!;
    const reached = new Set<string>();
    const through = new Set<string>();
    let inside = 0;
    for (let i = 0; i < 80; i++) {
      mc.wait(0.5);
      const cars = mc.cars();
      // Cars right in the middle of the crossroads at once.
      inside = Math.max(inside, cars.filter((c) => Math.abs(c.x) < 4 && Math.abs(c.z) < 4).length);
      for (const c of cars) {
        const r = Math.hypot(c.x, c.z);
        if (r < 6) reached.add(c.id);
        else if (r > 15 && reached.has(c.id)) through.add(c.id);
      }
    }
    return { through: [...through].sort(), inside };
  });
  expect(r.through).toEqual(['from-east', 'from-north', 'from-south', 'from-west']);
  expect(r.inside).toBeLessThanOrEqual(2);
  expect(errors).toEqual([]);
});

test('zebra: the car stops before you on the crossing and drives on once you step off', async ({ page }) => {
  const errors = await open(page, 'zebra');
  const r = await page.evaluate(() => {
    const mc = window.mc!;
    const you = mc.snapshot().player;
    mc.wait(15);
    const waiting = mc.cars()[0];
    mc.teleport(12, you.z, 90);
    mc.wait(8);
    return { you, waiting, gone: mc.cars()[0] };
  });
  expect(r.waiting.speed).toBe(0);
  // Its front (half a saloon ahead of its middle) is short of you.
  expect(r.waiting.z - 2.4).toBeGreaterThan(r.you.z + 0.5);
  expect(r.gone.speed).toBeGreaterThan(2);
  expect(Math.hypot(r.gone.x - r.waiting.x, r.gone.z - r.waiting.z)).toBeGreaterThan(20);
  expect(errors).toEqual([]);
});

test('a rocket going off near a car hurts it and its driver flees; cars further off drive on', async ({ page }) => {
  const errors = await open(page, 'junction');
  const r = await page.evaluate(() => {
    const mc = window.mc!;
    mc.wait(3);
    const near = mc.cars().find((c) => c.id === 'from-south')!;
    mc.blast(near.x + 4, 0.2, near.z);
    mc.wait(2);
    const cars = mc.cars();
    const hit = cars.find((c) => c.id === 'from-south')!;
    const far = cars.filter((c) => Math.hypot(c.x - near.x, c.z - near.z) > 30);
    return { hit, far };
  });
  // A short shock, then away as fast as it can.
  expect(r.hit.state).toBe('flee');
  expect(r.hit.health).toBeLessThan(100);
  expect(r.hit.broken).toBe(r.hit.panes);
  expect(r.far.length).toBeGreaterThan(0);
  expect(r.far.some((c) => c.state !== 'stunned')).toBe(true);
  expect(errors).toEqual([]);
});
