import { expect, test } from 'vitest';
import { sources } from './files.ts';

// node runs tools/ directly without a build, so a value import without the .ts extension would fail only at run time.
test('relative value imports in lib and tools have an extension', () => {
  const found = sources('lib', 'tools').flatMap(([file, text]) =>
    [...text.matchAll(/^(?:import|export)(?! type)[^;]*? from ["'](\.[^"']*)["']/gm)]
      .filter(([, path]) => !/\.(ts|tsx|json)$/.test(path ?? ''))
      .map(([, path]) => `${file}: ${path}`),
  );
  expect(found).toEqual([]);
});
