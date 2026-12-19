import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { PublicSites } from '../../src/buildings/publicSites';
import { World } from '../../src/core/world';
import { describe, expect, it } from 'vitest';
import { planTownLayout } from '../../src/buildings/plan';
import { BUILDING_SETTINGS } from '../../src/buildings/settings';
import { parseCity, type BuildingSpec } from '../../src/core/city';
import { contains } from '../../src/core/geometry2d';
import { Rng } from '../../src/core/rng';
import { deriveTown } from '../../src/world/roads/derive';
import { generateTown } from '../../src/world/roads/voronoi';
import { ZONE_SETTINGS } from '../../src/world/zones';
import civicFixture from '../../public/cities/public-buildings.json';

describe('civic lot reservation', () => {
  const seed = 7;
  const town = deriveTown(generateTown(new Rng(seed), { layout: 'voronoi', lots: 35 }, seed), seed);

  it('can place the eleven civic sites and the manually specified house in the showcase', () => {
    const city = parseCity(civicFixture);
    const layout = planTownLayout(deriveTown(city.roads!, city.seed), BUILDING_SETTINGS, ZONE_SETTINGS, city.seed, city.buildings, city.publicSites);
    expect(layout.skipped).toEqual([]);
    const station = layout.lots.find((lot) => lot.publicSite?.kind === 'fuel-station');
    expect(station?.building).toMatchObject({ style: 'fuel-station', storeys: 1 });
    expect(station?.clear).toHaveLength(3);
    const church = layout.lots.find((lot) => lot.publicSite?.kind === 'church');
    expect(church?.building).toMatchObject({ style: 'church', storeys: 1, roof: 'gable' });
    expect(church?.publicSite?.parts).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'tower', bottom: 0 }),
      expect.objectContaining({ id: 'spire', supports: ['tower'], taper: 0 }),
    ]));
    expect(church?.publicSite?.parts.filter(({ id }) => id.startsWith('buttress-'))).toHaveLength(4);
    const library = layout.lots.find((lot) => lot.publicSite?.kind === 'library');
    expect(library?.building).toMatchObject({ style: 'library', storeys: 1, shops: false });
    expect(library?.publicSite?.parts.map(({ id }) => id)).toEqual([
      'canopy', 'book-left', 'skylight-left', 'book-right', 'skylight-right',
    ]);
    expect(layout.lots.find((lot) => lot.building?.style === 'house-cottage')?.building?.storeys).toBe(1);
  });

  it('builds civic colliders and only removes hit or unsupported parts', async () => {
    const city = parseCity(civicFixture);
    const layout = planTownLayout(deriveTown(city.roads!, city.seed), BUILDING_SETTINGS, ZONE_SETTINGS, city.seed, city.buildings, true);
    const world = await World.create(city);
    const material = new THREE.MeshBasicMaterial();
    const publicSites = new PublicSites(world, BUILDING_SETTINGS.publicSites, 0, new THREE.Group(),
      material, layout.lots, () => {}, () => {});
    try {
      world.step(1 / 60);
      const church = publicSites.snapshot().find(({ kind }) => kind === 'church')!;
      const mosque = publicSites.snapshot().find(({ kind }) => kind === 'mosque')!;
      const station = publicSites.snapshot().find(({ kind }) => kind === 'fuel-station')!;
      const store = publicSites.snapshot().find(({ kind }) => kind === 'furniture-store')!;
      const grill = publicSites.snapshot().find(({ kind }) => kind === 'fast-food')!;
      const shoot = (site: typeof church, partId: string) => {
        const [x, y, z] = site.parts.find(({ id }) => id === partId)!.at;
        let handle: number | undefined;
        world.physics.intersectionsWithPoint({ x, y, z }, (collider) => {
          if (!publicSites.has(collider.handle)) return true;
          handle = collider.handle;
          return false;
        });
        expect(handle).toBeDefined();
        for (let shot = 0; shot < BUILDING_SETTINGS.publicSites.damage.masonryShots; shot++) {
          expect(publicSites.shoot(handle!, new THREE.Vector3(0, 0, -1))?.part).toBe(partId);
        }
        world.step(1 / 60);
      };
      const standing = (id: string) => publicSites.snapshot().find((site) => site.id === id)!
        .parts.filter((part) => part.standing).map((part) => part.id);
      shoot(church, 'tower');
      expect(standing(church.id)).toEqual(church.parts.filter(({ id }) => id.startsWith('buttress-')).map(({ id }) => id));
      shoot(mosque, 'porch-left-pier');
      expect(standing(mosque.id)).toEqual(expect.arrayContaining(['dome', 'porch-crown', 'porch-right-corbel']));
      shoot(mosque, 'porch-right-pier');
      expect(standing(mosque.id)).not.toContain('porch-crown');
      shoot(mosque, 'dome');
      expect(standing(mosque.id)).not.toContain('dome');
      shoot(station, 'pump-left');
      expect(standing(station.id)).not.toContain('pump-left');
      expect(standing(station.id)).toEqual(expect.arrayContaining(['pump-right', 'canopy', 'price-sign']));
      shoot(station, 'canopy-left-post');
      expect(standing(station.id)).toContain('canopy');
      shoot(station, 'canopy-right-post');
      expect(standing(station.id)).not.toContain('canopy');
      shoot(store, 'sign-post');
      expect(standing(store.id)).not.toContain('sign-panel');
      expect(standing(store.id)).toEqual(expect.arrayContaining(['portal-header', 'loading-platform']));
      shoot(grill, 'menu-board');
      expect(standing(grill.id)).toEqual(['roof-band', 'grill-sign', 'awning', 'order-counter']);
    } finally {
      publicSites.dispose();
      material.dispose();
      world.dispose();
    }
  });

  it('leaves the terrace walkway clear and removes all colliders of only the hit item', async () => {
    const city = parseCity(civicFixture);
    const layout = planTownLayout(deriveTown(city.roads!, city.seed), BUILDING_SETTINGS, ZONE_SETTINGS, city.seed, city.buildings, true);
    const plan = layout.lots.find(({ publicSite }) => publicSite?.kind === 'terrace')!.publicSite!;
    const world = await World.create(city);
    const material = new THREE.MeshBasicMaterial();
    const publicSites = new PublicSites(world, BUILDING_SETTINGS.publicSites, 0, new THREE.Group(),
      material, layout.lots, () => {}, () => {});
    const centre = (part: typeof plan.parts[number]) => {
      const n = part.footprint.length;
      const [x, z] = part.footprint.reduce(([x, z], point) => [x + point[0] / n, z + point[1] / n], [0, 0]);
      return { x, y: (part.bottom + part.top) / 2, z };
    };
    const colliderAt = (point: { x: number; y: number; z: number }) => {
      let handle: number | undefined;
      world.physics.intersectionsWithPoint(point, (collider) => {
        if (!publicSites.has(collider.handle)) return true;
        handle = collider.handle;
        return false;
      });
      return handle;
    };
    try {
      world.step(1 / 60);
      expect(plan.parts).toHaveLength(10);
      expect(plan.parts.every(({ footprint }) => footprint.every((point) => !contains(plan.approach, point)))).toBe(true);
      const [a, b, c, d] = plan.approach;
      for (const fraction of [0.2, 0.5, 0.8]) {
        const start = new THREE.Vector3().lerpVectors(new THREE.Vector3(a[0], 1, a[1]), new THREE.Vector3(b[0], 1, b[1]), fraction);
        const end = new THREE.Vector3().lerpVectors(new THREE.Vector3(d[0], 1, d[1]), new THREE.Vector3(c[0], 1, c[1]), fraction);
        const direction = end.clone().sub(start).normalize();
        expect(world.physics.castRay(new RAPIER.Ray(start, direction), start.distanceTo(end), true)).toBeNull();
      }
      const removed: string[] = [];
      for (const kind of ['table', 'chair', 'parasol', 'planter']) {
        const item = plan.parts.find(({ id }) => id.startsWith(kind))!;
        const points = item.volumes!.map((volume) => centre({ ...volume, id: item.id }));
        const handles = points.map(colliderAt);
        expect(handles.every((handle) => handle !== undefined)).toBe(true);
        const shots = BUILDING_SETTINGS.publicSites.damage.sculptureShots;
        for (let shot = 0; shot < shots; shot++) {
          const handle = handles[shot % handles.length]!;
          expect(publicSites.shoot(handle, new THREE.Vector3(0, 0, -1))?.part).toBe(item.id);
        }
        world.step(1 / 60);
        removed.push(item.id);
        const state = publicSites.snapshot().find(({ id }) => id === plan.id)!;
        expect(state.parts.filter(({ standing }) => !standing).map(({ id }) => id).sort()).toEqual([...removed].sort());
        expect(points.map(colliderAt)).toEqual(points.map(() => undefined));
      }
      publicSites.wave(new THREE.Vector3(plan.at[0], 0, plan.at[1]), 0, 1, 1);
      expect(publicSites.snapshot().find(({ id }) => id === plan.id)!.parts.every(({ standing }) => !standing)).toBe(true);
    } finally {
      publicSites.dispose();
      material.dispose();
      world.dispose();
    }
  });

  it('moves windmill sail colliders on simulation steps and releases sails at their current pose', async () => {
    const city = parseCity(civicFixture);
    const layout = planTownLayout(deriveTown(city.roads!, city.seed), BUILDING_SETTINGS, ZONE_SETTINGS, city.seed, city.buildings, true);
    const world = await World.create(city);
    const material = new THREE.MeshBasicMaterial();
    const debris: Float32Array[] = [];
    const publicSites = new PublicSites(world, BUILDING_SETTINGS.publicSites, 0, new THREE.Group(),
      material, layout.lots, (vertices) => debris.push(vertices), () => {});
    const windmill = () => publicSites.snapshot().find(({ kind }) => kind === 'windmill')!;
    const part = (id: string) => windmill().parts.find((part) => part.id === id)!;
    const colliderAt = ([x, y, z]: number[]) => {
      let handle: number | undefined;
      world.physics.intersectionsWithPoint({ x, y, z }, (collider) => {
        if (!publicSites.has(collider.handle)) return true;
        handle = collider.handle;
        return false;
      });
      return handle;
    };
    const shoot = (handle: number, id: string) => {
      for (let shot = 0; shot < BUILDING_SETTINGS.publicSites.damage.masonryShots; shot++)
        expect(publicSites.shoot(handle, new THREE.Vector3(0, 0, -1))?.part).toBe(id);
    };
    try {
      world.step(1 / 60);
      const id = 'sail-vertical-positive';
      const initial = part(id).at;
      const handle = colliderAt(initial)!;
      expect(handle).toBeDefined();
      for (let step = 0; step < 60; step++) {
        publicSites.update(1 / 60);
        world.step(1 / 60);
      }
      const hit = part(id).at;
      expect(hit).not.toEqual(initial);
      expect(colliderAt(initial)).toBeUndefined();
      expect(colliderAt(hit)).toBe(handle);
      shoot(handle, id);
      expect(part(id).standing).toBe(false);
      expect(windmill().rotor?.spinning).toBe(true);
      publicSites.update(1 / 60);
      world.step(1 / 60);
      expect(part(id).at).toEqual(hit);
      const mean = new THREE.Vector3();
      const vertex = new THREE.Vector3();
      for (let i = 0; i < debris[0].length; i += 3) mean.add(vertex.fromArray(debris[0], i));
      expect(mean.multiplyScalar(3 / debris[0].length).distanceTo(vertex.fromArray(hit))).toBeLessThan(0.001);

      shoot(colliderAt(part('axle').at)!, 'axle');
      expect(windmill().parts.every(({ standing }) => !standing)).toBe(true);
      const stopped = windmill().rotor;
      publicSites.update(1 / 60);
      world.step(1 / 60);
      expect(windmill().rotor).toEqual({ ...stopped, spinning: false });
      expect(colliderAt(hit)).toBeUndefined();
    } finally {
      publicSites.dispose();
      material.dispose();
      world.dispose();
    }
  });

  it('reserves the entire rotated footprint and approach before ordinary lot claims', () => {
    const original = planTownLayout(town, BUILDING_SETTINGS, ZONE_SETTINGS, seed, [], true);
    expect(original.skipped).toEqual([]);
    const reserved = original.lots.filter((lot) => lot.publicSite);
    expect(reserved).toHaveLength(11);
    for (const lot of reserved) {
      const polygon = town.lots.find(({ id }) => id === lot.lot)!.points;
      const site = lot.publicSite!;
      expect(site.lots).toEqual([lot.lot]);
      if (site.kind === 'furniture-store') {
        expect(lot.parking.length).toBeGreaterThan(0);
        for (const bay of lot.parking) expect(contains(site.approach, [bay.x, bay.z])).toBe(false);
      } else {
        expect(lot.parking).toEqual([]);
      }
      expect(lot.plants).toEqual([]);
      for (const point of [...site.approach, ...site.parts.flatMap((part) => part.footprint), ...(lot.building?.footprint.outline ?? [])])
        expect(contains(polygon, point)).toBe(true);
    }

    const fixed: BuildingSpec[] = reserved.map((lot) => ({ lot: lot.lot, use: 'parking' }));
    const withManual = planTownLayout(town, BUILDING_SETTINGS, ZONE_SETTINGS, seed, fixed, true);
    for (const spec of fixed) expect(withManual.lots.find((lot) => lot.lot === spec.lot)).toMatchObject({ use: 'parking' });
    expect(withManual.lots.filter((lot) => lot.publicSite).every((lot) => !fixed.some((spec) => spec.lot === lot.lot))).toBe(true);
  });

  it.each([7, 19])('can place every civic family in the generated showcase with seed %i', (seed) => {
    const town = deriveTown(generateTown(new Rng(seed), { layout: 'voronoi', lots: 200 }, seed), seed);
    const plan = planTownLayout(town, BUILDING_SETTINGS, ZONE_SETTINGS, seed, [], true);
    expect(plan.skipped).toEqual([]);
    expect(plan.lots.filter((lot) => lot.publicSite)).toHaveLength(11);
  });

  it('reports an unsuitable library without displacing the hall or sculptures', () => {
    const settings = { ...BUILDING_SETTINGS, publicSites: {
      ...BUILDING_SETTINGS.publicSites,
      library: { ...BUILDING_SETTINGS.publicSites.library, frontage: 10000 },
    } };
    const plan = planTownLayout(town, settings, ZONE_SETTINGS, seed, [], true);
    expect(plan.skipped).toEqual(['library']);
    expect(plan.lots.flatMap((lot) => lot.publicSite?.kind ?? []).sort()).toEqual(['arch', 'church', 'fast-food', 'fuel-station', 'furniture-store', 'mosque', 'obelisk', 'terrace', 'town-hall', 'windmill']);
  });

  it('reports an unsuitable hall lot and leaves room for the smaller landmarks', () => {
    const settings = { ...BUILDING_SETTINGS, publicSites: {
      ...BUILDING_SETTINGS.publicSites,
      hall: { ...BUILDING_SETTINGS.publicSites.hall, frontage: 10000 },
    } };
    const plan = planTownLayout(town, settings, ZONE_SETTINGS, seed, [], true);
    expect(plan.skipped).toEqual(['town-hall']);
    expect(plan.lots.flatMap((lot) => lot.publicSite?.kind ?? []).sort()).toEqual(['arch', 'church', 'fast-food', 'fuel-station', 'furniture-store', 'library', 'mosque', 'obelisk', 'terrace', 'windmill']);
  });
});
