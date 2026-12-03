import { describe, expect, it } from 'vitest';
import { area, contains, dist, offsetPolygon, type Point } from '../../src/core/geometry2d';
import { Rng } from '../../src/core/rng';
import { checkSettings, mergeSettings } from '../../src/core/settings';
import * as THREE from 'three';
import { buildBuilding, paneMatrix } from '../../src/buildings/model';
import { planTown, type LotPlan } from '../../src/buildings/plan';
import { BUILDING_SETTINGS } from '../../src/buildings/settings';
import { deriveTown, type Town } from '../../src/world/roads/derive';
import { generateTown } from '../../src/world/roads/voronoi';
import { ZONE_SETTINGS } from '../../src/world/zones';

const towns = new Map<string, Town>();
function town(seed: number, lots = 200): Town {
  const key = `${seed}:${lots}`;
  if (!towns.has(key)) towns.set(key, deriveTown(generateTown(new Rng(seed).fork('town'), { layout: 'voronoi', lots }, seed), seed));
  return towns.get(key)!;
}
const plans = (seed: number, lots = 200): LotPlan[] => planTown(town(seed, lots), BUILDING_SETTINGS, ZONE_SETTINGS, seed);

/** Inside or within 2 cm of the polygon's edge. */
function within(p: readonly Point[], q: Point): boolean {
  return contains(offsetPolygon(p, -0.02), q);
}

describe('buildings on lots', () => {
  it('stand inside their lot, off the sidewalk, for every lot of several towns', () => {
    for (const seed of [1, 2, 7, 42]) {
      const t = town(seed);
      for (const plan of plans(seed)) {
        const b = plan.building;
        if (!b) continue;
        const lot = t.lots.find((l) => l.id === plan.lot)!;
        for (const q of b.footprint.outline) expect(within(lot.points, q), `${b.id} corner ${q} (seed ${seed})`).toBe(true);
        if (b.footprint.hole) for (const q of b.footprint.hole) expect(contains(b.footprint.outline, q)).toBe(true);
        expect(area(b.footprint.outline)).toBeGreaterThan(40);
      }
    }
  });

  it('have their front door on a street side, near the lot door', () => {
    for (const seed of [1, 7]) {
      const t = town(seed);
      for (const plan of plans(seed)) {
        const b = plan.building;
        if (!b) continue;
        const lot = t.lots.find((l) => l.id === plan.lot)!;
        expect(b.footprint.sides[b.door.side], b.id).toBe('street');
        // On the outline...
        const a = b.footprint.outline[b.door.side];
        const c = b.footprint.outline[(b.door.side + 1) % b.footprint.outline.length];
        expect(dist(a, [b.door.x, b.door.z]) + dist([b.door.x, b.door.z], c) - dist(a, c)).toBeLessThan(0.01);
        // ...facing the same way as the lot's door, give or take a bent street.
        const turn = Math.abs(((b.door.facing - lot.door.facing + 540) % 360) - 180);
        expect(turn, b.id).toBeLessThan(50);
      }
    }
  });

  it('mix types by zone: offices and apartment blocks in the core, houses outside', () => {
    const count: Record<string, Record<string, number>> = { core: {}, inner: {}, outskirts: {} };
    for (const seed of [1, 2, 7, 42]) for (const p of plans(seed)) count[p.zone][p.use] = (count[p.zone][p.use] ?? 0) + 1;
    const share = (zone: string, use: string) => (count[zone][use] ?? 0) / Object.values(count[zone]).reduce((s, n) => s + n, 0);
    expect(share('core', 'office') + share('core', 'apartments')).toBeGreaterThan(0.75);
    expect(share('core', 'house')).toBe(0);
    expect(share('outskirts', 'house')).toBeGreaterThan(0.4);
    expect(share('outskirts', 'office')).toBe(0);
    expect(share('inner', 'apartments')).toBeGreaterThan(0.35);
  });

  it('give about 70% of buildings square corners', () => {
    let square = 0;
    let all = 0;
    for (const seed of [1, 2, 7, 42])
      for (const p of plans(seed)) {
        if (!p.building) continue;
        all++;
        if (p.building.shape !== 'lot') square++;
      }
    expect(square / all).toBeGreaterThan(0.6);
    expect(square / all).toBeLessThan(0.85);
  });

  it('put a building on most lots', () => {
    const all = plans(7);
    expect(all.filter((p) => p.building).length / all.length).toBeGreaterThan(0.8);
  });

  it('are the same for the same seed, and a lot keeps its plan when another lot is fixed', () => {
    expect(JSON.stringify(plans(3))).toBe(JSON.stringify(plans(3)));
    const t = town(3);
    const fixed = planTown(t, BUILDING_SETTINGS, ZONE_SETTINGS, 3, [{ lot: t.lots[0].id, use: 'parking' }]);
    expect(fixed[0].use).toBe('parking');
    expect(JSON.stringify(fixed.slice(1))).toBe(JSON.stringify(plans(3).slice(1)));
  });

  it('stay put elsewhere when a street on the edge of town moves', () => {
    const graph = generateTown(new Rng(5).fork('town'), { layout: 'voronoi', lots: 200 }, 5);
    const before = deriveTown(graph, 5);
    // Move one node of the outer ring outwards by 6 m.
    const rimIds = new Set(before.rim.outline.map(([x, z]) => graph.nodes.find((n) => n.x === x && n.z === z)!.id));
    const moved = graph.nodes.find((n) => rimIds.has(n.id))!;
    const edited = { ...graph, nodes: graph.nodes.map((n) => (n === moved ? { ...n, x: n.x * 1.03, z: n.z * 1.03 } : n)) };
    const after = deriveTown(edited, 5);
    expect(after.radius).toBe(before.radius);
    const touched = new Set(before.blocks.filter((b) => b.outline.some(([x, z]) => x === moved.x && z === moved.z)).map((b) => b.id));
    const was = new Map(planTown(before, BUILDING_SETTINGS, ZONE_SETTINGS, 5).map((p) => [p.lot, p]));
    let compared = 0;
    for (const p of planTown(after, BUILDING_SETTINGS, ZONE_SETTINGS, 5)) {
      const lot = after.lots.find((l) => l.id === p.lot)!;
      if (touched.has(lot.block) || !was.has(p.lot)) continue;
      expect(JSON.stringify(p)).toBe(JSON.stringify(was.get(p.lot)));
      compared++;
    }
    expect(compared).toBeGreaterThan(150);
  });

  it('take storeys from the city file and refuse a lot that does not exist', () => {
    const t = town(3);
    const lot = t.lots.find((l) => l.area > 600)!;
    const [x, z] = lot.points.reduce<Point>((s, q) => [s[0] + q[0] / lot.points.length, s[1] + q[1] / lot.points.length], [0, 0]);
    const plan = planTown(t, BUILDING_SETTINGS, ZONE_SETTINGS, 3, [{ at: { x, z }, use: 'office', storeys: 7 }]).find((p) => p.lot === lot.id)!;
    expect(plan.use).toBe('office');
    expect(plan.building!.storeys).toBe(7);
    expect(() => planTown(t, BUILDING_SETTINGS, ZONE_SETTINGS, 3, [{ lot: 'nope', use: 'house' }])).toThrow(/no lot "nope"/);
  });
});

