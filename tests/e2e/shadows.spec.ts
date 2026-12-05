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

/** Draw `n` frames now (paused, so nothing moves). */
const frames = (page: Page, n: number) =>
  page.evaluate((n) => {
    for (let i = 0; i < n; i++) window.mc!.render();
  }, n);

test('town shadow: one map over the whole town, drawn again only after something in it changes', async ({ page }) => {
  test.setTimeout(180_000); // software WebGL
  const errors = await boot(page, 'scenario=town-buildings&paused=1&detail=high');
  await frames(page, 2);
  const first = await page.evaluate(() => window.mc!.shadows());
  expect(first.near.size).toBeGreaterThan(0);
  expect(first.town.size).toBe(4096);
  // Building chunks and the plants' shadow copies.
  expect(first.town.casters).toBeGreaterThan(10);
  // Fitted over the town: coarser than the near map, still well under half a metre.
  expect(first.town.texel).toBeGreaterThan(0.05);
  expect(first.town.texel).toBeLessThan(0.5);
  expect(first.town.drawnVersion).toBe(first.town.version);

  // Nothing changes: it is not drawn again.
  await frames(page, 30);
  expect((await page.evaluate(() => window.mc!.shadows())).town.drawnVersion).toBe(first.town.drawnVersion);

  // A rocket at a building: its shell changes, and the map follows once things have settled.
  await page.evaluate(() => {
    const b = window.mc!.buildings().find((x) => x.storeys >= 3)!;
    window.mc!.blast(b.door.x, 2, b.door.z);
    window.mc!.step(10);
  });
  await frames(page, 30);
  const after = await page.evaluate(() => window.mc!.shadows());
  expect(after.town.version).toBeGreaterThan(first.town.version);
  expect(after.town.drawnVersion).toBe(after.town.version);
  expect(errors).toEqual([]);
});

test('low detail: the same shadows, from smaller maps', async ({ page }) => {
  const errors = await boot(page, 'scenario=empty&paused=1&detail=low');
  await frames(page, 2);
  const low = await page.evaluate(() => window.mc!.shadows());
  await page.evaluate(() => window.mc!.detail('high'));
  await frames(page, 2);
  const high = await page.evaluate(() => window.mc!.shadows());
  expect(low.near.size).toBeGreaterThan(0);
  expect(low.town.size).toBeGreaterThan(0);
  expect(low.near.size).toBeLessThan(high.near.size);
  expect(errors).toEqual([]);
});

test('ambient occlusion: on at high; at strength 0 it looks just as without it', async ({ page }) => {
  test.setTimeout(180_000); // software WebGL
  const errors = await boot(page, 'scenario=town-buildings&paused=1&detail=high');
  expect((await page.evaluate(() => window.mc!.ambientOcclusion())).active).toBe(true);
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    const gl = mc.game.renderer.gl;
    const c = gl.getContext();
    const grab = () => {
      mc.render();
      const px = new Uint8Array(c.drawingBufferWidth * c.drawingBufferHeight * 4);
      c.readPixels(0, 0, c.drawingBufferWidth, c.drawingBufferHeight, c.RGBA, c.UNSIGNED_BYTE, px);
      return px;
    };
    const mean = (a: Uint8Array) => {
      let s = 0;
      for (let i = 0; i < a.length; i += 4) s += a[i] + a[i + 1] + a[i + 2];
      return s / (a.length / 4) / 3;
    };
    const difference = (a: Uint8Array, b: Uint8Array) => {
      let s = 0;
      for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
      return s / (a.length / 4) / 3;
    };
    const on = grab();
    mc.ambientOcclusion(0);
    const zero = grab();
    // Straight to the screen, without the occlusion's passes.
    gl.setRenderTarget(null);
    gl.render(mc.game.world.scene, mc.game.rig.camera);
    const px = new Uint8Array(c.drawingBufferWidth * c.drawingBufferHeight * 4);
    c.readPixels(0, 0, c.drawingBufferWidth, c.drawingBufferHeight, c.RGBA, c.UNSIGNED_BYTE, px);
    return { zeroVsDirect: difference(zero, px), darker: mean(zero) - mean(on) };
  });
  // Same colours and tone; only edge smoothing differs a little.
  expect(result.zeroVsDirect).toBeLessThan(2);
  // With it on, the town is a little darker overall: corners and the ground under things.
  expect(result.darker).toBeGreaterThan(0.5);
  expect(errors).toEqual([]);
});

test('ambient occlusion: on at low too (detail levels change amounts, not the picture)', async ({ page }) => {
  await boot(page, 'scenario=empty&paused=1&detail=low');
  expect((await page.evaluate(() => window.mc!.ambientOcclusion())).active).toBe(true);
});
