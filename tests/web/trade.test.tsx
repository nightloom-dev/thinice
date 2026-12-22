import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { loadTrade, Trade } from '../../components/trade';
import type { TradeReport } from '../../src/contracts';
import { text } from './text';

// Мок по контракту wallet.
const REPORT: TradeReport = {
  digest: '9xYz',
  sender: '0xa1',
  at: '2026-12-01T10:00:00Z',
  swap: { symbol: 'LOFI', side: 'buy', usd: 900 },
  diagnoses: [{ kind: 'fomo', digest: '9xYz', at: '2026-12-01T10:00:00Z', symbol: 'LOFI', costUsd: 420, estimate: false }],
  unchecked: [],
  stamp: { source: 'Sui GraphQL', at: '2026-12-22T14:32:05Z' },
};
const screen = (patch: Partial<TradeReport> = {}) => text(html(<Trade report={{ ...REPORT, ...patch }} />));

describe('разбор сделки', () => {
  test('диагноз есть: сделка, отправитель, цена ошибки, источник и время', () => {
    const out = screen();
    expect(out).toContain('Bought LOFI · $900');
    expect(out).toContain('FOMO · LOFI Cost: $420');
    expect(out).toContain('Sui GraphQL · 2026-12-22 14:32 UTC');
    expect(out).not.toContain('Not checked');
    expect(html(<Trade report={REPORT} />)).toContain('href="/w/0xa1"');
  });

  test('проверено всё, диагнозов нет', () => {
    const out = screen({ diagnoses: [], swap: { symbol: 'LOFI', side: 'sell', usd: 50 } });
    expect(out).toContain('Sold LOFI · $50');
    expect(out).toContain('No mistakes found in this trade.');
  });

  test('проверено не всё — названо что, no mistakes не говорит', () => {
    const out = screen({ diagnoses: [], unchecked: ['thin_ice', 'fomo'], swap: { symbol: 'LOFI', side: 'buy', usd: null } });
    expect(out).toContain('value unknown');
    expect(out).toContain('Not checked: Thin ice, FOMO. There may be mistakes we did not see');
    expect(out).not.toMatch(/no mistakes/i);
    expect(screen({ unchecked: ['overpaid_pool'] })).toMatch(/FOMO · LOFI.*Not checked: Overpaid pool\./);
  });

  test('тильт: убыток не посчитан — не $0', () => {
    const out = screen({ diagnoses: [{ ...REPORT.diagnoses[0]!, kind: 'tilt', costUsd: null }] });
    expect(out).toContain('Tilt · LOFI Cost: not counted, it depends on later sales');
    expect(out).not.toContain('$0');
  });

  test('не обмен: блока ошибок нет', () => {
    const out = screen({ swap: null, diagnoses: [] });
    expect(out).toContain('This transaction is not a swap.');
    expect(out).not.toContain('Mistakes');
    expect(out).not.toContain('Not checked');
  });

  test('загрузка, неизвестный digest и ошибка источника', () => {
    expect(text(html(<Trade />))).toContain('Loading trade…');
    expect(text(html(<Trade error={{ code: 'INVALID_INPUT', message: 'No such transaction' }} />))).toContain('Unknown No such transaction');
    expect(text(html(<Trade error={{ code: 'UPSTREAM_UNAVAILABLE', message: 'Sui timed out' }} />))).toContain('Source error Sui timed out');
  });
});

test('loadTrade: digest в запросе, отчёт и ошибка API', async () => {
  let url = '';
  const answer = (status: number, body: unknown): typeof fetch => async (input) => {
    url = String(input);
    return Response.json(body, { status });
  };
  expect(await loadTrade('9x&y', answer(200, REPORT))).toEqual({ report: REPORT });
  expect(url).toBe('/api/trade?digest=9x%26y');
  const error = { code: 'RATE_LIMITED', message: 'Slow down' };
  expect(await loadTrade('9xYz', answer(429, { error }))).toEqual({ error });
});
