# Looking around, sun and shadows, ambient occlusion, frame rate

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

## Start menu

The bare URL opens the menu. URLs with a scenario or direct play options load the city immediately.
Play selects a sandbox, Missions opens Mission 01, and Test uses the same scenario catalog as
`scenarios.html`. Tab moves between controls, Enter activates the focused control, and Escape
returns from a submenu and restores focus. Returning from a running game navigates to the main page.

Options starts from a Low, Medium, High or Ultra preset. Changing an individual setting shows
Custom. Apply saves the preset and overrides, Cancel discards the draft, and Reset defaults
prepares the Medium preset for Apply. Resolution scale is a cap on device pixel ratio.
The overrides apply to a new city, including renderer anti-aliasing. A valid explicit
`detail=` uses that preset for the session. The in-game detail control changes the preset
during play and keeps the existing renderer's anti-aliasing until reload.

Cheats uses browser-session settings for new sandbox cities. Keep health at 100% fills the
health bar and blocks damage, and Give all weapons equips the three portable weapons.
The sandbox pistol pickup still unlocks the nuke. Missions and Test entries use the
rules of their selected profile.

## Detail levels

`core/detail.ts`: low, medium, high and ultra draw **the same picture**: shadows, ambient
occlusion, glass, the nuke's ripple, all out to the same view distance (800 m). A level changes
only:
- how much is simulated and thrown about: debris, bits, particles, bodies, marks
  (`maxDebris`, `blastBits`, `blastDetail`, …);
- how far out things get their finer models (`peopleDetailDistance`, `buildingDetailDistance`, …);
- how sharp the picture is: render resolution, edge smoothing, and the sizes of the shadow and
  occlusion maps.

## Sun and shadows

The sun has two shadow maps (`game/shadows.ts`): a sharp one near you of everything, and a coarse
one over the whole town of buildings and plants only. Towards the near square's edge its shadows
fade into the town map's, so the whole town has shadows and nothing switches at a line.

