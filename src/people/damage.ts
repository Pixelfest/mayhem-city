import type { BodyKind } from '../core/city';

/**
 * What a bullet does to a person. This is the only place the rules are written down: every model
 * and style goes through it. No three.js, so it is easy to read and test.
 *
 *   head              dead
 *   neck              the head comes off: dead
 *   torso (with hips) damage points (see GUN_DAMAGE): 6 kill, a pistol torso hit is 3
 *   arm or leg part   blown off from there down (from the AK also 1 point)
 *   two parts off     dead
 *   a leg part off    falls and crawls away
 *   an arm part off,
 *   or a torso hit    panics and runs
 *
 * Children are never wounded; shooting near them only makes them run.
 *
 * An explosion goes by how far away you are (the radii are the blast's settings):
 *
 *   gib         blown into pieces
 *   dismember   loses limbs and dies
 *   knockdown   dies, or loses one limb
 *   panic       unhurt, runs
 *
 * A wall between you and the blast leaves only the panic, and children only ever panic.
 * Flying rubble that hits you counts as a bullet in the head or the body; it takes nothing off.
 */
export const ZONES = ['head', 'neck', 'torso', 'upperArm', 'forearm', 'hand', 'thigh', 'shin', 'foot'] as const;
export type Zone = (typeof ZONES)[number];
export type Side = 'L' | 'R';

export const ARM_ZONES: readonly Zone[] = ['upperArm', 'forearm', 'hand'];
export const LEG_ZONES: readonly Zone[] = ['thigh', 'shin', 'foot'];

export const DAMAGE_TO_KILL = 6;
export const PARTS_LOST_TO_KILL = 2;

/** What hits someone: one of the guns, or anything else (rubble, a blast) that counts as the pistol. */
export type Gun = 'pistol' | 'rifle';
/** Damage points of one hit, by where it lands. Every AK hit counts, wherever it lands. */
export const GUN_DAMAGE: Record<Gun, { torso: number; limb: number }> = {
  pistol: { torso: 3, limb: 0 },
  rifle: { torso: 1, limb: 1 },
};

/** A part that was shot off: from that point of that limb down. */
export interface Loss {
  zone: Zone;
  side: Side;
}

export interface Health {
  torsoHits: number;
  /** Damage points; `DAMAGE_TO_KILL` kill. */
  damage: number;
  lost: Loss[];
  dead: boolean;
}

/** How someone is doing: `panic` runs, `crawl` drags themselves away. */
export type Condition = 'fine' | 'panic' | 'crawl' | 'dead';

export const healthy = (): Health => ({ torsoHits: 0, damage: 0, lost: [], dead: false });

const CHILDREN: readonly BodyKind[] = ['boy', 'girl', 'child'];
export const canBeWounded = (kind: BodyKind): boolean => !CHILDREN.includes(kind);

/** A hit here takes something off: a limb from there down, or (the neck) the head. */
export const severs = (zone: Zone): boolean => zone === 'neck' || ARM_ZONES.includes(zone) || LEG_ZONES.includes(zone);

/**
 * Take one bullet in `zone`; changes `health`. `side` matters for limbs only. The caller removes
 * the part from the model (anatomy.ts) and only passes zones that are still there.
 */
export function takeHit(health: Health, zone: Zone, side: Side, gun: Gun = 'pistol'): Condition {
  if (zone === 'head' || zone === 'neck') health.dead = true;
  else if (zone === 'torso') {
    health.torsoHits++;
    health.damage += GUN_DAMAGE[gun].torso;
  } else {
    health.lost.push({ zone, side });
    health.damage += GUN_DAMAGE[gun].limb;
  }
  if (health.damage >= DAMAGE_TO_KILL || health.lost.length >= PARTS_LOST_TO_KILL) health.dead = true;
  return condition(health);
}

export type BlastEffect = 'gib' | 'dismember' | 'knockdown' | 'panic' | 'none';

/** Metres from the blast up to which each effect reaches. */
export interface BlastRadii {
  gib: number;
  dismember: number;
  knockdown: number;
  panic: number;
}

/** What a blast `distance` metres away does to someone. `shielded`: a wall is in between. */
export function blastEffect(distance: number, radii: BlastRadii, kind: BodyKind, shielded: boolean): BlastEffect {
  if (distance > radii.panic) return 'none';
  if (shielded || !canBeWounded(kind) || distance > radii.knockdown) return 'panic';
  if (distance <= radii.gib) return 'gib';
  return distance <= radii.dismember ? 'dismember' : 'knockdown';
}

export function condition(health: Health): Condition {
  if (health.dead) return 'dead';
  if (health.lost.some((l) => LEG_ZONES.includes(l.zone))) return 'crawl';
  return health.lost.length || health.torsoHits ? 'panic' : 'fine';
}
