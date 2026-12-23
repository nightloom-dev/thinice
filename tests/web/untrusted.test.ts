// The name, symbol and icon of a token are untrusted input.
import { readdirSync, readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { expect, test } from 'vitest';
import { ResolveAnswer } from '../../components/smart-input';

const sources = ['app', 'components'].flatMap((dir) =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.[jt]sx?$/.test(file))
    .map((file) => [`${dir}/${file}`, readFileSync(`${dir}/${file}`, 'utf8')] as const),
);

test('app/ and components/ have no dangerouslySetInnerHTML', () => {
  expect(sources.length).toBeGreaterThan(0);
  expect(sources.filter(([, code]) => code.includes('dangerouslySetInnerHTML')).map(([file]) => file)).toEqual([]);
});

// The icon is a foreign address: only through the next/image proxy, not with an <img> tag.
test('app/ and components/ have no <img> tag', () => {
  expect(sources.filter(([, code]) => /<img[\s/>]/.test(code)).map(([file]) => file)).toEqual([]);
});

test('a symbol and an address with markup are shown as text', () => {
  const evil = '"><script>alert(1)</script>';
  const option = { coinType: evil, symbol: evil, liquidityUsd: 1, createdAt: evil };
  const markup = html(createElement(ResolveAnswer, {
    answer: { status: 'done', result: { kind: 'choose', amountUsd: 1, options: [option], stamp: { source: evil, at: '2026-12-22T12:00:00Z' } } },
  }));
  expect(markup).not.toContain('<script');
  expect(markup).toContain('&lt;script&gt;');
});
