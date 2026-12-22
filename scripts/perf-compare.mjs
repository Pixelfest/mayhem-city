#!/usr/bin/env node
/**
 * `npm run perf:compare [-- --seed 7] [-- --update]`: the last baseline measurement
 * (perf-results/baseline-seed<seed>.json, from `npm run perf:baseline`) beside the reference in
 * tests/perf/reference.json, per city size: every time and count, the change in percent, and a
 * mark where a time moved more than the noise (5%: what seeds and runs differ by on one machine).
 * Counts that did not change are left out (`--all` shows them).
 * `--update` makes the measurement the new reference for the sizes it has (after a phase is done).
 * Only compare measurements from the same machine; the reference names its machine.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';

const NOISE = 0.05;
const REFERENCE = 'tests/perf/reference.json';
const args = process.argv.slice(2);
const seed = args.includes('--seed') ? args[args.indexOf('--seed') + 1] : '1';
const file = `perf-results/baseline-seed${seed}.json`;
if (!existsSync(file)) {
  console.error(`No measurement in ${file}: run npm run perf:baseline first.`);
  process.exit(1);
}
const now = JSON.parse(readFileSync(file, 'utf8'));
const machine = cpus()[0]?.model.trim() ?? 'unknown';
const reference = existsSync(REFERENCE) ? JSON.parse(readFileSync(REFERENCE, 'utf8')) : { seeds: {} };

if (args.includes('--update')) {
  const ref = (reference.seeds[seed] ??= { summary: {}, modules: {} });
  Object.assign(ref.summary, now.summary);
  for (const [k, v] of Object.entries(now.modules)) ref.modules[k] = { ...ref.modules[k], ...v };
  reference.machine = machine;
  reference.updated = new Date().toISOString().slice(0, 10);
  writeFileSync(REFERENCE, `${JSON.stringify(reference, null, 1)}\n`);
  console.log(`Reference for seed ${seed} updated in ${REFERENCE}.`);
  process.exit(0);
}

const ref = reference.seeds[seed];
if (!ref) {
  console.error(`No reference for seed ${seed} in ${REFERENCE}: npm run perf:compare -- --update makes one.`);
  process.exit(1);
}
if (reference.machine && reference.machine !== machine)
  console.warn(`Warning: the reference was measured on "${reference.machine}", this is "${machine}". The times do not compare.`);

const isTime = (key) => /\(ms\)|avg|max/.test(key) || key.includes('.');
const rows = [];
const add = (size, key, a, b) => {
  if (typeof a !== 'number' || typeof b !== 'number') {
    if (a !== b) rows.push({ size, what: key, reference: a ?? '–', now: b ?? '–', change: '', '': '' });
    return;
  }
  const change = a === 0 ? 0 : (b - a) / a;
  if (!isTime(key) && change === 0 && !args.includes('--all')) return;
  const mark = isTime(key) && Math.abs(change) > NOISE ? (change < 0 ? 'faster' : 'SLOWER') : '';
  rows.push({ size, what: key, reference: a, now: b, change: `${change >= 0 ? '+' : ''}${Math.round(change * 100)}%`, '': mark });
};
for (const [size, values] of Object.entries(now.summary)) {
  const old = ref.summary[size];
  if (!old) {
    console.log(`(${size}: not in the reference)`);
    continue;
  }
  for (const [key, value] of Object.entries(values)) add(size, key, old[key], value);
  // The module columns: "800 lots LOD off" is "800 off", "1200 lots chaos" is "1200 chaos".
  const column = size.replace(' lots', '').replace('LOD ', '');
  for (const [module, perSize] of Object.entries(now.modules)) if (perSize[column] !== undefined) add(size, module, ref.modules[module]?.[column], perSize[column]);
}
console.log(`Seed ${seed}, reference of ${reference.updated ?? '?'} on ${reference.machine ?? '?'}; marked: a time that moved more than ${NOISE * 100}%.`);
console.table(rows);
