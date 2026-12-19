import { describe, expect, it } from 'vitest';
import { assessMission, type MissionEvent, type MissionState } from '../../src/missions/assessment';

const running: MissionState = { status: 'running', reason: null };
const lethal: MissionEvent = { kind: 'death', targetId: 'target', source: 'player-pistol' };
const collateral: MissionEvent = { kind: 'injury', targetId: 'bystander', source: 'player-pistol' };
const assess = (...events: MissionEvent[]) => assessMission(running, 'target', events);

describe('Mission 01 assessment', () => {
  it('continues after a nonlethal target hit and wins after a direct lethal pistol hit', () => {
    expect(assess({ ...lethal, kind: 'injury' })).toBe(running);
    expect(assess(lethal)).toEqual({ status: 'won', reason: null });
  });

  it('fails on any other injury including indirect damage', () => {
    const failed = { status: 'failed', reason: 'bystander-hurt' };
    expect(assess(collateral)).toEqual(failed);
    expect(assess({ ...collateral, source: 'rubble' })).toEqual(failed);
    expect(assess(lethal, collateral)).toEqual(failed);
    expect(assess(collateral, lethal)).toEqual(failed);
  });

  it('puts a target death from another cause or player death ahead of a win', () => {
    expect(assess({ ...lethal, source: 'traffic' }, lethal)).toEqual({ status: 'failed', reason: 'wrong-cause' });
    expect(assess(lethal, { kind: 'player-death' })).toEqual({ status: 'failed', reason: 'player-died' });
  });

  it('keeps either terminal outcome', () => {
    const won = assess(lethal);
    const failed = assess(collateral);
    expect(assessMission(won, 'target', [collateral])).toBe(won);
    expect(assessMission(failed, 'target', [lethal])).toBe(failed);
  });
});
