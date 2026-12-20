import { expect, test, type Page } from '@playwright/test';
import type { InstancedMesh } from 'three';
import { MISSION_SKIN } from '../../src/people/look';

async function boot(page: Page, query = 'scenario=mission01-check&detail=low') {
  await page.goto(`/?${query}&paused=1&sound=0`);
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
}

const snapshot = (page: Page) => page.evaluate(() => window.mc!.snapshot());

test('mission check: direct pistol hits, pistol-only controls, and a fresh retry', async ({ page }) => {
  await boot(page, 'scenario=guns-square&detail=low&cheats=1');
  expect((await snapshot(page)).inventory.owned).toHaveLength(3);
  await boot(page, 'scenario=mission01-check&detail=low&cheats=1');
  const start = await snapshot(page);
  const targetId = start.mission!.targetId;
  expect(start.inventory).toMatchObject({ active: 'pistol', owned: ['pistol'], nukeAllowed: false });
  expect(start.pickups).toEqual([]);
  expect(start.people).toHaveLength(3);
  expect(start.people.filter((person) => person.skin === MISSION_SKIN).map(({ id }) => id)).toEqual([targetId]);
  await expect(page.locator('.hud-ammo')).toContainText('15 / 15');
  await page.keyboard.press('2');
  await page.keyboard.press('3');
  await page.keyboard.press('v');
  await page.keyboard.press('n');
  await page.mouse.wheel(0, 100);
  await page.mouse.dblclick(850, 400);
  const blocked = await page.evaluate((id) => {
    const mc = window.mc!;
    mc.weapon('launcher');
    mc.nuke(0, 0);
    mc.blast(0, 0, 0);
    mc.enterAt(10, 10);
    mc.teleport(10, 10);
    mc.shoot(id, 'head', 'L', 'rifle');
    mc.step();
    return mc.snapshot();
  }, targetId);
  expect(blocked.camera.mode).toBe('top');
  expect(blocked.player.x).toBe(start.player.x);
  expect(blocked.player.z).toBe(start.player.z);
  expect(blocked.inventory).toEqual(start.inventory);
  expect(blocked.nuke.countdown).toBeNull();
  expect(blocked.rifle.shots).toBe(0);
  expect(blocked.blast).toEqual(start.blast);

  await page.keyboard.press('v');
  await page.evaluate((id) => { const mc = window.mc!; mc.shoot(id, 'torso'); mc.wait(0.5); }, targetId);
  const wounded = await snapshot(page);
  expect(wounded.mission).toMatchObject({ status: 'running' });
  expect(wounded.people.find(({ id }) => id === targetId)).toMatchObject({ torsoHits: 1, indoors: false });
  await page.evaluate((id) => { const mc = window.mc!; mc.shoot(id, 'torso'); mc.wait(0.5); }, targetId);
  const won = await snapshot(page);
  expect(won.mission).toEqual({ status: 'won', targetId, reason: null });
  await expect(page.getByText('Mission complete')).toBeVisible();
  await page.evaluate(() => { const mc = window.mc!; mc.resume(); mc.fire(); mc.wait(5); });
  expect((await snapshot(page)).frame).toBe(won.frame);

  await page.getByRole('button', { name: 'Retry' }).click();
  await page.waitForFunction(() => window.mc?.ready);
  const retry = await snapshot(page);
  expect(retry).toMatchObject({ time: 0, frame: 0, mission: start.mission, inventory: start.inventory, people: start.people, pistol: start.pistol });
});

test('one wounded bystander ends the mission', async ({ page }) => {
  await boot(page, 'scenario=mission01-check&detail=high');
  const state = await page.evaluate(() => {
    const mc = window.mc!;
    mc.shoot('bystander-left', 'torso');
    mc.wait(0.3);
    return mc.snapshot();
  });
  expect(state.people.find(({ id }) => id === 'bystander-left')).toMatchObject({ condition: 'panic', torsoHits: 1 });
  expect(state.mission).toMatchObject({ status: 'failed', reason: 'bystander-hurt' });
  await expect(page.getByText('A bystander was hurt.')).toBeVisible();
  await expect(page.getByRole('status').getByRole('link', { name: 'Main menu' })).toHaveAttribute('href', './');
});

