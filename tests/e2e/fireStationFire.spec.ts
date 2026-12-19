import { expect, test } from '@playwright/test';

test('a station fire brings down the building and closes the bay', async ({ page }) => {
  await page.goto('/?scenario=fire-station-fire&paused=1&detail=low');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    const start = mc.snapshot();
    const station = start.publicSites.sites.find(({ kind }) => kind === 'fire-station')!;
    const door = station.door!;
    const stall = start.fire.stall!;
    const [x, z] = stall.exit;
    mc.teleport(x, z, stall.facing + 180);
    const angle = door.facing * Math.PI / 180;
    mc.blast(door.x, 1.4, door.z, [Math.sin(angle), 0, -Math.cos(angle)]);
    const lit = mc.snapshot().fire.sources.find(({ owner }) => owner.kind === 'building');
    const wreck = () => mc.wreck(start.fire.base!);
    const before = wreck();
    for (let i = 0; i < 70 && !wreck()?.down; i++) mc.wait(0.5);
    mc.wait(2);
    return { lit, before, after: wreck(), fire: mc.snapshot().fire };
  });
  expect(result.lit).toMatchObject({ owner: { kind: 'building' }, state: 'burning' });
  expect(result.before?.down).toBe(false);
  expect(result.after?.down).toBe(true);
  expect(result.after!.standing).toBeLessThan(result.before!.standing);
  expect(result.fire).toMatchObject({ phase: 'out-of-service', jet: null });
  expect(result.fire.sources.some(({ owner }) => owner.kind === 'building')).toBe(false);
});
