import * as THREE from 'three';
import type { DetailSettings } from '../core/detail';
import { TOWN_SHADOW_LAYER } from '../core/layers';
import { ShockRipple, type Ripple } from './shockRipple';
import { AmbientOcclusion } from './ambientOcclusion';
import { patchSunShadows, placeSun, placeTownSun } from './shadows';

const SKY = 0xbfd8ee;
/** Where the sun shines from (a direction; its length does not matter). */
const SUN_OFFSET = new THREE.Vector3(30, 55, 20);
/**
 * Fewest frames between two drawings of the town shadow map. An explosion changes many buildings
 * and plants over a few frames, and those frames are slow already: draw it once they settle.
 */
const TOWN_REDRAW_FRAMES = 20;

/** The WebGL renderer, sky, fog and lights, set up for a detail level. */
/** A ripple nowhere near anything. */
const FAR_RIPPLE: Ripple = { x: 0, y: 0, z: 0, front: -1e6, push: 0, width: 1, light: 0 };

export class Renderer {
  readonly gl: THREE.WebGLRenderer;
  readonly sun = new THREE.DirectionalLight(0xfff4e0, 2.4);
  readonly hemi = new THREE.HemisphereLight(0xdcecff, 0x5d6b40, 1.1);
  /** Gives no light; carries the town shadow map, which the sun's shadow fades into (`shadows.ts`). */
  readonly townSun = new THREE.DirectionalLight(0xffffff, 0);
  /**
   * Goes up whenever something that casts a town shadow changes (set by the game). Without it the
   * town shadow map is drawn once.
   */
  townShadowVersion: () => number = () => 0;
  private detail: DetailSettings;
  /** Made when a detail level first asks for ambient occlusion. */
  private ao: AmbientOcclusion | null = null;
  /** A nuke's shockwave rippling through the picture this frame (`setRipple`), and the pass that does it. */
  private ripple: Ripple | null = null;
  private rippler: ShockRipple | null = null;
  /** The town shadow: the version it shows, frames since it was drawn, and whether its camera is fitted. */
  private town = { version: -1, frames: Infinity, fitted: false };

