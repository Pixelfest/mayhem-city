/**
 * The rocket launcher's numbers (an RPG-7). A city file can change them with `settings.launcher`.
 * (The handgun's numbers are still in pistol.ts and magazine.ts.)
 */
import { mergeSettings } from '../core/settings';
import { PALETTE as P } from '../world/palette';

export const LAUNCHER_SETTINGS = {
  /** Seconds to load the next rocket. */
  reload: 2.2,
  /** The rocket leaves at this speed (m/s), and its motor takes it to `top`. */
  speed: 115,
  top: 295,
  acceleration: 700,
  /** How far the crosshair looks for something to aim at (m). */
  aimRange: 1000,
  /** While held, how often (s) it looks at what you aim at, to break a building up ahead of a hit. */
  aimCheck: 0.25,
  /** Seconds after which a rocket that hit nothing is gone. */
  life: 3,
  /** The smoke trail: a puff every so many metres, its size (m), seconds and rise (m/s). */
  trail: { every: 0.8, size: 0.1, life: 1, rise: 0.5, color: P.smoke.trail, from: 2.5 },
  /** Puffs of smoke out of the back when fired. */
  backblast: { puffs: 10, size: 0.35, speed: 5 },
};

export type LauncherSettings = typeof LAUNCHER_SETTINGS;

export const launcherSettings = (city: { settings?: Record<string, unknown> }): LauncherSettings => mergeSettings(LAUNCHER_SETTINGS, city.settings?.launcher, 'settings.launcher');
