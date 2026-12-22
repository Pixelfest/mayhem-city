# Buildings and lots

Everything on a lot is planned first (`buildings/plan.ts`, no three.js), then drawn. A lot's plan
depends only on the seed, its own id and shape, and the town's radius, like the lot cut itself.

- **Zones** (`world/zones.ts`): core, inner ring, outskirts, as shares of the town's radius; each
  lot's band edge moves a little (`blend`), so the zones mix where they meet.
- **What a lot holds** is drawn from its zone's `mix`: `office`, `apartments`, `small-apartments`,
  `house`, or a whole-lot `park` or `parking`. The type then draws a style from its `styles`
  weights ([Styles](#styles)); a style that does not fit the lot tries the type's others, then a type
  that does not fit tries the next smaller one the zone allows (`smaller`), then the lot becomes a
  park. The city file can fix a lot: `buildings: [{ lot | at: { x, z }, use, storeys?, style?,
  seed?, facing? }]` (`seed` fixes the version, `facing` turns the front to the street on that side).
- **Footprint:** in lot coordinates (`frameOf`: along the door's street, into the lot), inside the
  lot minus the type's front, side and back distances (`inset`, which cuts sharp corners off
  instead of letting them poke out). Shapes: `rect`, `L`, `U`, `court` (square corners, lined up
  with the street) or `lot` (the lot's own outline, with a courtyard when that would be too much);
  `followLot` per type sets the share. Coverage per type and zone limits a plain block's size.
  Each outline side is `street`, `party` (right against the neighbour: no windows) or `plain`.
  `parts` are convex pieces for colliders. Building colliders belong to no body: on one shared
  fixed body, adding or taking away any of them made Rapier move all of them that step.
- **Storeys** count the ground floor; more near the middle, within the style's range. Shops (core,
  street side) raise the ground floor. Pitched roofs (gable, hip, half-hipped) only go on plain
  rectangles.
- **The rest of the lot:** garden (houses: hedge, path, maybe a driveway that street trees keep
  clear of), park, car park (bays in rows) or paving, and their plants, which the foliage module
  plants (`plantsWanted`, `keepClear`; that also keeps street trees off the service exits).
- **Emergency stations** only take a lot where every bay has a way onto the road
  ([Service exits](cars.md#service-exits)); on a very short street there is none.
- **Parking spots** (`LotPlan.parking`): every bay of a car park (2.9 by 6.3 m with a 6.5 m aisle,
  so the biggest cars fit with room for their doors; nose toward the row it backs onto) and a house's driveway when it is long enough for a car (reversed in, nose to the street).
  The cars module parks town cars on them ([Cars](cars.md)).
- **Drawing** (`model.ts`, `buildingsModule.ts`): each facade side is a `Facade` (`s` along, `y`
  up, `o` out), drawn as the look's facade (`punched`, `curtain` or `ribbon`, see [Styles](#styles)).
  Shells are merged per 100 m chunk into a `base` mesh (walls, bands, pillars,
  balconies, awnings, roofs) and a `detail` mesh (window frames, sills, door frames) that only
  shows within `DETAIL.buildingDetailDistance`; glass panes are one `InstancedMesh` per chunk with a
  colour per pane (for lit windows at night later); `paneMatrix` turns the unit plane with a
  right-handed basis (a mirrored one is no rotation and turned panes sideways; a unit test checks
  every pane of a town). Faces get their winding from an outward hint,
  so there are no back faces. Lot grounds, paths and bay lines are one mesh for the town.
- **Physics and damage:** each footprint part is a fixed convex hull up to the parapet, and a
  pitched roof one more up to its ridge. A gun
  asks the modules what a collider is (`GunModule.resolvers`): a building's id with `part`
  `glass` or `wall` (a mark, turned to the wall, `DETAIL.maxMarks`).
- **Breaking glass** (`buildings/glass.ts`, numbers in `settings.breaking`): the pane goes dark
  after a glint: the glass shader gets each pane's `breakAt` (simulation time) and lights it up
  in `glint.color`, `glint.strength` times as bright, fading over `glint.time` s. So a nuke's ring
  of breaking windows shows across the whole town, without a step of work per pane. It brings
  down glass by its size (90 pieces per m², about 200 for a normal window, at most 600):
  a spray of small fast bits from the bullet hole (only out of the wall; what goes into the room
  would be out of sight), and the rest of the pane falling out at the same moment, every piece
  tumbling from the start (pieces that wait in the frame, cracking loose one by one, read as a
  pane of chunks, not as glass; the user had that removed). Pieces land on what is below them (a ray down past buildings: sidewalk,
  road or lot), bounce and skid, lie flat, and stay 40 s before shrinking away. Jagged pieces stay
  in the frame. One InstancedMesh of flat triangles for shards, one for remnants, no shadows;
  `DETAIL.maxShards` (400 / 2500 / 5000 / 10000) drops the oldest first. Not metallic: with
  nothing to reflect, metal looks dark. No interiors: behind a broken pane is dark. Not built yet: walls
  coming apart from bullet hits, service buildings, lit windows, signs.
- **Damage and collapse:** see [Damage to buildings](#damage-to-buildings) below.
- Tests: `mc.buildings()`, `mc.lots()`, `mc.pane(building, i)`, `mc.wreck(building)`,
  `mc.fractureStats()` (worker timing, kept out of the snapshot);
  `snapshot().buildings` (`broken`, `shards`, `damage`). Scenarios `town-buildings`, `town-crowd`,
  `building-types`, `building-styles`; plan tests in `tests/unit/buildings.test.ts` run every lot of
  several towns and every style of the showcase.

Measured (medium, 1073×709, seed 7: 200 lots, about 185 buildings, 500 trees, 2,300 bushes) in
headless Chromium on this laptop's integrated AMD Radeon (headless did not pick the RTX), with the
CPU made to wait for the GPU after every frame; the live loop ran at 60 fps (its cap) in every
case:

| Scenario | Opening view | First person on the street | Whole town from above |
|---|---|---|---|
| `town-buildings` | 8.6 ms, 130 calls, 425k triangles | 5.7 ms, 117 calls, 348k | 8.1 ms, 138 calls, 290k |
| `town-crowd` (+ 4000 people) | 9.7 ms, 125 calls, 600k | 8.8 ms, 178 calls, 601k | 12.7 ms, 151 calls, 1.0M |
| `town-crowd` on ultra | 12.1 ms, 240 calls, 766k | 9.6 ms, 224 calls, 736k | 17.6 ms, 197 calls, 1.4M |
| a crowd of 4000 (for comparison) | 7.6 ms | 6.2 ms | 6.7 ms |

(`town-buildings` was measured before the shadow change ([Sun and shadows](game.md#sun-and-shadows)), which made `town-crowd` on medium
about 1 ms slower.)

`town-crowd` is the town with 4000 people spread along its sidewalks (`Scenario.prepare` changes
a city before the world is built).

## Public sites

The sandbox and the public-building scenarios enable civic lots through the optional city field
`publicSites`. The planner reserves space for the town hall, library, church, mosque, fuel station,
windmill, furniture store, corner grill, terrace, obelisk and arch
before drawing ordinary uses. The hall prefers central lots with good frontage near a square.
Smaller landmarks get their own paved lots with clear pedestrian approaches. The planner checks
the rotated footprints and protects manual building and object locations. If a landmark cannot
fit on a free lot, the snapshot reports it as skipped. The hall can fit a narrower rectangle
when its preferred width is unavailable. The library uses the next suitable central lot and fits
a wide one-storey reading hall with seeded frontage width and window spans. Each reservation
occupies one lot.

The hall shell uses the normal building fracture and collapse rules. Bullets and blasts can
remove individual fixtures such as the portico columns, clock and flagpole. The lintel loses
support when both columns go. The clock and flagpole also fall if their anchors on the hall fail.
Sculptures have separate colliders for the plinth and upper parts. Removing a plinth brings down
the sculpture above it. Detached fixtures lose their colliders and use the shared debris budget.
The nuke's flattening wave strips or throws sculptures. When it strips or cuts down the hall,
the fixtures come off with its shell. The library's canopy and two roof lights have separate
colliders and anchors on the shell. Its two book-sign panels fall with the canopy. Walkers stop
using a civic entrance once its supporting facade is gone. The church has a gabled nave with
a seeded left or right tower and four separately breakable buttresses. The belfry, spire, cross
and four pinnacles fall with the tower (`supports`). The mosque has a paved forecourt, a faceted dome with a matching convex collider and
a corbelled porch arch. Each pier can break independently. The crown falls when both corbels
are gone. A freestanding minaret may be placed in the forecourt depending on the seed. The fuel station reserves an outer lot with a shop, paved forecourt and two
clear street approaches. Its four pumps (two islands, `pump-<left|right>-<front|back>`) break
independently, and the canopy (with its lights) falls when all four posts are gone. A shot or
blasted pump burns and blows up, and the fire takes the whole station ([Burning fuel station](#burning-fuel-station)).
The windmill is built from fixtures alone (no shell building, so its snapshot has `door: null`;
scenarios stand at `entry`, where its path meets the street). It checks the entire sail sweep fits
in its lot. It turns one shared rendering mesh and four convex colliders on simulation
steps. A detached sail carries its current angle and tangential speed into the debris simulation.
The other sails keep turning until the axle or their own supports fail. The furniture hall has
parking beside its walkway, a rear loading platform and a breakable portal and roadside sign.
The grill prefers corners and has a separate awning, order counter, roof band and menu board.
A city with `policeStation: true` reserves a police base before other civic uses. It needs
`publicSites: true` and a lot that fits the office, public approach and two open garage bays.
Service stalls have their own frontage access and are never offered to civilian parking.
The roof and raised doors follow the normal fixture damage rules.
A city with `publicSites: true` and `hospital: true` reserves a hospital with a central H sign,
rear wings where the lot permits, and two covered bays. Each intake door depends on its own
wall anchor. The ambulance service checks the door, canopy and main entrance before admission.
`secondHospital: true` requires a second suitable lot. See [Ambulance pickup](game.md#ambulance-pickup).

A city that asks for a police station, fire station or hospital that fits on no lot is refused.
With `servicesIfRoom: true` the missing one is left out and reported as skipped instead. The
sandbox asks for all three this way, because a player can pick a town as small as 20 lots.

With `fireStation: true`, the civic planner reserves a fire station with a tall, single
bay and a broad paved forecourt. The access reservation keeps parked civilian cars away
from the engine's exit. The raised door, roof and supports use normal fixture damage.
The city field requires `publicSites: true`. A blast that breaks station masonry can
ignite the shell. The fire consumes ground-floor supports on the simulation clock.
Extinguishing it preserves the supports still standing. A collapse closes the bay,
drops the remaining fixtures as debris and clears the station fire source.

The terrace uses a free lot near the grill when there is one, with a continuous two-metre path
from the sidewalk between two seating groups. Tables, chairs, parasols and planters each own
their damage state and component colliders. Their geometry shares the site mesh. Destroying
an item removes all its colliders and leaves the other furniture standing.

**Designs** (all numbers in `BUILDING_SETTINGS.publicSites`, colours in `PALETTE.civic`): the shell
takes its colours from its style, the rest are fixtures that break and fall on their own.
- The furniture store is a blue shell with a yellow roof band (`roof-fascia`), yellow entrance
  portal and a tall blue pylon with a yellow panel.
- The mosque always has two minarets, one at each front corner: an octagonal shaft (`minaret-left`,
  anchored to the facade) with a balcony, a pointed cap and a gold crescent that fall with it
  (`supports`). The dome carries a crescent (`dome-crescent`).
- The windmill is an octagonal tower that tapers: a brick base (`mill-base`), a whitewashed body
  (`mill-body`, with `mill-windows` and `mill-door`), a gallery between them (`mill-gallery`), a
  thatched cap (`mill-cap`) and an axle with a hub (`axle`) carrying four lattice sails (blade, spar
  and cross bars: one damage state, several colliders). Volumes of one part are centred on the same
  point, so a thrown sail leaves from its middle. The body falls with the base, the cap with the body,
  the axle with the cap, the sails with the axle.
- The church has a tower with a belfry (louvres), an octagonal spire with a gold cross and four
  pinnacles, a pointed window and a cross on the front gable, a porch (two piers, a pyramid roof
  that falls when both are gone) and an apse behind the nave when the lot has room.
- The furniture store is the biggest civic site: a 9 m high hall up to 27 m wide, a 12 m pylon. The
  lot decides the width; the parking shrinks to what fits.
- The fuel station has a red-and-white canopy over two pump islands with two pumps each, tank vents,
  a price pylon with a board, and a shop with a red band and awning.

## How fixtures break up

A fixture that comes off (shot, blasted, unsupported, thrown by the fuel station) breaks the way every
other building does: into closed solid chunks, never loose polygons. Each of its convex volumes is kept
as a solid (`Fixture.solids`) and, when it comes off, cut by a 3D Voronoi pattern of seeds on a jittered
grid (`shatter.ts`, `breakSolid`): irregular convex chunks of about `damage.pieceSize` (1.7 m, at most
`maxPieces` per volume) that together fill the volume exactly. Cut faces show broken concrete
(`PALETTE.interior.concrete`), the rest keeps the fixture's colours. Each chunk gets the part's
velocity plus its own push away from the part's middle (`damage.scatter`) and its own spin, and is
thrown as debris like any other piece, so a tower or mill body comes down as storey-high chunks.
Thin volumes (a sign, a fascia) come off as a few slabs; small ones stay whole.

## Burning fuel station

`src/fuel/` (`FuelModule`, numbers in `fuel/settings.ts`). `PublicSites.onHit` tells it when a fixture
is shot or blasted. A pump that is hit catches fire (flames and smoke, a seeded fuse of a few
seconds); when it blows up (a blast 1.7 times an ordinary one, the pump thrown) the pumps near it
catch fire a moment later. A pump shot to pieces blows up at once. When the last is gone the tanks
heat up for about a second, then the station detonates: a blast 5.5 times an ordinary one in the middle
of the forecourt, every fixture thrown outward (`PublicSites.explodeSite`), nine secondary blasts
over the lot, one in the shop, tall flames for 9 s and a black smoke column for about a minute. Cars
in reach wreck and catch fire, people nearby are gibbed or knocked down, the shell is blown up and
the camera shakes. Everything runs on the simulation clock. `mc.snapshot().fuel` shows the phase
(`idle`, `burning`, `waiting`, `detonating`, `burnt`) and which pumps burn. Scenario `fuel-station-explosion`.
- The police station has a blue band, a blue lamp by the door, a `POLICE` sign and a roof antenna;
  the fire station a white band, a `FIRE` sign and a hose tower with a pyramid cap (`hose-tower`,
  `tower-cap`); the hospital a red cross high on the front and a helipad on the roof. Signs are
  pixel letters drawn as faces (`stationSign` in `publicSites.ts`), read from the street side.

`mc.snapshot().publicSites` lists the reserved lot IDs, approaches, entrance and shell status,
individual fixture states, current rotor angle and any skipped landmarks. `public-buildings` uses hand-written roads
and includes a manually placed house. `public-town` uses the ordinary seeded road generator.

## Styles

A type says where a building stands on its lot; its style (`buildings/styles.ts`, part of
`BUILDING_SETTINGS` as `styles`, weights per type in `types.<type>.styles`) says what it looks like.
A style is ranges and chances: storeys, floor heights, depth and width, shapes, roofs and pitch,
which way the ridge runs, colours, and the facade. `lookOf` draws them once per building from its
seed into `plan.look`, so every building is a version of its style: other proportions, window
sizes, colours, roof and features. A weight of 0 lists a style for a type without drawing it in a
town: it is only built when asked for (city file `style`, URL `&style=`, `withStyle`).

- **Facades:** `punched` (windows on a grid of bays; `group` windows share one frame with mullions;
  `stagger` keeps every other bay blank, swapping each storey; `plainWindows` is the share of window
  columns on sides that face no street), `curtain` (glass between pillars or fins and floor bands;
  a pane spans `span` bays) and `ribbon` (a band of glass along each storey between spandrels, cut
  into panes no wider than `span`).
- **Features** (sizes in `features`): bands at every floor, marl bands in brick (speklagen, by
  colouring the wall in strips: no extra faces), corner pilasters, a cornice, half-timbering (posts,
  rails, braces in blank bays), shutters, a bay window (erker) by the door, slab, strip and French
  balconies, access galleries, a stair window over a portiek door, a door in the middle with the
  windows in step around it. Roofs: flat with a parapet or a slab reaching out, gable, hip and
  half-hipped (one shape: the hip starts at a height, the eaves for a hip, the ridge for a gable),
  the ridge along the longer side, the street or into the lot, a chimney, dormers on the street
  side, a window in a high gable. A pitched roof has its thickness (`damage.roofThickness`, the
  same as its parts when it breaks): an underside in `roof.soffit` and an edge along the eaves and
  verges, so it does not vanish when you look up at it. What stands out of a wall (corner
  pilasters, timber, a cornice) stops under the eaves instead of poking through them. Galleries
  and strip balconies are closed at both ends.
- **In a town** each type draws its styles by weight (`types.<type>.styles`): the first look of
  each type is rare now; small apartment buildings also come as portiek, post-war, warehouse and
  modern blocks.
- **The styles:** houses of Limburg and North Brabant (`house-langgevel`, the long Brabant farmhouse
  under a half-hipped roof; `house-vakwerk`, South Limburg half-timbering; `house-mergel`, marl;
  `house-maasland`, brick with marl bands; `house-thirties`; `house-cottage`, gable to the street;
  `house-sixties`; `house-notable`, a herenhuis; `house-bungalow`; `house-new`), apartments
  (`apartments-portiek`, `-gallery`, `-rebuild`, `-villa`, `-modern`, `-strips`, `-tower`, `-loft`,
  `small-gable`, `small-thirties`), offices (`office-glass`, `-ribbon`, `-grid`, `-fins`, `-brick`,
  `-tower`, `-piers`, `-pavilion`, `-checker`, `-frame`), and the first look of each type
  (`apartments-classic`, `small-classic`, `house-classic`).
- **Fewer triangles:** a window frame leaves out the faces that are always hidden (posts under the
  top bar and on the sill; the posts' outer sides close the top bar's ends): 28 triangles for a
  window instead of 40, and 6 for each further window of a group. With the styles' fewer windows
  (grouped, staggered, blank back walls, curtain panes across two bays, ribbons), the buildings
  of three towns (seeds 1, 7 and 42, 200 lots) went from 1.21M triangles and 40k panes to 0.69M
  and 30k (unit test `keep a town of buildings under its triangle budget`). Offices have 42% fewer
  panes; punched offices have frames where glass offices had none, so their triangles went from
  53k to 97k, while apartments went from 0.80M to 0.35M.
- **Scenario `building-styles`:** a grid of blocks, one building each, fronts to the south, a label
  over each: ten houses, ten apartment buildings, ten offices. `&seed=` draws other versions;
  `&style=<name>` builds the whole row of that style's types in it, ten versions side by side.

## Damage to buildings

Which buildings `damage`, `expectNear` and `prefetchNear` look at, and which panes `panesWithin`
looks at, come from the `buildings` layer of the spatial index (a building's box; a building leaves
the index when the nuke strips it of all its panes). See [Finding what is near](explosions.md#finding-what-is-near).

A building stays one merged shell until something damages it. All damage goes through one call,
`BuildingsModule.damage({ point, normal, radius, power })`, so any weapon can use it at its own
scale: a rocket is radius 1.1 m and power 7 m/s (`BLAST_SETTINGS.hole`), a bigger blast just
passes a bigger radius. Numbers in `BUILDING_SETTINGS.damage` (`settings.buildings.damage`).

- **Rubble fires:** when a wall section or a storey gives way, a seeded selection of its
  parts can start fires once they finish settling. Only exposed positions near the ground
  qualify. By default a collapse contributes up to three sources spaced at least 1.8 m apart.
  A piece that falls again loses its source until it settles. Fire sources are independent
  of how many debris meshes the display keeps. See `mc.snapshot().fire.sources`.
- **Breaking up** (`buildings/fracture.ts`, pure): every outer wall (one plate per facade side,
  courtyards too), every floor (one plate per convex piece of the footprint and storey, set in
  by the wall's thickness; the top one is the flat roof or the attic floor) and, on a pitched roof,
  every roof face (`roofThickness`, boards underneath) and gable end (as thick as a wall, plaster
  inside) is cut by a Voronoi pattern of seeds on a jittered grid. The parts are
  irregular convex prisms and together exactly the plate. The building's own triangles (walls,
  frames, balconies, roof, and its glass as triangles) are clipped into the wall or roof part they
  belong to (anything above the walls of a pitched roof, chimney included, to the roof face it lies
  in); each part gets plaster inside, a floor on top and broken concrete sides. Roof faces and
  gables rest on the top storey's walls and attic floor where two of their corners come within
  `roofRest` (0.35 m) of them. The glass
  stays the module's: each pane is tied to the wall part it sits on (looked for only among parts whose box reaches
  the pane, which made breaking a building up several times faster), still breaks as before, and
  goes when that part goes (shattering, at most `panesPerStep` a step: a whole storey of panes at
  once took 100 ms). Bullet marks and glass remnants on a part go with it. Then which
  parts touch, and each part's *baseline*: the fewest sideways metres its load travels to the
  ground while the building is whole. A part is about `partSize` (1.3 m) wide, floors
  `slabFactor` wider (it was 1.7 m; 1.3 m gives about 1.7 times as many, smaller parts); `detail` (URL `&parts=`, 0.25 to 4) multiplies the number of parts; a
  building never has more than `maxParts` × detail (big ones get bigger parts). Same plan and
  settings, same parts: the seed is the building's.
- **Ahead of time** (`fracturer.ts`, `fractureWorker.ts`): Web Workers (one per spare core, at
  most four) break buildings up, one each at a time: first what a nuke is coming for
  (`prepareParts`), then what a rocket or your aim is on (when you fire, and every 0.25 s while you aim the
  launcher), then, while you hold the launcher, the six whole buildings nearest you
  (`prefetchNear`), nearest first. A car that catches fire (it will blow up) and a fuel station
  whose pumps start burning (its tanks will go) do the same for the buildings their blasts would
  break up (`BlastModule.expect`, `expectNear`). Only those parts are kept. When the rocket arrives the parts are
  usually ready; if not, the same function runs on the spot (a big building: 60 to 300 ms in one
  step). The result is the same either way, so the game stays repeatable; only the wait differs.
  Four rockets into the 400-lot town (live, this laptop): every building ready, worst frame 70 ms
  (the step the rocket hits: colliders and meshes; before the colliders were spread over steps), where it was 330 ms.
- **From far off** (a nuke, [The nuke](nuke.md)): no building is turned into a wreck.
  `triangles(id)` gives a whole building's triangles in the world with their colours, `parts(id)`
  its parts (made by the workers if `partsReady(id)`, else on the spot) without changing it: the
  nuke cuts them into chunks and dust itself. `isWhole(id)` says whether it is still untouched,
  `strip(id)` takes it away whole (its colliders and panes go), and `cutDown(id, height, keeps)`
  takes it away and leaves only its footprint up to `height` m as colliders (the nuke draws the
  ruin), its panes that `keeps` says no to gone. Neither ever changes the town's meshes but for
  folding the building's triangles away (below).
- **Leaving the town's meshes** (`outOfChunk`): each building keeps its range of triangles in its
  chunk's meshes. When it goes (hit, stripped or cut down), its triangles there are folded into
  one point and only that range is sent to the graphics card again; the meshes are never made
  again. Taking 40 buildings away in one step costs little, where making their chunks' meshes
  again took most of a nuke's flash step.
- **Hit** (`buildingsModule.ts`): the building leaves its chunk's meshes and its panes; it is drawn as its parts, one mesh per storey
  (`wreck.ts`), and each part gets its own collider (its prism's faces, so Rapier need not work out
  a hull), spread over the next steps (below). Shots and rockets go in through holes. Parts within the radius (give or take a quarter)
  fly off; parts out to `crack` × the radius crack (a cracked part holds up `crackedHolds` of what
  it did). A building that would only crack stays whole.
- **Colliders over steps** (`partColliders.ts`): making 1,200 to 1,900 colliders took most of the
  step of the hit. `collidersPerStep` (100) are made per step, over all buildings together: the
  building hit first goes first, and in it the parts nearest the first impact (then by index). So one
  building takes 12–20 steps, four at once four times that. A part that falls before its turn gets
  none, and a second hit does not change the order. It is a count, never a time, so the same seed and
  steps give the same city.
  - Until its last part has its collider, the colliders of the whole building stay as *stand-ins*, for
    whoever walks into it or stands on its roof (the character controllers and overlap tests). They go
    right after the physics step from which Rapier finds the last new ones, so there is never a gap.
  - Rays do not use the stand-ins: those are a solid block, without the hole and with the rubble
    inside. `castShot`, `castSolid` (`castIdle` / `isIdle`, as for far cars), `blocks`, `wallAlong` and
    the rays of the debris leave them out and meet the waiting parts with Rapier's own shape test. So a
    bullet hits the real part, the next rocket goes in through the hole, and a blast does the same to
    people as with all colliders made at once. In the step of the hit itself only shots meet the parts;
    the rubble and the people of that blast do not see that building yet, as before.
  - A ray that asks Rapier directly (`world.physics.castRay`) for more than fixed ground does meet the
    stand-ins, for a fraction of a second: use `castShot` or `castSolid` when the hole matters.
  - `strip` and `cutDown` end it: nothing more is made for that building.
- **What gives way** (`wreck.ts`), looked at every `wave` s while things change:
  - *Support:* a part stands when it hangs together with the ground through standing parts, its
    cheapest way down is at most `span` (2 m; `floorSpan` 1 m for a floor, which rests on walls)
    longer than its baseline, and it is held by more than one standing part (or stands on the one
    under it, or on the ground). What fails falls as connected sections, leaning towards the last
    hit; a section breaks up into flat chunks of up to `chunkParts` (3) parts of one wall or floor,
    at most `chunkSize` (2.5 m) across, and so does a storey that crumbles: far fewer pieces to fly
    and lie.
  - *Sides:* one side of a storey whose walls are down to `storeyFails` (0.45)
    gives way, with the floor above it to the middle of the building (a floor spans from wall to
    wall; it does not hang from one): part of the building comes down.
  - *Storeys:* two sides gone, or all walls down to `storeyFails`: the storey gives way. The
    ground floor leaves a jagged stump of walls.
  - *Whole:* less than `standingLeast` of the parts standing: the ground floor gives way.
  - *Crushing:* a falling section that drops `crushDrop` m onto a storey and weighs at least
    `crushShare` of it crushes that storey and falls on: buildings pancake.
- **Debris** (`debris.ts`): no physics bodies. A section falls as one mesh until it hits
  something, then breaks into its chunks. A loose piece flies with gravity and a spin, bounces off
  walls, standing parts and trunks it flies into (a ray against fixed colliders, only while it
  moves sideways faster than 1 m/s), bounces once on landing, and lies down on its broad face (a
  little askew) on the ground, on a floor that still stands, or on the heap; then it is pushed out
  of any wall its corners ended up in. It rests on its lowest real point (not its box), and does
  not jump there: it tips and slides into place over 0.12–0.5 s. In flight it looks up what is
  under it every 0.2 s, and every step once within 1.5 m of it. The flying ones are drawn as one
  mesh, written once per drawn frame (`sync`) into buffers that are kept.
- **The heap:** a height per 1 m cell and per surface (the ground, each floor). A part settles at
  the average height under its middle and corners, and raises the cells under it to its top (its
  bottom at its edge), so the next lies on it, not in it. Where the heap is steeper than `repose`
  (0.6 m per m) beyond its edge it slides down first (at most `slideMost` times, never through a
  wall), and where the heap is already `pileMost` (3 m) high it moves to anything lower near it;
  heaps get no higher. Rubble spreads into a heap instead of stacking into a tower. When something under lying
  parts goes (a floor, a part they lay on, rubble cleared over the limit), the heap there is built
  again from what still lies there, lowest first, and a part with more than `gapMost` (0.3 m) of
  air under it falls again: nothing is left floating.
- A broken side on the edge of a plate (a wall's end in the facade round the corner) is drawn 2 cm
  into its part, so it does not flicker against the surface it lies in.
- **Small rubble and chunks of people** (`blast/scatter.ts`) that lay on a part that went fall to
  what is under it now (`Scatter.unsettle`, once per step for every place a part went).
- **Glass:** a pane is tied to every wall part under it, and goes as soon as any of them goes.
  Which parts those are, the wreck's 1 m grid tells (`Wreck.partsIn`), not a look at every part.
- **Drawing a wreck:** its storeys that changed are redrawn once per drawn frame (`sync`), not
  every step; the simulation never reads those meshes. Each storey keeps its list of parts, and a
  mesh's bounding sphere comes from the parts' boxes.
- **Dust and crushing** (`blast/blastModule.ts`, `settings.blast.collapse`): parts that land hard
  raise dust (the biggest few per step); anyone under a part landing at 5 m/s or more, or under a
  big section, is killed. Children only run, the player is never hurt.
- **Measured** (`rocket-range`, this laptop, medium): breaking up the 10-storey office (1,388
  parts) takes about 180 ms, in the worker. The step in which the rocket hits it takes about 37 ms
  (colliders and meshes; before the colliders were spread over steps); with the parts made on the spot it would be about 220 ms. A
  three-storey block of 286 parts coming down: no step above 11 ms. Five rockets into a 9-storey
  apartment block in `town-buildings` (seed 7, 1,400 parts, 500 coming down), live in the browser:
  109–163 fps throughout, no step above 25 ms; 236 pieces lie in heaps of at most 3 m. (Before
  chunks and the cheaper flight: 0–1 fps, 14 ms a step in flying rubble alone.) How many rockets at a ground-floor front bring
  that side down (town, seed 7, measured before `span` went from 4 to 2 m): a 2-storey house 3,
  an 8-storey apartment block 6; one rocket never does. In `rocket-range` the three-storey block's
  front now comes down after 3 and the whole block after 1–3 more along its side.
- **Not built:** sections that tip over on a hinge, rubble you can climb (lying parts have no
  colliders), fire. Tests: `tests/unit/fracture.test.ts`, `tests/unit/partColliders.test.ts`, the collapse and collider tests in `tests/e2e/rocket.spec.ts`.
