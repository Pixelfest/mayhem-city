export type InjurySource = 'player-pistol' | 'player-rifle' | 'traffic' | 'blast' | 'rubble' | 'nuke';

export type CombatEffect =
  | { kind: 'shot' }
  | { kind: 'injury' | 'death'; targetId: string; source: InjurySource }
  | { kind: 'player-death' }
  | { kind: 'player-hit' };

export interface CombatEvent {
  tick: number;
  order: number;
  position: { x: number; y: number; z: number };
  sourceId: string;
  actorId: string | null;
  effect: CombatEffect;
}
