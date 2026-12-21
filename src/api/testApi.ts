import type { IncidentRegistry } from '../incidents/registry';
import type { BicyclesModule } from '../bicycles/bicyclesModule';
import type { AmbulanceService } from '../services/ambulance';
import type { FireService } from '../services/fire';
import type { PoliceService } from '../services/police';
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { DETAIL_LEVELS, isDetailLevel, type DetailLevel } from '../core/detail';
import { round } from '../core/math';
import type { Projection, ViewMode } from '../game/cameraRig';
import type { Game } from '../game/game';
import type { Renderer } from '../game/renderer';
import type { Weapon } from '../weapon/weapon';
import type { PerfReport } from '../game/perfMeter';
import { zoneOf } from '../people/anatomy';
import type { Side, Zone } from '../people/damage';
import type { GoreModule } from '../people/gore';
import type { CarsModule } from '../cars/carsModule';
import type { FuelModule } from '../fuel/fuelModule';
import type { PedestriansModule, WalkerSnapshot } from '../people/pedestrians/pedestriansModule';
import type { JointSnapshot, PersonSnapshot } from '../people/people';
import type { PlayerIntent } from '../player/player';
import { idleIntent } from '../player/player';
import { SCENARIOS } from '../scenarios';

/**
 * `window.mc`: how tests and agents drive the game. Open a scenario with `?paused=1`, then step
 * the simulation yourself so every run is the same:
 *
 *   mc.setInput({ forward: 1 }); mc.wait(2); mc.snapshot().player
 */
