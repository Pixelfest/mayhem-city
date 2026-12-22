# Foliage

The plant library (`src/foliage/`) is for the whole city, on lots and off them.

- **Species** (`species.ts`): `tree` (a tapered trunk forking into 2–3 branches, 4–7 leaf clusters
  of jittered low-poly balls, lighter greens on top; about 340 triangles near, 60 far) and `bush`
  (2–4 clusters, no trunk). Each species has a few shape variants (`variants`), made once from the
  seed; every plant is a variant turned, scaled and tinted. A new species: a builder in
  `species.ts`, its name in `PLANT_SPECIES` (`core/city.ts`), its numbers in `settings.ts`.
- **Planting:** `foliage.plant({ species, x, z, seed })`, from the city file (`plants`), from other
  modules added before foliage (`PlantSource.plantsWanted`: the lots), park blocks and street trees
  (core and inner ring, trunk 0.55 m in from the kerb in a 1 m square of soil, `pit`, so a 2 m
  sidewalk keeps about 1.3 m to walk; clear of junctions, doors, driveways and the whole way a
  service vehicle drives between its bay and the road, `publicSites.exitTreeRoom`). Trunks are thin
  (`trunkBase`, `trunkPerMetre`): a thick one took up the middle of the sidewalk.
  `maxTrees` / `maxBushes` cap them.
- **Drawing:** two InstancedMeshes per variant (near and far); `sync` (once per drawn frame, only
  when the camera moved) puts each plant in one or leaves it out when out of view (with room for
  its shadow). Plants are binned in chunks of `PLANT_CHUNK` (48 m), each with its standing plants'
  matrices and colours packed per variant. A chunk wholly out of view, or wholly in view and on one
  side of the detail distance, is settled at once (copied whole); only chunks on an edge are gone
  through plant by plant, and if every chunk is settled as before, nothing is written. A plant that
  burns or goes marks its chunk to be packed again. The result is the same as testing every plant
  (`tests/unit/foliage.test.ts`); `tests/perf/foliage.spec.ts` times it with a moving camera.
  An empty mesh is hidden, since it still costs a draw call. For the town-wide
  shadow there is one more InstancedMesh per shape with every standing plant (far shape, or
  charred wood), on the town shadow layer only, made again when a plant goes or burns out
  ([Sun and shadows](game.md#sun-and-shadows)).
- **Physics:** tree trunks are fixed cylinders (you slide round them; bullets hit a `tree`);
  bushes have none.
- Scenario `foliage`: six trees, eight bushes, a man for size.

## Explosions

What a blast does to plants is decided by distance (`settings.blast.plants`); how they come apart
and burn is the foliage's (`settings.foliage.burn`, `fell`). `blast` takes the plants within the
widest reach from the `plants` layer of the spatial index, then runs each of its four passes as before.

- **Felled** (trees within 3 m): `foliage/fell.ts` breaks the tree up. Its wood (trunk and
  branches) is cut by a Voronoi pattern in 3D round seeds up the trunk and in the crown; its crown
  becomes closed, lumpy clumps of leaves (cutting the hollow leaf clusters left open shells). The
  pieces go to the buildings' debris (`BuildingsModule.throwPiece`): thrown, the higher the
  harder, they fall, bounce and lie (wood along its length), crush whoever is under them, and stay
  within `DETAIL.maxWreckParts`. 260 loose leaves drift down from the crown and lie on the ground
  6–12 s. The trunk's collider goes.
- **Burning** (trees and bushes within 8 m): the crown chars (to 22% of its colour in 3 s) and
  shrinks to nothing in 10 s, with flames, smoke and glowing leaves from it, fewer as it burns
  down. A tree keeps its trunk and branches, charred (`Shape.bare`); a bush is gone. Drawn with two
  more InstancedMeshes per variant (bare wood, burning crown), refreshed every frame while
  something burns. Each burning crown contributes one source to `mc.snapshot().fire.sources`.
  Felling, removal and burnout clear that source. Fire does not spread.
- **Shaken** (trees within 10 m): some leaves blown off.
- `snapshot().foliage` has `felled`, `burning`, `burnt`; `mc.trees()` lists every tree. Test: in
  `tests/e2e/rocket.spec.ts`; `fellPieces` in `tests/unit/fracture.test.ts`.
