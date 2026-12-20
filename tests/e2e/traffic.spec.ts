import { expect, test, type Page } from '@playwright/test';
import type { CarsModule } from '../../src/cars/carsModule';
import type { Driver } from '../../src/cars/traffic';

async function open(page: Page, scenario: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(`/?scenario=${scenario}&paused=1&detail=low`);
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 60_000 });
  expect(await page.evaluate(() => window.mcFatal), 'game failed to start').toBeUndefined();
  return errors;
}

test('town traffic: cars drive the streets and park on the lots, and keep moving', async ({ page }) => {
  const errors = await open(page, 'town-traffic');
  const start = await page.evaluate(() => window.mc!.snapshot().cars);
  expect(start.driving).toBeGreaterThan(5);
  expect(start.parked).toBeGreaterThan(start.driving / 2);
  const after = await page.evaluate(() => {
    const mc = window.mc!;
    mc.wait(30);
    return { snap: mc.snapshot().cars, cars: mc.cars() };
  });
  await page.screenshot({ path: 'test-results/town-traffic.png' });
  // Most driving cars are moving at any time; none faster than 50 km/h.
  expect(after.snap.moving).toBeGreaterThan(after.snap.driving / 2);
  for (const c of after.cars) expect(c.speed * 3.6, c.id).toBeLessThanOrEqual(50.01);
  // Parked cars stay where they are.
  const parked = start.cars.filter((c) => !after.cars.find((d) => d.id === c.id)!.driving);
  for (const c of parked) {
    const now = after.cars.find((d) => d.id === c.id)!;
    expect([now.x, now.z], c.id).toEqual([c.x, c.z]);
  }
  expect(errors).toEqual([]);
});

test('junction: four cars at once all get through, one after another', async ({ page }) => {
  const errors = await open(page, 'junction');
  const r = await page.evaluate(() => {
    const mc = window.mc!;
    const reached = new Set<string>();
    const through = new Set<string>();
    let inside = 0;
    for (let i = 0; i < 80; i++) {
      mc.wait(0.5);
      const cars = mc.cars();
      // Cars right in the middle of the crossroads at once.
      inside = Math.max(inside, cars.filter((c) => Math.abs(c.x) < 4 && Math.abs(c.z) < 4).length);
      for (const c of cars) {
        const r = Math.hypot(c.x, c.z);
        if (r < 6) reached.add(c.id);
        else if (r > 15 && reached.has(c.id)) through.add(c.id);
      }
    }
    return { through: [...through].sort(), inside };
  });
  expect(r.through).toEqual(['from-east', 'from-north', 'from-south', 'from-west']);
  expect(r.inside).toBeLessThanOrEqual(2);
  expect(errors).toEqual([]);
});

test('bicycle traffic: a cyclist yields at the zebra and the car follows through', async ({ page }) => {
  const errors = await open(page, 'bicycle-traffic');
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    const start = mc.snapshot();
    mc.wait(12);
    const held = mc.snapshot();
    mc.teleport(20, start.player.z + 8, 90);
    const reached = new Set<string>();
    let minimumGap = Infinity;
    for (let i = 0; i < 180; i++) {
      mc.wait(0.125);
      const { bicycles, cars } = mc.snapshot();
      const cyclist = bicycles[0];
      const follower = cars.cars.find(c => c.id === 'from-south')!;
      for (const user of [...bicycles, follower]) {
        if (Math.hypot(user.x, user.z) < 6) reached.add(user.id);
      }
      if (cyclist.z > start.player.z && follower.z > start.player.z && Math.abs(cyclist.x - follower.x) < 1) {
        minimumGap = Math.min(minimumGap, follower.z - cyclist.z);
      }
    }
    return {
      riders: start.bicycles.map(b => b.riderId),
      people: start.people.map(p => p.id),
      pedestrians: start.pedestrians?.outdoors,
      held: held.bicycles[0],
      zebra: start.player.z,
      follower: held.cars.cars.find(c => c.id === 'from-south')!,
      reached: [...reached],
      minimumGap,
      end: { cars: mc.cars(), bicycles: mc.snapshot().bicycles, player: mc.snapshot().player },
    };
  });
  expect(result.riders).toEqual(['cyclist-south', 'cyclist-east', 'cyclist-sedan', 'cyclist-engine']);
  expect(result.pedestrians).toBeGreaterThan(0);
  for (const id of result.riders) expect(result.people.filter(p => p === id)).toHaveLength(1);
  expect(result.held.speed).toBeLessThan(0.15);
  expect(result.held.z).toBeGreaterThan(result.zebra);
  expect(result.follower.z).toBeGreaterThan(result.held.z + 3);
  expect(Number.isFinite(result.minimumGap)).toBe(true);
  expect(result.minimumGap).toBeGreaterThan(3);
  expect(result.reached, JSON.stringify(result.end)).toEqual(expect.arrayContaining(['bicycle:cyclist-south', 'from-south']));
  expect(errors).toEqual([]);
});

