import { expect, test, type Page } from '@playwright/test';

/**
 * Simulation LOD (phase 4 of docs/plans/archive/PERFORMANCE-LOG.md): the levels of the cells, the rhythm of the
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

test('lod traffic: drivers decide every step, every 2nd and every 4th by level, always-full ones every step; nobody breaks a rule', async ({ page }) => {
  test.setTimeout(180_000);
  await open(page, 'scenario=lod-edge');
  const r = await page.evaluate(() => {
    const mc = window.mc!;
    mc.step(2);
    const turns = new Map<string, { level: number; turn: number; full: boolean; frame: number }[]>();
    for (let i = 0; i < 16; i++) {
      mc.step(1);
      const frame = mc.snapshot().frame;
      for (const d of mc.traffic().drivers) {
        if (d.gone) continue;
        let list = turns.get(d.id);
        if (!list) turns.set(d.id, (list = []));
        list.push({ level: d.level, turn: d.turn, full: d.full, frame });
      }
    }
    // Drivers that stayed on one level all along (and never always full), and how often they decided.
    const per = [[], [], []] as number[][];
    let fullSteps = 0;
    let fullLate = 0;
    for (const list of turns.values()) {
      for (const t of list) if (t.full) {
        fullSteps++;
        if (t.turn !== t.frame) fullLate++;
      }
      if (list.length !== 16 || list.some((t) => t.level !== list[0].level || t.full)) continue;
      per[list[0].level].push(new Set(list.map((t) => t.turn).filter((turn) => turn >= list[0].frame)).size);
    }
    const traffic = mc.traffic();
    // Half a minute on: the rules of simulation LOD hold, and the safety net never had to act.
    mc.wait(30);
    return { per, fullSteps, fullLate, perLevel: traffic.perLevel, clamped: mc.traffic().clamped, lod: mc.snapshot().lod };
  });
  expect(Math.min(...r.perLevel), 'drivers on every level').toBeGreaterThan(0);
  for (const [level, every] of [[0, 1], [1, 2], [2, 4]]) {
    expect(r.per[level].length, `drivers that stayed on level ${level}`).toBeGreaterThan(0);
    for (const n of r.per[level]) expect(n, `decisions on level ${level}`).toBe(16 / every);
  }
  expect(r.fullLate, 'always-full drivers decide every step').toBe(0);
  expect(r.lod.check.violations).toMatchObject({ total: 0 });
  expect(r.clamped, 'the safety net in move').toBe(0);
});

test('lod traffic: a far driver decides the step after it is shot at, and a fire far away makes everyone there decide every step', async ({ page }) => {
  test.setTimeout(180_000);
  await open(page, 'scenario=lod-wake');
  const r = await page.evaluate(() => {
    const mc = window.mc!;
    mc.step(8);
    const cars = mc.game.world.get<import('../../src/cars/carsModule').CarsModule>('cars');
    const traffic = cars.traffic!;
    const frame = () => mc.snapshot().frame;
    // A far driver that would not decide in the next step by its rhythm.
    const far = traffic.drivers.find((d) => !d.gone && d.level === 2 && !traffic.alwaysFull(d) && (frame() + 1 + d.index) % 4 !== 0)!;
    traffic.panic(far);
    mc.step(1);
    const shot = { turn: far.turnFrame, frame: frame() };
    // Another far driver: a fire where it is.
    const other = traffic.drivers.find((d) => !d.gone && d.level === 2 && !traffic.alwaysFull(d) && Math.hypot(d.x - far.x, d.z - far.z) > 100)!;
    const incidents = mc.game.world.get<import('../../src/incidents/registry').IncidentRegistry>('incidents');
    incidents.ignite({ kind: 'ruin', id: 'lod-wake-traffic' }, { x: other.x, y: 0.3, z: other.z });
    mc.step(1);
    const frames: { frame: number; turns: number[] }[] = [];
    for (let i = 0; i < 4; i++) {
      mc.step(1);
      const there = traffic.drivers.filter((d) => !d.gone && Math.hypot(d.x - other.x, d.z - other.z) < 10);
      frames.push({ frame: frame(), turns: there.map((d) => d.turnFrame) });
    }
    return { shot, frames, lod: mc.snapshot().lod };
  });
  expect(r.shot.turn).toBe(r.shot.frame);
  for (const { frame, turns } of r.frames) {
    expect(turns.length).toBeGreaterThan(0);
    for (const turn of turns) expect(turn).toBe(frame);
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
      // While it flees: a `flee` incident goes with it, it decides every step, and its own cell is full from the step after.
      let withIncident = 0;
      let decided = 0;
      let full = 0;
      let steps = 0;
      for (let i = 0; i < 8 * 60; i++) {
        mc.step(1);
        const car = mc.cars().find((c) => c.id === 'car')!;
        if (car.state !== 'flee') continue;
        steps++;
        const s = mc.snapshot();
        if (s.incidents.incidents.some((x) => x.kind === 'flee' && x.source === 'car' && Math.hypot(x.x - car.x, x.z - car.z) < 1)) withIncident++;
        if (mc.traffic().drivers.find((d) => d.id === 'car')!.turn === s.frame) decided++;
        if (mc.lod(car.x, car.z) === 0) full++;
      }
      const s = mc.snapshot();
      return { start, steps, withIncident, decided, full, ranOver: s.cars.ranOver, violations: s.lod.check.violations };
    });
  };
  const on = await run('simLod=1');
  const off = await run('simLod=0');
  // The people in its lane stand far from you (level 2 with LOD on).
  expect(on.start).toBe(2);
  expect(off.start).toBe(0);
  expect(on.steps).toBeGreaterThan(60);
  expect(on.withIncident).toBe(on.steps);
  expect(on.decided).toBe(on.steps);
  expect(on.full).toBe(on.steps);
  expect(on.ranOver).toBeGreaterThan(0);
  expect(on.ranOver).toBe(off.ranOver);
  expect(on.violations).toMatchObject({ total: 0 });
  expect(off.violations).toMatchObject({ total: 0 });
});

test('lod bodies: far driving cars have no active body, and a shot at one hits the same part and point as with a body', async ({ browser }) => {
  test.setTimeout(240_000);
  // Twice the same town and steps, once with far bodies kept on: traffic does not depend on them.
  const run = async (idle: boolean) => {
    const page = await browser.newPage();
    await open(page, 'scenario=lod-edge');
    const r = await page.evaluate((idle) => {
      const mc = window.mc!;
      const cars = mc.game.world.get<import('../../src/cars/carsModule').CarsModule>('cars');
      cars.idleBodies = idle;
      mc.step(120);
      const bodies = cars.cars.filter((c) => c.driver && !c.driver.gone && c.body);
      const off = bodies.filter((c) => !c.body!.isEnabled()).length;
      const farOn = bodies.filter((c) => c.body!.isEnabled() && c.driver!.level === 2).length;
      const nearOff = bodies.filter((c) => !c.body!.isEnabled() && c.driver!.level !== 2).length;
      // The far car furthest east that is moving: you appear 7 m beside it and shoot it, door and window, pistol and rifle.
      const target = bodies.filter((c) => c.driver!.level === 2 && c.driver!.v > 3).sort((a, b) => b.x - a.x)[0];
      const [hx, hz] = target.driver!.heading;
      mc.game.player.teleport(target.x - hz * 7, target.z + hx * 7, 0);
      const wasOff = !target.body!.isEnabled();
      const shots: unknown[] = [];
      for (const [part, gun] of [['door', 'pistol'], ['window', 'pistol'], ['door', 'rifle']] as const) {
        mc.shootCar(target.id, part, gun);
        mc.step(3);
        const s = mc.snapshot();
        shots.push({ pistol: s.pistol, rifle: s.rifle });
      }
      const car = mc.cars().find((c) => c.id === target.id)!;
      return { off, farOn, nearOff, wasOff, target: target.id, shots: JSON.stringify(shots), car: { hits: car.hits, broken: car.broken, holes: car.holes, health: car.health, state: car.state }, lod: mc.snapshot().lod };
    }, idle);
    await page.close();
    return r;
  };
  const off = await run(true);
  const on = await run(false);
  expect(off.off, 'far driving cars with their body off').toBeGreaterThan(0);
  expect(off.farOn).toBe(0);
  expect(off.nearOff).toBe(0);
  expect(on.off).toBe(0);
  expect(off.wasOff, 'the car shot at had its body off').toBe(true);
  expect(off.target).toBe(on.target);
  expect(off.car.hits + off.car.broken, 'the shots hit the car').toBeGreaterThan(0);
  expect(off.car).toEqual(on.car);
  expect(off.shots).toBe(on.shots);
  expect(off.lod.check.violations).toMatchObject({ total: 0 });
});

test('lod bodies: a far bicycle frame has no active body, and a shot at it hits as with a body', async ({ browser }) => {
  test.setTimeout(240_000);
  const run = async (idle: boolean) => {
    const page = await browser.newPage();
    await open(page, 'scenario=bicycle-traffic');
    const r = await page.evaluate((idle) => {
      const mc = window.mc!;
      const world = mc.game.world;
      world.get<import('../../src/cars/carsModule').CarsModule>('cars').idleBodies = idle;
      const bicycles = world.get<import('../../src/bicycles/bicyclesModule').BicyclesModule>('bicycles');
      bicycles.idleBodies = idle;
      type Bike = { driver: { id: string; level: number; gone: boolean; x: number; z: number; heading: number[] }; body: { isEnabled(): boolean }; model: { root: { position: { x: number; y: number; z: number } } } };
      const bikes = (bicycles as unknown as { bikes: Bike[] }).bikes;
      // Until a riding frame is far (level 2).
      let far: Bike | undefined;
      for (let i = 0; i < 90 && !far; i++) {
        mc.step(20);
        far = bikes.find((b) => !b.driver.gone && b.driver.level === 2);
      }
      if (!far) return { found: false };
      mc.step(1);
      const wasOff = !far.body.isEnabled();
      const nearOff = bikes.filter((b) => !b.driver.gone && !b.body.isEnabled() && b.driver.level !== 2).length;
      // You appear 4 m to its side, and shoot at its front wheel (the rider's legs are in the middle).
      const [hx, hz] = far.driver.heading;
      mc.game.player.teleport(far.driver.x - hz * 4, far.driver.z + hx * 4, 0);
      mc.game.selectWeapon('pistol');
      const shots: unknown[] = [];
      const { wheelbase, wheelRadius } = (bicycles as unknown as { settings: { wheelbase: number; wheelRadius: number } }).settings;
      // The top of each tyre, and the head tube over the front wheel; led by what it rides until the shot.
      for (const [along, height] of [[wheelbase / 2, 2 * wheelRadius - 0.03], [-wheelbase / 2, 2 * wheelRadius - 0.03], [wheelbase / 2 - 0.1, 0.85]]) {
        const eye = mc.game.player.eyePosition(mc.game.player.position.clone());
        const p = far.model.root.position;
        const lead = along + (far.driver as unknown as { v: number }).v * 2 / 60;
        const dx = p.x + hx * lead - eye.x, dy = p.y + height - eye.y, dz = p.z + hz * lead - eye.z;
        mc.game.player.yaw = Math.atan2(-dx, -dz);
        mc.game.rig.fpsPitch = Math.atan2(dy, Math.hypot(dx, dz));
        mc.game.fire();
        mc.step(30);
        const s = mc.snapshot();
        shots.push({ pistol: s.pistol, bike: s.bicycles.find((b) => b.id === far!.driver.id) });
      }
      const bike = mc.snapshot().bicycles.find((b) => b.id === far!.driver.id)!;
      return { found: true, wasOff, nearOff, id: far.driver.id, frameHits: bike.frameHits, shots: JSON.stringify(shots), violations: mc.snapshot().lod.check.violations };
    }, idle);
    await page.close();
    return r;
  };
  const off = await run(true);
  const on = await run(false);
  expect(off.found, 'a riding frame on level 2').toBe(true);
  expect(off.wasOff, 'its body off').toBe(true);
  expect(off.nearOff).toBe(0);
  expect(on.wasOff).toBe(false);
  expect(off.id).toBe(on.id);
  expect(off.frameHits, 'a shot hit the frame').toBeGreaterThan(0);
  expect(off.shots).toBe(on.shots);
  expect(off.violations).toMatchObject({ total: 0 });
});

test('lod bodies: a walker only has a body near you or once hit, and a shot and a blast do the same as with one', async ({ browser }) => {
  test.setTimeout(240_000);
  // Twice the same town and steps, once with everyone's body made and only switched off.
  const run = async (remove: boolean) => {
    const page = await browser.newPage();
    await open(page, 'scenario=lod-edge');
    const r = await page.evaluate((remove) => {
      const mc = window.mc!;
      const { people, player, world } = mc.game;
      const range = 12;
      if (!remove) {
        people.removeBodies = false;
        for (const p of people.people) {
          if (p.body) continue;
          people.giveBody(p, { x: p.mesh.position.x, y: p.look.height / 2, z: p.mesh.position.z });
          people.dropBody(p);
        }
        // A body switched on elsewhere leaves its collider at the old spot until the next physics step,
        // so someone who ran in that same step took their first one from there. A new body has no old spot.
        const give = people.giveBody.bind(people);
        people.giveBody = (p, centre) => {
          const body = give(p, centre);
          world.physics.propagateModifiedBodyPositionsToColliders();
          return body;
        };
      }
      mc.step(120);
      const walkers = people.people.filter((p) => p.id.startsWith('walker-'));
      /** Bodies that should not be there, those missing, and how many there are. */
      const count = () => {
        const wrong = { extra: 0, missing: 0, on: 0, all: 0 };
        for (const p of walkers) {
          if (p.wounded || p.gone) continue;
          const d = Math.max(Math.abs(p.mesh.position.x - player.position.x), Math.abs(p.mesh.position.z - player.position.z));
          if (p.body) wrong.all++;
          if (p.body?.isEnabled()) wrong.on++;
          // Half a metre of doubt: you and they moved after the bodies were done.
          if (p.body && (p.away || d > range + 0.5)) wrong.extra++;
          if (!p.body?.isEnabled() && !p.away && d < range - 0.5) wrong.missing++;
        }
        return wrong;
      };
      const start = count();
      const bodies = world.physics.bodies.len();
      // People who jostle each other are left out of it: Rapier settles that in the order of its own
      // numbering of the bodies, so any other body in the world can turn it out differently.
      const room = (p: (typeof walkers)[number]) => Math.min(...walkers.filter((o) => o !== p && !o.away).map((o) => o.mesh.position.distanceTo(p.mesh.position)));
      // Someone far away on their own: you appear 16 m from them, further than a body reaches, until a shot meets them.
      const far = mc.walkers().filter((w) => w.level === 2 && !w.indoors).map((w) => people.byId(w.id)).filter((p) => (p.kind === 'male' || p.kind === 'female') && room(p) > 8);
      let target: (typeof far)[number] | null = null;
      let hadBody: boolean | null = null;
      for (const p of far.slice(0, 40)) {
        const yaw = p.mesh.rotation.y;
        mc.teleport(p.mesh.position.x + Math.sin(yaw) * 16, p.mesh.position.z + Math.cos(yaw) * 16);
        mc.step(1);
        if (p.away || p.wounded) continue;
        hadBody = !!p.body;
        mc.shoot(p.id, 'torso');
        mc.step(6); // the bullet flies there
        if (!p.wounded) continue;
        target = p;
        break;
      }
      if (!target) return { found: false as const };
      const near = count();
      const hasBody = !!target.body?.isEnabled();
      const from = target.mesh.position.clone();
      const way: unknown[] = [];
      for (let i = 0; i < 12; i++) {
        mc.step(10);
        way.push(mc.target(target.id));
      }
      const ran = target.mesh.position.distanceTo(from);
      // And a blast in the middle of others far from you.
      const other = mc.walkers().filter((w) => w.level === 2 && !w.indoors).map((w) => people.byId(w.id)).find((p) => !p.wounded)!;
      mc.blast(other.mesh.position.x + 2, 0.5, other.mesh.position.z);
      mc.step(20);
      const hurt = people.people.filter((p) => p.wounded || p.gone).length;
      return {
        found: true as const, start, near, bodies, hadBody, hasBody, ran, hurt, id: target.id,
        way: JSON.stringify(way), after: JSON.stringify(people.snapshot()), end: count(), violations: mc.snapshot().lod.check.violations,
      };
    }, remove);
    await page.close();
    return r;
  };
  const [off, on] = await Promise.all([run(true), run(false)]);
  if (!off.found || !on.found) throw new Error('no far walker was hit');
  for (const c of [off.start, off.near, off.end]) expect(c).toMatchObject({ extra: 0, missing: 0 });
  expect(off.near.on, 'bodies near you').toBe(off.near.all);
  expect(on.start.all, 'the other run has everyone switched off instead').toBeGreaterThan(off.start.all + 100);
  expect(on.bodies - off.bodies).toBe(on.start.all - off.start.all);
  expect(off.hadBody, 'out of reach: no body').toBe(false);
  expect(on.hadBody).toBe(true);
  expect(off.hasBody, 'hit: a body').toBe(true);
  expect(off.ran, 'and they ran').toBeGreaterThan(2);
  expect(off.id).toBe(on.id);
  expect(off.way).toBe(on.way);
  expect(off.hurt, 'the blast hurt or scared others').toBeGreaterThan(1);
  expect(off.hurt).toBe(on.hurt);
  expect(off.after).toBe(on.after);
  expect(off.violations).toMatchObject({ total: 0 });
});

// The busy measurement (measure-chaos) has to be busy: a measurement of a quiet town proves nothing.
test('measure-chaos: cars burn, an emergency service is out and a car flees, LOD rules kept', async ({ page }) => {
  test.setTimeout(240_000);
  await open(page, 'scenario=measure-chaos&seed=1&lots=800');
  const r = await page.evaluate(() => {
    const mc = window.mc!;
    const director = mc.game.world.find('measure-director') as unknown as {
      reset(): void;
      report(): { steps: number; minCarFires: number; fleeingSteps: number; fledMetres: number; drivenMetres: Record<string, number> };
    };
    mc.step(1200);
    director.reset();
    mc.step(600);
    return { report: director.report(), fires: mc.snapshot().fire.sources.filter((s) => s.owner.kind === 'car').length };
  });
  expect(r.fires).toBeGreaterThanOrEqual(5);
  expect(r.report.minCarFires).toBe(5);
  expect(Math.max(0, ...Object.values(r.report.drivenMetres)), 'an emergency vehicle drives').toBeGreaterThan(10);
  expect(r.report.fleeingSteps).toBeGreaterThan(500);
  expect(r.report.fledMetres).toBeGreaterThan(20);
  expect(await violations(page)).toMatchObject({ total: 0 });
});
