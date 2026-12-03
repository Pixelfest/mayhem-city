import { describe, expect, it } from 'vitest';
import { BLAST_SETTINGS } from '../../src/blast/settings';
import { BODY_KINDS } from '../../src/core/city';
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
