import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { sources } from './files.ts';

const code = sources('lib', 'app', 'components', 'src');

// INV-13: всё с NEXT_PUBLIC_ попадает в браузер.
test('в браузер уходит только ID пакета guard', () => {
  const names = [...code.map(([, text]) => text), readFileSync('.env.example', 'utf8')].flatMap((t) => t.match(/NEXT_PUBLIC_\w+/g) ?? []);
  expect(new Set(names)).toEqual(new Set(['NEXT_PUBLIC_GUARD_PACKAGE_ID']));
});

test('компоненты не читают серверные переменные', () => {
  const found = code.filter(([file, text]) => file.startsWith('components/') && /process\.env\.(?!NEXT_PUBLIC_|NODE_ENV)/.test(text));
  expect(found.map(([file]) => file)).toEqual([]);
});
