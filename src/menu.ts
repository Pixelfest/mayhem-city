import { TOWN_LOTS } from './core/roads';
import { PEOPLE_SETTINGS, PER_LOT } from './people/settings';

export async function fillScenarios(list: HTMLElement): Promise<void> {
  const { SCENARIOS } = await import('./scenarios');
  for (const scenario of SCENARIOS) {
    const item = document.createElement('li');
    item.dataset.scenario = scenario.id;
    const title = document.createElement('h2');
    title.textContent = scenario.title;
    const description = document.createElement('p');
    description.textContent = scenario.description;
    item.append(title, description);
    for (const [label, view] of [['Open', ''], ['First person', '&view=fps']]) {
      const link = document.createElement('a');
      link.textContent = label;
      link.href = './?mode=test&scenario=' + scenario.id + view;
      if (view) link.className = 'secondary';
      item.append(link);
    }
    list.append(item);
  }
}

export function configureCityForm(form: HTMLFormElement, launch: (params: URLSearchParams) => void): void {
  const seed = form.querySelector<HTMLInputElement>('#city-seed')!;
  const lots = form.querySelector<HTMLInputElement>('#city-lots')!;
  lots.min = String(TOWN_LOTS.min);
  lots.max = String(TOWN_LOTS.max);
  const people = form.querySelector<HTMLSelectElement>('#city-people')!;
  people.add(new Option('0'));
  for (let n = PER_LOT.min; n <= PER_LOT.max; n++) people.add(new Option(String(n)));
  people.value = String(PEOPLE_SETTINGS.perLot);
  form.querySelector('#city-random')!.addEventListener('click', () => {
    seed.value = String(crypto.getRandomValues(new Uint32Array(1))[0] % 100000);
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const params = new URLSearchParams({ mode: 'sandbox', scenario: 'sandbox', seed: seed.value, lots: lots.value, people: people.value });
    const cars = form.querySelector<HTMLInputElement>('#city-cars');
    if (cars) params.set('cars', cars.value);
    const view = form.querySelector<HTMLSelectElement>('#city-view');
    params.set('view', view?.value ?? (event.submitter?.id === 'city-above' ? 'top' : 'fps'));
    launch(params);
  });
}
