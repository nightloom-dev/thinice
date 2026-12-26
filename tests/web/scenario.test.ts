import { describe, expect, test } from 'vitest';
import recorded from '../../components/demo/snapshot.json';
import type { Snapshot } from '../../components/demo';
import { model, type OutcomeId, type ScreenState } from '../../components/token-screen/model';
import { events, runScenario, type ScenarioInput } from '../../components/token-screen/scenario';
import { buy, priceDropPct, priceRisePct, sell } from '../../lib/curve.ts';
import type { ClusterReport, QueueSource, Status, TokenResponse } from '../../src/contracts';

// Живой ответ маршрутов по LOFI (components/demo/record.mjs): кривая и права настоящие. Снимок перезаписывают —
// ожидания считаем из него же, чисел не пишем.
const { token, curve, clusters } = (recorded as unknown as Snapshot[])[0]!;
const amountUsd = 1000;
const decimals = token.rights.token.decimals!;
const raw = (coins: number) => String(BigInt(coins) * 10n ** BigInt(decimals));

// Адресов в снимке нет: здесь придуманные.
const linked = { ...clusters.clusters.find((c) => c.kind === 'linked')!, wallets: Array.from({ length: 390 }, (_, i) => `0xb${i}`) };
/** Три продавца, которые вместе с покупкой влезают в сетку этой кривой. */
const report: ClusterReport = {
  ...clusters,
  clusters: [{ ...linked, id: 'linked-1', tokens: raw(3_000_000) }, { ...linked, id: 'creator-2', kind: 'creator', tokens: raw(500_000) }],
  largestHolder: { address: '0xa11', tokens: raw(1_200_000), supplyPct: 0.12 },
};
const withRights = (mint: Status, freeze: Status): TokenResponse => {
  const [m, f, upgrade] = token.rights.checks;
  return { ...token, rights: { ...token.rights, checks: [{ ...m, status: mint }, { ...f, status: freeze }, upgrade] } };
};
const risky = withRights('danger', 'warn');
const list = events({ token: risky, report });
const run = (at: ScenarioInput['at'], sellAt = 6, part: Partial<ScenarioInput> = {}) =>
  runScenario({ curves: curve, amountUsd, events: list, at, sellAt, quoted: () => undefined, ...part });
const screen = (part: Partial<ScreenState> = {}) =>
  model({ token: { data: risky }, curve: { data: curve }, wider: { data: curve }, clusters: { data: report }, amountUsd, ...part });
const outcomes = (part: Partial<ScreenState> = {}) => {
  const m = screen(part);
  return (id: OutcomeId) => m.outcomes.find((o) => o.id === id)!.usd!;
};

