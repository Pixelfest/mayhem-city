# Performanceplan voor Mayhem City

Mijn advies is om **800 tot 1200 lots als nieuwe prestatiedoelstelling te nemen**, met voldoende ruimte voor toekomstige effecten, uitgebreidere gebouwen, meer verkeer en complexere destructie.

De huidige architectuur biedt daar een goede basis voor. Ik zou Three.js, Rapier en TypeScript behouden. De grootste kansen liggen in slimmer omgaan met welke delen van de stad op welk moment werk vereisen.

Ik heb de huidige codebase en bestaande performancedocumentatie geanalyseerd. Ik heb geen bestanden aangepast, geen tests gestart en de werkzaamheden in je andere IDE ongemoeid gelaten. De hieronder genoemde knelpunten zijn gebaseerd op codeanalyse. De daadwerkelijke tijdwinst moeten we nog meten.

---

## 1. Waar staan we nu?

De oorspronkelijke doelstelling in `CONTEXT.md` is 200 gebouwen, 200 auto's en 4000 mensen op een gemiddelde laptop.

Met de huidige standaardinstellingen groeit de belasting behoorlijk snel.

| Onderdeel | 200 lots | 400 lots | 800 lots | 1200 lots |
|---|---:|---:|---:|---:|
| Mensen | 800 | 1.600 | 3.200 | 4.800 |
| Auto's | 200 | 400 | 800 | 1.200 |
| Rijdende auto's | ~100 | ~200 | ~400 | ~600 |
| Gebouwen* | ~185 | ~370 | ~740 | ~1.110 |
| Bomen* | ~500 | ~1.000 | ~2.000 | ~3.000 |
| Struiken* | ~2.300 | ~4.600 | ~9.200 | ~13.800 |

\* Indicatieve extrapolatie van de bestaande metingen voor 200 lots. De werkelijke aantallen hangen onder andere af van de seed, instellingen en beschikbare ruimte.

Daar komen onder andere nog bij:

- Fietsers en fietspaden.
- Kruispunten, voetpaden en verkeersberekeningen.
- Politie, brandweer en ambulances.
- Gebouwcolliders en individuele ramen.
- Schaduwen en ambient occlusion.
- Geluid, vuur, rook, explosies en rondvliegend puin.

### Wat er al goed geregeld is

Er zijn al behoorlijk wat belangrijke optimalisaties aanwezig.

| Optimalisatie | Status |
|---|---|
| Instanced rendering van mensen | ✅ |
| Batched rendering van auto's | ✅ |
| Gebouwen samengevoegd per chunk | ✅ |
| Verschillende detailniveaus voor gebouwen | ✅ |
| Verschillende detailniveaus voor mensen en planten | ✅ |
| Ruimtelijke index voor voetgangers | ✅ |
| Ruimtelijke index voor verkeer | ✅ |
| Lagere updatefrequentie voor verre voetgangers | ✅ |
| Web Workers voor gebouwdestructie | ✅ |
| Limieten voor particles en puin | ✅ |
| GPU-timing en performance-overlay | ✅ |
| Centrale simulatieklok | ✅ |

We hoeven dus niet vanaf nul te beginnen. Vooral de manier waarop deze optimalisaties samenwerken kan beter.

### Een belangrijk bestaand meetresultaat

In [docs/game.md](D:/Github/mayhem-city/docs/game.md) staat een eerdere meting met 400 lots en 4000 voetgangers.

- Ongeveer **12 ms per simulatiestap**.
- Na invoering van het step budget ongeveer **58 fps**.
- De spelwereld draaide daarbij op ongeveer **90% van de normale snelheid**.

Dat laatste is belangrijk. De applicatie kan een redelijk vloeiend beeld tonen terwijl de simulatie ondertussen vertraagt.

Voor 60 fps hebben we slechts **16,67 ms per frame** beschikbaar. Als de simulatie daar al 12 ms van gebruikt, blijft er op de CPU weinig ruimte over voor andere werkzaamheden.

---

# 2. De belangrijkste knelpunten die ik zie

## 🔴 A. De simulatie doet nog veel werk voor de volledige stad

**Prioriteit zeer hoog**

Relevante bestanden:

- [carsModule.ts](D:/Github/mayhem-city/src/cars/carsModule.ts)
- [traffic.ts](D:/Github/mayhem-city/src/cars/traffic.ts)
- [pedestriansModule.ts](D:/Github/mayhem-city/src/people/pedestrians/pedestriansModule.ts)

De voetgangers hebben al een systeem waarbij groepen verder weg minder vaak worden bijgewerkt. Dit principe is nog niet consequent doorgevoerd naar alle andere systemen.

Bij verkeer zie ik bijvoorbeeld per simulatiestap:

