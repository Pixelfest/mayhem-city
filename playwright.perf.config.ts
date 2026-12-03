import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/** `npm run perf`: the speed measurements, kept out of the tests. Same server and browser. */
export default defineConfig({ ...base, testDir: 'tests/perf', timeout: 600_000 });
