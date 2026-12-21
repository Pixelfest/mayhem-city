import { describe, expect, it } from 'vitest';
import type { RoadGraph } from '../../src/core/roads';
import { Rng } from '../../src/core/rng';
import { buildLanes, findLaneRoute, pointAt, type LaneGraph, type Turn } from '../../src/cars/lanes';
import { CAR_SETTINGS } from '../../src/cars/settings';
import { Traffic, type Driver, type TrafficRhythm } from '../../src/cars/traffic';

/** Nine nodes 60 m apart: a crossroads in the middle (n11), T-junctions at the sides, bends at the corners. */
function grid(): RoadGraph {
  const nodes = [];
  const edges: RoadGraph['edges'] = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) nodes.push({ id: `n${r}${c}`, x: (c - 1) * 60, z: (r - 1) * 60 });
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++) {
      if (c < 2) edges.push({ a: `n${r}${c}`, b: `n${r}${c + 1}`, type: 'normal' });
      if (r < 2) edges.push({ a: `n${r}${c}`, b: `n${r + 1}${c}`, type: 'normal' });
    }
  return { nodes, edges, lotArea: 600 };
}

const SIZE = { length: 4.6, width: 1.8, wheelbase: 2.75 };

/** The lane from node `from` into node `to`. */
function laneInto(g: LaneGraph, graph: RoadGraph, from: string, to: string): number {
  const id = g.lanes.find((l) => {
    const seg = g.segments[l];
    const e = graph.edges[seg.street];
    return seg.to === to && (e.a === from || e.b === from);
  });
  if (id === undefined) throw new Error(`no lane ${from} → ${to}`);
  return id;
}

/** Put a car `before` metres before the end of a lane, routed through the junction with `turn`. */
function carAt(traffic: Traffic, lane: number, before: number, turn: Turn, id: string): Driver {
  const seg = traffic.g.segments[lane];
  const d = traffic.add(id, SIZE, lane, seg.length - before, new Rng(id.length));
  const link = seg.next.find((l) => traffic.g.segments[l].turn === turn)!;
  d.route = [link, traffic.g.segments[link].next[0]];
  return d;
}

/** The zebra a car on `lane` drives over first, going straight on. */
function firstZebra(g: LaneGraph, lane: number): number {
  const link = g.segments[g.segments[lane].next.find((l) => g.segments[l].turn === 'straight')!];
  return [...link.crossings].sort((a, b) => a.s0 - b.s0)[0].crossing;
}

const run = (traffic: Traffic, seconds: number, people: { x: number; z: number }[] = [], each?: () => void) => {
  for (let i = 0; i < seconds * 60; i++) {
    traffic.step(1 / 60, people);
    each?.();
  }
};

describe('lanes', () => {
  const graph = grid();
  const g = buildLanes(graph, CAR_SETTINGS);
  it('two lanes per street, links through every node but no U-turns, zebras at junctions', () => {
    expect(g.lanes.length).toBe(graph.edges.length * 2);
    expect(g.junctions.get('n11')!.links.length).toBe(4 * 3);
    expect(g.junctions.get('n01')!.links.length).toBe(3 * 2);
    expect(g.junctions.has('n00')).toBe(false);
    // Keep right: the lane north into the crossroads is east of the centre line.
    const north = g.segments[laneInto(g, graph, 'n21', 'n11')];
    expect(north.pts[0][0]).toBeCloseTo(CAR_SETTINGS.traffic.laneOffset, 5);
    expect(g.crossings.filter((c) => c.kind === 'zebra').length).toBe(4 + 4 * 3);
    // A lane ends before the zebra: the zebra lies on the link that follows it.
    expect(north.crossings).toEqual([]);
    expect(g.segments[north.next[0]].crossings.length).toBeGreaterThan(0);
  });
  it('a car turns smoothly: its heading never jumps along a lane or a link, nor from one to the next', () => {
    for (const seg of g.segments) {
      let last = pointAt(seg, 0).d;
      for (let s = 0.05; s <= seg.length; s += 0.05) {
        const { d } = pointAt(seg, s);
        expect(Math.acos(Math.min(1, last[0] * d[0] + last[1] * d[1])) * (180 / Math.PI)).toBeLessThan(4);
        last = d;
      }
      last = pointAt(seg, seg.length).d;
      for (const n of seg.next) {
        const d = pointAt(g.segments[n], 0).d;
        expect(last[0] * d[0] + last[1] * d[1]).toBeGreaterThan(Math.cos((4 * Math.PI) / 180));
      }
    }
  });
  it('turns are slower than straight on, and at 12 to 15 km/h or so', () => {
    const lane = g.segments[laneInto(g, graph, 'n21', 'n11')];
    const by = (turn: Turn) => g.segments[lane.next.find((l) => g.segments[l].turn === turn)!].limit;
    expect(by('right')).toBeLessThan(by('left'));
    expect(by('right') * 3.6).toBeGreaterThan(11);
    expect(by('left') * 3.6).toBeLessThan(20);
    expect(by('straight')).toBe(CAR_SETTINGS.traffic.junctionSpeed);
  });
});

