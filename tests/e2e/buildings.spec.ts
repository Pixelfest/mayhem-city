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

test('town with buildings: every type, by zone, with plants, drawn within budget', async ({ page }) => {
  test.setTimeout(180_000); // software WebGL
  const errors = await boot(page, 'scenario=town-buildings&paused=1&detail=medium');
  const snap = await page.evaluate(() => window.mc!.snapshot());
  expect(snap.roads!.lots).toBeGreaterThan(180);
  expect(snap.buildings.buildings).toBeGreaterThan(150);
  for (const type of ['office', 'apartments', 'small-apartments', 'house']) expect(snap.buildings.byType[type], type).toBeGreaterThan(3);
  expect(snap.buildings.lots.parking).toBeGreaterThan(0);
  expect(snap.foliage.trees).toBeGreaterThan(200);
  expect(snap.foliage.bushes).toBeGreaterThan(500);

  const lots = await page.evaluate(() => window.mc!.lots());
  const types = (zone: string) => new Set(lots.filter((l) => l.zone === zone).map((l) => l.use));
  expect(types('core').has('house')).toBe(false);
  expect(types('outskirts').has('office')).toBe(false);
  expect(types('outskirts').has('house')).toBe(true);

  // Every front door faces the same street as its lot's door (staying inside the lot and the
  // door's side are checked for every lot of several towns in tests/unit/buildings.test.ts).
  const town = await page.evaluate(() => window.mc!.town()!.lots.map((l) => ({ id: l.id, door: l.door })));
  for (const b of await page.evaluate(() => window.mc!.buildings())) {
    const lot = town.find((l) => l.id === b.lot)!;
    expect(Math.abs(((b.door.facing - lot.door.facing + 540) % 360) - 180), b.id).toBeLessThan(50);
  }

  const overview = await page.evaluate(() => window.mc!.drawing());
  expect(overview.drawCalls).toBeLessThan(200);
  await page.screenshot({ path: 'test-results/town-buildings-top.png' });

  // Down on the street in first person.
  await page.evaluate(() => {
    window.mc!.view('fps');
    window.mc!.wait(0.3);
  });
  const street = await page.evaluate(() => window.mc!.drawing());
  expect(street.drawCalls).toBeLessThan(200);
  await page.screenshot({ path: 'test-results/town-buildings-street.png' });
  console.log(`town-buildings drawing: overview ${JSON.stringify(overview)}, street ${JSON.stringify(street)}`);
  expect(errors).toEqual([]);
});

test('building types: one of each, a window breaks when shot, walls stop you', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await boot(page, 'scenario=building-types&paused=1&detail=medium');
  const buildings = await page.evaluate(() => window.mc!.buildings());
  const south = buildings.filter((b) => Math.abs(b.door.facing - 180) < 20).sort((a, b) => a.door.x - b.door.x);
  expect(south.map((b) => b.type)).toEqual(['office', 'apartments', 'small-apartments', 'house']);
  expect(south.map((b) => b.storeys)).toEqual([10, 6, 3, 2]);
  const uses = await page.evaluate(() => window.mc!.lots().map((l) => l.use));
  expect(uses).toContain('park');
  expect(uses).toContain('parking');

  // A first-floor window of the apartment block, seen from 7 m away with no tree in between.
  const block = south[1];
  const aim = await page.evaluate((id) => {
    const mc = window.mc!;
    const trees = mc.game.foliage.plants.filter((p) => p.species === 'tree');
    for (let i = 0; i < 400; i++) {
      let p;
      try {
        p = mc.pane(id, i);
      } catch {
        break;
      }
      if (Math.abs(p.facing - 180) > 5 || p.y < 4 || p.y > 7) continue;
      if (trees.some((t) => Math.abs(t.x - p.x) < 2.5 && t.z > p.z)) continue;
      return { i, ...p };
    }
    return null;
  }, block.id);
  expect(aim).not.toBeNull();
  await page.evaluate((a) => {
    const mc = window.mc!;
    mc.view('fps');
    mc.teleport(a.x, a.z + 7, 0);
    mc.step(2);
    const eye = mc.game.player.eyePosition(mc.game.player.position.clone());
    mc.aim(0, (Math.atan2(a.y - eye.y, eye.z - a.z) * 180) / Math.PI);
    mc.fire();
    mc.wait(0.3);
  }, aim!);
  let snap = await page.evaluate(() => window.mc!.snapshot());
  const hit = snap.pistol.hits[snap.pistol.hits.length - 1];
  expect(hit).toMatchObject({ target: block.id, part: 'glass', pane: aim!.i });
  expect(snap.buildings.broken).toBe(1);
  // A first-floor window brings down about 200 pieces of glass and leaves some in its frame.
  expect(snap.buildings.shards).toBeGreaterThan(100);
  expect(snap.buildings.remnants).toBeGreaterThan(0);
  await page.screenshot({ path: 'test-results/building-window.png' });

  // A shot at the wall just beside that window marks the wall and breaks nothing more.
  await page.evaluate((a) => {
    const mc = window.mc!;
    mc.teleport(a.x + 1.1, a.z + 7, 0);
    mc.step(2);
    mc.aim(0, 18);
    mc.fire();
    mc.wait(0.3);
  }, aim!);
  snap = await page.evaluate(() => window.mc!.snapshot());
  expect(snap.pistol.hits[snap.pistol.hits.length - 1]).toMatchObject({ target: block.id, part: 'wall' });
  expect(snap.buildings.broken).toBe(1);

  // Walk at the house's front wall: you stop at it.
  const house = south[3];
  const frontZ = Math.max(...house.outline.map((p) => p[1]));
  await page.evaluate(
    ([x, z]) => {
      const mc = window.mc!;
      mc.teleport(x, z + 3, 0);
      mc.setInput({ forward: 1, facing: 0 });
      mc.wait(2.5);
      mc.setInput({ forward: 0 });
      mc.wait(0.2);
    },
    [house.door.x + 2.5, frontZ] as [number, number],
  );
  const player = await page.evaluate(() => window.mc!.snapshot().player);
  expect(player.z).toBeGreaterThan(frontZ + 0.2);
  expect(player.z).toBeLessThan(frontZ + 1);
  expect(errors).toEqual([]);
});

