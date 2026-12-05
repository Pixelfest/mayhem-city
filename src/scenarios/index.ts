import * as THREE from 'three';
import type { CarsModule } from '../cars/carsModule';
import { BODY_KINDS, type CityData, type PersonSpec } from '../core/city';
import { dist, lerp, offsetPolygon } from '../core/geometry2d';
import { Rng } from '../core/rng';
import type { Game } from '../game/game';
import { DEATHS } from '../people/deaths';
import { deriveTown, KERB_OFFSET } from '../world/roads/derive';
import { generateTown } from '../world/roads/voronoi';
import type { Projection, ViewMode } from '../game/cameraRig';

/**
 * Test scenarios: a city file plus optional setup. Open one with `?scenario=<id>`. Every feature
 * adds the scenarios that show it working (and breaking), so agents and people can test it
 * without playing the whole game.
 */
export interface Scenario {
  id: string;
  title: string;
  description: string;
  /** Name of the file in public/cities/ (without .json). */
  city: string;
  view?: ViewMode;
  projection?: Projection;
  /** Changes the city before the world is built (with the seed the world will use). */
  prepare?(city: CityData, seed: number): CityData;
  /** Runs after the world is built, before the first frame. */
  setup?(game: Game): void | Promise<void>;
}

export const SCENARIOS: Scenario[] = [
  {
    id: 'empty',
    title: 'Empty field',
    description:
      'You on an empty field, and a row of people 6 m north of you, facing you: a man, a woman and a child, each standing and walking (ids man-standing, man-walking, woman-standing, woman-walking, child-standing, child-walking). The walking ones walk on the spot; nobody leaves their place except you.',
    city: 'empty',
  },
  {
    id: 'shooting-range',
    title: 'Shooting range',
    description:
      'First person with the handgun, people standing 5, 10, 20 and 40 m ahead (ids target-5, target-10, target-20, target-40) and one walking on the spot. Click to capture the mouse, left click shoots, right click reloads. Press 2 for the AK-47 and hold the button down: it fires until you let go, and its shots spread the longer you hold.',
    city: 'shooting-range',
    view: 'fps',
  },
  {
    id: 'rocket-range',
    title: 'Rocket range',
    description:
      'First person with people around a marked spot 16 m ahead (ids at-0, at-2, at-4, at-7, at-9, at-13: metres from the spot; children child-2, child-7), buildings across the road behind them, and one person round the front corner of the middle building (id behind-corner). Press 3 for the rocket launcher, left click fires, 1 goes back to the pistol. Buildings break into parts where hit: two rockets at the ground floor of the block across the road bring its front down, one more at its side brings it all down. Press T for slow motion.',
    city: 'rocket-range',
    view: 'fps',
    setup: (game) => {
      game.world.scene.add(label('spot', 24, 2.35, 20));
      // Round the corner from a blast beside the west wall: nearer than it looks safe.
      const house = game.buildings.list().find((b) => b.type === 'small-apartments');
      if (!house) return;
      const west = Math.min(...house.outline.map(([x]) => x));
      const front = Math.max(...house.outline.map(([, z]) => z));
      game.people.spawn(game.world, { id: 'behind-corner', kind: 'male', x: west + 1.5, z: front + 0.5, facing: 180 });
    },
  },
  {
    id: 'wounds',
    title: 'Wounds',
    description:
      'First person with the handgun and a row of people 7 m ahead: man, woman, neutral adult, the classic man, another man and woman, and a child (ids man, woman, neutral, classic, man-2, woman-2, child). Head kills, the neck takes the head off, two in the body kill (six from the AK, press 2), an arm or hand off: panic; a leg or foot off: crawl; two parts off: dead. The child cannot be wounded.',
    city: 'wounds',
    view: 'fps',
  },
  {
    id: 'deaths',
    title: 'Five ways to die',
    description:
      'First person with the handgun and five men 7 m ahead, each set to die their own way: plank (stiff, with a bounce), knees (drops to the knees, then on the face), spin (twirls onto the side), stagger (stumbles back, arms flailing) and crumple (folds into a heap). Ids as named. One shot in the head does it; shoot the body again to see it twitch. Press T for slow motion.',
    city: 'deaths',
    view: 'fps',
    setup: (game) => {
      for (const kind of DEATHS) {
        const person = game.people.byId(kind);
        game.people.casualties.preset.set(person, kind);
        game.world.scene.add(label(kind, person.mesh.position.x, 2.35, person.mesh.position.z));
      }
    },
  },
  {
    id: 'man-styles',
    title: 'Man models',
    description:
      'The man in four models side by side, each standing (seen from the front) and walking on the spot (seen from the side): classic, A jointed, B soft, C cartoon. Ids man-<style>-standing and man-<style>-walking.',
    city: 'man-styles',
    setup: (game) => compare(game, ['classic', 'A \u00b7 jointed', 'B \u00b7 soft', 'C \u00b7 cartoon']),
  },
  {
    id: 'woman-styles',
    title: 'Woman options',
    description:
      'The woman is option 1. Three options for the woman next to man A for size, each standing (facing you) and walking on the spot (side-on): 1 casual, 2 dress, 3 sporty. Ids woman-<option>-standing and woman-<option>-walking, and man-standing / man-walking.',
    city: 'woman-styles',
    setup: (game) => compare(game, ['man A', '1 \u00b7 casual', '2 \u00b7 dress', '3 \u00b7 sporty']),
  },
  {
    id: 'neutral-styles',
    title: 'Neutral adult options',
    description:
      'Man A and the woman for size, then three options for the neutral adult, each standing (facing you) and walking on the spot (side-on): 1 hoodie, 2 tunic, 3 jacket. Ids neutral-<option>-standing and -walking.',
    city: 'neutral-styles',
    setup: (game) => compare(game, ['size', '1 \u00b7 hoodie', '2 \u00b7 tunic', '3 \u00b7 jacket']),
  },
  {
    id: 'boy-styles',
    title: 'Boy options',
    description:
      'Man A and the woman for size, then three options for the boy: 1 shorts, 2 cap, 3 sport. Ids boy-<option>-standing and -walking.',
    city: 'boy-styles',
    setup: (game) => compare(game, ['size', '1 \u00b7 shorts', '2 \u00b7 cap', '3 \u00b7 sport']),
  },
  {
    id: 'girl-styles',
    title: 'Girl options',
    description:
      'Man A and the woman for size, then three options for the girl: 1 dress, 2 ponytail, 3 dungarees. Ids girl-<option>-standing and -walking.',
    city: 'girl-styles',
    setup: (game) => compare(game, ['size', '1 \u00b7 dress', '2 \u00b7 ponytail', '3 \u00b7 dungarees']),
  },
  {
    id: 'child-styles',
    title: 'Neutral child options',
    description:
      'Man A and the woman for size, then three options for the neutral child: 1 bowl cut, 2 hoodie, 3 beanie. Ids kid-<option>-standing and -walking.',
    city: 'child-styles',
    setup: (game) => compare(game, ['size', '1 \u00b7 bowl', '2 \u00b7 hoodie', '3 \u00b7 beanie']),
  },
  {
    id: 'hair-and-hats',
    title: 'Hair and hats',
    description:
      'Each chosen model with every hair and hat it comes in, one row per kind, from the front row back: neutral child, girl, boy, woman, neutral adult, man. Ids <kind>-<hair>, for example female-sunhat.',
    city: 'hair-and-hats',
    setup: (game) => {
      game.rig.distance = 16;
      game.rig.pitch = (40 * Math.PI) / 180;
      game.rig.target.set(0, 0.5, -10.5);
      game.rig.placeTop();
    },
  },
  {
    id: 'town-voronoi',
    title: 'Old town streets',
    description:
      'A generated old town: streets with sidewalks, centre lines and zebra crossings, about 100 lots, a square and three parks. You start on a street beside the square. In the top view, double-click to stand there. Add &seed=2 (or any number) for another town.',
    city: 'town-voronoi',
    setup: (game) => {
      game.ground.grid.visible = false;
      const spot = game.roads.viewpoint();
      if (spot) game.player.teleport(spot.x, spot.z, spot.facing);
      game.rig.distance = 420;
      game.rig.pitch = (72 * Math.PI) / 180;
      game.rig.target.set(0, 0, 0);
      game.rig.placeTop();
    },
  },
  {
    id: 'town-buildings',
    title: 'Town with buildings',
    description:
      'A generated town of about 200 lots with buildings: offices and apartment blocks in the core, apartment blocks further out, houses and small apartment buildings at the edge, with gardens, small parks, car parks and street trees, people walking about (4 per lot; &people=1 to 10, 0 for none) and about 200 cars, a third of them driving (1 per lot; &cars=0 to 4). You start on a street beside the square; press V to walk. In the top view, double-click a building to stand at its front door, or anywhere else to stand there. Add &seed=2 for another town, &lots=120 for another size.',
    city: 'town-buildings',
    setup: (game) => {
      game.ground.grid.visible = false;
      const spot = game.roads.viewpoint();
      if (spot) game.player.teleport(spot.x, spot.z, spot.facing);
      game.rig.distance = 220;
      game.rig.pitch = (55 * Math.PI) / 180;
      game.rig.target.set(0, 0, 0);
      game.rig.placeTop();
    },
  },
  {
    id: 'town-people',
    title: 'Walkers in a small town',
    description:
      'A small town (30 lots) with 4 walkers per lot: some alone, some in pairs, children with an adult. They keep to the sidewalks, cross at zebra crossings (now and then mid-block), stand still, go in at front doors and come out of others. They stop and go indoors sooner than usual, so you see it happen. &people=1 to 10, &seed= for another town.',
    city: 'town-buildings',
    prepare: (city) => ({
      ...city,
      name: 'Town with walkers',
      town: city.town && { ...city.town, lots: 30 },
      settings: { ...city.settings, people: { pauseEvery: [8, 40], outdoorsFor: [10, 90] } },
    }),
    setup: (game) => {
      game.ground.grid.visible = false;
      const spot = game.roads.viewpoint();
      if (spot) game.player.teleport(spot.x, spot.z, spot.facing);
      game.rig.distance = 60;
      game.rig.pitch = (45 * Math.PI) / 180;
      game.rig.target.set(spot?.x ?? 0, 0, spot?.z ?? 0);
      game.rig.placeTop();
    },
  },
  {
    id: 'town-crowd',
    title: 'Town with a crowd of 4000',
    description:
      'The town with buildings (about 200 lots) and 4000 people on its sidewalks: three quarters adults, a quarter children, about half walking on the spot. The speed check for the whole city. Ids person-0 … person-3999.',
    city: 'town-buildings',
    // No walkers on top: this measures the 4000 alone.
    prepare: (city, seed) => ({ ...city, name: 'Town with a crowd', people: sidewalkCrowd(city, seed, 4000), settings: { ...city.settings, people: { perLot: 0 } } }),
    setup: (game) => {
      game.ground.grid.visible = false;
      const spot = game.roads.viewpoint();
      if (spot) game.player.teleport(spot.x, spot.z, spot.facing);
      game.rig.distance = 120;
      game.rig.pitch = (45 * Math.PI) / 180;
      game.rig.target.set(spot?.x ?? 0, 0, spot?.z ?? 0);
      game.rig.placeTop();
    },
  },
  {
    id: 'building-types',
    title: 'Building types',
    description:
      'One block between four streets. Facing you, from left to right: an office (10 storeys), an apartment block (6), a small apartment building (3) and a house (2). Behind them a park, a car park and two lots left to chance. First person with the handgun: shoot a window to break it.',
    city: 'building-types',
    view: 'fps',
  },
  {
    id: 'building-styles',
    title: 'Building styles',
    description:
      'Thirty buildings in their styles, one per block, all fronts to the south, a label over each. Front row: ten houses of Limburg and North Brabant (langgevel farmhouse, vakwerk, marl, Maasland brick with marl bands, 1930s, cottage, 1960s, herenhuis, bungalow, 2000s). Middle row: ten apartment buildings (portiek, gallery, post-war, city villa, modern, balcony strips, tower, warehouse, gabled, 1930s flats). Back row: ten offices (glass, ribbon, grid, fins, brick, tower, piers, pavilion, checker, post-war). &seed=2 draws another version of each; &style=house-vakwerk builds a whole row in one style, ten versions of it.',
    city: 'building-styles',
    setup: (game) => {
      game.ground.grid.visible = false;
      for (const b of game.buildings.list()) {
        const xs = b.outline.map(([x]) => x);
        const zs = b.outline.map(([, z]) => z);
        const ridge = b.roof === 'flat' ? 2 : 6;
        const tag = label(game.buildings.settings.styles[b.style].label, (Math.min(...xs) + Math.max(...xs)) / 2, b.height + ridge, Math.max(...zs));
        tag.scale.multiplyScalar(7);
        game.world.scene.add(tag);
      }
      game.rig.distance = 260;
      game.rig.pitch = (38 * Math.PI) / 180;
      game.rig.target.set(0, 0, 10);
      game.rig.placeTop();
    },
  },
  {
    id: 'foliage',
    title: 'Trees and bushes',
    description:
      'The plant library: a row of six trees and a row of eight bushes, each from its own seed, and a man for size. Trees have trunks you bump into; you walk through bushes.',
    city: 'foliage',
    view: 'fps',
  },
  {
    id: 'car-styles',
    title: 'Car options',
    description:
      'Options for the cars, at real size, each turned three-quarters to you with a man (1.80 m) at the end of each row. Front to back: five saloons (S1 notchback, S2 fastback, S3 long, S4 compact, S5 upright), five MPVs (M1 compact, M2 tall box, M3 long, M4 sloped nose, M5 seven seats), four pickups (P1 single cab, P2 double cab, P3 extended cab, P4 wedge) and three vans (V1 low roof, V2 high roof, V3 minibus). Ids are the style names, for example sedan-fastback. Cars stand still and you bump into them.',
    city: 'car-styles',
    setup: (game) => {
      const cars = game.world.get<CarsModule>('cars');
      for (const car of cars.cars) {
        const d = cars.settings.models[car.style];
        game.world.scene.add(label(d.label, car.x, d.height + 0.7, car.z));
      }
      game.rig.distance = 30;
      game.rig.pitch = (32 * Math.PI) / 180;
      game.rig.target.set(0, 0.8, -16);
      game.rig.placeTop();
    },
  },
  {
    id: 'town-traffic',
    title: 'Traffic in a small town',
    description:
      'A small town (40 lots) with one car per lot (&cars=0 to 4): half drive round at up to 50 km/h, the rest stand on driveways and in car parks. Cars keep right, give way to the right, let oncoming traffic go before turning left, stop for people on zebra crossings and pass someone standing in the road after a while. Rockets nearby make them stop for a bit. Walkers on the sidewalks too. &seed= for another town.',
    city: 'town-buildings',
    prepare: (city) => ({ ...city, name: 'Town with traffic', town: city.town && { ...city.town, lots: 40 } }),
    setup: (game) => {
      game.ground.grid.visible = false;
      const spot = game.roads.viewpoint();
      if (spot) game.player.teleport(spot.x, spot.z, spot.facing);
      game.rig.distance = 90;
      game.rig.pitch = (50 * Math.PI) / 180;
      game.rig.target.set(spot?.x ?? 0, 0, spot?.z ?? 0);
      game.rig.placeTop();
    },
  },
  {
    id: 'junction',
    title: 'Four cars at a crossroads',
    description:
      'A grid of streets and four cars driving at the crossroads in the middle together, one from each side (ids from-south, from-east, from-north, from-west). Nobody has the right of way, so the one who waited longest goes first, then the rest by priority to the right; never two with crossing paths at once. Then they drive on round the town.',
    city: 'junction',
    setup: (game) => {
      game.ground.grid.visible = false;
      game.rig.distance = 60;
      game.rig.pitch = (60 * Math.PI) / 180;
      game.rig.target.set(0, 0, 0);
      game.rig.placeTop();
    },
  },
  {
    id: 'zebra',
    title: 'Car at a zebra crossing',
    description:
      'You stand on a zebra crossing and a car (id car) drives up to it from the south. It stops before the stripes and waits; walk off the crossing (press V, then WASD) and it drives on.',
    city: 'zebra',
    setup: (game) => {
      game.ground.grid.visible = false;
      // Stand in the middle of the first zebra the car comes to.
      const lanes = game.world.get<CarsModule>('cars').lanes;
      const zebra = lanes?.crossings.filter((c) => c.kind === 'zebra' && c.centre[1] > 0 && Math.abs(c.centre[0]) < 5).sort((a, b) => a.centre[1] - b.centre[1])[0];
      if (zebra) game.player.teleport(zebra.centre[0] + 1.6, zebra.centre[1], 180);
      game.rig.distance = 40;
      game.rig.pitch = (40 * Math.PI) / 180;
      game.rig.target.set(0, 0, 20);
      game.rig.placeTop();
    },
  },
  {
    id: 'car-damage',
    title: 'Car damage',
    description:
      'A red car (id car) drives up from the south towards two people standing in its lane; you stand on the sidewalk beside it, two cars parked across the street (parked, parked-2). Shoot the car: bullet holes stay on it as it moves, windows go black, and the driver flees at up to 80 km/h, running down whoever is in the way. Enough hits and it smokes, burns and blows up. A rocket (press 3) at the parked cars blows the nearest to pieces and breaks the windows of the other; close enough, that one goes up too.',
    city: 'car-damage',
    setup: (game) => {
      game.ground.grid.visible = false;
      game.rig.distance = 45;
      game.rig.pitch = (45 * Math.PI) / 180;
      game.rig.target.set(0, 0, 30);
      game.rig.placeTop();
    },
  },
  {
    id: 'nuke',
    title: 'Nuke the town',
    description:
      'The town with buildings (about 200 lots), people and cars, seen from high up, with the nuke panel open (bottom right; N opens and closes it). Pick a yield with the slider or a preset (Small to Huge: what it flattens and how far the damage goes is shown in metres), press Choose target and move the mouse over the town: red ring flattened, orange ring damage. Click to drop it: after a 10 s countdown (Cancel stops it) the flash, the fireball growing into a mushroom cloud, and a shockwave that wipes out the middle, blows the tops off buildings further out, breaks windows, kills, throws and scatters people and burns out cars. Press T for slow motion, V to walk through the ruins.',
    city: 'town-buildings',
    setup: (game) => {
      game.ground.grid.visible = false;
      const spot = game.roads.viewpoint();
      if (spot) game.player.teleport(spot.x, spot.z, spot.facing);
      game.rig.distance = 330;
      game.rig.pitch = (42 * Math.PI) / 180;
      game.rig.target.set(0, 0, 0);
      game.rig.placeTop();
      game.nukePanel.toggle();
    },
  },
  {
    id: 'nuke-small',
    title: 'Nuke on a small town',
    description:
      'A small town (40 lots, 2 walkers and 1 car per lot) from high up, for testing the nuke: mc.nuke(x, z, kt, countdown) drops one, or use the panel (N). A bomb of 0.2 kt on the middle flattens about 23 m and damages out to about 64 m.',
    city: 'town-buildings',
    prepare: (city) => ({ ...city, name: 'Small town for a nuke', town: city.town && { ...city.town, lots: 40 }, settings: { ...city.settings, people: { perLot: 2 }, cars: { perLot: { core: 1, inner: 1, outskirts: 1 } } } }),
    setup: (game) => {
      game.ground.grid.visible = false;
      game.rig.distance = 200;
      game.rig.pitch = (48 * Math.PI) / 180;
      game.rig.target.set(0, 0, 0);
      game.rig.placeTop();
    },
  },
  {
    id: 'crowd-300',
    title: 'Crowd of 300',
    description: '225 adults (75 men, 75 women, 75 neutral) and 75 children (25 boys, 25 girls, 25 neutral) north of you, about half of them walking on the spot. A speed check.',
    city: 'crowd-300',
    setup: (game) => overview(game, -17, 38),
  },
  {
    id: 'crowd-600',
    title: 'Crowd of 600',
    description: '450 adults (150 men, 150 women, 150 neutral) and 150 children (50 boys, 50 girls, 50 neutral) north of you, about half of them walking on the spot. A speed check.',
    city: 'crowd-600',
    setup: (game) => overview(game, -27, 55),
  },
  {
    id: 'crowd-4000',
    title: 'Crowd of 4000',
    description:
      'The size the game aims for (4008, to split evenly): 3006 adults and 1002 children, genders equal, about half walking. Slow to load. A speed check: zoom, pan and turn.',
    city: 'crowd-4000',
    setup: (game) => overview(game, -30, 55),
  },
];

