import * as THREE from 'three';
import { expect, test } from 'vitest';
import { parseCity } from '../../src/core/city';
import { Rng } from '../../src/core/rng';
import { World } from '../../src/core/world';
import { FoliageModule, PLANT_CHUNK, type FoliageView } from '../../src/foliage/foliageModule';
import fixture from '../../public/cities/foliage.json';

/** Which plants each mesh should hold, plant by plant (the room round a sphere for shadows is 8 m). */
function expected(foliage: FoliageModule, view: FoliageView) {
  const meshes: Record<string, string[]> = {};
  const drawn = { near: 0, far: 0, hidden: 0 };
  const sphere = new THREE.Sphere();
  const put = (name: string, x: number, z: number) => (meshes[name] ??= []).push(`${x.toFixed(2)},${z.toFixed(2)}`);
  for (const p of foliage.plants) {
    if (p.gone) continue;
    if (!view.frustum.intersectsSphere(sphere.set(p.centre, p.radius + 8))) {
      drawn.hidden++;
      continue;
    }
    const key = `${p.species}-${p.variant}`;
    if (p.burning !== undefined || p.burnt) {
      if (p.species === 'tree') put(`${key}-bare`, p.x, p.z);
      if (p.burning !== undefined) put(`${key}-burning`, p.x, p.z);
      drawn.near++;
      continue;
    }
    const near = p.centre.distanceToSquared(view.eye) < view.distance * view.distance;
    put(`${key}-${near ? 'near' : 'far'}`, p.x, p.z);
    drawn[near ? 'near' : 'far']++;
  }
  for (const list of Object.values(meshes)) list.sort();
  return { meshes, drawn };
}

/** What the instanced meshes hold now. A burning crown shrinks round its middle, so its x and z shift a little. */
function actual(foliage: FoliageModule, want: Record<string, string[]>) {
  const meshes: Record<string, string[]> = {};
  const m = new THREE.Matrix4();
  for (const child of foliage.group.children) {
    if (!(child instanceof THREE.InstancedMesh) || child.name === 'plants-town-shadow' || !child.count) continue;
    expect(child.visible).toBe(true);
    if (child.name.endsWith('-burning')) {
      expect(child.count, child.name).toBe(want[child.name]?.length);
      meshes[child.name] = want[child.name];
      continue;
    }
    const list: string[] = [];
    for (let i = 0; i < child.count; i++) {
      child.getMatrixAt(i, m);
      list.push(`${m.elements[12].toFixed(2)},${m.elements[14].toFixed(2)}`);
    }
    meshes[child.name] = list.sort();
  }
  return meshes;
}

test('foliage sync by chunk draws what the per-plant tests would', async () => {
  const world = await World.create(parseCity(fixture));
  try {
    const foliage = await world.add(new FoliageModule());
    const rng = new Rng(5);
    for (let i = 0; i < 1500; i++) {
      // Some exactly on a chunk's border.
      const snap = (v: number) => (i % 10 ? v : Math.round(v / PLANT_CHUNK) * PLANT_CHUNK);
      foliage.plant({ species: i % 3 ? 'bush' : 'tree', x: snap(rng.range(-250, 250)), z: snap(rng.range(-250, 250)), seed: i });
    }
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 800);
    const viewMatrix = new THREE.Matrix4();
    const frustum = new THREE.Frustum();
    const check = (step: string) => {
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(viewMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const view = { eye: camera.position, frustum, distance: 80 };
      foliage.sync(view, viewMatrix);
      const want = expected(foliage, view);
      expect(foliage.snapshot().drawn, step).toEqual(want.drawn);
      expect(actual(foliage, want.meshes), step).toEqual(want.meshes);
    };
    const look = (step: string) => {
      // At eye height, above the roofs or far overhead, looking somewhere in the field or out of it.
      camera.position.set(rng.range(-250, 250), rng.pick([1.7, 30, 450]), rng.range(-250, 250));
      camera.lookAt(rng.range(-300, 300), 0, rng.range(-300, 300));
      check(step);
    };

    for (let i = 0; i < 20; i++) look(`standing ${i}`);
    // The same view again, and one barely moved: nothing may be lost.
    camera.position.set(0, 450, 1);
    camera.lookAt(0, 0, 0);
    check('overhead');
    camera.position.x += 0.5;
    check('overhead, moved a little');

    // An explosion: some blown away or felled, some burning; then burnt out, with the camera still.
    const { blown, felled, lit } = foliage.blast(new THREE.Vector3(20, 0, 20), { bushes: 20, fell: 20, burn: 45, leaves: 50 });
    expect(Math.min(blown.length, felled.length, lit.length)).toBeGreaterThan(0);
    check('after the blast, camera still');
    for (let i = 0; i < 20; i++) look(`burning ${i}`);
    foliage.update(foliage.settings.burn.time + 1);
    check('burnt out');
    for (let i = 0; i < 20; i++) look(`burnt ${i}`);
  } finally {
    world.dispose();
  }
});
