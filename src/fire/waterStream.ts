import * as THREE from 'three';
import { PALETTE } from '../world/palette';
import type { FIRE_SETTINGS } from './settings';

export class WaterStream {
  private readonly group = new THREE.Group();
  private readonly material = new THREE.MeshBasicMaterial({ color: PALETTE.waterStream, transparent: true, opacity: 0.78 });
  private readonly stream = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 6), this.material);
  private readonly dropGeometry = new THREE.OctahedronGeometry(1);
  private readonly droplets = Array.from({ length: 6 }, () => new THREE.Mesh(this.dropGeometry, this.material));
  private readonly axis = new THREE.Vector3();
  private age = 0;

  constructor(scene: THREE.Scene) {
    this.group.name = 'fire-engine-water';
    this.group.add(this.stream, ...this.droplets);
    scene.add(this.group);
    this.hide();
  }

  draw(from: THREE.Vector3, to: THREE.Vector3, splash: boolean, dt: number, settings: typeof FIRE_SETTINGS.response): void {
    this.group.visible = true;
    const length = this.axis.subVectors(to, from).length();
    if (length <= 0) return this.hide();
    this.stream.position.copy(from).lerp(to, 0.5);
    this.stream.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, this.axis.normalize());
    this.stream.scale.set(settings.streamRadius, length, settings.streamRadius);
    this.age += dt;
    for (const [i, droplet] of this.droplets.entries()) {
      droplet.visible = splash;
      const turn = i * Math.PI * 2 / this.droplets.length;
      const t = (this.age * settings.splashRate + i / this.droplets.length) % 1;
      const spread = t * settings.splashRadius;
      droplet.position.copy(to).addScaledVector(this.axis, -spread);
      droplet.position.x += Math.cos(turn) * spread;
      droplet.position.z += Math.sin(turn) * spread;
      droplet.position.y += Math.sin(t * Math.PI) * settings.splashRadius;
      droplet.scale.setScalar(settings.dropletSize * (1 - t));
    }
  }

  hide(): void {
    this.group.visible = false;
  }

  dispose(): void {
    this.group.removeFromParent();
    this.stream.geometry.dispose();
    this.dropGeometry.dispose();
    this.material.dispose();
  }
}
