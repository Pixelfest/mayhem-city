export const WEAPONS = ['pistol', 'rifle', 'launcher'] as const;
export type Weapon = (typeof WEAPONS)[number];

export function isWeapon(value: unknown): value is Weapon {
  return WEAPONS.some((weapon) => weapon === value);
}
