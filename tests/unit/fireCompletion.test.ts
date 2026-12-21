import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { expect, test } from 'vitest';
import { BuildingsModule } from '../../src/buildings/buildingsModule';
import { CarsModule } from '../../src/cars/carsModule';
import { parseCity } from '../../src/core/city';
import { World } from '../../src/core/world';
import { IncidentRegistry } from '../../src/incidents/registry';
import { getScenario } from '../../src/scenarios';
import { FireService } from '../../src/services/fire';
import { GroundModule } from '../../src/world/ground';
import { RoadsModule } from '../../src/world/roads/roadsModule';
import fixture from '../../public/cities/public-buildings.json';

async function setup() {
  const scenario = getScenario('fire-dispatch');
  const world = await World.create(scenario.prepare!(parseCity(fixture), fixture.seed));
  await world.add(new GroundModule());
  await world.add(new RoadsModule());
  const fires = await world.add(new IncidentRegistry());
  const buildings = await world.add(new BuildingsModule(fires));
  const cars = await world.add(new CarsModule(null, null, fires, true));
  const service = await world.add(new FireService(buildings, cars, fires));
  const engine = cars.cars.find(({ style }) => style === 'truck-fire')!;
  return { world, fires, buildings, cars, service, engine };
}

function advance(world: World, seconds: number, done = () => false): void {
  for (let i = 0; i < seconds * 60 && !done(); i++) world.step(1 / 60);
}

test('the engine handles the next fire, returns to its bay, and can respond to a new ignition', async () => {
  const { world, fires, cars, service, engine } = await setup();
  try {
    const bay = [engine.x, engine.z, engine.facing];
    cars.blast(new THREE.Vector3(18.5, 0.7, 43));
    const phases = new Set<string>();
    advance(world, 95, () => {
      phases.add(service.snapshot().phase);
      return phases.has('parking') && service.snapshot().phase === 'available';
    });
    expect(fires.snapshot().sources).toEqual([]);
    expect([...phases]).toEqual(expect.arrayContaining(['arrived', 'returning', 'parking', 'available']));
    expect([engine.x, engine.z, engine.facing]).toEqual(bay);
    const blue = cars.cars.find(({ id }) => id === 'blue-car')!;
    expect(blue.damage).toMatchObject({ health: 0, burning: false, extinguished: true });
    advance(world, 2);
    expect(fires.fire('car:blue-car')).toBeUndefined();
    cars.blast(new THREE.Vector3(15, 0.7, 43));
    advance(world, 1);
    expect(fires.fire('car:blue-car')?.reservedUnit).toBe(engine.id);
  } finally {
    world.dispose();
  }
});

test.each(['monitor', 'vehicle'])('losing the %s during water contact frees the rest of the call', async (part) => {
  const { world, fires, cars, service, engine } = await setup();
  try {
    cars.blast(new THREE.Vector3(18.5, 0.7, 43));
    advance(world, 30, () => service.snapshot().jet?.contact === true);
    expect(service.snapshot().jet?.contact).toBe(true);
    if (part === 'monitor') {
      const pivot = cars.monitorPosition(engine);
      const hit = cars.resolve(engine.collider, pivot.clone().add(new THREE.Vector3(1, 0, 0)),
        new THREE.Vector3(-1, 0, 0), 'rifle');
      expect(hit?.part).toBe('water-monitor');
    } else cars.nuke(engine.x, engine.z, 0, 1, 1);
    advance(world, 0.1);
    expect(service.snapshot()).toMatchObject({ phase: 'out-of-service', jet: null });
    expect(engine.emergency).toMatchObject({ light: false, siren: false });
    expect(fires.fire('car:blue-car')?.reservedUnit).toBeNull();
    expect(fires.fire('car:white-car')?.reservedUnit).toBeNull();
    expect(service.snapshot().jobs).toMatchObject([{ vehicle: null, sources: ['car:blue-car', 'car:white-car'] }]);
  } finally {
    world.dispose();
  }
});

test('fire consumes station supports and leaves the collapsed base out of service', async () => {
  const { world, fires, buildings, service } = await setup();
  try {
    const station = service.snapshot();
    const [x, z] = service.apronTurnStart(station.stall!);
    world.physics.createCollider(RAPIER.ColliderDesc.capsule(0.6, 0.3).setTranslation(x, 0.9, z));
    advance(world, 0.1);
    const site = buildings.publicSitesSnapshot().sites.find(({ kind }) => kind === 'fire-station')!;
    const door = site.door!;
    buildings.damage({ point: new THREE.Vector3(door.x, 1.4, door.z),
      normal: new THREE.Vector3(0, 0, 1), radius: 1.1, power: 7 });
    const id = station.base!;
    expect(fires.fire(`building:${id}`)).toBeDefined();
    advance(world, 35, () => buildings.wreckOf(id)?.down === true);
    expect(buildings.wreckOf(id)?.down).toBe(true);
    expect(fires.fire(`building:${id}`)).toBeUndefined();
    expect(buildings.serviceGarageOpen(id)).toBe(false);
    expect(service.snapshot()).toMatchObject({ phase: 'out-of-service', jet: null });
  } finally {
    world.dispose();
  }
});

test('one pending call stays assigned while the apron is blocked past the old car-fire timer', async () => {
  const { world, fires, cars, service, engine } = await setup();
  try {
    const [x, z] = service.apronTurnStart(service.snapshot().stall!);
    world.physics.createCollider(RAPIER.ColliderDesc.capsule(0.6, 0.3).setTranslation(x, 0.9, z));
    cars.blast(new THREE.Vector3(18.5, 0.7, 43));
    advance(world, cars.settings.damage.burn.time[1] + 1);
    expect(service.snapshot()).toMatchObject({
      phase: 'waiting', blocker: 'person', jet: null,
      jobs: [{ vehicle: engine.id, sources: ['car:blue-car', 'car:white-car'] }],
    });
    expect(fires.snapshot().sources).toHaveLength(2);
  } finally {
    world.dispose();
  }
});
