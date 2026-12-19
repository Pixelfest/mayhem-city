import type { Weapon } from '../weapon/weapon';

export interface PickupPosition {
  x: number;
  z: number;
}

/** Items have independent IDs and share the same world lifecycle. */
export interface WeaponPickupSpec extends PickupPosition {
  id: string;
  kind: 'weapon';
  weapon: Weapon;
}
