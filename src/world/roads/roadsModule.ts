import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { area, dist, lerp, offsetPolygon, type Point } from '../../core/geometry2d';
import { ROAD_TYPES } from '../../core/roads';
import { round } from '../../core/math';
import type { GameModule } from '../../core/module';
import type { World } from '../../core/world';
import { deriveTown, junctionStats, neighbours, KERB_OFFSET, LOT_OFFSET, type Town } from './derive';
import { ROAD_SETTINGS } from './settings';
import { generateTown } from './voronoi';

/** How high the sidewalks and lots lie above the road, in metres. */
export const KERB_HEIGHT = ROAD_SETTINGS.kerbHeight;
// Layers are a centimetre or more apart; the renderer's near plane keeps that enough from far away.
// (No polygonOffset: its slope term outgrows these gaps and lets the road show through the parks.)
const { asphaltY: ASPHALT_Y, markY: MARK_Y, zebraLength: ZEBRA_LENGTH, colors: COLORS } = ROAD_SETTINGS;

/** Collects flat-shaded triangles with a colour each. */
class Surface {
  private readonly position: number[] = [];
  private readonly color: number[] = [];
  private readonly c = new THREE.Color();

  triangle(a: [number, number, number], b: [number, number, number], c: [number, number, number], color: number): void {
    this.position.push(...a, ...b, ...c);
    this.c.set(color);
    for (let i = 0; i < 3; i++) this.color.push(this.c.r, this.c.g, this.c.b);
  }

  /** A polygon lying flat at height y, seen from above. */
  flat(p: readonly Point[], y: number, color: number): void {
    const shape = p.map(([x, z]) => new THREE.Vector2(x, z));
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(shape, [])) {
      const v = [p[i], p[j], p[k]];
      // Positive in (x, z) means facing down in 3D, so turn those around.
      if (area(v) > 0) [v[1], v[2]] = [v[2], v[1]];
      this.triangle([v[0][0], y, v[0][1]], [v[1][0], y, v[1][1]], [v[2][0], y, v[2][1]], color);
    }
  }

  /** The flat band between two outlines with matching corners. */
  ring(a: readonly Point[], b: readonly Point[], y: number, color: number): void {
    for (let i = 0; i < a.length; i++) {
      const j = (i + 1) % a.length;
      this.flat([a[i], a[j], b[j]], y, color);
      this.flat([a[i], b[j], b[i]], y, color);
    }
  }

  /** A vertical face along an outline, from the road up to the kerb. Faces right of the walk direction. */
  wall(p: readonly Point[], color: number, reverse = false): void {
    for (let i = 0; i < p.length; i++) {
      let a = p[i];
      let b = p[(i + 1) % p.length];
      if (reverse) [a, b] = [b, a];
      this.triangle([a[0], 0, a[1]], [b[0], KERB_HEIGHT, b[1]], [b[0], 0, b[1]], color);
      this.triangle([a[0], 0, a[1]], [a[0], KERB_HEIGHT, a[1]], [b[0], KERB_HEIGHT, b[1]], color);
    }
  }

  get positions(): Float32Array {
    return new Float32Array(this.position);
  }

  mesh(name: string): THREE.Mesh {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.color), 3));
    geo.computeVertexNormals();
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = name;
    mesh.receiveShadow = true;
    return mesh;
  }
}

/** Centre line dashes and zebra crossings, derived from the graph. */
function markings(town: Town, out: Surface): { zebras: number } {
  const { graph } = town;
  const at = new Map(graph.nodes.map((n) => [n.id, [n.x, n.z] as Point]));
  const next = neighbours(graph);
  /** How far from node `id` the crossing street's asphalt reaches along the street to `to`. */
  const setback = (id: string, to: string): number => {
    const list = next.get(id)!;
    if (list.length < 3) return 0;
    const o = at.get(id)!;
    const angle = (n: string) => Math.atan2(at.get(n)![1] - o[1], at.get(n)![0] - o[0]);
    let sharpest = Math.PI;
    for (const other of list) {
      if (other === to) continue;
      const d = Math.abs(angle(other) - angle(to));
      sharpest = Math.min(sharpest, d, Math.PI * 2 - d);
    }
    return KERB_OFFSET / Math.tan(sharpest / 2);
  };
  /** A painted rectangle along the street from a to b, between distances s0 and s1, `side` m right of it. */
  const paint = (a: Point, b: Point, s0: number, s1: number, side: number, width: number) => {
    const l = dist(a, b);
    const n: Point = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
    const p = lerp(a, b, s0 / l);
    const q = lerp(a, b, s1 / l);
    const shift = (v: Point, k: number): Point => [v[0] + n[0] * k, v[1] + n[1] * k];
    out.flat([shift(p, side - width / 2), shift(q, side - width / 2), shift(q, side + width / 2), shift(p, side + width / 2)], MARK_Y, COLORS.mark);
  };
  let zebras = 0;
  for (const e of graph.edges) {
    const a = at.get(e.a)!;
    const b = at.get(e.b)!;
    const length = dist(a, b);
    const half = ROAD_TYPES[e.type].road / 2;
    let from = 0;
    let to = length;
    for (const [id, other, start] of [[e.a, e.b, true], [e.b, e.a, false]] as const) {
      if (next.get(id)!.length < 3) continue;
      const clear = setback(id, other) + 1;
      let used = clear;
      if (clear + ZEBRA_LENGTH < length / 2) {
        const s = start ? clear : length - clear - ZEBRA_LENGTH;
        for (let side = -half + 0.7; side <= half - 0.6; side += 1) paint(a, b, s, s + ZEBRA_LENGTH, side, 0.5);
        used += ZEBRA_LENGTH + 1;
        zebras++;
      }
      if (start) from = used;
      else to = length - used;
    }
    for (let s = from + 0.5; s < to - 1; s += ROAD_SETTINGS.dashEvery) paint(a, b, s, Math.min(s + ROAD_SETTINGS.dashLength, to), 0, 0.15);
  }
  return { zebras };
}

