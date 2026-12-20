import { MAX_BICYCLE_ESCAPE_SPEED } from './settings';

/** Damage and forced falls are settled before this hit spends its random draw. */
export function bicycleHitResponse(forced: boolean, draw: () => number): 'fall' | 'flee' {
  return forced || draw() < 0.5 ? 'fall' : 'flee';
}

export function bicycleEscapeSpeed(wanted: number): number {
  return Math.max(0, Math.min(wanted, MAX_BICYCLE_ESCAPE_SPEED));
}
