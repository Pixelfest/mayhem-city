import RAPIER from '@dimforge/rapier3d-compat';
import { describe, expect, it } from 'vitest';
import { BuildingsModule } from '../../src/buildings/buildingsModule';
import { CarsModule } from '../../src/cars/carsModule';
import { buildLaneLines, minimumTurnRadius, pointAt } from '../../src/cars/lanes';
import { serviceExit, serviceStyle } from '../../src/cars/serviceExit';
import { carLength } from '../../src/cars/settings';
import { parseCity, type CarSpec } from '../../src/core/city';
import { Rng } from '../../src/core/rng';
import { World } from '../../src/core/world';
import { FoliageModule } from '../../src/foliage/foliageModule';
import { PeopleModule } from '../../src/people/people';
import { chaosCity } from '../../src/scenarios/measure';
import { PoliceService } from '../../src/services/police';
import { GroundModule } from '../../src/world/ground';
import { RoadsModule } from '../../src/world/roads/roadsModule';
import small from '../../public/cities/public-buildings.json';
import sandbox from '../../public/cities/town-buildings.json';

const NO_CARS = { perLot: { core: 0, inner: 0, outskirts: 0 } };

/** A town with every emergency service, its trees and nobody in it. */
async function town(lots: number, seed: number) {
  const city = chaosCity(parseCity(sandbox));
  const world = await World.create({ ...city, town: { ...city.town!, lots }, settings: { ...city.settings, cars: NO_CARS } }, seed);
  await world.add(new GroundModule());
  const roads = await world.add(new RoadsModule());
  const buildings = await world.add(new BuildingsModule());
  const foliage = await world.add(new FoliageModule());
  const cars = await world.add(new CarsModule());
  // The first step puts every collider in the queries.
  world.step(1 / 60);
  const stalls = buildings.lots.flatMap((lot) => lot.publicSite?.serviceStalls ?? []);
  const vehicle = (id: (typeof stalls)[number]['id']) => cars.cars.find(({ style }) => style === serviceStyle(id))!;
  return { world, roads, foliage, cars, stalls, vehicle };
}

describe('the way out of a service bay', () => {
  // 1200/1 had a tree in the fire engine's turn, 800/1 a hospital at the very end of its lane; in 200/16 with
  // small streets the engine only fits on another lot.
  const towns = [[60, 1], [60, 2], [100, 14], [200, 1], [200, 3], [200, 5], [200, 16], [400, 2], [800, 1], [1200, 1]];
  it.each(towns)('is free and joins a lane with room, for every bay (%i lots, seed %i)', async (lots, seed) => {
    const { world, cars, stalls, vehicle } = await town(lots, seed);
    try {
      expect(stalls).toHaveLength(7);
      for (const stall of stalls) {
        const exit = serviceExit(cars.lanes!, stall, cars.settings)!;
        expect(exit, stall.id).not.toBeNull();
        expect(exit.merge.s + carLength(cars.settings.models[serviceStyle(stall.id)]) / 2).toBeLessThan(cars.lanes!.segments[exit.merge.lane].length);
        expect(cars.servicePathClear(vehicle(stall.id), exit.path), `${stall.id}: something stands in its way`).toBe(true);
        if (stall.id === 'fire-engine') expect(minimumTurnRadius(exit.path)).toBeGreaterThanOrEqual(cars.settings.fireEngine.turnRadius);
      }
    } finally {
      world.dispose();
    }
  }, 60_000);

  it('would be blocked by a tree, and crosses to the other lane where the near one ends', async () => {
    const { world, roads, foliage, cars, stalls, vehicle } = await town(200, 3);
    try {
      const lines = buildLaneLines(roads.town!.graph, cars.settings);
      expect(lines.lanes).toEqual(cars.lanes!.lanes);
      for (const id of lines.lanes) expect(lines.segments[id].pts).toEqual(cars.lanes!.segments[id].pts);
      const lengths = stalls.filter(({ id }) => id !== 'fire-engine').map((stall) => serviceExit(lines, stall, cars.settings)!.path.length);
      expect(Math.max(...lengths) - Math.min(...lengths)).toBeGreaterThan(1.5);

      const stall = stalls.find(({ id }) => id === 'fire-engine')!;
      const { path } = serviceExit(lines, stall, cars.settings)!;
      const [x, z] = pointAt(path, path.length * 0.7).p;
      foliage.plant({ species: 'tree', x, z, seed: 1 });
      world.step(1 / 60);
      expect(cars.servicePathClear(vehicle('fire-engine'), path)).toBe(false);
    } finally {
      world.dispose();
    }
  }, 60_000);
});

