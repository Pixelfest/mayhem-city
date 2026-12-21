import * as THREE from 'three';
import { SpatialCells } from '../core/spatial';
import type { World } from '../core/world';
import type { IncidentRegistry } from '../incidents/registry';

/** How the debug view looks. It only draws; nothing in the world depends on it. */
const VIEW = {
  /** Cell borders, above the kerbs (m). */
  lineHeight: 0.25,
  lineColor: 0x1d2b3a,
  /** Active cells: a sheet just under the borders (m), inset from them (m). */
  activeHeight: 0.22,
  activeInset: 0.6,
  activeColor: 0xff8c1a,
  activeOpacity: 0.28,
  /** Labels: cells each way from what you look at, their height and width (m). */
  labelCells: 4,
  labelHeight: 6,
  labelWidth: 17,
  /** The same in first person, where you stand among them: fewer, smaller and lower. */
  fpsLabelCells: 1,
  fpsLabelHeight: 4,
  fpsLabelWidth: 4,
  /** Label canvas (pixels): width, and height of one line. */
  canvasWidth: 192,
  lineSize: 28,
};

interface Label {
  sprite: THREE.Sprite;
  canvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
  /** What is written on it. */
  text: string;
}

/**
 * The spatial index drawn on the ground (`?grid=1`, phase 2 of the performance plan): the borders of
 * its cells, the active cells of the incident register in orange, and per cell round what you look
 * at how many items each layer has there. Page side: it reads the layers without sorting them or
 * counting a query (`countCells`). Cells are numbered `row * nx + col`, as the register does.
 */
export class SpatialView {
  readonly group = new THREE.Group();
  private readonly cells: SpatialCells;
  private readonly active: THREE.InstancedMesh;
  private shown = '';
  private readonly labels: Label[] = [];
  /** Per layer, the items in each cell. */
  private readonly counts = new Map<string, Int32Array>();

  constructor(private readonly world: World) {
    const cells = (this.cells = new SpatialCells(world.spatial.bounds));
    const { nx, nz, cell, x0, z0 } = cells;
    this.group.name = 'spatial-view';

    const points: number[] = [];
    const y = VIEW.lineHeight;
    for (let i = 0; i <= nx; i++) points.push(x0 + i * cell, y, z0, x0 + i * cell, y, z0 + nz * cell);
    for (let j = 0; j <= nz; j++) points.push(x0, y, z0 + j * cell, x0 + nx * cell, y, z0 + j * cell);
    const lines = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    this.group.add(new THREE.LineSegments(lines, new THREE.LineBasicMaterial({ color: VIEW.lineColor })));

    const side = cell - VIEW.activeInset * 2;
    this.active = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(side, side).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: VIEW.activeColor, transparent: true, opacity: VIEW.activeOpacity, depthWrite: false }),
      nx * nz,
    );
    this.active.name = 'spatial-view-active';
    this.active.count = 0;
    this.active.frustumCulled = false;
    this.group.add(this.active);

    const span = VIEW.labelCells * 2 + 1;
    for (let k = 0; k < span * span; k++) this.labels.push(this.label());
    world.scene.add(this.group);
  }

  private label(): Label {
    const canvas = document.createElement('canvas');
    canvas.width = VIEW.canvasWidth;
    canvas.height = VIEW.lineSize * (this.world.spatial.names().length || 1);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, depthWrite: false, fog: false }));
    sprite.renderOrder = 10;
    sprite.visible = false;
    this.group.add(sprite);
    return { sprite, canvas, texture, text: '' };
  }

  /** Once per drawn frame; `focus` is what you look at. */
  update(focus: { x: number; z: number }, visible: boolean, firstPerson: boolean): void {
    this.group.visible = visible;
    if (!visible) return;
    this.drawActive();
    this.drawLabels(focus, firstPerson);
  }

  private drawActive(): void {
    const list = this.world.get<IncidentRegistry>('incidents').activeCells();
    const key = list.join(',');
    if (key === this.shown) return;
    this.shown = key;
    const { nx, cell, x0, z0 } = this.cells;
    const at = new THREE.Matrix4();
    list.forEach((c, k) => {
      at.makeTranslation(x0 + ((c % nx) + 0.5) * cell, VIEW.activeHeight, z0 + (Math.floor(c / nx) + 0.5) * cell);
      this.active.setMatrixAt(k, at);
    });
    this.active.count = list.length;
    this.active.instanceMatrix.needsUpdate = true;
  }

  private drawLabels(focus: { x: number; z: number }, firstPerson: boolean): void {
    const { nx, nz, cell, x0, z0 } = this.cells;
    const { spatial } = this.world;
    for (const name of spatial.names()) {
      let counts = this.counts.get(name);
      if (!counts) this.counts.set(name, (counts = new Int32Array(nx * nz)));
      spatial.get(name).countCells(counts);
    }
    const span = VIEW.labelCells * 2 + 1;
    const reach = firstPerson ? VIEW.fpsLabelCells : VIEW.labelCells;
    const width = firstPerson ? VIEW.fpsLabelWidth : VIEW.labelWidth;
    const height = firstPerson ? VIEW.fpsLabelHeight : VIEW.labelHeight;
    const col = this.cells.col(focus.x) - VIEW.labelCells;
    const row = this.cells.row(focus.z) - VIEW.labelCells;
    this.labels.forEach((label, k) => {
      const i = col + (k % span);
      const j = row + Math.floor(k / span);
      let text = '';
      const near = Math.abs((k % span) - VIEW.labelCells) <= reach && Math.abs(Math.floor(k / span) - VIEW.labelCells) <= reach;
      if (near && i >= 0 && i < nx && j >= 0 && j < nz)
        for (const [name, counts] of this.counts) if (counts[j * nx + i]) text += `${text ? '\n' : ''}${name} ${counts[j * nx + i]}`;
      label.sprite.visible = text !== '';
      if (!text) return;
      label.sprite.position.set(x0 + (i + 0.5) * cell, height, z0 + (j + 0.5) * cell);
      label.sprite.scale.set(width, (width * label.canvas.height) / label.canvas.width, 1);
      if (text !== label.text) this.write(label, text);
    });
  }

  private write(label: Label, text: string): void {
    label.text = text;
    const { canvas } = label;
    const c = canvas.getContext('2d')!;
    const lines = text.split('\n');
    const top = (canvas.height - lines.length * VIEW.lineSize) / 2;
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.fillStyle = 'rgba(0, 0, 0, 0.55)';
    c.fillRect(0, top, canvas.width, lines.length * VIEW.lineSize);
    c.fillStyle = '#fff';
    c.font = `bold ${VIEW.lineSize - 6}px system-ui, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    lines.forEach((line, i) => c.fillText(line, canvas.width / 2, top + (i + 0.5) * VIEW.lineSize, canvas.width - 8));
    label.texture.needsUpdate = true;
  }
}
