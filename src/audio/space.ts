/**
 * Placing a sound around the listener: how loud in each ear, how dull, how much echo, how late.
 * Pure maths, no DOM.
 */
import type { Placement } from './synth';
import type { SoundSettings } from './settings';

/** Where you hear from: the camera, and which way is right and ahead of it. */
export interface Listener {
  x: number;
  y: number;
  z: number;
  /** Unit vector to your right. */
  rx: number;
  ry: number;
  rz: number;
  /** Unit vector ahead. */
  fx: number;
  fy: number;
  fz: number;
}

export interface Placed extends Placement {
  /** Seconds the sound takes to arrive. */
  delay: number;
  distance: number;
}

type Space = Pick<SoundSettings, 'speedOfSound' | 'reference' | 'falloff' | 'brightest' | 'airDistance' | 'dullest' | 'behind' | 'echo'>;

/**
 * A fade with distance (full within `reference`, then (reference ÷ distance) ^ falloff), equal-power stereo from how far right the sound
 * is, a lowpass that falls with distance (the air) and behind you (your head), more echo far away.
 */
export function place(l: Listener, x: number, y: number, z: number, loudness: number, s: Space, reference = s.reference): Placed {
  const dx = x - l.x;
  const dy = y - l.y;
  const dz = z - l.z;
  const d = Math.hypot(dx, dy, dz);
  const gain = loudness * (d <= reference ? 1 : Math.pow(reference / d, s.falloff));
  let side = 0;
  let ahead = 1;
  if (d > 1e-3) {
    side = (dx * l.rx + dy * l.ry + dz * l.rz) / d;
    ahead = (dx * l.fx + dy * l.fy + dz * l.fz) / d;
  }
  // Close by, a sound is all around you rather than at one side.
  side *= Math.min(1, d / 2);
  const angle = ((side + 1) * Math.PI) / 4;
  const behind = ahead < 0 ? 1 - (1 - s.behind) * -ahead : 1;
  const cutoff = Math.max(s.dullest, s.brightest * Math.exp(-d / s.airDistance) * behind);
  return {
    left: gain * Math.cos(angle) * Math.SQRT2,
    right: gain * Math.sin(angle) * Math.SQRT2,
    cutoff,
    echo: (s.echo.most * d) / (d + s.echo.half),
    delay: d / s.speedOfSound,
    distance: d,
  };
}

/**
 * People standing close together, as groups of two or more (whoever is within `together` m of
 * someone in the group is in it), nearest first, at most `most`: where they are (their middle), how
 * many, and a name that stays the same while the group does (its first member's id).
 */
export function groupsOf(people: readonly { id: string; x: number; y: number; z: number; d: number }[], together: number, most: number): { id: string; x: number; y: number; z: number; size: number; d: number }[] {
  const n = people.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const t2 = together * together;
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const dx = people[i].x - people[j].x;
      const dz = people[i].z - people[j].z;
      if (dx * dx + dz * dz <= t2) parent[root(i)] = root(j);
    }
  const groups = new Map<number, { id: string; x: number; y: number; z: number; size: number; d: number }>();
  for (let i = 0; i < n; i++) {
    const p = people[i];
    const r = root(i);
    const g = groups.get(r);
    if (!g) groups.set(r, { id: p.id, x: p.x, y: p.y, z: p.z, size: 1, d: p.d });
    else {
      if (p.id < g.id) g.id = p.id;
      g.x += p.x;
      g.y += p.y;
      g.z += p.z;
      g.size++;
      g.d = Math.min(g.d, p.d);
    }
  }
  return [...groups.values()]
    .filter((g) => g.size >= 2)
    .map((g) => ({ ...g, x: g.x / g.size, y: g.y / g.size, z: g.z / g.size }))
    .sort((a, b) => a.d - b.d)
    .slice(0, most);
}
