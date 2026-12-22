import RAPIER from '@dimforge/rapier3d-compat';
import { PeopleModule } from '../../src/people/people';
import { BuildingsModule } from '../../src/buildings/buildingsModule';
import { CarsModule } from '../../src/cars/carsModule';
import { World } from '../../src/core/world';
import { PoliceService } from '../../src/services/police';
import { GroundModule } from '../../src/world/ground';
import { RoadsModule } from '../../src/world/roads/roadsModule';
import { buildLanes, findLaneRoute, laneAtFrontage } from '../../src/cars/lanes';
import { describe, expect, it } from 'vitest';
import { planTownLayout, toLocal } from '../../src/buildings/plan';
import { BUILDING_SETTINGS } from '../../src/buildings/settings';
import { CAR_SETTINGS, carLength } from '../../src/cars/settings';
import { contains } from '../../src/core/geometry2d';
import { parseCity, validateCity } from '../../src/core/city';
import { deriveTown } from '../../src/world/roads/derive';
import { ZONE_SETTINGS } from '../../src/world/zones';
import fixture from '../../public/cities/public-buildings.json';

describe('police station', () => {
  const city = parseCity({ ...fixture, policeStation: true });
  const town = deriveTown(city.roads!, city.seed);
  const plan = (enabled: boolean, settings = BUILDING_SETTINGS) => planTownLayout(town, settings,
    ZONE_SETTINGS, city.seed, city.buildings, city.publicSites, [[city.player.x, city.player.z]], enabled);

  it('reserves an opted-in station with two separate bays and a public walking approach', () => {
    const station = plan(true).lots.find(({ publicSite }) => publicSite?.kind === 'police-station')!;
    const site = station.publicSite!;
    const shell = station.building!;
    const lot = town.lots.find(({ id }) => id === station.lot)!;
    expect(shell.style).toBe('police-station');
    expect(station.parking).toEqual([]);
    expect(station.clear).toHaveLength(3);
    expect(station.marks).toHaveLength(4);
    expect(site.serviceStalls?.map(({ id }) => id)).toEqual(['patrol', 'response-van']);
    expect(site.parts.filter(({ id }) => id.endsWith('raised-door'))).toHaveLength(2);
    for (const stall of site.serviceStalls!) {
      const design = CAR_SETTINGS.models[stall.id === 'patrol' ? 'sedan-police' : 'van-police'];
      expect(carLength(design)).toBeLessThan(BUILDING_SETTINGS.publicSites.policeGarage.stallDepth);
      expect(contains(lot.points, stall.at)).toBe(true);
      expect(contains(site.approach, stall.at)).toBe(false);
      expect(toLocal(shell.frame, stall.exit)[0]).toBeCloseTo(toLocal(shell.frame, stall.at)[0]);
    }
    expect(plan(true)).toEqual(plan(true));
    expect(plan(false).lots.some(({ publicSite }) => publicSite?.kind === 'police-station')).toBe(false);
  });

  it('connects each stall to the road and routes a patrol through legal links by travel time', () => {
    const station = plan(true).lots.find(({ publicSite }) => publicSite?.kind === 'police-station')!.publicSite!;
    const graph = buildLanes(town.graph, CAR_SETTINGS);
    for (const stall of station.serviceStalls!) {
      const angle = stall.facing * Math.PI / 180;
      const from = laneAtFrontage(graph, stall.exit, [Math.sin(angle), -Math.cos(angle)])!;
      expect(from.s).toBeGreaterThan(0);
      const direct = findLaneRoute(graph, { ...from, s: 0 }, from);
      expect(direct).toEqual({ segments: [from.lane], seconds: from.s / graph.segments[from.lane].limit });
      const goal = { ...from, s: 0 };
      const route = findLaneRoute(graph, from, goal)!;
      expect(route.segments[0]).toBe(from.lane);
      expect(route.segments.at(-1)).toBe(from.lane);
      for (let i = 1; i < route.segments.length; i++)
        expect(graph.segments[route.segments[i - 1]].next).toContain(route.segments[i]);
      const first = graph.segments[from.lane];
      const time = route.segments.slice(1, -1).reduce((sum, id) => {
        const part = graph.segments[id];
        return sum + part.length / part.limit;
      }, (first.length - from.s) / first.limit);
      expect(route.seconds).toBeCloseTo(time, 6);
      expect(findLaneRoute(graph, from, goal, (segment) => segment.kind === 'lane')).toBeNull();
    }
  });

  it('registers the actual service vehicles in their bays and plans a trip for the patrol sedan', async () => {
    const world = await World.create(city);
    try {
      await world.add(new GroundModule());
      await world.add(new RoadsModule());
      const buildings = await world.add(new BuildingsModule());
      const cars = await world.add(new CarsModule());
      const police = await world.add(new PoliceService(buildings, cars));
      const bay = police.snapshot()!.bays[0];
      const serviceCars = cars.cars.filter(({ style }) => style.endsWith('-police'));
      expect(serviceCars.map(({ style }) => style)).toEqual(['sedan-police', 'van-police']);
      expect(serviceCars.map(({ id }) => id)).toEqual(police.snapshot()!.bays.map(({ vehicle }) => vehicle));
      expect(serviceCars.every(({ driver, collider }) => driver === null && world.physics.getCollider(collider).isValid())).toBe(true);
      const destination = { lane: bay.connection!.lane, s: 0 };
      expect(police.planTrip(destination)?.vehicle).toBe(bay.vehicle);
      for (const siren of [false, true]) {
        for (const light of [false, true]) {
          cars.setEmergency(serviceCars[0], siren, light);
          expect(serviceCars[0].emergency).toEqual({ siren, light, broken: false });
        }
      }
      expect(police.startExercise()).toBe(true);
      buildings.strip(police.snapshot()!.building);
      const car = serviceCars[0];
      const at = [car.x, car.z];
      world.step(1 / 60);
      world.step(1 / 60);
      expect(police.planTrip(destination)).toBeNull();
      expect(police.snapshot()!.phase).toBe('out-of-service');
      expect([car.x, car.z]).toEqual(at);
      expect(car.emergency).toMatchObject({ siren: false, light: false });
    } finally {
      world.dispose();
    }
  });

  it('keeps a crew aboard, waits for a blocked exit and drives through the planned link', async () => {
    const world = await World.create({ ...city, settings: { ...city.settings, cars: { perLot: { core: 0, inner: 0, outskirts: 0 } } } });
    try {
      await world.add(new GroundModule());
      await world.add(new RoadsModule());
      const buildings = await world.add(new BuildingsModule());
      const people = await world.add(new PeopleModule());
      const cars = await world.add(new CarsModule(people));
      const police = await world.add(new PoliceService(buildings, cars, people));
      const stall = buildings.publicSitesSnapshot().sites.find(({ kind }) => kind === 'police-station')!.serviceStalls![0];
      const car = cars.cars.find(({ style }) => style === 'sedan-police')!;
      const blocker = world.physics.createCollider(RAPIER.ColliderDesc.cuboid(0.35, 0.9, 0.35).setTranslation(stall.exit[0], 0.9, stall.exit[1]));
      expect(police.startExercise()).toBe(true);
      expect(police.startExercise()).toBe(false);
      for (let frame = 0; frame < 60; frame++) world.step(1 / 60);
      expect(police.snapshot()).toMatchObject({ phase: 'waiting' });
      expect(car.emergency).toMatchObject({ siren: true, light: true });
      expect([car.x, car.z]).toEqual(stall.at);
      expect(police.snapshot()!.crew).toHaveLength(2);
      expect(people.people.every(({ body, away }) => away && !body!.isEnabled())).toBe(true);
      world.physics.removeCollider(blocker, false);
      const traversed: number[] = [];
      const phases = new Set<string>();
      for (let frame = 0; frame < 3600 && police.snapshot()!.phase !== 'arrived'; frame++) {
        const previous = [car.x, car.z];
        world.step(1 / 60);
        phases.add(police.snapshot()!.phase);
        expect(Math.hypot(car.x - previous[0], car.z - previous[1])).toBeLessThan(0.45);
        if (car.driver && traversed.at(-1) !== car.driver.seg) traversed.push(car.driver.seg);
        if (police.snapshot()!.phase === 'en-route') expect(police.snapshot()!.crew.every(({ aboard }) => aboard)).toBe(true);
      }
      const result = police.snapshot()!;
      expect(phases).toEqual(new Set(['leaving', 'en-route', 'arrived']));
      expect(traversed).toEqual(result.trip?.segments);
      expect([car.x, car.z]).toEqual(result.destination);
      expect(result.crew.every(({ aboard, x, z }) => !aboard && Math.hypot(x - car.x, z - car.z) < 4)).toBe(true);
      expect(people.people.filter(({ id }) => id.startsWith(car.id)).every(({ body }) =>
        body!.isEnabled() && body!.numColliders() === 1)).toBe(true);
      expect(car.driver?.v).toBe(0);
      expect(car.emergency).toMatchObject({ siren: false, light: true });

      phases.clear();
      for (let frame = 0; frame < 7200 && police.snapshot()!.phase !== 'available'; frame++) {
        const previous = [car.x, car.z];
        world.step(1 / 60);
        phases.add(police.snapshot()!.phase);
        expect(Math.hypot(car.x - previous[0], car.z - previous[1])).toBeLessThan(0.45);
      }
      expect(phases).toEqual(new Set(['arrived', 'returning', 'parking', 'available']));
      expect([car.x, car.z]).toEqual(stall.at);
      expect(car.driver).toBeNull();
      expect(cars.traffic!.drivers).toHaveLength(1);
      expect(police.startExercise()).toBe(true);
      for (let frame = 0; frame < 1200 && !car.driver; frame++) world.step(1 / 60);
      expect(car.driver).not.toBeNull();
      expect(cars.traffic!.drivers).toHaveLength(1);
      expect(cars.nuke(car.x, car.z, 0, 0.1, 0.1)).toBe(1);
      world.step(1 / 60);
      expect(police.snapshot()).toMatchObject({ phase: 'out-of-service' });
      expect(car.driver?.gone).toBe(true);
      expect(car.emergency).toMatchObject({ siren: false, light: false });
    } finally {
      world.dispose();
    }
  });

  it('bundles player shots into one pending incident and ignores other actors', async () => {
    const world = await World.create(city);
    try {
      await world.add(new GroundModule());
      await world.add(new RoadsModule());
      const buildings = await world.add(new BuildingsModule());
      const cars = await world.add(new CarsModule());
      const police = await world.add(new PoliceService(buildings, cars));
      world.onCombat = (event) => police.record(event);
      world.reportCombat({ kind: 'shot' }, { x: 0, y: 1, z: 0 }, 'rifle', 'npc');
      expect(police.snapshot()!.incident).toBeNull();
      world.reportCombat({ kind: 'shot' }, { x: 20, y: 1, z: -30 }, 'rifle', 'player');
      world.reportCombat({ kind: 'shot' }, { x: 21, y: 1, z: -30 }, 'rifle', 'player');
      expect(police.snapshot()).toMatchObject({ phase: 'available', incident: { position: [21, -30], count: 2 } });
      world.step(1 / 60);
      expect(police.snapshot()).toMatchObject({ phase: 'waiting', trip: { vehicle: police.snapshot()!.bays[0].vehicle } });
    } finally {
      world.dispose();
    }
  });

  it('escalates once after a confirmed player-caused death and drives the response van', async () => {
    const world = await World.create({ ...city, settings: { ...city.settings, cars: { perLot: { core: 0, inner: 0, outskirts: 0 } } } });
    try {
      await world.add(new GroundModule());
      await world.add(new RoadsModule());
      const buildings = await world.add(new BuildingsModule());
      const people = await world.add(new PeopleModule());
      const cars = await world.add(new CarsModule(people));
      const police = await world.add(new PoliceService(buildings, cars, people));
      const targetId = police.snapshot()!.crew[0].id;
      world.onCombat = (event) => police.record(event);
      const at = { x: 24, y: 1, z: -30 };
      world.reportCombat({ kind: 'injury', targetId, source: 'player-pistol' }, at, 'pistol', 'player');
      world.reportCombat({ kind: 'death', targetId, source: 'traffic' }, at, 'traffic', null);
      expect(police.snapshot()).toMatchObject({ level: 0, response: { phase: 'available' } });
      for (let duplicate = 0; duplicate < 2; duplicate++)
        world.reportCombat({ kind: 'death', targetId, source: 'player-pistol' }, at, 'pistol', 'player');
      world.step(1 / 60);
      expect(police.snapshot()).toMatchObject({ level: 2, response: { trip: { vehicle: police.snapshot()!.bays[1].vehicle } } });
      expect(police.snapshot()!.response!.crew).toHaveLength(3);
      const van = cars.cars.find(({ style }) => style === 'van-police')!;
      for (let frame = 0; frame < 3600 && !van.driver; frame++) world.step(1 / 60);
      expect(van.driver?.id).toBe(van.id);
      expect(cars.traffic!.drivers).toHaveLength(1);
    } finally {
      world.dispose();
    }
  });

  it('requires public sites and reports when the required base cannot fit', () => {
    expect(validateCity({ ...city, publicSites: false })).toContain('policeStation: requires publicSites');
    const settings = { ...BUILDING_SETTINGS, publicSites: { ...BUILDING_SETTINGS.publicSites,
      policeStation: { ...BUILDING_SETTINGS.publicSites.policeStation, frontage: 10000 } } };
    expect(plan(true, settings).skipped).toContain('police-station');
  });
});
