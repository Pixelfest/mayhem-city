import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, seed: number): Promise<void> {
  await page.goto(`/?scenario=bicycle-hit&seed=${seed}&paused=1&detail=low`);
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
}

test('bicycle hit: seed 1 puts the injured rider beside a single fallen frame', async ({ page }) => {
  await open(page, 1);
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    mc.step();
    const rider = mc.game.people.byId('hit-rider');
    const riderCollider = rider.body!.collider(0);
    const { physics } = mc.game.world;
    const colliders: ReturnType<typeof physics.getCollider>[] = [];
    physics.forEachCollider(collider => {
      const { x, z } = collider.translation();
      if (collider.isSensor() && Math.hypot(x - rider.mesh.position.x, z - rider.mesh.position.z) < 0.4) colliders.push(collider);
    });
    mc.shoot('hit-rider', 'torso');
    mc.wait(0.25);
    const { bicycles, people, pistol } = mc.snapshot();
    let frames = 0;
    mc.game.world.scene.traverse(object => { if (object.name === 'bicycle:hit-rider') frames++; });
    return { bicycles, people: people.filter(p => p.id === rider.id), hit: pistol.hits.at(-1), frames,
      sameRider: rider === mc.game.people.byId(rider.id),
      sameRiderCollider: rider.body!.numColliders() === 1 && rider.body!.collider(0).handle === riderCollider.handle,
      frameColliders: colliders.map(c => ({ valid: c.isValid(), sensor: c.isSensor() })) };
  });
  expect(result.hit).toMatchObject({ target: 'hit-rider', zone: 'torso' });
  expect(result.bicycles).toHaveLength(1);
  expect(result.bicycles[0]).toMatchObject({ state: 'fallen', hits: 1, frameHits: 0, speed: 0, riderId: 'hit-rider' });
  expect(result.people).toHaveLength(1);
  expect(result.frames).toBe(1);
  expect(result.sameRider).toBe(true);
  expect(result.sameRiderCollider).toBe(true);
  expect(result.frameColliders).toEqual([{ valid: true, sensor: false }]);
  expect(result.people[0]).toMatchObject({ id: 'hit-rider', condition: 'panic', torsoHits: 1 });
  expect(Math.abs(result.people[0].x - result.bicycles[0].x)).toBeGreaterThan(0.5);
});

test('bicycle hit: seed 8 flees after one torso hit and falls after the next nonfatal hit', async ({ page }) => {
  await open(page, 8);
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    mc.step();
    mc.shoot('hit-rider', 'torso', 'L', 'rifle');
    mc.wait(0.2);
    const first = mc.snapshot();
    let speed = 0;
    for (let i = 0; i < 50; i++) {
      mc.wait(0.1);
      speed = Math.max(speed, mc.snapshot().bicycles[0].speed);
    }
    const { x, z } = mc.target('hit-rider');
    mc.teleport(x + 3, z, 270);
    mc.step();
    mc.shoot('hit-rider', 'torso', 'L', 'rifle');
    mc.wait(0.25);
    return { first, speed, second: mc.snapshot() };
  });
  expect(result.first.rifle.hits.at(-1)).toMatchObject({ target: 'hit-rider', zone: 'torso' });
  expect(result.first.bicycles[0]).toMatchObject({ state: 'flee', hits: 1, riderId: 'hit-rider' });
  expect(result.speed).toBeGreaterThan(5);
  expect(result.speed).toBeLessThanOrEqual(25 / 3.6);
  expect(result.second.rifle.hits.at(-1)).toMatchObject({ target: 'hit-rider', zone: 'torso' });
  expect(result.second.people[0]).toMatchObject({ id: 'hit-rider', condition: 'panic', torsoHits: 2 });
  expect(result.second.bicycles).toHaveLength(1);
  expect(result.second.bicycles[0]).toMatchObject({ state: 'fallen', hits: 2, frameHits: 0, speed: 0 });
});

test('bicycle hit: a disabled frame forces a fall and remains a separate target', async ({ page }) => {
  await open(page, 4);
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    const frame = mc.game.world.scene.getObjectByName('bicycle:hit-rider')!;
    const tube = frame.getObjectByName('down-tube')!;
    const shootFrame = () => {
      const { x, z } = frame.position;
      mc.teleport(x - 5, z, 90);
      mc.step();
      const target = tube.getWorldPosition(tube.position.clone());
      const eye = mc.game.player.eyePosition(target.clone());
      const direction = target.sub(eye);
      mc.aim(Math.atan2(direction.x, -direction.z) * 180 / Math.PI,
        Math.atan2(direction.y, Math.hypot(direction.x, direction.z)) * 180 / Math.PI);
      mc.fire();
      mc.wait(0.23);
    };
    mc.weapon('rifle');
    const states = [];
    for (let i = 0; i < 4; i++) {
      shootFrame();
      states.push(mc.snapshot().bicycles[0]);
    }
    const { rifle, people } = mc.snapshot();
    return { states, hits: rifle.hits, people };
  });
  expect(result.hits).toHaveLength(4);
  for (const hit of result.hits) expect(hit).toMatchObject({ target: 'bicycle:hit-rider', part: 'frame' });
  expect(result.states.map(bike => [bike.state, bike.health, bike.hits, bike.frameHits])).toEqual([
    ['flee', 55, 1, 1], ['flee', 10, 2, 2], ['fallen', 0, 3, 3], ['fallen', 0, 3, 4],
  ]);
  expect(result.people.filter(p => p.id === 'hit-rider')).toEqual([
    expect.objectContaining({ id: 'hit-rider', condition: 'fine', torsoHits: 0 }),
  ]);
});

