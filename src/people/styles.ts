import * as THREE from 'three';
import { FACE_HEAD, faceMaterial } from './face';
import { boxHeadgear } from './hair';
import { personDims, type PersonDims, type PersonLook } from './look';
import { BOX, frustum, joint, part } from './parts';
import { GAITS, type PersonRig } from './walk';

/**
 * The skeleton every model shares (hips, knees, ankles, spine, shoulders, elbows) and the man on
 * it. A model only decides which shapes hang from it. Parts stay separate meshes with names, so
 * they can come apart. The woman is in women.ts, the others in others.ts.
 */
type Side = 'L' | 'R';

/** The shapes of one style, each relative to the joint it hangs from. */
interface Shapes {
  thigh(side: Side, len: number): THREE.Object3D[];
  shin(side: Side, len: number): THREE.Object3D[];
  foot(side: Side): THREE.Object3D[];
  upperArm(side: Side, len: number): THREE.Object3D[];
  forearm(side: Side, len: number): THREE.Object3D[];
  /** Relative to the ground (the `body` group). */
  pelvis(): THREE.Object3D[];
  /** Relative to the spine joint at the top of the legs. */
  torso(): THREE.Object3D[];
  /** Relative to the spine joint; `y` is the centre of the head. */
  head(y: number): THREE.Object3D[];
  /** How far the arms hang away from the body, in radians. */
  armSpread: number;
}

export function skeleton(look: PersonLook, d: PersonDims, shapes: Shapes): THREE.Group {
  const person = new THREE.Group();
  person.name = 'person';
  person.userData.look = look;
  const body = joint('body', 0, 0);
  const spine = joint('spine', 0, d.legH);
  const thighL = (d.legH - d.footH) / 2;
  const shinL = thighL;
  const upperL = d.armL * 0.52;
  const foreL = d.armL - upperL;

  const side = (s: Side, sx: number) => {
    const hip = joint(`hip${s}`, sx * Math.max(d.legW * 0.55, d.hipW * 0.27), d.legH);
    const knee = joint(`knee${s}`, 0, -thighL);
    const ankle = joint(`ankle${s}`, 0, -shinL);
    ankle.add(...shapes.foot(s));
    knee.add(...shapes.shin(s, shinL), ankle);
    hip.add(...shapes.thigh(s, thighL), knee);
    body.add(hip);

    const shoulder = joint(`shoulder${s}`, sx * (d.torsoW / 2 + d.armW * 0.45), d.torsoH - d.armW * 0.6);
    shoulder.rotation.z = sx * shapes.armSpread;
    const elbow = joint(`elbow${s}`, 0, -upperL);
    elbow.add(...shapes.forearm(s, foreL));
    shoulder.add(...shapes.upperArm(s, upperL), elbow);
    spine.add(shoulder);
    return { hip, knee, ankle, shoulder, elbow };
  };
  const l = side('L', -1);
  const r = side('R', 1);

  spine.add(...shapes.torso(), ...shapes.head(d.headY - d.legH));
  body.add(...shapes.pelvis(), spine);
  person.add(body);
  const rig: PersonRig = {
    body,
    spine,
    hipL: l.hip,
    hipR: r.hip,
    kneeL: l.knee,
    kneeR: r.knee,
    ankleL: l.ankle,
    ankleR: r.ankle,
    shoulderL: l.shoulder,
    shoulderR: r.shoulder,
    elbowL: l.elbow,
    elbowR: r.elbow,
    thigh: thighL,
    shin: shinL,
    gait: GAITS[look.style],
  };
  person.userData.rig = rig;
  return person;
}

const BELT = 0x241a14;

// --- The man ---------------------------------------------------------------------------------
// Angular and close to real proportions: tapered boxes, a chest wider than the waist, short
// sleeves, boots, a box head with a pixel face (face.ts), square hair and no ears.
export function jointed(look: PersonLook): THREE.Group {
  const d = personDims(look);
  const r = d.headR;
  return skeleton(look, d, {
    armSpread: 0.07,
    thigh: (s, len) => [part(`leg${s}`, frustum(1.35, 1.25), look.pants, 0, -len / 2, 0, d.legW * 0.85, len * 1.05, d.legW * 0.95)],
    shin: (s, len) => [part(`shin${s}`, frustum(1.35, 1.3), look.pants, 0, -len / 2, 0, d.legW * 0.66, len * 1.04, d.legW * 0.74)],
    foot: (s) => [part(`shoe${s}`, frustum(0.85, 0.7), look.shoes, 0, -d.footH / 2, -d.legW * 0.4, d.legW * 1.02, d.footH, d.legW * 1.8)],
    upperArm: (s, len) => [part(`arm${s}`, frustum(1.25), look.shirt, 0, -len / 2, 0, d.armW * 0.92, len * 1.06, d.armW * 0.92)],
    forearm: (s, len) => [
      part(`forearm${s}`, frustum(1.3), look.skin, 0, -len / 2, 0, d.armW * 0.62, len * 1.02, d.armW * 0.66),
      part(`hand${s}`, frustum(0.8), look.skin, 0, -len - d.handL / 2, 0, d.armW * 0.62, d.handL, d.armW * 0.95),
    ],
    pelvis: () => [part('hips', frustum(1.04), look.pants, 0, d.legH, 0, d.hipW, d.hipH * 1.3, d.torsoD * 0.9)],
    torso: () => [
      part('belt', BOX, BELT, 0, d.hipH * 0.75, 0, d.hipW * 1.05, d.hipH * 0.35, d.torsoD * 0.94),
      part('waist', frustum(1.08, 1.04), look.shirt, 0, d.torsoH * 0.28, 0, d.hipW * 0.98, d.torsoH * 0.46, d.torsoD * 0.88),
      part('torso', frustum(1.22, 0.92), look.shirt, 0, d.torsoH * 0.74, 0, d.torsoW * 0.82, d.torsoH * 0.52, d.torsoD * 1.08),
    ],
    head: (y) => {
      const g = new THREE.Group();
      const head = part('head', FACE_HEAD, look.skin, 0, y - r * 0.05, 0, r * 1.7, r * 1.9, r * 1.8);
      head.material = faceMaterial('man', look.skin);
      g.add(part('neck', BOX, look.skin, 0, d.torsoH + d.neckH / 2, 0, r * 0.85, d.neckH * 1.6, r * 0.85), head);
      g.add(boxHeadgear(look, r, y));
      return [g];
    },
  });
}
