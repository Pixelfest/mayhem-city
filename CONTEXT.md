# Mayhem City – context for agents

Read this before changing anything. The privacy rules in `AGENTS.md` apply to every change:
made-up data only, no real addresses or names.

## Goals that shape every change

- **Low-poly** everything, flat shading, shared materials.
- **Everything can be destroyed**, in more than one way, and it must look good: pieces, debris,
  dust. People, cars, buildings and props alike.
- **Smooth at scale**: the target is 200 buildings, 200 cars and 4000 people on a mid-range
  laptop. Lighter machines use a lower detail level (`src/core/detail.ts`).
- **One clock**: everything runs on the simulation clock, so pausing, slow motion and repeatable
  tests work for all of it.
- **Variation**: people, cars and buildings are generated from a seed, so the city looks alive
  but is the same on every run.
- **Scale**: By default everything should created on scale, a normal male adult is 180cm. A door is 230cm high. A floor is typically 300cm high. A car is typically 440cm long 180cm wide and 160cm high. Use these measurements as guidelines but allow deviations for special cases.

## Visual style

Every model, from a building to a bush, follows this, so new things fit in without a look-up.

- **Low-poly first.** Few faces, flat shading, hard edges. No bevels, no smooth curves: round
  things are low-segment cylinders or jittered low-poly balls. A face is one colour.
- **Simple but believable.** Real proportions and real scale (see Scale above) carry the look; a
  building reads as a building because its storeys, windows and doors are the right size, not
  because of detail.
- **Geometry, not textures.** Details are real shapes: window frames, sills, floor bands, pillars,
  balconies, awnings, parapets, chimneys. Anything that sticks out does so by at least 10 cm so it
  still reads from the street. The only textures are pixel art (8×8 faces, later signs), never
  filtered.
- **Shared materials, vertex colours.** One flat-shaded material for all buildings and one for all
  plants, colour per vertex (and per instance for glass and plants). No new material per object.
- **One palette** (`world/palette.ts`), by material family: plaster (cream, sand, terracotta,
  grey-blue), brick (red, dark, light), concrete (mid, dark, light), glass (blue-grey `#5e7480`,
  frames `#3a3f44`), roofs (red tiles, slate, flat grey), foliage (three greens, dark at the bottom
  to light at the top, brown trunks), ground (grass, paving, asphalt) and a few accents (awnings,
  doors). A new colour goes into the palette first.
- **Variation from the seed, by colour and proportion,** never by noise or random detail: each
  building picks a wall, trim, roof and frame colour from its type's families, and its size,
  storeys and shape; each plant a shape variant, turn, size and slight tint.
- **Square corners for most:** about 70–80% of buildings have square corners and line up with
  their street; the rest follow their lot's outline.

## Layout

| Path | What |
|---|---|
| `src/core/` | No DOM. `clock.ts` (simulation clock), `rng.ts` (seeded random), `city.ts` (city file format + validation), `citySource.ts` (where city files come from), `detail.ts` (detail levels and budgets), `module.ts` (the module interface), `world.ts` (clock + rng + Rapier + scene + modules). |
| `src/world/`, `src/people/`, `src/player/` | Modules: ground, roads (`world/roads/`), other people, you. `people/batches.ts` draws the crowd, `people/pedestrians/` moves the town's walkers (settings in `people/settings.ts`). `world/palette.ts` (the colours), `world/zones.ts` (core, inner ring, outskirts). |
| `src/buildings/` | Buildings and lot contents: `settings.ts`, `plan.ts` (what stands on each lot, no three.js), `model.ts` (plan to triangles and glass panes), `buildingsModule.ts` (chunks, colliders, breaking glass). |
| `src/foliage/` | The plant library: `settings.ts`, `species.ts` (tree and bush shapes), `placement.ts` (parks, street trees, no three.js), `foliageModule.ts` (planting, instanced drawing, trunk colliders). |
| `src/core/settings.ts` | `mergeSettings` / `checkSettings`: a city file's `settings` override merged over a module's defaults. |
| `src/weapon/` | The handgun: magazine, the module with trigger, aim and bullets, and the gun's model (see Handgun below). `game/viewModel.ts` draws it in your hands. |
| `src/game/` | The page side: `game.ts` (ties it together), `loop.ts` (the only real-time code), `cameraRig.ts`, `renderer.ts`, `shadows.ts`, `input.ts`, `hud.ts`. |
| `src/scenarios/` | Test scenarios (city file, optional `prepare` of the city and `setup` of the game), opened with `?scenario=` or from the picker page. |
| `scenarios.html`, `src/menu.ts` | The scenario picker: built from the `SCENARIOS` list, so a new scenario shows up by itself. |
| `src/api/testApi.ts` | `window.mc`, the API tests and agents drive the game with. |
| `public/cities/*.json` | City files. |
| `tests/unit/` | vitest, no browser. `tests/e2e/`: Playwright against the dev server. |

