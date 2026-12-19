import { describe, expect, it } from 'vitest';
import { SOUNDS, SoundCues } from '../../src/core/sound';
import { SOUND_SETTINGS } from '../../src/audio/settings';
import { groupsOf, place, type Listener } from '../../src/audio/space';
import { BEDS, Mixer, makeBed, makeSound } from '../../src/audio/synth';

const SR = 48000;
/** At the origin, looking north (-z): right is +x. */
const YOU: Listener = { x: 0, y: 0, z: 0, rx: 1, ry: 0, rz: 0, fx: 0, fy: 0, fz: -1 };

describe('sound cues', () => {
  it('counts every cue, but queues only so many of one sound per step', () => {
    const cues = new SoundCues();
    for (let i = 0; i < 100; i++) cues.emit('glass', i, 0, 0);
    cues.emit('pistol', 0, 0, 0);
    expect(cues.snapshot()).toEqual({ glass: 100, pistol: 1 });
    const drained = cues.drain();
    expect(drained.filter((c) => c.sound === 'glass').length).toBeLessThan(100);
    expect(drained.some((c) => c.sound === 'pistol')).toBe(true);
    expect(cues.drain()).toEqual([]);
    cues.newStep();
    cues.emit('glass', 0, 0, 0);
    expect(cues.drain().length).toBe(1);
  });

  it('keeps a bounded queue when nobody drains it', () => {
    const cues = new SoundCues();
    for (let step = 0; step < 200; step++) {
      cues.newStep();
      for (let i = 0; i < 10; i++) cues.emit('step', 0, 0, 0);
    }
    expect(cues.drain().length).toBeLessThanOrEqual(512);
  });
});

describe('placing a sound', () => {
  it('is louder in the ear it is on', () => {
    const right = place(YOU, 10, 0, 0, 1, SOUND_SETTINGS);
    const left = place(YOU, -10, 0, 0, 1, SOUND_SETTINGS);
    expect(right.right).toBeGreaterThan(right.left * 3);
    expect(left.left).toBeGreaterThan(left.right * 3);
    const ahead = place(YOU, 0, 0, -10, 1, SOUND_SETTINGS);
    expect(ahead.left).toBeCloseTo(ahead.right, 5);
  });

  it('fades, dulls, echoes more and comes later with distance', () => {
    const near = place(YOU, 0, 0, -10, 1, SOUND_SETTINGS);
    const far = place(YOU, 0, 0, -300, 1, SOUND_SETTINGS);
    expect(far.left).toBeLessThan(near.left / 10);
    // A street away it is already faint.
    expect(place(YOU, 0, 0, -40, 1, SOUND_SETTINGS).left).toBeLessThan(0.05);
    expect(far.cutoff).toBeLessThan(near.cutoff);
    expect(far.echo).toBeGreaterThan(near.echo);
    expect(far.delay).toBeCloseTo(300 / SOUND_SETTINGS.speedOfSound, 5);
  });

  it('is full within the reference distance, and duller behind you', () => {
    expect(place(YOU, 0, 0, -1, 0.5, SOUND_SETTINGS).left).toBeCloseTo(0.5, 5);
    const front = place(YOU, 0, 0, -50, 1, SOUND_SETTINGS);
    const back = place(YOU, 0, 0, 50, 1, SOUND_SETTINGS);
    expect(back.cutoff).toBeLessThan(front.cutoff);
  });

  it('from high above (the top view), the street is soft', () => {
    const high: Listener = { ...YOU, y: 200 };
    expect(place(high, 0, 0, 0, 1, SOUND_SETTINGS).left).toBeLessThan(0.05);
  });
});

describe('who talks', () => {
  const at = (id: string, x: number, z: number) => ({ id, x, y: 1.6, z, d: Math.hypot(x, z) });
  it('someone alone is quiet; people close together are one group, nearest first', () => {
    const groups = groupsOf([at('alone', 5, 0), at('a', 20, 0), at('b', 21, 0), at('c', 22.5, 0), at('d', 10, 10), at('e', 10, 11)], 1.8, 3);
    expect(groups.map((g) => [g.id, g.size])).toEqual([['d', 2], ['a', 3]]);
    expect(groups[1].x).toBeCloseTo(21.17, 2);
    expect(groupsOf([at('a', 0, 0), at('b', 1, 0), at('c', 50, 0), at('d', 51, 0)], 1.8, 1).map((g) => g.id)).toEqual(['a']);
  });
});

describe('the synthesiser', () => {
  it('makes every sound: not silent, never wild, and it ends', { timeout: 30000 }, () => {
    for (const sound of SOUNDS) {
      const r = makeSound(sound, SR, 1234, 1, sound === 'reload' ? 1.6 : 1);
      expect(Number.isFinite(r.life), sound).toBe(true);
      let peak = 0;
      let finite = true;
      let n = 0;
      while (r.alive && n < SR * 30) {
        const v = r.tick();
        if (!Number.isFinite(v)) finite = false;
        else if (Math.abs(v) > peak) peak = Math.abs(v);
        n++;
      }
      expect(finite, sound).toBe(true);
      expect(r.alive, sound).toBe(false);
      expect(peak, sound).toBeGreaterThan(0.01);
      expect(peak, sound).toBeLessThan(20);
    }
  });

  it('a group talks one at a time, with silences', () => {
    const r = makeBed('talk', SR, 3);
    r.a = r.aTarget = 0.5;
    let quiet = 0;
    const n = SR * 20;
    for (let i = 0; i < n; i++) if (Math.abs(r.tick()) < 1e-3) quiet++;
    // Silent for a good part of the time, but not all of it.
    expect(quiet / n).toBeGreaterThan(0.4);
    expect(quiet / n).toBeLessThan(0.95);
  });

  it('runs every bed', () => {
    for (const kind of BEDS) {
      const r = makeBed(kind, SR, 7);
      r.a = r.aTarget = 0.8;
      let energy = 0;
      for (let i = 0; i < SR * 8; i++) energy += r.tick() ** 2;
      expect(Number.isFinite(energy), kind).toBe(true);
      expect(energy, kind).toBeGreaterThan(0);
    }
  });

  it('mixes in stereo, waits for a delay, and keeps to its voices', () => {
    const mixer = new Mixer(SR);
    const left = new Float32Array(128);
    const right = new Float32Array(128);
    mixer.take({ play: [{ sound: 'pistol', size: 1, rate: 1, delay: 0, seed: 1, left: 0, right: 1, cutoff: 18000, echo: 0 }] });
    let l = 0;
    let r = 0;
    for (let b = 0; b < 40; b++) {
      mixer.render(left, right);
      for (let i = 0; i < 128; i++) {
        l += Math.abs(left[i]);
        r += Math.abs(right[i]);
      }
    }
    expect(r).toBeGreaterThan(0.1);
    expect(l).toBeLessThan(r * 0.2);

    const later = new Mixer(SR);
    later.take({ play: [{ sound: 'pistol', size: 1, rate: 1, delay: 0.1, seed: 1, left: 1, right: 1, cutoff: 18000, echo: 0 }] });
    later.render(left, right);
    expect(Math.max(...left.map(Math.abs))).toBe(0);

    const full = new Mixer(SR);
    full.take({ maxVoices: 4, play: Array.from({ length: 10 }, (_, i) => ({ sound: 'explosion' as const, size: 1, rate: 1, delay: 0, seed: i, left: 0.1 * i, right: 0.1 * i, cutoff: 18000, echo: 0 })) });
    expect(full.voices).toBe(4);
  });
});
