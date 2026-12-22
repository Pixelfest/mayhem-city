# Cars

The police station uses a marked patrol sedan and a reinforced response van derived from the
standard car models. They use the normal parked-car physics, painting, windows and damage.
Their roof lightbars and spatial sirens can be switched independently. The styles are excluded
from civilian traffic. A responding car drives its garage apron with collider checks and follows
its directed itinerary with the common traffic rules. It reverses into its bay after the return
route without replacing the vehicle.

The two `van-ambulance` vehicles use the high-roof van with split rear doors, teal
markings, a lightbar and siren. The first hospital supplies both vans. The optional
second hospital keeps its stalls clear for diversions. See [Ambulance pickup](game.md#ambulance-pickup).

The fire engine uses the truck class, with a separate cab, equipment body, roller
shutters, roof ladder and swivelling monitor. Its dimensions include the mirrors and
roof equipment for departure clearance. It uses standard vehicle damage, red warning
lights and the shared spatial siren. It is excluded from the civilian mix.

Cars (`src/cars/`): the models, the cars of a town (parked and driving) and the traffic rules.
Parking and pulling out, driving yourself, traffic lights, priority roads, night and sound come
later. Damage: see [Damage](#damage) below.

- **Models** (`settings.ts`, `CAR_SETTINGS.models`): one design per style in `CAR_STYLES`
  (`core/city.ts`), named by class and shape, never after a real make. Four classes, each with
  options to choose from (scenario `car-styles`):

  | Class | Styles | Length | Width | Height |
  |---|---|---|---|---|
  | sedan | S1 notchback, S2 fastback, S3 long, S4 compact, S5 upright | 4.40–4.90 | 1.76–1.85 | 1.42–1.50 |
  | mpv | M1 compact, M2 tall box, M3 long, M4 sloped nose, M5 seven seats | 4.45–5.00 | 1.82–1.90 | 1.63–1.82 |
  | pickup | P1 single cab, P2 double cab, P3 extended cab, P4 wedge | 5.35–5.85 | 1.86–2.03 | 1.80–1.92 |
  | van | V1 low roof, V2 high roof, V3 minibus | 5.00–5.95 | 1.95–2.02 | 1.98–2.60 |

- **Real proportions from parts:** a design gives front overhang, wheelbase and rear overhang
  (their sum is the length), width, height, tyre size, ground clearance, and the side profile:
  nose, foot of the windscreen (`cowl`), roof, foot of the rear window (`deck`), tail, belt line,
  pillars. `CAR_SETTINGS.ranges` holds real-world ranges per class (length, width, height,
  wheelbase, tyre diameter); `tests/unit/cars.test.ts` keeps every design inside them and checks
  the built model is the size its design says.
- **Building** (`model.ts`, pure): the side profile (bumper to bumper, wheel arches cut out as half
  octagons, or square with slanted corners: `arches`) pushed out across the width, its sides leaning in above the belt (`tumblehome`).
  Separate parts stand proud of it: glass (windscreen, rear window or split van doors, side windows
  cut by the pillars), bumpers, head and rear lights, grille, plates, mirrors, roof rails, sill
  cladding, a pickup's bed walls, light bars (`lightBar`), dark wheel wells, and four 10-sided wheels with hubs. Parts are
  named (`body`, `glass`, `wheel-fl`, …); `carGeometries` also says where each part, and each
  glass pane on its own, lies in the body geometry (`PartRange`), so a shot can tell what it hit. The model faces north,
  middle at the origin, wheels on y = 0.
- **Colour:** painted parts are white in the geometry and take the car's paint as the instance
  colour (`PALETTE.car.paint`, by name); the rest (glass, tyres, trim, lights) have their own
  vertex colours. One shared flat-shaded material. A paint is drawn from `paintMix`, a European
  street's colours (greys, white, black and silver about three quarters, then blues, red, a little
  green, brown and bright); half the vans are white (`vanWhite`). The wedge (`steel`) is always
  bare steel, one of two tones.
- **Mix:** `mix` gives each style's share: saloons 45%, MPVs 35%, vans 14%, pickups 6%, the
  wedge 0.5% (about 1 in 200).
- **Drawing and physics** (`carsModule.ts`): every car's body and its four wheels are instances
  of one BatchedMesh, all styles together: one draw call (and one for shadows), each instance
  culled on its own. `carGeometries` (`model.ts`) gives each body a `paintMask` attribute, and the
  material's shader takes the car's colour only where it is 1. Wheels roll, the front ones steer.
  One InstancedMesh holds the lights that are on (brake lights, blinking indicators). Car numbers
  are a setting and never depend on the detail level. The batch and the lights are brought up to
  date once per drawn frame (`syncDrawing`, from `Game.render`), however many steps ran; a damaged
  car on its own meshes (its bullet holes are read by the game) and a fire engine's monitor every
  step. Parked cars have a fixed box collider,
  driving ones a kinematic box that follows the car: you bump into them, shots stop at them.
  (Far-away cars are not drawn simpler yet: at 200 cars the batch is cheap.)
- **City file:** `cars: [{ id, style, x, z, facing, paint?, drive?, seed? }]`; with `drive: true`
  the car starts on the lane nearest to it, heading the way it faces.

## Cars in a town

- **How many** (`perLot`, per zone `core`/`inner`/`outskirts`, default 1; `&cars=0…4` sets every
  zone): cars per lot, owned by that lot. `drivingShare` (0.5) of them drive; they start spread
  over the lanes, at least `startGap` apart. The rest park: on their own lot first (driveway if
  the car is short enough, then a bay of its car park), else in the nearest free bay within
  `parkingReach`; a car with nowhere to go is left out and counted (`snapshot().cars.unplaced`).
  A parked car stands up to `parkJitter` off the middle of its bay (8 cm, 1.2°). There is no
  parking along the kerb yet.
- **Lanes** (`lanes.ts`, pure): each street gets a lane each way, `laneOffset` right of the centre
  line, ending at the stop line before a zebra (or cut back at a bend). Through each junction every
  lane links to every other street except straight back (curves; a turn's speed comes from its
  bend, 12–15 km/h). `pointAt` eases the heading from one corner of a polyline to the next (at a
  corner halfway between the pieces, at the ends the curve's tangent), so a car turns smoothly
  instead of in steps. Pairs of links whose paths cross or merge are conflicts. Crossings are the
  zebras and the walkers' mid-block crossings, each lying on the links or lanes that pass over it.
- **Driving** (`traffic.ts`, pure, stepped on the simulation clock): a car follows its lane
  (kinematic), picking a random way at each junction (straight on `straightWeight` times as likely
  as a turn) and keeping right. Speed comes from an intelligent-driver rule: up to 50 km/h,
  speeding up at 2 m/s², braking at 3 (6 in an emergency), keeping a 2 s gap to the car ahead, no
  overtaking. It brakes for the slowest of: the car ahead, a stop line, a crossing that is taken,
  a person in the lane, a bend.
- **How a driver looks ahead** (speed matters: this runs for every car every step): `Traffic.index`
  puts the people and three points per car into cells of 4 m once per step. The cells over the
  lanes are a flat array, the lists and entries are reused from step to step. A driver samples its
  route every 1.5 m (`sampleAt`, which does not allocate; the corner headings of each segment are
  worked out once) and looks only in the cells that can hold something within reach of a sample.
  Any change here must give the same result: `tests/e2e/golden.spec.ts` checks it.
- **Rules at a junction:** a car decides at the stop line. It waits while a conflicting link is
  in use, gives way to cars arriving from its right, and turning left gives way to oncoming cars.
  If everyone waits on everyone (four at once), the one who waited longest goes. Indicators blink
  for a turn; brake lights are on while braking.
- **People:** cars stop before a zebra or crossing while anyone is on it or within `zebraReach`
  of it, and for anyone standing in the lane; after `passAfter` s they pass slowly in the other
  lane when it is clear. A walker asks `mayCross` before stepping out: no while a car could not
  stop in time; yes, and the crossing is kept `claim` s so the car brakes.
- **Far away** (simulation LOD, [Incidents](explosions.md#incidents)): every car drives every step
  (`move`: speed, place, junction passage, colliders, drawing), but a driver decides (`decide`:
  speed, right of way, junctions, people) only every `decideEvery` steps by the level of its cell:
  `[1, 2, 4]` for full, edge and far, the drivers in turn by their index (`TrafficRhythm`,
  `incidents/rhythm.ts`). Between decisions it keeps its acceleration. Always every step: service
  vehicles (also on their way back), fleeing and stunned drivers, those passing or overtaking, a
  frightened cyclist; and anyone `blast`, `panic` or `assign` just changed decides in the next step.
  The timers in `decide` (`flee`, `stun`, `blocked`, a cyclist's escape) count the time since the
  last decision. A driver's approaches to crossings stay until its next decision; `mayCross` takes
  off what it drove since (v × their age), and a far driver looks v × (p − 1) × dt further ahead
  for crossings. A safety net in `move` keeps a driver that did not decide behind the car ahead on
  its segment or the next (counted in `Traffic.clamped`, `mc.traffic().clamped`; it should stay 0).
  A fleeing car is a `flee` incident that goes with it, so where it drives wakes up.
  **Bodies:** a driving car (and a bicycle frame) on level 2 has its kinematic body switched off
  (`setEnabled(false)`, not removed): it is not moved in Rapier. It comes back on, where it would have
  stood, as soon as its cell is on level 0 or 1, and at once when an incident is reported within
  its reach (`IncidentRegistry.onReport`); the ring keeps you from ever standing beside one.
  Rapier's queries see a body switched on or off only after the next physics step, so `castShot`
  (all guns, the rockets in flight, the police) and `castSolid` (where a thrown person lands, the
  wall in their way) cast at those cars themselves through the `cars` layer: at their box where it
  stood at the last physics step (`rest`), with Rapier's own shape cast, so a shot hits the same part
  and point as with a body. A garage departure checks them too (`exitBlocked`). `&simLod=0`:
  everyone decides every step, bit for bit as without LOD. `mc.traffic()`: drivers per level, and
  per driver its level and the step of its last decision.
- **Blasts** (`blast.onExplode`): cars within `blastReach` stop hard and stand `blastStop` s
  (those the blast hurts only `shock` s, then they flee; see below).
- **Fleeing** (`traffic.flee`, `Traffic.panic`): a driver whose car is shot at, or hurt by a
  blast, drives away for `flee.time` s: up to `flee.speed` (80 km/h) on a lane and straight over a
  junction, bends `flee.turn` times as fast as usual, speeding up at `flee.accel` and braking for a
  bend at the last moment (`emergency`). It goes into every junction (the others see it hold its
  way and wait), and stops for no crossing and no person; only for the car ahead. No indicators.
  Afterwards it drives by the rules again. `Traffic.remove` takes a car off the road for good (it
  lets go of its junction; nobody waits for it).
- **Service vehicles** (police, ambulances, fire engines) that have left their garage drive with
  `Driver.rush`: up to `traffic.service.speed` (80 km/h) on a lane, bends `service.turn` times as
  fast as the junction limit, speeding up at `service.accel`. Unlike a fleeing driver they keep the
  junction and crossing rules and brake as usual.
- <a id="service-exits"></a>**Service exits** (`serviceExit.ts`, pure): the way out of a bay joins the lane in front of it, or
  crosses to the lane the other way when the near one ends at a junction before the vehicle would
  stand straight in it. If neither has room, the fire engine may join sooner in a tighter turn
  (`fireEngine.minTurnReach`, never under `turnRadius`). The station planner skips a lot when one of
  its bays has no exit ([Buildings](buildings.md)), and street trees stay off the ground it drives
  over ([Foliage](foliage.md)).
- **Keeping a service exit clear** (`Traffic.keepClear`, numbers in `traffic.keepClear`): while a
  vehicle leaves its bay or backs into it, the others stay out of the stretch of road it swings
  over. Who can still stop before it does (cause `service`), who is in it drives on out. Where there
  is no room to wait between a junction and the stretch, a driver waits before the junction. One
  vehicle at a time holds a lane. The vehicle waits at the kerb (`hold`), clear of both lanes, until the
  stretch is empty: a nose in the lane beside a standing queue locked both, the queue braking for the
  nose and the vehicle blocked by the queue. After `turn` seconds at the kerb behind a jam it lets
  the others go first for as long. If a wall, tree or other solid thing blocks it, nobody waits for
  it. A returning vehicle gets the room once it is the next to arrive (`CarsModule.headHome`), so
  no one stops right behind it where it has to back in; sent to another bay, it gives back the room
  at the first.
- The roof light bar sits at `CarDesign.barAt` (from the front bumper): over the cab on the
  ambulance and the fire engine, in the middle of the roof otherwise. The flashing box uses the same
  place. The ambulance has a cross on both sides of its load space.
- Tests: `mc.cars()`, `snapshot().cars`, `mc.traffic()`; `tests/unit/serviceExit.test.ts` (every
  station exit in ten towns of 60 to 1200 lots: there is one, and no tree on it; a patrol car and a
  queue), `tests/e2e/serviceExits.spec.ts`, unit tests in `tests/unit/traffic.test.ts`
  (simulation LOD: a queue at a junction across the levels, a zebra, waking, the safety net),
  `tests/e2e/lod.spec.ts` (traffic 1/2/4, fleeing, and shots at a far car and a far bicycle frame
  without a body hit the same part as with one).

## Damage

`CAR_SETTINGS.damage`, in `carsModule.ts`. Scenario `car-damage`, tests in `tests/e2e/car-damage.spec.ts`.

- **Where a bullet strikes:** a car's collider is one box, bigger than the car (a shot over the
  bonnet meets the box at roof height). `resolve` follows the shot on into the car's real shape:
  a ray against a picker mesh per style (body and wheels, never drawn), from a little before the
  box (mirrors stick out of it). What it meets says the part (`PartRange`); missing everything
  (the empty corner of the box) the bullet leaves nothing. The gun takes the point and the surface's
  way out from the answer (`Impact.point`, `normal`), for the puff.
- **Its own meshes:** on its first damage a car leaves the batch (its instances hidden) for meshes
  of its own: a copy of its body with the paint put into the vertex colours, and four wheels. A
  few draw calls per damaged car; untouched cars stay in the one batch.
- **Bullet holes** are dark discs on the car's own group, in the car's frame (`Impact.ownMark`:
  the gun leaves none), so they move and turn with it. At most the detail level's `maxMarks`
  (`applyDetail`), oldest first. None on glass or wheels.
- **Glass** (`damage.glass`, `glass.ts`): a side or rear window that is hit shatters: shards fly
  (the buildings' glass debris, `BuildingsModule.shatterGlass`, same budget, without the standing
  remnants; they lie at the car's ground height), the opening turns black (`brokenGlass`) and jagged
  pieces stay in the frame. A bullet in the windscreen splinters it instead: it stays in, frosted,
  with a web of cracks round each hole (`webs`). A blast within `blast.glass` m takes every pane out,
  a splintered windscreen too. Jagged pieces and cracks sit on the car's own meshes and move with it.
  Without a buildings module there are no flying shards.
- **Health:** `health` (100); a bullet in the body takes `bullet.pistol` or `bullet.rifle`; a blast
  within `blast.reach` m of the car's box up to `blast.power`, less the farther. Below `smokeBelow`
  grey smoke comes from the bonnet, more as it gets worse. At 0 it catches fire (flames and black
  smoke, through the blast module's particles) and its driver stops. In timed profiles the car
  blows up after `burn.time` s. A blast within `blast.wreck` m uses the shorter `fuse` so a row
  of cars can go up one after another. In Sandbox and `fire-response`, both ignition paths
  start a persistent fire. External destruction such as a nuke removes it.
- **Fire sources:** `mc.snapshot().fire.sources` lists each active car fire with a stable ID,
  its owner, position, strength, state and reserved unit. Repeated hits leave the same source
  registered. Car destruction removes the source before it can emit more fire effects.
- **Blowing up:** an explosion at its middle (the blast module's, as a rocket's: people, buildings,
  other cars), and the car is gone (collider, body, driver, meshes, holes). Its body breaks into
  `pieces.along × across × high` pieces by where its triangles lie (no glass), darkened to
  `pieces.char`, and its wheels; they are thrown out and up as building debris
  (`BuildingsModule.throwPiece` with a `life`), bounce and tumble, and shrink away after
  `pieces.life` s (the last `pieces.fade` s): nothing of the car is left lying. With too many
  pieces in the air already, they are not thrown at all.
- **Running people over:** only fleeing cars drive into people. Anyone inside the car's box (plus
  `runOver.margin`) at `runOver.from` m/s or more is knocked down and thrown along its way (the
  people module's blast knockdown); at `runOver.kill` m/s and over they die, slower `slowDie` of
  them; those who live lose a hand, a foot or a limb, as when a blast knocks someone down.
  Children only run.
  When any car flees, each fleeing car asks the `people` layer of the spatial index for the people
  within its reach, in the crowd's order (see [Finding what is near](explosions.md#finding-what-is-near)).
- **Blasts** (`cars.blast`, the traffic's `blast`): the `cars` and `drivers` layers give the cars and
  drivers close to the blast; each keeps its own distance test.
- Tests: `mc.shootCar(id, 'door' | 'window', gun)` aims at the side of a car facing you;
  `mc.cars()` gives each car's `health`, `hits`, `broken` of `panes`, its holes in the world
  (`holes`) and `state` (`flee`, `burning`, `wrecked`); `snapshot().cars` counts `fleeing`, `damaged`,
  `burning`, `wrecked` (blown up), `pieces`, `ranOver` and `holes`, and `nuked` (burnt out or gone by a
  nuke: those take no more damage, and a damaged car caught by one burns out too).
- Not yet: dents, doors and bonnets coming off, flat tyres, a burnt-out shell left standing,
  parked cars' alarms, cars that do not flee hitting people.
- A new style: its name in `CAR_STYLES`, its design in `settings.ts`, and a place in the
  `car-styles` city file.
- Scenarios: `car-styles` (all seventeen in four rows, a man of 1.80 m at the end of each row),
  `town-traffic` (40 lots of traffic), `junction` (four cars at a crossroads at once), `zebra`
  (a car stops for you on a zebra crossing), `car-damage` (a car to shoot, people in its lane, two
  parked cars to blow up).
## Bicycles in traffic

Cyclists use ordinary right-hand lanes on local streets and their own directional lanes
along arterials. They use their own width, length and speed cap in the shared traffic index.
At junctions, the routes include bicycle-only connections. Turning motorists and cyclists
reserve conflicting paths and yield to pedestrians at zebra crossings. At a track end the
cyclist waits for room in the shared lane and gives way to moving traffic approaching that exit.

On a shared straight, cars and service vehicles follow a cyclist until there is room to pass.
The driver checks the full vehicle width, a configurable side gap, crossings, traffic in both
directions and room to return. One driver at a time reserves the street for a bicycle overtake.
It moves left gradually before accelerating past the cyclist. When a new obstruction appears,
the driver brakes and returns once its own lane is clear.

A city's optional `bicycles` array refers to existing adults in `people` by `riderId`.
The rider starts on the lane nearest their spawn and keeps the same person ID and hit zones.
`mc.snapshot().bicycles` reports the rider ID, segment, upcoming route, position, speed and state,
plus `onTrack` and `merging`.
During an overtake, `mc.snapshot().cars.cars` reports the bicycle ID and phase in `overtaking`.

The frame has its own hit surfaces and health. After the usual injury or frame damage,
an eligible hit makes the rider fall or flee with equal probability, using a seed derived
from the rider and hit number. Death, limb loss, a disabled frame and a forced knockdown
take precedence. An escaping cyclist temporarily rides at up to 25 km/h and still yields
to other traffic. Every later hit is evaluated again.

A fallen bicycle leaves traffic reservations and remains on the road as a separate collider
and target while medics collect the injured rider. The rider keeps the same ID and injury status.
A close explosion destroys the frame at the centre of the blast. A nuclear wave disables the frame
and removes it in the vaporisation zone. Both paths clear the destroyed frame's traffic obstacle
and collider. The bicycle snapshot includes `health`, `hits` (hits
evaluated while mounted) and `frameHits` (projectile impacts on the frame).
