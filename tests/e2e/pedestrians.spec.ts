import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page, query: string) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(`/?${query}`);
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 90_000 });
  expect(await page.evaluate(() => window.mcFatal), 'game failed to start').toBeUndefined();
  return errors;
}

test('walkers: they walk, keep groups together, cross, go in at doors and come out again', async ({ page }) => {
  test.setTimeout(180_000); // software WebGL
  const errors = await boot(page, 'scenario=town-people&paused=1&detail=low');
  const lots = (await page.evaluate(() => window.mc!.snapshot().roads))!.lots;
  const start = (await page.evaluate(() => window.mc!.snapshot().pedestrians))!;
  expect(start.total).toBe(lots * 4);
  expect(start.children).toBe(Math.round(start.total * 0.05));
  expect(start.doors).toBeGreaterThan(15);
  await page.screenshot({ path: 'test-results/walkers-top.png' });

  // Two minutes of town life, looked at every second: also that nobody is ever inside a building,
  // and that who is on a sidewalk is between the kerb and the lots.
  const life = await page.evaluate(() => {
    const mc = window.mc!;
    const first = new Map(mc.walkers().map((w) => [w.id, w]));
    const moved = new Set<string>();
    const surfaces: Record<string, number> = {};
    const previous = new Map<string, string>();
    let furthest = 0;
    let standing = 0;
    const inside = new Set<string>();
    const offSidewalk = new Set<string>();
    const shapes = mc.buildings().map((b) => b.outline);
    const { graph } = mc.town()!;
    const at = new Map(graph.nodes.map((n) => [n.id, n]));
    const contains = (p: number[][], x: number, z: number) => {
      let c = false;
      for (let i = 0, j = p.length - 1; i < p.length; j = i++)
        if (p[i][1] > z !== p[j][1] > z && x < ((p[j][0] - p[i][0]) * (z - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
      return c;
    };
    /** Metres to the nearest street's centre line: the kerb lies at 3.25, the lots at 5.25. */
    const fromStreet = (x: number, z: number) =>
      Math.min(
        ...graph.edges.map((e) => {
          const a = at.get(e.a)!;
          const b = at.get(e.b)!;
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)));
          return Math.hypot(a.x + dx * t - x, a.z + dz * t - z);
        }),
      );
    for (let second = 0; second < 120; second++) {
      mc.wait(1);
      const walkers = mc.walkers();
      const leaders = new Map(walkers.filter((w) => w.leader).map((w) => [w.group, w]));
      for (const w of walkers) {
        const was = first.get(w.id)!;
        if (Math.hypot(w.x - was.x, w.z - was.z) > 3) moved.add(w.id);
        if (w.indoors) continue;
        if (w.surface !== 'path' && shapes.some((s) => contains(s, w.x, w.z))) inside.add(`${w.id} ${w.surface} ${w.x},${w.z}`);
        // The first seconds after turning onto it are left out: they may still be coming off a crossing.
        if (w.leader && w.surface === 'sidewalk' && previous.get(w.id) === 'sidewalk') {
          const d = fromStreet(w.x, w.z);
          if (d < 3.25 || d > 5.3) offSidewalk.add(`${w.id} ${d.toFixed(2)}`);
        }
        previous.set(w.id, w.surface);
        if (w.leader) surfaces[w.surface] = (surfaces[w.surface] ?? 0) + 1;
        const lead = leaders.get(w.group)!;
        if (w.type === 'family' && !lead.indoors) furthest = Math.max(furthest, Math.hypot(w.x - lead.x, w.z - lead.z));
      }
      standing = Math.max(standing, mc.snapshot().pedestrians!.standing);
    }
    return { moved: moved.size, surfaces, furthest, standing, inside: [...inside], offSidewalk: [...offSidewalk], end: mc.snapshot().pedestrians! };
  });
  console.log(`walkers after 2 minutes: ${JSON.stringify(life)}`);
  expect(life.moved).toBeGreaterThan(start.total * 0.8);
  expect(life.standing).toBeGreaterThan(0);
  expect(life.end.entered).toBeGreaterThan(5);
  expect(life.end.exited).toBeGreaterThan(5);
  expect(life.end.outdoors).toBeGreaterThan(start.total * 0.7);
  // Mostly on the sidewalk, now and then across the road.
  const all = Object.values(life.surfaces).reduce((a, b) => a + b, 0);
  expect(life.surfaces.sidewalk / all).toBeGreaterThan(0.5);
  expect(life.surfaces.zebra).toBeGreaterThan(0);
  // Children stay close to their adult.
  expect(life.furthest).toBeLessThan(5);

  expect(life.inside).toEqual([]);
  expect(life.offSidewalk).toEqual([]);

  // A look from close by at street level.
  await page.evaluate(() => {
    const mc = window.mc!;
    const w = mc.walkers().find((x) => !x.indoors && x.type === 'family' && x.leader && x.surface === 'sidewalk') ?? mc.walkers()[0];
    mc.game.rig.distance = 14;
    mc.game.rig.pitch = (30 * Math.PI) / 180;
    mc.game.rig.target.set(w.x, 0.8, w.z);
    mc.game.rig.placeTop();
    mc.render();
  });
  await page.screenshot({ path: 'test-results/walkers-near.png' });
  expect(errors).toEqual([]);
});

