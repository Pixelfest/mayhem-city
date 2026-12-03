import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BLAST_SETTINGS } from '../../src/blast/settings';
import { cut, holeBounds, holeOutline, holePlanes, type HoleSpot } from '../../src/buildings/carve';
import { Mesher } from '../../src/buildings/model';
import { BODY_KINDS } from '../../src/core/city';
import { Rng } from '../../src/core/rng';
import { blastEffect, canBeWounded } from '../../src/people/damage';

const { radii } = BLAST_SETTINGS.people;

describe('blast rules', () => {
  it('go by the distance', () => {
    const at = (d: number) => blastEffect(d, radii, 'male', false);
    expect([0, 1, 1.1, 3, 3.1, 5, 5.1, 10, 10.1].map(at)).toEqual(['gib', 'gib', 'dismember', 'dismember', 'knockdown', 'knockdown', 'panic', 'panic', 'none']);
  });

  it('leave only the fright behind a wall', () => {
    expect(blastEffect(0.5, radii, 'female', true)).toBe('panic');
    expect(blastEffect(11, radii, 'female', true)).toBe('none');
  });

  it('never wound children, however close', () => {
    for (const kind of BODY_KINDS.filter((k) => !canBeWounded(k))) {
      expect(blastEffect(0, radii, kind, false)).toBe('panic');
      expect(blastEffect(11, radii, kind, false)).toBe('none');
    }
  });
});

/** A 10 × 6 m wall in the xy plane, facing +z. */
function wall(): Mesher {
  const m = new Mesher();
  const v = (x: number, y: number) => new THREE.Vector3(x, y, 0);
  m.face([v(-5, 0), v(5, 0), v(5, 6), v(-5, 6)], 0xffffff, new THREE.Vector3(0, 0, 1));
  return m;
}

/** Blow the hole out of the wall. */
const blow = (m: Mesher, spot: HoleSpot, outline: [number, number][]) => cut(m.position, m.color, holePlanes(spot, outline, 0.7, 1.6), holeBounds(spot, outline, 0.7, 1.6));

const area = (position: number[]) => {
  let sum = 0;
  for (let i = 0; i < position.length; i += 9) sum += new THREE.Triangle(...([0, 3, 6].map((k) => new THREE.Vector3().fromArray(position, i + k)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3])).getArea();
  return sum;
};

describe('a hole in a wall', () => {
  const spot: HoleSpot = {
    centre: new THREE.Vector3(0, 3, 0),
    normal: new THREE.Vector3(0, 0, 1),
    u: new THREE.Vector3(1, 0, 0),
    v: new THREE.Vector3(0, 1, 0),
    radius: 1.25,
    bounds: { uMin: -5, uMax: 5, vMin: -3, vMax: 3 },
  };
  const outline = holeOutline(spot.radius, 11, new Rng(1));

  it('takes out just the hole, and nothing of it is left in the middle', () => {
    const m = wall();
    const taken = blow(m, spot, outline).reduce((s, r) => s + r.area, 0);
    expect(taken).toBeGreaterThan(Math.PI * 1.25 ** 2 * 0.8);
    expect(taken).toBeLessThan(Math.PI * 1.25 ** 2 * 1.1);
    expect(area(m.position) + taken).toBeCloseTo(60, 3);
    const ray = new THREE.Ray(new THREE.Vector3(0.1, 3.1, 5), new THREE.Vector3(0, 0, -1));
    for (let i = 0; i < m.position.length; i += 9) {
      const [a, b, c] = [0, 3, 6].map((k) => new THREE.Vector3().fromArray(m.position, i + k));
      expect(ray.intersectTriangle(a, b, c, false, new THREE.Vector3())).toBeNull();
    }
  });

  it('keeps the faces facing the same way', () => {
    const m = wall();
    blow(m, spot, outline);
    for (let i = 0; i < m.position.length; i += 9) {
      const [a, b, c] = [0, 3, 6].map((k) => new THREE.Vector3().fromArray(m.position, i + k));
      expect(new THREE.Triangle(a, b, c).getNormal(new THREE.Vector3()).z).toBeGreaterThan(-0.5);
    }
    expect(m.color).toHaveLength(m.position.length);
  });

  it('leaves what it does not reach alone', () => {
    const m = wall();
    const before = [...m.position];
    expect(blow(m, { ...spot, centre: new THREE.Vector3(0, 3, 5) }, outline)).toHaveLength(0);
    expect(m.position).toEqual(before);
  });
});
