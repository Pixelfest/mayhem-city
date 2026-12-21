import { describe, expect, it } from 'vitest';
import { parseCity } from '../../src/core/city';
import { Rng } from '../../src/core/rng';
import { SpatialCells } from '../../src/core/spatial';
import { World } from '../../src/core/world';
import { IncidentRegistry } from '../../src/incidents/registry';
import { INCIDENT_SETTINGS } from '../../src/incidents/settings';
import fixture from '../../public/cities/empty.json';

/** A world of 200 × 200 m with only the register in it. */
async function setup(settings?: Record<string, unknown>) {
  const world = await World.create(parseCity({ ...fixture, settings }));
  const incidents = await world.add(new IncidentRegistry());
  /** `seconds` of steps of 1/60 s, settling at the end of each, as the game does. */
  const run = (seconds: number) => {
    for (let i = 0; i < Math.round(seconds * 60); i++) {
      world.clock.tick();
      incidents.settle();
    }
  };
  return { world, incidents, run };
}

const kinds = (incidents: IncidentRegistry) => [...incidents.list()].map(({ id, kind }) => `${id}:${kind}`);

/** The cells a circle touches, worked out the slow way: every cell's square against the circle. */
function touched(cells: SpatialCells, circles: { x: number; z: number; r: number }[]): number[] {
  const out: number[] = [];
  for (let j = 0; j < cells.nz; j++)
    for (let i = 0; i < cells.nx; i++) {
      const x0 = cells.x0 + i * cells.cell;
      const z0 = cells.z0 + j * cells.cell;
      const hit = circles.some(({ x, z, r }) => {
        const dx = Math.max(x0 - x, 0, x - x0 - cells.cell);
        const dz = Math.max(z0 - z, 0, z - z0 - cells.cell);
        return Math.hypot(dx, dz) <= r || (cells.col(x) === i && cells.row(z) === j);
      });
      if (hit) out.push(j * cells.nx + i);
    }
  return out;
}

