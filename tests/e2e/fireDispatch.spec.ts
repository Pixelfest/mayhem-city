import { expect, test } from '@playwright/test';

test('one engine handles nearby fires and changes stops when a wall blocks its water', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/?scenario=fire-dispatch&paused=1&detail=low');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  const result = await page.evaluate(async () => {
    const mc = window.mc!;
    const fire = () => mc.snapshot().fire;
    const strength = (id: string) => fire().sources.find((source) => source.id === id)?.strength;
    mc.blast(18.5, 0.7, 43);
    mc.wait(0.25);
    const assigned = fire();
    for (let i = 0; i < 80 && !fire().jet; i++) mc.wait(0.25);
    const first = fire();
    const jet = first.jet;
    if (!jet) return { assigned, first };
    const fixture = '/tests/e2e/fixtures/fireWall.ts';
    const { blockWaterWithWall } = await import(fixture) as typeof import('./fixtures/fireWall');
    const { from, to } = jet;
    blockWaterWithWall(mc.game.world, (from.x + to.x) / 2, (from.z + to.z) / 2);
    mc.wait(0.1);
    const stoppedByWall = fire();
    const before = strength(jet.target);
    mc.wait(1);
    const after = strength(jet.target);
    for (let i = 0; i < 100 && !fire().reroutes; i++) mc.wait(0.15);
    const redirected = fire();
    let contactedAgain = false;
    for (let i = 0; i < 120; i++) {
      if (fire().jet?.contact) contactedAgain = true;
      if (!fire().sources.some(({ owner }) => owner.kind === 'car')) break;
      mc.wait(0.15);
    }
    const end = fire();
    const phases = new Set<string>();
    for (let i = 0; i < 95; i++) {
      const phase = fire().phase;
      if (phase) phases.add(phase);
      if (phases.has('parking') && phase === 'available') break;
      mc.wait(1);
    }
    return { assigned, first, stoppedByWall, before, after, redirected, contactedAgain, end,
      phases: [...phases], parked: fire(), cars: mc.cars() };
  });
  const calls = result.assigned.jobs!.filter((job) => job.sources.includes('car:blue-car') || job.sources.includes('car:white-car'));
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ vehicle: result.assigned.vehicle,
    sources: expect.arrayContaining(['car:blue-car', 'car:white-car']) });
  expect(result.first.jet).toMatchObject({ contact: true });
  expect(result.stoppedByWall?.jet).toMatchObject({ contact: false });
  expect(result.stoppedByWall!.jet!.to).not.toEqual(result.first.jet!.to);
  expect(result.before).toBe(result.after);
  expect(result.redirected?.reroutes).toBeGreaterThanOrEqual(1);
  expect(result.redirected?.destination).not.toEqual(result.first.destination);
  expect(result.contactedAgain).toBe(true);
  expect(result.end?.sources.filter(({ owner }) => owner.kind === 'car')).toEqual([]);
  expect(result.end?.jet).toBeNull();
  expect(result.phases).toEqual(expect.arrayContaining(['returning', 'parking', 'available']));
  expect(result.parked?.phase).toBe('available');
  expect(result.end?.jobs?.some(({ vehicle }) => vehicle === result.assigned.vehicle)).toBe(false);
  expect(result.cars?.filter(({ id }) => id === 'blue-car' || id === 'white-car').map(({ state }) => state))
    .toEqual(['parked', 'parked']);
});

test('a search for a stop spread over steps gives the same, in one go or step by step', async ({ page }) => {
  test.setTimeout(120_000);
  const states: string[] = [];
  for (const single of [false, true]) {
    await page.goto('/?scenario=fire-dispatch&paused=1&detail=low');
    await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
    expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
    const { searching, state } = await page.evaluate((single) => {
      const mc = window.mc!;
      mc.game.world.get<import('../../src/incidents/registry').IncidentRegistry>('incidents').settings.response.searchPerStep = 40;
      const steps = (n: number) => { if (single) for (let i = 0; i < n; i++) mc.step(1); else mc.step(n); };
      mc.blast(18.5, 0.7, 43);
      steps(3);
      const searching = mc.snapshot().fire.search;
      steps(300);
      return { searching, state: JSON.stringify({ fire: mc.snapshot().fire, cars: mc.cars() }) };
    }, single);
    expect(searching).toMatchObject({ kind: 'dispatch' });
    states.push(state);
  }
  expect(JSON.parse(states[0]).fire.trip).not.toBeNull();
  expect(states[1]).toBe(states[0]);
});
