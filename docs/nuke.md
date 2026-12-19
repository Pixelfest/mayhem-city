# The nuke

A bomb dropped from the top view: a flash, a shockwave that rolls out over the town, and a
mushroom cloud. Code in `src/nuke/`:
- `settings.ts`
- `effects.ts`: radii and timing, pure
- `shapes.ts`: cutting a building's triangles, pure
- `bits.ts`: what flies, on the graphics card
- `cloud.ts`
- `nukeModule.ts`

The panel is in `src/game/nukePanel.ts` and the ripple in `src/game/shockRipple.ts`.

## The panel

In sandbox, finding the pistol unlocks the nuke. In top view the **☢ Nuke** button at the bottom right or **N** opens the panel.

- **Yield.** A slider picks it, from 20 t to 8 kt (on a log scale), or a preset: Small 50 t,
  Medium 500 t, Large 2 kt, Huge 8 kt. Under it are the radii that yield gives.
- **Choose target.** Rings follow the mouse on the ground and show through buildings:
  - yellow: blown to dust;
  - red: only stumps left;
  - orange: how far buildings are cut down.

  A click on the ground drops the bomb, and Esc stops choosing.
- **Countdown.** It runs 10 s of game time and shows at the top with a **Cancel** button. The
  rings stay on the target until it goes off.

## Sizes and rings

The radii grow with the cube root of the yield, like a real bomb's, but at about a fifth of the
size, so the biggest bomb reaches across most of a 200-lot town (radius about 260 m). For 1 kt:

| Radius | 1 kt | What happens within it |
|---|---|---|
| vaporise | 14 m | 1. Nothing is left: buildings, people and cars are gone |
| blow | 26 m | 2. Buildings are blown away as dust: motes in their colours, flying outward |
| flatten | 44 m | 3. Solid stumps of about 0.5 m are left, burning; everything above blows outward as a cloud of dust that is gone before it comes down; every tree goes |
| edge | 110 m | 4. Buildings are cut down: less of each stands the closer it is, as jagged, scorched chunks; what was above blows outward as dust, its windows as glass dust |
| glass | 1.5 × edge | Windows break |
| panic | 1.8 × edge | People run away from it |

`effects.ts` works these out (pure: `nukeEffects`, `front` and `arrival` (when the wave gets
somewhere), `standingShare`, `throwSpeed`, `bitSpeed`, `scorchAt`, `jag`).

## What happens

