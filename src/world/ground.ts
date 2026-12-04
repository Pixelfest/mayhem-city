import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { GameModule } from '../core/module';
import type { World } from '../core/world';

const GRASS = new THREE.Color(0x7da453);
const GRID = new THREE.Color(0x2f4a22);
const WALL_HEIGHT = 6;

/**
 * The ground: grass to the horizon. One square of two triangles follows the camera and reaches past
 * its far plane, where the fog has already turned everything sky-coloured, so it never shows an
 * edge. The shader gives it the look of flat triangles in slightly different greens (4 m cells, cut
 * on the diagonal, shaded by a hash of where they lie) and the 1 m grid, both fixed to the world.
 * Physics: a slab under the field and invisible walls at its edges.
 */
export class GroundModule implements GameModule {
  readonly id = 'ground';
  readonly group = new THREE.Group();
  private readonly uniforms = { gridOpacity: { value: 0.18 } };
  /** The 1 m grid, drawn by the ground's shader. */
  readonly grid = {
    uniforms: this.uniforms,
    get visible(): boolean {
      return this.uniforms.gridOpacity.value > 0;
    },
    set visible(on: boolean) {
      this.uniforms.gridOpacity.value = on ? 0.18 : 0;
    },
  };

  init(world: World): void {
    const size = world.city.ground.size;
    const geo = new THREE.PlaneGeometry(2, 2);
    geo.rotateX(-Math.PI / 2);
    const material = new THREE.MeshStandardMaterial({ color: GRASS, roughness: 1 });
    const seed = (world.seed % 997) + 0.5;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.gridOpacity = this.uniforms.gridOpacity;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vGround;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvGround = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vGround;
uniform float gridOpacity;
float groundHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7)) + ${seed.toFixed(1)}) * 43758.5453); }`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
{
  vec2 cell = floor(vGround.xz / 4.0);
  vec2 f = fract(vGround.xz / 4.0);
  vec2 tri = cell * 2.0 + vec2(step(f.y, f.x), 0.0);
  float l = groundHash(tri) * 2.0 - 1.0;
  float h = groundHash(tri + 17.0) * 2.0 - 1.0;
  diffuseColor.rgb *= 1.0 + l * 0.09;
  diffuseColor.rgb += vec3(-h, h, -h) * 0.012;
  vec2 g = abs(fract(vGround.xz - 0.5) - 0.5) / fwidth(vGround.xz);
  float line = 1.0 - min(min(g.x, g.y), 1.0);
  float fade = 1.0 - smoothstep(40.0, 120.0, length(vGround.xz - cameraPosition.xz));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(${GRID.r.toFixed(3)}, ${GRID.g.toFixed(3)}, ${GRID.b.toFixed(3)}), line * gridOpacity * fade);
}`,
        );
    };
    const ground = new THREE.Mesh(geo, material);
    ground.name = 'ground';
    ground.receiveShadow = true;
    ground.frustumCulled = false;
    ground.matrixAutoUpdate = false;
    ground.onBeforeRender = (_r, _s, camera) => {
      const far = (camera as THREE.PerspectiveCamera).far ?? 1000;
      const reach = Math.max(far * 1.5, size);
      const step = 64;
      ground.position.set(Math.round(camera.position.x / step) * step, 0, Math.round(camera.position.z / step) * step);
      ground.scale.set(reach, 1, reach);
      ground.updateMatrix();
      ground.matrixWorld.copy(ground.matrix);
    };
    this.group.add(ground);
    world.scene.add(this.group);

    // Physics: a thick slab with its top at y = 0, and walls so nothing leaves the field.
    const half = size / 2;
    const body = world.physics.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    world.physics.createCollider(RAPIER.ColliderDesc.cuboid(half, 1, half).setTranslation(0, -1, 0), body);
    const t = 0.5;
    const walls: [number, number, number, number][] = [
      [0, -half - t, half + t, t],
      [0, half + t, half + t, t],
      [-half - t, 0, t, half + t],
      [half + t, 0, t, half + t],
    ];
    for (const [x, z, hx, hz] of walls)
      world.physics.createCollider(RAPIER.ColliderDesc.cuboid(hx, WALL_HEIGHT / 2, hz).setTranslation(x, WALL_HEIGHT / 2, z), body);
  }

  dispose(world: World): void {
    world.scene.remove(this.group);
  }
}
