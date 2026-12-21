import { expect, test, type Page } from '@playwright/test';
import { frames } from './fixtures/frames';

const KINDS = ['man', 'woman', 'child'];

async function boot(page: Page, query: string) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(`/?${query}`);
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.mcFatal), 'game failed to start').toBeUndefined();
  return errors;
}

test('models: each stands and walks on the spot, on the simulation clock', async ({ page }) => {
  const errors = await boot(page, 'scenario=empty&paused=1&detail=medium');
  expect(await page.evaluate(() => window.mc!.targets())).toEqual(KINDS.flatMap((k) => [`${k}-standing`, `${k}-walking`]));
  await page.screenshot({ path: 'test-results/models.png' });
  for (const kind of KINDS) {
    const read = () =>
      page.evaluate((k) => ({
        walk: window.mc!.joints(`${k}-walking`),
        stand: window.mc!.joints(`${k}-standing`),
        at: window.mc!.target(`${k}-walking`),
      }), kind);
    const before = await read();
    await frames(page); // frames keep being drawn while paused
    const paused = await read();
    expect(paused.walk).toEqual(before.walk);
    await page.evaluate(() => window.mc!.wait(0.25));
    const after = await read();
    expect(after.walk.hipL, kind).not.toBeCloseTo(before.walk.hipL, 2);
    expect(after.stand).toEqual(before.stand);
    expect(after.at).toEqual(before.at); // walks on the spot
  }
  expect(errors).toEqual([]);
});

test('your own legs move while you walk and stop when you stop', async ({ page }) => {
  const errors = await boot(page, 'scenario=empty&paused=1&detail=low');
  const r = await page.evaluate(() => {
    const mc = window.mc!;
    const knee = () => mc.game.player.mesh.getObjectByName('kneeL')!.rotation.x;
    mc.setInput({ forward: 1, facing: 270 });
    const knees = Array.from({ length: 20 }, () => {
      mc.wait(0.05);
      return knee();
    });
    mc.setInput({ forward: 0 });
    mc.wait(1);
    return { walking: Math.min(...knees), stopped: knee(), style: mc.target('man-standing').style, woman: mc.target('woman-standing').style };
  });
  expect(r.walking).toBeLessThan(-0.5);
  expect(Math.abs(r.stopped)).toBe(0);
  expect(r.style).toBe('jointed');
  expect(r.woman).toBe('casual');
  expect(errors).toEqual([]);
});
