import type { PickupPosition, WeaponPickupSpec } from '../pickups/spec';
import { isWeapon } from '../weapon/weapon';
/**
 * The city file: everything that is placed in the world, as plain JSON. It's the base the world
 * is built from; today it comes from `public/cities/<name>.json`, later from an API (see
 * `citySource.ts`).
 *
 * Units are metres. x points east, z points south (so north is -z), y is up.
 * `facing` is in degrees: 0 = north, 90 = east, 180 = south, 270 = west.
 */
import { validateRoads, validateTown, type RoadGraph, type TownSpec } from './roads';

export const CITY_FORMAT = 'mayhem-city';
export const CITY_VERSION = 1;

export interface Spawn {
  x: number;
  z: number;
  facing: number;
}

/** Body types a person can have: proportions and height range (see people/personModel.ts). */
export const BODY_KINDS = ['male', 'female', 'neutral', 'boy', 'girl', 'child'] as const;
export type BodyKind = (typeof BODY_KINDS)[number];

/** `standing`: upright. `walking`: a walk cycle on the spot (the people do not move). */
export const POSES = ['standing', 'walking'] as const;
export type Pose = (typeof POSES)[number];

/**
 * The person models, one per body kind: `jointed` the man (people/styles.ts), `casual` the woman
 * (people/women.ts), the rest the neutral adult and the children (people/others.ts).
 */
export const PERSON_STYLES = ['jointed', 'casual', 'tunic', 'boy-shorts', 'girl-dress', 'kid-bowl'] as const;
export type PersonStyle = (typeof PERSON_STYLES)[number];
export const isPersonStyle = (v: unknown): v is PersonStyle => (PERSON_STYLES as readonly unknown[]).includes(v);

/** The one kind each style is made for. */
export const STYLE_KIND: Record<PersonStyle, BodyKind> = {
  jointed: 'male',
  casual: 'female',
  tunic: 'neutral',
  'boy-shorts': 'boy',
  'girl-dress': 'girl',
  'kid-bowl': 'child',
};
export const styleFits = (style: PersonStyle, kind: BodyKind): boolean => STYLE_KIND[style] === kind;

export const DEFAULT_STYLE: Record<BodyKind, PersonStyle> = {
  male: 'jointed',
  female: 'casual',
  neutral: 'tunic',
  boy: 'boy-shorts',
  girl: 'girl-dress',
  child: 'kid-bowl',
};

/** Hair and hats (people/hair.ts). An option on top of any model; nothing else depends on it. */
export const HAIR_STYLES = [
  'short', 'long', 'quiff', 'cropped', 'spikes', 'messy', 'bowl', 'jaw', 'bob', 'clip', 'flowing', 'ponytail', 'pigtails', 'bun',
  'cap', 'beanie', 'sunhat',
  'bald',
] as const;
export type HairStyle = (typeof HAIR_STYLES)[number];

/** The variants each kind comes in; one is drawn from the seed when the city file names none. */
export const HAIR_FOR: Record<BodyKind, readonly HairStyle[]> = {
  male: ['short', 'quiff', 'long', 'cap', 'beanie', 'bald'],
  female: ['bob', 'flowing', 'ponytail', 'bun', 'cap', 'sunhat'],
  neutral: ['bowl', 'jaw', 'quiff', 'cap', 'beanie'],
  boy: ['cropped', 'spikes', 'messy', 'cap', 'beanie'],
  girl: ['pigtails', 'ponytail', 'clip', 'flowing', 'sunhat'],
  child: ['bowl', 'messy', 'cropped', 'cap', 'beanie'],
};

/** Plant species of the foliage library (foliage/species.ts). */
export const PLANT_SPECIES = ['tree', 'bush'] as const;
export type PlantSpecies = (typeof PLANT_SPECIES)[number];

/** A plant placed by hand; towns plant their own parks, gardens and street trees as well. */
export interface PlantSpec {
  species: PlantSpecies;
  x: number;
  z: number;
  /** Picks its shape, turn, size and tint; defaults to one from the city seed and its place. */
  seed?: number;
}

