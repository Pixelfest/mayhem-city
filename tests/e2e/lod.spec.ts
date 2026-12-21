import { expect, test, type Page } from '@playwright/test';

/**
 * Simulation LOD (phase 4 of docs/plans/PERFORMANCE.md): the levels of the cells, the rhythm of the
 * walkers, and the rules `?simLodCheck=1` counts. Paused and seeded, driven with `mc.step`.
 */

async function open(page: Page, query: string): Promise<void> {
  await page.goto(`/?${query}&paused=1&detail=low&simLodCheck=1`);
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 90_000 });
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
}

const violations = (page: Page) => page.evaluate(() => window.mc!.snapshot().lod.check.violations);

// The check itself: where LOD is off, everything acts every step, so a rule that breaks there is a
// wrong rule, not a fault of the LOD. Then the same with LOD on.
for (const lod of ['simLod=0', 'simLod=1']) {
  test(`lod check: nothing breaks in traffic, at a junction and with bicycles (${lod})`, async ({ page }) => {
    test.setTimeout(240_000);
    for (const scenario of ['junction', 'bicycle-traffic']) {
      await open(page, `scenario=${scenario}&${lod}`);
      await page.evaluate(() => window.mc!.wait(30));
      expect(await violations(page), scenario).toMatchObject({ total: 0 });
    }
    // A car that is shot flees through the two people in its lane (exempt: it does so on purpose).
    await open(page, `scenario=car-damage&${lod}`);
    const hit = await page.evaluate(() => {
      const mc = window.mc!;
      mc.wait(1);
      mc.shootCar('car');
      mc.wait(15);
      return mc.cars().find((c) => c.id === 'car');
    });
    expect(hit).toBeTruthy();
    expect(await violations(page), 'car-damage').toMatchObject({ total: 0 });
  });
}

test('lod check: it does see a broken rule (a car put onto another)', async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, 'scenario=junction');
  const v = await page.evaluate(() => {
    const mc = window.mc!;
    mc.step(1);
    const drivers = mc.game.world.get<import('../../src/cars/carsModule').CarsModule>('cars').traffic!.drivers;
    const [a, b] = drivers;
    // Without telling the index: a teleport the check must catch, onto a car it must not overlap.
    Object.assign(b, { seg: a.seg, s: a.s, x: a.x, z: a.z, heading: [...a.heading], route: [...a.route], committed: a.committed });
    mc.step(1);
    return mc.snapshot().lod.check.violations;
  });
  expect(v.overlap).toBeGreaterThan(0);
  expect(v.slack).toBeGreaterThan(0);
});

test('lod edge: three levels across the town, walkers step 1/2/8, near ones every step', async ({ page }) => {
  test.setTimeout(180_000);
  await open(page, 'scenario=lod-edge');
  const r = await page.evaluate(() => {
    const mc = window.mc!;
    mc.step(2);
    const cars = mc.game.world.get<import('../../src/cars/carsModule').CarsModule>('cars');
    const lanes = cars.lanes!;
    const zebrasOnEdge = lanes.crossings.filter((c) => c.kind === 'zebra' && mc.lod(c.centre[0], c.centre[1]) === 1).length;
    const junctionsOnEdge = [...lanes.junctions.values()].filter((j) => mc.lod(j.at[0], j.at[1]) === 1).length;
    // Per group: the steps of its turns over 16 steps, and its level each step.
    const turns = new Map<number, { level: number; turn: number; frame: number }[]>();
    for (let i = 0; i < 16; i++) {
      mc.step(1);
      const frame = mc.snapshot().frame;
      for (const w of mc.walkers()) {
        if (!w.leader || w.indoors) continue;
        let list = turns.get(w.group);
        if (!list) turns.set(w.group, (list = []));
        list.push({ level: w.level, turn: w.turn, frame });
      }
    }
    // Groups that stayed on one level all along, and how often they had a turn.
    const per = [[], [], []] as number[][];
    for (const list of turns.values()) {
      if (list.length !== 16 || list.some((t) => t.level !== list[0].level)) continue;
      per[list[0].level].push(new Set(list.map((t) => t.turn).filter((turn) => turn >= list[0].frame)).size);
    }
    return { lod: mc.snapshot().lod, zebrasOnEdge, junctionsOnEdge, per, player: mc.snapshot().player };
  });
  expect(r.lod.on).toBe(true);
  expect(Math.min(...r.lod.cells), 'cells on every level').toBeGreaterThan(0);
  expect(Math.min(...r.lod.walkers), 'walkers on every level').toBeGreaterThan(0);
  expect(r.zebrasOnEdge, 'a zebra on the edge').toBeGreaterThan(0);
  expect(r.junctionsOnEdge, 'a junction on the edge').toBeGreaterThan(0);
  // In 16 steps: every step on level 0, every 2nd on level 1, every 8th on level 2.
  for (const [level, every] of [[0, 1], [1, 2], [2, 8]]) {
    expect(r.per[level].length, `groups that stayed on level ${level}`).toBeGreaterThan(0);
    for (const n of r.per[level]) expect(n, `turns on level ${level}`).toBe(16 / every);
  }
  expect(r.lod.check.violations).toMatchObject({ total: 0 });
});

