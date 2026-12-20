import { expect, test } from '@playwright/test';

test('snacks stay at full health, heal once, and the death camera runs on simulation time', async ({ page }) => {
  await page.goto('/?scenario=health-food&paused=1&detail=low&sound=0');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  const snapshots = await page.evaluate(() => {
    const mc = window.mc!;
    mc.teleport(0, -3);
    mc.step(2);
    const full = mc.snapshot();
    // An unshielded blast at the edge of its reach leaves room for a snack.
    mc.blast(0, 0.9, 7.5);
    mc.step();
    const fed = mc.snapshot();
    mc.blast(0, 0.9, -3);
    mc.step();
    const start = mc.snapshot();
    mc.wait(0.4);
    return { full, fed, start, midway: mc.snapshot() };
  });
  expect(snapshots.full.food.map(item => item.kind)).toEqual(['burger', 'sausage', 'pie']);
  expect(snapshots.full.food.every(item => item.available)).toBe(true);
  expect(snapshots.fed.player).toMatchObject({ health: 100, cause: 'blast' });
  expect(snapshots.fed.food.map(item => item.available)).toEqual([false, true, true]);
  expect(snapshots.start.player).toMatchObject({ health: 0, phase: 'dying', cause: 'blast' });
  expect(snapshots.midway.camera.mode).toBe('fps');
  expect(snapshots.midway.camera.y).toBeLessThan(snapshots.start.camera.y);
  expect(snapshots.midway.camera.roll).toBeGreaterThan(0);
  await expect(page.locator('.hud-damage')).toHaveCSS('opacity', /0\.[1-9]/);
  await page.keyboard.press('v');
  expect(await page.evaluate(() => window.mc!.snapshot().camera)).toEqual(snapshots.midway.camera);
  await page.evaluate(() => {
    const mc = window.mc!;
    mc.teleport(-3, -3);
    mc.wait(0.7);
  });
  await expect(page.getByText('You died', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.mc!.snapshot().player)).toMatchObject({ health: 0, phase: 'dead', x: 0, z: -3 });
  await page.getByRole('button', { name: 'Restart city' }).click();
  await page.waitForFunction(() => window.mc?.ready);
  expect(await page.evaluate(() => window.mc!.snapshot().player)).toMatchObject({ health: 100, phase: 'alive' });
  expect(await page.evaluate(() => window.mc!.snapshot().food.every(item => item.available))).toBe(true);
});

test('building cover blocks a real police shot and a nearby explosion', async ({ page }) => {
  await page.goto('/?scenario=health-sources&paused=1&detail=low&sound=0');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    const house = mc.buildings().find(building => building.style === 'house-bungalow')!;
    const south = Math.max(...house.outline.map(([, z]) => z));
    const x = house.outline.reduce((sum, point) => sum + point[0], 0) / house.outline.length;
    mc.step();
    const officer = mc.game.people.byId('range-officer');
    const sight = officer.mesh.position.clone();
    sight.y += officer.look.height * 0.72;
    const target = sight.clone();
    const shield = [0, -1, 1, -2, 2, -3, 3].map(offset => target.clone().set(x + offset, 0.9, south - 2))
      .find(at => mc.game.buildings.blocks(mc.game.world, sight, at));
    if (!shield) throw new Error('No masonry found along the test sightline');
    mc.teleport(x + 4, south + 5);
    mc.wait(0.7);
    const exposed = mc.snapshot().player;
    mc.teleport(shield.x, shield.z);
    mc.wait(1);
    const covered = mc.snapshot().player;
    const chest = mc.game.player.rigidBody.translation();
    const blast = sight.clone().set(shield.x, chest.y, south + 3);
    const origin = blast.clone();
    origin.z += mc.game.blast.settings.sight;
    if (!mc.game.buildings.blocks(mc.game.world, origin, sight.clone().set(chest.x, chest.y, chest.z))) {
      throw new Error('No masonry found along the blast sightline');
    }
    mc.blast(blast.x, blast.y, blast.z, [0, 0, 1]);
    mc.step();
    return { covered, shielded: mc.snapshot().player, exposed };
  });
  expect(result.exposed).toMatchObject({ health: 82, phase: 'alive', cause: 'police' });
  expect(result.covered.health).toBe(result.exposed.health);
  expect(result.shielded.health).toBe(result.exposed.health);
});

