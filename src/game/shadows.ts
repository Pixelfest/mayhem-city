/**
 * Sun shadows: one shadow map over a square of `DETAIL.shadowRange` around what you look at.
 * Three things keep them from popping:
 * - the square lies ahead of you in first person, so what you see is covered;
 * - it moves in whole shadow-map texels, so shadows do not crawl as you move;
 * - shadows fade out towards its edge (a patch of three.js' light chunk), so nothing switches on
 *   at a line.
 * The sun stands far enough away that the tallest building is inside the shadow camera.
 */
import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);
/** Where across the square (0 middle, 1 edge) shadows start to fade, and where they are gone. */
export const SHADOW_FADE = [0.7, 0.97] as const;
/** How far ahead of you the square's middle lies in first person, as a share of its half side. */
const AHEAD = 0.6;
/** Room above the ground for the tallest thing that casts a shadow (m). */
const HEADROOM = 250;
/**
 * How far shadows are pulled back towards the sun (depth bias) and off the surface they fall on
 * (normal bias), in shadow-map texels. Both are set in metres from the texel size, so they do not
 * grow with the shadow camera's depth range: a fixed depth bias did, and left a gap of up to half a
 * metre under every roof edge.
 */
const DEPTH_BIAS_TEXELS = 1;
const NORMAL_BIAS_TEXELS = 1;

const FADE_FUNCTION = `
float shadowEdgeFade( vec4 shadowCoord ) {
	vec2 d = abs( shadowCoord.xy / shadowCoord.w * 2.0 - 1.0 );
	return smoothstep( ${SHADOW_FADE[0].toFixed(2)}, ${SHADOW_FADE[1].toFixed(2)}, max( d.x, d.y ) );
}
`;
const SHADOW_CALL = /getShadow\( directionalShadowMap\[ i \],[^;]*?vDirectionalShadowCoord\[ i \] \)/;

let patched = false;
/** Makes directional shadows fade out near the edge of the shadow camera. Once, before anything compiles. */
export function patchShadowFade(): void {
  if (patched) return;
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  const call = chunk.match(SHADOW_CALL);
  // A three.js update that moves this line must fail loudly, not quietly drop the fade.
  if (!call) throw new Error('shadows.ts: the directional shadow line in lights_fragment_begin has changed');
  THREE.ShaderChunk.lights_fragment_begin = chunk.replace(SHADOW_CALL, `mix( ${call[0]}, 1.0, shadowEdgeFade( vDirectionalShadowCoord[ i ] ) )`);
  THREE.ShaderChunk.lights_pars_begin = FADE_FUNCTION + THREE.ShaderChunk.lights_pars_begin;
  patched = true;
}

/**
 * Puts the sun and its shadow camera over the square around `focus` (shifted along `forward` when
 * given), snapped to whole texels. `toSun` points from the ground towards the sun.
 */
export function placeSun(sun: THREE.DirectionalLight, toSun: THREE.Vector3, focus: THREE.Vector3, forward: THREE.Vector3 | null, range: number, mapSize: number): void {
  const centre = focus.clone().setY(0);
  if (forward) {
    const flat = forward.clone().setY(0);
    if (flat.lengthSq() > 1e-6) centre.addScaledVector(flat.normalize(), range * AHEAD);
  }
  // The shadow camera's own axes (what lookAt gives a camera looking down -toSun with y up).
  const right = new THREE.Vector3().crossVectors(UP, toSun).normalize();
  const up = new THREE.Vector3().crossVectors(toSun, right);
  const texel = (2 * range) / mapSize;
  const snap = (v: number) => Math.round(v / texel) * texel;
  const target = new THREE.Vector3()
    .addScaledVector(right, snap(centre.dot(right)))
    .addScaledVector(up, snap(centre.dot(up)))
    .addScaledVector(toSun, centre.dot(toSun));
  const distance = range + HEADROOM;
  sun.target.position.copy(target);
  sun.position.copy(target).addScaledVector(toSun, distance);
  const cam = sun.shadow.camera;
  if (cam.right !== range || cam.far !== distance + range * 2) {
    cam.left = -range;
    cam.right = range;
    cam.top = range;
    cam.bottom = -range;
    cam.near = 1;
    cam.far = distance + range * 2;
    cam.updateProjectionMatrix();
  }
  // three.js adds `bias` to the depth stored in the map, which runs 0..1 from near to far.
  sun.shadow.bias = -(texel * DEPTH_BIAS_TEXELS) / (cam.far - cam.near);
  sun.shadow.normalBias = texel * NORMAL_BIAS_TEXELS;
}
