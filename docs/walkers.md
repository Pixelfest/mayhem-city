# Walkers

`PedestriansModule` fills a town with people who walk about. They are ordinary people of the people
module (ids `walker-0`…), so drawing, bullets and damage work as for anyone else.

- **Who gets them:** a generated town with buildings (`town.buildings` not false), or a city file
  with its own `roads` and a `settings.people`. `perLot` (1 to 10, default 4, 0 for none) times the
  number of all lots. `town-crowd` turns them off, so it keeps measuring its 4000.
- **Where they are** (`crowdedSidewalks`, `crowd`): they start along the sidewalks, each drawing
  people by its length times the floor space (footprint × storeys) of the buildings with a door
  within `radius` (80 m), at least `least` (8%) of the busiest's per metre. Coming out, a door is
  drawn by its building's floor space too. So the offices and flats of the centre are busy and the
  suburbs quiet; a unit test checks the core has over three times the outskirts' walkers per metre.
- **Groups** (`groups.ts`): 5% of all walkers are children, each family one adult (30%: two) with 1
  to 3 of them; 5% of the other adults walk in pairs; the rest alone.
- **The walk network** (`network.ts`, no three.js): a walkway round every block and the town, 1.2 m
  in from the kerb (street trees stand at 0.55); the zebra crossings (`streetEnds` in `derive.ts`
  places both the paint and the crossing); a mid-block crossing on some long streets, and one where
  a block would otherwise be cut off; each building's front path; the paths into small parks; ways
  across park blocks and squares. Ways that would run through a tree trunk are left out. Not gardens
  or car parks.
- **Behaviour:** no route planning. Where ways meet one is drawn by `weights`, so the sidewalk is
  preferred. Only a leader walks the network; the others follow the leader's trail (so never through
  a wall), and the leader waits for stragglers. They stop now and then; after a while they take the
  next front door, vanish into it and later come out of another one. The same people come back, so
  the number outside stays about the same. Walking speed follows leg length at the shared cadence
  (a man 1.3 m/s, a child under 1), a group at its slowest.
- **On narrow ways** nobody goes further than `stray` from the middle (keeping right, walking
  beside someone and stepping aside add up otherwise), so no one ends up in a shopfront.
- **No pushing physics:** they step aside for each other, tree trunks and you (a flat grid of 2 m
  cells over the walk network, brought up to date every step with only those who moved or went
  indoors, and filled anew after anyone was hit). They only have a body (a
  kinematic capsule, `person.body`) within `bodyRange` of you: made when they come that close
  (`people.giveBody`), removed when they are not or go indoors (`dropBody`), because Rapier pays
  for every body each step, also for a disabled one (~0.2 µs). A dropped body is switched off at
  once and removed after the physics step, so queries later in that step still meet it. Whoever is
  hit or frightened gets a body where they stand and keeps it. A shot needs none: it hits the model
  (`people.cast`).
- **Far from you** a group steps less often (simulation LOD, phase 4 of the
  [performance plan](plans/archive/PERFORMANCE-LOG.md)): by the level of its leader's 32 m cell
  (`world.get('incidents').level`, see [Incidents](explosions.md#incidents)) it steps every
  `stepEvery` [1, 2, 8] simulation steps. Level 0 is round you (96 m) and round anything going on
  (a fire, a blast, shots, a crash, a service run): everyone there steps every step (60 a second).
  Level 1 is a ring of one cell round that, level 2 the rest. The groups take turns by their id
  (`(frame + id) mod period`, `incidents/rhythm.ts`), and a step covers the simulation time since
  the group's last one (once it walked in the step before, exactly `dt`). Far off a group moves
  about 0.17 m per step, 7.5 times a second; something that happens there makes it step every step
  from the next step on. `&simLod=0` (or `settings.incidents.levels.on: false`): every group every
  step. Indoors counts down every step, wherever.
- **Stepping aside** is worked out about every `avoidEvery` (3) simulation steps, the walkers in
  turn: 20 a second on level 0, 15 a second on level 1 (every 2nd of a group's steps), 7.5 a
  second on level 2 (each of them).
- **Indoors** is `person.away`: not drawn, not hit, not frightened. Code that loops over people
  must skip them where it matters.
- **Hit or frightened** people leave their group for good and `casualties.ts` takes over (it brings
  the body to the model first). Another adult takes the lead; children left without an adult stand
  where they are. Casualties are not replaced. Adults still ignore gunfire.
- **Traffic:** every leader asks `mayCross(way, person)` before stepping onto a crossing; the cars
  module answers (game.ts wires it): no while a car is too close to stop before it, else yes, and
  the crossing is then kept for them a moment so cars brake. Followers come after on the leader's
  trail without asking; cars stop for anyone on or right beside a zebra anyway ([Cars](cars.md)).
- Tests: `mc.walkers()` (with each group's `level` and the step of its last `turn`),
  `snapshot().pedestrians`, `snapshot().lod.walkers` (groups per level); scenarios `town-people`,
  `lod-edge`, `lod-wake`; `tests/e2e/lod.spec.ts`.

Measured with `npm run perf` in headless Chromium on this laptop (CPU time per simulation step):
800 walkers 2.4 to 2.9 ms, 2000 5 ms, 4000 13 to 16 ms (two runs); updating the boxes of far walkers costs about 2 ms a
frame at 4000. So 4000 walkers were tight at 60 fps.

**Made cheaper** (400 lots × 10, about 4000 walkers, same machine and run): 13 to 16 ms a step
down to about 6 ms. What it took, so later changes keep it:

- Each walker keeps its own `x`, `y`, `z` and `heading` (the model's position and `rotation.y`)
  and reads those. A person's model is large and lies far from the next one's in memory: reading
  it for thousands of people every step cost more than the arithmetic. The model is still written
  every step (other code reads it), and `rotation.y` only for a real turn (setting it also works
  out a quaternion). Groups and walkers are copied once after they are made, so they lie together.
- Neighbours come from flat typed arrays (`head`, `next`, `xs`, `zs`), not a map of lists, and the
  stepping-aside loop is written out (no closure per walker).
- Groups are only checked for someone hit after `casualties.taken` went up.
- `Math.hypot` and `atan2(sin, cos)` were replaced by a square root and a remainder: several
  times faster, and these run for everyone, every step.
- (Plan B, step 1c: 800 lots, `pedestrians.update` 2.24 to 1.54 ms.) The neighbour grid keeps each
  cell's walkers in group order (`rank`) and only moves those who moved since the last step
  (`dirty`), so the stepping aside adds them up in the same order as when it was filled anew. What
  the leader reads every step is kept on the group: the way from that end, worked out once per way
  and direction (`Leg`: start, direction, length, corners, where it crosses a road), the trail's last
  point, the group's pace, whether an adult leads it and where the leader stands. A walker keeps
  `away` and `adult` itself, so the person is not read for those. `spot`, `target` and `goal` write
  into reused objects rather than making new ones.

[Mission 01](game.md#mission-01) chooses a lone adult on public paths connected to the
player's starting area. This walker skips front-door routes and stays where they were hit
after an injury, so the player can still reach them.
