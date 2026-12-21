#!/usr/bin/env node
/**
 * `npm run test:changed [-- <base>]`: typecheck, the unit tests touched by the change, and the
 * browser test groups (tests/e2e/groups.json) whose paths the change touches, plus smoke.
 * The change is everything since <base> (default `main`), committed or not, new files included.
 * `--dry` only prints what it would run.
 */
import { execSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const base = args.find((a) => !a.startsWith('--')) ?? 'main';
const { all, groups } = JSON.parse(readFileSync('tests/e2e/groups.json', 'utf8'));

const git = (cmd) => execSync(`git ${cmd}`, { encoding: 'utf8' }).split('\n').map((l) => l.trim()).filter(Boolean);
const changed = [...new Set([
  ...git(`diff --name-only ${base}...HEAD`),
  ...git('diff --name-only HEAD'),
  ...git('ls-files --others --exclude-standard'),
])];

const run = new Set(['smoke']);
const why = [];
for (const file of changed) {
  if (all.some((p) => file.startsWith(p))) {
    for (const g of Object.keys(groups)) run.add(g);
    why.push(`${file} → all`);
    continue;
  }
  const spec = file.match(/^tests\/e2e\/(.+)\.spec\.ts$/)?.[1];
  const owners = Object.entries(groups)
    .filter(([, g]) => (spec ? g.specs.includes(spec) : g.src.some((p) => file.startsWith(p))))
    .map(([name]) => name);
  if (owners.length) {
    for (const g of owners) run.add(g);
    why.push(`${file} → ${owners.join(', ')}`);
  } else if (file.startsWith('src/')) {
    // A source file no group names: play safe.
    for (const g of Object.keys(groups)) run.add(g);
    why.push(`${file} → all (in no group)`);
  }
}

console.log(`Changed since ${base}: ${changed.length} file(s)`);
for (const line of why) console.log(`  ${line}`);
console.log(`Browser groups: ${[...run].join(', ')}\n`);
if (dry) process.exit(0);

const step = (cmd) => {
  console.log(`> ${cmd}`);
  const r = spawnSync(cmd, { stdio: 'inherit', shell: true });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
step('npm run typecheck');
step(`npx vitest run --changed ${base} --passWithNoTests`);
step(`npx playwright test ${[...run].map((g) => `--project=${g}`).join(' ')}`);
