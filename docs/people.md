# People

## People, kinds and poses

A person is a look (`look.ts`: `randomLook(rng, kind, style)`, proportions in `personDims`) built
into a model by `buildPerson(look, pose)` (`personModel.ts`).

- **Kind:** `male`, `female`, `neutral` (adult), `boy`, `girl` and `child` (the neutral child).
  Heights: a normal man is 1.80 m, so male 1.66–1.94, female 1.5–1.82, neutral 1.58–1.88, all
  children 1.05–1.35. The height is the first thing drawn from the seed, so with one seed the neutral
  adult is always between the woman and the man.
- **Style:** the model. `classic` is the first all-box one (fits every kind; its woman and girl wear
  a skirt). The others have knees and elbows and share one skeleton, so a style only decides which
  shapes hang from it. `STYLE_KIND` says which kind each style is for, `DEFAULT_STYLE` what a person
  wears unnamed (both in `core/city.ts`).

  | Kind | Styles | Default (chosen) | File |
  |---|---|---|---|
  | male | `jointed` (A), `soft` (B), `cartoon` (C) | `jointed`, you included | `styles.ts` |
  | female | `casual`, `dress`, `sporty` | `casual` | `women.ts` |
  | neutral | `hoodie`, `tunic`, `jacket` | `tunic` | `others.ts` |
  | boy | `boy-shorts`, `boy-cap`, `boy-sport` | `boy-shorts` | `others.ts` |
  | girl | `girl-dress`, `girl-ponytail`, `girl-dungarees` | `girl-dress` | `others.ts` |
  | child | `kid-bowl`, `kid-hoodie`, `kid-beanie` | `kid-bowl` | `others.ts` |

- **Man A** (`jointed`): box head with no ears.
- **`casual`, the chosen woman**: trousers, short sleeves, a bob with a fringe, on man A's setup.
  No modeled bust, on purpose (the user had it removed).
