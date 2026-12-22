/**
 * How a service vehicle gets from its bay onto the street: where it joins the traffic, the path it
 * drives there (and backs along on its return), and what that path needs clear. No three.js.
 */
import type { ServiceStall } from '../buildings/plan';
import { dist, type Point } from '../core/geometry2d';
import { garageExitPath, laneAtFrontage, minimumTurnRadius, pointAt, type LaneLines, type LanePosition, type Segment } from './lanes';
import type { CarStyle } from '../core/city';
import { carLength, type CarSettings } from './settings';

export interface ServiceExit {
  /** The place on the joined lane beside the bay, and where the vehicle's middle joins it. */
  connection: LanePosition;
  merge: LanePosition;
  /** From the stall to `merge`. */
  path: Segment;
}

/** A stretch of a lane, in metres along it. */
export interface Stretch {
  lane: number;
  from: number;
  to: number;
}

const STYLES: Record<ServiceStall['id'], CarStyle> = {
  ambulance: 'van-ambulance', reserve: 'van-ambulance', 'fire-engine': 'truck-fire', patrol: 'sedan-police', 'response-van': 'van-police',
};

/** The vehicle a stall is for. */
export const serviceStyle = (stall: ServiceStall['id']): CarStyle => STYLES[stall];

/**
 * The way out of a bay: into the nearer lane, or across it into the lane the other way when the
 * nearer one ends (at a junction) before the vehicle would stand straight in it. Only when neither
 * has room does the fire engine turn tighter, as far as its turn radius allows. Null when nothing fits.
 */
export function serviceExit(graph: LaneLines, stall: ServiceStall, settings: CarSettings): ServiceExit | null {
  const engine = stall.id === 'fire-engine';
  const angle = stall.facing * Math.PI / 180;
  const outward: Point = [Math.sin(angle), -Math.cos(angle)];
  const near = laneAtFrontage(graph, stall.exit, outward);
  if (!near) return null;
  const lane = graph.segments[near.lane];
  const half = carLength(settings.models[serviceStyle(stall.id)]) / 2;
  const reach = engine ? settings.fireEngine.turnReach : settings.police.turnReach;
  const shortest = engine ? settings.fireEngine.minTurnReach : reach;
  // The fire engine starts to turn on the forecourt.
  const back = engine ? settings.fireEngine.turnRadius : 0;
  const gate: Point = [stall.exit[0] - outward[0] * back, stall.exit[1] - outward[1] * back];
  const sides = [near, { lane: lane.reverse, s: lane.length - near.s }];
  for (let ahead = reach; ahead >= shortest; ahead -= 0.5) {
    for (const connection of sides) {
      const merge = { lane: connection.lane, s: connection.s + ahead };
      if (merge.s + half >= graph.segments[merge.lane].length) continue;
      const path = garageExitPath(graph, stall.at, gate, merge);
      if (engine && minimumTurnRadius(path) < settings.fireEngine.turnRadius) continue;
      return { connection, merge, path };
    }
  }
  return null;
}

/** Points along the middle of a vehicle at each half metre of `path` from `start` on: front to back, with the metres driven. */
export function sweep(path: Pick<Segment, 'pts' | 'cum' | 'length'>, length: number, start = 0): { x: number; z: number; at: number }[] {
  const out: { x: number; z: number; at: number }[] = [];
  const poses = Math.max(1, Math.ceil((path.length - start) * 2));
  const along = Math.ceil(length * 2);
  for (let i = 0; i <= poses; i++) {
    const at = start + (path.length - start) * i / poses;
    const { p, d } = pointAt(path, at);
    for (let j = 0; j <= along; j++) {
      const k = length * (0.5 - j / along);
      out.push({ x: p[0] + d[0] * k, z: p[1] + d[1] * k, at });
    }
  }
  return out;
}

/** The stretches of the street's lanes and bicycle tracks that pass within `room` metres of a sweep. */
export function sweptLanes(graph: LaneLines, joined: number, swept: readonly { x: number; z: number }[], room: number): Stretch[] {
  const lane = graph.segments[joined];
  const other = graph.segments[lane.reverse];
  const out: Stretch[] = [];
  for (const id of [lane.id, other.id, lane.bicycleLane, other.bicycleLane]) {
    if (id === undefined) continue;
    const seg = graph.segments[id];
    let from = Infinity;
    let to = -Infinity;
    for (let s = 0; s <= seg.length; s += 0.25) {
      const { p } = pointAt(seg, s);
      if (!swept.some(({ x, z }) => dist(p, [x, z]) < room)) continue;
      from = Math.min(from, s);
      to = s;
    }
    if (from <= to) out.push({ lane: id, from, to });
  }
  return out;
}
