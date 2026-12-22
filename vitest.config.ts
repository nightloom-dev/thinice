import { defineConfig } from 'vitest/config';

// Unit-тесты — только tests/. e2e/ гоняет Playwright, worktree воркеров (.claude/, .longhaul/tmp/) — свои.
export default defineConfig({
  test: { include: ['tests/**/*.test.{ts,tsx}'] },
});
