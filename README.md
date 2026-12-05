# Mayhem City

A low-poly city sandbox where everything can be destroyed, built step by step. three.js for
graphics, Rapier for physics, TypeScript, Vite. It will take over the features of the
[Savings City – After Dark](https://github.com/Pixelfest/savings-city-after-dark) userscripts,
built into the game itself.

## Run

```bash
npm install
npx playwright install chromium   # once, for the browser tests
npm run dev                        # http://localhost:5173
```

URL options: `?scenario=empty&seed=7&detail=low&view=fps&projection=ortho&paused=1`. `&perf=1`
opens the timing overlay (also the **I** key): where each frame's time goes, per module, see
[Frame rate](docs/game.md#frame-rate-and-the-timing-overlay).

**People:** towns with buildings have people walking about: along the sidewalks, across zebra
crossings (now and then mid-block), standing still, in at front doors and out of others; children
only with an adult. `&people=4` is the number per lot (1 to 10, default 4, `0` for none).
`&cars=1` is the number of cars per lot (0 to 4, default 1): about a third drive, the rest park.
`&parts=2` breaks buildings into twice as many (smaller) parts when they are hit (0.25 to 4,
default 1; see [Damage to buildings](docs/buildings.md#damage-to-buildings)).
`&style=house-vakwerk` builds every building of that style's type in that style, each a version of
its own (the styles are in `src/buildings/styles.ts`; see [Styles](docs/buildings.md#styles)).

**A new city:** the scenario picker's "New city" form takes a seed, a number of lots (20–1200) and
the number of people per lot, and opens a generated town with buildings, in first person ("Walk around") or from above. It
opens `?scenario=town-buildings&seed=<seed>&lots=<lots>&people=<n>&view=fps`, which you can also type.

**Scenario picker:** `http://localhost:5173/scenarios.html` (also the "Scenarios" link in the
game). Scenarios: `empty`, `shooting-range`, `rocket-range` (people at set distances from a marked spot,
and buildings to break up and bring down), `wounds`, `deaths`, `man-styles`, `woman-styles`, `neutral-styles`, `boy-styles`,
`girl-styles`, `child-styles`, `hair-and-hats`, `town-voronoi` (a generated old town with streets
and about 100 lots, no buildings; `&seed=2` gives another), `town-buildings` (a town of about 200
lots with buildings, gardens, car parks, street trees, people and cars; `&seed=`, `&lots=`, `&people=`, `&cars=`),
`town-people` (a small town to watch the walkers in), `town-crowd` (the
same town with 4000 people on its sidewalks, a speed check), `building-types`
(one of each building type side by side, to shoot at), `building-styles` (ten houses of Limburg
and North Brabant, ten apartment buildings and ten offices, each in its own style and labelled;
`&seed=2` draws other versions, `&style=house-langgevel` a whole row of one style), `foliage` (the trees and bushes),
`car-styles` (the car options: five saloons, five MPVs, four pickups, three vans),
`town-traffic` (a small town with cars driving and parked; `&cars=`), `junction` (four cars at a
crossroads at once), `zebra` (a car stops for you on a zebra crossing), `car-damage` (shoot a
car and it flees, running down people in its lane; rocket the parked ones into pieces),
`nuke` (the 200-lot town from above with the nuke panel open), `nuke-small` (a 40-lot town for it),
`crowd-300`, `crowd-600`, `crowd-4000`.
`&personStyle=` gives everyone that model fits, you included: `classic`, `jointed`, `soft`,
`cartoon` (men), `casual`, `dress`, `sporty` (women), `hoodie`, `tunic`, `jacket` (neutral),
`boy-shorts`, `boy-cap`, `boy-sport`, `girl-dress`, `girl-ponytail`, `girl-dungarees`, `kid-bowl`,
`kid-hoodie`, `kid-beanie`.
`&lod=<metres>` sets how far away people are drawn as simple boxes (`0`: everyone, `10000`: nobody).

## Controls

| | |
|---|---|
| Always | **V** first person / top view · **P** pause · **.** one step while paused · **T** slow motion · **[ ]** slower / faster · **G** grid · **I** timing overlay · **H** help |
| Top view | WASD / arrows or drag: pan · double-click: go there in first person (on a building: to its front door, facing the street) · right-drag: rotate and tilt · wheel: zoom · Q / E: rotate · O: orthographic · F: find yourself · **N** or ☢ Nuke: the nuke panel |
| First person | click to capture the mouse, Esc to release it · WASD walk (5 m/s) · Shift run (12 m/s) · Space jump · left click shoot (hold it down with the AK) · right click reload · **1** pistol · **2** AK-47 · **3** rocket launcher · wheel next weapon |

**Bullets** fly at their real speed (375 m/s from the pistol, 715 m/s from the AK) and drop with
gravity; use slow motion (**T**) to see them.

**AK-47:** 30 rounds, fires every 0.1 s for as long as you hold the button (with the mouse
captured; otherwise one shot per click), and reloads in 2.5 s. The first shot goes where you aim;
held on, the shots spread more and more (up to 3°), and settle again 0.3 s after you let go.

**Damage:** a head shot kills, a shot in the neck takes the head off (and kills), two pistol
shots in the body kill, six hits from the AK kill wherever they land, and a hit arm, hand, leg or
foot is blown off. Without a leg part someone falls and crawls away; with an arm part gone or one body
shot they panic and run; with two parts gone they die. Children cannot be wounded; they run from
gunfire. A shot window shatters: glass sprays from the hole and the whole pane falls out at once onto the street, and jagged pieces stay in the frame; a shot wall keeps a mark. Walls and tree
trunks stop you; you walk through bushes.

**Rocket launcher:** one rocket in the tube, loaded again by itself in 3 s. It explodes on whatever
it meets: within 1 m people are blown to pieces, within 3 m they lose limbs and die, within 5 m
they are knocked down (some die, some lose a limb), and within 10 m they panic, half of them away
from you. Walls protect; children are never hurt. Windows within 5 m shatter, a hole is torn in a
wall or roof, and the pieces stay where they fall.

**Nuke** (top view): pick a yield (20 t to 8 kt, or Small / Medium / Large / Huge), press
*Choose target*, and rings follow the mouse: yellow is blown to dust, red leaves only stumps,
orange is how far buildings break. Click the ground to drop it; it goes off after 10 s (Cancel
stops it). A flash, and a shockwave that rolls out in four rings: the core is gone, then
buildings blow away as glowing dust, then leaving burning stumps, and further out
their tops are torn off as clouds of dust that are gone before they come down; what stands is
jagged, scorched chunks. Windows flash as they
break across the town, trees are blown apart, people are thrown about, the town ripples as the
wave passes, and a mushroom cloud rises. See [The nuke](docs/nuke.md).

The detail level (low / medium / high / ultra) is in the top right and is remembered. Every level
draws the same picture; a level changes how much debris and simulation there is, and how sharp
the picture and its shadows are.

## Test

```bash
npm run typecheck
npm test            # unit tests (vitest), no browser
npm run test:e2e    # browser tests (Playwright), starts its own dev server
npm run test:all    # all three
npm run perf        # step, crowd and nuke times (not part of test:all)
```

The browser tests' server runs beside `npm run dev`, on a port that differs per checkout. If that
port is taken, set `E2E_PORT`.

**Settings:** every number that describes the city (building mixes per zone, sizes, setbacks,
window spacing, colours, plant shapes and counts) is in a module's settings file
(`src/buildings/settings.ts`, `src/foliage/settings.ts`, `src/world/zones.ts`,
`src/world/roads/settings.ts`, `src/people/settings.ts`, `src/world/palette.ts`). A city file can change any of them with
`"settings": { "buildings": { ... }, "foliage": { ... }, "zones": { ... }, "people": { ... } }`.

Browser screenshots go to `test-results/`. How the code is put together, and the rules every
change follows, are in [CONTEXT.md](CONTEXT.md) and the pages in `docs/`.