describe('incident register', () => {
  it('numbers incidents in report order and ends timed ones in simulation time', async () => {
    const { incidents, run } = await setup();
    const blast = incidents.report('explosion', '1', 0, 0, 10, 2);
    const call = incidents.report('service', 'van', 5, 5, 20);
    const crash = incidents.crash('car-1', 10, 0);
    expect([blast, call, crash]).toEqual([1, 2, 3]);
    expect(kinds(incidents)).toEqual(['1:explosion', '2:service', '3:crash']);
    run(1.9);
    expect(kinds(incidents)).toEqual(['1:explosion', '2:service', '3:crash']);
    run(0.2);
    expect(kinds(incidents)).toEqual(['2:service', '3:crash']);
    run(INCIDENT_SETTINGS.hold.crash);
    // Open until its owner closes it.
    expect(kinds(incidents)).toEqual(['2:service']);
    incidents.close(call);
    incidents.close(call);
    expect(kinds(incidents)).toEqual([]);
  });

  it('lasts as long as the time scale makes the steps, not per step', async () => {
    const { world, incidents } = await setup();
    world.clock.setTimeScale(0.25);
    incidents.report('shots', 'pistol', 0, 0, 25, 1);
    let steps = 0;
    while (incidents.has(1)) {
      world.clock.tick();
      incidents.settle();
      steps++;
    }
    // A quarter-size step: four times as many steps for the same game second.
    expect(steps).toBeGreaterThanOrEqual(239);
    expect(steps).toBeLessThanOrEqual(241);
  });

  it('joins a burst from one source near one place, not other sources or places', async () => {
    const { incidents, run } = await setup();
    const s = INCIDENT_SETTINGS;
    const first = incidents.shots('rifle', 0, 0);
    run(1);
    expect(incidents.shots('rifle', s.join.shots - 1, 0)).toBe(first);
    expect(incidents.shots('pistol', 0, 0)).not.toBe(first);
    expect(incidents.shots('rifle', 0, s.join.shots + 5)).not.toBe(first);
    expect(kinds(incidents)).toEqual(['1:shots', '2:shots', '3:shots']);
    // The join kept the first going from the second shot on.
    run(s.hold.shots - 0.5);
    expect(incidents.has(first)).toBe(true);
    run(1);
    expect(incidents.has(first)).toBe(false);
  });

  it('extends, finishes and moves', async () => {
    const { incidents, run } = await setup();
    const blast = incidents.report('explosion', '1', 0, 0, 10, 1);
    run(0.5);
    incidents.extend(blast, 1);
    run(0.9);
    expect(incidents.has(blast)).toBe(true);
    run(0.2);
    expect(incidents.has(blast)).toBe(false);
    const nuke = incidents.report('explosion', 'nuke-0', 0, 0, 90);
    incidents.extend(nuke, 1);
    run(5);
    expect(incidents.has(nuke)).toBe(true);
    incidents.finish(nuke, 1);
    incidents.move(nuke, 30, -20);
    expect([...incidents.list()][0]).toMatchObject({ x: 30, z: -20, radius: 90 });
    run(1.1);
    expect(incidents.has(nuke)).toBe(false);
  });

  it('marks the cells round the player and every incident, the same as checking every cell', async () => {
    const { world, incidents } = await setup();
    const cells = new SpatialCells(world.spatial.bounds);
    const rng = new Rng(7);
    for (let round = 0; round < 50; round++) {
      incidents.dispose();
      const player = { x: rng.range(-120, 120), z: rng.range(-120, 120) };
      incidents.focus = round % 5 ? { position: player } : null;
      const circles = incidents.focus ? [{ ...player, r: INCIDENT_SETTINGS.playerRadius }] : [];
      const n = Math.floor(rng.range(0, 6));
      for (let k = 0; k < n; k++) {
        // Also far off the ground, and of no size at all.
        const c = { x: rng.range(-300, 300), z: rng.range(-300, 300), r: k === 0 ? 0 : rng.range(0, 60) };
        incidents.report('fire', `f${k}`, c.x, c.z, c.r);
        circles.push(c);
      }
      incidents.settle();
      expect(incidents.activeCells()).toEqual(touched(cells, circles));
      for (let k = 0; k < 20; k++) {
        const x = rng.range(-110, 110);
        const z = rng.range(-110, 110);
        expect(incidents.active(x, z)).toBe(incidents.activeCells().includes(cells.row(z) * cells.nx + cells.col(x)));
      }
    }
  });

  it('keeps last step\'s cells until the next settle', async () => {
    const { incidents } = await setup();
    incidents.settle();
    expect(incidents.activeCells()).toEqual([]);
    incidents.report('crash', 'car', 0, 0, 5, 1);
    // Reported during a step: read the step after.
    expect(incidents.activeCells()).toEqual([]);
    incidents.settle();
    expect(incidents.active(0, 0)).toBe(true);
    expect(incidents.active(90, 90)).toBe(false);
  });

  it('grades every cell: 0 active, 1 within the ring of one, 2 the rest, the same as checking every cell', async () => {
    for (const ring of [0, 1, 2]) {
      const { world, incidents } = await setup({ incidents: { levels: { ring } } });
      const cells = new SpatialCells(world.spatial.bounds);
      const rng = new Rng(11 + ring);
      for (let round = 0; round < 20; round++) {
        incidents.dispose();
        incidents.focus = round % 4 ? { position: { x: rng.range(-90, 90), z: rng.range(-90, 90) } } : null;
        for (let k = 0; k < round % 3; k++) incidents.report('fire', `f${k}`, rng.range(-100, 100), rng.range(-100, 100), rng.range(0, 30));
        incidents.settle();
        const active = new Set(incidents.activeCells());
        const want: number[] = [];
        const edge: number[] = [];
        for (let j = 0; j < cells.nz; j++)
          for (let i = 0; i < cells.nx; i++) {
            const c = j * cells.nx + i;
            let near = false;
            for (const a of active) if (Math.abs((a % cells.nx) - i) <= ring && Math.abs(Math.floor(a / cells.nx) - j) <= ring) near = true;
            const level = active.has(c) ? 0 : near ? 1 : 2;
            want.push(level);
            if (level === 1) edge.push(c);
          }
        const got = want.map((_, c) => incidents.level(cells.x0 + (c % cells.nx) * 32 + 16, cells.z0 + Math.floor(c / cells.nx) * 32 + 16));
        expect(got).toEqual(want);
        expect(incidents.edgeCells()).toEqual(edge);
        expect(incidents.levelCounts()).toEqual([0, 1, 2].map((l) => want.filter((w) => w === l).length));
      }
    }
  });

  it('has every cell on level 0 before the first settle and with the levels off', async () => {
    const { incidents } = await setup();
    expect(incidents.level(90, -90)).toBe(0);
    incidents.focus = { position: { x: -90, z: -90 } };
    incidents.settle();
    expect(incidents.level(-90, -90)).toBe(0);
    expect(incidents.level(90, 90)).toBe(2);
    const off = (await setup({ incidents: { levels: { on: false } } })).incidents;
    off.focus = { position: { x: -90, z: -90 } };
    off.settle();
    expect(off.active(-90, -90)).toBe(true);
    expect([off.level(-90, -90), off.level(90, 90), off.edgeCells().length]).toEqual([0, 0, 0]);
    await expect(setup({ incidents: { levels: { ring: -1 } } })).rejects.toThrow('settings.incidents.levels.ring');
  });

  it('makes each fire an incident that moves with it and ends with it', async () => {
    const { incidents } = await setup();
    const owner = { kind: 'car', id: 'one' } as const;
    incidents.ignite(owner, { x: 1, y: 0, z: 1 });
    incidents.ignite(owner, { x: 9, y: 0, z: 9 });
    expect([...incidents.list()]).toMatchObject([{ kind: 'fire', source: 'car:one', x: 1, z: 1, radius: INCIDENT_SETTINGS.radius.fire, end: null }]);
    incidents.moveFire(owner, { x: 4, y: 0, z: 2 });
    expect([...incidents.list()]).toMatchObject([{ x: 4, z: 2 }]);
    incidents.applyWater('car:one', 10);
    expect(incidents.fire('car:one')).toBeUndefined();
    expect([...incidents.list()]).toEqual([]);
  });

  it('takes its numbers from the city file', async () => {
    const { incidents } = await setup({ incidents: { radius: { crash: 3 } } });
    incidents.crash('car', 0, 0);
    expect([...incidents.list()][0].radius).toBe(3);
    await expect(setup({ incidents: { radius: { meteor: 3 } } })).rejects.toThrow('settings.incidents.radius.meteor');
  });
});

describe('fires in the register', () => {
  it('keeps one source per owner until removal and returns a detached snapshot', () => {
    const fires = new IncidentRegistry();
    const owner = { kind: 'car', id: 'one' } as const;
    const start = { x: 1, y: 1, z: 1 };
    const next = { x: 2, y: 1, z: 1 };
    fires.ignite(owner, start);
    const before = fires.snapshot();
    fires.ignite(owner, next);
    expect(fires.snapshot()).toEqual(before);
    fires.moveFire(owner, next);
    expect(fires.snapshot().sources).toMatchObject([{ id: 'car:one', position: next }]);
    expect(before.sources[0].position).toEqual(start);
    fires.remove(owner);
    fires.remove(owner);
    fires.moveFire(owner, next);
    expect(fires.snapshot().sources).toEqual([]);
    fires.ignite(owner, start);
    fires.dispose();
    expect(fires.snapshot().sources).toEqual([]);
  });
});