## Rules

1. **The clock rule.** Game code never reads real time (`performance.now`, `Date.now`,
   `new Date`, `setTimeout`) or `Math.random`. Use `dt` from the step and `world.rng.fork(label)`.
   Only `src/game/loop.ts` reads real time. `tests/unit/rules.test.ts` enforces this. Cameras and
   the HUD run on real time on purpose (you can look around while paused).
2. **Everything is a module** (`GameModule`: `init`, `update(dt)` before physics,
   `afterPhysics(dt)`, `snapshot()`, `dispose`). A step is: all `update`s → Rapier step → all
   `afterPhysics`. Modules are added in `Game.create`.
3. **The city file is the base** (`src/core/city.ts`, format version 1). New kinds of things get
   a field there and a validation check. Later an API can implement `CitySource`.
4. **Every feature brings scenarios** in `src/scenarios/` and at least one e2e test that loads one
   paused, drives it with `window.mc` and checks `mc.snapshot()`.
5. **Budgets come from the detail level.** Anything that can pile up (debris, bodies, particles,
   bullet marks, glass shards) has a limit in `DETAIL` and respects it. Limits that change the
   world itself (how many trees a city may have) are settings instead, so the world never depends
   on the detail level.
6. UI text is English. Units are metres; x east, z south (north is -z), y up; `facing` in the city
   file is degrees (0 north, 90 east), `rotation.y = -facing` in radians (`core/math.ts`).
7. **Numbers live in settings.** Every number or choice that describes the world (mixes, shares,
   sizes, distances, counts, colours) is in its module's settings file: one typed object per
   module (`BUILDING_SETTINGS`, `FOLIAGE_SETTINGS`, `ZONE_SETTINGS`, `ROAD_SETTINGS`, `PEOPLE_SETTINGS`, `PALETTE`),
   with a comment per value. Code keeps only maths (0, 1, ½, π) and the few-centimetre offsets that
   keep surfaces apart (a frame standing proud of its glass). A module merges a
   city file's `settings.<module>` over its defaults when it starts (`mergeSettings`, which refuses
   unknown keys and wrong kinds with the path), so core never needs to know a module's settings.
   Not yet moved: people's proportions and the handgun's numbers.

## Streets, blocks and lots

- **The road graph is the stored truth** (`core/roads.ts`): `nodes { id, x, z }`,
  `edges { a, b, type }`, `lotArea` and `areas { x, z, use: park | square }`. A city file has it as
  `roads`, or asks for a generated one with `town: { layout: "voronoi", lots: 100 }`. The editor
  (not built yet) will change the graph and nothing else.
- **Everything else is derived** (`world/roads/derive.ts`, no three.js): blocks are the faces of
  the graph, lots are cut out of blocks, every lot touches a street and has a front `door`
  (position and facing) for the building that will stand there (`mc.town()`).
- **Lots stay put under edits:** a block's id and lot cut come from its corner node ids and the
  seed. Keep node ids when moving nodes. Don't add anything that makes one block depend on another.
- **Only type `normal`:** 6.5 m of asphalt, 2 m sidewalk on both sides, kerb 0.12 m. Dashed centre
  line, zebra crossings at junctions. No give-way marks, traffic lanes for cars or dead ends yet
  (validation refuses dead ends, unconnected streets and streets crossing without a node).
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
- `town.buildings: false` keeps a town to streets, parks and squares (`town-voronoi` does).

## Buildings and lots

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
- **Physics and damage:** each footprint part is a fixed convex hull up to the parapet. The pistol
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
- Tests: `mc.buildings()`, `mc.lots()`, `mc.pane(building, i)`; `snapshot().buildings`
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