test('walkers: the same every run, drawn where they are near or far, and a shot one leaves the group', async ({ page }) => {
  test.setTimeout(180_000);
  const run = async () => {
    await boot(page, 'scenario=town-people&paused=1&detail=low&people=2');
    await page.evaluate(() => window.mc!.wait(10));
    return page.evaluate(() => window.mc!.walkers());
  };
  const a = await run();
  const b = await run();
  expect(b).toEqual(a);

  // Drawn as boxes, someone who walks on is drawn at their new place.
  const lag = await page.evaluate(() => {
    const mc = window.mc!;
    const batches = mc.game.people.batches as unknown as { entries: { level: string; at: { x: number; z: number }; person: { mesh: { position: { x: number; z: number } } } }[] };
    mc.game['peopleDetailDistance'] = 0;
    mc.game.rig.distance = 250;
    mc.game.rig.placeTop();
    mc.render();
    mc.wait(3);
    const simple = batches.entries.filter((e) => e.level === 'simple');
    return { count: simple.length, off: Math.max(...simple.map((e) => Math.hypot(e.at.x - e.person.mesh.position.x, e.at.z - e.person.mesh.position.z))) };
  });
  expect(lag.count).toBeGreaterThan(20);
  expect(lag.off).toBeLessThan(0.001);

  // A real shot in the head of an adult walking on the sidewalk, from beside them.
  const victim = await page.evaluate(() => {
    const mc = window.mc!;
    mc.view('fps');
    const alone = mc.walkers().filter((x) => !x.indoors && x.type === 'alone' && x.surface === 'sidewalk');
    for (const w of alone) {
      // From 2.5 m, from whichever side nothing is in the way.
      for (const [dx, dz] of [[0, 2.5], [2.5, 0], [0, -2.5], [-2.5, 0]]) {
        const now = mc.target(w.id);
        mc.teleport(now.x + dx, now.z + dz);
        mc.step(1);
        if (mc.target(w.id).indoors) break;
        mc.shoot(w.id, 'head');
        mc.step(2);
        const hit = mc.snapshot().pistol.hits.at(-1);
        if (hit?.target !== w.id) {
          mc.wait(0.2);
          continue;
        }
        const before = mc.target(w.id);
        mc.wait(3);
        return { hit, before, after: mc.target(w.id), walking: mc.walkers().some((x) => x.id === w.id) };
      }
    }
    return null;
  });
  expect(victim).not.toBeNull();
  expect(victim!.hit).toMatchObject({ zone: 'head' });
  expect(victim!.after.condition).toBe('dead');
  expect(victim!.walking).toBe(false);
  expect(Math.hypot(victim!.after.x - victim!.before.x, victim!.after.z - victim!.before.z)).toBeLessThan(0.5);

  // Every adult of a family shot: the children stay where they are, still counted among the walkers.
  const orphans = await page.evaluate(() => {
    const mc = window.mc!;
    const walkers = mc.walkers();
    const leader = walkers.find((w) => w.type === 'family' && w.leader && !w.indoors)!;
    const family = walkers.filter((w) => w.group === leader.group);
    const adults = family.filter((w) => !['boy', 'girl', 'child'].includes(mc.target(w.id).kind));
    for (const a of adults) {
      const person = mc.game.people.byId(a.id);
      mc.game.people.casualties.shoot(
        person,
        { zone: 'head', side: 'L', point: person.mesh.position.clone().setY(1.6), distance: 1, mesh: person.mesh } as never,
        person.mesh.position.clone().set(0, 0, -1),
        person.mesh.position.clone().set(a.x, 1.6, a.z + 3),
      );
    }
    mc.wait(1);
    const before = mc.walkers().filter((w) => w.group === leader.group);
    mc.wait(5);
    return { children: family.length - adults.length, before, after: mc.walkers().filter((w) => w.group === leader.group) };
  });
  expect(orphans.before).toHaveLength(orphans.children);
  expect(orphans.after).toEqual(orphans.before);
});
