import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// Two copies of @mysten/sui give two incompatible Transaction classes.
test('package-lock has a single copy of @mysten/sui, 3.2.0', () => {
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as { packages: Record<string, { version: string }> };
  const copies = Object.entries(lock.packages).filter(([path]) => path.endsWith('node_modules/@mysten/sui'));
  expect(copies.map(([path, p]) => [path, p.version])).toEqual([['node_modules/@mysten/sui', '3.2.0']]);
});
