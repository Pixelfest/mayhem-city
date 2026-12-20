import { describe, expect, it } from 'vitest';
import { damageFor, HEALTH_SETTINGS, PlayerHealth } from '../../src/player/health';

describe('player health', () => {
  it('scales and filters each source on its own inputs', () => {
    const s = HEALTH_SETTINGS;
    expect(damageFor(s, 'police', 0)).toBe(0);
    expect(damageFor(s, 'police', 1)).toBe(s.police);
    expect(damageFor(s, 'traffic', s.trafficMin)).toBe(0);
    expect(damageFor(s, 'traffic', s.trafficMin + 2)).toBe(s.trafficScale * 2);
    expect(damageFor(s, 'blast', s.blastRange)).toBe(0);
    expect(damageFor(s, 'blast', s.blastRange / 2)).toBe(s.blastDamage / 2);
    expect(damageFor(s, 'collapse', s.collapseMin - 1)).toBe(0);
    expect(damageFor(s, 'collapse', s.collapseMin)).toBe(s.collapseMin * s.collapseScale);
  });

  it('resolves each queued hit once and applies simultaneous hits in a fixed order', () => {
    const snapshot = (reverse: boolean) => {
      const health = new PlayerHealth();
      const hits = [() => health.hit('police', 'shot', 1), () => health.hit('blast', 'wave', 8)];
      if (reverse) hits.reverse();
      for (const hit of hits) { hit(); hit(); }
      health.step(1 / 60);
      expect(health.health).toBeCloseTo(100 - HEALTH_SETTINGS.police - damageFor(HEALTH_SETTINGS, 'blast', 8));
      return health.snapshot();
    };
    expect(snapshot(false)).toEqual(snapshot(true));
  });

  it('clamps a snack from 95 to 100 and keeps all snacks at full health', () => {
    const health = new PlayerHealth();
    health.hit('traffic', 'bump', HEALTH_SETTINGS.trafficMin + 5 / HEALTH_SETTINGS.trafficScale);
    health.step(1 / 60);
    expect(health.health).toBeCloseTo(95);
    expect(health.heal(25)).toBe(true);
    expect(health.health).toBe(100);
    expect(health.heal(15)).toBe(false);
  });

  it('restores full health with the cheat and prevents all damage until it is turned off', () => {
    const health = new PlayerHealth();
    health.hit('police', 'shot', 1);
    health.step(1 / 60);
    expect(health.health).toBeLessThan(100);
    health.keepFull(true);
    health.hit('blast', 'wave', 0);
    health.step(1);
    expect(health.snapshot()).toMatchObject({ health: 100, phase: 'alive', invulnerable: true });
    health.keepFull(false);
    health.hit('blast', 'new-wave', 0);
    health.step(1 / 60);
    expect(health.snapshot()).toMatchObject({ health: 0, phase: 'dying', cause: 'blast' });
    expect(health.heal(25)).toBe(false);
    health.keepFull(true);
    health.step(HEALTH_SETTINGS.fallTime);
    expect(health.snapshot()).toMatchObject({ health: 0, phase: 'dead', fallLeft: 0 });
  });
});