**The near map** covers a square of `DETAIL.shadowRange` (half side: 60 m low, 80 m medium, 140 m
high, 220 m ultra; maps of 2048 / 4096 / 8192 / 8192, about 6 / 4 / 3.5 / 5.5 cm a texel, capped
at the graphics card's largest texture).

- In first person the square lies ahead of you (`AHEAD` of its half side), in the top view
  around what you look at.
- It moves in whole texels, so shadows do not crawl or shimmer as you walk.
- Both biases are set in metres from the texel size (`DEPTH_BIAS_TEXELS`, `NORMAL_BIAS_TEXELS`).
  three.js' `bias` is a share of the shadow camera's depth range (several hundred metres here), so
  a fixed `-0.0005` used to move shadows 0.25–0.45 m away from what casts them: a lit strip under
  every roof edge and balcony.
- Edges are soft: `PCFShadowMap` blurs over `DETAIL.shadowSoftness` texels (`shadow.radius`).
- The sun stands far enough away (`HEADROOM`) that the tallest tower is inside the shadow camera.

**The town map** (`DETAIL.townShadowMapSize`: 1024 low, 2048 medium, 4096 high and ultra) is
carried by `Renderer.townSun`, a second directional light that gives no light.

- It draws only `TOWN_SHADOW_LAYER` (`core/layers.ts`): the buildings' shells, and a shadow-only
  copy of every standing plant (`FoliageModule.syncTownShadow`; the camera's plants are culled
  to the view, so they can't be used). People, cars, rubble and hit buildings (their wreck) cast
  shadows near you only.
- Its camera is fitted once to the box of everything on that layer (`placeTownSun`); for a town
  of about 760 m that is about 19 cm a texel at 4096.
- `shadow.autoUpdate` is off. It is drawn again when `BuildingsModule.shadowVersion` or
  `FoliageModule.shadowVersion` goes up (a building hit, a plant blown away, felled or burnt),
  at most every `TOWN_REDRAW_FRAMES`, so an explosion's changes are drawn once. One drawing is
  about 40 draw calls and well under a millisecond.
- The patch of three.js' `lights_fragment_begin` chunk replaces the directional light's shadow
  line: light 0 (the sun) mixes its near shadow into light 1's (the town map) with
  `shadowEdgeFade` (`SHADOW_FADE`), and skips the lookup it doesn't need. It counts on the sun
  being added to the scene before the town light. A unit test fails if a three.js update changes
  the patched line.
- `mc.shadows()` gives both maps' sizes, the town map's texel, how many meshes cast into it, and
  which version it shows; `tests/e2e/shadows.spec.ts` checks it is drawn once, and again after a
  blast.
- Not used: three's `SunLight` add-on (two cascades fitted to the view). Measured here it gave
  6–13 cm a texel close by, coarser than the near map above.
- `Renderer.render(camera, focus, overlay, ahead)` places the sun every frame.

## Ambient occlusion

Corners, the foot of a wall and the ground under cars and people get a little darker
(`game/ambientOcclusion.ts`, three.js' `GTAOPass`). `DETAIL.ambientOcclusion` sets how strongly
(1 on every level), `DETAIL.aoResolution` at what share of the
screen's resolution it is worked out.

- With it on, `Renderer.render` draws the scene into a render target (half-float, 4× multisampled
  when the level smooths edges, with a depth texture) instead of onto the screen.
- GTAO works from that depth alone: it rebuilds normals from depth, so the scene is not drawn a
  second time (and the crowd's swing shader needs no copy for it). Then it smooths the result
  (Poisson denoise). Radius and samples are constants at the top of the file.
- One last pass (`COMPOSE`) multiplies the picture by the occlusion, fading it out with the scene's
  own linear fog so the haze stays even, and applies three.js' tone mapping and colour space, as
  drawing straight to the screen does. The gun in your hands is drawn on top afterwards.
- The orthographic top view switches GTAO's camera and shaders (`useCamera`).
- Cost: about 2.5 ms of graphics card time at high (1536 × 1152, 8 + 8 samples); 16 + 16 was
  about 4.5 ms for a look hard to tell apart. No extra draw calls of the scene.
- `mc.ambientOcclusion(strength?)` reads or overrides it; `tests/e2e/shadows.spec.ts` checks that at
  strength 0 the picture matches drawing straight to the screen, and that on, it is darker.

## The shock ripple

While a nuke's wave runs, `Renderer.render` draws the scene into the target of
`game/shockRipple.ts` (with ambient occlusion on: GTAO's compose pass draws into it, and its
depth is used). One pass then works out from the depth where each pixel lies in the world and,
in a band round the wave front, shows what lies a little further in or out, so the town ripples
outward, and applies tone mapping and colour space. On every level; without a wave nothing
changes. See [The nuke](nuke.md#the-ripple).

`DETAIL.blastBits` is how many of a nuke's motes (all its dust) can be in the air at once
(40,000 on low, up to 300,000 on ultra), with its flames as a share of it; `DETAIL.blastDetail`
how much dust a building makes (0.5 to 2.5 times the motes per building).

## Frame rate and the timing overlay

**The step budget.** Each drawn frame runs the simulation steps that real time asks for: one per
1/60 s. A slow frame owes more steps, and if steps are what makes it slow, catching up makes the
next frame slower still. Before the budget, a town of 400 lots with 4000 walkers (about 12 ms a
step) settled at 6 steps and 7 fps every frame on a fast laptop. Now `Game.frame` measures what a
step costs lately (`stepMs`, following the last frames) and lets `SimClock.advance` run only as many
as fit in `STEP_BUDGET_MS` (25 ms), at least one. Time beyond that is dropped: the world runs
slower for a while, and the status line says so (`world at 70%`). The same town now draws 58 fps
with the world at about 90%. A burst of expensive steps (an explosion) lifts `stepMs` at once, so
the frames after it do not try to catch up either. Tests step with `mc.step`, which has no budget.

**No shader compiles mid-game.** `Game.precompile` compiles the shaders of everything in the
scene once it is built (hidden things too: explosions' pieces, smoke and fire wait there), so the
first explosion does not stall a frame. Shadows use `PCFShadowMap`: three.js dropped
`PCFSoftShadowMap` and switches to it while drawing, which made the first mesh made after that
switch (falling rubble) need a shader of its own (95 ms).

**The overlay** (`?perf=1`, the **I** key, `mc.perf()`). Every half second of real time it shows:

- fps, real milliseconds a frame, steps a frame, the budget in steps, and the world's speed;
- **per step**: each module's `update` and `afterPhysics`, and the Rapier step (`World.probe`, a
  `StepProbe`; while it is not set `World.step` runs untimed);
- **per frame, drawing**: processor time for the camera, the crowd (`people`), foliage,
  buildings, the gun in your hands, three.js's `render` (building the draw calls) and the HUD;
- **graphics card**: the time the frame takes on the graphics card, from the
  `EXT_disjoint_timer_query_webgl2` extension (results come a few frames late; "not available"
  where the browser does not offer it);
- **other**: the frame's time not spent stepping or drawing: the browser, and waiting for the
  graphics card;
- draw calls and triangles.

Reading it: the browser runs all of this on one thread, so a frame that is slow while Task Manager
shows a low processor percentage usually means one core is busy (on a 16-thread processor, one
busy thread is about 6%). Large "per step" numbers: the simulation; large "three.js render": too
many draw calls; large "graphics card" or "other": the graphics card (resolution, shadows).


## Mission 01

Open **Mission 01** from the scenario picker or use `?scenario=mission01`. The player starts
with a loaded pistol and can reload normally. Pickups, other weapons, the nuke, sandbox cheats
and top-view teleporting are disabled. The HUD gives the objective without identifying a location.

The mission chooses a lone adult on the outdoor walking network using the city seed and a
separate random stream. It keeps the walker outdoors and gives them green skin at model
construction, including in the distant drawing model. When no eligible walker exists, the mission
adds one at a clear spot on the connected sidewalk network. After a nonlethal hit, the target
stays at the injury site.

The simulation evaluates the whole tick before deciding the outcome. A direct lethal pistol
shot on the target wins unless another person is hurt or the player dies in the same tick.
Injury to another person from any cause fails the mission. Fear alone is harmless. A target
death from another cause also fails the mission. Retry reloads the world using the same URL
and seed. Main menu returns to the start screen.

`?scenario=mission01-check&paused=1` starts with a clear view of the target and two bystanders.
`mc.snapshot().mission` gives the target ID, status and failure reason. `mc.target(id).skin`
reports the model's skin colour.

## Player health

Sandbox, Mission 01 and the health test scenarios use player health. Earlier equipment
and effects scenarios keep their original experimental setups. A player starts at 100%.
Police damage requires the player capsule to be the first hit. Cars check the relative
motion of the vehicle and player across the whole step. Each vehicle contact can cause
one hit until the vehicle separates. Blasts use distance and building cover, including
car explosions in a chain reaction. A falling structural section uses a logical swept
box established before visual breakup. Standing floors can shield the player. The
rendering detail and resting-rubble budget have no effect on that hit.

The pickup system places floating burgers, sausage rolls and slices of pie in reachable
public spaces. They restore 25, 15 and 20 health respectively, up to 100. A snack needs
a clear approach at pickup distance and stays available at full health. Collected food
returns with a fresh city. Damage resolves before pickups each simulation step.

A fatal hit locks movement, weapons and camera changes. The first-person camera lowers
and rolls on simulation time with a red overlay. P pauses and resumes the fall.
After it finishes, **Restart city** or **Restart mission** rebuilds the same seed and
initial state. **Main menu** leaves the game. Player health, food availability, camera
roll and effective graphics settings appear in `mc.snapshot()`.

## Fire station

In `fire-station`, the player starts on the apron and blocks the fire engine. Move sideways
with **A** or **D**. The engine follows the shared traffic rules to its exercise stop. The
route planner checks bend radii and samples the truck's oriented clearance against fixed
scenery. The departure checks for people and vehicles, too. It waits at the kerb until the road
is free, and the traffic leaves it room ([Service exits](cars.md#service-exits)).
In `fire-dispatch`, the engine combines nearby fire sources into one call and reserves
the sources for that engine. It chooses a clear road stop within the monitor's reach.
Once stopped, it aims the monitor and shows the stream and splashes at the first contact.
A wall stops the stream and the target keeps its strength. After two seconds of blockage
the engine searches for another clear stop. An engine stuck in traffic for two seconds looks
for one too, every `retry` (0.75 s), unless it has already claimed the junction ahead: then
it cannot take another route and does not search. Contact reduces only the targeted fire's
strength, on the simulation clock. At zero, its source and emission stop. A damaged,
extinguished car stays stopped and can ignite again after a new hit.

The engine takes the next reachable source or call before driving back and reversing
into its bay. If the road offers no legal return route, it waits at its stop and retries.

A search tries the stops near the fire from the nearest outwards, in a fixed order. For each it
plans the shortest route (`src/cars/clearRoutes.ts`) and only then tests the truck's envelope
along that route; if something stands on it, that piece of road is left out and the route is
planned again. All stops and fires of one search share what was planned and tested. A step
does at most `fire.response.searchPerStep` (500) pieces of this work: lanes looked at, road
segments planned over, poses tested. That is a count, so a run always gives the same result (one piece can be bigger: the
lanes of a town of 1200 lots take a step of their own). A
large town takes about a dozen steps per fire, a small one is often done in one or two. When no stop can be
reached it plans again and again and can take some two seconds; the next fire, or the way home, waits
for that. The search is
dropped when the engine moves, its call or target changes, or it no longer needs another stop.
Before it leaves, the stop, the reach of the water and the way out of the bay are tested once
more; the road in between is not, so a wall that lands there during the search goes unnoticed,
as it does once the engine is driving.

When the engine or monitor fails, or the station loses its exit, the stream stops and
the remaining fire sources become available for dispatch again. With a single base and
engine, those calls stay open when the engine is out of service.

`mc.snapshot().fire` shows the sources, calls, bay, vehicle, planned route, blocker,
phase and alternate-stop count, and `search` (what for, and for how many steps) while one is
going on. Its `jet` gives the target ID, nozzle position,
first contact point and whether the water reached the fire.

## Police response

The sandbox has a police station when the town has room for one. The `police-station` scenario
shows the base with its public entrance and two garage bays. In `police-response`, the player's collider initially blocks the patrol's garage apron.
Step to the side and watch the same sedan drive out, merge, pass the first bend and stop. The
crew steps onto a clear part of the sidewalk and the sedan later returns to its own garage bay.

The police module plans legal directed road routes by travel time. The apron uses the vehicle's
full-width collision shape when leaving or backing in. On the road, drivers use normal traffic
spacing and junction rules. Street trees are kept clear of each garage exit, and other drivers
leave a vehicle room to come out or back in ([Service exits](cars.md#service-exits)). A stopped service
car remains a traffic obstacle. A lost garage
blocks departure, and a lost vehicle stops its assignment and lets its crew out where possible.

In a city with a police station, a player's fired projectile opens a single case. Further shots
update the latest position. Officers investigate that position using the outdoor walking network where needed and
fire only when the shared shot cast reaches the player first. Each officer manages their own
ammunition. Hits are counted and published for future player health rules. A confirmed player
gunshot death of a patrol officer requests the response van once. Ordinary injuries and
independent traffic deaths leave the case at patrol level.

`mc.snapshot().police` shows the case, both vehicles' phases and routes, crew, shots and hits.
The roof light and positional siren run during the dispatch. Only the light stays on at the
scene, and both are off on the return trip. Pausing the simulation stops the siren bed.

## Ambulance pickup

With `hospital: true` and `publicSites: true`, the first hospital has two high-roof vans and
two medics per van. Add `secondHospital: true` to reserve a receiving hospital with two spare
bays. Each unit owns one bay. The dispatcher sorts calls by inability to walk, injury tick and
person ID. It chooses the shortest offered drive, breaking ties by vehicle ID. Another injury
updates the same person's condition. A scare alone produces no call. Death cancels the call.

The vehicles share the garage planner, lane traffic, emergency lights, siren and reverse
parking with other services. A bay close to a junction may lead into the far lane
([Service exits](cars.md#service-exits)). Only one van leaves the forecourt at a time. Medics check
clearance, use sidewalk routes for longer walks, wait for traffic at crossings and replan
as the patient moves.

A call waits `pickupDelay` (15 s) while the injured person flees or crawls away; no van leaves
for them before that. Then the van and the person agree on a meeting point: the sidewalk beside
a stop both can reach. The person runs or crawls there along the pedestrian network and waits
(`Casualties.appoint`). If the van has to take another stop, they agree anew. A blocked
approach can send the van to another stop. Distances and delays are in `settings.ambulance`.

During carrying the original model leaves the batches and travels on the bed. The patient
body is disabled. The bed has its own collider while deployed. A bullet or nearby explosion
can destroy it. Loss of a carrier or vehicle releases the call. A wreck exposes passengers
to normal knockdown damage. Living patients retain their ID and injury history. Once aboard,
the patient stays hidden until handover. An unusable destination triggers a search for a
free receiving bay, with retries on simulation time if there is none. Successful handover
keeps the person indoors and counts the delivery once.

Use `ambulance-pickup` for one stationary patient, `ambulance-traffic` for two casualties
and a frightened bystander, `ambulance-meeting` for a patient who runs off before agreeing on a
spot, and `ambulance-diversion` for an alternate destination.
In `bicycle-hit`, the team waits for the wounded cyclist to dismount and checks the approach
and return routes around the fallen bicycle. The original rider and their injuries go aboard.
Inspect `mc.snapshot().ambulance` for queue order, assignments, per-unit phases, walking routes,
intake status and the number delivered.
