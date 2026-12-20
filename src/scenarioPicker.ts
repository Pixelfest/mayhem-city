import { configureCityForm, fillScenarios } from './menu';
void fillScenarios(document.querySelector('#scenarios')!);
configureCityForm(document.querySelector('#new-city')!, params => { location.href = './?' + params; });
