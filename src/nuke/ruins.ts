/**
 * What a nuke leaves standing: stumps and cut-down buildings. They are kept in square cells of
 * the town (`cell` m), a mesh each, so the cells out of view (and out of the sun's shadow map)
 * are not drawn: a big bomb leaves more than a million triangles. A building's triangles go to
 * the cell its middle is in. In each cell triangles are added to the end of buffers that are kept
 * (twice as big when full), and only what was added goes to the graphics card, once per step.
 * `plan` makes room ahead (during the countdown), so the buffers need not grow during the wave.
 */
import * as THREE from 'three';
import type { Triangles } from './shapes';

/** One cell: its mesh, its buffers, how much of them is used and sent, and what it covers. */
class Cell {
  readonly mesh: THREE.Mesh;
  position = new Float32Array(9 * 256);
  color = new Float32Array(9 * 256);
  used = 0;
  sent = 0;
  /** Floats still to come from buildings worked out ahead. */
  planned = 0;
  grown = true;
  readonly box = new THREE.Box3();

  constructor(name: string, material: THREE.Material) {
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    this.mesh.name = name;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
  }

  /** Make sure `floats` (9 per triangle) fit without growing again. */
  reserve(floats: number): void {
    if (floats <= this.position.length) return;
    let size = this.position.length;
    while (floats > size) size *= 2;
    const position = new Float32Array(size);
    const color = new Float32Array(size);
    position.set(this.position.subarray(0, this.used));
    color.set(this.color.subarray(0, this.used));
    this.position = position;
    this.color = color;
    this.grown = true;
  }

  upload(): void {
    if (this.sent === this.used && !this.grown) return;
    let g = this.mesh.geometry;
    if (this.grown) {
      // New buffers: the geometry is made again around them (only when they grow).
      this.grown = false;
      g.dispose();
      g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(this.position, 3).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('color', new THREE.BufferAttribute(this.color, 3).setUsage(THREE.DynamicDrawUsage));
      this.mesh.geometry = g;
    } else
      for (const name of ['position', 'color']) {
        const a = g.getAttribute(name) as THREE.BufferAttribute;
        a.clearUpdateRanges();
        a.addUpdateRange(this.sent, this.used - this.sent);
        a.needsUpdate = true;
      }
    g.setDrawRange(0, this.used / 3);
    // What it covers, for leaving it out when it is out of view.
    g.boundingSphere = this.box.isEmpty() ? new THREE.Sphere() : this.box.getBoundingSphere(new THREE.Sphere());
    this.sent = this.used;
  }
}

export class Ruins {
  readonly group = new THREE.Group();
  private readonly material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1, side: THREE.DoubleSide });
  private readonly cells = new Map<string, Cell>();
  private used = 0;

  constructor(
    private readonly name: string,
    private readonly cell = 64,
  ) {
    this.group.name = name;
  }

  /** Floats in use (9 per triangle), in all cells. */
  get size(): number {
    return this.used;
  }

  /** Cells (meshes) made so far. */
  get cellCount(): number {
    return this.cells.size;
  }

  /** These triangles will be added later: make room for them now. */
  plan(t: Triangles): void {
    const c = this.cellOf(t);
    if (!c) return;
    c.planned += t.position.length;
    c.reserve(c.used + c.planned);
  }

  /** Add them (to the cell of their middle). Taken off what was planned for it, if anything. */
  add(t: Triangles): void {
    const n = t.position.length;
    const c = this.cellOf(t);
    if (!c) return;
    c.planned = Math.max(0, c.planned - n);
    c.reserve(c.used + n + c.planned);
    c.position.set(t.position, c.used);
    c.color.set(t.color, c.used);
    const p = t.position;
    const at = new THREE.Vector3();
    for (let i = 0; i < n; i += 3) c.box.expandByPoint(at.set(p[i], p[i + 1], p[i + 2]));
    c.used += n;
    this.used += n;
  }

  /** Send what was added since the last call to the graphics card. */
  upload(): void {
    for (const c of this.cells.values()) c.upload();
  }

  dispose(): void {
    for (const c of this.cells.values()) c.mesh.geometry.dispose();
    this.material.dispose();
  }

  /** The cell the middle of these triangles is in (made if new); null if there are none. */
  private cellOf(t: Triangles): Cell | null {
    const p = t.position;
    const n = p.length / 3;
    if (!n) return null;
    let x = 0;
    let z = 0;
    for (let i = 0; i < p.length; i += 3) {
      x += p[i];
      z += p[i + 2];
    }
    const key = `${Math.floor(x / n / this.cell)},${Math.floor(z / n / this.cell)}`;
    let c = this.cells.get(key);
    if (!c) {
      c = new Cell(`${this.name}-${key}`, this.material);
      this.cells.set(key, c);
      this.group.add(c.mesh);
    }
    return c;
  }
}
