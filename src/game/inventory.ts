import { WEAPONS, type Weapon } from '../weapon/weapon';

const TEST_PROFILE = { allowed: WEAPONS, starting: WEAPONS, pickups: false, nuke: 'always', cheats: false } as const;

export const SESSION_PROFILES = {
  sandbox: { allowed: WEAPONS, starting: [], pickups: true, nuke: 'pistol', cheats: true, persistentCarFire: true },
  test: { ...TEST_PROFILE, persistentCarFire: false },
  'fire-response': { ...TEST_PROFILE, persistentCarFire: true },
  mission01: { allowed: ['pistol'], starting: ['pistol'], pickups: false, nuke: 'never', cheats: false, persistentCarFire: false },
} as const satisfies Record<string, {
  allowed: readonly Weapon[];
  starting: readonly Weapon[];
  pickups: boolean;
  nuke: 'always' | 'pistol' | 'never';
  cheats: boolean;
  persistentCarFire: boolean;
}>;

export type SessionProfile = keyof typeof SESSION_PROFILES;

export class Inventory {
  private readonly owned: Set<Weapon>;
  private selected: Weapon | null;
  private pistolFound = false;
  private readonly rules: (typeof SESSION_PROFILES)[SessionProfile];

  constructor(readonly profile: SessionProfile) {
    this.rules = SESSION_PROFILES[profile];
    this.owned = new Set(this.rules.starting);
    this.selected = this.rules.starting[0] ?? null;
  }

  get active(): Weapon | null {
    return this.selected;
  }

  get nukeAllowed(): boolean {
    return this.rules.nuke === 'always' || (this.rules.nuke === 'pistol' && this.pistolFound);
  }

  canUse(weapon: Weapon): boolean {
    return this.owned.has(weapon);
  }

  select(weapon: Weapon): boolean {
    if (!this.canUse(weapon)) return false;
    this.selected = weapon;
    return true;
  }

  canCollect(weapon: Weapon): boolean {
    const allowed: readonly Weapon[] = this.rules.allowed;
    return allowed.includes(weapon) && (weapon === 'pistol' ? !this.pistolFound : !this.canUse(weapon) && this.pistolFound);
  }

  collect(weapon: Weapon): boolean {
    if (!this.canCollect(weapon)) return false;
    this.owned.add(weapon);
    if (weapon === 'pistol') this.pistolFound = true;
    return true;
  }

  giveWeapons(): void {
    if (this.profile === 'sandbox') for (const weapon of WEAPONS) this.owned.add(weapon);
  }

  cycle(direction: number): Weapon | null {
    const weapons = WEAPONS.filter((weapon) => this.canUse(weapon));
    if (!weapons.length) return null;
    const index = this.selected === null ? 0 : weapons.indexOf(this.selected);
    return weapons[(index + Math.sign(direction) + weapons.length) % weapons.length];
  }

  snapshot() {
    return { profile: this.profile, active: this.active, allowed: [...this.rules.allowed], owned: WEAPONS.filter((weapon) => this.canUse(weapon)), nukeAllowed: this.nukeAllowed };
  }
}
