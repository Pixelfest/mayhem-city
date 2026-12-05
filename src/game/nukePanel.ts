/**
 * The nuke panel in the top view (page side): pick a yield, see how far it reaches, then point at
 * the ground: rings show what it will flatten and how far the damage goes, wherever the mouse is.
 * A click drops it; the countdown runs in game time (the module's), and can be stopped. Also the
 * white of the flash over the whole screen.
 */
import * as THREE from 'three';
import type { NukeEffects } from '../nuke/effects';
import type { NukeSettings } from '../nuke/settings';
import { PALETTE } from '../world/palette';

export interface NukeControls {
  effects(kt: number): NukeEffects;
  drop(x: number, z: number, kt: number): void;
  cancel(): void;
}

/** What the panel shows each frame. */
export interface NukeView {
  top: boolean;
  /** The bomb counting down: where, its yield, seconds to go. */
  countdown: { x: number; z: number; kt: number; left: number } | null;
  /** The point on the ground under the mouse, if any. */
  pointer: THREE.Vector3 | null;
  /** How white the screen is (the flash), 0…1. */
  flash: number;
}

/** A palette colour for CSS. */
const css = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

/** Slider steps between the least and the most yield (log scale). */
const STEPS = 1000;

export class NukePanel {
  /** Waiting for a click on the ground. */
  picking = false;
  private open = false;
  private kt: number;
  private readonly button: HTMLButtonElement;
  private readonly panel: HTMLDivElement;
  private readonly slider: HTMLInputElement;
  private readonly yieldText: HTMLSpanElement;
  private readonly radii: HTMLDivElement;
  private readonly pick: HTMLButtonElement;
  private readonly hint: HTMLDivElement;
  private readonly count: HTMLDivElement;
  private readonly countText: HTMLSpanElement;
  private readonly white: HTMLDivElement;
  private readonly marker = new THREE.Group();
  private readonly rings: THREE.Mesh[];
  private shownKt = -1;

