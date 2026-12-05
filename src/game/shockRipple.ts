/**
 * A nuke's shockwave seen running through the town: while it runs, the picture is drawn into a
 * render target first, and one pass over the screen works out from the depth where in the world
 * each pixel is. Within a band around the wave front (a circle round ground zero), it shows what
 * lies a little further in or out instead, so the ground and everything on it ripples outward, a
 * little lighter there. Then three.js' tone mapping and colour space, as when drawing straight to
 * the screen. Off on detail levels without `shockRipple`, and whenever no wave runs.
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/** Where the wave is now: ground zero, how far out the front is (m), and how it looks there. */
export interface Ripple {
  x: number;
  y: number;
  z: number;
  front: number;
  /** How far (m) things are pushed, how wide the band is (m), how much lighter. */
  push: number;
  width: number;
  light: number;
}

const MATERIAL = new THREE.ShaderMaterial({
  name: 'ShockRipple',
  uniforms: {
    tColor: { value: null },
    tDepth: { value: null },
    projectionInverse: { value: new THREE.Matrix4() },
    cameraWorld: { value: new THREE.Matrix4() },
    viewProjection: { value: new THREE.Matrix4() },
    origin: { value: new THREE.Vector3() },
    front: { value: 0 },
    push: { value: 1 },
    width: { value: 8 },
    light: { value: 0.1 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tColor;
    uniform sampler2D tDepth;
    uniform mat4 projectionInverse;
    uniform mat4 cameraWorld;
    uniform mat4 viewProjection;
    uniform vec3 origin;
    uniform float front;
    uniform float push;
    uniform float width;
    uniform float light;
    varying vec2 vUv;
    void main() {
      vec2 uv = vUv;
      float lit = 0.0;
      float depth = texture2D(tDepth, vUv).x;
      if (depth < 0.99999) {
        // Back into the world (works for both kinds of camera).
        vec4 view = projectionInverse * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
        view /= view.w;
        vec3 world = (cameraWorld * view).xyz;
        vec2 out2 = world.xz - origin.xz;
        float d = length(out2);
        float x = (d - front) / width;
        if (abs(x) < 2.5 && d > 0.001) {
          // A short wave packet: pushed out ahead of the front, pulled in behind it, and up.
          float wave = sin(x * 3.14159) * exp(-x * x * 1.5);
          vec3 from = world - vec3(out2.x / d, 0.0, out2.y / d) * push * wave - vec3(0.0, push * 0.5 * wave, 0.0);
          vec4 clip = viewProjection * vec4(from, 1.0);
          uv = clamp(clip.xy / clip.w * 0.5 + 0.5, 0.0, 1.0);
          lit = light * exp(-x * x * 3.0);
        }
      }
      vec4 color = texture2D(tColor, uv);
      gl_FragColor = vec4(color.rgb * (1.0 + lit), color.a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  depthTest: false,
  depthWrite: false,
});

export class ShockRipple {
  /** The picture is drawn here first (with its depth). */
  readonly target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(1, 1) });
  private readonly quad = new FullScreenQuad(MATERIAL);

  /** Make the target as big as the screen, smoothed or not. */
  fit(gl: THREE.WebGLRenderer, antialias: boolean): void {
    const size = gl.getDrawingBufferSize(new THREE.Vector2());
    const samples = antialias ? 4 : 0;
    if (this.target.samples !== samples) {
      this.target.samples = samples;
      this.target.dispose();
    }
    if (this.target.width !== size.x || this.target.height !== size.y) this.target.setSize(size.x, size.y);
  }

  /** Put what was drawn into `target` (or, with `depth`, the colour of `target` and that depth) on the screen, rippled. */
  render(gl: THREE.WebGLRenderer, camera: THREE.Camera, r: Ripple, depth: THREE.Texture | null = null): void {
    const u = MATERIAL.uniforms;
    camera.updateMatrixWorld();
    u.tColor.value = this.target.texture;
    u.tDepth.value = depth ?? this.target.depthTexture;
    u.projectionInverse.value.copy((camera as THREE.PerspectiveCamera).projectionMatrixInverse);
    u.cameraWorld.value.copy(camera.matrixWorld);
    u.viewProjection.value.multiplyMatrices((camera as THREE.PerspectiveCamera).projectionMatrix, camera.matrixWorldInverse);
    u.origin.value.set(r.x, r.y, r.z);
    u.front.value = r.front;
    u.push.value = r.push;
    u.width.value = r.width;
    u.light.value = r.light;
    gl.setRenderTarget(null);
    this.quad.render(gl);
  }

  dispose(): void {
    this.target.dispose();
    this.quad.dispose();
  }
}
