import type { CombatEffect } from '../core/combatEvents';

export type MissionEvent = Exclude<CombatEffect, { kind: 'shot' | 'player-hit' }>;

export type MissionState =
  | { status: 'running'; reason: null }
  | { status: 'won'; reason: null }
  | { status: 'failed'; reason: 'bystander-hurt' | 'player-died' | 'wrong-cause' };

/** Resolve all effects of a tick together, regardless of producer order. */
export function assessMission(state: MissionState, targetId: string, events: readonly MissionEvent[]): MissionState {
  if (state.status !== 'running') return state;
  if (events.some((event) => event.kind !== 'player-death' && event.targetId !== targetId))
    return { status: 'failed', reason: 'bystander-hurt' };
  if (events.some((event) => event.kind === 'player-death'))
    return { status: 'failed', reason: 'player-died' };
  const deaths = events.filter((event) => event.kind === 'death' && event.targetId === targetId);
  if (deaths.some((event) => 'source' in event && event.source !== 'player-pistol'))
    return { status: 'failed', reason: 'wrong-cause' };
  return deaths.length ? { status: 'won', reason: null } : state;
}