describe('traffic', () => {
  const graph = grid();
  const g = buildLanes(graph, CAR_SETTINGS);

  it('a car keeps to 50 km/h and drives round the town for minutes', () => {
    const t = new Traffic(g, CAR_SETTINGS);
    const d = t.add('a', SIZE, g.lanes[0], 5, new Rng(3));
    let top = 0;
    let moved = 0;
    let last = [d.x, d.z];
    run(t, 180, [], () => {
      top = Math.max(top, d.v);
      moved += Math.hypot(d.x - last[0], d.z - last[1]);
      last = [d.x, d.z];
    });
    expect(top).toBeLessThanOrEqual(CAR_SETTINGS.traffic.maxSpeed + 1e-6);
    expect(top).toBeGreaterThan(8);
    expect(moved).toBeGreaterThan(800);
  });

  it('priority to the right: of two cars arriving together, the one on the right goes first', () => {
    const t = new Traffic(g, CAR_SETTINGS);
    const north = carAt(t, laneInto(g, graph, 'n21', 'n11'), 25, 'straight', 'from-south');
    const west = carAt(t, laneInto(g, graph, 'n12', 'n11'), 25, 'straight', 'from-east');
    const firstIn: string[] = [];
    run(t, 20, [], () => {
      for (const d of [north, west]) if (d.committed !== null && !firstIn.includes(d.id)) firstIn.push(d.id);
    });
    expect(firstIn).toEqual(['from-east', 'from-south']);
  });

  it('turning left gives way to oncoming traffic going straight on', () => {
    const t = new Traffic(g, CAR_SETTINGS);
    const left = carAt(t, laneInto(g, graph, 'n21', 'n11'), 25, 'left', 'turning');
    const straight = carAt(t, laneInto(g, graph, 'n01', 'n11'), 25, 'straight', 'oncoming');
    const firstIn: string[] = [];
    run(t, 20, [], () => {
      for (const d of [left, straight]) if (d.committed !== null && !firstIn.includes(d.id)) firstIn.push(d.id);
    });
    expect(firstIn).toEqual(['oncoming', 'turning']);
  });

  it('four cars at once: the one who waited longest goes, then the rest, never two crossing paths together', () => {
    const t = new Traffic(g, CAR_SETTINGS);
    const cars = [
      carAt(t, laneInto(g, graph, 'n21', 'n11'), 25, 'straight', 'south'),
      carAt(t, laneInto(g, graph, 'n12', 'n11'), 25, 'straight', 'east'),
      carAt(t, laneInto(g, graph, 'n01', 'n11'), 25, 'straight', 'north'),
      carAt(t, laneInto(g, graph, 'n10', 'n11'), 25, 'straight', 'west'),
    ];
    const junction = g.junctions.get('n11')!;
    let clash = false;
    const passed = new Set<string>();
    run(t, 40, [], () => {
      const inside = cars.filter((d) => d.committed !== null).map((d) => d.committed!);
      for (let i = 0; i < inside.length; i++)
        for (let j = i + 1; j < inside.length; j++) if (junction.conflicts.has(`${Math.min(inside[i], inside[j])} ${Math.max(inside[i], inside[j])}`)) clash = true;
      for (const d of cars) if (g.segments[d.seg].kind === 'lane' && g.segments[d.seg].to !== 'n11') passed.add(d.id);
    });
    expect(clash).toBe(false);
    expect([...passed].sort()).toEqual(['east', 'north', 'south', 'west']);
  });

  it('waits before a zebra with someone on it, and drives on once they are gone', () => {
    const t = new Traffic(g, CAR_SETTINGS);
    const lane = laneInto(g, graph, 'n21', 'n11');
    const d = carAt(t, lane, 40, 'straight', 'car');
    const zebra = g.crossings[firstZebra(g, lane)];
    const person = { x: zebra.centre[0] + 1.6, z: zebra.centre[1] };
    run(t, 15, [person]);
    expect(d.v).toBeLessThan(0.05);
    // Its front is before the zebra.
    expect(d.z - d.halfLength).toBeGreaterThan(zebra.centre[1] + zebra.halfAlong);
    run(t, 10, []);
    expect(d.z).toBeLessThan(zebra.centre[1]);
  });

  it('a walker may cross unless a car is too close to stop, and the car then waits for them', () => {
    const t = new Traffic(g, CAR_SETTINGS);
    const lane = laneInto(g, graph, 'n21', 'n11');
    const zebraId = firstZebra(g, lane);
    const near = carAt(t, lane, 3, 'straight', 'near');
    near.v = 8;
    run(t, 1 / 60);
    expect(t.mayCross(zebraId)).toBe(false);

    const t2 = new Traffic(g, CAR_SETTINGS);
    // 20 m off at 15 km/h: it can stop in time, so the walker goes and the car waits.
    const far = carAt(t2, lane, 20, 'straight', 'far');
    far.v = 4;
    run(t2, 1 / 60);
    expect(t2.mayCross(zebraId)).toBe(true);
    const zebra = g.crossings[zebraId];
    // While the walker keeps the crossing the car brakes for it; then they are on it, and it stands.
    run(t2, 1.5);
    expect(['crossing', 'junction']).toContain(far.cause);
    expect(far.acc).toBeLessThan(0);
    run(t2, 4, [{ x: zebra.centre[0] + 1, z: zebra.centre[1] }]);
    expect(far.v).toBeLessThan(0.05);
    expect(far.z - far.halfLength).toBeGreaterThan(zebra.centre[1] + zebra.halfAlong);
  });

  it('passes someone standing in the lane after a while, in the other lane', () => {
    const t = new Traffic(g, CAR_SETTINGS);
    const lane = laneInto(g, graph, 'n21', 'n11');
    const seg = g.segments[lane];
    const d = t.add('car', SIZE, lane, 2, new Rng(1));
    const person = { x: seg.pts[0][0], z: seg.pts[0][1] - 20 };
    run(t, 8, [person]);
    expect(d.v).toBeLessThan(0.05);
    expect(d.cause).toBe('person');
    run(t, 20, [person]);
    expect(d.z).toBeLessThan(person.z - 3);
  });

  it('a blast close by makes cars stop and stand for a while', () => {
    const t = new Traffic(g, CAR_SETTINGS);
    const d = t.add('car', SIZE, g.lanes[0], 2, new Rng(1));
    run(t, 5);
    expect(d.v).toBeGreaterThan(5);
    // Every driver is a candidate (the cars module passes the index's answer).
    t.blast(d.x, d.z, t.drivers.map((x) => x.index));
    run(t, 3);
    expect(d.v).toBe(0);
    expect(d.state).toBe('stunned');
    run(t, 10);
    expect(d.v).toBeGreaterThan(1);
  });

  it('a service vehicle on a call drives over 50 km/h, never over 80 km/h, and brakes for the junction', () => {
    const t = new Traffic(g, CAR_SETTINGS);
    const lane = laneInto(g, graph, 'n21', 'n11');
    const d = carAt(t, lane, 55, 'straight', 'ambulance');
    d.rush = true;
    d.v = 13;
    let top = 0;
    run(t, 4, [], () => (top = Math.max(top, d.v)));
    // The lane is short, and it brakes for the junction at its end as anyone does.
    expect(top).toBeGreaterThan(CAR_SETTINGS.traffic.maxSpeed + 0.5);
    expect(top).toBeLessThanOrEqual(CAR_SETTINGS.traffic.service.speed + 1e-6);
    // An ordinary car on the same lane never passes 50 km/h.
    const e = new Traffic(g, CAR_SETTINGS);
    const other = carAt(e, lane, 55, 'straight', 'car');
    other.v = 13;
    let ordinary = 0;
    run(e, 4, [], () => (ordinary = Math.max(ordinary, other.v)));
    expect(ordinary).toBeLessThanOrEqual(CAR_SETTINGS.traffic.maxSpeed + 1e-6);
  });

  it('a driver who is shot at flees: faster than 50 km/h, never over 80, through a zebra with someone on it', () => {
    const t = new Traffic(g, CAR_SETTINGS);
    const lane = laneInto(g, graph, 'n21', 'n11');
    const d = carAt(t, lane, 30, 'straight', 'car');
    const zebra = g.crossings[firstZebra(g, lane)];
    const person = { x: zebra.centre[0] + 1.6, z: zebra.centre[1] };
    t.panic(d);
    let top = 0;
    run(t, 8, [person], () => (top = Math.max(top, d.v)));
    expect(d.state === 'flee' || d.state === 'drive').toBe(true);
    // Past the zebra and the junction, without stopping.
    expect(d.z).toBeLessThan(zebra.centre[1] - 5);
    expect(top).toBeGreaterThan(CAR_SETTINGS.traffic.maxSpeed);
    expect(top).toBeLessThanOrEqual(CAR_SETTINGS.traffic.flee.speed + 1e-6);
    // Fleeing round the town, it never stops dead at a junction.
    let slowest = Infinity;
    run(t, 15, [], () => (slowest = Math.min(slowest, d.v)));
    expect(slowest).toBeGreaterThan(3);
    // Once the fright is over, it keeps the rules and the speed limit again.
    run(t, CAR_SETTINGS.traffic.flee.time + 5);
    expect(d.state).not.toBe('flee');
    let after = 0;
    run(t, 20, [], () => (after = Math.max(after, d.v)));
    expect(after).toBeLessThanOrEqual(CAR_SETTINGS.traffic.maxSpeed + 1e-6);
  });

  it('a car taken off the road no longer moves, and nobody waits for it', () => {
    const t = new Traffic(g, CAR_SETTINGS);
    const lane = laneInto(g, graph, 'n21', 'n11');
    const front = carAt(t, lane, 30, 'straight', 'front');
    const back = carAt(t, lane, 50, 'straight', 'back');
    run(t, 1);
    t.remove(front);
    const at = [front.x, front.z];
    run(t, 10);
    expect([front.x, front.z]).toEqual(at);
    expect(back.z).toBeLessThan(front.z - 5);
  });
});

