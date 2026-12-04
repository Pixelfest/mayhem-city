import './style.css';
import { createTestApi } from './api/testApi';
import { isPersonStyle } from './core/city';
import { JsonCitySource } from './core/citySource';
import { isDetailLevel, loadDetailLevel } from './core/detail';
import { TOWN_LOTS } from './core/roads';
import { isPerLot } from './people/settings';
import { Game } from './game/game';
import { DEFAULT_SCENARIO } from './scenarios';

/**
 * URL options:
 *   ?scenario=empty   which test scenario (see src/scenarios)
 *   &seed=7           override the city's random seed
 *   &detail=low       low | medium | high | ultra (otherwise the last choice, or medium)
 *   &view=fps         start in first person (or top)
 *   &personStyle=dress  a model for everyone it fits: classic | jointed | soft | cartoon (men,
 *                       you included) | casual | dress | sporty (women) | hoodie | tunic | jacket
 *                       (neutral) | boy-… | girl-… | kid-… (children; see core/city.ts)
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
 *   &style=house-vakwerk  every building of that style's type in that style, each its own version
 *                     (styles in src/buildings/styles.ts)
 */
const params = new URLSearchParams(location.search);
const seedParam = params.get('seed');
const detailParam = params.get('detail');
const view = params.get('view');
const projection = params.get('projection');
const personStyle = params.get('personStyle');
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
  scenario: params.get('scenario') ?? DEFAULT_SCENARIO,
  seed: seedParam !== null && Number.isFinite(Number(seedParam)) ? Number(seedParam) : undefined,
  detail: isDetailLevel(detailParam) ? detailParam : loadDetailLevel(),
  view: view === 'fps' || view === 'top' ? view : undefined,
  projection: projection === 'ortho' || projection === 'perspective' ? projection : undefined,
  personStyle: isPersonStyle(personStyle) ? personStyle : undefined,
  paused: params.get('paused') === '1',
  peopleDetailDistance: lod !== null && Number.isFinite(Number(lod)) ? Number(lod) : undefined,
  lots: Number.isInteger(lots) && lots >= TOWN_LOTS.min && lots <= TOWN_LOTS.max ? lots : undefined,
  perLot,
  carsPerLot,
  parts,
  perf: params.get('perf') === '1',
  buildingStyle: params.get('style') ?? undefined,
})
  .then((game) => {
    window.mc = createTestApi(game);
    game.start();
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