(`town-buildings` was measured before the shadow change below, which made `town-crowd` on medium
about 1 ms slower.)

`town-crowd` is the town with 4000 people spread along its sidewalks (`Scenario.prepare` changes
a city before the world is built).

## Foliage

The plant library (`src/foliage/`) is for the whole city, on lots and off them.

- **Species** (`species.ts`): `tree` (a tapered trunk forking into 2–3 branches, 4–7 leaf clusters
  of jittered low-poly balls, lighter greens on top; about 340 triangles near, 60 far) and `bush`
  (2–4 clusters, no trunk). Each species has a few shape variants (`variants`), made once from the
  seed; every plant is a variant turned, scaled and tinted. A new species: a builder in
  `species.ts`, its name in `PLANT_SPECIES` (`core/city.ts`), its numbers in `settings.ts`.
- **Planting:** `foliage.plant({ species, x, z, seed })`, from the city file (`plants`), from other
  modules added before foliage (`PlantSource.plantsWanted`: the lots), park blocks and street trees
  (core and inner ring, trunk 0.55 m in from the kerb in a 1 m square of soil, `pit`, so a 2 m
  sidewalk keeps about 1.3 m to walk; clear of junctions, doors and driveways). Trunks are thin
  (`trunkBase`, `trunkPerMetre`): a thick one took up the middle of the sidewalk.
  `maxTrees` / `maxBushes` cap them.
- **Drawing:** two InstancedMeshes per variant (near and far); `sync` (once per drawn frame, only
  when the camera moved) puts each plant in one or leaves it out when out of view (with room for
  its shadow). An empty mesh is hidden, since it still costs a draw call.
- **Physics:** tree trunks are fixed cylinders (you slide round them; bullets hit a `tree`);
  bushes have none.
- Scenario `foliage`: six trees, eight bushes, a man for size.

## People, kinds and poses

A person is a look (`look.ts`: `randomLook(rng, kind, style)`, proportions in `personDims`) built
into a model by `buildPerson(look, pose)` (`personModel.ts`).

- **Kind:** `male`, `female`, `neutral` (adult), `boy`, `girl` and `child` (the neutral child).
  Heights: a normal man is 1.80 m, so male 1.66–1.94, female 1.5–1.82, neutral 1.58–1.88, all
  children 1.05–1.35. The height is the first thing drawn from the seed, so with one seed the neutral
  adult is always between the woman and the man.
- **Style:** the model. `classic` is the first all-box one (fits every kind; its woman and girl wear
  a skirt). The others have knees and elbows and share one skeleton, so a style only decides which
  shapes hang from it. `STYLE_KIND` says which kind each style is for, `DEFAULT_STYLE` what a person
  wears unnamed (both in `core/city.ts`).

  | Kind | Styles | Default (chosen) | File |
  |---|---|---|---|
  | male | `jointed` (A), `soft` (B), `cartoon` (C) | `jointed`, you included | `styles.ts` |
  | female | `casual`, `dress`, `sporty` | `casual` | `women.ts` |
  | neutral | `hoodie`, `tunic`, `jacket` | `tunic` | `others.ts` |
  | boy | `boy-shorts`, `boy-cap`, `boy-sport` | `boy-shorts` | `others.ts` |
  | girl | `girl-dress`, `girl-ponytail`, `girl-dungarees` | `girl-dress` | `others.ts` |
  | child | `kid-bowl`, `kid-hoodie`, `kid-beanie` | `kid-bowl` | `others.ts` |

- **Man A** (`jointed`): box head with no ears.
- **`casual`, the chosen woman**: trousers, short sleeves, a bob with a fringe, on man A's setup.
  No modeled bust, on purpose (the user had it removed).
