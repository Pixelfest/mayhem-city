/**
 * The weapons' numbers. A city file can change them with `settings.pistol`, `settings.rifle` and
 * `settings.launcher`.
 */
import { mergeSettings } from '../core/settings';
import type { Gun } from '../people/damage';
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

/** A gun that fires bullets: the Beretta 92F (`pistol`) or the AK-47 (`rifle`). */
export interface GunSettings {
  /** Shown in the HUD. */
  name: string;
  /** Rounds in a full magazine. */
  magazine: number;
  /** Shortest time between two shots (s). */
  interval: number;
  /** Seconds to change the magazine. */
  reload: number;
  /** The bullet leaves at this speed (m/s), as the real round; no air drag. */
  bulletSpeed: number;
  /** Fires for as long as the trigger is held (with the mouse captured). */
  automatic: boolean;
  /**
   * How far a shot may go off the aim, in degrees: none for the first, `perShot` more for each
   * shot after it up to `max`, and none again once `recover` seconds pass without a shot.
   */
  spread: { perShot: number; max: number; recover: number };
  /** How far the crosshair looks for something to aim at (m). */
  aimRange: number;
}

export const GUN_SETTINGS: Record<Gun, GunSettings> = {
  pistol: {
    name: 'Beretta 92F',
    magazine: 15,
    interval: 0.12,
    reload: 1.6,
    bulletSpeed: 375,
    automatic: false,
    spread: { perShot: 0, max: 0, recover: 0.3 },
    aimRange: 300,
  },
  rifle: {
    name: 'AK-47',
    magazine: 30,
    interval: 0.1,
    reload: 2.5,
    bulletSpeed: 715,
    automatic: true,
    spread: { perShot: 0.4, max: 3, recover: 0.3 },
    aimRange: 300,
  },
};

export const gunSettings = (city: { settings?: Record<string, unknown> }, gun: Gun): GunSettings => mergeSettings(GUN_SETTINGS[gun], city.settings?.[gun], `settings.${gun}`);
