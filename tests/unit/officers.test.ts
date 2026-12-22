import RAPIER from '@dimforge/rapier3d-compat';
import { describe, expect, it } from 'vitest';
import { parseCity } from '../../src/core/city';
import { World } from '../../src/core/world';
import { PeopleModule } from '../../src/people/people';
import { PlayerModule } from '../../src/player/player';
import { footRoute } from '../../src/services/footRoute';
import type { WalkNetwork } from '../../src/people/pedestrians/network';
import { Officers } from '../../src/services/officers';
import { POLICE_SETTINGS } from '../../src/services/settings';
import { GroundModule } from '../../src/world/ground';
import fixture from '../../public/cities/public-buildings.json';

describe('officer response', () => {
  it('connects an obstructed approach via the sidewalk and keeps crossing metadata', () => {
    const network: WalkNetwork = {
      nodes: [{ x: 0, z: 0, ways: [0] }, { x: 4, z: 0, ways: [0, 1] }, { x: 4, z: 6, ways: [1] }],
      ways: [{ a: 0, b: 1, kind: 'sidewalk', length: 4 }, { a: 1, b: 2, kind: 'zebra', length: 6 }],
      doors: [],
    };
    expect(footRoute(network, [0, 0], [4, 6], ([x, z], [a, b]) => x === a && z === b)).toEqual([
      { at: [0, 0] }, { at: [4, 0], way: network.ways[0] }, { at: [4, 6], way: network.ways[1] },
    ]);
  });

  it('uses the first impact, waits to aim and fires with its own magazine', async () => {
    const world = await World.create(parseCity({ ...fixture, player: { x: 0, z: -13, facing: 0 } }));
    try {
      await world.add(new GroundModule());
      const people = await world.add(new PeopleModule());
      const player = await world.add(new PlayerModule());
      const officer = people.spawn(world, { id: 'officer', x: 0, z: 0, facing: 0 });
      officer.body!.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, false);
      const wall = world.physics.createCollider(RAPIER.ColliderDesc.cuboid(5, 2, 0.3).setTranslation(0, 2, -4));
      const officers = new Officers(world, people, player, POLICE_SETTINGS, true);
      const reported: string[] = [];
      world.onCombat = ({ effect, actorId }) => { if (effect.kind === 'player-hit' && actorId) reported.push(actorId); };
      function advance(steps: number) {
        for (let frame = 0; frame < steps; frame++) {
          officers.update(1 / 60, [officer], [0, -13]);
          world.step(1 / 60);
        }
      }
      try {
        advance(120);
        expect(officers.hits).toBe(0);
        world.physics.removeCollider(wall, false);
        world.step(1 / 60);
        advance(12);
        expect(officers.hits).toBe(0);
        advance(96);
        expect(officers.hits).toBeGreaterThan(3);
        expect(reported).toEqual(Array(officers.hits).fill(officer.id));
        const count = officers.hits;
        officer.wounded = true;
        advance(60);
        expect(officers.hits).toBe(count);
      } finally {
        officers.dispose();
      }
    } finally {
      world.dispose();
    }
  });
});
