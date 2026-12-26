import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { TradeDay } from '../../components/ink/chart.tsx';
import { penWidth } from '../../components/ink/marks.tsx';
import { STROKE } from '../../components/ink/pen.ts';
import { loadTrade, Trade } from '../../components/trade';
import type { Candle, Diagnosis, TradeReport } from '../../src/contracts';
import { SOURCE_LABEL, text } from './text';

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
/** Чужая сделка без кнопки в конце: та говорит читателю о его следующей сделке, а не об этом кошельке. */
const theirs = (patch: Partial<TradeReport>) => screen(patch).replace('Check your next trade', '');
/** Заголовок: чем зачеркнута сумма, видно по числу штрихов. */
const headline = (patch: Partial<TradeReport> = {}) => /<h1.*?<\/h1>/.exec(markup(patch))![0];
const [FOMO] = REPORT.diagnoses as [Diagnosis];

describe('разбор сделки', () => {
  test('диагноз есть: сделка, кошелёк, цена ошибки; источника и времени отчёта нет', () => {
    const out = screen();
    expect(out).toContain('Bought LOFI for $900 $420 lost to FOMO');
    expect(out).toContain('As it went Buy LOFI When 2026-12-01 10:00 UTC Wallet This wallet 0xa1…0xa1 Paid $900');
    expect(out).toMatch(/what we see FOMO It bought near the top of the day’s range, right after a fast price rise\. Next time, look at the day’s range before buying\. \$420 lost/);
    expect(out).not.toMatch(SOURCE_LABEL);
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
    expect(theirs(tilt)).not.toMatch(/\byour?\b/i);
  });

  test('ответа нет — чей кошелёк, неизвестно: вкладок не видно, место под них занято', () => {
    const error = { code: 'UPSTREAM_UNAVAILABLE' as const, message: 'Sui timed out' };
    for (const out of [html(<Trade />), html(<Trade error={error} />)]) expect(out).toMatch(/<div class="trade-tabs is-empty"><div class="ti-tabs-line/);
    expect(markup()).not.toContain('is-empty');
  });

  test('у каждой ошибки — совет к следующей сделке: себе — «you buy», чужому кошельку — без «you»', () => {
    const advice = (mine: boolean) => (['thin_ice', 'fomo', 'tilt', 'overpaid_pool'] as const)
      .map((kind) => /Next time, [^.]*\./.exec(screen({ diagnoses: [{ ...FOMO, kind }] }, mine))?.[0]);
    const [size, fee] = ['Next time, buy less or split the buy.', 'Next time, set a lower pool fee limit in the order.'];
    expect(advice(false)).toEqual([size, 'Next time, look at the day’s range before buying.', 'Next time, wait before buying again.', fee]);
    expect(advice(true)).toEqual([size, 'Next time, look at the day’s range before you buy.', 'Next time, wait before you buy again.', fee]);
    expect(screen({ diagnoses: [], unchecked: ['fomo'] })).not.toContain('Next time');
  });

  test('«for» и сумма не расходятся по строкам: с потерей и без неё; суммы нет — нет и «for»', () => {
    const kept = (patch: Partial<TradeReport> = {}) => text(/<span class="ti-nowrap">.*$/.exec(headline(patch))?.[0] ?? '');
    expect(kept()).toMatch(/^for \$900/);
    expect(headline()).toMatch(/<span class="ti-nowrap">for <span class="ti-struck">\$900/);
    expect(headline({ diagnoses: [] })).toContain('<span class="ti-nowrap">for $900</span>');
    expect(text(headline({ swap: { symbol: 'LOFI', side: 'buy', usd: null } }))).toBe('Bought LOFI $420 lost to FOMO');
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
    expect(out).toContain('Too big Not checked. The pool’s price or the trade’s dollar amount is missing. FOMO Not checked. Some of the hourly prices this check needs are missing.');
    expect(out).not.toMatch(/no mistakes|nothing went wrong|\$/i);
    expect(screen({ unchecked: ['overpaid_pool'] })).toMatch(/\$420 lost.*FOMO.*\$420 lost Overpaid pool Not checked/);
  });

  test('найденная ошибка названа крупнее непроверенных: имя — print-event, те — print-base, обычный текст', () => {
    const out = markup({ unchecked: ['overpaid_pool'] });
    expect(out).toContain('<b class="print-event">FOMO</b>');
    expect(out).toContain('<dl class="unseen print-base"><div><dt>Overpaid pool</dt>');
  });

  test('у каждой непроверенной ошибки — название и своё пояснение, чего не хватило, до 12 слов', () => {
    const items = (unchecked: TradeReport['unchecked'], usd: number | null = null) =>
      [...markup({ diagnoses: [], unchecked, swap: { symbol: 'LOFI', side: 'buy', usd } }).matchAll(/<dt>(.*?)<\/dt><dd>(.*?)<\/dd>/g)].map((m) => [text(m[1]!), text(m[2]!)] as const);
    const all = items(['thin_ice', 'fomo', 'tilt', 'overpaid_pool']);
    expect(all.map(([name]) => name)).toEqual(['Too big', 'FOMO', 'Tilt', 'Overpaid pool']);
    expect(new Set(all.map(([, why]) => why)).size).toBe(4);
    for (const [, why] of all) {
      expect(why).toMatch(/^Not checked\. [A-Z][^.]* missing\.$/);
      expect(why.replace('Not checked. ', '').split(' ').length, why).toBeLessThanOrEqual(12);
    }
    // Сделка бывает и в пуле Cetus: тогда не хватает суммы в долларах, и пояснение называет её тоже.
    for (const [, why] of [all[0]!, all[3]!]) expect(why).toMatch(/pool.* or the trade’s dollar amount/);
    // Сумма стоит на экране — среди недостающего её нет.
    expect(items(['thin_ice', 'overpaid_pool'], 346)).toEqual([
      ['Too big', 'Not checked. The pool’s price is missing.'], ['Overpaid pool', 'Not checked. The pool’s fee is missing.'],
    ]);
    expect(items([])).toEqual([]);
  });

  test('проверено не всё — «Try again» рядом с непроверенным; проверено всё или повторить нечем — кнопки нет', () => {
    const out = (unchecked: TradeReport['unchecked'], onRetry?: () => void) => html(<Trade report={{ ...REPORT, unchecked }} onRetry={onRetry} />);
    const again = out(['fomo'], () => {});
    expect(text(again)).toMatch(/this check needs are missing\. Try again .*View transaction/);
    expect(again.match(/Try again/g)).toHaveLength(1);
    for (const none of [out([], () => {}), out(['fomo'])]) expect(none).not.toContain('Try again');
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
    expect(sell).toContain('Sold LOFI for $50 about $2 lost to a costly pool This is an estimate.');
    expect(sell.match(/\$[\d,]+/g)).toEqual(['$50', '$2', '$50', '$2']);
  });

  test('одна из цен не посчитана — «не меньше»', () => {
    const out = screen({ diagnoses: [FOMO, { ...FOMO, kind: 'tilt', costUsd: null }] });
    expect(out).toContain('at least $420 lost to FOMO The cost of tilt is not counted: it depends on later sales.');
    expect(out).toMatch(/\$420 lost.*Cost not checked/);
  });

  test('ошибок несколько: в заголовке самая дорогая, не сумма, и об этом сказано', () => {
    const out = screen({ diagnoses: [{ ...FOMO, kind: 'thin_ice', costUsd: 30 }, FOMO] });
    expect(out).toContain('Bought LOFI for $900 $420 lost to FOMO Only the costliest mistake is counted.');
    expect(out).toMatch(/Too big .*\$30 lost FOMO .*\$420 lost/);
    expect(out).not.toContain('$450');
  });

  test('заголовок называет ошибку, у каждого вида — своя фраза', () => {
    const says = (kind: Diagnosis['kind']) => text(headline({ diagnoses: [{ ...FOMO, kind, costUsd: 11 }] })).split('$900 ')[1];
    expect((['thin_ice', 'fomo', 'tilt', 'overpaid_pool'] as const).map(says))
      .toEqual(['$11 lost to its size', '$11 lost to FOMO', '$11 lost to tilt', '$11 lost to a costly pool']);
  });

  test('цена 0: потери нет, сумма не зачёркнута; FOMO не обещает падения', () => {
    const patch = { diagnoses: [{ ...FOMO, costUsd: 0 }] };
    const out = screen(patch);
    expect(out).toContain('it cost nothing This time the mistake did not cost money.');
    expect(out).toContain('fast price rise. Next time, look at the day’s range before buying. cost nothing');
    expect(out).not.toMatch(/\$0|lost|price fell/);
    expect(headline(patch)).not.toContain('<path');
  });

  test('цена меньше доллара — с центами, не $0; с непосчитанным тильтом — не считаем', () => {
    const small = { ...FOMO, kind: 'overpaid_pool' as const, costUsd: 0.375, estimate: true };
    const out = screen({ diagnoses: [small] });
    expect(out).toContain('$900 about $0.38 lost to a costly pool This is an estimate.');
    expect(out).not.toMatch(/\$0(?!\.)|under/);
    expect(screen({ diagnoses: [{ ...small, costUsd: 0.001 }] })).toContain('$900 under $0.01 lost to a costly pool');
    const both = { diagnoses: [small, { ...small, kind: 'tilt' as const, costUsd: null }] };
    expect(screen(both)).toContain('cost not checked The cost of this mistake is not counted');
    expect(text(headline(both))).not.toMatch(/lost|at least/);
    expect(screen(both)).toMatch(/Overpaid pool [^$]* \$0\.38 lost Tilt .* Cost not checked/);
    // сделка меньше доллара — тоже не $0
    expect(screen({ diagnoses: [small], swap: { symbol: 'LOFI', side: 'sell', usd: 0.6 } })).toMatch(/Sold LOFI for \$0\.60.*Got \$0\.60/);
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

  test('после разбора — следующий шаг на /check, рядом с «View transaction»; не обмен — шага нет', () => {
    const step = /<a class="[^"]*ti-btn-primary" href="\/check">Check your next trade<\/a><a [^>]*>View transaction</;
    for (const patch of [{}, { diagnoses: [] }, { swap: { symbol: 'LOFI', side: 'sell' as const, usd: null } }]) expect(markup(patch)).toMatch(step);
    expect(markup({ swap: null, diagnoses: [] })).not.toContain('/check');
  });

  test('загрузка, неизвестный digest и ошибка источника', () => {
    expect(text(html(<Trade />))).toContain('Loading trade…');
    const again = () => {};
    expect(text(html(<Trade error={{ code: 'INVALID_INPUT', message: 'No such transaction' }} onRetry={again} />))).toContain('not checked No such transaction Try again');
    expect(text(html(<Trade error={{ code: 'UPSTREAM_UNAVAILABLE', message: 'Sui timed out' }} onRetry={again} />))).toContain('no answer Sui timed out Try again');
  });
});

describe('подробности сделки (ADR-0032)', () => {
  const at = '2026-12-01T10:20:00Z';
  /** Час `shift` от часа сделки. */
  const candle = (shift: number, open: number, close: number): Candle =>
    ({ at: new Date(Date.UTC(2026, 11, 1, 10 + shift)).toISOString(), open, high: Math.max(open, close), low: Math.min(open, close), close });
  // Сутки до и сутки после: цена растёт до часа сделки, потом падает, последний час закрылся на 0.03.
  const candles = Array.from({ length: 48 }, (_, i) => i - 23).map((shift) =>
    (shift === 24 ? candle(shift, 0.04, 0.03) : shift < 0 ? candle(shift, 0.05, 0.06) : candle(shift, 0.06, 0.05)));
  const detail = { tokens: 15_000, priceUsd: 0.06, movedPct: 4.2, poolFeePct: 0.25, candles };
  const patch = { at, detail };
  const chart = (markup: string) => /<svg[^>]*role="img" aria-label="([^"]*)"/.exec(markup)?.[1];
  const rows = (markup: string) => [...markup.matchAll(/<th scope="row">(.*?)<\/th><td class="went">(.*?)<\/td>/g)].map((m) => [text(m[1]!), text(m[2]!)]);

  test('покупка: график с подписью, таблица вместо чека, ошибки на месте', () => {
    const out = markup(patch);
    expect(chart(out)).toBe('LOFI by the hour, 2026-11-30 11:00 UTC to 2026-12-02 10:00 UTC: price $0.05, then $0.03. bought, $900, 2026-12-01 10:20 UTC');
    expect(out).toMatch(/ti-chart-note"[^>]*>bought, \$900</);
    expect(rows(out)).toEqual([
      ['It paid', '$900'],
      ['Its buy moved the price', '4.2%'],
      ['Pool fee', '0.25%'],
      // 15,000 × 0.03: цена закрытия часа через сутки, а не цена сделки.
      ['24 hours later The same tokens at the price then, on paper.', '$450 $450 less'],
    ]);
    expect(text(out)).toContain('When What happened As it went 2026-12-01 10:20 UTC It paid');
    expect(out.match(/<table/g)).toHaveLength(1);
    expect(text(out)).toMatch(/what we see FOMO .*\$420 lost/);
    expect(text(out)).not.toMatch(/Came back|Result|Not (checked|measured)/);
  });

  test('продажа своего кошелька: «sold», сдвиг без знака, через сутки дороже — «more»', () => {
    const sell = { ...patch, swap: { symbol: 'LOFI', side: 'sell' as const, usd: 300.4 }, detail: { ...detail, movedPct: -1.5 } };
    const out = markup(sell, true);
    expect(chart(out)).toContain('. you sold, $300, ');
    expect(rows(out).map(([name, value]) => [name!.split(' The same')[0], value])).toEqual([
      ['You sold for', '$300'], ['Your sale moved the price', '1.5%'], ['Pool fee', '0.25%'], ['24 hours later', '$450 $150 more'],
    ]);
    expect(rows(markup(sell))[0]).toEqual(['It sold for', '$300']);
    // Меньше доллара — разница тоже с центами: «$1 less» рядом с «$0.60» и «$0.30» было бы неправдой.
    const cheap = rows(markup({ ...sell, swap: { ...sell.swap, usd: 0.6 }, detail: { ...detail, tokens: 10 } }));
    expect([cheap[0]![1], cheap.at(-1)![1]]).toEqual(['$0.60', '$0.30 $0.30 less']);
    expect(chart(markup(patch, true))).toContain('. you bought, $900, ');
    expect(theirs(patch)).not.toMatch(/\byour?\b/i);
  });

  test('сдвиг не измерен, комиссия неизвестна — слова, а не 0%', () => {
    const out = rows(markup({ ...patch, detail: { ...detail, movedPct: null, poolFeePct: null } }));
    expect(out[1]).toEqual(['Its buy moved the price', 'Not measured']);
    expect(out[2]).toEqual(['Pool fee', 'Not checked']);
  });

  test('слишком большая покупка: её цена — в заголовке и строкой под сдвигом цены; в «what we see» — если заголовок о другой', () => {
    const moved = (diagnoses: Diagnosis[], movedPct: number | null = 6.92) =>
      rows(markup({ ...patch, diagnoses, detail: { ...detail, movedPct } })).slice(1, -2).map((row) => row.join(' '));
    const thin = (costUsd: number): Diagnosis => ({ ...FOMO, kind: 'thin_ice', costUsd });
    // Через сутки дороже: «потеряно» и «больше» рядом не спорят, потому что сказано, за что эти $11.
    const swap = { symbol: 'LOFI', side: 'buy' as const, usd: 346 };
    const out = screen({ ...patch, swap, diagnoses: [thin(11.4)] });
    expect(out).toContain('$11 lost to its size This wallet’s own buy moved the price, whatever it did later.');
    expect(out).toMatch(/24 hours later .*\$104 more/);
    // Сумма — в заголовке и в таблице, фраза под заголовком её не повторяет; таблицы нет — только в заголовке.
    expect(out.match(/\$11\b/g)).toHaveLength(2);
    expect(screen({ ...patch, swap, diagnoses: [thin(11.4)] }, true)).toContain('$11 lost to its size Your own buy moved the price, whatever it did later.');
    const bare = screen({ swap, diagnoses: [thin(11.4)] });
    expect(bare).toContain('$11 lost to its size This wallet’s own buy moved the price, whatever it did later.');
    expect(bare.match(/\$11\b/g)).toHaveLength(1);
    expect(out).toMatch(/Too big The buy was large for this pool and pushed its own price up\./);
    const both = screen({ ...patch, diagnoses: [FOMO, thin(30)] });
    expect(both).not.toContain('own buy moved');
    expect(both.match(/\$30\b/g)).toHaveLength(2);
    const line = 'Its buy moved the price 6.92%';
    expect(moved([thin(11.4)])).toEqual([line, 'Cost of moving the price $11']);
    expect(moved([FOMO, thin(30)])).toEqual([line, 'Cost of moving the price $30']);
    expect(moved([FOMO, thin(0.4)])).toEqual([line, 'Cost of moving the price $0.40']);
    // Суммы нет — нет и строки.
    for (const none of [[], [FOMO], [thin(0)]]) expect(moved(none)).toEqual([line]);
    expect(moved([thin(11.4)], null)).toEqual(['Its buy moved the price Not measured']);
  });

  test('комиссия зачёркнута, только если за пул переплачено', () => {
    const fee = (diagnoses: Diagnosis[]) => /Pool fee<\/th>(.*?)<\/td>/.exec(markup({ ...patch, diagnoses }))![1]!;
    expect(fee([FOMO])).not.toContain('<path');
    const overpaid = fee([{ ...FOMO, kind: 'overpaid_pool', costUsd: 2 }]);
    expect(overpaid).toContain(`d="${STROKE.cracks}"`);
    expect(text(overpaid)).toBe('0.25% another takes less');
  });

  test('«24 hours later»: сутки не прошли или после сделки свечей нет — строки нет', () => {
    const later = (more: Partial<TradeReport>) => screen({ ...patch, ...more }).includes('24 hours later');
    const stamp = (time: string) => ({ stamp: { ...REPORT.stamp, at: time } });
    expect(later(stamp('2026-12-02T10:20:00Z'))).toBe(true);
    // Час 10:00 уже идёт и свеча его есть, а суток от 10:20 ещё нет.
    expect(later(stamp('2026-12-02T10:19:59Z'))).toBe(false);
    expect(later({ detail: { ...detail, candles: candles.slice(0, 24) } })).toBe(false);
  });

  test('последний час без сделок: цена — из последней свечи перед ним', () => {
    expect(rows(markup({ ...patch, detail: { ...detail, candles: candles.slice(0, -1) } })).at(-1)![1]).toBe('$750 $150 less');
  });

  test('свечей меньше двух — графика нет, таблица есть', () => {
    for (const few of [[], candles.slice(0, 1)]) {
      const out = markup({ ...patch, detail: { ...detail, candles: few } });
      expect(out).not.toMatch(/ti-chart|c-day/);
      expect(rows(out)).toHaveLength(3);
    }
  });

  test('detail нет — экран прежний: чек без графика и новой таблицы', () => {
    const out = markup({ at });
    expect(out).not.toMatch(/ti-chart|is-receipt/);
    expect(text(out)).toContain('As it went Buy LOFI When 2026-12-01 10:20 UTC Wallet This wallet');
  });

  test('кольцо — на часе сделки, и часы без сделок его не сдвигают; подпись не выходит за край', () => {
    for (const width of [335, 760, 1344]) {
      const draw = (list: Candle[]) => html(<TradeDay candles={list} at={at} symbol="LOFI" pen="you bought, $900" width={width} />);
      const pitch = width / 48;
      /** Центр кольца: середина между его крайними точками слева и справа. */
      const ringX = (out: string) => {
        const xs = [.../ti-stroke-ring" d="([^"]*)"/.exec(out)![1]!.matchAll(/([\d.-]+) [\d.-]+/g)].map((m) => Number(m[1]));
        return (Math.min(...xs) + Math.max(...xs)) / 2;
      };
      for (const list of [candles, candles.filter((_, i) => i < 5 || i > 15), candles.filter((_, i) => i !== 23)]) {
        const out = draw(list);
        expect(out).not.toMatch(/NaN|Infinity|undefined/);
        expect(out.match(/ti-stroke-ring/g)).toHaveLength(1);
        // Сделка — 24-я из 48 часов.
        expect(Math.abs(ringX(out) - 23 * pitch)).toBeLessThan(pitch);
        const [, left, size] = /ti-chart-note" style="left:([\d.]+)(?:px)?;top:[\d.]+px;font-size:(\d+)px/.exec(out)!;
        expect(Number(left) + penWidth('you bought, $900', Number(size))).toBeLessThanOrEqual(width);
      }
    }
  });

  test('сделка на дне между высокими свечами: подпись не на свечах, к кольцу от неё ведёт штрих', () => {
    const pit = candles.map((_, i) => (i === 23 ? candle(0, 0.011, 0.01) : candle(i - 23, 0.09, 0.01)));
    for (const width of [335, 760, 1344]) {
      const out = html(<TradeDay candles={pit} at={at} symbol="LOFI" pen="you bought, $900" width={width} />);
      const [left, top, size] = /ti-chart-note" style="left:([\d.]+)(?:px)?;top:([\d.]+)px;font-size:(\d+)px/.exec(out)!.slice(1).map(Number) as [number, number, number];
      const right = left + penWidth('you bought, $900', size);
      const bodies = [...out.matchAll(/M([\d.]+) ([\d.]+)h([\d.]+)v([\d.]+)/g)].map((m) => m.slice(1).map(Number) as [number, number, number, number]);
      expect(bodies).toHaveLength(48);
      expect(bodies.filter(([x, y, w, h]) => x < right && x + w > left && y < top + size * 0.8 && y + h > top)).toEqual([]);
      expect(out).toMatch(/ti-stroke-hatch" d="M[\d.]+ [\d.]+Q/);
    }
  });

  test('подпись графика стоит вплотную к кольцу или соединена с ним штрихом, на какой час ни пришлась сделка', () => {
    // Цена ходит волной: подпись встаёт и сверху, и снизу, и далеко от кольца.
    const wave = candles.map((c, i) => ({ ...c, open: 0.05 + 0.012 * Math.sin((i - 23) / 5), close: 0.0505 + 0.012 * Math.sin((i - 23) / 5) }));
    for (const width of [335, 1200]) {
      for (let i = 0; i < wave.length; i++) {
        const out = html(<TradeDay candles={wave} at={wave[i]!.at} symbol="LOFI" pen="bought, $346" width={width} />);
        const [left, top, size] = /ti-chart-note" style="left:([\d.]+)(?:px)?;top:([\d.]+)px;font-size:(\d+)px/.exec(out)!.slice(1).map(Number) as [number, number, number];
        const ring = [.../ti-stroke-ring" d="([^"]*)"/.exec(out)![1]!.matchAll(/([\d.-]+) ([\d.-]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
        const gap = Math.min(...ring.map(([x, y]) => Math.hypot(
          Math.max(left - x, 0, x - left - penWidth('bought, $346', size)), Math.max(top - y, 0, y - top - size * 0.8 - 4))));
        const line = /ti-stroke-hatch" d="M([\d.]+) ([\d.]+).* ([\d.]+) ([\d.]+)"/.exec(out)?.slice(1).map(Number);
        if (!line) expect(gap, `${width} px, час ${i}`).toBeLessThan(20);
        else {
          // Штрих кончается у кольца, а не внутри него.
          const [xs, ys] = [ring.map(([x]) => x), ring.map(([, y]) => y)];
          const inside = line[2]! > Math.min(...xs) && line[2]! < Math.max(...xs) && line[3]! > Math.min(...ys) + 4 && line[3]! < Math.max(...ys) - 4;
          expect(inside, `${width} px, час ${i}`).toBe(false);
        }
      }
    }
  });

  test('штрих от подписи к кольцу не задевает чужих свечей, на какой час ни пришлась сделка', () => {
    const shapes = {
      'волна': (i: number) => [0.05 + 0.012 * Math.sin((i - 23) / 5), 0.0505 + 0.012 * Math.sin((i - 23) / 5)],
      'пила': (i: number) => [i % 3 ? 0.03 : 0.06, i % 2 ? 0.07 : 0.045],
      'обвал': (i: number) => (i < 24 ? [0.08, 0.07 + (i % 4) / 200] : [0.03, 0.02 + (i % 3) / 200]),
    };
    let drawn = 0;
    for (const [name, shape] of Object.entries(shapes)) {
      const list = candles.map((c, i) => ({ ...c, open: shape(i)[0]!, close: shape(i)[1]! }));
      for (const width of [335, 760, 1200]) {
        for (let i = 0; i < list.length; i++) {
          const out = html(<TradeDay candles={list} at={list[i]!.at} symbol="LOFI" pen="bought, $346" width={width} />);
          expect(out, `${name}, ${width} px, час ${i}`).toContain('ti-chart-note');
          const line = /ti-stroke-hatch" d="M([\d.-]+) ([\d.-]+)Q([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+)"/.exec(out)?.slice(1).map(Number);
          if (!line) continue;
          drawn++;
          const [ax, ay, bx, by, cx, cy] = line as [number, number, number, number, number, number];
          const others = [...out.matchAll(/M([\d.]+) ([\d.]+)h([\d.]+)v([\d.]+)/g)].map((m) => m.slice(1).map(Number) as [number, number, number, number])
            .filter(([x]) => Math.abs(x - i * Math.min(44, width / 48) - 1) > 1);
          expect(others).toHaveLength(47);
          // Половина толщины штриха — 1.25 px.
          const hit = Array.from({ length: 41 }, (_, k) => k / 40).some((t) => {
            const [px, py] = [(1 - t) ** 2 * ax + 2 * t * (1 - t) * bx + t * t * cx, (1 - t) ** 2 * ay + 2 * t * (1 - t) * by + t * t * cy];
            return others.some(([x, y, w, h]) => px > x - 1.25 && px < x + w + 1.25 && py > y - 1.25 && py < y + h + 1.25);
          });
          expect(hit, `${name}, ${width} px, час ${i}`).toBe(false);
        }
      }
    }
    expect(drawn).toBeGreaterThan(50);
  });

  test('цена не менялась или сделка новее последней свечи — график рисуется', () => {
    const flat = [candle(-3, 0.05, 0.05), candle(-2, 0.05, 0.05)];
    const out = html(<TradeDay candles={flat} at={at} symbol="LOFI" pen="bought" width={760} />);
    expect(out).not.toMatch(/NaN|Infinity|undefined/);
    expect(out).toContain('10:20 UTC');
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
