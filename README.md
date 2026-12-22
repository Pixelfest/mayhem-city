# Mayhem City

A low-poly city sandbox where everything can be destroyed, built step by step. three.js for
graphics, Rapier for physics, TypeScript, Vite. It will take over the features of the
[Savings City – After Dark](https://github.com/Pixelfest/savings-city-after-dark) userscripts,
built into the game itself.

## Run

```bash
npm install
npx playwright install chromium   # once, for the browser tests
npm run dev                        # http://localhost:5173
```

### Run in Docker

```bash
npm run deploy                     # build and (re)start: http://localhost:8102
docker compose down                # stop and remove the container
```

This builds the game in a container and serves the static files with nginx. Run it again after a
change to put the new version up. The container starts again together with Docker. Port 8102 is
open on this machine only (`127.0.0.1` in `docker-compose.yml`); put a proxy in front of it to reach
the game from elsewhere.

### Start playing

Open [Mayhem City](http://localhost:5173/) to choose **Play**, **Missions**, **Test**,
**Options** or **Cheats**. **Play** creates a sandbox with the seed, lots, people, cars and
starting camera you choose. **Options** saves a graphics preset and individual rendering
settings. **Cheats** offers full health and the three portable weapons for new sandbox cities
in the current browser session. **Main menu** takes you back from the game.

URL options: `?scenario=empty&seed=7&detail=low&view=fps&projection=ortho&paused=1`. `&spatialCheck=1`
compares every spatial index answer with a scan (the count is `mc.snapshot().spatial.mismatches`, 0
when it works; slower). `&grid=1` draws the spatial index on the ground (**G** hides it with the 1 m
grid; `&grid=0` turns it off in a scenario that has it on), see
[Seeing the index](docs/explosions.md#seeing-the-index) and try
[Spatial index and active cells](./?scenario=spatial-grid). `&perf=1`
opens the timing overlay (also the **I** key): where each frame's time goes, per module, see
[Frame rate](docs/game.md#frame-rate-and-the-timing-overlay). `&sound=0` starts with the sound off
(the **M** key turns it off and on). `&simLod=0` turns simulation LOD off: everyone acts every
step, near you or not (to compare; by default far walkers step less often, see
[Walkers](docs/walkers.md), and far drivers decide less often while still driving every step, see
[Cars](docs/cars.md#cars-in-a-town)). `&simLodCheck=1` checks its rules every step (broken ones in
`mc.snapshot().lod.check.violations`, 0 when it works; slower), see
[Incidents](docs/explosions.md#incidents) and try [the edge of the zones](./?scenario=lod-edge&grid=1).

**Sound:** every sound is synthesised as the game runs (no recordings, no music) and placed in
stereo around the camera: softer and duller further away, behind you a little muffled, far
explosions heard after they are seen, and from the top view the town is far below and mostly
quiet under the wind. Browsers start sound only after a click or key. See [Sound](docs/sound.md).

**People:** towns with buildings have people walking about: along the sidewalks, across zebra
crossings (now and then mid-block), standing still, in at front doors and out of others; children
only with an adult. `&people=4` is the number per lot (1 to 10, default 4, `0` for none).
`&cars=1` is the number of cars per lot (0 to 4, default 1): about a third drive, the rest park.
`&parts=2` breaks buildings into twice as many (smaller) parts when they are hit (0.25 to 4,
default 1; see [Damage to buildings](docs/buildings.md#damage-to-buildings)).
`&style=house-vakwerk` builds every building of that style's type in that style, each a version of
its own (the styles are in `src/buildings/styles.ts`; see [Styles](docs/buildings.md#styles)).

**Sandbox:** open **Play** from the main menu, or use `?scenario=sandbox`. Walk onto the square to
pick up the pistol. Two other ground rings mark the AK-47 and launcher elsewhere in town.
Approach a weapon to collect and equip it. Finding the pistol unlocks both outer pickups and
the nuke panel. Use **1–3** or the wheel to switch among owned weapons. Reloading the page
starts the same seed with empty hands. Add `&cheats=1` to start with all three weapons and the
nuke available. The menu's **Give all weapons** switch leaves the pistol pickup available
as the way to unlock the nuke. See [Guns and damage](docs/combat.md#weapon-pickups).

**Health:** sandbox and missions start at 100%. Police fire, moving cars, blasts and falling
building sections can hurt you. Walk over a floating burger, sausage roll or slice of pie to
heal. A fatal hit drops the camera before **Restart city** or **Restart mission** appears.
See [Player health](docs/game.md#player-health) and try `?scenario=health-food`,
`?scenario=health-sources` or `?scenario=health-mission`.

**Public buildings.** The sandbox reserves lots for a town hall, a library, a church, a mosque, a fuel station, a windmill, a furniture store, a corner grill, a terrace and two freestanding sculptures.
It also has a police station, a fire station and a hospital wherever they fit (all three from about 60 lots; a town of 20 has none).
Fire a gun and a patrol car comes, wound someone and an ambulance comes after about 15 seconds (not for the dead), and a fire brings the fire engine. Press V for the top view to find them.
Open `/?scenario=civic-showcase` for all of them plus police station, fire station and hospital at once. Open `/?scenario=public-buildings` to start opposite the hall, or `/?scenario=public-town` to see
automatic placement in a generated town. Open `/?scenario=public-library` to start opposite the
library and shoot the canopy beneath the book sign. Shoot the sculptures' supports or use the launcher to
break the hall's facade and portico. Open `/?scenario=public-church` to see the nave,
buttresses and spire. The tower can be destroyed separately from the nave. Open `/?scenario=public-mosque` to see the domed prayer hall
and break the two piers of its porch arch. Open `/?scenario=public-fuel-station` to try the
shop and forecourt, or `/?scenario=fuel-station-explosion` to shoot a pump from a distance: it burns, the pumps blow up one after the other and then the whole station goes up in a huge fireball. Open `/?scenario=public-windmill` to watch
the sails turn, then hit the hub to dislodge them. Open `/?scenario=public-furniture-store` for
the hall, parking bays and roadside sign, or `/?scenario=public-fast-food` for the corner grill. Open `/?scenario=public-terrace`
to walk between two seating areas with independently breakable furniture. See [Public sites](docs/buildings.md#public-sites).

In [Ambulance meeting point](./?scenario=ambulance-meeting), a wounded pedestrian runs off and
after 15 seconds goes to a spot agreed with the ambulance. Open [Ambulance pickup](./?scenario=ambulance-pickup) to follow one patient from injury to
hospital. In [Ambulances in traffic](./?scenario=ambulance-traffic), two vans share the
forecourt and respond to separate patients among cars and pedestrians. In
[Emergency diversion](./?scenario=ambulance-diversion), destroy the original hospital during
transport to send the ambulance to another one. See [Ambulance pickup](docs/game.md#ambulance-pickup).

Open [Police station](./?scenario=police-station) to inspect the public entrance and the patrol
sedan and response van in the two marked garage bays. Open [First police response](./?scenario=police-response)
and press **A** or **D** to clear the apron. The patrol drives its planned route, drops off its
crew and returns to the garage. See [Police response](docs/game.md#police-response).

Open [Fire station departure](./?scenario=fire-station) to inspect the fire engine in its
high bay. Hold **D** to clear the apron and watch the engine merge onto the street with its
lights and siren. It stops at the exercise destination. See [Fire station](docs/game.md#fire-station).

Open [Persistent car fire](./?scenario=fire-response) and fire the equipped rifle at the
blue car's body until it catches fire. Cars in this scenario and Sandbox keep burning after
ignition. The `car-damage` scenario still uses timed explosions.

Open [Fire engine response](./?scenario=fire-dispatch) and shoot the blue car's body
with the equipped rifle until it catches fire. The engine approaches and sprays the
fire from the road. Stand clear to watch the water reach the car. When the call is
complete, the engine drives round the block and reverses into its bay.

Open [Fire at the station](./?scenario=fire-station-fire) to test the base itself.
Fire a rocket into its lower brick wall and watch the fire weaken its supports.

Open [Rubble and tree fires](./?scenario=rubble-fires) with the launcher equipped.
Knock down the front of the apartment building across the road. Look for flames on
the settled rubble. Blasts also light nearby tree crowns, which burn out on their own.

Choose **Mission 01** in the [scenario picker](./scenarios.html), or open
`/?scenario=mission01`. Find the green walker and use the loaded pistol without hurting
anyone else. Click to capture the mouse, left-click to fire, and right-click to reload.
**Retry** starts the same seed again. Use `/?scenario=mission01-check` for a clear
starting view of the walker and two bystanders.

**A new city:** the scenario picker's "New city" form takes a seed, a number of lots (20–1200) and
the number of people per lot, and opens a generated town with buildings, in first person ("Walk around") or from above. It
opens `?scenario=sandbox&seed=<seed>&lots=<lots>&people=<n>&view=fps`, which you can also type.

Open [Bicycles at a crossroads](./?scenario=bicycle-traffic) to watch a car turn across the
red cycle track and a cyclist merge into the westbound lane. Start on the south zebra crossing,
press V for first person, and walk onto the sidewalk to let the other cyclist and the car
behind it proceed.
Zoom out in top view to watch the sedan and the fire engine on the outer streets. They start
to pass, brake and pull back for the oncoming vehicles, then pass once the road is clear.

Open [Bicycle damage with seed 1](./?scenario=bicycle-hit&seed=1) or
[Bicycle damage with seed 8](./?scenario=bicycle-hit&seed=8). Aim at the rider's torso
and fire once. With seed 1 the rider falls and the ambulance comes to collect them.
Press V for a view of the pickup. With seed 8 the injured rider pedals away.

**Scenario picker:** **Test** in the main menu, or `http://localhost:5173/scenarios.html` (also the "Scenarios" link in the
game). Scenarios: `empty`, `shooting-range`, `rocket-range` (people at set distances from a marked spot,
and buildings to break up and bring down), `wounds`, `deaths`, `sandbox`, `mission01`, `mission01-check`, `guns-square` (fixed pickup route with a wall), `town-buildings` (a town of about 200
lots with buildings, gardens, car parks, street trees, people and cars; `&seed=`, `&lots=`, `&people=`, `&cars=`),
`town-people` (a small town to watch the walkers in), `town-crowd` (the
same town with 4000 people on its sidewalks, a speed check), `building-types`
(one of each building type side by side, to shoot at), `building-styles` (ten houses of Limburg
and North Brabant, ten apartment buildings and ten offices, each in its own style and labelled;
`&seed=2` draws other versions, `&style=house-langgevel` a whole row of one style), `foliage` (the trees and bushes),
`sounds` (the rocket range with people talking in a group and a pair, someone alone, and a parked car: a tour of the sounds),
`car-styles` (the car options: five saloons, five MPVs, four pickups, three vans),
`town-traffic` (a small town with cars driving and parked; `&cars=`), `junction` (four cars at a
crossroads at once), `zebra` (a car stops for you on a zebra crossing), `car-damage` (shoot a
car and it flees, running down people in its lane; rocket the parked ones into pieces),
`nuke` (the 200-lot town from above with the nuke panel open), `crowd-300`,
`lod-edge` (a 60-lot town with you at its west end, the cells drawn: it runs east across the
three levels of simulation LOD), `lod-wake` (the same town: something far away wakes its cells),
`lod-flee` (a car flees into a street far from you and runs down the people in its lane; its
flight wakes the cells along its way, with `&grid=1` the orange cells follow it).

[`service-exits`](./?scenario=service-exits&seed=1&lots=800) is a busy town with a police station,
a fire station and a hospital, all called out at the start: press V for the top view and watch the
vehicles wait at the kerb for the traffic to make room, then drive off. With
[`&lots=1200`](./?scenario=service-exits&seed=1&lots=1200) it is the largest town.

The measuring scenarios are the sandbox's town with only part of what lives in it, or with trouble
all over it; add `&lots=800&seed=1` for the size the measurements use:
[`measure-buildings`](./?scenario=measure-buildings&seed=1&lots=800) (no people, no cars),
[`measure-walkers`](./?scenario=measure-walkers&seed=1&lots=800) (no cars),
[`measure-traffic`](./?scenario=measure-traffic&seed=1&lots=800) (no people),
[`measure-dense`](./?scenario=measure-dense&seed=1&lots=800) (about 8,000 walkers),
[`measure-chaos`](./?scenario=measure-chaos&seed=1&lots=800) (five cars burning, a police station,
a fire station and two hospitals with their vehicles out, a car that keeps fleeing; press V for the
top view) and [`measure-wrecks`](./?scenario=measure-wrecks&seed=1&lots=1200) (the same with 16
damaged buildings).
`BASELINE_CASES` names them `sandbox` (the default), `buildings`, `walkers`, `traffic`, `dense`,
`chaos` and `chaos-wrecks` (`measure-wrecks`), comma-separated.
`&lod=<metres>` sets how far away people are drawn as simple boxes (`0`: everyone, `10000`: nobody).

## Controls

| | |
|---|---|
| Always | **V** first person / top view · **P** pause · **.** one step while paused · **T** slow motion · **[ ]** slower / faster · **G** grid · **I** timing overlay · **M** sound on / off · **H** help |
| Top view | WASD / arrows or drag: pan · double-click: go there in first person (on a building: to its front door, facing the street) · right-drag: rotate and tilt · wheel: zoom · Q / E: rotate · O: orthographic · F: find yourself · **N** or ☢ Nuke: the nuke panel |
| First person | click to capture the mouse, Esc to release it · WASD walk (5 m/s) · Shift run (12 m/s) · Space jump · left click shoot (hold it down with the AK) · right click reload · **1** pistol · **2** AK-47 · **3** rocket launcher · wheel next owned weapon |

**Bullets** fly at their real speed (375 m/s from the pistol, 715 m/s from the AK) and drop with
gravity; use slow motion (**T**) to see them.

**AK-47:** 30 rounds, fires every 0.1 s for as long as you hold the button (with the mouse
captured; otherwise one shot per click), and reloads in 2.5 s. The first shot goes where you aim;
held on, the shots spread more and more (up to 3°), and settle again 0.3 s after you let go.

**Damage:** a head shot kills, a shot in the neck takes the head off (and kills), two pistol
shots in the body kill, six hits from the AK kill wherever they land, and a hit arm, hand, leg or
foot is blown off. Without a leg part someone falls and crawls away; with an arm part gone or one body
shot they panic and run; with two parts gone they die. Children cannot be wounded; they run from
gunfire. A shot window shatters: glass sprays from the hole and the whole pane falls out at once onto the street, and jagged pieces stay in the frame; a shot wall keeps a mark. Walls and tree
trunks stop you; you walk through bushes.

**Rocket launcher:** one rocket in the tube, loaded again by itself in 3 s. It explodes on whatever
it meets: within 1 m people are blown to pieces, within 3 m they lose limbs and die, within 5 m
they are knocked down (some die, some lose a limb), and within 10 m they panic, half of them away
from you. Walls protect; children are never hurt. Windows within 5 m shatter, a hole is torn in a
wall or roof, and the pieces stay where they fall.

**Nuke** (top view): pick a yield (20 t to 8 kt, or Small / Medium / Large / Huge), press
*Choose target*, and rings follow the mouse: yellow is blown to dust, red leaves only stumps,
orange is how far buildings break. Click the ground to drop it; it goes off after 10 s (Cancel
stops it). A flash, and a shockwave that rolls out in four rings: the core is gone, then
buildings blow away as glowing dust, then leaving burning stumps, and further out
their tops are torn off as clouds of dust that are gone before they come down; what stands is
jagged, scorched chunks. Windows flash as they
break across the town, trees are blown apart, people are thrown about, the town ripples as the
wave passes, and a mushroom cloud rises. See [The nuke](docs/nuke.md).

The detail level (low / medium / high / ultra) is in the top right and is remembered. Every level
draws the same picture; a level changes how much debris and simulation there is, and how sharp
the picture and its shadows are.

## Test

```bash
npm run typecheck
npm test            # unit tests (vitest), no browser
npm run test:e2e    # browser tests (Playwright), starts its own dev server
npm run test:all    # all three (~11 min; GitHub Actions runs it on every push to main and pull request)
npm run perf        # step, crowd and nuke times (not part of test:all)
npm run perf:baseline      # the sandbox at 800 lots, per module (BASELINE_LOTS=all: 200-1200; BASELINE_BLASTS=5: rockets; BASELINE_CASES=chaos,dense: the measuring scenarios)
npm run perf:compare       # the last baseline beside tests/perf/reference.json
npm run perf:profile       # a CPU profile of 300 steps and of a rocket, function by function
```

The browser tests' server runs beside `npm run dev`, on a port that differs per checkout. If that
port is taken, set `E2E_PORT`.

**Settings:** every number that describes the city (building mixes per zone, sizes, setbacks,
window spacing, colours, plant shapes and counts) is in a module's settings file
(`src/buildings/settings.ts`, `src/foliage/settings.ts`, `src/world/zones.ts`,
`src/world/roads/settings.ts`, `src/people/settings.ts`, `src/world/palette.ts`). A city file can change any of them with
`"settings": { "buildings": { ... }, "foliage": { ... }, "zones": { ... }, "people": { ... } }`.

Browser screenshots go to `test-results/`. How the code is put together, and the rules every
change follows, are in [CONTEXT.md](CONTEXT.md) and the pages in `docs/`.
