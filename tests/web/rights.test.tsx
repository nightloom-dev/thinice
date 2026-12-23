import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { Contract } from '../../components/facts/contract.tsx';
import type { ScreenState } from '../../components/token-screen/model';
import { token } from '../../e2e/mocks';
import type { Check, TokenResponse } from '../../src/contracts';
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

describe('rights and sellability', () => {
  test('everything is green, UpgradeCap is a note, not a warning', () => {
    const markup = render(sample());
    expect(markup).toContain('aria-label="Token rights"');
    expect(items(markup)).toEqual([
      'Minting OK No one can mint more.',
      'Freezing OK No deny list.',
      'Upgrades OK The package can be upgraded, but an upgrade cannot change the supply.',
      'Sellable OK A test sale went through.',
    ]);
    expect(markup).toContain(`<p>${NOTE}</p>`);
    // There is no source or time and no space for them either: the coin address comes right after the checks.
    expect(text(markup)).not.toMatch(/Sui GraphQL|UTC/);
    for (const [shown, before] of [[markup, `<p>${NOTE}</p>`], [render(), '</ul>']] as const) expect(shown).toContain(`${before}<p class="fine">Coin address`);
    expect(text(markup)).not.toMatch(/Warning|Danger/);
  });

  test.each([
    ['danger', 'Danger', 'One address can mint more'],
    ['unknown', 'Not checked', 'The TreasuryCap was not found: it may be wrapped'],
  ] as const)('%s: a word and a reason', (status, word, reason) => {
    const markup = render(sample(check('mint', 'Minting', reason, status)));
    expect(items(markup)[0]).toBe(`Minting ${word} ${reason}.`);
  });

  test('no market: the reason is in the row, who said it is not', () => {
    const data = { ...sample(), sellable: { ...check('sellable', 'Sellability', 'No market to sell this coin', 'danger'), source: 'Cetus Aggregator' } };
    const markup = render(data);
    // The check rows have no source, so they are not higher after the answer than before it.
    expect(items(markup)[0]).toBe('Minting OK No one can mint more.');
    expect(items(markup)[3]).toBe('Sellability Danger No market to sell this coin.');
    expect(markup + render()).not.toContain('<small>');
    expect(markup).not.toContain('Cetus Aggregator');
  });

  test('loading', () => {
    // The checks are named and the space for the answers is reserved; the words "OK" and "Not checked" are not there
    // yet.
    expect(text(render()).replace(/\s+/g, ' ')).toBe(`Minting Freezing Upgrades Sellability Coin address: ${COIN}`);
  });

  test('source error', () => {
    const failed = render(undefined, { code: 'UPSTREAM_UNAVAILABLE', message: 'Sui GraphQL did not answer' });
    expect(items(failed).map((item) => item.trim())).toEqual(
      ['Minting', 'Freezing', 'Upgrades', 'Sellability'].map((title) => `${title} Not checked Sui GraphQL did not answer.`));
  });

  test('foreign text is shown as text', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const data = sample(check('mint', evil, evil));
    data.rights.notes = [evil];
    expect(render(data)).not.toContain('<img');
  });
});
