/**
 * The town's walkers. Every group has a leader who wanders the walk network (network.ts); the
 * others follow the leader's own trail, so they never cut through a wall or across a road. They
 * stop now and then, go indoors through a front door and, a while later, come out of another one.
 * The people themselves belong to the people module, which draws them and takes over anyone who is
 * hit or frightened; from then on they are no longer ours.
 */
import RAPIER from '@dimforge/rapier3d-compat';
import type { Point } from '../../core/geometry2d';
import type { BodyKind } from '../../core/city';
import { round, yawToFacing } from '../../core/math';
import type { GameModule } from '../../core/module';
import type { Rng } from '../../core/rng';
import type { World } from '../../core/world';
import type { BuildingsModule } from '../../buildings/buildingsModule';
import type { IncidentRegistry } from '../../incidents/registry';
import { due, firstTurn, take } from '../../incidents/rhythm';
import type { FoliageModule } from '../../foliage/foliageModule';
import type { PlayerModule } from '../../player/player';
import type { RoadsModule } from '../../world/roads/roadsModule';
import { ROAD_SETTINGS } from '../../world/roads/settings';
import { missionSettings, type MISSION_SETTINGS } from '../../missions/settings';
import { canBeWounded } from '../damage';
import { personDims } from '../look';
import type { PeopleModule, Person } from '../people';
import { peopleSettings, type PeopleSettings } from '../settings';
import { WALK_CADENCE, applyPose, rigOf } from '../walk';
import { planGroups, type GroupType } from './groups';
import { buildNetwork, crowdedSidewalks, heightAt, isCrossing, roadAcross, type WalkNetwork, type Way, type WayKind } from './network';

/** A point of a leader's trail, `d` metres along it. */
interface Crumb {
  x: number;
  y: number;
  z: number;
  d: number;
  /** The middle of the way beside it, when that is a narrow one (a sidewalk or a crossing). */
  middle: Middle | null;
}

/** A point on the middle of a narrow way, and the way's direction there. */
interface Middle {
  x: number;
  z: number;
  dx: number;
  dz: number;
}

interface Walker {
  /** Their place in `all`, for the neighbour grid. */
  index: number;
  person: Person;
  group: Group;
  /** Their own walking pace (m/s), from their legs. */
  pace: number;
  /** Following: how far behind the leader and how far to the right of the trail (m). */
  behind: number;
  aside: number;
  /** How far they have stepped aside for others, trees and you. */
  ox: number;
  oz: number;
  /** Metres walked in the last step; 0 stands. */
  moved: number;
  /** The spot they were heading for in the last step, to see whether it is moving. */
  tx: number;
  tz: number;
  /** The yaw they are turning to. */
  yaw: number;
  /**
   * Where they stand and the yaw they face: `person.mesh.position` and `rotation.y`, kept here as
   * well. A person's model is large and lies far from the next one's in memory; reading it for
   * everyone, every step, costs more than all the arithmetic.
   */
  x: number;
  y: number;
  z: number;
  heading: number;
  /** Their pose is 'walking' (`person.pose`, kept here too). */
  walking: boolean;
  /** Their body is there to be bumped into (they are near you). */
  solid: boolean;
  /** Indoors (`person.away`, kept here too: only this module sends walkers indoors). */
  away: boolean;
  /** Not a child (`canBeWounded(person.kind)`, which never changes). */
  adult: boolean;
}

/**
 * A way walked from one end, worked out once: what the leader needs of it every step (`spot`),
 * without reading the way and both its nodes again.
 */
interface Leg {
  way: number;
  kind: WayKind;
  length: number;
  /** The node walked from, the one walked to, and whether that is the way's own direction. */
  from: number;
  to: number;
  forward: boolean;
  ax: number;
  az: number;
  dx: number;
  dz: number;
  /** Either end a corner (`WalkNode.corner`). */
  cornerA: boolean;
  cornerB: boolean;
  /** For `heightOn`: the road's middle (NaN: no road) and how far either side of it is road. */
  roadMiddle: number;
  roadHalf: number;
}

interface Group {
  id: number;
  type: GroupType;
  /** The leader first. Those who are hit or frightened are dropped. */
  members: Walker[];
  rng: Rng;
  /** The way the leader is on, from which end, and how far along it. */
  way: number;
  from: number;
  /** `way` from `from` (set with `setWay`). */
  leg: Leg;
  along: number;
  /** How far right of the way's middle the leader walks. */
  lane: number;
  trail: Crumb[];
  /** Length of the trail from its start. */
  walked: number;
  /** The trail's last point (`x`, `z`, `d`), kept here as well: read every step. */
  lastX: number;
  lastZ: number;
  lastD: number;
  /** Seconds until the next stop, and what is left of the current one. */
  untilPause: number;
  pause: number;
  /** Seconds until they want to go indoors; at or below 0 they take the next front door. */
  untilIndoors: number;
  /** The leader has reached a door: the others follow them in. */
  entering: boolean;
  /** Seconds left indoors, all of them; 0 outdoors. */
  indoors: number;
  /** Seconds until the next change of where the children walk. */
  untilShuffle: number;
  /** The slowest member's pace: the group's pace (members only change in `drop`). */
  pace: number;
  /** An adult leads them (else nobody is left, or only children). */
  led: boolean;
  /** Where the leader stands (kept here too, see `homeIn`): to see how far away they are. */
  lx: number;
  lz: number;
  /** The step and time of the group's last turn (`rhythm.ts`), indoors too: owed time starts there. */
  turnFrame: number;
  turnTime: number;
  /** The level of the leader's cell in the last step outdoors (0 full, 1 edge, 2 far). */
  level: number;
}

/** The leader's place on their way (see `spot`). */
interface Spot {
  x: number;
  y: number;
  z: number;
  dx: number;
  dz: number;
  middle: Middle | null;
}

/** A place to walk to (see `target`). */
interface Aim {
  x: number;
  y: number;
  z: number;
  middle: Middle | null;
}

