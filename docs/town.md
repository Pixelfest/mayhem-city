# Streets, blocks and lots

When a city enables `publicSites`, civic lots are reserved before ordinary buildings, gardens and
parking are planned. The house, garden and parking planner leaves those claims to the civic planner.
The paved approaches join the lot frontage and the sculptures stand off the sidewalk network. The terrace keeps a two-metre paved
walkway clear through the seating area.
[Public sites](buildings.md#public-sites)

- **The road graph is the stored truth** (`core/roads.ts`): `nodes { id, x, z }`,
  `edges { a, b, type }`, `lotArea` and `areas { x, z, use: park | square }`. A city file has it as
  `roads`, or asks for a generated one with `town: { layout: "voronoi", lots: 100 }` (20 to 1200;
  the field grows to 2.2 times the town's radius when the file's `ground.size` is smaller). The editor
  (not built yet) will change the graph and nothing else.
- **Everything else is derived** (`world/roads/derive.ts`, no three.js): blocks are the faces of
  the graph, lots are cut out of blocks, every lot touches a street and has a front `door`
  (position and facing) for the building that will stand there (`mc.town()`).
- **Lots stay put under edits:** a block's id and lot cut come from its corner node ids and the
  seed. Keep node ids when moving nodes. Don't add anything that makes one block depend on another.
- **Base profile `normal`:** 6.5 m of asphalt, 2 m sidewalk on both sides, kerb 0.12 m. Dashed centre
  line, zebra crossings at junctions. No give-way marks, traffic lanes for cars or dead ends yet
  (validation refuses dead ends, unconnected streets and streets crossing without a node).
- A stored edge can set `arterial: true`. Long arterial edges add a 1.8 m red cycle track and
  0.65 m raised separator per direction. The wider kerbs set back sidewalks, lots and trees,
  and zebras span both tracks. Short edges and near-straight corners with no room for
  the change in kerb width use the shared carriageway.
  `town.bicycleArterial: true` asks the generator to mark two connected interior streets
  when it finds eligible edges.
- **Generator** (`voronoi.ts`): redraws until at most 4 arms per junction, corners of at least 45°
  and streets of at least 18 m (`LIMITS`).
- **Drawing** (`roadsModule.ts`): one merged mesh per surface, built per block (asphalt up to the
  centre line, sidewalk ring, ground), so junctions need no special meshes. Offsets assume blocks
  that are (nearly) convex; an editor that allows concave or very sharp blocks must check this.
  No `polygonOffset` (its slope term let asphalt show through parks): layers are at least 1 cm
  apart and the top view moves the near plane out as you zoom out (`renderer.ts`).
- **Physics:** one fixed trimesh for the raised ground; the player steps up the kerb.
- A lot also knows which of its edges are on a street (`street`). Zones are shares of the town's
  `radius`, which the generator stores in the graph (like `lotArea`), so moving a street on the
  edge never shifts the zones (and so the buildings) elsewhere; a hand-written graph without it is
  measured from its outer sidewalk. Lot sizes and cut rules are in `world/roads/settings.ts`.
- `town.buildings: false` keeps a town to streets, parks and squares.
- Sandbox places the pistol near the middle of the central square. The two outer weapon pickups
  use public spaces and sidewalks with a clear walk and sight line from a street. Stable candidate
  IDs and a seeded shuffle choose distinct blocks in different directions, widening the radius band
  on small maps. City files can pin a weapon via `pickups: [{ id, kind: "weapon", weapon, x, z }]`
  and use `pickupStart: { x, z }` for the pistol when there is no square. Without a square or a pin,
  the pistol goes to the most central reachable public candidate. Loading reports placements it
  cannot complete.
