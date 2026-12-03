/**
 * Breaks buildings up off the page's thread (fracture.ts): asked when a rocket is fired or while you
 * aim at a building, so the parts are usually ready when it arrives. Same input, same parts.
 */
import { fracture } from './fracture';
import type { BuildingPlan } from './plan';
import type { BuildingSettings } from './settings';

self.onmessage = (event: MessageEvent<{ plan: BuildingPlan; settings: BuildingSettings; ground: number }>) => {
  const { plan, settings, ground } = event.data;
  const f = fracture(plan, settings, ground);
  const buffers = f.parts.flatMap((p) => [p.hull.buffer, p.planes.buffer, p.position.buffer, p.color.buffer, p.box.buffer]);
  (self as unknown as Worker).postMessage(f, [...buffers, f.baseline.buffer] as Transferable[]);
};
