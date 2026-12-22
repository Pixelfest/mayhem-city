import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { parseCity } from '../../src/core/city';
import { World } from '../../src/core/world';
import { PeopleModule } from '../../src/people/people';
import { GroundModule } from '../../src/world/ground';

/** People without a body (phase 4, step 4.5 of the performance plan). */
const city = { format: 'mayhem-city', version: 1, name: 'Bodies', seed: 1, ground: { size: 60 }, player: { x: 0, z: 20, facing: 0 }, people: [] };
const DT = 1 / 60;

async function town() {
  const world = await World.create(parseCity(city));
  await world.add(new GroundModule());
  const people = await world.add(new PeopleModule());
  const upright = { x: 0, y: 0, z: 0, w: 1 };
  /** What an overlap query that leaves nobody out finds round (x, z) at chest height. */
  const met = (x: number, z: number) => world.physics.intersectionWithShape({ x, y: 1, z }, upright, new RAPIER.Ball(0.2))?.parent()?.handle ?? null;
  return { world, people, met };
}

describe('person bodies', () => {
  it('a walker has none until one is given, queries meet it from the next step, and it is gone again after a drop', async () => {
    const { world, people, met } = await town();
    try {
      const placed = people.spawn(world, { id: 'placed', x: 5, z: 0, facing: 0 });
      const before = [world.physics.bodies.len(), world.physics.colliders.len()];
      const walker = people.spawn(world, { id: 'walker', x: 0, z: 0, facing: 90 }, undefined, false);
      expect(placed.body).not.toBeNull();
      expect(walker.body).toBeNull();
      expect([world.physics.bodies.len(), world.physics.colliders.len()]).toEqual(before);
      world.step(DT);
      const { handle } = people.giveBody(walker, { x: 0, y: walker.look.height / 2, z: 0 });
      expect(met(0, 0), 'not in the step it was made, like a body that is switched on').toBeNull();
      world.step(DT);
      expect(met(0, 0)).toBe(handle);
      expect(people.isPersonBody(handle)).toBe(true);
      // Switched off but still met in its last step, as before: only gone after physics.
      people.dropBody(walker);
      expect(walker.body).not.toBeNull();
      expect(met(0, 0)).toBe(handle);
      world.step(DT);
      expect(walker.body).toBeNull();
      expect(met(0, 0)).toBeNull();
      expect(people.isPersonBody(handle)).toBe(false);
      expect([world.physics.bodies.len(), world.physics.colliders.len()]).toEqual(before);
    } finally {
      world.dispose();
    }
  });

  it('keeps a dropped body that is needed again, or whose owner is hit, in the same step', async () => {
    const { world, people, met } = await town();
    try {
      const at = (x: number) => ({ x, y: 0.9, z: 0 });
      const [back, hit] = [0, 5].map((x) => people.spawn(world, { id: `walker-${x}`, x, z: 0, facing: 0, kind: 'male' }, undefined, false));
      people.giveBody(back, at(0));
      people.giveBody(hit, at(5));
      world.step(DT);
      people.dropBody(back);
      people.dropBody(hit);
      people.giveBody(back, at(0));
      people.blast(hit, 'knockdown', new THREE.Vector3(5, 0, 3), { knockdownDie: 1, dismemberLimbs: [1, 1], blood: { blast: 0 }, throw: [0, 0], limbSpeed: 1, calm: [1, 1], stopping: 1 } as unknown as Parameters<typeof people.blast>[3]);
      expect(hit.wounded).toBe(true);
      world.step(DT);
      expect(met(0, 0)).toBe(back.body!.handle);
      expect(hit.body, 'whoever is hit keeps theirs').not.toBeNull();
    } finally {
      world.dispose();
    }
  });

  it('gives someone without a body one when they are hit, where they stand', async () => {
    const { world, people } = await town();
    try {
      const walker = people.spawn(world, { id: 'walker', x: 3, z: -4, facing: 0, kind: 'male' }, undefined, false);
      world.step(DT);
      const from = new THREE.Vector3(3, 1.2, 4);
      const direction = new THREE.Vector3(0, 0, -1);
      const target = people.cast(from, direction, 20)!;
      expect(target.person).toBe(walker);
      people.shoot(target, direction, from);
      expect(walker.body?.isEnabled()).toBe(true);
      expect(walker.body!.isKinematic()).toBe(true);
      const t = walker.body!.translation();
      expect(t.x).toBeCloseTo(3, 5);
      expect(t.y).toBeCloseTo(walker.look.height / 2 + 0.02, 5);
      expect(t.z).toBeCloseTo(-4, 5);
      for (let i = 0; i < 180; i++) world.step(DT);
      expect(Math.hypot(walker.mesh.position.x - 3, walker.mesh.position.z + 4), 'and runs').toBeGreaterThan(2);
    } finally {
      world.dispose();
    }
  });
});
