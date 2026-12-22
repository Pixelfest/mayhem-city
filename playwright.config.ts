import { readdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
import { hash32 } from './src/core/rng';

// Every checkout gets its own port, from where it lies, and starts its own server there: tests can
// never run against another checkout's code. (Lower-cased: Windows may spell the drive either way.)
// A port already in use makes the run fail; set E2E_PORT to pick another.
const HERE = dirname(fileURLToPath(import.meta.url)).toLowerCase();
const PORT = Number(process.env.E2E_PORT) || 5200 + (hash32(HERE) % 800);
// Spec files run side by side, the tests in one file one after another. Every test drives the
// simulation clock, so how many run at once does not change results. E2E_WORKERS overrides.
const WORKERS = Number(process.env.E2E_WORKERS) || 4;
// Software WebGL is CPU-bound, so tests side by side each run slower: the timeout (only a guard
// against a hung test; results come from the simulation clock) grows with the workers. The
// slowest test takes ~58 s on its own.
const TIMEOUT = 60_000 * WORKERS;

// One project per group in tests/e2e/groups.json (`--project=vehicles`); every spec in exactly one.
const groups = JSON.parse(readFileSync('tests/e2e/groups.json', 'utf8')) as { groups: Record<string, { specs: string[] }> };
const specs = readdirSync('tests/e2e').filter((f) => f.endsWith('.spec.ts')).map((f) => f.replace(/\.spec\.ts$/, ''));
for (const spec of specs) {
  const owners = Object.entries(groups.groups).filter(([, g]) => g.specs.includes(spec)).map(([name]) => name);
  if (owners.length !== 1) throw new Error(`tests/e2e/${spec}.spec.ts is in ${owners.length ? owners.join(' and ') : 'no group'}: list it in exactly one group in tests/e2e/groups.json`);
}
const projects = Object.entries(groups.groups).map(([name, g]) => ({ name, testMatch: g.specs.map((s) => `**/${s}.spec.ts`) }));

export default defineConfig({
  testDir: 'tests/e2e',
  // One heavy run at a time on this machine: waits for other tests, measurements and commits.
  globalSetup: './scripts/machine-lock.mjs',
  timeout: TIMEOUT,
  fullyParallel: false,
  workers: WORKERS,
  reporter: [['list']],
  projects,
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1280, height: 720 },
    // Headless Chromium has no GPU: render WebGL in software.
    launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] },
  },
  webServer: {
    // Vite refuses a second dev server per checkout; the tests' own one runs beside yours.
    command: `npx vite --port ${PORT} --strictPort --bypass-lock`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
