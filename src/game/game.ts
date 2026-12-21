import { FuelModule } from '../fuel/fuelModule';
import { AmbulanceService } from '../services/ambulance';
import { LodCheck } from '../incidents/lodCheck';
import { IncidentRegistry } from '../incidents/registry';
import { FireService } from '../services/fire';
import { PoliceService } from '../services/police';
import * as THREE from 'three';
import type { CitySource } from '../core/citySource';
import { nextTimeScale } from '../core/clock';
import { DETAIL, type DetailLevel, type DetailSettings } from '../core/detail';
import { yawToFacing } from '../core/math';
import { BlastModule } from '../blast/blastModule';
import { Mission01 } from '../missions/mission01';
import { NukeModule } from '../nuke/nukeModule';
import { World } from '../core/world';
import { withStyle } from '../buildings/plan';
import { BuildingsModule } from '../buildings/buildingsModule';
import { CarsModule } from '../cars/carsModule';
import { BicyclesModule } from '../bicycles/bicyclesModule';
import { entrance, type BuildingPlan } from '../buildings/plan';
import { FoliageModule } from '../foliage/foliageModule';
import { GunModule } from '../weapon/gun';
import { LauncherModule } from '../weapon/launcher';
import { PISTOL_MUZZLE } from '../weapon/pistolModel';
import { RIFLE_MUZZLE } from '../weapon/rifleModel';
import { GoreModule } from '../people/gore';
import { PedestriansModule } from '../people/pedestrians/pedestriansModule';
import { PeopleModule } from '../people/people';
import { PlayerModule, idleIntent } from '../player/player';
import { getScenario, type Scenario } from '../scenarios';
import { GroundModule } from '../world/ground';
import { townRadius } from '../world/roads/voronoi';
import { RoadsModule } from '../world/roads/roadsModule';
import { CameraRig, type Projection, type ViewMode } from './cameraRig';
import { Hud } from './hud';
import { PerfMeter, type PerfReport } from './perfMeter';
import { SpatialView } from './spatialView';
import { Input } from './input';
import { NukePanel } from './nukePanel';
import { realMs, startLoop } from './loop';
import { Renderer } from './renderer';
import { ViewModel } from './viewModel';
import { Inventory, SESSION_PROFILES } from './inventory';
import { saveGraphics } from './preferences';
import { PickupsModule } from '../pickups/pickupsModule';
import { WEAPONS, type Weapon } from '../weapon/weapon';
import { Soundscape } from './soundscape';
import { soundSettings } from '../audio/settings';

export interface GameOptions {
  canvas: HTMLCanvasElement;
  hudRoot: HTMLElement;
  citySource: CitySource;
  scenario: string;
  /** Overrides the city's seed. */
  seed?: number;
  detail: DetailLevel;
  graphics?: DetailSettings;
  testLaunch?: boolean;
  view?: ViewMode;
  projection?: Projection;
  /** Start paused (tests do this, then use mc.step). */
  paused?: boolean;
  /** Overrides the detail level's distance (metres) beyond which people are drawn simple. */
  peopleDetailDistance?: number;
  /** Overrides how many lots a generated town asks for (`town.lots`). */
  lots?: number;
  /** Overrides how many walkers there are per lot (`settings.people.perLot`; 0 for none). */
  perLot?: number;
  /** Overrides how many cars there are per lot in every zone (`settings.cars.perLot`; 0 for none). */
  carsPerLot?: number;
  /** Overrides how finely buildings break (`settings.buildings.damage.detail`: 1 normal, 2 twice the parts). */
  parts?: number;
  /** Show the timing overlay from the start (`?perf=1`; the I key toggles it). */
  perf?: boolean;
  /** `?spatialCheck=1`: every spatial index answer is also checked against a scan (see `World.checkSpatial`). */
  spatialCheck?: boolean;
  /** `?simLod=0`: simulation LOD off, every cell on level 0 (`settings.incidents.levels.on: false`). */
  simLod?: boolean;
  /** `?simLodCheck=1`: the rules of simulation LOD checked every step (`World.lodAudit`). */
  simLodCheck?: boolean;
  /** `?grid=1` / `?grid=0`: the spatial index's cells on the ground; otherwise the scenario decides. */
  spatialView?: boolean;
  /** Builds every building of this style's type in this style (`withStyle`). */
  buildingStyle?: string;
  /** Start with the sound off (`?sound=0`; the M key toggles it). */
  muted?: boolean;
  /** Give every weapon when opening a sandbox with the cheat enabled. */
  cheats?: boolean;
  keepHealth?: boolean;
  legacyCheats?: boolean;
}

