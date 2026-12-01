import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Defensive: a local `npm run build` leaves compiled dist/*.test.js
    // around that vitest would otherwise also discover and run.
    exclude: ['**/node_modules/**', '**/dist/**'],
  },
});
