# Rocket launcher and explosions

## Launcher

An RPG-7, first person only; **3** takes it, **1** the pistol, **2** the AK-47, the wheel the next owned weapon. In sandbox, collect it after finding the pistol.
`weapon/launcher.ts` is the simulation (one rocket in the tube, the rockets in the air),
`weapon/launcherModel.ts` and `game/viewModel.ts` only draw. Numbers: `weapon/settings.ts`.

- It loads itself after each shot (2.2 s); rockets are unlimited. A pull while loading is lost.
- Loading (`poseLauncher` in `game/viewModel.ts`, phases in `LOAD`): the right hand turns the
  launcher about its grip, muzzle left and a little down, so the left hand can reach the mouth;
  the left hand drops out of sight, comes up with a rocket lined up in front of the mouth, pushes it
  in and goes back to its grip; then the launcher turns back. Every move is eased.
- A rocket leaves at 115 m/s and speeds up to 295 m/s, flies straight (no drop) to what the
  crosshair is on, and explodes on the first thing in its way: a person, a wall, a roof, the ground,
  the edge of the field. One that meets nothing is gone after 3 s. Children are not hit: it goes by
  them, as bullets do, and they run.
- Its trail is small puffs that shrink within a second, none near your eyes, so it does not block
  the view. Firing puffs smoke out of the back, which hurts nobody.

## What an explosion does

`blast/blastModule.ts`, numbers in `blast/settings.ts` (`settings.blast` in a city file).

