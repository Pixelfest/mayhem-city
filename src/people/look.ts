import { DEFAULT_STYLE, HAIR_FOR, type BodyKind, type HairStyle, type PersonStyle } from '../core/city';
import { PALETTE } from '../world/palette';
import type { Rng } from '../core/rng';

/** How one person looks. Everything is generated from a seed, so it is the same on every run. */
export interface PersonLook {
  kind: BodyKind;
  /** Which model builds this person: its shapes, face and walk. */
  style: PersonStyle;
  /** Metres, feet to top of head. */
  height: number;
  /** Width factor: 0.85 slim … 1.25 broad. */
  build: number;
  skin: number;
  shirt: number;
  pants: number;
  shoes: number;
  hair: number;
  /** Hair or hat (hair.ts). */
  hairStyle: HairStyle;
  /** The colour of hats, hair ties and clips. */
  cap: number;
}

export type { HairStyle };

export const MISSION_SKIN = PALETTE.people.missionSkin;

const SKIN = [0xffdbac, 0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0x5c3a1e];
const SHIRT = [0xd94f4f, 0x3f7fd9, 0x46a35a, 0xf2c14e, 0xffffff, 0x2b2b2b, 0x8e5bd1, 0xf28c3a, 0x4fc4c4, 0xa4a4a4];
const PANTS = [0x2c3e66, 0x3b3b3b, 0x6b5a45, 0x1f1f1f, 0x4a5d3a, 0x8a8f99];
const SHOES = [0x1a1a1a, 0x5a3b22, 0xeeeeee, 0x7a1f1f];
const HAIR = [0x1b1209, 0x3b2414, 0x6e4a26, 0xc9a25a, 0x8a3b1a, 0x9a9a9a];
const CAPS = [0xc0392b, 0x2c6fbb, 0x222222, 0xf1c40f];

/** Height range in metres per body kind. A normal man is 1.80 m (CONTEXT.md, "Scale"). */
const HEIGHT: Record<BodyKind, readonly [number, number]> = {
  male: [1.66, 1.94],
  female: [1.5, 1.82],
  // Between the two. The height is the first thing drawn, so with one seed it is always in between.
  neutral: [1.58, 1.88],
  boy: [1.05, 1.35],
  girl: [1.05, 1.35],
  child: [1.05, 1.35],
};

/** Body proportions as fractions of the height. */
interface Proportions {
  legRatio: number;
  torsoRatio: number;
  headRatio: number;
  /** Shoulder width (before the build factor). */
  shoulders: number;
  torsoDepth: number;
  /** Hip width relative to the shoulders. */
  hips: number;
  armRatio: number;
  armWidth: number;
  legWidth: number;
}

/** Man A's build as a child: shorter legs, a bigger head, chunkier limbs. */
const KID: Proportions = { legRatio: 0.42, torsoRatio: 0.32, headRatio: 0.102, shoulders: 0.225, torsoDepth: 0.13, hips: 0.9, armRatio: 0.3, armWidth: 0.055, legWidth: 0.082 };

/** The proportions of each kind's model. Keep legs + torso + neck (0.03) + 2.1 × head close to 1. */
const KINDS: Record<BodyKind, Proportions> = {
  male: { legRatio: 0.49, torsoRatio: 0.32, headRatio: 0.072, shoulders: 0.245, torsoDepth: 0.125, hips: 0.78, armRatio: 0.32, armWidth: 0.056, legWidth: 0.078 },
  female: { legRatio: 0.48, torsoRatio: 0.32, headRatio: 0.074, shoulders: 0.215, torsoDepth: 0.115, hips: 1.06, armRatio: 0.31, armWidth: 0.043, legWidth: 0.076 },
  // Man A, narrowed and with hips between his and the woman's.
  neutral: { legRatio: 0.485, torsoRatio: 0.32, headRatio: 0.073, shoulders: 0.222, torsoDepth: 0.12, hips: 0.9, armRatio: 0.315, armWidth: 0.047, legWidth: 0.07 },
  boy: KID,
  girl: { ...KID, shoulders: 0.215, armWidth: 0.05, legWidth: 0.078 },
  child: KID,
};

export function randomLook(rng: Rng, kind: BodyKind = 'male', style: PersonStyle = DEFAULT_STYLE[kind]): PersonLook {
  const [lo, hi] = HEIGHT[kind];
  return {
    kind,
    style,
    height: rng.range(lo, hi),
    build: rng.range(0.85, 1.25),
    skin: rng.pick(SKIN),
    shirt: rng.pick(SHIRT),
    pants: rng.pick(PANTS),
    shoes: rng.pick(SHOES),
    hair: rng.pick(HAIR),
    hairStyle: rng.pick(HAIR_FOR[kind]),
    cap: rng.pick(CAPS),
  };
}

/** Body proportions, in metres, for a look. */
export function personDims(look: PersonLook) {
  const P = KINDS[look.kind];
  const H = look.height;
  const b = look.build;
  const legH = P.legRatio * H;
  const torsoH = P.torsoRatio * H;
  const neckH = 0.03 * H;
  const headR = P.headRatio * H;
  const torsoTop = legH + torsoH;
  const torsoW = P.shoulders * H * b;
  return {
    legH,
    legW: P.legWidth * H * b,
    /** Height of the foot: the ankle joint sits this far above the ground. */
    footH: 0.04 * H,
    torsoH,
    torsoW,
    torsoD: P.torsoDepth * H * b,
    hipW: torsoW * P.hips,
    hipH: 0.06 * H,
    torsoTop,
    armL: P.armRatio * H,
    armW: P.armWidth * H * b,
    handL: 0.06 * H,
    neckH,
    headR,
    headY: torsoTop + neckH + headR,
    /** Eye height above the feet, for the first-person camera. */
    eyeY: torsoTop + neckH + headR * 1.15,
  };
}

export type PersonDims = ReturnType<typeof personDims>;
