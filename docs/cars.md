# Cars

Cars (`src/cars/`): the models, the cars of a town (parked and driving) and the traffic rules.
Damage, parking and pulling out, driving yourself, traffic lights, priority roads, night and
sound come later.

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
  named (`body`, `glass`, `wheel-fl`, …) so a wreck can later lose them. The model faces north,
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
  are a setting and never depend on the detail level. Parked cars have a fixed box collider,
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
- **Rules at a junction:** a car decides at the stop line. It waits while a conflicting link is
  in use, gives way to cars arriving from its right, and turning left gives way to oncoming cars.
  If everyone waits on everyone (four at once), the one who waited longest goes. Indicators blink
  for a turn; brake lights are on while braking.
- **People:** cars stop before a zebra or crossing while anyone is on it or within `zebraReach`
  of it, and for anyone standing in the lane; after `passAfter` s they pass slowly in the other
  lane when it is clear. A walker asks `mayCross` before stepping out: no while a car could not
  stop in time; yes, and the crossing is kept `claim` s so the car brakes.
- **Blasts** (`blast.onExplode`): cars within `blastReach` stop hard and stand `blastStop` s.
- Tests: `mc.cars()`, `snapshot().cars`; unit tests in `tests/unit/traffic.test.ts`.
- A new style: its name in `CAR_STYLES`, its design in `settings.ts`, and a place in the
  `car-styles` city file.
- Scenarios: `car-styles` (all seventeen in four rows, a man of 1.80 m at the end of each row),
  `town-traffic` (40 lots of traffic), `junction` (four cars at a crossroads at once), `zebra`
  (a car stops for you on a zebra crossing).
