import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { BuildingsModule } from '../../src/buildings/buildingsModule';
import { parseCity } from '../../src/core/city';
import { World } from '../../src/core/world';
import { GroundModule } from '../../src/world/ground';
import { RoadsModule } from '../../src/world/roads/roadsModule';
import fixture from '../../public/cities/rocket-range.json';

/** A building that was hit gets the colliders of its parts over a number of steps (partColliders.ts). */
describe('colliders of a wreck', () => {
  let world: World;
  let buildings: BuildingsModule;
  type Built = BuildingsModule['buildings'][number];
  const STEP = 1 / 60;

  async function town(collidersPerStep: number): Promise<void> {
    world = await World.create(parseCity({ ...fixture, settings: { buildings: { damage: { collidersPerStep } } } }));
    await world.add(new GroundModule());
    await world.add(new RoadsModule());
    buildings = await world.add(new BuildingsModule());
    world.step(STEP);
  }
  afterEach(() => world.dispose());

  const byStoreys = (n: number): Built => buildings.buildings.find((b) => b.plan.storeys === n)!;
  /** A rocket at the south wall, `across` of its width along and `up` m high. */
  const rocket = (b: Built, across = 0.5, up = 1.5, radius = 2): THREE.Vector3 => {
    const point = new THREE.Vector3(THREE.MathUtils.lerp(b.box.min.x, b.box.max.x, across), b.box.min.y + up, b.box.max.z + 0.05);
    buildings.damage({ point, normal: new THREE.Vector3(0, 0, 1), radius, power: 10 });
    return point;
  };
  const made = (b: Built) => [...b.wreck!.colliders].filter((h) => h >= 0).length;
  const waiting = (b: Built) => b.wreck!.standingCount - made(b);
  /** (Rapier uses the slot of a removed collider again: the handle has to be the same too.) */
  const exists = (handle: number) => world.physics.getCollider(handle)?.handle === handle;
  /** What a shot from the south meets, as `castShot` looks: Rapier without the stand-ins, and the waiting parts. */
  const shot = (x: number, y: number, z: number) => {
    const from = new THREE.Vector3(x, y, z);
    const way = new THREE.Vector3(0, 0, -1);
    const hit = world.physics.castRay(new RAPIER.Ray(from, way), 60, true, undefined, undefined, undefined, undefined, (c) => !buildings.isIdle(c.handle));
    const part = buildings.castIdle(from, way, 60, true);
    return Math.min(hit?.timeOfImpact ?? Infinity, part?.toi ?? Infinity);
  };

  it('makes a fixed number per step, nearest the hit first, and keeps the old colliders until all are there', async () => {
    await town(40);
    const b = byStoreys(3);
    const old = [...b.colliders];
    const at = rocket(b);
    expect(made(b)).toBe(0);
    const distance = (i: number) => {
      const [x0, y0, z0, x1, y1, z1] = b.wreck!.f.parts[i].box;
      return new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1)).distanceToPoint(at);
    };
    world.step(STEP);
    expect(made(b)).toBe(40);
    const near = b.wreck!.standing.flatMap((stands, i) => (stands && b.wreck!.colliders[i] >= 0 ? [distance(i)] : []));
    const far = b.wreck!.standing.flatMap((stands, i) => (stands && b.wreck!.colliders[i] < 0 ? [distance(i)] : []));
    expect(Math.max(...near)).toBeLessThanOrEqual(Math.min(...far));
    let steps = 1;
    while (waiting(b) > 0 && steps < 200) {
      expect(old.every(exists)).toBe(true);
      expect(b.colliders).toEqual(old);
      world.step(STEP);
      steps++;
    }
    expect(steps).toBeLessThanOrEqual(Math.ceil(b.wreck!.f.parts.length / 40) + 1);
    world.step(STEP);
    expect(old.some(exists)).toBe(false);
    expect(b.colliders).toEqual([]);
  });

  it('a shot meets the same part at every moment of the change, and goes in through the hole', async () => {
    await town(25);
    const b = byStoreys(3);
    const south = b.box.max.z + 5;
    const wall = b.box.min.x + 1;
    rocket(b, 0.5);
    const hole = (b.box.min.x + b.box.max.x) / 2;
    // In the step of the hit itself, with no collider made yet.
    const atWall = shot(wall, b.box.min.y + 4.5, south);
    const inHole = shot(hole, b.box.min.y + 1.5, south);
    expect(atWall).toBeLessThan(5.6);
    expect(inHole).toBeGreaterThan(5.6);
    // Until something gives way (`damage.wave`) nothing changes what stands.
    for (let i = 0; i < 8; i++) {
      world.step(STEP);
      expect(shot(wall, b.box.min.y + 4.5, south)).toBe(atWall);
      expect(shot(hole, b.box.min.y + 1.5, south)).toBe(inHole);
    }
    expect(waiting(b)).toBeGreaterThan(0);
    // What the shot met is a part of the wreck, whichever collider stands for it.
    const idle = buildings.castIdle(new THREE.Vector3(wall, b.box.max.y - 9, south), new THREE.Vector3(0, 0, -1), 60, true);
    const collider = idle?.collider ?? b.colliders[0];
    expect(buildings.resolve(collider, new THREE.Vector3(0, -50, 0), new THREE.Vector3(0, 0, -1))).toMatchObject({ target: b.plan.id, part: 'part' });
  });

  it('a second hit while the colliders are made: what falls never gets one', async () => {
    await town(20);
    const b = byStoreys(3);
    rocket(b, 0.2);
    world.step(STEP);
    const before = b.wreck!.standing.slice();
    rocket(b, 0.8);
    const fell = before.flatMap((stood, i) => (stood && !b.wreck!.standing[i] ? [i] : []));
    expect(fell.length).toBeGreaterThan(0);
    for (let i = 0; i < 200; i++) world.step(STEP);
    expect(waiting(b)).toBe(0);
    b.wreck!.standing.forEach((stands, i) => expect(b.wreck!.colliders[i] >= 0).toBe(stands));
    // Nothing is left behind: the wreck's colliders are its standing parts, no more.
    const { buildings: all } = buildings;
    const whole = all.reduce((n, x) => n + x.colliders.length, 0);
    let own = 0;
    world.physics.colliders.forEach((c) => own += buildings.ownsCollider(c.handle, b.plan.id) ? 1 : 0);
    expect(own).toBe(b.wreck!.standingCount);
    expect(whole).toBeGreaterThan(0);
  });

  it('several buildings share the number per step, the first one hit first', async () => {
    await town(50);
    const [a, b] = [byStoreys(3), byStoreys(2)];
    rocket(a);
    rocket(b);
    world.step(STEP);
    expect([made(a), made(b)]).toEqual([50, 0]);
    let last = 50;
    for (let i = 0; i < 100 && waiting(b) > 0; i++) {
      world.step(STEP);
      const now = made(a) + made(b);
      expect(now - last).toBeLessThanOrEqual(50);
      if (made(b) > 0) expect(waiting(a)).toBe(0);
      last = now;
    }
    expect(waiting(b)).toBe(0);
  });

  it('a building taken away or cut down meanwhile is not built up again, and a ruin keeps its colliders', async () => {
    await town(20);
    const [a, b] = [byStoreys(3), byStoreys(2)];
    const old = [...a.colliders, ...b.colliders];
    rocket(a);
    rocket(b);
    world.step(STEP);
    buildings.strip(a.plan.id);
    buildings.cutDown(b.plan.id, 2, () => false);
    expect(old.some(exists)).toBe(false);
    const ruin = [...b.colliders];
    expect(ruin.length).toBeGreaterThan(0);
    for (let i = 0; i < 100; i++) world.step(STEP);
    expect(made(a) + made(b)).toBe(0);
    expect(b.colliders).toEqual(ruin);
    expect(ruin.every(exists)).toBe(true);
    expect(ruin.some((h) => buildings.isIdle(h))).toBe(false);
  });

  it('someone on the roof never drops through it', async () => {
    await town(10);
    const b = byStoreys(6);
    const x = b.box.min.x + 4;
    const z = (b.box.min.z + b.box.max.z) / 2;
    /** The roof as a character controller meets it: every collider counts. */
    const roof = () => 100 - (world.physics.castRay(new RAPIER.Ray({ x, y: 100, z }, { x: 0, y: -1, z: 0 }), 200, true)?.timeOfImpact ?? 200);
    const whole = roof();
    rocket(b, 0.9);
    const heights: number[] = [];
    for (let i = 0; i < 400 && (i < 5 || waiting(b) > 0 || b.colliders.length > 0); i++) {
      world.step(STEP);
      heights.push(roof());
    }
    expect(waiting(b)).toBe(0);
    expect(b.colliders).toEqual([]);
    // From the parapet's height down to the roof slab at most, never into the storey under it.
    expect(Math.min(...heights)).toBeGreaterThan(whole - 1.5);
  });

  it('gives the same rubble whatever the number per step', async () => {
    const run = async (count: number) => {
      await town(count);
      const b = byStoreys(6);
      for (const across of [0.2, 0.35, 0.5]) {
        rocket(b, across, 1.5, 3);
        for (let i = 0; i < 12; i++) world.step(STEP);
      }
      for (let i = 0; i < 300; i++) world.step(STEP);
      const { damage, broken } = buildings.snapshot();
      return { damage, broken, standing: b.wreck!.standing.map(Number).join('') };
    };
    const all = await run(100_000);
    world.dispose();
    expect(all.damage.lying).toBeGreaterThan(10);
    expect(await run(15)).toEqual(all);
  });
});
