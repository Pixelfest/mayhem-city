import type { Rng } from '../core/rng';
import { personDims, type PersonLook } from './look';
import { blend, lyingDead, type Posture } from './reactions';
import type { PeopleSettings } from './settings';
import type { PersonRig } from './walk';

/**
 * The ways of dying: each a short row of key poses (no physics, only joints turn), so a death costs
 * no more than any other pose and nothing once it is over. How long they take and which wound gets
 * which are settings (`PEOPLE_SETTINGS.death`); here are only the shapes.
 *
 *   plank     goes over stiff, with a small bounce
 *   knees     clutches the chest, drops to the knees, waits, pitches onto the face
 *   spin      twirls half round and lands on the side
 *   stagger   stumbles with the bullet, arms flailing, then topples
 *   crumple   the legs give out; a curled heap where they stood
 */
export const DEATHS = ['plank', 'knees', 'spin', 'stagger', 'crumple'] as const;
export type DeathKind = (typeof DEATHS)[number];

/** What killed them, as far as the choice of death goes. */
export type DeathCause = 'head' | 'torso' | 'side' | 'limb';

export interface Key {
  /** Seconds from the start. */
  t: number;
  pose: Posture;
  /** Metres moved along the fall by now (stagger). */
  travel: number;
  /** Speeds up like a fall; otherwise it eases in and out. */
  fall: boolean;
}

export interface Death {
  /** Null for someone who was down already: they only go limp. */
  kind: DeathKind | null;
  keys: Key[];
}

const FLAT = Math.PI / 2;

/**
 * Where the body's origin (between the feet) must go for the hips to stay above the spot, with the
 * body turned `yaw` and leant `roll` to the side.
 */
const overHips = (legH: number, yaw: number, roll: number) => ({ x: legH * Math.sin(roll) * Math.cos(yaw), z: -legH * Math.sin(roll) * Math.sin(yaw) });

/** Arms and legs never lie quite the same way twice. */
function loosen(pose: Posture, rng: Rng, by: number): Posture {
  const out: Posture = { ...pose };
  for (const name of ['shoulderL', 'shoulderR', 'hipL', 'hipR'] as const) {
    const [x, y, z] = out[name] ?? [0, 0, 0];
    out[name] = [x, y, z + rng.range(-by, by)];
  }
  for (const name of ['elbowL', 'elbowR'] as const) {
    const [x, y, z] = out[name] ?? [0, 0, 0];
    out[name] = [x + rng.range(0, by * 2), y, z];
  }
  return out;
}

/**
 * Gravity for someone lying on a side (`side` as the roll): the top arm and leg drop over the body
 * to the ground, and the others lie along it. Without it they stay held out level, as if stiff.
 */
function flop(pose: Posture, look: PersonLook, side: 1 | -1, rng: Rng, by: number): Posture {
  const d = personDims(look);
  const out: Posture = { ...pose };
  /** How far a limb of this length, starting this high, turns for its end to reach the ground. */
  const reach = (height: number, length: number) => Math.asin(Math.min(0.95, height / length));
  const top = side > 0 ? 'R' : 'L';
  for (const s of ['L', 'R'] as const) {
    const upper = s === top;
    const leg = upper ? reach(d.torsoW * 0.5 + d.hipW * 0.5 - d.legW, d.legH) : 0.08;
    const arm = upper ? reach(d.torsoW - d.armW, d.armL) : 0;
    // Where along the ground they end up differs; how high they are does not.
    out[`hip${s}`] = [(out[`hip${s}`]?.[0] ?? 0) + rng.range(-by, by), 0, -side * leg];
    out[`shoulder${s}`] = [(out[`shoulder${s}`]?.[0] ?? 0) + rng.range(-by, by), 0, -side * arm];
  }
  // The head and chest sag too.
  const [x, y] = out.spine ?? [0, 0, 0];
  out.spine = [x, y, -side * 0.15];
  return out;
}

/** Someone who was down already: from where they lie, flat on the face. */
export function goLimp(look: PersonLook, time: number): Death {
  return { kind: null, keys: [{ t: time, pose: lyingDead(look, false), travel: 0, fall: true }] };
}

