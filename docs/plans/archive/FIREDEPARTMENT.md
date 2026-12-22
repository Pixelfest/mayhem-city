# FIREDEPARTMENT — blijvende brand en bluswerk

Lees [gedeelde uitruk](README.md), [gebouwen](../../buildings.md), [auto's](../../cars.md), [explosies](../../explosions.md), [groen](../../foliage.md) en [nuke](../../nuke.md).

## Bouwstappen

1. Voeg een kazerne toe met hoge deuren, vrij voorplein en brede aansluiting. Bouw een grote brandweerwagen met eigen lengte, breedte, wielbasis, cabine, opbouw, rolluiken, ladder, zwaailichten, sirene en draaibaar waterkanon. Gebruik de auto-onderdelen en schadeafhandeling. Registreer de volledige contour, ook bij bochten. Laat de wagen alleen routes kiezen die hij fysiek kan nemen.
2. Maak in src/fire/ een register van brandhaarden met ID, eigenaar, positie, brandsterkte, toestand en gereserveerde eenheid. Koppel één haard aan één brandende auto. De huidige CarDamage.burning telt af tot ontploffing in CarsModule.burnAndSmoke. Splits de logische brandstatus van de ontploffingstimer. In het nieuwe speelprofiel blijft een aangestoken auto branden tot blussing of vernietiging. Schakel automatisch ontploffen door tijdsverloop hier uit. Behoud de oude timer voor bestaande explosietests. Laat externe vernietiging de haard precies één keer verwijderen.
3. Maak bij daadwerkelijke instorting een klein, begrensd aantal haarden op verspreide bereikbare puinposities met een seed per instorting. Gebruik de blijvende ligging van het puin. Laat herhaalde updates geen dubbele branden maken. Koppel bestaande brandende bomen aan hetzelfde register zolang ze branden. Sluit kortdurende mondingsvlammen en vuurbollen uit. Leg voor nuke-ruïnes per getroffen gebied een beperkt aantal echte haarden vast en behandel de overige vlammen als weergave.
4. Groepeer nabije haarden tot één uitruk. Kies een vrije stopplaats met bereik en zicht op de brand. Laat de wagen remmen, kanon draaien en een zichtbare waterstraal met spetters tekenen. Bereken in de simulatie waar de straal als eerste een oppervlak raakt. Verlaag alleen bij werkelijk contact de brandsterkte met blusvermogen maal dt. Een muur onderbreekt de straal. Bij langdurige blokkade zoek een andere stopplaats.
5. Bij nul brandsterkte stoppen schade, geluid, vlammen en rooktoevoer. Laat een gebluste auto beschadigd en stil achter, zonder spontane herontsteking door de oude schadewaarde. Nieuwe schade kan opnieuw brand veroorzaken. Kies de volgende haard of keer terug. Bij verwoest kanon of voertuig stopt de straal direct en wordt de resterende brand opnieuw beschikbaar. Laat de kazerne zelf ook kunnen branden en instorten.

## Voortgang

Bouwstap 1 is toegevoegd met de oefenrit in scenario `fire-station`. Bouwstap 2 heeft
een register voor actieve autobranden. In Sandbox en `fire-response` brandt een auto
door na de oude timer. De automatische explosies blijven actief in `car-damage`.
Bouwstap 3 registreert puin en ruïnes als blijvende haarden en boomkruinen zolang die
branden. In `rubble-fires` kun je puin- en boombranden bekijken. Het aantal haarden per
instorting en per nuke is begrensd. Bouwstap 4 bundelt nabije haarden in `fire-dispatch`.
De straal blust bij contact. De wagen kiest bij aanhoudende blokkade een andere stopplaats
zodra die vrij en bereikbaar is. Bouwstap 5 maakt het blussen definitief bij nul sterkte,
laat de wagen terugkeren nadat alle bereikbare haarden zijn afgewerkt en geeft
resterende haarden vrij bij uitval. Met `fire-station-fire` is de brand en instorting
van de kazerne te zien.

## Bewijs

- Scenario fire-response met auto, instortend gebouw, muur en twee mogelijke stopplaatsen. Wacht met mc.wait langer dan de oorspronkelijke maximale brandtimer terwijl de uitrit geblokkeerd is. Controleer dat de auto blijft branden en dat precies één opdracht openstaat.
- Inspecteer snapshot.fire met haarden, sterkte, bron, toegewezen wagen en straaldoel. Controleer dat de muur blussing verhindert, verplaatsing tot contact leidt en doorgaan tot nul de brand definitief stopt. Test dit ook op low met weinig deeltjes.
- Verniel de wagen halverwege, controleer herverdeling en geen achtergebleven straal. Test meerdere puinbrandjes, een tweede ontsteking, een ingestorte kazerne en het bestaande scenario met automatische auto-explosie.
