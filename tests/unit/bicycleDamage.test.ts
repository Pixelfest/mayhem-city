import { expect, it, vi } from 'vitest';
import { bicycleEscapeSpeed, bicycleHitResponse } from '../../src/bicycles/damage';

it('splits eligible hits at 0.5 and never rolls for a forced fall', () => {
  const fall = vi.fn(() => 0.5 - Number.EPSILON);
  const flee = vi.fn(() => 0.5);
  expect(bicycleHitResponse(false, fall)).toBe('fall');
  expect(bicycleHitResponse(false, flee)).toBe('flee');
  expect(bicycleHitResponse(true, flee)).toBe('fall');
  expect(fall).toHaveBeenCalledTimes(1);
  expect(flee).toHaveBeenCalledTimes(1);
});

it('caps an escaping bicycle at 25 kilometres per hour in metres per second', () => {
  expect(bicycleEscapeSpeed(20)).toBeCloseTo(25 / 3.6, 12);
  expect(bicycleEscapeSpeed(6)).toBe(6);
});
