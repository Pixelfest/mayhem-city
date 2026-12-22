/**
 * Car settings: the shape of every car model, in metres, and how cars are coloured. A model is
 * described by its parts (overhangs, wheelbase, tyres, side profile), so its overall length
 * always adds up: `frontOverhang + wheelbase + rearOverhang`. A city file can change any of it
 * with `settings.cars`.
 *
 * The side profile is measured from the front of the front bumper (x = 0, growing to the rear)
 * and from the ground (y). Every model sits on real-world figures for its class (see docs/cars.md).
 */
import type { CarClass, CarPaint, CarStyle } from '../core/city';
import { PALETTE } from '../world/palette';

export interface CarDesign {
  /** Name on the options sign. */
  label: string;
  /** Front bumper to front axle, axle to axle, rear axle to rear bumper (m). Their sum is the length. */
  frontOverhang: number;
  wheelbase: number;
  rearOverhang: number;
  /** Body width without mirrors, and roof height (m). */
  width: number;
  height: number;
  /** Tyre radius and width, and the height of the sills above the road (m). */
  tyreRadius: number;
  tyreWidth: number;
  clearance: number;
  /** Top of the nose, where the bonnet starts (m). */
  noseHeight: number;
  /** Foot of the windscreen [x, y]. */
  cowl: [number, number];
  /** Top of the windscreen [x, y] when the roof rises again behind it (high-roof vans). */
  brow?: [number, number];
  /** Where the flat roof starts and ends (x). */
  roofFront: number;
  roofRear: number;
  /** Foot of the rear window [x, y]: the boot lid of a saloon, the tailgate of an MPV, the cab's back of a pickup. */
  deck: [number, number];
  /** Top of the rear face, at the back (m). */
  tailHeight: number;
  /** Bottom of the side windows (m). */
  belt: number;
  /** Top of the side windows (m); default the roof. */
  glassTop?: number;
  /** Side windows end here (x); behind it the side is solid (the C pillar, a panel van's load space). */
  glassTo: number;
  /** Pillars between the side windows: [x of the middle, width] (m). */
  pillars: [number, number][];
  /** How far each side leans in from the belt to the roof (m). */
  tumblehome: number;
  /** An open load bed behind the cab: walls up to `rail` (m), floor at `deck`'s height. */
  bed?: { rail: number };
  /** Rear lights from `low` to `high` (m), `width` wide at each corner (m). */
  rearLights: { low: number; high: number; width: number };
  /** Two rear windows side by side (van doors) instead of one. */
  splitRear?: boolean;
  roofRails?: boolean;
  /** Service livery and optional protected door panels. */
  police?: boolean;
  ambulance?: boolean;
  fireEngine?: boolean;
  reinforced?: boolean;
  /** Where the roof light bar sits, from the front bumper (m); default the middle of the roof. Far forward on a van or truck, over the cab. */
  barAt?: number;
  /** Black plastic along the sills, between the wheels. */
  cladding?: boolean;
  /** Wheel arches: half octagons (`round`) or cut square with slanted corners (`square`). */
  arches?: 'round' | 'square';
  /** One thin light strip across the whole front instead of two headlights and a grille. */
  lightBar?: boolean;
  /** Bare stainless steel instead of paint: one of `steel`'s tones. */
  steel?: boolean;
  /** Bumpers in body colour, else black trim. */
  paintedBumpers: boolean;
}