test('bicycle hit: a lethal hit forces separation and the nuke removes the frame', async ({ page }) => {
  await open(page, 4);
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    mc.step();
    mc.shoot('hit-rider', 'head');
    mc.wait(0.25);
    const shot = mc.snapshot();
    const { x, z } = shot.bicycles[0];
    mc.teleport(60, 60, 0);
    mc.nuke(x, z, 1, 0.5);
    mc.wait(3);
    return { shot, wave: mc.snapshot(), frame: !!mc.game.world.scene.getObjectByName('bicycle:hit-rider') };
  });
  expect(result.shot.pistol.hits.at(-1)).toMatchObject({ target: 'hit-rider', zone: 'head' });
  expect(result.shot.people[0]).toMatchObject({ condition: 'dead' });
  expect(result.shot.bicycles[0]).toMatchObject({ state: 'fallen', hits: 1 });
  expect(result.wave.bicycles[0]).toMatchObject({ state: 'gone', hits: 1 });
  expect(result.wave.people.filter(p => p.id === 'hit-rider')).toEqual([
    expect.objectContaining({ gone: true, condition: 'dead' }),
  ]);
  expect(result.frame).toBe(false);
});

test('bicycle hit: the ambulance collects the original injured rider and leaves the bicycle', async ({ page }) => {
  test.setTimeout(300_000);
  await open(page, 1);
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    const rider = mc.game.people.byId('hit-rider');
    const frame = mc.game.world.scene.getObjectByName('bicycle:hit-rider');
    mc.step();
    mc.shoot(rider.id, 'torso');
    mc.wait(0.25);
    const start = mc.snapshot();
    let aboard = false;
    // The ambulance drives at 80 km/h and can reach the first stop before the rider has settled; then it regroups and tries again.
    for (let i = 0; i < 400; i++) {
      mc.wait(0.75);
      const service = mc.snapshot().ambulance!;
      aboard = service.phase === 'aboard' && service.patientId === rider.id && rider.away && !rider.body!.isEnabled();
      if (aboard) break;
    }
    return { start, aboard, end: mc.snapshot(),
      sameRider: mc.game.people.byId(rider.id) === rider,
      sameFrame: mc.game.world.scene.getObjectByName('bicycle:hit-rider') === frame };
  });
  expect(result.start.ambulance?.calls).toEqual(['hit-rider']);
  expect(result.start.bicycles[0].state).toBe('fallen');
  expect(result.aboard, JSON.stringify(result.end.ambulance)).toBe(true);
  expect(result.end.ambulance).toMatchObject({ phase: 'aboard', patientId: 'hit-rider', calls: ['hit-rider'] });
  expect(result.sameRider).toBe(true);
  expect(result.sameFrame).toBe(true);
  expect(result.end.bicycles).toEqual([expect.objectContaining({ state: 'fallen', riderId: 'hit-rider' })]);
  expect(result.end.people.filter(p => p.id === 'hit-rider')).toEqual([
    expect.objectContaining({ indoors: true, torsoHits: 1 }),
  ]);
});

for (const effect of ['explosion', 'nuke']) {
  test(`bicycle hit: a direct ${effect} clears the mounted pair and leaves no bicycle collider`, async ({ page }) => {
    await open(page, 1);
    const state = await page.evaluate(effect => {
      const mc = window.mc!;
      const world = mc.game.world;
      const rider = mc.game.people.byId('hit-rider');
      const cars = world.get<import('../../src/cars/carsModule').CarsModule>('cars');
      mc.step();
      const { x, z } = mc.snapshot().bicycles[0];
      const colliders: ReturnType<typeof world.physics.getCollider>[] = [];
      world.physics.forEachCollider(collider => {
        const point = collider.translation();
        if (collider.isSensor() && Math.hypot(point.x - x, point.z - z) < 0.1) colliders.push(collider);
      });
      mc.teleport(60, 60, 0);
      if (effect === 'nuke') mc.nuke(x, z, 1, 0.5);
      else mc.blast(x, 0.4, z);
      mc.wait(3);
      return { snapshot: mc.snapshot(), scene: !!world.scene.getObjectByName('bicycle:hit-rider'),
        colliders: colliders.map(c => c.isValid()), riderEnabled: rider.body!.isEnabled(),
        wrecks: cars.bicycleWrecks.size, active: cars.traffic!.drivers.some(d => d.id === 'bicycle:hit-rider' && !d.gone) };
    }, effect);
    expect(state.snapshot.bicycles).toEqual([expect.objectContaining({ state: 'gone', riderId: 'hit-rider', health: 0 })]);
    expect(state.snapshot.people.filter(p => p.id === 'hit-rider')).toEqual([
      expect.objectContaining({ gone: true, condition: 'dead' }),
    ]);
    expect(state.snapshot.ambulance?.calls).not.toContain('hit-rider');
    expect(state).toMatchObject({ scene: false, colliders: [false], riderEnabled: false, wrecks: 0, active: false });
  });
}
