import type { CombatEvent } from '../core/combatEvents';
import type { GameModule } from '../core/module';
import { assessMission, type MissionEvent, type MissionState } from './assessment';

export class Mission01 implements GameModule {
  readonly id = 'mission01';
  private state: MissionState = { status: 'running', reason: null };
  private readonly events: MissionEvent[] = [];

  constructor(readonly targetId: string) {}

  get running(): boolean {
    return this.state.status === 'running';
  }

  record({ effect }: CombatEvent): void {
    if (this.running && effect.kind !== 'shot' && effect.kind !== 'player-hit') this.events.push(effect);
  }

  afterPhysics(): void {
    this.state = assessMission(this.state, this.targetId, this.events);
    this.events.length = 0;
  }

  playerDied(): void {
    this.state = { status: 'failed', reason: 'player-died' };
  }

  snapshot() {
    return { ...this.state, targetId: this.targetId };
  }
}
