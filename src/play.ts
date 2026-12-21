import './style.css';
import { createTestApi } from './api/testApi';
import { JsonCitySource } from './core/citySource';
import { loadCheats, resolveGraphics } from './game/preferences';
import { TOWN_LOTS } from './core/roads';
import { isPerLot } from './people/settings';
import { Game } from './game/game';

/**
 * URL options:
 *   ?scenario=empty   which scenario (default: sandbox)
 *   &cheats=1         start sandbox with all weapons and the nuke unlocked
 *   &seed=7           override the city's random seed
 *   &detail=low       low | medium | high | ultra (otherwise the last choice, or medium)
 *   &view=fps         start in first person (or top)
 *   &projection=ortho start the top view orthographic
 *   &paused=1         start paused; drive it with window.mc (tests)
 *   &lod=60           draw people simple beyond this many metres (0: everyone; otherwise the
 *                     detail level decides)
 *   &lots=200         how many lots a generated town asks for (20 to 400; the scenario picker's
 *                     "New city" form sets this and the seed)
 *   &people=4         walkers per lot in a town (1 to 10; 0 for none)
 *   &cars=1           cars per lot in a town, every zone (0 to 4, fractions too; 0 for none)
 *   &parts=2          how finely buildings break when hit (0.25 to 4; 1 is normal, 2 twice the parts)
 *   &perf=1           show the timing overlay (the I key toggles it)
*   &spatialCheck=1   compare every spatial index answer with a scan; mismatches in mc.snapshot().spatial
 *   &simLod=0         simulation LOD off: everyone acts every step, near you or not (to compare)
 *   &simLodCheck=1    check the rules of simulation LOD every step; broken ones in mc.snapshot().lod
 *   &grid=1           show the spatial index: its cells, their counts and the active cells (G hides it)
 *   &sound=0          start with the sound off (the M key toggles it)
 *   &style=house-vakwerk  every building of that style's type in that style, each its own version
 *                     (styles in src/buildings/styles.ts)
 */
const params = new URLSearchParams(location.search);
const seedParam = params.get('seed');
const graphics = resolveGraphics(params.get('detail'));
const cheats = loadCheats();
const view = params.get('view');
const projection = params.get('projection');
const lod = params.get('lod');
const lots = Number(params.get('lots'));
const people = params.get('people');
const partsParam = Number(params.get('parts'));
const parts = params.get('parts') !== null && partsParam >= 0.25 && partsParam <= 4 ? partsParam : undefined;
const carsParam = params.get('cars');
const carsPerLot = carsParam !== null && Number(carsParam) >= 0 && Number(carsParam) <= 4 ? Number(carsParam) : undefined;
const perLot = people !== null && (people === '0' || isPerLot(Number(people))) ? Number(people) : undefined;

Game.create({
  canvas: document.querySelector<HTMLCanvasElement>('#view')!,
  hudRoot: document.querySelector<HTMLElement>('#hud')!,
  citySource: new JsonCitySource(),
  scenario: params.get('scenario') ?? 'sandbox',
  testLaunch: params.get('mode') === 'test',
  seed: seedParam !== null && Number.isFinite(Number(seedParam)) ? Number(seedParam) : undefined,
  detail: graphics.level,
  graphics: graphics.settings,
  view: view === 'fps' || view === 'top' ? view : undefined,
  projection: projection === 'ortho' || projection === 'perspective' ? projection : undefined,
  paused: params.get('paused') === '1',
  peopleDetailDistance: lod !== null && Number.isFinite(Number(lod)) ? Number(lod) : undefined,
  lots: Number.isInteger(lots) && lots >= TOWN_LOTS.min && lots <= TOWN_LOTS.max ? lots : undefined,
  perLot,
  carsPerLot,
  parts,
  perf: params.get('perf') === '1',
  spatialCheck: params.get('spatialCheck') === '1',
  simLod: params.get('simLod') === '0' ? false : undefined,
  simLodCheck: params.get('simLodCheck') === '1',
  spatialView: params.has('grid') ? params.get('grid') === '1' : undefined,
  buildingStyle: params.get('style') ?? undefined,
  muted: params.get('sound') === '0',
  legacyCheats: params.get('cheats') === '1',
  cheats: params.has('weapons') ? params.get('weapons') === '1' : cheats.allWeapons,
  keepHealth: params.has('health') ? params.get('health') === '1' : cheats.keepHealth,
})
  .then((game) => {
    window.mc = createTestApi(game);
    game.start();
    window.addEventListener('pagehide', () => {
      game.stop();
      game.input.keys.clear();
      if (game.input.pointerLocked) document.exitPointerLock();
      game.sound.setHidden(true);
    });
    window.addEventListener('pageshow', event => {
      if (event.persisted) {
        game.sound.setHidden(document.hidden);
        game.start();
      }
    });
  })
  .catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    window.mcFatal = msg;
    console.error(err);
    const box = document.createElement('pre');
    box.className = 'fatal';
    box.textContent = `Mayhem City could not start:\n${msg}`;
    document.body.append(box);
  });
