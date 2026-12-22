import { expect, test, type Page } from '@playwright/test';
import type { WorldSnapshot } from '../../src/api/testApi';

async function boot(page: Page, query = 'scenario=rocket-range&paused=1&detail=low') {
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

const snap = (page: Page) => page.evaluate(() => window.mc!.snapshot() as WorldSnapshot);
const person = (page: Page, id: string) => page.evaluate((id) => window.mc!.target(id), id);
const wait = (page: Page, seconds: number) => page.evaluate((s) => window.mc!.wait(s), seconds);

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

/** The front wall of the middle building: its west end, its east end and how far south it is. */
const front = (page: Page) =>
  page.evaluate(() => {
    const b = window.mc!.buildings().find((x) => x.type === 'small-apartments')!;
    const xs = b.outline.map(([x]) => x);
    return { west: Math.min(...xs), east: Math.max(...xs), z: Math.max(...b.outline.map(([, z]) => z)) };
  });

test('what a blast does to people goes by the distance; children only run', async ({ page }) => {
  const errors = await boot(page);
  await page.evaluate(() => window.mc!.blast(24, 0, 20));
  await wait(page, 0.1);
  await page.screenshot({ path: 'test-results/rocket-fireball.png' });
  await wait(page, 0.9);

  expect(await person(page, 'at-0')).toMatchObject({ gone: true, condition: 'dead' });
  const two = await person(page, 'at-2');
  expect(two.condition).toBe('dead');
  expect(two.lost.length).toBeGreaterThanOrEqual(2);
  const four = await person(page, 'at-4');
  expect(four.condition).not.toBe('fine');
  expect(four.lost.length).toBeLessThanOrEqual(1);
  for (const id of ['at-7', 'at-9']) expect(await person(page, id), id).toMatchObject({ action: 'flee', condition: 'fine', lost: [] });
  expect(await person(page, 'at-13')).toMatchObject({ action: null });
  for (const id of ['child-2', 'child-7']) expect(await person(page, id), id).toMatchObject({ action: 'flee', condition: 'fine', gone: false, lost: [] });

  const s = await snap(page);
  expect(s.blast).toMatchObject({ explosions: 1, obliterated: 1, scorches: 1 });
  expect(s.blast.chunks).toBe(40);
  expect(s.blast.particles).toBeGreaterThan(0);
  await page.screenshot({ path: 'test-results/rocket-smoke.png' });

  // The unhurt stop running and stand; what was thrown about stays where it lies.
  await wait(page, 30);
  for (const id of ['at-7', 'at-9', 'child-2']) expect(await person(page, id), id).toMatchObject({ action: null, condition: 'fine' });
  const rest = await person(page, 'at-7');
  await wait(page, 2);
  expect(await person(page, 'at-7')).toMatchObject({ x: rest.x, z: rest.z });
  const later = await snap(page);
  expect(later.blast).toMatchObject({ chunks: 40, flying: 0, particles: 0, shaking: false, flash: 0 });
  await page.screenshot({ path: 'test-results/rocket-after.png' });
  expect(errors).toEqual([]);
});

test('a rocket leaves the tube, explodes where you aim, and the next is loaded in 2.2 s', async ({ page }) => {
  const errors = await boot(page);
  await page.keyboard.press('Digit3');
  expect((await snap(page)).weapon).toBe('launcher');
  await expect(page.locator('.hud-ammo')).toHaveText('RPG-7 · 1 / 1');
  await page.screenshot({ path: 'test-results/rocket-launcher.png' });
  await aimAt(page, 24, 0, 20);
  await page.evaluate(() => {
    window.mc!.fire();
    window.mc!.step(1);
  });
  const fired = await snap(page);
  expect(fired.launcher).toMatchObject({ shots: 1, loaded: false });
  expect(fired.launcher.rockets).toHaveLength(1);
  expect(fired.launcher.rockets[0].speed).toBe(115);
  await wait(page, 0.5);
  const hit = await snap(page);
  expect(hit.launcher.rockets).toHaveLength(0);
  expect(hit.blast.explosions).toBe(1);
  expect(await person(page, 'at-0')).toMatchObject({ gone: true });
  await expect(page.locator('.hud-ammo')).toHaveText('RPG-7 · Reloading…');
  await wait(page, 1.3);
  await page.screenshot({ path: 'test-results/rocket-loading.png' });
  // A pull while loading is lost.
  await page.evaluate(() => window.mc!.fire());
  await wait(page, 1.4);
  expect((await snap(page)).launcher).toMatchObject({ shots: 1, loaded: true });
  await page.keyboard.press('Digit1');
  await expect(page.locator('.hud-ammo')).toHaveText('Beretta 92F · 15 / 15');
  expect(errors).toEqual([]);
});

test('a rocket breaks a building up and blows parts out of its wall; the next goes in through the hole', async ({ page }) => {
  const errors = await boot(page);
  const wall = await front(page);
  await page.evaluate(() => window.mc!.weapon('launcher'));
  await page.evaluate(([x, z]) => window.mc!.teleport(x, z), [(wall.west + wall.east) / 2, wall.z + 14]);
  await wait(page, 0.1);
  await aimAt(page, (wall.west + wall.east) / 2, 4, wall.z);
  await page.screenshot({ path: 'test-results/rocket-wall-before.png' });
  await page.evaluate(() => window.mc!.fire());
  await wait(page, 0.6);
  const first = await snap(page);
  expect(first.blast.explosions).toBe(1);
  const d = first.buildings.damage;
  expect(d).toMatchObject({ hits: 1, wrecks: 1, down: 0 });
  // Some parts gone, most still there.
  expect(d.parts - d.standing).toBeGreaterThan(2);
  expect(d.standing).toBeGreaterThan(d.parts * 0.9);
  expect(first.blast.rubble).toBeGreaterThanOrEqual(30);
  // Its windows still shatter, those in the hole with the wall, the others by the shockwave.
  expect(first.buildings.broken).toBeGreaterThan(1);
  await wait(page, 8);
  expect((await snap(page)).buildings.damage.flying).toBe(0);
  await page.screenshot({ path: 'test-results/rocket-wall.png' });
  await page.evaluate(() => window.mc!.fire());
  await wait(page, 8);
  const second = (await snap(page)).buildings.damage;
  expect(second.hits).toBe(2);
  expect(second.standing).toBeLessThan(d.standing);
  await page.screenshot({ path: 'test-results/rocket-wall-twice.png' });
  expect(errors).toEqual([]);
});

test('a building gives way: first the side that lost its ground floor, then all of it', async ({ page }) => {
  const errors = await boot(page);
  const b = await page.evaluate(() => {
    const b = window.mc!.buildings().find((x) => x.type === 'small-apartments')!;
    const xs = b.outline.map(([x]) => x);
    const zs = b.outline.map(([, z]) => z);
    return { id: b.id, west: Math.min(...xs), east: Math.max(...xs), south: Math.max(...zs), middle: (Math.min(...zs) + Math.max(...zs)) / 2 };
  });
  const wreck = () => page.evaluate((id) => window.mc!.wreck(id)!, b.id);
  await page.evaluate(([x, z]) => window.mc!.teleport(x, z, 0), [b.east + 10, b.south + 18]);
  // One rocket at the ground floor: a hole, nothing comes down.
  await page.evaluate(([x, z]) => window.mc!.blast(x, 1.5, z, [0, 0, 1]), [(b.west + b.east) / 2, b.south]);
  await wait(page, 3);
  const one = await wreck();
  expect(one.standing).toBeGreaterThan(one.parts * 0.9);
  // More along the same front: that side of the ground floor gives way, and what it held up falls.
  let rockets = 1;
  for (const share of [0.2, 0.8, 0.35, 0.65]) {
    await page.evaluate(([x, z]) => window.mc!.blast(x, 1.5, z, [0, 0, 1]), [b.west + (b.east - b.west) * share, b.south]);
    rockets++;
    await wait(page, 6);
    if ((await wreck()).standing < one.standing * 0.85) break;
  }
  expect(rockets).toBeGreaterThanOrEqual(2);
  const front = await wreck();
  expect(front.down).toBe(false);
  expect(front.standing).toBeLessThan(one.standing * 0.85);
  expect(front.standing).toBeGreaterThan(front.parts * 0.4);
  await page.screenshot({ path: 'test-results/collapse-front.png' });
  // Then along a side: once that side's ground floor goes too, the building comes down, leaving a stump.
  for (const dz of [0, -3, 3]) {
    await page.evaluate(([x, z]) => window.mc!.blast(x, 1.5, z, [1, 0, 0]), [b.east, b.middle + dz]);
    await wait(page, 10);
    if ((await wreck()).down) break;
  }
  const down = await wreck();
  expect(down.down).toBe(true);
  expect(down.standing).toBeLessThan(down.parts * 0.1);
  const s = (await snap(page)).buildings.damage;
  expect(s).toMatchObject({ down: 1, flying: 0 });
  // It lies in chunks of a few parts each: fewer pieces than parts, but plenty.
  expect(s.lying).toBeGreaterThan(down.parts / 5);
  expect(s.lying).toBeLessThan(down.parts);
  await page.screenshot({ path: 'test-results/collapse-down.png' });
  expect(errors).toEqual([]);
});

test('a blast fells the tree next to it and sets crowns further out on fire; they burn down to their wood', async ({ page }) => {
  const errors = await boot(page);
  const tree = await page.evaluate(() => window.mc!.trees().sort((a, b) => Math.hypot(a.x - 24, a.z - 20) - Math.hypot(b.x - 24, b.z - 20))[0]);
  await page.evaluate(([x, z]) => window.mc!.teleport(x + 14, z + 10, 300), [tree.x, tree.z]);
  await page.evaluate(([x, z]) => window.mc!.blast(x + 0.8, 1, z, [0, 1, 0]), [tree.x, tree.z]);
  await wait(page, 0.2);
  let trees = await page.evaluate(() => window.mc!.trees());
  expect(trees.find((t) => t.x === tree.x && t.z === tree.z)).toMatchObject({ felled: true, trunk: false });
  const s = await snap(page);
  expect(s.foliage.felled).toBeGreaterThanOrEqual(1);
  // Its pieces fly and its leaves come down.
  expect(s.buildings.damage.flying).toBeGreaterThan(5);
  expect(s.blast.particles).toBeGreaterThan(200);
  await page.screenshot({ path: 'test-results/tree-felled.png' });
  const burning = trees.filter((t) => t.burning);
  expect(burning.length).toBe(s.foliage.burning);
  await wait(page, 11);
  trees = await page.evaluate(() => window.mc!.trees());
  const after = await snap(page);
  expect(after.foliage).toMatchObject({ burning: 0 });
  expect(after.foliage.burnt).toBeGreaterThanOrEqual(burning.length);
  // Burnt out, a tree keeps its trunk; the felled one's pieces lie still.
  for (const t of trees.filter((t) => t.burnt)) expect(t).toMatchObject({ felled: false, trunk: true });
  expect(after.buildings.damage.flying).toBe(0);
  await page.screenshot({ path: 'test-results/tree-burnt.png' });
  expect(errors).toEqual([]);
});

test('a wall shields from the blast, but not from the fright', async ({ page }) => {
  const errors = await boot(page);
  const wall = await front(page);
  // Far enough from the wall not to break it (that would open the way), close enough to hurt.
  await page.evaluate(([x, z]) => window.mc!.blast(x, 0, z), [wall.west - 2.2, wall.z - 1.5]);
  await wait(page, 1);
  expect(await person(page, 'behind-corner')).toMatchObject({ action: 'flee', condition: 'fine', lost: [] });
  expect(errors).toEqual([]);
});

test('hundreds blown apart do not cost more draw calls', async ({ page }) => {
  const errors = await boot(page, 'scenario=crowd-300&paused=1&detail=medium');
  const blasts = (spots: [number, number][]) =>
    page.evaluate((spots) => {
      // All at once, before anyone has run.
      for (const [x, z] of spots) window.mc!.blast(x, 0, z);
      window.mc!.wait(10);
      window.mc!.render();
      return { calls: window.mc!.drawing().drawCalls, blast: (window.mc!.snapshot() as WorldSnapshot).blast, gore: (window.mc!.snapshot() as WorldSnapshot).gore };
    }, spots);
  const people = await page.evaluate(() => window.mc!.targets().map((id) => window.mc!.target(id)));
  const spots = people.filter((p) => !["boy", "girl", "child"].includes(p.kind)).filter((_, i) => i % 5 === 0).map((p): [number, number] => [p.x, p.z]);
  // The far end of the crowd first, then most of the rest.
  const few = await blasts(spots.slice(0, 4));
  const many = await blasts(spots.slice(12));
  expect(many.blast.obliterated).toBeGreaterThan(few.blast.obliterated + 10);
  expect(many.gore.pieces).toBeGreaterThan(few.gore.pieces);
  expect(many.calls).toBeLessThanOrEqual(few.calls + 15);
  await page.screenshot({ path: 'test-results/rocket-crowd.png' });
  expect(errors).toEqual([]);
});

test('the parts of a wreck get their colliders over steps: the roof holds, and one step at a time gives the same', async ({ page }) => {
  const errors = await boot(page);
  const run = (single: boolean) =>
    page.evaluate((single) => {
      const mc = window.mc!;
      const b = mc.buildings().find((x) => x.type === 'small-apartments')!;
      const xs = b.outline.map(([x]) => x);
      const zs = b.outline.map(([, z]) => z);
      const [west, east, south, north] = [Math.min(...xs), Math.max(...xs), Math.max(...zs), Math.min(...zs)];
      const on = (n: number) => { if (single) for (let i = 0; i < n; i++) mc.step(1); else mc.step(n); };
      // You stand on the roof, at the back.
      const { player } = mc.game;
      const roof = { x: (west + east) / 2, y: b.height + 1.2, z: north + 1.5 };
      player.rigidBody.setTranslation(roof, true);
      player.rigidBody.setNextKinematicTranslation(roof);
      on(60);
      const before = player.rigidBody.translation().y;
      const colliders = () => mc.snapshot().physics.colliders;
      const whole = colliders();
      mc.blast((west + east) / 2, 1.5, south + 0.05, [0, 0, 1]);
      on(2);
      const early = colliders();
      // A second one, while the colliders of the first are still being made.
      mc.blast(west + 1, 1.5, south + 0.05, [0, 0, 1]);
      on(3);
      const during = colliders();
      const heights: number[] = [];
      for (let i = 0; i < 6; i++) { on(5); heights.push(player.rigidBody.translation().y); }
      on(300);
      const w = mc.wreck(b.id)!;
      return { before, heights, grew: [early - whole, during - early], late: colliders() - whole, wreck: w, snapshot: JSON.stringify(mc.snapshot()) };
    }, single);
  const once = await run(false);
  await boot(page);
  const oneByOne = await run(true);
  expect(oneByOne).toEqual(once);
  // 100 a step, and no more.
  // (The second hit takes a few that had theirs already.)
  expect(once.grew[0]).toBe(200);
  expect(once.grew[1]).toBeLessThanOrEqual(300);
  expect(once.grew[1]).toBeGreaterThan(200);
  expect(once.wreck.parts).toBeGreaterThan(once.wreck.standing);
  expect(Math.min(...once.heights)).toBeGreaterThan(once.before - 1.5);
  expect(errors).toEqual([]);
});

test('shots while a wreck gets its colliders hit its real parts and go in through the hole', async ({ page }) => {
  const errors = await boot(page);
  const wall = await front(page);
  const x = (wall.west + wall.east) / 2;
  await page.evaluate(([x, z]) => {
    window.mc!.weapon('pistol');
    window.mc!.teleport(x, z + 14, 0);
    // Slowly, so all of this happens before it is done.
    window.mc!.game.buildings.settings.damage.collidersPerStep = 2;
    window.mc!.step(1);
    window.mc!.blast(x, 1.5, z + 0.05, [0, 0, 1]);
    window.mc!.step(5);
  }, [x, wall.z]);
  const shoot = async (tx: number, ty: number) => {
    await aimAt(page, tx, ty, wall.z);
    return page.evaluate(() => {
      window.mc!.fire();
      window.mc!.step(30);
      return (window.mc!.snapshot() as WorldSnapshot).pistol.hits.at(-1)!;
    });
  };
  // Beside the hole: a part of the wall, where the wall is.
  const beside = await shoot(wall.west + 0.4, 1.2);
  expect(beside.part).toBe('part');
  expect(Math.abs(beside.z - wall.z)).toBeLessThan(0.4);
  // In the hole: whatever is behind it, never the old wall.
  const inside = await shoot(x, 1.5);
  expect(inside.z).toBeLessThan(wall.z - 0.5);
  expect(errors).toEqual([]);
});