/**
 * Real milliseconds a frame may spend on simulation steps. Steps beyond what fits are dropped and
 * the world runs slower for a while: catching up with ever more steps per frame would make each
 * frame slower still, down to a few frames a second.
 */
const STEP_BUDGET_MS = 25;
/** How quickly the measured cost of a step follows the latest frames (0…1 per frame). */
const STEP_COST_FOLLOW = 0.2;
/** How quickly the shown world speed follows the latest frames (0…1 per frame). */
const WORLD_SPEED_FOLLOW = 0.05;

/** Ties the world to the page: rendering, cameras, input, HUD and the frame loop. */
export class Game {
  /** Set while a test drives the player (`mc.setInput`); the keyboard is ignored then. */
  inputOverride = false;
  readonly errors: string[] = [];
  /** The last mouse capture was refused by the browser (the hint then says so). */
  private captureRefused = false;
  private readonly viewModel: ViewModel;
  get weapon(): Weapon | null {
    return this.inventory.active;
  }
  private wheel = 0;
  /** Drawn frames before the wheel counts again, so a trackpad does not flip back and forth. */
  private wheelWait = 0;
  private stopLoop: (() => void) | null = null;
  private fps = 60;
  /** Real milliseconds a simulation step costs lately (0 until measured). */
  private stepMs = 0;
  /** Simulated time per real time at the chosen time scale, lately (1: the world keeps up). */
  private worldSpeed = 1;
  /** Times steps and drawing while the timing overlay is on. */
  private meter: PerfMeter | null = null;
  /** The spatial index drawn on the ground, when asked for (`?grid=1`). */
  private spatialView: SpatialView | null = null;
  private peopleDetailDistance: number | undefined;
  private readonly frustum = new THREE.Frustum();
  readonly nukePanel: NukePanel;
  private readonly viewMatrix = new THREE.Matrix4();
  /** What you hear (`soundscape.ts`). */
  sound!: Soundscape;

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
    readonly pistol: GunModule,
    readonly rifle: GunModule,
    readonly blast: BlastModule,
    readonly launcher: LauncherModule,
    readonly nuke: NukeModule,
    readonly inventory: Inventory,
    readonly mission: Mission01 | null,
    readonly pickups: PickupsModule,
    private readonly canvas: HTMLCanvasElement,
    public detail: DetailLevel,
    public graphics: DetailSettings,
  ) {
    this.viewModel = new ViewModel(player.look.skin, player.look.shirt);
    // Both only go up, so their sum changes whenever either does.
    renderer.townShadowVersion = () => buildings.shadowVersion + foliage.shadowVersion;
    this.nukePanel = new NukePanel(hud.root, world.scene, nuke.settings, {
      effects: (kt) => nuke.effects(kt),
      drop: (x, z, kt) => this.dropNuke(x, z, kt),
      cancel: () => nuke.cancel(),
    });
  }

  static async create(o: GameOptions): Promise<Game> {
    const scenario = getScenario(o.scenario);
    const profile = scenario.profile ?? 'test';
    const inventory = new Inventory(profile);
    const graphics = o.graphics ?? DETAIL[o.detail];
    const cheats = profile === 'sandbox' && scenario.id === 'sandbox' && !o.testLaunch;
    const legacyCheats = profile === 'sandbox' && !o.testLaunch && o.legacyCheats;
    let game: Game | null = null;
    let city = await o.citySource.load(scenario.city);
    if (o.lots !== undefined && city.town) city.town = { ...city.town, lots: o.lots };
    if (scenario.prepare) city = scenario.prepare(city, o.seed ?? city.seed);
    if (o.perLot !== undefined) city = { ...city, settings: { ...city.settings, people: { ...(city.settings?.people as object), perLot: o.perLot } } };
    if (o.carsPerLot !== undefined) {
      const n = o.carsPerLot;
      city = { ...city, settings: { ...city.settings, cars: { ...(city.settings?.cars as object), perLot: { core: n, inner: n, outskirts: n } } } };
    }
    if (o.parts !== undefined) {
      const buildings = (city.settings?.buildings ?? {}) as { damage?: object };
      city = { ...city, settings: { ...city.settings, buildings: { ...buildings, damage: { ...buildings.damage, detail: o.parts } } } };
    }
    if (o.buildingStyle !== undefined) city = withStyle(city, o.buildingStyle);
    if (o.simLod === false) {
      const incidents = (city.settings?.incidents ?? {}) as { levels?: object };
      city = { ...city, settings: { ...city.settings, incidents: { ...incidents, levels: { ...incidents.levels, on: false } } } };
    }
    // A big town gets a field to match, with room round it.
    if (city.town) city = { ...city, ground: { size: Math.max(city.ground.size, Math.ceil(townRadius(city.town.lots) * 2.2)) } };
    const world = await World.create(city, o.seed ?? city.seed);
    const ground = await world.add(new GroundModule());
    const roads = await world.add(new RoadsModule());
    // Buildings before foliage: the lots ask for their gardens' plants.
    const fires = await world.add(new IncidentRegistry());
    const buildings = await world.add(new BuildingsModule(fires));
    const foliage = await world.add(new FoliageModule(fires));
    const gore = await world.add(new GoreModule());
    const people = await world.add(new PeopleModule());
    people.casualties.gore = gore;
    const player = await world.add(new PlayerModule());
    player.health.enabled = profile === 'mission01' || scenario.id === 'sandbox' || scenario.health === true;
    if (player.health.enabled) buildings.trackPlayerFalls(player);
    const pickups = await world.add(new PickupsModule(inventory, roads, foliage, player,
      (weapon) => game?.selectWeapon(weapon), SESSION_PROFILES[profile].pickups, profile === 'sandbox' || profile === 'mission01'));
    if (pickups.start) player.teleport(pickups.start.x, pickups.start.z, pickups.start.facing);
    const isMission = profile === 'mission01';
    if (isMission && !scenario.walkNetwork) {
      const start = roads.viewpoint();
      if (start) {
        const free = player.freeSpot(start.x, start.z);
        player.teleport(free.x, free.z, start.facing);
      }
    }
    // After the player: walkers step around where you are.
    const walkers = await world.add(new PedestriansModule(people, player, isMission, scenario.walkNetwork));
    // After the walkers: cars use their crossings and say when they may cross.
    const cars = await world.add(new CarsModule(people, player, fires, SESSION_PROFILES[profile].persistentCarFire));
    const bicycles = await world.add(new BicyclesModule(cars, people));
    const police = city.policeStation ? await world.add(new PoliceService(buildings, cars, people, player)) : null;
    walkers.mayCross = (way, person) => cars.mayCross(way, person);
    // After the player, so a shot leaves from where you are after this step.
    const pistol = await world.add(new GunModule('pistol', PISTOL_MUZZLE, player, people));
    const rifle = await world.add(new GunModule('rifle', RIFLE_MUZZLE, player, people));
    for (const gun of [pistol, rifle])
      gun.resolvers.push(
        (collider, point, direction) => buildings.resolve(collider, point, direction),
        (collider) => foliage.resolve(collider),
        (collider, point, direction, gun) => cars.resolve(collider, point, direction, gun),
        (collider, _point, _direction, gun) => bicycles.resolve(collider, gun),
      );
    // After everything it blows up.
    const blast = await world.add(new BlastModule(people, player, buildings, foliage, gore, [pistol, rifle], fires, bicycles));
    blast.onExplode.push((at, scale) => cars.blast(at, scale));
    const up = new THREE.Vector3(0, 1, 0);
    cars.effects = {
      smoke: (at, velocity, size, life, color) => blast.smoke(at, velocity, size, life, color),
      flame: (at, velocity, size, life, color) => blast.flame(at, velocity, size, life, color),
      explode: (point) => blast.explode({ point, normal: up, collider: null }),
      expect: (point) => blast.expect(point),
    };
    cars.applyDetail(DETAIL[o.detail]);
    blast.applyDetail(DETAIL[o.detail]);
    await world.add(new FuelModule(buildings, blast));
    const launcher = await world.add(new LauncherModule(player, people, blast, buildings));
    // After the blast module: it throws rubble and smoke with it.
    const nuke = await world.add(new NukeModule(people, buildings, foliage, cars, blast, fires, bicycles));
    nuke.applyDetail(DETAIL[o.detail]);
    // Resolve service losses after weapons and the blast wave have applied this step.
    if (city.fireStation) await world.add(new FireService(buildings, cars, fires));
    // Finish mission evaluation after every damage producer has finished the step.
    if (isMission && !walkers.missionTargetId) throw new Error('Mission 01 needs an outdoor walker');
    const ambulance = city.hospital ? await world.add(new AmbulanceService(buildings, cars, people)) : null;
    if (ambulance) {
      for (const gun of [pistol, rifle]) gun.resolvers.push(handle => ambulance.hitBed(handle));
      blast.onExplode.push(at => ambulance.blast(at));
    }
    await world.add({
      id: 'player-health',
      afterPhysics(dt) {
        const health = player.health;
        const wasAlive = health.alive;
        health.step(dt);
        if (!health.alive) {
          if (wasAlive) world.reportCombat({ kind: 'player-death' }, player.rigidBody.translation(), health.cause ?? 'health', null);
          return;
        }
        pickups.collect(dt, world);
      },
    });
    const mission = walkers.missionTargetId ? await world.add(new Mission01(walkers.missionTargetId)) : null;
    // `?simLodCheck=1` reads where everything ended up this step, before the levels change.
    await world.add(new LodCheck());
    // Last: every producer has reported this step's incidents (IncidentRegistry.settle).
    fires.focus = player;
    await world.add({ id: 'incident-cells', afterPhysics: () => fires.settle() });
    if (mission || police || ambulance) world.onCombat = (event) => {
      mission?.record(event);
      police?.record(event);
      ambulance?.record(event);
    };
    pistol.applyDetail(DETAIL[o.detail]);
    rifle.applyDetail(DETAIL[o.detail]);
    people.applyDetail(DETAIL[o.detail]);
    gore.applyDetail(DETAIL[o.detail]);
    buildings.applyDetail(DETAIL[o.detail]);

    const renderer = new Renderer(o.canvas, world.scene, graphics);
    const rig = new CameraRig();
    rig.setViewDistance(graphics.viewDistance);
    const hud = new Hud(o.hudRoot, (level) => game?.setDetail(level));
    const input = new Input(o.canvas, (code) => game?.onKey(code), (button, kind) => game?.onButton(button, kind));
    game = new Game(scenario, world, renderer, rig, hud, input, player, people, ground, roads, buildings, foliage, pistol, rifle, blast, launcher, nuke, inventory, mission, pickups, o.canvas, o.detail, graphics);

    if (mission) hud.showMission(mission.snapshot());
    player.health.keepFull(!!o.keepHealth && cheats);

    if (legacyCheats || (o.cheats && cheats)) {
      if (legacyCheats) for (const weapon of WEAPONS) inventory.collect(weapon);
      else inventory.giveWeapons();
      game.selectWeapon('pistol');
      pickups.settleWeapons(!legacyCheats);
    }

    game.peopleDetailDistance = o.peopleDetailDistance;
    game.sound = new Soundscape(soundSettings(world.city), !!o.muted);
    game.sound.applyDetail(DETAIL[o.detail]);
    // Browsers allow sound only after you did something: the first click or key starts it.
    const created = game;
    const unlock = () => created.sound.unlock();
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
    document.addEventListener('visibilitychange', () => created.sound.setHidden(document.hidden));
    world.clock.paused = !!o.paused;
    if (o.perf) game.setPerf(true);
    world.spatialAudit.on = !!o.spatialCheck;
    world.lodAudit.on = !!o.simLodCheck;
    rig.mode = o.view ?? scenario.view ?? 'top';
    rig.projection = o.projection ?? scenario.projection ?? 'perspective';
    rig.lookAt(player.position.x, player.position.z - 3);
    // First person: one press of the left button captures the mouse; Esc releases it. On the press,
    // not the click, so a mouse that moves a little while clicking still captures.
    o.canvas.addEventListener('pointerdown', (e) => {
      if (!created.acceptsInput || e.button !== 0 || rig.mode !== 'fps' || input.pointerLocked) return;
      // Browsers may refuse (then dragging still looks around); the refusal is not an error.
      const request = o.canvas.requestPointerLock() as unknown;
      if (request instanceof Promise) request.catch(() => (created.captureRefused = true));
    });
    document.addEventListener('pointerlockerror', () => (created.captureRefused = true));
    document.addEventListener('pointerlockchange', () => (created.captureRefused = false));
    // Top view: a double-click takes you there.
    o.canvas.addEventListener('dblclick', (e) => {
      if (created.mission || e.button !== 0 || rig.mode !== 'top' || created.nukePanel.picking) return;
      created.enterFromScreen(e.clientX, e.clientY);
    });
    window.addEventListener('resize', () => game?.resize());
    game.resize();
    await scenario.setup?.(game);
    // The active cells and levels the first step reads: round where the player and any incidents
    // of the setup are at the start (as if a step 0 had ended).
    fires.settle();
    if (o.spatialView ?? scenario.spatialView) {
      game.ground.grid.visible = true;
      game.spatialView = new SpatialView(world);
    }
    game.precompile();
    game.render();
    return game;
  }

  get acceptsInput(): boolean {
    return this.player.health.alive && (this.mission?.running ?? true);
  }

  private get advancesSimulation(): boolean {
    return this.player.health.phase === 'dying' || this.acceptsInput;
  }

  private simulate(dt: number): void {
    this.world.step(dt);
    const health = this.player.health;
    if (!health.alive) {
      this.player.intent = idleIntent();
      this.pistol.clearTrigger();
      this.rifle.clearTrigger();
      this.launcher.clearTrigger();
      this.rig.mode = 'fps';
      if (this.input.pointerLocked) document.exitPointerLock();
      if (health.phase === 'dying') return;
      this.world.clock.paused = true;
      this.mission?.playerDied();
      this.hud.showDeath(!!this.mission);
      return;
    }
    if (!this.mission || this.mission.running) return;
    this.world.clock.paused = true;
    this.player.intent = idleIntent();
    this.pistol.clearTrigger();
    if (this.input.pointerLocked) document.exitPointerLock();
    this.hud.showMission(this.mission.snapshot());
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
      const clock = this.world.clock;
      const limit = this.stepMs > 0 ? STEP_BUDGET_MS / this.stepMs : Infinity;
      const n = this.advancesSimulation ? clock.advance(realDt, limit) : 0;
      this.aimAll();
      const start = realMs();
      let simDt = 0;
      for (let i = 0; i < n && this.advancesSimulation; i++) {
        const dt = clock.tick();
        simDt += dt;
        this.simulate(dt);
      }
      if (n) this.stepMs += ((realMs() - start) / n - this.stepMs) * STEP_COST_FOLLOW;
      // Against the time scale and the longest frame the clock catches up on, so a hidden tab
      // or slow motion does not count as falling behind.
      const due = clock.paused ? 0 : Math.min(realDt, 0.1) * clock.timeScale;
      const speed = due > 0 ? simDt / due : 1;
      if (due > 0) this.worldSpeed += (Math.min(1, speed) - this.worldSpeed) * WORLD_SPEED_FOLLOW;
      if (this.meter?.frame(realDt, due > 0 ? simDt / clock.timeScale : 0, limit, { drawCalls: this.renderer.gl.info.render.calls, triangles: this.renderer.gl.info.render.triangles }))
        this.hud.showPerf(this.meter.text());
      const input = this.input.consume();
      if (this.acceptsInput) {
        if (this.rig.mode === 'fps') this.scroll(input.wheel);
        this.rig.update(realDt, input, this.player);
      }
      this.render();
      this.sound.frame(realDt, this.rig.camera, { world: this.world, people: this.people, cars: this.world.get<CarsModule>('cars'), foliage: this.foliage, launcher: this.launcher });
    } catch (err) {
      this.reportError(err);
      this.stop();
    }
  }

  /** Run `n` simulation steps now, whatever the pause state (tests). */
  step(n = 1): void {
    this.aimAll();
    for (let i = 0; i < n && this.advancesSimulation; i++) this.simulate(this.world.clock.tick());
    this.render();
  }

  /** What you hold looks where the camera does. */
  private aimAll(): void {
    this.pistol.pitch = this.rifle.pitch = this.launcher.pitch = this.rig.fpsPitch;
  }

  render(): void {
    const meter = this.meter;
    meter?.drawBegin();
    this.hud.showHealth(this.player.health);
    this.player.mesh.visible = this.rig.mode !== 'fps';
    // Only what you see shakes: your aim stays where it was.
    const shake = addShakes(this.blast.shake(), this.nuke.shake());
    if (this.rig.mode === 'fps') {
      this.rig.followPlayer(this.player);
      if (shake && this.player.health.alive) {
        const { rotation } = this.rig.perspective;
        rotation.set(rotation.x + shake.pitch, rotation.y + shake.yaw, shake.roll, 'YXZ');
      }
    } else {
      // The top view shakes too (a nuke): from where it would be without the shake.
      this.rig.placeTop();
      if (shake)
        for (const cam of [this.rig.perspective, this.rig.orthographic]) {
          cam.rotateX(shake.pitch * 0.5);
          cam.rotateY(shake.yaw * 0.5);
          cam.rotateZ(shake.roll * 0.5);
        }
    }
    this.renderer.setGlow(this.nuke.glow());
    this.renderer.setRipple(this.nuke.ripple());
    this.nukePanel.update({
      top: this.rig.mode === 'top' && this.inventory.nukeAllowed,
      countdown: this.nuke.countdown,
      pointer: this.rig.mode === 'top' && this.input.pointer ? this.groundAt(this.input.pointer.x, this.input.pointer.y) : null,
      flash: this.nuke.flash(),
    });
    const camera = this.rig.camera;
    // In the top view the haze starts at what you look at, so zooming out does not fade the town away.
    // First, because it moves the near and far planes, which decide what the camera sees.
    this.renderer.prepare(camera, this.rig.mode === 'top' ? this.rig.distance : 0);
    meter?.drawMark('camera');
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
    meter?.drawMark('people');
    const detail = DETAIL[this.detail];
    this.foliage.sync({ eye: camera.position, frustum: this.frustum, distance: detail.foliageDetailDistance }, this.viewMatrix);
    meter?.drawMark('foliage');
    this.buildings.sync(camera.position, detail.buildingDetailDistance);
    meter?.drawMark('buildings');
    this.world.get<CarsModule>('cars')?.syncDrawing();
    meter?.drawMark('cars');
    const firstPerson = this.rig.mode === 'fps';
    const weapon = firstPerson && this.player.health.alive ? this.weapon : null;
    if (weapon) this.viewModel.update(weapon, this.pistol, this.rifle, this.launcher, this.rig.perspective, this.renderer.sunDirection);
    meter?.drawMark('gun in hand');
    if (this.spatialView) {
      // With the 1 m grid (the G key).
      this.spatialView.update(this.rig.focus(this.player), this.ground.grid.visible, this.rig.mode === 'fps');
      meter?.drawMark('spatial view');
    }
    meter?.gpuBegin();
    this.renderer.render(camera, this.rig.focus(this.player), weapon ? this.viewModel : undefined, firstPerson);
    meter?.gpuEnd();
    meter?.drawMark('three.js render');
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
      worldSpeed: this.worldSpeed,
      detail: this.detail,
      pointerLocked: this.input.pointerLocked,
      captureRefused: this.captureRefused,
      pickupHint: this.pickups.hint,
      ...this.ammo(),
    });
    meter?.drawMark('hud');
  }

  /**
   * Compile the shaders of everything in the scene now, hidden things included (the pieces,
   * smoke and fire of explosions wait there unseen), so the first explosion does not stall a
   * frame for it.
   */
  precompile(): void {
    this.rig.camera.updateMatrixWorld();
    this.renderer.gl.compile(this.world.scene, this.rig.camera);
    this.renderer.gl.compile(this.viewModel.scene, this.viewModel.camera);
  }

  /** Turn the timing overlay on or off. */
  setPerf(on: boolean): void {
    if (on === !!this.meter) return;
    this.meter = on ? new PerfMeter(this.renderer.gl.getContext() as WebGL2RenderingContext) : null;
    this.world.probe = this.meter;
    this.hud.showPerf(this.meter ? this.meter.text() : null);
  }

  /** The timing overlay's latest numbers, or null while it is off or still measuring. */
  perfReport(): PerfReport | null {
    return this.meter?.report ?? null;
  }

  /**
   * First person: left fires, right reloads. With the mouse captured that happens on the press,
   * and the AK fires until the button comes up. Where the browser refuses the capture, dragging
   * looks around, so there only a click without a drag counts, as one shot. The click that
   * captures the mouse does neither.
   */
  onButton(button: number, kind: 'press' | 'click' | 'release'): void {
    if (!this.acceptsInput) return;
    if (kind === 'release') {
      if (button === 0) this.release();
      return;
    }
    // Top view: a click (not a drag) while choosing a target drops the nuke there.
    if (this.rig.mode === 'top' && button === 0 && kind === 'click' && this.nukePanel.picking && this.input.pointer) {
      const at = this.groundAt(this.input.pointer.x, this.input.pointer.y);
      if (at) this.nukePanel.place(at);
      return;
    }
    if (this.rig.mode !== 'fps') return;
    const locked = this.input.pointerLocked;
    const counts = locked ? kind === 'press' : this.captureRefused && kind === 'click';
    if (!counts) return;
    if (button === 0) locked ? this.hold() : this.fire();
    else if (button === 2) this.reload();
  }

  /** The gun in your hands, or null with the launcher. */
  private get gun(): GunModule | null {
    return this.weapon === 'pistol' ? this.pistol : this.weapon === 'rifle' ? this.rifle : null;
  }

  /** Pull the trigger of what you hold once. */
  fire(): void {
    if (!this.acceptsInput) return;
    if (this.gun) this.gun.pull();
    else if (this.weapon === 'launcher') this.launcher.pull();
  }

  /** Press the trigger and keep it down: the AK fires until release(). */
  hold(): void {
    if (!this.acceptsInput) return;
    if (this.gun) this.gun.hold();
    else if (this.weapon === 'launcher') this.launcher.pull();
  }

  release(): void {
    this.pistol.release();
    this.rifle.release();
  }

  /** The launcher loads by itself after every shot. */
  reload(): void {
    if (!this.acceptsInput) return;
    this.gun?.reload();
  }

  selectWeapon(weapon: Weapon): boolean {
    if (!this.acceptsInput) return false;
    const previous = this.weapon;
    if (!this.inventory.select(weapon)) return false;
    this.release();
    if (weapon !== previous) {
      if (previous === 'launcher') this.launcher.clearTrigger();
      else if (previous) this[previous].clearTrigger();
      const eye = this.player.eyePosition(new THREE.Vector3());
      this.world.sound.emit('switch', eye.x, eye.y - 0.3, eye.z);
    }
    this.launcher.held = weapon === 'launcher';
    return true;
  }

  /** A notch of the wheel takes the next weapon, round the three. */
  private scroll(delta: number): void {
    if (this.wheelWait > 0) this.wheelWait--;
    this.wheel = this.wheelWait ? 0 : this.wheel + delta;
    if (Math.abs(this.wheel) < 50) return;
    // Down takes the next, up the one before.
    const next = this.inventory.cycle(this.wheel);
    this.wheel = 0;
    this.wheelWait = 15;
    if (next && next !== this.weapon) this.selectWeapon(next);
  }

  private ammo(): { weapon: string | null; ammo: number; magazineSize: number; reloading: boolean } {
    const gun = this.gun;
    if (gun) return { weapon: gun.settings.name, ammo: gun.magazine.rounds, magazineSize: gun.settings.magazine, reloading: gun.magazine.reloading };
    if (!this.weapon) return { weapon: null, ammo: 0, magazineSize: 0, reloading: false };
    return { weapon: 'RPG-7', ammo: this.launcher.loaded ? 1 : 0, magazineSize: 1, reloading: !this.launcher.loaded };
  }

  private readKeyboardIntent(): void {
    if (!this.acceptsInput || this.inputOverride) return;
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
    if (!this.acceptsInput && !(this.player.health.phase === 'dying' && (code === 'KeyP' || code === 'Period'))) return;
    const c = this.world.clock;
    switch (code) {
      case 'Escape':
        // Browsers release the mouse on Esc themselves; this covers views that pass the key on.
        if (this.input.pointerLocked) document.exitPointerLock();
        this.nukePanel.escape();
        break;
      case 'KeyN':
        if (this.rig.mode === 'top' && this.inventory.nukeAllowed) this.nukePanel.toggle();
        break;
      case 'Digit1':
        if (this.rig.mode === 'fps') this.selectWeapon('pistol');
        break;
      case 'Digit2':
        if (this.rig.mode === 'fps') this.selectWeapon('rifle');
        break;
      case 'Digit3':
        if (this.rig.mode === 'fps') this.selectWeapon('launcher');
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
      case 'KeyM':
        this.sound.setMuted(!this.sound.muted);
        break;
      case 'KeyI':
        this.setPerf(!this.meter);
        break;
      case 'KeyF':
        if (this.rig.mode === 'top') this.rig.lookAt(this.player.position.x, this.player.position.z);
        break;
    }
  }

  dropNuke(x: number, z: number, kt: number, countdown?: number): void {
    if (this.inventory.nukeAllowed) this.nuke.drop(x, z, kt, countdown);
  }

  setView(mode: ViewMode): void {
    if (!this.acceptsInput) return;
    if (!this.acceptsInput || mode === this.rig.mode) return;
    if (mode === 'top') {
      if (this.input.pointerLocked) document.exitPointerLock();
      this.rig.lookAt(this.player.position.x, this.player.position.z);
    } else {
      this.rig.fpsPitch = 0;
    }
    this.rig.mode = mode;
    this.render();
  }

  /** The ray from the camera through a spot on the page (client pixels). */
  private rayAt(clientX: number, clientY: number): THREE.Ray {
    const r = this.canvas.getBoundingClientRect();
    const at = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, 1 - ((clientY - r.top) / r.height) * 2);
    const caster = new THREE.Raycaster();
    this.rig.camera.updateMatrixWorld();
    caster.setFromCamera(at, this.rig.camera);
    const { ray } = caster;
    // The orthographic ray starts at the camera, which a tall building can stick out behind.
    if (this.rig.camera === this.rig.orthographic) ray.origin.addScaledVector(ray.direction, -500);
    return ray;
  }

  /** The point on the ground (y 0) under a spot on the page, or null (above the horizon). */
  private groundAt(clientX: number, clientY: number): THREE.Vector3 | null {
    return this.rayAt(clientX, clientY).intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
  }

  /** Go to what is under a spot on the page (client pixels) in the top view. */
  private enterFromScreen(clientX: number, clientY: number): void {
    const ray = this.rayAt(clientX, clientY);
    const building = this.buildings.along(this.world, ray);
    if (building) return this.enter(building.plan, building.point.x, building.point.z);
    const ground = this.groundAt(clientX, clientY);
    if (ground) this.enter(null, ground.x, ground.z);
  }

  /**
   * Go to a spot and look around in first person. Where a building stands you arrive outside its
   * front door, facing the street; anywhere else you look the way the top view did. Nothing
   * happens outside the field.
   */
  enterAt(x: number, z: number): void {
    if (this.mission) return;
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

  graphicsSnapshot() {
    const gl = this.renderer.gl;
    return { ...this.graphics, pixelRatio: gl.getPixelRatio(), shadows: gl.shadowMap.enabled,
      effectiveShadowMapSize: this.renderer.shadowState().near.size,
      antialias: gl.getContext().getContextAttributes()?.antialias ?? false };
  }

  setDetail(level: DetailLevel): void {
    this.detail = level;
    saveGraphics(level, {});
    this.graphics = { ...DETAIL[level], antialias: this.graphics.antialias };
    this.renderer.applyDetail(this.graphics);
    this.pistol.applyDetail(DETAIL[level]);
    this.rifle.applyDetail(DETAIL[level]);
    this.people.applyDetail(DETAIL[level]);
    this.world.get<GoreModule>('gore').applyDetail(DETAIL[level]);
    this.buildings.applyDetail(DETAIL[level]);
    this.blast.applyDetail(DETAIL[level]);
    this.world.get<CarsModule>('cars').applyDetail(DETAIL[level]);
    this.nuke.applyDetail(DETAIL[level]);
    this.sound.applyDetail(DETAIL[level]);
    this.rig.setViewDistance(this.graphics.viewDistance);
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

type Shake = { pitch: number; yaw: number; roll: number } | null;

/** Two shakes at once: they add up. */
function addShakes(a: Shake, b: Shake): Shake {
  if (!a || !b) return a ?? b;
  return { pitch: a.pitch + b.pitch, yaw: a.yaw + b.yaw, roll: a.roll + b.roll };
}