/**
 * Streets, sidewalks, markings, blocks and lots. The city file either stores a road graph
 * (`roads`) or asks for one to be generated (`town`); with neither there are no streets.
 */
export class RoadsModule implements GameModule {
  readonly id = 'roads';
  readonly group = new THREE.Group();
  town: Town | null = null;
  private zebras = 0;

  init(world: World): void {
    const { roads, town: spec } = world.city;
    const graph = roads ?? (spec ? generateTown(world.rng.fork('town'), spec, world.seed) : null);
    if (!graph) return;
    const town = (this.town = deriveTown(graph, world.seed));
    const rng = world.rng.fork('roads');

    const asphalt = new Surface();
    const paintwork = new Surface();
    const walk = new Surface();
    const ground = new Surface();
    const lotGround = new Surface();
    /** What you stand on: everything raised to kerb height. */
    const solid = new Surface();

    for (const b of town.blocks) {
      asphalt.flat(b.outline, ASPHALT_Y, COLORS.asphalt);
      walk.ring(b.kerb, b.inner, KERB_HEIGHT, COLORS.sidewalk);
      walk.wall(b.kerb, COLORS.kerb);
      const base = b.use === 'park' ? COLORS.park : b.use === 'square' ? COLORS.square : COLORS.edge;
      // Under lots the base lies a little lower, so it only shows in the gaps between them.
      ground.flat(b.inner, b.use === 'lots' ? KERB_HEIGHT - 0.05 : KERB_HEIGHT, base);
      solid.flat(b.kerb, KERB_HEIGHT, 0);
      solid.wall(b.kerb, 0);
    }
    // The outer half of the streets around the town, and its sidewalk.
    const { outline, kerb, inner } = town.rim;
    asphalt.ring(outline, kerb, ASPHALT_Y, COLORS.asphalt);
    walk.ring(kerb, inner, KERB_HEIGHT, COLORS.sidewalk);
    walk.wall(kerb, COLORS.kerb, true);
    walk.wall(inner, COLORS.kerb);
    solid.ring(kerb, inner, KERB_HEIGHT, 0);
    solid.wall(kerb, 0, true);
    solid.wall(inner, 0);

    // Lots, each a little smaller than its piece, so the boundaries show.
    for (const lot of town.lots) lotGround.flat(offsetPolygon(lot.points, ROAD_SETTINGS.lots.drawInset), KERB_HEIGHT, rng.pick(COLORS.lots));
    this.zebras = markings(town, paintwork).zebras;

    this.group.add(
      asphalt.mesh('asphalt'),
      paintwork.mesh('markings'),
      walk.mesh('sidewalks'),
      ground.mesh('blocks'),
      lotGround.mesh('lots'),
    );
    world.scene.add(this.group);

    const vertices = solid.positions;
    const indices = new Uint32Array(vertices.length / 3).map((_, i) => i);
    const body = world.physics.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    world.physics.createCollider(RAPIER.ColliderDesc.trimesh(vertices, indices), body);
  }

  /** A spot on the road beside the town's square, facing the sidewalk: where to start looking. */
  viewpoint(): { x: number; z: number; facing: number } | null {
    const block = this.town?.blocks.find((b) => b.use === 'square');
    if (!block) return null;
    const a = block.outline[0];
    const b = block.outline[1];
    const l = dist(a, b);
    // One metre from the centre line into the block's lane, looking into the block.
    const nx = -(b[1] - a[1]) / l;
    const nz = (b[0] - a[0]) / l;
    return {
      x: (a[0] + b[0]) / 2 + nx,
      z: (a[1] + b[1]) / 2 + nz,
      facing: ((Math.atan2(nx, -nz) * 180) / Math.PI + 360) % 360,
    };
  }

  snapshot() {
    const t = this.town;
    if (!t) return null;
    const s = junctionStats(t.graph);
    return {
      nodes: t.graph.nodes.length,
      streets: t.graph.edges.length,
      length: round(s.length, 0),
      junctions: s.junctions,
      maxArms: s.maxArms,
      sharpest: round(s.sharpest, 1),
      shortest: round(s.shortest, 1),
      zebras: this.zebras,
      blocks: t.blocks.length,
      parks: t.blocks.filter((b) => b.use === 'park').length,
      squares: t.blocks.filter((b) => b.use === 'square').length,
      lots: t.lots.length,
      lotArea: t.graph.lotArea,
      smallestFrontage: round(Math.min(...t.lots.map((l) => l.frontage)), 1),
      sidewalk: LOT_OFFSET - KERB_OFFSET,
    };
  }

  dispose(world: World): void {
    world.scene.remove(this.group);
  }
}
