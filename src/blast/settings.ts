/**
 * What an explosion does and looks like. A city file can change any of it with `settings.blast`.
 */
import { mergeSettings } from '../core/settings';
import { PALETTE as P } from '../world/palette';

export const BLAST_SETTINGS = {
  /** How fast the shockwave travels (m/s). Far slower than a real one, so you see it ripple. */
  wave: 25,
  /** Walls shield from here: this far (m) out of the surface that was hit. */
  sight: 0.3,

  people: {
    /** Metres from the blast up to which each effect reaches (people/damage.ts). */
    radii: { gib: 1, dismember: 3, knockdown: 5, panic: 10 },
    /** Share of those knocked down who die; the rest lose one limb. */
    knockdownDie: 0.5,
    /** Limbs torn off when dismembered, at least and at most. */
    dismemberLimbs: [2, 3] as [number, number],
    /** Metres the dead are thrown, at least and at most. */
    throw: [0.8, 2.4] as [number, number],
    /** How much faster than a shot-off limb these fly. */
    limbSpeed: 2.2,
    /** Seconds the unhurt run before they stop, at least and at most. */
    calm: [17, 23] as [number, number],
    /** Seconds they take to stop and stand. */
    stopping: 0.5,
    /** Drops of blood sprayed out of someone caught in the blast, and hit by rubble. */
    blood: { blast: 30, rubble: 14 },
    /** Share of those who panic who run straight away from you; the rest run any way. */
    awayShare: 0.5,
  },

  /** Chunks of someone blown to pieces. */
  remains: {
    perPerson: 40,
    /** Size (m) and speed (m/s) of the chunks. */
    size: [0.07, 0.2] as [number, number],
    speed: [2, 9] as [number, number],
    /** Extra upward speed (m/s). */
    lift: [1, 6] as [number, number],
    /** The inside of a chunk. */
    inside: [P.flesh.red, P.flesh.dark],
    /** Blood splats around them, and how far out (m). */
    splats: 14,
    spread: 2,
    splatSize: [0.08, 0.3] as [number, number],
  },

  /** Pieces of wall. */
  rubble: {
    perHole: 30,
    /** Size (m), speed out of the wall (m/s) and extra upward speed. */
    size: [0.1, 0.4] as [number, number],
    speed: [1.5, 7] as [number, number],
    lift: [0, 3] as [number, number],
    /** A piece this fast (m/s) hurts who it flies into, within this distance (m). */
    hurtSpeed: 4,
    hurtReach: 0.3,
    /** Share of the height from which a hit is in the head. */
    headFrom: 0.86,
    /** Bits of soil thrown out of the ground, their size (m), speed sideways and upwards (m/s). */
    perGround: 18,
    soilSize: [0.05, 0.14] as [number, number],
    soilSpeed: [1, 5] as [number, number],
    soilLift: [2, 6] as [number, number],
  },

  /** The hole in a wall or roof. */
  hole: {
    /** Radius (m), what a repeat hit multiplies it by, and the most it gets. */
    radius: 1.25,
    grow: 1.3,
    max: 2.4,
    /** Corners of the ragged outline, and how far (share of the radius) they fall short. */
    corners: 11,
    ragged: 0.35,
    /** How deep the dark behind it goes, and how far (m) in front of the wall things break off. */
    depth: 0.7,
    reach: 1.6,
    /** Width of the scorched rim, as a share of the radius. */
    rim: 0.4,
    /** A blast on the ground this close (m) to a wall breaks the wall too. */
    nearWall: 1.5,
    colors: { hollow: P.burnt.hollow, side: P.burnt.side, scorch: P.burnt.scorch, rim: P.burnt.rim },
  },

  /** The scorch mark on the ground: radius (m). */
  scorch: { radius: 1.8, color: P.burnt.scorch },

  /** Glass shatters within this far (m); fewer shards than a shot pane, as many go at once. */
  glass: { radius: 5, density: 0.25 },
  /** Bushes within this far (m) are blown away; trees within `leaves` lose leaves. */
  plants: {
    bushes: 3,
    leaves: 5,
    leavesPerTree: 40,
    leafBits: [P.foliage.dark, P.foliage.mid, P.foliage.light],
    /** Size (m), speed (m/s) and seconds of a leaf blown off. */
    leafSize: [0.1, 0.2] as [number, number],
    leafSpeed: [1, 4] as [number, number],
    leafLife: [0.8, 2.5] as [number, number],
  },
  /** A piece landing faster than this (m/s) bounces once. */
  bounceFrom: 3,

  fireball: {
    /** Seconds it lasts, and its width (m). */
    time: 0.7,
    width: 5,
    puffs: 22,
    colors: [P.fire.white, P.fire.yellow, P.fire.orange, P.fire.orange, P.fire.red],
    sparks: 40,
    sparkSpeed: [8, 20] as [number, number],
    sparkSize: [0.07, 0.15] as [number, number],
    sparkLife: [0.4, 1] as [number, number],
  },
  smoke: {
    puffs: 26,
    /** Metres above the blast at which a puff has shrunk to nothing. */
    height: [10, 20] as [number, number],
    /** Seconds a puff lives, and its size (m). */
    life: [3, 6] as [number, number],
    size: [0.8, 2] as [number, number],
    /** Seconds after the flash at which puffs appear. */
    delay: [0.1, 0.7] as [number, number],
    colors: [P.smoke.dark, P.smoke.dark, P.smoke.mid],
  },
  /** The ring of dust the shockwave raises. */
  dust: { puffs: 36, radius: 5, size: [0.3, 0.7] as [number, number], color: P.smoke.dust },
  /** The flash: strength, reach (m) and seconds. */
  flash: { intensity: 400, distance: 30, time: 0.25, color: P.fire.yellow },
  /** The camera shake: strength (radians) at the blast, gone beyond `range` m, lasting `time` s. */
  shake: { angle: 0.05, range: 45, time: 0.7 },
};

export type BlastSettings = typeof BLAST_SETTINGS;

export const blastSettings = (city: { settings?: Record<string, unknown> }): BlastSettings => mergeSettings(BLAST_SETTINGS, city.settings?.blast, 'settings.blast');
