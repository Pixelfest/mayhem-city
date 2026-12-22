# MENU — startscherm, tests, opties en cheats

Lees [werkafspraken](README.md), [GUNS](GUNS.md), [HEALTH](HEALTH.md), [MISSIE01](MISSIE01.md), [weergave](../../game.md) en de huidige src/main.ts, src/menu.ts, scenarios.html en src/core/detail.ts.

## 1. Navigatie en beeld

Maak de kale URL / het startmenu. Laat URL's met scenario of bestaande directe spelopties hun huidige opstartpad behouden. Geef nieuwe spelstarts expliciet een profiel mee. Selecteer de bestemming vóór Game.create zodat in het menu geen verborgen stad, audio of physics loopt.

Ontwerp één scherm met een laagpoly stadsgezicht uit de eigen game, warme lucht, donkere silhouetten en een duidelijk leesbaar Mayhem City-logo. Gebruik een vaste lichte achtergrondafbeelding uit een eigen scenario en een donker verloop achter de bediening. Zet links een grote primaire speelknop met rustige secundaire knoppen eronder. Gebruik één accentkleur voor selectie, een duidelijke focusrand en korte uitleg bij de geselecteerde optie. Op smalle schermen staat de bediening in één kolom. Voorkom horizontaal scrollen. Respecteer verminderde beweging.

| Engelse knop | Bestemming en gedrag |
|---|---|
| Play | Vrij spel met het bestaande formulier voor seed, kavels en bewoners, plus auto's en startcamera |
| Missions | Missielijst met doel, beperking en Start voor MISSIE01 |
| Test | Alle geregistreerde testscenario's met titel, uitleg en bestaande startvarianten |
| Options | Grafische presets en afzonderlijke instellingen |
| Cheats | Twee onafhankelijke sandboxschakelaars |
| Back | Terug naar het vorige scherm met behoud van selectie en focus |

## 2. Bouwstappen

1. Hergebruik de scenario-opbouw uit src/menu.ts en de lijst SCENARIOS. Houd scenarios.html rechtstreeks bereikbaar. Toon alle scenario's precies één keer achter Test. Gebruik bestaande invoergrenzen en validatie. Ondersteun Tab, Enter, Escape, muis en aanraking. Laat Escape eerst een open subpagina sluiten. Zorg dat browser-terug en vernieuwen een geldige bestemming geven.
2. Bouw Options op DETAIL_LEVELS en de bestaande opslagfunctie. Bied Low, Medium, High en Ultra en individuele keuzes voor schaduwen, schaduwkwaliteit, resolutieschaal, zichtafstand, anti-aliasing en ambient occlusion. Maak één afgeleide instellingenstructuur zonder de gedeelde presets te muteren. Markeer afwijkingen als Custom. Schakel afhankelijke opties uit wanneer hun hoofdfunctie uit staat. Toon “Apply”, “Cancel” en “Reset defaults”. Meld welke wijzigingen een herstart vereisen, waaronder anti-aliasing bij een bestaande renderer.
3. Valideer opgeslagen waarden en gebruik veilige standaardwaarden bij ontbrekende, corrupte of geblokkeerde opslag. Respecteer bestaande detailvoorkeuren. Een expliciete detail-URL wint voor die sessie van bewaarde aanpassingen. Laat tests met expliciet detail reproduceerbaar blijven. Controleer werkelijke rendererinstellingen na starten.
4. Gebruik de Engelse spelling “Cheats”. Bied “Keep health at 100%” en “Give all weapons”. Bewaar keuzes voor de sandbox binnen dezelfde browsersessie. Pas ze toe via de normale gezondheid- en inventarisfuncties. Geef alleen de drie draagbare wapens. Vermeld dat cheats in missies en tests uit staan. Laat uitschakelen van de wapencheat bij de volgende nieuwe stad weer de gewone zoekopdracht starten.
5. Geef het spel een duidelijke terugweg naar “Main menu”. Laat pointer lock los, stop de loop en audio, verwijder invoerlisteners en ruim resources op via bestaande disposal of volledige paginanavigatie. Een klik op Start mag geen eerste schot veroorzaken.

## Bewijs

- Playwright opent /, bedient alle schermen met toetsenbord en controleert focus, terugnavigatie en een smalle viewport. Vergelijk de set scenario-ID's onder Test exact met SCENARIOS. Open een bestaande gepauzeerde dieplink en controleer mc.ready zonder extra klik.
- Wijzig een preset en één losse optie. Test toepassen, annuleren, reset, herladen, corrupte opslag en URL-voorrang. Controleer via mc.snapshot() de effectieve instellingen.
- Start sandbox met beide cheats, test alle wapens en een schadebron. Start daarna MISSIE01 en een testscenario. Controleer de eigen startregels en dat beide cheats daar uit staan. Keer driemaal terug en controleer dat elke invoer één actie geeft en geen oude sirene blijft spelen.
