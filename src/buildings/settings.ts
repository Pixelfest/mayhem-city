/**
 * Building settings: which lots get what, where on its lot a building stands, and the sizes of
 * its parts. How each style looks (shape, facade, colours) is in `styles.ts`, part of these. Every number that describes the buildings lives here; a city file can change any of
 * it with `settings.buildings` (a partial copy, merged over these).
 */
import { PALETTE } from '../world/palette';
import { STYLES } from './styles';

const P = PALETTE;

export interface TypeSettings {
  /** Share of the lot the footprint may cover, per zone. */
  coverage: { core: [number, number]; inner: [number, number]; outskirts: [number, number] };
  /** Distance kept from the street, the sides and the back of the lot (m), per zone. */
  front: { core: [number, number]; inner: [number, number]; outskirts: [number, number] };
  side: { core: number; inner: number; outskirts: number };
  back: number;
  /** Share with shops on the street side of the ground floor (core only). */
  shops: number;
  /** What fills the rest of the lot, by weight. */
  rest: { garden: number; park: number; parking: number; paving: number };
  /** The styles (`styles`) this type may be built in, by weight; 0: only when asked for (city file, URL `&style=`). */
  styles: Record<string, number>;
}

export const BUILDING_SETTINGS = {
  publicSites: {
    /** One hall when a suitable lot exists, with up to two sculptures (the second in a larger town). */
    lotsForSecondStatue: 4,
    /** Maximum fraction of town radius for a hall, minimum frontage, setback and edge room in metres. */
    hall: { centralShare: 0.8, frontage: 15, front: 5, edge: 1.5, width: [17, 22] as [number, number] },
    /** Central radius share, minimum frontage, setback, edge clearance and preferred width (m). */
    library: { centralShare: 0.9, frontage: 14, front: 4, edge: 1.2, width: [15, 20] as [number, number] },
    /** Library canopy, book sign and roof light dimensions (m). */
    libraryFixtures: { canopyWidth: 4, canopyDepth: 1.6, canopyHeight: 2.85, canopyThickness: 0.2,
      bookWidth: 0.55, bookHeight: 0.7, bookDepth: 0.18, bookGap: 0.05, skylightWidth: 2.2,
      skylightDepth: 1.5, skylightHeight: 0.4, skylightSetback: 3, skylightSpacing: 3.2, skylightColor: P.glass.glass },
    /** Church setbacks and preferred nave width (m), with room alongside for buttresses. */
    church: { centralShare: 1, frontage: 13, front: 5, edge: 1.5, width: [10, 13] as [number, number] },
    /** Church tower, spire and buttress dimensions (m). */
    churchFixtures: { towerWidth: 2.8, towerDepth: 3, towerOffset: 3.3, towerHeight: [7.6, 8.8] as [number, number],
      spireHeight: [3.1, 4.4] as [number, number], buttressWidth: 0.8, buttressDepth: 1.15,
      buttressHeight: 3.5, buttressTaper: 0.52, buttressPositions: [0.3, 0.72] },
    /** Prayer hall frontage, forecourt and side clearance (m). */
    mosque: { centralShare: 1, frontage: 15, front: 6, edge: 1.5, width: [13, 17] as [number, number] },
    /** Dome proportions, corbelled porch and optional freestanding tower dimensions (m). */
    mosqueFixtures: {
      domeRadius: [2.4, 3.1] as [number, number], domeHeight: [2.2, 2.8] as [number, number],
      domeSides: 12, domeProfile: [[0.38, 0.92], [0.72, 0.68], [0.93, 0.37], [1, 0.14]] as [number, number][],
      porchDepth: 0.95, pierOffset: 1.65, pierWidth: 0.6, pierHeight: 2.55,
      corbelWidth: 0.88, corbelRise: 0.32, corbelInset: 0.35, lintelWidth: 1.75,
      towerChance: 0.65, towerOffset: 5.2, towerSetback: 3.5, towerWidth: 1.4,
      towerHeight: [6.8, 8.3] as [number, number], capHeight: 1.1,
    },
    /** Fuel station frontage and setback, keeping space for the forecourt (m). */
    fuelStation: { centralShare: 1, frontage: 18, front: 12, edge: 1.5, width: [13, 17] as [number, number] },
    /** Forecourt access and fixture dimensions (m). */
    fuelFixtures: {
      outerShare: 0.35, accessOffset: 6.5, accessWidth: 3.2, canopySetback: 5.2, canopyWidth: 8,
      canopyDepth: 4.2, canopyHeight: [3.8, 4.25] as [number, number], canopyThickness: 0.35,
      postWidth: 0.45, pumpOffset: 2, pumpWidth: 0.8, pumpDepth: 0.55, pumpHeight: 1.65,
      signOffset: 4, signSetback: 1.3, signWidth: 0.85, signDepth: 0.3, signHeight: 3.6,
    },
    /** Windmill clearance and preferred width (m) on an open outer lot. */
    windmill: { centralShare: 1, frontage: 12, front: 5, edge: 2, width: [7, 9] as [number, number] },
    /** Windmill axle and sail dimensions (m), and rotation speed (radians per simulation second). */
    millFixtures: {
      outerShare: 0.35, axleHeight: 5.9, axleReach: 0.95, axleWidth: 0.65,
      sailRoot: 0.26, sailLength: [3.05, 3.35] as [number, number], sailWidth: 0.72, sailDepth: 0.22,
      sailSpeed: [0.55, 0.82] as [number, number], sailColor: P.wood.white,
    },
    /** Wide outskirts lot for the furniture hall, parking and rear loading apron (m). */
    furnitureStore: { centralShare: 1, frontage: 22, front: 10, edge: 3, width: [18, 24] as [number, number] },
    /** Furniture hall portal, loading platform, roadside sign and parking layout (m). */
    furnitureFixtures: {
      outerShare: 0.35, portalWidth: 4.8, portalHeight: 3.2, portalDepth: 1.6, pillar: 0.5,
      header: 0.65, dockWidth: 4, dockDepth: 1.8, dockHeight: 0.85,
      signOffset: 8.6, signSetback: 1.2, signHeight: 3.5, signPost: 0.35, signWidth: 2.2, signPanel: 0.95,
      walkwayHalfWidth: 2, parkingHalfWidth: 8.75, parkingFront: 2.1, parkingBackGap: 0.75,
    },
    /** Compact restaurant frontage and clearance for the order counter (m). */
    fastFood: { centralShare: 0.9, frontage: 12, front: 3.8, edge: 1.2, width: [10, 14] as [number, number] },
    /** Restaurant canopy, order counter and signs (m). */
    fastFoodFixtures: {
      awningWidth: 3.6, awningDepth: 1.35, awningHeight: 2.7, awningThickness: 0.22,
      counterOffset: 3.1, counterWidth: 1.9, counterDepth: 0.52, counterHeight: 1.1, counterThickness: 0.17,
      fasciaHeight: 0.6, fasciaDepth: 0.22, fasciaInset: 0.34, signWidth: 2.2, signHeight: 0.72,
      menuWidth: 0.6, menuHeight: 1, menuClearance: 0.32,
      markWidth: 0.18, markHeight: 0.08, markDepth: 0.12, menuRows: 4, markColor: P.plaster.white,
    },
    /** Paved terrace envelope, walking strip, and spacing between both seating groups (m). */
    terrace: {
      width: 9, depth: 5.6, front: 2, edge: 1, walkWidth: 2,
      seatingOffset: 2.5, chairOffset: 1.18, planterOffset: 3.75,
      /** Table width, top height and thickness, and leg dimensions (m). */
      table: { width: 1.04, height: 0.76, top: 0.11, leg: 0.12, legOffset: 0.37 },
      /** Chair seat, back and legs (m). */
      chair: { width: 0.54, height: 0.45, seat: 0.11, backHeight: 0.88, back: 0.12, leg: 0.09, legOffset: 0.19 },
      /** Parasol pole and faceted canopy (m), with offset behind the table. */
      parasol: { radius: 1.12, height: 2.12, rise: 0.42, offset: 0.66, pole: 0.12, sides: 8, taper: 0.19 },
      /** Planter and foliage dimensions (m). */
      planter: { width: 0.75, depth: 0.55, height: 0.5, leaves: 0.35, taper: 0.72 },
      colors: { wood: [P.wood.dark, P.wood.white], frame: P.metal.dark, canopy: [P.accent.red, P.accent.teal],
        pot: P.plaster.terracotta, leaves: P.foliage.mid },
    },
    /** Police frontage, forecourt and preferred office width (m). */
    policeStation: { centralShare: 1, frontage: 24, front: 12, edge: 1.5, width: [18, 22] as [number, number] },
    /** Hospital frontage, forecourt and main wing width (m). */
    hospital: { centralShare: 1, frontage: 24, front: 12, edge: 1.5, width: [20, 23] as [number, number] },
    /** Covered bays with a stretcher aisle and receiving doors (m). */
    emergency: { firstBay: 3.7, bayWidth: 4.1, depth: 8.5, height: 3.5, post: 0.3,
      lintel: 0.52, shutter: 0.25, stallDepth: 7, stallInset: 0.9, marking: 0.12,
      streetClearance: 4.2, signWidth: 3.1, signHeight: 0.72, signDepth: 0.22, signBottom: 3.1,
      aisle: 1.95, doorWidth: 1.5, doorHeight: 2.4 },
    /** Fire station frontage, forecourt and office width (m). */
    fireStation: { centralShare: 1, frontage: 27, front: 17, edge: 1.5, width: [18, 22] as [number, number] },
    /** Taller single bay with room for the truck and its approach (m). */
    fireGarage: { firstBay: 5.2, bayWidth: 5.5, depth: 10, height: 4.7, post: 0.4,
      lintel: 0.55, shutter: 0.35, stallDepth: 8.5, stallInset: 0.4, marking: 0.14,
      streetClearance: 6, signWidth: 3.8, signHeight: 0.72, signDepth: 0.22, signBottom: 3.4 },
    /** Open garage, marked service stalls and station sign (m). */
    policeGarage: { firstBay: 4.1, bayWidth: 3.25, depth: 7.7, height: 3.3, post: 0.35,
      lintel: 0.52, shutter: 0.25, stallDepth: 6.8, stallInset: 0.25, marking: 0.12,
      streetClearance: 4.2,
      signWidth: 3.1, signHeight: 0.72, signDepth: 0.22, signBottom: 3.1 },
    /** Island size, minimum clearance from lot edges, front setback and separation between sites (m). */
    statue: { island: 5, edge: 1.5, front: 4, gap: 12, scale: [0.85, 1.15] as [number, number] },
    /** Portico and clock sizes (m). The columns leave the middle open for the door. */
    portico: { halfSpan: 2.1, depth: 1.4, column: 0.45, landing: 0.28, tread: 0.4, lintel: 0.45, clockWidth: 1.5, clockSides: 12 },
    /** Roof flagpole dimensions and its setback from the facade (m). */
    flagpole: { setback: 1.8, pole: 0.14, height: 2.6, flagWidth: 1.1, flagHeight: 0.6, flagDepth: 0.025 },
    /** Sculpture and pedestal dimensions (m), before the seeded scale is applied. */
    sculpture: { plinth: 3.2, plinthHeight: 0.8, obeliskWidth: 1, obeliskHeight: 2.8, archLeg: 0.55, archSpan: 1.8, archHeight: 2, archTop: 0.55 },
    /** Shots to dislodge masonry and sculpture pieces, and debris launch speed (m/s). */
    damage: { masonryShots: 6, sculptureShots: 3, bulletSpeed: 2, waveSpeed: 9, spin: 3, supportTolerance: 0.24 },
    colors: { plinth: P.stone.blue, obelisk: [P.stone.marl, P.plaster.white], arch: [P.accent.teal, P.metal.dark] },
  },
  /** What a lot holds, by weight, per zone: a building type, or a whole-lot park or car park. */
  mix: {
    core: { office: 0.5, apartments: 0.4, 'small-apartments': 0.05, house: 0, park: 0.02, parking: 0.03 },
    inner: { office: 0.15, apartments: 0.55, 'small-apartments': 0.2, house: 0, park: 0.05, parking: 0.05 },
    outskirts: { office: 0, apartments: 0, 'small-apartments': 0.27, house: 0.63, park: 0.05, parking: 0.05 },
  },
  /** Window frames: width, how far they stand out of the wall, the gap between windows of a group (m). */
  window: { frame: 0.12, out: 0.1, mullion: 0.12 },
  /** The entrance of curtain and ribbon facades (m). */
  entrance: { width: 2.4, height: 2.7, canopyWidth: 4.4, canopyDepth: 2.2, canopyHeight: 3.1 },
  /** Ribbon facades: the band at the top of the walls, the corner posts, and the mullions between panes (m). */
  ribbon: { top: 0.6, mullion: 0.08 },
  /**
   * Sizes of what styles add (m): floor bands; marl bands (speklagen); corner pilasters; cornices;
   * half-timbering (beams, how far they stand out, posts at least this far apart); shutters;
   * bay windows (erker); access galleries (deep, balustrade high, a door every so many bays);
   * strip balconies; French balconies; the stair window over a portiek door; dormers.
   */
  features: {
    floorBand: { height: 0.3, depth: 0.1 },
    stripe: 0.3,
    quoin: 0.12,
    cornice: 0.35,
    timber: { beam: 0.18, depth: 0.1, post: 1.1, rail: 0.2 },
    shutter: { width: 0.5, depth: 0.1 },
    bayWindow: { width: 2.8, depth: 0.8 },
    gallery: { depth: 1.8, slab: 0.25, balustrade: 1.05, doorEvery: 2 },
    strip: { depth: 1.4, slab: 0.2, railing: 1 },
    french: { railing: 0.9, depth: 0.15 },
    stair: { width: 1.1 },
    dormer: { width: [1.6, 2.6] as [number, number], height: 1.5, setBack: 0.6, gap: 0.8, top: 0.15, body: P.wood.white, roof: P.roof.black },
    /** A window in a gable whose walls reach this high over the eaves: its width, sill and height over the eaves (m). */
    gable: { from: 2.6, width: 1, sill: 0.7, height: 1.1 },
    /** Flat roof slabs reaching out (`overhang`): their thickness. */
    fascia: 0.35,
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
    chimney: { size: 0.7, above: 0.9, color: P.brick.dark },
    /** Under a pitched roof's eaves and verges (its thickness is `damage.roofThickness`). */
    soffit: P.wood.white,
    /** Plant rooms and stair houses on flat roofs of buildings with at least `from` storeys (m). */
    boxes: { color: P.concrete.dark, from: 4, count: [1, 2] as [number, number], width: [2.5, 5] as [number, number], depth: [2.5, 4] as [number, number], height: [1.8, 2.8] as [number, number] },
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
  /** Car park bays (m): room for the widest and longest cars (vans: 2.07 by 6.1 m) with a door's width beside them. */
  parking: { bayWidth: 2.9, bayDepth: 6.3, aisle: 6.5 },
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
      coverage: { core: [0.8, 1], inner: [0.5, 0.75], outskirts: [0.4, 0.6] },
      front: { core: [0, 0], inner: [2, 5], outskirts: [4, 8] }, side: { core: 0, inner: 3, outskirts: 4 }, back: 2,
      shops: 0, rest: { garden: 0, park: 0.3, parking: 0.4, paving: 0.3 },
      styles: {
        'office-glass': 0.12, 'office-ribbon': 0.12, 'office-grid': 0.1, 'office-fins': 0.08, 'office-brick': 0.12,
        'office-tower': 0.06, 'office-piers': 0.08, 'office-pavilion': 0.04, 'office-checker': 0.1, 'office-frame': 0.1, 'town-hall': 0, 'library': 0, church: 0, mosque: 0, 'fuel-station': 0, windmill: 0, 'furniture-store': 0, 'fast-food': 0, hospital: 0, 'police-station': 0, 'fire-station': 0,
      },
    } as TypeSettings,
    apartments: {
      coverage: { core: [0.8, 1], inner: [0.45, 0.7], outskirts: [0.4, 0.6] },
      front: { core: [0, 0], inner: [1, 4], outskirts: [3, 6] }, side: { core: 0, inner: 3, outskirts: 4 }, back: 3,
      shops: 0.6, rest: { garden: 0, park: 0.55, parking: 0.45, paving: 0 },
      styles: {
        'apartments-classic': 0.05, 'apartments-portiek': 0.14, 'apartments-gallery': 0.1, 'apartments-rebuild': 0.14, 'apartments-villa': 0.07,
        'apartments-modern': 0.12, 'apartments-strips': 0.1, 'apartments-tower': 0.06, 'apartments-loft': 0.12,
        'small-classic': 0, 'small-gable': 0, 'small-thirties': 0,
      },
    } as TypeSettings,
    'small-apartments': {
      coverage: { core: [0.6, 0.8], inner: [0.4, 0.6], outskirts: [0.35, 0.55] },
      front: { core: [1, 2], inner: [2, 5], outskirts: [3, 6] }, side: { core: 1.5, inner: 3, outskirts: 3 }, back: 3,
      shops: 0, rest: { garden: 0.4, park: 0.3, parking: 0.3, paving: 0 },
      styles: {
        'small-classic': 0.1, 'small-gable': 0.3, 'small-thirties': 0.25,
        'apartments-portiek': 0.12, 'apartments-rebuild': 0.12, 'apartments-loft': 0.08, 'apartments-modern': 0.08,
        'apartments-classic': 0, 'apartments-gallery': 0, 'apartments-villa': 0, 'apartments-strips': 0, 'apartments-tower': 0,
      },
    } as TypeSettings,
    house: {
      coverage: { core: [0.4, 0.6], inner: [0.3, 0.45], outskirts: [0.25, 0.45] },
      front: { core: [2, 4], inner: [3, 5], outskirts: [4, 7] }, side: { core: 1.5, inner: 2, outskirts: 2.5 }, back: 4,
      shops: 0, rest: { garden: 1, park: 0, parking: 0, paving: 0 },
      styles: {
        'house-classic': 0.03, 'house-langgevel': 0.1, 'house-vakwerk': 0.08, 'house-mergel': 0.08, 'house-maasland': 0.08,
        'house-thirties': 0.14, 'house-cottage': 0.1, 'house-sixties': 0.12, 'house-notable': 0.06, 'house-bungalow': 0.06, 'house-new': 0.08,
      },
    } as TypeSettings,
  },
  /** Every style a type can be built in (styles.ts). */
  styles: STYLES,
  /** Awning colours for shops. */
  accents: [P.accent.red, P.accent.teal, P.accent.ochre],
  glass: P.glass.glass,
  brokenGlass: P.glass.broken,
  /**
   * A pane that breaks catches the light: it lights up this colour, this many times as bright,
   * fading over `time` s, then is dark. Drawn on the graphics card, so a nuke's ring of breaking
   * windows shows across the whole town.
   */
  glint: { color: P.glass.glint, strength: 4, time: 0.45 },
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
    partSize: 1.3,
    detail: 1,
    /** Floor parts are this much wider than wall parts. */
    slabFactor: 1.5,
    /** A building is never cut into more than this many parts (× detail): big ones get bigger parts. */
    maxParts: 2000,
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
    chunkParts: 3,
    chunkSize: 2.5,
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
    /** Where something under lying parts went is noted in cells this big (m); only parts touching those are looked at again. */
    restackCell: 4,
    /** Most corners of a piece looked at where it settles (a big chunk has many; every so many will do). */
    hullLooks: 8,
  },
};

export type BuildingSettings = typeof BUILDING_SETTINGS;
