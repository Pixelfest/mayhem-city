import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/core/rng';
import { Inventory } from '../../src/game/inventory';
import { outerSites, type PickupSite } from '../../src/pickups/placement';
import { PICKUP_SETTINGS } from '../../src/pickups/settings';

describe('weapon inventory', () => {
  it('starts empty and rejects unavailable weapons', () => {
    const inventory = new Inventory('sandbox');
    expect(inventory.active).toBeNull();
    expect(inventory.cycle(1)).toBeNull();
    expect(inventory.select('rifle')).toBe(false);
    expect(inventory.collect('rifle')).toBe(false);
    expect(inventory.nukeAllowed).toBe(false);
  });

  it('grants each weapon once and cycles through owned choices in both directions', () => {
    const inventory = new Inventory('sandbox');
    expect(inventory.collect('pistol')).toBe(true);
    expect(inventory.select('pistol')).toBe(true);
    expect(inventory.collect('pistol')).toBe(false);
    expect(inventory.cycle(-1)).toBe('pistol');
    expect(inventory.cycle(1)).toBe('pistol');
    expect(inventory.select('launcher')).toBe(false);
    expect(inventory.active).toBe('pistol');
    expect(inventory.nukeAllowed).toBe(true);
    expect(inventory.collect('rifle')).toBe(true);
    expect(inventory.collect('launcher')).toBe(true);
    expect(inventory.cycle(1)).toBe('rifle');
    expect(inventory.cycle(-1)).toBe('launcher');
    expect(new Inventory('mission01').nukeAllowed).toBe(false);
    expect(new Inventory('test').nukeAllowed).toBe(true);
  });
});

it('widens the radius band on a small map and picks the same separated sites regardless of input order', () => {
  const site = (id: string, x: number, z: number): PickupSite => ({ id, block: id, point: [x, z], sidewalk: [x, z], street: [x, z], square: false });
  const sites = [site('east', 8, 0), site('west', -9, 0), site('north', 0, -9), site('blocked', 0, 6)];
  const choose = (list: PickupSite[]) => outerSites(list, 8, [0, 0], new Rng(7), PICKUP_SETTINGS, (s) => s.id !== 'blocked');
  const pair = choose(sites)!;
  expect(pair).toEqual(choose([...sites].reverse()));
  expect(pair).toHaveLength(2);
  expect(pair.every(({ point }) => Math.hypot(...point) > 0.8 * 8)).toBe(true);
  expect(new Set(pair.map((s) => s.block)).size).toBe(2);
  expect(choose(sites.slice(0, 1))).toBeNull();
});
