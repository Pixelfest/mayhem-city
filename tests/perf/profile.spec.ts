import { mkdirSync, writeFileSync } from 'node:fs';
import { test, type CDPSession } from '@playwright/test';

/**
 * Where a step's time goes, function by function: a DevTools CPU profile (sampling, so no
 * per-call overhead) of 300 steps of the sandbox, and one of a rocket on a building plus the two
 * seconds after it. Prints the functions with the most self time (time in the function itself,
 * not in what it calls) with their file, and writes perf-results/profile-<lots>.json.
 * `PROFILE_LOTS=1200` picks the size (default 800), `PROFILE_TOP=25` the length of the list.
 */
const LOTS = Number(process.env.PROFILE_LOTS ?? 800);
const TOP = Number(process.env.PROFILE_TOP ?? 15);

interface ProfileNode {
  id: number;
  callFrame: { functionName: string; url: string; lineNumber: number };
  hitCount?: number;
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
  await cdp.detach();

  const stepTable = selfTimes(steps, 300);
  const blastTable = selfTimes(blast, 1);
  console.log(`\nSelf time per step, ${LOTS} lots (ms per step, share of the profile)`);
  console.table(stepTable);
  console.log('\nA rocket on a building and 120 steps after it (ms in total, share)');
  console.table(blastTable);
  mkdirSync('perf-results', { recursive: true });
  writeFileSync(`perf-results/profile-${LOTS}.json`, JSON.stringify({ lots: LOTS, step: stepTable, blast: blastTable }, null, 1));
});
