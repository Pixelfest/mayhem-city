# Guns and damage

The rocket launcher and what explosions do are in [explosions.md](explosions.md).

## Weapon pickups

Sandbox starts with empty hands. Approach the spinning pistol on the central square to equip it
with a full magazine. The grey rings around the other weapons turn gold once the pistol is owned.
Approaching a locked weapon displays “Find the pistol first”. After that, the AK-47 and the launcher
can be collected in either order. The pickup needs to be within reach, at about the player's floor
height, with a clear path between the player and the item. Weapon slots and the scroll wheel select
owned weapons, and the ammo HUD appears while holding one in first person.

`game/inventory.ts` defines policy for sandbox, test scenarios and the reserved mission profile.
Picking up the pistol in sandbox enables the nuke panel. Existing test scenarios start with all
three weapons and the nuke. The sandbox URL option `&cheats=1` starts with all weapons and settles
the pickups. `mc.snapshot().inventory`, `mc.snapshot().pickups` and `mc.pickup(id)` expose the state.
Try `?scenario=guns-square` for a fixed route past the AK-47, the pistol and the wall by the launcher.

The sandbox can also start with the three portable weapons from the menu. Finding the square's pistol pickup still unlocks the nuke with that switch enabled. For player damage and food pickups, see [Player health](game.md#player-health).

## Guns

Two guns, first person only: **1** a Beretta 92F (`pistol`), **2** an AK-47 (`rifle`); **3** is the
rocket launcher ([explosions](explosions.md)) and the wheel goes round the owned weapons.
`weapon/gun.ts` is one module per gun (trigger, aim, spread, bullets, hit puffs and ground marks;
ids `pistol` and `rifle`), with a `weapon/magazine.ts`; both are simulation. Their numbers are
`GUN_SETTINGS` in `weapon/settings.ts` (`settings.pistol` / `settings.rifle` in a city file):

| | Beretta 92F | AK-47 |
|---|---|---|
| Magazine | 15 | 30 |
| Between shots | 0.12 s | 0.1 s |
| Reload | 1.6 s | 2.5 s |
| Bullet | 375 m/s | 715 m/s |
| Fires | once per press | while held |
| Spread | none | 0° first, +0.4° a shot, at most 3° |

The last round starts a reload; right click starts one any time. `weapon/pistolModel.ts` and
`weapon/rifleModel.ts` (gun and hands, to scale) and `game/viewModel.ts` (pose, recoil, reload
animation: the AK rolls onto its side, the magazine drops and the left hand brings the next, and
works the charging handle after an empty one) only draw.

- **Holding the trigger:** `hold()` / `release()` (the mouse button with the mouse captured).
  An automatic fires every time it is ready while held; anything else fires once. A click without
  capture is one `pull()`, also for the AK (dragging looks around there). A reload stops nothing:
  held on, the AK fires again once it is loaded. Switching weapons lets go.
- **Spread:** the shot's direction is turned off the aim by up to `spread` degrees, drawn from the
  gun's seeded rng, so a run repeats. It grows with each shot and is back to 0 once
  `spread.recover` seconds pass without one. Recoil still only moves the gun you see.

- **Aim:** a ray from the eyes through the crosshair finds the point; the bullet flies from the
  muzzle (`PISTOL_MUZZLE` / `RIFLE_MUZZLE`, in camera space, where the view model's barrel is) to that point, with its
  start velocity raised to make up for the drop. Something between eye and muzzle is hit at once.
  Every cast leaves out your own body.
- **Bullets** are not rigid bodies: position and velocity with gravity, ray cast along each step so
  nothing is tunnelled through. The real round's speed (6 m a step from the pistol, 12 m from
  the AK; realism over seeing them, the user's choice). No air drag. A bullet stops at the first
  thing it hits, also from the AK.
- The shot happens in `afterPhysics` of the next step, from the gun's `pitch` (copied from the camera
  by `Game`) and the player's yaw. A bullet does not move in the step it is fired.
- **The view model** is a second scene and camera drawn after clearing depth, so it never clips
  into things. The renderer resets its draw counts once per frame, so they cover both passes.
- **Mouse:** with the pointer captured, buttons act on press. Where capture is refused, only a
  click without a drag counts (dragging looks around). The capturing click does nothing.
- `snapshot().pistol` and `snapshot().rifle` (rounds, reloading, shots, spread, bullets, hits).
  `hits` names the person (and `zone`), `ground`, `wall` (the invisible field
  edge), or what a module's resolver says (a building's id with `part` and `pane`, `tree`, a
  car's id with `part`). Destruction of other things adds a resolver (`GunModule.resolvers`, on
  both guns; it is told which gun fired). A resolver may move the hit to where the bullet really
  struck (`point`, `normal`), say it struck nothing (`nothing`), or leave the mark itself
  (`ownMark`: a car's holes move with it, see [Cars](cars.md#damage)). Marks lie flat on any surface.
- Tests: `mc.weapon('rifle')`, `mc.aim(facing, pitch)`, `mc.fire()` (one pull), `mc.hold()` /
  `mc.release()`, `mc.reload()`, then step. Scenario `shooting-range` has people at 5, 10, 20 and
  40 m. Rays only see bodies after the first step.

## Damage to people

A mounted cyclist uses the normal person hit zones and injury reporting. After damage is
applied, the bicycle module decides whether the cyclist falls or escapes. The bicycle frame
has its own surfaces and health. [Bicycles in traffic](cars.md#bicycles-in-traffic)

Defined once for every model. **Children (`boy`, `girl`, `child`) are never wounded**
(a deliberate limit, keep it): bullets are not tested against them, and gunfire nearby makes them
run, unharmed.

- `people/damage.ts` holds the rules (no three.js), the same for both guns:
  - the head kills; the **neck** takes the head off, which kills;
  - **damage points**: 6 kill. A pistol hit in the torso (with hips) is 3, so two kill; every AK
    hit is 1, wherever it lands, so six kill. Guns mix: a pistol torso hit and three from the AK
    kill. Rubble counts as the pistol;
  - a hit arm or leg part is blown off from there down; two parts off kill;
  - a leg part off means falling and crawling; an arm part off or a torso hit means panic and
    running.
- **The head off** (`anatomy.sever` with `neck`): every model hangs the head, face, hair and hat
  next to the `neck` mesh, so they are gathered into one piece at the top of the neck, which flies
  off like a limb (`gore.fling`, then the limb pile) and leaves a stump on the neck. The rig holds
  no head joint, so nothing needs unrigging. The neck is the real mesh (about 5 cm high), so
  neck shots are rare. A neck shot after the head is gone hits the stump: nothing more.
- `people/anatomy.ts` reads the zone from the rig joint a mesh hangs from, so a new model needs no
  damage code (only `hand*` and `shoe*` are found by name). The `neck` mesh is its own zone. Severing detaches that subtree, adds a `stump` mesh and swaps the rig's references to the joints
  that went for spare ones, so poses stop moving what came off. A unit test runs every
  adult model.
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
  check the crumple itself.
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
- The dead still lose limbs and heads to bullets; they only twitch otherwise.
- Tests: `mc.shoot(id, zone, side, gun)` (gun `pistol`, the default, or `rifle`) then step;
  `mc.target(id)` gives `condition`, `action`, `torsoHits`, `damage`, `lost`, `death`, `wounds`;
  `snapshot().gore` counts. Scenarios `wounds`, `deaths`.