Freestanding civic sculptures lose their fixtures and colliders when the wave reaches them within
the flatten radius. Those outside the vaporise radius leave debris. Cutting down or stripping the
town hall or library removes its attached civic fixtures with the shell. [Public sites](buildings.md#public-sites)

1. **The flash.** The screen goes white and fades. The scene's light is several times brighter
   for a moment, then glows a little for a few seconds. The view shakes.
2. **The shockwave** runs out from ground zero.
   - **Speed.** It starts fast and slows down, reaches the edge in 1.2–5 s, then goes on (at least
     40 m/s) to the glass radius.
   - **Seen.** It ripples through the picture (see below), and windows light up as they break,
     a ring of glints running out across the town. A wide ring of smoke follows `ring.lag` m (∛kt) behind the front, so the ripple
     runs ahead of it. The ring stops at `ring.reach` (70 %) of the edge radius, then fans out:
     each lump goes on outward at its own pace, lifts a little and shrinks to nothing in
     `ring.fan` s (2.2).
   - **Reach.** Everything is reached when the front passes it:
   - **Buildings: solid chunks stay, the rest is dust, nothing collides.** What each building
     turns into is worked out during the countdown (`workOut`) and happens a little before the
     wave reaches its middle:
     - ring 1: gone (`BuildingsModule.strip`);
     - ring 2: motes sampled over its surface, in its colours;
     - ring 3: its parts (closed solids, the same as a rocket breaks it into, see
       [buildings](buildings.md)) are cut at about 0.5 m; the darkened chunks below stay, flames
       rise from them for 25–45 s, everything above becomes dust;
     - ring 4: the same, cut at `standingShare` × its height plus a jag
       (`BuildingsModule.cutDown`): scorched chunks stay and still stand in the way up to the
       lowest point of the cut; what is above becomes dust, and its windows up there glass dust.

     Each part stays whole below the cut, goes whole above it, or is cut through with a plane
     that leans up to `dust.lean` its own way and closed again with a lid of broken concrete
     (`cutSolid`): the ruin is a jagged heap of solid chunks, not a flat cut wall. Dust is motes
     sampled over the surface of what goes (`dust.per` m² each, at most `dust.most` ×
     `blastDetail` a building). Each mote waits where it was until the wave reaches *its own*
     distance, so a building looks whole until the front goes through it and its near side goes
     first. Then it blows outward (fast near ground zero, slower to the edge, a little up and to
     the side), glows as it cools and shrinks away: in 1.5–3.5 s, but always before it could
     come down to the ground (`dustLife`). What stands (stumps and ruins) is drawn by
     `ruins.ts`, in square cells of the town (`ruinCell`, 64 m) with a mesh each, so cells out of
     view or out of the sun's shadow map are not drawn. A chunk that stays whole leaves out its
     faces against a neighbour of the same plate that stays whole too (`withoutFaces`): they are
     inside the ruin and never seen, about half its triangles.
   - **People:** adults within the vaporise radius are gone. Out to the knockdown radius, adults
     are torn apart (within the flatten radius) or knocked down, a few per step. Everyone else
     within the panic radius, children included, runs away from it.
   - **Windows** break out to the glass radius (beyond ring 3); the first few per step throw shards.
   - **Trees** are felled within the flatten radius and blown apart as dust; crowns catch fire
     further out.
   - **Cars** are vaporised (hidden, with no collider) or burnt out (dark, and they no longer drive).
     Either result clears an active car fire and its explosion fuse.
3. **The cloud.** First a fireball, which cools from white through orange into smoke. Then a
   stem, a cap rolling outward, and a dust skirt round its foot, rising for about 9 s. It stays
   for 20 s, then lifts off with the wind and thins out. Its height is 1.3 × the edge radius, at
   most 300 m. Hot lumps glow and are unlit; cooled lumps are lit smoke that casts shadows.

A bomb can register up to eight fires on reachable surfaces of its surviving ruins,
with at most one source per 12 m cell. Those sources stay after the dust settles. The
stumps' other flames are visual effects. Vaporising or reshaping a ruin clears its
previous source.

There can be at most two bombs at once (`most`); a newer one pushes out the oldest.

## Bits on the graphics card

`bits.ts` keeps two ring buffers:
- **motes:** instanced lit cubes, blown along, shrinking away (all the dust);
- **flames:** instanced unlit cubes.

Each bit is written once: where it starts, its velocity, when it goes, its life, size and spin.
The vertex shader works out where it is from one uniform, the simulation time. So bits cost
nothing per frame on the processor, pause and slow motion work for free, and the same steps draw
the same thing. They do not collide and cast no shadows (they receive them); they shrink away
rather than fade, so nothing has to be sorted.

How many there can be is the detail level's `blastBits` (motes, flames a share of it); how much
dust a building makes, `blastDetail`. A bomb's dust is all in the air at about the same time, so
at the flash it works out how much it plans (what is worked out, the rest guessed from each
building's size and the windows in reach). When that does not fit in `room` (90 %) of the buffer,
only that share of each building's motes is written (`dustShare` in the snapshot), each bigger by
1/√(share × `blastDetail`) (0.6 to 3 times): the cloud covers about as much on every level, low
just has fewer, bigger motes, and no mote is written over while it flies. When a buffer is full
anyway, the oldest go
first. Everything written in a step goes to the graphics card at once at the end of it
(`upload`), and one empty bit of each kind is drawn with the first frame so the shaders are compiled with the town
(then hidden until something is written: no draw calls while there is no bomb). Once every mote
(or flame) written is gone, its buffer is emptied and hidden again, so the town after a bomb
costs nothing here; `bits.motes` in the snapshot is then 0.

Ruins have no colliders of their own: `cutDown` leaves the building's footprint as colliders up
to the lowest point of its cut (at least `ruinLeast`); stumps have none.

## The ripple

`shockRipple.ts`: while a wave runs out to the glass radius, the picture is drawn into a render
target first, with its depth (with ambient occlusion: into the same target, using its depth).
One pass over the screen then works out from the depth where each pixel is in the world. Within
a band round the front, it shows what lies a little further in or out and higher or lower,
`ripple.push` × ∛kt m (4), in a short wave packet `ripple.width` × ∛kt m wide (12), a little
lighter. On its way out it dies down: pushed and lit as (1 − u)^`fade` (u from 0 at ground zero to
1 at the glass radius), its band narrowing to `narrow` (35 %) of its width, so it fades away
rather than stopping. The
ground and everything on it ripples outward. The sky is left alone. The first frame draws it
once out of sight, so its shader is ready.

## Speed

- **The countdown is used.** When the bomb is dropped, the buildings of rings 3 and 4 are handed
  to the fracture workers (`BuildingsModule.prepareParts`: one Web Worker per spare core, at most
  four), nearest first. Each step a few buildings (`readyPerStep`) whose parts are made are worked
  out (`workOut`, from its parts; ring 2 from its triangles, `BuildingsModule.triangles`), nearest
  first; this goes on during the wave for those not reached yet. The parts are read with
  `BuildingsModule.parts` (the building is not marked as broken up, so a rocket can still break it
  up if the countdown is stopped). Room in the ruins' cells is made meanwhile (`Ruins.plan`,
  for each building worked out), so their buffers do not grow during the wave. The building stays whole
  meanwhile; if something hits it before, it is worked out again then. This uses the bomb's own
  random numbers, by building id, so the result is the same with or without a countdown. Without
  one (`mc.nuke(x, z, kt, 0)`) the parts are made on the spot as the wave arrives (slow steps).
- **As the wave nears a building** (`spare` m before its middle) it leaves the town's meshes,
  which only folds its triangles away (see [buildings](buildings.md)), and its bits are written:
  spread over the steps the wave takes, at most `stripPerStep` and `perStep` a step.
- `splitAt` and `triangles` write straight into typed arrays (a building of 5000 triangles:
  3 ms, where it was 95).
- **Measured** with `npm run perf` (`tests/perf/nuke.spec.ts`): 8 kt in the 200-lot `nuke`
  scenario at medium detail, headless:

  | | before | flat rubble | chunks and dust |
  |---|---|---|---|
  | countdown step, median / p90 / worst | 6 / 15 / 154 ms | 4 / 10 / 175 ms | 5 / 15 / 192 ms |
  | worst step of the flash | 99 ms | 50 ms | 26 ms |
  | wave step, median / p90 / worst | 51 / 88 / 261 ms | 24 / 33 / 72 ms | 24 / 54 / 146 ms |
  | physics (Rapier) in a wave step | 6.5 ms | about 1 ms | about 1.4 ms |
  | parts made by the workers / on the spot | | | 112 / 0 |

  "Before" broke the outer ring into parts with colliders and threw chunks on the processor;
  "flat rubble" cut each building's own triangles and threw them as triangles that landed. The
  worst countdown step is a big building worked out from its parts, or the ruins' buffers growing.
  What is left of a wave step is mostly people being thrown (`update people`, about 14 ms on
  average); the worst wave step (the harness prints it by part) is that too, about 125 ms of it. The ruins are more triangles to
  draw than flat cuts were (a 2 kt bomb in this town left about 1.1 million in one mesh, before
  the cells and the faces between chunks were left out; not measured since).
- **Building colliders have no body.** They used to share one fixed body; then adding or taking
  away any collider made Rapier move all of them in its broad phase that step (60–90 ms with a big
  bomb's broken buildings).

## Not built

The bomber that flies in, sound, fallout, fires that spread.

## Tests

- **Test API:** `mc.nuke(x, z, kt?, countdown?)` and `mc.cancelNuke()`. `snapshot().nuke` has:
  - `countdown`;
  - `cloud` (lumps drawn);
  - `bits` (motes and flames in the buffers, and motes written in all: more than the buffer
    holds means some were written over);
  - `ruins` (triangles left standing) and `ruinCells` (the meshes they are drawn in);
  - `last`: radii, `front`, `waveDone`, `dustShare`, and counts of buildings vaporised, blown, stumped and
    cut down (`broken`), people killed, hurt and panicked, cars and trees.

  `buildings.damage.vaporised` counts every building taken away whole, `damage.ruined` every one
  cut down.
- **Scenarios:** `nuke` (the 200-lot town from above, panel open; `&lots=40` for a small one).
- **Test files:** `tests/unit/nuke.test.ts` (radii, the wave, cutting, sampling, cutting solids and closing them, dust gone before the ground) and
  `tests/e2e/nuke.spec.ts`.