/** Five saloons: notchback, fastback, long wheelbase, compact, upright (taxi-like). */
const SEDANS = {
  'sedan-notchback': {
    label: 'S1 · notchback',
    frontOverhang: 0.9, wheelbase: 2.75, rearOverhang: 1.0, width: 1.8, height: 1.45,
    tyreRadius: 0.32, tyreWidth: 0.215, clearance: 0.15,
    noseHeight: 0.78, cowl: [1.85, 0.94], roofFront: 2.55, roofRear: 3.5, deck: [4.05, 1.0], tailHeight: 0.98,
    belt: 0.97, glassTo: 3.9, pillars: [[2.95, 0.1]], tumblehome: 0.12,
    rearLights: { low: 0.78, high: 0.93, width: 0.36 }, paintedBumpers: true,
  },
  'sedan-fastback': {
    label: 'S2 · fastback',
    frontOverhang: 0.92, wheelbase: 2.8, rearOverhang: 1.0, width: 1.83, height: 1.42,
    tyreRadius: 0.33, tyreWidth: 0.225, clearance: 0.14,
    noseHeight: 0.74, cowl: [1.85, 0.92], roofFront: 2.6, roofRear: 3.25, deck: [4.5, 1.0], tailHeight: 0.98,
    belt: 0.95, glassTo: 3.95, pillars: [[3.05, 0.09]], tumblehome: 0.13,
    rearLights: { low: 0.8, high: 0.92, width: 0.5 }, paintedBumpers: true,
  },
  'sedan-long': {
    label: 'S3 · long',
    frontOverhang: 0.9, wheelbase: 2.85, rearOverhang: 1.15, width: 1.85, height: 1.48,
    tyreRadius: 0.335, tyreWidth: 0.225, clearance: 0.15,
    noseHeight: 0.8, cowl: [2.0, 0.97], roofFront: 2.65, roofRear: 3.8, deck: [4.3, 1.03], tailHeight: 1.01,
    belt: 1.0, glassTo: 4.0, pillars: [[3.1, 0.1], [3.75, 0.08]], tumblehome: 0.12,
    rearLights: { low: 0.8, high: 0.95, width: 0.4 }, paintedBumpers: true,
  },
  'sedan-compact': {
    label: 'S4 · compact',
    frontOverhang: 0.85, wheelbase: 2.65, rearOverhang: 0.9, width: 1.76, height: 1.46,
    tyreRadius: 0.315, tyreWidth: 0.205, clearance: 0.15,
    noseHeight: 0.78, cowl: [1.7, 0.94], roofFront: 2.3, roofRear: 3.25, deck: [3.75, 0.99], tailHeight: 0.97,
    belt: 0.96, glassTo: 3.6, pillars: [[2.68, 0.1]], tumblehome: 0.11,
    rearLights: { low: 0.78, high: 0.92, width: 0.32 }, paintedBumpers: true,
  },
  'sedan-upright': {
    label: 'S5 · upright',
    frontOverhang: 0.88, wheelbase: 2.75, rearOverhang: 0.97, width: 1.78, height: 1.5,
    tyreRadius: 0.32, tyreWidth: 0.205, clearance: 0.16,
    noseHeight: 0.82, cowl: [1.75, 0.96], roofFront: 2.3, roofRear: 3.65, deck: [4.0, 1.0], tailHeight: 0.99,
    belt: 0.98, glassTo: 3.75, pillars: [[2.85, 0.11], [3.45, 0.08]], tumblehome: 0.08,
    rearLights: { low: 0.72, high: 0.94, width: 0.3 }, paintedBumpers: false,
  },
} satisfies Record<string, CarDesign>;

