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
  sidewalk keeps about 1.3 m to walk; clear of junctions, doors and driveways). Trunks are thin
  (`trunkBase`, `trunkPerMetre`): a thick one took up the middle of the sidewalk.
  `maxTrees` / `maxBushes` cap them.
- **Drawing:** two InstancedMeshes per variant (near and far); `sync` (once per drawn frame, only
  when the camera moved) puts each plant in one or leaves it out when out of view (with room for
  its shadow). An empty mesh is hidden, since it still costs a draw call.
- **Physics:** tree trunks are fixed cylinders (you slide round them; bullets hit a `tree`);
  bushes have none.
- Scenario `foliage`: six trees, eight bushes, a man for size.
