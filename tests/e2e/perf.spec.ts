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

test('timing overlay: times every part of a step and of drawing, and changes nothing', async ({ page }) => {
  test.setTimeout(120_000); // software WebGL
  const errors = await boot(page, 'scenario=crowd-300&paused=1&perf=1');
  await expect(page.locator('.hud-perf')).toBeVisible();
  // A report covers half a second of real time; steps run while paused count too. Paused, a half
  // second may pass without steps (an empty report): keep stepping until one has them.
  await page.waitForFunction(
    () => {
      window.mc!.step(2);
      return Object.keys(window.mc!.perf()?.step ?? {}).includes('update people');
    },
    null,
    { timeout: 20_000, polling: 100 },
  );
  const report = (await page.evaluate(() => window.mc!.perf()))!;
  for (const part of ['update people', 'physics rapier', 'after people']) expect(Object.keys(report.step), part).toContain(part);
  for (const part of ['people', 'three.js render']) expect(Object.keys(report.draw), part).toContain(part);
  expect(report.stepTotal).toBeGreaterThan(0);
  expect(report.drawCalls).toBeGreaterThan(0);
  await expect(page.locator('.hud-perf')).toContainText('Per step');
  const timed = await page.evaluate(() => window.mc!.snapshot().people);

  // The I key hides it again.
  await page.keyboard.press('KeyI');
  await expect(page.locator('.hud-perf')).toBeHidden();
  expect(await page.evaluate(() => window.mc!.perf())).toBeNull();

  // The same steps without the overlay give the same world.
  await boot(page, 'scenario=crowd-300&paused=1');
  await page.evaluate(() => window.mc!.step(30));
  expect(await page.evaluate(() => window.mc!.snapshot().people)).toEqual(timed);
  expect(errors).toEqual([]);
});

test('an explosion compiles no new shaders: they are all compiled while the city loads', async ({ page }) => {
  test.setTimeout(120_000); // software WebGL
  const errors = await boot(page, 'scenario=rocket-range&paused=1&detail=medium');
  const programs = () => page.evaluate(() => window.mc!.game.renderer.gl.info.programs!.length);
  await page.evaluate(() => window.mc!.step(5));
  const before = await programs();
  // Along a building's ground floor until part of it comes down: pieces fly, sections fall and
  // settle, people near it die.
  const fell = await page.evaluate(() => {
    const mc = window.mc!;
    const b = mc.buildings().find((x) => x.type === 'small-apartments')!;
    const xs = b.outline.map(([x]) => x);
    const west = Math.min(...xs);
    const east = Math.max(...xs);
    const south = Math.max(...b.outline.map(([, z]) => z));
    const parts = () => mc.wreck(b.id)?.standing ?? Infinity;
    let first = 0;
    for (const share of [0.5, 0.2, 0.8, 0.35, 0.65]) {
      mc.blast(west + (east - west) * share, 1.5, south, [0, 0, 1]);
      mc.step(240);
      first ||= parts();
      if (parts() < first * 0.85) return true;
    }
    return false;
  });
  expect(fell).toBe(true);
  expect(await programs()).toBe(before);
  expect(errors).toEqual([]);
});