/**
 * The key poses of one death. `back`: falls on the back (hit from the front); `side` (±1) mirrors
 * the ones that go to one side.
 */
export function death(kind: DeathKind, look: PersonLook, rig: PersonRig, back: boolean, side: 1 | -1, settings: PeopleSettings['death'], rng: Rng): Death {
  const d = personDims(look);
  const speed = rng.range(settings.pace[0], settings.pace[1]);
  const time = settings.seconds[kind] * speed;
  const keys: Key[] = [];
  /** A key `at` this share of the whole time. */
  const key = (at: number, pose: Posture, travel = 0, fall = false) => keys.push({ t: at * time, pose, travel, fall });
  const rest = (pose: Posture, travel = 0) => key(1, loosen(pose, rng, settings.looseness), travel, true);
  /** Which way a lean goes: back is +. */
  const to = back ? 1 : -1;

  if (kind === 'plank') {
    const flat = lyingDead(look, back);
    const stiff: Posture = { ...flat, spine: [0, 0, 0], hipL: [0, 0, -0.06], hipR: [0, 0, 0.06], kneeL: [0, 0, 0], kneeR: [0, 0, 0], shoulderL: [0.2, 0, -0.5], shoulderR: [0.2, 0, 0.5] };
    key(0.14, { tip: to * 0.1, y: 0, z: 0, spine: [0.35 * to, 0, 0], shoulderL: [0.5, 0, -0.9], shoulderR: [0.5, 0, 0.9], elbowL: [0.4, 0, 0], elbowR: [0.4, 0, 0] });
    key(0.75, stiff, 0, true);
    key(0.87, { ...stiff, tip: to * (FLAT - 0.12), y: flat.y + 0.08 });
    rest(flat);
  } else if (kind === 'knees') {
    const clutch: Posture = { tip: 0, y: -0.05, z: 0, spine: [-0.4, 0, 0], hipL: [0.3, 0, 0], hipR: [0.15, 0, 0], kneeL: [-0.55, 0, 0], kneeR: [-0.35, 0, 0], shoulderL: [0.65, 0, 0.35], shoulderR: [0.65, 0, -0.35], elbowL: [1.8, 0, 0], elbowR: [1.8, 0, 0] };
    const kneeling: Posture = { tip: 0, y: -rig.shin + 0.06, z: 0, spine: [-0.15, 0, 0], kneeL: [-FLAT, 0, 0], kneeR: [-FLAT, 0, 0], shoulderL: [0.35, 0, 0.2], shoulderR: [0.35, 0, -0.2], elbowL: [1.2, 0, 0], elbowR: [1.2, 0, 0] };
    key(0.18, clutch);
    key(0.4, kneeling, 0, true);
    key(0.64, { ...kneeling, spine: [-0.45, 0, 0.12 * side], shoulderL: [0.1, 0, -0.1], shoulderR: [0.1, 0, 0.1], elbowL: [0.2, 0, 0], elbowR: [0.2, 0, 0] });
    rest(lyingDead(look, false));
  } else if (kind === 'spin') {
    const half = side * Math.PI;
    const roll = side * FLAT;
    const flung: Posture = { tip: 0, y: -0.05, z: 0, yaw: half * 0.45, spine: [0, 0.5 * side, 0], hipL: [0.3, 0, -0.15], hipR: [-0.3, 0, 0.15], kneeL: [-0.3, 0, 0], kneeR: [-0.5, 0, 0], shoulderL: [0.3, 0, -1.5], shoulderR: [0.3, 0, 1.5], elbowL: [0.3, 0, 0], elbowR: [0.3, 0, 0] };
    key(0.3, flung);
    key(0.6, { ...flung, y: -0.12, yaw: half * 0.9, roll: roll * 0.3, ...overHips(d.legH * 0.3, half * 0.9, roll * 0.3), kneeL: [-0.8, 0, 0], kneeR: [-0.9, 0, 0] });
    const landed: Posture = { tip: 0, y: d.torsoW * 0.5, yaw: half, roll, ...overHips(d.legH, half, roll), spine: [-0.2, 0, 0], hipL: [0.5, 0, 0], hipR: [0.15, 0, 0], kneeL: [-0.9, 0, 0], kneeR: [-0.35, 0, 0], shoulderL: [1.3, 0, 0], shoulderR: [0.5, 0, 0], elbowL: [0.5, 0, 0], elbowR: [0.7, 0, 0] };
    // The body lands first; the top arm and leg follow it down.
    key(0.82, landed, 0, true);
    key(1, flop(landed, look, side, rng, settings.looseness), 0, true);
  } else if (kind === 'stagger') {
    const far = rng.range(settings.stagger[0], settings.stagger[1]);
    // Backwards or forwards, the legs step the way the body goes.
    const step = (first: 1 | -1, lean: number, arm: number): Posture => ({
      tip: to * lean,
      y: -0.07,
      z: 0,
      spine: [0.3 * to, 0.25 * first, 0],
      hipL: [first > 0 ? -0.65 * to : 0.2 * to, 0, 0],
      hipR: [first > 0 ? 0.2 * to : -0.65 * to, 0, 0],
      kneeL: [first > 0 ? -0.7 : -0.2, 0, 0],
      kneeR: [first > 0 ? -0.2 : -0.7, 0, 0],
      shoulderL: [1.6 + arm, 0, -0.8],
      shoulderR: [1.6 - arm, 0, 0.8],
      elbowL: [0.6, 0, 0],
      elbowR: [0.6, 0, 0],
    });
    key(0.2, step(side, 0.08, 1.1), far * 0.35);
    key(0.4, step(side > 0 ? -1 : 1, 0.15, -1.1), far * 0.7);
    key(0.58, step(side, 0.3, 0.9), far * 0.92);
    rest(lyingDead(look, back), far);
  } else {
    const bend = 1.1;
    const squat: Posture = { tip: 0, y: -(rig.thigh + rig.shin) * (1 - Math.cos(bend)), z: 0, spine: [-0.5, 0, 0.15 * side], hipL: [bend, 0, -0.1], hipR: [bend, 0, 0.1], kneeL: [-2 * bend, 0, 0], kneeR: [-2 * bend, 0, 0], shoulderL: [0.3, 0, -0.2], shoulderR: [0.3, 0, 0.2], elbowL: [0.5, 0, 0], elbowR: [0.5, 0, 0] };
    const roll = side * FLAT;
    key(0.45, squat, 0, true);
    const landed: Posture = { tip: 0, y: d.torsoW * 0.5, yaw: 0, roll, ...overHips(d.legH * 0.7, 0, roll), spine: [-0.55, 0, 0], hipL: [1.25, 0, 0], hipR: [0.9, 0, 0], kneeL: [-1.6, 0, 0], kneeR: [-1.25, 0, 0], shoulderL: [1.0, 0, 0], shoulderR: [0.75, 0, 0], elbowL: [1.5, 0, 0], elbowR: [1.2, 0, 0] };
    key(0.75, landed, 0, true);
    // Then the top arm and leg drop, and the rest settles.
    key(1, flop({ ...landed, kneeL: [-1.2, 0, 0], kneeR: [-0.9, 0, 0], elbowL: [0.9, 0, 0], elbowR: [0.6, 0, 0] }, look, side, rng, settings.looseness), 0, true);
  }
  return { kind, keys };
}

export const deathTime = (d: Death): number => d.keys[d.keys.length - 1].t;

/** Pose the model `time` seconds into a death that started from `from`. Returns the metres travelled. */
export function poseDeath(model: Parameters<typeof blend>[0], from: Posture, dying: Death, time: number): number {
  let before = { t: 0, pose: from, travel: 0 };
  for (const next of dying.keys) {
    if (time < next.t) {
      const u = (time - before.t) / (next.t - before.t);
      const eased = next.fall ? u * u : u * u * (3 - 2 * u);
      blend(model, before.pose, next.pose, eased);
      return before.travel + (next.travel - before.travel) * u;
    }
    before = next;
  }
  blend(model, before.pose, before.pose, 1);
  return before.travel;
}