- **The options in `others.ts`** are outfits (clothes and face) on the same skeleton; their
  proportions are in `look.ts`. Child styles must state child proportions (a style overrides the
  kind's), or they come out as small adults.
- Long skirts and tunics would be pierced by the legs, so hems are short or flared and walk with
  shorter steps.
- **Hair and hats are an option, never part of the model** (the user's rule: they must have no
  impact on how models are used or destroyed). Each kind has a list (`HAIR_FOR` in `core/city.ts`);
  one is drawn from the seed unless the city file sets `hair`. Builders are in `people/hair.ts`, and
  everything they make hangs in one group named `headgear` beside the head. Rig, body parts, height,
  capsule and walk are identical whichever it is (`tests/unit/hair.test.ts`). Nothing may depend on
  a particular hair part; destruction takes the whole group with the head. The round-headed
  `classic`, `soft` and `cartoon` only have four shapes (`roundHeadHair`). Keep a few variants for
  every kind.
- **Faces are textures** (`face.ts`): 8×8 pixel art, no filtering, no modeled eyes, nose or
  mouth. One 16×8 image holds the face and a plain white half; the head's UVs show the face on the
  front and white elsewhere, so a head stays **one material and one draw call**, shared per face
  and skin colour. Don't give a face its own material on one side of a box: three.js then draws
  the box six times. Redraw a face by editing `FACES`.
- **Parts** are separate named meshes (`head`, `torso`, `legL`, `shinL`, `armL`, `forearmL`…) so
  they can later come apart. Geometries are shared unit shapes that are only scaled (`parts.ts`).
- **Pose and walking** (`walk.ts`): every style has the same rig (`userData.rig`), `applyWalk`
  moves it and `GAITS` says how much per style. The body bobs on an inner `body` group, so a
  person's position never changes. `PeopleModule.update` advances walking people on the
  simulation clock (people with the same `seed` walk in step); the player's legs follow how far
  you really moved.
- A city file person can set `kind`, `pose`, `style` and `hair` (defaults `male`, `standing`, and
  `DEFAULT_STYLE` for the kind). Walking people walk on the spot. `?personStyle=` gives everyone
  the style fits (you included) that style.

Parts per model (seed 2426 / 29129): man classic 14 meshes / 184 triangles, jointed 22 / 264, soft
24 / 1336, cartoon 25 / 964; woman casual 22 / 264, dress 24 / 288, sporty 23 / 276. Parts are not
draw calls (see below). Thinner people get a thinner capsule (`personCapsule`).

## Walkers

`PedestriansModule` fills a town with people who walk about. They are ordinary people of the people
module (ids `walker-0`…), so drawing, bullets and damage work as for anyone else.

- **Who gets them:** a generated town with buildings (`town.buildings` not false), or a city file
  with its own `roads` and a `settings.people`. `perLot` (1 to 10, default 4, 0 for none) times the
  number of all lots. `town-crowd` turns them off, so it keeps measuring its 4000.
- **Groups** (`groups.ts`): 5% of all walkers are children, each family one adult (30%: two) with 1
  to 3 of them; 5% of the other adults walk in pairs; the rest alone.
- **The walk network** (`network.ts`, no three.js): a walkway round every block and the town, 1.2 m
  in from the kerb (street trees stand at 0.55); the zebra crossings (`streetEnds` in `derive.ts`
  places both the paint and the crossing); a mid-block crossing on some long streets, and one where
  a block would otherwise be cut off; each building's front path; the paths into small parks; ways
  across park blocks and squares. Ways that would run through a tree trunk are left out. Not gardens
  or car parks.
- **Behaviour:** no route planning. Where ways meet one is drawn by `weights`, so the sidewalk is
  preferred. Only a leader walks the network; the others follow the leader's trail (so never through
  a wall), and the leader waits for stragglers. They stop now and then; after a while they take the
  next front door, vanish into it and later come out of another one. The same people come back, so
  the number outside stays about the same. Walking speed follows leg length at the shared cadence
  (a man 1.3 m/s, a child under 1), a group at its slowest.
- **On narrow ways** nobody goes further than `stray` from the middle (keeping right, walking
  beside someone and stepping aside add up otherwise), so no one ends up in a shopfront.
- **No pushing physics:** they step aside for each other, tree trunks and you (a spatial hash).
  Their capsules are kinematic and only enabled within `bodyRange` of you.
- **Indoors** is `person.away`: not drawn, not hit, not frightened. Code that loops over people
  must skip them where it matters.
- **Hit or frightened** people leave their group for good and `casualties.ts` takes over (it brings
  the body to the model first). Another adult takes the lead; children left without an adult stand
  where they are. Casualties are not replaced. Adults still ignore gunfire.
- **Traffic:** every leader asks `mayCross(way, person)` before stepping onto a crossing; it always
  says yes today. Followers come after on the leader's trail without asking, so cars will have to
  deal with that (or followers ask too).
