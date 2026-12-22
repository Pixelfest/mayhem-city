# Bouwplannen voor Mayhem City (archief)

**Deze plannen (stap 1 tot en met 9) zijn gebouwd.** Hoe het nu werkt staat in `docs/`; hoe je test in
`AGENTS.md`. Hieronder de oorspronkelijke tekst.

Deze map beschreef toekomstig gedrag. Bestandsnamen voor nieuwe onderdelen, scenario-ID's, meetwaarden en spelbalans zijn voorstellen. Controleer bij aanvang wat inmiddels bestaat. Neem per opdracht één genummerde stap, inclusief de bijbehorende test. Laat bestaande wijzigingen van anderen staan.

## Volgorde en afhankelijkheden

| Stap | Plan | Eerst nodig | Speelbaar resultaat |
|---|---|---|---|
| 1 | [GUNS](GUNS.md) | spelmodus en inventaris | Ongewapend beginnen en drie wapens vinden |
| 2 | [MISSIE01](MISSIE01.md) | wapenbeleid uit 1 en schademeldingen | Eén herkenbaar doel vinden zonder nevenschade |
| 3 | [PUBLICBUILDINGS](PUBLICBUILDINGS.md) | zelfstandig | Bijzondere kavels en vernielbare objecten |
| 4 | [POLICE](POLICE.md) | standplaats uit 3 en gedeelde uitruk hieronder | Eerste dienst, inclusief ME en terugschieten |
| 5 | [FIREDEPARTMENT](FIREDEPARTMENT.md) | standplaats en uitruk | Aanhoudende brand en bluswerk |
| 6 | [AMBULANCE](AMBULANCE.md) | standplaats, uitruk en letselmeldingen | Gewonden ophalen en afleveren |
| 7 | [BYCYCLE](BYCYCLE.md) | zelfstandig, daarna alle voertuigen hertesten | Fietsers op straat en langs hoofdaders |
| 8 | [HEALTH](HEALTH.md) | pickups uit 1, schadebronnen, missie-uitkomst | Schade, herstel, sterven en herstarten |
| 9 | [MENU](MENU.md) | spelmodi, inventaris en gezondheid | Alle functies bereikbaar via de startpagina |
| 10 | [PERFORMANCE](../PERFORMANCE.md) | zelfstandig, fasen 0–6 met eigen volgorde | 800–1200 lots vloeiend speelbaar |

Bouw voor de eerste dienst alleen de gedeelde standplaats en verkeersfunctie die die dienst gebruikt. De overige diensten hoeven niet op elkaar te wachten. Het menu kan eerder als navigatie worden gebouwd zodra de bestemmingen bestaan.

## Opdracht voor de uitvoerende agent

1. Lees AGENTS.md, [CONTEXT](../../../CONTEXT.md), [README](../../../README.md), dit overzicht en het gekozen plan. Lees de gekoppelde vakdocumentatie en de actuele broncode. Controleer git status. Noem de stap en de te bewijzen uitkomst.
2. Begin met een kleine vaste opstelling in src/scenarios/index.ts. Gebruik prepare voor stadsdata en setup voor objecten die een geladen wereld nodig hebben. Maak nieuwe velden optioneel in src/core/city.ts, valideer ongeldige combinaties en behoud oude stadsbestanden. Zet spelwaarden met uitleg in getypeerde settings en gebruik mergeSettings. Gebruik Engelse code, comments en UI.
3. Schrijf eerst de pure regels en unitgevallen, dan de aansluiting in Game.create, dan de weergave. Gebruik GameModule en de bestaande update-, physics- en afterPhysics-volgorde. Gebruik dt en aparte world.rng.fork-labels per systeem en stabiele ID. Gebruik voor speelregels nooit camerazicht, muurkloktijd, geluid, effectdeeltjes of detailniveau.
4. Breid src/api/testApi.ts en mc.snapshot() uit met compacte status en gerichte inspectie per ID. De hieronder genoemde nieuwe velden en scenario's zijn te bouwen. Open elke e2e met ?scenario=<id>&paused=1, wacht op mc.ready, gebruik mc.step of mc.wait en controleer de toestand voor en na. Bewijs minstens één normale invoerroute. Roep geen interne succesfunctie aan als vervanging voor spelgedrag.
5. Test per functie pauze, herhaling met gelijke seed, opruimen bij herstart en gelijke speluitkomst op low en high. Hergebruik batches en lokale zoekstructuren. Begrens alleen visuele restanten via DETAIL. Vergelijk bij drukke systemen npm run perf met de uitgangsmeting op dezelfde machine, inclusief nuke. Controleer in de browser ook world speed en haperingen.
6. Werk relevante docs, CONTEXT en README bij zodra gedrag bestaat. Draai tijdens het werk npm run test:changed en vóór de pull request npm run test:all. Rapporteer wijzigingen, testuitslagen, open punten en één handmatige browserproef met URL, bediening en zichtbaar resultaat. Stop na de afgesproken stap.