/** Five people carriers: compact, tall box, long with sliding doors, sloped nose, seven-seater. */
const MPVS = {
  'mpv-compact': {
    label: 'M1 · compact',
    frontOverhang: 0.88, wheelbase: 2.72, rearOverhang: 0.85, width: 1.82, height: 1.63,
    tyreRadius: 0.335, tyreWidth: 0.205, clearance: 0.16,
    noseHeight: 0.85, cowl: [1.45, 0.99], roofFront: 2.15, roofRear: 4.2, deck: [4.37, 1.02], tailHeight: 0.98,
    belt: 1.0, glassTo: 4.15, pillars: [[2.3, 0.1], [3.5, 0.09]], tumblehome: 0.1,
    rearLights: { low: 0.78, high: 1.12, width: 0.2 }, paintedBumpers: true,
  },
  'mpv-tallbox': {
    label: 'M2 · tall box',
    frontOverhang: 0.8, wheelbase: 2.78, rearOverhang: 0.92, width: 1.86, height: 1.82,
    tyreRadius: 0.33, tyreWidth: 0.205, clearance: 0.17,
    noseHeight: 0.95, cowl: [1.3, 1.07], roofFront: 1.85, roofRear: 4.4, deck: [4.42, 1.05], tailHeight: 1.0,
    belt: 1.05, glassTo: 4.32, pillars: [[2.05, 0.1], [3.4, 0.1]], tumblehome: 0.05,
    rearLights: { low: 0.6, high: 1.25, width: 0.14 }, roofRails: true, paintedBumpers: false,
  },
  'mpv-long': {
    label: 'M3 · long',
    frontOverhang: 0.92, wheelbase: 3.0, rearOverhang: 0.98, width: 1.9, height: 1.75,
    tyreRadius: 0.345, tyreWidth: 0.215, clearance: 0.16,
    noseHeight: 0.88, cowl: [1.45, 1.01], roofFront: 2.2, roofRear: 4.7, deck: [4.82, 1.03], tailHeight: 1.0,
    belt: 1.03, glassTo: 4.65, pillars: [[2.3, 0.1], [3.55, 0.1]], tumblehome: 0.08,
    rearLights: { low: 0.75, high: 1.25, width: 0.18 }, paintedBumpers: true,
  },
  'mpv-slopednose': {
    label: 'M4 · sloped nose',
    frontOverhang: 0.95, wheelbase: 2.9, rearOverhang: 0.85, width: 1.86, height: 1.72,
    tyreRadius: 0.335, tyreWidth: 0.215, clearance: 0.16,
    noseHeight: 0.8, cowl: [1.1, 0.97], roofFront: 2.1, roofRear: 4.5, deck: [4.62, 1.0], tailHeight: 0.97,
    belt: 0.99, glassTo: 4.45, pillars: [[1.6, 0.08], [2.4, 0.09], [3.5, 0.09]], tumblehome: 0.1,
    rearLights: { low: 0.8, high: 1.2, width: 0.18 }, paintedBumpers: true,
  },
  'mpv-seven': {
    label: 'M5 · seven seats',
    frontOverhang: 0.9, wheelbase: 2.95, rearOverhang: 1.15, width: 1.88, height: 1.7,
    tyreRadius: 0.35, tyreWidth: 0.225, clearance: 0.19,
    noseHeight: 0.9, cowl: [1.65, 1.03], roofFront: 2.3, roofRear: 4.8, deck: [4.92, 1.06], tailHeight: 1.02,
    belt: 1.04, glassTo: 4.75, pillars: [[2.45, 0.1], [3.6, 0.1], [4.3, 0.1]], tumblehome: 0.09,
    rearLights: { low: 0.85, high: 1.1, width: 0.3 }, roofRails: true, cladding: true, paintedBumpers: true,
  },
} satisfies Record<string, CarDesign>;

/**
 * Four pickups: single cab with a long bed, double cab with a short one, a big extended cab, and a
 * wedge: flat panels, one straight line from the nose up to a roof peak and one down to the tail
 * over a covered bed, square arches, light bars.
 */
const PICKUPS = {
  'pickup-single': {
    label: 'P1 · single cab',
    frontOverhang: 0.9, wheelbase: 3.2, rearOverhang: 1.25, width: 1.86, height: 1.8,
    tyreRadius: 0.39, tyreWidth: 0.245, clearance: 0.23,
    noseHeight: 1.08, cowl: [1.75, 1.2], roofFront: 2.3, roofRear: 2.95, deck: [3.05, 0.92], tailHeight: 0.92,
    belt: 1.22, glassTo: 3.0, pillars: [], tumblehome: 0.1, bed: { rail: 1.22 },
    rearLights: { low: 0.72, high: 1.15, width: 0.12 }, paintedBumpers: false,
  },
  'pickup-double': {
    label: 'P2 · double cab',
    frontOverhang: 0.92, wheelbase: 3.22, rearOverhang: 1.26, width: 1.88, height: 1.82,
    tyreRadius: 0.39, tyreWidth: 0.255, clearance: 0.23,
    noseHeight: 1.08, cowl: [1.8, 1.2], roofFront: 2.35, roofRear: 3.7, deck: [3.8, 0.9], tailHeight: 0.9,
    belt: 1.2, glassTo: 3.75, pillars: [[2.95, 0.1]], tumblehome: 0.1, bed: { rail: 1.2 },
    rearLights: { low: 0.7, high: 1.13, width: 0.12 }, cladding: true, paintedBumpers: false,
  },
  'pickup-extended': {
    label: 'P3 · extended cab',
    frontOverhang: 0.98, wheelbase: 3.55, rearOverhang: 1.32, width: 2.02, height: 1.92,
    tyreRadius: 0.4, tyreWidth: 0.27, clearance: 0.24,
    noseHeight: 1.18, cowl: [1.95, 1.28], roofFront: 2.55, roofRear: 3.55, deck: [3.65, 0.95], tailHeight: 0.95,
    belt: 1.3, glassTo: 3.6, pillars: [[3.05, 0.09]], tumblehome: 0.09, bed: { rail: 1.3 },
    rearLights: { low: 0.75, high: 1.22, width: 0.12 }, paintedBumpers: false,
  },
  'pickup-wedge': {
    label: 'P4 · wedge',
    frontOverhang: 0.95, wheelbase: 3.6, rearOverhang: 1.13, width: 2.03, height: 1.9,
    tyreRadius: 0.4, tyreWidth: 0.275, clearance: 0.3,
    // Nose, windscreen foot and roof peak lie on one straight line (rise 0.335 per metre); so do
    // the peak, the rear window's foot and the tail (fall 0.266 per metre).
    noseHeight: 1.05, cowl: [1.25, 1.415], roofFront: 2.7, roofRear: 2.8, deck: [3.9, 1.607], tailHeight: 1.15,
    belt: 1.3, glassTo: 3.7, pillars: [[2.55, 0.1]], tumblehome: 0.2,
    rearLights: { low: 1.0, high: 1.07, width: 0.98 }, arches: 'square', lightBar: true, steel: true, paintedBumpers: false,
  },
} satisfies Record<string, CarDesign>;

