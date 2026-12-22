# GUNS — wapens vinden

Lees [werkafspraken](README.md), [stad](../../town.md), [wapens](../../combat.md) en [explosies](../../explosions.md). Doel voor sandbox is een lege hand bij de start, dan het gewone pistool op het centrale plein, daarna de AK-47 en de raketwerper verderop.

## Bouwstappen

1. Maak een inventaris met bezit per bestaand Weapon, actieve keuze of null en een lijst toegestane wapens per profiel. Gebruik dezelfde controle in Game.selectWeapon, fire, hold, reload, scrollwiel, cijfertoetsen en de test-API. Bij null zijn handen en munitieveld verborgen. Corrigeer de huidige terugval naar de launcher in ammo(). Een geweigerde actie verbruikt geen munitie en blijft niet in de wachtrij.
2. Maak in src/pickups/ een gedeelde module voor wapen- en later voedselobjecten. Bewaar ID, soort, positie en beschikbaarheid. Zoek het centrale plein via het gebiedstype in de afgeleide stad. Kies een vrij punt dicht bij het midden, met een onbelemmerde zichtlijn vanaf een toegangsstraat. Kies voor de andere twee verschillende openbare plekken in verschillende richtingen, bijvoorbeeld tussen 45 en 80 procent van de stadsstraal. Verifieer looproute, vrije ruimte en zicht vanaf de stoep. Vermijd rijbanen, gebouwen en beplanting. Sorteer kandidaten stabiel vóór de seedkeuze.
3. Bij een kleine stad verruim de afstandsband stapsgewijs. Bij ontbrekend plein gebruik een expliciet opgegeven startpunt of de meest centrale bereikbare openbare plek. Meld onmogelijke plaatsing bij het laden van een speelstad. Laat lege testwerelden ongemoeid. Ondersteun vaste posities in een stadsbestand.
4. Toon vereenvoudigde modellen van de bestaande wapens, licht zwevend en draaiend op simulatietijd met een herkenbare grondmarkering. Bij naderen controleer horizontale afstand, hoogte en vrije doorgang. Geef het pistool automatisch en selecteer het. Voorgestelde volgorde: andere wapens blijven zichtbaar maar vergrendeld tot het pistool is gevonden. Toon dan “Find the pistol first”. Daarna is de volgorde vrij. Verwijder een opgepakt object één keer en selecteer het nieuwe wapen met de bestaande startmunitie.
5. Beperk de nuke apart via het sessieprofiel omdat die buiten Weapon valt. Voorstel voor sandbox is ontgrendeling na het pistool. Behoud de afzonderlijke testbediening. Laat de cheat alle drie draagbare wapens geven en openstaande wapenpickups afhandelen.

## Bewijs

- Unit: lege inventaris, scrollen met nul of één keuze, geweigerde selectie, dubbel oppakken, stabiele spreiding en plaatsing op een kleine kaart.
- Scenario guns-square met vaste looproute. Controleer snapshot.inventory en pickups. Klik en druk 2 vóór ophalen, controleer nul schoten. Loop eerst langs de AK, dan langs het pistool en terug. Controleer bezit, daadwerkelijk vuren, wisselen en ophalen van de launcher. Een muur tussen speler en pickup verhindert ophalen.
- Open ook een gegenereerde stad met twee seeds. Controleer alle drie looproutes en de zichtbaarheid vanaf straatniveau. Herstart geeft dezelfde plekken en lege handen.
