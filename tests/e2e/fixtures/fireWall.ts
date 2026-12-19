import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { World } from '../../../src/core/world';
import { PALETTE } from '../../../src/world/palette';

export function blockWaterWithWall(world: World, x: number, z: number): void {
  const size = new THREE.Vector3(1.2, 3.6, 0.25);
  const position = new THREE.Vector3(x, size.y / 2, z);
  const body = world.physics.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(...position.toArray()));
  world.physics.createCollider(RAPIER.ColliderDesc.cuboid(size.x / 2, size.y / 2, size.z / 2), body);
  const wall = new THREE.Mesh(new THREE.BoxGeometry(...size.toArray()),
    new THREE.MeshStandardMaterial({ color: PALETTE.concrete.mid }));
  wall.position.copy(position);
  world.scene.add(wall);
}
