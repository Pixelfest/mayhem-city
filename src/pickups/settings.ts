import { mergeSettings } from '../core/settings';

export const PICKUP_SETTINGS = {
  /** Horizontal reach (m) and maximum difference in floor height (m). */
  reach: 1.25,
  heightTolerance: 0.6,
  /** Free space around a pickup and along its approach (m). */
  clearance: 0.45,
  /** Preferred radius band, as a fraction of the city radius. */
  innerRadius: 0.45,
  outerRadius: 0.8,
  /** Expand the band by this fraction on each pass. */
  radiusStep: 0.15,
  /** Separation of the outer pickups in metres and maximum cosine between their directions. */
  separation: 5,
  directionCosine: 0.5,
  /** Fractions along an edge at which to check street access. */
  accessSamples: [0.5, 0.25, 0.75],
  /** Small offsets from the centre of a public block, toward its entrances. */
  centreSamples: [0, 0.2, 0.4],
  /** Height of a player's sight line above the pavement (m). */
  eyeHeight: 1.55,
  /** Float height, amplitude (m), bob rate and spin rate (rad/s). */
  floatHeight: 0.85,
  bobHeight: 0.09,
  bobRate: 2.4,
  spin: 1.7,
  /** Ground ring radii (m) and faceting. */
  ringInner: 0.42,
  ringOuter: 0.55,
  ringSides: 8,
  /** Make the smaller pistol legible at the same distance. */
  pistolScale: 2,
};

export type PickupSettings = typeof PICKUP_SETTINGS;
export function pickupSettings(city: { settings?: Record<string, unknown> }): PickupSettings {
  const settings = mergeSettings(PICKUP_SETTINGS, city.settings?.pickups, 'settings.pickups');
  if (!Number.isFinite(settings.radiusStep) || settings.radiusStep <= 0 ||
      !Number.isFinite(settings.innerRadius) || settings.innerRadius < 0 ||
      !Number.isFinite(settings.outerRadius) || settings.outerRadius < settings.innerRadius) {
    throw new Error('settings.pickups: expected an ordered positive radius band and a positive radius step');
  }
  return settings;
}
