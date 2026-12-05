import { expect, test, type Page } from '@playwright/test';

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

test('car damage: holes stay on a moving car, glass breaks, the driver flees and runs people down', async ({ page }) => {
  const errors = await open(page, 'car-damage');
  const r = await page.evaluate(() => {
    const mc = window.mc!;
    const car = () => mc.cars().find((c) => c.id === 'car')!;
    // A hole as seen from the car: along its heading and to its side, and its height.
    const local = (c: ReturnType<typeof car>, h: { x: number; y: number; z: number }) => {
      const f = (c.facing * Math.PI) / 180;
      const dx = h.x - c.x;
      const dz = h.z - c.z;
      return { along: dx * Math.sin(f) - dz * Math.cos(f), side: dx * Math.cos(f) + dz * Math.sin(f), y: h.y };
    };
    for (let i = 0; i < 400 && car().z > 44; i++) mc.step(2);
    const before = car();
    mc.shootCar('car', 'door');
    mc.step(10);
    const shot = car();
    mc.shootCar('car', 'window', 'rifle');
    mc.step(10);
    const first = car();
    let top = 0;
    for (let i = 0; i < 32; i++) {
      mc.wait(0.25);
      top = Math.max(top, car().speed);
    }
    const later = car();
    return {
      before,
      shot,
      first,
      later,
      moved: Math.hypot(later.x - first.x, later.z - first.z),
      at: [local(first, first.holes[0]), local(later, later.holes[0])],
      top,
      snap: mc.snapshot().cars,
      people: ['in-lane-1', 'in-lane-2'].map((id) => mc.target(id).action),
    };
  });
  await page.screenshot({ path: 'test-results/car-damage.png' });
  expect(r.before.state).not.toBe('flee');
  // The door took a hole and damage; the window broke and keeps no hole.
  expect(r.shot.hits).toBe(1);
  expect(r.shot.health).toBeLessThan(100);
  expect(r.first.broken).toBe(1);
  expect(r.first.holes).toHaveLength(1);
  // The hole moved with the car: same place on it, though the car went on.
  expect(r.moved).toBeGreaterThan(10);
  expect(r.at[1].along).toBeCloseTo(r.at[0].along, 2);
  expect(r.at[1].side).toBeCloseTo(r.at[0].side, 2);
  expect(r.at[1].y).toBeCloseTo(r.at[0].y, 2);
  // Fled: faster than town traffic, never over 80 km/h, through the people in its lane.
  expect(r.top * 3.6).toBeGreaterThan(50);
  expect(r.top * 3.6).toBeLessThanOrEqual(80.01);
  expect(r.snap.ranOver).toBeGreaterThan(0);
  expect(r.people.filter((a) => a === 'dead' || a === 'die').length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('car damage: a rocket blows a parked car to pieces, and the one beside it goes up after', async ({ page }) => {
  const errors = await open(page, 'car-damage');
  const r = await page.evaluate(() => {
    const mc = window.mc!;
    const colliders = mc.snapshot().physics.colliders;
    const lying = mc.snapshot().buildings.damage.lying;
    mc.blast(-9, 0.6, 30);
    mc.wait(1.5);
    const soon = mc.cars();
    const snapSoon = mc.snapshot();
    mc.wait(9);
    // Long after the second car went: its pieces too are all gone, none came to lie.
    mc.wait(5);
    const end = mc.snapshot();
    return {
      colliders,
      soon,
      snapSoon: snapSoon.cars,
      collidersSoon: snapSoon.physics.colliders,
      late: mc.cars(),
      snap: end.cars,
      lying,
      lyingEnd: end.buildings.damage.lying,
      flyingEnd: end.buildings.damage.flying,
    };
  });
  await page.screenshot({ path: 'test-results/car-damage-rocket.png' });
  const of = (list: typeof r.soon, id: string) => list.find((c) => c.id === id)!;
  expect(of(r.soon, 'parked').state).toBe('wrecked');
  expect(r.snapSoon.pieces).toBeGreaterThan(5);
  expect(r.collidersSoon).toBeLessThan(r.colliders);
  // The second car: its windows went, it is hurt, and the first one's blast finished it.
  expect(of(r.soon, 'parked-2').broken).toBe(of(r.soon, 'parked-2').panes);
  expect(of(r.soon, 'parked-2').health).toBeLessThan(100);
  expect(of(r.late, 'parked-2').state).toBe('wrecked');
  expect(r.snap.wrecked).toBe(2);
  // Nothing of the cars is left: no pieces in the air, none lying.
  expect(r.flyingEnd).toBe(0);
  expect(r.lyingEnd).toBe(r.lying);
  expect(errors).toEqual([]);
});
