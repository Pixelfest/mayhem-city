import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
import { hash32 } from './src/core/rng';

// Every checkout gets its own port, from where it lies, and starts its own server there: tests can
// never run against another checkout's code. (Lower-cased: Windows may spell the drive either way.)
// A port already in use makes the run fail; set E2E_PORT to pick another.
const HERE = dirname(fileURLToPath(import.meta.url)).toLowerCase();
const PORT = Number(process.env.E2E_PORT) || 5200 + (hash32(HERE) % 800);

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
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
