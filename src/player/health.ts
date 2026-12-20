import { mergeSettings } from '../core/settings';
import type { World } from '../core/world';

export const HEALTH_SETTINGS = {
  maximum: 100, // Full health.
  fallTime: 0.9, // Seconds before the restart screen.
  floorEye: 0.23, // Eye clearance above the feet after falling.
  roll: 1.25, // Radians of camera roll at the end of the fall.
  hitFlash: 0.35, // Seconds the damage indicator lasts.
  police: 18, // Damage per confirmed bullet.
  trafficMin: 4, // Minimum relative speed in m/s.
  trafficScale: 7, // Damage per m/s above the threshold.
  blastRange: 11, // Maximum blast damage range in metres.
  blastDamage: 115, // Damage at the centre of an unshielded explosion.
  collapseMin: 4, // Minimum downward speed in m/s.
  collapseArea: 3, // Minimum section area in square metres.
  collapseScale: 14, // Damage per m/s of downward motion.
  foodSpacing: 8, // Minimum spacing between food and other pickups.
  foodPerZone: 6, // Maximum number of snacks in each zone.
  food: { burger: 25, sausage: 15, pie: 20 }, // Health restored per snack.
};

export type DamageSource = 'police' | 'traffic' | 'blast' | 'collapse';
type Hit = { source: DamageSource; strength: number };

export function damageFor(settings: typeof HEALTH_SETTINGS, source: DamageSource, strength: number): number {
  switch (source) {
    case 'police': return strength > 0 ? settings.police : 0;
    case 'traffic': return Math.max(0, strength - settings.trafficMin) * settings.trafficScale;
    case 'blast': return Math.max(0, 1 - strength / settings.blastRange) * settings.blastDamage;
    case 'collapse': return strength >= settings.collapseMin ? strength * settings.collapseScale : 0;
  }
}

export class PlayerHealth {
  settings = HEALTH_SETTINGS;
  health = HEALTH_SETTINGS.maximum;
  phase: 'alive' | 'dying' | 'dead' = 'alive';
  cause: DamageSource | null = null;
  fallLeft = 0;
  flashLeft = 0;
  invulnerable = false;
  enabled = true;
  private readonly pending = new Map<string, Hit>();

  init(world: World): void {
    this.settings = mergeSettings(HEALTH_SETTINGS, world.city.settings?.health, 'settings.health');
    const { food, ...values } = this.settings;
    if ([...Object.values(food), ...Object.values(values)].some(value => !Number.isFinite(value) || value < 0)
      || this.settings.maximum !== HEALTH_SETTINGS.maximum || this.settings.fallTime <= 0 || this.settings.hitFlash <= 0
      || this.settings.blastRange <= 0 || this.settings.foodSpacing < 0 || !Number.isSafeInteger(this.settings.foodPerZone)
      || this.settings.foodPerZone < 0) throw new Error('Invalid settings.health');
    this.health = this.settings.maximum;
  }

  get alive(): boolean { return this.phase === 'alive'; }
  get hurt(): boolean { return this.alive && this.health < this.settings.maximum; }
  get fall(): number { return this.alive ? 0 : 1 - this.fallLeft / this.settings.fallTime; }

  keepFull(enabled: boolean): void {
    this.invulnerable = enabled;
    if (enabled && this.alive) this.health = this.settings.maximum;
  }

  hit(source: DamageSource, id: string, strength: number): void {
    const key = source + ':' + id;
    if (this.enabled && this.alive && !this.invulnerable && !this.pending.has(key) && Number.isFinite(strength)) {
      this.pending.set(key, { source, strength });
    }
  }

  heal(amount: number): boolean {
    if (!this.hurt || !Number.isFinite(amount) || amount <= 0) return false;
    this.health = Math.min(this.settings.maximum, this.health + amount);
    return true;
  }

  step(dt: number): void {
    this.flashLeft = Math.max(0, this.flashLeft - dt);
    if (this.phase === 'dying') {
      this.fallLeft = Math.max(0, this.fallLeft - dt);
      if (this.fallLeft === 0) this.phase = 'dead';
    }
    if (!this.pending.size) return;
    const keys = [...this.pending.keys()].sort();
    for (const key of keys) {
      if (!this.alive || this.invulnerable) break;
      const hit = this.pending.get(key)!;
      const damage = damageFor(this.settings, hit.source, hit.strength);
      if (damage <= 0) continue;
      this.health = Math.max(0, this.health - damage);
      this.cause = hit.source;
      this.flashLeft = this.settings.hitFlash;
      if (this.health === 0) {
        this.phase = 'dying';
        this.fallLeft = this.settings.fallTime;
      }
    }
    this.pending.clear();
  }

  snapshot() {
    return { health: this.health, maxHealth: this.settings.maximum, phase: this.phase, cause: this.cause,
      fallLeft: this.fallLeft, hitFlash: this.flashLeft, invulnerable: this.invulnerable };
  }
}
