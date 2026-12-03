# Handgun and damage

The rocket launcher and what explosions do are in [explosions.md](explosions.md).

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
  `reactions.ts` and `deaths.ts`. Runners get a kinematic body and a character controller; the fallen have their
  collider disabled. `people/gore.ts` does blood (drops, splats, pools) and flying parts, capped. Pools are kept apart from splats so they last;
  trails and drips stop 25 s after the last wound.
## Dying

- **Five deaths** (`people/deaths.ts`): `plank`, `knees`, `spin`, `stagger`, `crumple`. Each is a
  row of key poses that only turns joints: no ragdolls or physics bodies, on purpose (the user's
  rule: a big event must not sink the frame rate), and the dead are not posed again.
- Whoever ends on a side (`spin`, `crumple`) lands first; then the top arm and leg drop over the
  body (`flop`), so nothing stays held out in the air.
- Which one: drawn from the casualties' seed out of `PEOPLE_SETTINGS.death.choose`, by what killed
  (head, torso, from the side, a limb). Hit from the front they fall back, from behind forwards.
  Someone already down only goes limp. Times, pace, stagger distance and looseness are settings;
  the pose shapes are code, like the other poses.
- With no room (a wall within reach of the fall) they crumple where they stand; this does not
  check the crumple itself. `classic` has no knees, so `knees` and `crumple` become `plank`.
- `casualties.preset` makes someone die one set way (scenario `deaths`).

## What a bullet shows

- A **red burst** at the wound (`gore.burst`, capped by `maxParticles`), a **jolt** of the body in
  the bullet's direction (also on the dead: they twitch), and **wound marks** where it goes in and,
  bigger, where it comes out (`anatomy.addWound`). Numbers: `PEOPLE_SETTINGS.impact`.
- Wound marks are small parts hanging from the joint that carries the part, so they move and come
  off with it. Rays go by them. At most `maxWounds` (detail level); the oldest go first. A limb
  that is blown off gets a stump instead.

## Drawing and tests

- Drawing: a hit person has `wounded` set and is drawn in full at any distance; raise
  `revision` after re-posing, and call `batches.refit` after adding or removing meshes.
- Severed parts fly as their own meshes (`gore.ts`); once landed their parts move into shared
  InstancedMeshes (`people/limbPile.ts`), at most `DETAIL.maxLimbs`.
- Not done: bystanders do not react to gunfire (children aside), runners pass nobody a message, nobody bleeds
  out, and the blood on the ground and flying parts do not follow the detail level yet.
- Tests: `mc.shoot(id, zone, side)` then step; `mc.target(id)` gives `condition`, `action`,
  `torsoHits`, `lost`, `death`, `wounds`; `snapshot().gore` counts. Scenarios `wounds`, `deaths`.