/** Three vans: short with a low roof, long with a high roof, a minibus with windows all round. */
const VANS = {
  'van-low': {
    label: 'V1 · low roof',
    frontOverhang: 0.95, wheelbase: 3.05, rearOverhang: 1.0, width: 1.95, height: 1.98,
    tyreRadius: 0.34, tyreWidth: 0.215, clearance: 0.18,
    noseHeight: 1.0, cowl: [1.35, 1.13], roofFront: 1.95, roofRear: 4.9, deck: [4.92, 1.12], tailHeight: 1.08,
    belt: 1.12, glassTo: 2.55, pillars: [], tumblehome: 0.03,
    rearLights: { low: 0.55, high: 1.05, width: 0.14 }, splitRear: true, paintedBumpers: false,
  },
  'van-high': {
    label: 'V2 · high roof',
    frontOverhang: 0.98, wheelbase: 3.67, rearOverhang: 1.3, width: 2.02, height: 2.6,
    tyreRadius: 0.36, tyreWidth: 0.235, clearance: 0.19,
    noseHeight: 1.05, cowl: [1.4, 1.2], brow: [1.85, 2.02], roofFront: 2.4, roofRear: 5.85, deck: [5.87, 1.15], tailHeight: 1.1,
    belt: 1.2, glassTop: 2.0, glassTo: 2.75, pillars: [], tumblehome: 0.03,
    rearLights: { low: 0.55, high: 1.1, width: 0.15 }, splitRear: true, paintedBumpers: false,
  },
  'van-minibus': {
    label: 'V3 · minibus',
    frontOverhang: 0.98, wheelbase: 3.4, rearOverhang: 1.12, width: 2.0, height: 2.3,
    tyreRadius: 0.35, tyreWidth: 0.225, clearance: 0.18,
    noseHeight: 1.03, cowl: [1.4, 1.17], brow: [1.85, 2.0], roofFront: 2.25, roofRear: 5.4, deck: [5.42, 1.14], tailHeight: 1.1,
    belt: 1.14, glassTop: 2.1, glassTo: 5.25, pillars: [[2.75, 0.12], [3.75, 0.1], [4.6, 0.1]], tumblehome: 0.03,
    rearLights: { low: 0.55, high: 1.1, width: 0.15 }, splitRear: true, paintedBumpers: true,
  },
} satisfies Record<string, CarDesign>;

