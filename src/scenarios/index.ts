import type { IncidentRegistry } from '../incidents/registry';
import { BLAST_SETTINGS } from '../blast/settings';
import type { AmbulanceService } from '../services/ambulance';
import type { FireService } from '../services/fire';
import { Officers } from '../services/officers';
import { POLICE_SETTINGS } from '../services/settings';
import type { PoliceService } from '../services/police';
import RAPIER from '@dimforge/rapier3d-compat';
import type { SessionProfile } from '../game/inventory';
import * as THREE from 'three';
import type { PublicSiteKind } from '../buildings/plan';
import type { CarsModule } from '../cars/carsModule';
import { BODY_KINDS, type CityData, type PersonSpec } from '../core/city';
import { dist, lerp, offsetPolygon } from '../core/geometry2d';
import { Rng } from '../core/rng';
import type { Game } from '../game/game';
import type { WalkNetwork } from '../people/pedestrians/network';
import type { PedestriansModule } from '../people/pedestrians/pedestriansModule';
import { DEATHS } from '../people/deaths';
import { deriveTown, KERB_OFFSET } from '../world/roads/derive';
import { chaosCity, densePerLot, measureCity, serviceTown, startChaos } from './measure';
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
  profile?: SessionProfile;
  /** Enable player damage in a test scenario. */
  health?: boolean;
  /** Fixed outdoor walk network for a mission check. */
  walkNetwork?: WalkNetwork;
  view?: ViewMode;
  projection?: Projection;
  /** Show the spatial index's cells (as `&grid=1` does). */
  spatialView?: boolean;
  /** Changes the city before the world is built (with the seed the world will use). */
  prepare?(city: CityData, seed: number): CityData;
  /** Runs after the world is built, before the first frame. */
  setup?(game: Game): void | Promise<void>;
}

async function healthRangeOfficer(game: Game, x: number, z: number): Promise<void> {
  const officer = game.people.spawn(game.world, { id: 'range-officer', kind: 'male', x, z, facing: 0 });
  const patrol = new Officers(game.world, game.people, game.player, { ...POLICE_SETTINGS, walkSpeed: 0 });
  await game.world.add({
    id: 'health-range-officer',
    update(dt) { patrol.update(dt, [officer], [game.player.position.x, game.player.position.z]); },
    dispose() { patrol.dispose(); },
  });
}

function facePublicEntrance(kind: PublicSiteKind, distance: number): Scenario['setup'] {
  return (game) => {
    const site = game.buildings.publicSitesSnapshot().sites.find((s) => s.kind === kind);
    // A site without a building (the windmill) has no door: stand where its path meets the street.
    const door = site?.door ?? (site?.entry ? { ...site.entry, facing: (site.entry.facing + 180) % 360 } : null);
    if (!door) return;
    const { x, z, facing } = door;
    const angle = facing * Math.PI / 180;
    game.player.teleport(x + distance * Math.sin(angle), z - distance * Math.cos(angle), (facing + 180) % 360);
  };
}

export function prepareCasualties(game: Pick<Game, 'world' | 'people'>): void {
  const x = -4.4;
  const z = 24;
  const direction = new THREE.Vector3(1, 0, 0);
  const walking = game.people.spawn(game.world, { id: 'walking-patient', x, z: z + 12, facing: 0 });
  const chest = new THREE.Vector3(x, 1.2, z + 12);
  game.people.strike(walking, 'torso', chest, direction, chest.clone().sub(direction), 0);
  const scared = game.people.spawn(game.world, { id: 'bystander', x, z: z - 5, facing: 0 });
  game.people.casualties.panic(scared, chest, 0, BLAST_SETTINGS.people);
  const crawler = game.people.spawn(game.world, { id: 'crawler', x, z, facing: 0 });
  const point = new THREE.Vector3(x, 0.3, z);
  game.people.shoot({ person: crawler, point, distance: 1, zone: 'shin', side: 'L' },
    direction, point.clone().sub(direction));
}

function ambulancePickup(game: Game, stays = true): void {
  const service = game.world.get<AmbulanceService>('ambulance');
  const [x, z] = service.exercisePoint();
  const patient = game.people.spawn(game.world, { id: 'patient', x, z, facing: 0 });
  if (stays) game.people.casualties.stayAtInjurySite = patient.id;
  const chest = new THREE.Vector3(x, 1.2, z);
  const direction = new THREE.Vector3(1, 0, 0);
  game.people.strike(patient, 'torso', chest, direction, chest.clone().sub(direction), 0);
  facePublicEntrance('hospital', 5)?.(game);
}

