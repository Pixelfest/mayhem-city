# Performance: plan B (structureel schaalbare stad)

Uitwerking van optie B uit [astra-performance-plan.md](../astra-performance-plan.md): 800–1200 lots
speelbaar, met ruimte voor meer effecten en details. Dit document houdt de voortgang bij. Werk één
fase (of één stap uit een fase) per opdracht af, meet ervoor en erna, en vink hier af.

**Doel (uit het astra-plan, §6):** bij 800 lots een simulatiestap van gemiddeld ≤ 6 ms
(1200 lots: ≤ 8 ms), 60 fps in first person, ≥ 45 fps in bovenaanzicht, 100% wereldsnelheid.

## Opdracht per stap

Een sessie voert een **batch** uit: een paar stappen die bij elkaar horen (zie "Batches" hieronder),
niet één stap. Eén sessie tegelijk: sessies naast elkaar delen de machine, wachten op elkaars
meetlock en laten elkaars tests vastlopen. Naast de werkwijze in [README](README.md):

1. Lees de stappen van de batch, de pagina in `docs/` voor het gebied en de bestanden in de kolom.
   Noem de stappen.
2. Meet **één keer vooraf** voor de hele batch: `npm run perf:baseline` (800 lots) en
   `npm run perf:compare`. Wijkt de meting meer dan de ruis af van de referentie, zoek eerst uit
   waarom (andere sessie bezig, laptop niet aan de lader).
3. Bouw de stappen na elkaar. Bij twijfel waar de tijd zit: `npm run perf:profile`. Een getal per
   stap alleen als een beslissing ervan afhangt (een gerichte `perf`-meting, geen volledige baseline).
4. Tijdens het werk licht testen: `npx vitest run`, `npx playwright test golden` en alleen de
   testgroep(en) van het gebied (`npx playwright test --project=<groep>`). Niet `test:changed` herhalen:
   die draait alle groepen zodra `src/core/` verandert. Een optimalisatie laat het gedrag gelijk:
   golden blijft groen; verandert de hash bewust, schrijf hem opnieuw (`UPDATE_GOLDEN=1`) en zeg
   waarom in de commit. Commit per stap mag; de commit-hook draait de unittests.
5. **Aan het eind van de batch één keer** `npm run test:all`, en één keer meten achteraf
   (`perf:baseline` + `perf:compare`, 800 lots; 1200 lots alleen als de verwachting van een stap
   daarover gaat). Geen herhaalde paren: één meting voor en één na, met de ruis erbij genoemd. Werk
   de vinkjes, een "Stand van …" per stap (kort) en een regel in "Metingen per fase" bij.
6. Alleen na een afgeronde **fase**: `BASELINE_LOTS=all` meten en `npm run perf:compare -- --update`
   als nieuwe referentie.

### Batches

| Batch | Stappen | Waarom samen |
|---|---|---|
| A | 4.3 + 4.4 | beide in `carsModule.ts` (en `cast.ts`): toch na elkaar |
| B | 4.5 + 4.6 | bodies van mensen, daarna één meting die beslist of 4.6 nog nodig is |
| C | 4.7 | alleen gebouwen; kan op elk moment |
| D | 4.8 + de meetscenario's van fase 0 | de afsluitende meting heeft het drukke scenario (chaos) nodig; einde fase 4 |
| E | fase 3 in twee of drie batches | gebouwen-LOD en HLOD; auto's, vegetatie en chunkgroottes |
| F | fase 5 in twee of drie batches | |

## Meten

```powershell
npm run perf:baseline                          # 800 lots, seed 1 (~1,5 min)
$env:BASELINE_LOTS='all'; npm run perf:baseline   # 200, 400, 800, 1200 lots (~5 min)
$env:BASELINE_SEED='7'; npm run perf:baseline     # een andere seed
$env:BASELINE_BLASTS='5'; npm run perf:baseline   # 5 raketten per soort in plaats van 3
$env:BASELINE_SIMLOD='both'; npm run perf:baseline # elke grootte met simulatie-LOD aan en uit (`0`: alleen uit)
$env:BASELINE_CASES='sandbox,chaos'; npm run perf:baseline # ook de meetscenario's (zie hieronder)
Remove-Item Env:BASELINE_CASES, Env:BASELINE_LOTS, Env:BASELINE_SEED, Env:BASELINE_BLASTS, Env:BASELINE_SIMLOD -ErrorAction SilentlyContinue
npm run perf:compare                           # laatste meting naast tests/perf/reference.json
npm run perf:profile                           # CPU-profiel per functie (PROFILE_LOTS=1200)
```

- `tests/perf/baseline.spec.ts` drukt per stadsgrootte een samenvatting en de staptijd per module
  af, en schrijft `perf-results/baseline-seed<seed>.json` (git-ignored). `perf:compare` zet die naast
  de referentie en markeert tijden die meer dan 5% (de ruis) verschoven.
- `BASELINE_CASES` kiest wat er gemeten wordt (standaard `sandbox`, zoals altijd): `buildings` (alleen
  gebouwen), `walkers` (alleen voetgangers), `traffic` (alleen verkeer), `dense` (~8.000 mensen bij
  800 lots), `chaos` en `chaos-wrecks`; de scenario's zijn `measure-*` (`src/scenarios/measure.ts`).
  Rijen heten "800 lots chaos"; alleen de sandbox schiet raketten.
  `chaos`: altijd vijf brandende geparkeerde auto's (geblust: een andere vliegt aan), een
  politiebureau, brandweerkazerne en twee ziekenhuizen met gewonden en jouw schoten, en een auto die
  blijft vluchten. De gemeten stappen beginnen na 20 s speeltijd; een tweede tabel zegt wat er in die
  stappen gebeurde (minimum aantal branden, meters per dienstvoertuig, vluchtstappen).
  `chaos-wrecks` beschadigt daarbij aan het begin 16 gebouwen van 5 of meer verdiepingen.
- `tests/perf/foliage.spec.ts` (`npm run perf -- foliage`) meet `foliage.sync` met een bewegende camera;
  de basismeting tekent met een stilstaande camera en ziet die kosten niet.
- `tests/perf/local.spec.ts` (`npm run perf -- local`) meet wat lokale gebeurtenissen kosten bij 400
  en 1200 lots (`LOCAL_LOTS`): een explosie in de lucht en haar onderdelen, een kogelstraal door de
  menigte, `runOver` met één vluchtende auto, de soundscape. Dit is de meting van fase 2.
- `tests/perf/spatial.spec.ts` (`npm run perf -- spatial`) vult `src/core/spatial.ts` met de echte
  mensen, auto's, gebouwen en planten (`SPATIAL_LOTS`, standaard 1200) en meet per celgrootte
  (`SPATIAL_CELLS`, standaard 8,16,32) het indelen en de vragen van de game, naast een volledige scan.
- `tests/perf/profile.spec.ts` geeft de functies met de meeste eigen tijd, voor 300 stappen en voor
  een raket met de twee seconden erna (`perf-results/profile-<lots>.json`).
- **Eén meting tegelijk per machine.** `npm run perf` neemt een lock (`tests/perf/lock.ts`) en
  weigert als een andere checkout al meet. Browsertests nemen geen lock maar verstoren een meting
  ook: meet alleen als er niets anders draait, met de laptop aan de lader.
- Vergelijk alleen metingen van dezelfde machine (`reference.json` noemt de zijne). Headless
  Chromium tekent in software (SwiftShader): rendertijden zijn geen GPU-tijd, alleen draw calls en
  triangles zijn echte aantallen. GPU-tijd meet je zelf in de browser met `&perf=1` (zie fase 0).

## Basismeting (21-12-2026)

Machine: AMD Ryzen 7 5800H, 28 GB, headless Chromium (software-rendering). `scenario=sandbox`,
`detail=medium`, standaard 4 mensen en 1 auto per lot, seed 1.

| | 200 lots | 400 lots | 800 lots | 1200 lots |
|---|---:|---:|---:|---:|
| Mensen / gebouwen / planten | 800 / 169 / 2.538 | 1.600 / 351 / 4.974 | 3.196 / 713 / 7.926 | 4.796 / 1.056 / 8.996 |
| Colliders / Rapier-bodies | 1.919 / 905 | 3.680 / 1.805 | 7.238 / 3.601 | 10.836 / 5.401 |
| Laadtijd (s, verse pagina) | 2,7 | 2,3 | 3,8 | 5,8 |
| JS-heap na GC, voor explosies (MB) | 113 | 219 | 424 | 623 |
| **Stap gemiddeld (ms)** | **3,0** | **5,4** | **10,2** | **15,5** |
| Stap p95 / p99 (ms) | 4,9 / 8,7 | 8,5 / 12,1 | 13,4 / 15,1 | 20,8 / 26,0 |
| Frame: stap + tekenen (ms, software) | 9,8 | 12,9 | 20–23 | 28,4 |
| Draw calls first person / boven | 201 / 290 | 210 / 322 | 251 / 345 | 290 / 347 |
| Triangles first person / boven | 226 k / 519 k | 458 k / 909 k | 804 k / 1,37 M | 1,09 M / 1,68 M |
| Tekenen CPU first person / boven (ms, software) | 3,4 / 2,8 | 4,7 / 4,4 | 4,7 / 4,8 | 6,8 / 7,0 |
| Raket op gebouw (5–7 verd.), **koud** (ms)¹ | 320–370 | 330–370 | 220 | 200–280 |
| Raket op gebouw (5–7 verd.), **voorbereid** (ms)¹ | 33 | 79–83 | 110–120 | 68–85 |
| Stap in de 2 s na een raket, koud: gem. / max (ms)¹ | 8–9 / 34–44 | 13 / 45–52 | 20–22 / 59–67 | 27–30 / 71–133 |

Koud: het gebouw (en soms een buurgebouw) wordt ter plekke in delen gebroken (`fracturer.late`
telt 1–2). Voorbereid: de worker had het al gebroken (`late` 0). ¹ Mediaan van 3 treffers, bereik
over twee runs (zie "Spreiding van de explosiemeting"); de rest van de tabel is de basismeting.

**Staptijd per module (ms, gemiddeld over 300 stappen):**

| Module | 200 | 400 | 800 | 1200 | aandeel bij 800 |
|---|---:|---:|---:|---:|---:|
| `cars.update` (verkeer, fietsers, hulpdiensten, autosync) | 1,28 | 2,53 | 5,57 | 8,46 | 55% |
| `pedestrians.update` | 0,50 | 1,06 | 2,28 | 3,35 | 22% |
| Rapier (`physics.step`) | 0,54 | 1,03 | 2,22 | 3,28 | 22% |
| `people.update`, `player.update`, `buildings.afterPhysics`, overige | 0,1 | 0,1 | 0,2 | 0,2 | 2% |

### Wat de metingen zeggen

1. **De staptijd groeit lineair met de stad**: ~1,25 ms per 100 lots. Bij 800 lots ~10 ms tegen
   een doel van 6 ms, bij 1200 lots ~15 ms tegen 8 ms. Er is nu geen enkel onderdeel dat met de
   *zichtbare* omgeving schaalt in plaats van met de hele stad.
2. **Verkeer is de grootste post** (`cars.update`, ruim de helft van de stap). Binnen het verkeer
   staat `Traffic.decide` duidelijk bovenaan, daarna `move`, `index` en de visuele `sync`/`syncOne`.
3. **Voetgangers** (`pedestrians.update`, ~23%): binnen de module wegen `lead` en `walk` het
   zwaarst, daarna `fillHash` (de ruimtelijke hash elke stap opnieuw) en `spot`.
4. **Rapier** (~22%) groeit mee met het aantal bodies (~4,5 per lot, 5.400 bij 1200 lots).
5. **Explosies zijn de grootste hapering.** Een raket op een gebouw van 5–7 verdiepingen dat de
   worker nog niet gebroken had, kost 200–500 ms in één stap (de eerste van een pagina tot ~750 ms):
   bijna alles in `BuildingsModule.convert`, het gebouw ter plekke in delen breken. Met de launcher
   in de hand gebeurt dat vooraf (`prefetchNear`) en kost de raket 33–120 ms. Dat restant groeit
   niet duidelijk met de stad (de spreiding is groter dan het verschil tussen de groottes). Dat koud
   bij grote steden goedkoper lijkt, is toeval van de doelgebouwen: bij 800 lots brak elke treffer
   één gebouw ter plekke, bij de andere groottes soms twee. Puin houdt de stap langer dan 2 s duur:
   na zes raketten ligt hij nog rond 2× de stap van een onbeschadigde stad. Koud is de normale situatie bij een exploderende auto of tankstation
   naast een gebouw. De stappen in de twee seconden na een raket zijn ~2× zo duur (puin, glas, vuur),
   met uitschieters tot ~190 ms (1200 lots). `panesWithin()` kost bij 800 lots maar ~4 ms per explosie: lager dan
   het astra-plan dacht.
6. **Vegetatie**: `FoliageModule.sync` kost ~2 ms per frame zodra de camera beweegt (800 lots,
   bovenaanzicht).
7. **Geheugen**: ~0,5 MB JS-heap per lot (623 MB bij 1200 lots, na GC). De GPU-buffers komen
   daar nog bij.
8. **Tekenen**: ~200–350 draw calls (prima), maar 1,1 M triangles in first person en 1,7 M in
   bovenaanzicht bij 1200 lots. De GPU-kant moet nog op echte hardware gemeten worden.
9. **Laadtijd** is geen probleem: 2,7 s (200) tot 5,8 s (1200 lots) in een verse pagina. (Een stad
   laden na een andere stad in dezelfde pagina duurde tot 26 s: het opruimen van de vorige stad.)
10. **Frame**: stap + tekenen samen. Werk dat van de stap naar het tekenen verhuist (zoals de
   autosync in 1b) wint bij normale snelheid niets; deze kolom houdt dat eerlijk.

### Profiel (800 lots, `npm run perf:profile`)

Eigen tijd per functie (zonder wat ze aanroept), ms per stap, uit een sampling-profiel van 300
stappen:

| Functie | Bestand | ms/stap | aandeel |
|---|---|---:|---:|
| `decide` | `src/cars/traffic.ts` | 2,36 | 15% |
| `pointAt` | `src/cars/lanes.ts` | 1,38 | 9% |
| `lead` | `src/people/pedestrians/pedestriansModule.ts` | 0,84 | 5% |
| `setFromEuler` | three.js (rotaties van instances) | 0,70 | 4% |
| `key` | `src/cars/traffic.ts` | 0,48 | 3% |
| `fillHash` | `pedestriansModule.ts` | 0,43 | 3% |
| `wasm-to-js` | Rapier-aanroepen | 0,42 | 3% |
| `spot` | `pedestriansModule.ts` | 0,41 | 3% |
| garbage collector | | 0,41 | 3% |
| `avoid` | `pedestriansModule.ts` | 0,37 | 2% |
| `isOccupied`, `put` | `src/cars/traffic.ts` | 0,63 | 4% |

`decide` en `pointAt` samen zijn een kwart van de stap: 1a begint daar. `key` en `put` horen bij
`Traffic.index`, de cellen van het verkeer die elke stap leeg en opnieuw gevuld worden (met elke
voetganger en drie punten per auto, steeds als nieuw object). In
het profiel van een raket staat `fracture` (`src/buildings/fracture.ts`) met ~190 ms bovenaan na het
verkeer: het koud breken van het gebouw.

## Modellen

| Model | Inzet | Waarom |
|---|---|---|
| **Opus 5.5, effort xhigh** | Ontwerp van fase 2 en 4 (gedeelde ruimtelijke index, simulation LOD en de deterministische overgangen) | Het sterkste model dat beschikbaar is, met meer denktijd: voor lange, lastige redeneringen waar een fout pas veel later zichtbaar wordt. Alleen voor het ontwerp en de lastigste implementatie. |
| **Opus 5.5** | Standaard voor implementatie die meerdere modules raakt: LOD voor gebouwen en auto's, verkeer-hotspots, explosiepiek, effectenbudget | Sterk in grotere codewijzigingen met tests; standaardmodel. |
| **Sonnet 5.5** | Afgebakende optimalisaties in één bestand: allocaties in `traffic.ts`, vegetatie per chunk, `panesWithin`, benchmarkscenario's | Snel en goedkoop genoeg voor dagelijks codeerwerk met een duidelijke opdracht en meting. |
| **Haiku 5.5** | Metingen draaien en vergelijken, tabellen in dit document bijwerken, docs nalopen | Mechanisch werk zonder ontwerpkeuzes. |

Vuistregel: kies het lichtere model als de stap één bestand raakt en een vaste meting als
acceptatie heeft; kies het zwaardere zodra determinisme, meerdere modules of een nieuw ontwerp
in het spel zijn. Laat bij Sonnet- of Haiku-werk de review door Opus doen.

## Fasen

