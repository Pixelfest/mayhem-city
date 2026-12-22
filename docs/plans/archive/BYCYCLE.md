# BYCYCLE — fietsen in gemengd verkeer

De opdracht-ID blijft BYCYCLE. Gebruik bicycle en cyclist in Engelse code. Lees [werkafspraken](README.md), [stad](../../town.md), [auto's](../../cars.md), [wandelaars](../../walkers.md), [mensen](../../people.md) en [letsels](../../combat.md).

In `bicycle-traffic` komen een gewone straat en een hoofdader met afgescheiden rode fietspaden
samen. De browserproeven controleren wachten voor een bezet zebrapad, volgafstand, een
afslaande auto en invoegen achter verkeer aan het einde van het fietspad.
Op de buitenstraten volgen een sedan en de brandweerwagen een fietser, breken af voor een
tegenligger en halen alsnog in zodra er ruimte is.
In `bicycle-hit` valt de berijder bij de eerste romptreffer met seed 1. Met seed 8
volgen een vlucht en bij de volgende niet-dodelijke treffer alsnog een val. De proef
controleert ook een onbruikbaar frame, een dodelijke treffer en precies één fiets en berijder
na de val. De ambulance neemt de oorspronkelijke gewonde mee en laat de fiets achter.
Een directe explosie en de nuke verwijderen het frame, de collider en de verkeersreservering.

## Bouwstappen

1. Bepaal hoofdaders uit de bestaande wegclassificatie. Voeg alleen waar nodig een optionele markering toe in src/core/roads.ts voor handgemaakte wegen en kies in de generator aaneengesloten hoofdroutes. Definieer per richting fietspadbreedte en scheidingsstrook in world/roads/settings.ts. Verbreed het totale profiel vóór afleiding van blokken en kavels. Gebruik dezelfde maten in derive.ts, roadsModule.ts, voetgangersnetwerk en lanes.ts. Behoud gewone straten met gedeelde rijbaan. Laat korte of krappe verbindingen veilig invoegen waar een los pad niet past.
2. Bouw per richting een fietsroute met eigen aansluitingen door kruisingen, voorrang en conflicten met afslaande auto's en overstekende voetgangers. Laat fietsers rechts rijden op gewone straten en op het afgescheiden pad langs hoofdaders. Geef bij in- en uitvoegen pas vrij bij voldoende ruimte. Laat auto's het afgescheiden pad uitsluitend kruisen via geldige verbindingen.
3. Maak in src/bicycles/ een licht model met frame, wielen, zadel, stuur en pedalen. Koppel precies één bestaande persoon aan elke fiets. Kies uit geschikte zelfstandig lopende volwassenen, haal de wandelbesturing weg en behoud het totale inwonertal. Gebruik een zithouding met handen op het stuur en voeten op de pedalen. Leid pedaal- en wielrotatie af van afgelegde afstand. Houd persoonszones trefbaar en onderscheid frame van berijder. Gebruik vereenvoudigde modellen op afstand.
4. Registreer de fiets in dezelfde nabijheidszoekfunctie als voertuigen. Laat auto's standaard volgen met veilige afstand. Start inhalen alleen bij voldoende vrije breedte, zicht vooruit, veilige ruimte voor terugkeer en afwezigheid van tegenliggers of conflicten gedurende de manoeuvre. Verbied starten bij kruisingen, oversteekplaatsen en bochten met beperkt zicht. Gebruik werkelijke breedten en instelbare zijmarge. Reserveer de ruimte, schuif geleidelijk opzij, passeer en voeg pas na voldoende afstand terug. Bij nieuw gevaar rem en keer alleen terug als de ruimte vrij is. Pas dezelfde regels toe op diensten.
5. Verwerk per afzonderlijke treffer eerst de bestaande schade. Dood, verlies van arm of been, onbruikbare fiets of een reeds afgedwongen val gaat altijd voor. Anders kies precies eenmaal met een eigen seedstroom per fietser en treffer tussen vallen en vluchten, elk 50 procent. Een vluchtende fietser versnelt tijdelijk tot maximaal 25 km/u (25 / 3,6 m/s) en respecteert verkeer. Een volgende treffer kan alsnog een val veroorzaken.
6. Verwijder bij vallen de rijreservering en splits de combinatie precies eenmaal. Laat de losse fiets met passende collider op de grond liggen en verder beschadigbaar blijven. Plaats de persoon naast de fiets met dezelfde ID en letsels. Laat een mobiele overlevende verder lopen, een gewonde zijn bestaande reactie houden en een dode de bestaande doodsafhandeling volgen. Meld letsel aan AMBULANCE. Ruim bij explosie en nuke beide onderdelen correct op.

## Bewijs

- Scenario bicycle-traffic bevat een smalle straat, vrije brede straat, tegemoetkomend verkeer, hoofdader met los fietspad, afslaande auto en einde fietspad. Controleer via snapshot.bicycles de route, snelheid, rijder-ID en staat. Test volgen, veilig passeren, afbreken, invoegen en vrije stoepen zonder overlap. Herhaal met de breedste brandweerwagen.
- Unit: voer besliswaarden net onder en op 0,5 in. Bewijs beide takken en dat gedwongen vallen altijd wint. Test de snelheidsgrens in m/s. Gebruik vaste seeds voor beide e2e-uitkomsten in bicycle-hit.
- Controleer na een val exact één losse fiets en één persoon, na dodelijke schade geen wandelaar en na herhaald raken geen tweede afstap. Controleer bij kaartgeneratie dat gewone straten hun oorspronkelijke profiel houden.
