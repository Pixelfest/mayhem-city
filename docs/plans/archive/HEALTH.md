# HEALTH — gezondheid, voedsel en sterven

Lees [werkafspraken](README.md), [GUNS](GUNS.md), [POLICE](POLICE.md), [missie](MISSIE01.md), [camera](../../game.md), [auto's](../../cars.md), [explosies](../../explosions.md) en [puin](../../buildings.md).

## Bouwstappen

1. Maak een afzonderlijke spelerstatus in src/player/ met health, maximum 100, alive, dying of dead, laatste oorzaak en resterende valtijd. Start op 100 en begrens elke wijziging tot 0–100. Gebruik één ingang voor schade met unieke gebeurtenis-ID en bron. Verwerk gelijktijdige treffers in vaste volgorde. Bij nul stopt verdere schade en herstel direct. Houd NPC-letsels gescheiden.
2. Koppel de vier bronnen hieronder één voor één. Zet drempels, herstelwaarden en schadeschalen in settings. Test iedere bron ook zonder de andere modules via een pure invoer. Gebruik voor botsingen een controle over het hele afgelegde traject zodat snelle objecten de speler niet overslaan.

| Bron | Wanneer telt het? | Dubbele schade voorkomen |
|---|---|---|
| Politie | De speler is de eerste geraakte vorm op de schotbaan | Eén keer per projectiel, een muur beschermt |
| Aanrijding | Bewegend voertuig raakt de spelerscapsule boven de ingestelde relatieve snelheid | Eén keer per contact tot scheiding, stilstaand contact doet niets |
| Explosie | Gebruik afstand en afscherming van de bestaande blast, inclusief kettingreacties | Eén keer per explosie-ID, onafhankelijk van vuurbaldeeltjes |
| Instorting | Een zwaar vallend bouwdeel kruist de capsule met voldoende valsnelheid | Eén keer per deel per val, liggend en cosmetisch puin doen niets |

3. Maak voor instorting een logische trefvorm uit de vallende sectie vóór visuele opsplitsing in debris.ts. Gebruik een lokale zoekopdracht rond de speler. Laat detailniveau en verdwijnende visuele brokken de uitkomst niet wijzigen. Laat de sandboxcheat de gezondheid bij activeren op 100 zetten en alle inkomende schade blokkeren zolang hij actief is.
4. Gebruik de pickupmodule uit GUNS. Verdeel zwevende hamburgers, worstenbroodjes en punten Limburgse vlaai over bereikbare stoepen, pleinen en parken in alle zones. Houd afstand tot muren, rijbanen en andere pickups. Maak herkenbare low-poly modellen met laagjes, deegrol en driehoekige taartpunt. Voorstel voor herstel is respectievelijk 25, 15 en 20 punten. Consumeer eenmaal bij naderen met vrije doorgang en gezondheid onder 100. Laat voedsel liggen bij volle gezondheid. Geen respawn tot herstart als eerste versie.
5. Toon in hud.ts een leesbare balk met percentage en een korte trefferindicatie. Bij nul blokkeer lopen, schieten, pickups, camerawissels en teleportatie. Laat cameraRig.ts in eerste persoon vanaf de huidige kijkrichting naar grondhoogte zakken en zijwaarts rollen. Voorkom doorsnijden van grond of muur. Animeer de val op simulatietijd met een rode schermgloed. Stel eindpauze uit tot de val klaar is.
6. Toon “You died” met “Restart mission” of “Restart city” en “Main menu”. Een missie begint volledig opnieuw met dezelfde seed. Herstel camera, invoer, inventaris, pickups en 100 procent gezondheid vanuit het startprofiel. Geen hervatting van een overleden speler.

## Bewijs

Maak health-sources met vier afzonderlijk bereikbare bronnen en health-food met alle snacks. Controleer snapshot.player op health, fase en oorzaak. Bewijs per bron één geldige en één geblokkeerde treffer. Test langdurig voertuigcontact, twee afzonderlijke botsingen en dezelfde instorting op low en high. Controleer herstel van 95 naar 100, geen verbruik bij 100 en geen genezing tijdens sterven. Controleer camerahoogte, rolhoek, gloed, pauze halverwege, verplichte missieherstart en sandboxcheat.