export const CAR_SETTINGS = {
  models: {
    ...SEDANS, ...MPVS, ...PICKUPS, ...VANS,
    'sedan-police': { ...SEDANS['sedan-notchback'], label: 'Police patrol', police: true },
    'truck-fire': {
      label: 'Fire engine', fireEngine: true,
      frontOverhang: 1.25, wheelbase: 4.1, rearOverhang: 1.85, width: 2.45, height: 3.25,
      tyreRadius: 0.51, tyreWidth: 0.3, clearance: 0.27,
      noseHeight: 1.27, cowl: [0.42, 1.35], roofFront: 0.8, roofRear: 2.45, deck: [2.65, 1.42],
      tailHeight: 1.35, belt: 1.35, glassTo: 2.2, pillars: [], tumblehome: 0.06,
      rearLights: { low: 0.67, high: 1.05, width: 0.23 }, paintedBumpers: false, arches: 'square', barAt: 1.15,
    },
    'van-ambulance': { ...VANS['van-high'], label: 'Ambulance', ambulance: true, barAt: 2.7 },
    'van-police': { ...VANS['van-high'], label: 'Police response van', police: true, reinforced: true },
  } as Record<CarStyle, CarDesign>,
  fireEngine: {
    /** Equipment body and roller shutter dimensions, measured from the front bumper (m). */
    bodyFront: 2.65, bodyRearInset: 0.12, bodyBottom: 1.25, panelBottom: 1.6,
    panelTop: 2.8, shutterSeams: 7, shutterGap: 0.21, shutterBorder: 0.24,
    /** Roof fixtures (m). */
    ladderLength: 3.1, ladderWidth: 0.45, ladderRail: 0.08, rungs: 8,
    monitorAt: 0.13, monitorHeight: 0.32, monitorRadius: 0.15, barrelLength: 0.54, barrelWidth: 0.12,
    /** Garage speed and reach, full-pose sampling interval, and minimum centreline turn radius (m). */
    exitSpeed: 2, turnReach: 10, exitClearance: 0.2, checkStep: 0.5, turnRadius: 4.5,
    /** On a street too short for `turnReach` it joins the road sooner, in a tighter turn: down to this reach (m). */
    minTurnReach: 6,
    colour: PALETTE.fireEngine.paint, flash: PALETTE.fireEngine.flash,
  },
  /** Police side markings and roof bar measurements (m), shared by both service models. */
  police: {
    /** Garage exit speed, merge reach, and clearance beyond the nose (m/s, m, m). */
    exitSpeed: 2, turnReach: 4.5, exitClearance: 0.35,
    /** Sidewalk distance from the vehicle flank, and longitudinal spacing for disembarking (m). */
    footClearance: 1.75, footSpacing: 0.85,
    /** Seconds at the response site and between failed return-route attempts. */
    inspectionTime: 9, returnRetry: 1,
    stripeHeight: 0.18, badgeHeight: 0.32, badgeLength: 0.48, barWidth: 0.94,
    barDepth: 0.24, barHeight: 0.1, protectionHeight: 0.48, protectionReach: 0.085,
    /** Alternating roof light segments per simulation second. */
    flashRate: 6, flashColor: PALETTE.police.blueLight,
    stripe: PALETTE.accent.blue, badge: PALETTE.plaster.white, light: PALETTE.glass.glint,
  },
  /**
   * Real-world ranges per class (m), what every model must stay inside (tests/unit/cars.test.ts):
   * length, width, height, wheelbase, tyre diameter.
   */
  ranges: {
    sedan: { length: [4.3, 4.95], width: [1.72, 1.88], height: [1.38, 1.52], wheelbase: [2.6, 2.9], tyre: [0.6, 0.7] },
    mpv: { length: [4.3, 5.05], width: [1.78, 1.95], height: [1.58, 1.85], wheelbase: [2.65, 3.05], tyre: [0.63, 0.72] },
    pickup: { length: [5.2, 6.0], width: [1.82, 2.06], height: [1.75, 1.98], wheelbase: [3.05, 3.7], tyre: [0.75, 0.82] },
    truck: { length: [6.8, 8.5], width: [2.3, 2.55], height: [3.05, 3.6], wheelbase: [3.9, 4.8], tyre: [0.95, 1.1] },
    van: { length: [4.9, 6.1], width: [1.9, 2.07], height: [1.9, 2.75], wheelbase: [2.95, 3.75], tyre: [0.66, 0.74] },
  } as Record<CarClass, Record<'length' | 'width' | 'height' | 'wheelbase' | 'tyre', [number, number]>>,
  /**
   * How often each style is drawn for a town's cars (shares, summing to 1): saloons 45%, MPVs 35%,
   * vans 14%, pickups 6% (pickups are rare in Europe), of which the wedge 0.5%: about 1 in 200.
   */
  mix: {
    'sedan-notchback': 0.09, 'sedan-fastback': 0.09, 'sedan-long': 0.09, 'sedan-compact': 0.09, 'sedan-upright': 0.09,
    'mpv-compact': 0.07, 'mpv-tallbox': 0.07, 'mpv-long': 0.07, 'mpv-slopednose': 0.07, 'mpv-seven': 0.07,
    'van-low': 0.0467, 'van-high': 0.0467, 'van-minibus': 0.0466,
    'pickup-single': 0.0183, 'pickup-double': 0.0184, 'pickup-extended': 0.0183, 'pickup-wedge': 0.005,
    'sedan-police': 0, 'van-police': 0, 'van-ambulance': 0, 'truck-fire': 0,
  } as Record<CarStyle, number>,
  /** Paint colours by name (the city file names one), and how often each is picked (shares). */
  paints: { ...PALETTE.car.paint } as Record<CarPaint, number>,
  paintMix: {
    darkGrey: 0.16, grey: 0.12, white: 0.2, black: 0.18, silver: 0.12, darkBlue: 0.07, blue: 0.03,
    red: 0.06, green: 0.02, brown: 0.02, yellow: 0.01, orange: 0.01,
  } as Record<CarPaint, number>,
  /** Share of vans that are white (the rest follow `paintMix`). */
  vanWhite: 0.5,
  /** Tones of bare steel (designs with `steel`). */
  steel: [PALETTE.car.steel.brushed, PALETTE.car.steel.dark],
  colours: {
    /** A car burnt out by a nuke: its paint, and its wheels. */
    burnt: PALETTE.burnt.side,
    charred: PALETTE.burnt.hollow,
    tyre: PALETTE.car.tyre,
    rim: PALETTE.car.rim,
    trim: PALETTE.car.trim,
    well: PALETTE.car.well,
    glass: PALETTE.glass.glass,
    headlight: PALETTE.car.headlight,
    taillight: PALETTE.car.taillight,
    indicator: PALETTE.car.indicator,
    plate: PALETTE.car.plate,
    brakeOn: PALETTE.car.brakeOn,
    indicatorOn: PALETTE.car.indicatorOn,
  },
  /**
   * What hurts a car and what it does then. A car has `health`; each bullet that hits it takes
   * `bullet[gun]` (glass and wheels take nothing), a blast takes up to `blast.power`. Below
   * `smokeBelow` the engine smokes; at 0 it catches fire. In timed profiles it blows up after `burn.time` s.
   */
  damage: {
    health: 100,
    bullet: { pistol: 3, rifle: 5 },
    /** Health below which smoke comes from under the bonnet, how much (puffs per second at 0 health), and its puffs. */
    smokeBelow: 45,
    smoke: { rate: 10, size: [0.35, 0.7] as [number, number], life: [1.5, 3] as [number, number], rise: [0.8, 1.6] as [number, number], color: PALETTE.car.smoke, spread: 0.3, drift: 0.2 },
    /** Where smoke and fire come from: the bonnet (this share of the front overhang behind the front, at the nose's height), and the middle (this share of the height). */
    bonnet: 0.8,
    middle: 0.6,
    /** On fire before it blows up: how long (s), flames and black smoke per second, their size (m) and life (s). */
    burn: {
      time: [4, 7] as [number, number],
      flames: 30,
      flameSize: [0.25, 0.6] as [number, number],
      flameLife: [0.3, 0.7] as [number, number],
      flameRise: [1.5, 3] as [number, number],
      flameColors: [PALETTE.fire.yellow, PALETTE.fire.orange, PALETTE.fire.red],
      smoke: 12,
      smokeRise: [1.5, 3] as [number, number],
      smokeSize: [0.6, 1.2] as [number, number],
      smokeLife: [2.5, 4.5] as [number, number],
      smokeColor: PALETTE.car.soot,
      /** Flames and smoke come from this share of the width and of the length, rise up to `above` m over their spot and drift `drift` m/s sideways. */
      across: 0.6,
      along: 0.3,
      above: 0.5,
      drift: 0.3,
    },
    /**
     * An explosion (a rocket, or another car blowing up) `reach` m from a car's body hurts it, the
     * closer the harder, up to `power`; within `wreck` m it blows up after `fuse` s (a chain
     * goes off car after car); within `glass` m all its windows break.
     */
    blast: { reach: 9, power: 90, wreck: 3, glass: 7, fuse: [0.2, 0.9] as [number, number] },
    /**
     * Blown up: the body breaks into `along` × `across` × `high` pieces (glass is gone), darkened
     * to `char` of their colour, thrown out at `speed` m/s with `lift` m/s upwards and `spin` rad/s; the wheels fly too.
     * Nothing is left: each piece is gone after `life` s, shrinking away over the last `fade` s.
     */
    pieces: {
      along: 4,
      across: 3,
      high: 2,
      char: 0.35,
      speed: [4, 12] as [number, number],
      lift: [4, 12] as [number, number],
      spin: 10,
      life: [1.5, 3] as [number, number],
      fade: 0.8,
    },
    /**
     * A car (fleeing: the only ones that do not stop) drives into someone: from `from` m/s they are
     * knocked down, at `kill` m/s and over they die; slower, `slowDie` of them die. Thrown `throw` m.
     * `margin`: how far round the car's box counts (m).
     */
    runOver: {
      from: 2,
      kill: 8,
      slowDie: 0.25,
      margin: 0.25,
      throw: [1.5, 4] as [number, number],
      limbSpeed: 2,
      calm: [10, 15] as [number, number],
      stopping: 0.5,
      blood: 30,
    },
    /** A bullet hole: radius (m). */
    holeSize: 0.035,
    colours: { hole: PALETTE.car.hole, brokenGlass: PALETTE.car.brokenGlass, shard: PALETTE.car.shard, crack: PALETTE.car.crack },
    /**
     * Breaking windows. A window that goes throws shards (a share `shards` of a building pane's per
     * m², each `shardSize` times as big; `blastShards` when a blast takes it, at most `panesPerStep`
     * panes a step with shards) and keeps jagged pieces in its frame, one per `toothWidth` m,
     * `toothLength` m long. A bullet splinters the windscreen instead: it stays in, turned `frost` of
     * the way to the crack colour, with a web of `spokes` cracks (`spokeLength` of the way to the
     * frame, `crack` m wide) and `rings` (radius, m) round the hole; at most `webs` per car.
     * `lift` (m) keeps both proud of the pane.
     */
    glass: {
      shards: 1.2,
      blastShards: 0.3,
      shardSize: 0.55,
      panesPerStep: 8,
      toothWidth: 0.11,
      toothLength: [0.03, 0.15] as [number, number],
      spokes: 11,
      spokeLength: [0.55, 1] as [number, number],
      rings: [0.08, 0.19],
      crack: 0.012,
      frost: 0.18,
      webs: 6,
      lift: 0.005,
    },
  },
  /** Indicator lights: width and height at each corner (m). */
  indicator: { width: 0.1, height: 0.07 },

  /**
   * Cars in a town (the town's lots, not hand-placed cars): how many per lot in each zone, and
   * the share of them that drive; the rest are parked, first on their own lot (driveway, then car
   * park), else in the nearest free bay within `parkingReach` (m). Cars with no space are left out.
   */
  perLot: { core: 1, inner: 1, outskirts: 1 } as Record<string, number>,
  drivingShare: 0.5,
  parkingReach: 150,
  /** Longest car that parks on a driveway (m); longer ones take a bay. */
  drivewayLength: 5,
  /** A parked car stands up to this far off the middle of its spot (m) and this far turned (degrees), so rows do not look stamped out. */
  parkJitter: { side: 0.08, turn: 1.2 },
  /** Driving cars start at least this far apart (m). */
  startGap: 15,

  /** How cars drive. Speeds in m/s, accelerations in m/s², distances in m, times in s. */
  traffic: {
    /** 50 km/h. */
    maxSpeed: 13.89,
    /** Fastest through a bend or a turn: sideways acceleration at most `turnGrip`, and never below `minTurnSpeed`. */
    turnGrip: 2,
    minTurnSpeed: 3.3,
    /** Fastest straight over a junction (about 22 km/h): nobody has the right of way for sure. */
    junctionSpeed: 6,
    /** Speeding up, braking comfortably, braking at most (an emergency). */
    accel: 2,
    brake: 3,
    emergency: 6,
    /** Time gap to the car ahead, and the gap left when standing behind it (bumper to bumper). */
    gapTime: 2,
    gapStop: 2,
    /** Room kept to a stop line and to people (m). */
    stopRoom: 0.4,
    personRoom: 2,
    /** Lane middle from the street's centre line: half the 3.25 m lane. */
    laneOffset: 1.6,
    /** Streets are cut back this far at a bend that is no junction, plus what the bend needs (m). */
    bendTrim: 2,
    /** At a junction: straight on is this many times as likely as each turn. */
    straightWeight: 2,
    /** Looking ahead for people and cars: at least, plus the braking distance (m). */
    lookAhead: 12,
    /** Decide whether to go into a junction from this far before the stop line (plus braking distance). */
    decideAt: 4,
    /** Cars this far from a junction's stop line count as arriving (they may have the right of way). */
    arriving: 15,
    /** Waiting this long with everyone else waiting too: the one who waited longest goes. */
    deadlockAfter: 1.5,
    /** Someone stands in the lane: after this long, pass them on the other side at `passSpeed` when it is clear. */
    passAfter: 5,
    passSpeed: 2.5,
    /** How far ahead the other lane must be free of oncoming cars before passing. */
    passClear: 35,
    bicyclePass: {
      /** Required side clearance to a cyclist and the edge of the carriageway (m). */
      sideRoom: 1,
      edgeRoom: 0.25,
      /** Lateral speed for moving out and back (m/s). */
      lateralSpeed: 1.6,
      /** Speed and extra time allowed to get back into the original lane. */
      speed: 10,
      returnTime: 0.6,
      /** Clearance from junctions and crossings, and range for detecting a bicycle ahead (m). */
      junctionRoom: 8,
      followRange: 24,
    },
    /** A walker who asked to cross keeps the crossing for this long (s). */
    claim: 2.5,
    /** People within this much of the road (m) beyond the kerb count as on a zebra. */
    zebraReach: 0.3,
    /** After a blast within `blastReach` (m), stop hard and stand still for `blastStop` s. */
    blastReach: 25,
    blastStop: 10,
    /**
     * A driver who is shot at, or whose car is hit, flees: for `time` s (after any blast stop),
     * up to `speed` (80 km/h) on a lane, bends `turn` times as fast as usual, speeding up at
     * `accel`; through junctions, crossings and people without stopping (still not into the car ahead).
     */
    flee: { time: 25, speed: 22.22, turn: 1.6, accel: 4 },
    /** Ambulances, police and fire engines on a call: up to `speed` (80 km/h) on a lane, bends `turn` times as fast, speeding up at `accel`. Junction rules stay. */
    service: { speed: 22.22, turn: 1.4, accel: 3 },
    /**
     * The others keep the stretch of road clear that a service vehicle needs to leave its bay or back into it: the room round it (m),
     * and how long at a time they wait for one that cannot leave because of a jam (s), before they go first for as long.
     */
    keepClear: { room: 0.3, turn: 10 },
    /** A car hit by a blast stands this long in shock before it flees (s). */
    shock: 1,
    /**
     * Simulation LOD: a driver decides (speed, right of way, junctions, people) every so many steps
     * by the level of its cell (0 full, 1 edge, 2 far; `settings.incidents.levels`), the drivers in
     * turn; everyone drives every step. Powers of two, never finer further out. Service vehicles,
     * fleeing, stunned, passing and overtaking drivers and frightened cyclists decide every step.
     */
    decideEvery: [1, 2, 4] as [number, number, number],
    /** Indicators blink at this rate (per second) and come on this far before a turn (m). */
    blink: 1.5,
    signalAhead: 30,
    /** A turn of more than this (degrees) is a turn (indicators on); less is straight on. */
    turnAngle: 30,
  },
  /**
   * Honking: a driver standing still longer than `after` s honks, and again every `every` s while
   * still standing. Only `share` of drivers do (picked by their id, so the same ones every run).
   */
  honk: { after: 7, every: 6, share: 0.4 },
  /** Shot at, a parked car's alarm goes off (the first time only). */
  alarm: true,
  /** Sides of a wheel (a low-poly cylinder), and the wheel's hub as a share of the tyre's radius. */
  wheelSides: 10,
  rimShare: 0.6,
  /** Gap between a tyre and its arch (m). */
  archGap: 0.05,
  /** Window frame: how far glass stays in from the body's edges (m). */
  frame: 0.06,
  /** Bumper height, how far it stands out from the body (m). */
  bumper: { height: 0.22, proud: 0.06 },
  /** Mirror: length, height, how far it sticks out (m). */
  mirror: { length: 0.18, height: 0.12, reach: 0.17 },
  /** Number plate (m), like a European plate. */
  plate: { width: 0.52, height: 0.11 },
  /** Headlights: width and height (m); grille width (m). */
  headlight: { width: 0.32, height: 0.12 },
  grille: 0.6,
};

export type CarSettings = typeof CAR_SETTINGS;

/** Overall length of a design: what its parts add up to. */
export const carLength = (d: CarDesign): number => d.frontOverhang + d.wheelbase + d.rearOverhang;
