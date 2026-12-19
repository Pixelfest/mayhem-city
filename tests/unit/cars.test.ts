import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildCar } from '../../src/cars/model';
import { CAR_SETTINGS, carLength } from '../../src/cars/settings';
import { CAR_PAINTS, CAR_STYLES, carClass, validateCity } from '../../src/core/city';

/** The box around a car's parts, without what real sizes leave out: mirrors and roof rails. */
function bodyBox(style: (typeof CAR_STYLES)[number]): THREE.Box3 {
  const model = buildCar(CAR_SETTINGS.models[style], CAR_SETTINGS);
  const box = new THREE.Box3();
  for (const p of model.parts) {
    if ((p.name === 'mirrors' && style !== 'truck-fire') || p.name === 'rails') continue;
    p.geometry.computeBoundingBox();
    box.union(p.geometry.boundingBox!);
  }
  return box;
}

describe('car models', () => {
  it.each(CAR_STYLES)('%s: its parts add up to a real-sized car of its class', (style) => {
    const d = CAR_SETTINGS.models[style];
    const r = CAR_SETTINGS.ranges[carClass(style)];
    const L = carLength(d);
    const inRange = (v: number, [lo, hi]: [number, number], what: string) => {
      expect(v, what).toBeGreaterThanOrEqual(lo);
      expect(v, what).toBeLessThanOrEqual(hi);
    };
    inRange(L, r.length, 'length');
    inRange(d.width, r.width, 'width');
    inRange(d.height, r.height, 'height');
    inRange(d.wheelbase, r.wheelbase, 'wheelbase');
    inRange(d.tyreRadius * 2, r.tyre, 'tyre');
    // The profile is in order: nose, windscreen, roof, rear window, tail, all inside the car.
    expect(d.cowl[0]).toBeLessThan(d.brow?.[0] ?? d.roofFront);
    expect(d.roofFront).toBeLessThan(d.roofRear);
    expect(d.roofRear).toBeLessThan(d.deck[0]);
    expect(d.deck[0]).toBeLessThan(L - CAR_SETTINGS.bumper.proud);
    expect(d.belt).toBeLessThan(d.glassTop ?? d.height);
    // The wheels fit under their arches, inside the overhangs and below the bonnet.
    const arch = d.tyreRadius + CAR_SETTINGS.archGap;
    expect(d.frontOverhang).toBeGreaterThan(arch + 0.1);
    expect(d.rearOverhang).toBeGreaterThan(arch + 0.1);
    expect(d.tyreRadius + arch).toBeLessThan(Math.min(d.noseHeight, d.tailHeight));
  });

  it.each(CAR_STYLES)('%s: the model is the size its design says, front to the north, wheels on the ground', (style) => {
    const d = CAR_SETTINGS.models[style];
    const model = buildCar(d, CAR_SETTINGS);
    const box = bodyBox(style);
    const size = box.getSize(new THREE.Vector3());
    expect(size.z).toBeCloseTo(carLength(d), 1);
    expect(Math.abs(size.z - carLength(d))).toBeLessThan(0.03);
    expect(Math.abs(size.x - model.width)).toBeLessThan(0.03);
    expect(Math.abs(box.max.y - model.height)).toBeLessThan(0.03);
    expect(box.min.y).toBeCloseTo(0, 3);
    // The front axle is to the north (-z) of the rear one, by the wheelbase.
    const [fl, fr, rl] = model.wheels;
    expect(rl.z - fl.z).toBeCloseTo(d.wheelbase, 5);
    expect(fl.x).toBeLessThan(0); // left wheel on the west side
    expect(fr.x).toBeGreaterThan(0);
    expect(fl.y).toBeCloseTo(d.tyreRadius, 5);
    for (const w of model.wheels) expect(Math.abs(w.z)).toBeLessThan(carLength(d) / 2);
  });

  it('cars in the city file need a known style and their own id', () => {
    const base = { format: 'mayhem-city', version: 1, name: 'x', seed: 1, ground: { size: 50 }, player: { x: 0, z: 0, facing: 0 }, people: [] };
    expect(validateCity({ ...base, cars: [{ id: 'a', style: 'van-high', x: 0, z: 0, facing: 90, paint: 'white', drive: true }] })).toEqual([]);
    expect(validateCity({ ...base, cars: [{ id: 'a', style: 'tank', x: 0, z: 0, facing: 0 }, { id: 'a', style: 'mpv-long', x: 0, z: 0, facing: 0, paint: 'pink' }] })).toEqual([
      `cars[0].style: expected one of ${CAR_STYLES.join(', ')}`,
      'cars[1].id: duplicate "a"',
      `cars[1].paint: expected one of ${CAR_PAINTS.join(', ')}`,
    ]);
  });
});

describe('car mix', () => {
  it('style and paint shares each add up to 1, the wedge about 1 in 200', () => {
    const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
    expect(sum(CAR_SETTINGS.mix)).toBeCloseTo(1, 3);
    expect(sum(CAR_SETTINGS.paintMix)).toBeCloseTo(1, 3);
    expect(Object.keys(CAR_SETTINGS.mix).sort()).toEqual([...CAR_STYLES].sort());
    expect(Object.keys(CAR_SETTINGS.paintMix).sort()).toEqual([...CAR_PAINTS].sort());
    expect(CAR_SETTINGS.mix['pickup-wedge']).toBeCloseTo(0.005, 4);
  });
});
