import { expect, test, type Page } from '@playwright/test';
import type { WorldSnapshot } from '../../src/api/testApi';
import { frames } from './fixtures/frames';

async function boot(page: Page, query = 'scenario=sounds&paused=1&detail=low') {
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

const sound = async (page: Page) => (await page.evaluate(() => window.mc!.snapshot() as WorldSnapshot)).sound;

/** Aim from the eyes at a spot in the world. */
const aimAt = (page: Page, x: number, y: number, z: number) =>
  page.evaluate(
    ([x, y, z]) => {
      const eye = window.mc!.snapshot().camera;
      const facing = (Math.atan2(x - eye.x, -(z - eye.z)) * 180) / Math.PI;
      window.mc!.aim(facing, (Math.atan2(y - eye.y, Math.hypot(x - eye.x, z - eye.z)) * 180) / Math.PI);
    },
    [x, y, z],
  );

test('the audio starts on a key press and its worklet loads', async ({ page }) => {
  const errors = await boot(page);
  await page.keyboard.press('KeyG');
  await page.waitForFunction(() => window.mc!.game.sound.engine.running || window.mc!.game.sound.engine.failed, null, { timeout: 10_000 });
  expect(await page.evaluate(() => window.mc!.game.sound.engine.failed)).toBe(false);
  // A few frames of sound while things happen: nothing goes wrong.
  await page.evaluate(() => window.mc!.blast(24, 0, 20));
  await page.evaluate(() => {
    window.mc!.game.world.clock.paused = false;
  });
  await frames(page, 30);
  // M mutes, M again turns it back on.
  await page.keyboard.press('KeyM');
  expect(await page.evaluate(() => window.mc!.game.sound.muted)).toBe(true);
  await page.keyboard.press('KeyM');
  expect(await page.evaluate(() => window.mc!.game.sound.muted)).toBe(false);
  expect(errors).toEqual([]);
});

test('what happens makes the sounds it should, the same every run', async ({ page }) => {
  const errors = await boot(page);
  // A shot in someone's body: the gun, flesh, blood; others run screaming.
  await page.evaluate(() => {
    window.mc!.shoot('at-7', 'torso');
    window.mc!.wait(0.6);
  });
  let s = await sound(page);
  expect(s.pistol).toBe(1);
  expect(s.hitFlesh).toBe(1);
  expect(s.splat).toBeGreaterThanOrEqual(1);
  expect(s.pain).toBeGreaterThanOrEqual(1);

  // The ground: a hard hit.
  await page.evaluate(() => {
    window.mc!.aim(0, -30);
    window.mc!.fire();
    window.mc!.wait(0.3);
  });
  expect((await sound(page)).hitHard).toBeGreaterThanOrEqual(1);

  // The parked car: metal or glass, and its alarm, once.
  for (let i = 0; i < 3; i++) {
    await aimAt(page, 33, 0.7, 31);
    await page.evaluate(() => {
      window.mc!.fire();
      window.mc!.wait(0.3);
    });
  }
  s = await sound(page);
  expect((s.hitMetal ?? 0) + (s.glass ?? 0)).toBeGreaterThanOrEqual(1);
  expect(s.carAlarm).toBe(1);

  // A reload: the magazine's clicks.
  await page.evaluate(() => {
    window.mc!.reload();
    window.mc!.wait(0.1);
  });
  expect((await sound(page)).reload).toBe(1);

  // A blast by the spot: the boom, children screaming as they run, windows, trees.
  await page.evaluate(() => {
    window.mc!.blast(24, 0, 20);
    window.mc!.wait(2);
  });
  s = await sound(page);
  expect(s.explosion).toBe(1);
  expect(s.screamChild).toBeGreaterThanOrEqual(1);
  expect(s.bodyFall).toBeGreaterThanOrEqual(1);

  // Again from the start: the same cues.
  const first = s;
  await boot(page);
  await page.evaluate(() => {
    window.mc!.shoot('at-7', 'torso');
    window.mc!.wait(0.6);
    window.mc!.aim(0, -30);
    window.mc!.fire();
    window.mc!.wait(0.3);
  });
  for (let i = 0; i < 3; i++) {
    await aimAt(page, 33, 0.7, 31);
    await page.evaluate(() => {
      window.mc!.fire();
      window.mc!.wait(0.3);
    });
  }
  await page.evaluate(() => {
    window.mc!.reload();
    window.mc!.wait(0.1);
    window.mc!.blast(24, 0, 20);
    window.mc!.wait(2);
  });
  expect(await sound(page)).toEqual(first);
  expect(errors).toEqual([]);
});
