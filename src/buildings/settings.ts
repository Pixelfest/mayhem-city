/**
 * Building settings: which lots get what, how big buildings are, their shapes, facades and
 * colours. Every number that describes the buildings lives here; a city file can change any of
 * it with `settings.buildings` (a partial copy, merged over these).
 */
import { PALETTE } from '../world/palette';

const P = PALETTE;

/** Weights of the shapes a building may take (they need not add up to 1). */
interface Shapes {
  rect: number;
  L: number;
  U: number;
  court: number;
}

export interface TypeSettings {
  /** Storeys, the ground floor included: the low end at the edge of the town, the high end in the middle. */
  storeys: [number, number];
  floorHeight: number;
  groundFloorHeight: number;
  /** Depth (m, front to back) of a plain block or of one wing. */
  depth: [number, number];
  /** Narrowest it may be (m); a lot that cannot fit this gets no building. */
  minWidth: number;
  /** Widest it may be along the street (m). */
  maxWidth: number;
  /** Share of the lot the footprint may cover, per zone. */
  coverage: { core: [number, number]; inner: [number, number]; outskirts: [number, number] };
  /** Distance kept from the street, the sides and the back of the lot (m), per zone. */
  front: { core: [number, number]; inner: [number, number]; outskirts: [number, number] };
  side: { core: number; inner: number; outskirts: number };
  back: number;
  shapes: Shapes;
  /** Share of buildings that follow the lot's own outline instead of having square corners. */
  followLot: number;
  /** Roofs, by weight. Pitched roofs only go on plain rectangles; other shapes get a flat roof. */
  roofs: { flat: number; gable: number; hip: number };
  roofPitch: [number, number];
  /** `curtain`: glass between pillars and floor bands. `punched`: windows in a wall. */
  facade: 'curtain' | 'punched';
  walls: number[];
  trims: number[];
  roofColors: number[];
  frames: number[];
  /** Share with shops on the street side of the ground floor (core only) and with balconies. */
  shops: number;
  balconies: number;
  /** What fills the rest of the lot, by weight. */
  rest: { garden: number; park: number; parking: number; paving: number };
}

