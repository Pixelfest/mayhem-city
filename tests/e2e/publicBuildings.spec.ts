import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, scenario: string, detail = 'low', seed = 7) {
  await page.goto(`/?scenario=${scenario}&paused=1&detail=${detail}&seed=${seed}`);
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  return page.evaluate(() => window.mc!.snapshot().publicSites);
}

const sites = (page: Page) => page.evaluate(() => window.mc!.snapshot().publicSites.sites);

async function obstaclesAt(page: Page, points: number[][]) {
  return page.evaluate((points) => {
    const physics = window.mc!.game.world.physics;
    return points.map(([x, y, z]) => {
      let found = false;
      physics.intersectionsWithPoint({ x, y, z }, () => { found = true; return false; });
      return found;
    });
  }, points);
}

test('civic landmarks reserve separate lots and lose their own pieces to bullets, blasts and the nuke', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const initial = await open(page, 'public-buildings');
  const hall = initial.sites.find((site) => site.kind === 'town-hall')!;
  const obelisk = initial.sites.find((site) => site.kind === 'obelisk')!;
  const arch = initial.sites.find((site) => site.kind === 'arch')!;
  expect(initial.skipped).toEqual([]);
  expect(initial.sites.map((site) => site.kind).sort()).toEqual(['arch', 'church', 'fast-food', 'fuel-station', 'furniture-store', 'library', 'mosque', 'obelisk', 'terrace', 'town-hall', 'windmill']);
  expect(new Set(initial.sites.flatMap((site) => site.lots)).size).toBe(11);
  const manual = await page.evaluate(() => window.mc!.buildings().find((b) => b.style === 'house-cottage'));
  expect(manual?.storeys).toBe(1);
  expect(initial.sites.flatMap((site) => site.lots)).not.toContain(manual?.lot);
  expect(await open(page, 'public-buildings', 'high')).toEqual(initial);

  await page.keyboard.press('Digit1');
  await page.evaluate((plinth) => {
    const mc = window.mc!;
    const [x, y, z] = plinth.at;
    const [a, b] = plinth.footprint;
    const dx = (a[0] + b[0]) / 2 - x;
    const dz = (a[1] + b[1]) / 2 - z;
    const range = Math.hypot(dx, dz);
    mc.teleport(x + 5 * dx / range, z + 5 * dz / range);
    mc.step(2);
    const camera = mc.snapshot().camera;
    mc.aim(Math.atan2(x - camera.x, camera.z - z) * 180 / Math.PI,
      Math.atan2(y - camera.y, Math.hypot(x - camera.x, z - camera.z)) * 180 / Math.PI);
  }, obelisk.parts.find((part) => part.id === 'plinth')!);
  await page.mouse.click(640, 360);
  await page.evaluate(() => window.mc!.wait(0.5));
  expect(await sites(page)).toEqual(initial.sites);
  for (let shot = 0; shot < 3; shot++) {
    await page.mouse.click(640, 360);
    await page.evaluate(() => window.mc!.wait(0.5));
  }
  const afterShots = await sites(page);
  expect(afterShots.find((site) => site.id === obelisk.id)?.parts).toEqual([
    expect.objectContaining({ id: 'plinth', standing: false, shots: 3 }),
    expect.objectContaining({ id: 'spire', standing: false, shots: 0 }),
  ]);
  expect(afterShots.find((site) => site.id === arch.id)).toEqual(arch);

  await page.evaluate(({ door }) => {
    const mc = window.mc!;
    const angle = door!.facing * Math.PI / 180;
    for (let repeat = 0; repeat < 3; repeat++) {
      for (const offset of [-4, -2, 0, 2, 4]) {
        mc.blast(door!.x + offset * Math.cos(angle), 0.6, door!.z + offset * Math.sin(angle));
        mc.wait(0.35);
      }
    }
    mc.wait(2);
  }, hall);
  const damaged = (await sites(page)).find((site) => site.id === hall.id)!;
  expect(damaged.shell).not.toBe('whole');
  expect(damaged.parts.find((part) => part.id === 'lintel')?.standing).toBe(false);
  expect(damaged.parts.find((part) => part.id === 'clock')?.standing).toBe(false);
  const wreck = await page.evaluate((id) => {
    const mc = window.mc!;
    const outline = mc.buildings().find((building) => building.id === id)!.outline;
    for (const [i, [x, z]] of outline.entries()) {
      if (mc.wreck(id)?.down) break;
      const [nextX, nextZ] = outline[(i + 1) % outline.length];
      const count = Math.ceil(Math.hypot(nextX - x, nextZ - z) / 1.5);
      for (let hit = 0; hit < count; hit++) {
        const t = (hit + 0.5) / count;
        mc.blast(x + (nextX - x) * t, 0.8, z + (nextZ - z) * t);
      }
      mc.wait(2);
    }
    return mc.wreck(id);
  }, hall.building!);
  expect(wreck?.down).toBe(true);

  expect(await obstaclesAt(page, obelisk.parts.map((part) => part.at))).toEqual([false, false]);
  await page.evaluate(([x, z]) => {
    const mc = window.mc!;
    mc.nuke(x, z, 1, 0);
    mc.wait(6);
  }, arch.at);
  const nuked = await sites(page);
  expect(nuked.find((site) => site.id === arch.id)?.parts.every((part) => !part.standing)).toBe(true);
  expect(await obstaclesAt(page, arch.parts.map((part) => part.at))).toEqual(arch.parts.map(() => false));
  expect(nuked.find((site) => site.id === hall.id)?.entranceOpen).toBe(false);
  await page.getByRole('combobox', { name: 'Detail' }).selectOption('low');
  await page.evaluate(() => window.mc!.view('top'));
  expect(await sites(page)).toEqual(nuked);
  expect(await open(page, 'public-buildings')).toEqual(initial);
  expect(errors).toEqual([]);
});

