# PUBLICBUILDINGS — herkenbare, vernietigbare stadsfuncties

Lees [werkafspraken](README.md), [straten](../../town.md), [gebouwen](../../buildings.md), [groen](../../foliage.md) en [nuke](../../nuke.md). De eerste groep bestaat uit één gemeentehuis en twee vrijstaande standbeelden, een obelisk en een boog. Die zijn speelbaar in `public-buildings` en `public-town`. De bibliotheek is de volgende speelbare groep en heeft ook een eigen scenario, `public-library`. De kerk en moskee hebben eigen scenario’s, `public-church` en `public-mosque`. Het tankstation, de molen, het meubelwarenhuis en de fastfoodzaak hebben de scenario’s `public-fuel-station`, `public-windmill`, `public-furniture-store` en `public-fast-food`. Het terras is speelbaar in `public-terrace`. De hulpdienstgebouwen volgen bij de dienstplannen.

## 1. Reserveer ruimte vóór de gewone invulling

Breid src/buildings/plan.ts rond planTown uit met een pure selectie per stad. Beschrijf per type gewenste aantallen per stadsgrootte, minimale breedte en diepte, zone, straatklasse, vrije voorruimte, onderlinge afstand en toegestane varianten in settings.ts. Respecteer handmatig opgegeven kavels. Reserveer eerst vereiste hulpdiensten, daarna schaarse grote locaties en ten slotte kleine voorzieningen. Rangschik geschikte kavels op geschiktheid met stabiele seed als beslisser bij gelijke score.

Controleer de echte gedraaide omtrek binnen het kavel, inclusief bijgebouwen en uitkragingen. Combineer voor grote volumes alleen aangrenzende vrije kavels binnen hetzelfde blok met een geldige gezamenlijke omtrek. Bewaar alle oorspronkelijke kavel-ID's. Verwijder dubbele bebouwing, tuin en parkeerclaims. Behoud een bereikbare ingang en ruimte voor voetgangers. Kies bij ruimtegebrek een compacte variant of sla een optioneel type met geregistreerde reden over. Een vereiste dienst zonder geschikte basis vraagt een andere reservering of een duidelijke opstellingsfout.

## 2. Ontwerpregels per familie

| Type | Locatie en vorm | Variatie en afzonderlijk breekbare delen |
|---|---|---|
| Gemeentehuis | Eén aan plein of centrale brede straat, symmetrische entree met trappen | Vleugelbreedte, zuilen, klokgevel, vlaggenmast |
| Bibliotheek | Centrum of woonkern, laag breed volume met hoge leeszaal | Glasritme, daklichten, luifel, boekvormig bord |
| Kerken | Vrije plek aan plein of woonwijk | Lang schip met zadeldak of compacte zaalkerk, torenpositie, spits, steunberen |
| Moskee | Ruime kavel met voorhof en vrije toegang | Gebedszaal met gevarieerde koepel, bogen, nul of meer losse torens |
| Tankstations | Hoofdader aan stadsrand met veilige in- en uitrit | Winkel, luifelhoogte, rijen pompen, prijspaal, afzonderlijke schade per pomp |
| Standbeelden | Vrij eiland in park of plein buiten wandelroutes en pickups | Abstracte vorm of verzonnen figuur, materiaal, sokkel, losse bovenbouw |
| Molen | Open rand met vrije draaicirkel | Ronde of hoekige romp, kap, wieken op simulatietijd die bij schade loskomen |
| Meubelwarenhuis | Grote buitenkavel aan hoofdweg met parkeerterrein | Originele fictieve huisstijl, hoge doosvorm, entreeportaal, laadperron en reclamezuil |
| Fastfood | Drukke straathoek of aanloop naar winkelgebied | Fictieve gevel, dakband, uitgifteloket, luifel, menu- en gevelborden |
| Terrassen | Bij horeca of langs een plein met vrije loopstrook | Tafelschikking, stoelen, parasols en plantenbakken per stuk |
| Hulpdiensten | Zie de drie dienstplannen voor afmetingen en toegang | Gedeelde registratie van deur, voertuigplaatsen, uitrit en gebouwstatus |

## 3. Van vorm naar schade

1. Bewaar per locatie een stabiele ID, type, bezette kavels, deelvolumes, deur, toegangsruimte en props. Gebruik onafhankelijke seedstromen per locatie en onderdeel. Varieer verhoudingen, silhouet en kleuren binnen de familie. Gebruik bestaande paletten en voeg uitsluitend fictieve namen toe.
2. Bouw rechte volumes via styles.ts en model.ts. Geef bijzondere vormen zoals koepels en wieken expliciete deelgeometrie, eenvoudige passende colliders, steunpunten en schadegrenzen. Laat de bestaande fracture- en wreck-route alleen vormen verwerken die zij ondersteunt. Hangende delen vallen wanneer hun laatste steun wegvalt.
3. Batch herhaalde props per gebied. Koppel elk exemplaar aan een eigen ID en collider of lokale trefvorm. Een treffer vervangt alleen het geraakte exemplaar. Verwerk kogels, explosies, verlies van ondersteuning en de nuke-route. Verwijder oude colliders en registraties, stop bewegende onderdelen en laat puin binnen het bestaande budget vallen. Blokkeer een verdwenen ingang voor wandelaars en diensten.
4. Voeg families in kleine groepen toe. Test na iedere groep plaatsing, schade en prestaties. Een vernielde plek blijft vernield bij wisselen van detail of camerastand.

## Bewijs

Maak public-buildings met vaste voorbeelden van iedere familie en public-town voor automatische selectie. Controleer via snapshot.publicSites aantallen, overgeslagen typen, bezette kavels en beschadigde delen. Test gelijke seed, zichtbare variatie tussen seeds, krappe kavels, geen overlappende claims, vrije routes en ongewijzigde handmatige bouw. Beschadig een los object naast een intact duplicaat, breek een steun, laat een hoofdvolume instorten en controleer ook na een nuke op zwevende delen en onzichtbare obstakels.
