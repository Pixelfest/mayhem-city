import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { patchSunShadows, placeSun, placeTownSun } from '../../src/game/shadows';

const toSun = new THREE.Vector3(30, 55, 20).normalize();

describe('sun shadows', () => {
  it('fade from the near map into the town map (the three.js chunk still has the line we patch)', () => {
    patchSunShadows();
    patchSunShadows(); // once only
    const chunk = THREE.ShaderChunk.lights_fragment_begin;
    expect(chunk).toContain('float sunNear = sunFade < 1.0 ? getShadow( directionalShadowMap[ i ]');
    expect(chunk).toContain('getShadow( directionalShadowMap[ 1 ]');
    expect(chunk.match(/shadowEdgeFade/g)).toHaveLength(1);
    // The original line is gone: no light is darkened twice.
    expect(chunk).not.toContain('directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap');
    expect(THREE.ShaderChunk.lights_pars_begin).toContain('float shadowEdgeFade');
  });

  it('the town map covers every caster, tallest tops included, with biases in metres', () => {
    const light = new THREE.DirectionalLight();
    const casters = new THREE.Box3(new THREE.Vector3(-600, 0, -400), new THREE.Vector3(700, 90, 500));
    placeTownSun(light, toSun, casters, 4096);
    light.shadow.updateMatrices(light);
    for (let k = 0; k < 8; k++) {
      const p = new THREE.Vector3(k & 1 ? casters.max.x : casters.min.x, k & 2 ? casters.max.y : casters.min.y, k & 4 ? casters.max.z : casters.min.z);
      const c = p.applyMatrix4(light.shadow.matrix);
      for (const v of [c.x, c.y, c.z]) {
        expect(v).toBeGreaterThan(0);
        expect(v).toBeLessThan(1);
      }
    }
    // One texel is well under a metre here, and so are both biases.
    const cam = light.shadow.camera;
    const texel = (cam.right - cam.left) / 4096;
    expect(texel).toBeLessThan(0.5);
    expect(light.shadow.normalBias).toBeCloseTo(texel, 6);
    expect(-light.shadow.bias * (cam.far - cam.near)).toBeCloseTo(texel, 6);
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