export interface MayhemTestApi {
  ready: true;
  scenario: string;
  seed: number;
  scenarios(): { id: string; title: string; description: string }[];
  pause(): void;
  resume(): void;
  setTimeScale(scale: number): void;
  /** Run n simulation steps now (also while paused). Returns the simulation time. */
  step(n?: number): number;
  /** Run steps until `seconds` of simulation time have passed. Returns the simulation time. */
  wait(seconds: number): number;
  /** Drive the player; the keyboard is ignored until clearInput(). `facing` in degrees. */
  setInput(input: Partial<PlayerIntent> & { facing?: number }): void;
  clearInput(): void;
  teleport(x: number, z: number, facing?: number): void;
  /** What a double-click on this ground spot in the top view does: go there in first person. */
  enterAt(x: number, z: number): void;
  /** Look at this heading (degrees, 0 = north) and angle up (+) or down, in degrees. */
  aim(facing: number, pitch?: number): void;
  /** Pull the trigger of what you hold once; the shot happens in the next simulation step. */
  fire(): void;
  /** Press the trigger and keep it down: the AK fires every step it can until release(). */
  hold(): void;
  release(): void;
  /** What you hold; switches when given. */
  weapon(weapon?: Weapon): Weapon | null;
  pickup(id: string): ReturnType<Game['pickups']['snapshot']>[number] | null;
  /**
   * An explosion at a spot, as a rocket would make it. `normal` is the way out of the surface
   * (default up); a building's wall there is found by itself.
   */
  blast(x: number, y: number, z: number, normal?: [number, number, number]): void;
  /**
   * Drop a nuke on (x, z) of `kt` kilotonnes (default: the panel's first yield); it goes off after
   * `countdown` s of game time (default the settings', 0: at once). Step or wait to see it.
   */
  nuke(x: number, z: number, kt?: number, countdown?: number): void;
  /** Stop a nuke's countdown. */
  cancelNuke(): void;
  reload(): void;
  /**
   * Aim at that part of someone, as they are now, and pull the trigger of the pistol, or of the
   * gun named (`rifle`: the AK); step to let it happen. Throws when they no longer have it.
   */
  shoot(id: string, zone: Zone, side?: Side, gun?: 'pistol' | 'rifle'): void;
  /**
   * Aim at the side of a car that faces you, as it stands now (a front door, or its front side
   * window), and pull the trigger of the pistol or the gun named; step to let it happen.
   */
  shootCar(id: string, part?: 'door' | 'window', gun?: 'pistol' | 'rifle'): void;
  /** Ids of the people you can target, in the order of the city file. */
  targets(): string[];
  /** One person by id, as they are now (position, facing, kind, pose). Throws on an unknown id. */
  target(id: string): PersonSnapshot;
  /** Joint angles of one person (to check the walk animation). */
  joints(id: string): JointSnapshot;
  /**
   * The town's walkers: group, whether they lead it, indoors or not, the way they are on, place, and
   * (simulation LOD) the level of their group's cell and the step of its last turn.
   */
  walkers(): WalkerSnapshot[];
  /** Simulation LOD: the level of the cell of (x, z) at the end of the last step (0 full, 1 edge, 2 far). */
  lod(x: number, z: number): number;
  view(mode?: ViewMode): ViewMode;
  projection(p?: Projection): Projection;
  detail(level?: DetailLevel): DetailLevel;
  grid(on?: boolean): boolean;
  /** The derived town (blocks, lots, front doors), or null without streets. */
  town(): Game['roads']['town'];
  /** Every building: id, lot, type, zone, shape, storeys, height, roof, door, outline, panes, broken. */
  buildings(): ReturnType<Game['buildings']['list']>;
  /** A building that was hit: its parts, how many stand, whether it came down, and per storey whether it gave way and how much of its walls is left. Null while whole. */
  wreck(id: string): ReturnType<Game['buildings']['wreckOf']>;
  /** Every tree: where it stands, and whether it was felled, burns, burnt out (only its wood left) and still has a trunk you bump into. */
  trees(): { x: number; z: number; felled: boolean; burning: boolean; burnt: boolean; trunk: boolean }[];
  /** Buildings the worker had broken up before they were hit, and those broken up on the spot. Depends on timing: kept out of the snapshot. */
  fractureStats(): { ready: number; late: number };
  /** The middle of one glass pane of a building and the way it faces (to aim at it). */
  pane(building: string, index: number): { x: number; y: number; z: number; facing: number };
  /** What stands on every lot: use, zone, what fills the rest, how many plants. */
  lots(): { lot: string; zone: string; use: string; rest: string | null; building: string | null; plants: number }[];
  /** How the last frame was drawn: people in full, as boxes and outside the view, and the renderer's counts. */
  drawing(): { full: number; simple: number; hidden: number; drawCalls: number; triangles: number };
  /** The sun's two shadow maps: the near one, and the town one (see docs/game.md#sun-and-shadows). */
  shadows(): ReturnType<Renderer['shadowState']>;
  /** Ambient occlusion's strength and whether it is drawn; `strength` overrides it until the detail level changes. */
  ambientOcclusion(strength?: number): ReturnType<Renderer['ambientOcclusion']>;
  /**
   * Turn the timing overlay on or off (when `on` is given); returns its latest numbers, or null
   * while it is off or has not finished its first half second. Times are real time: they differ
   * per machine and per run, so tests only check what is there.
   */
  perf(on?: boolean): PerfReport | null;
  /** Draw a frame now (before a screenshot while paused). */
  render(): void;
  snapshot(): WorldSnapshot;
  /** Every car: where, which way, how fast, what it is doing and why it brakes. */
  cars(): ReturnType<CarsModule['list']>;
  /**
   * Simulation LOD in traffic: the drivers per level in the last step, how often the safety net
   * held a car back, and per driver its level and the step of its last decision. Apart from
   * `cars()` so the golden runs' hash does not change with it.
   */
  traffic(): ReturnType<CarsModule['rhythmState']>;
  /** Errors caught in the frame loop. */
  errors: string[];
  /** The game itself, for debugging (scene, physics, modules). Tests should prefer the calls above. */
  game: Game;
}