  constructor(
    root: HTMLElement,
    scene: THREE.Scene,
    private readonly s: NukeSettings,
    private readonly controls: NukeControls,
  ) {
    this.kt = s.yield.start;
    const box = document.createElement('div');
    box.className = 'nuke';
    box.innerHTML = `
      <button class="nuke-open" type="button" title="N">☢ Nuke</button>
      <div class="nuke-panel" hidden>
        <div class="nuke-title">Nuke <span class="nuke-yield"></span></div>
        <input class="nuke-slider" type="range" min="0" max="${STEPS}" step="1">
        <div class="nuke-presets">${s.presets.map((p, i) => `<button type="button" data-preset="${i}">${p.label}</button>`).join('')}</div>
        <div class="nuke-radii"></div>
        <button class="nuke-pick" type="button">Choose target</button>
        <div class="nuke-hint" hidden>Click the ground to drop it · Esc to stop</div>
      </div>
      <div class="nuke-count" hidden><span class="nuke-count-text"></span><button type="button">Cancel</button></div>
      <div class="nuke-flash"></div>`;
    root.append(box);
    const q = <T extends Element>(sel: string) => box.querySelector(sel) as T;
    this.button = q('.nuke-open');
    this.panel = q('.nuke-panel');
    this.slider = q('.nuke-slider');
    this.yieldText = q('.nuke-yield');
    this.radii = q('.nuke-radii');
    this.pick = q('.nuke-pick');
    this.hint = q('.nuke-hint');
    this.count = q('.nuke-count');
    this.countText = q('.nuke-count-text');
    this.white = q('.nuke-flash');
    this.white.style.background = css(PALETTE.nuke.flash);
    this.button.addEventListener('click', () => {
      this.toggle();
      this.button.blur();
    });
    this.slider.addEventListener('input', () => this.setYield(this.fromSlider(Number(this.slider.value))));
    // Let go of the slider, so keys move the camera again.
    this.slider.addEventListener('change', () => this.slider.blur());
    box.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) =>
      b.addEventListener('click', () => {
        this.setYield(s.presets[Number(b.dataset.preset)].kt);
        b.blur();
      }),
    );
    this.pick.addEventListener('click', () => {
      this.picking = !this.picking;
      this.pick.blur();
    });
    q<HTMLButtonElement>('.nuke-count button').addEventListener('click', (e) => {
      this.controls.cancel();
      (e.target as HTMLButtonElement).blur();
    });

    // The rings on the ground: what goes (red), how far the damage reaches (orange), seen
    // through buildings, never lit, casting nothing.
    const ring = (color: number) => {
      const m = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false, fog: false, toneMapped: false }));
      m.renderOrder = 10;
      m.frustumCulled = false;
      return m;
    };
    this.rings = [ring(PALETTE.nuke.ringFill), ring(PALETTE.nuke.ringBlow), ring(PALETTE.nuke.ringFlat), ring(PALETTE.nuke.ringEdge)];
    this.marker.add(...this.rings);
    this.marker.name = 'nuke-marker';
    this.marker.visible = false;
    scene.add(this.marker);
    this.setYield(this.kt);
  }

  toggle(): void {
    this.open = !this.open;
    if (!this.open) this.picking = false;
  }

  /** Esc: stop choosing a target, else close the panel. */
  escape(): void {
    if (this.picking) this.picking = false;
    else this.open = false;
  }

  /** The ground was clicked while choosing: drop it there. */
  place(at: THREE.Vector3): void {
    if (!this.picking) return;
    this.picking = false;
    this.controls.drop(at.x, at.z, this.kt);
  }

  update(v: NukeView): void {
    this.white.style.opacity = v.flash > 0.001 ? v.flash.toFixed(3) : '0';
    this.button.hidden = !v.top;
    this.panel.hidden = !(v.top && this.open);
    if (!v.top) this.picking = false;
    this.pick.textContent = this.picking ? 'Choosing… (Esc)' : 'Choose target';
    this.hint.hidden = !this.picking;
    this.count.hidden = !v.countdown;
    if (v.countdown) this.countText.textContent = `☢ ${v.countdown.kt < 1 ? `${Math.round(v.countdown.kt * 1000)} t` : `${v.countdown.kt.toFixed(1)} kt`} in ${Math.ceil(v.countdown.left)}`;
    // Rings: where the mouse is while choosing, else on the bomb counting down.
    const at = this.picking && v.top ? v.pointer : v.countdown ? new THREE.Vector3(v.countdown.x, 0, v.countdown.z) : null;
    this.marker.visible = !!at;
    if (at) {
      this.showRings(this.picking ? this.kt : v.countdown!.kt);
      this.marker.position.set(at.x, 0.3, at.z);
    }
  }

  private setYield(kt: number): void {
    this.kt = Math.min(this.s.yield.most, Math.max(this.s.yield.least, kt));
    this.slider.value = String(Math.round(this.toSlider(this.kt)));
    const fx = this.controls.effects(this.kt);
    this.yieldText.textContent = this.kt < 1 ? `${Math.round(this.kt * 1000)} t` : `${this.kt.toFixed(1)} kt`;
    this.radii.innerHTML = `<span style="color:${css(PALETTE.nuke.ringBlow)}">■</span> dust ${Math.round(fx.blow)} m · <span style="color:${css(PALETTE.nuke.ringFlat)}">■</span> stumps ${Math.round(fx.flatten)} m · <span style="color:${css(PALETTE.nuke.ringEdge)}">■</span> damage ${Math.round(fx.edge)} m<br>windows ${Math.round(fx.glass)} m · cloud ${Math.round(fx.cloud)} m high`;
  }

  private toSlider(kt: number): number {
    const { least, most } = this.s.yield;
    return (Math.log(kt / least) / Math.log(most / least)) * STEPS;
  }

  private fromSlider(v: number): number {
    const { least, most } = this.s.yield;
    return least * Math.pow(most / least, v / STEPS);
  }

  /** The rings for a yield (made again only when it changes). */
  private showRings(kt: number): void {
    if (kt === this.shownKt) return;
    this.shownKt = kt;
    const fx = this.controls.effects(kt);
    const band = (r: number) => Math.max(0.5, r * 0.025);
    const flat = (inner: number, outer: number) => new THREE.RingGeometry(inner, outer, 72).rotateX(-Math.PI / 2);
    const shapes = [flat(0, Math.max(1, fx.vaporise * 0.08)), flat(fx.blow - band(fx.blow), fx.blow), flat(fx.flatten - band(fx.flatten), fx.flatten), flat(fx.edge - band(fx.edge), fx.edge)];
    this.rings.forEach((m, i) => {
      m.geometry.dispose();
      m.geometry = shapes[i];
    });
  }
}
