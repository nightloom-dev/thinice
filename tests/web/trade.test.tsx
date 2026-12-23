import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { STROKE } from '../../components/ink/pen.ts';
import { loadTrade, Trade } from '../../components/trade';
import type { Diagnosis, TradeReport } from '../../src/contracts';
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
const markup = (patch: Partial<TradeReport> = {}, mine = false) => html(<Trade report={{ ...REPORT, ...patch }} mine={mine} />);
const screen = (patch: Partial<TradeReport> = {}, mine = false) => text(markup(patch, mine));
/** Заголовок: чем зачеркнута сумма, видно по числу штрихов. */
const headline = (patch: Partial<TradeReport> = {}) => /<h1.*?<\/h1>/.exec(markup(patch))![0];
const [FOMO] = REPORT.diagnoses as [Diagnosis];

describe('разбор сделки', () => {
  test('диагноз есть: сделка, кошелёк, цена ошибки, источник и время', () => {
    const out = screen();
    expect(out).toContain('Bought LOFI for $900 $420 lost');
    expect(out).toContain('As it went Buy LOFI When 2026-12-01 10:00 UTC Wallet This wallet 0xa1…0xa1 Paid $900');
    expect(out).toMatch(/what we see FOMO It bought near the top of the day’s range, right after a fast price rise\. -\$420/);
    expect(out).toContain('Sui GraphQL · 2026-12-22 14:32 UTC');
    expect(out).not.toContain('Not checked');
    expect(out).toMatch(/^In hand now How it trades Wallet 0xa1…0xa1 Bought/);
    expect(markup()).toMatch(/<a href="\/w\/0xa1">In hand now<.*<a aria-current="page" href="\/w\/0xa1\?tab=trades">How it trades</);
    expect(markup()).toContain('href="https://suiscan.xyz/mainnet/tx/9xYz"');
  });

  test('свой кошелёк — «your, you», чужой — «this, it»', () => {
    const tilt = { diagnoses: [FOMO, { ...FOMO, kind: 'tilt' as const, costUsd: null }] };
    const own = screen(tilt, true);
    expect(own).toMatch(/How it trades Watching Wallet 0xa1.*Your wallet 0xa1.*You bought near.*at a loss you bought again/);
    expect(own).not.toMatch(/this wallet|\bit bought/i);
    expect(screen(tilt)).not.toMatch(/\byour?\b/i);
  });

  test('ответа нет — чей кошелёк, неизвестно: вкладок не видно, место под них занято', () => {
    const error = { code: 'UPSTREAM_UNAVAILABLE' as const, message: 'Sui timed out' };
    for (const out of [html(<Trade />), html(<Trade error={error} />)]) expect(out).toMatch(/<div class="trade-tabs is-empty"><div class="ti-tabs-line/);
    expect(markup()).not.toContain('is-empty');
  });

  test('проверено всё, диагнозов нет', () => {
    const patch: Partial<TradeReport> = { diagnoses: [], swap: { symbol: 'LOFI', side: 'sell', usd: 50 } };
    const out = screen(patch);
    expect(out).toContain('Sold LOFI for $50 no mistakes found');
    expect(out).toContain('Sell LOFI');
    expect(out).toContain('Got $50');
    expect(out).not.toMatch(/lost|Not checked|Paid/);
    // Ошибки нет — сумма не зачёркнута.
    expect(headline(patch)).not.toContain('<path');
  });

  test('проверено не всё — названо что, no mistakes не говорит', () => {
    const out = screen({ diagnoses: [], unchecked: ['thin_ice', 'fomo'], swap: { symbol: 'LOFI', side: 'buy', usd: null } });
    expect(out).toContain('Bought LOFI not fully checked There may be mistakes we did not see.');
    expect(out).toContain('Paid Not checked');
    expect(out).toContain('Thin ice Not checked FOMO Not checked');
    expect(out).not.toMatch(/no mistakes|nothing went wrong|\$/i);
    expect(screen({ unchecked: ['overpaid_pool'] })).toMatch(/\$420 lost.*FOMO.*-\$420 Overpaid pool Not checked/);
  });

  test('тильт: убыток не посчитан — не $0', () => {
    const out = screen({ diagnoses: [{ ...FOMO, kind: 'tilt', costUsd: null }] });
    expect(out).toContain('cost not checked The cost of this mistake is not counted: it depends on later sales.');
    expect(out).toMatch(/Tilt Soon after selling at a loss it bought again.* Cost not checked/);
    expect(out).not.toMatch(/\$0|lost/);
  });

  test('числа — только из полей отчёта', () => {
    expect(screen().match(/\$[\d,]+/g)).toEqual(['$900', '$420', '$900', '$420']);
    const noAmount = screen({ swap: { symbol: 'LOFI', side: 'buy', usd: null } });
    expect(noAmount).toContain('Bought LOFI $420 lost');
    expect(noAmount.match(/\$[\d,]+/g)).toEqual(['$420', '$420']);
    const sell = screen({ swap: { symbol: 'LOFI', side: 'sell', usd: 50 }, diagnoses: [{ ...FOMO, kind: 'overpaid_pool', costUsd: 2, estimate: true }] });
    expect(sell).toContain('Sold LOFI for $50 about $2 lost This is an estimate.');
    expect(sell.match(/\$[\d,]+/g)).toEqual(['$50', '$2', '$50', '$2']);
  });

  test('одна из цен не посчитана — «не меньше»', () => {
    const out = screen({ diagnoses: [FOMO, { ...FOMO, kind: 'tilt', costUsd: null }] });
    expect(out).toContain('at least $420 lost The cost of tilt is not counted: it depends on later sales.');
    expect(out).toMatch(/-\$420.*Cost not checked/);
  });

  test('ошибок несколько: в заголовке самая дорогая, не сумма, и об этом сказано', () => {
    const out = screen({ diagnoses: [{ ...FOMO, kind: 'thin_ice', costUsd: 30 }, FOMO] });
    expect(out).toContain('Bought LOFI for $900 $420 lost Only the costliest mistake is counted.');
    expect(out).toMatch(/Thin ice .*-\$30 FOMO .*-\$420/);
    expect(out).not.toContain('$450');
  });

  test('цена 0: потери нет, сумма не зачёркнута; FOMO не обещает падения', () => {
    const patch = { diagnoses: [{ ...FOMO, costUsd: 0 }] };
    const out = screen(patch);
    expect(out).toContain('it cost nothing This time the mistake did not cost money.');
    expect(out).toContain('fast price rise. cost nothing');
    expect(out).not.toMatch(/\$0|lost|price fell/);
    expect(headline(patch)).not.toContain('<path');
  });

  test('цена меньше доллара — «under $1», не $0; с непосчитанным тильтом — не считаем', () => {
    const small = { ...FOMO, kind: 'overpaid_pool' as const, costUsd: 0.375, estimate: true };
    const out = screen({ diagnoses: [small] });
    expect(out).toContain('$900 under $1 lost This is an estimate.');
    expect(out).not.toMatch(/\$0|about under/);
    const both = screen({ diagnoses: [small, { ...small, kind: 'tilt', costUsd: null }] });
    expect(both).toContain('is not counted');
    expect(both).not.toMatch(/lost|at least (under|\$)/);
    // сделка меньше доллара — тоже не $0
    expect(screen({ diagnoses: [small], swap: { symbol: 'LOFI', side: 'sell', usd: 0.6 } })).toMatch(/Sold LOFI for under \$1.*Got under \$1/);
  });

  test('жест по доле потери: малая — одна черта без галочки, большая — зачёркано', () => {
    const small = headline({ diagnoses: [{ ...FOMO, costUsd: 2 }] });
    expect(small).toContain(`d="${STROKE.cracks}"`);
    expect(small).not.toContain('ti-tick');
    expect(headline()).toContain(`d="${STROKE.through}"`);
  });

  test('дробные суммы: в заголовке и в чеке одно и то же число', () => {
    const diagnoses = [{ ...FOMO, costUsd: 11.4 }];
    const out = screen({ diagnoses, swap: { symbol: 'LOFI', side: 'buy', usd: 345.6 } });
    expect(out.match(/\$[\d,.]+/g)).toEqual(['$346', '$11', '$346', '$11']);
  });

  test('не обмен: блока ошибок нет', () => {
    const out = screen({ swap: null, diagnoses: [] });
    expect(out).toContain('This transaction is not a swap.');
    expect(out).toContain('Wallet This wallet');
    expect(out).not.toMatch(/what we see|Not checked|Paid|Got/);
  });

  test('загрузка, неизвестный digest и ошибка источника', () => {
    expect(text(html(<Trade />))).toContain('Loading trade…');
    const again = () => {};
    expect(text(html(<Trade error={{ code: 'INVALID_INPUT', message: 'No such transaction' }} onRetry={again} />))).toContain('not checked No such transaction Try again');
    expect(text(html(<Trade error={{ code: 'UPSTREAM_UNAVAILABLE', message: 'Sui timed out' }} onRetry={again} />))).toContain('no answer Sui timed out Try again');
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