export interface WorldSnapshot {
  scenario: string;
  seed: number;
  time: number;
  frame: number;
  timeScale: number;
  paused: boolean;
  detail: DetailLevel;
  graphics: ReturnType<Game['graphicsSnapshot']>;
  food: ReturnType<Game['pickups']['foodSnapshot']>;
  camera: { mode: ViewMode; projection: Projection; x: number; y: number; z: number; roll: number };
  player: ReturnType<Game['player']['snapshot']>;
  people: ReturnType<Game['people']['snapshot']>;
  pistol: ReturnType<Game['pistol']['snapshot']>;
  rifle: ReturnType<Game['rifle']['snapshot']>;
  weapon: Weapon | null;
  inventory: ReturnType<Game['inventory']['snapshot']>;
  pickups: ReturnType<Game['pickups']['snapshot']>;
  launcher: ReturnType<Game['launcher']['snapshot']>;
  blast: ReturnType<Game['blast']['snapshot']>;
  nuke: ReturnType<Game['nuke']['snapshot']>;
  mission: ReturnType<NonNullable<Game['mission']>['snapshot']> | null;
  gore: ReturnType<GoreModule['snapshot']>;
  physics: { bodies: number; colliders: number };
  roads: ReturnType<Game['roads']['snapshot']>;
  buildings: ReturnType<Game['buildings']['snapshot']>;
  publicSites: ReturnType<Game['buildings']['publicSitesSnapshot']>;
  foliage: ReturnType<Game['foliage']['snapshot']>;
  cars: ReturnType<CarsModule['snapshot']>;
  /** Fuel stations: phase (idle, burning, waiting, detonating, burnt) and which pumps burn. */
  fuel: ReturnType<FuelModule['snapshot']>;
  bicycles: ReturnType<BicyclesModule['snapshot']>;
  police?: ReturnType<PoliceService['snapshot']>;
  ambulance?: ReturnType<AmbulanceService['snapshot']>;
  fire: Pick<ReturnType<IncidentRegistry['snapshot']>, 'sources'> & Partial<ReturnType<FireService['snapshot']>>;
  /**
   * What is going on where, the spatial cells active round the player and each incident, and the
   * cells on the edge round those (simulation LOD level 1; the rest is far) (`incidents/registry.ts`).
   */
  incidents: Omit<ReturnType<IncidentRegistry['snapshot']>, 'sources'>;
  /** Sound cues so far, per sound (`core/sound.ts`): what the world said made a noise. */
  sound: ReturnType<Game['world']['sound']['snapshot']>;
  /** Counts of the town's walkers, or null without any. */
  pedestrians: ReturnType<PedestriansModule['snapshot']>;
  /**
   * The spatial index (`core/spatial.ts`). `mismatches` counts what index answers missed against a
   * scan, with `?spatialCheck=1` (0 otherwise); the layer counts depend on the frame rate (the
   * soundscape asks every frame), so the golden test leaves this out of its hash. Per layer:
   * `items` in it now, `queries` and `bins` (times sorted into cells) since the start, and `step`,
   * those of the last simulation step alone.
   */
  spatial: {
    on: boolean;
    checks: number;
    mismatches: number;
    layers: Record<string, { items: number; queries: number; bins: number; step: { queries: number; bins: number } }>;
  };
  /**
   * Simulation LOD (phase 4 of the performance plan): whether cells have levels (`simLod=0` turns
   * them off), the cells and the walkers' groups (outdoors) on each level (0 full, 1 edge, 2 far),
   * and with `?simLodCheck=1` the steps checked and the rules broken (`World.lodAudit`; 0 otherwise).
   */
  lod: {
    on: boolean;
    cells: number[];
    walkers: number[];
    check: { on: boolean; steps: number; violations: Game['world']['lodAudit']['violations'] & { total: number } };
  };
}

declare global {
  interface Window {
    mc?: MayhemTestApi;
    /** Set when the game failed to start. */
    mcFatal?: string;
  }
}

