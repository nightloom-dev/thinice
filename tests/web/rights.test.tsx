import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { TokenRights } from '../../components/rights';
import type { Check, TokenResponse } from '../../src/contracts';

const NOTE = 'UpgradeCap is held by the creator. It cannot change supply or freeze balances.';
const check = (id: Check['id'], title: string, detail: string, status: Check['status'] = 'ok'): Check =>
  ({ id, status, title, detail, source: 'Sui GraphQL' });

const sample = (mint = check('mint', 'Minting', 'No one can mint more')): Pick<TokenResponse, 'rights' | 'sellable'> => ({
  rights: {
    token: { coinType: '0x1::lofi::LOFI', name: 'Lofi', symbol: 'LOFI', decimals: 9, iconUrl: null, supply: '1' },
    checks: [mint, check('freeze', 'Freezing', 'No deny list'), check('upgrade', 'Upgrades', 'The package cannot change the token')],
    creator: null,
    notes: [NOTE],
    stamp: { source: 'Sui GraphQL', at: '2026-12-22T12:00:00Z', checkpoint: 1 },
  },
  sellable: check('sellable', 'Sellable', 'A test sale went through'),
});

const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const items = (markup: string) => [...markup.matchAll(/<li.*?<\/li>/g)].map(([item]) => text(item));

describe('права и продаваемость', () => {
  test('AC-1: всё зелёное, UpgradeCap — пояснение, а не предупреждение', () => {
    const markup = html(<TokenRights data={sample()} />);
    expect(markup).toContain('aria-label="Token rights"');
    expect(items(markup)).toEqual([
      'Minting OK No one can mint more Source: Sui GraphQL',
      'Freezing OK No deny list Source: Sui GraphQL',
      'Upgrades OK The package cannot change the token Source: Sui GraphQL',
      'Sellable OK A test sale went through Source: Sui GraphQL',
    ]);
    expect(markup).toContain(`<p>${NOTE}</p>`);
    expect(text(markup)).toContain('Sui GraphQL · 2026-12-22 12:00 UTC');
    expect(text(markup)).not.toMatch(/Warning|Danger/);
  });

  test.each([
    ['danger', 'Danger', 'One address can mint more'],
    ['unknown', 'Unknown', 'The TreasuryCap was not found: it may be wrapped'],
  ] as const)('AC-2: %s — слово и причина', (status, word, reason) => {
    const markup = html(<TokenRights data={sample(check('mint', 'Minting', reason, status))} />);
    expect(items(markup)[0]).toBe(`Minting ${word} ${reason} Source: Sui GraphQL`);
  });

  test('загрузка', () => {
    expect(text(html(<TokenRights />))).toBe('Token rights Loading token rights…');
  });

  test('ошибка источника', () => {
    expect(text(html(<TokenRights error="Sui GraphQL did not answer" />))).toBe(
      'Token rights Source error Sui GraphQL did not answer',
    );
  });

  test('чужой текст выводится текстом', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const data = sample(check('mint', evil, evil));
    data.rights.notes = [evil];
    expect(html(<TokenRights data={data} />)).not.toContain('<img');
  });
});
