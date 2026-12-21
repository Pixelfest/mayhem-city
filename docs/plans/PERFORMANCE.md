# Performance: plan B (structureel schaalbare stad)

Uitwerking van optie B uit [astra-performance-plan.md](../astra-performance-plan.md): 800–1200 lots
speelbaar, met ruimte voor meer effecten en details. Dit document houdt de voortgang bij. Werk één
fase (of één stap uit een fase) per opdracht af, meet ervoor en erna, en vink hier af.

**Doel (uit het astra-plan, §6):** bij 800 lots een simulatiestap van gemiddeld ≤ 6 ms
(1200 lots: ≤ 8 ms), 60 fps in first person, ≥ 45 fps in bovenaanzicht, 100% wereldsnelheid.

## Opdracht per stap

Voor de sessie die een stap uitvoert, naast de werkwijze in [README](README.md):

1. Lees deze stap, de pagina in `docs/` voor het gebied en de bestanden in de kolom. Noem de stap.
2. Meet vooraf: `npm run perf:baseline` en `npm run perf:compare`. Wijkt de meting meer dan de ruis
   af van de referentie, zoek eerst uit waarom (andere sessie bezig, laptop niet aan de lader).
3. Bouw de stap. Bij twijfel waar de tijd zit: `npm run perf:profile`.
4. Een optimalisatie laat het gedrag gelijk: `npx playwright test golden` blijft groen. Verandert de
   hash bewust, schrijf hem opnieuw (`UPDATE_GOLDEN=1`) en zeg waarom in de commit.
5. Test met `npm run test:changed`, en `npm run test:all` vóór de pull request.
6. Meet achteraf (`perf:baseline` + `perf:compare`), zet de verschiltabel in de PR, werk hier het
   vinkje en de tabel "Metingen per fase" bij. Na een afgeronde fase: `BASELINE_LOTS=all` meten en
   `npm run perf:compare -- --update` als nieuwe referentie.

## Meten

```powershell
npm run perf:baseline                          # 800 lots, seed 1 (~1,5 min)
$env:BASELINE_LOTS='all'; npm run perf:baseline   # 200, 400, 800, 1200 lots (~5 min)
$env:BASELINE_SEED='7'; npm run perf:baseline     # een andere seed
$env:BASELINE_BLASTS='5'; npm run perf:baseline   # 5 raketten per soort in plaats van 3
Remove-Item Env:BASELINE_LOTS, Env:BASELINE_SEED, Env:BASELINE_BLASTS -ErrorAction SilentlyContinue
npm run perf:compare                           # laatste meting naast tests/perf/reference.json
npm run perf:profile                           # CPU-profiel per functie (PROFILE_LOTS=1200)
```

- `tests/perf/baseline.spec.ts` drukt per stadsgrootte een samenvatting en de staptijd per module
  af, en schrijft `perf-results/baseline-seed<seed>.json` (git-ignored). `perf:compare` zet die naast
  de referentie en markeert tijden die meer dan 5% (de ruis) verschoven.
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
| ☐ | Scenario's voor gerichte metingen: alleen gebouwen, alleen voetgangers, alleen verkeer, dicht (8.000 mensen), chaos (explosies, branden, hulpdiensten) | Sonnet 5.5 | Te kiezen via `BASELINE_CASES`, staan in `README.md` |
| ☑ | CPU-profiel (DevTools `Profiler`) bij 800 lots, voor een normale stap en voor een raket op een gebouw: absolute tijden per functie | Opus 5.5 | Tabel "Profiel" hieronder |
| ☐ | **GPU op echte hardware** (gebruiker): `?scenario=sandbox&lots=800&perf=1`, first person, rondlopen en bovenaanzicht; fps, GPU-tijd en wereldsnelheid noteren | gebruiker + Haiku 5.5 | Tabel "GPU-meting" hieronder ingevuld |
| ☐ | Lopen, draaien en uitzoomen meten (camerabeweging → `foliage.sync`, LOD-wissels) | Sonnet 5.5 | Kolom in de baseline |

### Fase 1: snelle, veilige winst (volgorde op meting)

| | Stap | Bestanden | Model | Verwacht (schatting) |
|---|---|---|---|---|
| ☑ | 1a. `Traffic.decide` en `lanes.pointAt` versnellen: geen `filter`/`map` per stap, de cellen van `Traffic.index` (`key`, `put`) bijwerken in plaats van opnieuw vullen, alleen nabije voetgangers en obstakels bekijken | `src/cars/traffic.ts`, `src/cars/lanes.ts` | Opus 5.5 | grootste winst: `cars.update` −30–50% |
| ☑ | 1b. Visuele autosync (`sync`/`syncOne`) eenmaal per getekend frame in plaats van per stap; alleen gewijzigde matrices | `src/cars/carsModule.ts` | Sonnet 5.5 | alleen winst als er meer stappen per frame zijn (fast forward, inhalen): tot ~1 ms per extra stap bij 800 lots |
| ☑ | 1c. Voetgangers: `fillHash` bijwerken in plaats van opnieuw vullen, `lead`/`walk` minder werk per stap | `src/people/pedestrians/` | Opus 5.5 | `pedestrians.update` −20–40% (gehaald: 2,24 → 1,54 ms, −31%) |
| ◐ | 1d. Explosiepiek: gebouwen naast brandende auto's en bij tankstations vooraf laten breken (`expect`/`prefetch`), en profileren waar de tijd van een voorbereide raket zit (chunk ombouwen, colliders) en waarom de stappen erna 2× zo duur zijn (puin) | `src/buildings/buildingsModule.ts`, `fracturer.ts`, `debris.ts` | Opus 5.5 | raket < 50 ms, stappen erna < 1,3× normaal (stand: zie hieronder) |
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

| | Stap | Model |
|---|---|---|
| ☐ | Ontwerp: zones op basis van speler en incidenten (nooit de camera), updatefrequenties, overgangen, reproduceerbaarheid | Opus 5.5 (xhigh) |
| ☐ | Verkeer op afstand: voortgang langs de route, minder vaak beslissen | Opus 5.5 (xhigh) |
| ☐ | Voetgangers: de bestaande lagere frequentie voor verre groepen verder doortrekken | Opus 5.5 |
| ☐ | Incidenten activeren een gebied direct; hulpdiensten altijd volledig | Opus 5.5 |
| ☐ | Deterministische tests voor overgangen, opstoppingen, teleportatie en gemiste interacties | Opus 5.5 |
| ☐ | Rapier: verre of stilstaande bodies slapend of vast | Opus 5.5 |

Klaar als: staptijd bij 800 lots ≤ 6 ms en bij 1200 lots ≤ 8 ms, en dezelfde seed + stappen nog
steeds dezelfde snapshot geven.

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