describe('список событий', () => {
  const ids = (input: Parameters<typeof events>[0]) => events(input).map((e) => e.id);

  test('продавцы, SUI, выпуск и блокировка — когда для них есть основания', () => {
    expect(ids({ token: risky, report })).toEqual(['linked-1', 'creator-2', 'holder', 'sui', 'mint', 'freeze']);
    expect(list.map((e) => e.title)).toEqual([
      `${linked.wallets.length} linked wallets sell`, `The creator’s ${report.clusters[1]!.wallets.length} wallets sell`, 'The largest among analysed wallets sells',
      'SUI falls 10%', 'The creator mints 1%', 'The creator blocks sales',
    ]);
    for (const e of list) expect(e.pen.split(' ').length).toBeLessThanOrEqual(5);
  });

  test('права чистые — ни выпуска, ни блокировки; не проверено — не «чисто»', () => {
    expect(ids({ token: withRights('ok', 'ok') })).toEqual(['sui']);
    expect(ids({ token: withRights('unknown', 'ok') })).toEqual(['sui', 'mint']);
    expect(ids({ token: withRights('ok', 'unknown') })).toEqual(['sui', 'freeze']);
  });

  test('SUI — только если с ней в паре главный пул', () => {
    const { pools, mainPool } = token.liquidity;
    const clean = withRights('ok', 'ok');
    const paired = (pair: string, symbol = 'LOFI') => ids({ token: {
      ...clean,
      rights: { ...clean.rights, token: { ...clean.rights.token, symbol } },
      liquidity: { ...token.liquidity, pools: pools.map((p) => (p.address === mainPool ? { ...p, pair } : p)) },
    } });
    expect(paired('SUI / LOFI')).toEqual(['sui']);
    expect(paired('LOFI / USDC')).toEqual([]);                  // другие пулы LOFI по-прежнему в паре с SUI
    expect(paired('SUI / USDC', 'SUI')).toEqual([]);
    expect(ids({ token: { ...clean, liquidity: { ...token.liquidity, mainPool: null } } })).toEqual([]);
  });

  test('нет данных — нет событий; группа без монет не продаёт; держатель из группы не повторяется', () => {
    expect(ids({})).toEqual([]);
    const [first, second] = report.clusters;
    const inside = { ...report, clusters: [{ ...first!, wallets: ['0xa11'] }, { ...second!, tokens: '0' }] };
    expect(ids({ report: inside })).toEqual(['linked-1']);
  });

  test('группы с одинаковым числом кошельков различает номер — тот же, что в списке групп', () => {
    const group = (id: string, wallets: number, tokens: string) => ({ ...linked, id, tokens, wallets: linked.wallets.slice(0, wallets) });
    const named = (...groups: ClusterReport['clusters']) => events({ report: { ...report, clusters: groups, largestHolder: null } });
    const empty = group('b', 3, '0');
    const shown = named(group('a', 3, '9'), empty, { ...linked, id: 'c', kind: 'creator', tokens: '5' }, group('d', 3, '4'), group('e', 4, '2'));
    expect(shown.map((e) => e.title)).toEqual([
      '3 linked wallets sell (group 1)', `The creator’s ${linked.wallets.length} wallets sell`, '3 linked wallets sell (group 3)', '4 linked wallets sell',
    ]);
    expect(shown.map((e) => e.pen)).toEqual(['3 linked wallets, group 1', `the creator’s ${linked.wallets.length} wallets`, '3 linked wallets, group 3', '4 linked wallets']);
    for (const e of shown) expect(e.pen.split(' ').length).toBeLessThanOrEqual(5);
    // Двойник уже всё продал, в списке его нет — номер не нужен.
    expect(named(group('a', 3, '9'), empty).map((e) => e.title)).toEqual(['3 linked wallets sell']);
  });
});

describe('готовые исходы — частный случай', () => {
  const presets: [OutcomeId, string[]][] = [
    ['you', []], ['linked', ['linked-1']], ['holder', ['holder']], ['all', ['linked-1', 'creator-2', 'holder']], [1, ['mint']],
  ];
  test.each(presets)('%s: сумма та же, что в model()', (id, who) => {
    const at = Object.fromEntries(who.map((e) => [e, 2]));
    const holding = buy(curve, amountUsd)!;
    expect(run(at).exitUsd).toBeCloseTo(outcomes({ outcome: id })(id), 6);
    expect(run(at, 6, { holding }).exitUsd).toBeCloseTo(outcomes({ outcome: id, holding })(id), 6);
  });
});

