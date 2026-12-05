import { test } from '@playwright/test';

/**
 * Prints what the steps of a big nuke cost (CPU time): during its countdown, the steps of the
 * flash, and while the wave runs, with the parts of a wave step by module (on average, and of
 * its worst step). Real time passes between
 * steps (as at 60 frames a second) so the fracture worker can keep up. It asserts nothing: compare
 * before and after a change, on the same machine. Drawing is not measured (software rendering).
 */
const KT = 8;
const COUNTDOWN = 10;
const WAVE = 6;

test('nuke speed', async ({ page }) => {
  await page.goto('/?scenario=nuke&paused=1&detail=medium');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 200_000 });
  const result = await page.evaluate(
    async ({ kt, countdown, wave }) => {
      const mc = window.mc!;
      const { world } = mc.game;
      const parts = new Map<string, number>();
      let stepParts = new Map<string, number>();
      let worst = { ms: 0, parts: stepParts };
      let worstWave = { ms: 0, parts: stepParts };
      let last = 0;
      let inWave = false;
      let inFlash = false;
      world.probe = {
        begin: () => (last = performance.now()),
        mark: (part, id) => {
          const now = performance.now();
          if (inWave) parts.set(`${part} ${id}`, (parts.get(`${part} ${id}`) ?? 0) + now - last);
          if (inFlash || inWave) stepParts.set(`${part} ${id}`, now - last);
          last = now;
        },
      };
      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const times: number[] = [];
      const run = async (n: number) => {
        for (let i = 0; i < n; i++) {
          const t = performance.now();
          stepParts = new Map();
          world.step(world.clock.tick());
          const ms = performance.now() - t;
          times.push(ms);
          if (inFlash && ms > worst.ms) worst = { ms, parts: stepParts };
          if (inWave && ms > worstWave.ms) worstWave = { ms, parts: stepParts };
          if (i % 4 === 3) await sleep(16);
        }
      };
      mc.nuke(0, 0, kt, countdown);
      const steps = Math.round(1 / world.clock.tick());
      await run(countdown * steps - 5);
      const before = times.length;
      inFlash = true;
      await run(20);
      inFlash = false;
      inWave = true;
      await run(wave * steps);
      const q = (a: number[], p: number) => {
        const b = [...a].sort((x, y) => x - y);
        return Math.round(b[Math.floor(p * (b.length - 1))]);
      };
      const cd = times.slice(0, before);
      const flash = times.slice(before, before + 20);
      const w = times.slice(before + 20);
      const n = w.length;
      return {
        steps: {
          'countdown p50 / p90 / max (ms)': `${q(cd, 0.5)} / ${q(cd, 0.9)} / ${q(cd, 1)}`,
          'flash: worst step (ms)': Math.round(Math.max(...flash)),
          'wave p50 / p90 / max (ms)': `${q(w, 0.5)} / ${q(w, 0.9)} / ${q(w, 1)}`,
        },
        wave: Object.fromEntries(
          [...parts.entries()]
            .map(([k, v]) => [k, Math.round((v / n) * 10) / 10] as [string, number])
            .filter(([, v]) => v >= 0.3)
            .sort((a, b) => b[1] - a[1]),
        ),
        worstWave: Object.fromEntries(
          [...worstWave.parts.entries()]
            .map(([k, v]) => [k, Math.round(v * 10) / 10] as [string, number])
            .filter(([, v]) => v >= 0.5)
            .sort((a, b) => b[1] - a[1]),
        ),
        flash: Object.fromEntries(
          [...worst.parts.entries()]
            .map(([k, v]) => [k, Math.round(v * 10) / 10] as [string, number])
            .filter(([, v]) => v >= 0.5)
            .sort((a, b) => b[1] - a[1]),
        ),
        fracture: mc.fractureStats(),
      };
    },
    { kt: KT, countdown: COUNTDOWN, wave: WAVE },
  );
  console.log(`${KT} kt in the 200-lot town, medium detail`);
  console.table(result.steps);
  console.log('The worst step of the flash by part (ms):');
  console.table(result.flash);
  console.log('A wave step by part (ms, average):');
  console.table(result.wave);
  console.log('The worst wave step by part (ms):');
  console.table(result.worstWave);
  console.log('Fracture worker:', result.fracture);
});
