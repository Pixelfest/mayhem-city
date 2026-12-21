/**
 * The town's walkers (how many there are, who walks together and how they behave), dying and what a
 * bullet shows. A city file may
 * change any of it with `settings.people`. (People's proportions still live in look.ts.)
 */
import { mergeSettings } from '../core/settings';
import { checkPeriods, LEVELS } from '../incidents/rhythm';
import { DEATHS } from './deaths';

export const PEOPLE_SETTINGS = {
  /** Walkers per lot of the town (all lots count): a whole number from 1 to 10, or 0 for none. */
  perLot: 4,
  /**
   * Where walkers start and come out: a sidewalk draws people by its length times the floor space
   * of the buildings with a door within `radius` (m), never less than `least` of the busiest's per
   * metre; a door lets people out by its building's floor space. So the centre is busy and the
   * suburbs quiet.
   */
  crowd: { radius: 80, least: 0.08 },
  /** Share of all walkers who are children; they only walk with an adult. */
  childShare: 0.05,
  /** Children one adult takes along, at least and at most. */
  childrenPerGroup: [1, 3] as [number, number],
  /** Share of the groups with children that have a second adult. */
  secondAdultShare: 0.3,
  /** Share of the other adults who walk in twos. */
  pairShare: 0.05,

  /** How far from the kerb the middle of the walkway lies (m); street trees stand at 0.55. */
  lane: 1.2,
  /** How far right of that middle you walk, at least and at most (m), so two streams pass. */
  keepRight: [0.1, 0.4] as [number, number],
  /** Metres before and after a corner over which you drift to the middle of the walkway. */
  cornerEase: 1.5,
  /**
   * How much each way on is preferred where ways meet. `jaywalk` is crossing mid-block. Front
   * paths are only taken by someone going indoors.
   */
  weights: { sidewalk: 10, zebra: 3, jaywalk: 0.4, park: 1.5, square: 1.5, parkPath: 0.5, inside: 6 },
  /** Shortest street (m) that gets a spot where people cross mid-block, and how often one has it. */
  jaywalkStreet: 30,
  jaywalkShare: 0.6,

  /** Seconds between two times of standing still, and how long that lasts. */
  pauseEvery: [20, 90] as [number, number],
  pauseFor: [3, 15] as [number, number],
  /** Seconds outside before heading for the next front door. */
  outdoorsFor: [30, 240] as [number, number],
  /** Seconds indoors before coming out of a door somewhere in town. */
  indoorsFor: [3, 30] as [number, number],

  /** How far behind the leader a child walks (m), and how far to the side. */
  childBehind: [0.5, 2.2] as [number, number],
  childAside: 0.8,
  /** How far apart a pair walks, side by side (m). */
  pairAside: 0.75,
  /** How far behind the leader the other adult walks (m). */
  pairBehind: 0.15,
  /** Seconds between two changes of where the children walk. */
  shuffleEvery: [2, 8] as [number, number],
  /** How much faster than their pace the leader and the others can go to catch up. */
  catchUp: { leader: 1.4, follower: 1.5 },
  /** How much of the leader's trail is kept for the others (m). */
  trail: 6,
  /** Furthest from the middle of a sidewalk or crossing anyone goes (m): never in a wall. */
  stray: 0.6,
  /** The leader waits when someone of the group is further away than this (m). */
  waitBeyond: 3.5,

  /** How much room walkers give each other, tree trunks and you (m, centre to centre). */
  space: 0.6,
  treeSpace: 0.55,
  playerSpace: 1.1,
  /** Furthest someone steps aside (m): for others and trees, and for you. */
  aside: 0.45,
  asideForYou: 0.9,
  /** How much stepping aside leans to your own right, so two who meet head on pass. */
  rightBias: 0.6,
  /** Someone going indoors vanishes this close to the door (m). */
  doorReach: 0.6,
  /** Walkers this close to you (m) have a body you can bump into. */
  bodyRange: 12,
  /**
   * Simulation LOD: a group takes a step every this many simulation steps on each level of its
   * leader's cell (full, edge, far; `INCIDENT_SETTINGS.levels`), the groups in turn, each step
   * covering the time since its last. Far away nobody sees the difference, and it cuts what a big
   * town's walkers cost. Powers of two, never finer further out.
   */
  stepEvery: [1, 2, 8] as [number, number, number],
  /**
   * Stepping aside is worked out about every this many simulation steps (walkers in turn, each
   * covering that much time): it changes slowly, and it is the dearest part of a walker's step.
   */
  avoidEvery: 3,

  /** Dying (see deaths.ts for what each looks like). */
  death: {
    /** Seconds each death takes. */
    seconds: { plank: 0.8, knees: 1.25, spin: 1.0, stagger: 1.25, crumple: 0.9 },
    /** Those times are stretched by a factor in this range, so no two fall quite alike. */
    pace: [0.9, 1.15] as [number, number],
    /** Seconds someone already down takes to go limp. */
    limp: 0.6,
    /** The deaths to draw from, by what killed: head, torso from front or back, from the side, a limb. */
    choose: { head: ['plank', 'crumple'], torso: ['knees', 'stagger', 'crumple'], side: ['spin', 'crumple'], limb: ['crumple', 'knees', 'spin'] },
    /** Metres someone stumbles before toppling, at least and at most. */
    stagger: [0.7, 1.3] as [number, number],
    /** How far (radians) arms and legs may end up from the pose. */
    looseness: 0.25,
    /** Room (share of their height) needed to fall into; with a wall nearer, they crumple on the spot. */
    room: 0.55,
  },

  /** What you see when a bullet goes in. */
  impact: {
    /** Seconds the body jerks, and how far (radians). */
    joltTime: 0.22,
    joltStrength: 0.4,
    /** With it: how far the body hops (m per radian of jolt) and each arm kicks (left, right). */
    joltHop: 0.08,
    joltArms: [1.2, 0.8] as [number, number],
    /** Size (m) of the wound where the bullet goes in, and of the bigger one where it comes out. */
    entryWound: 0.045,
    exitWound: 0.085,
    /** Pieces in the red burst at the wound: for the body and the head. */
    burst: { body: 14, head: 30 },
    /** Size (m), speed (m/s) and seconds of those pieces. */
    burstSize: [0.025, 0.06] as [number, number],
    burstSpeed: [0.8, 2.6] as [number, number],
    burstTime: 0.3,
    /** Each piece lasts that time stretched by a factor in this range. */
    burstLife: [0.6, 1.3] as [number, number],
    /** How much of its speed is carried along the bullet's way, from back out to onwards. */
    burstAlong: [-0.5, 1.5] as [number, number],
  },
};

export type PeopleSettings = typeof PEOPLE_SETTINGS;

export const PER_LOT = { min: 1, max: 10 } as const;

export const isPerLot = (v: number): boolean => Number.isInteger(v) && v >= PER_LOT.min && v <= PER_LOT.max;

export function peopleSettings(city: { settings?: Record<string, unknown> }): PeopleSettings {
  const s = mergeSettings(PEOPLE_SETTINGS, city.settings?.people, 'settings.people');
  if (s.perLot !== 0 && !isPerLot(s.perLot)) throw new Error(`Invalid city file:\n- settings.people.perLot: expected a whole number from ${PER_LOT.min} to ${PER_LOT.max}, or 0`);
  for (const [cause, kinds] of Object.entries(s.death.choose))
    if (!kinds.length || kinds.some((k) => !(DEATHS as readonly string[]).includes(k)))
      throw new Error(`Invalid city file:\n- settings.people.death.choose.${cause}: expected deaths out of ${DEATHS.join(', ')}`);
  checkPeriods(s.stepEvery, LEVELS, 'settings.people.stepEvery');
  return s;
}