test('building styles: thirty buildings in their styles; &style= builds a row as versions of one', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await boot(page, 'scenario=building-styles&paused=1&detail=medium');
  const buildings = await page.evaluate(() => window.mc!.buildings());
  expect(buildings.length).toBe(30);
  expect(new Set(buildings.map((b) => b.style)).size).toBe(30);
  for (const b of buildings) expect(Math.abs(b.door.facing - 180), b.style).toBeLessThan(1);
  const count = (type: string) => buildings.filter((b) => b.type === type).length;
  expect([count('house'), count('apartments') + count('small-apartments'), count('office')]).toEqual([10, 10, 10]);
  expect(buildings.find((b) => b.style === 'house-langgevel')!.storeys).toBe(1);
  const drawing = await page.evaluate(() => window.mc!.drawing());
  expect(drawing.drawCalls).toBeLessThan(200);
  await page.screenshot({ path: 'test-results/building-styles.png' });

  await page.goto('/?scenario=building-styles&paused=1&detail=low&style=house-vakwerk');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 90_000 });
  const row = await page.evaluate(() => window.mc!.buildings().filter((b) => b.type === 'house'));
  expect(row.map((b) => b.style)).toEqual(Array(10).fill('house-vakwerk'));
  expect(new Set(row.map((b) => JSON.stringify(b.outline))).size).toBe(10);
  await page.evaluate(() => {
    const r = window.mc!.game.rig;
    r.distance = 120;
    r.target.set(0, 0, 55);
    r.placeTop();
    window.mc!.wait(0.1);
  });
  await page.screenshot({ path: 'test-results/building-styles-vakwerk.png' });
  expect(errors).toEqual([]);
});

test('foliage: six trees and eight bushes; trunks stop you, bushes do not', async ({ page }) => {
  const errors = await boot(page, 'scenario=foliage&paused=1&detail=medium');
  const snap = await page.evaluate(() => window.mc!.snapshot());
  expect(snap.foliage).toMatchObject({ trees: 6, bushes: 8 });
  await page.screenshot({ path: 'test-results/foliage.png' });
  // A bush at (-2, -6): walk north through it.
  await page.evaluate(() => {
    const mc = window.mc!;
    mc.teleport(-2, -3, 0);
    mc.setInput({ forward: 1 });
    mc.wait(1.5);
    mc.setInput({ forward: 0 });
    mc.wait(0.2);
  });
  expect((await page.evaluate(() => window.mc!.snapshot().player)).z).toBeLessThan(-7);
  // A tree at (-3, -14): walking straight at it, you never get into its trunk (you slide round it).
  const closest = await page.evaluate(() => {
    const mc = window.mc!;
    mc.teleport(-3, -10, 0);
    mc.setInput({ forward: 1 });
    let min = Infinity;
    for (let i = 0; i < 150; i++) {
      mc.step(1);
      const p = mc.snapshot().player;
      min = Math.min(min, Math.hypot(p.x + 3, p.z + 14));
    }
    mc.setInput({ forward: 0 });
    return min;
  });
  expect(closest).toBeGreaterThan(0.4);
  expect(errors).toEqual([]);
});

test('town with a crowd: 4000 people on the sidewalks of the town with buildings', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await boot(page, 'scenario=town-crowd&paused=1&detail=low');
  const snap = await page.evaluate(() => window.mc!.snapshot());
  expect(snap.people).toHaveLength(4000);
  expect(snap.buildings.buildings).toBeGreaterThan(150);
  // Nobody stands inside a building.
  const inside = await page.evaluate(() => {
    const mc = window.mc!;
    const shapes = mc.buildings().map((b) => b.outline);
    const contains = (p: number[][], x: number, z: number) => {
      let c = false;
      for (let i = 0, j = p.length - 1; i < p.length; j = i++)
        if (p[i][1] > z !== p[j][1] > z && x < ((p[j][0] - p[i][0]) * (z - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
      return c;
    };
    return mc.targets().filter((id) => {
      const t = mc.target(id);
      return shapes.some((s) => contains(s, t.x, t.z));
    }).length;
  });
  expect(inside).toBe(0);
  expect(errors).toEqual([]);
});

test('new city form: opens a generated town from a seed and a number of lots', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/scenarios.html');
  await page.locator('#city-seed').fill('3');
  await page.locator('#city-lots').fill('60');
  await page.getByRole('button', { name: 'Walk around' }).click();
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 90_000 });
  const snap = await page.evaluate(() => window.mc!.snapshot());
  expect(snap).toMatchObject({
    scenario: 'sandbox', seed: 3, camera: { mode: 'fps' }, inventory: { active: null, owned: [] },
  });
  expect(snap.pickups).toHaveLength(3);
  expect(snap.roads!.lots).toBeGreaterThan(45);
  expect(snap.roads!.lots).toBeLessThan(75);
  expect(snap.buildings.buildings).toBeGreaterThan(30);
});
