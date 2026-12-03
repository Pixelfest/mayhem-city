/**
 * A tree hit by a blast close by is broken up: its wood (trunk and branches, its own triangles) is
 * cut by a Voronoi pattern in 3D around a few seeds up the trunk and many in the crown, and its
 * crown becomes closed, lumpy clumps of leaves round the crown seeds (cutting the hollow leaf
 * clusters left open shells). Pure: no scene, no physics.
 */
import * as THREE from 'three';
import { clipBelow } from '../buildings/fracture';
import type { Rng } from '../core/rng';
import type { Shape } from './species';

export interface TreePiece {
  /** Triangles in the world, a colour per corner. */
  position: Float32Array;
  color: Float32Array;
  /** Wood (it falls over and lies along the ground), else a clump of leaves. */
  trunk: boolean;
}

/** Break a plant (its shape, placed by `matrix`, tinted by `tint`) into pieces. */
export function fellPieces(shape: Shape, matrix: THREE.Matrix4, tint: THREE.Color, rng: Rng, counts: { trunk: number; crown: number }, leaves: readonly number[]): TreePiece[] {
  const wood = shape.bare ?? new THREE.BufferGeometry();
  const geo = wood.index ? wood.toNonIndexed() : wood;
  const pos = geo.getAttribute('position') ?? new THREE.Float32BufferAttribute([], 3);
  const col = geo.getAttribute('color') ?? new THREE.Float32BufferAttribute([], 3);
  // Seeds: up the trunk, and through the crown.
  const seeds: THREE.Vector3[] = [];
  const trunkHeight = shape.trunk?.height ?? 0;
  for (let i = 0; i < (shape.trunk ? counts.trunk : 0); i++) seeds.push(new THREE.Vector3(0, ((i + 0.5) / counts.trunk) * trunkHeight, 0));
  const trunks = seeds.length;
  for (let i = 0; i < counts.crown; i++) {
    const r = shape.radius * 0.6 * Math.cbrt(rng.next());
    const a = rng.range(0, Math.PI * 2);
    const b = Math.acos(rng.range(-1, 1));
    seeds.push(shape.crownCentre.clone().add(new THREE.Vector3(Math.sin(b) * Math.cos(a) * r, Math.cos(b) * r * 0.7, Math.sin(b) * Math.sin(a) * r)));
  }
  const pieces = seeds.map(() => ({ position: [] as number[], color: [] as number[] }));
  const corners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    for (let k = 0; k < 3; k++) corners[k].fromBufferAttribute(pos, i + k);
    const c = new THREE.Color().fromBufferAttribute(col, i).multiply(tint);
    seeds.forEach((s, j) => {
      let poly = corners.map((v) => v.clone());
      for (let o = 0; o < seeds.length && poly.length >= 3; o++) {
        if (o === j) continue;
        // Keep the side nearer seed j: (o − j) · p ≤ (o − j) · (o + j) / 2.
        n.subVectors(seeds[o], s);
        poly = clipBelow(poly, n, -n.dot(seeds[o].clone().add(s).multiplyScalar(0.5)));
      }
      for (let k = 1; k < poly.length - 1; k++)
        for (const v of [poly[0], poly[k], poly[k + 1]]) {
          const w = v.clone().applyMatrix4(matrix);
          pieces[j].position.push(w.x, w.y, w.z);
          pieces[j].color.push(c.r, c.g, c.b);
        }
    });
  }
  const out: TreePiece[] = pieces.map((p) => ({ position: new Float32Array(p.position), color: new Float32Array(p.color), trunk: true })).filter((p) => p.position.length > 0);
  // The leaves: a clump round each crown seed, as big as its share of the crown.
  const share = (shape.radius * 0.45) / Math.cbrt(Math.max(1, counts.crown));
  for (const s of seeds.slice(trunks)) out.push(clump(s, share * rng.range(0.8, 1.25), rng, tint.clone().multiply(new THREE.Color(rng.pick(leaves))), matrix));
  return out;
}

/** A closed lumpy ball of leaves (20 faces), placed in the world. */
function clump(at: THREE.Vector3, r: number, rng: Rng, color: THREE.Color, matrix: THREE.Matrix4): TreePiece {
  const geo = new THREE.IcosahedronGeometry(r, 0);
  const p = geo.getAttribute('position');
  // Corners moved in and out the same way wherever they are shared, so it stays closed.
  const moved = new Map<string, number>();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
    const k = moved.get(key) ?? moved.set(key, rng.range(0.75, 1.15)).get(key)!;
    p.setXYZ(i, p.getX(i) * k + at.x, p.getY(i) * k * 0.8 + at.y, p.getZ(i) * k + at.z);
  }
  geo.applyMatrix4(matrix);
  const position = new Float32Array(geo.getAttribute('position').array);
  const colors = new Float32Array(position.length);
  for (let i = 0; i < colors.length; i += 3) {
    // A little lighter on some faces, so it reads as lumpy.
    const f = 0.9 + (0.2 * (((i / 9) | 0) % 3)) / 2;
    colors[i] = color.r * f;
    colors[i + 1] = color.g * f;
    colors[i + 2] = color.b * f;
  }
  geo.dispose();
  return { position, color: colors, trunk: false };
}
