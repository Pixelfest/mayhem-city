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
  building picks a style for its type, then a wall, trim, roof and frame colour from that style's
  families, and its size, storeys, shape, window sizes and features from the style's ranges
  (so every building is a version of its style); each plant a shape variant, turn, size and slight tint.
- **Save triangles where they do not show:** a face that is always hidden (where a frame's post
  meets its top bar) is left out, windows share a frame in groups, and walls that face no street
  may stay blank. Glass panes are instances; a style with fewer, bigger panes is cheaper still.
- **Square corners for most:** about 70–80% of buildings have square corners and line up with
  their street; the rest follow their lot's outline.

## Layout

Read the page in the last column before changing what its row names.

| Path | What | Read first |
|---|---|---|
| `src/core/` | No DOM. `clock.ts` (simulation clock), `rng.ts` (seeded random), `city.ts` (city file format + validation), `citySource.ts` (where city files come from), `detail.ts` (detail levels and budgets), `layers.ts` (three.js layers: what casts the town shadow), `module.ts` (the module interface), `world.ts` (clock + rng + Rapier + scene + modules). `spatial.ts` (the shared spatial index: static and moving layers, queries by radius, box, line and nearest; each module registers its layer in `world.spatial`: `people`, `cars`, `drivers`, `bicycles`, `buildings`, `plants`; `SpatialCells` is its grid of cells, also used for the incidents' active cells; see [Finding what is near](docs/explosions.md#finding-what-is-near) and [phase 2](docs/plans/PERFORMANCE.md)). `roads.ts` (the road graph). | `roads.ts`: [Streets, blocks and lots](docs/town.md) |
| `src/core/settings.ts` | `mergeSettings` / `checkSettings`: a city file's `settings` override merged over a module's defaults. | |
| `src/world/` | Modules: ground and roads (`world/roads/`). `palette.ts` (the colours), `zones.ts` (core, inner ring, outskirts). | [Streets, blocks and lots](docs/town.md) |
| `src/buildings/` | Buildings and lot contents: `settings.ts`, `styles.ts` (how each style looks, part of the settings), `plan.ts` (what stands on each lot, no three.js), `model.ts` (plan to triangles and glass panes), `buildingsModule.ts` (chunks, colliders, breaking glass, `damage()`). Damage: `fracture.ts` (breaking a building into irregular parts, pure), `fractureWorker.ts` + `fracturer.ts` (doing that in a Web Worker ahead of a hit), `wreck.ts` (a hit building: what stands, the collapse rules), `partColliders.ts` (its parts get their colliders over a number of steps; until then the whole building's stand in, and rays test the waiting parts), `debris.ts` (falling sections and parts, the heap). | [Buildings and lots](docs/buildings.md), [Damage to buildings](docs/buildings.md#damage-to-buildings) |
| `src/fire/` | Fire numbers (`settings.ts`), grouping fires into calls (`dispatch.ts`), ruin fires and the water stream. Session profiles control the car explosion timer. | [Car damage](docs/cars.md#damage) |
| `src/incidents/` | The per-world register of incidents (`world.get('incidents')`): fires (car, foliage, rubble, ruin, building; their owners report lifecycle changes), explosions, shots, crashes, emergency vehicles on a call and fleeing cars; at the end of each step the active cells of the spatial grid round the player and every incident, and from them a level per cell for simulation LOD (0 full, 1 edge, 2 far). `rhythm.ts`: when an agent on a level acts and the time its turn covers (the step counter, a phase of its own, owed time). `lodCheck.ts`: `?simLodCheck=1`, the rules LOD must keep, counted in `World.lodAudit`. | [Incidents](docs/explosions.md#incidents), [phase 4](docs/plans/PERFORMANCE.md) |
| `src/foliage/` | The plant library: `settings.ts`, `species.ts` (tree and bush shapes), `placement.ts` (parks, street trees, no three.js), `foliageModule.ts` (planting, instanced drawing, trunk colliders, burning), `fell.ts` (breaking a tree up, pure). | [Foliage](docs/foliage.md) |
| `src/cars/` | Cars: `settings.ts` (each model's measurements, the real ranges per class, the mix, colours and traffic numbers), `model.ts` (a design to named low-poly parts, pure), `lanes.ts` (the lane graph from the road graph: lanes, junction links, conflicts, crossings; pure), `serviceExit.ts` (how a service vehicle gets from its bay onto the street, and the ground and lanes that takes; pure), `clearRoutes.ts` (the shortest route a big vehicle fits through, planned first and then tested for collisions only along itself, in pieces that can be spread over steps; pure), `traffic.ts` (the drivers and the traffic rules; pure; far drivers decide less often but drive every step, `TrafficRhythm`), `carsModule.ts` (town and city-file cars: owners, parking, instanced drawing, colliders, lights; damage: bullet holes, broken windows, fire, blowing up, running people over). | [Cars](docs/cars.md) |
| `src/bicycles/` | Bicycles: drivers on shared lanes and arterial tracks, rider poses and distance-driven wheel and pedal rotation. The lane graph owns the protected junction links and merges. | [Bicycles in traffic](docs/cars.md#bicycles-in-traffic), [Drawing many people](docs/people.md#drawing-many-people) |
| `src/people/`, `src/player/` | Other people, the player character, swept capsule checks and player health. `people/batches.ts` draws the crowd. | [People](docs/people.md), [Looking around](docs/game.md#looking-around) |
| `src/people/pedestrians/`, `src/people/settings.ts` | The town's walkers and their settings. | [Walkers](docs/walkers.md) |
| `src/fuel/` | A shot fuel pump burns and blows up, the fire runs along the pumps, and the tanks explode in a huge fireball (`fuelModule.ts`, numbers in `fuel/settings.ts`). Uses `BlastModule.explode({ scale })`. | [Burning fuel station](docs/buildings.md#burning-fuel-station) |
| `src/weapon/launcher.ts`, `launcherModel.ts`, `cast.ts`, `weapon/settings.ts`, `src/blast/` | The rocket launcher (loading and rockets, its model, what a shot meets first: `castShot`, which also finds far cars and bicycle frames whose body is off and parts of a building that was just hit, and `castSolid` for other rays that need them) and explosions: what they do to people and surroundings (`blastModule.ts`), the fireball (`fireball.ts`), fire and smoke (`particles.ts`), thrown pieces that stay (`scatter.ts`), numbers (`blast/settings.ts`). Buildings take the damage themselves (`BuildingsModule.damage`). | [Rocket launcher and explosions](docs/explosions.md) |
| `src/weapon/`, `people/damage.ts`, `anatomy.ts`, `casualties.ts`, `reactions.ts`, `deaths.ts`, `gore.ts` | The guns, pistol and AK-47 (`gun.ts`: one module per gun with trigger, aim, spread and bullets; `magazine.ts`; numbers in `weapon/settings.ts`; the models `pistolModel.ts`, `rifleModel.ts`) and what bullets do to people. `game/viewModel.ts` draws the gun in your hands. | [Guns and damage](docs/combat.md) |
| `src/pickups/`, `src/game/inventory.ts` | Session profiles, weapon ownership and selection, seeded placement and sim-time collection of weapons and food. | [Weapon pickups](docs/combat.md#weapon-pickups), [Streets, blocks and lots](docs/town.md) |
| `src/nuke/`, `game/nukePanel.ts` | The nuke: numbers (`settings.ts`), radii and the shockwave from the yield (`effects.ts`, pure), cutting a building's triangles and solid parts into chunks, lids and dust (`shapes.ts`, pure), the dust that flies and the stump flames, drawn on the graphics card (`bits.ts`), what is left standing (`ruins.ts`), the mushroom cloud (`cloud.ts`), what the wave does to buildings, people, windows, trees and cars, and getting ready during the countdown (`nukeModule.ts`); the top-view panel, target rings and flash (`nukePanel.ts`); the ripple through the picture (`game/shockRipple.ts`). | [The nuke](docs/nuke.md) |
| `src/core/sound.ts`, `src/audio/`, `game/soundscape.ts` | Sound. `core/sound.ts`: the cues modules emit (`world.sound.emit`: what made a noise, where, how big; counted for tests, no audio). `audio/synth.ts`: the synthesiser (every sound and bed from noise, oscillators and filters, the mixer with its echo; pure), run on the audio thread by `audio/worklet.ts`; `audio/engine.ts` (AudioContext, starting on a click); `audio/space.ts` (placing a sound around the listener, pure); `audio/settings.ts` (`SOUND_SETTINGS`). `game/soundscape.ts`: each frame, the cues and the beds (groups talking, footsteps, engines, fire, wind) placed around the camera. | [Sound](docs/sound.md) |
| `src/missions/` | Mission 01 evaluates injuries and deaths at the end of the simulation step. `core/combatEvents.ts` defines the shot and casualty events sent by the world. The pedestrians module reserves the target ID before model creation. | [Mission 01](docs/game.md#mission-01) |
| `src/game/` | The page side: `game.ts` (ties it together, the step budget), `loop.ts` (the only real-time code), `perfMeter.ts` (the timing overlay), `spatialView.ts` (`?grid=1`: the spatial index's cells, their counts and the active cells), `cameraRig.ts`, `renderer.ts`, `shadows.ts`, `ambientOcclusion.ts`, `shockRipple.ts`, `input.ts`, `hud.ts`, `nukePanel.ts`. | [Looking around, sun and shadows, ambient occlusion, frame rate](docs/game.md) |
| `src/scenarios/` | Test scenarios (city file, optional `prepare` of the city and `setup` of the game), opened with `?scenario=` or from the picker page. `measure.ts`: the `measure-*` scenarios for speed measurements, with the director that keeps the chaos ones busy. | [Test targets](docs/people.md#test-targets) |
| `src/startMenu.ts`, `src/menu.ts`, `scenarios.html` | The start screen and standalone picker share the scenario catalog and New City form. `game/preferences.ts` handles graphics and sandbox cheats. | [Start menu](docs/game.md#start-menu) |
| `src/api/testApi.ts` | `window.mc`, the API tests and agents drive the game with. | [Test targets](docs/people.md#test-targets) |
| `public/cities/*.json` | City files. | |
| `Dockerfile`, `docker-compose.yml`, `deploy/nginx.conf` | The container on port 8102 (`npm run deploy`): Vite build, served by nginx. `.dockerignore` keeps `tests/` because the build typechecks it. | [Run in Docker](README.md#run-in-docker) |
| `tests/unit/` | vitest, no browser. `tests/e2e/`: Playwright against the dev server, in groups (`groups.json`, one Playwright project each); `golden.spec.ts` checks that a whole town ends in the same state. `tests/perf/`: speed measurements, one at a time per machine (`lock.ts`): the crowd and a step, a big nuke, `baseline.spec.ts` (per module; `BASELINE_CASES` measures the `measure-*` scenarios of `src/scenarios/measure.ts` too), `profile.spec.ts` (per function), `local.spec.ts` (local events per city size) and `spatial.spec.ts` (the spatial index per cell size); `scripts/perf-compare.mjs` compares with `reference.json`. | [Performance plan](docs/plans/PERFORMANCE.md) |

Code anywhere that moves, poses, loops over or reads the parts of people first needs
[Drawing many people](docs/people.md#drawing-many-people).

Drivers in `src/cars/traffic.ts` reserve a shared street during a bicycle overtake. The same
clearance and abort checks apply to ordinary and service traffic.
The bicycle module owns frame damage and dismounts. People keep their own hit zones, health
and casualty events while mounted. Blast waves resolve the rider's injuries before removing
the bicycle. Ambulance routes account for fallen frames.

The optional police station reserves a base before other civic lots and exposes service bays to
`src/services/police.ts`, which handles assignments, crew and response phases (see [Police station](docs/game.md#police-response)).

Every service bay leaves through one exit, `src/cars/serviceExit.ts`: the station planner only takes a
lot whose bays all have one, no street tree stands on it, and traffic keeps its stretch of road
clear while a vehicle uses it (see [Service exits](docs/cars.md#service-exits)).
Hospitals use the same garage route planner as police (`src/services/garage.ts`).
`src/services/ambulance.ts` assigns injury calls to two vans, reserves intake bays and handles
patient transport, stretcher damage and diversion. Medics use `src/services/footRoute.ts`
and the pedestrian network even in cities without civilian walkers.
Read [Ambulance pickup](docs/game.md#ambulance-pickup) before changing this service.

An optional fire station reserves a taller bay and clear approach for a truck.
`src/services/fire.ts` groups nearby fires, plans departures and alternate stops with bend-radius
and full-vehicle clearance checks (a search spread over steps, `fire.response.searchPerStep`), traces the monitor's water against simulation colliders,
and routes the engine back into its original bay after a call. A fire at the station can
damage supports through the normal building fracture and collapse rules.
See [Fire station](docs/game.md#fire-station).

Civic lots include the town hall, library, church, mosque, fuel station, windmill, furniture store, grill, terrace and sculptures. Reservation runs in `src/buildings/plan.ts` before the ordinary lot mix.
`src/buildings/publicSites.ts` draws civic fixtures and owns their colliders within BuildingsModule.
Read [Public sites](docs/buildings.md#public-sites) before changing either.

Player damage is queued by its producers and resolved in the final player-health module before
food collection and mission evaluation. Structural hits use logical falling sections independent
of Debris mesh lifetimes. See [Player health](docs/game.md#player-health).

## Rules

1. **The clock rule.** Game code never reads real time (`performance.now`, `Date.now`,
   `new Date`, `setTimeout`) or `Math.random`. Use `dt` from the step and `world.rng.fork(label)`.
   Only `src/game/loop.ts` reads real time; it lends it (`realMs`) to the page side (`src/game/`)
   for the step budget and the timing overlay, never to the simulation. `tests/unit/rules.test.ts` enforces this. Cameras and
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
7. **Numbers live in settings.** Every number or choice that describes the world or how things
   behave in it (mixes, shares, sizes, distances, counts, colours, times, speed factors) is in its module's settings file: one typed object per
   module (`BUILDING_SETTINGS`, `FOLIAGE_SETTINGS`, `ZONE_SETTINGS`, `ROAD_SETTINGS`, `PEOPLE_SETTINGS`, `BLAST_SETTINGS`, `LAUNCHER_SETTINGS`, `GUN_SETTINGS`, `CAR_SETTINGS`, `NUKE_SETTINGS`, `SOUND_SETTINGS`, `PALETTE`),
   with a comment per value. Code keeps only maths (0, 1, ½, π) and the few-centimetre offsets that
   keep surfaces apart (a frame standing proud of its glass). A module merges a
   city file's `settings.<module>` over its defaults when it starts (`mergeSettings`, which refuses
   unknown keys and wrong kinds with the path), so core never needs to know a module's settings.
   Not yet moved: people's proportions.

## Simulation clock

`SimClock` has a base step of 1/60 s and a time scale (0…4). Slow motion makes the steps smaller
(`step = 1/60 × timeScale`) instead of skipping frames, so it stays smooth; fast forward runs
more steps per frame (at most 8). A frame catches up on missed time only as far as the step budget
allows (`STEP_BUDGET_MS` in `game.ts`): when steps get expensive the world runs slower instead
of the frame rate collapsing ([Frame rate](docs/game.md#frame-rate-and-the-timing-overlay)). Tests start with `?paused=1` and call `mc.step(n)` /
`mc.wait(seconds)`: same seed + same steps + same input = the same snapshot.
Agents that act less often far away (simulation LOD) do so on steps fixed by `clock.frame` and a
phase of their own, never a counter of their module's, and each turn covers the simulation time
since their last (`incidents/rhythm.ts`); `?simLod=0` puts everyone back on every step.

## Physics

Rapier (`@dimforge/rapier3d-compat`, WebAssembly). The player is a kinematic capsule moved by
Rapier's character controller (walks, collides, steps up, jumps); other people are fixed
capsules, except walkers, who have no body at all (`person.body` is null) unless they are within
`bodyRange` of you or were hit (see [Walkers](docs/walkers.md)). A driving car or bicycle frame on level 2
of simulation LOD has its kinematic body switched off (not moved, not in Rapier's queries): a ray
that must meet it goes through `castShot` or `castSolid` (`weapon/cast.ts`), see
[Cars](docs/cars.md#cars-in-a-town). The same goes for a building in the steps after it was hit: its
parts get their colliders `collidersPerStep` at a time, see
[Damage to buildings](docs/buildings.md#damage-to-buildings). The ground is a fixed slab with walls at the edges of the field. What you see of it is one
square of two triangles that follows the camera past its far plane, so the grass runs to the
horizon; its shading and 1 m grid come from its shader, in world space (`world/ground.ts`).
Pitfall: while grounded, never ask the character controller for a purely vertical downward move;
Rapier lets it sink through the ground. Leave staying on the ground to snap-to-ground.
For debugging, `window.mc.game` is the live `Game` (scene, physics, modules).

## Plans for scale and destruction (not all built)

- **Many things**: people are instanced already ([People](docs/people.md)). Cars and repeated props should follow the
  same way. With thousands of people their state should move to flat typed arrays, and asleep or
  far-away things should have no awake physics body.
- **Built for explosions:** thrown pieces get no physics bodies; they fly a worked-out arc, then
  lie still in one InstancedMesh ([explosions](docs/explosions.md)). Prefer that to Rapier bodies
  for anything that only has to fall.
- **Destruction**: when an object is hit hard enough, its instance is swapped for pieces, and
  those become Rapier bodies. How it breaks depends on the object and on where and how hard it
  was hit: fracture patterns around the impact point (several variants per object), loose parts
  (doors, wheels, roofs), dents for small hits, ragdolls for people. Pieces sleep, go static
  and fade within the detail level's budget. People are already built from named parts
  (`personModel.ts`) for this: a person who is hit leaves `batches` and gets real meshes.

## Testing

```bash
npm run test:changed  # typecheck + the unit and browser tests for what changed
npm run test:all      # typecheck + unit tests + all browser tests
npm run perf          # speed measurements, printed as tables
```

Each checkout's browser tests start their own dev server on a port of its own
(`playwright.config.ts`), beside any `npm run dev`. If something else holds that port the run fails:
set `E2E_PORT` to another. Four spec files run at once (`E2E_WORKERS` changes that).

Keep it to a few runs. Then ask the user to try it themselves (`npm run dev`) and say exactly
what to do and what they should see.