/** One walker as tests see them. */
export interface WalkerSnapshot {
  id: string;
  group: number;
  type: GroupType;
  leader: boolean;
  indoors: boolean;
  /** The kind of way their group's leader is on. */
  surface: WayKind;
  x: number;
  y: number;
  z: number;
  facing: number;
  /** Simulation LOD: the level of the group's cell, and the step of its last turn (`rhythm.ts`). */
  level: number;
  turn: number;
}

/** Side of a neighbour-grid cell (m); nobody keeps more room than this. */
const CELL = 2;
/** Cells of margin around the walk network, for anyone who strays off it. */
const MARGIN = 8;

const CRUMB = 0.3;
const TURN = 7;
/** Smallest turn (radians) worth writing to the model: well below what anyone can see. */
const MIN_TURN = 1e-4;
const TAU = 2 * Math.PI;
const turnTo = (yaw: number, want: number, most: number) => {
  // The shorter way round, without trigonometry (this runs for everyone, every step).
  let diff = (want - yaw) % TAU;
  if (diff > Math.PI) diff -= TAU;
  else if (diff < -Math.PI) diff += TAU;
  return yaw + Math.max(-most, Math.min(most, diff));
};
/** Length of (x, z); `Math.hypot` is several times slower. */
const len = (x: number, z: number) => Math.sqrt(x * x + z * z);

export class PedestriansModule implements GameModule {
  readonly id = 'pedestrians';
  settings!: PeopleSettings;
  network: WalkNetwork = { nodes: [], ways: [], doors: [] };
  private doorFloor = 0;
  private buildings!: BuildingsModule;
  private hasPublicDoors = false;
  missionTargetId: string | null = null;
  readonly groups: Group[] = [];
  /** Every walker by `index`. */
  private readonly all: Walker[] = [];
  /** Every way walked either way: `legs[2 * way]` from its `a`, `legs[2 * way + 1]` from its `b`. */
  private legs: Leg[] = [];
  /**
   * Who stands in which cell, as it was at the start of the step: `head[cell]` is the first
   * walker's index (-1: nobody), `next[index]` the one after, in group order (`rank`). Flat arrays
   * rather than a map: this is looked up for everyone, every step. Kept up to date with only those
   * who moved or went indoors since (`dirty`, see `fillHash`); filled anew after anyone was hit.
   */
  private grid = { x0: 0, z0: 0, nx: 1, nz: 1 };
  private head = new Int32Array(1).fill(-1);
  private next = new Int32Array(0);
  /** Each walker's place in group order, the cell they are listed in, and whether they are. */
  private rank = new Int32Array(0);
  private cellOf = new Int32Array(0);
  private listed = new Uint8Array(0);
  /** Who moved (or went in) since the grid was last brought up to date: `dirty[0..dirtyCount)`. */
  private dirty = new Int32Array(0);
  private isDirty = new Uint8Array(0);
  private dirtyCount = 0;
  /** Fill the grid anew at the next step (at the start, and after the groups changed). */
  private refill = true;
  /** Where each walker stood when the grid was filled, by index (read for every neighbour). */
  private xs = new Float64Array(0);
  private zs = new Float64Array(0);
  private world: World | null = null;
  /** The levels of the cells (simulation LOD); none in a world without the register: all full. */
  private incidents: IncidentRegistry | null = null;
  /** Groups outdoors (and led) on each level in the last step. */
  readonly perLevel = [0, 0, 0];
  /** Scratch results of `spot`, `target` and `goal`: these run for everyone, every step. */
  private readonly at: Spot = { x: 0, y: 0, z: 0, dx: 0, dz: 0, middle: null };
  private readonly atMiddle: Middle = { x: 0, z: 0, dx: 0, dz: 0 };
  private readonly aim: Aim = { x: 0, y: 0, z: 0, middle: null };
  private gx = 0;
  private gz = 0;
  /** Tree trunks per cell, as x, z pairs. */
  private trees: (number[] | undefined)[] = [];
  private entered = 0;
  private exited = 0;
  /**
   * For the group being stepped: it steps aside every `avoidStride` of its own steps, the walker
   * whose `index + groupStep` is a multiple of it in turn (see `avoidEvery`, `stepEvery`).
   */
  private avoidStride = 1;
  private groupStep = 0;
  /** `casualties.taken` when the groups were last checked for anyone hit. */
  private taken = -1;

  constructor(
    private readonly people: PeopleModule,
    private readonly player: PlayerModule,
    private readonly mission = false,
    private readonly fixture?: WalkNetwork,
  ) {}

  /** Whether the walker may step onto this crossing now. Traffic will answer here. */
  mayCross: (way: Way, person: Person) => boolean = () => true;