Status: ☐ open · ◐ bezig · ☑ klaar. Elke stap eindigt met `npm run test:all` en een baseline-meting
die met de vorige vergeleken wordt (zelfde machine, zelfde seed).

### Fase 0: meten (basis voor alles)

| | Stap | Model | Klaar als |
|---|---|---|---|
| ☑ | Baseline-spec voor 200–1200 lots: per module, frame, render-aantallen, heap, laadtijd, raket koud en voorbereid | Opus 5.5 | `npm run perf:baseline` draait (dit document) |
| ☑ | Werkomgeving: `perf:compare` met referentie, `perf:profile`, meetlock, gouden snapshot, testgroepen en `test:changed` | Opus 5.5 | Zie "Opdracht per stap" |
| ☑ | Explosiemeting robuuster: vaste doelgebouwen per grootte, ook bij 1200 lots een treffer van ≥ 4 verdiepingen, meer dan één run | Sonnet 5.5 | Kolom zonder gaten, spreiding bekend |
| ☑ | Seeds 7 en 42 bij 800 lots ter controle van de spreiding | Haiku 5.5 | Tabel "Spreiding tussen seeds" |
| ☑ | Scenario's voor gerichte metingen: alleen gebouwen, alleen voetgangers, alleen verkeer, dicht (8.000 mensen), chaos (branden, hulpdiensten, vluchtende auto) en chaos met wrakken (zie "Stand van stap 4.8") | Sonnet 5.5 | Te kiezen via `BASELINE_CASES`, staan in `README.md` |
| ☑ | CPU-profiel (DevTools `Profiler`) bij 800 lots, voor een normale stap en voor een raket op een gebouw: absolute tijden per functie | Opus 5.5 | Tabel "Profiel" hieronder |
| ☐ | **GPU op echte hardware** (gebruiker): `?scenario=sandbox&lots=800&perf=1`, first person, rondlopen en bovenaanzicht; fps, GPU-tijd en wereldsnelheid noteren | gebruiker + Haiku 5.5 | Tabel "GPU-meting" hieronder ingevuld |
| ☐ | Lopen, draaien en uitzoomen meten (camerabeweging → `foliage.sync`, LOD-wissels) | Sonnet 5.5 | Kolom in de baseline |

### Fase 1: snelle, veilige winst (volgorde op meting)

| | Stap | Bestanden | Model | Verwacht (schatting) |
|---|---|---|---|---|
| ☑ | 1a. `Traffic.decide` en `lanes.pointAt` versnellen: geen `filter`/`map` per stap, de cellen van `Traffic.index` (`key`, `put`) bijwerken in plaats van opnieuw vullen, alleen nabije voetgangers en obstakels bekijken | `src/cars/traffic.ts`, `src/cars/lanes.ts` | Opus 5.5 | grootste winst: `cars.update` −30–50% |
| ☑ | 1b. Visuele autosync (`sync`/`syncOne`) eenmaal per getekend frame in plaats van per stap; alleen gewijzigde matrices | `src/cars/carsModule.ts` | Sonnet 5.5 | alleen winst als er meer stappen per frame zijn (fast forward, inhalen): tot ~1 ms per extra stap bij 800 lots |
| ☑ | 1c. Voetgangers: `fillHash` bijwerken in plaats van opnieuw vullen, `lead`/`walk` minder werk per stap | `src/people/pedestrians/` | Opus 5.5 | `pedestrians.update` −20–40% (gehaald: 2,24 → 1,54 ms, −31%) |
| ◐ | 1d. Explosiepiek: gebouwen naast brandende auto's en bij tankstations vooraf laten breken (`expect`/`prefetch`), en profileren waar de tijd van een voorbereide raket zit (chunk ombouwen, colliders) en waarom de stappen erna 2× zo duur zijn (puin) | `src/buildings/buildingsModule.ts`, `fracturer.ts`, `debris.ts` | Opus 5.5 | raket < 50 ms, stappen erna < 1,3× normaal (stand: zie hieronder; de raketpiek is gehaald met 4.7, de stappen erna niet) |
| ☑ | 1e. `panesWithin()` eerst op chunk filteren | `src/buildings/buildingsModule.ts` | Sonnet 5.5 | ~4 ms per explosie eraf |
| ☑ | 1f. Vegetatie per chunk: eerst zichtbare chunks, statische instancebuffers behouden | `src/foliage/foliageModule.ts` | Sonnet 5.5 | `foliage.sync` 2 ms → < 0,5 ms |
| ☑ | 1g. Volledige scans in geluid (`soundscape`) en `runOver` naar nabije objecten | `src/game/soundscape.ts`, `carsModule.ts` | Sonnet 5.5 | klein, wel nodig voor schaal |

**Stand van 1d.** Gedaan: gebouwen naast een brandende auto of een tankstation worden vooraf
gebroken (`BlastModule.expect`); een wrak wordt één keer per getekend frame hertekend, met een lijst
delen per verdieping en een omhullende bol uit de boxen (in het profiel van de inslag 166 → 25 ms);
ruiten vinden hun wanddelen via het raster van het wrak. Over: een voorbereide raket kost headless
nog 48–101 ms (mediaan 93), in een echte browser (RTX 3070) 23–48 ms. Het grootste deel is
`createCollider`: één convexe Rapier-collider per deel (~1.200–1.900 per gebouw). Dat kleiner maken
verandert gedrag (samengestelde vormen per verdieping, of colliders pas maken bij de inslag en
verder in de stappen erna) en hoort bij het ontwerp van fase 2/4. Na een raket blijft Rapier
~0,3–0,5 ms per wrak duurder (de extra colliders). Ook `FoliageModule.blast` (alle planten) valt op
in het profiel van de inslag.

**Na fase 1 opnieuw meten** en de volgorde van fase 2–5 herzien. Verwachting: 800 lots rond 6–7 ms.

### Fase 2: gedeelde ruimtelijke index en actieve gebieden

| | Stap | Model |
|---|---|---|
| ☑ | Ontwerp: cellen (grootte meten), statisch versus bewegend, API `queryRadius`/`queryBounds`, wat de bestaande grids van verkeer en voetgangers houden (zie "Ontwerp fase 2") | Opus 5.5 (xhigh) |
| ☑ | `src/core/spatial.ts` met unittests (pure code, geen three.js); celgrootte gemeten (zie "Stand van stap 2") | Opus 5.5 |
| ☑ | Explosies, schade, kogelinslagen en geluid via de index (`?spatialCheck=1`, zie "Stand van stap 3") | Opus 5.5 |
| ☑ | Register van actieve incidenten (branden, explosies, hulpdiensten; zie "Stand van stap 4") | Opus 5.5 |
| ☑ | Debugweergave van actieve cellen en aantallen (`&grid=1`; zie "Stand van stap 5") | Sonnet 5.5 |

Klaar als: kosten van een explosie en een aanrijding niet meer met de stadsgrootte groeien
(baseline 400 versus 1200 lots).

#### Ontwerp fase 2 (21-12-2026)

**Wat het nu kost.** `npm run perf -- local`, twee runs, ms per aanroep (gemiddelde over 25 vaste
punten in de stad; explosies hoog in de lucht, zodat alleen het zoeken telt):

