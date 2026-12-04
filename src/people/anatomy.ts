import * as THREE from 'three';
import type { Side, Zone } from './damage';
import { personDims, type PersonLook } from './look';
import { BOX, part } from './parts';
import { rigOf } from './walk';

/**
 * Which part of a body a mesh belongs to, and how to take it off. It reads the shared rig (the
 * joint a part hangs from), so it works for every style without any style knowing about damage.
 * Only the `classic` model has no knees, ankles or elbows: its shoes and hands are found by name.
 */
export interface Where {
  zone: Zone;
  side: Side;
}

export const STUMP_COLOR = 0x7c0a0a;

const JOINT_ZONE: Record<string, Zone> = { ankle: 'foot', knee: 'shin', hip: 'thigh', elbow: 'forearm', shoulder: 'upperArm' };
const JOINT = /^(ankle|knee|hip|elbow|shoulder)([LR])$/;
const HEAD_PARTS = new Set(['head', 'nose', 'eye', 'eyeWhite', 'ear', 'mouth', 'headgear']);
/** Loose clothing: what is behind it counts, when there is something. */
const CLOTH = new Set(['skirt', 'hem']);

export function zoneOf(mesh: THREE.Object3D): Where {
  const named = /^(hand|shoe)([LR])$/.exec(mesh.name);
  if (named) return { zone: named[1] === 'hand' ? 'hand' : 'foot', side: named[2] as Side };
  for (let o: THREE.Object3D | null = mesh; o; o = o.parent) {
    const joint = !(o as THREE.Mesh).isMesh && JOINT.exec(o.name);
    if (joint) return { zone: JOINT_ZONE[joint[1]], side: joint[2] as Side };
    if (o.name === 'neck') return { zone: 'neck', side: 'L' };
    if (HEAD_PARTS.has(o.name)) return { zone: 'head', side: 'L' };
  }
  return { zone: 'torso', side: 'L' };
}

export interface ModelHit extends Where {
  distance: number;
  point: THREE.Vector3;
  /** The part the bullet went into, and which way its surface faces there (world). */
  mesh?: THREE.Mesh;
  normal?: THREE.Vector3;
}

const raycaster = new THREE.Raycaster();

/** The first part of a posed model along a ray, or null when it passes by or through a gap. */
export function castModel(model: THREE.Object3D, from: THREE.Vector3, direction: THREE.Vector3, length: number): ModelHit | null {
  raycaster.set(from, direction);
  raycaster.far = length;
  // Wounds are marks on a part, not parts: a bullet goes by them.
  const found = raycaster.intersectObject(model, true).filter((f) => f.object.name !== WOUND);
  if (!found.length) return null;
  const solid = found.find((f) => !CLOTH.has(f.object.name));
  const first = found[0];
  // A leg just behind a skirt is what was hit.
  const use = solid && solid.distance - first.distance < 0.4 ? solid : first;
  const mesh = first.object as THREE.Mesh;
  const normal = first.face?.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld));
  return { ...zoneOf(use.object), distance: first.distance, point: first.point.clone(), mesh, normal };
}

export const WOUND = 'wound';
const FRONT = new THREE.Vector3(0, 0, 1);

/** Where a bullet going `direction` through `mesh` at `point` comes out again, or null. */
export function exitOf(mesh: THREE.Mesh, point: THREE.Vector3, direction: THREE.Vector3): { point: THREE.Vector3; normal: THREE.Vector3 } | null {
  // Back along the bullet's way from well past the part: the first face met is the far one.
  const past = 1.5;
  raycaster.set(point.clone().addScaledVector(direction, past), direction.clone().negate());
  raycaster.far = past - 0.01;
  const hit = raycaster.intersectObject(mesh, false)[0];
  if (!hit?.face) return null;
  return { point: hit.point.clone(), normal: hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld)) };
}

/**
 * A dark patch lying on the surface of a part, `size` metres across. It hangs from the joint that
 * carries the part (the part itself is only a scaled shape), so it moves and comes off with it.
 */
