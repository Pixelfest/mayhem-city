/**
 * Sound cues: what the simulation says made a noise, where and how big. No DOM, no audio: the page
 * side (`src/audio/`) drains the cues each frame and plays them. Modules call `world.sound.emit`
 * when something happens; nothing here changes what happens, so sound never touches the seeded
 * random numbers and a test run is the same with or without it.
 */
export const SOUNDS = [
  // Guns and the launcher.
  'pistol',
  'rifle',
  'dryFire',
  'reload',
  'launch',
  // A bullet arriving.
  'hitHard',
  'hitMetal',
  'hitWood',
  'hitFlesh',
  // People.
  'step',
  'land',
  'scream',
  'screamChild',
  'pain',
  'death',
  'bodyFall',
  // Gore.
  'splat',
  'limb',
  // Glass.
  'glass',
  'tinkle',
  // Fire and blasts.
  'explosion',
  'ignite',
  'rubble',
  'collapse',
  // Trees.
  'treeBreak',
  // Cars.
  'horn',
  'crash',
  'carAlarm',
  // The nuke.
  'nuke',
  // The page: switching weapons.
  'switch',
] as const;
export type Sound = (typeof SOUNDS)[number];

/** One noise: `size` scales how loud and how big it is (1 is the usual one). */
export interface SoundCue {
  sound: Sound;
  x: number;
  y: number;
  z: number;
  size: number;
}

/** Cues kept until the page drains them; beyond this the oldest go (tests and node never drain). */
const MOST_QUEUED = 512;
/**
 * Most cues of one sound per simulation step: a nuke breaks thousands of panes at once, and what
 * you hear is the same with a few. They are still counted.
 */
const MOST_PER_STEP = 24;

export class SoundCues {
  private readonly queue: SoundCue[] = [];
  /** Cues per sound since the start (for tests: `mc.snapshot().sound`). */
  readonly counts: Partial<Record<Sound, number>> = {};
  private readonly thisStep = new Map<Sound, number>();

  emit(sound: Sound, x: number, y: number, z: number, size = 1): void {
    this.counts[sound] = (this.counts[sound] ?? 0) + 1;
    const n = this.thisStep.get(sound) ?? 0;
    this.thisStep.set(sound, n + 1);
    if (n >= MOST_PER_STEP) return;
    this.queue.push({ sound, x, y, z, size });
    if (this.queue.length > MOST_QUEUED) this.queue.shift();
  }

  /** Each world step starts a fresh count for the per-step limit. */
  newStep(): void {
    this.thisStep.clear();
  }

  /** Take the cues waiting so far, oldest first. */
  drain(): SoundCue[] {
    return this.queue.splice(0, this.queue.length);
  }

  snapshot(): Partial<Record<Sound, number>> {
    return { ...this.counts };
  }
}
