import { PALETTE } from '../world/palette';

export const POLICE_SETTINGS = {
  /** Response search distance, movement speed and standing distance (m, m/s, m). */
  searchRange: 24,
  walkSpeed: 1.65,
  standOff: 7,
  /** Boarding range from the assigned sidewalk position (m). */
  boardingRoom: 0.5,
  /** Seconds between route attempts, time stationary before detouring, and nearest stops to try. */
  routeRetry: 1.5,
  detourWait: 4,
  destinationChoices: 8,
  /** Officers need a brief clear view before firing. */
  aimTime: 0.65,
  /** Weapon timing and magazine capacity on the simulation clock. */
  /** Capacities of the two assigned teams. */
  patrolUniform: { shirt: PALETTE.police.patrol, pants: PALETTE.police.trousers, cap: PALETTE.police.patrol },
  responseUniform: { shirt: PALETTE.police.response, pants: PALETTE.police.trousers, cap: PALETTE.police.response },
  patrolCrew: 2,
  responseCrew: 3,
  rifleMagazine: { magazine: 20, interval: 0.13, reload: 2.2 },
  patrolMagazine: { magazine: 8, interval: 0.5, reload: 1.7 },
  /** Trace appearance, measured in metres and simulation seconds. */
  trace: { width: 0.025, seconds: 0.065, cap: 8 },
};