/**
 * `count` people spread along the sidewalks of the town the city file generates (the same town
 * the roads module will build from this seed), a metre in from the kerb.
 */
function sidewalkCrowd(city: CityData, seed: number, count: number): PersonSpec[] {
  if (!city.town) return [];
  const town = deriveTown(generateTown(new Rng(seed).fork('town'), city.town, seed), seed);
  const lines = town.blocks.map((b) => offsetPolygon(b.outline, KERB_OFFSET + 1));
  const total = lines.reduce((s, l) => s + l.reduce((t, a, i) => t + dist(a, l[(i + 1) % l.length]), 0), 0);
  const rng = new Rng(seed).fork('crowd');
  const step = total / count;
  const people: PersonSpec[] = [];
  let carry = rng.range(0, step);
  for (const line of lines)
    line.forEach((a, i) => {
      const b = line[(i + 1) % line.length];
      const l = dist(a, b);
      for (; carry < l && people.length < count; carry += step) {
        const [x, z] = lerp(a, b, carry / l);
        const n = people.length;
        // Three in four adults, genders equal, like the crowd scenarios.
        const kind = n % 4 === 3 ? BODY_KINDS[3 + ((n >> 2) % 3)] : BODY_KINDS[n % 4 === 0 ? 0 : n % 4 === 1 ? 1 : 2];
        people.push({ id: `person-${n}`, x, z, facing: rng.range(0, 360), kind, pose: rng.chance(0.5) ? 'walking' : 'standing' });
      }
      carry -= l;
    });
  return people;
}

