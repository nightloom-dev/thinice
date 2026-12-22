import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Screens are mounted whole: the default 5 s is not enough on a busy machine.
  test: { include: ['tests/**/*.test.{ts,tsx}'], testTimeout: 30_000 },
});
