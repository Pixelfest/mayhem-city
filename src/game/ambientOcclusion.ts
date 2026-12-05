/**
 * Ambient occlusion: corners, the foot of a wall, the ground under a car or a person get a little
 * darker, worked out on the graphics card from the depth of what was drawn (three.js' GTAO, with
 * normals rebuilt from depth, so the scene is drawn only once).
 *
 * The scene is drawn into a render target (multisampled when the detail level smooths edges), the
 * occlusion is worked out at `DETAIL.aoResolution` of its size, and one last pass puts the two
 * together on the screen: AO fades out as the fog comes in, so the far haze stays even, then
 * three.js' tone mapping and colour space, as when drawing straight to the screen.
 */
import * as THREE from 'three';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/** How far around a point (m) other surfaces darken it: a street corner, not a whole street. */
const RADIUS = 1.5;
/** How fast that reach tapers off (1: evenly). */
const DISTANCE_EXPONENT = 1.5;
/** How thick (m) GTAO takes a surface in front of another to be, so thin things don't darken far behind them. */
const THICKNESS = 1.5;
/** Overall darkening factor of the GTAO shader; `DETAIL.ambientOcclusion` sets how much of it is shown. */
const SCALE = 1.2;
/**
 * Samples per pixel for the occlusion and for smoothing it out. 8 and 8 cost about 2.5 ms of
 * graphics card time at high (1536 × 1152); the default 16 and 16 about 4.5 ms, for a look hard to
 * tell apart.
 */
const SAMPLES = 8;
const DENOISE_SAMPLES = 8;
/** How far (in AO pixels) the smoothing reaches, and in how many rings. */
const DENOISE_RADIUS = 8;
const DENOISE_RINGS = 2;

const COMPOSE = new THREE.ShaderMaterial({
  name: 'AmbientOcclusionCompose',
  uniforms: {
    tColor: { value: null },
    tAO: { value: null },
    tDepth: { value: null },
    strength: { value: 1 },
    cameraNear: { value: 0.1 },
    cameraFar: { value: 1000 },
    fogNear: { value: 0 },
    fogFar: { value: 1 },
  },
  defines: { PERSPECTIVE_CAMERA: 1 },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4( position.xy, 0.0, 1.0 );
    }`,
  fragmentShader: /* glsl */ `
    #include <packing>
    uniform sampler2D tColor;
    uniform sampler2D tAO;
    uniform sampler2D tDepth;
    uniform float strength;
    uniform float cameraNear;
    uniform float cameraFar;
    uniform float fogNear;
    uniform float fogFar;
    varying vec2 vUv;
    void main() {
      vec4 color = texture2D( tColor, vUv );
      float depth = texture2D( tDepth, vUv ).x;
      #if PERSPECTIVE_CAMERA == 1
        float distance = - perspectiveDepthToViewZ( depth, cameraNear, cameraFar );
      #else
        float distance = - orthographicDepthToViewZ( depth, cameraNear, cameraFar );
      #endif
      // The same fog as the scene's (three.js' linear fog), so AO is gone where the haze is thick.
      float clear = 1.0 - smoothstep( fogNear, fogFar, distance );
      float ao = texture2D( tAO, vUv ).r;
      color.rgb *= mix( 1.0, ao, strength * clear );
      gl_FragColor = color;
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  depthTest: false,
  depthWrite: false,
});

export class AmbientOcclusion {
  private readonly target: THREE.WebGLRenderTarget;
  private readonly gtao: GTAOPass;
  private readonly quad = new FullScreenQuad(COMPOSE);
  private readonly size = new THREE.Vector2();
  private camera: THREE.Camera;
  private scale = 0.5;

  constructor(
    private readonly gl: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    camera: THREE.Camera,
  ) {
    this.camera = camera;
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(1, 1) });
    this.gtao = new GTAOPass(scene, camera, 1, 1);
    this.gtao.output = GTAOPass.OUTPUT.Off; // only the occlusion; COMPOSE puts it on the picture
    this.gtao.setGBuffer(this.target.depthTexture!);
    this.gtao.updateGtaoMaterial({ radius: RADIUS, distanceExponent: DISTANCE_EXPONENT, thickness: THICKNESS, scale: SCALE, samples: SAMPLES });
    this.gtao.updatePdMaterial({ radius: DENOISE_RADIUS, rings: DENOISE_RINGS, samples: DENOISE_SAMPLES });
  }

  /** Strength (0…1), how much of the screen's resolution the occlusion is worked out at, and edge smoothing. */
  configure(strength: number, resolution: number, antialias: boolean): void {
    COMPOSE.uniforms.strength.value = strength;
    this.scale = resolution;
    const samples = antialias ? 4 : 0;
    if (this.target.samples !== samples) {
      this.target.samples = samples;
      this.target.dispose(); // made again, with the new sample count, when next drawn into
    }
    this.size.set(0, 0); // set the sizes again on the next frame
  }

  /**
   * Draws `scene` from `camera` with ambient occlusion onto the screen, or into `out` (then without
   * tone mapping and colour space: whoever puts `out` on the screen does that). Returns the depth.
   */
  render(camera: THREE.Camera, out: THREE.WebGLRenderTarget | null = null): THREE.Texture {
    const gl = this.gl;
    const size = gl.getDrawingBufferSize(new THREE.Vector2());
    if (!size.equals(this.size)) {
      this.size.copy(size);
      this.target.setSize(size.x, size.y);
      this.gtao.setSize(Math.max(1, Math.round(size.x * this.scale)), Math.max(1, Math.round(size.y * this.scale)));
    }
    if (camera !== this.camera) this.useCamera(camera);
    gl.setRenderTarget(this.target);
    gl.render(this.scene, camera);
    this.gtao.render(gl, this.target, this.target, 0, false);

    const u = COMPOSE.uniforms;
    const cam = camera as THREE.PerspectiveCamera | THREE.OrthographicCamera;
    const fog = this.scene.fog as THREE.Fog;
    u.tColor.value = this.target.texture;
    u.tDepth.value = this.target.depthTexture;
    u.tAO.value = this.gtao.pdRenderTarget.texture;
    u.cameraNear.value = cam.near;
    u.cameraFar.value = cam.far;
    u.fogNear.value = fog.near;
    u.fogFar.value = fog.far;
    gl.setRenderTarget(out);
    this.quad.render(gl);
    gl.setRenderTarget(null);
    return this.target.depthTexture!;
  }

  /** The top view can switch between a perspective and an orthographic camera. */
  private useCamera(camera: THREE.Camera): void {
    this.camera = camera;
    this.gtao.camera = camera;
    const perspective = (camera as THREE.PerspectiveCamera).isPerspectiveCamera ? 1 : 0;
    for (const m of [this.gtao.gtaoMaterial, this.gtao.pdMaterial, COMPOSE]) {
      m.defines.PERSPECTIVE_CAMERA = perspective;
      m.needsUpdate = true;
    }
    this.size.set(0, 0); // GTAO takes the projection from the camera when sized
  }

  dispose(): void {
    this.target.dispose();
    this.gtao.dispose();
    this.quad.dispose();
  }
}