- Tests: `mc.walkers()`, `snapshot().pedestrians`; scenario `town-people`.

Measured in headless Chromium on this laptop (simulation only, per step): 800 walkers 2 ms, 2000
5 ms, 4000 10 ms, of which the walkers' own update is 1, 2.5 and 6 ms; updating the boxes of far
walkers costs about 1.5 ms a frame at 4000. So 4000 walkers are tight at 60 fps.

## Drawing many people

The model (`person.mesh`: rig and named parts) is the source of truth and is **not in the scene**.
`people/batches.ts` draws everyone, once per rendered frame (`Game.render`), in one of three levels:

- **Full** (near): every part gets a slot in an `InstancedMesh` shared by all parts with the same
  geometry and face texture; each instance has its own matrix and colour. A few dozen batches for
  any number of people.
- **Simple** (beyond `DETAIL[level].peopleDetailDistance` from the camera, or `?lod=<metres>`): 7–8
  plain boxes per person (`farModel.ts`) in one more `InstancedMesh`. The vertex shader swings arms
  and legs from one shared stride (`swing.ts`), in the shadow pass too. They are written when someone
  appears, turns or changes pose; someone who only moved on has theirs shifted.
- **Hidden** (outside the camera's view, with 2 m to spare for their shadow): no instances at all.

Anything that changes the camera for a frame (near and far planes, in `renderer.prepare`) must run
before this, or the view test uses the previous planes.

**Levels are about drawing only** (the user's concern: explosions and the like reach people nobody
sees). Positions, capsules, walk phase and snapshots never depend on the camera. But a model that
is not drawn in full has not been posed, so code that acts on people must:

1. get the model with `people.posed(person)` (poses and updates matrices) before reading parts, and
2. call `people.batches.redraw(person)` after moving, turning or re-posing it, or it may keep being
   drawn as it was (far people and walking ones follow by themselves). Boxes only turn about the upright axis: something thrown or broken should
   leave `batches` and get real meshes.

Also:

- The simulation only advances `phase` (and `people.stride`, the same step). Full walkers are posed
  by `batches`: only joints are recomputed, so a part's own `matrixWorld` is stale until `posed`.
- A new part needs no registration: any mesh in a model is picked up. A part's colour is its
  material's colour; its material otherwise (only the face map) comes from the batch.
- `swing.ts` patches two lines of three.js shader chunks; a unit test fails if an update moves them.
- Standing people have **fixed** physics bodies (thousands of movable ones cost milliseconds a step
  even at rest). Change the body's type for anyone who starts moving.
- `mc.drawing()` gives `{ full, simple, hidden, drawCalls, triangles }`.
- The player is still ordinary meshes.

Measured with 4000 people on an RTX 3070 laptop (medium, 1073×709). Live loop in headless
Chromium on that GPU: 60 fps (its cap) at the opening view, zoomed in and zoomed out. Timed with
the CPU made to wait for the GPU after every frame (which is stricter than live, where they
overlap): zoomed in 19–26 ms (about 600 full), zoomed out 12–18 ms, whole crowd in view 13 ms,
everyone in full 50 ms, `crowd-600` 7–9 ms; zoomed in with a 30 m switch distance, 15–16 ms. The
desktop app pane gave 17–25 fps, but only 17 with the people hidden too, so it is not a good judge.
What costs most zoomed in is posing and drawing the full people. Next levers: a shorter switch
distance, or walking full people on the graphics card too (joint chains, far more work than boxes).

## Handgun

A Beretta 92F, first person only. `weapon/magazine.ts` (15 rounds, 0.12 s between shots, 1.6 s
reload; the 15th shot starts one) and `weapon/pistol.ts` (the module: trigger, aim, bullets, hit
puffs and ground marks) are simulation; `weapon/pistolModel.ts` (gun and hands, to scale) and
`game/viewModel.ts` (pose, recoil, reload animation) only draw.

- **Aim:** a ray from the eyes through the crosshair finds the point; the bullet flies from the
  muzzle (`MUZZLE`, in camera space, where the view model's barrel is) to that point, with its
  start velocity raised to make up for the drop. Something between eye and muzzle is hit at once.
  Every cast leaves out your own body. No spread, and recoil moves the gun, not your aim.
- **Bullets** are not rigid bodies: position and velocity with gravity, ray cast along each step so
  nothing is tunnelled through. 375 m/s, as the real round (about 6 m a step; realism over seeing them, the user's choice). No air
  drag.
- The shot happens in `afterPhysics` of the next step, from `pistol.pitch` (copied from the camera
  by `Game`) and the player's yaw. A bullet does not move in the step it is fired.
- **The view model** is a second scene and camera drawn after clearing depth, so it never clips
  into things. The renderer resets its draw counts once per frame, so they cover both passes.
- **Mouse:** with the pointer captured, buttons act on press. Where capture is refused, only a
  click without a drag counts (dragging looks around). The capturing click does nothing.
- `snapshot().pistol.hits` names the person (and `zone`), `ground`, `wall` (the invisible field
  edge), or what a module's resolver says (a building's id with `part` and `pane`, `tree`).
  Destruction of other things adds a resolver (`PistolModule.resolvers`). Marks lie flat on any
  surface.
- Tests: `mc.aim(facing, pitch)`, `mc.fire()`, `mc.reload()`, then step. Scenario
  `shooting-range` has people at 5, 10, 20 and 40 m. Rays only see bodies after the first step.

## Damage to people

Defined once for every model and style. **Children (`boy`, `girl`, `child`) are never wounded**
(a deliberate limit, keep it): bullets are not tested against them, and gunfire nearby makes them
run, unharmed.

- `people/damage.ts` holds the rules (no three.js): head kills; two torso (with hips) hits kill; a
  hit arm or leg part is blown off from there down; two parts off kill; a leg part off means
  falling and crawling; an arm part off or one torso hit means panic and running.
- `people/anatomy.ts` reads the zone from the rig joint a mesh hangs from, so a new style needs no
  damage code (`classic`, without knees and elbows, finds `hand*` and `shoe*` by name, and loses
  whole limbs). Severing detaches that subtree, adds a `stump` mesh and swaps the rig's references to the joints
  that went for spare ones, so poses stop moving what came off. A unit test runs every
  adult style.
- **Bullets hit the posed model's meshes**, not the physics capsule (`people.cast`); capsules are
  only for bumping into.
- `people/casualties.ts` acts it out (flinch, flee, fall, crawl, die, dead) with the poses in
  `reactions.ts`. Runners get a kinematic body and a character controller; the fallen have their
  collider disabled. `people/gore.ts` does blood (drops, splats, pools) and flying parts, capped. Pools are kept apart from splats so they last;
  trails and drips stop 25 s after the last wound.
- Drawing: a hit person has `wounded` set and is drawn in full at any distance; raise
  `revision` after re-posing, and call `batches.refit` after adding or removing meshes.
- Not done: bystanders do not react (children aside), runners pass nobody a message, nobody bleeds
  out, and gore budgets do not follow the detail level yet.
- Tests: `mc.shoot(id, zone, side)` then step; `mc.target(id)` gives `condition`, `action`,
  `torsoHits`, `lost`; `snapshot().gore` counts. Scenario `wounds`.

## Test targets

Every person in the city file has an `id`, and tests find them by that id, never by index:

- `mc.targets()` lists the ids in city-file order.
- `mc.target(id)` returns that person now: `{ id, kind, pose, style, x, y, z, facing, height }`. It
  throws for an unknown id, so a typo fails the test instead of passing silently.
- `mc.joints(id)` returns their joint angles and bob, to check the walk.

The `man-styles` scenario shows the four man models side by side with name labels:
`man-<style>-standing` faces you and `man-<style>-walking` is side-on, all with the same seed.
`woman-styles` is the same for `woman-<option>-…`, with man A (`man-standing`, `man-walking`) for
size. `neutral-styles`, `boy-styles`, `girl-styles` and `child-styles` show `man-standing` and
`woman-standing` for size, then three options each: `neutral-<hoodie|tunic|jacket>-…`,
`boy-<option>-…`, `girl-<option>-…`, `kid-<option>-…` (`-standing` / `-walking`). `crowd-300` and `crowd-600` are 75% adults and 25% children, genders equal (`man-1`, `woman-1`,
`neutral-1`, `boy-1`, `girl-1`, `child-1`…), everyone in the default style, about half walking. `crowd-4000` (4008 people) is the same at the
size the game aims for.
`hair-and-hats` shows each chosen model in every hair and hat (`<kind>-<hair>`).

In the `empty` scenario (`public/cities/empty.json`) the six targets are on a row 6 m north of
you, facing you, in the same order as the list: `man-standing` (0, -6), `man-walking` (1.5, -6),
`woman-standing` (-4, -6), `woman-walking` (-5.5, -6), `child-standing` (4, -6),
`child-walking` (5.5, -6). The player starts at (0, 0) facing north, so the walk test bumps into
`man-standing` first.

## Looking around

First person: one press of the left button captures the mouse (pointer lock), the mouse then looks
around, and Esc releases it. The capture is requested on `pointerdown`, not `click`, so a mouse that
moves while clicking still captures. Where the browser refuses (the built-in pane of the desktop app
does, and some embedded views), dragging with a button held looks around instead, and the hint says
the capture was refused. Browsers also refuse for about a second after Esc, so a very quick second
click can need repeating.

**From the top view:** a double-click goes to that spot in first person (`Game.enterAt`,
`mc.enterAt`), looking the way the top view did. A double-click on a building (wall or roof) puts
you outside its front door, facing the street (`entrance` in `buildings/plan.ts`).
`player.freeSpot` keeps you out of people and things, and `teleport` puts your feet on the ground
there, kerb height included.

## Sun and shadows

One directional light with one shadow map (`game/shadows.ts`), over a square of
`DETAIL.shadowRange` (half side: 80 m medium, 140 m high, 220 m ultra; maps of 2048 / 4096 / 4096).

- In first person the square lies ahead of you (`AHEAD` of its half side), in the top view
  around what you look at.
- It moves in whole texels, so shadows do not crawl or shimmer as you walk; `normalBias` follows
  the texel size.
- Shadows fade out towards its edge (`SHADOW_FADE`) by a patch of three.js'
  `lights_fragment_begin` chunk, so nothing pops in at a line. A unit test fails if a three.js
  update moves the patched line.
- The sun stands far enough away (`HEADROOM`) that the tallest tower is inside the shadow camera.
- Not done: cascades (sharper shadows close by and some far away). Three's CSM add-on overwrites
  every material's `onBeforeCompile`, which the crowd's swing shader also uses.
- `Renderer.render(camera, focus, overlay, ahead)` places the sun every frame.

## Simulation clock

`SimClock` has a base step of 1/60 s and a time scale (0…4). Slow motion makes the steps smaller
(`step = 1/60 × timeScale`) instead of skipping frames, so it stays smooth; fast forward runs
more steps per frame (at most 8). Tests start with `?paused=1` and call `mc.step(n)` /
`mc.wait(seconds)`: same seed + same steps + same input = the same snapshot.

## Physics

Rapier (`@dimforge/rapier3d-compat`, WebAssembly). The player is a kinematic capsule moved by
Rapier's character controller (walks, collides, steps up, jumps); other people are fixed
capsules, except walkers (see Walkers). The ground is a fixed slab with walls at the edges of the field.
Pitfall: while grounded, never ask the character controller for a purely vertical downward move;
Rapier lets it sink through the ground. Leave staying on the ground to snap-to-ground.
For debugging, `window.mc.game` is the live `Game` (scene, physics, modules).

## Plans for scale and destruction (not built yet)

- **Many things**: people are instanced already (above). Cars and repeated props should follow the
  same way. With thousands of people their state should move to flat typed arrays, and asleep or
  far-away things should have no awake physics body.
- **Destruction**: when an object is hit hard enough, its instance is swapped for pieces, and
  those become Rapier bodies. How it breaks depends on the object and on where and how hard it
  was hit: fracture patterns around the impact point (several variants per object), loose parts
  (doors, wheels, roofs), dents for small hits, ragdolls for people. Pieces sleep, go static
  and fade within the detail level's budget. People are already built from named parts
  (`personModel.ts`) for this: a person who is hit leaves `batches` and gets real meshes.

## Testing

```bash
npm run typecheck && npm test && npm run test:e2e
```

`test:e2e` reuses whatever already answers on port 5174. If another checkout's dev server is
there, the tests run against **its** code; use another port: `E2E_PORT=5181 npm run test:e2e`
(Vite allows one dev server per checkout, so point it at this checkout's own one).

Keep it to a few runs. Then ask the user to try it themselves (`npm run dev`) and say exactly
what to do and what they should see.