  /**
   * Towns with buildings get walkers; a city with hand-written streets only when its
   * `settings.people` asks for them.
   */
  init(world: World): void {
    this.settings = peopleSettings(world.city);
    this.world = world;
    this.incidents = world.find<IncidentRegistry>('incidents') ?? null;
    const town = world.modules.find((m): m is RoadsModule => m.id === 'roads')?.town;
    const { town: spec, settings } = world.city;
    const wanted = spec ? spec.buildings !== false : settings?.people !== undefined;
    if (!this.fixture && (!town || (!this.mission && !world.city.hospital && (!wanted || this.settings.perLot === 0)))) return;

    const trunks = world.get<FoliageModule>('foliage').plants.filter((p) => p.species === 'tree').map((p): Point => [p.x, p.z]);
    const s = this.settings;
    this.buildings = world.get<BuildingsModule>('buildings');
    this.network = this.fixture ?? buildNetwork(town!, this.buildings.lots, trunks, s, world.seed);
    this.hasPublicDoors = this.network.doors.some((door) => door.publicSite);
    this.makeLegs();
    if (!this.mission && !this.fixture && (!wanted || this.settings.perLot === 0)) return;
    this.makeGrid();
    for (const [x, z] of trunks) {
      const c = this.cell(x, z);
      (this.trees[c] ??= []).push(x, z);
    }

    // Everyone starts somewhere along the sidewalks, more of them along long ways near big buildings.
    const sidewalks = crowdedSidewalks(this.network, s.crowd);
    this.doorFloor = this.network.doors.reduce((sum, d) => sum + d.floor, 0);
    const total = sidewalks.reduce((sum, { weight }) => sum + weight, 0);
    if (!total) {
      if (this.mission) throw new Error('Mission 01 needs a connected sidewalk');
      return;
    }
    const rng = world.rng.fork('pedestrians');
    let n = 0;
    const plans = this.fixture ? [] : planGroups(town!.lots.length * s.perLot, s, rng.fork('groups'));
    const drafts = plans.map((plan, id) => {
      const own = rng.fork(id);
      let d = own.range(0, total);
      const start = sidewalks.find(({ weight }) => (d -= weight) < 0) ?? sidewalks[0];
      const forward = own.chance(0.5);
      const group: Group = {
        id,
        type: plan.type,
        members: [],
        rng: own,
        way: start.i,
        from: forward ? start.w.a : start.w.b,
        leg: this.legs[2 * start.i + (forward ? 0 : 1)],
        along: own.range(0, start.w.length),
        lane: own.range(...s.keepRight),
        trail: [],
        walked: 0,
        lastX: 0,
        lastZ: 0,
        lastD: 0,
        untilPause: own.range(0, s.pauseEvery[1]),
        pause: 0,
        untilIndoors: own.range(0, s.outdoorsFor[1]),
        entering: false,
        indoors: 0,
        untilShuffle: own.range(2, 8),
        pace: Infinity,
        led: true,
        lx: 0,
        lz: 0,
        ...firstTurn(),
        level: 0,
      };
      return { group, members: plan.kinds.map((kind) => ({ id: `walker-${n++}`, kind })) };
    });
    if (this.mission) {
      const settings = missionSettings(world.city);
      const connected = this.publicComponent();
      const candidates = drafts
        .filter(({ group, members }) => group.type === 'alone' && connected.has(this.network.ways[group.way].a) && canBeWounded(members[0].kind))
        .map(({ members }) => members[0].id)
        .sort();
      if (candidates.length) this.missionTargetId = world.rng.fork('mission01-target').pick(candidates);
      else {
        const own = world.rng.fork('mission01-fallback');
        const id = 'mission-walker';
        const group = this.freeSidewalk(drafts.map(({ group }) => { const { x, z } = this.spot(group); return { x, z }; }), trunks, connected, drafts.length, own, settings);
        drafts.push({ group, members: [{ id, kind: 'male' as BodyKind }] });
        this.missionTargetId = id;
      }
      this.people.reserveMissionTarget(this.missionTargetId);
    }
    for (const { group, members } of drafts) {
      const at = this.spot(group);
      // A trail back along the way they came, for the others to stand on.
      const back = Math.min(group.along, 4);
      for (let k = back; k > 0; k -= CRUMB) {
        const middle = at.middle && { ...at.middle, x: at.middle.x - at.dx * k, z: at.middle.z - at.dz * k };
        group.trail.push({ x: at.x - at.dx * k, y: at.y, z: at.z - at.dz * k, d: back - k, middle });
      }
      group.walked = back;
      group.trail.push({ x: at.x, y: at.y, z: at.z, d: back, middle: at.middle && { ...at.middle } });
      this.trailEnds(group);
      const yaw = Math.atan2(-at.dx, -at.dz);
      members.forEach(({ id, kind }, i) => {
        const person = this.people.spawn(world, { id, kind, x: at.x, z: at.z, facing: yawToFacing(yaw), pose: 'standing' });
        const rig = rigOf(person.mesh)!;
        // A stride cycle covers four times the leg's reach forward, at the shared cadence.
        const pace = 4 * personDims(person.look).legH * Math.sin(rig.gait.hip) * WALK_CADENCE;
        const walker: Walker = {
          index: this.all.length, person, group, pace, behind: 0, aside: 0, ox: 0, oz: 0, moved: 0, tx: at.x, tz: at.z, yaw,
          x: at.x, y: at.y, z: at.z, heading: person.mesh.rotation.y, walking: false, solid: false, away: false, adult: canBeWounded(kind),
        };
        if (i > 0) this.place(walker, group.type === 'family' && !canBeWounded(kind));
        const to = i > 0 ? this.target(group, walker) : at;
        this.goal(walker, to.x, to.z, to.middle);
        this.moveTo(walker, this.gx, at.y, this.gz);
        // Moved from step to step, and only there to bump into when you are close.
        person.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, false);
        person.body.setEnabled(false);
        group.members.push(walker);
        this.all.push(walker);
      });
      this.groups.push(group);
    }
    this.packTogether();
    const count = this.all.length;
    this.next = new Int32Array(count);
    this.rank = new Int32Array(count);
    this.cellOf = new Int32Array(count);
    this.listed = new Uint8Array(count);
    this.dirty = new Int32Array(count);
    this.isDirty = new Uint8Array(count);
    this.xs = new Float64Array(count);
    this.zs = new Float64Array(count);
    this.refill = true;
  }

  /** Public paths connected to the sidewalk network nearest the player spawn. */
  private publicComponent(): Set<number> {
    const { nodes, ways } = this.network;
    const { x, z } = this.player.position;
    let nearest = -1;
    let distance = Infinity;
    nodes.forEach((node, i) => {
      if (!node.ways.some((way) => ways[way].kind === 'sidewalk')) return;
      const d = len(x - node.x, z - node.z);
      if (d < distance) {
        nearest = i;
        distance = d;
      }
    });
    const connected = new Set<number>();
    if (nearest === -1) return connected;
    connected.add(nearest);
    for (const at of connected) {
      for (const index of nodes[at].ways) {
        const way = ways[index];
        if (way.kind !== 'path') connected.add(way.a === at ? way.b : way.a);
      }
    }
    return connected;
  }

  private freeSidewalk(
    starts: readonly { x: number; z: number }[], trunks: readonly Point[],
    connected: ReadonlySet<number>, groupId: number, rng: Rng, settings: typeof MISSION_SETTINGS,
  ): Group {
    const occupied = [
      ...starts,
      ...trunks.map(([x, z]) => ({ x, z })),
      ...this.people.people.map(({ mesh }) => mesh.position),
      this.player.position,
    ];
    const { fallbackSpacing, fallbackClearance } = settings;
    for (const { i, w } of crowdedSidewalks(this.network, this.settings.crowd)) {
      if (!connected.has(w.a)) continue;
      const group: Group = {
        id: groupId, type: 'alone', members: [], rng, way: i, from: w.a, leg: this.legs[2 * i], along: w.length / 2,
        lane: 0, trail: [], walked: 0, lastX: 0, lastZ: 0, lastD: 0, untilPause: this.settings.pauseEvery[1], pause: 0,
        untilIndoors: 0, entering: false, indoors: 0, untilShuffle: 0, pace: Infinity, led: true, lx: 0, lz: 0,
        ...firstTurn(), level: 0,
      };
      for (let along = Math.min(fallbackSpacing, w.length / 2); along < w.length; along += fallbackSpacing) {
        group.along = along;
        const at = this.spot(group);
        if (occupied.every((point) => len(at.x - point.x, at.z - point.z) >= fallbackClearance)) return group;
      }
    }
    throw new Error('Mission 01 could not find a free connected sidewalk');
  }

  /**
   * Copies of the groups and walkers made one after the other, so they lie together in memory
   * rather than each between its person's model parts (see `Walker.x`).
   */
  private packTogether(): void {
    for (let gi = 0; gi < this.groups.length; gi++) {
      const g: Group = { ...this.groups[gi] };
      g.members = g.members.map((w) => (this.all[w.index] = { ...w, group: g }));
      g.pace = this.paceOf(g);
      g.led = g.members.length > 0 && g.members[0].adult;
      this.homeIn(g);
      this.groups[gi] = g;
    }
  }

  /** The legs of every way, both ways. */
  private makeLegs(): void {
    const { ways, nodes } = this.network;
    this.legs = [];
    ways.forEach((way, i) => {
      for (const forward of [true, false]) {
        const a = nodes[forward ? way.a : way.b];
        const b = nodes[forward ? way.b : way.a];
        const [roadMiddle, roadHalf] = roadAcross(way);
        this.legs.push({
          way: i, kind: way.kind, length: way.length, from: forward ? way.a : way.b, to: forward ? way.b : way.a, forward,
          ax: a.x, az: a.z, dx: (b.x - a.x) / way.length, dz: (b.z - a.z) / way.length,
          cornerA: !!a.corner, cornerB: !!b.corner, roadMiddle, roadHalf,
        });
      }
    });
  }

  /** The leader is now on `way`, from node `from`. */
  private setWay(g: Group, way: number, from: number): void {
    g.way = way;
    g.from = from;
    g.leg = this.legs[2 * way + (from === this.network.ways[way].a ? 0 : 1)];
  }

  /** Remember where the leader stands (after they may have moved, or another took the lead). */
  private homeIn(g: Group): void {
    if (!g.members.length) return;
    g.lx = g.members[0].x;
    g.lz = g.members[0].z;
  }

  /** Remember the trail's last point (after it changed). */
  private trailEnds(g: Group): void {
    const last = g.trail[g.trail.length - 1];
    g.lastX = last.x;
    g.lastZ = last.z;
    g.lastD = last.d;
  }

  /** The slowest member's pace. */
  private paceOf(g: Group): number {
    let pace = Infinity;
    for (const m of g.members) pace = Math.min(pace, m.pace);
    return pace;
  }

  /** Put someone there: their own copy and their model. */
  private moveTo(w: Walker, x: number, y: number, z: number): void {
    w.x = x;
    w.y = y;
    w.z = z;
    w.person.mesh.position.set(x, y, z);
    this.touch(w);
  }

  /** The grid has to hear about them at the next step (they moved, or went in). */
  private touch(w: Walker): void {
    if (this.refill || this.isDirty[w.index]) return;
    this.isDirty[w.index] = 1;
    this.dirty[this.dirtyCount++] = w.index;
  }

  /** The neighbour grid over the walk network, cells lined up with multiples of CELL. */
  private makeGrid(): void {
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (const n of this.network.nodes) {
      minX = Math.min(minX, n.x);
      minZ = Math.min(minZ, n.z);
      maxX = Math.max(maxX, n.x);
      maxZ = Math.max(maxZ, n.z);
    }
    if (!(minX <= maxX)) minX = minZ = maxX = maxZ = 0;
    const x0 = Math.floor(minX / CELL) - MARGIN;
    const z0 = Math.floor(minZ / CELL) - MARGIN;
    const nx = Math.floor(maxX / CELL) + MARGIN - x0 + 1;
    const nz = Math.floor(maxZ / CELL) + MARGIN - z0 + 1;
    this.grid = { x0, z0, nx, nz };
    this.head = new Int32Array(nx * nz).fill(-1);
    this.trees = new Array(nx * nz);
  }

  /** The grid cell of a point; outside the grid, the nearest edge cell. */
  private cell(x: number, z: number): number {
    const { x0, z0, nx, nz } = this.grid;
    const i = Math.max(0, Math.min(nx - 1, Math.floor(x / CELL) - x0));
    const j = Math.max(0, Math.min(nz - 1, Math.floor(z / CELL) - z0));
    return i * nz + j;
  }

  /** Where a follower walks: a child behind and to a side, a second adult beside the leader. */
  private place(w: Walker, child: boolean): void {
    const s = this.settings;
    const { rng } = w.group;
    if (child) {
      w.behind = rng.range(...s.childBehind);
      w.aside = rng.range(-s.childAside, s.childAside);
    } else {
      w.behind = s.pairBehind;
      w.aside = rng.chance(0.5) ? s.pairAside : -s.pairAside;
    }
  }

  /** The leader's place on their way: position, height and direction. The result is reused: copy what is kept. */
  private spot(g: Group): Spot {
    const leg = g.leg;
    const { dx, dz, kind } = leg;
    // Front paths are narrow: walk their middle.
    let lane = kind === 'path' || kind === 'parkPath' ? 0 : g.lane;
    // Round a corner along the middle: keeping right would swing out into the lot or the road.
    const ease = this.settings.cornerEase;
    if (leg.cornerA) lane *= Math.min(1, g.along / ease);
    if (leg.cornerB) lane *= Math.min(1, (leg.length - g.along) / ease);
    const at = this.at;
    at.x = leg.ax + dx * g.along - dz * lane;
    at.y = heightAt(leg.roadMiddle, leg.roadHalf, leg.forward ? g.along : leg.length - g.along);
    at.z = leg.az + dz * g.along + dx * lane;
    at.dx = dx;
    at.dz = dz;
    if (kind === 'sidewalk' || isCrossing(kind)) {
      const m = (at.middle = this.atMiddle);
      m.x = leg.ax + dx * g.along;
      m.z = leg.az + dz * g.along;
      m.dx = dx;
      m.dz = dz;
    } else at.middle = null;
    return at;
  }

  /** Where someone heads for (into `gx`, `gz`): their spot plus how far they stepped aside, kept on a narrow way. */
  private goal(w: Walker, x: number, z: number, middle: Middle | null): void {
    let gx = x + w.ox;
    let gz = z + w.oz;
    if (middle) {
      // How far right of the middle that is.
      const right = (gx - middle.x) * -middle.dz + (gz - middle.z) * middle.dx;
      const over = right - Math.max(-this.settings.stray, Math.min(this.settings.stray, right));
      gx += middle.dz * over;
      gz -= middle.dx * over;
    }
    this.gx = gx;
    this.gz = gz;
  }

  /** The spot `behind` the leader on their trail, `aside` metres to its right. The result is reused. */
  private target(g: Group, w: Walker): Aim {
    const d = g.walked - w.behind;
    const t = g.trail;
    let i = t.length - 1;
    while (i > 0 && t[i - 1].d > d) i--;
    const b = t[i];
    const a = t[Math.max(0, i - 1)];
    const k = b.d > a.d ? Math.max(0, Math.min(1, (d - a.d) / (b.d - a.d))) : 1;
    const l = len(b.x - a.x, b.z - a.z) || 1;
    // Nobody walks beside a front path or a door.
    const narrow = g.leg.kind === 'path' ? 0 : w.aside;
    const aim = this.aim;
    aim.x = a.x + (b.x - a.x) * k - ((b.z - a.z) / l) * narrow;
    aim.y = k < 0.5 ? a.y : b.y;
    aim.z = a.z + (b.z - a.z) * k + ((b.x - a.x) / l) * narrow;
    aim.middle = (k < 0.5 ? a : b).middle;
    return aim;
  }

  update(dt: number): void {
    if (!this.groups.length) return;
    // Only after someone was hit or frightened can anyone have left a group.
    const taken = this.people.casualties.taken;
    const check = taken !== this.taken;
    this.taken = taken;
    this.fillHash(check);
    const { stepEvery, avoidEvery } = this.settings;
    const { frame, time } = this.world!.clock;
    const incidents = this.incidents;
    const audit = this.world!.lodAudit;
    const perLevel = this.perLevel;
    perLevel[0] = perLevel[1] = perLevel[2] = 0;
    for (const g of this.groups) {
      if (check) this.drop(g);
      // Nobody left, or only children whose adult is gone.
      if (!g.led) continue;
      if (g.indoors > 0) {
        // Indoors counts down every step, and owed time starts again when they come out.
        g.turnFrame = frame;
        g.turnTime = time;
        g.indoors -= dt;
        if (g.indoors <= 0) {
          this.comeOut(g);
          this.homeIn(g);
        }
        continue;
      }
      // Simulation LOD: the level of the leader's cell sets how often the group steps, the groups
      // in turn (`stepEvery`), each step covering the time since its last (`rhythm.ts`).
      const level = incidents ? incidents.level(g.lx, g.lz) : 0;
      const every = stepEvery[level];
      perLevel[level]++;
      g.level = level;
      const turn = g.id + frame;
      if (!due(frame, g.id, every)) continue;
      // `?simLodCheck=1`: no group goes longer without a turn than the coarsest period.
      if (audit.on && frame - g.turnFrame > stepEvery[stepEvery.length - 1]) audit.violations.late++;
      const gdt = take(g, frame, time, dt);
      this.groupStep = turn / every;
      this.avoidStride = Math.max(1, Math.ceil(avoidEvery / every));
      this.lead(g, gdt);
      this.homeIn(g);
      for (let i = 1; i < g.members.length; i++) this.follow(g, g.members[i], gdt);
      if (g.entering && g.members.every((w) => w.away)) {
        g.indoors = g.rng.range(...this.settings.indoorsFor);
        g.entering = false;
      }
    }
    this.bodies();
  }

  /** Whoever was hit or frightened leaves the group; an adult left over takes the lead. */
  private drop(g: Group): void {
    let hit = false;
    for (const w of g.members) if (w.person.wounded) hit = true;
    if (!hit) return;
    this.dropHit(g);
    this.homeIn(g);
  }

  private dropHit(g: Group): void {
    const led = g.members[0];
    g.members = g.members.filter((w) => !w.person.wounded);
    g.pace = this.paceOf(g);
    // Who is in the group, and in which order, changed: the grid is filled anew.
    this.refill = true;
    if (!led.person.wounded) return;
    const next = g.members.findIndex((w) => w.adult);
    g.led = next >= 0;
    if (next < 0) {
      // Children left without an adult stay where they are; any still in the door come out.
      for (const w of g.members) {
        this.rest(w);
        if (w.away && !g.entering && g.indoors <= 0) this.appear(w, led.x, led.y, led.z);
      }
      return;
    }
    const [leader] = g.members.splice(next, 1);
    g.members.unshift(leader);
    // Not out of the door yet: they come out where the leader was.
    if (leader.away && !g.entering && g.indoors <= 0) this.appear(leader, led.x, led.y, led.z);
  }

  private lead(g: Group, dt: number): void {
    const w = g.members[0];
    const s = this.settings;
    g.untilIndoors -= dt;
    if (g.type === 'family' && (g.untilShuffle -= dt) <= 0) {
      g.untilShuffle = g.rng.range(...s.shuffleEvery);
      for (let i = 1; i < g.members.length; i++) if (!g.members[i].adult) this.place(g.members[i], true);
    }
    const pace = g.pace;
    if (g.entering) {
      // Indoors already: the trail runs on so the others walk up to the door.
      g.walked += pace * dt;
      return;
    }
    const leg = g.leg;
    const p = w;
    let waiting = false;
    for (let i = 1; i < g.members.length; i++) {
      const m = g.members[i];
      if (!m.away && (m.x - p.x) ** 2 + (m.z - p.z) ** 2 > s.waitBeyond ** 2) waiting = true;
    }
    if (g.pause > 0) g.pause -= dt;
    else if ((g.untilPause -= dt) <= 0 && leg.kind !== 'path' && !isCrossing(leg.kind)) {
      g.pause = g.rng.range(...s.pauseFor);
      g.untilPause = g.rng.range(...s.pauseEvery);
    }
    if (g.pause > 0 || waiting) {
      this.rest(w);
      return;
    }

    let at = this.spot(g);
    // Only go on when they are keeping up with their place (others may be in the way).
    this.goal(w, at.x, at.z, at.middle);
    if ((this.gx - p.x) ** 2 + (this.gz - p.z) ** 2 < 0.36) {
      g.along += pace * dt;
      if (g.along >= leg.length) {
        const end = leg.to;
        const doorIndex = this.network.nodes[end].door;
        const door = doorIndex === undefined ? undefined : this.network.doors[doorIndex];
        if (door && (!door.publicSite || this.buildings.publicEntranceOpen(door.building))) {
          g.along = leg.length;
          g.entering = true;
          this.entered++;
          this.vanish(w);
          return;
        }
        if (!this.turn(g, end, w.person)) {
          g.along = leg.length;
          this.rest(w);
          return;
        }
      }
      at = this.spot(g);
      const step = len(at.x - g.lastX, at.z - g.lastZ);
      g.walked = g.lastD + step;
      if (step >= CRUMB) {
        const m = at.middle;
        g.trail.push({ x: at.x, y: at.y, z: at.z, d: g.walked, middle: m && { x: m.x, z: m.z, dx: m.dx, dz: m.dz } });
        g.lastX = at.x;
        g.lastZ = at.z;
        g.lastD = g.walked;
        // Nobody follows further back than this.
        while (g.trail.length > 2 && g.trail[1].d < g.walked - s.trail) g.trail.shift();
      }
    }
    this.walk(w, at, pace * s.catchUp.leader, dt);
  }

  /** Pick the next way at node `at`. False: wait there (a crossing that may not be used yet). */
  private turn(g: Group, at: number, person: Person): boolean {
    const { nodes, ways } = this.network;
    const node = nodes[at];
    const weights = this.settings.weights;
    const here = ways[g.way];
    const staysOutside = person.id === this.missionTargetId;
    const inwards = !staysOutside && g.untilIndoors <= 0;
    const leadsToDoor = (i: number) => ways[i].kind === 'path';
    let options = node.ways.filter((i) => i !== g.way);
    // Front paths are only taken on the way indoors (or out): where there is another way, take
    // that. Along a path itself there is nothing else.
    const door = inwards && here.kind !== 'path' ? options.find(leadsToDoor) : undefined;
    const other = options.filter((i) => !leadsToDoor(i));
    if (door !== undefined) options = [door];
    else if (staysOutside || other.length) options = other;
    // A dead end: back the way we came.
    if (!options.length) options = [g.way];
    const weight = (i: number) => {
      const kind = ways[i].kind;
      if (kind === 'path') return 1;
      // Once across, walk on rather than straight back over.
      if (isCrossing(kind) && isCrossing(here.kind)) return 0.05;
      if ((kind === 'park' || kind === 'square') && kind === here.kind) return weights.inside;
      return weights[kind];
    };
    let pick = g.rng.next() * options.reduce((sum, i) => sum + weight(i), 0);
    const next = options.find((i) => (pick -= weight(i)) < 0) ?? options[options.length - 1];
    if (isCrossing(ways[next].kind) && !this.mayCross(ways[next], person)) return false;
    g.along -= here.length;
    this.setWay(g, next, at);
    g.along = Math.max(0, Math.min(g.along, ways[next].length));
    return true;
  }

  private follow(g: Group, w: Walker, dt: number): void {
    const door = g.trail[g.trail.length - 1];
    // Just out of a door: each appears as the leader gets far enough ahead.
    if (w.away) {
      if (!g.entering && g.walked >= w.behind) this.appear(w, g.trail[0].x, g.trail[0].y, g.trail[0].z);
      return;
    }
    if (g.entering && g.walked - w.behind >= door.d && len(door.x - w.x, door.z - w.z) < this.settings.doorReach) {
      this.vanish(w);
      return;
    }
    const to = this.target(g, w);
    this.walk(w, to, w.pace * this.settings.catchUp.follower, dt);
  }

  /** Move towards a spot, stepping aside for others, and show it. */
  private walk(w: Walker, to: Aim, most: number, dt: number): void {
    const { x, y, z } = to;
    const p = w;
    // Stepping aside is worked out every few of the group's steps, its walkers in turn, for that
    // many steps' time (`avoidEvery`): it changes slowly, and it is the dearest part of a step.
    const k = this.avoidStride;
    if (k === 1 || (w.index + this.groupStep) % k === 0) this.avoid(w, k * dt);
    const leading = (x - w.tx) ** 2 + (z - w.tz) ** 2 > (0.2 * w.pace * dt) ** 2;
    w.tx = x;
    w.tz = z;
    this.goal(w, x, z, to.middle);
    const dx = this.gx - p.x;
    const dz = this.gz - p.z;
    const far = Math.sqrt(dx * dx + dz * dz);
    const step = Math.min(far, most * dt);
    // Their spot stands still and they are close enough: stand, rather than shuffle after every
    // small change.
    if (far < 1e-4 || (!leading && far < (w.moved > 0 ? 0.04 : 0.2))) {
      this.rest(w);
      return;
    }
    this.moveTo(w, p.x + (dx / far) * step, p.y + Math.max(-dt, Math.min(dt, y - p.y)), p.z + (dz / far) * step);
    w.moved = step;
    if (far > 0.01) w.yaw = Math.atan2(-dx, -dz);
    const heading = turnTo(w.heading, w.yaw, TURN * dt);
    const { mesh } = w.person;
    // Only a real turn is written: setting a three.js rotation also works out its quaternion.
    if (Math.abs(heading - w.heading) > MIN_TURN) w.heading = mesh.rotation.y = heading;
    if (!w.walking) {
      w.walking = true;
      w.person.pose = 'walking';
      mesh.userData.pose = 'walking';
    }
  }

  /** Stand still (a pause, waiting). Others can still make them step aside, next time they walk. */
  private rest(w: Walker): void {
    w.moved = 0;
    if (!w.walking) return;
    w.walking = false;
    w.person.pose = 'standing';
    applyPose(w.person.mesh, 'standing');
    w.person.revision++;
  }

  private vanish(w: Walker): void {
    this.rest(w);
    w.person.away = w.away = true;
    w.person.body.setEnabled(false);
    w.solid = false;
    this.touch(w);
  }

  private appear(w: Walker, x: number, y: number, z: number): void {
    const { person } = w;
    person.away = w.away = false;
    this.moveTo(w, x, y, z);
    w.ox = w.oz = 0;
    // Drawn again where they are now.
    person.revision++;
  }

  /** All indoors long enough: out of a front door somewhere (big buildings more often), the leader first. */
  private comeOut(g: Group): void {
    const { doors, nodes } = this.network;
    const available = this.hasPublicDoors ? doors.filter((door) => !door.publicSite || this.buildings.publicEntranceOpen(door.building)) : doors;
    if (!available.length) {
      g.indoors = this.settings.indoorsFor[0];
      return;
    }
    g.indoors = 0;
    let d = g.rng.range(0, available.length === doors.length ? this.doorFloor : available.reduce((sum, door) => sum + door.floor, 0));
    const door = available.find((x) => (d -= x.floor) < 0) ?? available[g.rng.int(0, available.length - 1)];
    const node = nodes[door.node];
    this.setWay(g, node.ways[0], door.node);
    g.along = 0;
    g.trail = [{ x: node.x, y: ROAD_SETTINGS.kerbHeight, z: node.z, d: 0, middle: null }];
    this.trailEnds(g);
    g.walked = 0;
    g.pause = 0;
    g.untilPause = g.rng.range(...this.settings.pauseEvery);
    g.untilIndoors = g.rng.range(...this.settings.outdoorsFor);
    const at = this.spot(g);
    const leader = g.members[0];
    this.appear(leader, node.x, ROAD_SETTINGS.kerbHeight, node.z);
    leader.yaw = leader.heading = leader.person.mesh.rotation.y = Math.atan2(-at.dx, -at.dz);
    for (let i = 1; i < g.members.length; i++) g.members[i].person.mesh.rotation.y = g.members[i].heading = g.members[i].yaw = leader.yaw;
    this.exited++;
  }

  /**
   * Brings the neighbour grid to where everyone stands now. Only those who moved or went in since
   * the last step are looked at; after anyone was hit (`check`) or a group changed, it is filled
   * anew. Every cell lists its walkers in group order either way, so the stepping aside adds them
   * up in the same order as ever.
   */
  private fillHash(check: boolean): void {
    if (check || this.refill) this.refillHash();
    else this.updateHash();
    this.refill = false;
    for (let i = 0; i < this.dirtyCount; i++) this.isDirty[this.dirty[i]] = 0;
    this.dirtyCount = 0;
  }

  private refillHash(): void {
    const { head, next, xs, zs, rank, cellOf, listed, all } = this;
    for (let k = 0; k < all.length; k++) {
      if (listed[k]) head[cellOf[k]] = -1;
      listed[k] = 0;
    }
    let r = all.length;
    // Backwards, each put in front: every cell then lists its walkers in group order.
    for (let gi = this.groups.length - 1; gi >= 0; gi--) {
      const members = this.groups[gi].members;
      for (let mi = members.length - 1; mi >= 0; mi--) {
        const w = members[mi];
        const k = w.index;
        rank[k] = --r;
        if (w.person.away || w.person.wounded) continue;
        xs[k] = w.x;
        zs[k] = w.z;
        const c = this.cell(w.x, w.z);
        next[k] = head[c];
        head[c] = k;
        cellOf[k] = c;
        listed[k] = 1;
      }
    }
  }

  private updateHash(): void {
    const { head, next, xs, zs, rank, cellOf, listed, all, dirty } = this;
    for (let i = 0; i < this.dirtyCount; i++) {
      const k = dirty[i];
      const w = all[k];
      const c = w.away ? -1 : this.cell(w.x, w.z);
      if (c >= 0) {
        xs[k] = w.x;
        zs[k] = w.z;
      }
      if (listed[k]) {
        if (cellOf[k] === c) continue;
        // Out of their old cell.
        const old = cellOf[k];
        let before = -1;
        let at = head[old];
        while (at !== k) {
          before = at;
          at = next[at];
        }
        if (before < 0) head[old] = next[k];
        else next[before] = next[k];
        listed[k] = 0;
      }
      if (c < 0) continue;
      // Into the new one, in group order.
      let before = -1;
      let at = head[c];
      while (at >= 0 && rank[at] < rank[k]) {
        before = at;
        at = next[at];
      }
      next[k] = at;
      if (before < 0) head[c] = k;
      else next[before] = k;
      cellOf[k] = c;
      listed[k] = 1;
    }
  }

  /** Step aside from whoever is close: other walkers, tree trunks and you. */
  private avoid(w: Walker, dt: number): void {
    const s = this.settings;
    const p = w;
    const yaw = w.heading;
    // Your own right, so two who meet head on pass each other.
    const rx = Math.cos(yaw) * s.rightBias;
    const rz = -Math.sin(yaw) * s.rightBias;
    const px0 = p.x;
    const pz0 = p.z;
    let px = 0;
    let pz = 0;
    let most = s.aside;
    // Written out rather than a shared helper: this runs for every neighbour of everyone, every
    // step. Squared distances first. Each push: away from (x, z) and a little to the right.
    const { head, next, xs, zs, trees } = this;
    const { x0, z0, nx, nz } = this.grid;
    const space = s.space;
    const treeSpace = s.treeSpace;
    // Nobody's room is wider than a cell: only the cells on the near sides matter.
    const fx = px0 / CELL - Math.floor(px0 / CELL);
    const fz = pz0 / CELL - Math.floor(pz0 / CELL);
    const reach = Math.max(space, treeSpace) / CELL;
    // Kept inside the grid (where `cell` puts anyone who strayed beyond it), each cell once.
    const ci = Math.floor(px0 / CELL) - x0;
    const cj = Math.floor(pz0 / CELL) - z0;
    const i0 = Math.max(0, Math.min(nx - 1, ci + (fx < reach ? -1 : 0)));
    const i1 = Math.max(0, Math.min(nx - 1, ci + (fx > 1 - reach ? 1 : 0)));
    const j0 = Math.max(0, Math.min(nz - 1, cj + (fz < reach ? -1 : 0)));
    const j1 = Math.max(0, Math.min(nz - 1, cj + (fz > 1 - reach ? 1 : 0)));
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const c = i * nz + j;
        for (let k = head[c]; k >= 0; k = next[k]) {
          if (k === w.index) continue;
          const dx = px0 - xs[k];
          const dz = pz0 - zs[k];
          const d2 = dx * dx + dz * dz;
          if (d2 >= space * space || d2 === 0) continue;
          const d = Math.sqrt(d2);
          const f = ((space - d) / space) * 2;
          px += (dx / d + rx) * f;
          pz += (dz / d + rz) * f;
        }
        const trunks = trees[c];
        if (trunks)
          for (let t = 0; t < trunks.length; t += 2) {
            const dx = px0 - trunks[t];
            const dz = pz0 - trunks[t + 1];
            const d2 = dx * dx + dz * dz;
            if (d2 >= treeSpace * treeSpace || d2 === 0) continue;
            const d = Math.sqrt(d2);
            const f = ((treeSpace - d) / treeSpace) * 4;
            px += (dx / d + rx) * f;
            pz += (dz / d + rz) * f;
          }
      }
    }
    const you = this.player.position;
    {
      const room = s.playerSpace;
      const dx = px0 - you.x;
      const dz = pz0 - you.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < room * room && d2 !== 0) {
        const d = Math.sqrt(d2);
        const f = ((room - d) / room) * 5;
        px += (dx / d + rx) * f;
        pz += (dz / d + rz) * f;
        most = s.asideForYou;
      }
    }
    // Pushed away, and drifting back to their own line once there is room.
    w.ox += (px - w.ox * 1.2) * dt;
    w.oz += (pz - w.oz * 1.2) * dt;
    const l2 = w.ox * w.ox + w.oz * w.oz;
    if (l2 > most * most) {
      const k = most / Math.sqrt(l2);
      w.ox *= k;
      w.oz *= k;
    }
  }

  /** Bodies only near you, who is the only one to bump into them. */
  private bodies(): void {
    const you = this.player.position;
    const range = this.settings.bodyRange;
    for (const g of this.groups) {
      for (const w of g.members) {
        // The walker's own copy first: most are far away, and their person is not read at all.
        const close = Math.abs(w.x - you.x) < range && Math.abs(w.z - you.z) < range;
        if (!close && !w.solid) continue;
        const { person } = w;
        if (person.wounded) continue;
        const p = w;
        const near = close && !person.away;
        const { body } = person;
        const centre = { x: p.x, y: p.y + person.look.height / 2, z: p.z };
        if (!near) body.setEnabled(false);
        else if (!w.solid) {
          body.setEnabled(true);
          body.setTranslation(centre, false);
        }
        if (near) body.setNextKinematicTranslation(centre);
        w.solid = near;
      }
    }
  }

  walkers(): WalkerSnapshot[] {
    return this.groups.flatMap((g) =>
      g.members.map(({ person }, i) => ({
        id: person.id,
        group: g.id,
        type: g.type,
        leader: i === 0,
        indoors: person.away,
        surface: this.network.ways[g.way].kind,
        x: round(person.mesh.position.x),
        y: round(person.mesh.position.y),
        z: round(person.mesh.position.z),
        facing: round(yawToFacing(person.mesh.rotation.y), 2),
        level: g.level,
        turn: g.turnFrame,
      })),
    );
  }

  snapshot() {
    if (!this.groups.length) return null;
    const all = this.groups.flatMap((g) => g.members);
    const out = all.filter((w) => !w.person.away);
    const kinds = (type: GroupType) => this.groups.filter((g) => g.type === type).length;
    return {
      total: all.length,
      outdoors: out.length,
      indoors: all.length - out.length,
      children: all.filter((w) => !canBeWounded(w.person.kind)).length,
      families: kinds('family'),
      pairs: kinds('pair'),
      crossing: this.groups.filter((g) => g.indoors <= 0 && isCrossing(this.network.ways[g.way].kind)).length,
      standing: out.filter((w) => w.person.pose === 'standing').length,
      /** Groups that went in at a door, and that came out of one, since the start. */
      entered: this.entered,
      exited: this.exited,
      doors: this.network.doors.length,
    };
  }
}
