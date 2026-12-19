import { describe, expect, it } from 'vitest';
import { FireRegistry } from '../../src/fire/registry';

describe('fire registry', () => {
  it('keeps one source per owner until removal and returns a detached snapshot', () => {
    const fires = new FireRegistry();
    const owner = { kind: 'car', id: 'one' } as const;
    const start = { x: 1, y: 1, z: 1 };
    const next = { x: 2, y: 1, z: 1 };
    fires.ignite(owner, start);
    const before = fires.snapshot();
    fires.ignite(owner, next);
    expect(fires.snapshot()).toEqual(before);
    fires.move(owner, next);
    expect(fires.snapshot().sources).toMatchObject([{ id: 'car:one', position: next }]);
    expect(before.sources[0].position).toEqual(start);
    fires.remove(owner);
    fires.remove(owner);
    fires.move(owner, next);
    expect(fires.snapshot().sources).toEqual([]);
    fires.ignite(owner, start);
    fires.dispose();
    expect(fires.snapshot().sources).toEqual([]);
  });
});
