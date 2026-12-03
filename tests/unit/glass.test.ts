import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { GlassDebris } from '../../src/buildings/glass';
import type { Pane } from '../../src/buildings/model';
import { BUILDING_SETTINGS } from '../../src/buildings/settings';
import { Rng } from '../../src/core/rng';

const S = BUILDING_SETTINGS.breaking;
/** A 1.4 × 1.6 m window 6 m up, facing south (+z), above a sidewalk at 0.12 m. */
const pane = (): Pane => ({
  centre: new THREE.Vector3(0, 6, 0),
  normal: new THREE.Vector3(0, 0, 1),
  along: new THREE.Vector3(1, 0, 0),
  width: 1.4,
  height: 1.6,
});

function debris(budget = 5000) {
  const group = new THREE.Group();
  const glass = new GlassDebris(group, S, new Rng(1), () => 0.12, 10000);
  glass.setBudget(budget);
  return { group, glass };
}

function shardPositions(group: THREE.Group): THREE.Vector3[] {
  const mesh = group.getObjectByName('glass-shards') as THREE.InstancedMesh;
  const m = new THREE.Matrix4();
  return Array.from({ length: mesh.count }, (_, i) => {
    mesh.getMatrixAt(i, m);
    return new THREE.Vector3().setFromMatrixPosition(m);
  });
}

describe('breaking glass', () => {
  it('brings down glass for the whole pane, by its size, and leaves pieces in the frame', () => {
    const { glass } = debris();
    glass.shatter(pane(), new THREE.Vector3(0.2, 6.3, 0), new THREE.Vector3(0, -0.3, -1));
    glass.update(1 / 60);
    expect(glass.count).toBe(Math.round(1.4 * 1.6 * S.perSquareMetre));
    expect(glass.remnantCount).toBeGreaterThanOrEqual(S.remnants[0]);
  });

  it('goes all at once: no piece waits in the frame; then everything lies on the ground, spread out in front', () => {
    const { group, glass } = debris();
    glass.shatter(pane(), new THREE.Vector3(-0.6, 5.3, 0));
    for (let i = 0; i < 3; i++) glass.update(1 / 60);
    // Three steps after the shot every piece has left the plane of the pane.
    expect(shardPositions(group).every((p) => p.z > 0.04)).toBe(true);
    for (let i = 0; i < 60 * 6; i++) glass.update(1 / 60);
    const ground = shardPositions(group);
    expect(ground.every((p) => Math.abs(p.y - 0.125) < 0.001)).toBe(true);
    // In front of the wall, spread over a few metres.
    expect(ground.every((p) => p.z > 0)).toBe(true);
    const zs = ground.map((p) => p.z).sort((a, b) => a - b);
    expect(zs[zs.length - 1] - zs[0]).toBeGreaterThan(1.5);
  });

  it('keeps to the detail level budget, dropping the oldest first', () => {
    const { glass } = debris(300);
    glass.shatter(pane());
    glass.shatter(pane());
    expect(glass.count).toBe(300);
    glass.setBudget(100);
    expect(glass.count).toBe(100);
  });

  it('is the same every time for the same seed', () => {
    const run = () => {
      const { group, glass } = debris();
      glass.shatter(pane(), new THREE.Vector3(0, 6, 0));
      for (let i = 0; i < 90; i++) glass.update(1 / 60);
      return shardPositions(group).map((p) => p.toArray().map((v) => v.toFixed(5)).join()).join(';');
    };
    expect(run()).toBe(run());
  });
});
