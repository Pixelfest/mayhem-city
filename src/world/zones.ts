/**
 * Zones: how far from the middle of the town something lies, as a band. Buildings choose their
 * type by it and street trees grow in some of them. No three.js.
 */
import type { Rng } from '../core/rng';
import { mergeSettings } from '../core/settings';

export const ZONES = ['core', 'inner', 'outskirts'] as const;
export type Zone = (typeof ZONES)[number];

export const ZONE_SETTINGS = {
  /** Where each band ends, as a share of the town's radius (the outskirts run to the edge). */
  core: 0.3,
  inner: 0.6,
  /** Band edges move by up to this share per lot, so the bands mix where they meet. */
  blend: 0.08,
};

export type ZoneSettings = typeof ZONE_SETTINGS;

/** The band a spot lies in. `rng` (one per lot) blurs the edges; without it they are sharp. */
export function zoneAt(x: number, z: number, radius: number, settings: ZoneSettings = ZONE_SETTINGS, rng?: Rng): Zone {
  const r = (radius > 0 ? Math.hypot(x, z) / radius : 1) + (rng ? rng.range(-settings.blend, settings.blend) : 0);
  return r < settings.core ? 'core' : r < settings.inner ? 'inner' : 'outskirts';
}

/** The zone settings for this city: the defaults with the city file's `settings.zones` merged in. */
export function zoneSettings(city: { settings?: Record<string, unknown> }): ZoneSettings {
  return mergeSettings(ZONE_SETTINGS, city.settings?.zones, 'settings.zones');
}
