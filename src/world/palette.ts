/**
 * The city's colours, by material family (see "Visual style" in CONTEXT.md). Buildings, lots and
 * plants pick from these; a new colour goes here first, so the whole city stays in one style.
 */
export const PALETTE = {
  plaster: { cream: 0xe8dcc4, sand: 0xd9c9a8, terracotta: 0xc98f6b, greyBlue: 0xb7c4c9 },
  brick: { red: 0x9e5b45, dark: 0x7e4a3a, light: 0xb07a5a },
  concrete: { mid: 0xa9a9a3, dark: 0x8c8c87, light: 0xc4c2ba },
  glass: { glass: 0x5e7480, frame: 0x3a3f44, broken: 0x16191c },
  roof: { tiles: 0x8a3e2e, slate: 0x5a4a42, flat: 0x6e6e6a },
  foliage: { dark: 0x3e5f34, mid: 0x4f7a3a, light: 0x6b8f3e, trunk: 0x5b4636 },
  ground: { grass: 0x5f8a45, paving: 0x9a968c, asphalt: 0x4b4f55, mark: 0xeeeade, soil: 0x4a3b2c },
  accent: { red: 0x8a3e2e, teal: 0x3f6e6a, ochre: 0xc9a43e },
  weapon: { olive: 0x4d5636, wood: 0x7a4a28, black: 0x1d1f22 },
  /** Fire from the white-hot middle outwards, and what it leaves behind. */
  fire: { white: 0xfff2b0, yellow: 0xffc23a, orange: 0xf2711c, red: 0xc2340f },
  /** A ball of fire cooling down, white-hot first, then soot (blast/fireball.ts). */
  heat: [0xfffbe6, 0xffe27a, 0xffad33, 0xff6a14, 0xd83a10, 0x7a2210, 0x2e1c16, 0x1c1a19],
  smoke: { black: 0x1f1d1c, dark: 0x2e2c2a, mid: 0x55514c, trail: 0xd8d5cd, dust: 0xa8977c },
  /** The inside of a blown-up body, and a burnt surface. */
  flesh: { red: 0x9c1010, dark: 0x5e0606 },
  /** Inside a building, seen through a hole: plaster walls and ceilings, floors, broken concrete. */
  interior: { plaster: 0xd8d3c8, floor: 0x9a8670, concrete: 0x8e8b84 },
  burnt: { scorch: 0x24211e, rim: 0x3a342e, hollow: 0x0d0e10, side: 0x1b1917 },
} as const;
