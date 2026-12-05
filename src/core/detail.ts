/**
 * Detail levels: how much the game simulates and throws about, never what the picture is. Every
 * level draws the same things the same way (shadows, ambient occlusion, glass, the nuke's ripple,
 * as far out); a level only changes how many pieces of debris, bits, particles and bodies there
 * can be, how far out things get their finer models, and how sharp the picture and its shadows
 * are (render resolution, edge smoothing, shadow and occlusion map sizes).
 */
export const DETAIL_LEVELS = ['low', 'medium', 'high', 'ultra'] as const;
export type DetailLevel = (typeof DETAIL_LEVELS)[number];

export interface DetailSettings {
  /** Upper limit for the render resolution relative to CSS pixels (below 1 renders smaller). */
  maxPixelRatio: number;
  /** Edge smoothing; only takes effect after a reload. */
  antialias: boolean;
  shadows: boolean;
  /** Texels along each side of the shadow map (capped at what the graphics card allows). */
  shadowMapSize: number;
  /** How far shadow edges are blurred, in shadow-map texels (three.js' `shadow.radius`). */
  shadowSoftness: number;
  /**
   * Half the side of the square that gets shadows (m). It lies ahead of where you look, and
   * shadows fade out towards its edge instead of stopping there.
   */
  shadowRange: number;
  /**
   * Texels along each side of the town shadow map: one map over the whole town, of buildings and
   * plants only, drawn again only when one of them changes. Beyond the sharp square above, shadows
   * fade into this one instead of ending. 0: none.
   */
  townShadowMapSize: number;
  /** How strongly corners and the ground under things darken (ambient occlusion, 0…1). The same on every level. */
  ambientOcclusion: number;
  /** The share of the screen's resolution (per side) ambient occlusion is worked out at. */
  aoResolution: number;
  /** Metres; fog ends and the camera stops drawing here. The same on every level. */
  viewDistance: number;
  /** Metres from the camera; people further away are drawn as a few boxes. */
  peopleDetailDistance: number;
  /** Metres from the camera; trees and bushes further away are drawn as trunk and one crown. */
  foliageDetailDistance: number;
  /** Metres from the camera; building chunks further away are drawn without window frames, sills and railings. */
  buildingDetailDistance: number;
  /** Most bullet marks (on the ground and on walls) at once. */
  maxMarks: number;
  /** Most wound marks on people at once; the oldest go first. */
  maxWounds: number;
  /** Most glass shards (falling or on the ground) at once; the oldest go first. */
  maxShards: number;
  /** Most pieces of wall rubble at once; the oldest go first. */
  maxDebris: number;
  /** Most chunks of blown-up people at once; the oldest go first. */
  maxRemains: number;
  /** Most severed limbs at once; the oldest go first. */
  maxLimbs: number;
  /** Most physics bodies awake at once; the rest are frozen. */
  maxActiveBodies: number;
  /** Most particles (dust, smoke, sparks) alive at once. */
  maxParticles: number;
  /** Most parts of broken buildings lying about at once; the oldest go first. */
  maxWreckParts: number;
  /** Most motes a nuke blows buildings into (on the graphics card); its flames are a share of it. */
  blastBits: number;
  /** How much dust a nuke makes of a building: motes per building, times this. */
  blastDetail: number;
}

export const DETAIL: Record<DetailLevel, DetailSettings> = {
  low: { maxPixelRatio: 0.75, antialias: false, shadows: true, shadowMapSize: 2048, shadowSoftness: 1, shadowRange: 60, townShadowMapSize: 1024, ambientOcclusion: 1, aoResolution: 0.35, viewDistance: 800, peopleDetailDistance: 20, foliageDetailDistance: 45, buildingDetailDistance: 120, maxMarks: 30, maxWounds: 60, maxShards: 400, maxDebris: 300, maxRemains: 2000, maxLimbs: 80, maxActiveBodies: 150, maxParticles: 1000, maxWreckParts: 1500, blastBits: 40000, blastDetail: 0.5 },
  medium: { maxPixelRatio: 1, antialias: true, shadows: true, shadowMapSize: 4096, shadowSoftness: 2, shadowRange: 80, townShadowMapSize: 2048, ambientOcclusion: 1, aoResolution: 0.4, viewDistance: 800, peopleDetailDistance: 40, foliageDetailDistance: 80, buildingDetailDistance: 200, maxMarks: 60, maxWounds: 200, maxShards: 2500, maxDebris: 800, maxRemains: 8000, maxLimbs: 300, maxActiveBodies: 400, maxParticles: 3000, maxWreckParts: 4000, blastBits: 100000, blastDetail: 1 },
  high: { maxPixelRatio: 1.5, antialias: true, shadows: true, shadowMapSize: 8192, shadowSoftness: 2.5, shadowRange: 140, townShadowMapSize: 4096, ambientOcclusion: 1, aoResolution: 0.5, viewDistance: 800, peopleDetailDistance: 65, foliageDetailDistance: 130, buildingDetailDistance: 320, maxMarks: 120, maxWounds: 500, maxShards: 5000, maxDebris: 2000, maxRemains: 16000, maxLimbs: 600, maxActiveBodies: 1000, maxParticles: 8000, maxWreckParts: 8000, blastBits: 180000, blastDetail: 1.6 },
  ultra: { maxPixelRatio: 2, antialias: true, shadows: true, shadowMapSize: 8192, shadowSoftness: 3, shadowRange: 220, townShadowMapSize: 4096, ambientOcclusion: 1, aoResolution: 0.75, viewDistance: 800, peopleDetailDistance: 110, foliageDetailDistance: 200, buildingDetailDistance: 500, maxMarks: 250, maxWounds: 1200, maxShards: 10000, maxDebris: 5000, maxRemains: 30000, maxLimbs: 1200, maxActiveBodies: 2500, maxParticles: 20000, maxWreckParts: 15000, blastBits: 300000, blastDetail: 2.5 },
};

export const DEFAULT_DETAIL: DetailLevel = 'medium';

export function isDetailLevel(v: unknown): v is DetailLevel {
  return typeof v === 'string' && (DETAIL_LEVELS as readonly string[]).includes(v);
}

const STORAGE_KEY = 'mayhem-city.detail';

export function loadDetailLevel(): DetailLevel {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return isDetailLevel(v) ? v : DEFAULT_DETAIL;
  } catch {
    return DEFAULT_DETAIL;
  }
}

export function saveDetailLevel(level: DetailLevel): void {
  try {
    localStorage.setItem(STORAGE_KEY, level);
  } catch {
    /* private mode: just don't remember it */
  }
}
