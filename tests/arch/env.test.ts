import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { sources } from './files.ts';

const code = sources('lib', 'app', 'components', 'src');

// Everything with NEXT_PUBLIC_ ends up in the browser.
test('only the guard package ID goes to the browser', () => {
  const names = [...code.map(([, text]) => text), readFileSync('.env.example', 'utf8')].flatMap((t) => t.match(/NEXT_PUBLIC_\w+/g) ?? []);
  expect(new Set(names)).toEqual(new Set(['NEXT_PUBLIC_GUARD_PACKAGE_ID']));
});

test('screens do not read server variables', () => {
  const found = code.filter(([file, text]) => /^(components|app\/(?!api\/))/.test(file) && /process\.env\.(?!NEXT_PUBLIC_|NODE_ENV)/.test(text));
  expect(found.map(([file]) => file)).toEqual([]);
});
