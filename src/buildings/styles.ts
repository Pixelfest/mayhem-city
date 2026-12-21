/**
 * Building styles: how a building looks and what shape it takes. A type (office, apartments, …)
 * decides where it stands on its lot; a style decides the rest, as ranges and chances that each
 * building draws from its own seed, so every building of a style is a version of it. Part of
 * `BUILDING_SETTINGS` (`settings.buildings.styles.<name>` in a city file).
 *
 * Houses follow the south of the Netherlands (Limburg and North Brabant): long farmhouses with
 * half-hipped roofs, half-timbering, marl, brick with marl bands, 1930s and post-war houses.
 */
import { PALETTE } from '../world/palette';

const P = PALETTE;

/** Weights of the shapes a building may take (they need not add up to 1). */
export interface Shapes {
  rect: number;
  L: number;
  U: number;
  court: number;
}

export type FacadeKind = 'punched' | 'curtain' | 'ribbon';
export type BalconyKind = 'slab' | 'strip' | 'french';
export type Ridge = 'long' | 'street' | 'deep';

export interface StyleSettings {
  /** Shown over the building in the `building-styles` scenario. */
  label: string;
  /** Storeys, the ground floor included: the low end at the edge of the town, the high end in the middle. */
  storeys: [number, number];
  floorHeight: number;
  groundFloorHeight: number;
  /** Depth (m, front to back) of a plain block or of one wing. */
  depth: [number, number];
  /** Narrowest it may be (m); a lot that cannot fit this gets no building of this style. */
  minWidth: number;
  /** Widest it may be along the street (m). */
  maxWidth: number;
  shapes: Shapes;
  /** Share of buildings that follow the lot's own outline instead of having square corners. */
  followLot: number;
  /** Roofs, by weight. Pitched roofs only go on plain rectangles; other shapes get a flat roof. */
  roofs: { flat: number; gable: number; hip: number; halfhip: number };
  roofPitch: [number, number];
  /** Which way a pitched roof's ridge runs: along the longer side, along the street, or from the street back (a gable to the street). */
  ridge: Ridge;
  /** How far a pitched roof reaches past the walls; on a flat roof a slab this far out instead of a parapet, 0 for a parapet (m). */
  overhang: [number, number];
  /** Half-hipped roofs: the share of the gable's height the hip at its top takes. */
  hipShare: [number, number];
  /** Chance of a chimney (pitched roofs). */
  chimney: number;
  /** Dormers on the street side of a pitched roof (fewest, most). */
  dormers: [number, number];
  walls: number[];
  trims: number[];
  roofColors: number[];
  /** Window frames. */
  frames: number[];
  /** Front doors and shutters. */
  accents: number[];
  /** `punched`: windows in a wall. `curtain`: glass between pillars and floor bands. `ribbon`: a band of glass along each storey. */
  facade: FacadeKind;
  /** Punched: bay width (one window or group of windows per bay), windows per bay sharing one frame, window width and height, sill (m). */
  bay: [number, number];
  group: [number, number];
  windowWidth: [number, number];
  windowHeight: [number, number];
  sill: number;
  /** Chance that windows are only in every other bay, swapping each storey. */
  stagger: number;
  /** Share of window columns on sides that face no street (the rest stay blank). */
  plainWindows: number;
  /** A window surround in the trim colour this wide instead of the plain frame (m, 0: none). */
  surround: number;
  /** Curtain: bays per pane. Ribbon: widest pane (m). */
  span: [number, number];
  /** Curtain and ribbon: bay width (m), pillar or fin width and depth, band (spandrel) height and depth (m). */
  pillarBay: [number, number];
  pillar: number;
  pillarDepth: number;
  band: [number, number];
  bandDepth: number;
  /** Chance of a band at every floor (punched). */
  floorBands: number;
  /** Bands of marl in a brick wall (speklagen): every this many metres (0: none). */
  stripes: [number, number];
  /** Corner pilasters this wide (m, 0: none). */
  quoins: number;
  /** A cornice along the top of the walls this deep (m, 0: none). */
  cornice: number;
  /** Chances of half-timbering, shutters beside street windows, and a bay window (erker) by the door. */
  timber: number;
  shutters: number;
  bayWindow: number;
  /** Chance of balconies, and which kind: every other bay, a strip along the storey, or a railing before a tall window. */
  balconies: number;
  balcony: BalconyKind;
  /** Chance of access galleries along the street side (galerijflat). */
  gallery: number;
  /** Chance of a tall stair window over the front door (portiekflat). */
  stairBay: number;
  /** The front door in the middle of its side, with the windows in step around it. */
  centreDoor: boolean;
}

