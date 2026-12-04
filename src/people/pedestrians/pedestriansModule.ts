/**
 * The town's walkers. Every group has a leader who wanders the walk network (network.ts); the
 * others follow the leader's own trail, so they never cut through a wall or across a road. They
 * stop now and then, go indoors through a front door and, a while later, come out of another one.
 * The people themselves belong to the people module, which draws them and takes over anyone who is
 * hit or frightened; from then on they are no longer ours.
 */
import RAPIER from '@dimforge/rapier3d-compat';
import type { Point } from '../../core/geometry2d';
import { round, yawToFacing } from '../../core/math';
import type { GameModule } from '../../core/module';
import type { Rng } from '../../core/rng';
import type { World } from '../../core/world';
import type { BuildingsModule } from '../../buildings/buildingsModule';
import type { FoliageModule } from '../../foliage/foliageModule';
import type { PlayerModule } from '../../player/player';
import type { RoadsModule } from '../../world/roads/roadsModule';
import { ROAD_SETTINGS } from '../../world/roads/settings';
import { canBeWounded } from '../damage';
import { personDims } from '../look';
import type { PeopleModule, Person } from '../people';
import { peopleSettings, type PeopleSettings } from '../settings';
import { WALK_CADENCE, applyPose, rigOf } from '../walk';
import { planGroups, type GroupType } from './groups';
import { buildNetwork, crowdedSidewalks, heightOn, isCrossing, type WalkNetwork, type Way, type WayKind } from './network';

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
  /** Their body is there to be bumped into (they are near you). */
  solid: boolean;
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
  along: number;
  /** How far right of the way's middle the leader walks. */
  lane: number;
  trail: Crumb[];
  /** Length of the trail from its start. */
  walked: number;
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
}

const CELL = 2;
const cellKey = (x: number, z: number) => (Math.floor(x / CELL) + 5000) * 10000 + Math.floor(z / CELL) + 5000;

const CRUMB = 0.3;
const TURN = 7;
const turnTo = (yaw: number, want: number, most: number) => {
  const diff = Math.atan2(Math.sin(want - yaw), Math.cos(want - yaw));
  return yaw + Math.max(-most, Math.min(most, diff));
};

export class PedestriansModule implements GameModule {
  readonly id = 'pedestrians';
  settings!: PeopleSettings;
  network: WalkNetwork = { nodes: [], ways: [], doors: [] };
  private doorFloor = 0;
  readonly groups: Group[] = [];
  private readonly hash = new Map<number, Walker[]>();
  private readonly trees = new Map<number, Point[]>();
  private entered = 0;
  private exited = 0;

  constructor(
    private readonly people: PeopleModule,
    private readonly player: PlayerModule,
  ) {}

  /** Whether the walker may step onto this crossing now. Traffic will answer here. */
  mayCross: (way: Way, person: Person) => boolean = () => true;

