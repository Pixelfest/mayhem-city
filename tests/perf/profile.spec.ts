import { mkdirSync, writeFileSync } from 'node:fs';
import { test, type CDPSession } from '@playwright/test';

/**
 * Where a step's time goes, function by function: a DevTools CPU profile (sampling, so no
 * per-call overhead) of 300 steps of the sandbox, and one of a rocket on a building plus the two
 * seconds after it. Then a rocket on a building the worker had broken up already ("prepared"):
 * the hit on its own (self time and total time, with what a function calls) and the two seconds
 * after it on their own. Prints the functions with the most self time (time in the function itself,
 * not in what it calls) with their file, and writes perf-results/profile-<lots>.json.
 * `PROFILE_LOTS=1200` picks the size (default 800), `PROFILE_TOP=25` the length of the list.
 */
const LOTS = Number(process.env.PROFILE_LOTS ?? 800);
const TOP = Number(process.env.PROFILE_TOP ?? 15);

interface ProfileNode {
  id: number;
  callFrame: { functionName: string; url: string; lineNumber: number };
  hitCount?: number;
  children?: number[];
}
interface Profile {
  nodes: ProfileNode[];
  startTime: number;
  endTime: number;
  samples: number[];
}

/** Self time per function, in ms per step. */
function selfTimes(profile: Profile, steps: number): { fn: string; at: string; ms: number; share: string }[] {
  const total = (profile.endTime - profile.startTime) / 1000;
  const perSample = total / Math.max(1, profile.samples.length);
  const hits = new Map<number, number>();
  for (const s of profile.samples) hits.set(s, (hits.get(s) ?? 0) + 1);
  const byFn = new Map<string, { fn: string; at: string; ms: number }>();
  for (const node of profile.nodes) {
    const n = hits.get(node.id) ?? 0;
    if (!n) continue;
    // Line numbers are of the code Vite serves, not of the source: name the file only.
    const { functionName, url } = node.callFrame;
    const file =
      url.replace(/^.*?\/src\//, 'src/').replace(/^.*\/node_modules\/\.vite\/deps\/([^/]+?)(-[\w]+)?\.js.*$/, '$1').replace(/\?.*$/, '') || '(native)';
    const key = `${functionName}@${file}`;
    const row = byFn.get(key) ?? { fn: functionName || '(anonymous)', at: file, ms: 0 };
    row.ms += n * perSample;
    byFn.set(key, row);
  }
  return [...byFn.values()]
    .filter((r) => r.fn !== '(idle)' && r.fn !== '(program)')
    .sort((a, b) => b.ms - a.ms)
    .slice(0, TOP)
    .map((r) => ({ fn: r.fn, at: r.at, ms: Math.round((r.ms / steps) * 1000) / 1000, share: `${Math.round((r.ms / total) * 100)}%` }));
}

/** Total time per function (itself and what it calls, each function once per sample), in ms. */
function totalTimes(profile: Profile): { fn: string; at: string; ms: number; share: string }[] {
  const total = (profile.endTime - profile.startTime) / 1000;
  const perSample = total / Math.max(1, profile.samples.length);
  const parent = new Map<number, number>();
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const name = (n: ProfileNode) => {
    const { functionName, url } = n.callFrame;
    const file = url.replace(/^.*?\/src\//, 'src/').replace(/^.*\/node_modules\/\.vite\/deps\/([^/]+?)(-[\w]+)?\.js.*$/, '$1').replace(/\?.*$/, '') || '(native)';
    return { fn: functionName || '(anonymous)', at: file };
  };
  const rows = new Map<string, { fn: string; at: string; ms: number }>();
  for (const s of profile.samples) {
    const seen = new Set<string>();
    for (let id: number | undefined = s; id !== undefined; id = parent.get(id)) {
      const { fn, at } = name(byId.get(id)!);
      const key = `${fn}@${at}`;
      if (seen.has(key) || fn === '(root)' || fn === '(idle)' || fn === '(program)') continue;
      seen.add(key);
      const row = rows.get(key) ?? { fn, at, ms: 0 };
      row.ms += perSample;
      rows.set(key, row);
    }
  }
  return [...rows.values()]
    .filter((r) => r.at.startsWith('src/') || r.at === 'three.module' || r.at.includes('rapier'))
    .sort((a, b) => b.ms - a.ms)
    .slice(0, TOP * 2)
    .map((r) => ({ fn: r.fn, at: r.at, ms: Math.round(r.ms * 10) / 10, share: `${Math.round((r.ms / total) * 100)}%` }));
}

async function profiled(cdp: CDPSession, run: () => Promise<unknown>): Promise<Profile> {
  await cdp.send('Profiler.start');
  await run();
  const { profile } = await cdp.send('Profiler.stop');
  return profile as unknown as Profile;
}

test('profile', async ({ page }) => {
  await page.goto(`/?scenario=sandbox&seed=1&lots=${LOTS}&paused=1&detail=medium`);
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 600_000 });
  await page.evaluate(() => window.mc!.step(60));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 100 });

  const steps = await profiled(cdp, () => page.evaluate(() => window.mc!.step(300)));
  // A rocket on the west wall of the nearest building of 4 storeys or more, then two seconds.
  const blast = await profiled(cdp, () =>
    page.evaluate(() => {
      const mc = window.mc!;
      const all = (mc.game as unknown as { buildings: { buildings: { plan: { storeys: number }; box: { min: { x: number; y: number; z: number }; max: { x: number; z: number } } }[] } }).buildings.buildings;
      const b = all.filter((x) => x.plan.storeys >= 4).sort((p, q) => Math.hypot(p.box.min.x, p.box.min.z) - Math.hypot(q.box.min.x, q.box.min.z))[0];
      mc.blast(b.box.min.x - 0.05, b.box.min.y + 1.5, (b.box.min.z + b.box.max.z) / 2, [-1, 0, 0]);
      mc.step(120);
    }),
  );

  // A rocket on a building of 4 storeys or more that the worker broke up first (with five
  // neighbours, as holding the launcher does): the hit alone, then the two seconds after it alone.
  await page.evaluate(async () => {
    const g = window.mc!.game as unknown as Record<string, any>;
    type B = { plan: { id: string; storeys: number }; box: { min: { x: number; z: number }; max: { x: number; z: number } }; wreck?: unknown };
    const all = (g.buildings.buildings as B[]).filter((b) => !b.wreck);
    const mid = (b: B) => [(b.box.min.x + b.box.max.x) / 2, (b.box.min.z + b.box.max.z) / 2];
    const far = (b: B) => Math.hypot(mid(b)[0] - 200, mid(b)[1] - 200);
    const b = all.filter((x) => x.plan.storeys >= 4).sort((p, q) => far(p) - far(q))[0];
    const gap = (o: B) => Math.hypot(mid(o)[0] - mid(b)[0], mid(o)[1] - mid(b)[1]);
    const wanted = [b, ...all.filter((o) => o !== b).sort((p, q) => gap(p) - gap(q)).slice(0, 5)];
    g.buildings.fracturer.prefetch(wanted.map((o) => o.plan));
    for (let i = 0; i < 400 && !wanted.every((o) => g.buildings.partsReady(o.plan.id)); i++) await new Promise((r) => setTimeout(r, 25));
    (window as unknown as { target: B }).target = b;
    window.mc!.step(60);
  });
  const prepared = await profiled(cdp, () =>
    page.evaluate(() => {
      const b = (window as unknown as { target: { box: { min: { x: number; y: number; z: number }; max: { z: number } } } }).target;
      window.mc!.blast(b.box.min.x - 0.05, b.box.min.y + 1.5, (b.box.min.z + b.box.max.z) / 2, [-1, 0, 0]);
    }),
  );
  const after = await profiled(cdp, () => page.evaluate(() => window.mc!.step(120)));
  await cdp.detach();

  const stepTable = selfTimes(steps, 300);
  const blastTable = selfTimes(blast, 1);
  const preparedTable = selfTimes(prepared, 1);
  const preparedTotal = totalTimes(prepared);
  const afterTable = selfTimes(after, 120);
  console.log(`\nSelf time per step, ${LOTS} lots (ms per step, share of the profile)`);
  console.table(stepTable);
  console.log('\nA rocket on a building and 120 steps after it (ms in total, share)');
  console.table(blastTable);
  const ms = (p: Profile) => Math.round((p.endTime - p.startTime) / 100) / 10;
  console.log(`\nA rocket on a prepared building: the hit alone (${ms(prepared)} ms; self time, ms in total)`);
  console.table(preparedTable);
  console.log('\nThe same hit: total time per function (with what it calls, ms)');
  console.table(preparedTotal);
  console.log(`\nThe 120 steps after it (${ms(after)} ms; ms per step)`);
  console.table(afterTable);
  mkdirSync('perf-results', { recursive: true });
  writeFileSync(`perf-results/profile-${LOTS}.json`, JSON.stringify({ lots: LOTS, step: stepTable, blast: blastTable, prepared: preparedTable, preparedTotal, after: afterTable }, null, 1));
});
