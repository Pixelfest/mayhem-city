/**
 * The incident register (`registry.ts`): how far around each incident, and around the player, the
 * town counts as active, and how long an incident without an owner to close it lasts. Starting
 * values: the design of phase 4 (simulation LOD, docs/plans/archive/PERFORMANCE-LOG.md) tunes them.
 */
export const INCIDENT_SETTINGS = {
  /** Cells within this distance (m) of the player are active. */
  playerRadius: 96,
  /** Reach of each kind (m). An explosion's comes from the blast itself (its widest effect × scale). */
  radius: { fire: 15, shots: 25, crash: 15, service: 25, flee: 25 },
  /**
   * Seconds an incident lasts after its last report. An explosion: after its wave and its rubble
   * have come to rest. Fires and service runs have none: their owner closes them.
   */
  hold: { explosion: 2, shots: 4, crash: 5 },
  /** A new shot, or a new crash by the same car, this close (m) to an open one extends that one. */
  join: { shots: 15, crash: 10 },
  /**
   * Simulation LOD: a level per cell, worked out from the active cells at the end of each step.
   * Level 0 (full): the active cells. Level 1 (edge): within `ring` cells of one on level 0, also
   * diagonally. Level 2 (far): the rest. Agents act less often the higher their cell's level (each
   * module's settings say how often). `on: false` (or `?simLod=0`): every cell on level 0, so
   * everyone acts every step.
   */
  levels: { on: true, ring: 1 },
};

export type IncidentSettings = typeof INCIDENT_SETTINGS;
