# AMBULANCE — gewonden ophalen

Lees [gedeelde uitruk](README.md), [publieke gebouwen](PUBLICBUILDINGS.md), [mensen](../../people.md), [letsels](../../combat.md) en [wandelaars](../../walkers.md).

## Bouwstappen

1. Reserveer een grote ziekenhuiskavel met meerdere verbonden vleugels, herkenbare hoofdingang, overdekte spoedingang en minstens twee vrije ambulanceplaatsen als de ruimte dat toelaat. Registreer afzonderlijk de toestand van de spoedingang en de dragende vleugel. Bouw op basis van de bestaande bestelbus een hoge ambulance met achterdeuren, fictieve markering, zwaailichten, sirene en brancard. Gebruik de gedeelde verkeers- en schaderegels.
2. Publiceer vanuit de bestaande letselafhandeling een melding voor een levende gewonde. Gebruik feitelijk letsel zoals een geregistreerde wond of verloren ledemaat. De toestand panic kan ook door schrik ontstaan en is op zichzelf onvoldoende. Bewaar één melding per persoon. Geef niet-lopende gewonden voorrang, daarna oudste melding en stabiele ID. Werk positie en ernst bij zonder extra ambulance te sturen.
3. Reserveer een patiënt en een bereikbare bestemming. Kies een vrije stopplek bij de actuele locatie. Laat twee hulpverleners uitstappen en met brancard via een begaanbare route lopen. Herbereken bij verplaatsing van de gewonde. Controleer bereik en leven vóór oppakken. Bij ontbrekende looproute probeer een andere stopplek. Een overleden patiënt vervalt direct uit de wachtrij.
4. Hanteer de fasen wachtend → gereserveerd → op brancard → in ambulance → afgeleverd. Laat dezelfde persoon op de brancard meebewegen. Schakel de eigen loopbesturing uit en voorkom dubbele lichaamsweergave en colliders. Houd bij vervoer ID en letsel beschikbaar. Bij aankomst aan een werkende spoedingang dragen hulpverleners de patiënt naar binnen. Registreer exact één aflevering en verwijder de persoon uit de actieve straatpopulatie. Behoud de eerdere verwonding voor missietellingen.
5. Hercontroleer de bestemming onderweg. Bij instorting kies een ander bereikbaar ziekenhuis. Zonder alternatief wacht de bemanning met de patiënt op een veilige plek en herprobeert op simulatietijd. Bij verlies van de ambulance behandel de inzittenden via de gedeelde uitvalregels. Een overlevende gewonde keert met dezelfde ID terug in de wachtrij. Bij uitval van een drager zet de brancard veilig neer en vraag hulp. Verwijder vernietigde brancards en hun colliders.

## Bewijs

- Scenario ambulance-pickup bevat een geschrokken persoon, een lopende gewonde, een kruipende gewonde en een druk zebrapad. Controleer via snapshot.ambulance de prioriteit, patiënt-ID, fase, bestemming en afleverteller. Laat twee voertuigen om dezelfde patiënt concurreren. Slechts één reservatie mag slagen.
- Volg één rit van melding tot ziekenhuis via mc.step en mc.wait. Controleer wachten in verkeer, lopen, dragen, verdwijnen van het straatmodel tijdens vervoer en één aflevering. Controleer dat de patiënt nadien geen actieve voetganger of collider meer heeft.
- Test overlijden vóór ophalen, vernietiging tijdens vervoer en verlies van de spoedingang met en zonder alternatief. Geen verdwenen levende patiënt, dubbele registratie of onterechte aflevering.

## Voortgang

De vaste rit staat in `ambulance-pickup`. Gebruik `ambulance-traffic` voor de twee wagens,
de lopende en kruipende gewonde, de geschrokken omstander en bezette oversteekplaatsen.
Met `ambulance-diversion` kan een tweede ziekenhuis de patiënt overnemen. Zie
[ambulancevervoer](../../game.md#ambulance-pickup) voor de toestanden en test-API.