- **The options in `others.ts`** are outfits (clothes and face) on the same skeleton; their
  proportions are in `look.ts`. Child styles must state child proportions (a style overrides the
  kind's), or they come out as small adults.
- Long skirts and tunics would be pierced by the legs, so hems are short or flared and walk with
  shorter steps.
- **Hair and hats are an option, never part of the model** (the user's rule: they must have no
  impact on how models are used or destroyed). Each kind has a list (`HAIR_FOR` in `core/city.ts`);
  one is drawn from the seed unless the city file sets `hair`. Builders are in `people/hair.ts`, and
  everything they make hangs in one group named `headgear` beside the head. Rig, body parts, height,
  capsule and walk are identical whichever it is (`tests/unit/hair.test.ts`). Nothing may depend on
  a particular hair part; destruction takes the whole group with the head. The round-headed
  `classic`, `soft` and `cartoon` only have four shapes (`roundHeadHair`). Keep a few variants for
  every kind.
- **Faces are textures** (`face.ts`): 8×8 pixel art, no filtering, no modeled eyes, nose or
  mouth. One 16×8 image holds the face and a plain white half; the head's UVs show the face on the
  front and white elsewhere, so a head stays **one material and one draw call**, shared per face
  and skin colour. Don't give a face its own material on one side of a box: three.js then draws
  the box six times. Redraw a face by editing `FACES`.
- **Parts** are separate named meshes (`head`, `torso`, `legL`, `shinL`, `armL`, `forearmL`…) so
  they can later come apart. Geometries are shared unit shapes that are only scaled (`parts.ts`).
- **Pose and walking** (`walk.ts`): every style has the same rig (`userData.rig`), `applyWalk`
  moves it and `GAITS` says how much per style. The body bobs on an inner `body` group, so a
  person's position never changes. `PeopleModule.update` advances walking people on the
  simulation clock (people with the same `seed` walk in step); the player's legs follow how far
  you really moved.
- A city file person can set `kind`, `pose`, `style` and `hair` (defaults `male`, `standing`, and
  `DEFAULT_STYLE` for the kind). Walking people walk on the spot. `?personStyle=` gives everyone
  the style fits (you included) that style.

Parts per model (seed 2426 / 29129): man classic 14 meshes / 184 triangles, jointed 22 / 264, soft
24 / 1336, cartoon 25 / 964; woman casual 22 / 264, dress 24 / 288, sporty 23 / 276. Parts are not
draw calls (see below). Thinner people get a thinner capsule (`personCapsule`).

## Drawing many people

The model (`person.mesh`: rig and named parts) is the source of truth and is **not in the scene**.
`people/batches.ts` draws everyone, once per rendered frame (`Game.render`), in one of three levels:

- **Full** (near): every part gets a slot in an `InstancedMesh` shared by all parts with the same
  geometry and face texture; each instance has its own matrix and colour. A few dozen batches for
  any number of people.
- **Simple** (beyond `DETAIL[level].peopleDetailDistance` from the camera, or `?lod=<metres>`): 7–8
  plain boxes per person (`farModel.ts`) in one more `InstancedMesh`. The vertex shader swings arms
  and legs from one shared stride (`swing.ts`), in the shadow pass too. They are written when someone
  appears, turns or changes pose; someone who only moved on has theirs shifted.
- **Hidden** (outside the camera's view, with 2 m to spare for their shadow): no instances at all.

Anything that changes the camera for a frame (near and far planes, in `renderer.prepare`) must run
before this, or the view test uses the previous planes.

Someone blown to pieces has `gone` set: not drawn, not hit, not frightened, for good (`away` is
only for being indoors).

**Levels are about drawing only** (the user's concern: explosions and the like reach people nobody
sees). Positions, capsules, walk phase and snapshots never depend on the camera. But a model that
is not drawn in full has not been posed, so code that acts on people must:

1. get the model with `people.posed(person)` (poses and updates matrices) before reading parts, and
2. call `people.batches.redraw(person)` after moving, turning or re-posing it, or it may keep being
   drawn as it was (far people and walking ones follow by themselves). Boxes only turn about the upright axis: something thrown or broken should
   leave `batches` and get real meshes.

Also:

- The simulation only advances `phase` (and `people.stride`, the same step). Full walkers are posed
  by `batches`, and so is anyone whose `revision` went up (hit, falling, running): only joints are
  recomputed, so a part's own `matrixWorld` is stale until `posed`. So `revision` covers joints and
  the person's place; a part that changed needs `batches.refit` or `redraw`.
- A new part needs no registration: any mesh in a model is picked up. A part's colour is its
  material's colour; its material otherwise (only the face map) comes from the batch.
- `swing.ts` patches two lines of three.js shader chunks; a unit test fails if an update moves them.
- Standing people have **fixed** physics bodies (thousands of movable ones cost milliseconds a step
  even at rest). Change the body's type for anyone who starts moving.
- `mc.drawing()` gives `{ full, simple, hidden, drawCalls, triangles }`.
- The player is still ordinary meshes.

Measured with 4000 people on an RTX 3070 laptop (medium, 1073×709). Live loop in headless
Chromium on that GPU: 60 fps (its cap) at the opening view, zoomed in and zoomed out. Timed with
the CPU made to wait for the GPU after every frame (which is stricter than live, where they
overlap): zoomed in 19–26 ms (about 600 full), zoomed out 12–18 ms, whole crowd in view 13 ms,
everyone in full 50 ms, `crowd-600` 7–9 ms; zoomed in with a 30 m switch distance, 15–16 ms. The
desktop app pane gave 17–25 fps, but only 17 with the people hidden too, so it is not a good judge.
What costs most zoomed in is posing and drawing the full people. Next levers: a shorter switch
distance, or walking full people on the graphics card too (joint chains, far more work than boxes).

Many dying at once, `crowd-4000` from far above on the same laptop (medium, 1280×720, waiting for
the graphics card): 6–7 ms a frame before; while they fall about 20 ms with 1000 and 43 ms with
3000, most of it processor time spent re-posing and copying them; 9–11 ms once they lie still.

**Timing the drawing:** `gl.finish()` does not wait for the frame in headless Chromium with software
rendering. A loop of `mc.render()` timed that way looks very fast while frames pile up, and the first call that must wait
(a new shader being compiled, say) is then charged for all of them: this once looked like 97 ms a
frame while 150 people fell in headless (software) rendering. Read one pixel (`gl.readPixels`) after
each frame to wait for real, and judge speed on a real graphics card.

## Test targets

Every person in the city file has an `id`, and tests find them by that id, never by index:

- `mc.targets()` lists the ids in city-file order.
- `mc.target(id)` returns that person now: `{ id, kind, pose, style, x, y, z, facing, height }`. It
  throws for an unknown id, so a typo fails the test instead of passing silently.
- `mc.joints(id)` returns their joint angles and bob, to check the walk.

The `man-styles` scenario shows the four man models side by side with name labels:
`man-<style>-standing` faces you and `man-<style>-walking` is side-on, all with the same seed.
`woman-styles` is the same for `woman-<option>-…`, with man A (`man-standing`, `man-walking`) for
size. `neutral-styles`, `boy-styles`, `girl-styles` and `child-styles` show `man-standing` and
`woman-standing` for size, then three options each: `neutral-<hoodie|tunic|jacket>-…`,
`boy-<option>-…`, `girl-<option>-…`, `kid-<option>-…` (`-standing` / `-walking`). `crowd-300` and `crowd-600` are 75% adults and 25% children, genders equal (`man-1`, `woman-1`,
`neutral-1`, `boy-1`, `girl-1`, `child-1`…), everyone in the default style, about half walking. `crowd-4000` (4008 people) is the same at the
size the game aims for.
`hair-and-hats` shows each chosen model in every hair and hat (`<kind>-<hair>`).

In the `empty` scenario (`public/cities/empty.json`) the six targets are on a row 6 m north of
you, facing you, in the same order as the list: `man-standing` (0, -6), `man-walking` (1.5, -6),
`woman-standing` (-4, -6), `woman-walking` (-5.5, -6), `child-standing` (4, -6),
`child-walking` (5.5, -6). The player starts at (0, 0) facing north, so the walk test bumps into
`man-standing` first.