describe('service itineraries', () => {
  it('waits behind a stationary obstacle and an occupied zebra before reaching its fixed stop', () => {
    const graph = grid();
    const lanes = buildLanes(graph, CAR_SETTINGS);
    const traffic = new Traffic(lanes, CAR_SETTINGS);
    const from = laneInto(lanes, graph, 'n21', 'n11');
    const to = laneInto(lanes, graph, 'n11', 'n01');
    const terminal = { lane: to, s: lanes.segments[to].length * 0.6 };
    const plan = findLaneRoute(lanes, { lane: from, s: 7 }, terminal)!;
    const service = traffic.add('patrol', SIZE, from, 7, new Rng(42), { route: plan.segments.slice(1), destination: terminal });
    const lead = pointAt(lanes.segments[from], 24);
    const obstacle = { x: lead.p[0], z: lead.p[1], heading: lead.d, halfLength: SIZE.length / 2, halfWidth: SIZE.width / 2, v: 0 };
    for (let frame = 0; frame < 60 * 15; frame++) {
      traffic.step(1 / 60, [], [obstacle]);
      expect(Math.hypot(service.x - obstacle.x, service.z - obstacle.z)).toBeGreaterThanOrEqual(SIZE.length);
    }
    expect(service).toMatchObject({ seg: from, cause: 'car' });
    expect(service.v).toBeLessThan(0.1);
    const crossing = lanes.crossings[firstZebra(lanes, from)];
    run(traffic, 18, [{ x: crossing.centre[0], z: crossing.centre[1] }]);
    expect(service.seg).not.toBe(to);
    expect(service.v).toBeLessThan(0.1);
    run(traffic, 18);
    expect(service).toMatchObject({ seg: terminal.lane, s: terminal.s, v: 0, cause: 'destination' });
    expect(service.route).toEqual([]);
  });
});