test('bicycle traffic: a car turns and the protected lane merges behind traffic', async ({ page }) => {
  const errors = await open(page, 'bicycle-traffic');
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    const { traffic, lanes } = mc.game.world.get<CarsModule>('cars');
    const drivers = traffic!.drivers;
    const cyclist = drivers.find(d => d.id === 'bicycle:cyclist-east')!;
    const leadingCar = drivers.find(d => d.id === 'from-east')!;
    const turningCar = drivers.find(d => d.id === 'from-west')!;
    const start = mc.snapshot().bicycles.find(b => b.id === cyclist.id)!;
    const axisAcross = ([x, z]: [number, number]): [number, number] => [-z, x];
    const dot = (a: [number, number], b: [number, number]) => a[0] * b[0] + a[1] * b[1];
    const radius = (d: Driver, axis: [number, number]) =>
      d.halfLength * Math.abs(dot(d.heading, axis)) + d.halfWidth * Math.abs(dot(axisAcross(d.heading), axis));
    const overlap = (a: Driver, b: Driver) =>
      [a.heading, b.heading, axisAcross(a.heading), axisAcross(b.heading)].every(axis =>
        Math.abs(dot([a.x - b.x, a.z - b.z], axis)) < radius(a, axis) + radius(b, axis));
    let turned = false;
    let yielded = false;
    let merging = false;
    let merged = false;
    let carAhead = false;
    let touched = false;
    let carOnTrack = false;
    for (let i = 0; i < 300; i++) {
      if (i === 140) mc.teleport(20, mc.snapshot().player.z + 8, 90);
      mc.step(6);
      const bikeSegment = lanes!.segments[cyclist.seg];
      const carSegment = lanes!.segments[turningCar.seg];
      turned ||= carSegment.kind === 'link' && carSegment.node === 'n11' && carSegment.turn === 'left';
      yielded ||= bikeSegment.id === start.segment && cyclist.cause === 'junction' && cyclist.v < 0.5;
      merging ||= bikeSegment.bicycleMerge === true;
      carOnTrack ||= carSegment.bicycleOnly === true || lanes!.segments[leadingCar.seg].bicycleOnly === true;
      touched ||= overlap(cyclist, leadingCar) || overlap(cyclist, turningCar);
      if (merging && bikeSegment.kind === 'lane' && !bikeSegment.bicycleOnly && !merged) {
        merged = bikeSegment.to === 'n10';
        carAhead = leadingCar.x + leadingCar.halfLength < cyclist.x - cyclist.halfLength;
      }
    }
    return {
      checks: { startOnTrack: start.onTrack, turned, yielded, merging, merged, carAhead, touched, carOnTrack },
      end: drivers.map(d => ({ id: d.id, x: d.x, z: d.z, v: d.v, cause: d.cause, seg: d.seg, committed: d.committed, clearing: d.clearing })),
    };
  });
  expect(result.checks, JSON.stringify(result.end)).toEqual({
    startOnTrack: true, turned: true, yielded: true, merging: true, merged: true,
    carAhead: true, touched: false, carOnTrack: false,
  });
  expect(errors).toEqual([]);
});

