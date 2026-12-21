/**
 * The fuel station that burns and blows up: a shot or blasted pump catches fire, the fire runs from
 * pump to pump, and when the last pump has gone the tanks under the forecourt let go: one huge
 * fireball, a string of secondary blasts across the lot and a column of black smoke.
 * Times are simulation seconds, sizes and distances metres.
 */
import { PALETTE } from '../world/palette';

export const FUEL_SETTINGS = {
  /** Seconds a burning pump lasts before it blows up. */
  fuse: [2.2, 3.6] as [number, number],
  /** Seconds before the next pump catches fire from one that blew up (the whole row goes in a rush). */
  chain: [0.35, 0.9] as [number, number],
  /** A pump's blast: how much bigger than a normal explosion, and how hard its pieces are thrown (m/s, up and out). */
  pump: { scale: 1.7, throw: 7, lift: 9 },
  /** Seconds of silence after the last pump, as the tanks heat up. */
  pause: 1.1,
  /** The main detonation: how much bigger than a normal explosion, how high it is centred, and how hard the whole station is thrown apart (m/s). */
  main: { scale: 5.5, height: 1.5, throw: 24, lift: 16 },
  /** Secondary blasts across the lot: how many, how much bigger than normal, how far out (m), how high (m), seconds between two (min, max). */
  secondary: { count: 9, scale: 2.2, spread: 11, height: [0.5, 7] as [number, number], gap: [0.1, 0.32] as [number, number] },
  /** The shop goes with the tanks: its own blast, a little after the main one. */
  shop: { delay: 0.5, scale: 3 },
  /** Flames on a burning pump (puffs per second, size, life, rise speed). */
  flames: { rate: 55, size: [0.35, 0.7] as [number, number], life: [0.45, 0.9] as [number, number], rise: [2.5, 4.5] as [number, number], spread: 0.25, color: PALETTE.fuelFire.flame, hot: PALETTE.fuelFire.hot },
  /** Smoke on a burning pump. */
  smoke: { rate: 16, size: [0.7, 1.4] as [number, number], life: [2, 3.6] as [number, number], rise: [2, 3.5] as [number, number], color: PALETTE.smoke.black },
  /** After the main detonation: tall jets of flame and the black column, for this long (s), how much, how wide and tall. */
  aftermath: { fire: 9, flameRate: 160, flameSize: [1.1, 2.6] as [number, number], flameLife: [0.7, 1.5] as [number, number], flameRise: [7, 13] as [number, number], radius: 6,
    smoke: 70, smokeRate: 18, smokeSize: [3, 6] as [number, number], smokeLife: [6, 10] as [number, number], smokeRise: [4, 7] as [number, number] },
};

export type FuelSettings = typeof FUEL_SETTINGS;
