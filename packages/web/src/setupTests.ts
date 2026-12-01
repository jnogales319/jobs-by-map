import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Not using vitest's `globals: true`, so RTL's own auto-cleanup (which relies
// on detecting a global afterEach) never registers — wire it explicitly
// instead, or renders from earlier tests in the same file leak into later
// ones (e.g. duplicate labeled inputs breaking getByLabelText queries).
afterEach(() => {
  cleanup();
});
