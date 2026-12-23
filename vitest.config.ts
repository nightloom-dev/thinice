import { defineConfig } from 'vitest/config';

// Unit-тесты — только tests/. e2e/ гоняет Playwright, worktree воркеров (.claude/, .longhaul/tmp/) — свои.
export default defineConfig({
  // Экраны монтируются целиком: пока рядом работают другие агенты, 5 с не хватает.
  test: { include: ['tests/**/*.test.{ts,tsx}'], testTimeout: 30_000 },
});
