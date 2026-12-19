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

  /**
   * What a blast does to a building (buildings/wreck.ts): parts within `radius` (m, give or take a
   * quarter) go, thrown at up to `power` m/s; further out they crack.
   */
  hole: { radius: 1.1, power: 7 },

  /** Parts of buildings landing: dust where they land hard, and who is under them. */
  collapse: {
    /** Dust for at most this many landings per step, of those faster (m/s) or bigger (m) than this. */
    dustPerStep: 3,
    dustFrom: 4,
    dustSize: 2.5,
    dustPuffs: 3,
    dustSize2: [0.8, 1.6] as [number, number],
    dustLife: [2.5, 4.5] as [number, number],
    dustColor: P.smoke.dust,
    /** A part landing at least this fast (m/s), or a section this big (m), crushes who is under it. */
    crushSpeed: 5,
    crushSize: 4,
  },

  /** The scorch mark on the ground: radius (m). */
  scorch: { radius: 1.8, color: P.burnt.scorch },

  /** Glass shatters within this far (m); fewer shards than a shot pane, as many go at once. */
  glass: { radius: 12.5, density: 0.25 },
  /** Bushes within this far (m) are blown away; trees within `leaves` lose leaves. */
  /**
   * Plants, by how far (m) they are from the blast: bushes are blown away within `bushes`, trees
   * felled within `fell`, crowns catch fire within `burn` (foliage settings say how they burn),
   * trees lose some leaves within `leaves`.
   */
  groundFire: {
    /** Flames per source per second, with smoke rising from some of them. */
    rate: 3, smokeShare: 0.35,
    /** Origin spread, upward speed, size and life of the ground-fire particles. */
    spread: 0.28, rise: 1.6, flameSize: 0.48, flameLife: 1.1,
    smokeSize: 0.65, smokeLife: 2.8,
    flameColor: P.fire.orange, smokeColor: P.smoke.dark,
  },
  plants: {
    bushes: 3,
    fell: 3,
    burn: 8,
    leaves: 10,
    leavesPerTree: 40,
    leafBits: [P.foliage.dark, P.foliage.mid, P.foliage.light],
    /** Size (m), speed (m/s) and seconds of a leaf blown off. */
    leafSize: [0.1, 0.2] as [number, number],
    leafSpeed: [1, 4] as [number, number],
    leafLife: [0.8, 2.5] as [number, number],
    /**
     * A felled tree: its pieces are thrown at up to `throw` m/s (and `lift` up), and loose leaves
     * come down: `fallingLeaves` of them, drifting at `leafFall` m/s, lying `leafLie` s before they go.
     */
    throw: [2, 7] as [number, number],
    lift: [1, 4] as [number, number],
    fallingLeaves: 260,
    leafFall: 0.8,
    leafLie: [6, 12] as [number, number],
    /**
     * A burning crown: flames, smoke and glowing leaves per second (at its start; fewer as it burns
     * down), their sizes (m) and seconds.
     */
    fire: {
      flames: 70,
      flameSize: [0.8, 1.8] as [number, number],
      flameLife: [0.4, 0.9] as [number, number],
      flameRise: [1.5, 3.5] as [number, number],
      colors: [P.fire.yellow, P.fire.orange, P.fire.orange, P.fire.red],
      smoke: 6,
      smokeSize: [1.2, 2.6] as [number, number],
      smokeLife: [4, 7] as [number, number],
      smokeColors: [P.smoke.dark, P.smoke.mid],
      embers: 8,
      emberColor: P.fire.orange,
    },
  },
  /** A piece landing faster than this (m/s) bounces once. */
  bounceFrom: 3,

  /** The fireball (blast/fireball.ts): balls of fire that cool to soot and become smoke. */
  fireball: {
    balls: 44,
    /** Seconds between one ball and the next appearing. */
    stagger: 0.004,
    /** Share of balls in the middle: slower, bigger, longer and hotter. */
    innerShare: 0.35,
    /** Speed out of the blast (m/s), for the middle and the rest. */
    innerSpeed: [4.5, 12] as [number, number],
    outerSpeed: [13, 28] as [number, number],
    /** How hard they brake (share of their speed lost per second, exponential). */
    brake: 4.5,
    /** Upward pull (m/s²), growing as they age. */
    lift: [16, 32] as [number, number],
    /** Width (m) at the start and at the widest, for the middle and the rest. */
    startSize: [0.45, 0.75] as [number, number],
    innerSize: [2.4, 3.6] as [number, number],
    outerSize: [1.5, 2.7] as [number, number],
    /** Seconds a ball burns. */
    life: [1.1, 2.4] as [number, number],
    /** How much the heat flickers (share of white-hot). */
    flicker: 0.04,
    /** Hot to cold. */
    heat: P.heat as readonly number[],
    /** The black smoke a burnt-out ball becomes. */
    burnout: {
      /** Its widest, as a multiple of the ball. */
      grow: [2, 3] as [number, number],
      /** Upward speed (m/s) at first; it keeps rising with `buoyancy` (m/s²) against `drag` (per second). */
      rise: [2, 4] as [number, number],
      buoyancy: 1.2,
      drag: 0.35,
      life: [9, 15] as [number, number],
      colors: [P.smoke.black, P.smoke.black, P.smoke.dark],
    },
    /** Burning bits thrown out on arcs, with smoke behind them. */
    embers: {
      count: 8,
      /** Speed sideways and upwards (m/s), and extra out of what was hit. */
      speed: [4, 10] as [number, number],
      lift: [6, 14] as [number, number],
      out: 4,
      /** Share of the speed lost per second, and the most seconds one flies. */
      drag: 0.3,
      time: 3,
      /** The flame on them: size (m), seconds, colours. */
      flame: [0.2, 0.4] as [number, number],
      flameLife: [0.12, 0.25] as [number, number],
      colors: [P.fire.yellow, P.fire.orange, P.fire.orange, P.fire.red],
      /** A puff of smoke every so many seconds: its size (m), seconds, rise (m/s) and colour. */
      smokeEvery: 0.025,
      smokeSize: [0.25, 0.45] as [number, number],
      smokeLife: [1, 2] as [number, number],
      smokeRise: 0.8,
      smokeColor: P.smoke.mid,
      /** Sparks where one lands. */
      landSparks: 6,
    },
    /** The column of smoke the spot sends up after the flash. */
    column: {
      /** Seconds after the flash it starts, and seconds it lasts. */
      after: 0.25,
      time: 1.2,
      /** Puffs per second at first and at the end. */
      rate: 30,
      rateEnd: 6,
      /** How far (m) from the middle a puff starts, its widest (m), seconds. */
      spread: 1.6,
      size: [4, 7] as [number, number],
      life: [12, 20] as [number, number],
      rise: [6, 10] as [number, number],
      buoyancy: 1.2,
      drag: 0.35,
      colors: [P.smoke.black, P.smoke.dark, P.smoke.dark, P.smoke.mid],
    },
  },
  /** Sparks: how many, speed (m/s), size (m), seconds, colour. */
  sparks: {
    count: 40,
    speed: [8, 20] as [number, number],
    size: [0.07, 0.15] as [number, number],
    life: [0.4, 1] as [number, number],
    color: P.fire.yellow,
  },
  /**
   * The ring of dust that rolls out over the ground (when the blast is within `height` m of it):
   * puffs, how far (m) they roll, their widest (m), how flat (height to width), seconds.
   */
  dust: { puffs: 30, height: 3, radius: 7, size: [1.6, 2.8] as [number, number], squash: 0.55, life: [2, 3.2] as [number, number], color: P.smoke.dust },
  /**
   * The flash: strength, reach (m), and how it fades: a bright spike gone in `spike` s, and a glow
   * of the fireball (`glow`, share of the strength) fading over `time` s. It rises with the fire.
   */
  flash: { intensity: 400, distance: 35, spike: 0.18, glow: 0.4, time: 1.6, rise: 3, color: P.fire.yellow },
  /** The camera shake: strength (radians) at the blast, gone beyond `range` m, lasting `time` s. */
  shake: { angle: 0.05, range: 45, time: 0.7 },
};

export type BlastSettings = typeof BLAST_SETTINGS;

export const blastSettings = (city: { settings?: Record<string, unknown> }): BlastSettings => mergeSettings(BLAST_SETTINGS, city.settings?.blast, 'settings.blast');
