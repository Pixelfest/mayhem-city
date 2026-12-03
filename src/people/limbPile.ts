/**
 * Severed limbs that have landed. A flying limb is its own few meshes; once down its parts move
 * into InstancedMeshes shared by every part with the same shape, so hundreds lying about cost a
 * handful of draw calls and no time per step. The oldest go first. They cast no shadows.
 */
import * as THREE from 'three';

interface Batch {
  mesh: THREE.InstancedMesh;
  /** Which slot each instance in use belongs to. */
  owners: Slot[];
}

interface Slot {
  batch: Batch;
  index: number;
}

const matrix = new THREE.Matrix4();
const color = new THREE.Color();

export class LimbPile {
  private readonly limbs: Slot[][] = [];
  private readonly batches = new Map<string, Batch>();
  private limit = 80;

  constructor(private readonly group: THREE.Group) {}

  get count(): number {
    return this.limbs.length;
  }

  setLimit(limit: number): void {
    this.limit = limit;
    this.trim();
  }

  /** Take over a limb lying where it is; its object is not needed after this. */
  add(limb: THREE.Object3D): void {
    limb.updateMatrixWorld(true);
    const slots: Slot[] = [];
    limb.traverse((o) => {
      const part = o as THREE.Mesh;
      if (!part.isMesh) return;
      const material = part.material as THREE.MeshStandardMaterial;
      const batch = this.batchFor(part.geometry, material.map);
      const index = batch.mesh.count++;
      batch.mesh.setMatrixAt(index, part.matrixWorld);
      batch.mesh.setColorAt(index, material.color);
      batch.mesh.instanceMatrix.needsUpdate = true;
      batch.mesh.instanceColor!.needsUpdate = true;
      const slot = { batch, index };
      batch.owners[index] = slot;
      slots.push(slot);
    });
    this.limbs.push(slots);
    this.trim();
  }

  private trim(): void {
    while (this.limbs.length > this.limit) for (const slot of this.limbs.shift()!) this.free(slot);
  }

  /** The last instance fills the gap. */
  private free({ batch, index }: Slot): void {
    const { mesh, owners } = batch;
    const last = --mesh.count;
    if (index !== last) {
      mesh.getMatrixAt(last, matrix);
      mesh.setMatrixAt(index, matrix);
      mesh.getColorAt(last, color);
      mesh.setColorAt(index, color);
      owners[index] = owners[last];
      owners[index].index = index;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    }
    owners.length = last;
  }

  /** The batch for parts of this shape and face, with room for one more. */
  private batchFor(geometry: THREE.BufferGeometry, map: THREE.Texture | null): Batch {
    const key = `${geometry.uuid}:${map?.uuid ?? ''}`;
    let batch = this.batches.get(key);
    if (!batch) {
      const material = new THREE.MeshStandardMaterial({ color: 0xffffff, map, flatShading: true, roughness: 0.85 });
      batch = { mesh: this.instanced(geometry, material, 64), owners: [] };
      this.batches.set(key, batch);
    }
    const old = batch.mesh;
    if (old.count < old.instanceMatrix.count) return batch;
    // An instanced mesh cannot grow: replace it.
    const mesh = this.instanced(geometry, old.material as THREE.Material, old.instanceMatrix.count * 2);
    mesh.instanceMatrix.array.set(old.instanceMatrix.array);
    mesh.instanceColor!.array.set(old.instanceColor!.array);
    mesh.count = old.count;
    this.group.remove(old);
    old.dispose();
    batch.mesh = mesh;
    return batch;
  }

  private instanced(geometry: THREE.BufferGeometry, material: THREE.Material, size: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, size);
    mesh.name = 'limb-pile';
    mesh.count = 0;
    mesh.setColorAt(0, color);
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    return mesh;
  }

  dispose(): void {
    for (const { mesh } of this.batches.values()) {
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    }
    this.batches.clear();
    this.limbs.length = 0;
  }
}