At once: parts blown off any building within reach (radius 1.1 m, so also a wall right next to a
hit on the ground; [damage to buildings](buildings.md#damage-to-buildings)), with 30 bits of rubble
in their colours; a scorch on the ground; bushes within 3 m blown away; trees within 3 m felled,
crowns within 8 m set on fire, leaves off trees within 10 m ([plants](foliage.md#explosions));
the fireball, sparks, a ring of dust, a flash and the camera shake. A close blast can also
ignite a car. The session profile decides if that fire persists or causes a delayed explosion.
See [Car damage](cars.md#damage).

**The fireball** (`blast/fireball.ts`, `fireball` in the settings): 44 unlit balls of 80 faces
burst out of the surface that was hit (folded to its open side, leaning up), about a third slower,
bigger and hotter in the middle. They brake hard, swell, then climb and roll up, and each cools
along `PALETTE.heat` from white-hot through yellow, orange and red to soot, with a flicker. A
burnt-out ball goes on as a puff of black smoke two to three times its size that keeps rising
(buoyancy against drag) for 9–15 s. Eight burning bits fly out on arcs with a flame and a grey
trail of smoke, and spark where they land. From the spot a column of smoke rises for 1.2 s, thick
at first. The ring of dust is flat puffs that roll out about 7 m and settle. The flash is a bright
spike (0.18 s) plus the fire's glow fading over 1.6 s as it rises. Ported from the userscript
rocket launcher, in metres; its smoke was see-through, here nothing is, so a puff shrinks away.

Then a shockwave travels out at 25 m/s (slow on purpose, so you see it ripple) and reaches:

- **Windows** within 12.5 m: they shatter, with a quarter of a shot window's shards.
- **People**, by the rules in `people/damage.ts` (`blastEffect`):

| Distance | Adults |
|---|---|
| 0–1 m | blown to pieces |
| 1–3 m | two or three whole limbs torn off, dead, thrown |
| 3–5 m | half die and are thrown; the rest lose one limb part and crawl or run |
| 5–10 m | unhurt, panic |

A building between the blast and someone leaves only the panic. Children only ever panic. Bodies
already lying there are affected the same way. The player is never hurt.

- **Panic:** half run straight away from you, half any way. The unhurt stop after about 20 s and
  stand where they are (walkers do not go back to walking). The hurt behave as after a bullet.
- **Flying rubble** that is still fast hurts who it flies into, once: in the head it kills, else it
  counts as one body shot. Chunks of people and glass hurt nobody.
- **Camera shake** is on the drawn camera only, so your aim does not move.

## Bigger blasts

`BlastModule.explode({ …, scale })` (default 1) makes a blast bigger: people and glass reach, the hole
in buildings (radius and power), the player's blast range, the fireball (balls, speed, size, embers),
sparks, flash and shake all grow with it, and `onExplode` listeners get the scale (`CarsModule.blast`
scales its reach). The burning fuel station uses 1.7 for a pump and 5.5 for the tanks
([buildings](buildings.md#burning-fuel-station)).

## What stays

- **Chunks** of people (40 each; one face in the colour they wore, the others red and dark red) and
  **rubble** are `blast/scatter.ts`: no physics bodies, an arc worked out when thrown, then never
  touched again. One InstancedMesh per layer used as a ring: they stay until the limit is full,
  then the oldest make way. They receive shadows and cast none.
- Limits per detail level (low / medium / high / ultra): `maxRemains` 2,000 / 8,000 / 16,000 /
  30,000 chunks, `maxLimbs` 80 / 300 / 600 / 1,200, `maxDebris` 300 / 800 / 2,000 / 5,000 rubble,
  `maxMarks` scorches.
- Fire and smoke are `blast/particles.ts`: nothing is transparent, a puff swells and shrinks away
  (it can start at a share of its size, and be flattened). Capped by `maxParticles`: a quarter
  for fire, three quarters for smoke, a tenth for fireball balls. The flash is one light that is always in the scene (adding one later
  would rebuild every shader).

## Finding what is near

A blast does not look at the whole town. Each layer of the spatial index (`core/spatial.ts`, one
per world in `world.spatial`) answers "what is within r of this point", in list order: `people` (feet,
sorted into cells once a step), `cars` and `drivers` (moving), `bicycles` (moving), `buildings` (each
building's box, static) and `plants` (static). A blast asks for people, panes, plants, cars, drivers
and frames; a car running people over and the sound round the listener ask the same way. Each caller
keeps its own exact test, so the answer is the one a scan gives. With `?spatialCheck=1` every answer
is also compared with a scan, and `mc.snapshot().spatial.mismatches` counts what it missed (0 when it
works). The nuke keeps its scans: its reach is the whole town.

### Seeing the index

`&grid=1` (on by itself in the scenario `spatial-grid`) draws, on top of the 1 m grid, the borders of
the 32 m cells (`src/game/spatialView.ts`), the [active cells](#incidents) in orange, and on a label
per cell how many items each layer has there, for the cells round what you look at (9 × 9 from the
top view, 3 × 3 in first person). A building counts in every cell its box touches. It is page side
and only reads (`countCells`): it does not sort a layer or count a query, so looking changes nothing.
**G** hides it together with the 1 m grid.

`mc.snapshot().spatial.layers.<name>` has `items` (in the layer now), `queries` and `bins` (times
sorted into cells) since the start, and `step`: the queries and bins of the last simulation step
alone, without those of the page or of test calls between steps. Tests:
`tests/unit/spatial.test.ts`, `tests/e2e/spatialView.spec.ts`.

## Incidents

What is going on where, so the simulation wakes the town up round it (simulation LOD, phase 4 of
the [performance plan](plans/archive/PERFORMANCE-LOG.md)). One register per world,
`world.get('incidents')` (`src/incidents/registry.ts`, numbers in `incidents/settings.ts`, a city
file changes them under `settings.incidents`). It also holds the fires (their strength and the fire
engine reserved for them, see [Car damage](cars.md#damage)). Each incident has an id from one counter
(report order), a kind, the source that reported it, (x, z), a radius, and a start and an end in game
seconds (no end: its owner closes it).

| Kind | Reported by | Lasts |
|---|---|---|
| `fire` | every fire (`ignite`), and moves with a burning car | until it is out |
| `explosion` | `BlastModule.explode` (rockets, cars, fuel), the nuke; radius: the widest effect (panic or windows) × scale | while its wave is on the way or rubble flies, then `hold.explosion` |
| `shots` | the guns at the muzzle and where a bullet lands, the launcher, police officers | `hold.shots` after the last shot; shots from one gun within `join.shots` m are one incident |
| `crash` | a fleeing car that runs someone over | `hold.crash` |
| `service` | an emergency vehicle driving or leaving its bay with siren or lights on; it goes with the vehicle | until it parks or heads home with its lights off |
| `flee` | a fleeing car (shot at, or hurt by a blast); radius `radius.flee`, it goes with the car | until the flight is over or the car is gone |

At the end of each step a module added last (`incident-cells` in `Game.create`) drops what ran out
and marks the active cells: the 32 m cells of the spatial index (`SpatialCells`) that a circle round
the player (`playerRadius`) or round an incident touches, plus the cell each one is in. Readers ask
`active(x, z)` or `activeCells()` during the next step, so the answer does not depend on the order of
the modules. `Game.create` settles once after the scenario's setup, so the first step has them too.

**Levels (simulation LOD).** From the active cells `settle` grades every cell (`levels` in the
settings): level 0 (full) the active cells, level 1 (edge) every cell within `ring` (1) cell of
one, diagonals too, level 2 (far) the rest. Never the camera, the detail level or real time: in the
top view the far town is still far. An agent takes the level of its own place (`level(x, z)`, what
held at the end of the last step) and acts every so many steps by it, the agents in turn by a fixed
phase of their own, each turn covering the simulation time since its last (`incidents/rhythm.ts`).
Something reported far away is level 0 from the step after the report on; in its own step it works
on its targets directly. Who uses it: the walkers (`stepEvery`, [Walkers](walkers.md)) and the
drivers (`decideEvery`: they decide less often but drive every step, [Cars](cars.md#cars-in-a-town)),
and the Rapier bodies of driving cars and bicycle frames (off on level 2; every report switches on
those within its reach at once, `onReport`); walkers only have a body within 12 m of you or once hit ([Walkers](walkers.md)), whatever the level. `levels.on: false` or `&simLod=0`: every cell is
level 0, everyone acts every step, bit for bit as without LOD.

**Checking the rules.** `&simLodCheck=1` (`incidents/lodCheck.ts`, counts in `World.lodAudit` and
`mc.snapshot().lod.check`) checks every step that no two cars on a segment overlap, that no car
stands over someone on a zebra, that nothing in a moving spatial layer moved further than its
`slack` (a teleport the owner reports with `invalidate()` does not count), that no agent went
longer without a turn than its coarsest period (`late`: walkers and drivers), and that every
always-full driver decided (`full`). Fleeing cars and those passing or
overtaking are exempt: they do that on purpose. The golden runs (LOD on and off) and
`tests/e2e/lod.spec.ts` require 0.

`mc.snapshot().incidents` has the list, the active cells and the edge cells, `mc.snapshot().lod`
the cells and walker groups per level, `mc.lod(x, z)` one cell's level. The golden runs have the
incidents and the levels in their hash: they change what the town does. Tests:
`tests/unit/incidents.test.ts`, `tests/unit/rhythm.test.ts`, `tests/e2e/incidents.spec.ts`,
`tests/e2e/lod.spec.ts` (scenarios `lod-edge`, `lod-wake`, `lod-flee`).

## Speed

Measured on a laptop's integrated AMD Radeon in headless Chromium, `town-crowd`, medium, waiting
for the graphics card:

- A hole in a building costs 3 to 20 ms of one step, the first one about 30 ms.
- With every limit full after 1,000 explosions a frame took 9.1 ms against 8.6 ms before on
  medium (8,000 chunks, 800 rubble, 300 limbs), and 10.4 ms against 9.9 ms on ultra (30,000,
  5,000, 1,200).
- A thousand explosions in one step is far beyond play and takes about a third of a second.

## Not built

Sound, fire spreading from plant to plant or to buildings. (The nuke, a much bigger blast with
its own shockwave and cloud, is in [The nuke](nuke.md).)

## Tests

`mc.weapon('launcher')`, `mc.aim`, `mc.fire()`, `mc.blast(x, y, z, normal?)` (an explosion without a
rocket), then step. `snapshot()` has `weapon`, `launcher` and `blast`; `mc.target(id).gone`.
Scenario `rocket-range`; `tests/e2e/rocket.spec.ts`, `tests/unit/blast.test.ts`.
