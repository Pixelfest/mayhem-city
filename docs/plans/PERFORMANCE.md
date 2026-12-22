# Performance: plan B (structureel schaalbare stad)

800–1200 lots speelbaar, met ruimte voor meer effecten en details. Hier staan alleen de werkwijze en wat
nog open is; ontwerpen, bevindingen en metingen van wat af is staan in
[het logboek](archive/PERFORMANCE-LOG.md) (zoek er gericht in, op stap of functie).

**Doel:** bij 800 lots een simulatiestap van gemiddeld ≤ 6 ms (1200 lots: ≤ 8 ms), 60 fps in first
person, ≥ 45 fps in bovenaanzicht, 100% wereldsnelheid.

**Stand (22-12-2026):** fase 0, 1, 2 en 4 zijn af, op de open regels hieronder na. 800 lots 4,08 ms,
1200 lots 6,25 ms, chaos bij 1200 lots 6,27 ms. Sinds die datum heeft de sandbox ook politie, brandweer
en een ziekenhuis; `reference.json` is nog zonder hulpdiensten gemeten.

## Opdracht per batch

Een sessie voert een paar stappen uit die bij elkaar horen. Eén sessie tegelijk die test of meet.

1. Lees de stappen, de pagina in `docs/` voor het gebied en de bestanden in de kolom.
2. Meet **één keer vooraf**: `npm run perf:baseline` (800 lots) en `npm run perf:compare`. Wijkt het
   meer dan de ruis af van de referentie, zoek eerst uit waarom.
3. Bouw. Bij twijfel waar de tijd zit: `npm run perf:profile`.
4. Test volgens [AGENTS.md](../../AGENTS.md). Een optimalisatie laat golden gelijk; verandert de hash
   bewust, schrijf hem opnieuw (`UPDATE_GOLDEN=1`) en zeg waarom in de commit.
5. Meet **één keer achteraf** (1200 lots alleen als de stap daarover gaat). Zet de stand (kort) en een
   regel in "Metingen per fase" in het logboek; streep de stap hier af.
6. Alleen na een afgeronde fase: `BASELINE_LOTS=all` en `npm run perf:compare -- --update`.

## Open

Volgorde: fase 3 in twee of drie batches (gebouwen; daarna auto's, vegetatie en chunkgroottes), dan
fase 5 in twee of drie batches.

**Fase 0 en 1, restanten**

| | Stap | Model |
|---|---|---|
| ☐ | Lopen, draaien en uitzoomen meten (camerabeweging → `foliage.sync`, LOD-wissels) | Sonnet 5.6 |
| ◐ | 1d. Stappen na een raket < 1,3× normaal (puin); de raketpiek zelf is gehaald met 4.7 | Opus 5.6 |

### Fase 3: rendering en LOD (GPU)

| | Stap | Model |
|---|---|---|
| ☐ | Gebouwen: vier detailniveaus, goedkope ramen op afstand | Opus 5.6 |
| ☐ | HLOD voor verre bouwblokken onderzoeken, alleen beschadigde chunk opnieuw bouwen | Opus 5.6 |
| ☐ | Auto's: vereenvoudigde modellen op afstand (geen losse wielen) | Opus 5.6 |
| ☐ | Vegetatie op afstand goedkoper (silhouet, struiken weg) | Sonnet 5.6 |
| ☐ | Chunkgroottes vergelijken; schaduwen en ambient occlusion apart meten | Sonnet 5.6 |

Klaar als: triangles in bovenaanzicht bij 1200 lots < 800 k, en de GPU-meting van de gebruiker het
doel haalt (≥ 45 fps bovenaanzicht bij 800 lots).


### Fase 5: effectenbudget en uitbreidbaarheid

| | Stap | Model |
|---|---|---|
| ☐ | Centraal effectenbudget met prioriteit (afstand, zichtbaarheid, belang) in `DETAIL` | Opus 5.6 |
| ☐ | Meer GPU-particles (rook, vonken, stof) op de simulatieklok | Opus 5.6 |
| ☐ | Herbruikbare module voor straatobjecten (instances, LOD, collider, destructie) | Opus 5.6 |
| ☐ | Optionele automatische grafische kwaliteit (alleen presentatie) | Sonnet 5.6 |
| ☐ | Stresstest met veel gelijktijdige incidenten | Sonnet 5.6 |

### Fase 6: alleen als het daarna nog nodig is

Laadtijd (stadsgeneratie of chunkgeometrie in workers), verkeer in een worker, typed arrays voor
gemeten hotspots, occlusion culling, WebGPU. Eerst opnieuw meten.


## GPU-meting (in te vullen door de gebruiker)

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
- **Eén meting tegelijk per machine.** `npm run perf` deelt een lock met de
  browsertests en de commit-hook (`scripts/machine-lock.mjs`) en wacht op zijn beurt. Meet met de
  laptop aan de lader.
- Vergelijk alleen metingen van dezelfde machine (`reference.json` noemt de zijne). Headless
  Chromium tekent in software (SwiftShader): rendertijden zijn geen GPU-tijd, alleen draw calls en
  triangles zijn echte aantallen. GPU-tijd meet je zelf in de browser met `&perf=1` (zie "GPU-meting").

## Modellen

- **Opus 5.6**: standaard; alles wat meerdere modules, determinisme of een nieuw ontwerp raakt (ontwerp:
  effort xhigh).
- **Sonnet 5.6**: een afgebakende optimalisatie in één bestand met een vaste meting als acceptatie.
- **Haiku 5.5**: metingen draaien en vergelijken, tabellen bijwerken.
