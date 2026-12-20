import type { BuildingsModule } from '../buildings/buildingsModule';
import type { Car, CarsModule } from '../cars/carsModule';
import { findLaneRoute, type LanePosition, type LaneRoute } from '../cars/lanes';

/** The road route begins after the turn from the forecourt onto the lane. */
export function planGarageTrip(buildings: BuildingsModule, cars: CarsModule, building: string,
  car: Car | undefined, connection: LanePosition | null, destination: LanePosition,
  routeFor?: (from: LanePosition, to: LanePosition) => LaneRoute | null) {
  const lanes = cars.lanes;
  if (!lanes || !connection || !buildings.serviceGarageOpen(building)) return null;
  if (!car || car.nuked || car.damage.wrecked || car.damage.burning) return null;
  const section = lanes.segments[connection.lane];
  const merge = { lane: section.id, s: connection.s + cars.settings.police.turnReach };
  if (merge.s + cars.model(car.style).length / 2 >= section.length) return null;
  const route = routeFor ? routeFor(merge, destination) : findLaneRoute(lanes, merge, destination);
  return route ? { vehicle: car.id, from: connection, merge, to: destination, ...route } : null;
}
