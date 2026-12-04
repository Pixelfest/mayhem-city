/**
 * three.js layers beyond the default (0, what the camera draws).
 *
 * TOWN_SHADOW_LAYER: what casts the town-wide sun shadow (`game/shadows.ts`): the buildings and a
 * shadow-only copy of every plant. Only the town shadow map draws this layer, and only when one of
 * them changes; a mesh that is on it alone is never drawn by the camera.
 */
export const TOWN_SHADOW_LAYER = 1;
