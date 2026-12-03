import * as THREE from 'three';
import type { PersonStyle } from '../core/city';
import type { CitySource } from '../core/citySource';
import { nextTimeScale } from '../core/clock';
import { DETAIL, saveDetailLevel, type DetailLevel } from '../core/detail';
import { yawToFacing } from '../core/math';
import { World } from '../core/world';
import { BuildingsModule } from '../buildings/buildingsModule';
import { entrance, type BuildingPlan } from '../buildings/plan';
import { FoliageModule } from '../foliage/foliageModule';
import { MAG_SIZE } from '../weapon/magazine';
import { PistolModule } from '../weapon/pistol';
import { GoreModule } from '../people/gore';
import { PedestriansModule } from '../people/pedestrians/pedestriansModule';
import { PeopleModule } from '../people/people';
import { PlayerModule, idleIntent } from '../player/player';
import { getScenario, type Scenario } from '../scenarios';
import { GroundModule } from '../world/ground';
import { RoadsModule } from '../world/roads/roadsModule';
import { CameraRig, type Projection, type ViewMode } from './cameraRig';
import { Hud } from './hud';
import { Input } from './input';
import { startLoop } from './loop';
import { Renderer } from './renderer';
import { ViewModel } from './viewModel';

export interface GameOptions {
  canvas: HTMLCanvasElement;
  hudRoot: HTMLElement;
  citySource: CitySource;
  scenario: string;
  /** Overrides the city's seed. */
  seed?: number;
  detail: DetailLevel;
  view?: ViewMode;
  projection?: Projection;
  /** Give everyone it fits, you included, this model. */
  personStyle?: PersonStyle;
  /** Start paused (tests do this, then use mc.step). */
  paused?: boolean;
  /** Overrides the detail level's distance (metres) beyond which people are drawn simple. */
  peopleDetailDistance?: number;
  /** Overrides how many lots a generated town asks for (`town.lots`). */
  lots?: number;
  /** Overrides how many walkers there are per lot (`settings.people.perLot`; 0 for none). */
  perLot?: number;
}

/** Ties the world to the page: rendering, cameras, input, HUD and the frame loop. */
export class Game {
  /** Set while a test drives the player (`mc.setInput`); the keyboard is ignored then. */
  inputOverride = false;
  readonly errors: string[] = [];
  /** The last mouse capture was refused by the browser (the hint then says so). */
  private captureRefused = false;
  private readonly viewModel: ViewModel;
  private stopLoop: (() => void) | null = null;
  private fps = 60;
  private peopleDetailDistance: number | undefined;
  private readonly frustum = new THREE.Frustum();
  private readonly viewMatrix = new THREE.Matrix4();

  private constructor(
    readonly scenario: Scenario,
    readonly world: World,
    readonly renderer: Renderer,
    readonly rig: CameraRig,
    readonly hud: Hud,
    readonly input: Input,
    readonly player: PlayerModule,
    readonly people: PeopleModule,
    readonly ground: GroundModule,
    readonly roads: RoadsModule,
    readonly buildings: BuildingsModule,
    readonly foliage: FoliageModule,
    readonly pistol: PistolModule,
    private readonly canvas: HTMLCanvasElement,
    public detail: DetailLevel,
  ) {
    this.viewModel = new ViewModel(player.look.skin, player.look.shirt);
  }