test('bicycle traffic: a sedan and fire engine follow, abort for oncoming traffic and pass', async ({ page }) => {
  const errors = await open(page, 'bicycle-traffic');
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    const traffic = mc.game.world.get<CarsModule>('cars').traffic!;
    const driver = (id: string) => traffic.drivers.find(d => d.id === id)!;
    const groups = [
      [driver('passing-sedan'), driver('bicycle:cyclist-sedan'), driver('oncoming-west')],
      [driver('passing-engine'), driver('bicycle:cyclist-engine'), driver('oncoming-east')],
    ].map(([car, bicycle, oncoming]) => ({
      car, bicycle, oncoming, lane: car.seg, following: false, movedOut: false, aborted: false,
      pulledBack: false, passed: false, touched: false, minimumSideGap: Infinity,
      phases: new Set<string>(),
    }));
    const overlap = (a: Driver, b: Driver) =>
      Math.abs(a.x - b.x) < a.halfWidth + b.halfWidth && Math.abs(a.z - b.z) < a.halfLength + b.halfLength;
    for (let i = 0; i < 180 && groups.some(group => !group.passed); i++) {
      mc.step(12);
      for (const group of groups) {
        const { car, bicycle, oncoming, lane } = group;
        if (group.passed || car.seg !== lane) continue;
        const phase = car.overtake?.phase;
        group.phases.add(phase ?? car.cause);
        group.following ||= !phase && car.cause === 'car' && car.s < bicycle.s;
        group.movedOut ||= phase === 'out' && car.lateral < -0.15 && oncoming.v === 0;
        group.aborted ||= phase === 'abort' && oncoming.v > 0 && car.acc < 0;
        group.pulledBack ||= group.aborted && !phase && car.lateral === 0 && car.s < bicycle.s;
        group.passed ||= group.pulledBack && !phase && car.lateral === 0 && car.s > bicycle.s + car.halfLength + bicycle.halfLength;
        group.touched ||= overlap(car, bicycle) || overlap(car, oncoming) || overlap(bicycle, oncoming);
        if (Math.abs(car.z - bicycle.z) < car.halfLength + bicycle.halfLength) {
          group.minimumSideGap = Math.min(group.minimumSideGap, Math.abs(car.x - bicycle.x) - car.halfWidth - bicycle.halfWidth);
        }
      }
    }
    return {
      style: mc.snapshot().cars.cars.find(c => c.id === 'passing-engine')?.style,
      groups: groups.map(({ car, bicycle, oncoming, phases, ...checks }) => ({
        ...checks, phases: [...phases], car: { s: car.s, z: car.z, width: 2 * car.halfWidth },
        bike: bicycle.z, oncoming: oncoming.z,
      })),
    };
  });
  expect(result.style).toBe('truck-fire');
  expect(result.groups[1].car.width).toBeGreaterThan(result.groups[0].car.width);
  for (const group of result.groups) {
    expect(group, JSON.stringify(group)).toMatchObject({
      following: true, movedOut: true, aborted: true, pulledBack: true, passed: true, touched: false,
    });
    expect(group.minimumSideGap).toBeGreaterThanOrEqual(0.99);
  }
  expect(errors).toEqual([]);
});

test('zebra: the car stops before you on the crossing and drives on once you step off', async ({ page }) => {
  const errors = await open(page, 'zebra');
  const r = await page.evaluate(() => {
    const mc = window.mc!;
    const you = mc.snapshot().player;
    mc.wait(15);
    const waiting = mc.cars()[0];
    mc.teleport(12, you.z, 90);
    mc.wait(8);
    return { you, waiting, gone: mc.cars()[0] };
  });
  expect(r.waiting.speed).toBe(0);
  // Its front (half a saloon ahead of its middle) is short of you.
  expect(r.waiting.z - 2.4).toBeGreaterThan(r.you.z + 0.5);
  expect(r.gone.speed).toBeGreaterThan(2);
  expect(Math.hypot(r.gone.x - r.waiting.x, r.gone.z - r.waiting.z)).toBeGreaterThan(20);
  expect(errors).toEqual([]);
});

test('a rocket going off near a car hurts it and its driver flees; cars further off drive on', async ({ page }) => {
  const errors = await open(page, 'junction');
  const r = await page.evaluate(() => {
    const mc = window.mc!;
    mc.wait(3);
    const near = mc.cars().find((c) => c.id === 'from-south')!;
    mc.blast(near.x + 4, 0.2, near.z);
    mc.wait(2);
    const cars = mc.cars();
    const hit = cars.find((c) => c.id === 'from-south')!;
    const far = cars.filter((c) => Math.hypot(c.x - near.x, c.z - near.z) > 30);
    return { hit, far };
  });
  // A short shock, then away as fast as it can.
  expect(r.hit.state).toBe('flee');
  expect(r.hit.health).toBeLessThan(100);
  expect(r.hit.broken).toBe(r.hit.panes);
  expect(r.far.length).toBeGreaterThan(0);
  expect(r.far.some((c) => c.state !== 'stunned')).toBe(true);
  expect(errors).toEqual([]);
});
