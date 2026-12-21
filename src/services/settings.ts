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

export const AMBULANCE_SETTINGS = {
  /** Metres from the lane centre to the patient in the street exercise. */
  sidewalk: 4,
  /** Walking speed in m/s, lateral clearance and spacing from the bed centre in metres. */
  speed: 1.5, clearance: 0.9, handle: 1.2,
  /** Bed dimensions and carrying height in metres. */
  length: 2, width: 0.65, thickness: 0.1, height: 0.82,
  /** Seconds between attempts to find a route. */
  retry: 1,
  /** Movement that invalidates a walking route, and pickup reach in metres. */
  replan: 1, reach: 0.45,
  /** Maximum walking distance to a pickup and clearance above ground for obstacles (m). */
  walkRange: 32, obstacleHeight: 0.9,
  /** Time before reconsidering a blocked stop (s). */
  blocked: 4,
  /** A nearby explosion destroys the deployed stretcher within this radius (m). */
  bedBlast: 3,
  /** Seconds an injured person flees before agreeing on a pickup spot; no van leaves earlier. */
  pickupDelay: 15,
  uniform: { shirt: PALETTE.ambulance.stripe, pants: PALETTE.police.trousers, cap: PALETTE.plaster.white },
};
