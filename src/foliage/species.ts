/**
 * The plant library: shapes for each species, made once per variant from the seed and shared by
 * every plant of that variant. A shape is one geometry with vertex colours (bark and leaves
 * together), in two levels: `near` (branches and 4–7 leaf clusters) and `far` (trunk and one crown).
 * To add a species: a builder here, an entry in `SPECIES`, its numbers in settings.ts.
 */
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PLANT_SPECIES, type PlantSpecies } from '../core/city';
import type { Rng } from '../core/rng';
import type { FoliageSettings } from './settings';

export const SPECIES = PLANT_SPECIES;
export type Species = PlantSpecies;

export interface Shape {
  near: THREE.BufferGeometry;
  far: THREE.BufferGeometry;
  /** Total height and the crown's radius (for culling), at scale 1. */
  height: number;
  radius: number;
  /** The trunk, for its collider; null for plants you walk through. */
  trunk: { radius: number; height: number } | null;
  /** What a fire leaves: trunk and branches (null for a bush: nothing). */
  bare: THREE.BufferGeometry | null;
  /** The leaves alone (what burns), and their middle, at scale 1. */
  crown: THREE.BufferGeometry;
  crownCentre: THREE.Vector3;
}

const UP = new THREE.Vector3(0, 1, 0);

function paint(geo: THREE.BufferGeometry, color: number): THREE.BufferGeometry {
  const c = new THREE.Color(color);
  const cols = new Float32Array(geo.attributes.position.count * 3);
  for (let i = 0; i < cols.length; i += 3) c.toArray(cols, i);
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return geo;
}

/** A leaf cluster: a low-poly ball whose points are pushed in and out, so its outline is irregular. */
function cluster(rng: Rng, r: number, detail: number, squash: number, jitter: number, color: number): THREE.BufferGeometry {
  let geo: THREE.BufferGeometry = new THREE.IcosahedronGeometry(r, detail);
  geo.deleteAttribute('uv');
  geo.deleteAttribute('normal');
  geo = mergeVertices(geo);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const s = 1 + rng.range(-jitter, jitter);
    p.setXYZ(i, p.getX(i) * s, p.getY(i) * s * squash, p.getZ(i) * s);
  }
  geo = geo.toNonIndexed();
  geo.computeVertexNormals();
  const c = new THREE.Color(color).offsetHSL(rng.range(-0.015, 0.015), 0, rng.range(-0.03, 0.03));
  return paint(geo, c.getHex());
}

/** A tapered six-sided limb from a to b. */
function limb(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, color: number): THREE.BufferGeometry {
  const len = a.distanceTo(b);
  const geo = new THREE.CylinderGeometry(r1, r0, len, 6, 1, true);
  geo.deleteAttribute('uv');
  geo.translate(0, len / 2, 0);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, b.clone().sub(a).normalize()));
  geo.translate(a.x, a.y, a.z);
  return paint(geo.toNonIndexed(), color);
}

const merge = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => mergeGeometries(parts);

function tree(rng: Rng, s: FoliageSettings): Shape {
  const t = s.tree;
  const H = rng.range(...t.height);
  const lean = new THREE.Vector3(rng.range(-t.lean, t.lean), 1, rng.range(-t.lean, t.lean)).normalize();
  const rb = t.trunkBase + H * t.trunkPerMetre;
  const R = Math.min(t.maxCrown, H * t.crownShare);
  const fork = lean.clone().multiplyScalar(H * t.trunkShare);
  const centre = fork.clone().add(new THREE.Vector3(0, R * 0.9, 0));
  const bark = limb(new THREE.Vector3(), fork, rb, rb * 0.65, s.trunk);
  const near = [bark];
  const wood = [bark];
  const leaves: THREE.BufferGeometry[] = [];
  const n = rng.int(...t.branches);
  const a0 = rng.range(0, Math.PI * 2);
  const ends: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const a = a0 + (i / n) * Math.PI * 2 + rng.range(-0.4, 0.4);
    const end = fork.clone().add(new THREE.Vector3(Math.cos(a) * R * t.branchReach, R * rng.range(...t.branchRise), Math.sin(a) * R * t.branchReach));
    const branch = limb(fork, end, rb * 0.6, rb * 0.3, s.trunk);
    near.push(branch);
    wood.push(branch);
    ends.push(end);
  }
  const spots = [centre.clone().add(new THREE.Vector3(0, R * 0.35, 0)), ...ends];
  const k = rng.int(...t.clusters);
  while (spots.length < k) {
    const a = rng.range(0, Math.PI * 2);
    const rr = R * rng.range(...t.clusterSpread);
    spots.push(centre.clone().add(new THREE.Vector3(Math.cos(a) * rr, rng.range(-0.4, 0.5) * R, Math.sin(a) * rr)));
  }
  let top = 0;
  spots.forEach((p, i) => {
    const r = R * rng.range(...t.clusterSize);
    // Lighter leaves higher up, so a crown has a light and a shadow side.
    const shade = s.leaves[Math.min(s.leaves.length - 1, Math.max(0, Math.floor(((p.y - fork.y + R * 0.5) / (R * 2)) * s.leaves.length)))];
    const c = cluster(rng, r, i < 3 ? 1 : 0, t.squash, t.jitter, shade).translate(p.x, p.y, p.z);
    near.push(c);
    leaves.push(c);
    top = Math.max(top, p.y + r * t.squash);
  });
  // Far away: the trunk up into the crown and one big cluster.
  const far = merge([
    limb(new THREE.Vector3(), centre, rb, rb * 0.5, s.trunk),
    cluster(rng, R * 1.05, 0, t.squash, t.jitter * 0.6, s.leaves[1]).translate(centre.x, centre.y + R * 0.1, centre.z),
  ]);
  return { near: merge(near), far, height: top, radius: R * 1.3, trunk: { radius: rb, height: fork.y }, bare: merge(wood), crown: merge(leaves), crownCentre: centre };
}

function bush(rng: Rng, s: FoliageSettings): Shape {
  const b = s.bush;
  const W = rng.range(...b.width);
  const near: THREE.BufferGeometry[] = [];
  const n = rng.int(...b.clusters);
  let top = 0;
  for (let i = 0; i < n; i++) {
    const a = rng.range(0, Math.PI * 2);
    const rr = i === 0 ? 0 : W * 0.5;
    const r = W * rng.range(...b.clusterSize);
    const color = s.leaves[i === 0 ? 1 : rng.int(0, s.leaves.length - 1)];
    near.push(cluster(rng, r, i === 0 ? 1 : 0, b.squash, b.jitter, color).translate(Math.cos(a) * rr, r * 0.6, Math.sin(a) * rr));
    top = Math.max(top, r * 0.6 + r * b.squash);
  }
  const far = cluster(rng, W * 0.9, 0, b.squash, b.jitter * 0.5, s.leaves[1]).translate(0, W * 0.45, 0);
  const all = merge(near);
  return { near: all, far, height: top, radius: W * 1.2, trunk: null, bare: null, crown: all, crownCentre: new THREE.Vector3(0, top / 2, 0) };
}

const BUILDERS: Record<Species, (rng: Rng, s: FoliageSettings) => Shape> = { tree, bush };

/** The shared shapes of one species: `count` variants, the same for the same seed. */
export function buildShapes(species: Species, count: number, rng: Rng, settings: FoliageSettings): Shape[] {
  return Array.from({ length: count }, (_, i) => BUILDERS[species](rng.fork(`${species}-${i}`), settings));
}

export const isSpecies = (v: unknown): v is Species => (SPECIES as readonly unknown[]).includes(v);
