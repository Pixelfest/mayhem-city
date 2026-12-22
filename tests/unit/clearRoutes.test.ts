import { describe, expect, it } from 'vitest';
import { ClearRoutes, finish, type PathTest } from '../../src/cars/clearRoutes';
import { buildLanes, findLaneRoute, type LaneGraph, type LanePosition, type Segment } from '../../src/cars/lanes';
import { CAR_SETTINGS } from '../../src/cars/settings';
import { Rng } from '../../src/core/rng';
import type { RoadGraph } from '../../src/core/roads';

/** Streets on a square grid, a bit uneven so routes differ in length. */
function town(rng: Rng, size: number): LaneGraph {
  const nodes: RoadGraph['nodes'] = [];
  const edges: RoadGraph['edges'] = [];
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
    nodes.push({ id: `n${r}-${c}`, x: c * 60 + rng.range(-6, 6), z: r * 60 + rng.range(-6, 6) });
    if (c) edges.push({ a: `n${r}-${c - 1}`, b: `n${r}-${c}`, type: 'normal' });
    if (r) edges.push({ a: `n${r - 1}-${c}`, b: `n${r}-${c}`, type: 'normal' });
  }
  return buildLanes({ nodes, edges, lotArea: 600 }, CAR_SETTINGS);
}

describe('routes a big vehicle fits through', () => {
  it('finds the route that testing every road finds, with obstacles anywhere, for a fraction of the tests', () => {
    const rng = new Rng(7);
    let found = 0;
    let refused = 0;
    let lazy = 0;
    let eager = 0;
    for (let round = 0; round < 12; round++) {
      const g = town(rng.fork(`town-${round}`), 5);
      const obstacles = new Map<number, number>();
      for (const { id, length } of g.segments) if (rng.next() < round * 0.02) obstacles.set(id, rng.range(0, length));
      const clear = ({ id }: Segment, start: number, end: number) => {
        const at = obstacles.get(id);
        return at === undefined || at < start || at > end;
      };
      const narrow = new Set(g.segments.filter(() => rng.next() < 0.05).map(({ id }) => id));
      const allows = ({ id }: Segment) => !narrow.has(id);
      const place = (): LanePosition => {
        const lane = g.lanes[Math.floor(rng.next() * g.lanes.length)];
        return { lane, s: rng.range(0, g.segments[lane].length) };
      };
      const from = place();
      const test: PathTest = { allows, samples: Math.ceil, clear: (...args) => { lazy++; return clear(...args); } };
      const routes = new ClearRoutes(g, from, test);
      // Stops on one lane come in groups, ahead of and behind the start, as the fire engine asks them.
      const goals = [...Array.from({ length: 25 }, place), { lane: from.lane, s: from.s / 2 }, { lane: from.lane, s: from.s }];
      for (const to of goals) {
        const goal = g.segments[to.lane];
        const loops = from.lane === to.lane && from.s > to.s;
        const all = findLaneRoute(g, from, to, (segment) => {
          eager++;
          if (!allows(segment)) return false;
          if (loops && segment === goal) return clear(segment, from.s, segment.length) && clear(segment, 0, to.s);
          return clear(segment, segment.id === from.lane ? from.s : 0, segment === goal ? to.s : segment.length);
        });
        expect(finish(routes.to(to))).toEqual(all);
        if (all) found++;
        else refused++;
      }
    }
    expect(found).toBeGreaterThan(50);
    expect(refused).toBeGreaterThan(50);
    expect(lazy).toBeLessThan(eager / 5);
  });
});