test('the library canopy loses its book sign after pistol hits and its roof lights go with the shell', async ({ page }) => {
  const initial = await open(page, 'public-library');
  const library = initial.sites.find((site) => site.kind === 'library')!;
  const canopy = library.parts.find((part) => part.id === 'canopy')!;
  expect(library).toMatchObject({ shell: 'whole', entranceOpen: true });
  await page.keyboard.press('Digit1');
  await page.evaluate(([x, y, z]) => {
    const mc = window.mc!;
    mc.step(2);
    const camera = mc.snapshot().camera;
    mc.aim(Math.atan2(x - camera.x, camera.z - z) * 180 / Math.PI,
      Math.atan2(y - camera.y, Math.hypot(x - camera.x, z - camera.z)) * 180 / Math.PI);
  }, canopy.at);
  for (let shot = 0; shot < 6; shot++) {
    await page.mouse.click(640, 360);
    await page.evaluate(() => window.mc!.wait(0.5));
  }
  const damaged = (await sites(page)).find((site) => site.id === library.id)!;
  expect(damaged).toMatchObject({ shell: 'whole', entranceOpen: true });
  expect(damaged.parts.filter(({ standing }) => !standing).map(({ id }) => id).sort())
    .toEqual(['book-left', 'book-right', 'canopy']);
  expect(await obstaclesAt(page, [canopy.at])).toEqual([false]);

  await page.evaluate(([x, z]) => {
    const mc = window.mc!;
    mc.nuke(x, z, 1, 0);
    mc.wait(6);
  }, library.at);
  const nuked = (await sites(page)).find((site) => site.id === library.id)!;
  expect(nuked).toMatchObject({ shell: 'gone', entranceOpen: false });
  expect(nuked.parts.every(({ standing }) => !standing)).toBe(true);
  expect(await obstaclesAt(page, library.parts.map(({ at }) => at))).toEqual(library.parts.map(() => false));
});

test('a church tower hit brings down its spire while the nave and the buttresses stand', async ({ page }) => {
  const initial = await open(page, 'public-church');
  const church = initial.sites.find((site) => site.kind === 'church')!;
  const tower = church.parts.find((part) => part.id === 'tower')!;
  expect(church).toMatchObject({ shell: 'whole', entranceOpen: true });
  await page.keyboard.press('Digit1');
  await page.evaluate(([x, y, z]) => {
    const mc = window.mc!;
    mc.step(2);
    const camera = mc.snapshot().camera;
    mc.aim(Math.atan2(x - camera.x, camera.z - z) * 180 / Math.PI,
      Math.atan2(y - camera.y, Math.hypot(x - camera.x, z - camera.z)) * 180 / Math.PI);
  }, tower.at);
  for (let shot = 0; shot < 6; shot++) {
    await page.mouse.click(640, 360);
    await page.evaluate(() => window.mc!.wait(0.5));
  }
  const damaged = (await sites(page)).find((site) => site.id === church.id)!;
  expect(damaged).toMatchObject({ shell: 'whole', entranceOpen: true });
  expect(damaged.parts.filter(({ standing }) => !standing).map(({ id }) => id)).toEqual(['tower', 'spire']);
  expect(await obstaclesAt(page, [tower.at])).toEqual([false]);
  expect(await open(page, 'public-church', 'high')).toEqual(initial);
});

