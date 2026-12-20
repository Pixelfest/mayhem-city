import type { PlayerHealth } from '../player/health';
import type { MissionState } from '../missions/assessment';
import { DETAIL_LEVELS, type DetailLevel } from '../core/detail';

export interface HudState {
  scenario: string;
  seed: number;
  view: string;
  projection: string;
  timeScale: number;
  paused: boolean;
  time: number;
  fps: number;
  /** Simulated time per real time at the chosen time scale (below 1: the world cannot keep up). */
  worldSpeed: number;
  detail: DetailLevel;
  pointerLocked: boolean;
  captureRefused: boolean;
  pickupHint: string | null;
  weapon: string | null;
  ammo: number;
  magazineSize: number;
  reloading: boolean;
}

const HELP = `
<b>Always</b> V first person / top view · P pause · . one step (paused) · T slow motion · [ ] slower / faster · G grid · I timing · M sound on/off · H hide help
<b>Top view</b> WASD / arrows pan · drag pan · double-click go there in first person · right-drag rotate &amp; tilt · wheel zoom · Q / E rotate · O orthographic · F find yourself · N nuke (choose a yield, click a target)
<b>First person</b> click to capture the mouse (Esc releases it) · WASD walk · Shift run · Space jump · left click shoot · right click reload
<b>Weapons</b> 1 pistol · 2 AK-47 (hold to fire) · 3 rocket launcher (loads by itself) · wheel next weapon`;

/** The overlay: status line, help, detail picker, crosshair and errors. English UI. */
export class Hud {
  private readonly status: HTMLDivElement;
  private readonly help: HTMLDivElement;
  private readonly hint: HTMLDivElement;
  private readonly crosshair: HTMLDivElement;
  private readonly errors: HTMLDivElement;
  private readonly ammo: HTMLDivElement;
  private readonly perf: HTMLDivElement;
  private readonly detail: HTMLSelectElement;
  private readonly health: HTMLDivElement;
  private readonly damage: HTMLDivElement;
  private readonly mission: HTMLDivElement;
  private last = '';
  private readonly healthBar: HTMLProgressElement;
  private readonly healthText: HTMLSpanElement;

  constructor(readonly root: HTMLElement, onDetail: (level: DetailLevel) => void) {
    root.innerHTML = `
      <div class="hud-bar"><div class="hud-status"></div>
        <a class="hud-link" href="./">Main menu</a>
        <a class="hud-link" href="./scenarios.html">Scenarios</a>
        <label class="hud-detail">Detail <select>${DETAIL_LEVELS.map((d) => `<option value="${d}">${d}</option>`).join('')}</select></label></div>
      <div class="hud-help">${HELP.trim().replace(/\n/g, '<br>')}</div>
      <div class="hud-hint"></div>
      <div class="hud-crosshair"></div>
      <div class="hud-ammo"></div>
      <div class="hud-damage"></div>
      <div class="hud-health"><progress aria-label="Health" max="100" value="100"></progress><span>100%</span></div>
      <div class="hud-perf" hidden></div>
      <div class="hud-mission" role="status" hidden></div>
      <div class="hud-errors"></div>`;
    this.health = root.querySelector('.hud-health')!;
    this.damage = root.querySelector('.hud-damage')!;
    this.healthBar = this.health.querySelector('progress')!;
    this.healthText = this.health.querySelector('span')!;
    this.status = root.querySelector('.hud-status')!;
    this.help = root.querySelector('.hud-help')!;
    this.hint = root.querySelector('.hud-hint')!;
    this.crosshair = root.querySelector('.hud-crosshair')!;
    this.mission = root.querySelector('.hud-mission')!;
    this.errors = root.querySelector('.hud-errors')!;
    this.ammo = root.querySelector('.hud-ammo')!;
    this.perf = root.querySelector('.hud-perf')!;
    this.detail = root.querySelector('select')!;
    this.detail.addEventListener('change', () => {
      onDetail(this.detail.value as DetailLevel);
      this.detail.blur();
    });
  }

