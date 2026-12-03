import { TOWN_LOTS } from './core/roads';
import { PEOPLE_SETTINGS, PER_LOT } from './people/settings';
import { SCENARIOS } from './scenarios';

/** The scenario picker (scenarios.html): every scenario in the list, with links into the game. */
const list = document.querySelector('#scenarios')!;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.textContent = text;
  return e;
}

function link(text: string, href: string, className = ''): HTMLAnchorElement {
  const a = element('a', text);
  a.href = href;
  a.className = className;
  return a;
}

for (const s of SCENARIOS) {
  const item = element('li');
  item.dataset.scenario = s.id;
  item.append(
    element('h2', s.title),
    element('p', s.description),
    link('Open', `./?scenario=${s.id}`),
    link('First person', `./?scenario=${s.id}&view=fps`, 'secondary'),
  );
  list.append(item);
}

/** "New city": a generated town from a seed and a number of lots, opened in first person or from above. */
const form = document.querySelector<HTMLFormElement>('#new-city')!;
const seed = document.querySelector<HTMLInputElement>('#city-seed')!;
const lots = document.querySelector<HTMLInputElement>('#city-lots')!;
lots.min = String(TOWN_LOTS.min);
lots.max = String(TOWN_LOTS.max);
const people = document.querySelector<HTMLSelectElement>('#city-people')!;
for (let n = PER_LOT.min; n <= PER_LOT.max; n++) people.add(new Option(String(n)));
people.value = String(PEOPLE_SETTINGS.perLot);
document.querySelector('#city-random')!.addEventListener('click', () => {
  seed.value = String(crypto.getRandomValues(new Uint32Array(1))[0] % 100000);
});
form.addEventListener('submit', (e) => {
  e.preventDefault();
  const above = (e.submitter as HTMLElement | null)?.id === 'city-above';
  location.href = `./?scenario=town-buildings&seed=${Number(seed.value)}&lots=${Number(lots.value)}&people=${Number(people.value)}${above ? '' : '&view=fps'}`;
});
