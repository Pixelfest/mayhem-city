import { expect, test } from '@playwright/test';
import type { WorldSnapshot } from '../../src/api/testApi';
import { DEATHS } from '../../src/people/deaths';

test('five ways to die, with a burst, wounds and a twitching body', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/?scenario=deaths&paused=1&detail=medium');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();

  const first = await page.evaluate((ids) => {
    const mc = window.mc!;
    mc.wait(0.3);
    return ids.map((id) => {
      mc.shoot(id, 'head');
      mc.step(3);
      const chunks = (mc.snapshot() as WorldSnapshot).gore.chunks;
      const seen = { ...mc.target(id), chunks };
      mc.wait(0.15);
      return seen;
    });
  }, [...DEATHS]);
  for (const p of first) {
    expect(p.condition, p.id).toBe('dead');
    expect(p.death, p.id).toBe(p.id);
    expect(p.wounds, p.id).toBeGreaterThanOrEqual(2);
    expect(p.chunks, p.id).toBeGreaterThan(5);
  }
  await page.evaluate(() => window.mc!.wait(0.3));
  await page.screenshot({ path: 'test-results/deaths-falling.png' });
  await page.evaluate(() => window.mc!.wait(2.5));
  await page.screenshot({ path: 'test-results/deaths-down.png' });

  const read = () => page.evaluate((ids) => ids.map((id) => ({ at: window.mc!.target(id), joints: window.mc!.joints(id) })), [...DEATHS]);
  const lying = await read();
  for (const { at } of lying) expect(at.action, at.id).toBe('dead');
  // The stagger stumbled back, away from you; the plank stayed put.
  expect(lying[3].at.z).toBeLessThan(-7.5);
  expect(lying[0].at.z).toBeCloseTo(-7, 1);
  expect((await page.evaluate(() => window.mc!.snapshot() as WorldSnapshot)).gore.chunks).toBe(0);

  // Another bullet: the body twitches, then lies as before.
  await page.evaluate(() => {
    window.mc!.shoot('plank', 'torso');
    window.mc!.step(5);
  });
  const twitching = await read();
  expect(twitching[0].joints.bob).not.toBeCloseTo(lying[0].joints.bob, 2);
  await page.evaluate(() => window.mc!.wait(1));
  const still = await read();
  expect(still[0].joints).toEqual(lying[0].joints);
  expect(errors).toEqual([]);
});
