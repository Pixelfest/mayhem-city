# Rocket launcher and explosions

## Launcher

An RPG-7, first person only; **2** takes it, **1** the pistol, the wheel the other one.
`weapon/launcher.ts` is the simulation (one rocket in the tube, the rockets in the air),
`weapon/launcherModel.ts` and `game/viewModel.ts` only draw. Numbers: `weapon/settings.ts`.

- It loads itself after each shot (3 s); rockets are unlimited. A pull while loading is lost.
- A rocket leaves at 115 m/s and speeds up to 295 m/s, flies straight (no drop) to what the
  crosshair is on, and explodes on the first thing in its way: a person, a wall, a roof, the ground,
  the edge of the field. One that meets nothing is gone after 3 s. Children are not hit: it goes by
  them, as bullets do, and they run.
- Its trail is small puffs that shrink within a second, none near your eyes, so it does not block
  the view. Firing puffs smoke out of the back, which hurts nobody.

## What an explosion does

`blast/blastModule.ts`, numbers in `blast/settings.ts` (`settings.blast` in a city file).

At once: the hole in the building that was hit, or in a wall within 1.5 m of a hit on the ground
([holes](buildings.md)); a scorch on the ground; bushes within 3 m blown away; leaves off trees
within 5 m; fire, sparks, smoke rising 10–20 m, a ring of dust, a flash and the camera shake.

Then a shockwave travels out at 25 m/s (slow on purpose, so you see it ripple) and reaches:

- **Windows** within 5 m: they shatter, with a quarter of a shot window's shards.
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

## What stays

- **Chunks** of people (40 each; one face in the colour they wore, the others red and dark red) and
  **rubble** are `blast/scatter.ts`: no physics bodies, an arc worked out when thrown, then never
  touched again. One InstancedMesh per layer used as a ring: they stay until the limit is full,
  then the oldest make way. They receive shadows and cast none.
- Limits per detail level (low / medium / high / ultra): `maxRemains` 2,000 / 8,000 / 16,000 /
  30,000 chunks, `maxLimbs` 80 / 300 / 600 / 1,200, `maxDebris` 300 / 800 / 2,000 / 5,000 rubble,
  `maxMarks` scorches.
- Fire and smoke are `blast/particles.ts`: nothing is transparent, a puff swells and shrinks away.
  Capped by `maxParticles`. The flash is one light that is always in the scene (adding one later
  would rebuild every shader).

## Speed

Measured on a laptop's integrated AMD Radeon in headless Chromium, `town-crowd`, medium, waiting
for the graphics card:

- A hole in a building costs 3 to 20 ms of one step, the first one about 30 ms.
- With every limit full after 1,000 explosions a frame took 9.1 ms against 8.6 ms before on
  medium (8,000 chunks, 800 rubble, 300 limbs), and 10.4 ms against 9.9 ms on ultra (30,000,
  5,000, 1,200).
- A thousand explosions in one step is far beyond play and takes about a third of a second.

## Not built

Sound, holes you can pass through, collapsing buildings, felling trees.

## Tests

`mc.weapon('launcher')`, `mc.aim`, `mc.fire()`, `mc.blast(x, y, z, normal?)` (an explosion without a
rocket), then step. `snapshot()` has `weapon`, `launcher` and `blast`; `mc.target(id).gone`.
Scenario `rocket-range`; `tests/e2e/rocket.spec.ts`, `tests/unit/blast.test.ts`.