## Gedeelde spelregels

- Geef Game.create één sessieprofiel voor sandbox, mission01 of test. Een rechtstreeks bestaand testscenario behoudt zijn eigen opstelling, wapens en nuke-bediening. Nieuwe gameplay-scenario's kiezen expliciet hun profiel. Alleen sandbox leest cheats. Missieregels winnen altijd. Herstart bouwt de wereld opnieuw met dezelfde seed en begininstellingen.
- Laat de eigenaar van een verandering een compacte melding produceren met tick, volgnummer, positie, bron-ID, verantwoordelijke actor, doel-ID en soort. Begin met afgevuurd schot, daadwerkelijk letsel en overlijden. Voeg brand, instorting en voertuigverlies toe bij de betreffende stap. Geef kettingreacties de oorspronkelijke oorzaak mee. Gebruik world.sound uitsluitend voor audio.
- Verwerk meldingen in vaste volgorde na de producenten aan het einde van de stap. Laat nieuwe opdrachten de volgende stap starten. Rond missie-uitkomsten pas na de hele stap af. Eén overgang naar dood levert één melding, ook als het model direct verdwijnt. Bewaar alleen actuele opdrachten en noodzakelijke tellers. Registreer en verwijder listeners per wereld.

## Gedeelde uitruk voor POLICE, FIREDEPARTMENT en AMBULANCE

Lees [auto's](../../cars.md), [stad](../../town.md), [wandelaars](../../walkers.md), [mensen](../../people.md), [geluid](../../sound.md) en [nuke](../../nuke.md). Bouw dit bij de eerste dienst in src/services/. De dienst kiest melding en bestemming. CarsModule blijft eigenaar van voertuig, bestuurder, botsingen en schade.

1. Registreer per standplaats een gebouw-ID, dienst, vrije parkeerplaatsen, bereikbare deur en aansluitingen op uitgaande en inkomende rijstroken. Reserveer de ruimte vóór gewone parkeerplaatsing. Maak dienstmodellen in src/cars/model.ts en settings.ts met bestaande verhoudingen, materialen, ramen, wielen, lichten en schadeonderdelen. Sluit ze uit van de gewone verkeersmix.
2. Bewaar per melding een unieke sleutel, locatie, prioriteit, status en toegewezen eenheid. Kies de beschikbare eenheid met de kortste geldige rijroute, bij gelijke kosten de laagste ID. Reserveer melding en eenheid samen. Gebruik de toestanden beschikbaar → uitrijden → onderweg → ter plaatse → terugrit → beschikbaar. Voeg buiten dienst toe bij verlies. Voorkom dubbel boeken en onbeperkt bijmaken.
3. Voeg aan src/cars/lanes.ts een zoekfunctie toe over gerichte rijstroken en toegestane kruispuntverbindingen. Gebruik reistijd als kosten. Laat src/cars/traffic.ts de volgende geplande verbinding kiezen en de bestaande volgafstand, voorrang, voetgangers en conflicten toepassen. Controleer de hele voertuigbreedte en de draaicirkel. Wacht bij een bezette uitrit. Zoek een vrije stopplaats langs de weg en leg het laatste stuk te voet af.
4. Herplan bij blijvende blokkade, verdwenen bestemming of verplaatst doel op een instelbaar interval. Bij geen route blijft de melding zichtbaar in de wachtrij. Geen teleportatie of door andere weggebruikers rijden. Werk statische blokkades bij na instorting of wrakvorming. Houd een stilstaand dienstvoertuig als obstakel geregistreerd.
5. Koppel bemanning aan vaste personen-ID's. Tijdens vervoer volgt de persoon het voertuig en staat diens wandelbesturing uit. Bij uitstappen één vrij punt en één actieve collider per persoon. Bij voertuigverlies verwerk inzittenden via bestaande schade en plaats overlevenden veilig. Verwijder reserveringen, sirene, route en dienststatus precies eenmaal. Bij verlies van de basis vervallen gestalde voertuigen volgens lokale schade, actieve eenheden zoeken een andere werkende basis of parkeren veilig. Houd onvervulde meldingen beschikbaar.
6. Maak scenario service-traffic met file, bezet zebrapad, smalle bocht en alternatieve route. Test per voertuigklasse op elke stap dat de voertuigcontouren elkaar niet doorsnijden. Controleer wachten, hervatten, omrijden, terugkeer, geen route en vernietiging onderweg. Inspecteer via snapshot.services de wachtrij, toewijzingen, fase, route en reden van uitval. Test ook gelijktijdige diensten bij dezelfde kruising.
