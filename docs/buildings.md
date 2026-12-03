# Buildings and lots

Everything on a lot is planned first (`buildings/plan.ts`, no three.js), then drawn. A lot's plan
depends only on the seed, its own id and shape, and the town's radius, like the lot cut itself.

- **Zones** (`world/zones.ts`): core, inner ring, outskirts, as shares of the town's radius; each
  lot's band edge moves a little (`blend`), so the zones mix where they meet.
- **What a lot holds** is drawn from its zone's `mix`: `office`, `apartments`, `small-apartments`,
  `house`, or a whole-lot `park` or `parking`. A type that does not fit its lot tries the next
  smaller one the zone allows (`smaller`), then becomes a park. The city file can fix a lot:
  `buildings: [{ lot | at: { x, z }, use, storeys? }]`.
- **Footprint:** in lot coordinates (`frameOf`: along the door's street, into the lot), inside the
  lot minus the type's front, side and back distances (`inset`, which cuts sharp corners off
  instead of letting them poke out). Shapes: `rect`, `L`, `U`, `court` (square corners, lined up
  with the street) or `lot` (the lot's own outline, with a courtyard when that would be too much);
  `followLot` per type sets the share. Coverage per type and zone limits a plain block's size.
  Each outline side is `street`, `party` (right against the neighbour: no windows) or `plain`.
  `parts` are convex pieces for colliders.
- **Storeys** count the ground floor; more near the middle. Shops (core, street side) raise the
  ground floor. Pitched roofs (gable, hip) only go on plain rectangles.
- **The rest of the lot:** garden (houses: hedge, path, maybe a driveway that street trees keep
  clear of), park, car park (bays in rows) or paving, and their plants, which the foliage module
  plants (`plantsWanted`, `keepClear`).
- **Drawing** (`model.ts`, `buildingsModule.ts`): each facade side is a `Facade` (`s` along, `y`
  up, `o` out). Shells are merged per 100 m chunk into a `base` mesh (walls, bands, pillars,
  balconies, awnings, roofs) and a `detail` mesh (window frames, sills, door frames) that only
  shows within `DETAIL.buildingDetailDistance`; glass panes are one `InstancedMesh` per chunk with a
  colour per pane (for lit windows at night later); `paneMatrix` turns the unit plane with a
  right-handed basis (a mirrored one is no rotation and turned panes sideways; a unit test checks
  every pane of a town). Faces get their winding from an outward hint,
  so there are no back faces. Lot grounds, paths and bay lines are one mesh for the town.
- **Physics and damage:** each footprint part is a fixed convex hull up to the parapet, and a
  pitched roof one more up to its ridge. The pistol
  asks the modules what a collider is (`PistolModule.resolvers`): a building's id with `part`
  `glass` or `wall` (a mark, turned to the wall, `DETAIL.maxMarks`).
- **Breaking glass** (`buildings/glass.ts`, numbers in `settings.breaking`): the pane goes dark
  and brings down glass by its size (90 pieces per m², about 200 for a normal window, at most 600):
  a spray of small fast bits from the bullet hole (only out of the wall; what goes into the room
  would be out of sight), and the rest of the pane falling out at the same moment, every piece
  tumbling from the start (pieces that wait in the frame, cracking loose one by one, read as a
  pane of chunks, not as glass; the user had that removed). Pieces land on what is below them (a ray down past buildings: sidewalk,
  road or lot), bounce and skid, lie flat, and stay 40 s before shrinking away. Jagged pieces stay
  in the frame. One InstancedMesh of flat triangles for shards, one for remnants, no shadows;
  `DETAIL.maxShards` (400 / 2500 / 5000 / 10000) drops the oldest first. Not metallic: with
  nothing to reflect, metal looks dark. No interiors: behind a broken pane is dark. Not built yet: walls
  coming apart (the plan already has storeys and facade sides to split along), public and service
  buildings, lit windows, signs.
- **Holes** (`buildings/carve.ts`, numbers in `BLAST_SETTINGS.hole`): an explosion cuts a prism
  standing on the wall or roof out of the chunk's triangles (wall, bands, balconies, awnings,
  frames, an earlier hole's hollow), puts a dark hollow with a jagged, scorched rim in its place,
  and takes out the panes in it. A hit on an earlier hole widens it, up to `hole.max`. Only what is
  seen changes: the collider stays, so nothing passes through and nothing collapses. Only the
  triangles near the hole are cut and only the meshes that changed are rebuilt.
- Tests: `mc.buildings()`, `mc.lots()`, `mc.pane(building, i)`; `snapshot().buildings.holes` (hits
  that tore a hole) and `widestHole`; `snapshot().buildings`
  (`broken`, `shards`). Scenarios `town-buildings`, `town-crowd`, `building-types`; plan tests in
  `tests/unit/buildings.test.ts` run every lot of several towns.

Measured (medium, 1073×709, seed 7: 200 lots, about 185 buildings, 500 trees, 2,300 bushes) in
headless Chromium on this laptop's integrated AMD Radeon (headless did not pick the RTX), with the
CPU made to wait for the GPU after every frame; the live loop ran at 60 fps (its cap) in every
case:

| Scenario | Opening view | First person on the street | Whole town from above |
|---|---|---|---|
| `town-buildings` | 8.6 ms, 130 calls, 425k triangles | 5.7 ms, 117 calls, 348k | 8.1 ms, 138 calls, 290k |
| `town-crowd` (+ 4000 people) | 9.7 ms, 125 calls, 600k | 8.8 ms, 178 calls, 601k | 12.7 ms, 151 calls, 1.0M |
| `town-crowd` on ultra | 12.1 ms, 240 calls, 766k | 9.6 ms, 224 calls, 736k | 17.6 ms, 197 calls, 1.4M |
| `crowd-4000` (for comparison) | 7.6 ms | 6.2 ms | 6.7 ms |

(`town-buildings` was measured before the shadow change ([Sun and shadows](game.md#sun-and-shadows)), which made `town-crowd` on medium
about 1 ms slower.)

`town-crowd` is the town with 4000 people spread along its sidewalks (`Scenario.prepare` changes
a city before the world is built).