  constructor(
    canvas: HTMLCanvasElement,
    private readonly scene: THREE.Scene,
    detail: DetailSettings,
  ) {
    this.detail = detail;
    patchSunShadows();
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: detail.antialias, powerPreference: 'high-performance' });
    // three.js dropped PCFSoftShadowMap and switches to this one while drawing; asking for it
    // directly keeps the shaders compiled before and after that switch the same.
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    // Counted per frame, not per pass (the view model is a second pass).
    this.gl.info.autoReset = false;
    scene.background = new THREE.Color(SKY);
    scene.fog = new THREE.Fog(SKY, detail.viewDistance * 0.45, detail.viewDistance);
    // The sun first, then the town light: the shadow patch counts on that order.
    scene.add(this.sun, this.sun.target, this.townSun, this.townSun.target, this.hemi);
    this.townSun.shadow.autoUpdate = false;
    this.townSun.shadow.camera.layers.set(TOWN_SHADOW_LAYER);
    this.applyDetail(detail);
  }

  /** Where the sun shines from. */
  readonly sunDirection = SUN_OFFSET.clone().normalize();
  /** The lights' own strength, for `setGlow`. */
  private readonly lightBase = { sun: this.sun.intensity, hemi: this.hemi.intensity };

  /** Everything lit this many times brighter (a nuke's flash); 1 is as always. */
  setGlow(k: number): void {
    this.sun.intensity = this.lightBase.sun * k;
    this.hemi.intensity = this.lightBase.hemi * k;
  }

  applyDetail(detail: DetailSettings): void {
    const shadowsChanged = detail.shadows !== this.detail.shadows || detail.shadowMapSize !== this.detail.shadowMapSize || detail.townShadowMapSize !== this.detail.townShadowMapSize;
    this.detail = detail;
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, detail.maxPixelRatio));
    this.gl.shadowMap.enabled = detail.shadows;
    this.sun.castShadow = detail.shadows;
    const size = this.shadowMapSize;
    this.sun.shadow.mapSize.set(size, size);
    this.sun.shadow.radius = detail.shadowSoftness;
    const town = this.townShadowMapSize;
    this.townSun.castShadow = detail.shadows && town > 0;
    this.townSun.shadow.mapSize.set(town, town);
    for (const light of [this.sun, this.townSun])
      if (light.shadow.map) {
        light.shadow.map.dispose();
        light.shadow.map = null;
      }
    this.town = { version: -1, frames: Infinity, fitted: false };
    this.ao?.configure(detail.ambientOcclusion, detail.aoResolution, detail.antialias);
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

  /** The town shadow map's side in texels (0: none), capped like `shadowMapSize`. */
  get townShadowMapSize(): number {
    return Math.min(this.detail.townShadowMapSize, this.gl.capabilities.maxTextureSize);
  }

  /** Draws the town shadow map in this frame when what casts it changed, at most every `TOWN_REDRAW_FRAMES`. */
  private updateTownShadow(): void {
    if (!this.townSun.castShadow) return;
    const town = this.town;
    town.frames++;
    const version = this.townShadowVersion();
    if (version === town.version || town.frames < TOWN_REDRAW_FRAMES) return;
    if (!town.fitted) {
      // Fitted once: the town only loses things, and a camera that stays put keeps far shadows still.
      const casters = new THREE.Box3();
      this.scene.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && o.layers.isEnabled(TOWN_SHADOW_LAYER)) casters.union(new THREE.Box3().setFromObject(o));
      });
      if (casters.isEmpty()) return;
      placeTownSun(this.townSun, this.sunDirection, casters, this.townShadowMapSize);
      town.fitted = true;
    }
    this.townSun.shadow.needsUpdate = true;
    town.version = version;
    town.frames = 0;
  }

  /**
   * For tests: ambient occlusion's strength, and whether it is drawn. `strength` changes it until
   * the detail level changes (0 still draws through its passes, which must then look as without).
   */
  ambientOcclusion(strength?: number): { strength: number; active: boolean } {
    if (strength !== undefined) {
      this.detail = { ...this.detail, ambientOcclusion: Math.max(strength, 1e-6) };
      this.ao?.configure(strength, this.detail.aoResolution, this.detail.antialias);
    }
    return { strength: this.detail.ambientOcclusion, active: this.detail.ambientOcclusion > 0 };
  }

  /** For tests: the shadow maps' sizes, and how often and from which version the town map was drawn. */
  shadowState(): { near: { size: number; range: number }; town: { size: number; drawnVersion: number; version: number; texel: number; casters: number } } {
    const cam = this.townSun.shadow.camera;
    let casters = 0;
    this.scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && o.layers.isEnabled(TOWN_SHADOW_LAYER)) casters++;
    });
    return {
      near: { size: this.sun.castShadow ? this.shadowMapSize : 0, range: this.detail.shadowRange },
      town: {
        size: this.townSun.castShadow ? this.townShadowMapSize : 0,
        drawnVersion: this.town.version,
        version: this.townShadowVersion(),
        texel: this.town.fitted ? (cam.right - cam.left) / this.townShadowMapSize : 0,
        casters,
      },
    };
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

  /** A shockwave to ripple through the picture from now on, or null for none. */
  setRipple(r: Ripple | null): void {
    this.ripple = r;
  }

  /**
   * Draw the world, then `overlay` (the gun in your hands) on top of all of it. Shadows cover the
   * square around `focus`, moved ahead in the camera's direction when `ahead` (first person).
   */
  render(camera: THREE.Camera, focus: THREE.Vector3, overlay?: { scene: THREE.Scene; camera: THREE.Camera }, ahead = false): void {
    const forward = ahead ? camera.getWorldDirection(new THREE.Vector3()) : null;
    placeSun(this.sun, this.sunDirection, focus, forward, this.detail.shadowRange, this.shadowMapSize);
    this.updateTownShadow();
    this.gl.info.reset();
    // The first frame on a level with the ripple draws it once, far out of sight, so its shader
    // and target are ready before a blast needs them.
    const ripple = this.ripple ?? (this.rippler ? null : FAR_RIPPLE);
    if (ripple) {
      this.rippler ??= new ShockRipple();
      this.rippler.fit(this.gl, this.detail.antialias);
    }
    const out = ripple ? this.rippler!.target : null;
    let depth: THREE.Texture | null = null;
    if (this.detail.ambientOcclusion > 0) {
      if (!this.ao) {
        this.ao = new AmbientOcclusion(this.gl, this.scene, camera);
        this.ao.configure(this.detail.ambientOcclusion, this.detail.aoResolution, this.detail.antialias);
      }
      depth = this.ao.render(camera, out);
    } else {
      this.gl.setRenderTarget(out);
      this.gl.render(this.scene, camera);
      this.gl.setRenderTarget(null);
    }
    if (ripple) this.rippler!.render(this.gl, camera, ripple, depth);
    if (!overlay) return;
    this.gl.autoClear = false;
    this.gl.clearDepth();
    this.gl.render(overlay.scene, overlay.camera);
    this.gl.autoClear = true;
  }

  dispose(): void {
    this.ao?.dispose();
    this.rippler?.dispose();
    this.gl.dispose();
  }
}