- Alle aanwezige voetgangers verzamelen voor de verkeersberekeningen.
- Een ruimtelijke index opnieuw opbouwen.
- Alle actieve bestuurders hun beslissing laten nemen.
- Alle actieve bestuurders verplaatsen.
- Auto's synchroniseren met hun visuele model.
- Controleren op aanrijdingen.

Bij 800 lots kan dit 60 keer per seconde voor honderden bestuurders en duizenden mensen gebeuren.

Daarnaast loopt `runOver()` voor iedere voldoende snel vluchtende automobilist door alle mensen heen. Vooral tijdens grote incidenten kan dit duur worden.

### Mijn voorstel voor Simulation LOD

Geef verschillende delen van de stad verschillende **simulatiedetailniveaus**.

| Zone | Indicatieve afstand | Gedrag |
|---|---:|---|
| Directe omgeving | 0–75 m | Volledige simulatie, 60 Hz |
| Nabije omgeving | 75–175 m | Volledige beweging, minder frequente AI-beslissingen |
| Middelafstand | 175–350 m | Vereenvoudigde AI, 10–15 Hz |
| Ver weg | 350–600 m | Routegebaseerde simulatie, 2–5 Hz |
| Achtergrond | 600+ m | Globale voortgang en gebeurtenissen, waar mogelijk 1 Hz |

Dit zijn startwaarden om te onderzoeken.

Een auto op 500 meter afstand hoeft bijvoorbeeld niet voortdurend uitgebreid te beoordelen of hij over enkele meters moet remmen. Zijn voortgang langs een route kan goedkoper worden bijgehouden.

Wel moeten we ervoor zorgen dat:

- Verkeer bij kruispunten correct blijft functioneren.
- Mensen en auto's bij het naderen vloeiend overschakelen.
- Politie, brandweer en ambulances hun opdrachten blijven uitvoeren.
- Een explosie of andere gebeurtenis een gebied direct kan activeren.
- De simulatie reproduceerbaar blijft.
- Alleen met de camera rondkijken geen andere speluitkomst veroorzaakt.

Vooral het laatste verdient aandacht vanwege de bestaande deterministische tests. Ik zou daarom simulatiezones baseren op de speler en relevante gebeurtenissen, en de camera uitsluitend gebruiken voor visuele optimalisaties.

**Verwachte impact: zeer hoog voor de CPU.**  
**Complexiteit: hoog.**

---

## 🔴 B. Gebouwen hebben een uitgebreider LOD-systeem nodig

**Prioriteit zeer hoog**

Relevante bestanden:

- [buildingsModule.ts](D:/Github/mayhem-city/src/buildings/buildingsModule.ts)
- [model.ts](D:/Github/mayhem-city/src/buildings/model.ts)
- [buildings.md](D:/Github/mayhem-city/docs/buildings.md)

Gebouwen worden momenteel samengevoegd in chunks van 100 meter. Er is een basislaag en een detaillaag.

De detaillaag met onder andere kozijnen en vensterbanken verdwijnt op afstand. De basisgeometrie en glazen ramen blijven echter ook op grotere afstand beschikbaar voor rendering.

In de documentatie staat een eerdere optimalisatie naar ongeveer 690.000 triangles voor een stad van 200 lots.

Bij een vergelijkbare geometrische dichtheid zou dat richting de volgende aantallen kunnen gaan.

| Lots | Indicatieve gebouwgeometrie |
|---:|---:|
| 200 | 690.000 triangles |
| 400 | 1.380.000 triangles |
| 800 | 2.760.000 triangles |
| 1200 | 4.140.000 triangles |

Dit is een extrapolatie van gegenereerde geometrie. De hoeveelheid die daadwerkelijk per frame wordt getekend is afhankelijk van de camera, zichtbaarheid en detailinstellingen.

### Mijn voorstel voor vier LOD-niveaus

| Niveau | Afstand | Weergave |
|---|---:|---|
| LOD 0 | 0–60 m | Volledig gebouw, kozijnen, ramen, deuren, balkons, decoratie |
| LOD 1 | 60–150 m | Vereenvoudigde gevel, ramen en dakdetails |
| LOD 2 | 150–350 m | Eenvoudige gebouwvorm met goedkope raamvlakken |
| LOD 3 | 350+ m | Silhouet, dakvorm en gevelkleuren |

Voor LOD 2 kunnen we bijvoorbeeld raamgroepen als eenvoudige gekleurde vlakken of procedureel in een shader weergeven.

Hiermee behouden we de low-poly stijl en herkenbaarheid van de stad.

Een belangrijk uitgangspunt is dat de achterliggende gebouwinformatie volledig beschikbaar blijft. Als een raket een gebouw op 400 meter afstand raakt, moet de destructie nog steeds correct worden berekend.

### Extra mogelijkheid: HLOD

HLOD staat voor *Hierarchical Level of Detail*.

Op grote afstand kun je een compleet huizenblok vervangen door één vereenvoudigd model.

