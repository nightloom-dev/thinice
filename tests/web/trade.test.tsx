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
    expect(out).toContain('Bought LOFI for $900');
    expect(out).toContain('The mistake cost $420');
    expect(out).toContain('Sui GraphQL · 2026-12-22 14:32 UTC');
    expect(out).not.toContain('Not checked');
    expect(html(<Trade report={REPORT} />)).toContain('href="/w/0xa1"');
  });

  test('проверено всё, диагнозов нет', () => {
    const out = screen({ diagnoses: [], swap: { symbol: 'LOFI', side: 'sell', usd: 50 } });
    expect(out).toContain('Sold LOFI for $50');
    expect(out).toContain('No mistakes found in this trade.');
  });

  test('проверено не всё — названо что, no mistakes не говорит', () => {
    const out = screen({ diagnoses: [], unchecked: ['thin_ice', 'fomo'], swap: { symbol: 'LOFI', side: 'buy', usd: null } });
    expect(out).toContain('Value unknown.');
    expect(out).toContain('Not checked: Thin ice, FOMO. There may be mistakes we did not see');
    expect(out).not.toMatch(/no mistakes/i);
    expect(screen({ unchecked: ['overpaid_pool'] })).toMatch(/FOMO.*Not checked: Overpaid pool\..*The mistake cost \$420/);
  });

  test('тильт: убыток не посчитан — не $0', () => {
    const out = screen({ diagnoses: [{ ...REPORT.diagnoses[0]!, kind: 'tilt', costUsd: null }] });
    expect(out).toContain('The cost of this mistake is not counted: it depends on later sales.');
    expect(out).not.toContain('As it went');
    expect(out).not.toContain('$0');
  });

  test('таблица — только из полей отчёта', () => {
    expect(screen()).toContain('As it went With THINICE You paid $900 $900 Lost to the mistake $420 $0 Left of it $480 $900');
    expect(screen()).toContain('$480 left of it −47%');
    const noAmount = screen({ swap: { symbol: 'LOFI', side: 'buy', usd: null } });
    expect(noAmount).toContain('With THINICE Lost to the mistake $420 $0');
    expect(noAmount).not.toMatch(/You paid|Left of it|left of it|−\d+%/);
    const sell = screen({ swap: { symbol: 'LOFI', side: 'sell', usd: 50 }, diagnoses: [{ ...REPORT.diagnoses[0]!, kind: 'overpaid_pool', costUsd: 2, estimate: true }] });
    expect(sell).toContain('The mistake cost $2 (estimate)');
    expect(sell).toContain('Lost to the mistake $2 $0 You got $50 $52');
  });

  test('одна из цен не посчитана — «не меньше», без таблицы', () => {
    const out = screen({ diagnoses: [REPORT.diagnoses[0]!, { ...REPORT.diagnoses[0]!, kind: 'tilt', costUsd: null }] });
    expect(out).toContain('The mistake cost at least $420');
    expect(out).not.toMatch(/As it went|left of it/);
  });

  test('цена 0: ни остатка, ни таблицы, источник под ценой; FOMO не обещает падения', () => {
    const out = screen({ diagnoses: [{ ...REPORT.diagnoses[0]!, costUsd: 0 }] });
    expect(out).toContain('This time the mistake did not cost you money. Sui GraphQL · 2026-12-22 14:32 UTC');
    expect(out).not.toMatch(/\$0|left of it|As it went|price fell/);
  });

  test('цена меньше доллара — «under $1», не $0; с непосчитанным тильтом — не считаем', () => {
    const small = { ...REPORT.diagnoses[0]!, kind: 'overpaid_pool' as const, costUsd: 0.375, estimate: true };
    const out = screen({ diagnoses: [small] });
    expect(out).toContain('The mistake cost under $1 (estimate)');
    expect(out).not.toMatch(/\$0|left of it|As it went/);
    expect(screen({ diagnoses: [small, { ...small, kind: 'tilt', costUsd: null }] })).toContain('is not counted');
    // продажа на $50: без таблицы с «You got $50 / $50»
    expect(screen({ diagnoses: [small], swap: { symbol: 'LOFI', side: 'sell', usd: 50 } })).not.toMatch(/\$0|You got/);
  });

  test('меньше процента — не «−0%», источник и под таблицей', () => {
    const out = screen({ diagnoses: [{ ...REPORT.diagnoses[0]!, costUsd: 2 }] });
    expect(out).toContain('$898 left of it −&lt;1%');
    expect(out).toContain('It is not a promise. Sui GraphQL · 2026-12-22 14:32 UTC');
  });

  test('дробные суммы: остаток и итог складываются из показанных чисел', () => {
    const diagnoses = [{ ...REPORT.diagnoses[0]!, costUsd: 11.4 }];
    const buy = screen({ diagnoses, swap: { symbol: 'LOFI', side: 'buy', usd: 345.6 } });
    expect(buy).toContain('$335 left of it');
    expect(buy).toContain('You paid $346 $346 Lost to the mistake $11 $0 Left of it $335 $346');
    const sell = screen({ diagnoses, swap: { symbol: 'LOFI', side: 'sell', usd: 345.6 } });
    expect(sell).toContain('Lost to the mistake $11 $0 You got $346 $357');
  });

  test('не обмен: блока ошибок нет', () => {
    const out = screen({ swap: null, diagnoses: [] });
    expect(out).toContain('This transaction is not a swap.');
    expect(out).not.toContain('What went wrong');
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
