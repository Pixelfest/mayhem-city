import { DETAIL, isDetailLevel, loadDetailLevel, saveDetailLevel, type DetailLevel, type DetailSettings } from '../core/detail';

export const GRAPHICS_OPTIONS = {
  shadows: [true, false],
  shadowMapSize: [2048, 4096, 8192],
  maxPixelRatio: [0.75, 1, 1.5, 2],
  viewDistance: [400, 800, 1200],
  antialias: [true, false],
  ambientOcclusion: [0, 0.5, 1],
} as const;

type GraphicsKey = keyof typeof GRAPHICS_OPTIONS;
export const GRAPHICS_KEYS = Object.keys(GRAPHICS_OPTIONS) as GraphicsKey[];
export type GraphicsOverrides = Partial<Pick<DetailSettings, GraphicsKey>>;
const GRAPHICS_KEY = 'mayhem-city.graphics';
const CHEATS_KEY = 'mayhem-city.cheats';

export function loadGraphics(): GraphicsOverrides {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(GRAPHICS_KEY) ?? 'null');
    if (!saved || typeof saved !== 'object') return {};
    return Object.fromEntries(GRAPHICS_KEYS.flatMap(key => {
      const value = (saved as Record<string, unknown>)[key];
      return (GRAPHICS_OPTIONS[key] as readonly unknown[]).includes(value) ? [[key, value]] : [];
    }));
  } catch {
    return {};
  }
}

export function saveGraphics(level: DetailLevel, overrides: GraphicsOverrides): void {
  saveDetailLevel(level);
  try {
    localStorage.setItem(GRAPHICS_KEY, JSON.stringify(overrides));
  } catch {
    // The selection remains usable in this menu when storage is disabled.
  }
}

export function resolveGraphics(url: string | null) {
  const explicit = isDetailLevel(url);
  const level = explicit ? url : loadDetailLevel();
  return { level, settings: { ...DETAIL[level], ...(explicit ? {} : loadGraphics()) } };
}

export interface Cheats {
  keepHealth: boolean;
  allWeapons: boolean;
}

export function loadCheats(): Cheats {
  try {
    const saved = JSON.parse(sessionStorage.getItem(CHEATS_KEY) ?? 'null');
    return { keepHealth: saved?.keepHealth === true, allWeapons: saved?.allWeapons === true };
  } catch {
    return { keepHealth: false, allWeapons: false };
  }
}

export function saveCheats(cheats: Cheats): void {
  try {
    sessionStorage.setItem(CHEATS_KEY, JSON.stringify(cheats));
  } catch {
    // The current selection can still travel with the next sandbox start.
  }
}
