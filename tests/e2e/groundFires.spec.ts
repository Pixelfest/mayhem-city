import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page, query: string) {
  await page.goto(`/?${query}&paused=1`);
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
}

test('collapse fires start on settled rubble and remain in place', async ({ page }) => {
  await boot(page, 'scenario=rubble-fires&detail=low');
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    const building = mc.buildings().find((b) => b.type === 'small-apartments')!;
    const west = Math.min(...building.outline.map(([x]) => x));
    const east = Math.max(...building.outline.map(([x]) => x));
    const south = Math.max(...building.outline.map(([, z]) => z));
    const middle = (Math.min(...building.outline.map(([, z]) => z)) + south) / 2;
    const rubble = () => mc.snapshot().fire.sources.filter(({ owner }) => owner.kind === 'rubble');
    mc.teleport(east + 10, south + 18, 0);
    // A real launcher shot opens the first hole in the front wall.
    const facing = Math.atan2((west + east) / 2 - (east + 10), 18) * 180 / Math.PI;
    mc.aim(facing, 0);
    mc.fire();
    mc.wait(3);
    const first = rubble();
    for (const share of [0.2, 0.8, 0.35, 0.65]) {
      mc.blast(west + (east - west) * share, 1.5, south, [0, 0, 1]);
      mc.wait(6);
    }
    for (const dz of [0, -3, 3]) {
      if (mc.wreck(building.id)?.down) break;
      mc.blast(east, 1.5, middle + dz, [1, 0, 0]);
      mc.wait(10);
    }
    const settled = rubble();
    mc.wait(3);
    return { first, settled, later: rubble(), damage: mc.snapshot().buildings.damage };
  });
  expect(result.first).toEqual([]);
  expect(result.damage.lying).toBeGreaterThan(0);
  expect(result.damage.flying).toBe(0);
  expect(result.settled.length).toBeGreaterThan(1);
  expect(result.later).toEqual(result.settled);
  const byCollapse = new Map<string, typeof result.settled>();
  for (const fire of result.settled) {
    const collapse = fire.owner.id.slice(0, fire.owner.id.lastIndexOf(':'));
    const sources = byCollapse.get(collapse) ?? [];
    sources.push(fire);
    byCollapse.set(collapse, sources);
  }
  for (const sources of byCollapse.values()) {
    expect(sources.length).toBeLessThanOrEqual(3);
    for (const [i, fire] of sources.entries()) {
      for (const { position: other } of sources.slice(i + 1)) {
        expect(Math.hypot(fire.position.x - other.x, fire.position.z - other.z)).toBeGreaterThanOrEqual(1.8);
      }
    }
  }
});

test('trees register once and leave the register on felling or burnout', async ({ page }) => {
  await boot(page, 'scenario=rubble-fires&detail=low');
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    const trees = () => mc.snapshot().fire.sources.filter(({ owner }) => owner.kind === 'tree');
    mc.blast(0, 1, 100);
    mc.wait(0.2);
    const lit = trees();
    mc.blast(0, 1, 100);
    mc.wait(0.2);
    const relit = trees();
    mc.blast(-6, 1, 100);
    mc.wait(0.2);
    const felled = trees();
    mc.wait(11);
    return { lit, relit, felled, after: trees(), burnt: mc.snapshot().foliage.burnt };
  });
  expect(result.lit).toHaveLength(2);
  expect(result.relit).toEqual(result.lit);
  expect(result.felled).toEqual(result.lit.filter(({ position }) => position.x > 0));
  expect(result.after).toEqual([]);
  expect(result.burnt).toBeGreaterThan(0);
});

for (const detail of ['low', 'high']) {
  test(`ruins produce a limited number of persistent fires at ${detail} detail`, async ({ page }) => {
    test.setTimeout(120_000);
    await boot(page, `scenario=town-buildings&lots=40&people=0&cars=0&detail=${detail}`);
    const result = await page.evaluate(() => {
      const mc = window.mc!;
      const ruins = () => mc.snapshot().fire.sources.filter(({ owner }) => owner.kind === 'ruin');
      mc.nuke(0, 0, 1, 0);
      mc.wait(6);
      const initial = ruins();
      const visualFlames = mc.snapshot().nuke.bits.flames;
      mc.wait(5);
      return { initial, visualFlames, later: ruins() };
    });
    expect(result.initial.length).toBeGreaterThan(0);
    expect(result.initial.length).toBeLessThanOrEqual(8);
    expect(result.visualFlames).toBeGreaterThan(result.initial.length);
    expect(result.later).toEqual(result.initial);
    const cells = result.initial.map(({ position: { x, z } }) => `${Math.floor(x / 12)},${Math.floor(z / 12)}`);
    expect(new Set(cells).size).toBe(cells.length);
  });
}
