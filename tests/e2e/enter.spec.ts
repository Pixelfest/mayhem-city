import { expect, test } from '@playwright/test';
import type { WorldSnapshot } from '../../src/api/testApi';

test('double-click in the top view: first person there, or at a building\'s front door', async ({ page }) => {
  test.setTimeout(120_000); // software WebGL
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/?scenario=town-buildings&paused=1&detail=low');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 60_000 });
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  await page.evaluate(() => window.mc!.wait(0.3));
  const size = page.viewportSize()!;

  // Point the top view at a spot and double-click the middle of the screen.
  const goTo = async (x: number, z: number, y = 0, pitch = 55) => {
    await page.evaluate(
      ([x, y, z, pitch]) => {
        const mc = window.mc!;
        mc.view('top');
        mc.game.rig.distance = 60;
        mc.game.rig.pitch = (pitch * Math.PI) / 180;
        mc.game.rig.target.set(x, y, z);
        mc.game.rig.placeTop();
        mc.render();
      },
      [x, y, z, pitch],
    );
    await page.mouse.dblclick(size.width / 2, size.height / 2);
    await page.evaluate(() => window.mc!.wait(0.5));
    return page.evaluate(() => window.mc!.snapshot() as WorldSnapshot);
  };

  // A roof: the middle of a plain block, seen from straight above.
  const building = await page.evaluate(() => {
    const b = window.mc!.buildings().find((b) => b.shape === 'rect')!;
    const mean = (i: 0 | 1) => b.outline.reduce((s, p) => s + p[i], 0) / b.outline.length;
    return { x: mean(0), z: mean(1), height: b.height, door: b.door };
  });
  const atDoor = async (projection: 'perspective' | 'ortho') => {
    await page.evaluate((p) => window.mc!.projection(p), projection);
    const s = await goTo(building.x, building.z, building.height, 89);
    expect(s.camera.mode).toBe('fps');
    expect(Math.hypot(s.player.x - building.door.x, s.player.z - building.door.z)).toBeCloseTo(0.8, 1);
    expect(s.player.facing).toBeCloseTo(building.door.facing, 0);
    expect(s.player.grounded).toBe(true);
    expect(s.player.y).toBeGreaterThan(0.09);
    expect(s.player.y).toBeLessThan(0.2);
    expect(s.pistol.shots).toBe(0);
  };
  await atDoor('perspective');
  await page.screenshot({ path: 'test-results/enter-door.png' });
  await atDoor('ortho');
  await page.evaluate(() => window.mc!.projection('perspective'));

  // A street: you stand right where you clicked, looking north like the top view.
  const road = await page.evaluate(() => window.mc!.game.roads.viewpoint()!);
  const onRoad = await goTo(road.x, road.z, 0, 89);
  expect(onRoad.camera.mode).toBe('fps');
  expect(Math.hypot(onRoad.player.x - road.x, onRoad.player.z - road.z)).toBeLessThan(0.2);
  expect(onRoad.player.facing % 360).toBeCloseTo(0, 0);
  expect(Math.abs(onRoad.player.y)).toBeLessThan(0.05);
  expect(errors).toEqual([]);
});