const OFFICE: StyleSettings = {
  label: '',
  storeys: [5, 16], floorHeight: 3.6, groundFloorHeight: 4.5, depth: [14, 22], minWidth: 14, maxWidth: 48,
  shapes: { rect: 0.5, L: 0.25, U: 0.1, court: 0.15 }, followLot: 0.55,
  roofs: { flat: 1, gable: 0, hip: 0, halfhip: 0 }, roofPitch: [0, 0], ridge: 'long', overhang: [0, 0], hipShare: [0, 0], chimney: 0, dormers: [0, 0],
  walls: [P.concrete.light, P.concrete.mid, P.plaster.greyBlue], trims: [P.concrete.dark], roofColors: [P.roof.flat], frames: [P.glass.frame], accents: [P.glass.frame],
  facade: 'curtain', bay: [3.6, 3.6], group: [1, 1], windowWidth: [1.4, 1.4], windowHeight: [1.6, 1.6], sill: 0.9, stagger: 0, plainWindows: 1, surround: 0,
  span: [1, 1], pillarBay: [3, 3], pillar: 0.45, pillarDepth: 0.25, band: [0.9, 0.9], bandDepth: 0.15,
  floorBands: 0, stripes: [0, 0], quoins: 0, cornice: 0, timber: 0, shutters: 0, bayWindow: 0,
  balconies: 0, balcony: 'slab', gallery: 0, stairBay: 0, centreDoor: false,
};

const APARTMENTS: StyleSettings = {
  ...OFFICE,
  storeys: [4, 9], floorHeight: 3, groundFloorHeight: 3.3, depth: [10, 14], minWidth: 12, maxWidth: 40,
  shapes: { rect: 0.45, L: 0.25, U: 0.1, court: 0.2 }, followLot: 0.6,
  walls: [P.plaster.sand, P.plaster.cream, P.plaster.terracotta, P.plaster.greyBlue, P.brick.red, P.brick.light],
  trims: [P.plaster.cream, P.concrete.light], frames: [P.glass.frame, P.wood.white], accents: [P.accent.red, P.accent.teal, P.accent.ochre],
  facade: 'punched', balconies: 0.6, plainWindows: 0.6,
};

const SMALL: StyleSettings = {
  ...APARTMENTS,
  storeys: [2, 4], floorHeight: 3, groundFloorHeight: 3, depth: [9, 12], minWidth: 10, maxWidth: 22,
  shapes: { rect: 0.75, L: 0.25, U: 0, court: 0 }, followLot: 0.3,
  roofs: { flat: 0.5, gable: 0, hip: 0.5, halfhip: 0 }, roofPitch: [18, 26], overhang: [0.45, 0.45], chimney: 1,
  walls: [P.brick.red, P.brick.dark, P.brick.light, P.plaster.sand, P.plaster.cream],
  trims: [P.concrete.light, P.plaster.cream], roofColors: [P.roof.slate, P.roof.tiles], balconies: 0.3,
};

const HOUSE: StyleSettings = {
  ...SMALL,
  storeys: [1, 2], floorHeight: 2.9, groundFloorHeight: 3.2, depth: [7, 10], minWidth: 7, maxWidth: 11,
  shapes: { rect: 0.85, L: 0.15, U: 0, court: 0 }, followLot: 0,
  roofs: { flat: 0, gable: 0.6, hip: 0.4, halfhip: 0 }, roofPitch: [32, 42],
  walls: [P.plaster.cream, P.plaster.sand, P.plaster.terracotta, P.plaster.greyBlue, P.brick.red, P.brick.light],
  trims: [P.brick.dark, P.concrete.dark], roofColors: [P.roof.tiles, P.roof.slate], frames: [P.wood.white, P.glass.frame],
  balconies: 0, plainWindows: 0.5,
};