export function addWound(mesh: THREE.Mesh, point: THREE.Vector3, normal: THREE.Vector3, size: number): THREE.Mesh | null {
  let parent = mesh.parent;
  while (parent && (parent as THREE.Mesh).isMesh) parent = parent.parent;
  if (!parent) return null;
  const turned = parent.getWorldQuaternion(new THREE.Quaternion()).invert();
  const at = parent.worldToLocal(point.clone().addScaledVector(normal, 0.003));
  const wound = part(WOUND, BOX, STUMP_COLOR, at.x, at.y, at.z, size, size, 0.008);
  wound.quaternion.setFromUnitVectors(FRONT, normal.clone().applyQuaternion(turned).normalize());
  wound.castShadow = false;
  parent.add(wound);
  wound.updateMatrixWorld(true);
  return wound;
}

/** The joint or mesh that carries everything from this zone down; null when it is already gone. */
function carrier(model: THREE.Object3D, { zone, side }: Where): THREE.Object3D | null {
  const find = (...names: string[]) => names.map((n) => model.getObjectByName(n + side)).find((o) => o) ?? null;
  switch (zone) {
    case 'hand':
      return find('hand');
    case 'forearm':
      return find('elbow', 'shoulder');
    case 'upperArm':
      return find('shoulder');
    case 'foot':
      return find('ankle', 'shoe');
    case 'shin':
      return find('knee', 'hip');
    case 'thigh':
      return find('hip');
    default:
      return null;
  }
}

/**
 * The rig holds its joints by name, wherever they hang: hand it spare ones for those that came off,
 * or whatever poses the body would go on moving the limb on the ground.
 */
function unrig(model: THREE.Object3D, piece: THREE.Object3D): void {
  const rig = rigOf(model) as unknown as Record<string, unknown> | undefined;
  if (!rig) return;
  const gone = new Set<unknown>();
  piece.traverse((o) => void gone.add(o));
  for (const [name, joint] of Object.entries(rig)) if (gone.has(joint)) rig[name] = new THREE.Group();
}

export interface Severed {
  /** What came off, no longer part of the model. */
  piece: THREE.Object3D;
  /** Where it was, in the world. */
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  /** Left on the body where it came off. */
  stump: THREE.Mesh;
}

/**
 * Take a limb off a posed model (matrices up to date), or the head for the neck, and leave a
 * bloody stump. Null for the head and torso, and for what is gone already.
 */
export function sever(model: THREE.Object3D, look: PersonLook, where: Where): Severed | null {
  if (where.zone === 'neck') return behead(model);
  const piece = carrier(model, where);
  const parent = piece?.parent;
  if (!piece || !parent) return null;
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  piece.matrixWorld.decompose(position, quaternion, new THREE.Vector3());

  const d = personDims(look);
  const arm = where.zone === 'hand' || where.zone === 'forearm' || where.zone === 'upperArm';
  const width = (arm ? d.armW : d.legW) * (where.zone === 'hand' ? 0.55 : 0.75);
  const at = piece.position;
  // A joint is where the limb starts; a hand or shoe mesh starts at its top.
  const top = (piece as THREE.Mesh).isMesh ? Math.min(at.y + piece.scale.y / 2, 0) : at.y;
  const stump = part('stump', BOX, STUMP_COLOR, at.x, top, at.z, width, width * 0.4, width);
  parent.remove(piece);
  unrig(model, piece);
  parent.add(stump);
  stump.updateMatrixWorld(true);
  return { piece, position, quaternion, stump };
}

/**
 * The head and all on it (face, hair, hat) off at the top of the neck. Every style hangs them next
 * to the neck, so they are gathered into one piece there; the rig holds no joint of the head.
 */
function behead(model: THREE.Object3D): Severed | null {
  const neck = model.getObjectByName('neck');
  const parent = neck?.parent;
  if (!neck || !parent) return null;
  const parts = parent.children.filter((o) => HEAD_PARTS.has(o.name));
  if (!parts.length) return null;
  const top = neck.position.clone().add(new THREE.Vector3(0, neck.scale.y / 2, 0));
  const piece = new THREE.Group();
  piece.name = 'severedHead';
  piece.position.copy(top);
  parent.add(piece);
  piece.updateMatrixWorld(true);
  for (const o of parts) piece.attach(o);
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  piece.matrixWorld.decompose(position, quaternion, new THREE.Vector3());
  parent.remove(piece);
  const width = Math.max(neck.scale.x, neck.scale.z) * 1.1;
  const stump = part('stump', BOX, STUMP_COLOR, top.x, top.y, top.z, width, width * 0.4, width);
  parent.add(stump);
  stump.updateMatrixWorld(true);
  return { piece, position, quaternion, stump };
}
