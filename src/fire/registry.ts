import type { GameModule } from '../core/module';
import { mergeSettings } from '../core/settings';
import type { World } from '../core/world';
import { FIRE_SETTINGS } from './settings';

type Position = { x: number; y: number; z: number };
export type FireOwner = { kind: 'car' | keyof typeof FIRE_SETTINGS.strength; id: string };

export interface FireSource {
  id: string;
  owner: FireOwner;
  position: Position;
  strength: number;
  state: 'burning';
  reservedUnit: string | null;
}

export class FireRegistry implements GameModule {
  readonly id = 'fire';
  private readonly sources = new Map<string, FireSource>();
  private readonly onExtinguished = new Map<string, () => void>();

  active(): IterableIterator<Readonly<FireSource>> {
    return this.sources.values();
  }

  get(id: string): Readonly<FireSource> | undefined {
    return this.sources.get(id);
  }

  reserve(ids: ReadonlySet<string>, unit: string): void {
    for (const source of this.sources.values()) {
      if (ids.has(source.id) && source.reservedUnit === null) source.reservedUnit = unit;
      if (!ids.has(source.id) && source.reservedUnit === unit) source.reservedUnit = null;
    }
  }

  applyWater(id: string, amount: number): void {
    const source = this.sources.get(id);
    if (!source || amount <= 0) return;
    source.strength = Math.max(0, source.strength - amount);
    if (source.strength > 0) return;
    const finish = this.onExtinguished.get(id);
    this.remove(source.owner);
    finish?.();
  }
  settings = FIRE_SETTINGS;

  /** Ground fires use their own particles and sound. */
  *groundFires(): IterableIterator<Readonly<FireSource>> {
    for (const source of this.sources.values()) {
      if (source.owner.kind === 'rubble' || source.owner.kind === 'ruin' || source.owner.kind === 'building') yield source;
    }
  }

  init(world: World): void {
    this.settings = mergeSettings(FIRE_SETTINGS, world.city.settings?.fire, 'settings.fire');
  }

  ignite(owner: FireOwner, position: Position, onExtinguished?: () => void): void {
    const id = `${owner.kind}:${owner.id}`;
    if (this.sources.has(id)) return;
    const strength = owner.kind === 'car' ? this.settings.carStrength : this.settings.strength[owner.kind];
    this.sources.set(id, { id, owner: { ...owner }, position: { ...position },
      strength, state: 'burning', reservedUnit: null });
    if (onExtinguished) this.onExtinguished.set(id, onExtinguished);
  }

  move(owner: FireOwner, position: Position): void {
    const fire = this.sources.get(`${owner.kind}:${owner.id}`);
    if (fire) Object.assign(fire.position, position);
  }

  remove(owner: FireOwner): void {
    const id = `${owner.kind}:${owner.id}`;
    this.sources.delete(id);
    this.onExtinguished.delete(id);
  }

  snapshot() {
    return { sources: [...this.sources.values()].map((fire) => ({
      ...fire, owner: { ...fire.owner }, position: { ...fire.position },
    })) };
  }

  dispose(): void {
    this.sources.clear();
    this.onExtinguished.clear();
  }
}
