import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// INV-11: две копии @mysten/sui дают две несовместимые Transaction (A-1).
test('в package-lock одна копия @mysten/sui, 3.2.0', () => {
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as { packages: Record<string, { version: string }> };
  const copies = Object.entries(lock.packages).filter(([path]) => path.endsWith('node_modules/@mysten/sui'));
  expect(copies.map(([path, p]) => [path, p.version])).toEqual([['node_modules/@mysten/sui', '3.2.0']]);
});
