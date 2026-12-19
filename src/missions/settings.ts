import { mergeSettings } from '../core/settings';

export const MISSION_SETTINGS = {
  /** Metres between positions checked for a fallback walker. */
  fallbackSpacing: 2,
  /** Minimum distance from other people and tree trunks at the fallback spawn, in metres. */
  fallbackClearance: 1.5,
};

export function missionSettings(city: { settings?: Record<string, unknown> }): typeof MISSION_SETTINGS {
  const settings = mergeSettings(MISSION_SETTINGS, city.settings?.mission01, 'settings.mission01');
  for (const [key, value] of Object.entries(settings)) {
    if (!Number.isFinite(value) || value <= 0)
      throw new Error(`Invalid city file:\n- settings.mission01.${key}: expected a positive number`);
  }
  return settings;
}
