import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/**
 * `npm run perf`: the speed measurements, kept out of the tests. Same server and browser, one
 * measurement at a time on this machine (tests/perf/lock.ts), nothing beside it in this run.
 */
export default defineConfig({
  ...base,
  testDir: 'tests/perf',
  timeout: 600_000,
  workers: 1,
  projects: [{ name: 'perf' }],
  globalSetup: './tests/perf/lock.ts',
});