/**
 * Car models (cars/settings.ts), named by class and shape, never by a real make. The class says
 * what a model is for; the city picks among the models of a class.
 */
export const CAR_STYLES = [
  'sedan-notchback', 'sedan-fastback', 'sedan-long', 'sedan-compact', 'sedan-upright',
  'mpv-compact', 'mpv-tallbox', 'mpv-long', 'mpv-slopednose', 'mpv-seven',
  'pickup-single', 'pickup-double', 'pickup-extended', 'pickup-wedge',
  'van-low', 'van-high', 'van-minibus', 'sedan-police', 'van-police', 'truck-fire', 'van-ambulance',
] as const;
export type CarStyle = (typeof CAR_STYLES)[number];
export const CAR_CLASSES = ['sedan', 'mpv', 'pickup', 'van', 'truck'] as const;
export type CarClass = (typeof CAR_CLASSES)[number];
export const carClass = (style: CarStyle): CarClass => style.slice(0, style.indexOf('-')) as CarClass;
export const isCarStyle = (v: unknown): v is CarStyle => (CAR_STYLES as readonly unknown[]).includes(v);

/** Car paints by name (`PALETTE.car.paint`). */
export const CAR_PAINTS = ['darkGrey', 'grey', 'white', 'black', 'silver', 'darkBlue', 'blue', 'red', 'green', 'brown', 'yellow', 'orange'] as const;
export type CarPaint = (typeof CAR_PAINTS)[number];

/** A car placed by hand: parked where it is, or (`drive`) driving off along the nearest lane. */
export interface CarSpec extends Spawn {
  id: string;
  style: CarStyle;
  /** Default one drawn from the seed (by the town's colour mix). */
  paint?: CarPaint;
  drive?: boolean;
  seed?: number;
}

/** Generic building types (buildings/settings.ts). */
export const BUILDING_TYPES = ['office', 'apartments', 'small-apartments', 'house'] as const;
export type BuildingType = (typeof BUILDING_TYPES)[number];
/** What a lot can hold: a building type, or no building at all. */
export const LOT_USES = [...BUILDING_TYPES, 'park', 'parking', 'empty'] as const;
export type LotUse = (typeof LOT_USES)[number];

/** Fixes what stands on one lot, named by its id (`mc.town()`) or by a spot inside it. */
export interface BuildingSpec {
  lot?: string;
  at?: { x: number; z: number };
  use: LotUse;
  /** Storeys, the ground floor included; default drawn for the type. */
  storeys?: number;
  /** A style from the buildings' settings (`settings.buildings.styles`); default drawn for the type. */
  style?: string;
  /** Fixes the building's version: everything drawn for it comes from this seed. */
  seed?: number;
  /** The front faces the street on this side (degrees, 0 north); default the lot's longest street side. */
  facing?: number;
}

export interface PersonSpec extends Spawn {
  id: string;
  /** Fixes this person's looks; defaults to one derived from the city seed and the id. */
  seed?: number;
  /** Hair or hat; default one of `HAIR_FOR` for the kind, drawn from the seed. */
  hair?: HairStyle;
  /** Default `male`. */
  kind?: BodyKind;
  /** Default `standing`. */
  pose?: Pose;
  /** Default `DEFAULT_STYLE` for the kind. Most styles fit one kind only. */
  style?: PersonStyle;
}

