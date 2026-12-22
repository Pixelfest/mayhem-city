# MISSIE01 — één groen doelwit

Lees [werkafspraken](README.md), [GUNS](GUNS.md), [mensen](../../people.md), [wandelaars](../../walkers.md) en [schade](../../combat.md). De speler begint met uitsluitend het gewone pistool. Eén volwassen voetganger heeft een duidelijk groene huid. De speler moet die persoon vinden en met het pistool doden.

## Bouwstappen

1. Registreer mission01 als speelprofiel met een eigen startoptie en een reproduceerbaar scenario. Kies uit zelfstandig lopende volwassenen op het bereikbare voetgangersnetwerk. Sorteer op ID, kies met een aparte seed en bewaar de ID. Sluit kinderen, inzittenden en hulpverleners uit. Ontbreekt een kandidaat, plaats één volwassen wandelaar op een vrije verbonden stoep. Houd deze persoon buiten, bereikbaar en te voet. Verbied instappen en verdwijnen door gewone binnenroutes.
2. Voeg in src/people/look.ts een gereserveerde huidskleur uit het palet toe vóór modelbouw. Pas gezicht, handen, zichtbare ledematen en farModel consequent aan. Controleer face.ts en batches.ts zodat gedeelde materialen andere personen niet groen maken. Reserveer de kleur voor deze ene persoon, ook bij later spawnen. Gebruik ID voor de missieregel. Laat kleding vrij. Toon geen doelmarkering of coördinaten in de HUD.
3. Geef bij start een geladen pistool met normaal herladen. Blokkeer andere pickups, wapenwissels, nuke, cheats en verplaatsing via dubbelklik in bovenaanzicht. Toon “Find the green person. Use only your pistol. Hurt nobody else.” Laat de algemene politie op spelersschoten in deze kennismakingsmissie standaard uit om onbedoelde slachtoffers te vermijden.
4. Maak in src/missions/ een pure beoordeling per volledige tick. Voorgestelde strikte uitleg van “geen andere slachtoffers” is dat iedere nieuwe verwonding of dood van een andere NPC de missie laat mislukken, ook indirect of door verkeer. Schrik zonder letsel telt niet. Start met een gezonde populatie. Laat een ander slachtoffer, spelersdood of een verkeerde doodsoorzaak van het doel voorgaan op winst. Alleen een rechtstreeks dodelijk pistoolschot van de speler op de juiste ID wint. Een niet-dodelijke treffer op het doel houdt de missie actief. Houd een gewond doel bereikbaar.
5. Bewaar running, won of failed met reden. Bevries verdere spelinvoer na de uitkomst. Toon “Mission complete” of een concrete foutreden en “Retry” of “Main menu”. Bij spelersdood laat HEALTH eerst de val tonen. Retry herbouwt de hele wereld inclusief tijd, slachtoffers, inventaris en doelwit met dezelfde seed.

## Bewijs

- Unit: doel alleen gewond, geldig schot, andere gewonde, indirect slachtoffer, doel door verkeer gedood, winst en nevenschade in beide volgordes in dezelfde tick. Een eindstatus verandert nooit meer.
- Scenario mission01-check met drie volwassenen, vaste zichtlijn en een omstander. Controleer via snapshot.mission één targetId en status. Test groene huid dichtbij en op afstand, geen tweede groene persoon na een nieuwe spawn, en bereikbaarheid na langdurig lopen.
- Speel afzonderlijke runs met mc.shoot en met normale richt- en vuurinvoer. Controleer winst, verlies bij één gewonde omstander, geblokkeerde alternatieven en identieke herstart. Herhaal met actieve sandboxcheats uit een vorige sessie.
