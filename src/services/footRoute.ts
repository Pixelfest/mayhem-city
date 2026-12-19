import { dist, type Point } from '../core/geometry2d';
import type { WalkNetwork, Way } from '../people/pedestrians/network';

export interface FootStep {
  at: Point;
  way?: Way;
}

/** Find a shortest outdoor route between two reachable sidewalk nodes. */
export function footRoute(network: WalkNetwork, from: Point, to: Point, clear: (a: Point, b: Point) => boolean): FootStep[] {
  const anchors = (point: Point) => network.nodes.map(({ x, z }, id) => ({ id, at: [x, z] as Point }))
    .sort((a, b) => dist(a.at, point) - dist(b.at, point) || a.id - b.id)
    .find(({ at, id }) => network.nodes[id].door === undefined && clear(point, at));
  const start = anchors(from);
  const end = anchors(to);
  if (!start || !end) return [];
  const cost = new Map<number, number>([[start.id, 0]]);
  const frontier = new Set([start.id]);
  const parents = new Map<number, { from: number; way: Way }>();
  while (frontier.size) {
    let current = start.id;
    let distance = Infinity;
    for (const id of frontier) {
      const travel = cost.get(id)!;
      if (travel < distance || (travel === distance && id < current)) {
        current = id;
        distance = travel;
      }
    }
    frontier.delete(current);
    if (current === end.id) {
      const steps: FootStep[] = [];
      while (current !== start.id) {
        const node = network.nodes[current];
        const parent = parents.get(current)!;
        steps.push({ at: [node.x, node.z], way: parent.way });
        current = parent.from;
      }
      steps.push({ at: start.at });
      return steps.reverse();
    }
    for (const edge of network.nodes[current].ways) {
      const way = network.ways[edge];
      const next = way.a === current ? way.b : way.a;
      if (distance + way.length >= (cost.get(next) ?? Infinity)) continue;
      cost.set(next, distance + way.length);
      parents.set(next, { from: current, way });
      frontier.add(next);
    }
  }
  return [];
}
