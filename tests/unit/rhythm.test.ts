import { describe, expect, it } from 'vitest';
import { checkPeriods, due, firstTurn, take } from '../../src/incidents/rhythm';
import { peopleSettings } from '../../src/people/settings';

describe('rhythm of simulation LOD', () => {
  it('spreads agents over their period by phase, and nests the periods', () => {
    for (const p of [1, 2, 4, 8]) {
      for (let phase = 0; phase < 16; phase++) {
        const turns = Array.from({ length: 64 }, (_, k) => k + 1).filter((frame) => due(frame, phase, p));
        expect(turns.length).toBe(64 / p);
        // Due on a coarse period: due on every finer one too.
        for (const frame of turns) for (const finer of [1, 2, 4, 8].filter((q) => q < p)) expect(due(frame, phase, finer)).toBe(true);
      }
      // Each step, 1 in p of the agents.
      for (let frame = 1; frame <= 8; frame++) expect(Array.from({ length: 64 }, (_, phase) => phase).filter((phase) => due(frame, phase, p)).length).toBe(64 / p);
    }
  });

  it('owes the time since the last turn, and exactly dt to an agent that acted in the step before', () => {
    const turn = firstTurn();
    let time = 0;
    const dts = [1 / 60, 1 / 60, 1 / 240, 1 / 240, 1 / 60, 1 / 60, 1 / 60, 1 / 60, 1 / 60, 1 / 60];
    const owed: number[] = [];
    let at8 = 0;
    dts.forEach((dt, k) => {
      time += dt;
      const frame = k + 1;
      if (frame === 8) at8 = time;
      if (frame <= 2 || frame % 4 === 0) owed.push(take(turn, frame, time, dt));
    });
    // Steps 1 and 2 back to back: dt itself (not (t + dt) − t). Then steps 3–4 and 5–8 at once.
    expect(owed[0]).toBe(1 / 60);
    expect(owed[1]).toBe(1 / 60);
    expect(owed[2]).toBeCloseTo(2 / 240, 12);
    expect(owed[3]).toBeCloseTo(4 / 60, 12);
    expect(owed.reduce((a, b) => a + b)).toBeCloseTo(dts.slice(0, 8).reduce((a, b) => a + b), 12);
    expect(turn).toEqual({ turnFrame: 8, turnTime: at8 });
  });

  it('takes periods per level that are powers of two, never finer further out', () => {
    expect(() => checkPeriods([1, 2, 8], 3, 'p')).not.toThrow();
    expect(() => checkPeriods([1, 1, 1], 3, 'p')).not.toThrow();
    for (const bad of [[1, 3, 8], [2, 1, 8], [1, 2], [0, 2, 8], [1, 2, 8, 16]]) expect(() => checkPeriods(bad, 3, 'p')).toThrow('p: expected 3 powers of two');
    expect(peopleSettings({}).stepEvery).toEqual([1, 2, 8]);
    expect(() => peopleSettings({ settings: { people: { stepEvery: [1, 3, 8] } } })).toThrow('settings.people.stepEvery');
  });
});
