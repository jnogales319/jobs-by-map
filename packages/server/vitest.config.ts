import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Defensive: a local `npm run build` leaves dist/*.test.js around with
    // stale relative fixture paths (tsc doesn't copy non-.ts fixtures), which
    // vitest would otherwise also discover and fail on.
    exclude: ['**/node_modules/**', '**/dist/**'],
  },
});
