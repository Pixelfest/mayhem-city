export const FIRE_SETTINGS = {
  /** Initial strength of a newly ignited car. */
  carStrength: 1,
  /** Initial strength of other sources by type of fuel. */
  strength: { tree: 1, bush: 0.4, rubble: 0.7, ruin: 0.8, building: 1 },
  station: {
    /** Exposure before the first support fails, and between subsequent failures (strength × seconds). */
    firstFailure: 4, supportFailure: 0.4,
    /** Ignition height and the maximum distance between water impact and the burning surface (m). */
    ignitionHeight: 1.2, contactTolerance: 0.2,
  },
  response: {
    /** Fires within this distance (m) share a call, including connected chains. */
    groupRadius: 9,
    /** Maximum stream length, spacing of candidate stops and clearance from the previous stop (m). */
    range: 24, stopSpacing: 4, minimumMove: 3,
    /** Stops to sample per lane on each side of the nearest point. */
    offsets: 3,
    /** Seconds between route attempts and before changing a blocked stop. */
    retry: 0.75, blockedTime: 2,
    /**
     * How much of the search for a stop one step does (~1 ms): lanes looked at, road segments planned
     * over and vehicle poses tested against the scenery. The rest follows in the next steps.
     */
    searchPerStep: 500,
    /** Fire strength removed per second of water contact. */
    power: 0.55,
    /** Visible stream and splash dimensions, and splash motion (m, Hz). */
    streamRadius: 0.06, dropletSize: 0.11, splashRadius: 0.42, splashRate: 6,
  },
  rubble: {
    /** Maximum simultaneous sources, minimum spacing (m), and candidate selection per collapse. */
    count: 3, spacing: 1.8, candidates: 12,
    /** Highest reachable fuel above the nearby ground (m). */
    reachHeight: 2,
  },
  ruins: {
    /** Maximum sources per blast, with at most one per square of this width (m). */
    count: 8, cell: 12,
    /** Highest reachable surface above ground and minimum upward normal component. */
    reachHeight: 2.2, up: 0.75,
  },
};