  /**
   * Towns with buildings get walkers; a city with hand-written streets only when its
   * `settings.people` asks for them.
   */
  init(world: World): void {
    this.settings = peopleSettings(world.city);
    const town = world.modules.find((m): m is RoadsModule => m.id === 'roads')?.town;
    const { town: spec, settings } = world.city;
    const wanted = spec ? spec.buildings !== false : settings?.people !== undefined;
    if (!town || !wanted || this.settings.perLot === 0) return;

    const trunks = world.get<FoliageModule>('foliage').plants.filter((p) => p.species === 'tree').map((p): Point => [p.x, p.z]);
    for (const t of trunks) {
      const key = cellKey(t[0], t[1]);
      let list = this.trees.get(key);
      if (!list) this.trees.set(key, (list = []));
      list.push(t);
    }
    const s = this.settings;
    this.network = buildNetwork(town, world.get<BuildingsModule>('buildings').lots, trunks, s, world.seed);

    // Everyone starts somewhere along the sidewalks, more of them along long ways near big buildings.
    const sidewalks = crowdedSidewalks(this.network, s.crowd);
    this.doorFloor = this.network.doors.reduce((sum, d) => sum + d.floor, 0);
    const total = sidewalks.reduce((sum, { weight }) => sum + weight, 0);
    if (!total) return;
    const rng = world.rng.fork('pedestrians');
    let n = 0;
    planGroups(town.lots.length * s.perLot, s, rng.fork('groups')).forEach((plan, id) => {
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
        along: own.range(0, start.w.length),
        lane: own.range(...s.keepRight),
        trail: [],
        walked: 0,
        untilPause: own.range(0, s.pauseEvery[1]),
        pause: 0,
        untilIndoors: own.range(0, s.outdoorsFor[1]),
        entering: false,
        indoors: 0,
        untilShuffle: own.range(2, 8),
      };
      const at = this.spot(group);
      // A trail back along the way they came, for the others to stand on.
      const back = Math.min(group.along, 4);
      for (let k = back; k > 0; k -= CRUMB) {
        const middle = at.middle && { ...at.middle, x: at.middle.x - at.dx * k, z: at.middle.z - at.dz * k };
        group.trail.push({ x: at.x - at.dx * k, y: at.y, z: at.z - at.dz * k, d: back - k, middle });
      }
      group.walked = back;
      group.trail.push({ x: at.x, y: at.y, z: at.z, d: back, middle: at.middle });
      const yaw = Math.atan2(-at.dx, -at.dz);
      plan.kinds.forEach((kind, i) => {
        const person = this.people.spawn(world, { id: `walker-${n++}`, kind, x: at.x, z: at.z, facing: yawToFacing(yaw), pose: 'standing' });
        const rig = rigOf(person.mesh)!;
        // A stride cycle covers four times the leg's reach forward, at the shared cadence.
        const pace = 4 * personDims(person.look).legH * Math.sin(rig.gait.hip) * WALK_CADENCE;
        const walker: Walker = { person, group, pace, behind: 0, aside: 0, ox: 0, oz: 0, moved: 0, tx: at.x, tz: at.z, yaw, solid: false };
        if (i > 0) this.place(walker, plan.type === 'family' && !canBeWounded(kind));
        const to = i > 0 ? this.target(group, walker) : at;
        const on = this.goal(walker, to.x, to.z, to.middle);
        person.mesh.position.set(on.x, at.y, on.z);
        // Moved from step to step, and only there to bump into when you are close.
        person.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, false);
        person.body.setEnabled(false);
        group.members.push(walker);
      });
      this.groups.push(group);
    });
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

  /** The leader's place on their way: position, height and direction. */
  private spot(g: Group): { x: number; y: number; z: number; dx: number; dz: number; middle: Middle | null } {
    const way = this.network.ways[g.way];
    const a = this.network.nodes[g.from];
    const b = this.network.nodes[g.from === way.a ? way.b : way.a];
    const dx = (b.x - a.x) / way.length;
    const dz = (b.z - a.z) / way.length;
    // Front paths are narrow: walk their middle.
    let lane = way.kind === 'path' || way.kind === 'parkPath' ? 0 : g.lane;
    // Round a corner along the middle: keeping right would swing out into the lot or the road.
    const ease = this.settings.cornerEase;
    if (a.corner) lane *= Math.min(1, g.along / ease);
    if (b.corner) lane *= Math.min(1, (way.length - g.along) / ease);
    return {
      x: a.x + dx * g.along - dz * lane,
      y: heightOn(way, g.from === way.a ? g.along : way.length - g.along),
      z: a.z + dz * g.along + dx * lane,
      dx,
      dz,
      middle: way.kind === 'sidewalk' || isCrossing(way.kind) ? { x: a.x + dx * g.along, z: a.z + dz * g.along, dx, dz } : null,
    };
  }

  /** Where someone heads for: their spot plus how far they stepped aside, kept on a narrow way. */
  private goal(w: Walker, x: number, z: number, middle: Middle | null): { x: number; z: number } {
    let gx = x + w.ox;
    let gz = z + w.oz;
    if (middle) {
      // How far right of the middle that is.
      const right = (gx - middle.x) * -middle.dz + (gz - middle.z) * middle.dx;
      const over = right - Math.max(-this.settings.stray, Math.min(this.settings.stray, right));
      gx += middle.dz * over;
      gz -= middle.dx * over;
    }
    return { x: gx, z: gz };
  }

  /** The spot `behind` the leader on their trail, `aside` metres to its right. */
  private target(g: Group, w: Walker): { x: number; y: number; z: number; middle: Middle | null } {
    const d = g.walked - w.behind;
    const t = g.trail;
    let i = t.length - 1;
    while (i > 0 && t[i - 1].d > d) i--;
    const b = t[i];
    const a = t[Math.max(0, i - 1)];
    const k = b.d > a.d ? Math.max(0, Math.min(1, (d - a.d) / (b.d - a.d))) : 1;
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    // Nobody walks beside a front path or a door.
    const narrow = this.network.ways[g.way].kind === 'path' ? 0 : w.aside;
    return {
      x: a.x + (b.x - a.x) * k - ((b.z - a.z) / l) * narrow,
      y: k < 0.5 ? a.y : b.y,
      z: a.z + (b.z - a.z) * k + ((b.x - a.x) / l) * narrow,
      middle: (k < 0.5 ? a : b).middle,
    };
  }

  update(dt: number): void {
    if (!this.groups.length) return;
    this.fillHash();
    for (const g of this.groups) {
      this.drop(g);
      // Nobody left, or only children whose adult is gone.
      if (!g.members.length || !canBeWounded(g.members[0].person.kind)) continue;
      if (g.indoors > 0) {
        g.indoors -= dt;
        if (g.indoors <= 0) this.comeOut(g);
        continue;
      }
      this.lead(g, dt);
      for (let i = 1; i < g.members.length; i++) this.follow(g, g.members[i], dt);
      if (g.entering && g.members.every((w) => w.person.away)) {
        g.indoors = g.rng.range(...this.settings.indoorsFor);
        g.entering = false;
      }
    }
    this.bodies();
  }

  /** Whoever was hit or frightened leaves the group; an adult left over takes the lead. */
  private drop(g: Group): void {
    if (!g.members.some((w) => w.person.wounded)) return;
    const led = g.members[0];
    g.members = g.members.filter((w) => !w.person.wounded);
    if (!led.person.wounded) return;
    const next = g.members.findIndex((w) => canBeWounded(w.person.kind));
    if (next < 0) {
      // Children left without an adult stay where they are; any still in the door come out.
      const p = led.person.mesh.position;
      for (const w of g.members) {
        this.rest(w);
        if (w.person.away && !g.entering && g.indoors <= 0) this.appear(w, p.x, p.y, p.z);
      }
      return;
    }
    const [leader] = g.members.splice(next, 1);
    g.members.unshift(leader);
    // Not out of the door yet: they come out where the leader was.
    const p = led.person.mesh.position;
    if (leader.person.away && !g.entering && g.indoors <= 0) this.appear(leader, p.x, p.y, p.z);
  }

  private lead(g: Group, dt: number): void {
    const w = g.members[0];
    const s = this.settings;
    g.untilIndoors -= dt;
    if (g.type === 'family' && (g.untilShuffle -= dt) <= 0) {
      g.untilShuffle = g.rng.range(...s.shuffleEvery);
      for (let i = 1; i < g.members.length; i++) if (!canBeWounded(g.members[i].person.kind)) this.place(g.members[i], true);
    }
    let pace = Infinity;
    for (const m of g.members) pace = Math.min(pace, m.pace);
    if (g.entering) {
      // Indoors already: the trail runs on so the others walk up to the door.
      g.walked += pace * dt;
      return;
    }
    const way = this.network.ways[g.way];
    const p = w.person.mesh.position;
    let waiting = false;
    for (let i = 1; i < g.members.length; i++) {
      const { away, mesh } = g.members[i].person;
      if (!away && (mesh.position.x - p.x) ** 2 + (mesh.position.z - p.z) ** 2 > s.waitBeyond ** 2) waiting = true;
    }
    if (g.pause > 0) g.pause -= dt;
    else if ((g.untilPause -= dt) <= 0 && way.kind !== 'path' && !isCrossing(way.kind)) {
      g.pause = g.rng.range(...s.pauseFor);
      g.untilPause = g.rng.range(...s.pauseEvery);
    }
    if (g.pause > 0 || waiting) {
      this.rest(w);
      return;
    }

    let at = this.spot(g);
    // Only go on when they are keeping up with their place (others may be in the way).
    const goal = this.goal(w, at.x, at.z, at.middle);
    if ((goal.x - p.x) ** 2 + (goal.z - p.z) ** 2 < 0.36) {
      g.along += pace * dt;
      if (g.along >= way.length) {
        const end = g.from === way.a ? way.b : way.a;
        if (this.network.nodes[end].door !== undefined) {
          g.along = way.length;
          g.entering = true;
          this.entered++;
          this.vanish(w);
          return;
        }
        if (!this.turn(g, end, w.person)) {
          g.along = way.length;
          this.rest(w);
          return;
        }
      }
      at = this.spot(g);
      const last = g.trail[g.trail.length - 1];
      const step = Math.hypot(at.x - last.x, at.z - last.z);
      if (step >= CRUMB) {
        g.walked = last.d + step;
        g.trail.push({ x: at.x, y: at.y, z: at.z, d: g.walked, middle: at.middle });
        // Nobody follows further back than this.
        while (g.trail.length > 2 && g.trail[1].d < g.walked - s.trail) g.trail.shift();
      } else g.walked = last.d + step;
    }
    this.walk(w, at, pace * s.catchUp.leader, dt);
  }

  /** Pick the next way at node `at`. False: wait there (a crossing that may not be used yet). */
  private turn(g: Group, at: number, person: Person): boolean {
    const { nodes, ways } = this.network;
    const node = nodes[at];
    const weights = this.settings.weights;
    const here = ways[g.way];
    const inwards = g.untilIndoors <= 0;
    const leadsToDoor = (i: number) => ways[i].kind === 'path';
    let options = node.ways.filter((i) => i !== g.way);
    // Front paths are only taken on the way indoors (or out): where there is another way, take
    // that. Along a path itself there is nothing else.
    const door = inwards && here.kind !== 'path' ? options.find(leadsToDoor) : undefined;
    const other = options.filter((i) => !leadsToDoor(i));
    if (door !== undefined) options = [door];
    else if (other.length) options = other;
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
    g.way = next;
    g.from = at;
    g.along = Math.max(0, Math.min(g.along, ways[next].length));
    return true;
  }

  private follow(g: Group, w: Walker, dt: number): void {
    const door = g.trail[g.trail.length - 1];
    // Just out of a door: each appears as the leader gets far enough ahead.
    if (w.person.away) {
      if (!g.entering && g.walked >= w.behind) this.appear(w, g.trail[0].x, g.trail[0].y, g.trail[0].z);
      return;
    }
    const p = w.person.mesh.position;
    if (g.entering && g.walked - w.behind >= door.d && Math.hypot(door.x - p.x, door.z - p.z) < this.settings.doorReach) {
      this.vanish(w);
      return;
    }
    const to = this.target(g, w);
    this.walk(w, to, w.pace * this.settings.catchUp.follower, dt);
  }

  /** Move towards a spot, stepping aside for others, and show it. */
  private walk(w: Walker, to: { x: number; y: number; z: number; middle: Middle | null }, most: number, dt: number): void {
    const { x, y, z } = to;
    const { mesh } = w.person;
    const p = mesh.position;
    this.avoid(w, dt);
    const leading = (x - w.tx) ** 2 + (z - w.tz) ** 2 > (0.2 * w.pace * dt) ** 2;
    w.tx = x;
    w.tz = z;
    const goal = this.goal(w, x, z, to.middle);
    const dx = goal.x - p.x;
    const dz = goal.z - p.z;
    const far = Math.sqrt(dx * dx + dz * dz);
    const step = Math.min(far, most * dt);
    // Their spot stands still and they are close enough: stand, rather than shuffle after every
    // small change.
    if (far < 1e-4 || (!leading && far < (w.moved > 0 ? 0.04 : 0.2))) {
      this.rest(w);
      return;
    }
    p.x += (dx / far) * step;
    p.z += (dz / far) * step;
    p.y += Math.max(-dt, Math.min(dt, y - p.y));
    w.moved = step;
    if (far > 0.01) w.yaw = Math.atan2(-dx, -dz);
    mesh.rotation.y = turnTo(mesh.rotation.y, w.yaw, TURN * dt);
    w.person.pose = 'walking';
    mesh.userData.pose = 'walking';
  }

  /** Stand still (a pause, waiting). Others can still make them step aside, next time they walk. */
  private rest(w: Walker): void {
    w.moved = 0;
    if (w.person.pose === 'standing') return;
    w.person.pose = 'standing';
    applyPose(w.person.mesh, 'standing');
    w.person.revision++;
  }

  private vanish(w: Walker): void {
    this.rest(w);
    w.person.away = true;
    w.person.body.setEnabled(false);
    w.solid = false;
  }

  private appear(w: Walker, x: number, y: number, z: number): void {
    const { person } = w;
    person.away = false;
    person.mesh.position.set(x, y, z);
    w.ox = w.oz = 0;
    // Drawn again where they are now.
    person.revision++;
  }

  /** All indoors long enough: out of a front door somewhere (big buildings more often), the leader first. */
  private comeOut(g: Group): void {
    const { doors, nodes } = this.network;
    g.indoors = 0;
    let d = g.rng.range(0, this.doorFloor);
    const door = doors.find((x) => (d -= x.floor) < 0) ?? doors[g.rng.int(0, doors.length - 1)];
    const node = nodes[door.node];
    g.way = node.ways[0];
    g.from = door.node;
    g.along = 0;
    g.trail = [{ x: node.x, y: ROAD_SETTINGS.kerbHeight, z: node.z, d: 0, middle: null }];
    g.walked = 0;
    g.pause = 0;
    g.untilPause = g.rng.range(...this.settings.pauseEvery);
    g.untilIndoors = g.rng.range(...this.settings.outdoorsFor);
    const at = this.spot(g);
    const leader = g.members[0];
    this.appear(leader, node.x, ROAD_SETTINGS.kerbHeight, node.z);
    leader.yaw = leader.person.mesh.rotation.y = Math.atan2(-at.dx, -at.dz);
    for (let i = 1; i < g.members.length; i++) g.members[i].person.mesh.rotation.y = g.members[i].yaw = leader.yaw;
    this.exited++;
  }

  private fillHash(): void {
    for (const list of this.hash.values()) list.length = 0;
    for (const g of this.groups) {
      for (const w of g.members) {
        if (w.person.away || w.person.wounded) continue;
        const p = w.person.mesh.position;
        const key = cellKey(p.x, p.z);
        let list = this.hash.get(key);
        if (!list) this.hash.set(key, (list = []));
        list.push(w);
      }
    }
  }

  /** Step aside from whoever is close: other walkers, tree trunks and you. */
  private avoid(w: Walker, dt: number): void {
    const s = this.settings;
    const p = w.person.mesh.position;
    const yaw = w.person.mesh.rotation.y;
    // Your own right, so two who meet head on pass each other.
    const rx = Math.cos(yaw) * s.rightBias;
    const rz = -Math.sin(yaw) * s.rightBias;
    let px = 0;
    let pz = 0;
    let most = s.aside;
    // Squared distances first: this runs for every neighbour of everyone, every step.
    const push = (x: number, z: number, room: number, strength: number): boolean => {
      const dx = p.x - x;
      const dz = p.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 >= room * room || d2 === 0) return false;
      const d = Math.sqrt(d2);
      const k = ((room - d) / room) * strength;
      px += (dx / d + rx) * k;
      pz += (dz / d + rz) * k;
      return true;
    };
    // Nobody's room is wider than a cell: only the cells on the near sides matter.
    const fx = p.x / CELL - Math.floor(p.x / CELL);
    const fz = p.z / CELL - Math.floor(p.z / CELL);
    const reach = Math.max(s.space, s.treeSpace) / CELL;
    const here = cellKey(p.x, p.z);
    for (let i = fx < reach ? -1 : 0; i <= (fx > 1 - reach ? 1 : 0); i++) {
      for (let j = fz < reach ? -1 : 0; j <= (fz > 1 - reach ? 1 : 0); j++) {
        const key = here + i * 10000 + j;
        const others = this.hash.get(key);
        if (others) {
          for (const other of others) {
            if (other === w) continue;
            const q = other.person.mesh.position;
            push(q.x, q.z, s.space, 2);
          }
        }
        const trunks = this.trees.get(key);
        if (trunks) for (const t of trunks) push(t[0], t[1], s.treeSpace, 4);
      }
    }
    const you = this.player.position;
    if (push(you.x, you.z, s.playerSpace, 5)) most = s.asideForYou;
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
        const { person } = w;
        if (person.wounded) continue;
        const p = person.mesh.position;
        const near = !person.away && Math.abs(p.x - you.x) < range && Math.abs(p.z - you.z) < range;
        if (!near && !w.solid) continue;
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
