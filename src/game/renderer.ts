import * as THREE from 'three';
import type { DetailSettings } from '../core/detail';
import { patchShadowFade, placeSun } from './shadows';

const SKY = 0xbfd8ee;
/** Where the sun shines from (a direction; its length does not matter). */
const SUN_OFFSET = new THREE.Vector3(30, 55, 20);

/** The WebGL renderer, sky, fog and lights, set up for a detail level. */
export class Renderer {
  readonly gl: THREE.WebGLRenderer;
  readonly sun = new THREE.DirectionalLight(0xfff4e0, 2.4);
  readonly hemi = new THREE.HemisphereLight(0xdcecff, 0x5d6b40, 1.1);
  private detail: DetailSettings;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly scene: THREE.Scene,
    detail: DetailSettings,
  ) {
    this.detail = detail;
    patchShadowFade();
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: detail.antialias, powerPreference: 'high-performance' });
    // three.js dropped PCFSoftShadowMap and switches to this one while drawing; asking for it
    // directly keeps the shaders compiled before and after that switch the same.
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    // Counted per frame, not per pass (the view model is a second pass).
    this.gl.info.autoReset = false;
    scene.background = new THREE.Color(SKY);
    scene.fog = new THREE.Fog(SKY, detail.viewDistance * 0.45, detail.viewDistance);
    scene.add(this.sun, this.sun.target, this.hemi);
    this.applyDetail(detail);
  }

  /** Where the sun shines from. */
  readonly sunDirection = SUN_OFFSET.clone().normalize();

  applyDetail(detail: DetailSettings): void {
    const shadowsChanged = detail.shadows !== this.detail.shadows || detail.shadowMapSize !== this.detail.shadowMapSize;
    this.detail = detail;
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, detail.maxPixelRatio));
    this.gl.shadowMap.enabled = detail.shadows;
    this.sun.castShadow = detail.shadows;
    const size = this.shadowMapSize;
    this.sun.shadow.mapSize.set(size, size);
    this.sun.shadow.radius = detail.shadowSoftness;
    if (this.sun.shadow.map) {
      this.sun.shadow.map.dispose();
      this.sun.shadow.map = null;
    }
    const fog = this.scene.fog as THREE.Fog;
    fog.near = detail.viewDistance * 0.45;
    fog.far = detail.viewDistance;
    if (shadowsChanged)
      this.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material;
        if (m) for (const x of Array.isArray(m) ? m : [m]) x.needsUpdate = true;
      });
  }

  /** The shadow map's side in texels: the detail level's, or less where the graphics card can't. */
  get shadowMapSize(): number {
    return Math.min(this.detail.shadowMapSize, this.gl.capabilities.maxTextureSize);
  }

  resize(width: number, height: number): void {
    this.gl.setSize(width, height, false);
  }

  /**
   * Fog and the camera's near and far planes for this frame, with the haze starting `haze` metres
   * further out. Call before anything asks the camera what it sees.
   */
  prepare(camera: THREE.Camera, haze = 0): void {
    const fog = this.scene.fog as THREE.Fog;
    fog.near = this.detail.viewDistance * 0.45 + haze;
    fog.far = this.detail.viewDistance + haze;
    if (camera instanceof THREE.PerspectiveCamera) {
      // Seen from above, a further near plane keeps road surfaces from flickering into each other.
      const near = Math.max(0.1, haze / 20);
      const far = this.detail.viewDistance * 1.2 + haze;
      if (camera.near !== near || camera.far !== far) {
        camera.near = near;
        camera.far = far;
        camera.updateProjectionMatrix();
      }
    }
  }

  /**
   * Draw the world, then `overlay` (the gun in your hands) on top of all of it. Shadows cover the
   * square around `focus`, moved ahead in the camera's direction when `ahead` (first person).
   */
  render(camera: THREE.Camera, focus: THREE.Vector3, overlay?: { scene: THREE.Scene; camera: THREE.Camera }, ahead = false): void {
    const forward = ahead ? camera.getWorldDirection(new THREE.Vector3()) : null;
    placeSun(this.sun, this.sunDirection, focus, forward, this.detail.shadowRange, this.shadowMapSize);
    this.gl.info.reset();
    this.gl.render(this.scene, camera);
    if (!overlay) return;
    this.gl.autoClear = false;
    this.gl.clearDepth();
    this.gl.render(overlay.scene, overlay.camera);
    this.gl.autoClear = true;
  }

  dispose(): void {
    this.gl.dispose();
  }
}