describe('a service vehicle sent to another bay on its way back', () => {
  it('gives back the road at the first bay and gets it at the second', async () => {
    const { world, cars, stalls } = await town(200, 1);
    try {
      const [van] = cars.cars.filter(({ style }) => style === 'van-ambulance');
      const lanes = cars.lanes!;
      const traffic = cars.traffic!;
      const exits = stalls.filter(({ id }) => id === 'ambulance' || id === 'patrol').map((stall) => serviceExit(lanes, stall, cars.settings)!);
      const first = exits[0];
      const second = exits.find(({ merge }) => ![first.merge.lane, lanes.segments[first.merge.lane].reverse].includes(merge.lane))!;
      const free = ({ merge }: typeof first) => {
        const got = traffic.keepClear('someone-else', [{ lane: merge.lane, from: 0, to: 1 }]);
        traffic.keepClear('someone-else', null);
        return got;
      };
      const driver = traffic.add(van.id, { length: 6, width: 2, wheelbase: 3.5 }, first.merge.lane, first.merge.s - 4, new Rng(1));
      van.driver = driver;
      van.body = world.physics.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
      const send = (to: typeof first) => {
        Object.assign(driver, { seg: to.merge.lane, s: to.merge.s - 4, v: 0, route: [], destination: to.merge });
        cars.headHome(van, to.path);
        world.step(world.clock.tick());
      };
      send(first);
      expect([free(first), free(second)]).toEqual([false, true]);
      send(second);
      expect([free(first), free(second)]).toEqual([true, false]);
      cars.headHome(van, null);
      expect([free(first), free(second)]).toEqual([true, true]);
    } finally {
      world.dispose();
    }
  }, 60_000);
});

describe('a service vehicle and the queue before its bay', () => {
  /** The police station's street with these cars driving in the lane the patrol car joins, `s` from where it comes out. */
  async function street(queue: number[]) {
    const city = parseCity({ ...small, policeStation: true });
    const build = async (specs: CarSpec[]) => {
      const world = await World.create({ ...city, cars: specs, settings: { ...city.settings, cars: NO_CARS } });
      await world.add(new GroundModule());
      await world.add(new RoadsModule());
      const buildings = await world.add(new BuildingsModule());
      const people = await world.add(new PeopleModule());
      const cars = await world.add(new CarsModule(people));
      const police = await world.add(new PoliceService(buildings, cars, people));
      return { world, cars, police };
    };
    const empty = await build([]);
    const { lane, s } = empty.police.snapshot()!.bays[0].connection!;
    const specs = queue.map((off, i): CarSpec => {
      const { p, d } = pointAt(empty.cars.lanes!.segments[lane], s + off);
      return { id: `queue-${i}`, style: 'sedan-compact', x: p[0], z: p[1], facing: Math.atan2(d[0], -d[1]) * 180 / Math.PI, drive: true };
    });
    empty.world.dispose();
    const t = await build(specs);
    const patrol = t.cars.cars.find(({ style }) => style === 'sedan-police')!;
    const others = specs.map(({ id }) => t.cars.cars.find((car) => car.id === id)!);
    // On the clock: drivers count the time they stand on it.
    const step = () => t.world.step(t.world.clock.tick());
    return { ...t, step, patrol, others, lane, s };
  }

  it('waits at the kerb for the cars standing there, and gets out when they drive on', async () => {
    const { world, step, patrol, others, police } = await street([5, -1.5, -16]);
    try {
      const [front, beside] = others;
      front.driver!.stun = 12;
      expect(police.startExercise()).toBe(true);
      for (let i = 0; i < 60 * 11; i++) step();
      // Both stand: the car before the exit is boxed in, so the patrol car is not in its way.
      expect(police.snapshot()).toMatchObject({ phase: 'leaving', blocker: 'vehicle' });
      expect(beside.driver!.v).toBeLessThan(0.1);
      let steps = 0;
      while (!patrol.driver && steps++ < 60 * 30) step();
      expect(patrol.driver, 'the patrol car got onto the road').not.toBeNull();
    } finally {
      world.dispose();
    }
  }, 30_000);

  it('gets the room to back into its bay from a car behind it', async () => {
    const { world, step, cars, patrol, others, police, lane, s } = await street([-14]);
    try {
      const follower = others[0].driver!;
      const bay = [patrol.x, patrol.z];
      // Out of the way, on the other side of the street, until the patrol car comes home.
      Object.assign(follower, { stun: Infinity, seg: cars.lanes!.segments[lane].reverse, s: 5, route: [] });
      expect(police.startExercise()).toBe(true);
      for (let i = 0; i < 60 * 90 && police.snapshot()!.phase !== 'returning'; i++) step();
      expect(police.snapshot()!.phase).toBe('returning');
      // It comes home with the follower right behind it.
      const until = (done: () => boolean) => { let i = 0; while (!done() && i++ < 60 * 90) step(); expect(done()).toBe(true); };
      until(() => patrol.driver!.seg === lane && patrol.driver!.s > s - 12);
      Object.assign(follower, { stun: 0, seg: lane, s: patrol.driver!.s - 7, v: patrol.driver!.v, wake: true, route: [], committed: null });
      let nearest = -Infinity;
      until(() => {
        const { phase } = police.snapshot()!;
        // While it is still on the road the follower waits before the exit: it stops 0.4 m before the room kept clear there.
        if (phase === 'parking' && Math.hypot(patrol.x - bay[0], patrol.z - bay[1]) > 7) nearest = Math.max(nearest, follower.s + follower.halfLength - s);
        return phase === 'available';
      });
      expect(nearest).toBeGreaterThan(-20);
      expect(nearest).toBeLessThan(-1.9);
    } finally {
      world.dispose();
    }
  }, 30_000);
});