test('a mosque keeps its arch crown on one pier and loses it after both piers break', async ({ page }) => {
  const initial = await open(page, 'public-mosque');
  const mosque = initial.sites.find((site) => site.kind === 'mosque')!;
  expect(mosque).toMatchObject({ shell: 'whole', entranceOpen: true });
  await page.keyboard.press('Digit1');
  for (const [index, id] of ['porch-left-pier', 'porch-right-pier'].entries()) {
    await page.evaluate(([x, y, z]) => {
      const mc = window.mc!;
      mc.step(2);
      const camera = mc.snapshot().camera;
      mc.aim(Math.atan2(x - camera.x, camera.z - z) * 180 / Math.PI,
        Math.atan2(y - camera.y, Math.hypot(x - camera.x, z - camera.z)) * 180 / Math.PI);
    }, mosque.parts.find((part) => part.id === id)!.at);
    for (let shot = 0; shot < 6; shot++) {
      await page.mouse.click(640, 360);
      await page.evaluate(() => window.mc!.wait(0.5));
    }
    const current = (await sites(page)).find((site) => site.id === mosque.id)!;
    expect(current).toMatchObject({ shell: 'whole', entranceOpen: true });
    expect(current.parts.find((part) => part.id === id)?.standing).toBe(false);
    expect(current.parts.find((part) => part.id === 'porch-crown')?.standing).toBe(index === 0);
    expect(current.parts.find((part) => part.id === 'dome')?.standing).toBe(true);
  }
});

test('a fuel pump breaks without removing its neighbour or the shop', async ({ page }) => {
  const initial = await open(page, 'public-fuel-station');
  const station = initial.sites.find((site) => site.kind === 'fuel-station')!;
  const pump = station.parts.find((part) => part.id === 'pump-left')!;
  await page.keyboard.press('Digit1');
  await page.evaluate(([x, y, z]) => {
    const mc = window.mc!;
    mc.step(2);
    const camera = mc.snapshot().camera;
    mc.aim(Math.atan2(x - camera.x, camera.z - z) * 180 / Math.PI,
      Math.atan2(y - camera.y, Math.hypot(x - camera.x, z - camera.z)) * 180 / Math.PI);
  }, pump.at);
  for (let shot = 0; shot < 6; shot++) {
    await page.mouse.click(640, 360);
    await page.evaluate(() => window.mc!.wait(0.5));
  }
  const current = (await sites(page)).find((site) => site.id === station.id)!;
  expect(current).toMatchObject({ shell: 'whole', entranceOpen: true });
  expect(current.parts.filter(({ standing }) => !standing).map(({ id }) => id)).toEqual(['pump-left']);
  expect(await obstaclesAt(page, [pump.at])).toEqual([false]);
});

test('windmill sails only turn on simulation steps and fall when the axle breaks', async ({ page }) => {
  const initial = await open(page, 'public-windmill');
  const mill = initial.sites.find((site) => site.kind === 'windmill')!;
  const axle = mill.parts.find((part) => part.id === 'axle')!;
  expect(mill).toMatchObject({ shell: 'whole', entranceOpen: true, rotor: { spinning: true } });
  expect((await sites(page)).find(({ id }) => id === mill.id)).toEqual(mill);
  await page.evaluate(() => window.mc!.step(30));
  expect((await sites(page)).find(({ id }) => id === mill.id)?.rotor?.angle).not.toBe(mill.rotor?.angle);

  await page.keyboard.press('Digit1');
  await page.evaluate(([x, y, z]) => {
    const mc = window.mc!;
    const camera = mc.snapshot().camera;
    mc.aim(Math.atan2(x - camera.x, camera.z - z) * 180 / Math.PI,
      Math.atan2(y - camera.y, Math.hypot(x - camera.x, z - camera.z)) * 180 / Math.PI);
  }, axle.at);
  for (let shot = 0; shot < 6; shot++) {
    await page.mouse.click(640, 360);
    await page.evaluate(() => window.mc!.wait(0.5));
  }
  const damaged = (await sites(page)).find(({ id }) => id === mill.id)!;
  expect(damaged).toMatchObject({ shell: 'whole', entranceOpen: true, rotor: { spinning: false } });
  expect(damaged.parts.every(({ standing }) => !standing)).toBe(true);
  await page.evaluate(() => window.mc!.step(30));
  expect((await sites(page)).find(({ id }) => id === mill.id)?.rotor).toEqual(damaged.rotor);
  expect(await open(page, 'public-windmill', 'high')).toEqual(initial);
});

