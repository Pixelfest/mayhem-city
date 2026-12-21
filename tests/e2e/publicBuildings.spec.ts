import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, scenario: string, detail = 'low', seed = 7) {
  await page.goto(`/?scenario=${scenario}&paused=1&detail=${detail}&seed=${seed}`);
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  return page.evaluate(() => window.mc!.snapshot().publicSites);
}

const sites = (page: Page) => page.evaluate(() => window.mc!.snapshot().publicSites.sites);

async function shootFixture(page: Page, site: string, part: string, at: number[], count: number) {
  const hits = await page.evaluate(({ at: [x, y, z], count }) => {
    const mc = window.mc!;
    mc.weapon('pistol');
    mc.step(2);
    const eye = mc.game.player.eyePosition(mc.game.player.position.clone());
    mc.aim(Math.atan2(x - eye.x, eye.z - z) * 180 / Math.PI,
      Math.atan2(y - eye.y, Math.hypot(x - eye.x, z - eye.z)) * 180 / Math.PI);
    const previousHits = mc.snapshot().pistol.hits.length;
    for (let shot = 0; shot < count; shot++) {
      mc.fire();
      mc.wait(0.5);
    }
    return mc.snapshot().pistol.hits.slice(previousHits);
  }, { at, count });
  expect(hits).toEqual(Array.from({ length: count }, () => expect.objectContaining({ target: site, part })));
}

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
  const plinth = obelisk.parts.find((part) => part.id === 'plinth')!;
  const arch = initial.sites.find((site) => site.kind === 'arch')!;
  expect(initial.skipped).toEqual([]);
  expect(initial.sites.map((site) => site.kind).sort()).toEqual(['arch', 'church', 'fast-food', 'fuel-station', 'furniture-store', 'library', 'mosque', 'obelisk', 'terrace', 'town-hall', 'windmill']);
  expect(new Set(initial.sites.flatMap((site) => site.lots)).size).toBe(11);
  const manual = await page.evaluate(() => window.mc!.buildings().find((b) => b.style === 'house-cottage'));
  expect(manual?.storeys).toBe(1);
  expect(initial.sites.flatMap((site) => site.lots)).not.toContain(manual?.lot);
  expect(await open(page, 'public-buildings', 'high')).toEqual(initial);

  await page.evaluate((plinth) => {
    const mc = window.mc!;
    const [x, , z] = plinth.at;
    const [a, b] = plinth.footprint;
    const dx = (a[0] + b[0]) / 2 - x;
    const dz = (a[1] + b[1]) / 2 - z;
    const range = Math.hypot(dx, dz);
    mc.teleport(x + 5 * dx / range, z + 5 * dz / range);
  }, plinth);
  await shootFixture(page, obelisk.id, plinth.id, plinth.at, 3);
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
  await shootFixture(page, library.id, canopy.id, canopy.at, 6);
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

test('a church tower hit brings down its belfry, spire and cross while the nave, porch and buttresses stand', async ({ page }) => {
  const initial = await open(page, 'public-church');
  const church = initial.sites.find((site) => site.kind === 'church')!;
  const tower = church.parts.find((part) => part.id === 'tower')!;
  expect(church).toMatchObject({ shell: 'whole', entranceOpen: true });
  await shootFixture(page, church.id, tower.id, tower.at, 6);
  const damaged = (await sites(page)).find((site) => site.id === church.id)!;
  expect(damaged).toMatchObject({ shell: 'whole', entranceOpen: true });
  expect(damaged.parts.filter(({ standing }) => !standing).map(({ id }) => id).sort())
    .toEqual(['tower', 'tower-belfry', 'tower-cross', 'tower-pinnacle-1', 'tower-pinnacle-2', 'tower-pinnacle-3', 'tower-pinnacle-4', 'tower-spire']);
  expect(damaged.parts.find(({ id }) => id === 'porch-roof')?.standing).toBe(true);
  // The tower's middle overlaps the nave wall, so look at the spire, high above the roof.
  expect(await obstaclesAt(page, [church.parts.find(({ id }) => id === 'tower-spire')!.at])).toEqual([false]);
  expect(await open(page, 'public-church', 'high')).toEqual(initial);
});

test('a mosque keeps its arch crown on one pier and loses it after both piers break', async ({ page }) => {
  const initial = await open(page, 'public-mosque');
  const mosque = initial.sites.find((site) => site.kind === 'mosque')!;
  expect(mosque).toMatchObject({ shell: 'whole', entranceOpen: true });
  for (const [index, id] of ['porch-left-pier', 'porch-right-pier'].entries()) {
    await shootFixture(page, mosque.id, id, mosque.parts.find((part) => part.id === id)!.at, 6);
    const current = (await sites(page)).find((site) => site.id === mosque.id)!;
    expect(current).toMatchObject({ shell: 'whole', entranceOpen: true });
    expect(current.parts.find((part) => part.id === id)?.standing).toBe(false);
    expect(current.parts.find((part) => part.id === 'porch-crown')?.standing).toBe(index === 0);
    expect(current.parts.find((part) => part.id === 'dome')?.standing).toBe(true);
  }
});