export function createTestApi(game: Game): MayhemTestApi {
  const clock = game.world.clock;
  return {
    ready: true,
    scenario: game.scenario.id,
    seed: game.world.seed,
    errors: game.errors,
    game,
    scenarios: () => SCENARIOS.map(({ id, title, description }) => ({ id, title, description })),
    pause: () => void (clock.paused = true),
    resume: () => { if (game.acceptsInput) clock.paused = false; },
    setTimeScale: (s) => { if (game.acceptsInput) clock.setTimeScale(s); },
    step(n = 1) {
      game.step(Math.max(0, Math.floor(n)));
      return clock.time;
    },
    wait(seconds) {
      game.step(Math.max(0, Math.round(seconds / clock.step)));
      return clock.time;
    },
    setInput(input) {
      if (!game.acceptsInput) return;
      game.inputOverride = true;
      const { facing, ...intent } = input;
      game.player.intent = { ...game.player.intent, ...intent };
      if (facing !== undefined) game.player.yaw = (-facing * Math.PI) / 180;
    },
    clearInput() {
      game.inputOverride = false;
      game.player.intent = idleIntent();
    },
    teleport(x, z, facing) {
      if (game.mission) return;
      game.player.teleport(x, z, facing);
      game.render();
    },
    enterAt: (x, z) => game.enterAt(x, z),
    aim(facing, pitch = 0) {
      if (!game.acceptsInput) return;
      game.player.yaw = (-facing * Math.PI) / 180;
      game.rig.fpsPitch = (pitch * Math.PI) / 180;
      game.render();
    },
    fire: () => game.fire(),
    hold: () => game.hold(),
    release: () => game.release(),
    reload: () => game.reload(),
    weapon(weapon) {
      if (weapon && game.selectWeapon(weapon)) game.render();
      return game.weapon;
    },
    pickup: (id) => game.pickups.snapshot().find((item) => item.id === id) ?? null,
    blast(x, y, z, normal = [0, 1, 0]) {
      if (game.mission) return;
      const point = new THREE.Vector3(x, y, z);
      const n = new THREE.Vector3(...normal).normalize();
      // The wall there, when there is one just behind the spot.
      const hit = game.buildings.wallAlong(game.world, point.clone().addScaledVector(n, 0.2), point.clone().addScaledVector(n, -0.2));
      const collider = hit === null ? null : game.world.physics.castRay(new RAPIER.Ray(point.clone().addScaledVector(n, 0.2), n.clone().negate()), 0.4, false)?.collider.handle ?? null;
      game.blast.explode({ point, normal: n, collider });
    },
    nuke(x, z, kt = game.nuke.settings.yield.start, countdown) {
      game.dropNuke(x, z, kt, countdown);
    },
    cancelNuke: () => game.nuke.cancel(),
    shoot(id, zone, side = 'L', gun = 'pistol') {
      if (!game.selectWeapon(gun)) return;
      const model = game.people.posed(game.people.byId(id));
      // The biggest part of that zone is the easiest to hit.
      let best: THREE.Mesh | null = null;
      const size = (m: THREE.Mesh) => m.scale.x * m.scale.y * m.scale.z;
      model.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || mesh.name === 'stump' || mesh.name === 'wound' || mesh.name === 'hem') return;
        const at = zoneOf(mesh);
        if (at.zone !== zone || (zone !== 'head' && zone !== 'neck' && zone !== 'torso' && at.side !== side)) return;
        if (!best || size(mesh) > size(best)) best = mesh;
      });
      if (!best) throw new Error(`"${id}" has no ${zone} ${side}`);
      const target = new THREE.Box3().setFromObject(best).getCenter(new THREE.Vector3());
      const way = target.sub(game.player.eyePosition(new THREE.Vector3()));
      game.player.yaw = Math.atan2(-way.x, -way.z);
      game.rig.fpsPitch = Math.atan2(way.y, Math.hypot(way.x, way.z));
      game.fire();
    },
    shootCar(id, part = 'door', gun = 'pistol') {
      if (!game.selectWeapon(gun)) return;
      const eye = game.player.eyePosition(new THREE.Vector3());
      const way = game.world.get<CarsModule>('cars').spotOn(id, part, eye).sub(eye);
      game.player.yaw = Math.atan2(-way.x, -way.z);
      game.rig.fpsPitch = Math.atan2(way.y, Math.hypot(way.x, way.z));
      game.fire();
    },
    targets: () => game.people.people.map((p) => p.id),
    target: (id) => game.people.describe(game.people.byId(id)),
    joints: (id) => game.people.joints(id),
    walkers: () => game.world.get<PedestriansModule>('pedestrians').walkers(),
    lod: (x, z) => game.world.get<IncidentRegistry>('incidents').level(x, z),
    cars: () => game.world.get<CarsModule>('cars').list(),
    traffic: () => game.world.get<CarsModule>('cars').rhythmState(),
    view(mode) {
      if (mode) game.setView(mode);
      return game.rig.mode;
    },
    projection(p) {
      if (p && game.acceptsInput) {
        game.rig.projection = p;
        game.render();
      }
      return game.rig.projection;
    },
    detail(level) {
      if (level !== undefined) {
        if (!isDetailLevel(level)) throw new Error(`Detail must be one of ${DETAIL_LEVELS.join(', ')}`);
        game.setDetail(level);
      }
      return game.detail;
    },
    grid(on) {
      if (on !== undefined) game.ground.grid.visible = on;
      return game.ground.grid.visible;
    },
    perf(on) {
      if (on !== undefined) game.setPerf(on);
      return game.perfReport();
    },
    shadows: () => game.renderer.shadowState(),
    ambientOcclusion: (strength) => game.renderer.ambientOcclusion(strength),
    drawing: () => ({ ...game.people.batches.counts(), drawCalls: game.renderer.gl.info.render.calls, triangles: game.renderer.gl.info.render.triangles }),
    town: () => game.roads.town,
    buildings: () => game.buildings.list(),
    wreck: (id) => game.buildings.wreckOf(id),
    fractureStats: () => game.buildings.fractureStats(),
    trees: () =>
      game.foliage.plants
        .filter((p) => p.species === 'tree')
        .map((p) => ({ x: p.x, z: p.z, felled: !!p.gone, burning: p.burning !== undefined, burnt: !!p.burnt, trunk: p.trunkCollider !== undefined })),
    pane: (building, index) => game.buildings.pane(building, index),
    lots: () => game.buildings.lots.map((l) => ({ lot: l.lot, zone: l.zone, use: l.use, rest: l.rest, building: l.building?.id ?? null, plants: l.plants.length })),
    render: () => game.render(),
    snapshot() {
      const cam = game.rig.state();
      const incidents = game.world.get<IncidentRegistry>('incidents').snapshot();
      return {
        scenario: game.scenario.id,
        seed: game.world.seed,
        time: round(clock.time),
        frame: clock.frame,
        timeScale: clock.timeScale,
        paused: clock.paused,
        detail: game.detail,
        graphics: game.graphicsSnapshot(),
        food: game.pickups.foodSnapshot(),
        camera: { ...cam, x: round(cam.x, 2), y: round(cam.y, 2), z: round(cam.z, 2), roll: round(game.rig.mode === 'fps' ? game.rig.perspective.rotation.z : 0, 3) },
        player: game.player.snapshot(),
        people: game.people.snapshot(),
        roads: game.roads.snapshot(),
        buildings: game.buildings.snapshot(),
        publicSites: game.buildings.publicSitesSnapshot(),
        foliage: game.foliage.snapshot(),
        pistol: game.pistol.snapshot(),
        rifle: game.rifle.snapshot(),
        weapon: game.weapon,
        inventory: game.inventory.snapshot(),
        pickups: game.pickups.snapshot(),
        launcher: game.launcher.snapshot(),
        blast: game.blast.snapshot(),
        nuke: game.nuke.snapshot(),
        mission: game.mission?.snapshot() ?? null,
        pedestrians: game.world.get<PedestriansModule>('pedestrians').snapshot(),
        spatial: {
          on: game.world.spatialAudit.on,
          checks: game.world.spatialAudit.checks,
          mismatches: game.world.spatialAudit.mismatches,
          layers: Object.fromEntries(game.world.spatial.names().map((name) => {
            const layer = game.world.spatial.get(name);
            return [name, { items: layer.count(), ...layer.stats, step: { ...game.world.spatial.lastStep(name) } }];
          })),
        },
        cars: game.world.get<CarsModule>('cars').snapshot(),
        fuel: game.world.get<FuelModule>('fuel-stations').snapshot(),
        bicycles: game.world.get<BicyclesModule>('bicycles').snapshot(),
        fire: {
          sources: incidents.sources,
          ...(game.world.city.fireStation ? game.world.get<FireService>('fire-service').snapshot() : {}),
        },
        incidents: { incidents: incidents.incidents, active: incidents.active, edge: incidents.edge },
        lod: (() => {
          const registry = game.world.get<IncidentRegistry>('incidents');
          const audit = game.world.lodAudit;
          const v = audit.violations;
          return {
            on: registry.levelsOn,
            cells: [...registry.levelCounts()],
            walkers: [...game.world.get<PedestriansModule>('pedestrians').perLevel],
            check: { on: audit.on, steps: audit.steps, violations: { ...v, total: v.overlap + v.zebra + v.slack + v.late + v.full } },
          };
        })(),
        ...(game.world.city.hospital ? { ambulance: game.world.get<AmbulanceService>('ambulance').snapshot() } : {}),
        ...(game.world.city.policeStation ? { police: game.world.get<PoliceService>('police').snapshot() } : {}),
        sound: game.world.sound.snapshot(),
        gore: game.world.get<GoreModule>('gore').snapshot(),
        physics: { bodies: game.world.physics.bodies.len(), colliders: game.world.physics.colliders.len() },
      };
    },
  };
}
