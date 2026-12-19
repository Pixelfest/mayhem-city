/**
 * How sound behaves: how loud each sound is, how it fades and dulls with distance, how far the
 * crowd, traffic and fire are heard. The synthesiser's recipes (`synth.ts`) say what each sound is;
 * these numbers say how the world carries it. A city file can change them with `settings.sound`.
 */
import { mergeSettings } from '../core/settings';
import type { Sound } from '../core/sound';

export const SOUND_SETTINGS = {
  /**
   * When the world says something made a noise (read by the modules that emit the cues):
   * a piece of a building this big (m, the root of its area) or more lands as a `collapse`, not
   * `rubble`; you landing faster than `landSpeed` m/s is heard; one shard in `shardsPerTinkle` that
   * lands tinkles; a burst of `burstPerSplat` bits of blood is one splat; `grownUpsScream` of the
   * grown-ups who run scream (children always do), picked by their id.
   */
  cues: { collapseSize: 4, landSpeed: 2, shardsPerTinkle: 8, burstPerSplat: 14, grownUpsScream: 0.67 },
  /** Overall volume (0…1). */
  master: 0.7,
  /** Metres per second: a far explosion is heard after it is seen. */
  speedOfSound: 343,
  /**
   * Within this distance (m) a sound is at full loudness; beyond it, it fades as
   * (reference ÷ distance) ^ `falloff`: 1 is the inverse distance of open air, more fades faster
   * (streets, walls and the town's own noise swallow a sound sooner).
   */
  reference: 4,
  falloff: 1.6,
  /** The lowpass cutoff (Hz) right by you; air takes the top off with distance. */
  brightest: 18000,
  /** …falling to 1/e of that every so many metres… */
  airDistance: 90,
  /** …but never below this (Hz). */
  dullest: 500,
  /** Behind you, the cutoff is this share of what it would be in front. */
  behind: 0.55,
  /** The share sent to the street's echo: near nothing close by, up to `echo.most` far away, half of that at `echo.half` m. */
  echo: { most: 0.6, half: 60 },
  /** Below this gain a one-shot is not played at all. */
  quietest: 0.002,
  /** At most this many of one sound start in a frame, the loudest (a nuke breaks hundreds of windows at once). */
  perFrame: 6,
  /** How much each sound's loudness is at the reference distance (1: full). */
  loudness: {
    pistol: 0.55,
    rifle: 0.6,
    dryFire: 0.25,
    reload: 0.35,
    launch: 0.7,
    hitHard: 0.35,
    hitMetal: 0.4,
    hitWood: 0.4,
    hitFlesh: 0.4,
    step: 0.12,
    land: 0.25,
    scream: 0.55,
    screamChild: 0.55,
    pain: 0.5,
    death: 0.45,
    bodyFall: 0.4,
    splat: 0.4,
    limb: 0.35,
    glass: 0.5,
    tinkle: 0.18,
    explosion: 1,
    ignite: 0.5,
    rubble: 0.4,
    collapse: 0.8,
    treeBreak: 0.7,
    horn: 0.45,
    crash: 0.7,
    carAlarm: 0.35,
    nuke: 1,
    switch: 0.25,
  } satisfies Record<Sound, number>,
  /**
   * Sounds heard much further than others: their reference distance (m) instead of `reference`.
   * An explosion is loud a block away; the nuke across the whole town.
   */
  carries: { explosion: 40, collapse: 30, nuke: 600, launch: 8, rifle: 6, pistol: 5, horn: 6, carAlarm: 8, scream: 5, screamChild: 5 } as Partial<Record<Sound, number>>,
  /** Sounds whose `size` is how long they take (s), not how big they are. */
  sizeIsLength: ['reload'] as Sound[],
  /** Loudness grows with size as size ^ this. */
  sizeLoudness: 0.5,
  /** Footsteps of people walking within `radius` m (along the ground): `loudness` at most; with `people` of them it is as busy as it gets. */
  steps: { radius: 30, loudness: 0.25, people: 25 },
  /**
   * Talking: people standing or walking within `together` m of each other are a group, and a group
   * of two or more talks, one at a time (someone alone is quiet). The nearest `groups` within
   * `radius` m are heard, each at `loudness`.
   */
  talk: { together: 1.8, groups: 3, radius: 30, loudness: 0.3 },
  /** Fleeing and hurt people near you scream now and then: chance per second, per person, within `radius` m. */
  panic: { radius: 60, perSecond: 0.25 },
  /** Spatial gain and reference distance for a vehicle's ongoing siren. */
  siren: { loudness: 0.48, reference: 13 },
  /** Traffic: the nearest so many moving cars each get an engine, within `radius` m. */
  traffic: { engines: 6, radius: 70, loudness: 0.35, topSpeed: 14 },
  /** Fire: burning things within `radius` m add to the roar. */
  fire: { radius: 60, loudness: 0.6, things: 4 },
  /** Wind and the town far away: always there, louder the higher you are (`top` m: full). */
  wind: { loudness: 0.08, high: 0.25, top: 250 },
  /** A rocket in flight. */
  rocket: { loudness: 0.6 },
  /** Slow motion plays sounds slower and lower: playback rate = time scale ^ this, within `rate`. */
  slowMotion: { power: 0.5, rate: [0.35, 1.6] as [number, number] },
};

export type SoundSettings = typeof SOUND_SETTINGS;

export const soundSettings = (city: { settings?: Record<string, unknown> }): SoundSettings => mergeSettings(SOUND_SETTINGS, city.settings?.sound, 'settings.sound');