test('mouse aiming and firing can complete the mission', async ({ page }) => {
  await boot(page, 'scenario=mission01-check&detail=high');
  await page.mouse.click(640, 360);
  await expect.poll(() => page.evaluate(() => document.pointerLockElement?.id)).toBe('view');
  const pitch = await page.evaluate(() => {
    const mc = window.mc!;
    const head = mc.game.people.posed(mc.game.people.byId(mc.snapshot().mission!.targetId)).getObjectByName('head')!;
    const at = head.getWorldPosition(head.position.clone());
    const eye = mc.game.player.eyePosition(at.clone());
    return Math.atan2(at.y - eye.y, eye.z - at.z);
  });
  await page.locator('#view').dispatchEvent('pointermove', { movementY: Math.round(-pitch / 0.0022) });
  await expect.poll(() => page.evaluate(() => window.mc!.game.rig.fpsPitch)).toBeCloseTo(pitch, 2);
  await page.mouse.click(640, 360);
  await page.evaluate(() => window.mc!.wait(0.3));
  expect((await snapshot(page)).mission).toMatchObject({ status: 'won' });
});

test('green head and hands at both drawing distances, one target after spawning and walking', async ({ page }) => {
  await boot(page);
  const result = await page.evaluate((skin) => {
    const mc = window.mc!;
    const { game } = mc;
    const targetId = mc.snapshot().mission!.targetId;
    const head = game.people.byId(targetId).mesh.getObjectByName('head')! as import('three').Mesh;
    const wanted = (head.material as import('three').MeshStandardMaterial).color;
    const countGreen = (distance: number) => {
      game['peopleDetailDistance'] = distance;
      mc.render();
      let green = 0;
      const color = wanted.clone();
      game.people.batches.group.traverse((object) => {
        if (!('isInstancedMesh' in object)) return;
        const batch = object as InstancedMesh;
        for (let i = 0; i < batch.count; i++) {
          batch.getColorAt(i, color);
          if (Math.abs(color.r - wanted.r) + Math.abs(color.g - wanted.g) + Math.abs(color.b - wanted.b) < 0.001) green++;
        }
      });
      return green;
    };
    const colors = [countGreen(100), countGreen(0)];
    game.people.spawn(game.world, { id: 'later-adult', kind: 'neutral', x: 3, z: -6, facing: 180 });
    const before = mc.target(targetId);
    mc.wait(55);
    const after = mc.target(targetId);
    return { colors, before, after, ids: mc.snapshot().people.filter((person) => person.skin === skin).map(({ id }) => id), targetId };
  }, MISSION_SKIN);
  expect(result.colors[0]).toBeGreaterThanOrEqual(3);
  expect(result.colors[1]).toBe(3);
  expect(result.ids).toEqual([result.targetId]);
  expect(result.after).toMatchObject({ indoors: false, gone: false });
  expect(result.after.z).toBeGreaterThanOrEqual(-24.5);
  expect(result.after.z).toBeLessThan(-4);
  expect(result.after.z).not.toBe(result.before.z);
});

test('generated mission reserves a walker and can place a fallback with zero population', async ({ page }) => {
  for (const people of [0, 2]) {
    await boot(page, `scenario=mission01&seed=2&lots=20&people=${people}&cars=0&detail=low`);
    const state = await snapshot(page);
    const id = state.mission!.targetId;
    expect(state.people.filter((person) => person.skin === MISSION_SKIN).map((person) => person.id)).toEqual([id]);
    expect(id === 'mission-walker').toBe(people === 0);
    const walker = await page.evaluate((targetId) => window.mc!.walkers().find(({ id }) => id === targetId), id);
    expect(walker).toMatchObject({ type: 'alone', indoors: false, surface: 'sidewalk' });
  }
});
