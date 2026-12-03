/**
 * Foliage settings: what trees and bushes look like, how many shapes there are, and where they
 * are planted in a town. A city file can change any of it with `settings.foliage`.
 */
import { PALETTE } from '../world/palette';

export const FOLIAGE_SETTINGS = {
  /** Leaf colours from dark to light; the top of a crown takes the lighter ones. */
  leaves: [PALETTE.foliage.dark, PALETTE.foliage.mid, PALETTE.foliage.light],
  soil: PALETTE.ground.soil,
  trunk: PALETTE.foliage.trunk,
  /** Shapes are made once per variant and shared; each plant then gets its own turn, size and tint. */
  tree: {
    variants: 6,
    /** Height of the tallest point (m). */
    height: [6, 14] as [number, number],
    /** Where the trunk forks, as a share of the height. */
    trunkShare: 0.45,
    /** Trunk radius at the foot: `base + perMetre × height` (m). */
    trunkBase: 0.11,
    trunkPerMetre: 0.008,
    /** How far a tree leans, as a fraction of its height. */
    lean: 0.06,
    branches: [2, 3] as [number, number],
    /** Branch ends: out from the fork and up, as shares of the crown radius. */
    branchReach: 0.6,
    branchRise: [0.7, 1.1] as [number, number],
    /** Extra clusters lie this far out from the crown's middle (share of its radius). */
    clusterSpread: [0.3, 0.7] as [number, number],
    /** Crown radius: `share × height`, at most `maxCrown` (m). */
    crownShare: 0.3,
    maxCrown: 4.2,
    clusters: [4, 7] as [number, number],
    /** Size of one leaf cluster as a share of the crown radius. */
    clusterSize: [0.42, 0.62] as [number, number],
    /** How far a cluster's points are pushed in and out (share of its radius), and squashed. */
    jitter: 0.22,
    squash: 0.8,
  },
  bush: {
    variants: 4,
    /** Width (radius, m). */
    width: [0.6, 1.5] as [number, number],
    clusters: [2, 4] as [number, number],
    clusterSize: [0.55, 0.75] as [number, number],
    jitter: 0.22,
    squash: 0.75,
  },
  /** Every plant is a variant turned, scaled by this and tinted by up to this much lightness. */
  scale: [0.85, 1.15] as [number, number],
  tint: 0.06,
  /** Most plants in a city (they change the world, so this is not a detail level budget). */
  maxTrees: 3000,
  maxBushes: 6000,
  /** Street trees along the sidewalks, in the core and the inner ring. */
  street: {
    zones: ['core', 'inner'] as string[],
    /**
     * Distance between trees (m), from the kerb to the trunk's middle (m), the square of soil it
     * stands in (m), and kept clear around junctions and doors (m).
     */
    spacing: [8, 12] as [number, number],
    fromKerb: 0.55,
    pit: 1,
    junctionClear: 14,
    doorClear: 3,
  },
  /** Trees and bushes per 100 m² of park block. */
  park: { trees: 0.6, bushes: 1, minGap: 3.5 },

  /**
   * A crown on fire (an explosion close by) burns away in `time` s: it chars (to `char` of its
   * colour within `charring` of the time) and shrinks to nothing. A tree keeps its trunk and
   * branches, charred to `char`; a bush is gone.
   */
  burn: { time: 10, charring: 0.3, char: 0.22 },
  /** A tree felled by a blast breaks into this many trunk pieces and crown pieces. */
  fell: { trunk: 3, crown: 9 },
};

export type FoliageSettings = typeof FOLIAGE_SETTINGS;