| | 400 lots | 1200 lots | hoe vaak |
|---|---:|---:|---|
| `explode` (lucht, alles samen) | 1,7–1,8 | 3,4–3,8 | per explosie |
| waarvan `foliage.blast` (vier keer alle planten) | 0,6–1,0 | 1,1–1,2 | per explosie |
| waarvan `cars.blast` (alle auto's, `traffic.blast`) | 0,15–0,17 | 0,34–0,53 | per explosie |
| waarvan `buildings.damage`, `panesWithin` | 0,2–0,4 | 0,2–0,4 | per explosie (al per chunk) |
| `people.cast` (kogel, 100 m) | 0,14–0,38 | 0,34–0,45 | per kogel |
| `cars.runOver` (één auto vlucht) | 0,10–0,13 | 0,52–0,62 | **elke stap** zolang er één vlucht |
| `soundscape.lookAround` | 0,11 | 0,35 | **elk frame** |
| `prefetchNear` | 0,13–0,26 | 0,34–0,82 | elke `aimCheck` met de launcher |

Wat dat betekent: het deel dat met de stad groeit is klein. Een explosie kost bij 1200 lots ~2 ms
meer dan bij 400, tegen 50–100 ms voor de inslag zelf (vooral `createCollider`, zie "Stand van
1d"). `runOver` (~0,5 ms per stap na elke explosie, zolang auto's vluchten) en de soundscape (per
frame) zijn de posten die echt tellen. Fase 2 haalt dus zijn "klaar als", maar verlaagt de gewone
staptijd nauwelijks (die zit in verkeer, voetgangers en Rapier, elke stap). De waarde van fase 2 zit
in wat fase 4 nodig heeft: weten wat waar is en waar iets gebeurt.

**Beslissingen.**

1. **Eén klasse, een laag per soort.** `src/core/spatial.ts`: `SpatialGrid`, puur (getallen, geen
   three.js). Een item is een geheel getal: zijn index in de lijst van de eigenaar (`people.people`,
   `cars.cars`, de gebouwen, de planten). Die lijsten groeien alleen (`push`; weg is een vlag
   `gone`), ook als hulpdiensten mensen of auto's toevoegen, dus een index blijft geldig. Haalt een
   eigenaar ooit iets uit het midden, dan roept hij `remove`/`invalidate`. De module die de dingen heeft, heeft ook hun laag;
   `world.spatial` is een register van lagen op naam (`people`, `cars`, `bicycles`, `buildings`,
   `plants`), zodat vragers (explosie, soundscape, debugweergave) niet in andere modules hoeven te
   kijken.
2. **Arrayvolgorde, elk item één keer.** Elke vraag geeft de ids oplopend terug, zonder dubbelen (een
   stempel per item voor wie in meer cellen staat). Een filter over de index geeft dan dezelfde lijst
   in dezelfde volgorde als een filter over de hele array, en de code die daarop sorteert (`explode`
   op afstand, stabiel; `runOver` op index) doet hetzelfde. **De golden-hash verandert in fase 2
   niet**: verandert hij toch, dan is het een fout, niet opnieuw schrijven.
3. **De index geeft kandidaten, de vrager beslist.** Een vraag geeft een overmaat; de vrager houdt
   zijn eigen precieze toets op de actuele posities (hoogte, torso van wie ligt, `blocks`). De index
   bepaalt nooit wie geraakt wordt.
4. **Statisch en bewegend.**
   - *Statisch* (gebouwen met hun box, planten, publieke plekken): eenmaal gevuld bij `init`; een
     item met omvang staat in elke cel die zijn box raakt; `remove(id)` als het weg is.
   - *Bewegend* (alle mensen, ook gewonden, liggenden, bemanning en medici; alle auto's, ook
     geparkeerde en hulpdiensten; fietsen): **op vraag ingedeeld**. De eerste vraag in een stap deelt
     de laag in (stempel: de stapteller van de wereld); volgende vragen in dezelfde stap verruimen de
     straal met `slack` (wat een item van de laag in één stap het verst kan bewegen). Een eigenaar die
     iemand verplaatst buiten het gewone lopen of rijden om (instappen, op de brancard, herstart) roept
     `invalidate()`. Zo kost de laag niets in stappen zonder vraag; geen derde raster dat elke stap
     wordt bijgewerkt naast dat van verkeer en voetgangers. **Maar een stap die vraagt, deelt alles
     opnieuw in: dat blijft O(n).** De `runOver`-rij van nu (~0,5 ms bij 1200 lots) is bijna helemaal
     het indelen van 4.800 mensen in een `Map`. Daarom: een counting sort in typed arrays
     (`Int32Array`), zoals het voetgangersraster. Gemeten in stap 2: ~0,2 ms voor de laag `people`
     bij 1200 lots (headless), waarvan de helft het lezen van `mesh.position`; het geschatte doel
     van 0,05 ms is zo niet haalbaar. Lager pas als de posities van mensen in vlakke arrays staan (zie
     CONTEXT, "Plans for scale"). (`CarsModule.update` zet nu ook elke stap alle mensen in een lijst voor het
     verkeer; die kan later uit dezelfde indeling komen.)
   - *Omvang*: mensen staan op `mesh.position`, maar wie ligt wordt aan de torso gemeten; een laag
     heeft een `reach` (de grootste omvang van een item, voor mensen `SPARE + look.height` zoals
     `explode` nu) die elke vraag erbij telt.
5. **Vragen.** `queryRadius(x, z, r, out)`, `queryBounds(x0, z0, x1, z1, out)` en
   `querySegment(ax, az, bx, bz, pad, out)`: de cellen langs een lijn (DDA), voor kogels en het
   richten van de launcher; de box van een schuine straal van 100 m beslaat een heel blok. Alles in
   (x, z): hoogte toetst de vrager. `out` is een hergebruikte lijst: geen allocaties per vraag.
6. **Celgrootte: 32 m** (gemeten in stap 2 tegen 8 en 16 m, zie hieronder: mensen indelen is bij
   16 en 32 m gelijk binnen de ruis, auto's indelen, de kogellijn en de dichtstbijzijnde gebouwen
   waren bij 32 m goedkoper; 8 m is duidelijk duurder). De echte stralen: `runOver` ~4 m,
   neerkomende delen 1–3 m, mensen bij een explosie tot 10 m (`panic`), auto's 9 m, glas 7 m,
   verkeer stilzetten 25 m, de soundscape tot zijn `farthest`, kogels 100–200 m langs een lijn. De
   cellen zijn een vlakke array over de grond (`ground.size`), met een `Map` voor wat erbuiten valt,
   zoals het verkeersraster. De grootte verandert geen gedrag (punt 2), dus een constante in
   `spatial.ts` met de meting erbij, geen setting.
7. **Wat de bestaande grids houden.**
   - *Verkeer* (4 m, vlakke array, elke stap gevuld met bestuurders, voetgangers en obstakels):
     blijft. Het is het snelste pad van de stap (1a) en kent rijstroken.
   - *Voetgangers* (2 m, lijsten in groepsvolgorde, alleen wie bewoog): blijft. Elke stap voor
     iedereen, en de volgorde bepaalt de som van het uitwijken.
   - `runOver` (4 m `Map`, elke stap opnieuw) en `crush` (4 m `Map`): gaan naar de laag `people`.
   - `gone` in `BlastModule` (2 m-cellen waar delen verdwenen), het 1 m-raster van een wrak, de cellen
     van de puinhoop en die van `fracture`: blijven; dat zijn gebeurtenissen of het binnenste van één
     gebouw, geen index van de stad.
   - De chunks van vegetatie en gebouwen (voor het tekenen): blijven. `foliage.blast` gaat via de
     laag `plants`, `panesWithin` via `buildings` (een gebouw kent zijn ruiten).
8. **Wie in stap 3 overgaat**: `explode` (mensen, ruiten, fietsen, `cars.blast` met `traffic.blast`,
   `foliage.blast`, `damage`, `expectNear`), `crush`, `people.cast` (lijn), `runOver`,
   `prefetchNear` (de dichtstbijzijnde: groeiende straal), `soundscape.lookAround` (paginakant, alleen
   lezen). De nuke houdt zijn volledige scans: zijn straal beslaat de stad.
9. **Controle.** Unittests vergelijken elke vraag met een volledige scan, met willekeurige
   bewegingen, teleports en verwijderingen. In de browser laat `?spatialCheck=1` elke vraag ook
   volledig scannen en telt de verschillen in `mc.snapshot().spatial.mismatches`; de golden-test
   draait ermee aan en eist 0. `local.spec` begint vanaf stap 3 elke getimede aanroep met
   `invalidate()` (in de game deelt elke vragende stap opnieuw in; zonder dat lijken 99 van de 100
   aanroepen gratis) en krijgt een eigen rij voor het indelen van `people`. "De dichtstbijzijnde"
   (`prefetchNear`) groeit de straal tot er N zijn: de straalvraag filtert op de precieze afstand,
   dus de eerste N binnen r zijn de N dichtstbijzijnde (een vraag op cellen of een box zou dat niet
   zijn; de unittests vangen dat). Ook getest: een lijn van lengte 0 (recht naar beneden schieten).
   Tellers van de soundscape (paginakant, per frame) horen niet in wat `golden` vergelijkt.
10. **Incidentenregister (stap 4): `FireRegistry` uitbreiden, geen tweede register.** Het houdt al
    branden van auto's, planten, puin en ruïnes bij met eigenaar, positie en gereserveerde eenheid.
    Het wordt een register van incidenten (`world.get('incidents')`) met soorten `fire`,
    `explosion` (zolang golf en puin duren), `shots` (een paar seconden rond schutter en inslag),
    `crash` en `service` (een lopende melding). Elk: een id uit een teller, soort, (x, z), straal,
    begin en einde in simulatietijd. Producenten melden in stapvolgorde; aan het eind van de stap
    worden de actieve cellen bepaald (rond de speler en elk incident), die fase 4 in de volgende stap
    leest. Dit volgt de gedeelde regels van de [bouwplannen](README.md#gedeelde-spelregels).
11. **Debugweergave (stap 5).** `&grid=1` toont nu alleen het raster van 1 m op de grond. Erbij: de
    cellen van de index met het aantal per laag, de actieve cellen gemarkeerd, en
    `mc.snapshot().spatial` met aantallen per laag, indelingen en vragen per stap.

**Klaar als** (aangescherpt): de rijen van `npm run perf -- local` bij 1200 lots liggen binnen de ruis
van 400 lots, met het indelen meegeteld, en het indelen van `people` zelf ≤ 0,25 ms (mediaan van
drie runs van `npm run perf -- spatial`, headless; een run wijkt tot 2× af); `golden` ongewijzigd,
`spatialCheck` 0 verschillen. (Het eerdere doel van 0,05 ms was geschat vóór er gemeten was; zie
"Stand van stap 2".)

**Stand van stap 2.** `src/core/spatial.ts`: `StaticGrid` (boxen, met de hand erin en eruit),
`MovingGrid` (op vraag ingedeeld uit een `MovingSource`, `tick`, `reach`, `slack`, `invalidate`),
`SpatialLayers` (lagen op naam), en de vragen `queryRadius`, `queryBounds`, `querySegment` en
`nearest`; nog nergens aangesloten. `tests/unit/spatial.test.ts` vergelijkt elke vraag met een
volledige scan (willekeurige steden, punten ver buiten de grond, weggelaten items, lange en schuine
lijnen, een lijn van lengte 0, gelijke afstanden, `accept`), en is met opzet gebroken code
nagelopen: een cel te weinig langs een lijn, dubbele ids, geen `slack`, niet opnieuw indelen, een
box in plaats van een straal in `nearest` vallen er allemaal door. `npm run perf -- spatial`, 1200
lots, µs per aanroep (drie runs, headless; de volledige scan ter vergelijking):

| | scan | 8 m | 16 m | 32 m |
|---|---:|---:|---:|---:|
| cellen | | 31.684 | 8.100 | 2.116 |
| mensen indelen (4.796) | | 390–520 | 160–350 | 175–265 |
| auto's indelen (1.199) | | 115–210 | 48–90 | 23–69 |
| mensen binnen 10 m | 186–244 | 1–2 | 1–1,8 | 1,2–3,9 |
| mensen langs 100 m (kogel) | | 3–4 | 4–7 | 2–3 |
| gebouwen binnen 2 m (`damage`) | 18–23 | 0,6–1,8 | 0,3–0,4 | 0,2–0,3 |
| 6 dichtstbijzijnde gebouwen (`prefetchNear`) | | 11–16 | 6–9 | 4–8 |
| planten binnen 10 m (`foliage.blast`) | 310–420 | 0,3–0,9 | 0,5–0,7 | 0,4–0,7 |

Het indelen bepaalt de prijs, niet de vragen: een stap die mensen opzoekt kost ~0,2 ms, tegen
0,5–0,6 ms voor de `Map` van `runOver` nu. Voor stap 3: deel één indeling per stap tussen alle
vragers (`runOver`, `crush`, explosies, de soundscape), en lees de posities zo direct mogelijk.

**Stand van stap 3.** De wereld heeft een register van lagen (`world.spatial`), elke module meldt
zijn eigen laag in `init`: `buildings` (statisch, de box van elk gebouw; een gebouw gaat eruit als
een nuke al zijn ruiten weghaalt), `plants` (statisch), `people` (bewegend, de voeten; `reach` = de
grootste lengte van een persoon, groeit bij elke spawn; `slack` 1 m), `cars` (bewegend, het midden;
`reach` = de halve diagonaal van de grootste auto, anders mist een auto op de hoek; `slack` = de
snelste dienstauto in één stap), `drivers` (de bestuurders van het verkeer, voor `traffic.blast`) en
`bicycles` (de frames). Een moment in de stap: de eerste vraag deelt de bewegende lagen in (de stap
telt als sleutel); een spawn zet de laag opnieuw in via de telling; een teleport roept `moved()` /
`invalidate()` aan (ambulance: bed, bay en afzetten; fietser: afstappen).

Naar de index verhuisd (elk houdt zijn eigen precieze toets op de actuele posities, in dezelfde
volgorde als voorheen): `BlastModule.explode` (mensen, en via `bicycles.blastTargets` de fietsen),
`crush`, `people.cast` (`querySegment`), `CarsModule.runOver` (de `Map` is weg), de soundscape
(`lookAround`, alleen lezen), `panesWithin`, `damage`, `expectNear`, `prefetchNear` (`nearest` met
`accept`), `foliage.blast` (één kandidatenlijst voor de vier doorlopen), `CarsModule.blast` en
`Traffic.blast`. De nuke houdt zijn volledige scans.

Afwijkingen van de opdracht, met reden:
- Een gebouw verlaat de index alleen bij een nuke-strip (alle ruiten weg). Bij een ruïne blijven
  ramen staan die `panesWithin` nog moet vinden; die weghalen zou het gedrag veranderen.
- De reach van auto's is de halve diagonaal, niet de halve lengte: de vraag is op de box, en een box
  is in de hoek tot de halve diagonaal van het midden af.
- Er is een extra laag `drivers`: `Traffic.blast` loopt over de bestuurders, niet over `cars.cars`.
- `golden` leest `spatial` niet mee in de hash (de tellers van de soundscape hangen aan de frames);
  de test draait met `?spatialCheck=1` en eist 0 gemiste antwoorden. **De hash is niet hernieuwd.**

Controle: de golden-hash is ongewijzigd (`0` fouten met `spatialCheck`). Golden bevat geen blast,
schot of aanrijding, dus is er tijdelijk een run gemaakt met 3 rondes blasts (grond en lucht),
schoten (`people.cast`) en een vluchtende auto, op deze branch en op `HEAD`: dezelfde hash van de
hele staat (`0ba771c6…`, 451.769 tekens). Een nieuwe e2e-test (`tests/e2e/spatial.spec.ts`, groep
`buildings`) doet hetzelfde met `spatialCheck=1` en eist 0 gemiste antwoorden.

**Meting (dezelfde sessie, sequentieel; headless, AMD Ryzen 7 5800H).** Stap, 800 lots
(`perf:baseline`): voor 11,62 ms gem. / 16,4 p95; na 7,14 / 9,9. De voor-meting zat zelf 12% boven de
referentie (10,42) en de na-meting 31% eronder: de machine was niet even rustig, en de stap bevat meer
dan deze stap. Dit getal is dus geen bewijs voor deze stap alleen.

`npm run perf -- local`, ms per aanroep (gemiddelde over 25 punten; "voor" met het oude
testbestand, zonder `invalidate()`, dus zonder indelen per aanroep; "na" met indelen):

| | 400 voor | 1200 voor | 400 na | 1200 na |
|---|---:|---:|---:|---:|
| indelen `people` (alleen de sortering) | – | – | 0,048 | 0,177 |
| `explode` (lucht, alles samen) | 2,51 | 6,21 | 0,55 | 0,64 |
| `foliage.blast` | 0,60 | 1,81 | 0,006 | 0,004 |
| `cars.blast` | 0,15 | 0,50 | 0,016 | 0,065 |
| `buildings.damage`, lucht | 0,24 | 0,40 | 0,24 | 0,30 |
| `panesWithin` | 0,13 | 0,62 | 0,027 | 0,040 |
| `people.cast` (100 m) | 0,21 | 0,90 | 0,13 | 0,26 |
| `cars.runOver` (één auto vlucht) | 0,14 | 0,72 | 0,044 | 0,16 |
| `soundscape.lookAround` | 0,23 | 0,30 | 0,29 | 0,21 |
| `expectNear` | 0,04 | 0,12 | 0,004 | 0,003 |
| `prefetchNear` | 0,12 | 0,38 | 0,014 | 0,012 |

`npm run perf -- spatial`, 1200 lots, drie runs, indelen van `people` op 32 m: 164, 138, 130 µs
(mediaan 138 µs; eis ≤ 0,25 ms: ruim binnen).

**Klaar als, eerlijk.** De `people`-sortering is binnen de eis, en `explode`, `foliage`, `panesWithin`,
`expectNear`, `prefetchNear` en de soundscape liggen bij 1200 lots binnen de ruis van 400. Niet
binnen de ruis: `people.cast` en `runOver` (×2 en ×3,7 in ms) en `cars.blast` (×4, maar in
honderdsten van een ms). Dat komt bijna geheel door de sortering die in elke aanroep na `invalidate()`
meeloopt (0,13 ms meer bij 1200 lots dan bij 400); de vraag zelf kost dezelfde tijd. Om dat weg te
krijgen moet de laag niet elke stap opnieuw sorteren (een sortering die alleen de cellen bijwerkt
van wie is verplaatst, of posities in vlakke arrays, zie CONTEXT "Plans for scale"). Dat hoort bij
fase 4 (simulation LOD), niet in deze stap.

**Stand van stap 4.** `FireRegistry` is `IncidentRegistry` geworden (`src/incidents/registry.ts`,
`world.get('incidents')`, getallen in `incidents/settings.ts`, `settings.incidents` in een stadsbestand).
De branden zitten er nog in met dezelfde gegevens (`fire.sources` in de snapshot is onveranderd);
`active`/`get`/`move` voor branden heten nu `fires`/`fire`/`moveFire`, omdat `active`, `move` en
`list` nu over incidenten gaan. Een incident: id uit één teller, soort, bron, (x, z), straal, begin en
einde in simulatietijd (`clock.time`, dus slow motion rekt niets op). Producenten:
- `fire`: elke `ignite`, gaat mee met een brandende auto, weg bij `remove`.
- `explosion`: `BlastModule.explode` (raket, auto, tankstation), straal = de breedste werking
  (paniek of ruiten) × schaal; loopt door zolang een golf onderweg is of puin vliegt, dan `hold`. De
  nuke meldt er ook een, zo breed als zijn ruiten breken, tot zijn golf klaar is (dan staat de hele
  stad even actief; dat klopt: daar gebeurt alles).
- `shots`: de geweren (loop en inslag), de launcher, agenten. Een salvo van één wapen op één plek is
  één incident (`join`), anders wordt een AK-47 tientallen incidenten.
- `crash`: een vluchtende auto die iemand aanrijdt (`runOver`), één per auto.
- `service`: een dienstauto met sirene of zwaailicht die rijdt of uit zijn garage komt, mee met de auto.

Afwijkingen van de opdracht, met reden:
- *Hulpdiensten via de auto, niet per dienst.* Eén producent in `CarsModule` (sirene of licht aan, en
  rijdend) dekt politie, brandweer en ambulance, zonder de drie toestandsmachines aan te raken. Een
  wagen die met de lichten uit terugrijdt is geen melding meer. De plek van de melding zelf is al
  een incident (schoten, brand, explosie, aanrijding).
- *Eén buffer voor de actieve cellen, geen twee.* `settle()` loopt in een module die als laatste wordt
  toegevoegd (`incident-cells`), na alle producenten en lezers van de stap; wat fase 4 in stap N leest
  is dus altijd de uitkomst van het eind van stap N−1.
- *De snapshot heeft een nieuwe sleutel `incidents`, die golden niet meehasht* (net als `spatial`):
  een nieuwe sleutel zou de hash veranderen zonder dat het gedrag verandert. **De hash is niet
  hernieuwd** en golden is groen. Pas als fase 4 incidenten laat meesturen, gaan ze in de hash.
- *Geen eigen scenario.* Het register is onzichtbaar tot stap 5 (de debugweergave, die er een
  krijgt); de test gebruikt `fire-dispatch` (explosie, twee branden, brandweer, schot) en
  `spatial.spec` (explosies en een aanrijding: er staat nu iemand voor de vluchtende auto).

Actieve cellen: de cellen van 32 m (`SpatialCells`, dezelfde rekensom als de index, uit `Grid` gehaald)
die een cirkel rond de speler (`playerRadius`, 96 m) of een incident raakt, plus de cel waarin het
incident staat (ook buiten de grond: dan de randcel). `active(x, z)` en `activeCells()` (oplopend).
De stralen en tijden zijn beginwaarden; het ontwerp van fase 4 stelt ze bij.

Controle: `tests/unit/incidents.test.ts` (volgorde van ids, einde in simulatietijd ook bij tijdschaal
¼, samenvoegen per bron en afstand, `extend`/`finish`/`move`, actieve cellen tegen een controle van
elke cel met willekeurige punten ver buiten de grond en straal 0, branden, instellingen uit het
stadsbestand); met opzet gebroken code (de eigen cel vergeten, een verkeerde afstand tot de cel) valt
erdoor. `tests/e2e/incidents.spec.ts` (groep `vehicles`), `spatial.spec` met aanrijding, golden
ongewijzigd.

**Meting (`perf:baseline`, 800 lots, seed 1, voor en na in dezelfde sessie).** Stap gem. 7,18 → 6,93 ms,
p95 9,5 → 10,4, p99 28,4 → 16,2; `cars.update` 3,06 → 2,98, `pedestrians.update` 1,39 → 1,42, Rapier
1,98 → 1,97. Binnen de ruis: zonder incidenten kost het register per stap alleen de cellen rond de
speler (~50 cellen).


**Stand van stap 5.** `&grid=1` (scenario `spatial-grid` heeft het vanzelf aan) tekent de grenzen van
de cellen van 32 m, de actieve cellen oranje en per cel het aantal per laag, voor de cellen rond
waar je naar kijkt (`src/game/spatialView.ts`, zie [explosions](../explosions.md#seeing-the-index)).
`mc.snapshot().spatial.layers` heeft per laag `items`, `queries`, `bins` en `step` (de vragen en
indelingen van de laatste simulatiestap alleen; `SpatialLayers.beginStep`/`endStep` in `World.step`).

Afwijkingen van de opdracht, met reden:
- *`&grid=1` bestond nog niet* (ontwerp punt 11 nam dat aan): het raster van 1 m staat altijd aan en
  gaat met **G** uit. `&grid=1` is nieuw; **G** verbergt de cellen mee.
- *Lezen zonder in te delen.* `MovingGrid.cellCounts` (deelde in, en telde dat als `bins`) is
  vervangen door `count()` en `countCells()` op elke laag: die lezen de eigenaar en raken de index
  niet. `countCells` nummert cellen als het incidentenregister (`rij × nx + kolom`); de lagen zelf
  nummeren per kolom.

Controle: `tests/unit/spatial.test.ts` (aantallen per cel, de stapteller), `tests/e2e/spatialView.spec.ts`
(groep `buildings`: de oranje cellen zijn de actieve, ook naast de diagonaal; tekenen deelt niet in en
vraagt niets), golden ongewijzigd.

**Meting (`perf:baseline`, 800 lots, seed 1, weergave uit; drie paren voor → na).** Stap gem.
10,05 → 10,59, 8,71 → 9,07 en (in omgekeerde volgorde gemeten) 7,48 → 7,20 ms. Dezelfde code gaf
7,48 tot 10,05 ms: de machine schommelde veel meer dan het verschil, dat van teken wisselt. Geen
aantoonbare vertraging. Met de weergave aan is niet gemeten.


### Fase 3: rendering en LOD (GPU)

| | Stap | Model |
|---|---|---|
| ☐ | Gebouwen: vier detailniveaus, goedkope ramen op afstand | Opus 5.5 |
| ☐ | HLOD voor verre bouwblokken onderzoeken, alleen beschadigde chunk opnieuw bouwen | Opus 5.5 |
| ☐ | Auto's: vereenvoudigde modellen op afstand (geen losse wielen) | Opus 5.5 |
| ☐ | Vegetatie op afstand goedkoper (silhouet, struiken weg) | Sonnet 5.5 |
| ☐ | Chunkgroottes vergelijken; schaduwen en ambient occlusion apart meten | Sonnet 5.5 |

Klaar als: triangles in bovenaanzicht bij 1200 lots < 800 k, en de GPU-meting van de gebruiker het
doel haalt (≥ 45 fps bovenaanzicht bij 800 lots).

### Fase 4: schaalbare simulatie (simulation LOD)

| | Stap | Bestanden | Model | Verwacht (wegwerpproef, 1200 lots) |
|---|---|---|---|---|
| ☑ | 4.1 Ontwerp: zones op basis van speler en incidenten (nooit de camera), updatefrequenties, overgangen, reproduceerbaarheid (zie "Ontwerp fase 4") | | Opus 5.5 (xhigh) | |
| ☑ | 4.2 Niveaus en ritme (zie "Stand van stap 4.2"): niveau per cel in het register, beurten op de stapteller met schuldtijd, instellingen, `simLod=0`, `simLodCheck=1`, `mc.snapshot().lod`, golden aan en uit, overgangsscenario's; wandelaars erop (1/2/8 in plaats van `rateTiers`) | `src/incidents/`, `src/people/pedestrians/`, `src/people/settings.ts`, `src/api/testApi.ts`, `src/scenarios/`, `tests/e2e/golden.spec.ts` | Opus 5.5 (xhigh) | `pedestrians.update` 2,0 → ~1,4 ms |
| ☑ | 4.3 Verkeer op afstand (zie "Stand van stap 4.3"): beslissen 1/2/4, rijden elke stap; altijd-vol-regels (hulpdiensten, vluchten, verdoofd, inhalen), naderingen bewaard tot de volgende beslissing, timers op schuldtijd, vangnet in `move`, incidentsoort `flee`; overgangstests (rij bij een kruising, zebra, vluchtende auto, wekken) | `src/cars/traffic.ts`, `src/cars/carsModule.ts`, `src/cars/settings.ts`, `src/incidents/` | Opus 5.5 (xhigh) | `cars.update` 4,5 → ~2,7 ms |
| ☑ | 4.4 (zie "Stand van stap 4.4") Rapier: verre rijdende auto's (en fietsframes) zonder actieve body; schoten en raketten raken ze via de laag `cars` in `castShot` | `src/cars/carsModule.ts`, `src/bicycles/`, `src/weapon/cast.ts` | Opus 5.5 | Rapier −0,9 ms |
| ☑ | 4.5 (zie "Stand van stap 4.5") Rapier: een persoon heeft alleen een body als iets hem nodig heeft (binnen `bodyRange`, gewond, bemanning, berijder, patiënt) | `src/people/`, `src/services/`, `src/bicycles/`, `src/weapon/cast.ts` | Opus 5.5 | Rapier −0,9 ms (800 lots −0,5) |
| – | 4.6 **Vervalt** (22-12-2026): de drukke meting na 4.9 laat 1,73 ms ruimte, de grens was 0,5 ms (zie "Stand van stap 4.9"). Wat het zou doen: mensen in `Traffic.index` bijwerken (wie bewoog) in plaats van elke stap opnieuw, met dezelfde volgorde per cel | `src/cars/traffic.ts`, `src/cars/carsModule.ts`, `src/people/pedestrians/` | Opus 5.5 | −0,4 tot −0,6 ms |
| ☑ | 4.7 Raketpiek (open deel van 1d; zie "Stand van stap 4.7"): colliders van een wrak over stappen verdeeld, dichtst bij de inslag eerst, het oude gebouw als tijdelijke vervanger | `src/buildings/partColliders.ts`, `buildingsModule.ts`, `src/weapon/cast.ts` | Opus 5.5 | raket voorbereid < 50 ms (headless; gehaald: 66,7 → 9,5) |
| ☑ | 4.8 Afsluiten (zie "Stand van stap 4.8"): drukke meting (scenario chaos uit fase 0: branden, uitruk, vluchtende auto), `BASELINE_LOTS=all` met LOD aan en uit, referentie bijwerken | `tests/perf/`, `src/scenarios/` | Sonnet 5.5 | doel (b) pas na 4.9 gehaald |
| ☑ | 4.9 (zie "Stand van stap 4.9") De brandweer zoekt een stopplaats goedkoper (niet als een andere route toch niet kan, botsingstoetsen alleen langs de geplande route) en over stappen verdeeld; daarna de drukke meting herhaald | `src/services/fire.ts`, `src/cars/clearRoutes.ts` | Opus 5.6 | chaos 1200 lots ≤ 8 ms (gehaald: 17,52 → 6,27) |

Volgorde: 4.2 eerst (alles leunt op de niveaus en het ritme). Daarna 4.3 en 4.5 naast elkaar (andere
bestanden), 4.4 na 4.3 en 4.5 (`carsModule.ts`, `cast.ts`), 4.6 na 4.3–4.5 en alleen na een nieuwe
meting. 4.7 raakt alleen gebouwen en kan op elk moment. 4.8 als laatste. Auto-LOD van fase 3 zit
ook in `carsModule.ts`: niet tegelijk met 4.3 of 4.4.

**Klaar als** (aangescherpt, zie punt 7 van het ontwerp): bij seed 1 met LOD aan een stap van
gemiddeld ≤ 6 ms bij 800 lots en ≤ 8 ms bij 1200 lots (mediaan van drie runs van `perf:baseline`
op een rustige machine), ook ≤ 8 ms bij 1200 lots in de drukke meting; dezelfde seed + stappen geven
dezelfde snapshot (golden aan en uit groen, `simLodCheck` 0 overtredingen, de overgangstests groen).

**Stand van stap 4.2.** Gebouwd volgens het ontwerp hieronder (punten 1, 3 en 5), met de wandelaars
als eerste gebruiker:

- *Niveaus*: `IncidentRegistry.settle()` werkt na de actieve cellen een niveau per cel uit (een
  `Uint8Array`: 0 de actieve cellen, 1 binnen `ring` cel, 2 de rest). `level(x, z)`, `edgeCells()`,
  `levelCounts()`; voor de eerste `settle` en met de niveaus uit staat alles op 0. `Game.create`
  roept `settle()` één keer aan na de `setup` van het scenario, zodat stap 1 al niveaus heeft.
- *Ritme*: `src/incidents/rhythm.ts` (puur): `due(frame, fase, periode)` en `take(...)` voor de
  schuldtijd (`dt` zelf als de agent de stap ervoor ook aan de beurt was). De teller `filled` van de
  voetgangers is weg; ze lezen `world.clock.frame`. Een groep binnen telt elke stap af en begint
  daar ook zijn schuldtijd opnieuw, zodat zijn eerste beurt buiten geen minuten krijgt.
- *Instellingen*: `INCIDENT_SETTINGS.levels: { on, ring }`, `PEOPLE_SETTINGS.stepEvery: [1, 2, 8]`
  (gecontroleerd: machten van twee, nooit fijner verderop) in plaats van `rateTiers`. URL:
  `simLod=0`, `simLodCheck=1`.
- *Controle* (`src/incidents/lodCheck.ts`, tellers in `World.lodAudit`): `overlap`, `zebra`,
  `slack` (elke bewegende laag van de index, elke stap gelezen met `MovingGrid.peek`; een laag die in
  die stap `invalidate()` kreeg telt niet mee), en `late` (de voetgangers: geen groep langer zonder
  beurt dan de grofste periode). `full` staat klaar voor 4.3; in 4.2 is geen agent altijd vol op een
  ritme. Met `simLod=0` op golden, `junction`, `car-damage` en `bicycle-traffic`: 0, met LOD aan ook.
  Dat de controle iets ziet, toetst `lod.spec` door een auto op een andere te zetten (`overlap` en
  `slack`).
- *Testhulp*: `mc.lod(x, z)`, `mc.snapshot().lod` (aan/uit, cellen en groepen per niveau, de
  overtredingen), `edge` naast `active` in `mc.snapshot().incidents`, `level` en `turn` per wandelaar
  in `mc.walkers()`. De laatste beurt per auto in `mc.cars()` komt met 4.3: in 4.2 is dat elke stap.
- *Golden* draait twee keer (`lod-on`, `lod-off`), beide met `simLodCheck=1` (0 overtredingen),
  met de incidenten en de niveaus in de hash. Beide hashes zijn nieuw (punt 5). **Bewijs dat uit bit
  voor bit volle frequentie is**: de staat van `lod-off` na 600 stappen, zonder de nieuwe velden
  (`incidents`, `lod`, `level`, `turn`), is byte voor byte gelijk aan die van `main` met
  `rateTiers: []`. Daarmee zijn het vervangen van `filled` door `clock.frame` en de schuldtijd bij
  volle frequentie zonder gevolg.
- *Scenario's en tests* (`tests/e2e/lod.spec.ts`, groep `vehicles`): `lod-edge` (een stad van 60
  lots, de speler aan de westkant: alle drie de niveaus, met zebra's en kruisingen op de rand; in 16
  stappen 16/8/2 beurten per niveau; `mc.step(1)` × 240 = `mc.step(240)`, twee keer hetzelfde, ook
  bij tijdschaal ¼), `lod-wake` (een brand ver weg: in de stap van de melding nog niveau 2, de stap
  erna 0 en iedereen daar aan de beurt), `lod-flee` (een vluchtende auto rijdt een verre straat in:
  evenveel aangereden als met `simLod=0`; in 4.2 vanzelf gelijk, 4.3 maakt hem echt).
- *Niet in 4.2* (horen bij 4.3): `CAR_SETTINGS.traffic.decideEvery`, de incidentsoort `flee`, en de
  beurt per auto in `mc.cars()`.

Gemeten (seed 1, rustige machine, mediaan van drie runs met LOD aan; vóór: één run direct vooraf):
`pedestrians.update` 1,45 → 1,20 ms bij 800 lots, 2,20 → 1,76 ms bij 1200 lots; de stap 7,08 → 6,97
en 10,75 → 10,09 ms. Aan tegen uit in één run (`BASELINE_SIMLOD=both`): 1,10 tegen 2,16 ms en 1,71
tegen 3,56 ms (uit betekent nu iedereen elke stap, dus duurder dan de oude `rateTiers`). De verwachte
~1,4 ms bij 1200 lots wordt niet gehaald. Waarom: niveau 0 is groter dan de oude volle zone. Het zijn
alle cellen die de cirkel van 96 m raakt, tot ~140 m ver, waar het oude `rateTiers` op 80 m
(langs x of z) begon. Bij 1200 lots stappen 465 wandelaars elke stap (was 240), 375 elke 2e en
3.956 elke 8e. Dat is 1.147 tegen 1.722 groepsstappen per stap (−33%). De rest van de module hangt
niet van het ritme af (bodies bij de speler, het buurraster, de lus over de groepen), dus komt de
module zelf op −20%. Kleiner maken kan met een kleinere `playerRadius` of `ring: 0`, maar dat is een
keuze over hoe ver je volle beweging ziet, niet iets voor deze stap.

**Stand van stap 4.3.** Gebouwd volgens punt 2, 3 en 4 van het ontwerp:

- *Ritme*: `Traffic.step` krijgt een `TrafficRhythm` (stap en tijd van de klok, `level(x, z)` van het
  register, de periodes `CAR_SETTINGS.traffic.decideEvery: [1, 2, 4]`, gecontroleerd met
  `checkPeriods`). Een bestuurder beslist als hij aan de beurt is (fase: zijn `index`), als hij altijd
  vol is (`alwaysFull`: `rush`, `destination`, `flee`, `stun`, `overtake`, `pass`, `bicycleEscape`) of
  als `blast`, `panic` of `assign` hem wekte (`wake`); anders houdt hij `d.acc`. Iedereen rijdt elke
  stap. Zonder ritme (de unittests) beslist iedereen elke stap, zoals voorheen.
- *Schuldtijd*: `turnFrame`/`turnTime` per bestuurder met `take()`; de timers in `decide` (`flee`,
  `stun`, `blocked`, `bicycleEscape.remaining`) tellen die. Een nieuwe bestuurder (`turnFrame` −1)
  krijgt bij zijn eerste beslissing `dt`, ook na een vertrek uit een garage midden in een run.
- *Naderingen*: per bestuurder bewaard tot zijn volgende beslissing (en weg bij `remove` of
  vervanging), met de tijd van de beslissing; `mayCross` trekt v × leeftijd af. Een verre bestuurder
  kijkt v × (p − 1) × dt verder voor zebra's (de lus over de route en de kruisingen, niet het
  rijbaanonderzoek naar auto's en mensen).
- *Vangnet* in `move`: wie deze stap niet besliste, blijft achter de achterkant van de auto voor hem
  op zijn segment **en op het eerste segment van zijn route** (ruimer dan het ontwerp: een voorganger
  die net een kruising op reed, telt ook). Telt in `Traffic.clamped`. Op `lod-edge` na 30 s: 0.
- *Incident `flee`* (straal 25 m): `CarsModule.trackFlight` in `afterPhysics`, per vluchtende auto,
  gaat mee en sluit als de vlucht voorbij is of de auto weg is.
- *Controle*: `late` (geen bestuurder langer zonder beslissing dan 4 stappen) en `full` (elke
  altijd-volle bestuurder besliste) telt de verkeersmodule zelf.
- *Afwijking*: het niveau en de laatste beslissing per bestuurder staan niet in `mc.cars()` maar in
  `mc.traffic()` (met de bestuurders per niveau en `clamped`). Zo bleef de hash van `lod-off` die van
  4.2 zonder een hulpbewijs: het verschil is alleen de nieuwe velden, en golden hasht `mc.cars()`.
- *Golden*: `lod-off` ongewijzigd (`c6cd5b25b8d631ef`), `lod-on` nieuw (verre bestuurders beslissen
  minder vaak), beide 0 overtredingen.
- *Tests*: `tests/unit/traffic.test.ts` (alles op niveau 0 bit voor bit gelijk aan zonder ritme; 1/2/4
  per niveau; een rij bij een kruising over de grens: zelfde volgorde, geen botsing of overlap, de
  laatste ≤ 30 stappen later; een zebra: `mayCross` zegt nee zolang de auto niet meer kan stoppen of
  erop staat, in elke fase van zijn ritme (faalt zonder bewaarde naderingen en zonder de leeftijd);
  wekken; `blocked` op schuldtijd; het vangnet), `tests/e2e/lod.spec.ts` (`lod-edge`: 16/8/4
  beslissingen in 16 stappen; `lod-wake`: een geraakte verre bestuurder beslist de stap erna, een
  brand ver weg en iedereen daar beslist elke stap; `lod-flee`: het incident gaat mee, de auto beslist
  elke stap en zijn cel is vol).

**Gemeten (batch A, 4.3 + 4.4 samen)**: `BASELINE_LOTS=800,1200`, seed 1, LOD aan, één run direct
vooraf en één na `test:all`, machine rustig (geen andere sessie of test; de ruis is ~5–10%, zie
4.2). Vóór → na:

| | 800 lots | 1200 lots |
|---|---:|---:|
| Stap gemiddeld (ms) | 7,07 → 5,12 | 10,31 → 7,60 |
| Stap p95 (ms) | 10,0 → 9,6 | 13,9 → 11,6 |
| `cars.update` (ms) | 3,49 → 1,82 | 4,97 → 2,79 (verwacht ~2,7) |
| Rapier (ms) | 2,13 → 1,38 | 2,95 → 2,08 (verwacht −0,9: −0,87) |

Beide verwachtingen gehaald. De doelen van fase 4 (≤ 6 en ≤ 8 ms) worden in deze ene run gehaald;
het "klaar als" (mediaan van drie, de drukke meting) hoort bij 4.8.

**Stand van stap 4.4.** Gebouwd volgens punt 2 (Rapier, a) van het ontwerp:

- *Bodies uit*: een rijdende auto en een fietsframe op niveau 2 krijgen `setEnabled(false)` (de body
  blijft bestaan: het aantal bodies staat in golden) en worden niet meer verplaatst. In de stap dat
  ze op niveau 0 of 1 komen, gaat de body weer aan op de plek van de laatste physics-stap en
  rijdt hij in dezelfde stap door naar de plek van nu, zoals een body die altijd aan stond. Een auto
  die stopt met rijden (gestopt, terug de garage in) krijgt zijn body meteen terug.
- *Een melding wekt meteen*: `IncidentRegistry.onReport` (bij `report` en `reportNear`); de auto's
  en frames binnen de straal gaan aan en blijven die stap aan.
- **Afwijking: Rapier ziet een body die in een stap aan of uit gaat pas na de volgende physics-stap**
  (getest met rapier3d-compat 0.21: een uitgezette body wordt die stap nog geraakt, een aangezette
  nog niet; er is geen `updateSceneQueries` meer). De melding maakt een auto dus niet in dezelfde stap
  zichtbaar voor andere stralen, zoals het ontwerp aannam. Daarom kijken `castShot` en een nieuwe
  `castSolid` (`src/weapon/cast.ts`) zelf naar elke auto en elk frame waarvan de body nu uit is of bij
  de laatste physics-stap uit was: via de laag `cars` (en `bicycles`), op de plek van de laatste
  physics-stap (`rest`), met Rapiers eigen `Shape.castRayAndGetNormal` (zelfde getal als de
  wereldstraal, bit voor bit). Rapier zelf laat die colliders dan weg. `castSolid` is ingezet voor de
  drie stralen van `casualties.ts` (de grond onder iemand, de muur waar een weggeslingerd persoon
  tegen komt, de ruimte om te vallen): die lopen in de stap van een verre explosie.
- *De overige stralen* (punt 2 vroeg om een reden per straal):
  - `castShot`: alle geweren, de raket in vlucht, het richten van de raket, de politie (zichtlijn
    op de speler, 24 m): zie boven.
  - `casualties.ts` (3×): `castSolid`, zie boven.
  - `CarsModule.exitBlocked` (vertrek uit een garage): toetst ook de auto's zonder body
    (`intersectsShape`); een vertrek zonder zwaailicht is geen incident.
  - `CarsModule.servicePathClear`: alleen vaste colliders (`ONLY_FIXED`), auto's niet.
  - `buildingsModule.ts` (7×): alleen colliders van gebouwen of vaste bodies.
  - `player.ts`, `pickupsModule.ts`: rond de speler, altijd niveau 0.
  - `fire.ts` (water naar een brand), `ambulance.ts` (vrije weg voor de brancard), `police.ts`
    (plek voor de bemanning), `officers.ts` (looproute): bij een hulpdienst op een melding
    (`service`, 25 m) of een brand: niveau 0 met een ring eromheen.
  - `bicyclesModule.placeDismounted`: waar de berijder afstapt, naast zijn gevallen fiets; een val
    volgt op een treffer en dus op een melding. Een verre auto vlak naast een fiets die in de stap van
    de melding valt, ziet Rapier nog niet; daarom test hij die ook met `CarsModule.idleOverlap` (de
    vorm van de auto op zijn rustplek) en zoekt hij anders verder.
  - `testApi.ts`: een testhulp voor gebouwen.
- *Golden*: beide hashes ongewijzigd na 4.4 (`lod-on` is die van 4.3): de bodies veranderen niets aan
  wat de stad doet.
- *Test* (`lod.spec`, `lod bodies`): twee keer dezelfde stad en stappen, één keer met de verre bodies
  aan (`CarsModule.idleBodies = false`, alleen voor de vergelijking). Verre auto's hebben hun body uit
  (en geen nabije); drie schoten op een verre auto (deur en ruit, pistool en AK) geven dezelfde
  treffers (deel, punt), gaten, ruiten en schade als met body. Zonder `castIdle` faalt hij.

**Stand van stap 4.5.** Gebouwd volgens punt 2 (Rapier, b) van het ontwerp:

- *Geen body*: `person.body` is `null` voor een wandelaar die verder dan `bodyRange` (12 m) van de
  speler is of binnen is. `PeopleModule.giveBody` maakt er een (kinematisch) als hij dichtbij komt, of
  via `Casualties.of` als hij geraakt wordt of schrikt; daarna houdt hij hem. `dropBody` zet hem uit.
- *Pas weg na de physics-stap*: Rapiers stralen en overlaptoetsen zien een uitgezette body die stap
  nog wel, een verwijderde niet. `dropBody` verzamelt daarom en `PeopleModule.afterPhysics` verwijdert,
  in de volgorde van het uitzetten; wie in dezelfde stap weer dichtbij komt of geraakt wordt, houdt zijn
  body. Een nieuwe body is, net als een aangezette, pas na de volgende physics-stap te zien. Zo is een
  body er precies wanneer hij eerst aan stond, en ziet elke vraag aan Rapier hetzelfde als voorheen.
- **Afwijking: alleen wandelaars.** Geplaatste mensen (het stadsbestand, scenario's) houden hun vaste
  body, ook ver weg. In een gewone stad zijn wandelaars op een handvol na iedereen (800 lots: 409 bodies
  over van 3.601), en een geplaatst persoon staat nu overal in de weg: weghalen verandert wat
  onderstaande vragen vinden. Bemanning, berijders, patiënten en doden houden de hunne ook (uit waar hij
  nu uit is).
- *De vragen aan Rapier*:
  - laten mensen al weg: `castShot` (mensen via `people.cast`, het model en de index), `castSolid` in
    `casualties.ts`, de looproutes van agenten en ambulance, `groundHeight` van de speler,
    `servicePathClear` en de stralen op gebouwen. Daarom is er aan `cast.ts` niets nodig;
  - aanrijden (`runOver`) en explosies lezen de plek van het model, niet Rapier;
  - zien wel mensen: `exitBlocked`, de waterstraal, uitstappen van politie en fietser, `freeSpot`, de
    pickups en de character controllers van speler, vluchters en agenten. Een verre wandelaar was daar
    al onzichtbaar (body uit).
- *Golden*: nieuw, want het aantal staat in de hash. **Bewijs dat alleen dat verandert**: de staat na 600
  stappen van `lod-on` en `lod-off` zonder `physics.bodies` (905 → 109) en `physics.colliders`
  (1.919 → 1.123) is byte voor byte gelijk aan die van ervoor.
- *Twee verschillen buiten golden*, beide met een proef vastgesteld:
  - Een kind dat schrok en in dezelfde stap wegrende, zette zijn eerste stap vanaf de oude plek van zijn
    collider: een verplaatste body neemt die pas bij de physics-stap mee. Een nieuwe body staat meteen
    goed (gemeten verschil: ~9 cm).
  - Vluchters die tegen elkaar botsen, kunnen anders uitkomen. Rapier lost dat op in de volgorde van
    zijn eigen nummering: 200 losse bodies elders in de wereld veranderen de uitkomst net zo. Dezelfde
    seed en stappen geven nog steeds hetzelfde. Wie alleen vlucht, komt exact gelijk uit.
- *Tests*: `tests/unit/personBodies.test.ts` (geven, zien vanaf de volgende stap, weghalen na physics,
  houden als hij in dezelfde stap nodig is, body bij een treffer) en `lod.spec` (`lod bodies: a walker
  only has a body …`): twee keer dezelfde stad, één keer met alle bodies uitgezet in plaats van weg
  (`PeopleModule.removeBodies = false`, alleen voor de vergelijking). Een schot op een verre wandelaar
  geeft dezelfde wond en dezelfde vlucht, een explosie dezelfde gevolgen voor alle 240 mensen.

**Gemeten (4.5)**: `BASELINE_LOTS=800,1200`, seed 1, LOD aan, één run vooraf en één na 4.5. De ruis is
~5–10%; de run vooraf was bij 1200 lots trager dan de laatste van batch A (8,88 tegen 7,60 ms), in alle
modules evenveel, dus de machine. Vergelijk daar ook met batch A. Vóór → na:

| | 800 lots | 1200 lots | 1200 lots, batch A |
|---|---:|---:|---:|
| Bodies | 3.601 → 409 | 5.401 → 609 | 5.401 |
| Rapier (ms) | 1,37 → 0,78 (verwacht −0,5: −0,59) | 2,62 → 0,97 | 2,08 (verwacht −0,9: −1,1) |
| Stap gemiddeld (ms) | 5,22 → 5,05 | 8,88 → 6,79 | 7,60 |
| Stap p95 (ms) | 8,2 → 8,4 | 12,3 → 10,5 | 11,6 |

**Stand van stap 4.6: overgeslagen.** De grens was minder dan 0,5 ms ruimte onder de doelen. Rustig is
er 0,95 ms over bij 800 lots en 1,21 ms bij 1200. Druk is één keer gericht gemeten (wegwerpmeting, niet
gecommit): de sandbox met 1200 lots, vijf brandende auto's verspreid over de stad en één tot vijf
vluchtende auto's, zes blokken van 300 stappen: gemiddeld 6,7–7,1 ms per blok, dus 0,9–1,3 ms ruimte. De
sandbox heeft geen kazerne, bureau of ziekenhuis: een uitruk zat er niet in. De drukke meting van batch D
(4.8) heeft daarom het laatste woord: blijft daar minder dan 0,5 ms over, bouw 4.6 dan alsnog.

**Stand van stap 4.7.** Gebouwd volgens punt 8 van het ontwerp, in een eigen bestand
(`src/buildings/partColliders.ts`):

- *Over stappen*: `damage.collidersPerStep` (100) per stap voor alle gebouwen samen, het eerst
  geraakte gebouw eerst; binnen een gebouw op afstand tot de eerste inslag, dan index. Een tweede
  inslag verandert de volgorde niet. Een deel dat valt voor zijn beurt krijgt er geen en telt niet mee.
  Ze komen in `update`, dus de eerste honderd in de stap na de inslag.
- *Geen gat*: de oude colliders gaan pas weg na de physics-stap waarin Rapier de laatste nieuwe ziet.
  `strip` en `cutDown` (de nuke) halen een gebouw uit de rij; de colliders van een ruïne blijven staan.
- **Afwijking: de vervangers gelden alleen voor lopen en staan, niet voor stralen.** Het ontwerp nam
  aan dat puin geen Rapier gebruikt. Dat doet het wel (`solidBetween`, `outOf`), net als de brokken van
  een explosie, en hun stralen beginnen binnen het oude, massieve blok: ze zouden blijven hangen. Ook
  zou een kogel in het gat een inslag in de lucht achterlaten. Daarom laten `castShot`, `castSolid`,
  `blocks`, `wallAlong` en het puin de vervangers weg, en toetsen ze de wachtende delen zelf met Rapiers
  `Shape.castRayAndGetNormal` (het patroon `castIdle` van 4.4). Een schot raakt dus vanaf de stap van de
  inslag het echte deel, en een tweede raket gaat door het gat. `partOf` hoeft niets te vertalen.
- *De stap van de inslag*: vroeger vond een straal daarin het gebouw helemaal niet. Voor schoten is dat
  gat dicht; voor het puin en de mensen van die explosie is het bewust zo gebleven (zelfde gevolgen).
- *Dezelfde gevolgen*, vergeleken met de code van ervoor (wegwerpproef, niet gecommit):
  - de explosierun van `spatial.spec`: gebouwen, ruiten, puin en brokken gelijk, en voor alle 801 mensen
    dezelfde afloop. 16 vluchters staan aan het eind ergens anders (vooral wie tegen een ander botst) en
    2 auto's ~1 cm (geen schade anders). De oude code met 200 losse colliders erbij geeft precies hetzelfde aantal en dezelfde
    mensen: het is Rapiers nummering, zie "Stand van stap 4.5";
  - negen gebouwen elk in een verse stad, twee inslagen vlak na elkaar: overal dezelfde afloop;
  - vijf gebouwen na elkaar in één stad: 2 van de 800 mensen lopen anders af (een ander lichaamsdeel
    kwijt, een aanrijding meer), bij 20 en bij 100 per stap dezelfde twee. De oude code met 200 losse
    colliders heeft dat hier niet. De oorzaak is niet bewezen: een vluchter die vastloopt trekt een extra
    getal uit de gedeelde toevalsreeks van de mensen, en dat kan door de nummering komen of doordat hij
    even tegen een vervanger loopt waar al een gat zit (dat laatste volgt uit het ontwerp).
- *Tests*: `tests/unit/partColliders.test.ts` (aantal en volgorde, schot tijdens de wissel, tweede
  inslag, twee gebouwen, `strip`/`cutDown`, dak, zelfde puin bij 15 en 100.000 per stap) en twee in
  `rocket.spec` (stap voor stap gelijk aan in één keer, met jou op het dak; schoten tijdens de wissel).
  Golden ongewijzigd. `test:all`: 348 unittests en 144 van de 145 browsertests in één keer groen; één
  verkeerstest haalde onder last de starttijd van 60 s niet en slaagde daarna los vier van de vier keer.

**Gemeten (4.7)**: 800 lots, seed 1, één run vooraf en één na met `BASELINE_BLASTS=5`:

| | Vóór | Na |
|---|---:|---:|
| Raket voorbereid, mediaan (min–max) | 66,7 (23,1–95,8) ms | 9,5 (5,3–24,1) ms |
| Raket koud, mediaan | 239 ms | 208 ms |
| Duurste stap erna, mediaan van vijf | 47,4 ms | 55,6 ms (38 in de gewone run erna) |
| Stap gemiddeld | 4,39 ms | 4,44 ms (3,89 in de gewone run erna) |

- **"Geen stap erna > 50 ms" is in de ruwe cijfers niet gehaald**, en was dat ervoor ook niet: in
  twaalf inslagen kwamen 17 stappen boven 50 ms, met de oude code 19. Het is niet het werk van de
  stap: dezelfde vijf inslagen drie keer gedraaid (identieke uitkomst) hebben hun piek elke keer in een
  andere stap. Het minimum per stap over de drie runs, dus het werk zelf, is hoogstens 22,5 ms (oude code
  19,8). In een trace viel er bijna nooit garbage collection in; wat de stap dan wel onderbreekt, is niet
  uitgezocht.
- *Aantal per stap*: 100 kost ~1–3 ms per stap extra en 12–20 stappen per gebouw; 200 ~3–6 ms, 400
  ~4–15 ms. 100 blijft: de vervanger is door de stralen hierboven nauwelijks te merken, dus sneller klaar
  zijn levert niets op.
- *Een rustig wrak* kost Rapier 0,16 ms per stap (16 wrakken met 26.773 colliders: 3,4 tegen 0,9 ms, om en
  om met en zonder). Dat is onder de grens van 0,2 ms: colliders per verdieping samenvoegen is niet
  nodig. Het telt wel op: zestien wrakken kosten 2,5 ms.

**Stand van stap 4.8: gemeten; doel (b) toen niet gehaald (sinds 4.9 wel, zie "Stand van stap 4.9").**

- *Scenario's* (`src/scenarios/measure.ts`): `measure-buildings`, `-walkers`, `-traffic`, `-dense`,
  `-chaos` en `-wrecks`, te kiezen met `BASELINE_CASES` (zie "Meten"). Zonder die variabele meet
  `perf:baseline` hetzelfde als voorheen. `perf:compare` zette bij "LOD off"-rijen de moduletijden van
  LOD aan; dat is hersteld.
- *Chaos*: vijf brandende geparkeerde auto's (blussen: een andere vliegt aan), gewonde wandelaars, elke
  5 s een schot van jou en een auto die blijft vluchten. Alles met bestaande spelfuncties, geen
  explosies. Twee dingen moest het scenario zelf regelen om voertuigen op weg te krijgen: **twee
  ziekenhuizen** (met één kwam er in de proef bij 800 lots geen ambulance uit) en **de straatbomen
  binnen 12 m van de uitrit van de kazerne gekapt** (bij 1200 lots, seed 1, staat er een in de bocht
  en kan de brandweer nooit weg).
  *Later opgelost (22-12-2026):* uitritten van stations blijven vrij van bomen, elke stalling heeft een
  weg naar de rijbaan en het verkeer houdt ruimte vrij (zie [Service exits](../cars.md#service-exits)), ook
  voor de patrouillewagen hieronder. Beide hulpmiddelen staan nog in het scenario, zodat de opzet gelijk
  blijft: bij 800 en 1200 lots (seed 1) staan de stations op dezelfde kavels, alleen een of twee
  straatbomen verschillen. De voertuigen rijden nu wel anders, dus chaos-metingen van vóór deze wijziging
  zijn niet zonder meer vergelijkbaar; er is nog niet opnieuw gemeten.
- *Wat er tijdens de gemeten stappen gebeurde* (600 stappen): steeds vijf branden en een vluchtende auto
  (~103 m). 800 lots: brandweer onderweg (11 m), twee ambulances (16 en 19 m), patrouillewagen (8 m).
  1200 lots: brandweer onderweg (45 m), twee ambulances (16 en 22 m); **de patrouillewagen staat vast**
  bij zijn uitrit achter stilstaand verkeer. De voertuigen komen door het verkeer maar langzaam vooruit.

Metingen: seed 1, LOD aan, rustige machine aan de lader, stap gemiddeld in ms.

| | Runs | Mediaan | Doel |
|---|---|---:|---:|
| (a) sandbox, 800 lots | 4,28 · 4,23 · 4,59 | **4,28** | ≤ 6, gehaald |
| (a) sandbox, 1200 lots | 6,38 · 6,16 · 5,84 | **6,16** | ≤ 8, gehaald |
| chaos, 800 lots | 4,78 · 4,60 · 4,11 | 4,60 | – |
| (b) chaos, 1200 lots | 17,52 · 19,41 · 15,69 | **17,52** | ≤ 8, **niet gehaald** |

  Wat de modules in chaos bij 1200 lots kosten (ms per stap, mediaan van de drie runs):

  | `cars.update` | `pedestrians.update` | Rapier | `people.update` | `blast.after` |
  |---:|---:|---:|---:|---:|
  | 3,45 | 1,66 | 1,08 | 0,21 | 0,13 |

  Samen ~6,5 ms, en `fire-service.after` staat er niet bij (ook niet in `reference.json`): de meting
  neemt het gemiddelde over de gemeten stappen 1–300 zonder probe en de verdeling per module over
  stappen 301–600. Beide lange stappen vielen in het eerste blok.

- **(b) komt door twee stappen.** De p95 in die runs is 7,3–11,4 ms. In de 300 gemeten stappen zitten twee
  stappen van 1,3–1,5 s, allebei in `fire-service.after`: de brandweer zoekt een stopplaats bij een
  brand (`findStop`, met per kandidaat een route en een botsingstoets langs de weg). Zonder die twee
  stappen is het gemiddelde 5,8–6,1 ms (drie herhalingen van een gerichte meting, niet gecommit). Het
  is spelgedrag dat er al was, niet iets van het scenario; bij 800 lots komt het niet voor. Het scenario
  en het doel zijn niet aangepast.
  Waarschijnlijk keert het terug zolang de wagen vastzit (afgeleid uit de code en de tijden, niet
  apart gemeten): de twee stappen liggen 45 stappen uit elkaar, precies `response.retry` (0,75 s), en
  een geblokkeerde brandweerwagen zoekt elke keer opnieuw; een zoektocht zonder resultaat gaat alle
  kandidaten af. "Twee" is wat in het venster viel.
- **(c) Aan tegen uit in dezelfde run** (`BASELINE_LOTS=all BASELINE_SIMLOD=both`):

  | | 200 | 400 | 800 | 1200 |
  |---|---:|---:|---:|---:|
  | LOD aan (ms) | 1,60 | 2,67 | 4,59 | 5,84 |
  | LOD uit (ms) | 2,87 | 3,26 | 7,23 | 10,17 |
  | Winst | −44% | −18% | −37% | −43% |

- **(d)** zie hieronder bij "Tests".
- **Wrakken** (apart, telt niet voor (b)): chaos met 16 beschadigde gebouwen bij 1200 lots, in dezelfde
  run als chaos zonder: 15,71 → 20,65 ms; Rapier 1,03 → 4,69 ms (36.618 colliders meer, ~0,23 ms per
  wrak). Ook hier zitten de twee zoekstappen in beide cijfers. Met wrakken is er onder 8 ms geen ruimte
  meer: zonder de zoekstappen ~11 ms (één gerichte meting).
- **Overige scenario's bij 800 lots** (één run): alleen gebouwen 0,73 ms, alleen voetgangers 2,07,
  alleen verkeer 2,35, dicht (7.990 mensen) 8,08 (p95 14,7, p99 34).
- **Stap 4.6: toen nog open (besluit: zie "Stand van stap 4.9").** De regel (minder dan 0,5 ms ruimte onder 8 ms) is geraakt: chaos bij 1200
  lots laat geen ruimte. Maar niet door wat 4.6 verandert: `Traffic.index` wint 0,4–0,6 ms en doet niets aan een stap van 1,5 s. Zonder de zoekstappen
  is er ~2 ms over. **Voorstel: eerst 4.9, dan chaos opnieuw meten en dan over 4.6 beslissen.**
- **Tests**: `npm run test:all` op db8ee52: typecheck, 348 unittests en 145 van de 146 browsertests groen; één
  `lod bodies`-test haalde onder last de laadtijd van 90 s niet en slaagde daarna los (8 s). Golden
  ongewijzigd (aan en uit), `simLodCheck` 0 overtredingen, de overgangstests groen.

**Stand van stap 4.9: gebouwd; doel (b) is gehaald en fase 4 is af.**

- *Oorzaak*, gemeten in chaos bij 1200 lots, seed 1 (wegwerpmeting, niet gecommit). Dat een geblokkeerde
  wagen bij elke `retry` opnieuw zoekt en dan alle kandidaten afgaat, klopt: vier keer achter elkaar,
  1,4–1,6 s per keer. Maar **de routes werden gewoon gevonden en daarna geweigerd**: de wagen had zijn
  kruising al geclaimd (`committed`), en dan neemt `Traffic.assign` nooit een andere route aan. Per zoektocht:

  | | Aantal | Kosten |
  |---|---:|---:|
  | Kandidaten (stopplaatsen) | 8, waarvan 7 met water op de brand | < 1 ms |
  | Routes | 7, allemaal gevonden en geweigerd | ~40 ms |
  | Toetsen van een wegdeel | 17.040 (van 2.434 verschillende) | 1.550 ms |
  | Botsingstoetsen (één per halve meter) | ~940.000 | ~1,65 µs per stuk |

  Ook de gewone uitruk in stap 0 kostte zo 438 ms, met één kandidaat.
- *Goedkoper, zelfde antwoord*:
  - geen zoektocht naar een stop als de wagen toch geen andere route kan krijgen (`Traffic.canAssign`, dezelfde regel als `assign`);
  - `src/cars/clearRoutes.ts` plant eerst de route en toetst alleen de wegdelen daarop; staat er iets,
    dan valt dat deel weg en plant hij opnieuw. Alle kandidaten van een zoektocht delen dat werk;
  - vergeleken met de oude code (wegwerpproef): 117 zoektochten bij 800 en 1200 lots, waarvan 77 met een
    stop: overal dezelfde stop en route (18 vanuit de kazerne, alleen bij 800 lots; de rest vanaf de weg). 27 zoektochten samen: 3,4–4,0 s → 0,1 s.
- *Over stappen*: `fire.response.searchPerStep` (500): bekeken rijstroken, geplande wegdelen en getoetste
  standen per stap, een aantal en geen tijd. In die vergelijking kostte een brand hoogstens ~6.000, dus een
  stap of twaalf (0,2 s). Zijn alle stops onbereikbaar, dan plant hij steeds opnieuw: in de zware proef
  hieronder ~66.000, dus ~130 stappen (~2,2 s). Met 1000 per stap kwamen de eerste stappen van een verse pagina op 5–8 ms.
  De zoektocht stopt als de wagen verder rijdt, zijn melding of doel verandert of hij uitvalt. Een
  gevonden stop, het bereik van het water en de uitrit worden vlak voor vertrek nog eens getoetst; de weg
  ertussen niet.
- *Ander gedrag*: de vertraging hierboven, en wat daaruit volgt als een zoektocht lang duurt. De volgende
  poging begint dan pas na afloop in plaats van elke 0,75 s; een onbereikbare eerste brand houdt de volgende
  brand of de terugrit zo lang op; de wagen moet al die tijd stilstaan, anders begint hij later opnieuw; en
  wat er intussen op een al getoetste weg komt te staan, merkt hij niet. De terugrit en de oefenrit gaan door dezelfde zoektocht.
- *Ambulance en politie*: de ambulance gebruikte dezelfde dure toets, maar alleen als er omgevallen
  fietsen liggen; die gaat nu ook via `ClearRoutes` (zelfde route), nog wel in één stap. De politie toetst
  geen botsingen en bekijkt een vast aantal stops: niets veranderd.

**Gemeten (4.9)**: seed 1, LOD aan, rustige machine, stap gemiddeld in ms.

| | Vóór (4.8) | Na | Doel |
|---|---:|---:|---:|
| (b) chaos, 1200 lots | 17,52 (mediaan van drie) | 6,62 · 6,20 · 6,27, mediaan **6,27** | ≤ 8, **gehaald** |
| chaos, 1200 lots, p95 | 7,3–11,4 | 8,4–9,1 | – |
| (a) sandbox, 800 lots | 4,28 | 4,08 (één run) | ≤ 6, gehaald |
| (a) sandbox, 1200 lots | 6,16 | 6,25 (één run) | ≤ 8, gehaald |

- *Duurste stap van de brandweer*, over 3.000 stappen chaos bij 1200 lots: 4,9 ms (de uitruk op een verse
  pagina; ervoor 1.607 ms in de eerste 2.100 stappen). Omdat de wagen daar bij een kruising vaststaat en dus niet meer zoekt, ook een
  zwaardere proef: de wagen vastgezet op een plek waar hij wel mag zoeken, en alle stops onbereikbaar.
  Ruim 2.200 stappen geblokkeerd en 13 zoektochten zonder resultaat: hoogstens 4,4 ms in een stap,
  gemiddeld 1,0 ms per stap zolang hij zoekt.
- **Besluit over 4.6: niet nodig.** Er is 1,73 ms ruimte onder 8 ms; de grens was 0,5 ms.
- De referentie (`reference.json`) is niet bijgewerkt: deze meting had geen 200 en 400 lots.
- *Tests*: `tests/unit/clearRoutes.test.ts` (dezelfde route als alles toetsen), `tests/unit/fireSearch.test.ts`
  (begrensd werk, ook bij een geblokkeerde wagen zonder resultaat; stoppen; opnieuw toetsen) en één in
  `fireDispatch.spec` (stap voor stap gelijk aan in één keer). Golden ongewijzigd. `npm run test:all` op 2c8e74c: typecheck,
  354 unittests en 147 browsertests, alles in één keer groen.
- *Niet opgelost, spelgedrag bij 1200 lots, seed 1*: de straatboom in de uitrit van de kazerne, de
  patrouillewagen die achter verkeer vaststaat, en wat veel wrakken Rapier kosten.

#### Ontwerp fase 4 (21-12-2026)

**Wat het nu kost.** `perf:baseline`, seed 1, één run op een rustige machine (de eerste run viel
samen met metingen en tests van een andere sessie en telt niet):

| | 800 lots | 1200 lots |
|---|---:|---:|
| Stap gemiddeld / p95 (ms) | 6,65 / 9,9 | 10,23 / 14,4 |
| `cars.update` / `pedestrians.update` / Rapier (ms) | 2,68 / 1,30 / 1,92 | 4,50 / 2,03 / 2,86 |

Het profiel bij 1200 lots (`PROFILE_LOTS=1200 npm run perf:profile`) zet het beslissen van het
verkeer bovenaan: `decide` 14%, `sampleAt` 7%, `isOccupied` 3% en `cell` 1% eigen tijd. Daarna komen
de wandelaars (`walk` 6%, `lead` 3%, `avoid` 3%, `spot` 2%), Rapier (de wasm-functies samen ~15–20%)
en `Traffic.index` met `put` (7%).

Een wegwerpproef (niet gecommit) zette in één pagina na elkaar telkens één hefboom aan, alleen
buiten de actieve cellen, elke keer 300 stappen. De speler stond op zijn beginplek en er waren geen
incidenten. De machine schommelde vandaag veel: dezelfde code gaf aan het begin en het eind van een
run tot 10% verschil (`base`/`base2`). Alleen grotere verschillen tellen.

| | 800 lots | 1200 lots |
|---|---:|---:|
| Cellen van 32 m (de stad: m) | 1.369 (1.190 × 1.180) | 2.116 (1.360 × 1.460) |
| Actief (speler, 96 m) / met een ring van één cel | 42 / 74 | 43 / 75 |
| Bestuurders in een actieve cel | 17 van 400 | 16 van 600 |
| Wandelaars in een actieve cel | 348 van 3.196 | 466 van 4.796 |
| Rapier-bodies, waarvan mensen (allemaal uitgeschakeld op wie binnen 12 m staat na) | 3.601, 3.196 | 5.401, 4.796 |

ms per stap, het blok dat de hefboom raakt (`base`–`base2` ernaast):

| Hefboom | Blok | 800 lots | 1200 lots |
|---|---|---:|---:|
| geen (`base`–`base2`) | `cars.update` | 3,4–3,9 | 4,9–6,4 |
| verkeer beslist elke 4e stap, rijdt elke stap | `cars.update` | 1,6 | 2,7 |
| verkeer beslist én rijdt elke 4e stap (met 4 × dt) | `cars.update` | 1,8 | 3,2 |
| beslissen per niveau (actief / ring / ver) 1/2/4, 1/2/8, 1/4/16 | `cars.update` | – | 2,7 / 2,3 / 2,1 |
| `Traffic.index` los: met alle mensen / zonder mensen | | 0,63 / 0,19 | 0,85 / 0,34 |
| de lijst `{x, z}` van alle mensen die `CarsModule.update` elke stap maakt | | 0,12 | 0,13 |
| geen (`base`–`base2`) | `pedestrians.update` | 1,2–1,7 | 1,9–2,5 |
| wandelaars per niveau 1/2/8, 1/4/16 | `pedestrians.update` | – (run verstoord) | 1,4 / 1,1 |
| geen (`base`–`base2`) | Rapier | 1,9–2,6 | 2,8–3,0 |
| bodies van verre rijdende auto's elke 4e stap / nooit verplaatst | Rapier | 1,5 / 1,3 | 2,3 / 2,0 |
| Rapier los (`physics.step()` zonder modules): alles / 207 colliders aan | Rapier | 1,16 / 1,07 | 1,74 / 1,68 |
| Rapier los, auto's uit, de mensen-bodies weg (verwijderd, niet uitgeschakeld): 0 → ¼ → ½ → ¾ → alle | Rapier | 1,0 → … → 0,5 | 1,5 → 1,3 → 1,1 → 0,9 → 0,6 |
| alles samen (ver verkeer beslist en rijdt elke 4e stap, wandelaars 4/8 voorbij 96/160 m, verre auto-bodies stil) | stap | 4,0 (`base` 7,2–8,0) | 6,9 (`base` 10,4–11,4) |
| de niveaus afleiden uit de actieve cellen (twee ringen) | | 0,02 | 0,02 |

Wat dat zegt:

1. **Bijna alles is ver.** Bij 1200 lots staat 3,5% van de cellen op niveau 0 of 1; daar rijden
   16 van de 600 auto's en lopen 466 van de 4.796 wandelaars (de speler begint in het drukke centrum).
2. **Het beslissen kost, niet het rijden.** Minder vaak beslissen haalt `cars.update` bij 1200 lots
   van ~5,5 naar 2,7 ms. Ook minder vaak rijden wint daar niets bij (3,2). Dus rijden alle auto's elke
   stap. Dat is ook nodig voor het bovenaanzicht: een auto die maar 15 keer per seconde verspringt,
   zie je haperen.
3. **Rapier heeft een vloer die met het aantal bodies groeit, ook uitgeschakelde.** ~0,19 µs per
   body per stap. De 4.796 mensen-bodies kosten bij 1200 lots ~0,9 ms (bij 800 lots ~0,5), terwijl er
   alleen binnen 12 m van de speler een aan staat. Uitgeschakelde colliders kosten bijna niets (207 of
   6.049 aan: 1,68 tegen 1,74 ms). De bewegende kinematische bodies van 600 rijdende auto's kosten
   nog ~0,9 ms. Slapen is geen hefboom: een rustige stad heeft 0 dynamische bodies, en puin vliegt
   zonder Rapier.
4. **`Traffic.index` deelt elke stap alle mensen opnieuw in**: 0,5 ms van zijn 0,85 bij 1200 lots,
   plus 0,13 ms voor de lijst. Minder vaak beslissen verandert daar niets aan.
5. **Samen haalt het de doelen in een rustige stad met ruimte**: ~4 ms bij 800 en ~7 ms bij 1200 lots
   met alleen verkeer, wandelaars en verre auto-bodies. De mensen-bodies (4.5) en de index (4.6) zijn
   de reserve voor incidenten en voor de ruis van de machine.

**Beslissingen.**

1. **Zones: drie niveaus uit de actieve cellen, de cellen blijven 32 m.**
   - *Niveau 0 (vol)*: de actieve cellen van het register zoals stap 4 ze bepaalt: elke cel die de
     cirkel van `playerRadius` (96 m) rond de speler raakt, of de cirkel rond een incident, plus de
     eigen cel. *Niveau 1 (rand)*: elke cel binnen `ring` (1) cel van een cel op niveau 0, ook
     diagonaal. *Niveau 2 (ver)*: de rest.
   - Nooit de camera, het detailniveau of echte tijd. In bovenaanzicht blijft de speler waar hij
     stond. De rest van de stad is dan ver en moet er nog steeds goed uitzien. Daarom wordt de
     beweging van het verkeer nooit grover: auto's rijden elke stap (punt 2). Wandelaars wel: vanaf
     ~130 m verspringen ze 0,17 m, 7,5 keer per seconde (nu elke 2e stap op 80–200 m en elke 4e
     verder). Of dat te zien is, beoordeelt de gebruiker na 4.2.
   - `settle()` werkt de niveaus aan het eind van de stap uit, na de actieve cellen: een `Uint8Array`
     per cel, door de actieve cellen met de ring uit te breiden (0,02 ms). `level(x, z)` geeft in
     stap N wat er aan het eind van stap N−1 gold, net als `active(x, z)` nu.
   - Drie niveaus, want meer levert weinig op: 1/2/8 tegen 1/4/16 scheelt bij 1200 lots nog 0,2 ms
     in het verkeer en 0,3 ms bij de wandelaars. De ring is de buffer: een auto op 50 km/h rijdt ~2,3 s
     door een cel van de rand en beslist daar elke 2e stap, dus komt hij op niveau 0 aan met een
     beslissing van hooguit één stap oud.
   - 32 m, omdat het hetzelfde raster is als dat van de index en het register (`SpatialCells`): één
     opzoeking. Kleinere cellen winnen niets: de niveaus kosten al bijna niets, en een frequentie
     hoeft niet op de meter precies. Grotere cellen maken het gebied van een incident grof (een brand
     van 15 m raakt nu 1–4 cellen).
   - Elke agent neemt het niveau van zijn eigen plek. Een bestuurder neemt dat van het midden van zijn
     auto, een groep wandelaars dat van de leider (`lx`, `lz`, zoals nu). Er is geen hysterese: van
     niveau wisselen kost niets (punten 3 en 4), dus een agent op een grens mag heen en weer gaan.

2. **Wat elk niveau doet.**

   | | niveau 0 | niveau 1 | niveau 2 |
   |---|---|---|---|
   | Verkeer: beslissen (`decide`: snelheid, voorrang, kruisingen, mensen) | elke stap | elke 2e | elke 4e |
   | Verkeer: rijden (`move`, `place`, `follow`, tekenen) | elke stap | elke stap | elke stap |
   | Wandelaars: een groep stapt (`lead`, `follow`) | elke stap | elke 2e | elke 8e |
   | Uitwijken (`avoidEvery`) | zoals nu, per stap van de groep | | |
   | Body van een rijdende auto (4.4) | aan | aan | uit |
   | Body van een persoon (4.5) | binnen `bodyRange` of als iets hem nodig heeft | | geen |

   - *Verkeer*: tussen twee beslissingen houdt een bestuurder zijn versnelling (`d.acc`) aan. Rijden
     gaat elke stap door, en daarmee ook de positie, het passeren van een kruising, de colliders en
     het tekenen. Er hapert dus niets, wakker worden vraagt geen inhaalslag van de plek, en er is geen
     teleport. De harde stop in `move` voor een kruisingsverbinding waar de bestuurder zich niet aan
     verbonden heeft, blijft staan: geen auto rijdt een kruising op zonder dat hij dat besloten heeft.
     Een vangnet in `move` houdt een auto die deze stap níet besliste achter de achterkant van zijn
     voorganger op hetzelfde segment, behalve wie inhaalt of passeert (`overtake`, `pass`: die staan
     met opzet naast een fiets of een persoon). Wie besliste, en dus alles op niveau 0 en met LOD uit,
     raakt het nooit: volle frequentie blijft bit voor bit gelijk. Het telt hoe vaak het moet
     ingrijpen (`lod.clamped`); dat hoort 0 te zijn.
   - *Altijd vol, in welke cel ook*: elke auto van een hulpdienst (ook op de terugweg met de lichten
     uit; `rush`, `destination`), een vluchtende bestuurder (`flee` > 0), een verdoofde (`stun` > 0),
     wie inhaalt of passeert (`overtake`, `pass`), een vluchtende fietser (`bicycleEscape`). Een
     bestuurder op een kruising (`committed`, `clearing`) houdt zijn niveau. Zijn reservering duurt
     zolang hij rijdt, dus elke stap. De zebra aan de uitgang dekt punt 4a. Hem vol maken zou een
     deel van de winst kosten, want rond kruisingen rijden en wachten veel auto's (niet gemeten).
   - *Wandelaars*: de periodes 1/2/8 vervangen `rateTiers` (nu 1/2/4 op 80 en 200 m van de speler).
     Bij 1200 lots 1,9–2,5 → 1,4 ms. Een verre groep verspringt 8 × 1,3/60 ≈ 0,17 m per beurt, op
     meer dan ~130 m van de speler. Mensen buiten een groep (gewonden en vluchtenden in
     `casualties.ts`, bemanning, medici, patiënten, berijders) hebben geen LOD: het zijn er weinig, en
     ze zijn waar iets gebeurt.
   - *Geparkeerde auto's* kosten per stap al niets (een vaste collider op een gedeelde body); dat
     blijft zo. Een auto die uit een garage vertrekt, is van een hulpdienst en dus vol.
   - *Fietsen* zijn bestuurders: voor hen gelden de regels van het verkeer. De fietsmodule zet rijder
     en frame elke stap op de plek van de bestuurder; hun bodies volgen de regel van 4.4.
   - *Hulpdiensten* zijn altijd vol: hun modules krijgen geen LOD, hun bestuurders staan in de lijst
     hierboven en hun bemanning loopt niet in een groep. Het incident `service` maakt het gebied rond
     een uitrukkende wagen wakker, zodat wie hij tegenkomt ook vol rekent.
   - *Rapier*: (a) een rijdende auto op niveau 2 krijgt een uitgeschakelde body, zoals de capsules van
     verre wandelaars nu. Hij gaat weer aan op zijn precieze plek in de stap dat de auto op niveau 0 of 1
     komt. Door de ring staat de speler nooit naast een auto zonder body. Schoten en raketten op een
     verre auto gaan via `castShot` (`src/weapon/cast.ts`), waar alle geweren en de vliegende raket
     al langs komen: de laag `cars` geeft de auto's zonder body langs de lijn, en elke auto toetst de
     straal op zijn box en zijn picker (`resolve`). Zo worden mensen nu al geraakt (`people.cast`, niet
     Rapier). Andere stralen die een auto kunnen raken (zichtlijnen van agenten, het bluswater, de
     ambulance, de val van een weggeslingerde persoon in `casualties.ts`) lopen waar een incident is.
     Maar een incident wekt zijn cellen pas in de volgende stap, en in zijn eigen stap kan zo'n straal
     al lopen. Daarom zet elke melding in het register (`report`, `reportNear`) de bodies van de auto's
     binnen zijn straal meteen aan, in dezelfde stap: `CarsModule` luistert naar het register en vraagt
     de laag `cars`. De afscherming van een explosie kijkt alleen naar gebouwen (`blocks` filtert op
     `byCollider`) en ziet geen auto's. 4.4 loopt de overige `castRay`s na en zegt per straal waarom hij
     geen auto zonder body kan missen.
     (b) Een persoon zonder reden voor een body heeft er geen, ook geen uitgeschakelde (verwijderd uit
     Rapier, opnieuw gemaakt als hij er een nodig heeft): punt 3 van de metingen. (c) Slapen of
     vastzetten levert nu niets op: er zijn geen dynamische bodies.

3. **Ritme en de klokregel.**
   - Een agent op niveau L met periode p_L is in stap N aan de beurt als (N + fase) mod p_L = 0, met N
     = `world.clock.frame`. De fase is een vast geheel getal: `driver.index` of `group.id`. Die spreidt
     de agents al gelijk over de periode. Een trek uit `world.rng` (`next()`) zou elke latere reeks
     verschuiven, en een `fork` per agent geeft niets beters dan de index. Ook geen eigen teller van een module:
     `filled` in de voetgangers gaat weg; er is één teller voor iedereen.
   - De periodes zijn machten van twee (1, 2, 4, 8). Wie op een grove periode aan de beurt is, is dat
     ook op elke fijnere, dus een niveauwissel slaat nooit langer een beurt over dan de grovere
     periode.
   - *Schuldtijd*: elke agent onthoudt de simulatietijd van zijn laatste beurt. Een beurt na
     overgeslagen stappen krijgt `clock.time − laatste`, niet `p × dt`. Nu nemen de voetgangers
     `every × dt`, en dat klopt niet als de tijdschaal tussendoor verandert. Was de agent de stap
     ervoor ook aan de beurt (altijd op niveau 0), dan krijgt hij `dt` zelf, niet het verschil. Zo blijven
     niveau 0 en LOD uit bit voor bit wat ze nu zijn: `(t + dt) − t` is in drijvende komma niet altijd
     `dt`.
   - Timers die in `decide` lopen (`flee`, `stun`, `bicycleEscape.remaining`, `blocked`) tellen de
     schuldtijd. Timers die in `move` lopen (`wait`, `rolled`) blijven op `dt`, want `move` draait elke
     stap.
   - *Wekken per agent*: wat de toestand van een agent verandert, maakt hem in de volgende stap aan de
     beurt, wat zijn ritme ook is: `Traffic.blast`, `panic`, `remove` en `assign`. (Een geraakte wandelaar
     verlaat zijn groep toch.)
   - Het niveau van stap N verandert binnen de stap niet (punt 1), dus de volgorde van de modules
     maakt niets uit.
   - *Instellingen* (regel 7, ook via een stadsbestand):
     - `INCIDENT_SETTINGS.levels` met `on` en `ring`;
     - `CAR_SETTINGS.traffic.decideEvery: [1, 2, 4]`;
     - `PEOPLE_SETTINGS.stepEvery: [1, 2, 8]`, in plaats van `rateTiers`.

     Uit gaat met `settings.incidents.levels.on: false` of de URL-optie `simLod=0`; `lod` is al de
     tekenafstand van mensen. Dan staat alles op niveau 0: om te vergelijken, voor de meting van de
     winst, en voor een test die exact gedrag ver weg nodig heeft.
   - *`slack` van de index*: een bewegende laag rekent erop dat een item binnen een stap niet verder
     springt dan zijn `slack`. Auto's rijden elke stap, dus dat blijft gelijk. Een wandelaar springt
     hooguit 0,17 m (de `slack` is 1 m). Wie later een periode langer maakt, kijkt dit opnieuw na
     (`simLodCheck` vangt het).

4. **Overgangen.**
   - *Wakker worden* (het niveau gaat omlaag): de agent is meteen aan de beurt, want periode 1 of 2
     dekt zijn fase hooguit één stap later. Zijn eerste beurt krijgt schuldtijd van hooguit (p − 1) ×
     dt. Het verkeer beslist dan opnieuw met de precieze toestand van nu; het reed elke stap, dus er
     valt geen plek in te halen. Een groep wandelaars stapt één keer met hooguit acht stappen tijd
     (≤ 0,17 m). Een teleport kan zo niet ontstaan.
   - *In slaap vallen*: er hoeft niets te gebeuren; de volgende beurt komt als hij aan de beurt is.
   - *Gemiste interacties: wat er mis kan gaan en wat het dichtzet.*
     - a. **Een auto door een persoon op een zebra.** `mayCross` leest de naderingen die `decide`
       aanmaakt (`approach`). Nu leegt `index()` die elke stap. Een verre auto die deze stap niet
       beslist, zou dan ontbreken, en een wandelaar kreeg een onterecht ja. Daarom: de naderingen van
       een bestuurder blijven staan tot zijn volgende beslissing, en `mayCross` trekt v × hun leeftijd
       af van de afstand. Een verre auto kijkt bovendien v × (p − 1) × dt verder vooruit (≤ 0,7 m bij
       50 km/h en p = 4), en wel voor beide: remmen voor een bezette zebra én een nadering vastleggen.
       Anders heeft een zebra die tussen twee beslissingen binnen bereik komt geen nadering, en
       antwoordt `mayCross` ja.
     - b. **Een auto door een auto.** Een auto op hetzelfde segment beslist hooguit drie stappen later.
       Het rijgedrag (IDM) houdt `gapStop`, en het vangnet in `move` (punt 2) maakt het zeker.
     - c. **Een rij bij een kruising op een grens.** De voorste auto toetst `enter()` op zijn beurt,
       hooguit drie stappen later. Reserveringen en `wait` zijn gedeelde toestand die elke stap
       bijgewerkt wordt. De regel bij een impasse blijft gelijk (`wait` loopt in `move`). Ver weg loopt
       een rij iets trager leeg (elke auto reageert tot 50 ms later); dat is wat "minder vaak
       simuleren" betekent.
     - d. **Een vluchtende auto die een stil gebied in rijdt.** Hij is altijd vol, en meldt een nieuwe
       incidentsoort `flee` (straal 25 m zoals `service`). Die gaat mee met de auto en eindigt met de
       vlucht. Het gebied waar hij in rijdt, is dus vanaf de volgende stap wakker. Zijn `runOver`
       draait toch elke stap, met een precieze vraag aan de index.
     - e. **Een explosie of schot ver weg.** Dat werkt in zijn eigen stap direct op zijn doelen via de
       index, precies en los van de niveaus. Zijn incident maakt het gebied vanaf de volgende stap
       wakker, en de agents die het veranderde, zijn de volgende stap aan de beurt (punt 3).
     - f. **Een hulpdienst door een stil gebied**: altijd vol, en zijn incident wekt wat hij tegenkomt.
     - g. **Een kogel of raket op een verre auto**: via `castShot` (punt 2, 4.4).
   - *Incidenten wekken direct*: in de stap na de melding, omdat `settle` aan het eind van de stap van
     de melding draait. Eerder is niet nodig, want in die stap zelf werkt het incident al rechtstreeks
     (e).

5. **Determinisme en de golden-test.**
   - *Golden draait twee keer*: `lod-on` (standaard) en `lod-off` (`simLod=0`). Welke stap welke
     hash verandert:

     | Stap | `lod-on` | `lod-off` |
     |---|---|---|
     | 4.2 | nieuw: het ritme van de wandelaars | nieuw: uit betekent iedereen elke stap, niet de oude `rateTiers` |
     | 4.3 | nieuw | blijft die van 4.2: bewijst dat schuldtijd, bewaarde naderingen en het vangnet volle frequentie bit voor bit laten (golden heeft geen vluchtende auto, dus ook geen incident `flee`) |
     | 4.4–4.6 | gelijk | gelijk |

     4.4–4.6 zijn optimalisaties. 4.4 krijgt een test dat een schot op een verre auto hetzelfde deel en
     punt raakt als met body. Golden bevat geen explosie, dus 4.7 controleert met de explosierun van
     `spatial.spec`.
   - *Incidenten gaan in de hash vanaf 4.2*: de lijst, de actieve cellen en de niveaus, want vanaf dan
     bepalen ze wat de stad doet. `spatial` blijft erbuiten (de tellers van de soundscape).
   - *Controle `?simLodCheck=1`* (zoals `spatialCheck`). Elke stap toetst hij:
     - geen twee auto's overlappen op een segment;
     - geen auto staat met zijn box over een persoon op een zebra;
     - geen item van een bewegende laag springt verder dan zijn `slack`;
     - elke altijd-volle agent had zijn beurt.

     Uitgezonderd, omdat het spel dat met opzet doet: een vluchtende auto (rijdt over zebra's en door
     mensen), wie inhaalt of passeert (staat naast een fiets of persoon op hetzelfde segment), en een
     item na `invalidate()` of `moved()` (een teleport die de eigenaar meldt). Overtredingen telt hij
     in `mc.snapshot().lod.violations`. Golden draait ermee, aan en uit, en eist 0. 4.2 draait de
     controle eerst met `simLod=0` op golden, `junction`, `car-damage` en `bicycle-traffic`: wat daar
     niet 0 is, is een verkeerde controle, geen fout van de LOD.
   - *Overgangstests*, geseed, gepauzeerd, met `mc.step`:
     - `lod-edge`: een straat over de grens van de zones, met een rij bij een kruising en een zebra.
     - `lod-wake`: een brand of explosie ver weg. De volgende stap staan die cellen op niveau 0 en is
       wie daar staat aan de beurt.
     - `lod-flee`: een auto vlucht van je weg een stil gebied in en rijdt iemand aan. Hetzelfde aantal
       aangereden als met `simLod=0`.

     4.2 maakt de scenario's en de hulpmiddelen: `mc.lod(x, z)` geeft het niveau, `mc.snapshot().lod`
     de aantallen per niveau en de overtredingen, en de laatste beurt per agent staat in `mc.cars()`
     en `mc.walkers()`. Elke stap daarna brengt zijn eigen gevallen mee, in plaats van een aparte
     teststap aan het eind.
   - *Twee keer dezelfde snapshot*: twee verse pagina's met dezelfde seed en stappen geven dezelfde
     hash. `mc.step(1)` N keer geeft hetzelfde als `mc.step(N)`. Bij tijdschaal ¼ geeft twee keer
     ook hetzelfde.
   - Grote scenario's in de e2e-tests (`town-people`, `town-crowd`, `town-buildings` met 40–100 lots,
     `sandbox`) hebben delen op meer dan 96 m. Een test die daar exact gedrag vraagt, krijgt
     `simLod=0`. De rest draait met LOD aan, want dat is het spel.

6. **Wat het kost om te weten wat actief is.**
   - Gemeten: de actieve cellen plus de niveaus kosten 0,02 ms bij 1200 lots, en per agent is het één
     opzoeking in een array. Hier valt niets te winnen.
   - *De laag `people`*: geen onderdeel van fase 4 vraagt hem elke stap. De niveaus komen uit het
     register, niet uit de mensen. Hij wordt alleen ingedeeld in een stap met een vraag (een auto die
     vlucht, een explosie, een schot), en kost dan 0,14–0,18 ms bij 1200 lots. **Het opnieuw sorteren
     (punt 4 van fase 2) gaat daarom niet in fase 4**; het hoort bij fase 6 (posities in vlakke
     arrays).
   - *Wat wel elke stap telt, is hetzelfde patroon in het verkeer*: `Traffic.index` deelt alle mensen
     opnieuw in (0,5 ms bij 1200 lots), en `CarsModule.update` maakt daarvoor een lijst met een nieuw
     object per persoon (0,13 ms). Zodra verre wandelaars maar elke 8e stap stappen, bewegen de meeste
     in een stap niet. Stap 4.6 houdt de mensen in die index vast en verplaatst ze alleen als ze
     bewogen: de wandelaars weten dat al (`dirty`), en de paar anderen gaan elke stap. Binnen een cel
     blijft de volgorde die van de mensen, dus het antwoord en golden blijven gelijk. 4.6 komt pas na
     een meting na 4.5, en alleen als de drukke meting minder dan 0,5 ms ruimte laat.

7. **Volgorde en modellen**: de tabel hierboven. Opus 5.5 op xhigh voor 4.2 en 4.3, waar het ritme
   en de overgangen gezet worden ("Modellen": determinisme over meerdere modules). Opus 5.5 voor
   4.4–4.7, want die raken meerdere modules of het determinisme van de volgorde. Sonnet 5.5 voor de
   meting en het scenario van 4.8.

   **Klaar als**, scherper dan het oude:
   - (a) `perf:baseline` met `BASELINE_LOTS=800,1200`, seed 1, drie runs op een rustige machine (geen
     andere meting of browsertest), de mediaan van de gemiddelden: ≤ 6 ms bij 800 en ≤ 8 ms bij 1200
     lots, met LOD aan.
   - (b) In de drukke meting (vijf branden verspreid over de stad, een uitruk en een vluchtende auto;
     de stappen van een explosie zelf niet meegeteld) ook ≤ 8 ms bij 1200 lots.
   - (c) De winst gemeten als aan tegen uit in dezelfde run (`perf:baseline` krijgt `BASELINE_SIMLOD`),
     omdat de machine meer schommelt dan 10%.
   - (d) Golden aan en uit groen, `simLodCheck` 0 overtredingen, de overgangstests en
     `npm run test:all` groen.

8. **Raketcolliders (het open deel van 1d): een eigen stap in fase 4 (4.7), naast de rest.**
   - De piek van een voorbereide raket (headless 48–101 ms) zit vooral in `createCollider`: één
     convexe collider per deel, ~1.200–1.900 per gebouw, in de stap van de inslag. Dat is een piek,
     geen werk per stap, en LOD op afstand helpt er niet tegen: een inslag is altijd een incident.
   - Hij hoort toch in fase 4, omdat het hetzelfde middel is: werk over stappen verdelen, in een vaste
     volgorde op de simulatieklok. "Stand van 1d" wees hem hierheen. Hij raakt alleen
     `buildingsModule.ts`, dus kan hij naast de andere stappen.
   - *Hoe*: één convexe collider per deel blijft. Zo raakt een schot nog steeds het echte deel, en
     `partOf` werkt zoals nu.
     - De delen die blijven staan krijgen hun collider vanaf de stap van de inslag, met een vast
       aantal per stap uit de instellingen (een aantal, geen tijd: dat zou echte tijd zijn; niet uit
       `DETAIL`, want het verandert de wereld). De volgorde is op afstand tot de inslag, bij gelijke
       afstand de index. Dat is deterministisch. Een deel dat valt, krijgt er geen (zoals nu).
     - Beginwaarde: 100 per stap. Een collider kost headless ~40–50 µs ("Stand van 1d": 48–101 ms voor
       ~1.200–1.900), dus ~5 ms per stap, 12–19 stappen (0,2–0,3 s) per gebouw. 4.7 meet en stelt bij:
       meer per stap is een kortere vervanging maar een duurdere stap.
     - Tot het laatste deel zijn collider heeft, blijven de oude colliders van het gebouw staan als
       vervanger (een prisma per deel van de plattegrond, plus het dak). Zolang is het gat voor Rapier
       nog dicht: een kogel stopt op de oude muur en niemand loopt erdoor. Zonder vervanger zou wie op
       het dak staat er even doorheen vallen.
     - ~~Neerkomend puin gebruikt geen Rapier en merkt er niets van.~~ Klopt niet: puin vraagt Rapier
       naar muren en begint binnen de oude colliders. Zie "Stand van stap 4.7".
   - *Ook te meten in 4.7*: na een raket blijft Rapier ~0,3–0,5 ms per wrak duurder ("Stand van 1d").
     Colliders samenvoegen per verdieping verandert welk deel een straal raakt. Dat gebeurt alleen als
     een rustig wrak echt meer dan 0,2 ms per stap kost.
   - *Klaar als (4.7)*: raket voorbereid < 50 ms headless (mediaan van `BASELINE_BLASTS=5`), geen stap
     erna > 50 ms, en de explosierun van `spatial.spec` met dezelfde gevolgen voor mensen en auto's.

### Fase 5: effectenbudget en uitbreidbaarheid

| | Stap | Model |
|---|---|---|
| ☐ | Centraal effectenbudget met prioriteit (afstand, zichtbaarheid, belang) in `DETAIL` | Opus 5.5 |
| ☐ | Meer GPU-particles (rook, vonken, stof) op de simulatieklok | Opus 5.5 |
| ☐ | Herbruikbare module voor straatobjecten (instances, LOD, collider, destructie) | Opus 5.5 |
| ☐ | Optionele automatische grafische kwaliteit (alleen presentatie) | Sonnet 5.5 |
| ☐ | Stresstest met veel gelijktijdige incidenten | Sonnet 5.5 |

### Fase 6: alleen als het daarna nog nodig is

Laadtijd (stadsgeneratie of chunkgeometrie in workers), verkeer in een worker, typed arrays voor
gemeten hotspots, occlusion culling, WebGPU. Eerst opnieuw meten.

## Wat parallel kan

Verdeling op bestanden: twee sessies mogen nooit hetzelfde bestand wijzigen.

```text
Fase 0 ──┬── 1a traffic.ts ──── 1b carsModule.ts (sync) ── 1g runOver ─┐
         ├── 1c pedestrians/ ──────────────────────────────────────────┤
         ├── 1d+1e buildingsModule.ts / fracturer.ts ──────────────────┼── meten ──┬── Fase 2 ── Fase 4 ── Fase 5
         └── 1f foliageModule.ts ───────────────────────────────────────┘           └── Fase 3 (GPU) ─────────┘
```

- **Fase 0**: de scenario's en het CPU-profiel kunnen naast elkaar; de GPU-meting doet de gebruiker
  wanneer het uitkomt.
- **Fase 1**: vier sporen tegelijk: verkeer (1a, daarna 1b en 1g, die allemaal aan `carsModule.ts`
  of `traffic.ts` zitten), voetgangers (1c), gebouwen (1d en 1e samen, hetzelfde bestand) en
  vegetatie (1f).
- **Fase 2 vóór fase 4**: simulation LOD bouwt op de index en het incidentenregister.
- **Binnen fase 4**: 4.2 (niveaus en ritme) eerst; dan 4.3 (verkeer) en 4.5 (mensen-bodies) naast
  elkaar, 4.4 (verre auto-bodies) daarna, 4.6 alleen na een nieuwe meting; 4.7 (raketcolliders, alleen
  gebouwen) kan op elk moment parallel. Zie de tabel en "Ontwerp fase 4".
- **Fase 3 naast fase 2 en 4**: rendering raakt vooral andere code. Uitzondering: auto-LOD (fase 3)
  en verkeers-LOD (fase 4) zitten allebei in `carsModule.ts`; die achter elkaar. Gebouwen-LOD en
  `panesWithin` via de index (fase 2) zitten allebei in `buildingsModule.ts`; ook achter elkaar.
- **Fase 5** na fase 2 (incidenten en index); de straatobjecten kunnen parallel aan fase 4.
- De baseline-spec is de poort voor elke fase: geen fase klaar zonder meting.

## Metingen per fase

<!-- Voeg na elke fase een regel toe: datum, fase, 800 lots stap avg/p95, 1200 lots stap avg, opmerking. -->

| Datum | Na | 800 lots stap avg (ms) | 800 p95 | 1200 lots stap avg | Opmerking |
|---|---|---:|---:|---:|---|
| 21-12-2026 | Basis | 10,2 | 13,4 | 15,5 | seed 1; frame 800 lots 20–23 ms (software) |
| 21-12-2026 | Referentie (`reference.json`) | 10,4 | 14,5 | 14,8 | `BASELINE_LOTS=all`; raket koud 460–630 ms, voorbereid 56–149 ms |
| 21-12-2026 | Fase 0: vaste raketdoelen | 10,1 | 13,5 | 15,1 | alleen de meting veranderd; raket koud 200–370 ms, voorbereid 33–120 ms (mediaan) |
| 21-12-2026 | 1a + 1b | 7,9 | 10,8 | – | seed 1, alleen 800 lots; `cars.update` 5,69 → 3,23 ms (−43%), `Traffic.step` in Node 2× sneller met dezelfde uitkomst (golden ongewijzigd). Winst: verkeersraster als vlakke array met hergebruikte lijsten (een `new Array(n)` met gaten bleek een trage dictionary), `sampleAt` zonder allocaties met vooraf berekende bochtrichtingen, alleen cellen binnen bereik. 1b: autosync één keer per getekend frame |
| 21-12-2026 | 1f: vegetatie per chunk | 9,8 | 12,6 | – | stap onveranderd (oude code zelfde run: 9,6). `foliage.sync` met bewegende camera, gem./p95: boven 0,85/1,5 → 0,12/0,2 ms, first person 0,80/1,4 → 0,11/0,2 ms (`npm run perf -- foliage`) |
| 21-12-2026 | 1c: voetgangers | 9,16 | 11,9 | – | vóór (zelfde machine, direct ervoor) 9,72 / 12,6; `pedestrians.update` 2,24 → 1,54 ms (−31%), `cars` 5,21/5,23 en Rapier 2,02/2,00 gelijk; golden ongewijzigd |
| 21-12-2026 | 1a–1c + 1f samen (main) | 6,6 | 9,5 | – | `cars` 2,92, `pedestrians` 1,35, Rapier 1,96 ms; raket voorbereid 90 ms (mediaan), stappen erna 17,7 ms |
| 21-12-2026 | + 1d, 1e, 1g | 7,4 | 10,6 | – | ruis t.o.v. de vorige regel (modules samen 6,7 ms); raket voorbereid 48–101 ms (mediaan 93), koud 138–293 ms, stappen erna 17,9 ms; zie "Stand van 1d" |
| 21-12-2026 | Fase 2, stap 3: explosies, schade, kogels en geluid via de index (`voor` en `na` op dezelfde sessie) | 11,6 (voor) → 7,1 (na) | 16,4 → 9,9 | – | zie "Stand van stap 3": `people`-sortering 0,14 ms (1200 lots); `foliage.blast` ~×400 en `panesWithin` ~×15 sneller bij 1200 lots; de stap zelf is in deze meting niet te scheiden van machineruis |
| 21-12-2026 | Fase 2, stap 4: incidentenregister (voor → na, zelfde sessie) | 7,18 → 6,93 | 9,5 → 10,4 | – | binnen de ruis; zie "Stand van stap 4" |
| 21-12-2026 | Fase 2, stap 5: debugweergave (uit; voor → na, drie paren) | 10,05 → 10,59 · 8,71 → 9,07 · 7,48 → 7,20 | 13,9 → 14,6 · 12,2 → 11,5 · 10,6 → 10,4 | – | binnen de ruis van de machine; zie "Stand van stap 5" |
| 21-12-2026 | Fase 2, alle stappen af: nieuwe referentie (`reference.json`, `BASELINE_LOTS=all`) | 7,22 | 10,2 | 11,05 | seed 1; 200 lots 1,91, 400 lots 3,55 ms. De "klaar als" van `people.cast`, `runOver` en `cars.blast` staat nog open (fase 4, zie "Stand van stap 3") |
| 21-12-2026 | Fase 4, stap 4.2: niveaus en ritme, wandelaars 1/2/8 (vóór → na, mediaan van drie) | 7,08 → 6,97 | 9,9 → 9,9 | 10,75 → 10,09 | `pedestrians.update` 1,45 → 1,20 (800) en 2,20 → 1,76 ms (1200); aan tegen uit in één run 1,10/2,16 en 1,71/3,56 ms. Verwacht ~1,4 bij 1200: niveau 0 reikt verder dan de oude 80 m, zie "Stand van stap 4.2" |
| 21-12-2026 | Fase 4, batch A (4.3 + 4.4): ver verkeer beslist 1/2/4, verre auto's zonder actieve body (vóór → na, één run elk) | 7,07 → 5,12 | 10,0 → 9,6 | 10,31 → 7,60 | `cars.update` 3,49 → 1,82 (800) en 4,97 → 2,79 ms (1200); Rapier 2,13 → 1,38 en 2,95 → 2,08 ms. Zie "Stand van stap 4.3" en "Stand van stap 4.4" |
| 22-12-2026 | Fase 4, batch B (4.5: wandelaars zonder body; 4.6 overgeslagen) (vóór → na, één run elk) | 5,22 → 5,05 | 8,2 → 8,4 | 8,88 → 6,79 | Rapier 1,37 → 0,78 (800) en 2,62 → 0,97 ms (1200); de run vooraf was bij 1200 lots traag (batch A: 7,60). Druk bij 1200 lots 6,7–7,1 ms. Zie "Stand van stap 4.5" en "Stand van stap 4.6" |
| 22-12-2026 | Fase 4, batch C (4.7: colliders van een wrak over stappen) (vóór → na, één run elk, `BASELINE_BLASTS=5`) | 4,39 → 4,44 | 7,5 → 8,2 | – | raket voorbereid 66,7 → 9,5 ms (mediaan van vijf), koud 239 → 208 ms; de stap zelf binnen de ruis (gewone run erna 3,89). Zie "Stand van stap 4.7" |
| 22-12-2026 | Fase 4, batch D (4.8: afsluitende meting; nieuwe referentie) | 4,28 | 7,4 | 6,16 | mediaan van drie; LOD uit in dezelfde run 7,23 en 10,17. Chaos bij 1200 lots 17,52 ms (doel 8, niet gehaald; zonder twee zoekstappen van de brandweer ~6). Zie "Stand van stap 4.8" |
| 22-12-2026 | Fase 4, stap 4.9: de brandweer zoekt goedkoper en over stappen; **fase 4 af** | 4,08 | 7,2 | 6,25 | één run; chaos bij 1200 lots 17,52 → 6,27 ms (mediaan van drie, doel 8). 4.6 vervalt. Referentie niet bijgewerkt. Zie "Stand van stap 4.9" |

### Spreiding tussen seeds (800 lots)

| Seed | Stap avg | p95 | p99 | `cars` | `pedestrians` | Rapier | Triangles boven |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 10,0 | 13,1 | 18,7 | 5,55 | 2,33 | 2,16 | 1,36 M |
| 7 | 10,5 | 13,7 | 19,5 | 5,51 | 2,21 | 2,09 | 1,32 M |
| 42 | 10,5 | 13,9 | 21,1 | 5,66 | 2,44 | 2,20 | 1,36 M |

De staptijd verschilt ~5% tussen seeds en ~3% tussen runs van dezelfde seed; render-CPU-tijden
~20%. Een winst kleiner dan ~5% is met deze meting niet aan te tonen.

### Spreiding van de explosiemeting (seed 1)

Twee runs met `BASELINE_LOTS=all`, dezelfde doelgebouwen. Raket in ms: mediaan (min–max) van 3.

| | 200 lots | 400 lots | 800 lots | 1200 lots |
|---|---:|---:|---:|---:|
| Koud, run 1 | 319 (91–578) | 333 (235–496) | 217 (166–339) | 203 (197–392) |
| Koud, run 2 | 366 (112–700) | 365 (268–533) | 223 (179–389) | 285 (213–356) |
| Voorbereid, run 1 | 34 (25–66) | 83 (80–92) | 112 (88–143) | 85 (73–100) |
| Voorbereid, run 2 | 33 (30–58) | 79 (63–103) | 121 (74–195) | 68 (64–72) |

De mediaan verschilt meestal ~10% tussen runs, met uitschieters van 40%: pas een verschil van meer dan ~40% in de raketregels van `perf:compare` zegt iets. Gebruik
`BASELINE_BLASTS` hoger als een stap daarop beoordeeld wordt. Bij 200 lots is run 1 een aparte
`BASELINE_LOTS=200`-run. De meting laadt eerst een opwarmpagina: zonder stapte de eerste stad van
een verse dev-server tot 30% trager (800 lots: 13,3–13,6 ms zonder, 10,1 ms met).

### GPU-meting (in te vullen door de gebruiker)

Open `http://localhost:5173/?scenario=sandbox&lots=800&perf=1&detail=medium`, loop een minuut rond
in first person en kijk daarna in bovenaanzicht (helemaal uitgezoomd) rond. Noteer uit de
timing-overlay fps, GPU-tijd en wereldsnelheid; herhaal met `lots=1200`. Let op: deze laptop heeft
ook een Radeon-iGPU; de browser gebruikte bij controle de RTX 3070.

| Datum | GPU | Lots | Weergave | fps | GPU-tijd (ms) | Wereldsnelheid |
|---|---|---:|---|---:|---:|---:|
| | RTX 3070 Laptop (ANGLE D3D11, GPU-timer beschikbaar) | 800 | first person, lopen |65 |4-5 (denk ik, niet duidelijk at ik moest aflezen Graphics card (ms)) | 70-80%|
| | | 800 | bovenaanzicht | 50 | 6-7 | 100 |
| | | 1200 | first person, lopen | 43 | 4-5 | 70 |
| | | 1200 | bovenaanzicht | 40| 6-8| 70 |