describe('building models', () => {
  it('lay every glass pane flat on its wall, facing out, the right size', () => {
    let checked = 0;
    for (const p of plans(7)) {
      if (!p.building) continue;
      for (const pane of buildBuilding(p.building, BUILDING_SETTINGS, 0.12).panes) {
        const m = paneMatrix(pane);
        const normal = new THREE.Vector3(0, 0, 1).transformDirection(m);
        const right = new THREE.Vector3(1, 0, 0).applyMatrix4(m).sub(new THREE.Vector3().setFromMatrixPosition(m));
        const up = new THREE.Vector3(0, 1, 0).applyMatrix4(m).sub(new THREE.Vector3().setFromMatrixPosition(m));
        expect(normal.dot(pane.normal)).toBeCloseTo(1, 5);
        expect(Math.abs(right.dot(pane.along))).toBeCloseTo(pane.width, 5);
        expect(up.y).toBeCloseTo(pane.height, 5);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(5000);
  });
});

describe('settings overrides', () => {
  it('merge a partial copy and refuse unknown keys or wrong kinds', () => {
    const merged = mergeSettings(BUILDING_SETTINGS, { mix: { core: { office: 1, apartments: 0 } }, window: { bay: 4 } }, 'settings.buildings');
    expect(merged.mix.core.office).toBe(1);
    expect(merged.mix.core.apartments).toBe(0);
    expect(merged.mix.inner).toEqual(BUILDING_SETTINGS.mix.inner);
    expect(merged.window).toEqual({ ...BUILDING_SETTINGS.window, bay: 4 });
    expect(BUILDING_SETTINGS.window.bay).toBe(3.6);
    expect(checkSettings(BUILDING_SETTINGS, { windows: {}, window: { bay: 'wide' }, accents: ['red'] }, 'settings.buildings')).toEqual([
      'settings.buildings.windows: unknown setting',
      'settings.buildings.window.bay: expected number',
      'settings.buildings.accents: expected an array of number',
    ]);
  });

  it('change what gets built', () => {
    const offices = mergeSettings(BUILDING_SETTINGS, { mix: { core: { apartments: 0, 'small-apartments': 0, park: 0, parking: 0 } } }, 's');
    const core = planTown(town(7), offices, ZONE_SETTINGS, 7).filter((p) => p.zone === 'core');
    expect(core.length).toBeGreaterThan(5);
    expect(core.every((p) => p.use === 'office' || p.use === 'park')).toBe(true);
  });
});

describe('parking spots', () => {
  it('lie inside their lot, a car width apart; car parks have bays, many houses a driveway', () => {
    for (const seed of [1, 7]) {
      const t = town(seed);
      const ps = plans(seed);
      for (const plan of ps) {
        const lot = t.lots.find((l) => l.id === plan.lot)!;
        for (const [i, a] of plan.parking.entries()) {
          expect(within(lot.points, [a.x, a.z]), `${seed} ${plan.lot}`).toBe(true);
          for (const b of plan.parking.slice(i + 1)) expect(dist([a.x, a.z], [b.x, b.z])).toBeGreaterThan(2.3);
        }
      }
      for (const p of ps.filter((p) => p.use === 'parking')) expect(p.parking.length).toBeGreaterThanOrEqual(4);
      const houses = ps.filter((p) => p.use === 'house');
      const driveways = houses.filter((p) => p.parking.some((s) => s.kind === 'driveway')).length;
      expect(driveways / houses.length).toBeGreaterThan(0.25);
    }
  });
});