test('the furniture store sign panel falls with its post while the shop stays open', async ({ page }) => {
  const initial = await open(page, 'public-furniture-store');
  const store = initial.sites.find(({ kind }) => kind === 'furniture-store')!;
  const post = store.parts.find(({ id }) => id === 'sign-post')!;
  await page.keyboard.press('Digit1');
  await page.evaluate(([x, y, z]) => {
    const mc = window.mc!;
    mc.step(2);
    const camera = mc.snapshot().camera;
    mc.aim(Math.atan2(x - camera.x, camera.z - z) * 180 / Math.PI,
      Math.atan2(y - camera.y, Math.hypot(x - camera.x, z - camera.z)) * 180 / Math.PI);
  }, post.at);
  for (let shot = 0; shot < 6; shot++) {
    await page.mouse.click(640, 360);
    await page.evaluate(() => window.mc!.wait(0.5));
  }
  const damaged = (await sites(page)).find(({ id }) => id === store.id)!;
  expect(damaged).toMatchObject({ shell: 'whole', entranceOpen: true });
  expect(damaged.parts.filter(({ standing }) => !standing).map(({ id }) => id)).toEqual(['sign-post', 'sign-panel']);
  expect(await obstaclesAt(page, [post.at])).toEqual([false]);
});

test('the grill awning breaks without closing the entrance or order counter', async ({ page }) => {
  const initial = await open(page, 'public-fast-food');
  const grill = initial.sites.find(({ kind }) => kind === 'fast-food')!;
  const awning = grill.parts.find(({ id }) => id === 'awning')!;
  await page.keyboard.press('Digit1');
  await page.evaluate(([x, y, z]) => {
    const mc = window.mc!;
    mc.step(2);
    const camera = mc.snapshot().camera;
    mc.aim(Math.atan2(x - camera.x, camera.z - z) * 180 / Math.PI,
      Math.atan2(y - camera.y, Math.hypot(x - camera.x, z - camera.z)) * 180 / Math.PI);
  }, awning.at);
  for (let shot = 0; shot < 6; shot++) {
    await page.mouse.click(640, 360);
    await page.evaluate(() => window.mc!.wait(0.5));
  }
  const damaged = (await sites(page)).find(({ id }) => id === grill.id)!;
  expect(damaged).toMatchObject({ shell: 'whole', entranceOpen: true });
  expect(damaged.parts.filter(({ standing }) => !standing).map(({ id }) => id)).toEqual(['awning']);
  expect(await obstaclesAt(page, [awning.at])).toEqual([false]);
});

test('a terrace parasol breaks independently and the walking strip stays clear', async ({ page }) => {
  const initial = await open(page, 'public-terrace');
  const terrace = initial.sites.find(({ kind }) => kind === 'terrace')!;
  const parasol = terrace.parts.find(({ id }) => id === 'parasol-left')!;
  expect(terrace.parts).toHaveLength(10);
  expect(await obstaclesAt(page, [parasol.at])).toEqual([true]);
  const [x, z] = terrace.at;
  expect(await obstaclesAt(page, [[x, 0.7, z], [x, 1.65, z]])).toEqual([false, false]);
  await page.keyboard.press('Digit1');
  await page.evaluate(([x, y, z]) => {
    const mc = window.mc!;
    mc.step(2);
    const camera = mc.snapshot().camera;
    mc.aim(Math.atan2(x - camera.x, camera.z - z) * 180 / Math.PI,
      Math.atan2(y - camera.y, Math.hypot(x - camera.x, z - camera.z)) * 180 / Math.PI);
  }, parasol.at);
  for (let shot = 0; shot < 3; shot++) {
    await page.mouse.click(640, 360);
    await page.evaluate(() => window.mc!.wait(0.5));
  }
  const damaged = (await sites(page)).find(({ id }) => id === terrace.id)!;
  expect(damaged.parts.filter(({ standing }) => !standing).map(({ id }) => id)).toEqual(['parasol-left']);
  expect(await obstaclesAt(page, [parasol.at, [x, 1.65, z]])).toEqual([false, false]);
  expect(await open(page, 'public-terrace', 'high')).toEqual(initial);
});

test('generated civic lots are deterministic, with other placements on another seed', async ({ page }) => {
  const initial = await open(page, 'public-town');
  expect(initial.skipped).toEqual([]);
  expect(initial.sites).toHaveLength(11);
  expect(await open(page, 'public-town')).toEqual(initial);
  const other = await open(page, 'public-town', 'low', 19);
  expect(other.sites).toHaveLength(11);
  expect(other.sites.map((site) => site.at)).not.toEqual(initial.sites.map((site) => site.at));
});