export const STYLES: Record<string, StyleSettings> = {
  'town-hall': {
    ...SMALL, label: 'Town Hall', facade: 'punched', centreDoor: true,
    storeys: [2, 2], groundFloorHeight: 4, floorHeight: 3.4, depth: [9, 12], minWidth: 12, maxWidth: 22,
    shapes: { rect: 1, L: 0, U: 0, court: 0 }, followLot: 0,
    roofs: { flat: 1, gable: 0, hip: 0, halfhip: 0 }, overhang: [0, 0],
    walls: [P.plaster.cream, P.brick.red, P.brick.yellow], trims: [P.stone.marl, P.concrete.light],
    roofColors: [P.roof.slate], bay: [2.4, 2.8], group: [1, 1],
    windowWidth: [1, 1.2], windowHeight: [1.6, 1.8], cornice: 0, quoins: 0, balconies: 0,
  },
  library: {
    ...SMALL, label: 'Library', facade: 'ribbon', centreDoor: true,
    storeys: [1, 1], groundFloorHeight: 4.8, depth: [8, 12], minWidth: 12, maxWidth: 20,
    shapes: { rect: 1, L: 0, U: 0, court: 0 }, followLot: 0,
    roofs: { flat: 1, gable: 0, hip: 0, halfhip: 0 }, overhang: [0, 0],
    walls: [P.brick.yellow, P.plaster.cream], trims: [P.concrete.light, P.stone.marl],
    roofColors: [P.roof.slate], bay: [2.4, 3.2], span: [2, 3.2],
    band: [2.1, 2.6], bandDepth: 0.24, cornice: 0, quoins: 0, balconies: 0,
  },
  church: {
    ...SMALL, label: 'Church', facade: 'punched', centreDoor: true,
    storeys: [1, 1], groundFloorHeight: 6.4, depth: [15, 21], minWidth: 9, maxWidth: 13,
    shapes: { rect: 1, L: 0, U: 0, court: 0 }, followLot: 0,
    roofs: { flat: 0, gable: 1, hip: 0, halfhip: 0 }, roofPitch: [38, 48], ridge: 'deep', overhang: [0, 0],
    walls: [P.stone.marl, P.brick.red, P.brick.yellow], trims: [P.stone.blue, P.concrete.light],
    roofColors: [P.roof.slate, P.roof.tiles], bay: [3, 3.6], group: [1, 1],
    windowWidth: [0.9, 1.2], windowHeight: [3.2, 3.8], sill: 1.3, cornice: 0, quoins: 0, balconies: 0,
  },
  mosque: {
    ...SMALL, label: 'Mosque', facade: 'punched', centreDoor: true,
    storeys: [1, 1], groundFloorHeight: 4.7, depth: [10, 15], minWidth: 12, maxWidth: 17,
    shapes: { rect: 1, L: 0, U: 0, court: 0 }, followLot: 0,
    roofs: { flat: 1, gable: 0, hip: 0, halfhip: 0 }, overhang: [0, 0],
    walls: [P.plaster.white, P.plaster.cream], trims: [P.stone.marl, P.concrete.light],
    roofColors: [P.accent.teal, P.accent.green], bay: [2.8, 3.4], group: [1, 1],
    windowWidth: [1.1, 1.45], windowHeight: [1.9, 2.5], sill: 0.9, cornice: 0, quoins: 0, balconies: 0,
  },
  'fuel-station': {
    ...SMALL, label: 'Fuel Station', facade: 'ribbon', centreDoor: true,
    storeys: [1, 1], groundFloorHeight: 3.5, depth: [7, 9], minWidth: 13, maxWidth: 18,
    shapes: { rect: 1, L: 0, U: 0, court: 0 }, followLot: 0,
    roofs: { flat: 1, gable: 0, hip: 0, halfhip: 0 }, overhang: [0, 0],
    walls: [P.plaster.white], trims: [P.civic.fuelRed], frames: [P.glass.frame],
    roofColors: [P.roof.flat], accents: [P.civic.fuelRed], cornice: 0, quoins: 0, balconies: 0,
  },
  windmill: {
    ...SMALL, label: 'Windmill', facade: 'punched', centreDoor: true,
    storeys: [3, 3], groundFloorHeight: 3.4, floorHeight: 3, depth: [6, 7], minWidth: 6, maxWidth: 7.5,
    shapes: { rect: 1, L: 0, U: 0, court: 0 }, followLot: 0, chimney: 0,
    roofs: { flat: 0, gable: 0, hip: 1, halfhip: 0 }, roofPitch: [38, 44], overhang: [0.25, 0.25],
    walls: [P.plaster.white, P.brick.red, P.plaster.cream], trims: [P.wood.dark, P.stone.blue],
    roofColors: [P.roof.thatch, P.roof.black], bay: [3, 3.5], windowWidth: [0.55, 0.8],
    windowHeight: [0.8, 1.15], cornice: 0, quoins: 0, balconies: 0,
  },
  'furniture-store': {
    ...SMALL, label: 'Furniture Store', facade: 'ribbon', centreDoor: true,
    storeys: [1, 1], groundFloorHeight: 9, depth: [9, 16], minWidth: 17, maxWidth: 30,
    shapes: { rect: 1, L: 0, U: 0, court: 0 }, followLot: 0,
    roofs: { flat: 1, gable: 0, hip: 0, halfhip: 0 }, overhang: [0, 0],
    walls: [P.civic.storeBlue], trims: [P.civic.storeYellow], frames: [P.glass.frame],
    roofColors: [P.roof.flat], accents: [P.civic.storeYellow], cornice: 0, quoins: 0, balconies: 0,
  },
  'fast-food': {
    ...SMALL, label: 'Corner Grill', facade: 'ribbon', centreDoor: true,
    storeys: [1, 1], groundFloorHeight: 3.6, depth: [6, 9], minWidth: 9, maxWidth: 14,
    shapes: { rect: 1, L: 0, U: 0, court: 0 }, followLot: 0,
    roofs: { flat: 1, gable: 0, hip: 0, halfhip: 0 }, overhang: [0, 0],
    walls: [P.plaster.cream, P.brick.yellow], trims: [P.concrete.dark, P.metal.dark],
    roofColors: [P.roof.flat], accents: [P.accent.red, P.accent.ochre], cornice: 0, quoins: 0, balconies: 0,
  },
  hospital: {
    ...SMALL, label: 'Hospital', facade: 'punched', centreDoor: true,
    storeys: [3, 4], groundFloorHeight: 3.8, floorHeight: 3.2, depth: [6, 8], minWidth: 16, maxWidth: 22,
    shapes: { rect: 0, L: 0, U: 1, court: 0 }, followLot: 0,
    roofs: { flat: 1, gable: 0, hip: 0, halfhip: 0 }, overhang: [0, 0],
    walls: [P.plaster.white, P.concrete.light], trims: [P.plaster.greyBlue, P.concrete.light],
    roofColors: [P.roof.flat], accents: [P.ambulance.stripe], cornice: 0, quoins: 0, balconies: 0,
  },
  'police-station': {
    ...SMALL, label: 'Police Station', facade: 'punched', centreDoor: true,
    storeys: [2, 2], groundFloorHeight: 3.8, floorHeight: 3.2, depth: [8, 12], minWidth: 16, maxWidth: 22,
    shapes: { rect: 1, L: 0, U: 0, court: 0 }, followLot: 0,
    roofs: { flat: 1, gable: 0, hip: 0, halfhip: 0 }, overhang: [0, 0],
    walls: [P.plaster.white, P.plaster.greyBlue], trims: [P.accent.blue, P.stone.blue],
    roofColors: [P.roof.flat], accents: [P.accent.blue], cornice: 0, quoins: 0, balconies: 0,
  },
  'fire-station': {
    ...SMALL, label: 'Fire Station', facade: 'punched', centreDoor: true,
    storeys: [2, 2], groundFloorHeight: 4.1, floorHeight: 3.2, depth: [8, 11], minWidth: 16, maxWidth: 22,
    shapes: { rect: 1, L: 0, U: 0, court: 0 }, followLot: 0,
    roofs: { flat: 1, gable: 0, hip: 0, halfhip: 0 }, overhang: [0, 0],
    walls: [P.brick.red, P.brick.dark], trims: [P.plaster.white, P.plaster.cream],
    roofColors: [P.roof.flat], accents: [P.fireEngine.paint], cornice: 0, quoins: 0, balconies: 0,
  },
  // ── Offices ──────────────────────────────────────────────────────────────────────────────
  /** The first office: glass between pillars, now with a pane across two bays. */
  'office-glass': { ...OFFICE, label: 'glass', span: [1, 2] },
  /** 1970s: concrete spandrels and a band of glass along every storey. */
  'office-ribbon': {
    ...OFFICE, label: 'ribbon', facade: 'ribbon', storeys: [4, 9],
    walls: [P.concrete.light, P.concrete.mid, P.plaster.white], span: [2.4, 4.5], band: [1.1, 1.5], bandDepth: 0.2, pillar: 0.4,
  },
  /** A deep concrete grid with the glass set back, wide bays. */
  'office-grid': {
    ...OFFICE, label: 'grid', storeys: [4, 10], walls: [P.concrete.light, P.concrete.mid, P.stone.marl],
    pillarBay: [4.8, 6], pillar: 0.7, pillarDepth: 0.55, band: [1, 1.3], bandDepth: 0.45,
  },
  /** Glass with tall metal fins in front, one pane across several fins. */
  'office-fins': {
    ...OFFICE, label: 'fins', storeys: [6, 14], walls: [P.metal.grey, P.metal.dark, P.concrete.light],
    pillarBay: [1.5, 1.8], pillar: 0.12, pillarDepth: 0.6, band: [0.35, 0.5], bandDepth: 0.08, span: [2, 3],
  },
  /** 1990s brick office: windows in pairs, a band at every floor. */
  'office-brick': {
    ...OFFICE, label: 'brick', facade: 'punched', storeys: [3, 7], floorHeight: 3.5, groundFloorHeight: 4,
    walls: [P.brick.red, P.brick.brown, P.brick.yellow], trims: [P.concrete.light, P.stone.blue], frames: [P.glass.frame, P.metal.grey],
    bay: [4.2, 5], group: [2, 2], windowWidth: [1, 1.2], windowHeight: [1.7, 2], floorBands: 0.6, plainWindows: 0.4, cornice: 0.35,
  },
  /** A slim glass tower with dark spandrels. */
  'office-tower': {
    ...OFFICE, label: 'tower', storeys: [12, 18], maxWidth: 30, depth: [18, 24], shapes: { rect: 1, L: 0, U: 0, court: 0 }, followLot: 0.2,
    walls: [P.glass.frame, P.metal.dark], pillarBay: [3.6, 4.5], pillar: 0.25, pillarDepth: 0.2, band: [1, 1.2], bandDepth: 0.1, span: [2, 2],
  },
  /** Tall narrow windows between wall piers. */
  'office-piers': {
    ...OFFICE, label: 'piers', facade: 'punched', storeys: [4, 8], walls: [P.plaster.white, P.concrete.light, P.stone.marl],
    trims: [P.concrete.mid], frames: [P.metal.dark], bay: [2.8, 3.4], windowWidth: [0.9, 1.1], windowHeight: [2.4, 2.7], sill: 0.5, plainWindows: 0.3,
  },
  /** A low pavilion: glass ribbons under a wide roof slab. */
  'office-pavilion': {
    ...OFFICE, label: 'pavilion', facade: 'ribbon', storeys: [2, 3], groundFloorHeight: 4, depth: [16, 22],
    shapes: { rect: 0.7, L: 0.3, U: 0, court: 0 }, walls: [P.plaster.white, P.concrete.light], overhang: [1.2, 2], span: [3, 5], band: [0.7, 0.9], bandDepth: 0.12,
  },
  /** Windows in every other bay, swapping each storey: a checkerboard. */
  'office-checker': {
    ...OFFICE, label: 'checker', facade: 'punched', storeys: [4, 9], walls: [P.concrete.light, P.plaster.greyBlue, P.brick.grey],
    trims: [P.metal.dark], frames: [P.metal.dark], bay: [2.6, 3.2], windowWidth: [1.6, 2], windowHeight: [1.8, 2.2], stagger: 1, surround: 0.25, plainWindows: 0.6,
  },
  /** Post-war: a concrete frame with brick in between, a window per field. */
  'office-frame': {
    ...OFFICE, label: 'post-war', facade: 'punched', storeys: [3, 6], floorHeight: 3.3, groundFloorHeight: 4,
    walls: [P.brick.yellow, P.brick.red, P.brick.light], trims: [P.concrete.light], frames: [P.wood.white, P.glass.frame],
    bay: [3.2, 3.8], group: [2, 3], windowWidth: [0.8, 1], windowHeight: [1.6, 1.8], floorBands: 1, quoins: 0.5, plainWindows: 0.6,
  },

  // ── Apartments ───────────────────────────────────────────────────────────────────────────
  /** The first apartment block. */
  'apartments-classic': { ...APARTMENTS, label: 'classic' },
  /** 1950s portiekflat: brick, a tall stair window over the door, small balconies. */
  'apartments-portiek': {
    ...APARTMENTS, label: 'portiek', storeys: [3, 5], shapes: { rect: 0.8, L: 0.2, U: 0, court: 0 }, followLot: 0.3,
    walls: [P.brick.red, P.brick.brown, P.brick.yellow], trims: [P.concrete.light], frames: [P.wood.white],
    bay: [3, 3.6], group: [2, 2], windowWidth: [0.7, 0.8], windowHeight: [1.4, 1.6], stairBay: 1, balconies: 0.7, plainWindows: 0.4,
  },
  /** 1960s galerijflat: a long slab, galleries along the front, concrete. */
  'apartments-gallery': {
    ...APARTMENTS, label: 'gallery', storeys: [4, 10], depth: [10, 12], maxWidth: 48, shapes: { rect: 1, L: 0, U: 0, court: 0 }, followLot: 0.1,
    walls: [P.concrete.light, P.plaster.white, P.brick.grey], trims: [P.concrete.light, P.plaster.white], frames: [P.glass.frame],
    bay: [3.6, 4.2], group: [2, 3], windowWidth: [0.7, 0.9], windowHeight: [1.2, 1.4], gallery: 1, balconies: 0, plainWindows: 0.2,
  },
  /** Post-war rebuilding: brick, concrete window surrounds, a band at every floor. */
  'apartments-rebuild': {
    ...APARTMENTS, label: 'post-war', storeys: [3, 5], walls: [P.brick.red, P.brick.yellow, P.brick.light], trims: [P.concrete.light],
    frames: [P.wood.white], bay: [3, 3.6], windowWidth: [1.2, 1.5], windowHeight: [1.4, 1.6], surround: 0.18, floorBands: 1, balconies: 0.3, plainWindows: 0.5,
  },
  /** A square city villa: white plaster, big windows, a roof slab reaching out. */
  'apartments-villa': {
    ...APARTMENTS, label: 'city villa', storeys: [4, 6], depth: [14, 18], minWidth: 14, maxWidth: 20, shapes: { rect: 1, L: 0, U: 0, court: 0 }, followLot: 0,
    walls: [P.plaster.white, P.plaster.cream, P.plaster.greyBlue], trims: [P.metal.dark], frames: [P.metal.dark],
    bay: [3.4, 4], windowWidth: [1.3, 1.7], windowHeight: [1.8, 2.1], sill: 0.5, overhang: [0.8, 1.4], balconies: 0.8, balcony: 'strip', plainWindows: 0.8,
  },
  /** Today: dark brick, tall windows with French balconies, dark frames. */
  'apartments-modern': {
    ...APARTMENTS, label: 'modern', storeys: [4, 7], walls: [P.brick.brown, P.brick.grey, P.brick.dark], trims: [P.concrete.light, P.metal.dark],
    frames: [P.metal.dark], bay: [3.2, 3.8], windowWidth: [1.1, 1.4], windowHeight: [2.2, 2.4], sill: 0.3, balconies: 1, balcony: 'french', plainWindows: 0.3,
  },
  /** 1970s: strips of balcony along every storey, wide windows. */
  'apartments-strips': {
    ...APARTMENTS, label: 'strips', storeys: [4, 8], shapes: { rect: 0.8, L: 0.2, U: 0, court: 0 },
    walls: [P.concrete.light, P.brick.light, P.plaster.sand], trims: [P.concrete.light, P.plaster.white], frames: [P.glass.frame, P.wood.white],
    bay: [3.6, 4.4], group: [2, 3], windowWidth: [0.9, 1.1], windowHeight: [1.5, 1.6], balconies: 1, balcony: 'strip', plainWindows: 0.3,
  },
  /** A residential tower: concrete, slab balconies, windows in pairs. */
  'apartments-tower': {
    ...APARTMENTS, label: 'tower', storeys: [9, 14], depth: [16, 20], maxWidth: 24, shapes: { rect: 1, L: 0, U: 0, court: 0 }, followLot: 0.1,
    walls: [P.concrete.light, P.concrete.mid, P.plaster.white], trims: [P.concrete.dark], frames: [P.glass.frame],
    bay: [3.4, 3.8], group: [2, 2], windowWidth: [0.8, 0.9], windowHeight: [1.4, 1.5], balconies: 1, plainWindows: 0.6,
  },
  /** An old warehouse, now flats: dark brick, a grid of large windows. */
  'apartments-loft': {
    ...APARTMENTS, label: 'warehouse', storeys: [3, 6], floorHeight: 3.6, groundFloorHeight: 4.2, shapes: { rect: 1, L: 0, U: 0, court: 0 },
    walls: [P.brick.dark, P.brick.red, P.brick.brown], trims: [P.stone.blue, P.concrete.light], frames: [P.glass.frame, P.accent.green],
    bay: [4, 4.6], group: [3, 3], windowWidth: [0.7, 0.8], windowHeight: [2, 2.3], quoins: 0.5, cornice: 0.4, balconies: 0, plainWindows: 0.5,
  },
  /** Brabant: a row of small flats under a steep tiled roof, dormers in it. */
  'small-gable': {
    ...SMALL, label: 'gabled', storeys: [2, 3], shapes: { rect: 1, L: 0, U: 0, court: 0 }, followLot: 0, roofs: { flat: 0, gable: 0.7, hip: 0, halfhip: 0.3 }, roofPitch: [40, 50], ridge: 'street', hipShare: [0.3, 0.45],
    walls: [P.brick.red, P.brick.yellow, P.brick.brown], trims: [P.concrete.light, P.plaster.white], roofColors: [P.roof.tiles, P.roof.orange, P.roof.black],
    frames: [P.wood.white], bay: [3, 3.6], windowWidth: [1.2, 1.4], dormers: [1, 3], balconies: 0.2, plainWindows: 0.4,
  },
  /** Upstairs and downstairs flats of the 1930s: yellow brick, hipped roof, bay windows. */
  'small-thirties': {
    ...SMALL, label: '1930s flats', storeys: [2, 3], shapes: { rect: 1, L: 0, U: 0, court: 0 }, followLot: 0, roofs: { flat: 0, gable: 0, hip: 1, halfhip: 0 }, roofPitch: [35, 45], overhang: [0.5, 0.7],
    walls: [P.brick.yellow, P.brick.red, P.brick.light], trims: [P.plaster.white, P.stone.blue], roofColors: [P.roof.tiles, P.roof.orange],
    frames: [P.wood.white], accents: [P.accent.green, P.accent.red, P.accent.blue], bay: [2.8, 3.4], group: [2, 3], windowWidth: [0.6, 0.75],
    windowHeight: [1.4, 1.6], bayWindow: 1, dormers: [0, 1], balconies: 0, plainWindows: 0.5,
  },
  /** The first small apartment building. */
  'small-classic': { ...SMALL, label: 'classic' },

  // ── Houses ───────────────────────────────────────────────────────────────────────────────
  /** The first house. */
  'house-classic': { ...HOUSE, label: 'classic' },
  /** Brabant long farmhouse (langgevel): one low storey, long, under a steep half-hipped roof. */
  'house-langgevel': {
    ...HOUSE, label: 'langgevel', storeys: [1, 1], groundFloorHeight: 3, depth: [7, 9], minWidth: 14, maxWidth: 22, shapes: { rect: 1, L: 0, U: 0, court: 0 },
    roofs: { flat: 0, gable: 0.2, hip: 0, halfhip: 0.8 }, roofPitch: [45, 52], ridge: 'street', overhang: [0.3, 0.5], hipShare: [0.35, 0.5],
    walls: [P.plaster.white, P.brick.red, P.brick.light], trims: [P.stone.blue, P.brick.dark], roofColors: [P.roof.thatch, P.roof.tiles, P.roof.black],
    frames: [P.wood.white, P.accent.green], accents: [P.accent.green, P.accent.red], bay: [2.6, 3.2], windowWidth: [1, 1.2], windowHeight: [1.2, 1.4],
    shutters: 0.7, plainWindows: 0.2, chimney: 0.8,
  },
  /** South Limburg half-timbered house (vakwerk): white panels, dark beams. */
  'house-vakwerk': {
    ...HOUSE, label: 'vakwerk', storeys: [2, 2], floorHeight: 2.7, groundFloorHeight: 2.8, depth: [7, 9], maxWidth: 12, shapes: { rect: 1, L: 0, U: 0, court: 0 },
    roofs: { flat: 0, gable: 0.8, hip: 0, halfhip: 0.2 }, roofPitch: [45, 50], ridge: 'street', hipShare: [0.3, 0.4],
    walls: [P.plaster.white, P.plaster.cream], trims: [P.wood.dark], roofColors: [P.roof.slate, P.roof.black, P.roof.tiles],
    frames: [P.wood.white, P.wood.dark], accents: [P.accent.green, P.wood.dark], bay: [2.2, 2.6], windowWidth: [0.8, 1], windowHeight: [1, 1.2],
    timber: 1, shutters: 0.3, plainWindows: 0.4,
  },
  /** Limburg marl house: pale yellow stone, brick corners and window surrounds. */
  'house-mergel': {
    ...HOUSE, label: 'mergel', storeys: [2, 2], depth: [8, 10], maxWidth: 13, shapes: { rect: 1, L: 0, U: 0, court: 0 },
    roofs: { flat: 0, gable: 0.7, hip: 0.3, halfhip: 0 }, roofPitch: [40, 48], ridge: 'street',
    walls: [P.stone.marl], trims: [P.brick.red, P.brick.light], roofColors: [P.roof.slate, P.roof.black], frames: [P.wood.white],
    accents: [P.accent.green, P.wood.dark], bay: [2.6, 3.2], windowWidth: [0.9, 1.1], windowHeight: [1.4, 1.6], surround: 0.2, quoins: 0.45, plainWindows: 0.4,
  },
  /** Maasland: red brick with bands of marl, corners in marl. */
  'house-maasland': {
    ...HOUSE, label: 'maasland', storeys: [2, 2], depth: [8, 10], maxWidth: 12, shapes: { rect: 1, L: 0, U: 0, court: 0 },
    roofs: { flat: 0, gable: 1, hip: 0, halfhip: 0 }, roofPitch: [48, 55], ridge: 'street',
    walls: [P.brick.red, P.brick.dark], trims: [P.stone.marl], roofColors: [P.roof.slate, P.roof.black], frames: [P.wood.white],
    accents: [P.wood.dark, P.accent.green], bay: [2.6, 3], windowWidth: [1, 1.2], windowHeight: [1.5, 1.7], stripes: [0.9, 1.3], quoins: 0.5, surround: 0.15, plainWindows: 0.3,
  },
  /** 1930s house: brick, a hipped roof, a bay window downstairs and a dormer. */
  'house-thirties': {
    ...HOUSE, label: '1930s', storeys: [2, 2], depth: [8, 10], maxWidth: 10, shapes: { rect: 1, L: 0, U: 0, court: 0 },
    roofs: { flat: 0, gable: 0, hip: 1, halfhip: 0 }, roofPitch: [40, 48], overhang: [0.5, 0.7],
    walls: [P.brick.red, P.brick.yellow, P.brick.brown], trims: [P.plaster.white], roofColors: [P.roof.tiles, P.roof.orange, P.roof.black],
    frames: [P.wood.white], accents: [P.accent.green, P.accent.red, P.accent.blue], bay: [2.4, 3], group: [2, 3], windowWidth: [0.55, 0.7], windowHeight: [1.4, 1.5],
    bayWindow: 1, dormers: [1, 1], plainWindows: 0.3,
  },
  /** A worker's cottage: one storey and an attic, the gable to the street. */
  'house-cottage': {
    ...HOUSE, label: 'cottage', storeys: [1, 1], groundFloorHeight: 3, depth: [9, 12], minWidth: 6, maxWidth: 7.5, shapes: { rect: 1, L: 0, U: 0, court: 0 },
    roofs: { flat: 0, gable: 1, hip: 0, halfhip: 0 }, roofPitch: [48, 55], ridge: 'deep', overhang: [0.2, 0.35],
    walls: [P.brick.red, P.brick.light, P.plaster.white], trims: [P.brick.dark, P.stone.blue], roofColors: [P.roof.tiles, P.roof.orange],
    frames: [P.wood.white, P.accent.green], accents: [P.accent.green, P.accent.red], bay: [2, 2.4], windowWidth: [0.9, 1.1], windowHeight: [1.2, 1.4],
    shutters: 0.5, plainWindows: 0.3, chimney: 0.7,
  },
  /** 1960s row house: wide windows, a gable roof along the street, a front with nothing more. */
  'house-sixties': {
    ...HOUSE, label: '1960s', storeys: [2, 2], depth: [8, 9], maxWidth: 8, shapes: { rect: 1, L: 0, U: 0, court: 0 },
    roofs: { flat: 0, gable: 1, hip: 0, halfhip: 0 }, roofPitch: [30, 38], ridge: 'street', overhang: [0.3, 0.4],
    walls: [P.brick.light, P.brick.yellow, P.brick.red], trims: [P.wood.white, P.concrete.light], roofColors: [P.roof.black, P.roof.tiles],
    frames: [P.wood.white, P.accent.teal], bay: [3.4, 4], group: [3, 4], windowWidth: [0.7, 0.9], windowHeight: [1.4, 1.5], plainWindows: 0, chimney: 0,
  },
  /** A notable's house (herenhuis): symmetric, a door in the middle, a hipped roof and a cornice. */
  'house-notable': {
    ...HOUSE, label: 'herenhuis', storeys: [2, 3], floorHeight: 3.1, groundFloorHeight: 3.5, depth: [9, 11], minWidth: 9, maxWidth: 13, shapes: { rect: 1, L: 0, U: 0, court: 0 },
    roofs: { flat: 0, gable: 0, hip: 1, halfhip: 0 }, roofPitch: [32, 40], overhang: [0.4, 0.6],
    walls: [P.plaster.white, P.plaster.cream, P.brick.red], trims: [P.stone.blue, P.plaster.white], roofColors: [P.roof.slate, P.roof.black],
    frames: [P.wood.white], accents: [P.accent.green, P.wood.dark, P.accent.blue], bay: [2.4, 2.8], windowWidth: [1, 1.1], windowHeight: [1.8, 2],
    cornice: 0.4, quoins: 0.35, centreDoor: true, plainWindows: 0.5, dormers: [0, 1],
  },
  /** 1970s bungalow: one storey, flat roof with a wide fascia, wide windows. */
  'house-bungalow': {
    ...HOUSE, label: 'bungalow', storeys: [1, 1], groundFloorHeight: 3, depth: [9, 12], minWidth: 10, maxWidth: 16, shapes: { rect: 0.6, L: 0.4, U: 0, court: 0 },
    roofs: { flat: 1, gable: 0, hip: 0, halfhip: 0 }, overhang: [0.6, 1],
    walls: [P.brick.light, P.brick.brown, P.plaster.white], trims: [P.wood.dark, P.wood.white], roofColors: [P.roof.flat],
    frames: [P.wood.dark, P.wood.white], bay: [3.6, 4.4], group: [3, 4], windowWidth: [0.8, 1], windowHeight: [1.5, 1.7], sill: 0.6, plainWindows: 0.4, chimney: 0,
  },
  /** A 2000s house: dark brick, a steep black roof, large windows, a dormer. */
  'house-new': {
    ...HOUSE, label: '2000s', storeys: [2, 2], depth: [8, 10], maxWidth: 9, shapes: { rect: 1, L: 0, U: 0, court: 0 },
    roofs: { flat: 0, gable: 1, hip: 0, halfhip: 0 }, roofPitch: [45, 50], ridge: 'street', overhang: [0.15, 0.25],
    walls: [P.brick.brown, P.brick.grey, P.brick.dark], trims: [P.metal.dark], roofColors: [P.roof.black], frames: [P.metal.dark],
    accents: [P.metal.dark, P.wood.white], bay: [2.6, 3.4], windowWidth: [1.4, 1.8], windowHeight: [2, 2.3], sill: 0.4, dormers: [1, 1], plainWindows: 0.3, chimney: 0,
  },
};
