import { describe, expect, it } from 'vitest';
import { planTown } from '../../src/buildings/plan';
import { BUILDING_SETTINGS } from '../../src/buildings/settings';
import { contains, type Point } from '../../src/core/geometry2d';
import { Rng } from '../../src/core/rng';
import { planGroups } from '../../src/people/pedestrians/groups';
import { buildNetwork, crowdedSidewalks, isCrossing } from '../../src/people/pedestrians/network';
import { PEOPLE_SETTINGS, peopleSettings } from '../../src/people/settings';
import { deriveTown, streetEnds } from '../../src/world/roads/derive';
import { generateTown } from '../../src/world/roads/voronoi';
import { ZONE_SETTINGS } from '../../src/world/zones';

const CHILDREN = ['boy', 'girl', 'child'];

describe('who walks together', () => {
  it('800 walkers: 5% children, each with an adult; 5% of the other adults in pairs', () => {
    const groups = planGroups(800, PEOPLE_SETTINGS, new Rng(7));
    const kinds = groups.flatMap((g) => g.kinds);
    expect(kinds).toHaveLength(800);
    expect(kinds.filter((k) => CHILDREN.includes(k))).toHaveLength(40);
    const families = groups.filter((g) => g.type === 'family');
    for (const g of families) {
      const children = g.kinds.filter((k) => CHILDREN.includes(k)).length;
      expect(children).toBeGreaterThanOrEqual(1);
      expect(children).toBeLessThanOrEqual(3);
      // An adult leads.
      expect(CHILDREN).not.toContain(g.kinds[0]);
    }
    for (const g of groups.filter((x) => x.type !== 'family')) for (const k of g.kinds) expect(CHILDREN).not.toContain(k);
    const others = 800 - families.reduce((n, g) => n + g.kinds.length, 0);
    const paired = groups.filter((g) => g.type === 'pair').length * 2;
    expect(Math.abs(paired - others * 0.05)).toBeLessThanOrEqual(1);
    expect(groups.filter((g) => g.type === 'alone').every((g) => g.kinds.length === 1)).toBe(true);
  });

  it('takes a whole number from 1 to 10 per lot, or 0', () => {
    const per = (perLot: number) => peopleSettings({ settings: { people: { perLot } } }).perLot;
    expect(per(10)).toBe(10);
    expect(per(0)).toBe(0);
    for (const bad of [0.5, 2.25, 11, -1]) expect(() => per(bad)).toThrow(/perLot/);
    expect(peopleSettings({}).perLot).toBe(4);
  });
});

describe('where they walk', () => {
  for (const seed of [1, 7, 42]) {
    const town = deriveTown(generateTown(new Rng(seed).fork('town'), { layout: 'voronoi', lots: 100 }, seed), seed);
    const lots = planTown(town, BUILDING_SETTINGS, ZONE_SETTINGS, seed);
    const net = buildNetwork(town, lots, [], PEOPLE_SETTINGS, seed);
    const point = (i: number): Point => [net.nodes[i].x, net.nodes[i].z];

    it(`seed ${seed}: a door for nearly every building, all reachable from each other`, () => {
      const buildings = lots.filter((l) => l.building).length;
      expect(net.doors.length).toBeGreaterThan(buildings * 0.95);
      const reached = new Set<number>();
      const todo = [net.doors[0].node];
      while (todo.length) {
        const n = todo.pop()!;
        if (reached.has(n)) continue;
        reached.add(n);
        for (const w of net.nodes[n].ways) todo.push(net.ways[w].a === n ? net.ways[w].b : net.ways[w].a);
      }
      for (const door of net.doors) expect(reached.has(door.node), door.building).toBe(true);
    });

    it(`seed ${seed}: no way runs through a building`, () => {
      const outlines = lots.flatMap((l) => (l.building ? [l.building.footprint] : []));
      const bad: string[] = [];
      for (const way of net.ways) {
        const a = point(way.a);
        const b = point(way.b);
        for (let k = 0; k <= 1; k += 1 / Math.ceil(way.length / 0.5)) {
          const q: Point = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
          if (outlines.some((o) => contains(o.outline, q) && !(o.hole && contains(o.hole, q)))) {
            bad.push(`${way.kind} at ${q.map((v) => v.toFixed(1))}`);
            break;
          }
        }
      }
      expect(bad).toEqual([]);
    });

    it(`seed ${seed}: a crossing on every zebra, and only crossings step onto the road`, () => {
      const zebras = streetEnds(town.graph).reduce((n, s) => n + s.zebras.length, 0);
      expect(net.ways.filter((w) => w.kind === 'zebra').length).toBeGreaterThan(zebras * 0.95);
      expect(net.ways.some((w) => w.kind === 'jaywalk')).toBe(true);
      for (const way of net.ways) {
        const a = point(way.a);
        const b = point(way.b);
        const middle: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        // On a block (inside its streets' centre lines, more than the asphalt away) or on the rim.
        const onRoad = town.graph.edges.some((e) => {
          const p = town.graph.nodes.find((n) => n.id === e.a)!;
          const q = town.graph.nodes.find((n) => n.id === e.b)!;
          const dx = q.x - p.x;
          const dz = q.z - p.z;
          const t = Math.max(0, Math.min(1, ((middle[0] - p.x) * dx + (middle[1] - p.z) * dz) / (dx * dx + dz * dz)));
          return Math.hypot(p.x + dx * t - middle[0], p.z + dz * t - middle[1]) < 2.5;
        });
        if (!isCrossing(way.kind)) expect(onRoad, `${way.kind} at ${middle}`).toBe(false);
      }
    });

    it(`seed ${seed}: walkers crowd round big buildings, the suburbs are quiet`, () => {
      const zoneOf = new Map(lots.filter((l) => l.building).map((l) => [l.building!.id, l.zone]));
      const perMetre = { core: [0, 0], inner: [0, 0], outskirts: [0, 0] };
      for (const s of crowdedSidewalks(net, PEOPLE_SETTINGS.crowd)) {
        const x = (net.nodes[s.w.a].x + net.nodes[s.w.b].x) / 2;
        const z = (net.nodes[s.w.a].z + net.nodes[s.w.b].z) / 2;
        const nearest = net.doors.reduce((a, b) =>
          Math.hypot(net.nodes[b.node].x - x, net.nodes[b.node].z - z) < Math.hypot(net.nodes[a.node].x - x, net.nodes[a.node].z - z) ? b : a,
        );
        const sum = perMetre[zoneOf.get(nearest.building)!];
        sum[0] += s.weight;
        sum[1] += s.w.length;
      }
      const [core, outskirts] = [perMetre.core[0] / perMetre.core[1], perMetre.outskirts[0] / perMetre.outskirts[1]];
      expect(core).toBeGreaterThan(outskirts * 3);
    });
  }
});
