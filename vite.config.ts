import { defineConfig } from 'vitest/config';

export default defineConfig({
  server: { port: 5173 },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
    // Two pages: the game and the scenario picker.
    rollupOptions: { input: { game: 'index.html', scenarios: 'scenarios.html' } },
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    // One worker per core slows the heavy tests past their time limit; 6 is also faster overall.
    maxWorkers: 6,
  },
});
