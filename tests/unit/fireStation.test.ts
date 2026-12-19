import RAPIER from '@dimforge/rapier3d-compat';
import { describe, expect, it } from 'vitest';
import { minimumTurnRadius } from '../../src/cars/lanes';
import { parseCity, validateCity } from '../../src/core/city';
import { World } from '../../src/core/world';
import { GroundModule } from '../../src/world/ground';
import { RoadsModule } from '../../src/world/roads/roadsModule';
import { BuildingsModule } from '../../src/buildings/buildingsModule';
import { CarsModule } from '../../src/cars/carsModule';
import { FireService } from '../../src/services/fire';
import fixture from '../../public/cities/public-buildings.json';

describe('fire station', () => {
  it('requires public sites and rejects non-boolean flags', () => {
    expect(validateCity({ ...fixture, publicSites: false, fireStation: true })).toContain('fireStation: requires publicSites');
    expect(validateCity({ ...fixture, fireStation: 'yes' })).toContain('fireStation: expected true or false');
  });

  it('distinguishes a straight road from a tight bend', () => {
    expect(minimumTurnRadius({ pts: [[0, 0], [1, 0], [2, 0]] })).toBe(Infinity);
    expect(minimumTurnRadius({ pts: [[1, 0], [0, 1], [-1, 0]] })).toBeCloseTo(1);
  });

  it('reserves the engine and drives it to the exercise stop', async () => {
    const city = parseCity({ ...fixture, fireStation: true, settings: {
      cars: { perLot: { core: 0, inner: 0, outskirts: 0 } },
    } });
    const world = await World.create(city);
    try {
      await world.add(new GroundModule());
      await world.add(new RoadsModule());
      const buildings = await world.add(new BuildingsModule());
      const cars = await world.add(new CarsModule());
      const service = await world.add(new FireService(buildings, cars));
      const stall = service.startExercise()!;
      expect(stall.id).toBe('fire-engine');
      const [x, z] = service.apronTurnStart(stall);
      const blocker = world.physics.createCollider(RAPIER.ColliderDesc.capsule(0.6, 0.3).setTranslation(x, 0.9, z));
      const car = cars.cars.find(({ style }) => style === 'truck-fire')!;
      expect(car.driver).toBeNull();
      world.step(1 / 60);
      const parked = [car.x, car.z];
      for (let frame = 0; frame < 60; frame++) world.step(1 / 60);
      expect(service.snapshot()).toMatchObject({ phase: 'waiting', blocker: 'person' });
      expect([car.x, car.z]).toEqual(parked);
      world.physics.removeCollider(blocker, false);
      cars.aimMonitor(car, Math.PI / 2);
      world.step(1 / 60);
      expect(car.monitor?.barrel.rotation.y).toBeCloseTo(Math.PI / 2 - car.facing * Math.PI / 180);
      for (let frame = 0; frame < 60 * 45 && service.snapshot().phase !== 'arrived'; frame++) world.step(1 / 60);
      expect(service.snapshot().phase).toBe('arrived');
      world.step(1 / 60);
      expect(car.emergency).toMatchObject({ light: false, siren: false });
    } finally {
      world.dispose();
    }
  });
});
