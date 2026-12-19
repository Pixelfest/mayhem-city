import { expect, test } from '@playwright/test';
import type { PoliceService } from '../../src/services/police';

test('the police station keeps both vehicles in separate service bays with a legal patrol route', async ({ page }) => {
  await page.goto('/?scenario=police-station&paused=1&detail=low');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  const scene = await page.evaluate(() => {
    const mc = window.mc!;
    const snapshot = mc.snapshot();
    const station = snapshot.publicSites.sites.find(({ kind }) => kind === 'police-station')!;
    const police = snapshot.police!;
    const cars = mc.cars().filter(({ id }) => police.bays.some(({ vehicle }) => vehicle === id));
    const service = mc.game.world.get<PoliceService>('police');
    const from = police.bays[0].connection!;
    const route = from.s > 0 ? service.planTrip({ lane: from.lane, s: 0 }) : service.planTrip(from);
    return { station, police, cars, route };
  });
  expect(scene.station).toMatchObject({ shell: 'whole', entranceOpen: true });
  expect(scene.station.serviceStalls).toHaveLength(2);
  expect(scene.cars).toMatchObject([
    { style: 'sedan-police', state: 'parked' }, { style: 'van-police', state: 'parked' },
  ]);
  for (const [i, stall] of scene.station.serviceStalls!.entries()) {
    expect(scene.cars[i].x).toBeCloseTo(stall.at[0], 2);
    expect(scene.cars[i].z).toBeCloseTo(stall.at[1], 2);
    expect(scene.police.bays[i].connection).not.toBeNull();
  }
  expect(scene.route).toMatchObject({ vehicle: scene.police.bays[0].vehicle, from: scene.police.bays[0].connection });
  await page.evaluate(() => window.mc!.step(60));
  expect(await page.evaluate(() => window.mc!.cars().filter(({ style }) => style.endsWith('-police'))))
    .toEqual(scene.cars);
});

test('the patrol waits for the player, then leaves with its crew and follows its planned route', async ({ page }) => {
  await page.goto('/?scenario=police-response&paused=1&detail=low');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    const start = mc.snapshot().police!;
    const vehicle = () => mc.cars().find(({ id }) => id === start.trip!.vehicle)!;
    const initial = vehicle();
    mc.wait(1);
    const blocked = mc.snapshot().police!;
    const waiting = vehicle();
    const before = mc.snapshot().player;
    mc.setInput({ right: 1 });
    mc.wait(1.35);
    mc.clearInput();
    const after = mc.snapshot().player;
    const phases = new Set<string>();
    for (let second = 0; second < 50; second++) {
      const current = mc.snapshot().police!;
      phases.add(current.phase);
      if (current.phase === 'arrived') break;
      mc.wait(0.5);
    }
    return { before, after, start, initial, waiting, blocked, phases: [...phases], end: mc.snapshot().police!, car: vehicle() };
  });
  expect(result.blocked).toMatchObject({ phase: 'waiting', blocker: 'person' });
  expect(result.waiting).toEqual(result.initial);
  expect(result.start.crew).toHaveLength(2);
  expect(result.phases, JSON.stringify({ before: result.before, after: result.after, blocker: result.end.blocker })).toEqual(expect.arrayContaining(['leaving', 'en-route', 'arrived']));
  expect(result.end.trip?.segments).toEqual(result.start.trip?.segments);
  expect(result.car.speed).toBe(0);
  expect(result.car.x).toBeCloseTo(result.end.destination![0], 2);
  expect(result.car.z).toBeCloseTo(result.end.destination![1], 2);
});

test('two real player shots create one response case', async ({ page }) => {
  await page.goto('/?scenario=police-station&paused=1&detail=low');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    mc.weapon('pistol');
    mc.aim(0, 65);
    mc.fire();
    mc.wait(0.6);
    const first = mc.snapshot().police!;
    mc.fire();
    mc.wait(0.6);
    return { first, second: mc.snapshot().police!, weapon: mc.weapon() };
  });
  expect(result.first).toMatchObject({ level: 1, incident: { count: 1 } });
  expect(result.second).toMatchObject({ level: 1, incident: { count: 2 } });
  expect(result.second.trip?.vehicle).toBe(result.first.trip?.vehicle);
  expect(result.second.response?.trip).toBeNull();
  expect(result.weapon).toBe('pistol');
});
