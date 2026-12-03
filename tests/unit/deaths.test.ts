import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BODY_KINDS, PERSON_STYLES, styleFits } from '../../src/core/city';
import { Rng } from '../../src/core/rng';
import { WOUND, addWound, castModel, exitOf } from '../../src/people/anatomy';
import { canBeWounded } from '../../src/people/damage';
import { DEATHS, death, deathTime, poseDeath } from '../../src/people/deaths';
import { buildPerson, randomLook, rigOf } from '../../src/people/personModel';
import { capture } from '../../src/people/reactions';
import { PEOPLE_SETTINGS } from '../../src/people/settings';

const build = (kind: (typeof BODY_KINDS)[number], style: (typeof PERSON_STYLES)[number]) => {
  const look = randomLook(new Rng(8), kind, style);
  const model = buildPerson(look);
  model.updateMatrixWorld(true);
  return { look, model };
};

describe('deaths', () => {
  it('each ends lying on the ground, for every jointed adult model, either way round', () => {
    for (const kind of BODY_KINDS.filter(canBeWounded))
      for (const style of PERSON_STYLES.filter((s) => styleFits(s, kind) && s !== 'classic'))
        for (const name of DEATHS)
          for (const [back, side] of [[true, 1], [false, -1]] as const) {
            const { look, model } = build(kind, style);
            const dying = death(name, look, rigOf(model)!, back, side, PEOPLE_SETTINGS.death, new Rng(3));
            poseDeath(model, capture(model), dying, deathTime(dying));
            model.updateMatrixWorld(true);
            const label = `${style} ${name} ${back} ${side}`;
            const head = model.getObjectByName('head')!.getWorldPosition(new THREE.Vector3());
            expect(head.y, label).toBeLessThan(0.55);
            expect(head.y, label).toBeGreaterThan(-0.1);
            const box = new THREE.Box3().setFromObject(model);
            expect(box.max.y, label).toBeLessThan(0.9);
            expect(box.min.y, label).toBeGreaterThan(-0.35);
            // Not far from where they stood.
            expect(Math.hypot(head.x, head.z), label).toBeLessThan(look.height);
          }
  });

  it('the classic model, without knees, ends lying too in the deaths it can have', () => {
    for (const name of ['plank', 'spin', 'stagger'] as const) {
      const { look, model } = build('male', 'classic');
      const dying = death(name, look, rigOf(model)!, true, 1, PEOPLE_SETTINGS.death, new Rng(3));
      poseDeath(model, capture(model), dying, deathTime(dying));
      model.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(model);
      expect(box.max.y, name).toBeLessThan(0.9);
      expect(box.min.y, name).toBeGreaterThan(-0.35);
    }
  });

  it('lying on a side, the top arm and leg drop to the ground instead of staying held out', () => {
    for (const style of ['classic', 'jointed', 'casual', 'tunic'] as const)
      for (const name of style === 'classic' ? (['spin'] as const) : (['spin', 'crumple'] as const))
        for (const side of [1, -1] as const) {
          const { look, model } = build(style === 'casual' ? 'female' : style === 'tunic' ? 'neutral' : 'male', style);
          const dying = death(name, look, rigOf(model)!, true, side, PEOPLE_SETTINGS.death, new Rng(3));
          poseDeath(model, capture(model), dying, deathTime(dying));
          model.updateMatrixWorld(true);
          for (const limb of ['handL', 'handR', 'shoeL', 'shoeR']) {
            const part = model.getObjectByName(limb)!;
            const y = new THREE.Box3().setFromObject(part).min.y;
            expect(y, `${style} ${name} ${side} ${limb}`).toBeLessThan(0.2);
          }
        }
  });

  it('only the stagger travels, and the same seed gives the same death', () => {
    const { look, model } = build('male', 'jointed');
    for (const name of DEATHS) {
      const make = () => death(name, look, rigOf(model)!, true, 1, PEOPLE_SETTINGS.death, new Rng(3));
      expect(make()).toEqual(make());
      expect(make().keys.at(-1)!.travel > 0, name).toBe(name === 'stagger');
    }
  });
});

describe('wounds', () => {
  it('one where the bullet goes in and one where it comes out, which later bullets go by', () => {
    const { model } = build('male', 'jointed');
    const centre = new THREE.Box3().setFromObject(model.getObjectByName('torso')!).getCenter(new THREE.Vector3());
    const from = new THREE.Vector3(centre.x, centre.y, -5);
    const way = new THREE.Vector3(0, 0, 1);
    const hit = castModel(model, from, way, 10)!;
    const out = exitOf(hit.mesh!, hit.point, way)!;
    expect(out.point.z).toBeGreaterThan(hit.point.z + 0.05);
    expect(hit.normal!.z).toBeLessThan(-0.5);
    expect(out.normal.z).toBeGreaterThan(0.5);
    const wound = addWound(hit.mesh!, hit.point, hit.normal!, 0.045)!;
    expect(wound.name).toBe(WOUND);
    expect(wound.getWorldPosition(new THREE.Vector3()).distanceTo(hit.point)).toBeLessThan(0.01);
    const again = castModel(model, from, way, 10)!;
    expect(again.mesh!.name).not.toBe(WOUND);
    expect(again.zone).toBe('torso');
  });
});
