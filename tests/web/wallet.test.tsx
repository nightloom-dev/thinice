import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { loadWallet, Wallet } from '../../components/wallet';
import type { WalletReport } from '../../src/contracts';
import { text } from './text';

const REPORT: WalletReport = {
  address: '0xa1',
  paperUsd: 5_000,
  handUsd: 3_100,
  positions: [
    { coinType: '0x1::lofi::LOFI', symbol: 'LOFI', amount: '4000000', paperUsd: 4_000, handUsd: 3_100, note: 'This wallet is the market' },
    { coinType: '0x2::dead::DEAD', symbol: 'DEAD', amount: '1', paperUsd: 1_000, handUsd: 0, note: 'no exit market' },
  ],
  unpriced: [{ coinType: '0x3::who::WHO', symbol: 'WHO', amount: '7' }],
  diagnoses: [
    { kind: 'fomo', digest: '9xYz', at: '2026-12-01T10:00:00Z', symbol: 'LOFI', costUsd: 420, estimate: false },
    { kind: 'overpaid_pool', digest: 'AbC', at: '2026-12-02T10:00:00Z', symbol: 'DEAD', costUsd: 12, estimate: true },
  ],
  mistakesUsd: 432,
  thinIceNotMeasured: 3,
  pricesMissing: 0,
  stamp: { source: 'Sui GraphQL', at: '2026-12-22T14:32:05Z' },
};
const EMPTY: WalletReport = {
  ...REPORT, paperUsd: 0, handUsd: 0, positions: [], unpriced: [], diagnoses: [], mistakesUsd: 0, thinIceNotMeasured: 0,
};

describe('кошелёк', () => {
  test('две суммы с источником и оговоркой под итогом', () => {
    const out = html(<Wallet report={REPORT} />);
    expect(out).toMatch(/role="group" aria-label="On paper"><span>On paper<\/span><strong>\$5,000</);
    expect(out).toMatch(/role="group" aria-label="In hand"><span>In hand<\/span><strong>\$3,100</);
    expect(text(out)).toContain('LP positions, staking and lending are not counted');
    expect(text(out)).toContain('Sui GraphQL · 2026-12-22 14:32 UTC');
  });

  test('позиции: no exit market и This wallet is the market словом, монеты без цены отдельно', () => {
    const out = text(html(<Wallet report={REPORT} />));
    expect(out).toContain('Danger no exit market');
    expect(out).toContain('Warning This wallet is the market');
    expect(out).toContain('Coins not counted');
    expect(out).toContain('No price or no exit quote right now. Not included in the totals. WHO 0x3::who::WHO');
  });

  test('диагнозы: цена ошибки, оценка, ссылка на транзакцию, not measured', () => {
    const out = html(<Wallet report={REPORT} />);
    expect(text(out)).toContain('FOMO · LOFI Cost: $420 2026-12-01');
    expect(text(out)).toContain('Overpaid pool · DEAD Cost: $12 (estimate)');
    expect(text(out)).toContain('Total cost: $432');
    expect(out).toContain('href="https://suiscan.xyz/mainnet/tx/9xYz"');
    expect(text(out)).toContain('not measured for 3 trades');
  });

  test('pricesMissing: число сделок и нижняя граница; при 0 строки нет', () => {
    const out = text(html(<Wallet report={{ ...REPORT, pricesMissing: 3 }} />));
    expect(out).toContain('Prices were not found for 3 trades');
    expect(out).toContain('The real total may be higher.');
    expect(text(html(<Wallet report={REPORT} />))).not.toContain('Prices were not found');
  });

  test('ошибок 0, но цены не найдены — не говорит no mistakes', () => {
    const out = text(html(<Wallet report={{ ...EMPTY, pricesMissing: 3 }} />));
    expect(out).toContain('Prices were not found for 3 trades');
    expect(out).not.toMatch(/no mistakes/i);
  });

  test('пустой кошелёк', () => {
    const out = text(html(<Wallet report={EMPTY} />));
    expect(out).toContain('On paper $0');
    expect(out).toContain('No positions worth more than $1 found.');
    expect(out).toContain('No mistakes found');
    expect(out).not.toContain('Coins not counted');
    expect(out).not.toContain('not measured');
  });

  test('загрузка, unknown с причиной и ошибка источника', () => {
    expect(text(html(<Wallet />))).toContain('Loading wallet…');
    expect(text(html(<Wallet error={{ code: 'INVALID_INPUT', message: 'Not an address' }} />))).toContain('Unknown Not an address');
    expect(text(html(<Wallet error={{ code: 'UPSTREAM_UNAVAILABLE', message: 'Sui timed out' }} />))).toContain('Source error Sui timed out');
  });

  test('символ с разметкой — текст', () => {
    const unpriced = [{ coinType: '0x4', symbol: '<img src=x>', amount: '1' }];
    expect(html(<Wallet report={{ ...EMPTY, unpriced }} />)).not.toContain('<img');
  });
});

test('loadWallet: адрес в запросе, отчёт, ошибка API и обрыв сети', async () => {
  let url = '';
  const answer = (status: number, body: unknown): typeof fetch => async (input) => {
    url = String(input);
    return Response.json(body, { status });
  };
  expect(await loadWallet('0xa1&x', answer(200, REPORT))).toEqual({ report: REPORT });
  expect(url).toBe('/api/wallet?address=0xa1%26x');
  const error = { code: 'RATE_LIMITED', message: 'Slow down' };
  expect(await loadWallet('0xa1', answer(429, { error }))).toEqual({ error });
  const down: typeof fetch = async () => { throw new Error('offline'); };
  expect((await loadWallet('0xa1', down)).error?.code).toBe('UPSTREAM_UNAVAILABLE');
});