```text
Dichtbij
┌────┐ ┌─────┐ ┌────┐
│ ▦▦ │ │ ▦▦▦ │ │ ▦▦ │
│ ▦▦ │ │ ▦▦▦ │ │ ▦▦ │
└────┘ └─────┘ └────┘

Middelafstand
┌────┐ ┌─────┐ ┌────┐
│ ██ │ │ ███ │ │ ██ │
└────┘ └─────┘ └────┘

Ver weg
       ┌─────┐
┌──────┘     └──────┐
│                   │
└───────────────────┘
```

Bij destructie maken we alleen de gewijzigde chunk opnieuw geschikt voor weergave op afstand.

**Verwachte impact: zeer hoog voor de GPU en potentieel het geheugen.**  
**Complexiteit: gemiddeld tot hoog.**

---

## 🔴 C. Een centrale ruimtelijke indeling van de stad

**Prioriteit zeer hoog**

Dit zou ik als een van de belangrijkste structurele verbeteringen zien.

Op dit moment hebben gebouwen, voetgangers en verkeer ieder hun eigen ruimtelijke indeling of zoekstructuur. Andere onderdelen lopen nog regelmatig door complete verzamelingen heen.

Een concreet voorbeeld is `panesWithin()` in [buildingsModule.ts](D:/Github/mayhem-city/src/buildings/buildingsModule.ts#L417).

Wanneer een explosie plaatsvindt, loopt deze functie door alle gebouwen en hun ramen. Vervolgens wordt per raam gecontroleerd of de betreffende chunk dichtbij genoeg is.

Bij een grote stad onderzoeken we daarmee potentieel enorme aantallen ramen voor een relatief kleine explosie.

### Mijn voorstel voor een gedeelde ruimtelijke index

Verdeel de stad in vaste ruimtelijke cellen, bijvoorbeeld van 50 × 50 meter, waarbij we de optimale afmetingen nog bepalen.

```text
┌────┬────┬────┬────┬────┬────┬────┐
│    │    │    │    │    │    │    │
├────┼────┼────┼────┼────┼────┼────┤
│    │    │ ░░ │ ░░ │ ░░ │    │    │
├────┼────┼────┼────┼────┼────┼────┤
│    │    │ ░░ │ ●  │ ░░ │    │    │
├────┼────┼────┼────┼────┼────┼────┤
│    │    │ ░░ │ ░░ │ ░░ │    │    │
├────┼────┼────┼────┼────┼────┼────┤
│    │    │    │    │    │    │    │
└────┴────┴────┴────┴────┴────┴────┘

●  Explosie
░  Mogelijk getroffen cellen
```

Iedere cel kan verwijzingen bevatten naar:

- Gebouwen en ramen.
- Mensen en fietsen.
- Auto's.
- Bomen en struiken.
- Objecten en pickups.
- Actieve branden.
- Puin en wrakken.
- Geluidsbronnen.

Een explosie met een bereik van 25 meter hoeft dan alleen objecten in de overlappende cellen te onderzoeken.

We kunnen hiervoor bijvoorbeeld een algemene module introduceren.

```typescript
world.spatial.queryRadius(position, radius, 'people');
world.spatial.queryRadius(position, radius, 'cars');
world.spatial.queryRadius(position, radius, 'buildings');
world.spatial.queryBounds(bounds, 'foliage');
```

De bestaande gespecialiseerde grids voor verkeer en voetgangers zou ik behouden waar deze aantoonbaar efficiënter zijn. We moeten voorkomen dat een nieuwe algemene index juist extra administratie veroorzaakt.

### Waar dit ook voordeel oplevert

- Explosies.
- Aanrijdingen.
- Kogelinslagen.
- Brandverspreiding.
- Geluid.
- AI-waarneming.
- Hulpdiensten.
- Toekomstige missies.
- Zichtbaarheidsberekeningen.

**Verwachte impact: hoog, vooral bij actie en toekomstige features.**  
**Complexiteit: gemiddeld.**

---

## 🟠 D. Vegetatie is een interessante snelle winst

Relevante code: [foliageModule.ts](D:/Github/mayhem-city/src/foliage/foliageModule.ts#L216)

De vegetatie heeft al instancing, afstandsafhankelijke modellen en frustum culling.

Bij het bewegen of draaien van de camera wordt echter opnieuw door alle planten heen gelopen. Vervolgens worden de zichtbare instanties opnieuw in de buffers geplaatst.

Bij 800 lots zouden dat op basis van de eerdere aantallen ruim 11.000 bomen en struiken kunnen zijn.

### Mijn voorstel

- Vegetatie per ruimtelijke chunk opslaan.
- Eerst bepalen welke chunks zichtbaar zijn.
- Alleen de relevante planten verder onderzoeken.
- Statische instancebuffers zoveel mogelijk behouden.
- Brandende, beschadigde en omvallende planten apart bijwerken.
- Struiken op grote afstand samenvoegen of laten verdwijnen.
- Bomen op grote afstand met een zeer eenvoudig silhouet tekenen.

We moeten hierbij de verhouding tussen extra draw calls en minder CPU-werk meten.

Dit lijkt me een goede eerste optimalisatie omdat het relatief geïsoleerd kan worden uitgevoerd.

**Verwachte impact: gemiddeld tot hoog.**  
**Complexiteit: gemiddeld.**

---

## 🟠 E. Auto's goedkoper tekenen en simuleren

Relevante code: [carsModule.ts](D:/Github/mayhem-city/src/cars/carsModule.ts#L1353)

Een auto bestaat in de huidige rendering uit een carrosserie en vier afzonderlijke wielinstanties.

Bij 800 auto's zijn dit ongeveer 4000 instanties binnen de batch, exclusief verlichting en beschadigde onderdelen.

Dat zijn geen 4000 draw calls, maar het zijn wel instanties die de renderer moet beheren.

### Voorgesteld systeem

| Afstand | Visuele uitvoering |
|---|---|
| 0–40 m | Volledig model, draaiende en sturende wielen, verlichting |
| 40–100 m | Vereenvoudigd model, beperkte wielanimatie |
| 100–250 m | Eén samengevoegd automodel |
| 250+ m | Zeer eenvoudig gekleurd voertuigmodel |

Verder zie ik mogelijkheden om:

- Visuele synchronisatie maximaal eenmaal per getekend frame uit te voeren.
- Alleen gewijzigde automatrices bij te werken.
- Stilstaande auto's apart te behandelen.
- Tijdelijke objecten in verkeersberekeningen te hergebruiken.
- Verkeersbeslissingen gefaseerd over meerdere simulatiestappen te verdelen.
- Aanrijdingscontroles uitsluitend op nabije personen uit te voeren.

Vooral het onderscheid tussen simulatie en visuele synchronisatie is hier interessant. Bij meerdere simulatiestappen binnen één frame hoeven we de tussenliggende visuele toestanden meestal niet te uploaden.

**Verwachte impact: hoog bij grote steden met veel verkeer.**  
**Complexiteit: gemiddeld tot hoog.**

---

## 🟠 F. Minder geheugenallocaties en garbage collection

In onder andere [traffic.ts](D:/Github/mayhem-city/src/cars/traffic.ts#L212) worden regelmatig tijdelijke arrays, objecten en maps aangemaakt.

Een voorbeeld uit de huidige verkeerssimulatie:

```typescript
const on = this.drivers.filter((d) => !d.gone);
const acc = on.map((d) => this.decide(d, dt));
```

Daarnaast wordt voor het verkeer per stap een nieuwe verzameling met posities van voetgangers opgebouwd.

Bij duizenden objecten en 60 simulatiestappen per seconde kan dit veel tijdelijke geheugenallocaties opleveren.

Het gevolg kan zich uiten in:

- Korte haperingen.
- Onregelmatige frametimes.
- CPU-pieken.
- Toenemend geheugengebruik.
- Garbage collection op ongelukkige momenten.

### Mijn voorstel

- Herbruikbare arrays en buffers.
- Object pooling voor tijdelijke objecten.
- Bestaande maps en cellijsten hergebruiken.
- Numerieke sleutels voor ruimtelijke cellen waar dit voordeel geeft.
- Typed arrays voor intensief gebruikte simulatiegegevens.

Bijvoorbeeld:

```typescript
const positionsX = new Float32Array(maxPeople);
const positionsZ = new Float32Array(maxPeople);
const velocities = new Float32Array(maxPeople);
const states = new Uint8Array(maxPeople);
```

Dit sluit ook aan bij de toekomstplannen die al in `CONTEXT.md` beschreven staan.

Ik zou dit gericht toepassen op gemeten knelpunten. Een volledige herschrijving van alle objecten naar typed arrays is voorlopig onnodig.

**Verwachte impact: gemiddeld tot hoog, vooral voor stabiliteit.**  
**Complexiteit: laag tot hoog, afhankelijk van de module.**

---

## 🟠 G. Physics en colliders

Rapier is een goede keuze en ik zie momenteel geen aanleiding om de physics-engine te vervangen.

Wat ik wel zou onderzoeken is hoeveel werk de physics-engine verricht voor objecten die op dat moment geen interactie hebben.

### Mogelijke optimalisaties

| Object | Optimalisatie |
|---|---|
| Gebouwen | Eenvoudige vaste colliders behouden |
| Verre mensen | Logische hitdetectie via ruimtelijke index waar mogelijk |
| Geparkeerde auto's | Vaste of slapende colliders |
| Rijdende auto's | Alleen precieze fysieke interactie waar nodig |
| Kleine brokstukken | Berekende baan zonder physics-body |
| Groot puin | Dynamische physics zolang het beweegt |
| Stilstaand puin | Samenvoegen of omzetten naar statische geometrie |
| Kleine planten | Alleen collider wanneer gameplay dit vereist |

Een deel hiervan is al gerealiseerd.

Ik zou vooral meten:

- Hoeveel colliders er bij 800 en 1200 lots bestaan.
- Hoeveel daarvan daadwerkelijk bewegen.
- Hoeveel tijd Rapier per stap gebruikt.
- Hoeveel tijd het synchroniseren met Rapier kost.
- Hoeveel queries per stap plaatsvinden.

Vaste colliders zijn vaak relatief goedkoop. Het verwijderen en toevoegen ervan bij iedere beweging van de speler kan juist extra werk veroorzaken. Daarom zou ik dit pas aanpakken nadat we concrete meetgegevens hebben.

**Verwachte impact: afhankelijk van de metingen.**  
**Complexiteit: gemiddeld tot hoog.**

---

# 3. Ruimte maken voor toekomstige effecten en details

Dit vind ik voor Mayhem City minstens zo belangrijk als het oplossen van de huidige problemen.

Je wilt straks waarschijnlijk meer van dit soort features kunnen toevoegen:

- Straatverlichting.
- Verkeerslichten.
- Gedetailleerdere gevels.
- Meer straatmeubilair.
- Bewegende objecten.
- Uitgebreidere brand- en rookeffecten.
- Weersomstandigheden.
- Dag- en nachtcyclus.
- Meer voertuigen.
- Complexere destructie.

Ik zou daarvoor nu al een aantal technische uitgangspunten vastleggen.

## A. Een centraal effectenbudget

Momenteel staan er al diverse limieten in [detail.ts](D:/Github/mayhem-city/src/core/detail.ts). Dit kunnen we verder uitbreiden.

Iedere visuele effectsoort krijgt een budget en een prioriteit.

| Prioriteit | Voorbeelden |
|---|---|
| Kritiek | Directe explosie, geraakte speler, instortend gebouw dichtbij |
| Hoog | Brandende auto's, rondvliegend glas, zichtbare inslagen |
| Normaal | Rook, stof, kleinere brokstukken |
| Laag | Uitlaatgassen, omgevingsdeeltjes, verre decoratieve effecten |

Wanneer het budget bereikt wordt, verminderen we eerst de minst belangrijke visuele effecten.

Een brand op 400 meter afstand kan bijvoorbeeld met enkele rookpluimen worden weergegeven, terwijl een brand naast de speler uitgebreide vlammen en tientallen rookdeeltjes krijgt.

De werkelijke brand, schade en verspreiding blijven doorlopen.

## B. Meer effecten op de GPU uitvoeren

De nuke gebruikt al GPU-gebaseerde effecten in [bits.ts](D:/Github/mayhem-city/src/nuke/bits.ts). Dat principe is interessant voor andere effecten.

Geschikte kandidaten:

- Regen en sneeuw.
- Rook.
- Vonken.
- Stofwolken.
- Kleine glasscherven.
- As.
- Uitlaatgassen.
- Bewegende bladeren.

De CPU levert bijvoorbeeld het startpunt, de startsnelheid, de levensduur en het startmoment aan. De GPU berekent vervolgens de visuele positie.

Gebruik hiervoor de bestaande simulatieklok, zodat pauzeren en slow motion correct blijven werken.

## C. Detail toevoegen door hergebruik

Voor toekomstige objecten zoals lantaarnpalen, verkeersborden, bankjes en vuilnisbakken zou ik een algemene module voor herbruikbare objecten maken.

Een objecttype bestaat dan uit:

- Een gedeeld model.
- Een gedeeld materiaal.
- Een aantal LOD-varianten.
- Een instancebuffer.
- Een eenvoudige collider indien nodig.
- Een destructiedefinitie.

Een intact object blijft goedkoop. Bij beschadiging kan het worden omgezet naar een individueel object met uitgebreidere functionaliteit.

Dat past goed bij het uitgangspunt dat alles in de stad vernietigbaar moet zijn.

## D. Dynamische grafische kwaliteit

Optioneel zou ik naast de bestaande detailniveaus een **Auto**-instelling toevoegen.

Deze kan bij langdurige GPU-belasting geleidelijk zaken aanpassen zoals:

1. Renderresolutie.
2. Ambient occlusion.
3. Schaduwresolutie en schaduwafstand.
4. Afstanden van visuele detailniveaus.
5. Aantal decoratieve particles.
6. Verre vegetatiedetails.

Met voldoende vertraging tussen wijzigingen, zodat het beeld niet voortdurend van kwaliteit wisselt.

Belangrijk is dat deze instelling alleen de presentatie beïnvloedt. Het aantal mensen, auto's, gebouwen en de uitkomst van gebeurtenissen blijven gelijk.

---

# 4. Hoe ik de architectuur zou laten groeien

Voor de langere termijn zou ik naar onderstaande indeling toewerken.

```mermaid
flowchart TD
    A[Seed en stadsinstellingen] --> B[Stadsgeneratie]
    B --> C[Volledige logische stad]
    C --> D[Ruimtelijke index]
    D --> E[Simulatiezones]
    D --> F[Renderchunks]
    D --> G[Lokale interacties]

    E --> H[Volledige simulatie dichtbij]
    E --> I[Vereenvoudigde simulatie ver weg]
    E --> J[Actieve incidenten]

    F --> K[Gebouwen en HLOD]
    F --> L[Mensen en voertuigen]
    F --> M[Vegetatie en objecten]

    G --> N[Physics en schade]
    G --> O[Geluid en AI]

    K --> P[Three.js renderer]
    L --> P
    M --> P
    Q[GPU-effecten en budgetten] --> P
```

Het centrale idee is dat de volledige stad logisch blijft bestaan, terwijl de hoeveelheid intensief werk voornamelijk afhangt van wat er actief en zichtbaar is.

Daarmee maken we verdere groei boven 1200 lots uiteindelijk ook realistischer.

---

# 5. Concreet stappenplan

Ik zou dit opsplitsen in afzonderlijke fases die we steeds kunnen meten en testen.

## Fase 0 — Performancebaseline en diagnose

**Geschatte inspanning: 1–2 ontwikkeldagen**

Eerst uitbreiden wat er al beschikbaar is in [tests/perf](D:/Github/mayhem-city/tests/perf).

De huidige reguliere performancetest meet maximaal 400 lots en richt zich hoofdzakelijk op de CPU-tijd van de simulatie en de crowd-update. De browser gebruikt daarbij software-rendering. Voor een volledig beeld hebben we ook metingen op een echte GPU nodig.

### Nieuwe benchmarkscenario's

| Scenario | Lots | Mensen | Auto's | Doel |
|---|---:|---:|---:|---|
| Baseline | 200 | 800 | 200 | Huidige referentie |
| Medium | 400 | 1.600 | 400 | Schaalverloop |
| Large | 800 | 3.200 | 800 | Primair doel |
| XL | 1200 | 4.800 | 1.200 | Toekomstige capaciteit |
| Buildings | 800 | 0 | 0 | Geometrie en rendering |
| Crowd | 800 | 4.000 | 0 | Voetgangers |
| Traffic | 800 | 0 | 800 | Verkeer |
| Dense | 800 | 8.000 | 800 | Stresstest |
| Chaos | 800 | 3.200 | 800 | Explosies, branden en hulpdiensten |

Per scenario meten we de daadwerkelijk gegenereerde aantallen.

### Te meten onderdelen

- Laadtijd tot speelbare stad.
- Geheugengebruik en groei daarvan.
- Gemiddelde fps.
- 1% low en p95/p99-frametimes.
- Simulatiesnelheid.
- CPU-tijd per module.
- GPU-tijd.
- Draw calls.
- Triangles.
- Aantal actieve physics-objecten.
- Garbage collection.
- Kosten van een explosie en gebouwinstorting.
- Kosten tijdens lopen, draaien en uitzoomen.

We meten met vaste seeds, bijvoorbeeld 1, 7 en 42, en vaste camerastandpunten.

**Resultaat:** een reproduceerbaar rapport waarmee we per wijziging precies kunnen zien wat deze oplevert.

---

## Fase 1 — Snelle en relatief veilige optimalisaties

**Geschatte inspanning: 2–4 ontwikkeldagen**

- [ ] Tijdelijke arrays en objecten in de verkeerssimulatie verminderen.
- [ ] Verkeersbuffers en ruimtelijke cellen hergebruiken.
- [ ] `panesWithin()` eerst op chunkniveau laten filteren.
- [ ] Aanrijdingscontroles beperken tot personen in de omgeving.
- [ ] Visuele autosynchronisatie loskoppelen van meerdere simulatiestappen.
- [ ] Vegetatie eerst op chunkniveau beoordelen.
- [ ] Ongewijzigde instancebuffers minder vaak uploaden.
- [ ] Onnodige volledige scans in geluid en andere modules onderzoeken.

Deze fase heeft relatief weinig invloed op het gedrag en de uitstraling van het spel.

**Resultaat:** minder CPU-werk en minder geheugenpieken, zonder bewust visuele kwaliteit in te leveren.

---

## Fase 2 — Ruimtelijke index en actieve gebieden

**Geschatte inspanning: 3–5 ontwikkeldagen**

- [ ] Algemene ruimtelijke index introduceren.
- [ ] Statische en bewegende objecten apart beheren.
- [ ] Radius- en rechthoekqueries ondersteunen.
- [ ] Bestaande gespecialiseerde grids waar zinvol integreren.
- [ ] Explosies en schade lokaal laten zoeken.
- [ ] Geluid lokaal laten zoeken.
- [ ] Actieve incidenten registreren.
- [ ] Debugweergave maken voor actieve cellen en objectaantallen.

**Resultaat:** lokale gebeurtenissen worden zo veel mogelijk onafhankelijk van de totale stadsgrootte.

---

## Fase 3 — Rendering en uitgebreide LOD

**Geschatte inspanning: 4–7 ontwikkeldagen**

- [ ] Vier detailniveaus voor gebouwen.
- [ ] Vereenvoudigde ramen op afstand.
- [ ] Vereenvoudigde voertuigen op afstand.
- [ ] Goedkopere verre vegetatie.
- [ ] Chunkgroottes vergelijken.
- [ ] Schaduwen per afstand en objectsoort optimaliseren.
- [ ] Ambient occlusion afzonderlijk benchmarken.
- [ ] HLOD voor verre gebouwenblokken onderzoeken.
- [ ] Beschadigde chunks selectief bijwerken.

Hier zou ik zowel de first-personcamera als het bovenaanzicht uitgebreid testen. Het bovenaanzicht is een belangrijk worstcasescenario omdat er veel meer van de stad tegelijk zichtbaar is.

**Resultaat:** aanzienlijk meer ruimte op de GPU voor nieuwe details.

---

## Fase 4 — Schaalbare simulatie

**Geschatte inspanning: 5–10 ontwikkeldagen**

- [ ] Verschillende updatefrequenties voor AI-beslissingen.
- [ ] Bestaande voetgangersoptimalisaties verder uitbreiden.
- [ ] Vereenvoudigde verkeerssimulatie op afstand.
- [ ] Vloeiende overgang tussen simulatieniveaus.
- [ ] Incidenten automatisch volledig activeren.
- [ ] Hulpdiensten dynamisch prioriteren.
- [ ] Physics-profielen onderzoeken.
- [ ] Deterministische tests voor overgangen toevoegen.
- [ ] Testen op verkeersopstoppingen, teleportatie en gemiste interacties.

Dit is waarschijnlijk de meest ingrijpende fase. Hier zit ook potentieel de grootste structurele CPU-winst.

**Resultaat:** duizenden mensen en honderden voertuigen laten bestaan zonder continu voor iedereen dezelfde hoeveelheid rekenwerk te verrichten.

---

## Fase 5 — Effecten en visuele uitbreidbaarheid

**Geschatte inspanning: 3–6 ontwikkeldagen**

- [ ] Centraal effectenbudget.
- [ ] Prioritering op zichtbaarheid, afstand en belang.
- [ ] GPU-particles verder uitbreiden.
- [ ] Herbruikbare module voor straatobjecten.
- [ ] Budgetten voor branden, rook en kleine details.
- [ ] Optionele automatische grafische kwaliteit.
- [ ] Stresstest met veel gelijktijdige incidenten.

**Resultaat:** een basis waarop nieuwe effecten kunnen worden toegevoegd zonder dat iedere uitbreiding de prestaties overal in de stad verlaagt.

---

## Fase 6 — Alleen indien daarna nog nodig

**Geschatte inspanning: afhankelijk van de meetresultaten**

Mogelijke verdere maatregelen:

- Stadsgeneratie in Web Workers.
- Geometrie per chunk op de achtergrond genereren.
- Verkeersberekeningen naar een aparte worker.
- Geselecteerde simulatiegegevens naar typed arrays.
- Verre geometrie tijdelijk uit het geheugen verwijderen.
- Occlusion culling voor bebouwing achter andere gebouwen.
- Onderzoek naar WebGPU.

Ik zou deze complexere technieken bewust achter de hand houden. Vooral multithreading en streaming brengen extra synchronisatieproblemen met zich mee.

---

# 6. Welke prestatiedoelen zou ik hanteren?

Ik zou de volgende doelen opnemen in `CONTEXT.md`, zodra we daadwerkelijk gaan implementeren.

Referentie: een nader vast te leggen gemiddelde laptop, 1920 × 1080, medium detail, normale spelsnelheid.

| Metriek | 800 lots | 1200 lots |
|---|---:|---:|
| Gemiddelde fps, first person | 60 | 50–60 |
| 1% low | ≥ 45 fps | ≥ 35 fps |
| Simulatiesnelheid bij normaal spelen | 100% | ≥ 95% |
| Gemiddelde CPU-simulatiestap | ≤ 6 ms | ≤ 8 ms |
| CPU-rendervoorbereiding | ≤ 4 ms | ≤ 5 ms |
| GPU-frametijd | ≤ 12 ms | ≤ 16 ms |
| Bovenaanzicht | ≥ 45 fps | ≥ 30 fps |
| Normale explosies en branden | ≥ 45 fps | ≥ 35 fps |
| Geheugengebruik tijdens langdurig spelen | Stabiel | Stabiel |

Dit zijn voorgestelde streefwaarden, geen voorspelling van de behaalde prestaties. CPU- en GPU-tijden kunnen elkaar deels overlappen.

### Waarom ik op 6 ms simulatietijd wil mikken

We willen ook in de toekomst ruimte overhouden.

Een indicatief CPU-budget voor een frame bij 60 fps:

```text
Simulatie             6,0 ms  ████████████
Render voorbereiding  3,0 ms  ██████
Camera, HUD, audio     1,0 ms  ██
Overige browserkosten 1,5 ms  ███
Beschikbare reserve   5,2 ms  ██████████
                      ───────
Totaal                16,7 ms
```

Die reserve kunnen we gebruiken voor toekomstige features en tijdelijke pieken.

Voor extreme gebeurtenissen zoals een nuke zou ik een apart prestatiedoel hanteren, met aandacht voor de maximale hapering en hoe snel het spel daarna herstelt.

---

# 7. Prioriteiten en verwachte opbrengst

| Optimalisatie | CPU-winst | GPU-winst | Complexiteit | Prioriteit |
|---|---|---|---|---|
| Uitgebreide benchmarks | Indirect | Indirect | Laag | P0 |
| Minder geheugenallocaties | Hoog | — | Laag | P1 |
| Lokale schadequeries | Hoog bij actie | — | Laag | P1 |
| Vegetatie per chunk | Hoog | Gemiddeld | Gemiddeld | P1 |
| Autosynchronisatie | Gemiddeld | Laag | Gemiddeld | P1 |
| Ruimtelijke index | Hoog | Indirect | Gemiddeld | P2 |
| Gebouwen-LOD | Gemiddeld | Zeer hoog | Gemiddeld | P2 |
| Voertuigen-LOD | Gemiddeld | Hoog | Gemiddeld | P2 |
| Schaduwoptimalisatie | Laag | Hoog | Gemiddeld | P2 |
| Simulation LOD | Zeer hoog | — | Hoog | P2 |
| GPU-effecten | Hoog bij actie | Variabel | Gemiddeld | P3 |
| Dynamische kwaliteit | Laag | Hoog | Gemiddeld | P3 |
| Web Workers uitbreiden | Potentieel hoog | — | Hoog | P4 |
| WebGPU-migratie | Onzeker | Onzeker | Zeer hoog | P4 |

De winstindicaties zijn kwalitatieve inschattingen op basis van de code. Ik zou geen percentages aan individuele optimalisaties hangen voordat de baseline beschikbaar is.

---

# 8. Drie mogelijke routes

| | Optie A | Optie B ⭐ | Optie C |
|---|---|---|---|
| **Doel** | Huidige problemen verminderen | Structureel schaalbare stad | Zeer grote steden |
| Beoogde schaal | 800 lots | 800–1200 lots | 2000–5000+ lots |
| Benchmarking | ✅ | ✅ | ✅ |
| Snelle optimalisaties | ✅ | ✅ | ✅ |
| Centrale ruimtelijke index | Beperkt | ✅ | ✅ |
| Uitgebreide LOD | Beperkt | ✅ | ✅ |
| Simulation LOD | — | ✅ | ✅ |
| Effectenbudget | Beperkt | ✅ | ✅ |
| Dynamische streaming | — | Later | ✅ |
| Multithreading | Bestaand | Selectief | Uitgebreid |
| Indicatieve inspanning | 3–6 dagen | 18–34 dagen | Meerdere maanden |
| Technisch risico | Laag | Gemiddeld | Hoog |

De genoemde inspanning is een grove ontwikkelinschatting inclusief gerichte tests. De werkelijke doorlooptijd hangt sterk af van de gevonden bottlenecks.

## Mijn advies: optie B, gefaseerd uitvoeren

Ik zou beginnen met fase 0 en 1, vervolgens opnieuw meten en op basis daarvan de volgorde van fase 2 tot en met 5 bepalen.

Wat ik voorlopig nadrukkelijk zou behouden:

- Three.js.
- Rapier.
- De huidige modulaire architectuur.
- De centrale simulatieklok.
- Seeded stadsgeneratie.
- De bestaande grafische stijl.
- De volledige vernietigbaarheid van de stad.
- De bestaande scenario's en geautomatiseerde tests.

Na iedere fase zou ik `npm run test:all` en de uitgebreide performancebenchmarks uitvoeren, met een vergelijking tegenover de voorgaande versie.

**Mijn belangrijkste architectuurdoel voor Mayhem City is dat een grotere stad vooral meer opslagruimte vraagt, terwijl de kosten per frame zoveel mogelijk worden bepaald door de zichtbare omgeving en actieve gebeurtenissen.**

Als we dat goed realiseren, kunnen we straks aanzienlijk meer details en effecten toevoegen zonder dat iedere extra lantaarnpaal, voetganger of brandende auto een permanente belasting vormt voor de volledige simulatie.

Ik heb alles voor nu ongewijzigd gelaten. Zodra je huidige tests afgerond zijn en je wijzigingen gepusht hebt, zou ik met de performancebaseline beginnen.