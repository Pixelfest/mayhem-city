import { expect, test, type Page } from '@playwright/test';
import type { WorldSnapshot } from '../../src/api/testApi';
import type { Side, Zone } from '../../src/people/damage';

async function boot(page: Page, scenario: string) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(`/?scenario=${scenario}&paused=1&detail=medium`);
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  await page.evaluate(() => window.mc!.wait(0.3));
  return errors;
}

/** One shot, then long enough a wait for the AK's spread to be gone again. */
const shoot = (page: Page, id: string, zone: Zone, gun: 'pistol' | 'rifle', side: Side = 'L', then = 0.4) =>
  page.evaluate(
    ([id, zone, side, gun, then]) => {
      window.mc!.shoot(id as string, zone as Zone, side as Side, gun as 'pistol' | 'rifle');
      window.mc!.wait(then as number);
    },
    [id, zone, side, gun, then] as const,
  );

const person = (page: Page, id: string) => page.evaluate((id) => window.mc!.target(id), id);
const snap = async (page: Page) => page.evaluate(() => window.mc!.snapshot() as WorldSnapshot);
/** Whether someone still has a head on. */
const hasHead = (page: Page, id: string) => page.evaluate((id) => !!window.mc!.game.people.byId(id).mesh.getObjectByName('head'), id);

test('a shot in the neck takes the head off, from either gun', async ({ page }) => {
  const errors = await boot(page, 'wounds');
  await shoot(page, 'man', 'neck', 'pistol', 'L', 0.15);
  expect(await person(page, 'man')).toMatchObject({ condition: 'dead' });
  expect(await hasHead(page, 'man')).toBe(false);
  expect((await snap(page)).gore.pieces).toBe(1);
  await page.screenshot({ path: 'test-results/rifle-neck-flying.png' });

  await shoot(page, 'woman', 'neck', 'rifle', 'L', 2);
  expect(await person(page, 'woman')).toMatchObject({ condition: 'dead', action: 'dead' });
  expect(await hasHead(page, 'woman')).toBe(false);
  // A second neck shot finds a stump: nothing more comes off.
  await shoot(page, 'woman', 'neck', 'rifle');
  expect((await snap(page)).gore.pieces).toBe(2);
  await page.screenshot({ path: 'test-results/rifle-neck.png' });
  expect(errors).toEqual([]);
});

test('the AK: six hits kill, a limb still comes off, one in the head kills', async ({ page }) => {
  const errors = await boot(page, 'wounds');
  for (let i = 1; i <= 5; i++) {
    await shoot(page, 'neutral', 'torso', 'rifle');
    expect(await person(page, 'neutral'), `hit ${i}`).toMatchObject({ condition: 'panic', damage: i });
  }
  await shoot(page, 'neutral', 'torso', 'rifle');
  expect(await person(page, 'neutral')).toMatchObject({ condition: 'dead', damage: 6 });

  await shoot(page, 'man-2', 'hand', 'rifle', 'R');
  expect(await person(page, 'man-2')).toMatchObject({ condition: 'panic', lost: [{ zone: 'hand', side: 'R' }], damage: 1 });

  await shoot(page, 'classic', 'head', 'rifle');
  expect(await person(page, 'classic')).toMatchObject({ condition: 'dead' });
  expect(await hasHead(page, 'classic')).toBe(true);
  expect((await snap(page)).rifle.hits.at(-1)).toMatchObject({ target: 'classic', zone: 'head' });
  expect(errors).toEqual([]);
});

test('key 2 takes the AK: it fires while held, spreads, and reloads after 30', async ({ page }) => {
  const errors = await boot(page, 'shooting-range');
  await page.keyboard.press('Digit2');
  expect((await snap(page)).weapon).toBe('rifle');
  await expect(page.locator('.hud-ammo')).toHaveText('AK-47 · 30 / 30');
  await page.screenshot({ path: 'test-results/rifle-held.png' });

  // Into the ground ahead, held for a second: ten shots, 0.1 s apart.
  const held = await page.evaluate(() => {
    const mc = window.mc!;
    mc.aim(30, -15);
    mc.hold();
    mc.step(1);
    const first = mc.snapshot().rifle;
    mc.wait(1 - 1 / 60);
    mc.release();
    return { first, after: mc.snapshot().rifle };
  });
  expect(held.first).toMatchObject({ shots: 1, rounds: 29, spread: 0.4 });
  expect(held.after.shots).toBe(10);
  expect(held.after.spread).toBe(3);
  await page.evaluate(() => window.mc!.render());
  await page.screenshot({ path: 'test-results/rifle-firing.png' });

  // Let go: no more shots, and the spread is gone.
  const released = await page.evaluate(() => {
    window.mc!.wait(0.5);
    return window.mc!.snapshot().rifle;
  });
  expect(released).toMatchObject({ shots: 10, spread: 0 });
  // The spread scatters the hits around one spot.
  const spots = released.hits.slice(-8);
  const xs = spots.map((h) => h.x);
  expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(0.05);
  expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(2);

  // Held on: the rest of the magazine, then a reload that takes 2.5 s.
  const emptied = await page.evaluate(() => {
    const mc = window.mc!;
    mc.hold();
    mc.wait(2.2);
    const empty = mc.snapshot().rifle;
    mc.wait(1);
    const loading = mc.snapshot().rifle;
    mc.wait(2);
    mc.release();
    return { empty, loading, full: mc.snapshot().rifle };
  });
  expect(emptied.empty).toMatchObject({ shots: 30, rounds: 0, reloading: true });
  expect(emptied.loading).toMatchObject({ shots: 30, reloading: true });
  expect(emptied.full.reloading).toBe(false);
  expect(emptied.full.shots).toBeGreaterThan(30);

  await page.keyboard.press('Digit3');
  expect((await snap(page)).weapon).toBe('launcher');
  await page.keyboard.press('Digit1');
  expect((await snap(page)).weapon).toBe('pistol');
  expect(errors).toEqual([]);
});