export const BUILDING_SETTINGS = {
  /** What a lot holds, by weight, per zone: a building type, or a whole-lot park or car park. */
  mix: {
    core: { office: 0.5, apartments: 0.4, 'small-apartments': 0.05, house: 0, park: 0.02, parking: 0.03 },
    inner: { office: 0.15, apartments: 0.55, 'small-apartments': 0.2, house: 0, park: 0.05, parking: 0.05 },
    outskirts: { office: 0, apartments: 0, 'small-apartments': 0.27, house: 0.63, park: 0.05, parking: 0.05 },
  },
  /** Window and bay sizes for punched facades (m). `out`: how far frames stand out of the wall. */
  window: { bay: 3.6, width: 1.4, height: 1.6, sill: 0.9, frame: 0.12, out: 0.1 },
  /** Curtain walls: pillar spacing, width and depth, floor band height and depth, the entrance (m). */
  curtain: {
    bay: 3, pillar: 0.45, pillarDepth: 0.25, band: 0.9, bandDepth: 0.15,
    entrance: { width: 2.4, height: 2.7, canopyWidth: 4.4, canopyDepth: 2.2, canopyHeight: 3.1 },
  },
  /** The band over the ground floor and the plinth at the foot of punched facades (m). */
  band: { height: 0.25, depth: 0.08 },
  plinth: { height: 0.3, depth: 0.04 },
  /** `margin`: the door stays this far from the corners of its side (m). */
  door: { width: 1.2, height: 2.3, canopyDepth: 1, margin: 1.5 },
  /** Shop fronts: bay, glass height and sill, how much narrower the glass is than its bay, awning (m). */
  shop: { bay: 6, glassHeight: 2.8, sill: 0.45, glassInset: 1.4, awningDepth: 1.5, floorHeight: 4.2 },
  balcony: { width: 2.8, depth: 1.3, railing: 1, slab: 0.2, doorWidth: 1.1, doorHeight: 2.2 },
  parapet: { height: 0.9, thickness: 0.3 },
  roof: {
    /** How far pitched roofs reach past the walls (m). */
    overhang: 0.45,
    chimney: { size: 0.7, above: 0.9 },
    /** Plant rooms and stair houses on flat roofs of buildings with at least `from` storeys (m). */
    boxes: { from: 4, count: [1, 2] as [number, number], width: [2.5, 5] as [number, number], depth: [2.5, 4] as [number, number], height: [1.8, 2.8] as [number, number] },
  },
  /** Facade sides shorter than this get no windows (m). */
  minFacade: 2.5,
  /** Shapes: wing width as a share of the block, how far wings reach behind it, courtyard blocks (m). */
  shapes: { wing: [0.3, 0.42] as [number, number], wingBack: [6, 14] as [number, number], court: [28, 40] as [number, number], courtMargin: 8, lotCourtAbove: 1.3 },
  /** Storeys: `closeness × bias ± jitter` picks where in the type's range a building falls. */
  storeyBias: 1.15,
  storeyJitter: 0.25,
  /** A side within this distance of a neighbouring lot (and parallel to it) is a party wall (m). */
  partyGap: 0.6,
  /** A side counts as facing the street within its front and side distance plus this (m). */
  streetReach: 1.5,
  /** Lot ground is drawn this much inside the lot; parks and car parks keep this far from its edge (m). */
  lotInset: 0.2,
  parkInset: 1.2,
  parkingInset: 1,
  paths: { width: 1.2, parkWidth: 1.4 },
  /** Breaking glass (buildings/glass.ts). Sizes in m, speeds in m/s, times in s. */
  breaking: {
    /** Shards per m² of pane, and at most per pane (a normal window makes about 200). */
    perSquareMetre: 90,
    maxPerPane: 600,
    /** Share that sprays from the bullet hole, and how fast. */
    spray: 0.3,
    spraySpeed: [3, 8] as [number, number],
    /** The rest of the pane falls out at once, this fast out of the wall. */
    fallSpeed: [1.2, 3] as [number, number],
    /** It collapses: pieces also get up to this speed sideways, and this much downwards, so the frame clears at once. */
    burst: 1.5,
    drop: [1.2, 3.5] as [number, number],
    /** Most shards are small; some are big pieces. */
    size: [0.05, 0.18] as [number, number],
    bigShare: 0.12,
    bigSize: [0.25, 0.55] as [number, number],
    /** Share that catch the light brighter. */
    glints: 0.2,
    color: 0xd6eef2,
    /** Air drag (per second), bounce (share of speed kept up, and along the ground), and below what speed it lies still. */
    drag: 0.6,
    bounce: 0.35,
    friction: 0.7,
    settle: 0.6,
    /** How long shards stay on the ground, the last `fade` seconds shrinking away. */
    life: 40,
    fade: 4,
    /** Jagged pieces left in the frame: how many, base along the side and reach into the hole (shares of the pane). */
    remnants: [3, 7] as [number, number],
    remnantBase: [0.15, 0.4] as [number, number],
    remnantTip: [0.12, 0.35] as [number, number],
  },
  /** Car park bays (m) and the share of the open part of a lot a park or garden plants per 100 m². */
  parking: { bayWidth: 2.5, bayDepth: 5, aisle: 6 },
  greenery: { treesPer100: 0.5, bushesPer100: 1.2, spread: [0.6, 1.2] as [number, number], hedgeEvery: 1.4, hedgeFromStreet: 0.9, treeGap: 4, bushGap: 1.6 },
  /** Driveways: width, how often a house has one, and the longest car one must hold to be parked on (m). */
  driveway: { width: 3, chance: 0.6, carLength: 5 },
  /**
   * A type that does not fit its lot tries the next one here (skipping types the zone's mix leaves
   * out); with none left the lot becomes a park.
   */
  smaller: { office: 'apartments', apartments: 'small-apartments', 'small-apartments': 'house', house: null } as Record<string, string | null>,
  /** Lots narrower than this at the back get no garden, park or car park behind the building (m²). */
  minRest: 40,
  colors: { grass: P.ground.grass, paving: P.ground.paving, asphalt: P.ground.asphalt, mark: P.ground.mark, path: 0xb8ad94 },
  types: {
    office: {
      storeys: [5, 16], floorHeight: 3.6, groundFloorHeight: 4.5, depth: [14, 22], minWidth: 14, maxWidth: 48,
      coverage: { core: [0.8, 1], inner: [0.5, 0.75], outskirts: [0.4, 0.6] },
      front: { core: [0, 0], inner: [2, 5], outskirts: [4, 8] }, side: { core: 0, inner: 3, outskirts: 4 }, back: 2,
      shapes: { rect: 0.5, L: 0.25, U: 0.1, court: 0.15 }, followLot: 0.55,
      roofs: { flat: 1, gable: 0, hip: 0 }, roofPitch: [0, 0], facade: 'curtain',
      walls: [P.concrete.light, P.concrete.mid, P.plaster.greyBlue], trims: [P.concrete.dark], roofColors: [P.roof.flat], frames: [P.glass.frame],
      shops: 0, balconies: 0, rest: { garden: 0, park: 0.3, parking: 0.4, paving: 0.3 },
    } as TypeSettings,
    apartments: {
      storeys: [4, 9], floorHeight: 3, groundFloorHeight: 3.3, depth: [10, 14], minWidth: 12, maxWidth: 40,
      coverage: { core: [0.8, 1], inner: [0.45, 0.7], outskirts: [0.4, 0.6] },
      front: { core: [0, 0], inner: [1, 4], outskirts: [3, 6] }, side: { core: 0, inner: 3, outskirts: 4 }, back: 3,
      shapes: { rect: 0.45, L: 0.25, U: 0.1, court: 0.2 }, followLot: 0.6,
      roofs: { flat: 1, gable: 0, hip: 0 }, roofPitch: [0, 0], facade: 'punched',
      walls: [P.plaster.sand, P.plaster.cream, P.plaster.terracotta, P.plaster.greyBlue, P.brick.red, P.brick.light],
      trims: [P.plaster.cream, P.concrete.light], roofColors: [P.roof.flat], frames: [P.glass.frame, 0xe9e6dc],
      shops: 0.6, balconies: 0.6, rest: { garden: 0, park: 0.55, parking: 0.45, paving: 0 },
    } as TypeSettings,
    'small-apartments': {
      storeys: [2, 4], floorHeight: 3, groundFloorHeight: 3, depth: [9, 12], minWidth: 10, maxWidth: 22,
      coverage: { core: [0.6, 0.8], inner: [0.4, 0.6], outskirts: [0.35, 0.55] },
      front: { core: [1, 2], inner: [2, 5], outskirts: [3, 6] }, side: { core: 1.5, inner: 3, outskirts: 3 }, back: 3,
      shapes: { rect: 0.75, L: 0.25, U: 0, court: 0 }, followLot: 0.3,
      roofs: { flat: 0.5, gable: 0, hip: 0.5 }, roofPitch: [18, 26], facade: 'punched',
      walls: [P.brick.red, P.brick.dark, P.brick.light, P.plaster.sand, P.plaster.cream],
      trims: [P.concrete.light, P.plaster.cream], roofColors: [P.roof.slate, P.roof.tiles], frames: [P.glass.frame, 0xe9e6dc],
      shops: 0, balconies: 0.3, rest: { garden: 0.4, park: 0.3, parking: 0.3, paving: 0 },
    } as TypeSettings,
    house: {
      storeys: [1, 2], floorHeight: 2.9, groundFloorHeight: 3.2, depth: [7, 10], minWidth: 7, maxWidth: 11,
      coverage: { core: [0.4, 0.6], inner: [0.3, 0.45], outskirts: [0.25, 0.45] },
      front: { core: [2, 4], inner: [3, 5], outskirts: [4, 7] }, side: { core: 1.5, inner: 2, outskirts: 2.5 }, back: 4,
      shapes: { rect: 0.85, L: 0.15, U: 0, court: 0 }, followLot: 0,
      roofs: { flat: 0, gable: 0.6, hip: 0.4 }, roofPitch: [32, 42], facade: 'punched',
      walls: [P.plaster.cream, P.plaster.sand, P.plaster.terracotta, P.plaster.greyBlue, P.brick.red, P.brick.light],
      trims: [P.brick.dark, P.concrete.dark], roofColors: [P.roof.tiles, P.roof.slate], frames: [0xe9e6dc, P.glass.frame],
      shops: 0, balconies: 0, rest: { garden: 1, park: 0, parking: 0, paving: 0 },
    } as TypeSettings,
  },
  /** Awning colours for shops. */
  accents: [P.accent.red, P.accent.teal, P.accent.ochre],
  glass: P.glass.glass,
  brokenGlass: P.glass.broken,
  /** Inside a curtain wall, behind the glass. */
  core: P.glass.frame,
  /** Side of the square chunks building shells are merged into (m). */
  chunk: 100,

  /**
   * Damage and collapse (buildings/fracture.ts, support.ts, wreck.ts). A building hit for the first
   * time is broken up into irregular parts: its walls and floors are cut by a Voronoi pattern, and
   * the parts together are the building. Numbers in m unless said otherwise.
   */
  damage: {
    /** How wide a part is; `detail` makes more (×detail) and smaller parts. */
    partSize: 1.7,
    detail: 1,
    /** Floor parts are this much wider than wall parts. */
    slabFactor: 1.5,
    /** A building is never cut into more than this many parts (× detail): big ones get bigger parts. */
    maxParts: 1400,
    /** How far a seed may stray from its grid point, as a share of the part size. */
    jitter: 0.45,
    /** Thickness of outer walls and of floors. */
    wall: 0.3,
    slab: 0.3,
    /** Thickness of a pitched roof (it has wood under it, seen from inside), and how far (m) its underside may be from the walls it rests on. */
    roofThickness: 0.2,
    roofRest: 0.35,
    /** Glass shards of a pane that goes with its part, as a share of a shot pane's. */
    paneShards: 0.25,
    /** At most this many such panes shatter per step; the others go without shards. */
    panesPerStep: 3,
    /** Parts out to this many times a hit's radius crack; a cracked part holds up this share of what it did. */
    crack: 1.8,
    crackedHolds: 0.75,
    /** How high a pitched roof may reach over the walls, for what a hit can reach. */
    ridge: 8,
    colors: { plaster: P.interior.plaster, floor: P.interior.floor, concrete: P.interior.concrete },
    /**
     * Support: a part stands when it hangs together with the ground through standing parts, and
     * its cheapest way down (counting only sideways metres) is at most `span` longer than when the
     * building was whole. A part that fails takes what it alone held up with it.
     */
    span: 2,
    /** The same for a floor: it rests on walls, it hardly hangs from the side. */
    floorSpan: 1,
    /** A part held by one neighbour stays only when it stands on it: that one's middle this much (m) lower. */
    restsOn: 0.5,
    /**
     * One side of a storey whose walls are down to this share (cracked parts count `crackedHolds`) gives way,
     * with the floor above it to the middle of the building (at least `sideReach` in); two sides, or all walls down to it: the storey.
     * Sides shorter than `sideLeast` m² of wall per storey do not count on their own.
     */
    storeyFails: 0.45,
    sideReach: 4,
    sideLeast: 12,
    /** With less than this share of its parts standing, the whole building comes down. */
    standingLeast: 0.3,
    /** Seconds between one check of what still stands and the next, while things give way. */
    wave: 0.15,
    /** A falling section that drops this far onto a floor breaks the storey under it. */
    crushDrop: 1.5,
    /** ...when it weighs at least this share of that storey (by area of parts). */
    crushShare: 0.35,
    /** How hard a falling section leans away from what last held it (rad/s²), at most (rad). */
    lean: 0.6,
    leanMost: 0.5,
    /** The ground floor walls that stay as a jagged stump when a building comes down (share of their height, at most). */
    stump: 0.6,
    /** Parts that crumble when a storey gives way: speed outwards and upwards (m/s). */
    crumble: [0.5, 2.5] as [number, number],
    /** Landing: below this speed (m/s) a part lies still; above it bounces once, keeping this share. */
    rest: 2.5,
    bounce: 0.3,
    /** A part that comes to rest lies on its broad face, tilted at most this much (rad). */
    tilt: 0.15,
    /** How far (m) a part is kept from a wall it flies into or comes to rest against. */
    clearance: 0.05,
    /**
     * A part in flight looks up what is under it every `lookEvery` s, and every step once it is
     * within `lookClose` m of it; it checks for walls in its way only while moving sideways faster
     * than `lookSideways` m/s.
     */
    lookEvery: 0.2,
    lookClose: 1.5,
    lookSideways: 1,
    /** A section that breaks up, or a storey that crumbles, comes apart in flat chunks of at most this many parts of one wall or floor, at most `chunkSize` m across. */
    chunkParts: 5,
    chunkSize: 4,
    /** Most parts in the air at once; any more land straight away. */
    maxFlying: 700,
    /** Size (m) of the cells of the heap that parts pile up on, and how far (m) the next may sink into the top of what lies there (they are not flat). */
    pileCell: 1,
    layer: 0.1,
    /**
     * Rubble does not stack up in towers: a part that would lie on a heap steeper than this (m up
     * per m across) slides down it first, at most `slideMost` cells.
     */
    repose: 0.45,
    slideMost: 12,
    /** Heaps get no higher than this (m) over the ground or floor they lie on. */
    pileMost: 3,
    /** A part that lands tips and slides into where it lies over this many seconds (least, per metre and rad/2 it moves, most). */
    ease: { least: 0.12, perMetre: 0.15, most: 0.5 },
    /** A lying part with more than this (m) of air under it (what it lay on went) falls again. */
    gapMost: 0.3,
  },
};

export type BuildingSettings = typeof BUILDING_SETTINGS;
