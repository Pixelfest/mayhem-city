/**
 * What a nuke does and looks like. A city file can change any of it with `settings.nuke`.
 *
 * Downscaled on purpose: a real bomb of a kiloton flattens about 200 m and breaks windows out to
 * 2 km, more than the whole town. Here the radii follow the same cube-root law of the yield, at
 * about a fifth of the size, so a small bomb takes out a few blocks and the biggest the town.
 */
import { mergeSettings } from '../core/settings';
import { PALETTE as P } from '../world/palette';

export const NUKE_SETTINGS = {
  /** Seconds (game time) between dropping it and the blast. */
  countdown: 10,
  /** Bombs (and clouds) that can be up at once; a newer one pushes out the oldest. */
  most: 2,
  /** Yield (kilotonnes) offered at first, the least and the most the panel allows. */
  yield: { start: 0.5, least: 0.02, most: 8 },
  /** Ready-made yields in the panel. */
  presets: [
    { label: 'Small', kt: 0.05 },
    { label: 'Medium', kt: 0.5 },
    { label: 'Large', kt: 2 },
    { label: 'Huge', kt: 8 },
  ],
  /**
   * Radii (m) for 1 kt; they grow with the cube root of the yield. Four rings:
   * - within `vaporise` nothing is left;
   * - out to `blow` buildings are blown away as dust (motes, outward);
   * - out to `flatten` only stumps of buildings are left, burning, the rest blown away as dust,
   *   and every tree goes;
   * - out to `edge` buildings are cut down: less of each stands closer in, the rest is blown
   *   outward as dust.
   * Windows break out to `glass` × the edge; people panic out to `panic` × the edge.
   */
  perKt: { vaporise: 14, blow: 26, flatten: 44, edge: 110 },
  glass: 1.5,
  panic: 1.8,
  /**
   * The shockwave: seconds it takes to reach the edge (at least, at most, per 100 m), the pause
   * after the flash, and how fast (m/s) it goes on at least past the edge, out to the windows.
   */
  wave: { least: 1.2, most: 5, per100: 2.2, delay: 0.15, beyond: 40 },

  buildings: {
    /**
     * In the outer ring a building is cut down: it keeps at most this share of its height, less
     * closer in (`curve`: how fast it falls off), and the cut is this jagged (m up and down).
     * What is above the cut is blown away from ground zero as dust.
     */
    ruinShare: 0.8,
    curve: 0.8,
    jagged: 2.5,
    /** How fast (m/s) dust is blown at the flatten radius; less further out (`falloff` power). */
    speed: 26,
    falloff: 0.5,
    /** Extra upward speed, as a share of the outward speed. */
    lift: [0.05, 0.35] as [number, number],
    /** Out to this share of the way from the flatten radius to the edge buildings are cut down; further out they only lose their windows. */
    breakTo: 1,
    /** Buildings this much (m) beyond the edge by their middle are still looked at (big ones reach in); the wave takes one this far before it reaches its middle. */
    spare: 15,
    /** Most buildings of the inner three rings turned into bits in one step, as the wave nears them. */
    stripPerStep: 8,
    /** Most buildings worked out per step during the countdown. */
    readyPerStep: 3,
    /** Most buildings of the outer ring cut down in one step (the rest wait for the next steps). */
    perStep: 20,
    /** How dark what stands gets close in and at the edge (share of its colour kept). */
    scorch: [0.35, 0.85] as [number, number],
    /** How fast its dust goes, as a share of `speed` (at least, at most). */
    vary: [0.6, 1.25] as [number, number],
    /** Height (m) of a building whose height is not known. */
    height: 10,
    /** What is left stands in the way as its footprint up to the lowest point of the cut, at least this high (m). */
    ruinLeast: 0.5,
    /** What is left standing is drawn in square cells this big (m), so what is out of view is not drawn. */
    ruinCell: 64,
  },
  /** Windows are reached as seen from this share of the flatten radius above ground zero. */
  glassFrom: 0.25,
  /** Windows: at most this many per step shatter into shards (fewer shards than a shot pane); the rest just break. */
  glassPerStep: 25,
  glassDensity: 0.15,

  people: {
    /** Most people per step that are thrown or lose limbs (each gets a real mesh). */
    perStep: 8,
    /** Out to this share of the way from the flatten radius to the edge, people are knocked down; beyond, only panic. */
    knockdown: 0.5,
    /** Metres the dead are thrown, at least and at most. */
    throw: [3, 9] as [number, number],
    /** Those who run do so away from ground zero, this much (radians) to either side. */
    spread: 0.6,
  },

  plants: {
    /** Crowns set on fire out to this share of the edge, at most this many per bomb. */
    burn: 0.8,
    burnMost: 12,
    /** Felled trees' pieces are thrown at this share of the throw speed at the flatten radius (times a spread), this fast up (m/s), spinning this fast (rad/s). */
    throw: { speed: 0.4, spread: [0.5, 1.1] as [number, number], up: [1, 4] as [number, number], spin: 3 },
  },

  /** The mushroom cloud. Its height (m) is this many times the edge radius, at most `most`. */
  cloud: {
    height: 1.3,
    most: 300,
    /** Lumps in a cloud (fewer on low detail: at most a sixth of the detail level's particles). */
    puffs: 600,
    /** Seconds it takes to rise and to spread. */
    rise: 9,
    spread: 10,
    /** Seconds it stays, then it lifts off, drifts with the wind and thins out. */
    linger: 20,
    /** How long (s) the cap, the stem and the dust skirt stay hot. */
    hot: { cap: 8, skirt: 3 },
    /** Below this heat a lump is smoke (lit), above it fire (glowing). */
    glowFrom: 0.12,
    heat: P.heat as readonly number[],
    smoke: P.nuke.smoke as readonly number[],
    dust: P.smoke.dust,
    /**
     * The ring of smoke the shockwave raises: `lumps` lumps, each about `size` m wide per 100 m of
     * edge. Its outer edge rolls out `lag` m (for 1 kt, growing with the cube root of the yield)
     * behind the front, so the ripple runs ahead of it, until it reaches `reach` × the edge; it
     * is a band `width` × that wide. Then it fans out over `fan` s, up to `fanOut` × that further
     * out, shrinking to nothing.
     */
    ring: { lumps: 260, size: 6, lag: 16, reach: 0.7, width: 0.35, fan: 2.2, fanOut: 0.35 },
  },

  /**
   * What buildings turn into, flying on the graphics card (bits.ts). How many motes
   * there can be is the detail level's `blastBits`; flames are this share of them. How many
   * a building gives is `blastDetail` × what is here.
   */
  bits: {
    flameShare: 0.06,
    /**
     * A bomb's dust is all in the air at about the same time: when what it plans does not fit in
     * this share of the motes' buffer, fewer are written, each bigger (by 1/√(share × blastDetail),
     * within `growLeast`…`growMost`) so the cloud looks the same on every detail level.
     */
    room: 0.9,
    growLeast: 0.6,
    growMost: 3,
    /** How fast (m/s) bits fly at the vaporise radius and at the flatten radius (in between: in between), times `vary`; upward as a share of that. */
    speed: [70, 30] as [number, number],
    vary: [0.6, 1.25] as [number, number],
    lift: [0.03, 0.3] as [number, number],
    /** Sideways (m/s, either way) on top, so they spread a little. */
    scatter: 3,
    /** Motes: slowed (e^(−drag·t)), pulled down (m/s²), how they shrink away (power). */
    drag: 0.9,
    fall: 3,
    shrink: 1.4,
    /** Spin (rad/s, at most). */
    spin: 7,
    /** They glow as they go, cooling over `cool` s; how bright, and the colour. */
    cool: 0.7,
    glow: 1,
    hot: P.heat[3],
    /** Blown to dust: a mote per this many m² of the building's surface (at most `most`), each this big (m), living this long (s). */
    motes: { per: 0.55, most: 1500, size: [0.55, 0.9] as [number, number], life: [1.4, 2.6] as [number, number] },
    /**
     * Rings 3 and 4: what is above the stump or the cut goes as a cloud of dust, a mote per this
     * many m² of its parts' surface (at most `most` a building), this big (m), living this long
     * (s) but never long enough to come down to the ground. Windows above the cut go as `glass`
     * motes, `perPane` each (about `glassGoes` of the windows in reach are above it). The cut
     * through each part leans up to `lean` (m per m), so what is left is jagged chunks; where a
     * part is cut it gets a lid of broken concrete (`lid`).
     */
    dust: { per: 0.6, most: 4000, size: [0.35, 0.8] as [number, number], life: [1.6, 3.4] as [number, number], perPane: 3, glassGoes: 0.6, glass: P.glass.glass, lean: 0.3, lid: P.interior.concrete },
    /** What is left of a building in the stumps ring: this high (m, times `vary`), this much of its colour kept. */
    stump: 0.5,
    stumpVary: [0.6, 1.6] as [number, number],
    stumpDark: 0.3,
    /**
     * Fire on the stumps: a flame per this many m² of floor (at least `least`, at most `most`), this
     * big (m), rising this high (m) every `period` s, drifting `drift` m; burning `burn` s.
     */
    flames: { per: 12, least: 2, most: 24, size: [0.8, 1.9] as [number, number], rise: [3, 7] as [number, number], period: [1, 1.9] as [number, number], drift: 1.2, burn: [25, 45] as [number, number] },
  },
  /**
   * The shockwave seen as a ripple running through the picture: the ground and what stands on it
   * pushed this far (m, for 1 kt, growing with the cube root of the yield) outward in a band this
   * wide (m), a little lighter there; until it has run out to the glass radius. On its way out it
   * dies down: pushed and lit as (1 − u)^`fade` (u: how far it is to the glass radius, 0…1), its
   * band narrowing to `narrow` × its width, so it is gone without a jump at the end.
   */
  ripple: { push: 4, width: 12, light: 0.08, fade: 1.6, narrow: 0.35 },
  /**
   * The flash: the screen white for `white` s then fading over `fade` s, and the light of the
   * scene this many times brighter, falling off over `glow` s.
   */
  flash: { white: 0.08, fade: 0.6, boost: 3, glow: 0.18, afterglow: 0.25, afterTime: 3 },
  /** The shake (radians) at the blast and as the wave rolls past, lasting about `time` s. */
  shake: { angle: 0.035, time: 1.1, wave: 0.8 },
};

export type NukeSettings = typeof NUKE_SETTINGS;

export const nukeSettings = (city: { settings?: Record<string, unknown> }): NukeSettings => mergeSettings(NUKE_SETTINGS, city.settings?.nuke, 'settings.nuke');