export const SCENARIOS: Scenario[] = [
  {
    id: 'health-food',
    title: 'Health and food',
    description: 'Try the three snacks. A rocket at your feet is lethal, while a blast farther away leaves room for a snack.',
    city: 'empty',
    view: 'fps',
    health: true,
    prepare: city => ({ ...city, people: [], food: [
      { kind: 'burger', x: 0, z: -3 }, { kind: 'sausage', x: -3, z: -3 }, { kind: 'pie', x: 3, z: -3 },
    ] }),
  },
  {
    id: 'health-sources',
    title: 'Player damage sources',
    description: 'Test explosives and structural collapse at the apartments, traffic on the southern road, and a police sightline beside the bungalow.',
    city: 'rocket-range',
    view: 'fps',
    health: true,
    prepare: city => ({
      ...city, people: [],
      cars: [
        { id: 'lead-car', style: 'sedan-notchback', drive: true, x: -40, z: 0, facing: 90 },
        { id: 'second-car', style: 'sedan-notchback', drive: true, x: -63, z: 0, facing: 90 },
      ],
      settings: {
        ...city.settings,
        health: { trafficScale: 3 },
        cars: { perLot: { core: 0, inner: 0, outskirts: 0 }, traffic: { blastStop: 0.25, shock: 0.25 } },
      },
    }),
    setup: async game => {
      const house = game.buildings.list().find(b => b.style === 'house-bungalow')!;
      const south = Math.max(...house.outline.map(([, z]) => z));
      const x = house.outline.reduce((sum, point) => sum + point[0], 0) / house.outline.length;
      const z = south + 3;
      await healthRangeOfficer(game, x, z);
    },
  },
  {
    id: 'health-mission',
    title: 'Mission health check',
    description: 'A police officer behind the starting point can interrupt the mission. Restart to reset the target, weapons, health and clock.',
    profile: 'mission01',
    city: 'empty',
    view: 'fps',
    walkNetwork: {
      nodes: [{ x: 0, z: -16, ways: [0] }, { x: 0, z: -32, ways: [0] }],
      ways: [{ a: 0, b: 1, kind: 'sidewalk', length: 16 }],
      doors: [],
    },
    prepare: city => ({ ...city, people: [], food: [{ kind: 'burger', x: 3, z: 0 }] }),
    setup: game => healthRangeOfficer(game, 0, 6),
  },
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
      'First person with the handgun and a row of people 7 m ahead: man, woman, neutral adult, two more men and a woman, and a child (ids man, woman, neutral, man-3, man-2, woman-2, child). Head kills, the neck takes the head off, two in the body kill (six from the AK, press 2), an arm or hand off: panic; a leg or foot off: crawl; two parts off: dead. The child cannot be wounded.',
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
    id: 'public-buildings',
    title: 'Civic square',
    description: 'A town hall, a library, a church, a mosque, a fuel station, a windmill, a furniture store, a corner grill, an obelisk and an arch on their own lots. Press 3 and fire a rocket at the base of either sculpture or at the hall facade.',
    city: 'public-buildings',
    view: 'fps',
    setup: facePublicEntrance('town-hall', 13),
  },
  {
    id: 'civic-showcase',
    title: 'All civic buildings',
    description: 'Every public building at once, with police station, fire station and hospital, to look at each design and shoot it apart.',
    city: 'public-buildings',
    view: 'fps',
    prepare: (city) => ({ ...city, policeStation: true, fireStation: true, hospital: true,
      settings: { ...city.settings, people: { perLot: 0 }, cars: { perLot: { core: 0, inner: 0, outskirts: 0 } } } }),
    setup: facePublicEntrance('town-hall', 13),
  },
  {
    id: 'public-library',
    title: 'Public library',
    description: 'Start across from the library. Press 1 to shoot the canopy beneath the book sign or 3 to fire a rocket at the reading hall.',
    city: 'public-buildings',
    view: 'fps',
    setup: facePublicEntrance('library', 9),
  },
  {
    id: 'public-church',
    title: 'Public church',
    description: 'Start across from a church with a gabled nave, side buttresses and a breakable spire.',
    city: 'public-buildings',
    view: 'fps',
    setup: facePublicEntrance('church', 11),
  },
  {
    id: 'public-mosque',
    title: 'Public mosque',
    description: 'Start across from a prayer hall with a faceted dome and a breakable porch arch.',
    city: 'public-buildings',
    view: 'fps',
    setup: facePublicEntrance('mosque', 13),
  },
  {
    id: 'public-fuel-station',
    title: 'Public fuel station',
    description: 'Start across from a fuel station with a shop, four pumps, a price pylon and a breakable canopy. Shoot a pump: it burns, and then the whole station blows up.',
    city: 'public-buildings',
    view: 'fps',
    setup: facePublicEntrance('fuel-station', 19),
  },
  {
    id: 'fuel-station-explosion',
    title: 'Fuel station explosion',
    description: 'Stand back from the fuel station and shoot a pump. Its fire jumps from pump to pump, the tanks let go in a huge fireball with blasts all over the lot, and a column of black smoke stays.',
    city: 'public-buildings',
    view: 'fps',
    prepare: (city) => ({ ...city, settings: { ...city.settings, people: { perLot: 0 } } }),
    setup: facePublicEntrance('fuel-station', 34),
  },
  {
    id: 'public-windmill',
    title: 'Public windmill',
    description: 'Watch the sails turn. Press 1 and shoot the hub to bring down the sails while the mill stays standing.',
    city: 'public-buildings',
    view: 'fps',
    setup: facePublicEntrance('windmill', 13),
  },
  {
    id: 'public-furniture-store',
    title: 'Public furniture store',
    description: 'Find the broad furniture hall, roadside sign, parking bays and rear loading platform.',
    city: 'public-buildings',
    view: 'fps',
    setup: facePublicEntrance('furniture-store', 18),
  },
  {
    id: 'public-fast-food',
    title: 'Corner grill',
    description: 'Find the grill, order counter and menu board. The awning and signs break separately.',
    city: 'public-buildings',
    view: 'fps',
    setup: facePublicEntrance('fast-food', 11),
  },
  {
    id: 'public-terrace',
    title: 'Public terrace',
    description: 'Walk between the two seating areas. The tables, chairs, parasols and planters break separately.',
    city: 'public-buildings',
    view: 'fps',
    setup: (game) => {
      const terrace = game.buildings.publicSitesSnapshot().sites.find(({ kind }) => kind === 'terrace');
      if (!terrace) return;
      const [a, b] = terrace.approach;
      const x = (a[0] + b[0]) / 2;
      const z = (a[1] + b[1]) / 2;
      const dx = terrace.at[0] - x;
      const dz = terrace.at[1] - z;
      const length = Math.hypot(dx, dz);
      const distance = 6;
      game.player.teleport(x - distance * dx / length, z - distance * dz / length,
        Math.atan2(dx, -dz) * 180 / Math.PI);
    },
  },
  {
    id: 'ambulance-traffic',
    title: 'Ambulances in traffic',
    description: 'Two ambulances respond to a crawling casualty and a walking casualty among cars and pedestrians.',
    city: 'junction',
    view: 'top',
    prepare: city => ({ ...city, publicSites: true, hospital: true, secondHospital: true, cars: [], settings: {
      ...city.settings, people: { perLot: 6 }, cars: { drivingShare: 1, perLot: { core: 1, inner: 1, outskirts: 1 } },
    } }),
    setup: game => {
      prepareCasualties(game);
      facePublicEntrance('hospital', 5)?.(game);
    },
  },
  {
    id: 'ambulance-diversion',
    title: 'Emergency diversion',
    description: 'A second hospital can accept the patient if the original hospital is destroyed.',
    city: 'public-buildings',
    view: 'top',
    prepare: city => ({ ...city, hospital: true, secondHospital: true, settings: {
      ...city.settings, people: { perLot: 0 }, cars: { perLot: { core: 0, inner: 0, outskirts: 0 } },
    } }),
    setup: ambulancePickup,
  },
  {
    id: 'ambulance-pickup',
    title: 'Ambulance pickup',
    description: 'Follow two medics from the hospital to a wounded pedestrian and back.',
    city: 'public-buildings',
    view: 'top',
    prepare: (city) => ({ ...city, hospital: true, settings: {
      ...city.settings, people: { perLot: 0 }, cars: { perLot: { core: 0, inner: 0, outskirts: 0 } },
    } }),
    setup: ambulancePickup,
  },
  {
    id: 'ambulance-meeting',
    title: 'Ambulance meeting point',
    description: 'A wounded pedestrian runs off, then after 15 seconds goes to an agreed spot where the ambulance picks them up.',
    city: 'public-buildings',
    view: 'top',
    prepare: (city) => ({ ...city, hospital: true, settings: {
      ...city.settings, people: { perLot: 0 }, cars: { perLot: { core: 0, inner: 0, outskirts: 0 } },
    } }),
    setup: game => ambulancePickup(game, false),
  },
  {
    id: 'police-station',
    title: 'Police station',
    description: 'Inspect the public entrance, open garage and the two reserved service bays.',
    city: 'public-buildings',
    view: 'fps',
    prepare: (city) => ({ ...city, policeStation: true }),
    setup: facePublicEntrance('police-station', 19),
  },
  {
    id: 'police-response',
    title: 'First police response',
    description: 'You are blocking the garage exit. Move onto the sidewalk to let the patrol leave and follow its planned route.',
    city: 'public-buildings',
    view: 'fps',
    prepare: (city) => ({ ...city, policeStation: true, settings: {
      ...city.settings, cars: { perLot: { core: 0, inner: 0, outskirts: 0 } },
    } }),
    setup: (game) => {
      const service = game.world.get<PoliceService>('police');
      const station = game.buildings.publicSitesSnapshot().sites.find(({ kind }) => kind === 'police-station');
      const bay = station?.serviceStalls?.find(({ id }) => id === 'patrol');
      if (!bay || !service.startExercise()) throw new Error('Police exercise needs a usable patrol route');
      game.player.teleport(bay.exit[0], bay.exit[1], (bay.facing + 180) % 360);
    },
  },
  {
    id: 'fire-station',
    title: 'Fire station departure',
    description: 'Clear the fire station apron to let the engine drive to its exercise stop.',
    city: 'public-buildings',
    view: 'fps',
    prepare: (city) => ({ ...city, fireStation: true, settings: {
      ...city.settings, cars: { perLot: { core: 0, inner: 0, outskirts: 0 } },
    } }),
    setup: (game) => {
      const service = game.world.get<FireService>('fire-service');
      const stall = service.startExercise();
      if (!stall) throw new Error('Fire exercise needs an engine bay');
      const [x, z] = service.apronTurnStart(stall);
      game.player.teleport(x, z, (stall.facing + 180) % 360);
    },
  },
  {
    id: 'fire-response',
    title: 'Persistent car fire',
    description: 'Fire the rifle at the blue car body. Once it catches fire, it keeps burning.',
    profile: 'fire-response',
    city: 'public-buildings',
    view: 'fps',
    prepare: (city) => ({
      ...city,
      player: { x: 7, z: 45, facing: 270 },
      cars: [{ id: 'fire-car', style: 'mpv-tallbox', paint: 'blue', x: 0, z: 45, facing: 0 }],
      settings: { ...city.settings, cars: { perLot: { core: 0, inner: 0, outskirts: 0 } } },
    }),
    setup: (game) => { game.selectWeapon('rifle'); },
  },
  {
    id: 'fire-dispatch',
    title: 'Fire engine response',
    description: 'Ignite the parked blue car with the rifle. The engine approaches and sprays the burning car.',
    profile: 'fire-response',
    city: 'public-buildings',
    view: 'fps',
    prepare: (city) => ({
      ...city, fireStation: true,
      player: { x: 15, z: 50, facing: 0 },
      cars: [
        { id: 'blue-car', style: 'mpv-tallbox', paint: 'blue', x: 15, z: 43, facing: 90 },
        { id: 'white-car', style: 'mpv-tallbox', paint: 'white', x: 22, z: 43, facing: 90 },
      ],
      settings: { ...city.settings, cars: { perLot: { core: 0, inner: 0, outskirts: 0 }, traffic: { bendTrim: 9 } } },
    }),
    setup: (game) => { game.selectWeapon('rifle'); },
  },
  {
    id: 'fire-station-fire',
    title: 'Fire at the station',
    description: 'Fire a rocket into the lower brick wall of the station. Watch the fire weaken its supports.',
    profile: 'fire-response',
    city: 'public-buildings',
    view: 'fps',
    prepare: (city) => ({ ...city, fireStation: true, settings: {
      ...city.settings, cars: { perLot: { core: 0, inner: 0, outskirts: 0 } },
    } }),
    setup: (game) => {
      facePublicEntrance('fire-station', 20)?.(game);
      game.selectWeapon('launcher');
    },
  },
  {
    id: 'rubble-fires',
    title: 'Rubble and tree fires',
    description: 'Use the launcher on the apartment building across the road. Fires appear on parts that settle outside.',
    city: 'rocket-range',
    view: 'fps',
    prepare: (city) => ({
      ...city, people: [],
      plants: [...(city.plants ?? []), { species: 'tree', x: -6, z: 100 }, { species: 'tree', x: 6, z: 100 }],
      settings: { ...city.settings, people: { perLot: 0 }, cars: { perLot: { core: 0, inner: 0, outskirts: 0 } } },
    }),
    setup: (game) => { game.selectWeapon('launcher'); },
  },
  {
    id: 'public-town',
    title: 'Public buildings in a generated town',
    description: 'Find the town hall, library, church, mosque, fuel station, windmill, furniture store, grill, terrace and two sculptures. Change the seed to see where the town reserves other lots for them.',
    city: 'town-buildings',
    view: 'top',
    prepare: (city) => ({ ...city, publicSites: true }),
  },
  {
    id: 'sandbox',
    title: 'Sandbox',
    description: 'Start empty-handed at the town square. Walk up to the pistol, then look for the AK-47 and launcher around town. Police, ambulances and the fire engine answer what you do.',
    profile: 'sandbox',
    city: 'town-buildings',
    view: 'fps',
    prepare: (city) => ({ ...city, publicSites: true, policeStation: true, fireStation: true, hospital: true, servicesIfRoom: true }),
    setup: (game) => {
      game.ground.grid.visible = false;
    },
  },
  {
    id: 'mission01',
    title: 'Mission 01',
    description: 'Find the green person in town. Use only your pistol. Hurt nobody else.',
    profile: 'mission01',
    city: 'town-buildings',
    view: 'fps',
    setup: (game) => { game.ground.grid.visible = false; },
  },
  {
    id: 'mission01-check',
    title: 'Mission 01 check',
    description: 'A clear starting sightline to the green walker with two adults nearby.',
    profile: 'mission01',
    city: 'empty',
    view: 'fps',
    walkNetwork: {
      nodes: [{ x: 0, z: -4, ways: [0] }, { x: 0, z: -24, ways: [0] }],
      ways: [{ a: 0, b: 1, kind: 'sidewalk', length: 20 }],
      doors: [],
    },
    prepare: (city) => ({
      ...city,
      people: [
        { id: 'bystander-left', kind: 'male', x: -2, z: -6, facing: 180 },
        { id: 'bystander-right', kind: 'female', x: 2, z: -6, facing: 180 },
      ],
    }),
  },
  {
    id: 'guns-square',
    title: 'Weapon pickups',
    description: 'Walk north past the locked AK-47 to the pistol, then turn back for the AK-47. The launcher lies east of the pistol, beyond the low wall.',
    profile: 'sandbox',
    city: 'empty',
    view: 'fps',
    prepare: (city) => ({
      ...city,
      people: [],
      pickups: [
        { id: 'square-pistol', kind: 'weapon', weapon: 'pistol', x: 0, z: -8 },
        { id: 'square-rifle', kind: 'weapon', weapon: 'rifle', x: 0, z: -3 },
        { id: 'square-launcher', kind: 'weapon', weapon: 'launcher', x: 5, z: -8 },
      ],
    }),
    setup: (game) => {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.2, 3), new THREE.MeshStandardMaterial({ color: 0x7d817e, flatShading: true }));
      wall.position.set(4.4, 0.6, -8);
      game.world.scene.add(wall);
      const body = game.world.physics.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(4.4, 0.6, -8));
      game.world.physics.createCollider(RAPIER.ColliderDesc.cuboid(0.1, 0.6, 1.5), body);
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
    id: 'spatial-grid',
    title: 'Spatial index and active cells',
    description:
      'A small town (40 lots) from above with the spatial index drawn on it (&grid=1; G hides it): the 32 m cells, per cell how many people, cars, drivers, bicycles, buildings and plants, and in orange the active cells round you, the fire burning 180 m east of you and everything else going on. To set off a blast, press V, then 3 for the rocket launcher, and left click: the cells round it turn orange until it has settled. Press V again to look from above.',
    city: 'town-buildings',
    view: 'top',
    spatialView: true,
    prepare: (city) => ({ ...city, name: 'Town with the spatial index', town: city.town && { ...city.town, lots: 40 } }),
    setup: (game) => {
      const spot = game.roads.viewpoint();
      if (spot) game.player.teleport(spot.x, spot.z, spot.facing);
      const { x, z } = game.player.position;
      // A fire that stays, far enough off to have active cells of its own.
      game.world.get<IncidentRegistry>('incidents').ignite({ kind: 'ruin', id: 'spatial-grid' }, { x: x + 180, y: 0.3, z });
      game.rig.distance = 230;
      game.rig.pitch = (65 * Math.PI) / 180;
      game.rig.target.set(x + 70, 0, z);
      game.rig.placeTop();
    },
  },
  {
    id: 'lod-edge',
    title: 'Simulation LOD: the edge of the zones',
    description:
      'A town of 60 lots with traffic and walkers, from above with the spatial cells drawn (&grid=1; G hides it). You stand at its west end, so the town runs east across the three levels of simulation LOD: the cells round you (orange) are full, a ring of one cell round them is the edge, the rest is far. Walkers on the edge step every 2nd simulation step, far ones every 8th; drivers decide every step, every 2nd or every 4th but drive every step, and far driving cars have no physics body (shots still hit them); streets with zebras and junctions cross the borders. &simLod=0 for everyone every step, &simLodCheck=1 to count broken rules (mc.snapshot().lod).',
    city: 'town-buildings',
    view: 'top',
    spatialView: true,
    prepare: (city) => ({ ...city, name: 'Town at the edge of the zones', town: city.town && { ...city.town, lots: 60 } }),
    setup: (game) => {
      const { x, z } = townWest(game);
      game.rig.distance = 260;
      game.rig.pitch = (60 * Math.PI) / 180;
      game.rig.target.set(x + 130, 0, z);
      game.rig.placeTop();
    },
  },
  {
    id: 'lod-wake',
    title: 'Simulation LOD: waking a far part of town',
    description:
      'The town of lod-edge, you at its west end, its east far away (level 2: walkers there step every 8th simulation step). Something that happens there wakes it: press V, 3 for the rocket launcher and fire east, or in a test report an incident (a fire, a blast). From the step after the report its cells are full and everyone there steps every step. &grid=1 shows the cells.',
    city: 'town-buildings',
    view: 'top',
    prepare: (city) => ({ ...city, name: 'Town to wake', town: city.town && { ...city.town, lots: 60 } }),
    setup: (game) => {
      const { x, z } = townWest(game);
      game.rig.distance = 300;
      game.rig.pitch = (65 * Math.PI) / 180;
      game.rig.target.set(x + 150, 0, z);
      game.rig.placeTop();
    },
  },
  {
    id: 'lod-flee',
    title: 'Simulation LOD: a car flees into a quiet part',
    description:
      'The car-damage street, with you 180 m south of it and the car (id car) fleeing north from the start: it drives at up to 80 km/h into a part of town that is far from you (level 2) and runs down the two people standing in its lane. Its flight is an incident (flee) that goes with it, so the cells along its way are full (&grid=1: the orange cells follow the car) and it decides every step. The same number are run over with &simLod=0 (mc.snapshot().cars.ranOver).',
    city: 'car-damage',
    view: 'top',
    prepare: (city) => ({ ...city, name: 'Car fleeing into a quiet street', player: { x: 7, z: 180, facing: 0 } }),
    setup: (game) => {
      game.ground.grid.visible = false;
      const traffic = game.world.get<CarsModule>('cars').traffic;
      const car = traffic?.drivers.find((d) => d.id === 'car');
      if (!traffic || !car) throw new Error('lod-flee needs the driving car');
      traffic.panic(car);
      game.rig.distance = 120;
      game.rig.pitch = (55 * Math.PI) / 180;
      game.rig.target.set(0, 0, 60);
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
    id: 'bicycle-traffic',
    title: 'Bicycles at a crossroads',
    description: 'Watch cars turn across the red cycle track and a cyclist merge into the westbound lane. On the outer streets, a sedan and a fire engine yield to oncoming traffic before passing cyclists.',
    profile: 'test',
    city: 'junction',
    prepare: (city) => ({
      ...city,
      ground: { size: 920 },
      roads: city.roads && {
        ...city.roads,
        nodes: city.roads.nodes.map(node => node.z < 0 ? { ...node, z: -360 } : node),
        edges: city.roads.edges.map(edge => edge.a === 'n11' && edge.b === 'n12' || edge.a === 'n01' && edge.b === 'n11'
          ? { ...edge, arterial: true } : edge),
      },
      cars: [
        ...(city.cars ?? []).filter(car => car.id !== 'from-north').map(car => car.id === 'from-east' ? { ...car, x: 17 } : car),
        { id: 'passing-sedan', style: 'sedan-notchback', drive: true, x: -68.4, z: -25, facing: 0 },
        { id: 'passing-engine', style: 'truck-fire', drive: true, x: 71.6, z: -25, facing: 0 },
        { id: 'oncoming-west', style: 'mpv-compact', drive: true, x: -71.6, z: -195, facing: 180 },
        { id: 'oncoming-east', style: 'mpv-compact', drive: true, x: 68.4, z: -195, facing: 180 },
      ],
      people: [
        { id: 'cyclist-south', kind: 'female', x: 1.6, z: 19, facing: 0 },
        { id: 'cyclist-east', kind: 'male', x: 20, z: -4.8, facing: 270 },
        { id: 'cyclist-sedan', x: -68.4, z: -46, facing: 0 },
        { id: 'cyclist-engine', x: 71.6, z: -46, facing: 0 },
      ],
      bicycles: ['cyclist-south', 'cyclist-east', 'cyclist-sedan', 'cyclist-engine'].map(riderId => ({ riderId })),
      settings: { ...city.settings, people: { perLot: 1 } },
    }),
    setup: (game) => {
      game.ground.grid.visible = false;
      const { lanes, traffic } = game.world.get<CarsModule>('cars');
      if (!lanes || !traffic) throw new Error('Missing bicycle traffic lanes');
      for (const driver of traffic.drivers) {
        if (driver.id === 'oncoming-west' || driver.id === 'oncoming-east') driver.stun = 5;
      }
      // Fix the first manoeuvres so every run exercises the same turn and merge.
      for (const [id, to] of [
        ['bicycle:cyclist-east', 'n10'], ['from-east', 'n10'], ['from-west', 'n01'],
        ['bicycle:cyclist-south', 'n01'], ['from-south', 'n01'],
      ]) {
        const driver = traffic.drivers.find(d => d.id === id);
        const link = driver && lanes.segments[driver.seg].next
          .map(next => lanes.segments[next])
          .find(next => lanes.segments[next.next[0]].to === to && (!next.bicycleOnly || driver.bicycleSpeed !== undefined));
        if (!driver || !link) throw new Error(`Missing route for ${id}`);
        driver.route = [link.id, link.next[0]];
      }
      const zebra = lanes.crossings.find(
        c => c.kind === 'zebra' && c.centre[1] > 0 && c.centre[1] < 15 && Math.abs(c.centre[0]) < 5,
      );
      if (!zebra) throw new Error('Missing south zebra crossing');
      game.player.teleport(1.6, zebra.centre[1], 0);
      game.rig.distance = 42;
      game.rig.target.set(0, 0, 0);
      game.rig.placeTop();
    },
  },
  {
    id: 'bicycle-hit',
    title: 'Bicycle damage',
    description: 'One cyclist rides past you. A torso hit makes the rider fall with seed 1 or flee with seed 8. Follow the medics after a fall or hit the bicycle frame separately.',
    profile: 'test',
    city: 'junction',
    view: 'fps',
    prepare: city => ({
      ...city,
      player: { x: -4.5, z: 20, facing: 90 },
      publicSites: true,
      hospital: true,
      cars: [],
      people: [{ id: 'hit-rider', x: 1.6, z: 20, facing: 0, seed: 7 }],
      bicycles: [{ riderId: 'hit-rider' }],
    }),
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
    id: 'sounds',
    title: 'Sounds',
    description:
      'The rocket range with sound: click once (browsers start sound on a click or key), M turns it off and on. To your left three people stand together and talk, one at a time with pauses (ids group-0 to group-2); behind them two walk side by side on the spot and talk now and then (pair-0, pair-1, footsteps too); one man stands alone and is silent (alone). All louder in the ear they are on, and quiet a few steps further off, a parked car stands to your right (id car). Shoot a person (pain, a scream as others run, a last breath and the fall), a window across the road (glass, then shards tinkling down), the car (metal, its windows, and the alarm), the ground (ricochets). Right click reloads; empty, it clicks. Press 3 for rockets: launch, the hiss in flight, a boom later the further away, rubble and collapse, trees cracking, fire. Press V for the top view: high up it all goes soft and the wind takes over. T for slow motion: sounds slow and drop with it.',
    city: 'rocket-range',
    view: 'fps',
    prepare: (city) => ({
      ...city,
      people: [
        ...city.people,
        ...[0, 1, 2].map((i): PersonSpec => ({ id: `group-${i}`, kind: BODY_KINDS[i % 3], x: 13 + [0, 1.1, 0.5][i], z: 33 + [0, 0, 0.9][i], facing: [60, 300, 180][i] })),
        ...[0, 1].map((i): PersonSpec => ({ id: `pair-${i}`, kind: BODY_KINDS[i], x: 14 + i * 0.9, z: 38, facing: 0, pose: 'walking' })),
        { id: 'alone', kind: 'male', x: 8, z: 30, facing: 90 },
      ],
      cars: [...(city.cars ?? []), { id: 'car', style: 'sedan-compact', x: 33, z: 31, facing: 0 }],
    }),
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
    id: 'crowd-300',
    title: 'Crowd of 300',
    description: '225 adults (75 men, 75 women, 75 neutral) and 75 children (25 boys, 25 girls, 25 neutral) north of you, about half of them walking on the spot. A speed check.',
    city: 'crowd-300',
    setup: (game) => overview(game, -17, 38),
  },
  {
    id: 'measure-buildings',
    title: 'Measuring: buildings only',
    description: 'The sandbox town with nobody walking and no cars: what the town itself costs. For measurements (BASELINE_CASES=buildings); add &lots=800.',
    profile: 'sandbox',
    city: 'town-buildings',
    view: 'fps',
    prepare: (city) => measureCity(city, 0, 0),
    setup: (game) => { game.ground.grid.visible = false; },
  },
  {
    id: 'measure-walkers',
    title: 'Measuring: walkers only',
    description: 'The sandbox town with its walkers (4 per lot) and no cars. For measurements (BASELINE_CASES=walkers); add &lots=800.',
    profile: 'sandbox',
    city: 'town-buildings',
    view: 'fps',
    prepare: (city) => measureCity(city, undefined, 0),
    setup: (game) => { game.ground.grid.visible = false; },
  },
  {
    id: 'measure-traffic',
    title: 'Measuring: traffic only',
    description: 'The sandbox town with its cars (1 per lot, half driving) and nobody walking. For measurements (BASELINE_CASES=traffic); add &lots=800.',
    profile: 'sandbox',
    city: 'town-buildings',
    view: 'fps',
    prepare: (city) => measureCity(city, 0),
    setup: (game) => { game.ground.grid.visible = false; },
  },
  {
    id: 'measure-dense',
    title: 'Measuring: a dense town',
    description: 'The sandbox town with about 8,000 walkers (10 per lot at &lots=800, which you add). For measurements (BASELINE_CASES=dense).',
    profile: 'sandbox',
    city: 'town-buildings',
    view: 'fps',
    prepare: (city) => measureCity(city, densePerLot(city)),
    setup: (game) => { game.ground.grid.visible = false; },
  },
  {
    id: 'service-exits',
    title: 'Emergency vehicles leave their stations',
    description: 'A busy town with a police station, a fire station and one hospital, and calls for all three from the start: the vehicles leave their bays, wait at the kerb for a gap in the traffic and drive off. Add &lots=800 or &lots=1200 for a large town; V for the top view.',
    profile: 'sandbox',
    city: 'town-buildings',
    view: 'fps',
    prepare: serviceTown,
    setup: (game) => startChaos(game, false, false),
  },
  {
    id: 'measure-chaos',
    title: 'Measuring: chaos',
    description: 'The sandbox town with a police station, fire station and hospital, and trouble all over it: five cars burning (put one out and another catches fire), wounded walkers the ambulances come for, the police after your shots and a car that keeps fleeing. For measurements (BASELINE_CASES=chaos); add &lots=800 or &lots=1200, V for the top view.',
    profile: 'sandbox',
    city: 'town-buildings',
    view: 'fps',
    prepare: chaosCity,
    setup: (game) => startChaos(game),
  },
  {
    id: 'measure-wrecks',
    title: 'Measuring: chaos among wrecks',
    description: 'measure-chaos with 16 buildings of 5 storeys or more damaged at the start. For measurements (BASELINE_CASES=chaos-wrecks); add &lots=1200.',
    profile: 'sandbox',
    city: 'town-buildings',
    view: 'fps',
    prepare: chaosCity,
    setup: (game) => startChaos(game, true),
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

/**
 * Puts the player at the west end of the town: the walk network's westmost corner (on a sidewalk),
 * so the town runs east across the levels of simulation LOD. Returns where.
 */
function townWest(game: Game): { x: number; z: number } {
  const nodes = game.world.get<PedestriansModule>('pedestrians').network.nodes;
  if (!nodes.length) throw new Error('This scenario needs walkers');
  const west = nodes.reduce((a, b) => (b.x < a.x || (b.x === a.x && b.z < a.z) ? b : a));
  game.player.teleport(west.x, west.z, 90);
  return { x: west.x, z: west.z };
}

/** Look at a whole crowd: from `distance` metres, at the ground `z` metres south of the origin. */
function overview(game: Game, z: number, distance: number): void {
  game.rig.distance = distance;
  game.rig.pitch = (36 * Math.PI) / 180;
  game.rig.target.set(0, 0, z);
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
