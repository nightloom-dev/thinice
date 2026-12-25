import { readFileSync } from 'node:fs';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { Contract } from '../../components/facts/contract.tsx';
import type { ScreenState } from '../../components/token-screen/model';
import { token } from '../../e2e/mocks';
import type { Check, TokenResponse } from '../../src/contracts';
import { fontWidth } from './font';
import { text } from './text';

const NOTE = 'The creator can still change the code, but not the supply or balances.';
const check = (id: Check['id'], title: string, detail: string, status: Check['status'] = 'ok'): Check =>
  ({ id, status, title, detail, source: 'Sui GraphQL' });

const sample = (mint = check('mint', 'Minting', 'No one can mint more')): TokenResponse => ({
  ...token(),
  rights: {
    token: { coinType: '0x1::lofi::LOFI', name: 'Lofi', symbol: 'LOFI', decimals: 9, iconUrl: null, supply: '1' },
    checks: [mint, check('freeze', 'Freezing', 'No deny list'), check('upgrade', 'Upgrades', 'The package can be upgraded, but an upgrade cannot change the supply')],
    creator: null,
    notes: [NOTE],
    stamp: { source: 'Sui GraphQL', at: '2026-12-22T12:00:00Z', checkpoint: 1 },
  },
  sellable: check('sellable', 'Sellable', 'A test sale went through'),
});

const COIN = '0x1::lofi::LOFI';
const render = (data?: TokenResponse, error?: ScreenState['token']['error']) =>
  html(<Contract coinType={COIN} state={{ token: { data, error }, curve: {}, clusters: {}, amountUsd: 500 }} />);
const items = (markup: string) => [...markup.matchAll(/<li.*?<\/li>/g)].map(([item]) => text(item));

describe('права и продаваемость', () => {
  test('AC-1: всё зелёное, UpgradeCap — пояснение, а не предупреждение', () => {
    const markup = render(sample());
    expect(markup).toContain('aria-label="Token rights"');
    expect(items(markup)).toEqual([
      'Minting OK No one can mint more.',
      'Freezing OK No deny list.',
      'Upgrades OK The package can be upgraded, but an upgrade cannot change the supply.',
      'Sellable OK A test sale went through.',
    ]);
    expect(markup).toContain(`<p>${NOTE}</p>`);
    // Источник у всех проверок один и написан один раз, со временем; место под него занято до ответа.
    expect(text(markup).match(/Sui GraphQL/g)).toHaveLength(1);
    expect(text(markup)).toContain('Sui GraphQL · 2026-12-22 12:00 UTC');
    expect(render()).toContain('<p class="fine rights-from">\u00a0</p><p class="fine">Coin address');
    expect(text(markup)).not.toMatch(/Warning|Danger/);
  });

  test.each([
    ['danger', 'Danger', 'One address can mint more'],
    ['unknown', 'Not checked', 'The TreasuryCap was not found: it may be wrapped'],
  ] as const)('AC-2: %s — слово и причина', (status, word, reason) => {
    const markup = render(sample(check('mint', 'Minting', reason, status)));
    expect(items(markup)[0]).toBe(`Minting ${word} ${reason}.`);
  });

  test('рынка нет: об этом сказал другой источник — он назван под списком, и место под него занято до ответа', () => {
    const data = { ...sample(), sellable: { ...check('sellable', 'Sellability', 'No market to sell this coin', 'danger'), source: 'Cetus Aggregator' } };
    const markup = render(data);
    // В строках проверок источника нет: после ответа они не выше, чем до него.
    expect(items(markup)[0]).toBe('Minting OK No one can mint more.');
    expect(items(markup)[3]).toBe('Sellability Danger No market to sell this coin.');
    expect(markup + render()).not.toContain('<small>');
    const from = markup.match(/<p class="fine rights-from">(.*?)<\/p>/)![1]!.replace(/<[^>]*>/g, '');
    expect(from.replaceAll('\u00a0', ' ')).toBe('Sui GraphQL · 2026-12-22 12:00 UTC, Sellability: Cetus Aggregator');

    const size = fontWidth('public/fonts/besley-400.ttf'), width = (words: string) => size(words) * 16;
    const css = readFileSync('components/ink/screens.css', 'utf8');
    const phone = Number(css.match(/^@media \(max-width: (\d+)px\) \{ \.rights-from \{ min-height: 2lh; \} \}$/m)![1]);
    // Шире — одна строка при любых цифрах (ноль самый широкий): по бокам по 20 px, полоса прокрутки 17, `.detail p` — 60ch.
    expect(width(from.replace(/\d/g, '0'))).toBeLessThanOrEqual(Math.min(phone + 1 - 2 * 20 - 17, 60 * width('0')));
    // Уже, до 320 px, — две.
    const [, first, second] = from.match(/^(.*) (UTC, .*)$/)!;
    expect(Math.max(width(first!), width(second!))).toBeLessThanOrEqual(320 - 2 * 20);
  });

  test('загрузка', () => {
    // Проверки названы, места под ответы заняты; слов «OK» и «Not checked» ещё нет.
    expect(text(render()).replace(/\s+/g, ' ')).toBe(`Minting Freezing Upgrades Sellability Coin address: ${COIN}`);
  });

  test('ошибка источника', () => {
    const failed = render(undefined, { code: 'UPSTREAM_UNAVAILABLE', message: 'Sui GraphQL did not answer' });
    expect(items(failed).map((item) => item.trim())).toEqual(
      ['Minting', 'Freezing', 'Upgrades', 'Sellability'].map((title) => `${title} Not checked Sui GraphQL did not answer.`));
  });

  test('чужой текст выводится текстом', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const data = sample(check('mint', evil, evil));
    data.rights.notes = [evil];
    expect(render(data)).not.toContain('<img');
  });
});
