# POLICE — patrouille en ME

Lees [gedeelde uitruk](README.md), [publieke gebouwen](PUBLICBUILDINGS.md), [verkeer](../../cars.md), [wapens](../../combat.md) en [geluid](../../sound.md). Deze stap eindigt met zichtbaar politievuur. De koppeling aan levenspunten volgt in [HEALTH](HEALTH.md).

In `police-station` staan het bureau, de garage, de patrouilleauto en de ME-bus. In
`police-response` houdt de speler de eerste uitruk tegen totdat het pad vrij is. De patrouille
rijdt heen en terug, bemanning kan uitstappen en een gemeld schot onderzoeken. De zaak kan
na bevestigd overlijden door een spelersschot eenmalig opschalen naar de ME-bus.

## Bouwstappen

1. Bouw een herkenbaar bureau met publieksdeur, garagepoorten en opstelplaatsen voor personenauto en ME-bus. Gebruik een bestaande sedan en een bestelbus als basis. Voeg eigen fictieve striping, lichtbalk, opvallende deurpanelen en bij de bus versterkte panelen toe. Registreer elke auto en elk bemanningslid volgens de gedeelde uitruk. Test de eerste rit vóór toevoeging van gewapend gedrag.
2. Geef voertuigen afzonderlijke schakelaars voor sirene en zwaailicht. Gewone patrouille rijdt stil, uitruk gebruikt beide, stilstand ter plaatse alleen licht. Ondersteun ook alleen sirene. Laat lichtsegmenten wisselen op simulatietijd met gedeelde materialen. Koppel een doorlopende ruimtelijke sirene aan de voertuig-ID via de bestaande soundscape. Stop bij pauze, uitschakeling en verlies. Een kapotte lichtbalk stopt de flitsen.
3. Publiceer in gun.ts en launcher.ts pas een melding als werkelijk een projectiel vertrekt. Gebruik de speler als bron, ook bij missen. Droog klikken, herladen en vuur van agenten starten geen melding. Bundel automatisch vuur tot één zaak per speler en vernieuw de laatst gemelde locatie. Stuur de dichtstbijzijnde vrije patrouille. Laat agenten ter plaatse uitstappen, via vrije looproutes naderen en zoeken op de laatst bekende plek. Werk die plek bij bij zicht of een nieuw schot. Laat ze na een instelbare zoekduur zonder contact terugkeren.
4. Maak een afzonderlijke besturing voor een agent met lopen, zoeken, richten, schieten en herladen. Hergebruik het personenmodel en de bestaande letselregels. Gebruik de agent als oorsprong en de speler als beoogd doel. Controleer zicht en eerste botsing met bestaande cast-logica, ook bij een muur, voertuig of andere agent ertussen. Laat NPC-vuur de eigen munitie, geluid en zichtbare inslag gebruiken. Geef bij een spelerstreffer een melding aan HEALTH. Houd tot die module bestaat alleen treffers bij. NPC-vuur mag de spelerinventaris niet veranderen.
5. Bij bevestigde dood van een agent door een spelersschot escaleert de zaak eenmaal naar ME. Een verwonding of overlijden door een onafhankelijke aanrijding volstaat niet. Stuur een beschikbaar ME-busje met meerdere agenten met automatische wapens via dezelfde verkeersregels. Bij gebrek aan capaciteit blijft de aanvraag open. Beperk aantallen en inzetduur via settings. Laat bestaande patrouilles hun opdracht voortzetten.
6. Verwerk letsel, dood, vernielde auto, bus en bureau via de gedeelde uitvalregels. Een uitgeschakelde agent stopt direct met vuren. Herstel de normale toestand zodra de zaak is afgesloten. Voorkom dubbel tellen bij gelijktijdige overlijdens.

## Bewijs

- Scenario police-response met bureau, speler, file en muur. Controleer snapshot.police met zaakniveau, laatste positie, ingezette ID's, schoten en treffers. Eén gemist schot stuurt een auto, een salvo maakt geen reeks zaken. De auto wacht voor de file en bereikt de speler nadat de weg vrij is.
- Controleer de vier combinaties van sirene en licht. Achter de muur geen spelerstreffer, in vrij zicht wel. Zonder HEALTH blijft het bij registratie. Verwond een agent, controleer normale inzet, veroorzaak daarna de bevestigde dood en controleer precies één ME-aanvraag en automatisch vuur.
- Verniel achtereenvolgens in aparte runs de auto onderweg, de bus met inzittenden en de garage vóór vertrek. Controleer bezetting, geluid, routes en vrijgegeven opdrachten. Test terugkeer na contactverlies.
