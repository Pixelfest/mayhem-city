/**
 * The city's colours, by material family (see "Visual style" in CONTEXT.md). Buildings, lots and
 * plants pick from these; a new colour goes here first, so the whole city stays in one style.
 */
export const PALETTE = {
  people: { missionSkin: 0x37b85a },
  waterStream: 0x8dd3f2,
  ambulance: { stripe: 0x008e87, bed: 0xffb74a },
  fireEngine: { paint: 0xb72626, flash: 0xff413d },
  police: { patrol: 0x314e67, response: 0x343e4a, trousers: 0x303743, shotLight: 0xffe6aa, blueLight: 0x59a1ff },
  plaster: { cream: 0xe8dcc4, sand: 0xd9c9a8, terracotta: 0xc98f6b, greyBlue: 0xb7c4c9, white: 0xeeebe2 },
  brick: { red: 0x9e5b45, dark: 0x7e4a3a, light: 0xb07a5a, yellow: 0xc2a46e, brown: 0x6a4a3c, grey: 0x7d7670 },
  /** Limburg marl (mergel), Belgian bluestone for plinths and sills, dark timber for half-timbering. */
  stone: { marl: 0xd9cd9c, blue: 0x5b6064 },
  wood: { dark: 0x3d3029, white: 0xe9e6dc },
  /** Metal panels and fins of offices. */
  metal: { grey: 0x7c8388, dark: 0x454b50 },
  concrete: { mid: 0xa9a9a3, dark: 0x8c8c87, light: 0xc4c2ba },
  glass: { glass: 0x5e7480, frame: 0x3a3f44, broken: 0x16191c, glint: 0xfff4dc },
  roof: { tiles: 0x8a3e2e, slate: 0x5a4a42, flat: 0x6e6e6a, black: 0x37393c, thatch: 0x7a6a50, orange: 0xa3573a },
  foliage: { dark: 0x3e5f34, mid: 0x4f7a3a, light: 0x6b8f3e, trunk: 0x5b4636 },
  ground: { grass: 0x5f8a45, paving: 0x9a968c, asphalt: 0x4b4f55, mark: 0xeeeade, soil: 0x4a3b2c },
  /** Shop and civic branding: the blue and yellow of a furniture warehouse, a mosque's gold finial, a hospital's red cross, a station's blue lamp. */
  civic: { storeBlue: 0x0a4f9e, storeYellow: 0xf4c317, gold: 0xd8b24a, crossRed: 0xc5262d, lampBlue: 0x2f7be0, signWhite: 0xf3f1ea, fuelRed: 0xd1262e, pad: 0x6b7076, padMark: 0xe6e2d4, sail: 0xe3dfd0, sailSpar: 0x4a3a2e },
  accent: { red: 0x8a3e2e, teal: 0x3f6e6a, ochre: 0xc9a43e, green: 0x2f5a3c, blue: 0x2e4a66 },
  /**
   * Cars: paints as seen on European streets (greys, white, black and silver most, then dark blue
   * and red, a few greens, browns and bright ones), the wedge pickup's stainless steel, and the
   * parts that are never painted: tyres, wheels, black trim and wheel wells, lights, indicators,
   * number plates. Glass is `glass`. How often each paint is picked is in cars/settings.ts.
   */
  car: {
    paint: {
      darkGrey: 0x4a4e52,
      grey: 0x7a7f83,
      white: 0xe6e5e0,
      black: 0x1c1d1f,
      silver: 0xb4b8ba,
      darkBlue: 0x22324a,
      blue: 0x3d5a7a,
      red: 0x7e1f1c,
      green: 0x2f4a3a,
      brown: 0x8a7458,
      yellow: 0xd2a32a,
      orange: 0xc4602a,
    },
    steel: { brushed: 0xa9acab, dark: 0x8e9192 },
    tyre: 0x1e1f21,
    rim: 0x9da2a6,
    trim: 0x2c2f33,
    well: 0x111214,
    headlight: 0xe9e6d6,
    taillight: 0xa3201b,
    indicator: 0x9a6a2a,
    plate: 0xe2dfd2,
    /** Lights when they are on: brake lights and blinking indicators. */
    brakeOn: 0xff3b2a,
    indicatorOn: 0xffa21c,
    /** Damage: a bullet hole, the opening of a broken window, the glass left in it, a windscreen's cracks, the smoke of a hurt engine and of a fire. */
    hole: 0x0e0e0f,
    brokenGlass: 0x0a0b0c,
    shard: 0x8fb4bd,
    crack: 0xdcebee,
    smoke: 0x5a5856,
    soot: 0x262422,
  },
  bicycle: { frame: 0x318e89, damaged: 0x435b58, rubber: 0x292c30, metal: 0x8c979b, track: 0x9a5146 },
  food: { bun: 0xe7a352, filling: 0x7b4032, lettuce: 0x609638, pie: 0xad3548 },
  pickup: { ready: 0xffd24f, locked: 0xa2a9ae },
  weapon: { olive: 0x4d5636, wood: 0x7a4a28, black: 0x1d1f22, steel: 0x33363b, bluing: 0x26282c, orange: 0x8a4a22 },
  /** A nuke: its mushroom cloud's smoke (dark to light), the flash, and the target rings in the top view. */
  nuke: {
    smoke: [0x4c4643, 0x5d5550, 0x6a5a4e, 0x6e6660, 0x7d7570, 0x8a827b],
    flash: 0xfffdf4,
    ringBlow: 0xfff07a,
    ringFlat: 0xff2a2a,
    ringEdge: 0xffa020,
    ringFill: 0x7a1010,
  },
  /** Fire from the white-hot middle outwards, and what it leaves behind. */
  fire: { white: 0xfff2b0, yellow: 0xffc23a, orange: 0xf2711c, red: 0xc2340f },
  /** A ball of fire cooling down, white-hot first, then soot (blast/fireball.ts). */
  heat: [0xfffbe6, 0xffe27a, 0xffad33, 0xff6a14, 0xd83a10, 0x7a2210, 0x2e1c16, 0x1c1a19],
  /** A burning fuel station: the flames, hot and cool (the smoke is `smoke.black`). */
  fuelFire: { flame: 0xff8a1c, hot: 0xffd04a },
  smoke: { black: 0x1f1d1c, dark: 0x2e2c2a, mid: 0x55514c, trail: 0xd8d5cd, dust: 0xa8977c },
  /** The inside of a blown-up body, and a burnt surface. */
  flesh: { red: 0x9c1010, dark: 0x5e0606 },
  /** Inside a building, seen through a hole: plaster walls and ceilings, floors, broken concrete. */
  interior: { plaster: 0xd8d3c8, floor: 0x9a8670, concrete: 0x8e8b84 },
  burnt: { scorch: 0x24211e, rim: 0x3a342e, hollow: 0x0d0e10, side: 0x1b1917 },
} as const;
