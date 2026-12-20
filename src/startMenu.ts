import './startMenu.css';
import { DEFAULT_DETAIL, DETAIL, DETAIL_LEVELS, loadDetailLevel } from './core/detail';
import { GRAPHICS_KEYS, GRAPHICS_OPTIONS, loadCheats, loadGraphics, saveCheats, saveGraphics, type GraphicsOverrides } from './game/preferences';
import { configureCityForm, fillScenarios } from './menu';

document.querySelector('#view')?.remove();
document.querySelector('#hud')?.remove();
const main = document.createElement('main');
main.className = 'start-menu';
main.innerHTML = `
  <header><h1>Mayhem <span>City</span></h1></header>
  <nav aria-label="Main menu">
    <a href="#play">Play</a>
    <a href="#missions">Missions</a>
    <a href="#test">Test</a>
    <a href="#options">Options</a>
    <a href="#cheats">Cheats</a>
  </nav>
  <section id="play" hidden>
    <h2 tabindex="-1">Play</h2>
    <p>Generate a city and explore it at your own pace.</p>
    <form id="new-city">
      <label>Seed <input id="city-seed" type="number" min="0" step="1" value="7" required></label>
      <label>Lots <input id="city-lots" type="number" step="1" value="200" required></label>
      <label>People per lot <select id="city-people"></select></label>
      <label>Cars per lot <input id="city-cars" type="number" min="0" max="4" step="any" value="1" required></label>
      <label>Start camera <select id="city-view"><option value="fps">First person</option><option value="top">Top view</option></select></label>
      <div class="menu-actions"><button type="submit">Start</button><button type="button" id="city-random">Random seed</button></div>
    </form>
  </section>
  <section id="missions" hidden>
    <h2 tabindex="-1">Missions</h2>
    <h3>Mission 01</h3>
    <p>Find the person dressed in green. Use only your pistol and leave everyone else unharmed.</p>
    <a class="menu-button" href="./?mode=mission01&amp;scenario=mission01">Start</a>
  </section>
  <section id="test" hidden>
    <h2 tabindex="-1">Test</h2>
    <p>Open a repeatable scenario to try a specific part of the game.</p>
    <ul id="scenarios" class="menu-scenarios"></ul>
  </section>
  <section id="options" hidden>
    <h2 tabindex="-1">Options</h2>
    <p>Graphics options apply when a city starts. Anti-aliasing requires a new renderer.</p>
    <form id="graphics">
      <label>Preset <select id="preset"></select></label>
      <div class="graphics-fields"></div>
      <div class="menu-actions">
        <button type="submit">Apply</button><button type="button" id="cancel">Cancel</button><button type="button" id="defaults">Reset defaults</button>
      </div>
    </form>
  </section>
  <section id="cheats" hidden>
    <h2 tabindex="-1">Cheats</h2>
    <p>These switches apply to new sandbox cities in this browser session. Cheats are off in missions and tests.</p>
    <label class="menu-check"><input type="checkbox" id="keep-health"> Keep health at 100%</label>
    <label class="menu-check"><input type="checkbox" id="all-weapons"> Give all weapons</label>
  </section>
`;
document.body.append(main);

const nav = main.querySelector('nav')!;
const sections = [...main.querySelectorAll('section')];
const links = [...nav.querySelectorAll('a')];
const cheats = loadCheats();
const keepHealth = main.querySelector<HTMLInputElement>('#keep-health')!;
const allWeapons = main.querySelector<HTMLInputElement>('#all-weapons')!;
keepHealth.checked = cheats.keepHealth;
allWeapons.checked = cheats.allWeapons;
for (const input of [keepHealth, allWeapons]) input.addEventListener('change', () => {
  cheats.keepHealth = keepHealth.checked;
  cheats.allWeapons = allWeapons.checked;
  saveCheats(cheats);
});
configureCityForm(main.querySelector('#new-city')!, params => {
  params.set('health', cheats.keepHealth ? '1' : '0');
  params.set('weapons', cheats.allWeapons ? '1' : '0');
  location.href = './?' + params;
});
let scenarioList: Promise<void> | undefined;

