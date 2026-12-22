import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BuildingsModule } from '../../src/buildings/buildingsModule';
import { CarsModule } from '../../src/cars/carsModule';
import { nearbyLanePositions } from '../../src/cars/lanes';
import { parseCity } from '../../src/core/city';
import { World } from '../../src/core/world';
import { IncidentRegistry } from '../../src/incidents/registry';
import { getScenario } from '../../src/scenarios';
import { FireService } from '../../src/services/fire';
import { GroundModule } from '../../src/world/ground';
import { RoadsModule } from '../../src/world/roads/roadsModule';
import fixture from '../../public/cities/public-buildings.json';

const FIRE: [number, number] = [18.5, 43];

/** The fire engine's town, counting the collision tests and rays of the fire service in each step. */
async function setup(searchPerStep: number) {
  const city = getScenario('fire-dispatch').prepare!(parseCity(fixture), fixture.seed);
  const world = await World.create({ ...city, settings: { ...city.settings, fire: { response: { searchPerStep } } } });
  await world.add(new GroundModule());
  await world.add(new RoadsModule());
  const fires = await world.add(new IncidentRegistry());
  const buildings = await world.add(new BuildingsModule(fires));
  const cars = await world.add(new CarsModule(null, null, fires, true));
  const service = await world.add(new FireService(buildings, cars, fires));
  const engine = cars.cars.find(({ style }) => style === 'truck-fire')!;
  let inside = false;
  let tests = 0;
  const after = service.afterPhysics.bind(service);
  service.afterPhysics = (dt) => { inside = true; after(dt); inside = false; };
  const { physics } = world;
  const shape = physics.intersectionWithShape.bind(physics);
  physics.intersectionWithShape = (...args) => { if (inside) tests++; return shape(...args); };
  const step = () => { tests = 0; world.step(1 / 60); return tests; };
  const until = (done: () => boolean, steps = 3600) => { for (let i = 0; i < steps && !done(); i++) step(); expect(done()).toBe(true); };
  const longest = Math.max(...cars.lanes!.segments.map(({ length }) => cars.servicePathSamples(length)));
  /** Sets the parked blue car on fire; the white one beside it catches fire too. */
  const light = () => cars.blast(new THREE.Vector3(FIRE[0], 0.7, FIRE[1]));
  /** On the road, held in place past the time after which it looks for another stop. */
  const hold = () => {
    until(() => engine.driver !== null && engine.driver.committed === null && engine.driver.v > 0);
    engine.driver!.stun = Infinity;
  };
  return { world, fires, buildings, cars, service, engine, step, until, longest, light, hold };
}

/** Closes every way to the lanes near the fire where the engine could stop; the rest of town stays open. */
function closeRoads(cars: CarsModule, own: number): void {
  const clear = cars.servicePathClear.bind(cars);
  const stops = new Set(nearbyLanePositions(cars.lanes!, FIRE, 0, 40).map(({ lane }) => lane));
  cars.servicePathClear = (car, segment, start = 0, end = segment.length) => clear(car, segment, start, end) &&
    !(segment.kind === 'link' && stops.has(segment.next[0])) && !(segment.id === own && start > 0 && end < segment.length);
}

describe("the fire engine's search for a stop", () => {
  it('takes more steps with less work per step, and picks the same stop and route', async () => {
    const trips = [];
    for (const budget of [1_000_000, 100]) {
      const t = await setup(budget);
      try {
        t.light();
        let steps = 0;
        let most = 0;
        for (; steps < 600 && !t.service.snapshot().trip; steps++) most = Math.max(most, t.step());
        trips.push({ trip: t.service.snapshot().trip, steps, most });
        // The stop and the way out are tested once more when the search ends.
        if (budget === 100) expect(most).toBeLessThanOrEqual(Math.max(budget, t.longest) + t.longest);
      } finally {
        t.world.dispose();
      }
    }
    expect(trips[0].trip).not.toBeNull();
    expect(trips[1].trip).toEqual(trips[0].trip);
    expect(trips[0].steps).toBe(1);
    expect(trips[1].steps).toBeGreaterThan(3);
    expect(trips[1].most).toBeLessThan(trips[0].most);
  });

  it('stays within its work per step while a blocked engine keeps finding nothing, and finds a stop once it can', async () => {
    const budget = 100;
    const t = await setup(budget);
    try {
      t.light();
      t.hold();
      const { engine, cars, service } = t;
      const open = cars.servicePathClear;
      closeRoads(cars, engine.driver!.seg);
      const destination = service.snapshot().trip!.destination;
      let searches = 0;
      let searching = 0;
      let last = false;
      for (let i = 0; i < 60 * 12; i++) {
        expect(t.step()).toBeLessThanOrEqual(Math.max(budget, t.longest) + t.longest);
        const now = service.snapshot().search !== undefined;
        if (now) searching++;
        if (now && !last) searches++;
        last = now;
      }
      expect(searches).toBeGreaterThan(3);
      expect(searching).toBeGreaterThan(searches * 2);
      expect(service.snapshot()).toMatchObject({ reroutes: 0, trip: { destination } });
      cars.servicePathClear = open;
      t.until(() => service.snapshot().reroutes === 1, 300);
      expect(service.snapshot().trip!.destination).not.toEqual(destination);
    } finally {
      t.world.dispose();
    }
  });

  it('does not search at all while the engine has claimed a junction and could not take a new route', async () => {
    const t = await setup(100);
    try {
      t.light();
      t.hold();
      t.engine.driver!.committed = t.engine.driver!.route[0];
      let tests = 0;
      for (let i = 0; i < 300; i++) tests += t.step();
      expect(t.engine.driver!.wait).toBeGreaterThan(3);
      expect(tests).toBe(0);
    } finally {
      t.world.dispose();
    }
  });

  it('drops a search when the engine gets going, the fire goes out or the engine is lost', async () => {
    for (const change of ['free', 'out', 'lost']) {
      const t = await setup(20);
      try {
        const { service, engine, fires } = t;
        t.light();
        t.hold();
        t.until(() => (service.snapshot().search?.steps ?? 0) > 2);
        expect(service.snapshot().search?.kind).toBe('reroute');
        if (change === 'free') engine.driver!.stun = 0;
        if (change === 'out') for (const { id } of [...fires.fires()]) fires.applyWater(id, 100);
        if (change === 'lost') t.cars.nuke(engine.x, engine.z, 0, 1, 1);
        t.until(() => service.snapshot().search === undefined, change === 'free' ? 60 : 1);
        expect(service.snapshot().reroutes).toBe(0);
        if (change === 'lost') expect(service.snapshot().phase).toBe('out-of-service');
      } finally {
        t.world.dispose();
      }
    }
  });

  it('tests a found stop again before going there', async () => {
    const t = await setup(20);
    try {
      const { service, cars } = t;
      t.light();
      t.until(() => (service.snapshot().search?.steps ?? 0) > 2);
      // From now on something stands on every stop.
      const free = cars.serviceStopClear;
      cars.serviceStopClear = () => false;
      for (let i = 0; i < 240; i++) t.step();
      expect(service.snapshot()).toMatchObject({ trip: null, phase: 'available' });
      cars.serviceStopClear = free;
      t.until(() => service.snapshot().trip !== null, 600);
    } finally {
      t.world.dispose();
    }
  });
});
