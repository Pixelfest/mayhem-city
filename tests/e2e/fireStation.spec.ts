import { expect, test } from '@playwright/test';

test('the fire engine waits for a clear apron and reaches its exercise stop', async ({ page }) => {
  await page.goto('/?scenario=fire-station&paused=1&detail=low');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    const start = mc.snapshot();
    const station = start.publicSites.sites.find(({ kind }) => kind === 'fire-station');
    const vehicle = () => mc.cars().find(({ id }) => id === start.fire!.vehicle);
    const parked = vehicle();
    mc.wait(1);
    const waiting = mc.snapshot().fire;
    const blocked = vehicle();
    mc.setInput({ right: 1 });
    mc.wait(1.7);
    mc.clearInput();
    const phases = new Set<string>();
    for (let second = 0; second < 45; second++) {
      const phase = mc.snapshot().fire!.phase;
      if (phase) phases.add(phase);
      if (phase === 'arrived') break;
      mc.wait(1);
    }
    mc.step(1);
    return { station, parked, waiting, blocked, phases: [...phases], end: mc.snapshot().fire!, engine: vehicle() };
  });
  expect(result.station).toMatchObject({ shell: 'whole', serviceStalls: [{ id: 'fire-engine' }] });
  expect(result.parked).toMatchObject({ style: 'truck-fire', state: 'parked' });
  expect(result.waiting).toMatchObject({ phase: 'waiting', blocker: 'person' });
  expect(result.blocked).toMatchObject({ x: result.parked!.x, z: result.parked!.z });
  expect(result.phases).toEqual(expect.arrayContaining(['leaving', 'en-route', 'arrived']));
  expect(result.engine).toMatchObject({ speed: 0, emergency: { light: false, siren: false } });
  expect(result.engine!.x).toBeCloseTo(result.end.destination![0], 2);
  expect(result.engine!.z).toBeCloseTo(result.end.destination![1], 2);
});
