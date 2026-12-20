import { expect, test } from '@playwright/test';
import { SCENARIOS } from '../../src/scenarios';

test('the start menu is keyboard accessible and lists every scenario exactly once', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/');
  const play = page.getByRole('link', { name: 'Play', exact: true });
  await expect(play).toBeFocused();
  expect(await page.evaluate(() => window.mc)).toBeUndefined();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Play', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(play).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Missions', exact: true })).toBeFocused();
  await page.goBack();
  await expect(page.getByRole('link', { name: 'Missions', exact: true })).toBeFocused();
  await page.getByRole('link', { name: 'Test', exact: true }).click();
  await expect(page.locator('#test [data-scenario]')).toHaveCount(SCENARIOS.length);
  const ids = await page.locator('#test [data-scenario]').evaluateAll(items => items.map(item => item.getAttribute('data-scenario')));
  expect(ids.sort()).toEqual(SCENARIOS.map(item => item.id).sort());
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Test', exact: true })).toBeFocused();
});

test('graphics persist, cancel and reset, and explicit URL details override saved choices', async ({ page }) => {
  await page.goto('/#options');
  await page.getByLabel('Preset').selectOption('high');
  await page.getByRole('combobox', { name: 'Shadows', exact: true }).selectOption('false');
  await expect(page.getByLabel('Shadow quality')).toBeDisabled();
  await expect(page.getByLabel('Preset')).toHaveValue('custom');
  await page.getByRole('button', { name: 'Apply' }).click();
  await page.getByRole('link', { name: 'Options' }).click();
  await page.getByLabel('Preset').selectOption('low');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.goto('/?scenario=empty&paused=1&sound=0');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 12_000 });
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  expect(await page.evaluate(() => window.mc!.snapshot())).toMatchObject({ detail: 'high', graphics: { shadows: false, maxPixelRatio: 1.5 } });
  await page.goto('/?scenario=empty&paused=1&detail=low&sound=0');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 12_000 });
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  expect(await page.evaluate(() => window.mc!.snapshot())).toMatchObject({ detail: 'low', graphics: { shadows: true, antialias: false } });
  await page.getByRole('link', { name: 'Main menu' }).click();
  await page.getByRole('link', { name: 'Options' }).click();
  await page.getByRole('button', { name: 'Reset defaults' }).click();
  await expect(page.getByLabel('Preset')).toHaveValue('medium');
  await page.getByRole('button', { name: 'Apply' }).click();
  await page.evaluate(() => localStorage.setItem('mayhem-city.graphics', '{bad'));
  await page.goto('/#options');
  await expect(page.getByLabel('Preset')).toHaveValue('medium');
});

test('menu cheats equip portable weapons and block damage only in sandbox', async ({ page }) => {
  await page.goto('/#cheats');
  await page.getByLabel('Keep health at 100%').check();
  await page.getByLabel('Give all weapons').check();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('link', { name: 'Play', exact: true }).click();
  await page.getByLabel('Lots').fill('40');
  await page.getByLabel('People per lot').selectOption('0');
  await page.getByLabel('Cars per lot').fill('0');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    const start = mc.snapshot();
    mc.blast(start.player.x, start.player.y + 0.5, start.player.z);
    mc.step(3);
    const weapons = ['pistol', 'rifle', 'launcher'] as const;
    return { start, after: mc.snapshot().player, selected: weapons.map(weapon => mc.weapon(weapon)) };
  });
  expect(result.start.inventory).toMatchObject({ owned: ['pistol', 'rifle', 'launcher'], nukeAllowed: false });
  expect(result.start.pistol.rounds).toBe(15);
  expect(result.after).toMatchObject({ health: 100, invulnerable: true, phase: 'alive' });
  expect(result.selected).toEqual(['pistol', 'rifle', 'launcher']);
  for (const [scenario, owned] of [['mission01-check', ['pistol']], ['guns-square', []]] as const) {
    await page.getByRole('link', { name: 'Main menu' }).click();
    await expect(page.getByRole('link', { name: 'Play', exact: true })).toBeFocused();
    await page.goto('/?mode=test&scenario=' + scenario + '&paused=1&detail=low&sound=0');
    await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 12_000 });
    expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
    expect(await page.evaluate(() => window.mc!.snapshot())).toMatchObject({ inventory: { owned }, player: { invulnerable: false } });
  }
});