  showMission(state: MissionState): void {
    this.mission.hidden = false;
    if (state.status === 'running') {
      this.mission.textContent = 'Find the green person. Use only your pistol. Hurt nobody else.';
      this.help.innerHTML = '<b>First person</b> click to capture the mouse · WASD walk · Shift run · Space jump · left click shoot · right click reload · V change view';
      return;
    }
    const reasons = {
      'bystander-hurt': 'A bystander was hurt.',
      'player-died': 'You died.',
      'wrong-cause': 'The green person died from another cause.',
    };
    this.mission.classList.add('hud-mission-result');
    const message = document.createElement('p');
    message.textContent = state.status === 'won' ? 'Mission complete' : reasons[state.reason];
    const retry = document.createElement('button');
    retry.textContent = 'Retry';
    retry.addEventListener('click', () => location.reload());
    const menu = document.createElement('a');
    menu.href = './';
    menu.textContent = 'Main menu';
    this.mission.replaceChildren(message, retry, menu);
    this.crosshair.style.display = 'none';
    this.hint.style.display = 'none';
  }

  showHealth(state: PlayerHealth): void {
    const percent = Math.ceil(100 * state.health / state.settings.maximum);
    if (this.healthBar.value !== percent) {
      this.healthBar.value = percent;
      this.healthText.textContent = percent + '%';
    }
    this.damage.style.opacity = String(state.alive ? state.flashLeft / state.settings.hitFlash * 0.45 : 0.25 + state.fall * 0.65);
    this.crosshair.style.display = this.hint.style.display = state.alive && !this.mission.classList.contains('hud-mission-result') ? '' : 'none';
  }

  showDeath(mission: boolean): void {
    this.mission.hidden = false;
    this.mission.classList.add('hud-mission-result');
    const title = document.createElement('p');
    title.textContent = 'You died';
    const restart = document.createElement('button');
    restart.textContent = mission ? 'Restart mission' : 'Restart city';
    restart.addEventListener('click', () => location.reload());
    const menu = document.createElement('a');
    menu.href = './';
    menu.textContent = 'Main menu';
    this.mission.replaceChildren(title, restart, menu);
    restart.focus();
  }

  toggleHelp(): void {
    this.help.hidden = !this.help.hidden;
  }

  update(s: HudState): void {
    const speed = s.paused ? 'paused' : s.timeScale === 1 ? '1×' : `${s.timeScale}× ${s.timeScale < 1 ? 'slow motion' : 'fast'}`;
    // Shown in steps of 10% once the world falls behind, so the line does not flicker.
    const behind = !s.paused && s.worldSpeed < 0.95 ? ` (world at ${Math.round(s.worldSpeed * 10) * 10}%)` : '';
    const text = `Mayhem City · ${s.scenario} · seed ${s.seed} · ${s.view === 'fps' ? 'first person' : `top view (${s.projection})`} · ${speed}${behind} · t ${s.time.toFixed(1)} s · ${Math.round(s.fps)} fps`;
    const key = `${text}|${s.detail}|${s.view}|${s.pointerLocked}|${s.captureRefused}|${s.weapon}|${s.ammo}|${s.reloading}|${s.pickupHint}`;
    if (key === this.last) return;
    this.last = key;
    this.status.textContent = text;
    this.detail.value = s.detail;
    this.crosshair.hidden = s.view !== 'fps';
    this.ammo.hidden = s.view !== 'fps' || s.weapon === null;
    this.ammo.textContent = `${s.weapon} · ${s.reloading ? 'Reloading…' : `${s.ammo} / ${s.magazineSize}`}`;
    this.hint.hidden = s.view !== 'fps' || (s.pointerLocked && !s.pickupHint);
    this.hint.textContent = s.pickupHint ?? (s.captureRefused
      ? 'Mouse capture is not available right now: drag to look around'
      : 'Click to capture the mouse');
  }

  /** The timing overlay's text, or null to hide it. */
  showPerf(text: string | null): void {
    this.perf.hidden = text === null;
    if (text !== null) this.perf.textContent = text;
  }

  showError(message: string): void {
    const line = document.createElement('div');
    line.textContent = message;
    this.errors.append(line);
  }
}