  static async create(o: GameOptions): Promise<Game> {
    const scenario = getScenario(o.scenario);
    let city = await o.citySource.load(scenario.city);
    if (o.lots !== undefined && city.town) city.town = { ...city.town, lots: o.lots };
    if (scenario.prepare) city = scenario.prepare(city, o.seed ?? city.seed);
    if (o.perLot !== undefined) city = { ...city, settings: { ...city.settings, people: { ...(city.settings?.people as object), perLot: o.perLot } } };
    const world = await World.create(city, o.seed ?? city.seed);
    const ground = await world.add(new GroundModule());
    const roads = await world.add(new RoadsModule());
    // Buildings before foliage: the lots ask for their gardens' plants.
    const buildings = await world.add(new BuildingsModule());
    const foliage = await world.add(new FoliageModule());
    const gore = await world.add(new GoreModule());
    const people = await world.add(new PeopleModule(o.personStyle));
    people.casualties.gore = gore;
    const player = await world.add(new PlayerModule(o.personStyle));
    // After the player: walkers step around where you are.
    await world.add(new PedestriansModule(people, player));
    // After the player, so a shot leaves from where you are after this step.
    const pistol = await world.add(new PistolModule(player, people));
    pistol.resolvers.push(
      (collider, point, direction) => buildings.resolve(collider, point, direction),
      (collider) => foliage.resolve(collider),
    );
    pistol.applyDetail(DETAIL[o.detail]);
    people.applyDetail(DETAIL[o.detail]);
    gore.applyDetail(DETAIL[o.detail]);
    buildings.applyDetail(DETAIL[o.detail]);

    const renderer = new Renderer(o.canvas, world.scene, DETAIL[o.detail]);
    const rig = new CameraRig();
    rig.setViewDistance(DETAIL[o.detail].viewDistance);
    let game: Game | null = null;
    const hud = new Hud(o.hudRoot, (level) => game?.setDetail(level));
    const input = new Input(o.canvas, (code) => game?.onKey(code), (button, kind) => game?.onButton(button, kind));
    game = new Game(scenario, world, renderer, rig, hud, input, player, people, ground, roads, buildings, foliage, pistol, o.canvas, o.detail);

    game.peopleDetailDistance = o.peopleDetailDistance;
    world.clock.paused = !!o.paused;
    rig.mode = o.view ?? scenario.view ?? 'top';
    rig.projection = o.projection ?? scenario.projection ?? 'perspective';
    rig.lookAt(player.position.x, player.position.z - 3);
    // First person: one press of the left button captures the mouse; Esc releases it. On the press,
    // not the click, so a mouse that moves a little while clicking still captures.
    const created = game;
    o.canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || rig.mode !== 'fps' || input.pointerLocked) return;
      // Browsers may refuse (then dragging still looks around); the refusal is not an error.
      const request = o.canvas.requestPointerLock() as unknown;
      if (request instanceof Promise) request.catch(() => (created.captureRefused = true));
    });
    document.addEventListener('pointerlockerror', () => (created.captureRefused = true));
    document.addEventListener('pointerlockchange', () => (created.captureRefused = false));
    // Top view: a double-click takes you there.
    o.canvas.addEventListener('dblclick', (e) => {
      if (e.button !== 0 || rig.mode !== 'top') return;
      created.enterFromScreen(e.clientX, e.clientY);
    });
    window.addEventListener('resize', () => game?.resize());
    game.resize();
    await scenario.setup?.(game);
    game.render();
    return game;
  }

  start(): void {
    this.stopLoop ??= startLoop((dt) => this.frame(dt));
  }

  stop(): void {
    this.stopLoop?.();
    this.stopLoop = null;
  }

  /** One rendered frame: run the simulation steps that are due, move the camera, draw. */
  private frame(realDt: number): void {
    try {
      if (realDt > 0) this.fps += (1 / realDt - this.fps) * 0.05;
      this.readKeyboardIntent();
      const n = this.world.clock.advance(realDt);
      this.pistol.pitch = this.rig.fpsPitch;
      for (let i = 0; i < n; i++) this.world.step(this.world.clock.tick());
      this.rig.update(realDt, this.input.consume(), this.player);
      this.render();
    } catch (err) {
      this.reportError(err);
      this.stop();
    }
  }

  /** Run `n` simulation steps now, whatever the pause state (tests). */
  step(n = 1): void {
    this.pistol.pitch = this.rig.fpsPitch;
    for (let i = 0; i < n; i++) this.world.step(this.world.clock.tick());
    this.render();
  }

  render(): void {
    this.player.mesh.visible = this.rig.mode !== 'fps';
    if (this.rig.mode === 'fps') this.rig.followPlayer(this.player);
    const camera = this.rig.camera;
    // In the top view the haze starts at what you look at, so zooming out does not fade the town away.
    // First, because it moves the near and far planes, which decide what the camera sees.
    this.renderer.prepare(camera, this.rig.mode === 'top' ? this.rig.distance : 0);
    // Pose and copy once per drawn frame, however many simulation steps ran. The camera has only
    // just moved, so its matrices are brought up to date before asking what it sees.
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.viewMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this.people.batches.sync({
      eye: camera.position,
      distance: this.peopleDetailDistance ?? DETAIL[this.detail].peopleDetailDistance,
      frustum: this.frustum,
      stride: this.people.stride,
    });
    const detail = DETAIL[this.detail];
    this.foliage.sync({ eye: camera.position, frustum: this.frustum, distance: detail.foliageDetailDistance }, this.viewMatrix);
    this.buildings.sync(camera.position, detail.buildingDetailDistance);
    const armed = this.rig.mode === 'fps';
    if (armed) this.viewModel.update(this.pistol, this.rig.perspective, this.renderer.sunDirection);
    this.renderer.render(camera, this.rig.focus(this.player), armed ? this.viewModel : undefined, armed);
    const c = this.world.clock;
    this.hud.update({
      scenario: this.scenario.id,
      seed: this.world.seed,
      view: this.rig.mode,
      projection: this.rig.projection,
      timeScale: c.timeScale,
      paused: c.paused,
      time: c.time,
      fps: this.fps,
      detail: this.detail,
      pointerLocked: this.input.pointerLocked,
      captureRefused: this.captureRefused,
      ammo: this.pistol.magazine.rounds,
      magazineSize: MAG_SIZE,
      reloading: this.pistol.magazine.reloading,
    });
  }

  /**
   * First person: left fires, right reloads. With the mouse captured that happens on the press.
   * Where the browser refuses the capture, dragging looks around, so there only a click without
   * a drag counts. The click that captures the mouse does neither.
   */
  onButton(button: number, kind: 'press' | 'click'): void {
    if (this.rig.mode !== 'fps') return;
    const counts = this.input.pointerLocked ? kind === 'press' : this.captureRefused && kind === 'click';
    if (!counts) return;
    if (button === 0) this.pistol.pull();
    else if (button === 2) this.pistol.reload();
  }

  private readKeyboardIntent(): void {
    if (this.inputOverride) return;
    const k = this.input.keys;
    if (this.rig.mode !== 'fps') {
      this.player.intent = idleIntent();
      return;
    }
    const key = (...codes: string[]) => codes.some((c) => k.has(c));
    this.player.intent = {
      forward: (key('KeyW', 'ArrowUp') ? 1 : 0) - (key('KeyS', 'ArrowDown') ? 1 : 0),
      right: (key('KeyD', 'ArrowRight') ? 1 : 0) - (key('KeyA', 'ArrowLeft') ? 1 : 0),
      run: key('ShiftLeft', 'ShiftRight'),
      jump: key('Space'),
    };
  }

  onKey(code: string): void {
    const c = this.world.clock;
    switch (code) {
      case 'Escape':
        // Browsers release the mouse on Esc themselves; this covers views that pass the key on.
        if (this.input.pointerLocked) document.exitPointerLock();
        break;
      case 'KeyV':
        this.setView(this.rig.mode === 'fps' ? 'top' : 'fps');
        break;
      case 'KeyO':
        this.rig.projection = this.rig.projection === 'ortho' ? 'perspective' : 'ortho';
        break;
      case 'KeyP':
        c.paused = !c.paused;
        break;
      case 'Period':
        if (c.paused) this.step(1);
        break;
      case 'KeyT':
        c.setTimeScale(c.timeScale < 1 ? 1 : 0.2);
        break;
      case 'BracketLeft':
        c.setTimeScale(nextTimeScale(c.timeScale, -1));
        break;
      case 'BracketRight':
        c.setTimeScale(nextTimeScale(c.timeScale, 1));
        break;
      case 'KeyG':
        this.ground.grid.visible = !this.ground.grid.visible;
        break;
      case 'KeyH':
        this.hud.toggleHelp();
        break;
      case 'KeyF':
        if (this.rig.mode === 'top') this.rig.lookAt(this.player.position.x, this.player.position.z);
        break;
    }
  }

  setView(mode: ViewMode): void {
    if (mode === this.rig.mode) return;
    if (mode === 'top') {
      if (this.input.pointerLocked) document.exitPointerLock();
      this.rig.lookAt(this.player.position.x, this.player.position.z);
    } else {
      this.rig.fpsPitch = 0;
    }
    this.rig.mode = mode;
    this.render();
  }

  /** Go to what is under a spot on the page (client pixels) in the top view. */
  private enterFromScreen(clientX: number, clientY: number): void {
    const r = this.canvas.getBoundingClientRect();
    const at = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, 1 - ((clientY - r.top) / r.height) * 2);
    const caster = new THREE.Raycaster();
    this.rig.camera.updateMatrixWorld();
    caster.setFromCamera(at, this.rig.camera);
    const { ray } = caster;
    // The orthographic ray starts at the camera, which a tall building can stick out behind.
    if (this.rig.camera === this.rig.orthographic) ray.origin.addScaledVector(ray.direction, -500);
    const building = this.buildings.along(this.world, ray);
    if (building) return this.enter(building.plan, building.point.x, building.point.z);
    const ground = ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
    if (ground) this.enter(null, ground.x, ground.z);
  }

  /**
   * Go to a spot and look around in first person. Where a building stands you arrive outside its
   * front door, facing the street; anywhere else you look the way the top view did. Nothing
   * happens outside the field.
   */
  enterAt(x: number, z: number): void {
    const down = new THREE.Ray(new THREE.Vector3(x, 500, z), new THREE.Vector3(0, -1, 0));
    this.enter(this.buildings.along(this.world, down)?.plan ?? null, x, z);
  }

  private enter(building: BuildingPlan | null, x: number, z: number): void {
    const half = this.world.city.ground.size / 2 - 0.5;
    if (Math.abs(x) > half || Math.abs(z) > half) return;
    const to = building ? entrance(building.door) : { x, z, facing: yawToFacing(this.rig.yaw) };
    const free = this.player.freeSpot(to.x, to.z);
    this.player.teleport(free.x, free.z, to.facing);
    // Mouse movement from before belongs to the top view.
    this.input.consume();
    this.setView('fps');
    this.render();
  }

  setDetail(level: DetailLevel): void {
    this.detail = level;
    saveDetailLevel(level);
    this.renderer.applyDetail(DETAIL[level]);
    this.pistol.applyDetail(DETAIL[level]);
    this.people.applyDetail(DETAIL[level]);
    this.world.get<GoreModule>('gore').applyDetail(DETAIL[level]);
    this.buildings.applyDetail(DETAIL[level]);
    this.rig.setViewDistance(DETAIL[level].viewDistance);
    this.resize();
  }

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.resize(w, h);
    this.rig.resize(w, h);
    if (this.rig.mode === 'top') this.rig.placeTop();
  }

  reportError(err: unknown): void {
    const msg = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
    this.errors.push(msg);
    console.error(err);
    this.hud.showError(msg.split('\n')[0]);
  }
}
