import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page, query: string) {
  await page.goto(`/?${query}&paused=1&sound=0`);
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
}

test('guns-square: blocked inputs, locked rifle, pistol, switching and an obstructed launcher', async ({ page }) => {
  await boot(page, 'scenario=guns-square&detail=low');
  const state = () => page.evaluate(() => {
    const s = window.mc!.snapshot();
    return { ...s.inventory, pickups: s.pickups, shots: [s.pistol.shots, s.rifle.shots, s.launcher.shots], nuke: s.nuke };
  });
  const walk = (facing: number, time: number) => page.evaluate(({ facing, time }) => {
    const mc = window.mc!;
    mc.setInput({ facing, forward: 1 });
    mc.wait(time);
    mc.clearInput();
  }, { facing, time });

  await expect(page.locator('.hud-ammo')).toBeHidden();
  await page.locator('#view').click();
  await page.keyboard.press('2');
  await page.evaluate(() => {
    const mc = window.mc!;
    mc.fire();
    mc.hold();
    mc.reload();
    mc.nuke(0, 0);
    mc.step(2);
  });
  expect(await state()).toMatchObject({ active: null, owned: [], nukeAllowed: false, shots: [0, 0, 0], nuke: { countdown: null } });
  await walk(0, 0.5);
  await expect(page.locator('.hud-hint')).toHaveText('Find the pistol first');
  expect(await state()).toMatchObject({ active: null, owned: [] });

  await walk(0, 1);
  expect(await state()).toMatchObject({ active: 'pistol', owned: ['pistol'], nukeAllowed: true, shots: [0, 0, 0] });
  await expect(page.locator('.hud-ammo')).toContainText('15 / 15');
  await page.evaluate(() => { window.mc!.fire(); window.mc!.step(1); });
  expect((await state()).shots).toEqual([1, 0, 0]);

  await walk(180, 0.85);
  expect(await state()).toMatchObject({ active: 'rifle', owned: ['pistol', 'rifle'] });
  await page.keyboard.press('1');
  expect((await state()).active).toBe('pistol');
  await page.mouse.wheel(0, 100);
  await expect.poll(async () => (await state()).active).toBe('rifle');
  await page.evaluate(() => { window.mc!.hold(); window.mc!.wait(0.25); window.mc!.release(); });
  expect((await state()).shots[1]).toBeGreaterThan(1);

  await page.evaluate(() => { window.mc!.teleport(3.9, -8, 90); window.mc!.step(2); });
  expect(await page.evaluate(() => window.mc!.pickup('square-launcher'))).toMatchObject({ available: true, locked: false });
  await walk(0, 0.5);
  await walk(90, 0.28);
  await walk(180, 0.42);
  expect(await state()).toMatchObject({ active: 'launcher', owned: ['pistol', 'rifle', 'launcher'] });
  expect((await state()).pickups.every((item) => !item.available)).toBe(true);
  await page.evaluate(() => { window.mc!.fire(); window.mc!.step(1); });
  expect((await state()).shots[2]).toBe(1);

  await page.reload();
  await page.waitForFunction(() => window.mc?.ready);
  expect(await state()).toMatchObject({ active: null, owned: [], shots: [0, 0, 0] });
});

test('generated sandbox: visible approaches, two seeds, and the same positions after restart', async ({ page }) => {
  for (const [seed, detail] of [[1, 'low'], [2, 'high']]) {
    const query = `scenario=sandbox&seed=${seed}&lots=20&people=0&cars=0&detail=${detail}`;
    await boot(page, query);
    const start = await page.evaluate(() => window.mc!.snapshot().pickups);
    expect(start.map((p) => p.weapon)).toEqual(['pistol', 'rifle', 'launcher']);
    expect(start.every((p) => p.available && p.approach)).toBe(true);
    await page.evaluate(() => {
      const mc = window.mc!;
      mc.wait(0.5);
      if (mc.snapshot().inventory.active !== null) throw new Error('The spawn collects the pistol without walking');
    });
    for (const pickup of start) {
      const result = await page.evaluate(({ x, z, id, approach }) => {
        const mc = window.mc!;
        const [sx, sz] = approach!.street;
        const [px, pz] = approach!.sidewalk;
        const heading = (dx: number, dz: number) => Math.atan2(dx, -dz) * 180 / Math.PI;
        mc.teleport(sx, sz, heading(x - sx, z - sz));
        const game = mc.game;
        const object = game.world.scene.getObjectByName(`pickup:${id}`)!;
        const eye = game.player.eyePosition(object.position.clone());
        const target = object.position.clone().add(object.children[0].position);
        const camera = game.rig.camera;
        const projected = target.clone().project(camera);
        const walk = (dx: number, dz: number) => {
          mc.setInput({ forward: 1, facing: heading(dx, dz) });
          mc.wait(Math.hypot(dx, dz) / 5 + 0.15);
          mc.clearInput();
        };
        walk(px - eye.x, pz - eye.z);
        const at = game.player.position;
        walk(x - at.x, z - at.z);
        return { visible: Math.abs(projected.x) < 1 && Math.abs(projected.y) < 1 && projected.z < 1, available: mc.pickup(id)!.available };
      }, pickup);
      expect(result, pickup.id).toEqual({ visible: true, available: false });
    }
    await boot(page, query.replace(`detail=${detail}`, 'detail=medium'));
    const restarted = await page.evaluate(() => window.mc!.snapshot());
    expect(restarted.pickups).toEqual(start);
    expect(restarted.inventory).toMatchObject({ active: null, owned: [] });
  }
});

test('sandbox cheat equips the pistol, settles all pickups and unlocks the nuke', async ({ page }) => {
  await boot(page, 'scenario=guns-square&detail=low&cheats=1');
  const state = await page.evaluate(() => window.mc!.snapshot());
  expect(state.inventory).toMatchObject({ active: 'pistol', owned: ['pistol', 'rifle', 'launcher'], nukeAllowed: true });
  expect(state.pickups.every((p) => !p.available)).toBe(true);
});
