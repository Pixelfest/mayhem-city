import * as THREE from 'three';
import { PALETTE } from '../world/palette';

export const FOOD_KINDS = ['burger', 'sausage', 'pie'] as const;
export type FoodKind = (typeof FOOD_KINDS)[number];

export function foodModel(kind: FoodKind): THREE.Group {
  const root = new THREE.Group();
  const colors = PALETTE.food;
  const layer = (geometry: THREE.BufferGeometry, color: number, y: number) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, flatShading: true }));
    mesh.position.y = y;
    root.add(mesh);
    return mesh;
  };
  if (kind === 'burger') {
    layer(new THREE.CylinderGeometry(0.25, 0.21, 0.09, 9), colors.bun, -0.08);
    layer(new THREE.CylinderGeometry(0.25, 0.25, 0.06, 9), colors.filling, 0);
    layer(new THREE.CylinderGeometry(0.26, 0.25, 0.025, 9), colors.lettuce, 0.04);
    layer(new THREE.CylinderGeometry(0.18, 0.25, 0.1, 9), colors.bun, 0.1);
  } else if (kind === 'sausage') {
    layer(new THREE.CapsuleGeometry(0.12, 0.35, 2, 7).rotateZ(Math.PI / 2), colors.bun, 0);
    layer(new THREE.CylinderGeometry(0.079, 0.085, 0.025, 7).rotateZ(Math.PI / 2).translate(0.29, 0, 0), colors.filling, 0);
  } else {
    const wedge = new THREE.Shape().moveTo(-0.3, 0).lineTo(0.21, -0.2).lineTo(0.24, 0)
      .lineTo(0.21, 0.2).closePath();
    const slice = (depth: number) => new THREE.ExtrudeGeometry(wedge, { depth, bevelEnabled: false }).rotateX(-Math.PI / 2);
    layer(slice(0.05), colors.bun, -0.08);
    layer(slice(0.08), colors.pie, -0.03);
  }
  return root;
}