describe('точная котировка: у одного набора продавцов одна сумма', () => {
  const at = '2026-12-23T12:00:00Z';
  // Котировка заметно ниже кривой: подмену одной другой видно.
  const quote = (x: QueueSource, part: { returnedUsd?: number | null; queueUsd?: number | null } = {}) =>
    ({ amountUsd, x, data: { returnedUsd: 7, queueUsd: 3, stamp: { source: 'Aftermath', at }, ...part } });
  const cluster = (clusterId: string): QueueSource => ({ source: 'cluster', clusterId });
  const ready: [OutcomeId, string[], QueueSource, number][] = [
    ['you', [], cluster('linked-1'), 7], ['linked', ['linked-1'], cluster('linked-1'), 3],
    ['holder', ['holder'], { source: 'holder' }, 3], [1, ['mint'], { source: 'preset', supplyPct: 1 }, 3],
  ];
  const steps = (who: string[]) => Object.fromEntries(who.map((id) => [id, 2]));

  test.each(ready)('%s: сумма и время — как у готового исхода', (id, who, x, usd) => {
    const m = screen({ outcome: id, stress: quote(x) });
    const outcome = m.outcomes.find((o) => o.id === id)!;
    expect(outcome).toMatchObject({ usd, quoted: true });
    expect(run(steps(who), 6, { quoted: m.quoted })).toMatchObject({ exitUsd: outcome.usd, stamp: outcome.stamp });
  });

  test('без decimals число монет неизвестно, а котировка годится — и там, и там', () => {
    const { rights } = risky;
    const blind = { ...risky, rights: { ...rights, token: { ...rights.token, decimals: null } } };
    const m = screen({ token: { data: blind }, stress: quote(cluster('linked-1')) });
    const own = run(steps(['linked-1']), 6, { events: events({ token: blind, report }), quoted: m.quoted });
    expect(own.exitUsd).toBe(3);
    expect(own.exitUsd).toBe(m.outcomes.find((o) => o.id === 'linked')!.usd);
  });

  test('котировка отказала — null, кривая не подставляется', () => {
    const { quoted } = screen({ stress: quote(cluster('linked-1'), { queueUsd: null }) });
    expect(run(steps(['linked-1'])).exitUsd).not.toBeNull();
    expect(run(steps(['linked-1']), 6, { quoted })).toMatchObject({ exitUsd: null, stamp: { at } });
  });

  test('падение SUI считается от котировки, блокировка — всё равно 0', () => {
    const { quoted } = screen({ stress: quote(cluster('linked-1')) });
    expect(run(steps(['linked-1', 'sui']), 6, { quoted }).exitUsd).toBeCloseTo(3 * 0.9, 9);
    expect(run(steps(['linked-1', 'freeze']), 6, { quoted })).toMatchObject({ exitUsd: 0, stamp: undefined });
  });

  test('котировки за этим набором нет — кривая: несколько продавцов, другой продавец, «Holding»', () => {
    const stress = quote(cluster('linked-1'));
    const { quoted } = screen({ stress });
    for (const who of [['linked-1', 'creator-2'], ['holder'], ['linked-1', 'creator-2', 'holder']]) {
      const own = run(steps(who), 6, { quoted });
      expect(own).toEqual(run(steps(who)));
      expect(own.stamp).toBeUndefined();
    }
    const holding = buy(curve, amountUsd)!;
    expect(run(steps(['linked-1']), 6, { holding, quoted: screen({ stress, holding }).quoted })).toEqual(run(steps(['linked-1']), 6, { holding }));
  });
});

