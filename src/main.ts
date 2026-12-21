const direct = ['scenario', 'cheats', 'seed', 'detail', 'view', 'projection', 'paused', 'lod', 'lots', 'people',
  'cars', 'parts', 'perf', 'spatialCheck', 'grid', 'sound', 'style', 'mode', 'weapons', 'health'];
const params = new URLSearchParams(location.search);
if (direct.some(key => params.has(key))) {
  void import('./play');
} else {
  void import('./startMenu');
}
