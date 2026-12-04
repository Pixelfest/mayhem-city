/**
 * Sun shadows: two shadow maps for the one sun.
 * - The near map: sharp, over a square of `DETAIL.shadowRange` around what you look at, of
 *   everything. It lies ahead of you in first person, and moves in whole shadow-map texels, so
 *   shadows do not crawl as you move. The sun stands far enough away that the tallest building is
 *   inside its shadow camera.
 * - The town map (`DETAIL.townShadowMapSize`): coarse, over the whole town, of buildings and plants
 *   only (`TOWN_SHADOW_LAYER`). A second directional light that gives no light carries it; it is
 *   drawn again only when a building or plant changes.
 * Towards the near square's edge its shadows fade into the town map's (a patch of three.js' light
 * chunk), so nothing switches at a line and the far town still has shadows.
 */
import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);
/** Where across the near square (0 middle, 1 edge) it starts to fade into the town map, and where that is done. */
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

/** Shadow-map texels of room around the town's buildings and plants in the town map. */
const TOWN_MARGIN_TEXELS = 4;

const FADE_FUNCTION = `
float shadowEdgeFade( vec4 shadowCoord ) {
	vec2 d = abs( shadowCoord.xy / shadowCoord.w * 2.0 - 1.0 );
	return smoothstep( ${SHADOW_FADE[0].toFixed(2)}, ${SHADOW_FADE[1].toFixed(2)}, max( d.x, d.y ) );
}
`;
/** The line in three.js' directional light loop that darkens a light by its shadow map. */
const SHADOW_LINE = /directLight\.color \*= \( directLight\.visible && receiveShadow \) \? (getShadow\( directionalShadowMap\[ i \],[^;]*?vDirectionalShadowCoord\[ i \] \)) : 1\.0;/;

/** The town map's lookup: the second directional light's shadow (the sun is the first). */
const TOWN_SHADOW = 'getShadow( directionalShadowMap[ 1 ], directionalLightShadows[ 1 ].shadowMapSize, directionalLightShadows[ 1 ].shadowIntensity, directionalLightShadows[ 1 ].shadowBias, directionalLightShadows[ 1 ].shadowRadius, vDirectionalShadowCoord[ 1 ] )';

/**
 * The sun (light 0) takes its near shadow, fading into the town shadow (light 1, when there is one)
 * towards the near square's edge. Light 1 gives no light, so it needs no shadow of its own.
 */
function sunShadowLines(near: string): string {
  return `
		#if ( UNROLLED_LOOP_INDEX == 0 )
		if ( directLight.visible && receiveShadow ) {
			float sunFade = shadowEdgeFade( vDirectionalShadowCoord[ i ] );
			float sunNear = sunFade < 1.0 ? ${near} : 1.0;
			#if NUM_DIR_LIGHT_SHADOWS > 1
			float sunFar = sunFade > 0.0 ? ${TOWN_SHADOW} : 1.0;
			#else
			float sunFar = 1.0;
			#endif
			directLight.color *= mix( sunNear, sunFar, sunFade );
		}
		#endif`;
}

let patched = false;
/**
 * Patches three.js' light chunks for the two sun shadow maps. Once, before anything compiles.
 * The sun must be the first shadow-casting directional light in the scene and the town light the
 * second (three.js puts shadow casters first and keeps the scene's order otherwise).
 */
export function patchSunShadows(): void {
  if (patched) return;
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  const line = chunk.match(SHADOW_LINE);
  // A three.js update that changes this line must fail loudly, not quietly drop the shadows.
  if (!line) throw new Error('shadows.ts: the directional shadow line in lights_fragment_begin has changed');
  THREE.ShaderChunk.lights_fragment_begin = chunk.replace(SHADOW_LINE, sunShadowLines(line[1]));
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

/**
 * Puts the town light's shadow camera over the box of everything that casts a town shadow, seen
 * from the sun, with both biases in metres from its texel size (as `placeSun`).
 */
export function placeTownSun(light: THREE.DirectionalLight, toSun: THREE.Vector3, casters: THREE.Box3, mapSize: number): void {
  const right = new THREE.Vector3().crossVectors(UP, toSun).normalize();
  const up = new THREE.Vector3().crossVectors(toSun, right);
  // The box's corners along the shadow camera's axes.
  const lo = new THREE.Vector3(Infinity, Infinity, Infinity);
  const hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  const corner = new THREE.Vector3();
  for (let k = 0; k < 8; k++) {
    corner.set(k & 1 ? casters.max.x : casters.min.x, k & 2 ? casters.max.y : casters.min.y, k & 4 ? casters.max.z : casters.min.z);
    const a = new THREE.Vector3(corner.dot(right), corner.dot(up), corner.dot(toSun));
    lo.min(a);
    hi.max(a);
  }
  const half = Math.max(hi.x - lo.x, hi.y - lo.y) / 2;
  const texel = (2 * half) / (mapSize - 2 * TOWN_MARGIN_TEXELS);
  const side = half + TOWN_MARGIN_TEXELS * texel;
  const target = new THREE.Vector3()
    .addScaledVector(right, (lo.x + hi.x) / 2)
    .addScaledVector(up, (lo.y + hi.y) / 2)
    .addScaledVector(toSun, lo.z);
  const distance = hi.z - lo.z + 1;
  light.target.position.copy(target);
  light.position.copy(target).addScaledVector(toSun, distance);
  light.target.updateMatrixWorld();
  light.updateMatrixWorld();
  const cam = light.shadow.camera;
  cam.left = cam.bottom = -side;
  cam.right = cam.top = side;
  cam.near = 0.5;
  cam.far = distance + 1;
  cam.updateProjectionMatrix();
  light.shadow.bias = -(texel * DEPTH_BIAS_TEXELS) / (cam.far - cam.near);
  light.shadow.normalBias = texel * NORMAL_BIAS_TEXELS;
}
