import { expect, test, type Page } from '@playwright/test';
import type { WorldSnapshot } from '../../src/api/testApi';

async function boot(page: Page, query: string) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(`/?${query}`);
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  await page.evaluate(() => window.mc!.wait(0.3));
  return errors;
}

/** A town of 40 lots, smaller than the `nuke` scenario's, so these tests stay quick. */
const SMALL_TOWN = 'scenario=town-buildings&lots=40&people=2&cars=1&paused=1&detail=low';

const snap = (page: Page) => page.evaluate(() => window.mc!.snapshot() as WorldSnapshot);
const wait = (page: Page, seconds: number) => page.evaluate((s) => window.mc!.wait(s), seconds);

test('a nuke counts down, can be stopped, and when it goes off flattens the middle of town', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await boot(page, SMALL_TOWN);

  // Stopped in time: nothing happens.
  await page.evaluate(() => window.mc!.nuke(0, 0, 0.2, 3));
  await wait(page, 1);
  expect((await snap(page)).nuke.countdown?.left).toBeCloseTo(2, 0);
  await page.evaluate(() => window.mc!.cancelNuke());
  await wait(page, 3);
  let s = await snap(page);
  expect(s.nuke.countdown).toBeNull();
  expect(s.nuke.last).toBeNull();

  // Now it goes off.
  await page.evaluate(() => window.mc!.nuke(0, 0, 1, 0.5));
  await wait(page, 1.5);
  s = await snap(page);
  expect(s.nuke.last).not.toBeNull();
  expect(s.nuke.cloud).toBeGreaterThan(0);
  await wait(page, 4);
  s = await snap(page);
  const last = s.nuke.last!;
  expect(last.waveDone).toBe(true);
  // The inner rings: taken away whole, turned into dust (flames on the stumps).
  expect(last.stumped + last.blown).toBeGreaterThan(0);
  expect(s.buildings.damage.vaporised).toBe(last.vaporised + last.blown + last.stumped);
  expect(s.nuke.bits.motesWritten).toBeGreaterThan(0);
  // The outer ring: cut down to chunks that stay standing (no wrecks, nothing that collides
  // flies), their tops blown away as dust.
  expect(last.broken).toBeGreaterThan(0);
  expect(s.buildings.damage.ruined).toBe(last.broken);
  expect(s.buildings.damage.wrecks).toBe(0);
  expect(s.nuke.ruins).toBeGreaterThan(0);
  expect(s.nuke.ruinCells).toBeGreaterThan(0);
  // Once all the dust is gone it is not drawn any more (the flames burn on a while).
  await wait(page, 6);
  expect((await snap(page)).nuke.bits.motes).toBe(0);
  expect(last.killed).toBeGreaterThan(0);

  // Those who panic run away from ground zero (0, 0), not towards it.
  const fleeing = () =>
    page.evaluate(() =>
      Object.fromEntries(
        window
          .mc!.targets()
          .map((id) => window.mc!.target(id))
          .filter((p) => p.action === 'flee')
          .map((p) => [p.id, Math.hypot(p.x, p.z)]),
      ),
    );
  const before = await fleeing();
  await wait(page, 1);
  const after = await fleeing();
  const both = Object.keys(before).filter((id) => id in after);
  expect(both.length).toBeGreaterThan(5);
  const away = both.filter((id) => after[id] > before[id]).length;
  expect(away / both.length).toBeGreaterThan(0.8);
  expect(errors).toEqual([]);
});

test('in the top view the panel shows where it reaches, and a click on the ground drops it', async ({ page }) => {
  const errors = await boot(page, SMALL_TOWN);
  const panel = page.locator('.nuke-panel');
  if (!(await panel.isVisible())) await page.locator('.nuke-open').click();
  await expect(panel).toBeVisible();
  await page.locator('[data-preset="0"]').click();
  await expect(page.locator('.nuke-radii')).toContainText('stumps');
  await page.locator('.nuke-pick').click();
  await expect(page.locator('.nuke-hint')).toBeVisible();
  const view = page.locator('#view');
  const box = (await view.boundingBox())!;
  await page.mouse.move(box.width / 2, box.height / 2);
  await page.evaluate(() => window.mc!.step(1));
  expect(await page.evaluate(() => window.mc!.snapshot().nuke.countdown)).toBeNull();
  await page.mouse.click(box.width / 2, box.height / 2);
  await page.evaluate(() => window.mc!.step(1));
  await expect(page.locator('.nuke-count')).toBeVisible();
  const c = await page.evaluate(() => window.mc!.snapshot().nuke.countdown);
  expect(c?.kt).toBe(0.05);
  await page.locator('.nuke-count button').click();
  await page.evaluate(() => window.mc!.step(1));
  await expect(page.locator('.nuke-count')).toBeHidden();
  expect(errors).toEqual([]);
});
