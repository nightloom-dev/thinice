import { expect, test } from 'vitest';
import { sources } from './files.ts';

// tools/ запускает сам node без сборки: импорт значения без расширения .ts упадёт только при запуске.
test('в lib и tools относительные импорты значений — с расширением', () => {
  const found = sources('lib', 'tools').flatMap(([file, text]) =>
    [...text.matchAll(/^(?:import|export)(?! type)[^;]*? from ["'](\.[^"']*)["']/gm)]
      .filter(([, path]) => !/\.(ts|tsx|json)$/.test(path ?? ''))
      .map(([, path]) => `${file}: ${path}`),
  );
  expect(found).toEqual([]);
});