describe('simulation LOD in traffic', () => {
  const graph = grid();
  const g = buildLanes(graph, CAR_SETTINGS);
  const PERIODS = CAR_SETTINGS.traffic.decideEvery;

  /** A rhythm as the cars module gives it: the step counter and time, and a level per place. */
  function rhythm(level: (x: number, z: number) => number): TrafficRhythm {
    return { frame: 0, time: 0, level, periods: PERIODS, audit: { late: 0, full: 0 } };
  }
  /** Steps with the rhythm (the clock ticks first, as `SimClock.tick` does before the modules). */
  const lodRun = (t: Traffic, r: TrafficRhythm, seconds: number, people: { x: number; z: number }[] = [], each?: () => void) => {
    for (let i = 0; i < Math.round(seconds * 60); i++) {
      r.frame++;
      r.time += 1 / 60;
      t.step(1 / 60, people, [], r);
      each?.();
    }
  };
  /** Ten cars spread over the town, the same in every call. */
  function town(): Traffic {
    const t = new Traffic(g, CAR_SETTINGS);
    for (let i = 0; i < 10; i++) t.add(`car-${i}`, SIZE, g.lanes[(i * 7) % g.lanes.length], 5 + i, new Rng(100 + i));
    return t;
  }
  const state = (t: Traffic) => JSON.stringify(t.drivers.map((d) => [d.seg, d.s, d.v, d.acc, d.x, d.z, d.state, d.cause, d.committed, d.wait, d.route]));
  /** Two cars on one segment overlap (what `?simLodCheck=1` counts as `overlap`). */
  const overlaps = (t: Traffic) => {
    let n = 0;
    for (const a of t.drivers)
      for (const b of t.drivers)
        if (a.index < b.index && !a.gone && !b.gone && a.seg === b.seg && Math.abs(a.s - b.s) < a.halfLength + b.halfLength - 1e-6) n++;
    return n;
  };

  it('everyone on level 0 is bit for bit the same as no rhythm at all', () => {
    const plain = town();
    const lod = town();
    const r = rhythm(() => 0);
    run(plain, 60);
    lodRun(lod, r, 60);
    expect(state(lod)).toBe(state(plain));
    expect(lod.clamped).toBe(0);
    expect(r.audit).toEqual({ late: 0, full: 0 });
  });

  it('far drivers decide every 4th step and on the edge every 2nd, by their index; everyone drives every step', () => {
    const t = town();
    const r = rhythm((x) => (x < 0 ? 1 : 2));
    lodRun(t, r, 2);
    const turns = new Map<string, number[]>();
    let still = 0;
    lodRun(t, r, 16 / 60, [], () => {
      for (const d of t.drivers) {
        let list = turns.get(d.id);
        if (!list) turns.set(d.id, (list = []));
        if (d.turnFrame === r.frame) list.push(r.frame);
      }
    });
    for (const d of t.drivers) {
      if (t.alwaysFull(d)) continue;
      const every = PERIODS[d.level];
      const list = turns.get(d.id)!;
      // Only those that kept their level all 16 steps; their phase is their index.
      if (list.some((f) => (f + d.index) % every !== 0)) continue;
      expect(list.length, d.id).toBe(16 / every);
    }
    // Moving cars move in every step, deciding or not.
    const before = t.drivers.map((d) => [d.x, d.z, d.v]);
    lodRun(t, r, 1 / 60);
    t.drivers.forEach((d, i) => {
      if (before[i][2] > 1) expect(Math.hypot(d.x - before[i][0], d.z - before[i][1])).toBeGreaterThan(0);
      else still++;
    });
    expect(still).toBeLessThan(t.drivers.length);
    expect(r.audit).toEqual({ late: 0, full: 0 });
  });

  it('a queue at a junction on the edge of the levels: nobody runs into anyone, nobody crosses another, all go through', () => {
    // Four cars queue from the south into the crossroads (far behind, full at the front), one from the right has the way.
    const build = () => {
      const t = new Traffic(g, CAR_SETTINGS);
      const lane = laneInto(g, graph, 'n21', 'n11');
      const queue = [6, 14, 22, 30].map((before, i) => carAt(t, lane, before, 'straight', `queue-${i}`));
      const right = carAt(t, laneInto(g, graph, 'n12', 'n11'), 20, 'straight', 'right');
      return { t, queue, right };
    };
    const node = g.junctions.get('n11')!;
    const go = (lod: boolean) => {
      const { t, queue, right } = build();
      // The border of the levels runs across the queue: the back two far, the front two full.
      const r = rhythm((_x, z) => (z > node.at[1] + 22 ? 2 : z > node.at[1] + 14 ? 1 : 0));
      const order: string[] = [];
      let clash = 0;
      let overlap = 0;
      let step = 0;
      const through = new Map<string, number>();
      const each = () => {
        step++;
        overlap += overlaps(t);
        const inside = [...queue, right].filter((d) => d.committed !== null).map((d) => d.committed!);
        for (let i = 0; i < inside.length; i++)
          for (let j = i + 1; j < inside.length; j++) if (node.conflicts.has(`${Math.min(inside[i], inside[j])} ${Math.max(inside[i], inside[j])}`)) clash++;
        for (const d of [...queue, right]) {
          if (through.has(d.id) || g.segments[d.seg].kind !== 'lane' || g.segments[d.seg].to === 'n11') continue;
          through.set(d.id, step);
          order.push(d.id);
        }
      };
      if (lod) lodRun(t, r, 40, [], each);
      else run(t, 40, [], each);
      return { order, clash, overlap, through, clamped: t.clamped, audit: r.audit };
    };
    const full = go(false);
    const lod = go(true);
    expect(lod.clash).toBe(0);
    expect(lod.overlap).toBe(0);
    expect(lod.audit).toEqual({ late: 0, full: 0 });
    // The same order through the junction as at full rate, and the last one through at most half a second later.
    expect(full.order).toHaveLength(5);
    expect(lod.order).toEqual(full.order);
    expect(Math.abs(lod.through.get('queue-3')! - full.through.get('queue-3')!)).toBeLessThanOrEqual(30);
    expect(lod.clamped).toBe(0);
  });

  it('the safety net: a far car between decisions never drives into the one ahead (and it counts)', () => {
    const go = () => {
      const t = new Traffic(g, CAR_SETTINGS);
      const lane = laneInto(g, graph, 'n21', 'n11');
      const front = carAt(t, lane, 20, 'straight', 'front');
      const back = carAt(t, lane, 20 + SIZE.length + 0.5, 'straight', 'back');
      const r = rhythm(() => 2);
      lodRun(t, r, 1 / 60);
      // The car ahead stands; the one behind still drives on a decision made before it stopped.
      front.v = 0;
      t.remove(front);
      const ahead = t.add('ahead', SIZE, lane, front.s, new Rng(9));
      ahead.stun = 5;
      // Three steps at 15 m/s or more are over 0.75 m: more than the 0.5 m between them.
      back.v = 15;
      back.acc = 2;
      let worst = Infinity;
      for (let i = 0; i < 3; i++) {
        r.frame++;
        r.time += 1 / 60;
        // Stepped so that `back` does not decide in these steps.
        while ((r.frame + back.index) % 4 === 0) {
          r.frame++;
          r.time += 1 / 60;
        }
        back.wake = false;
        t.step(1 / 60, [], [], r);
        worst = Math.min(worst, ahead.s - ahead.halfLength - (back.s + back.halfLength));
      }
      return { worst, clamped: t.clamped };
    };
    const held = go();
    expect(held.worst).toBeGreaterThanOrEqual(-1e-9);
    expect(held.clamped).toBeGreaterThan(0);
  });

  it('a zebra: a far car that decided steps ago still keeps a walker off until it could stop, and while it is on it', () => {
    const lane = laneInto(g, graph, 'n21', 'n11');
    const zebraId = firstZebra(g, lane);
    const link = g.segments[g.segments[lane].next.find((l) => g.segments[l].turn === 'straight')!];
    const h = link.crossings.find((c) => c.crossing === zebraId)!;
    const brake = CAR_SETTINGS.traffic.brake;
    let checked = 0;
    // Every phase of its four-step rhythm.
    for (const start of [40, 40.4, 40.8, 41.2]) {
      const t = new Traffic(g, CAR_SETTINGS);
      const d = carAt(t, lane, start, 'straight', 'car');
      d.v = CAR_SETTINGS.traffic.maxSpeed;
      const r = rhythm(() => 2);
      lodRun(t, r, 4, [], () => {
        // Where its front is now, from the zebra's near edge (along its way), and whether it is on it.
        const along = d.seg === lane ? d.s - g.segments[lane].length : d.seg === link.id ? d.s : Infinity;
        const front = h.s0 - (along + d.halfLength);
        const back = h.s1 - (along - d.halfLength);
        const onIt = front < 0 && back > 0;
        if (!onIt && (front < 0 || front > (d.v * d.v) / (2 * brake) + 1 - 0.3)) return;
        checked++;
        expect(t.mayCross(zebraId), `${start} m, front ${front.toFixed(2)} m, decided ${r.frame - d.turnFrame} steps ago`).toBe(false);
      });
    }
    expect(checked).toBeGreaterThan(40);
  });

  it('waking: a far driver decides the step after a blast or a panic, and every step once its cell is full', () => {
    const t = town();
    let near = false;
    const r = rhythm(() => (near ? 0 : 2));
    lodRun(t, r, 1);
    const d = t.drivers.find((x) => (r.frame + 1 + x.index) % 4 !== 0 && !t.alwaysFull(x))!;
    t.panic(d);
    lodRun(t, r, 1 / 60);
    expect(d.turnFrame).toBe(r.frame);
    // Fleeing, it decides every step, its timer counting down as at full rate.
    const flee = d.flee;
    lodRun(t, r, 10 / 60, [], () => expect(d.turnFrame).toBe(r.frame));
    expect(d.flee).toBeCloseTo(flee - 10 / 60, 9);
    near = true;
    lodRun(t, r, 10 / 60, [], () => {
      for (const x of t.drivers) expect(x.turnFrame).toBe(r.frame);
    });
    expect(r.audit).toEqual({ late: 0, full: 0 });
  });

  it('timers in decide count the time since the last decision: a far car passes a person at the same moment, to a step or so', () => {
    const go = (lod: boolean) => {
      const t = new Traffic(g, CAR_SETTINGS);
      const lane = laneInto(g, graph, 'n21', 'n11');
      const seg = g.segments[lane];
      const d = t.add('car', SIZE, lane, 2, new Rng(1));
      const person = { x: seg.pts[0][0], z: seg.pts[0][1] - 20 };
      const r = rhythm(() => 2);
      let step = 0;
      let passing = -1;
      const each = () => {
        step++;
        if (passing < 0 && d.pass) passing = step;
      };
      if (lod) lodRun(t, r, 12, [person], each);
      else run(t, 12, [person], each);
      return passing;
    };
    const full = go(false);
    const lod = go(true);
    expect(full).toBeGreaterThan(0);
    expect(Math.abs(lod - full)).toBeLessThanOrEqual(PERIODS[2]);
  });
});
