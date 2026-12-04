import { describe, expect, it } from 'vitest';
import { Magazine } from '../../src/weapon/magazine';
import { GUN_SETTINGS } from '../../src/weapon/settings';

const PISTOL = GUN_SETTINGS.pistol;
const MAG_SIZE = PISTOL.magazine;
const RELOAD_TIME = PISTOL.reload;
const SHOT_INTERVAL = PISTOL.interval;

const wait = (m: Magazine, seconds: number) => {
  for (let i = 0; i < Math.round(seconds * 60); i++) m.update(1 / 60);
};

describe('the pistol magazine', () => {
  it('fires 15 rounds, then reloads by itself', () => {
    const m = new Magazine(PISTOL);
    expect(MAG_SIZE).toBe(15);
    for (let i = 0; i < 15; i++) {
      expect(m.reloading).toBe(false);
      expect(m.fire()).toBe(true);
      wait(m, SHOT_INTERVAL + 0.05);
    }
    expect(m.rounds).toBe(0);
    expect(m.reloading).toBe(true);
    expect(m.fire()).toBe(false);
    wait(m, RELOAD_TIME);
    expect(m.reloading).toBe(false);
    expect(m.rounds).toBe(15);
  });

  it('does not fire faster than the shot interval', () => {
    const m = new Magazine(PISTOL);
    expect(m.fire()).toBe(true);
    expect(m.fire()).toBe(false);
    wait(m, SHOT_INTERVAL + 0.02);
    expect(m.fire()).toBe(true);
    expect(m.rounds).toBe(13);
  });

  it('reloads on request, even when full, but not when already reloading', () => {
    const m = new Magazine(PISTOL);
    expect(m.reload()).toBe(true);
    wait(m, RELOAD_TIME);
    m.fire();
    expect(m.reload()).toBe(true);
    wait(m, RELOAD_TIME / 2);
    expect(m.reload()).toBe(false);
    expect(m.progress).toBeCloseTo(0.5, 1);
    wait(m, RELOAD_TIME / 2);
    expect(m.rounds).toBe(15);
  });
});

describe('the AK magazine', () => {
  it('holds 30 and fires every 0.1 s, then takes 2.5 s to reload', () => {
    const m = new Magazine(GUN_SETTINGS.rifle);
    let shots = 0;
    for (let i = 0; i < 60 * 3; i++) {
      if (m.fire()) shots++;
      m.update(1 / 60);
      if (m.reloading) break;
    }
    expect(shots).toBe(30);
    // 30 shots, 6 steps apart.
    expect(m.reloading).toBe(true);
    wait(m, 2.5);
    expect(m.rounds).toBe(30);
  });
});
