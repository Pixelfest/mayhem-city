import { expect, test } from 'vitest';
import { World } from '../../src/core/world';
import { parseCity } from '../../src/core/city';
import { getScenario, prepareCasualties } from '../../src/scenarios';
import { BuildingsModule } from '../../src/buildings/buildingsModule';
import { CarsModule } from '../../src/cars/carsModule';
import { AmbulanceService } from '../../src/services/ambulance';
import { GroundModule } from '../../src/world/ground';
import { RoadsModule } from '../../src/world/roads/roadsModule';
import { PeopleModule } from '../../src/people/people';
import { PedestriansModule } from '../../src/people/pedestrians/pedestriansModule';
import { PlayerModule } from '../../src/player/player';
import { FoliageModule } from '../../src/foliage/foliageModule';
import fixture from '../../public/cities/junction.json';

test('traffic permits two independent patient transfers through occupied crossings', async () => {
  const scenario = getScenario('ambulance-traffic');
  const world = await World.create(scenario.prepare!(parseCity(fixture), fixture.seed));
  try {
    await world.add(new GroundModule());
    await world.add(new RoadsModule());
    const buildings = await world.add(new BuildingsModule());
    await world.add(new FoliageModule());
    const people = await world.add(new PeopleModule());
    const player = await world.add(new PlayerModule());
    const walkers = await world.add(new PedestriansModule(people, player));
    const cars = await world.add(new CarsModule(people, player));
    walkers.mayCross = (way, person) => cars.mayCross(way, person);
    const service = await world.add(new AmbulanceService(buildings, cars, people));
    world.onCombat = event => service.record(event);
    prepareCasualties({ world, people });
    const causes = new Set<string>();
    // Each patient first flees for `pickupDelay` and then walks to the agreed spot.
    for (let second = 0; second < 300 && service.delivered < 2; second++) {
      for (let i = 0; i < 60; i++) {
        world.step(world.clock.tick());
        for (const unit of service.units) if (unit.car.driver) causes.add(unit.car.driver.cause);
      }
    }
    const { units, queue } = service.snapshot();
    expect(service.delivered, JSON.stringify({ units, queue, causes: [...causes] })).toBe(2);
    expect(queue).toEqual([]);
    expect(causes.has('crossing')).toBe(true);
  } finally {
    world.dispose();
  }
}, 60000);
