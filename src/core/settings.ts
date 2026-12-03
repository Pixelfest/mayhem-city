/**
 * Settings: every number or choice that describes the world (mixes, sizes, distances, colours)
 * lives in a module's own settings file as one typed object, never spread through the code.
 * A city file may change some of them with `settings: { <module>: { ... } }`: a partial copy that
 * is merged over the defaults. Each module merges its own part when it starts (`mergeSettings`),
 * so core never needs to know what a module's settings look like.
 */

export type DeepPartial<T> = T extends readonly (infer _)[] ? T : T extends object ? { [K in keyof T]?: DeepPartial<T[K]> } : T;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const kind = (v: unknown): string => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v);

/**
 * Problems with an override: keys the defaults don't have, and values of another kind (a number
 * where a number belongs, and so on). Arrays are replaced whole and must hold the same kind of items.
 */
export function checkSettings(defaults: unknown, override: unknown, path: string): string[] {
  if (!isObj(defaults)) return kind(defaults) === kind(override) ? [] : [`${path}: expected ${kind(defaults)}`];
  if (!isObj(override)) return [`${path}: expected an object`];
  const errors: string[] = [];
  for (const [k, v] of Object.entries(override)) {
    if (!Object.hasOwn(defaults, k)) {
      errors.push(`${path}.${k}: unknown setting`);
      continue;
    }
    const d = defaults[k];
    if (Array.isArray(d)) {
      if (!Array.isArray(v)) errors.push(`${path}.${k}: expected an array`);
      else if (d.length && v.some((x) => kind(x) !== kind(d[0]))) errors.push(`${path}.${k}: expected an array of ${kind(d[0])}`);
    } else errors.push(...checkSettings(d, v, `${path}.${k}`));
  }
  return errors;
}

/** A copy of the defaults with the override merged in. Throws with every problem listed. */
export function mergeSettings<T>(defaults: T, override: unknown, path: string): T {
  if (override === undefined) return defaults;
  const errors = checkSettings(defaults, override, path);
  if (errors.length) throw new Error(`Invalid city file:\n- ${errors.join('\n- ')}`);
  const merge = (d: unknown, o: unknown): unknown => {
    if (!isObj(d) || !isObj(o)) return o === undefined ? d : o;
    const out: Record<string, unknown> = { ...d };
    for (const [k, v] of Object.entries(o)) out[k] = merge(d[k], v);
    return out;
  };
  return merge(defaults, override) as T;
}