test('a shot pump burns, the pumps blow up one after the other and then the whole station goes up', async ({ page }) => {
  const initial = await open(page, 'public-fuel-station');
  const station = initial.sites.find((site) => site.kind === 'fuel-station')!;
  const pump = station.parts.find((part) => part.id === 'pump-left-front')!;
  expect(await page.evaluate(() => window.mc!.snapshot().fuel.map(({ phase }) => phase))).toEqual(['idle']);
  await shootFixture(page, station.id, pump.id, pump.at, 1);
  // One bullet is enough to set it alight; nothing has exploded yet.
  let fuel = await page.evaluate(() => window.mc!.snapshot().fuel[0]);
  expect(fuel.phase).toBe('burning');
  expect(fuel.pumps.find(({ id }) => id === pump.id)).toMatchObject({ burning: true, gone: false });
  expect((await sites(page)).find(({ id }) => id === station.id)!.parts.every(({ standing }) => standing)).toBe(true);
  // The fire runs along the row, then the tanks go.
  const phases = await page.evaluate(() => {
    const mc = window.mc!;
    const seen: string[] = [];
    for (let i = 0; i < 200 && seen[seen.length - 1] !== 'detonating'; i++) {
      mc.wait(0.1);
      const phase = mc.snapshot().fuel[0].phase;
      if (seen[seen.length - 1] !== phase) seen.push(phase);
    }
    return seen;
  });
  expect(phases).toEqual(['burning', 'waiting', 'detonating']);
  fuel = await page.evaluate(() => { window.mc!.wait(12); return window.mc!.snapshot().fuel[0]; });
  expect(fuel.pumps.every(({ gone }) => gone)).toBe(true);
  const burnt = (await sites(page)).find(({ id }) => id === station.id)!;
  expect(burnt.parts.every(({ standing }) => !standing)).toBe(true);
  expect(burnt.shell).not.toBe('whole');
  expect(await obstaclesAt(page, burnt.parts.map(({ at }) => at))).toEqual(burnt.parts.map(() => false));
});

test('windmill sails only turn on simulation steps and fall when the axle breaks', async ({ page }) => {
  const initial = await open(page, 'public-windmill');
  const mill = initial.sites.find((site) => site.kind === 'windmill')!;
  const axle = mill.parts.find((part) => part.id === 'axle')!;
  // The mill is made of fixtures only: it has no shell.
  expect(mill).toMatchObject({ shell: null, entranceOpen: null, door: null, rotor: { spinning: true } });
  expect((await sites(page)).find(({ id }) => id === mill.id)).toEqual(mill);
  await page.evaluate(() => window.mc!.step(30));
  expect((await sites(page)).find(({ id }) => id === mill.id)?.rotor?.angle).not.toBe(mill.rotor?.angle);

  await shootFixture(page, mill.id, axle.id, axle.at, 6);
  const damaged = (await sites(page)).find(({ id }) => id === mill.id)!;
  expect(damaged).toMatchObject({ rotor: { spinning: false } });
  // The gallery is fixed to the tower, not to the axle.
  expect(damaged.parts.filter(({ id }) => id === 'axle' || id.startsWith('sail-')).every(({ standing }) => !standing)).toBe(true);
  await page.evaluate(() => window.mc!.step(30));
  expect((await sites(page)).find(({ id }) => id === mill.id)?.rotor).toEqual(damaged.rotor);
  expect(await open(page, 'public-windmill', 'high')).toEqual(initial);
});

test('the furniture store sign panel falls with its post while the shop stays open', async ({ page }) => {
  const initial = await open(page, 'public-furniture-store');
  const store = initial.sites.find(({ kind }) => kind === 'furniture-store')!;
  const post = store.parts.find(({ id }) => id === 'sign-post')!;
  await shootFixture(page, store.id, post.id, post.at, 6);
  const damaged = (await sites(page)).find(({ id }) => id === store.id)!;
  expect(damaged).toMatchObject({ shell: 'whole', entranceOpen: true });
  expect(damaged.parts.filter(({ standing }) => !standing).map(({ id }) => id)).toEqual(['sign-post', 'sign-panel']);
  expect(await obstaclesAt(page, [post.at])).toEqual([false]);
});

test('the grill awning breaks without closing the entrance or order counter', async ({ page }) => {
  const initial = await open(page, 'public-fast-food');
  const grill = initial.sites.find(({ kind }) => kind === 'fast-food')!;
  const awning = grill.parts.find(({ id }) => id === 'awning')!;
  await shootFixture(page, grill.id, awning.id, awning.at, 6);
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
  await page.evaluate(() => window.mc!.step());
  expect(await obstaclesAt(page, [parasol.at])).toEqual([true]);
  const [x, z] = terrace.at;
  expect(await obstaclesAt(page, [[x, 0.7, z], [x, 1.65, z]])).toEqual([false, false]);
  await shootFixture(page, terrace.id, parasol.id, parasol.at, 3);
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