let current = '';
let fromMenu = false;
function back(): void {
  if (fromMenu) history.back();
  else {
    history.replaceState(null, '', location.pathname);
    show();
  }
}
function show(): void {
  const selected = sections.find(section => '#' + section.id === location.hash);
  for (const section of sections) section.hidden = section !== selected;
  nav.hidden = !!selected;
  if (selected) {
    if (selected.id === 'options' && current !== 'options') resetOptions();
    if (selected.id === 'test') scenarioList ??= fillScenarios(main.querySelector('#scenarios')!);
    selected.querySelector('h2')!.focus();
  } else {
    (links.find(link => link.hash === '#' + current) ?? links[0]).focus();
  }
  current = selected?.id ?? '';
  window.scrollTo(0, 0);
}
for (const section of sections) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'menu-back';
  button.textContent = 'Back';
  button.addEventListener('click', back);
  if (section.id === 'test') section.querySelector('p')!.after(button);
  else section.append(button);
}
for (const link of links) link.addEventListener('click', event => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  history.pushState({ menu: true }, '', link.hash);
  fromMenu = true;
  show();
});
window.addEventListener('popstate', () => {
  fromMenu = history.state?.menu === true;
  show();
});
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && current) {
    event.preventDefault();
    back();
  }
});

const preset = main.querySelector<HTMLSelectElement>('#preset')!;
for (const level of DETAIL_LEVELS) preset.add(new Option(level[0].toUpperCase() + level.slice(1), level));
const custom = new Option('Custom', 'custom');
custom.disabled = true;
preset.add(custom);
const labels = {
  shadows: 'Shadows', shadowMapSize: 'Shadow quality', maxPixelRatio: 'Resolution scale',
  viewDistance: 'View distance', antialias: 'Anti-aliasing', ambientOcclusion: 'Ambient occlusion',
};
const fields = new Map(GRAPHICS_KEYS.map(key => {
  const label = document.createElement('label');
  label.textContent = labels[key];
  const field = document.createElement('select');
  for (const value of GRAPHICS_OPTIONS[key]) {
    const text = typeof value === 'boolean' ? (value ? 'On' : 'Off')
      : key === 'shadowMapSize' ? value / 1024 + 'K'
      : key === 'viewDistance' ? value + ' m'
      : key === 'ambientOcclusion' && value === 0 ? 'Off'
      : key === 'maxPixelRatio' || key === 'ambientOcclusion' ? value * 100 + '%' : String(value);
    field.add(new Option(text, String(value)));
  }
  label.append(field);
  main.querySelector('.graphics-fields')!.append(label);
  return [key, field] as const;
}));
let savedLevel = loadDetailLevel();
let savedOverrides = loadGraphics();
let base = savedLevel;
let draft: GraphicsOverrides = {};
function displayOptions(): void {
  const settings = { ...DETAIL[base], ...draft };
  preset.value = Object.keys(draft).length ? 'custom' : base;
  for (const [key, select] of fields) select.value = String(settings[key]);
  fields.get('shadowMapSize')!.disabled = !settings.shadows;
}
function resetOptions(): void {
  base = savedLevel;
  draft = { ...savedOverrides };
  displayOptions();
}
preset.addEventListener('change', () => {
  base = DETAIL_LEVELS[preset.selectedIndex] ?? base;
  draft = {};
  displayOptions();
});
for (const [key, select] of fields) select.addEventListener('change', () => {
  const value = GRAPHICS_OPTIONS[key][select.selectedIndex];
  if (value === DETAIL[base][key]) delete draft[key];
  else Object.assign(draft, { [key]: value });
  displayOptions();
});
main.querySelector('#graphics')!.addEventListener('submit', event => {
  event.preventDefault();
  savedLevel = base;
  savedOverrides = { ...draft };
  saveGraphics(base, draft);
  back();
});
main.querySelector('#cancel')!.addEventListener('click', back);
main.querySelector('#defaults')!.addEventListener('click', () => {
  base = DEFAULT_DETAIL;
  draft = {};
  displayOptions();
});
fromMenu = history.state?.menu === true;
resetOptions();
show();