test('two different vehicles strike once each, with no damage from slow or distant traffic', async ({ page }) => {
  await page.goto('/?scenario=health-sources&paused=1&detail=low&sound=0');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    const lead = mc.cars().find(({ id }) => id === 'lead-car')!;
    mc.teleport(lead.x + 3, lead.z);
    mc.wait(0.45);
    const slow = mc.snapshot().player;
    mc.teleport(-15, lead.z + 20);
    const cars = mc.cars().filter(({ id }) => id === 'lead-car' || id === 'second-car');
    for (const car of cars) mc.blast(car.x, 0.5, car.z + 6);
    mc.teleport(-15, lead.z);
    const health = [mc.snapshot().player.health];
    for (let i = 0; i < 24; i++) {
      mc.wait(0.5);
      const next = mc.snapshot().player.health;
      if (next !== health.at(-1)) health.push(next);
    }
    const contact = mc.snapshot().player;
    mc.teleport(-15, lead.z + 20);
    mc.wait(1);
    return { slow, health, contact, distant: mc.snapshot().player };
  });
  expect(result.slow.health).toBe(100);
  expect(result.health).toHaveLength(3);
  expect(result.health[1]).toBeLessThan(100);
  expect(result.health[2]).toBeLessThan(result.health[1]);
  expect(result.contact).toMatchObject({ cause: 'traffic', phase: 'alive' });
  expect(result.distant.health).toBe(result.contact.health);
});

for (const detail of ['low', 'high']) {
  test('a structural collapse damages the player on ' + detail, async ({ page }) => {
    await page.goto('/?scenario=health-sources&paused=1&sound=0&detail=' + detail);
    await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
    expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
    const result = await page.evaluate(() => {
      const mc = window.mc!;
      const building = mc.buildings().find(b => b.type === 'small-apartments')!;
      const west = Math.min(...building.outline.map(([x]) => x));
      const east = Math.max(...building.outline.map(([x]) => x));
      const south = Math.max(...building.outline.map(([, z]) => z));
      const middle = (Math.min(...building.outline.map(([, z]) => z)) + south) / 2;
      mc.teleport(east + 8, south + 16);
      mc.step();
      for (const share of [0.2, 0.35, 0.5, 0.65, 0.8]) {
        mc.blast(west + (east - west) * share, 1.5, south, [0, 0, 1]);
      }
      for (const offset of [-3, 0, 3]) mc.blast(east, 1.5, middle + offset, [1, 0, 0]);
      const away = mc.snapshot().player.health;
      let block = mc.game.world.scene.getObjectByName('wreck-falling');
      for (let step = 0; !block && step < 30; step++) {
        mc.wait(0.1);
        block = mc.game.world.scene.getObjectByName('wreck-falling');
      }
      if (!block) throw new Error('The prepared structure did not fall');
      const p = block.position;
      mc.teleport(p.x, p.z);
      mc.wait(1.5);
      return { away, player: mc.snapshot().player };
    });
    expect(result.away).toBe(100);
    expect(result.player.cause).toBe('collapse');
    expect(result.player.health).toBeLessThan(100);
  });
}

test('mission death plays the fall before offering a complete restart', async ({ page }) => {
  await page.goto('/?scenario=health-mission&paused=1&detail=low&sound=0&seed=11');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    const start = mc.snapshot();
    mc.aim(90);
    mc.fire();
    for (let i = 0; i < 45 && mc.snapshot().player.phase === 'alive'; i++) mc.wait(0.1);
    return { start, dying: mc.snapshot() };
  });
  expect(result.dying.player).toMatchObject({ health: 0, phase: 'dying', cause: 'police' });
  expect(result.dying.pistol.rounds).toBe(14);
  await expect(page.getByRole('button', { name: 'Restart mission' })).toBeHidden();
  await page.evaluate(() => window.mc!.wait(1));
  await expect(page.getByText('You died', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.mc!.snapshot().mission)).toMatchObject({ status: 'failed', reason: 'player-died' });
  await page.getByRole('button', { name: 'Restart mission' }).click();
  await page.waitForFunction(() => window.mc?.ready);
  const restarted = await page.evaluate(() => window.mc!.snapshot());
  expect(restarted).toMatchObject({
    seed: result.start.seed, time: result.start.time, player: result.start.player,
    mission: result.start.mission!, inventory: result.start.inventory, food: result.start.food,
    pistol: { rounds: 15 },
  });
});