describe('сумма', () => {
  test('порядок продаж до тебя её не меняет, набор — меняет', () => {
    const orders = [[1, 2, 3], [3, 2, 1], [2, 5, 0], [4, 4, 4]].map(([a, b, c]) => run({ 'linked-1': a!, 'creator-2': b!, holder: c! }));
    expect(new Set(orders.map((r) => r.exitUsd)).size).toBe(1);
    expect(orders[0]!.soldBefore).toBe(4_700_000);
    expect(orders[0]!.exitUsd).toBeLessThan(run({ 'linked-1': 1 }).exitUsd!);
  });

  test('событие после твоей продажи её не меняет, на том же шаге — уже до тебя', () => {
    const alone = run({ 'linked-1': 1 });
    const later = run({ 'linked-1': 1, holder: 7, sui: 8, mint: 9, freeze: 10 });
    expect(later).toMatchObject({ exitUsd: alone.exitUsd, blocked: false, soldBefore: alone.soldBefore });
    expect(run({ 'linked-1': 6 }).exitUsd).toBe(alone.exitUsd);
  });

  test('SUI −10% — ровно на 10% меньше, в любом порядке с продажами', () => {
    const without = run({ 'linked-1': 3 }).exitUsd!;
    expect(run({ 'linked-1': 3, sui: 1 }).exitUsd).toBeCloseTo(without * 0.9, 9);
    expect(run({ 'linked-1': 3, sui: 5 }).exitUsd).toBeCloseTo(without * 0.9, 9);
  });

  test('блокировка до продажи — 0, даже когда сумма за сеткой', () => {
    expect(run({ freeze: 2 })).toMatchObject({ exitUsd: 0, blocked: true });
    expect(run({ freeze: 2 }, 6, { holding: 1e12 })).toMatchObject({ exitUsd: 0, blocked: true });
  });

  test('«Holding»: S(X + Q) − S(X)', () => {
    const [x, q] = [3_000_000, 250_000];
    expect(run({ 'linked-1': 2 }, 6, { holding: q }).exitUsd).toBeCloseTo(sell(curve, x + q)! - sell(curve, x)!, 9);
  });

  test('за сеткой — сумма и цена сверху, без decimals — null', () => {
    const huge = { ...report, clusters: [{ ...linked, id: 'linked-1', tokens: raw(1_000_000_000) }] };
    const far = run({ 'linked-1': 2, sui: 1 }, 6, { events: events({ token: risky, report: huge }) });
    expect(far.atMost).toBe(true);
    expect(far.exitUsd).toBeGreaterThan(0);
    expect(far.exitUsd).toBeLessThan(run({ 'linked-1': 2, sui: 1 }).exitUsd!);
    expect(far.frames.map((f) => !!f.atMost)).toEqual([...Array(2).fill(false), ...Array(10).fill(true)]);
    expect(far.frames.every((f) => f.price! > 0)).toBe(true);
    expect(run({ 'linked-1': 2 }).atMost).toBeFalsy();

    const blind = run({ 'linked-1': 2 }, 6, { events: events({ report }) });
    expect(blind.exitUsd).toBeNull();
    expect(blind.frames[2]!.price).toBeNull();
  });

  test('продавцов может быть больше: сумма — предел, а цена внутри сетки — та же оценка, не «under»', () => {
    const [sure, more] = [run({ 'linked-1': 2 }), run({ 'linked-1': 2 }, 6, { more: true })];
    expect(more.atMost).toBe(true);
    expect(more.frames).toEqual(sure.frames);
    expect(more.frames.some((f) => f.atMost)).toBe(false);
    // За сеткой цена — предел и здесь.
    const huge = events({ token: risky, report: { ...report, clusters: [{ ...linked, id: 'linked-1', tokens: raw(1_000_000_000) }] } });
    expect(run({ 'linked-1': 2 }, 6, { events: huge, more: true }).frames.map((f) => f.atMost)).toEqual([...Array(2).fill(false), ...Array(10).fill(true)]);
  });

  test('продажа до самого края сетки — ещё оценка, даже если сумма монет больше края на ошибку округления', () => {
    const top = curve.sell.at(-1)!.tokens;
    const [seller] = list;
    const edge = run({ 'linked-1': 2 }, 6, { events: [{ ...seller!, tokens: top * (1 + 1e-12) }] });
    expect(edge.frames[2]).toEqual({ step: 2, price: 1 - priceDropPct(curve, top)! / 100, atMost: false });
    expect(edge.frames[6]!.atMost).toBe(true);
  });
});

describe('цена по шагам', () => {
  const prices = (...args: Parameters<typeof run>) => run(...args).frames.map((f) => f.price);
  const after = (tokens: number) => 1 - priceDropPct(curve, tokens)! / 100;
  const q = buy(curve, amountUsd)!;
  const near = (got: (number | null)[], wanted: number[]) => {
    expect(got).toHaveLength(12);
    got.forEach((p, i) => expect(p, `шаг ${i}`).toBeCloseTo(wanted[i]!, 9));
  };
  const line = (...parts: [price: number, steps: number][]) => parts.flatMap(([p, n]) => Array<number>(n).fill(p));

  test('покупка подняла, цена вернулась, продали они, продал ты, продали после', () => {
    near(prices({ 'linked-1': 3, holder: 9 }), line(
      [1 + priceRisePct(curve, amountUsd)! / 100, 1], [1, 2], [after(3_000_000), 3], [after(3_000_000 + q), 3], [after(4_200_000 + q), 3],
    ));
  });

  test('«Holding»: покупки нет; SUI опускает цену с шага, на котором упала', () => {
    near(prices({ sui: 2 }, 6, { holding: q }), line([1, 2], [0.9, 4], [0.9 * after(q), 6]));
  });

  test('продажи заблокированы: твоей продажи на графике нет', () => {
    near(prices({ 'linked-1': 1, freeze: 4 }, 6, { holding: q }), line([1, 1], [after(3_000_000), 11]));
  });
});
