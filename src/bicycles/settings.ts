import { PALETTE } from '../world/palette';

export const MAX_BICYCLE_ESCAPE_SPEED = 25 / 3.6;

export const BICYCLE_SETTINGS = {
  damage: {
    /** Frame health and damage from one projectile. */
    health: 100,
    pistol: 30,
    rifle: 45,
    /** A nearby explosion disables the frame within this distance (m). */
    blastReach: 3,
    /** Time (s) and capped speed (m/s) after a hit the rider stays mounted through. */
    escapeTime: 7,
    escapeSpeed: MAX_BICYCLE_ESCAPE_SPEED,
    /** Room from the centre of the frame to place the rider on the ground. */
    dismountRoom: 0.85,
    /** Nearby ground to check for a free position, in metres. */
    dismountSearch: 2,
    dismountStep: 0.5,
    /** How long an uninjured rider keeps moving on foot after separating. */
    onFootTime: 3,
  },
  /** Overall width, including the handlebar. */
  width: 0.62,
  /** Distance between the wheel axles. */
  wheelbase: 1.08,
  /** Outside radius of each tyre. */
  wheelRadius: 0.34,
  /** Thickness of the tyre along the axle. */
  tyreWidth: 0.045,
  /** Frame tube diameter. */
  tube: 0.036,
  /** Low-poly wheel resolution. */
  wheelSides: 12,
  /** Bottom bracket, saddle and handlebar heights. */
  crankHeight: 0.29,
  saddleHeight: 0.94,
  barHeight: 1.02,
  /** Saddle distance behind the crank and bar distance ahead. */
  saddleBack: 0.19,
  barForward: 0.48,
  /** Saddle width and length. */
  saddleWidth: 0.16,
  saddleLength: 0.25,
  /** Crank arm length and metres travelled per pedal revolution. */
  crankRadius: 0.17,
  pedalTravel: 4.5,
  /** Rider joint angles for the seated cycle. A model faces -z: a limb swings forward with a positive angle. */
  hip: 0.75,
  knee: -1.1,
  pedalSwing: 0.24,
  lean: -0.23,
  shoulder: 0.9,
  elbow: 0.32,
  /** Comfortable riding speed in metres per second. */
  speed: 5,
  /** Shared colour family for the frame and tyres. */
  colour: PALETTE.bicycle,
};