export interface CityData {
  format: typeof CITY_FORMAT;
  version: typeof CITY_VERSION;
  name: string;
  /** Seed for everything random in the world. A `?seed=` in the URL overrides it. */
  seed: number;
  ground: { size: number };
  player: Spawn;
  people: PersonSpec[];
  /** The streets. When absent, `town` may generate them; with neither there are none. */
  roads?: RoadGraph;
  town?: TownSpec;
  /** Overrides for what is generated on the lots (default: everything drawn from the seed). */
  buildings?: BuildingSpec[];
  /** Reserve lots for civic landmarks before filling ordinary lots. */
  publicSites?: boolean;
  /** Require a police base among the reserved public sites. */
  policeStation?: boolean;
  /** Reserve a fire station and its service bay. */
  fireStation?: boolean;
  /** Reserve a hospital and covered emergency bays. */
  hospital?: boolean;
  /** Reserve a second receiving hospital with free emergency bays. */
  secondHospital?: boolean;
  /** Leave out a requested station or hospital that fits on no lot (a small town), instead of refusing the city. */
  servicesIfRoom?: boolean;
  plants?: PlantSpec[];
  /** Fixed positions override generated locations for these weapons. */
  pickups?: WeaponPickupSpec[];
  food?: { kind: 'burger' | 'sausage' | 'pie'; x: number; z: number }[];
  /** Pistol location to use when the town has no square. */
  pickupStart?: PickupPosition;
  cars?: CarSpec[];
  /** Named adults from `people` who start on a bicycle at their spawn. */
  bicycles?: { riderId: string }[];
  /**
   * Changes to module settings: `{ buildings: {...}, foliage: {...}, zones: {...} }`, each a partial
   * copy of that module's settings object. Each module checks its own part when it starts.
   */
  settings?: Record<string, unknown>;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function checkSpawn(v: unknown, where: string, errors: string[]): void {
  if (!isObj(v)) {
    errors.push(`${where}: expected an object`);
    return;
  }
  for (const k of ['x', 'z', 'facing']) if (!isNum(v[k])) errors.push(`${where}.${k}: expected a number`);
}

/** All problems with a city file; empty when it's valid. */
export function validateCity(data: unknown): string[] {
  const errors: string[] = [];
  if (!isObj(data)) return ['city: expected an object'];
  if (data.format !== CITY_FORMAT) errors.push(`format: expected "${CITY_FORMAT}"`);
  if (data.version !== CITY_VERSION) errors.push(`version: expected ${CITY_VERSION}`);
  if (typeof data.name !== 'string') errors.push('name: expected a string');
  if (!isNum(data.seed)) errors.push('seed: expected a number');
  if (!isObj(data.ground) || !isNum(data.ground.size) || data.ground.size < 10 || data.ground.size > 5000)
    errors.push('ground.size: expected a number from 10 to 5000');
  checkSpawn(data.player, 'player', errors);
  if (data.roads !== undefined) errors.push(...validateRoads(data.roads));
  if (data.town !== undefined) errors.push(...validateTown(data.town));
  if (data.settings !== undefined && !isObj(data.settings)) errors.push('settings: expected an object');
  const ground = data.ground;
  const onField = (p: Record<string, unknown>) => isNum(p.x) && isNum(p.z)
    && isObj(ground) && isNum(ground.size) && Math.max(Math.abs(p.x), Math.abs(p.z)) < ground.size / 2;
  if (data.pickupStart !== undefined && (!isObj(data.pickupStart) || !onField(data.pickupStart)))
    errors.push('pickupStart: expected { x, z } inside the field');
  if (data.food !== undefined && (!Array.isArray(data.food) || data.food.some(p =>
    !isObj(p) || !onField(p) || !['burger', 'sausage', 'pie'].includes(String(p.kind)))))
    errors.push('food: expected snacks with a valid kind and coordinates inside the field');
  if (data.pickups !== undefined) {
    if (!Array.isArray(data.pickups)) errors.push('pickups: expected an array');
    else {
      const ids = new Set<string>();
      const weapons = new Set<string>();
      const positions = new Set<string>();
      data.pickups.forEach((p, i) => {
        const path = `pickups[${i}]`;
        if (!isObj(p) || typeof p.id !== 'string' || !p.id.trim() || p.kind !== 'weapon' || !isWeapon(p.weapon) || !onField(p)) {
          errors.push(`${path}: expected { id, kind: "weapon", weapon, x, z } inside the field`);
          return;
        }
        const position = `${p.x},${p.z}`;
        if (ids.has(p.id)) errors.push(`${path}.id: duplicate "${p.id}"`);
        if (weapons.has(p.weapon)) errors.push(`${path}.weapon: duplicate "${p.weapon}"`);
        if (positions.has(position)) errors.push(`${path}: duplicate position`);
        ids.add(p.id);
        weapons.add(p.weapon);
        positions.add(position);
      });
    }
  }
  if (data.plants !== undefined) {
    if (!Array.isArray(data.plants)) errors.push('plants: expected an array');
    else
      data.plants.forEach((p, i) => {
        if (!isObj(p) || !isNum(p.x) || !isNum(p.z) || !(PLANT_SPECIES as readonly unknown[]).includes(p.species))
          errors.push(`plants[${i}]: expected { species: ${PLANT_SPECIES.join(' | ')}, x, z }`);
        else if (p.seed !== undefined && !isNum(p.seed)) errors.push(`plants[${i}].seed: expected a number`);
      });
  }
  if (data.cars !== undefined) {
    if (!Array.isArray(data.cars)) errors.push('cars: expected an array');
    else {
      const ids = new Set<string>();
      data.cars.forEach((c, i) => {
        checkSpawn(c, `cars[${i}]`, errors);
        if (!isObj(c)) return;
        if (typeof c.id !== 'string' || !c.id) errors.push(`cars[${i}].id: expected a string`);
        else if (ids.has(c.id)) errors.push(`cars[${i}].id: duplicate "${c.id}"`);
        else ids.add(c.id);
        if (!isCarStyle(c.style)) errors.push(`cars[${i}].style: expected one of ${CAR_STYLES.join(', ')}`);
        if (c.paint !== undefined && !(CAR_PAINTS as readonly unknown[]).includes(c.paint)) errors.push(`cars[${i}].paint: expected one of ${CAR_PAINTS.join(', ')}`);
        if (c.drive !== undefined && typeof c.drive !== 'boolean') errors.push(`cars[${i}].drive: expected true or false`);
        if (c.seed !== undefined && !isNum(c.seed)) errors.push(`cars[${i}].seed: expected a number`);
      });
    }
  }
  if (data.policeStation !== undefined && typeof data.policeStation !== 'boolean')
    errors.push('policeStation: expected true or false');
  if (data.policeStation === true && data.publicSites !== true)
    errors.push('policeStation: requires publicSites');
  if (data.secondHospital !== undefined && typeof data.secondHospital !== 'boolean')
    errors.push('secondHospital: expected true or false');
  if (data.secondHospital === true && data.hospital !== true)
    errors.push('secondHospital: requires hospital');
  if (data.hospital !== undefined && typeof data.hospital !== 'boolean')
    errors.push('hospital: expected true or false');
  if (data.hospital === true && data.publicSites !== true)
    errors.push('hospital: requires publicSites');
  if (data.fireStation !== undefined && typeof data.fireStation !== 'boolean')
    errors.push('fireStation: expected true or false');
  if (data.fireStation === true && data.publicSites !== true)
    errors.push('fireStation: requires publicSites');
  if (data.servicesIfRoom !== undefined && typeof data.servicesIfRoom !== 'boolean')
    errors.push('servicesIfRoom: expected true or false');
  if (data.publicSites !== undefined && typeof data.publicSites !== 'boolean')
    errors.push('publicSites: expected true or false');
  if (data.publicSites === true && ((!data.roads && !data.town) || (isObj(data.town) && data.town.buildings === false)))
    errors.push('publicSites: requires streets and enabled buildings');
  if (data.buildings !== undefined) {
    if (!Array.isArray(data.buildings)) errors.push('buildings: expected an array');
    else
      data.buildings.forEach((b, i) => {
        if (!isObj(b)) return void errors.push(`buildings[${i}]: expected an object`);
        if ((b.lot === undefined) === (b.at === undefined)) errors.push(`buildings[${i}]: expected either lot or at`);
        if (b.lot !== undefined && typeof b.lot !== 'string') errors.push(`buildings[${i}].lot: expected a lot id`);
        if (b.at !== undefined && (!isObj(b.at) || !isNum(b.at.x) || !isNum(b.at.z))) errors.push(`buildings[${i}].at: expected { x, z }`);
        if (!(LOT_USES as readonly unknown[]).includes(b.use)) errors.push(`buildings[${i}].use: expected one of ${LOT_USES.join(', ')}`);
        if (b.storeys !== undefined && (!isNum(b.storeys) || b.storeys < 1 || b.storeys > 40 || !Number.isInteger(b.storeys)))
          errors.push(`buildings[${i}].storeys: expected a whole number from 1 to 40`);
        if (b.style !== undefined && typeof b.style !== 'string') errors.push(`buildings[${i}].style: expected a style name`);
        if (b.seed !== undefined && !isNum(b.seed)) errors.push(`buildings[${i}].seed: expected a number`);
        if (b.facing !== undefined && !isNum(b.facing)) errors.push(`buildings[${i}].facing: expected a number`);
      });
  }
  if (!Array.isArray(data.people)) errors.push('people: expected an array');
  else {
    const ids = new Set<string>();
    data.people.forEach((p, i) => {
      checkSpawn(p, `people[${i}]`, errors);
      if (!isObj(p)) return;
      if (typeof p.id !== 'string' || !p.id) errors.push(`people[${i}].id: expected a string`);
      else if (ids.has(p.id)) errors.push(`people[${i}].id: duplicate "${p.id}"`);
      else ids.add(p.id);
      if (p.seed !== undefined && !isNum(p.seed)) errors.push(`people[${i}].seed: expected a number`);
      if (p.kind !== undefined && !(BODY_KINDS as readonly unknown[]).includes(p.kind))
        errors.push(`people[${i}].kind: expected one of ${BODY_KINDS.join(', ')}`);
      if (p.pose !== undefined && !(POSES as readonly unknown[]).includes(p.pose))
        errors.push(`people[${i}].pose: expected one of ${POSES.join(', ')}`);
      if (p.style !== undefined && !isPersonStyle(p.style)) errors.push(`people[${i}].style: expected one of ${PERSON_STYLES.join(', ')}`);
      else if (p.style !== undefined && (BODY_KINDS as readonly unknown[]).includes(p.kind ?? 'male') && !styleFits(p.style, (p.kind ?? 'male') as BodyKind))
        errors.push(`people[${i}].style: "${p.style}" is not a style for ${p.kind ?? 'male'} people`);
      if (p.hair !== undefined && !(HAIR_STYLES as readonly unknown[]).includes(p.hair)) errors.push(`people[${i}].hair: expected one of ${HAIR_STYLES.join(', ')}`);
      else if (p.hair !== undefined && (BODY_KINDS as readonly unknown[]).includes(p.kind ?? 'male') && !HAIR_FOR[(p.kind ?? 'male') as BodyKind].includes(p.hair as HairStyle))
        errors.push(`people[${i}].hair: "${p.hair}" is not a hair for ${p.kind ?? 'male'} people`);
    });
  }
  if (data.bicycles !== undefined) {
    if (!Array.isArray(data.bicycles)) errors.push('bicycles: expected an array');
    else {
      const riders = new Set<string>();
      const people = Array.isArray(data.people) ? data.people : [];
      if (data.bicycles.length && !data.roads && !data.town) errors.push('bicycles: requires roads');
      data.bicycles.forEach((b, i) => {
        const path = `bicycles[${i}].riderId`;
        const id = isObj(b) ? b.riderId : undefined;
        if (typeof id !== 'string' || !id) {
          errors.push(`${path}: expected a person id`);
          return;
        }
        const rider = people.find(p => isObj(p) && p.id === id);
        if (!rider || !['male', 'female', 'neutral'].includes(rider.kind ?? 'male')) errors.push(`${path}: expected an adult from people`);
        if (riders.has(id)) errors.push(`${path}: rider already assigned`);
        riders.add(id);
      });
    }
  }
  return errors;
}

/** Validates and returns the city; throws with every problem listed when it's invalid. */
export function parseCity(data: unknown): CityData {
  const errors = validateCity(data);
  if (errors.length) throw new Error(`Invalid city file:\n- ${errors.join('\n- ')}`);
  return data as CityData;
}