test('lod edge: the same steps give the same town, in one go or one by one, and in slow motion', async ({ browser }) => {
  test.setTimeout(240_000);
  const run = async (how: 'all' | 'single' | 'slow') => {
    const page = await browser.newPage();
    await open(page, 'scenario=lod-edge');
    const state = await page.evaluate((how) => {
      const mc = window.mc!;
      if (how === 'slow') mc.setTimeScale(0.25);
      if (how === 'single') for (let i = 0; i < 240; i++) mc.step(1);
      else mc.step(240);
      const { camera: _c, graphics: _g, detail: _d, spatial: _s, ...world } = mc.snapshot() as unknown as Record<string, unknown>;
      return JSON.stringify({ world, cars: mc.cars(), walkers: mc.walkers() });
    }, how);
    await page.close();
    return state;
  };
  const all = await run('all');
  expect(await run('single')).toBe(all);
  expect(await run('all')).toBe(all);
  expect(await run('slow')).toBe(await run('slow'));
});

test('lod wake: a fire far away wakes its cells the next step, and everyone there steps', async ({ page }) => {
  test.setTimeout(180_000);
  await open(page, 'scenario=lod-wake');
  const r = await page.evaluate(() => {
    const mc = window.mc!;
    mc.step(8);
    // The far group furthest east: there the fire starts.
    const far = mc.walkers().filter((w) => w.leader && !w.indoors && w.level === 2).sort((a, b) => b.x - a.x)[0];
    const before = mc.lod(far.x, far.z);
    const incidents = mc.game.world.get<import('../../src/incidents/registry').IncidentRegistry>('incidents');
    incidents.ignite({ kind: 'ruin', id: 'lod-wake' }, { x: far.x, y: 0.3, z: far.z });
    // Still far in the step of the report (levels change at the end of a step) …
    const during = mc.lod(far.x, far.z);
    mc.step(1);
    // … full from the next: everyone in those cells has a turn in every step.
    const after = mc.lod(far.x, far.z);
    const frames: { frame: number; turns: number[] }[] = [];
    for (let i = 0; i < 3; i++) {
      mc.step(1);
      const there = mc.walkers().filter((w) => w.leader && !w.indoors && mc.lod(w.x, w.z) === 0 && Math.hypot(w.x - far.x, w.z - far.z) < 15);
      frames.push({ frame: mc.snapshot().frame, turns: there.map((w) => w.turn) });
    }
    return { before, during, after, frames, lod: mc.snapshot().lod };
  });
  expect(r.before).toBe(2);
  expect(r.during).toBe(2);
  expect(r.after).toBe(0);
  for (const { frame, turns } of r.frames) {
    expect(turns.length).toBeGreaterThan(0);
    for (const turn of turns) expect(turn).toBe(frame);
  }
  expect(r.lod.check.violations).toMatchObject({ total: 0 });
});

test('lod flee: a car fleeing into a far street runs over as many as with LOD off', async ({ page }) => {
  test.setTimeout(180_000);
  const run = async (lod: string) => {
    await open(page, `scenario=lod-flee&${lod}`);
    return page.evaluate(() => {
      const mc = window.mc!;
      const start = mc.lod(1.6, 14);
      mc.wait(8);
      const s = mc.snapshot();
      return { start, ranOver: s.cars.ranOver, crash: s.incidents.incidents.some((i) => i.kind === 'crash'), violations: s.lod.check.violations };
    });
  };
  const on = await run('simLod=1');
  const off = await run('simLod=0');
  // The people in its lane stand far from you (level 2 with LOD on).
  expect(on.start).toBe(2);
  expect(off.start).toBe(0);
  expect(on.ranOver).toBeGreaterThan(0);
  expect(on.ranOver).toBe(off.ranOver);
  expect(on.violations).toMatchObject({ total: 0 });
  expect(off.violations).toMatchObject({ total: 0 });
});
