import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { patchShadowFade, placeSun } from '../../src/game/shadows';

const toSun = new THREE.Vector3(30, 55, 20).normalize();

describe('sun shadows', () => {
  it('fade out near the edge of the shadow camera (the three.js chunk still has the line we patch)', () => {
    patchShadowFade();
    patchShadowFade(); // once only
    expect(THREE.ShaderChunk.lights_fragment_begin).toContain('mix( getShadow( directionalShadowMap[ i ]');
    expect(THREE.ShaderChunk.lights_fragment_begin.match(/shadowEdgeFade/g)).toHaveLength(1);
    expect(THREE.ShaderChunk.lights_pars_begin).toContain('float shadowEdgeFade');
  });

  it('move in whole texels, so walking a little does not shift them', () => {
    const sun = new THREE.DirectionalLight();
    // Across the shadow map (sliding along the sun's own direction moves nothing on it).
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), toSun).normalize();
    const up = new THREE.Vector3().crossVectors(toSun, right);
    const at = (x: number) => {
      placeSun(sun, toSun, new THREE.Vector3(x, 0, 0), null, 80, 2048);
      return new THREE.Vector2(sun.target.position.dot(right), sun.target.position.dot(up));
    };
    const texel = 160 / 2048;
    expect(at(10).distanceTo(at(10 + texel * 0.2))).toBeLessThan(1e-9);
    expect(at(10).distanceTo(at(10 + texel * 3))).toBeGreaterThan(texel);
  });

  it('cover what lies ahead in first person, and reach high enough for towers', () => {
    const sun = new THREE.DirectionalLight();
    placeSun(sun, toSun, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1), 80, 2048);
    sun.updateMatrixWorld();
    sun.target.updateMatrixWorld();
    sun.shadow.updateMatrices(sun);
    const inShadowCamera = (p: THREE.Vector3) => {
      const c = p.clone().applyMatrix4(sun.shadow.matrix);
      return c.x > 0 && c.x < 1 && c.y > 0 && c.y < 1 && c.z > 0 && c.z < 1;
    };
    // 60 m ahead is well inside; so are you, and the top of a 70 m tower 40 m ahead.
    expect(inShadowCamera(new THREE.Vector3(0, 0, -60))).toBe(true);
    expect(inShadowCamera(new THREE.Vector3(0, 1.8, 0))).toBe(true);
    expect(inShadowCamera(new THREE.Vector3(0, 70, -40))).toBe(true);
    // 100 m behind you is not.
    expect(inShadowCamera(new THREE.Vector3(0, 0, 100))).toBe(false);
  });
});