/** Look at a whole crowd: from `distance` metres, at the ground `z` metres south of the origin. */
function overview(game: Game, z: number, distance: number): void {
  game.rig.distance = distance;
  game.rig.pitch = (36 * Math.PI) / 180;
  game.rig.target.set(0, 0, z);
  game.rig.placeTop();
}

/** Name the four standing/walking pairs of a comparison city and frame them. */
function compare(game: Game, names: readonly string[]): void {
  [-5.15, -1.75, 1.65, 5.05].forEach((x, i) => game.world.scene.add(label(names[i], x, 2.35, -6)));
  game.rig.distance = 9;
  game.rig.pitch = (17 * Math.PI) / 180;
  game.rig.target.set(0, 0.9, -6);
  game.rig.placeTop();
}

/** A name floating above a spot in the world. */
function label(text: string, x: number, y: number, z: number): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const c = canvas.getContext('2d')!;
  c.fillStyle = 'rgba(0, 0, 0, 0.55)';
  c.fillRect(0, 0, 256, 64);
  c.fillStyle = '#fff';
  c.font = 'bold 34px system-ui, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(text, 128, 34, 244);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture }));
  sprite.position.set(x, y, z);
  sprite.scale.set(1.6, 0.4, 1);
  return sprite;
}

export const DEFAULT_SCENARIO = 'empty';

export function getScenario(id: string): Scenario {
  const s = SCENARIOS.find((x) => x.id === id);
  if (!s) throw new Error(`Unknown scenario "${id}". Known: ${SCENARIOS.map((x) => x.id).join(', ')}`);
  return s;
}
