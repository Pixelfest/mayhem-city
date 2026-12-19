import { centroid, contains, dist, lerp, type Point } from '../core/geometry2d';
import type { Rng } from '../core/rng';
import type { Town } from '../world/roads/derive';
import type { PickupSettings } from './settings';

export interface PickupSite {
  id: string;
  block: string;
  point: Point;
  sidewalk: Point;
  street: Point;
  square: boolean;
  centreOffset?: number;
}

export function publicSites(town: Town, settings: PickupSettings): PickupSite[] {
  const sites: PickupSite[] = [];
  for (const block of town.blocks) {
    const centre = centroid(block.inner);
    for (let edge = 0; edge < block.outline.length; edge++) {
      const next = (edge + 1) % block.outline.length;
      for (const [sample, fraction] of settings.accessSamples.entries()) {
        const street = lerp(block.outline[edge], block.outline[next], fraction);
        const kerb = lerp(block.kerb[edge], block.kerb[next], fraction);
        const edgeInside = lerp(block.inner[edge], block.inner[next], fraction);
        const sidewalk = lerp(kerb, edgeInside, 0.5);
        const base = { block: block.id, sidewalk, street, square: false };
        const id = `${block.id}/${edge}/${sample}`;
        if (contains(block.kerb, sidewalk) && !contains(block.inner, sidewalk)) {
          sites.push({ ...base, id, point: sidewalk });
        }
        if (block.use === 'lots') continue;
        for (const [inset, share] of settings.centreSamples.entries()) {
          const point = lerp(centre, edgeInside, share);
          if (contains(block.inner, point)) {
            sites.push({ ...base, id: `${id}/${inset}`, point, square: block.use === 'square', centreOffset: dist(centre, point) });
          }
        }
      }
    }
  }
  return sites.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Select one pair together so the first outer choice cannot strand the second. */
export function outerSites(
  sites: readonly PickupSite[], radius: number, pistol: Point, rng: Rng, settings: PickupSettings,
  clear: (site: PickupSite) => boolean, fixed?: Point,
): [PickupSite, PickupSite] | [PickupSite] | null {
  const byId = [...sites].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const candidates = byId
    .filter((site) => !site.square && dist(site.point, pistol) >= settings.separation)
    .map((site) => {
      const share = Math.hypot(...site.point) / radius;
      const widening = Math.max(0, settings.innerRadius - share, share - settings.outerRadius);
      return { site, rank: rng.next(), band: Math.ceil(widening / settings.radiusStep) };
    })
    .sort((a, b) => a.rank - b.rank);
  const oppositeEnough = (a: Point, b: Point) => {
    const ax = a[0] - pistol[0], az = a[1] - pistol[1];
    const bx = b[0] - pistol[0], bz = b[1] - pistol[1];
    return dist(a, b) >= settings.separation
      && ax * bx + az * bz <= Math.hypot(ax, az) * Math.hypot(bx, bz) * settings.directionCosine;
  };
  const validity = new Map<string, boolean>();
  const usable = (site: PickupSite) => {
    if (!validity.has(site.id)) validity.set(site.id, clear(site));
    return validity.get(site.id);
  };
  const bands = [...new Set(candidates.map((candidate) => candidate.band))].sort((a, b) => a - b);
  for (const limit of bands) {
    const band = candidates.filter((candidate) => candidate.band <= limit);
    for (const { site } of band) {
      if (fixed && !oppositeEnough(site.point, fixed)) continue;
      if (!usable(site)) continue;
      if (fixed) return [site];
      const other = band.find(({ site: next }) =>
        next.block !== site.block && oppositeEnough(site.point, next.point) && usable(next));
      if (other) return [site, other.site];
    }
  }
  return null;
}
