/**
 * Road and lot settings. Street widths per road type are part of the city file format
 * (`ROAD_TYPES` in core/roads.ts); everything else about streets and lots is here.
 */
import { PALETTE } from '../palette';

export const ROAD_SETTINGS = {
  /** How high sidewalks and lots lie above the road, in metres. */
  kerbHeight: 0.12,
  /** Layers lie at least a centimetre apart (no polygonOffset, see docs/town.md). */
  asphaltY: 0.02,
  markY: 0.032,
  /** Length of a zebra crossing along the street, metres. */
  zebraLength: 3,
  /** Distance between the starts of two centre-line dashes, and the dash length. */
  dashEvery: 6,
  dashLength: 3,
  bicycle: {
    /** Track width and paved buffer per direction, in metres. */
    width: 1.8,
    buffer: 0.65,
    /** Minimum length before reserving space for tracks and junction transitions. */
    minLength: 36,
    /** Beyond this corner angle, a change in kerb width would need a long taper. */
    maxCornerAngle: 155,
  },
  lots: {
    /** Lot size relative to `lotArea`: `near + (far - near) * distance from the centre`. */
    sizeNear: 0.55,
    sizeFar: 1.45,
    /** Distance (m) at which lots reach `sizeFar`. */
    farDistance: 185,
    /** Random spread of the lot size per block. */
    spread: [0.7, 1.4] as [number, number],
    /** Where along a lot a cut is made (fraction of its length). */
    cutAt: [0.42, 0.58] as [number, number],
    /** A lot is only cut when it is this many times the target size. */
    cutAbove: 1.5,
    /** Smallest street frontage (m), area (m²) and short side (m) a lot may have. */
    minFrontage: 8,
    minArea: 120,
    minWidth: 9,
    /** How much smaller a lot's ground is drawn than its piece, so the boundaries show (m). */
    drawInset: 0.2,
  },
  colors: {
    asphalt: PALETTE.ground.asphalt,
    bicycle: PALETTE.bicycle.track,
    mark: PALETTE.ground.mark,
    sidewalk: 0xb9b6ac,
    kerb: 0x8f8c84,
    edge: 0x77705f,
    park: 0x6f9c48,
    square: 0xcdbb93,
    lots: [0xc7b79a, 0xbcae95, 0xc2a58a, 0xb3a58c],
  },
};
