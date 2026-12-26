import { readFileSync } from 'node:fs';
import type { ComponentProps, ReactNode } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import { load, loadClusters } from '../../components/load';
import { dueQuote, model, outcomeLevel, reopened, type OutcomeId, type ScreenState } from '../../components/token-screen/model';
import { headline, whyOf } from '../../components/claims';
import { Holders } from '../../components/facts/holders.tsx';
import { Simulation } from '../../components/facts/simulation.tsx';
import { Pick } from '../../components/ink/forms.tsx';
import { ScenarioList } from '../../components/ink/lists.tsx';
import { Verdict } from '../../components/ink/text.tsx';
import { lastStep } from '../../components/ink/chart.tsx';
import { withTheirs } from '../../components/ink/pen.ts';
import recorded from '../fixtures/web/screens.json';
import { eventsOf, inTurn, screenEvents } from '../../components/token-screen/scenario.ts';
import { TokenView } from '../../components/token-screen/view';
import { outcomeText, usd } from '../../components/ui';
import { queueUsd, sell } from '../../lib/curve.ts';
import { CRACKING_CLUSTER_SUPPLY_PCT } from '../../lib/thresholds.ts';
import { curve, LOFI, simulation, token } from '../../e2e/mocks';
import type { ClusterReport, CurveResponse, QueueSource, TokenResponse } from '../../src/contracts';
import { elements } from './elements';
import { fontWidth } from './font.ts';
import { rightsAnswers, text } from './text';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));

const at = '2026-12-22T12:00:00Z';
const coins = (n: number) => `${n}000000000`;                      // decimals = 9
const report = (tokens: string, kind: 'linked' | 'creator' = 'linked'): ClusterReport => ({
  check: { id: 'clusters', status: 'ok', title: 'Linked wallets', detail: 'Analysed', source: 'Sui GraphQL' },
  clusters: [{ id: 'g1', kind, wallets: ['0xd1', '0xd2', '0xd3'], links: [], tokens, supplyPct: 0.8, netChange24h: '0', valueUsd: null }],
  largestHolder: null, analysedWallets: 100, stamp: { source: 'Sui GraphQL', at },
});
const NONE: ClusterReport = { ...report('0'), clusters: [] };
const state = (part: Partial<ScreenState> = {}): ScreenState => ({
  token: { data: token() }, curve: { data: curve }, clusters: { data: report(coins(1_000_000)) }, amountUsd: 1_000, ...part,
});
const noop = () => {};
const handlers = { coinType: LOFI, onAmount: noop, onSettled: noop, onOutcome: noop, onHolding: noop, onCheck: noop, onFix: noop, onClose: noop, onExplain: noop, onRetry: noop, onOwn: noop };
const render = (part: Partial<ScreenState> = {}, props: Partial<ComponentProps<typeof TokenView>> = {}) =>
  html(<TokenView {...handlers} state={state(part)} {...props} />);
/** Куски экрана: фраза с вердиктом, строка вердикта, исходы (имя, сумма, выбран ли), панель Order, строка фактов. */
const main = (markup: string) => text(markup.match(/<div class="main">.*?(?=<(?:div|section) class="outs")/)![0]);
const level = (markup: string) => text(markup.match(/<p class="level.*?<\/p>/)![0]);
const ways = (markup: string) => [...markup.matchAll(/<(div|button)[^>]*class="ti-scenario print-row"([^>]*)><span>(.*?)<\/span>(.*?)<\/\1>/g)]
  .map(([, , attrs, name, sum]) => ({ name: name!, sum: text(sum!), on: attrs!.includes('aria-pressed="true"') }));
const fact = (markup: string, name: string) => markup.split('<div class="ti-fact">').find((row) => row.includes(`>${name}</span>`))!;
const down = { error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Data source is unavailable' } } as const;
const noMarket = { error: { code: 'NO_MARKET', message: 'No market for this coin' } } as const;
/** Продажи закрыты. */
const trap = () => {
  const t = token();
  return { token: { data: { ...t, sellable: { ...t.sellable, status: 'danger' as const } } } };
};
/** Настоящие LOFI и DEEP, запись 24.12.2026: снимок лендинга перезаписывают, а здесь ждём точные числа. */
const real = (i: number): Partial<ScreenState> => {
  const { token, curve, clusters } = recorded[i] as unknown as { token: TokenResponse; curve: CurveResponse; clusters: ClusterReport };
  return { token: { data: token }, curve: { data: curve }, wider: { data: curve }, clusters: { data: clusters }, amountUsd: 2_000 };
};
const deep = real(1), lofi = real(0);
// В записи от группы LOFI остался один адрес из 390.
lofi.clusters!.data!.clusters[0]!.wallets = Array.from({ length: 390 }, (_, n) => `0xb${n}`);
/** DEEP, у которого дошли все проверки: вердикт solid. */
const safeDeep = (supplyPct = 54.435): Partial<ScreenState> => {
  const { check, clusters: [creator], ...rest } = deep.clusters!.data!;
  return { ...deep, clusters: { data: { ...rest, check: { ...check, status: 'ok' }, clusters: [{ ...creator!, supplyPct }] } } };
};
const sumOf = (m: ReturnType<typeof model>, id: OutcomeId) => m.outcomes.find((o) => o.id === id)!.usd;
const noDecimals = (): TokenResponse => {
  const t = token();
  return { ...t, rights: { ...t.rights, token: { ...t.rights.token, decimals: null, supply: null } } };
};
/** Пара не с SUI, а 1% выпуска — всего 10 тысяч монет: худший случай в списке — кто-то из продавцов. */
const scarce = (): { token: { data: TokenResponse } } => {
  const { rights, liquidity, ...rest } = token();
  return { token: { data: { ...rest, rights: { ...rights, token: { ...rights.token, supply: coins(1_000_000) } }, liquidity: { ...liquidity, pools: [{ ...liquidity.pools[0]!, pair: 'LOFI / USDC' }] } } } };
};
/** Создатель может закрыть продажи. */
const freezable = (): { token: { data: TokenResponse } } => {
  const { rights, ...rest } = token(), [mint, freeze, upgrade] = rights.checks;
  return { token: { data: { ...rest, rights: { ...rights, checks: [mint, { ...freeze, status: 'warn' }, upgrade] } } } };
};
/** «Worst case $706 if 1% of supply sells first» или «This is the worst case»; строки нет — undefined. */
const worst = (markup: string) => main(markup).match(/Worst case .*$|This is the worst case/)?.[0];

test('порядок блоков макета', () => {
  const markup = render();
  const order = ['aria-label="Buying or holding"', 'aria-label="Amount, $1,000. Change"', 'aria-label="Verdict"', 'aria-label="Outcomes"', 'class="ti-chart',
    'aria-label="How much you buy"', '>Fix this trade<', '>Share<', '>Holders<', '>Pool<', '>Contract<', '>Simulation<', 'aria-label="Explanation"'].map((part) => markup.indexOf(part));
  expect(order).not.toContain(-1);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  // Строка поиска — в верхней панели страницы, не на самом экране.
  expect(markup).not.toContain('role="search"');
  // Открыт по ссылке: обещаний нет.
  expect(markup).not.toContain('Claims in the post');
});

describe('строки фактов', () => {
  test('все закрыты, объяснение видно сразу', () => {
    const markup = render();
    expect(markup.match(/class="ti-fact-row" aria-expanded="false"/g)).toHaveLength(4);
    expect(markup).not.toContain('Check against live network state');
    expect(markup).toContain('aria-label="Explanation"');
  });

  test('отказ одного источника: остальные строки на месте, отказавшая не зелёная', () => {
    for (const [part, failed] of [[{ token: down }, 'Contract'], [{ curve: down }, 'Pool'], [{ clusters: down }, 'Holders']] as const) {
      const markup = render(part);
      expect(markup.match(/class="ti-fact-row"/g)).toHaveLength(4);
      expect(text(fact(markup, failed))).toContain('Not checked');
      expect(fact(markup, failed)).not.toContain('ti-tick');
      expect(fact(render(), failed)).not.toContain('Not checked');
    }
  });
});

describe('суммы и галочки строк', () => {
  const two = (): ClusterReport => {
    const base = report(coins(4_000_000));
    const big = { ...base.clusters[0]!, supplyPct: 4 };
    return { ...base, clusters: [big, { ...big, id: 'g2', tokens: coins(3_000_000), supplyPct: 3 }] };
  };
  const back = (n: number) => queueUsd(curve, 1_000, n)!;
  const volume = { id: 'volume', status: 'danger', title: 'Volume', detail: 'One wallet makes most trades', source: 'Sui GraphQL' } as const;

  test('две linked-группы: исход «Linked wallets» — про крупнейшую', () => {
    const m = model(state({ clusters: { data: two() }, wider: { data: curve } }));
    expect(sumOf(m, 'linked')).toBe(back(4_000_000));
  });

  test('у каждого продавца своя сумма «если первым», у крупнейшего держателя тоже; без decimals сумм нет', () => {
    const data = { ...two(), largestHolder: { address: '0xbig', tokens: coins(2_000_000), supplyPct: 2 } };
    const { sellers } = model(state({ clusters: { data }, wider: { data: curve } }));
    expect(sellers).toMatchObject({ groups: { g1: { usd: back(4_000_000) }, g2: { usd: back(3_000_000) } }, holder: { usd: back(2_000_000) } });
    expect(ways(render({ clusters: { data }, token: { data: noDecimals() } })).slice(1, 5).map((o) => o.sum)).toEqual(Array(4).fill('Not checked'));
  });

  test('Pool: глубина в порядке, а объём опасен — галочки нет', () => {
    expect(model(state()).rows.money.tone).toBe('ok');
    const part = { token: { data: { ...token(), volume } } };
    expect(model(state(part)).rows.money.tone).toBe('bad');
    expect(fact(render(part), 'Pool')).not.toContain('ti-tick');
  });

  test('/api/token отказал, кривая есть: LP и объём не проверены — не зелёный', () => {
    expect(model(state({ token: down })).rows.money.tone).toBe('unknown');
    expect(fact(render({ token: down }), 'Pool')).not.toContain('ti-tick');
  });

  test('кривой ещё нет или она отказала: зелёным Pool не бывает, опасное видно сразу', () => {
    for (const part of [{ curve: {} }, { curve: down }]) {
      expect(model(state(part)).rows.money.tone).toBe('unknown');
      expect(model(state({ ...part, token: { data: { ...token(), volume } } })).rows.money.tone).toBe('bad');
    }
  });
});

describe('«Fix this trade»', () => {
  const block = (markup: string) => text(markup.match(/<aside[^>]*aria-label="Order".*?<\/aside>/)?.[0] ?? '');

  test('кнопка открывает блок; сумма — та, на которой открыли или остановили', () => {
    expect(block(render())).toBe('');
    expect(render()).toMatch(/aria-expanded="false"[^>]*>Fix this trade</);
    const seen = block(render({ fixUsd: 500, amountUsd: 3_000 }));
    expect(seen).toContain('Your $500 fits');
    expect(seen).toContain('Connect wallet');
  });

  test('точная котировка пришла: «At risk» всей суммы — от суммы фразы, а не от кривой', () => {
    const base = { amountUsd: 1_000, x: { source: 'cluster', clusterId: 'g1' }, data: { returnedUsd: 960, queueUsd: 700, stamp: curve.stamp } } as const;
    expect(main(render({ base }))).toContain('$700 back');
    expect(block(render({ base, fixUsd: 1_000 }))).toContain('Your size $1,000 $300 at risk');
    // План на другую сумму: котировка не про неё.
    expect(block(render({ base, fixUsd: 950 }))).toContain(`Your size $950 ${usd(950 - queueUsd(curve, 950, 1_000_000)!)} at risk`);
  });

  test('открытая панель фразу не меняет: безубыток остаётся на своём месте', () => {
    const lead = (markup: string) => text(markup.match(/<div class="print-lead".*?<\/div>/)![0]);
    expect(lead(render())).toMatch(/To break even, the price has to rise [\d.]+%$/);
    expect(lead(render({ fixUsd: 500 }))).toBe(lead(render()));
  });

  test('закрытая панель скрыта, но не размонтирована, и за суммой не идёт', () => {
    const closed = { fixUsd: 500, fixClosed: true, amountUsd: 500 };
    expect(render(closed)).toMatch(/<aside[^>]*aria-label="Order"[^>]*hidden=""/);
    expect(render(closed)).toMatch(/aria-expanded="false"[^>]*>Buy safely</);   // $500 лёд держит
    expect(reopened(state(closed), 1_000).fixUsd).toBe(500);
    // Пока панель открыта, ползунок и кнопки спрятаны, а не убраны: фокусу есть куда вернуться.
    expect(render({ ...closed, fixClosed: false })).toContain('<div class="wide" hidden=""><div class="tools">');
    expect(render(closed)).toContain('<div class="wide"><div class="tools">');
  });

  test('отказ маршрута показан причиной; нет рынка — unknown; пока грузится — скелет', () => {
    expect(block(render({ fixUsd: 500, curve: down }))).toContain('Source error: Data source is unavailable');
    expect(block(render({ fixUsd: 500, curve: noMarket }))).toContain('No market for this coin');
    expect(block(render({ fixUsd: 500, curve: noMarket }))).not.toContain('Source error');
    expect(block(render({ fixUsd: 500, curve: {} }))).toContain('Loading trade plan');
  });
});

test('пост с суммой открытия возвращает на неё ползунок, план и объяснение', () => {
  const moved = state({ amountUsd: 900, settled: 900, fixUsd: 900, explainUsd: 900, explain: { amountUsd: 500, post: { claims: [], text: 'old post' } } });
  const back = reopened(moved, 500);
  expect(back).toMatchObject({ amountUsd: 500, fixUsd: 500 });
  expect(back.explainUsd).toBeUndefined();
  expect(back.explain).toBeUndefined();
  expect(back.settled).toBeUndefined();
  expect(text(render(back))).not.toContain('Explain this amount');
  // Ползунок не двигали: ждущая котировка остаётся; закрытый план не открывается.
  const same = reopened(state({ amountUsd: 500, settled: 500 }), 500);
  expect(same.settled).toBe(500);
  expect(same.fixUsd).toBeUndefined();
});

test('обещания из поста: пояснения — по ответу о монете, как на /post, а Pool — ниже на этом же экране; до ответа статусы ждут', () => {
  const quotes = [{ quote: 'Mint is renounced', type: 'safety' as const }, { quote: 'liquidity is locked', type: 'other' as const }];
  const explain = { amountUsd: 1_000, post: { claims: quotes, text: 'Mint is renounced, liquidity is locked' }, data: {
    text: '', by: 'ai' as const, level: 'solid' as const, pricesAt: null,
    claims: [{ quote: quotes[0]!.quote, status: 'supported' as const }, { quote: quotes[1]!.quote, status: 'not checkable' as const }],
  } };
  const claims = (part: Partial<ScreenState>) => text(render({ explain, ...part }).match(/<section class="detail" aria-label="Claims in the post".*?<\/section>/)![0]);
  const lp = { id: 'lp', status: 'ok', title: 'Liquidity', detail: 'Burned', source: 'Sui GraphQL' } as const;
  const seen = claims({ token: { data: { ...token(), lp } } });
  expect(seen).toContain('supported No one can mint more.');
  expect(seen).toContain('We can’t confirm a lock. Who holds the liquidity is under Pool below.');
  const markup = render({ explain });
  expect(markup.indexOf('aria-label="Claims in the post"')).toBeLessThan(markup.indexOf('>Pool</span>'));
  expect(claims({ token: {} })).toContain('Checking the claims…');
  expect(claims({ token: {} })).not.toMatch(/supported|not checkable/);
  // Отказ — тоже ответ: статусы есть, пояснение общее.
  expect(claims({ token: down })).toContain('supported The mint, freeze, upgrade and sell checks found no problem.');
});

test('кластеры ещё грузятся: сумма и предварительный вердикт уже есть', () => {
  const markup = render({ clusters: {} });
  expect(main(markup)).toContain('$967 back');
  expect(level(markup)).toMatch(/^Thin ice\. Your sale lowers the price by [\d.]+%, .* Preliminary: still checking linked wallets\.$/);
  // Строки продавцов стоят до ответа — пустые, а не «Not checked».
  expect(ways(markup).slice(0, 4)).toEqual([
    { name: 'You sell first', sum: '$967', on: true }, { name: 'Linked wallets sell first', sum: '', on: false },
    { name: 'Largest holder sells first', sum: '', on: false }, { name: 'All big sellers sell first', sum: '', on: false },
  ]);
  expect(model(state({ clusters: {} })).outcomes.map((o) => o.id)).toEqual(['you']);
});

describe('отказ одного маршрута не ломает остальные', () => {
  test('token', () => {
    const markup = render({ token: down, amountUsd: 100, outcome: 'you' });
    expect(main(markup)).toContain('$100 back');
    expect(level(markup)).toContain('Could not verify mint rights');
    expect(text(fact(markup, 'Holders'))).toContain('3 linked wallets');
  });
  test('график: пока ждём — пусто, «Not checked» — только после отказа', () => {
    const chart = (part: Partial<ScreenState>) => render(part).match(/<div class="c-day[^"]*".*?role="img" aria-label="([^"]*)"/)![1]!;
    expect(chart({ token: {}, curve: {}, clusters: {} })).toBe('What if');
    expect(chart({ curve: {} })).not.toContain('The next 24 hours');
    expect(chart({ token: down })).toContain('Price history: Not checked');
    expect(chart({ ...trap(), curve: down })).toContain('The next 24 hours: Not checked');
  });
  test('кривая отказала: ни вердикта, ни графика, ни линейки, ни своего сценария; вернулась или продать нельзя — всё на месте', () => {
    const parts = ['aria-label="Verdict"', 'class="ti-chart', 'class="ti-ruler', '>Make your own<'];
    const seen = (part: Partial<ScreenState>) => parts.filter((name) => render(part).includes(name));
    for (const part of [{ curve: down }, { curve: down, token: down }, { curve: down, clusters: {} }, { curve: down, holding: 5 }]) {
      expect(seen(part)).toEqual([]);
      expect(text(render(part))).not.toMatch(/Thin ice|Danger|Safe/);
    }
    expect(seen({})).toEqual(parts);
    expect(seen({ curve: {} })).toEqual(parts);
    const { sellable, ...rest } = token();
    expect(level(render({ curve: down, token: { data: { ...rest, sellable: { ...sellable, status: 'danger' } } } }))).toBe('No way out.');
  });
  test('лимит запросов — не «пул не ответил»: причина, когда повторить, и кнопка', () => {
    const markup = render({ curve: { error: { code: 'RATE_LIMITED', message: 'Too many requests, try again in a minute' } } });
    expect(main(markup)).toMatch(/too many checks Too many requests came at once\. Try again in a minute\. Try again$/);
    expect(main(markup)).not.toContain('the pool didn’t answer');
    expect(main(render({ curve: down }))).not.toContain('too many checks');
  });
  test('curve: суммы нет, есть повтор', () => {
    const onRetry = vi.fn();
    const markup = render({ curve: down });
    expect(main(markup)).toContain('the pool didn’t answer');
    expect(main(markup)).toContain('Data source is unavailable Try again');
    expect(main(markup)).not.toMatch(/\$[\d,]+ back/);
    expect(text(fact(markup, 'Contract'))).toContain('nothing dangerous');
    expect(text(fact(markup, 'Holders'))).toContain('3 linked wallets');
    const again = elements(() => TokenView({ ...handlers, state: state({ curve: down }), onRetry })).find((e) => (e.props.children as unknown) === 'Try again')!;
    (again.props.onClick as () => void)();
    expect(onRetry).toHaveBeenCalledOnce();
  });
  test('clusters: вердикт не «ещё считаем»', () => {
    const markup = render({ clusters: down, amountUsd: 100 });
    expect(main(markup)).toContain('$100 back');
    expect(level(markup)).toContain('Linked wallets are not fully checked');
    expect(level(markup)).not.toContain('still checking');
    expect(ways(markup).slice(1, 4).map((o) => o.sum)).toEqual(Array(3).fill('Not checked'));
  });
  test('рынка нет — так и сказано, это не отказ источника', () => {
    const markup = render({ curve: { error: { code: 'NO_MARKET', message: 'No market for this coin' } } });
    expect(main(markup)).toContain('no exit market No market for this coin');
    expect(text(markup)).not.toMatch(/didn’t answer|Try again/);
  });
  test('рынка нет — ни графика, ни линейки: считать нечего; вердикт, причина и факты на месте', () => {
    for (const part of [{}, { holding: 5 }, { fixUsd: 500 }, trap()]) {
      const markup = render({ ...part, curve: noMarket });
      for (const gone of ['class="ti-chart', 'The next 24 hours', 'class="ti-ruler', 'type="range"']) expect(markup).not.toContain(gone);
      expect(level(markup)).toMatch(/^No way out\./);
      expect(text(markup)).toContain('What to do');
      expect(markup.match(/class="ti-fact-row"/g)).toHaveLength('holding' in part ? 3 : 4);
      expect(text(fact(markup, 'Pool'))).toContain('no exit market');
      expect(text(fact(markup, 'Holders'))).toContain('3 linked wallets');
      expect(text(fact(markup, 'Contract'))).toContain('token' in part ? 'cannot be sold' : 'nothing dangerous');
    }
    expect(main(render({ curve: noMarket }))).toContain('no exit market No market for this coin No way out.');
  });
});

test('симуляция рядом с кривой того же пула — только для своей суммы', () => {
  const x = { source: 'cluster', clusterId: 'g1' } as const;
  const proof = { amountUsd: 1_000, x, data: { ...simulation, at } };
  const seen = text(fact(render({ proof }), 'Simulation'));
  expect(seen).toContain('If linked wallets sell first, our formula says $967.74');
  expect(seen).toContain('the network says $967.70');
  // Для другой суммы старый результат не показываем.
  expect(render({ amountUsd: 2_000, proof })).not.toContain('$967.70');
});

describe('стоимость группы из кривой (ADR-0015, ADR-0018)', () => {
  const top = curve.sell.at(-1)!.tokens;

  test('группа в сетке: sell(curve), повторной кривой не нужно', () => {
    const m = model(state());
    expect(m.recurve).toBe(false);
    expect(m.report!.clusters[0]!.valueUsd).toBeGreaterThan(900);
  });

  test('группа выше сетки: повторная кривая, до ответа загрузка, а не ошибка', () => {
    const big = { clusters: { data: report(coins(Math.ceil(top) * 2)) } };
    expect(model(state(big)).recurve).toBe(true);
    expect(model(state(big)).valueLoading).toBe(true);
    expect(ways(render(big))[1]).toEqual({ name: 'Linked wallets sell first', sum: '', on: false });
    expect(text(render(big))).not.toContain('outside the measured range');

    const wider = { ...curve, sell: [...curve.sell, { tokens: top * 4, usd: 55_000 }] };
    const after = model(state({ ...big, wider: { data: wider } }));
    expect(after.report!.clusters[0]!.valueUsd).not.toBeNull();
    expect(sumOf(after, 'linked')).not.toBeNull();
  });

  test('и после повторной за сеткой, или повтор отказал — сумма сверху, а стоимости группы нет', () => {
    const big = { clusters: { data: report(coins(Math.ceil(top) * 2)) }, wider: down };
    expect(model(state(big))).toMatchObject({ valueLoading: false, report: { clusters: [{ valueUsd: null }] } });
    expect(ways(render(big))[1]!.sum).toMatch(/^under \$\d+$/);
    expect(main(render(big))).toMatch(/under \$\d+ back −\d+% or worse .* rise at least \d+%/);
    // Пределом сумма остаётся и в модели: точной её никто не назовёт.
    expect(model(state(big)).outcomes.map((o) => !!o.atMost)).toEqual([false, true]);
  });

  test('decimals === null: ничего не делим', () => {
    const m = model(state({ token: { data: noDecimals() } }));
    expect(m.report!.clusters[0]!.valueUsd).toBeNull();
    expect(sumOf(m, 'linked')).toBeNull();
    expect(text(render({ token: { data: noDecimals() } }))).toContain('Token decimals are unknown');
  });
});

describe('четыре исхода (ADR-0027)', () => {
  const holder = { address: '0xa', tokens: coins(500_000), supplyPct: 0.05 };
  const ids = (report: ClusterReport) => model(state({ clusters: { data: report } })).outcomes.map((o) => o.id);
  const both = { ...report(coins(1_000_000)), largestHolder: holder };

  test('группа и держатель вне неё — четыре исхода, «All» — их общая очередь', () => {
    const m = model(state({ clusters: { data: both }, outcome: 'all' }));
    expect(m.outcomes.map((o) => o.id)).toEqual(['you', 'linked', 'holder', 'all']);
    expect(m.outcomes.find((o) => o.id === 'all')!.tokens).toBe(1_500_000);
    expect(m.answer.estimate).toBe(true);
    expect(main(render({ ...scarce(), clusters: { data: both }, outcome: 'all' }))).toMatch(/and all big sellers sell their 0\.85% of supply first\..*Estimate · This is the worst case/);
  });

  test('группы нет — её исхода нет; держатель внутри группы — его исхода нет; продавец один — «All» нет', () => {
    expect(ids(NONE)).toEqual(['you']);
    expect(ids({ ...NONE, largestHolder: holder })).toEqual(['you', 'holder']);
    expect(ids({ ...report(coins(1)), largestHolder: { ...holder, address: '0xd1' } })).toEqual(['you', 'linked']);
    // Группа создателя — не linked, но продавец: вместе с держателем есть «All».
    expect(ids({ ...report(coins(1), 'creator'), largestHolder: holder })).toEqual(['you', 'holder', 'all']);
    expect(model(state({ clusters: { data: NONE }, outcome: 'holder' })).answer.shown).toBe('you');
  });

  test('смена исхода меняет сумму и график, но не слово вердикта', () => {
    const word = (markup: string) => level(markup).split('.')[0];
    const line = (markup: string) => text(markup.match(/<table><caption>What if.*?<\/table>/)![0]);
    const at = (outcome?: OutcomeId) => ({ clusters: { data: both }, amountUsd: 2_000, outcome });
    const start = render(at());
    for (const outcome of ['you', 'holder', 'all', 1] as const) {
      const m = model(state(at(outcome)));
      expect(m.answer.sumUsd).not.toBe(model(state(at())).answer.sumUsd);
      expect(word(render(at(outcome)))).toBe(word(start));
      expect(line(render(at(outcome)))).not.toBe(line(start));
      expect(m.verdict).toEqual(model(state(at())).verdict);
    }
  });

  test('доля выпуска — ещё один исход; без продавцов её считает кривая', () => {
    const m = model(state({ clusters: { data: NONE }, outcome: 1 }));
    expect(m.x).toEqual({ source: 'preset', supplyPct: 1 });
    expect(m.outcomes.map((o) => o.id)).toEqual(['you', 1]);
    const markup = render({ clusters: { data: NONE }, outcome: 1 });
    expect(ways(markup).map((o) => o.name)).toEqual(['You sell first', '1% of supply sells', 'SUI falls 10%']);
    expect(ways(markup)[1]).toMatchObject({ on: true, sum: usd(sumOf(m, 1)!) });
    expect(main(markup)).toContain('and 1% of supply sells first');
    expect(text(fact(markup, 'Holders'))).toContain('no links found');
  });

  test('без группы вердикт — по котировке базового источника, выбранный сценарий его не меняет', () => {
    const clusters = { data: { ...NONE, largestHolder: holder } };
    const stamp = { source: 'Cetus Aggregator', at };
    const base = { amountUsd: 1_000, x: { source: 'holder' } as const, data: { returnedUsd: 700, queueUsd: 600, stamp } };
    const stress = { amountUsd: 1_000, x: { source: 'preset', supplyPct: 0.2 } as const, data: { returnedUsd: 990, queueUsd: 980, stamp } };
    expect(model(state({ clusters, base, stress, outcome: 0.2 })).verdict).toEqual(model(state({ clusters, base })).verdict);
    expect(dueQuote(state({ clusters, settled: 1_000 }))!.x).toEqual({ source: 'holder' });
  });

  test('кривая ещё в пути — пустые строки, а не «Not checked»; ошибка кривой — причина, а не ожидание', () => {
    for (const [part, said] of [[{ curve: {} }, 'selling it on paper'], [{ curve: {}, token: {} }, 'reading the pool']] as const) {
      const markup = render(part);
      expect(main(markup)).toContain(said);
      expect(ways(markup).map((o) => o.sum).join('')).toBe('');
    }
    const failed = ways(render({ curve: down }));
    expect(failed.length).toBeGreaterThan(1);
    expect(new Set(failed.map((o) => o.sum))).toEqual(new Set(['Not checked']));
  });

  test('сколько монет у продавцов, неизвестно — деньги пула на графике не съедены', () => {
    const supplyless = token();
    supplyless.rights.token.supply = null;
    // Строчки пула — у правого края, штрих по ним — тоже.
    const eaten = (part: Partial<ScreenState>) => /ti-stroke-hatch" d="M1[23]\d\d /.test(render(part));
    expect(eaten({})).toBe(true);
    for (const part of [{ token: { data: noDecimals() } }, { token: down }, { token: { data: supplyless }, outcome: 1 as const }]) expect(eaten(part)).toBe(false);
  });

  test('жест — одна шкала: меньшая потеря не тяжелее большей и не легче собственного выхода', () => {
    const rank = { solid: 0, cracking: 1, broken: 2 };
    for (const [amountUsd, group, held] of [[2_000, 8_000_000, 4_000_000], [500, 1_000_000, 500_000]] as const) {
      const clusters = { data: { ...report(coins(group)), largestHolder: { ...holder, tokens: coins(held) } } };
      const m = model(state({ clusters, amountUsd, wider: { data: curve } }));
      const seen = m.outcomes.map((o) => ({ usd: o.usd!, rank: rank[outcomeLevel(amountUsd, o.usd!, m.ownUsd, o.id !== 'you')] }));
      expect(seen).toHaveLength(4);
      const sorted = [...seen].sort((a, b) => b.usd - a.usd).map((o) => o.rank);
      expect(sorted).toEqual([...sorted].sort((a, b) => a - b));
      expect(Math.min(...sorted)).toBe(seen[0]!.rank);
    }
  });

  test('у котированного исхода сумма из котировки, у остальных — из кривой', () => {
    const x = { source: 'cluster', clusterId: 'g1' } as const;
    const base = { amountUsd: 1_000, x, data: { returnedUsd: 960, queueUsd: 400, stamp: curve.stamp } };
    const seen = (outcome: OutcomeId, part: Partial<ScreenState> = { base }) => {
      const m = model(state({ clusters: { data: both }, outcome, ...part }));
      return [m.answer.sumUsd, m.outcomes.find((o) => o.id === outcome)!.quoted];
    };
    expect([seen('you'), seen('linked')]).toEqual([[960, true], [400, true]]);
    for (const outcome of ['holder', 'all'] as const) expect(seen(outcome)).toEqual([seen(outcome, {})[0], false]);
  });

  test('держатель без полного обхода — «among analysed wallets» во фразе, на графике и в списке продавцов', () => {
    const seen = (scannedAt?: string) => render({ clusters: { data: { ...both, largestHolder: { ...holder, scannedAt } } }, outcome: 'holder' });
    expect(main(seen())).toContain('the largest holder among analysed wallets sells their 0.05% of supply first');
    expect(text(seen())).toContain('The largest among analysed wallets sells');
    const scanned = seen('2026-12-21T09:15:40Z');
    expect(main(scanned)).toContain('and the largest holder sells their 0.05% of supply first');
    expect(text(scanned)).toContain('The largest holder sells');
    expect(text(scanned)).not.toContain('among analysed wallets');
  });

  test('/api/curve повторяем по сумме всех продавцов, а не по крупнейшей группе', () => {
    const room = curve.sell.at(-1)!.tokens - curve.buy.at(-1)!.tokens;
    const part = coins(Math.ceil(room * 0.6));
    const one = report(part);
    const two = { ...one, clusters: [...one.clusters, { ...one.clusters[0]!, id: 'g2', wallets: ['0xe1'] }] };
    expect(model(state({ clusters: { data: one } })).recurve).toBe(false);
    expect(model(state({ clusters: { data: two } })).recurve).toBe(true);
    expect(model(state({ clusters: { data: { ...one, largestHolder: { ...holder, tokens: part } } } })).recurve).toBe(true);
  });

  test('нет продавца — нет и его исхода; проверка не прошла — «no links found» не говорим', () => {
    const names = (clusters: ClusterReport) => ways(render({ clusters: { data: clusters } })).map((o) => o.name);
    expect(names(NONE)).toEqual(['You sell first', '1% of supply sells', 'SUI falls 10%']);
    expect(names(both)).toEqual(['You sell first', 'Linked wallets sell 0.8%', 'Largest holder sells 0.05%', 'All big sellers sell 0.85%', '1% of supply sells', 'SUI falls 10%']);
    const failed = { ...NONE, check: { ...NONE.check, status: 'unknown' as const } };
    expect(text(render({ clusters: { data: failed } }))).not.toContain('no links found');
    expect(text(fact(render({ clusters: { data: failed } }), 'Holders'))).toContain('Not checked');
  });
});

test('точная очередь из /api/stress идёт в сумму только для своей суммы и группы', () => {
  const x = { source: 'cluster', clusterId: 'g1' } as const;
  const stress = { amountUsd: 1_000, x, data: { returnedUsd: 960, queueUsd: 400, stamp: { source: 'Cetus Aggregator', at } } };
  const m = model(state({ stress }));
  expect(m).toMatchObject({ answer: { sumUsd: 400 }, ownUsd: 960 });
  expect(main(render({ stress }))).toContain('$400 back');
  // Вердикт берёт ту же точную сумму, что и цифра (A-38).
  const calm = { ...stress, data: { ...stress.data, queueUsd: 955 } };
  expect(model(state({ stress: calm })).verdict!.reason.lossUsd).toBe(40);
  expect(level(render({ stress: calm }))).toContain('you lose $40 of');
  expect(m.outcomes.slice(0, 2)).toMatchObject([{ usd: 960 }, { usd: 400 }]);
  expect(m.verdict!.level).toBe('broken');
  for (const other of [{ amountUsd: 2_000 }, { outcome: 1 }] as const) expect(model(state({ stress, ...other })).answer.sumUsd).toBe(model(state(other)).answer.sumUsd);
});

test('слово у ползунка совпадает с вердиктом при любом выборе очереди', () => {
  const stamp = { source: 'Cetus Aggregator', at };
  const tiny = { ...report(coins(1)), largestHolder: { address: '0xa', tokens: coins(500_000), supplyPct: 0.05 } };
  const group = { source: 'cluster', clusterId: 'g1' } as const;
  const linked = { amountUsd: 1_000, x: group, data: { returnedUsd: 990, queueUsd: 985, stamp } };
  const words = (choice: QueueSource, part: Partial<ScreenState>) => {
    const outcome = choice.source === 'preset' ? choice.supplyPct : choice.source === 'holder' ? 'holder' : 'linked';
    // Котировка выбранного источника расходится с котировкой группы.
    const stress = choice.source === 'cluster' ? undefined : { amountUsd: 1_000, x: choice, data: { returnedUsd: 400, queueUsd: 300, stamp } };
    const markup = render({ clusters: { data: tiny }, outcome, stress, ...part });
    return [level(markup), markup.match(/aria-valuetext="([^"]*)"/)![1]!].map((said) => said.match(/Safe|Thin ice|Danger/)?.[0]);
  };
  for (const choice of [group, { source: 'holder' }, { source: 'preset', supplyPct: 1 }] as const) {
    expect(words(choice, { base: linked })).toEqual(['Safe', 'Safe']);
    const [top, slider] = words(choice, {});
    expect(top).toBeDefined();
    expect(slider).toBe(top);
  }
});

describe('точный ответ не смешиваем с кривой', () => {
  const x = { source: 'cluster', clusterId: 'g1' } as const;
  const answered = (returnedUsd: number | null, queueUsd: number | null) =>
    ({ stress: { amountUsd: 1_000, x, data: { returnedUsd, queueUsd, stamp: curve.stamp } } });

  test('точный ответ без маршрута продажи — unknown, а не число кривой', () => {
    const m = model(state(answered(null, null)));
    expect(m.outcomes.slice(0, 2)).toMatchObject([{ usd: null, quoted: true }, { usd: null, quoted: true }]);
    expect(m.verdict!.level).not.toBe('solid');
    expect(m.verdict!.reason.lossUsd).toBeNull();
    const markup = render(answered(null, null));
    expect(ways(markup).slice(0, 2).map((o) => o.sum)).toEqual(['Not checked', 'Not checked']);
    expect(main(markup)).toContain('we can’t tell The exact quote could not price this sale.');
    expect(text(markup)).not.toContain('you lose $');
    expect(main(render({ ...answered(null, null), outcome: 'you' }))).toContain('The exact quote found no sell route for this amount.');
    expect(text(markup)).not.toContain('outside the measured range');
  });

  test('returnedUsd точный, queueUsd null — очередь unknown', () => {
    const m = model(state(answered(960, null)));
    expect(m.outcomes.slice(0, 2)).toMatchObject([{ usd: 960, quoted: true }, { usd: null, quoted: true }]);
    expect(m.verdict!.level).not.toBe('solid');
    const markup = render(answered(960, null));
    expect(main(markup)).toContain('The exact quote could not price this sale.');
    // Свой выход посчитан: сумма есть, а про непосчитанную очередь сказано рядом.
    const answer = main(render({ ...answered(960, null), outcome: 'you' }));
    expect(answer).toContain('$960 back');
    expect(text(render({ ...answered(960, null), outcome: 'you' })).split('The exact quote could not price this sale.')).toHaveLength(2);
    expect(m.verdict!.reason.lossUsd).toBe(40);
    expect(answer).toMatch(/Thin ice\. Your sale lowers [^$]*\.(?! Your)/);   // потеря — та же сумма, что во фразе: второй раз её нет
  });

  test('ошибка /api/stress — числа кривой', () => {
    const plain = model(state());
    const m = model(state({ stress: { amountUsd: 1_000, x, ...down } }));
    expect(m.outcomes).toEqual(plain.outcomes);
    expect(sumOf(m, 'you')).not.toBeNull();
    expect(m.answer.sumUsd).toBe(plain.answer.sumUsd);
  });
});

describe('пока кластеры грузятся, очередь по кластеру не запрашиваем', () => {
  const button = (part: Partial<ScreenState>) => {
    const s = state(part);
    return html(<Simulation state={s} m={model(s)} onCheck={noop} />).match(/<button[^>]*>Check against live network state/)![0];
  };
  const loading = { clusters: {} };

  test('симуляция: кнопка ждёт; после прихода кластеров результат виден', () => {
    expect(button(loading)).toContain('disabled');
    expect(button({})).not.toContain('disabled');
    const proof = { amountUsd: 1_000, x: model(state()).x, data: { ...simulation, at } };
    expect(text(fact(render({ proof }), 'Simulation'))).toContain('$967.70');
    // preset от кластеров не зависит, отказ кластеров ожидание снимает.
    expect(button({ ...loading, outcome: 1 })).not.toContain('disabled');
    expect(button({ clusters: down })).not.toContain('disabled');
  });

  test('остановленная сумма ждёт кластеров и запрашивается один раз', () => {
    expect(dueQuote(state({ ...loading, settled: 1_000 }))).toBeUndefined();
    const due = dueQuote(state({ settled: 1_000 }))!;
    expect(due).toEqual({ amountUsd: 1_000, x: { source: 'cluster', clusterId: 'g1' } });
    expect(dueQuote(state({ settled: 1_000, stress: due }))).toBeUndefined();
    // Ползунок ещё движется — не запрашиваем.
    expect(dueQuote(state({ settled: 1_000, amountUsd: 2_000 }))).toBeUndefined();
    expect(dueQuote(state())).toBeUndefined();
  });
});

describe('суммы на кривой нет', () => {
  const amountUsd = 50_000;
  const group = { source: 'cluster', clusterId: 'g1' } as const, preset = { source: 'preset', supplyPct: 0.5 } as const;
  const quote = (x: QueueSource, returnedUsd = 9_000, queueUsd = 7_000) => ({ amountUsd, x, data: { returnedUsd, queueUsd, stamp: curve.stamp } });
  /** Крупную покупку роутер не посчитал: сетка кончается раньше линейки. */
  const short = { data: { ...curve, buy: curve.buy.slice(0, -2) } };

  test('котировка — сразу: выбранный источник, затем базовый, потом ничего', () => {
    const open = { amountUsd, outcome: 0.5 as const };
    const first = dueQuote(state(open))!;
    expect(first).toEqual({ amountUsd, x: preset });
    const second = dueQuote(state({ ...open, stress: first }))!;
    expect(second).toEqual({ amountUsd, x: group });
    expect(dueQuote(state({ ...open, stress: first, base: second }))).toBeUndefined();
    // Отказ сам не повторяется.
    expect(dueQuote(state({ ...open, stress: { ...first, ...down }, base: { ...second, ...down } }))).toBeUndefined();
    // Источник один — и запрос один.
    expect(dueQuote(state({ amountUsd }))).toEqual({ amountUsd, x: group });
    expect(dueQuote(state({ amountUsd, base: { amountUsd, x: group } }))).toBeUndefined();
  });

  test('без кривой и кластеров, на кривой и в «Holding» — ничего', () => {
    for (const part of [{ curve: {} }, { curve: down }, { clusters: {} }, { holding: 1_000 }, { amountUsd: 20_000 }, { amountUsd: 50 }]) {
      expect(dueQuote(state({ amountUsd, ...part }))).toBeUndefined();
    }
  });

  test('ползунок тянут за край короткой сетки — запрос только после остановки', () => {
    const at20k = { curve: short, amountUsd: 20_000 };
    expect(dueQuote(state(at20k))).toBeDefined();
    expect(dueQuote(state({ ...at20k, moving: true }))).toBeUndefined();
    expect(dueQuote(state({ ...at20k, settled: 20_000 }))).toBeDefined();
    // Сумму открыли заново посреди движения.
    expect(dueQuote(reopened(state({ ...at20k, moving: true }), 20_000))).toBeDefined();
  });

  test('до ответа — обычное ожидание: ни «we can’t tell», ни «Not checked», ни вердикта', () => {
    for (const part of [{}, { base: { amountUsd, x: group } }, { curve: short, amountUsd: 20_000, moving: true }]) {
      const markup = render({ amountUsd, ...part });
      expect(main(markup)).toContain('selling it on paper');
      expect(main(markup)).not.toMatch(/can’t tell|exact quote/);
      expect(level(markup).trim()).toBe('');
      expect(ways(markup).map((o) => o.sum.trim())).toEqual(ways(markup).map(() => ''));
    }
    expect(main(render({ amountUsd, clusters: {} }))).toContain('reading the holders');
  });

  test('ответ пришёл — сумма и вердикт; отказ — «we can’t tell» с причиной', () => {
    const answered = render({ amountUsd, base: quote(group) });
    expect(main(answered)).toContain('$7,000 back');
    expect(level(answered)).toContain('Danger');
    const refused = render({ amountUsd, base: { amountUsd, x: group, ...down } });
    expect(main(refused)).toContain('we can’t tell What you keep if linked wallets sell first is outside the measured range. It needs an exact quote.');
    expect(main(refused)).toContain(down.error.message);
  });

  test('отказ: чисел кривой не обещаем, один «Try again» под исходами — только если повтор может помочь', () => {
    const invalid = { error: { code: 'INVALID_INPUT', message: 'Clusters are not analysed yet' } } as const;
    const refused = (error: typeof down | typeof noMarket | typeof invalid, part: Partial<ScreenState> = {}) => render({ amountUsd, base: { amountUsd, x: group, ...error }, ...part });
    const why = (markup: string) => text(markup.match(/<p class="fine outs-why">.*?<\/p>/)?.[0] ?? '');
    expect(main(refused(down))).toContain('No exact quote. Data source is unavailable');
    expect(text(refused(down))).not.toContain('price curve');
    // Кластеров нет в кэше сервера: повтор спросит и их.
    for (const error of [down, invalid]) expect([why(refused(error)), refused(error).match(/>Try again</g)]).toEqual(['Try again', ['>Try again<']]);
    expect(refused(noMarket)).not.toContain('Try again');
    // Отказал один источник из двух: выбранный или тот, по которому вердикт.
    const chosen = { outcome: 0.5 as const, stress: { amountUsd, x: preset, ...down } };
    expect(why(refused(down, { ...chosen, base: quote(group) }))).toBe('Try again');
    expect(why(refused(down, { ...chosen, stress: quote(preset) }))).toBe('We have no quote for a sale this big. Try again');
    // На кривой числа из неё и есть: слова прежние, повторять нечего.
    const on = refused(down, { amountUsd: 1_000, base: { amountUsd: 1_000, x: group, ...down } });
    expect(main(on)).toContain('No exact quote, the numbers come from the price curve. Data source is unavailable');
    expect(on).not.toContain('Try again');
  });

  test('выбрали другой исход: ждёт только его сумма, вердикт стоит', () => {
    const markup = render({ amountUsd, outcome: 0.5, base: quote(group) });
    expect(main(markup)).toContain('selling it on paper');
    expect(level(markup)).toContain('Danger');
    expect(ways(markup)[0]!.sum).toBe('$9,000');
  });

  test('продажи закрыты — ответ есть и без котировки', () => {
    expect(main(render({ amountUsd, ...trap() }))).toContain('$0 back');
  });
});

test('источник и время — в строках фактов, у главной фразы и под графиком их нет', () => {
  for (const amountUsd of [1_000, 1e9]) {
    const [above, facts] = render({ curve: { data: { ...curve, stamp: { source: 'Curve source', at: '2026-12-22T11:00:00Z' } } }, amountUsd }).split('ti-fact');
    expect(text(above!)).not.toMatch(/Curve source|UTC/);
    expect(facts).toBeDefined();
  }
});

describe('причина вердикта и фраза', () => {
  const quoted = (returnedUsd: number, backUsd: number, amountUsd = 1_000): Partial<ScreenState> => ({
    amountUsd, stress: { amountUsd, x: { source: 'cluster', clusterId: 'g1' }, data: { returnedUsd, queueUsd: backUsd, stamp: curve.stamp } },
  });
  test('тот же исход — факт вместо суммы; другой исход или другая причина — целиком', () => {
    expect(level(render(quoted(960, 400)))).toMatch(/^Danger\. 3 linked wallets hold 0\.8% of supply, \$[\d.]+K on paper\. Selling about \$6\.4K drops the price 20%\.$/);
    expect(level(render({ ...quoted(960, 400), outcome: 'you' }))).toBe('Danger. If linked wallets sell first, you lose $600 of your $1,000.');
    expect(level(render({ ...quoted(960, 955), outcome: 'you' }))).toBe('Thin ice. Your sale lowers the price by 3.15%, and the pool fee is 0.25%.');
    expect(level(render(quoted(960, 955)))).toContain('you lose $40 of');
    expect(level(render({ ...quoted(960, 400), token: { data: token('danger') } }))).toMatch(/^Danger\. Mint rights: ./);
    // Имя проверки — только перед «The supply can be increased»: остальные фразы сами говорят, о чём они.
    expect(level(render({ amountUsd: 100, token: { data: token('unknown') } }))).toBe('Thin ice. Could not verify mint rights for your $100.');
    const frozen = token();
    frozen.rights.checks[1] = { ...frozen.rights.checks[1], status: 'danger' };
    expect(level(render({ amountUsd: 100, token: { data: frozen } }))).toBe('Danger. Your tokens can be frozen: your $100 is at risk.');
    // Кошельки ещё проверяют: чего ждём, сказано один раз.
    expect(level(render({ clusters: {}, amountUsd: 100 }))).toBe('Thin ice. Preliminary: still checking linked wallets.');
    // После «Danger.» и «Thin ice.» всегда есть почему, какой бы исход ни выбрали.
    for (const outcome of ['you', 'linked', 1] as const) {
      for (const part of [quoted(960, 400), quoted(960, 955), quoted(700, 400), { clusters: { data: NONE } }, { amountUsd: 20_000 }, { holding: 10_000_000 }]) {
        expect(level(render({ ...part, outcome }))).toMatch(/^(Danger|Thin ice)\. \S/);
      }
    }
  });
});

describe('главное — доля выпуска, а не число кошельков', () => {
  const notes = (markup: string) => [...markup.matchAll(/ti-chart-note"[^>]*>(.*?)<\/p>/gs)].map(([, words]) => words!.replace(/<[^>]+>/g, '').replaceAll('\n', ' '));

  test('LOFI на $2,000: одна и та же доля на графике, во фразе, в «Worst case» и в списке', () => {
    const markup = render(lofi);
    expect(notes(markup)).toContainEqual(expect.stringMatching(/^6\.69% of supply sells price -9\d%$/));
    expect(main(markup)).toContain('and linked wallets sell their 6.69% of supply first.');
    expect(ways(markup).map((o) => o.name).slice(0, 2)).toEqual(['You sell first', 'Linked wallets sell 6.69%']);
    expect(main(render({ ...lofi, outcome: 'you' }))).not.toContain('6.69% of supply first.');
    // Число кошельков — в вердикте и у ссылки на карту.
    expect(level(markup)).toContain('390 linked wallets hold 6.69% of supply');
    expect(markup).toContain('>Show the 390 linked wallets</a>');
  });

  test('отчёта нет, он не пришёл или долей в нём нет — ни доли, ни нуля', () => {
    const empty = report(coins(1_000_000));
    for (const clusters of [{}, down, { data: { ...empty, clusters: [{ ...empty.clusters[0]!, supplyPct: 0 }] } }]) for (const outcome of ['you', 'linked', 'all'] as const) {
      const markup = render({ clusters, outcome });
      const names = ways(markup).map((o) => o.name).filter((name) => name !== '1% of supply sells');
      expect([...notes(markup), main(markup).replace('if 1% of supply sells first', ''), ...names].join()).not.toMatch(/% of supply (first|sells)|sells? [\d.]+%|we found|NaN/);
    }
  });

  test('связанная группа держит 0% — фраза кончается на «before you bought»; 6.66% — кошельки в ней есть', () => {
    const group = (supplyPct: number) => {
      const data = report(coins(1));
      return { clusters: { data: { ...data, clusters: [{ ...data.clusters[0]!, supplyPct }] } } };
    };
    for (const part of [{}, { own: { at: { g1: 5 }, sellAt: 11 } }]) {
      expect(main(render(group(0), part))).toContain('if price returns to where it was before you bought.');
      expect(main(render(group(0), part))).not.toMatch(/linked wallets sell/);
      expect(main(render(group(6.66), part))).toMatch(/before you bought and (3 )?linked wallets sell (their 6\.66% of supply )?first\./);
    }
    expect(main(render({ ...group(0), holding: 1_000 }))).toContain('if you sell now.');
  });

  /** Как у HIPPO: три группы по три кошелька и создатель; у каждого по 0.2 монеты. */
  const dusty = (supplyPct: number, status: 'ok' | 'unknown' = 'ok', creatorPct = 0) => {
    const data = report('228853261'), [group] = data.clusters;
    return { clusters: { data: { ...data, check: { ...data.check, status }, clusters: [
      ...['g1', 'g2', 'g3'].map((id) => ({ ...group!, id, supplyPct })), { ...group!, id: 'c', kind: 'creator' as const, wallets: ['0xc'], supplyPct: creatorPct },
    ] } } };
  };
  const sold = (markup: string) => notes(markup).filter((words) => /\bsells?\b/.test(words) && !words.startsWith('you sell'));

  test('группа держит 0% — готовый исход её продажу не рисует, а сумма и источник прежние', () => {
    for (const outcome of [undefined, 'linked', 'all'] as const) {
      const part = { ...dusty(0), outcome }, m = model(state(part)), markup = render(part);
      expect(sold(markup)).toEqual([]);
      expect(m.answer.shown).toBe(outcome ?? 'linked');
      expect(m.base).toEqual({ source: 'cluster', clusterId: 'g1' });
      expect(m.outcomes.map((o) => o.id)).toEqual(['you', 'linked', 'all']);
      expect(main(markup)).toContain(`${usd(m.answer.sumUsd!)} back`);
      expect(notes(markup).join()).toContain(`you sell, ${usd(m.answer.sumUsd!)}`);
      expect(ways(markup).filter((o) => o.on).map((o) => o.name)).toEqual([outcome === 'all' ? 'All big sellers sell first' : 'Linked wallets sell first']);
    }
    // Доля есть, хоть и меньше сотой процента, — продажа на месте, пылью остаются только группы.
    expect(sold(render({ ...dusty(0, 'ok', 0.01), outcome: 'all' }))).toEqual([expect.stringMatching(/^0\.01% of supply sells/)]);
    expect(sold(render(dusty(6.66)))).toEqual([expect.stringMatching(/^6\.66% of supply sells/)]);
  });

  test('группу с 0% поставил человек или проверка не закончена — её продажа на графике есть', () => {
    expect(sold(render(dusty(0), { own: { at: { g1: 5 }, sellAt: lastStep } }))).toEqual([expect.stringMatching(/^group 1 sells/)]);
    expect(sold(render({ ...dusty(0, 'unknown'), outcome: 'linked' }))).toEqual([expect.stringMatching(/^group 1 sells/)]);
    expect(sold(render({ ...dusty(6.66, 'unknown'), outcome: 'linked' }))).toEqual([expect.stringMatching(/^found group 1 sells 6\.66%/)]);
  });

  test('продавцов на графике несколько — у каждого своё имя и своя доля', () => {
    const holder = { address: '0xbig', tokens: coins(500_000), supplyPct: 0.4 };
    const said = notes(render({ clusters: { data: { ...report(coins(1_000_000)), largestHolder: holder } }, outcome: 'all' })).join();
    expect(said).toMatch(/linked wallets sell 0\.8%/);
    expect(said).toMatch(/largest among analysed sells 0\.4%/);
    expect(said).not.toContain('of supply sells');
  });
});

describe('кошельки проверены не до конца', () => {
  /** Как у DEEP: проверка не дошла до конца, часть группы найдена, крупнейший держатель — вне её. */
  const partial = (tokens = coins(1_000_000)): ClusterReport => {
    const found = report(tokens);
    return { ...found, check: { ...found.check, status: 'unknown', detail: 'At least 0.8% is held together' }, largestHolder: { address: '0xbig', tokens: coins(500_000), supplyPct: 0.4 } };
  };

  test('исход — «You sell first»; у найденной части группы и у «All big sellers» — сумма сверху, точную за всех не выдаём', () => {
    for (const data of [partial(), partial('0'), { ...partial(), clusters: [] }]) {
      const found = data.clusters.some((c) => c.tokens !== '0');
      const quote = { amountUsd: 1_000, x: model(state({ clusters: { data } })).base, data: { returnedUsd: 960, queueUsd: 2, stamp: curve.stamp } };
      for (const part of [{}, { base: quote }, { outcome: 'linked' as const }, { outcome: 'all' as const }]) {
        const markup = render({ clusters: { data }, ...part });
        const [you, linked, holder, all] = ways(markup);
        // Доля — только найденных: её говорит фраза, в ряду её нет.
        expect([you, linked, holder, all].map((o) => o!.name)).toEqual(['You sell first', found ? 'Linked wallets sell' : 'Linked wallets sell first',
          'Largest holder sells 0.4%', 'Big sellers sell']);
        // Никого не нашли — и предела назвать не из чего.
        expect(linked!.sum).toMatch(found ? /^under \$\d+$/ : /^Not checked$/);
        expect(holder!.sum).toMatch(/^\$\d+$/);
        expect(all!.sum).toMatch(/^under \$\d+$/);
        if (!found) expect(markup.split('Linked wallets sell first</span>')[1]!.split('</button>')[0]).not.toContain('<svg');
        // Выбрать можно то, у чего есть сумма; «SUI falls 10%» от выбора не зависит.
        const on = 'outcome' in part && (part.outcome === 'all' || found) ? part.outcome! : 'you';
        expect(ways(markup).filter((o) => o.on)).toEqual([{ you, linked, all }[on]]);
        expect(main(markup)).toContain({ you: 'and you sell first.', linked: 'and linked wallets we found sell their 0.8% of supply first.', all: `and all big sellers we found sell their ${found ? 1.2 : 0.4}% of supply first.` }[on]);
        expect(ways(markup).at(-1)!.sum).toMatch(/^\$8\d\d$/);
        // Худший исход назван, только когда сумма есть у всех.
        expect(/worst case/i.test(main(markup))).toBe(found);
      }
    }
  });

  test('на телефоне каждый ряд списка — в одну строку: отчёт пришёл, и ничего ниже не сдвинулось', () => {
    const css = ['tokens', 'system'].map((name) => readFileSync(`components/ink/${name}.css`, 'utf8')).join('\n');
    const [, gap, size, tight] = css.match(/^@container \(max-width: \d+px\) \{ \.ti-scenario \{ gap: var\(--space-(\d)\); font-size: (\d+)px; letter-spacing: -(\.\d+)em; \} \}/m)!;
    const space = Number(css.match(new RegExp(`--space-${gap}: (\\d+)px`))![1]), pens = Number(css.match(/^\.pen-value \{.*font-size: (\d+)px/m)![1]);
    const pen = fontWidth('public/fonts/nanum-pen.ttf');
    const seen = new Set<string>();
    // Монет у группы столько, сколько значит её доля: 0.8% — миллион. Право выпуска живо — ряд «The creator mints 1%» тоже стоит.
    for (const pct of [0.002, 0.8, 6.66, 16.69, 54.44]) for (const amountUsd of [100, 1_000, 2_000, 9_999, 20_000]) {
      const found = partial(coins(pct * 1_250_000)), clusters = { data: { ...found, clusters: [{ ...found.clusters[0]!, supplyPct: pct }] } };
      const rows = ways(render({ clusters, amountUsd, wider: { data: curve }, token: { data: token('danger') } }));
      expect(rows.map(({ name }) => name)).toContain('The creator mints 1%');
      // Ряд о выпуске приходит с монетой, до отчёта о кошельках: его высота от отчёта не зависит.
      for (const { name, sum } of rows.filter((row) => row.name !== 'The creator mints 1%')) {
        seen.add(name);
        const wide = (print(name) - name.length * Number(tight)) * Number(size) + space + pen(sum) * pens;
        expect([name, sum, wide <= 335]).toEqual([name, sum, true]);   // список на экране 375 px
      }
    }
    // Имена от доли не зависят: ни «0.8%+», ни «under 0.01%» в них нет.
    expect([...seen]).toEqual(['You sell first', 'Linked wallets sell', 'Largest holder sells 0.4%', 'Big sellers sell', '1% of supply sells', 'SUI falls 10%']);
  });

  test('предел не смягчает вердикт и галочки не ставит', () => {
    for (const outcome of ['you', 'linked', 'all'] as const) {
      const markup = render({ clusters: { data: partial() }, amountUsd: 100, outcome });
      expect(level(markup)).not.toMatch(/^Safe/);
    }
    // Проверено всё, продаёт один создатель, и у него только предел: «Safe» держится на своём выходе, а у самого предела галочки нет.
    const picked = ways(render({ ...safeDeep(), outcome: 'all' })).find((o) => o.on)!;
    expect(picked).toEqual({ name: 'The creator sells 54.44%', sum: 'under $33', on: true });
  });

  test('найденная часть вердикт не смягчает, но её сумму за всю группу не выдаём; ссылка на карту остаётся', () => {
    const quote = { amountUsd: 1_000, x: { source: 'cluster', clusterId: 'g1' }, data: { returnedUsd: 960, queueUsd: 2, stamp: curve.stamp } } as const;
    const markup = render({ clusters: { data: partial() }, base: quote });
    expect(level(markup)).toBe('Danger. At least 3 linked wallets hold 0.8% of supply, and not every wallet was checked.');
    expect(text(markup)).not.toContain('$998');
    expect(markup).toContain('>Show the 3 linked wallets we found</a>');
    // Группа всё продала, как у DEEP: сумм за ней нет вовсе, ссылка та же.
    const sold = render({ clusters: { data: partial('0') }, amountUsd: 100 });
    expect(level(sold)).toBe('Thin ice. Linked wallets are not fully checked for your $100.');
    expect(sold).toContain('>Show the 3 linked wallets we found</a>');
  });

  test('связанных групп две: вердикт и ссылка считают кошельки обеих, как строка Holders; проверка полная — крупнейшей', () => {
    const base = { amountUsd: 1_000, x: { source: 'cluster', clusterId: 'g1' }, data: { returnedUsd: 960, queueUsd: 2, stamp: curve.stamp } } as const;
    const two = (tokens: [string, string], check = partial().check) => {
      const { clusters: [first], ...rest } = partial(tokens[0]);
      const clusters = [first!, { ...first!, id: 'g2', wallets: ['0xe1', '0xe2'], supplyPct: 0.3, tokens: tokens[1] }, { ...first!, id: 'g3', kind: 'creator' as const, wallets: ['0xf1'] }];
      return render({ clusters: { data: { ...rest, clusters, check } }, base });
    };
    const [some, more] = [coins(400_000), coins(1_000_000)];
    // Вторая группа всё продала — её нет ни в строке Holders, ни на карте. Продали обе — ссылка про всех найденных.
    for (const [tokens, count, row, why] of [
      [[more, some], 5, 'at least 5 linked wallets', 'Danger. At least 5 linked wallets hold 1.1% of supply, and not every wallet was checked.'],
      [[more, '0'], 3, 'at least 3 linked wallets', 'Danger. At least 3 linked wallets hold 0.8% of supply, and not every wallet was checked.'],
      [['0', '0'], 5, 'the 5 found have sold', 'Thin ice. Your sale lowers the price by 3.15%, and the pool fee is 0.25%.'],
    ] as const) {
      const markup = two([...tokens]);
      expect(markup).toContain(`>Show the ${count} linked wallets we found</a>`);
      expect(text(fact(markup, 'Holders'))).toContain(row);
      expect(level(markup)).toBe(why);
    }
    const whole = two([more, some], report('0').check);
    expect(whole).toContain('>Show the 3 linked wallets</a>');
    expect(level(whole)).toMatch(/^Danger\. 3 linked wallets hold 0\.8% of supply, /);
  });

  test('найденную часть не посчитать — причина в проверке, а не в котировке', () => {
    const m = model(state({ clusters: { data: partial() }, base: { amountUsd: 1_000, x: { source: 'cluster', clusterId: 'g1' }, data: { returnedUsd: 990, queueUsd: null, stamp: curve.stamp } } }));
    expect(m.answer.queueGap).toBeUndefined();
    expect(m.verdict!.reason).toMatchObject({ checkId: 'clusters', lossUsd: null });
  });
});

test('связанная группа всё продала, как у US: строки нет, исход — «You sell first», очередь считает держатель', () => {
  const holder = { address: '0xbig', tokens: coins(500_000), supplyPct: 0.4 };
  const sold = { data: { ...report('0'), largestHolder: holder } };
  const markup = render({ clusters: sold, outcome: 'linked' });
  expect(ways(markup).slice(0, 3).map((o) => [o.name, o.on])).toEqual([['You sell first', true], ['Largest holder sells 0.4%', false], ['1% of supply sells', false]]);
  expect(model(state({ clusters: sold })).base).toEqual({ source: 'holder' });
  expect(model(state({ clusters: { data: report('0') } })).base).toEqual({ source: 'preset', supplyPct: 1 });
});

describe('«Worst case» — наименьшая сумма списка справа', () => {
  const holder = { address: '0xbig', tokens: coins(500_000), supplyPct: 0.4 };
  const group = report(coins(1_000_000)), both = { ...group, largestHolder: holder };
  const lowest = (markup: string) => Math.min(...ways(markup).map(({ sum }) => Number(sum.replace(/\D/g, ''))));
  const sumIn = (markup: string, name: string) => ways(markup).find((o) => o.name === name)!.sum;

  test('условие — словами строки: кто продаёт раньше', () => {
    const who = (data: ClusterReport) => worst(render({ ...scarce(), clusters: { data }, outcome: 'you' }))!.replace(/^Worst case \$[\d,]+ /, '');
    expect(who(both)).toBe('if all big sellers sell their 1.2% of supply first');
    expect(who(group)).toBe('if linked wallets sell their 0.8% of supply first');
    expect(who({ ...NONE, largestHolder: holder })).toBe('if the largest holder sells their 0.4% of supply first');
  });

  test('доля выпуска хуже всех продавцов — названа она, при любом исходе во фразе', () => {
    for (const data of [both, group, NONE]) for (const outcome of ['you', 'linked', 'all'] as const) {
      const markup = render({ clusters: { data }, outcome });
      expect(worst(markup)).toBe(`Worst case ${sumIn(markup, '1% of supply sells')} if 1% of supply sells first`);
      expect(sumIn(markup, '1% of supply sells')).toBe(usd(lowest(markup)));
    }
  });

  test('создатель может закрыть продажи — $0, и рядом с пределом «under $…» тоже', () => {
    for (const part of [{}, { clusters: { data: report(coins(400_000_000)) }, wider: { data: curve } }]) {
      expect(worst(render({ ...freezable(), ...part }))).toBe('Worst case $0 if the creator blocks sales');
    }
    expect(sumIn(render({ ...freezable(), clusters: { data: report(coins(400_000_000)) }, wider: { data: curve } }), 'Linked wallets sell 0.8%')).toMatch(/^under \$/);
  });

  test('падение SUI хуже всех продавцов — названо оно', () => {
    const { rights } = scarce().token.data;
    const markup = render({ token: { data: { ...token(), rights } }, clusters: { data: NONE }, outcome: 'you' });
    expect(worst(markup)).toBe(`Worst case ${sumIn(markup, 'SUI falls 10%')} if SUI falls 10%`);
    expect(sumIn(markup, 'SUI falls 10%')).toBe(usd(lowest(markup)));
  });

  test('выбранная строка — худшая: так и написано; из равных сумм названа верхняя', () => {
    expect(worst(render({ outcome: 1 }))).toBe('This is the worst case');
    // Выпуск 1% и продажа 1% стоят одинаково.
    const markup = render({ token: { data: token('danger') }, outcome: 'you' });
    expect(sumIn(markup, 'The creator mints 1%')).toBe(sumIn(markup, '1% of supply sells'));
    expect(worst(markup)).toMatch(/ if 1% of supply sells first$/);
  });

  test('меньше доллара худшая — наименьшая по центам, а не верхняя строка', () => {
    const cheap: CurveResponse = { ...curve, sell: curve.sell.map((point) => ({ ...point, usd: point.usd / 2_000 })) };
    const markup = render({ curve: { data: cheap }, outcome: 'you' }), rows = ways(markup);
    for (const { sum } of rows) expect(sum).toMatch(/^\$0\.\d\d$/);
    const least = rows.reduce((min, row) => (row.sum < min.sum ? row : min));
    expect(least.sum).not.toBe(rows[0]!.sum);
    expect(worst(markup)).toContain(`Worst case ${least.sum} if `);
  });

  test('хоть одна строка считается или «Not checked» — худший случай не назван, даже когда рядом $0', () => {
    const { rights, ...rest } = freezable().token.data;
    const noSupply = { data: { ...rest, rights: { ...rights, token: { ...rights.token, supply: null } } } };
    const queued = { amountUsd: 1_000, x: { source: 'cluster', clusterId: 'g1' }, data: { returnedUsd: 960, queueUsd: null, stamp: curve.stamp } } as const;
    for (const part of [{ token: noSupply }, { ...freezable(), base: queued }]) {
      const markup = render({ ...part, outcome: 'you' });
      expect(ways(markup).map((o) => o.sum)).toEqual(expect.arrayContaining(['$0', 'Not checked']));
      expect(worst(markup)).toBeUndefined();
    }
    for (const part of [{ clusters: {} }, { clusters: down }, { token: {} }, { token: down }]) expect(worst(render({ ...part, outcome: 'you' }))).toBeUndefined();
  });

  test('предел «under $…» хуже точной суммы, только пока не больше её', () => {
    const partial = (tokens: number) => {
      const data = report(coins(tokens));
      return render({ clusters: { data: { ...data, check: { ...data.check, status: 'unknown' } } }, wider: { data: curve }, outcome: 'you' });
    };
    const small = partial(1_000_000), equal = partial(10_000_000);
    expect(sumIn(small, 'Linked wallets sell')).toMatch(/^under \$9/);
    expect(worst(small)).toMatch(/^Worst case \$7\d\d if 1% of supply sells first$/);
    // Группа и доля выпуска поровну: предел — та же сумма, округлённая вверх, а продано за ним больше.
    expect(worst(equal)).toBe(`Worst case ${sumIn(equal, 'Linked wallets sell')} if linked wallets we found sell their 0.8% of supply first`);
  });

  test('записанные монеты: меньше названной суммы в списке нет; предел округлён вверх, поэтому больше точной не дальше доллара', () => {
    for (const coin of [lofi, deep, safeDeep()]) for (const amountUsd of [100, 2_000, 20_000]) {
      const markup = render({ ...coin, amountUsd, outcome: 'you' }), said = worst(markup);
      if (ways(markup).some((o) => o.sum === 'Not checked')) expect(said).toBeUndefined();
      else expect(Number(said!.match(/\$([\d,]+)/)![1]!.replace(',', '')) - lowest(markup)).toBeLessThanOrEqual(said!.includes('under $') ? 1 : 0);
    }
  });
});

describe('предел не выше суммы за меньшей продажей (ADR-0037)', () => {
  /** LOFI 26.12: держатель вне группы велик, и все вместе — уже за сеткой кривой. */
  const wide = (heldPct = 4.75): ClusterReport => {
    const { largestHolder, ...rest } = lofi.clusters!.data!;
    return { ...rest, largestHolder: { ...largestHolder!, tokens: coins(heldPct * 10_000_000), supplyPct: heldPct } };
  };
  /** Точная котировка: сколько вернётся за связанными кошельками. */
  const quoted = (queueUsd: number | null, part: Partial<ScreenState> = {}): Partial<ScreenState> => ({
    ...lofi, clusters: { data: wide() }, ...part,
    base: { amountUsd: 2_000, x: { source: 'cluster', clusterId: 'linked-1' }, data: { returnedUsd: 1_850, queueUsd, stamp: curve.stamp } },
  });
  const outcomeOf = (part: Partial<ScreenState>, id: OutcomeId) => model(state(part)).outcomes.find((o) => o.id === id)!;
  const rows = (part: Partial<ScreenState>) => Object.fromEntries(ways(render(part)).map(({ name, sum }) => [name, sum]));
  /** Предел за всеми, пока о связанных кошельках ничего не известно: котировка отказала. */
  const alone = outcomeOf(quoted(null), 'all');

  test('LOFI: связанные продают 6.69% — точные $19, все — 11.45% за сеткой: не больше', () => {
    expect(alone).toMatchObject({ atMost: true });
    expect(alone.usd).toBeGreaterThan(20);
    const part = quoted(19.3);
    expect(outcomeOf(part, 'linked')).toMatchObject({ usd: 19.3, quoted: true });
    expect(outcomeOf(part, 'linked').atMost).toBeFalsy();
    expect(outcomeOf(part, 'all')).toMatchObject({ usd: 19.3, atMost: true, quoted: false });
    expect(rows(part)).toMatchObject({ 'Linked wallets sell 6.69%': '$19', 'All big sellers sell 11.45%': 'under $20' });
  });

  test('выбранный исход, вердикт и «This is the worst case» на LOFI прежние', () => {
    const part = quoted(19.3), before = model(state({ ...part, clusters: lofi.clusters! })), m = model(state(part));
    expect(m.answer).toMatchObject({ shown: 'linked', sumUsd: 19.3 });
    expect(m.verdict).toEqual(before.verdict);
    expect(ways(render(part)).filter((o) => o.on)).toEqual([{ name: 'Linked wallets sell 6.69%', sum: '$19', on: true }]);
    expect(worst(render(part))).toBe('This is the worst case');
    expect(worst(render({ ...part, outcome: 'you' }))).toBe('Worst case $19 if linked wallets sell their 6.69% of supply first');
    // Выбраны все: сумма та же, и хуже неё в списке нет.
    const all = render({ ...part, outcome: 'all' });
    expect(main(all)).toContain('under $20 back');
    expect(worst(all)).toBe('This is the worst case');
  });

  test('создатель держит больше связанных: предел за всеми не выше суммы за ним из строки Holders', () => {
    const { clusters: [group], ...rest } = wide();
    const creator = { ...group!, id: 'creator-1', kind: 'creator' as const, wallets: ['0xc'], tokens: coins(80_000_000), supplyPct: 8 };
    const both = quoted(25, { clusters: { data: { ...rest, clusters: [creator, group!] } } });
    const stress = { amountUsd: 2_000, x: { source: 'cluster', clusterId: 'creator-1' } as const, data: { returnedUsd: 1_850, queueUsd: 15, stamp: curve.stamp } };
    expect(outcomeOf(both, 'all')).toMatchObject({ usd: 25, atMost: true });
    expect(outcomeOf({ ...both, stress }, 'all')).toMatchObject({ usd: 15, atMost: true });
    expect(outcomeOf({ ...both, stress }, 'linked').usd).toBe(25);
  });

  test('продажа меньше котированной: её предел не опускаем', () => {
    // Сетка обрезана: и держатель с 4.75%, и группа с 6.69% — за ней.
    const cut = { data: { ...lofi.curve!.data!, sell: lofi.curve!.data!.sell.filter((p) => p.tokens < 40_000_000) } };
    const held = (queueUsd: number | null) => outcomeOf(quoted(queueUsd, { curve: cut, wider: cut }), 'holder');
    expect(held(null)).toMatchObject({ atMost: true });
    expect(held(null).usd).toBeGreaterThan(20);
    expect(held(19.3)).toEqual(held(null));
  });

  test('исход без суммы опорой не служит и предела не получает', () => {
    expect(outcomeOf(quoted(null), 'linked')).toMatchObject({ usd: null });
    expect(outcomeOf(quoted(null), 'linked').atMost).toBeFalsy();
    expect(Number.isFinite(alone.usd)).toBe(true);
    // Продавцов не нашли: сколько монет продадут, неизвестно.
    expect(outcomeOf(deep, 'linked')).toMatchObject({ usd: null, tokens: NaN });
    expect(outcomeOf(deep, 'all')).toMatchObject({ usd: 33, atMost: true });
  });

  test.each([[30_000, 182.4, 'under $183'], [1, 0.0102, 'under $0.02']])(
    'суммы за всеми на кривой нет ($%s) — предел по меньшей продаже',
    (amountUsd, queueUsd, said) => {
      const stamp = curve.stamp, x = { source: 'cluster', clusterId: 'linked-1' } as const;
      // Сетка обрезана: за всеми продавцами она ничего не считает, а покупки на $30,000 нет и на полной.
      const cut = amountUsd === 1 ? { data: { ...lofi.curve!.data!, sell: lofi.curve!.data!.sell.filter((p) => p.tokens < 40_000_000) } } : lofi.curve!;
      const answered = (queue: number | null) => ({
        ...quoted(null, { amountUsd, curve: cut, wider: cut }), base: { amountUsd, x, data: { returnedUsd: 0.5 * amountUsd, queueUsd: queue, stamp } },
      });
      const part = answered(queueUsd);
      expect(outcomeOf(part, 'all')).toMatchObject({ usd: queueUsd, atMost: true });
      expect(rows(part)['All big sellers sell 11.45%']).toBe(said);
      // Меньшей продажи с суммой нет — как было.
      expect(outcomeOf(answered(null), 'all').usd).toBe(model(state(answered(null))).sellers!.holder!.usd);
    },
  );

  test('выбранный исход с отказом котировки за сеткой — предел по меньшей продаже; пока котировка в пути — пусто', () => {
    const amountUsd = 30_000, x = { source: 'cluster', clusterId: 'linked-1' } as const;
    // Держатель продаёт меньше группы, и его котировка есть.
    const stress = { amountUsd, x: { source: 'holder' } as const, data: { returnedUsd: 15_000, queueUsd: 150, stamp: curve.stamp } };
    const part = (base?: ScreenState['base']) => ({ ...quoted(null, { amountUsd, stress }), base });
    for (const base of [{ amountUsd, x, ...down }, { amountUsd, x, data: { returnedUsd: 15_000, queueUsd: null, stamp: curve.stamp } }]) {
      const m = model(state(part(base)));
      expect(m.answer).toMatchObject({ shown: 'linked', sumUsd: 150, atMost: true });
      expect(m.sellers!.groups['linked-1']).toEqual({ usd: 150, atMost: true });
      expect(main(render(part(base)))).toContain('under $150 back');
    }
    expect(model(state(part())).answer.sumUsd).toBeNull();
  });

  test('за связанными уже $0 — и за всеми $0, а не «under $0»', () => {
    expect(rows(quoted(0))).toMatchObject({ 'Linked wallets sell 6.69%': '$0', 'All big sellers sell 11.45%': '$0' });
  });

  test('«1% of supply sells» — такая же строка списка: опускает предел за большей продажей и опускается сама', () => {
    const x = { source: 'preset', supplyPct: 1 } as const;
    const stress = { amountUsd: 2_000, x, data: { returnedUsd: 1_990, queueUsd: 20.5, stamp: curve.stamp } };
    // DEEP: и 1% выпуска, и создатель с 54% — за сеткой.
    expect(rows(deep)).toMatchObject({ 'Big sellers sell': 'under $33' });
    expect(rows({ ...deep, stress })).toMatchObject({ '1% of supply sells': '$21', 'Big sellers sell': 'under $21' });
    const held = { ...deep.clusters!.data!, largestHolder: { address: '0xbig', tokens: '50000000000000', supplyPct: 0.5 } };
    const base = { ...stress, x: { source: 'holder' } as const };
    expect(rows({ ...deep, clusters: { data: held }, base })).toMatchObject({ 'Largest holder sells 0.5%': '$21', '1% of supply sells': 'under $21' });
  });

  test('свой сценарий из тех же продавцов и строка Holders — та же сумма, что у исхода', () => {
    const part = quoted(19.3, { outcome: 'all' }), m = model(state(part));
    const ids = eventsOf('all', screenEvents(lofi.token!.data, m), m.base);
    const mine = render(part, { own: { at: inTurn(ids, lastStep), sellAt: lastStep } });
    expect(ids).toHaveLength(3);
    expect(main(mine)).toContain('under $20 back');
    expect(ways(mine).filter((o) => o.on).map((o) => o.sum)).toEqual(['under $20']);
    // Держатель продаёт больше группы: его предел опущен и в списке, и в строке Holders.
    const big = model(state(quoted(19.3, { clusters: { data: wide(9) } })));
    expect(sumOf(big, 'holder')).toBe(19.3);
    expect(big.sellers!.holder).toEqual({ usd: 19.3, atMost: true });
  });
});

const besley = fontWidth('public/fonts/besley-400.ttf'), widths = new Map<string, number>();
const print = (words: string) => widths.get(words) ?? widths.set(words, besley(words)).get(words)!;
/** Действует ли правило с таким `@media` на экране этой ширины; без условия — на любом. */
const onScreen = (media: string, screen: number) => media.split(', ').some((part) => [...part.matchAll(/(min|max)-width: (\d+)px/g)]
  .every(([, side, px]) => (side === 'min' ? screen >= Number(px) : screen <= Number(px))));
/** Сколько строк займёт текст; `measure` — ширина строки размером 1. */
const lines = (words: string, size: number, width: number, measure = print) => words.split(' ').reduce(([n, line], word) => {
  const next = line ? `${line} ${word}` : word;
  return measure(next) * size > Math.min(width, 62 * print('0') * size) ? [n + 1, word] as const : [n, next] as const;
}, [1, ''] as readonly [number, string])[0];

test('место под фразой — ровно под самый длинный текст: ответ ничего не сдвигает, и пустоты больше строки нет', () => {
  // Правила `.under` по порядку: последнее подходящее главнее.
  const rules = [...readFileSync('components/ink/screens.css', 'utf8').matchAll(/^(?:@media (.*?) \{ )?\.under \{ min-height: ([\d.]+)lh/gm)]
    .map(([, media = '', lh]) => ({
      on: (screen: number) => onScreen(media, screen),
      px: Number(lh) * 21.6,
    }));
  const { sellable, liquidity, ...rest } = token();
  const entry = { ...liquidity.entry, check: { ...liquidity.entry.check, status: 'warn' as const } };
  const tokens = [token(), token('danger'), token('unknown'), { sellable: { ...sellable, status: 'unknown' as const }, liquidity, ...rest }, { sellable, liquidity: { ...liquidity, entry }, ...rest }];
  const group = report(coins(1_000_000)), holder = { address: '0xbig', tokens: coins(500_000), supplyPct: 0.4 };
  const under = (markup: string) => ({ level: level(markup), fine: text(markup.match(/<\/p><p class="fine">(.*?)<\/p>/)?.[1] ?? '') });
  // Живая кривая покрывает всех продавцов, поэтому «Worst case» назван.
  const whole = { ...lofi.curve!.data!, sell: [...lofi.curve!.data!.sell, { tokens: 100_000_000, usd: 39_600 }] };
  const group390 = (['you', 'linked', 'holder', 'all', 1] as const).map((outcome) => under(render({ ...lofi, wider: { data: whole }, outcome })));
  expect(group390[1]!.fine).toMatch(/^Worst case /);
  // Неполная проверка с двумя большими группами: в строке вердикта — кошельки и доля обеих.
  const crowd = (n: number, supplyPct: number) => ({ ...group.clusters[0]!, id: `g${n}`, wallets: Array.from({ length: n }, (_, i) => `0x${n}${i}`), supplyPct });
  const two = under(render({ clusters: { data: { ...group, clusters: [crowd(1_390, 16.69), crowd(120, 11.24)], check: { ...group.check, status: 'unknown' } } },
    base: { amountUsd: 1_000, x: { source: 'cluster', clusterId: 'g1390' }, data: { returnedUsd: 960, queueUsd: 2, stamp: curve.stamp } } }));
  expect(two.level).toBe('Danger. At least 1510 linked wallets hold 27.93% of supply, and not every wallet was checked.');
  // «Safe.» с долей создателя: DEEP со всеми проверками, на любую сумму и при любом исходе.
  const safe = (['you', 'holder', 'all', 1] as const).flatMap((outcome) => [100, 1_000, 20_000].map((amountUsd) => under(render({ ...safeDeep(), outcome, amountUsd }))));
  for (const s of safe) expect(s.level).toBe('Safe if you sell first. The creator holds 54.44% of supply.');
  // Держатель 5% выпуска за сеткой: предел и самое длинное условие вместе.
  const whale = { ...NONE, largestHolder: { ...holder, tokens: coins(50_000_000), supplyPct: 5 } };
  const seen = [undefined, group, NONE, whale, { ...group, largestHolder: holder }, { ...NONE, largestHolder: holder }, { ...group, check: { ...group.check, status: 'unknown' as const } }]
    .flatMap((data) => tokens.flatMap((data2) => (['you', 'linked', 'holder', 'all', 1] as const).flatMap((outcome) => [100, 1_000, 20_000].map((amountUsd) => {
      const markup = render({ clusters: { data }, wider: { data: curve }, token: { data: data2 }, outcome, amountUsd });
      return under(markup);
    })))).concat(group390, two, safe);
  expect(Math.max(...seen.map((s) => lines(s.fine, 16, 280)))).toBeLessThanOrEqual(3);
  // Колонка — экран без полей по 20 px; с 861 px рядом с ней стоят исходы, а поля — 3,33 % экрана. Кроме телефонов — края каждого правила.
  for (const [screen, width] of [[320, 280], [328, 288], [344, 304], [345, 305], [360, 320], [375, 335], [376, 336], [377, 337], [390, 350], [430, 390], [445, 405], [460, 420], [500, 460], [519, 479], [520, 480], [533, 493], [861, 467.6], [874, 479.8], [875, 480.7]] as const) {
    const held = rules.filter(({ on }) => on(screen)).at(-1)!.px;
    // Вердикт — 18 px не меньше двух строк, худший случай — 16 px и 12 px над ним, у обоих line-height 1.35.
    const height = (s: typeof seen[number]) => Math.max(2, lines(s.level, 18, width)) * 24.3 + (s.fine ? 12 + lines(s.fine, 16, width) * 21.6 : 0);
    const tallest = Math.max(...seen.map(height));
    expect([screen, tallest <= held, held - tallest < 24.3]).toEqual([screen, true, true]);
  }
});

test('место под обещаниями поста — под самый длинный ответ на любой ширине: статусы не сдвигают факты', () => {
  const statuses = ['supported', 'contradicted', 'not checkable'] as const;
  const lp = { ...token(), lp: { id: 'lp' as const, status: 'ok' as const, title: 'Liquidity', detail: '', source: 'Sui GraphQL' } };
  const whys = [...new Set((['safety', 'holders', 'liquidity', 'price_target', 'other'] as const).flatMap((type) => statuses.flatMap((status) =>
    ['Mint is renounced', 'liquidity is locked', 'liquidity is $5M deep', 'safe'].flatMap((quote) =>
      [token('danger'), token('unknown'), lp, undefined, ...rightsAnswers()].map((data) => whyOf({ quote, type }, status, data, 'below'))))))];
  // Обещаний в ответе не больше 50 (/api/explain).
  const heads = [1, 2, 50].flatMap((of) => [0, 1, of - 1, of].flatMap((n) => statuses.map((status) =>
    headline(Array.from({ length: of }, (_, i) => (i < n ? status : 'not checkable'))))));
  const markup = render({ explain: { amountUsd: 1_000, post: { claims: [{ quote: 'safe', type: 'safety' }], text: 'safe' }, data: {
    text: '', by: 'ai', level: 'solid', pricesAt: null, claims: [{ quote: 'safe', status: 'supported' }],
  } } });
  const source = text(markup.match(/<\/ul><p class="fine">(Statuses .*?)<\/p>/)![1]!);

  const css = readFileSync('components/ink/screens.css', 'utf8');
  const held = (selector: string, screen: number) => [...css.matchAll(/^(?:@media (.*?) \{ )?(\.from-post [^{]*?) \{ min-height: (\d)lh/gm)]
    .filter(([, media = '', to]) => to === selector && onScreen(media, screen)).map(([, , , count]) => Number(count)).at(-1) ?? 1;
  const rows = (says: string[], size: number, box: number) => Math.max(...says.map((said) => lines(said, size, box)));
  // Полоса прокрутки на компьютере отнимает до 17 px, а @media считает и её.
  for (const bar of [0, 17]) for (let screen = bar ? 400 : 320; screen <= 1440; screen++) {
    const all = screen - bar - 2 * Math.max(20, Math.min(screen * 0.0333, 48)), limit = 60 * print('0') * 16;   // `.detail p` — 60ch
    // С 861 px пояснение — третья колонка: рядом 190 px и два промежутка по 20.
    const why = rows(whys, 16, Math.min(limit, screen > 860 ? (all - 230) / 2 : all));
    expect([screen, why <= held('.from-post .rights p', screen)]).toEqual([screen, true]);
    expect([screen, rows(heads, 19, all) <= held('.from-post h2', screen)]).toEqual([screen, true]);
    expect([screen, rows([source], 16, Math.min(limit, all)) <= held('.from-post .rights + .fine', screen)]).toEqual([screen, true]);
  }
  // Лишнего места нет: одно число строк на все экраны не годится.
  for (const [screen, why, head, fine] of [[320, 3, 3, 2], [400, 2, 2, 2], [860, 2, 1, 1], [861, 3, 1, 1], [1440, 2, 1, 1]] as const) {
    expect([screen, held('.from-post .rights p', screen), held('.from-post h2', screen), held('.from-post .rights + .fine', screen)]).toEqual([screen, why, head, fine]);
  }
  // Колонка статуса — под самое длинное слово сразу: на телефоне цитата рядом не переносится заново. Слева 14 px, у кольца ещё 4, у галочки 1,3em.
  // Ответ — ручкой в 30 px (`.pen-small`), «Not checked» — печатью: ответа нет.
  const column = Number(css.match(/^\.from-post \.ans \{ min-width: (\d+)px/m)![1]), pen = fontWidth('public/fonts/nanum-pen.ttf');
  const words = [pen('supported') * 30 + 1.3 * 16, pen('contradicted') * 30 + 4, pen('not checkable') * 30, print('Not checked') * 16];
  for (const width of words) expect(width + 14).toBeLessThanOrEqual(column);
  // Слово выше печатной строки, но строку не растит: до ответа в ней пусто.
  expect(css).toMatch(/^\.from-post \.ans \.ti-pen \{ line-height: 0;/m);
});

test('место под потерей и безубытком: любой исход помещается при любой потере', () => {
  const bold = fontWidth('public/fonts/besley-800.ttf'), pen = fontWidth('public/fonts/nanum-pen.ttf');
  const css = readFileSync('components/ink/screens.css', 'utf8');
  const rules = [...css.matchAll(/^(?:@container \(max-width: (\d+)px\) \{ )?main > \.check > \.main \.print-lead \{ min-height: calc\((\d) \* 1\.35em \+ 8px\)/gm)]
    .map(([, max, rows]) => ({ max: Number(max ?? Infinity), rows: Number(rows) }));
  // Самая длинная фраза — держатель без полного обхода: «among analysed wallets».
  const stories = [...(['you', 'linked', 'holder', 'all', 1] as const).map((id) => outcomeText(id)), outcomeText('holder', true)]
    .flatMap((story) => [story, withTheirs(story, { pct: 16.67 }), ...(/linked|all big/.test(story) ? [withTheirs(story, { pct: 16.67, found: true })] : [])]);
  const short = stories.flatMap((story) => [950, 570, 90, 10, 1].flatMap((back) => {
    const lead = html(<Verdict token="LOFI" amount={1_000} back={back} breakEven={(1_000 / back - 1) * 100} reason={`${story.replace(/^If/, 'if')}.`} />);
    const [, loss, reason, even, rise, up] = lead.match(/<b>(.*?)<\/b> (.*?)<span class="ti-even">(.*?) <span class="ti-nowrap">(.*?) <span[^>]*>(.*?)<\/span>/)!;
    // Потеря — жирным, рост — пером в 1,75 размера и в одной строке со словом «rise».
    const first = (line: string) => print(line) + (line.startsWith(loss!) ? bold(loss!) - print(loss!) : 0);
    const last = (line: string) => (line.endsWith('#') ? print(line.slice(0, -1) + `${rise} `) + pen(text(up!)) * 1.75 : print(line));
    return Array.from({ length: 621 }, (_, i) => 280 + i)
      .filter((width) => lines(`${loss} ${reason}`, 18, width, first) + lines(`${even} #`, 18, width, last) > rules.filter(({ max }) => width <= max).at(-1)!.rows)
      .map((width) => `${story} ${loss} ${width}`);
  }));
  expect(rules).toHaveLength(4);
  expect(short).toEqual([]);
});

test('«Fix this trade» и «Share» ждут суммы, как «Watch»', () => {
  const off = (part: Partial<ScreenState>) => [...render(part).matchAll(/<button[^>]*>(Fix this trade|Buy safely|Share|Watch)</g)]
    .filter(([tag]) => tag.includes('disabled=""')).map(([, name]) => name!);
  expect(off({ curve: {} })).toEqual(['Fix this trade', 'Watch', 'Share']);
  expect(off({ token: {}, curve: {}, clusters: {} })).toEqual(['Fix this trade', 'Watch', 'Share']);
  // Сумма есть: кошельки ещё в пути — ждёт только «Watch».
  expect(off({ clusters: {} })).toEqual(['Watch']);
  expect(off({})).toEqual([]);
});

describe('ссылка на карту и другая монета', () => {
  test('«Show the N linked wallets» — про крупнейшую группу, ведёт на карту с той же суммой; группы нет — ссылки нет', () => {
    const link = (part: Partial<ScreenState> = {}) => render(part).match(/<a class="ti-text[^>]*href="([^"]*)"[^>]*>(Show the [^<]*)<\/a>/)?.slice(1);
    const { clusters: [group], ...rest } = report(coins(1_000_000));
    const second = { ...group!, id: 'g2', wallets: ['0xe1', '0xe2'], supplyPct: 0.1 };
    expect(link({ amountUsd: 500, clusters: { data: { ...rest, clusters: [{ ...group!, id: 'c', kind: 'creator' }, group!, second] } }, wider: { data: curve } }))
      .toEqual([`/t/${encodeURIComponent(LOFI)}/map?amount=500`, 'Show the 3 linked wallets']);
    for (const clusters of [{ data: NONE }, { data: report(coins(1), 'creator') }, {}, down]) expect(link({ clusters })).toBeUndefined();
    // Группа всё продала: исхода о ней нет, и ссылка говорит почему. На телефоне это две строки — ссылка переносится, а не шире экрана.
    expect(link({ clusters: { data: report('0') } })![1]).toBe('Show the 3 linked wallets, they hold nothing now');
    expect(ways(render({ clusters: { data: report('0') } })).map((o) => o.name).join()).not.toContain('inked wallets');
    expect(readFileSync('components/ink/screens.css', 'utf8')).toMatch(/\.own-open \+ \.map-open \{[^}]*width: fit-content/);
  });

  test('треугольник у монеты ставит фокус в поле поиска шапки', () => {
    const focus = vi.fn();
    vi.stubGlobal('document', { querySelector: (path: string) => (path === '.ti-topbar input' ? { focus } : null) });
    try {
      const phrase = elements(() => TokenView({ ...handlers, state: state() })).find((e) => e.type === Verdict)!;
      const button = elements(() => phrase.props.title as ReactNode).find((e) => e.props['aria-label'] === 'Check another token')!;
      button.props.onClick!({} as never);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(focus).toHaveBeenCalledOnce();
  });
});

test('load: код контракта и обрыв связи', async () => {
  const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
  expect(await load('/x', undefined, reply(200, { a: 1 }))).toEqual({ data: { a: 1 } });
  expect(await load('/x', {}, reply(422, { error: { code: 'NO_MARKET', message: 'm' } }))).toEqual({ error: { code: 'NO_MARKET', message: 'm' } });
  expect(await load('/x', {}, reply(500, {}))).toMatchObject({ error: { code: 'UPSTREAM_UNAVAILABLE' } });
  expect(await load('/x', undefined, (async () => { throw new Error('offline'); }) as typeof fetch)).toMatchObject({ error: { code: 'UPSTREAM_UNAVAILABLE' } });
});

describe('один повтор /api/clusters после /api/token', () => {
  const unknown: ClusterReport = { ...NONE, check: { ...NONE.check, status: 'unknown', detail: 'first pool is unknown' } };
  const good = report(coins(1_000_000));
  const server = (...bodies: unknown[]) => vi.fn(async () => {
    const body = bodies.shift() as object;
    return new Response(JSON.stringify(body), { status: 'error' in body ? 502 : 200 });
  });
  const arrived = Promise.resolve({ data: token() });

  test.each([['unknown', unknown], ['ошибка', down]])('первый ответ — %s: ждём token, потом один повтор', async (_, first) => {
    const request = server(first, good);
    let arrive!: (value: { data: TokenResponse }) => void;
    const answer = loadClusters('/c', new Promise((resolve) => { arrive = resolve; }), request);
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    arrive({ data: token() });
    const clusters = await answer;
    expect(request).toHaveBeenCalledTimes(2);
    expect(text(fact(render({ clusters }), 'Holders'))).toContain('3 linked wallets');
  });

  test('и второй unknown — показываем его, третьего запроса нет', async () => {
    const request = server(unknown, unknown, good);
    const clusters = await loadClusters('/c', arrived, request);
    expect(request).toHaveBeenCalledTimes(2);
    expect(clusters).toEqual({ data: unknown });
    expect(text(fact(render({ clusters }), 'Holders'))).toContain('Not checked');
  });

  test('повтор вернул ошибку — остаётся отчёт первого ответа', async () => {
    const request = server(unknown, down);
    expect(await loadClusters('/c', arrived, request)).toEqual({ data: unknown });
    expect(request).toHaveBeenCalledTimes(2);
  });

  test('первый ответ хороший или token отказал — повтора нет', async () => {
    const request = server(good);
    expect(await loadClusters('/c', arrived, request)).toEqual({ data: good });
    const failed = server(unknown);
    expect(await loadClusters('/c', Promise.resolve(down), failed)).toEqual({ data: unknown });
    expect([request.mock.calls.length, failed.mock.calls.length]).toEqual([1, 1]);
  });
});

describe('вердикт не зависит от переключателя «кто продаёт первым»', () => {
  const clusters = { data: { ...report(coins(1_000_000)), largestHolder: { address: '0xd9', tokens: coins(2_000_000), supplyPct: 0.2 } } };
  const x = { source: 'cluster', clusterId: 'g1' } as const;
  const choices = [['linked', x], ['holder', { source: 'holder' }], [0.2, { source: 'preset', supplyPct: 0.2 }]] as const;
  const answer = { returnedUsd: 960, queueUsd: 400, stamp: { source: 'Cetus Aggregator', at } };
  const base = { amountUsd: 1_000, x, data: answer };

  test('ответы получены: вердикт и причина одинаковы, цифры — выбранного источника', () => {
    const seen = choices.map(([outcome, source]) => {
      const stress = outcome === 'linked' ? undefined : { amountUsd: 1_000, x: source, data: { ...answer, queueUsd: 955 } };
      const m = model(state({ clusters, outcome, base, stress }));
      expect(sumOf(m, outcome)).toBe(stress ? 955 : 400);
      return m.verdict;
    });
    expect(seen[1]).toEqual(seen[0]);
    expect(seen[2]).toEqual(seen[0]);
    expect(seen[0]).not.toEqual(model(state({ clusters })).verdict);
  });

  test('ответа по группе нет — вердикт как до остановки; NaN не даёт solid', () => {
    const [outcome, source] = choices[2];
    const stress = { amountUsd: 1_000, x: source, data: { ...answer, returnedUsd: 500 } };
    const before = model(state({ clusters, outcome })).verdict;
    expect(model(state({ clusters, outcome, stress })).verdict).toEqual(before);
    expect(model(state({ clusters, outcome, stress, base: { amountUsd: 1_000, x, ...down } })).verdict).toEqual(before);
    const blank = { ...base, data: { ...answer, queueUsd: null } };
    expect(model(state({ clusters, outcome, base: blank })).verdict!.level).not.toBe('solid');
  });

  test('на сумму и группу — один лишний запрос', () => {
    const at1000 = { clusters, outcome: 0.2 as const, settled: 1_000 };
    const first = dueQuote(state(at1000))!;
    expect(first.x).toEqual(choices[2][1]);
    const second = dueQuote(state({ ...at1000, stress: first }))!;
    expect(second).toEqual({ amountUsd: 1_000, x });
    expect(dueQuote(state({ ...at1000, stress: first, base: second }))).toBeUndefined();
    // Переключились на группу: её ответ уже есть или в пути.
    expect(dueQuote(state({ ...at1000, outcome: 'linked', stress: first, base: second }))).toBeUndefined();
    // «You sell first» и «All» своих запросов не добавляют.
    expect(dueQuote(state({ ...at1000, outcome: 'all', base: second }))).toBeUndefined();
  });
});

describe('ответ и причины', () => {
  const answer = (part: Partial<ScreenState> = {}) => main(render(part));
  const unverified = (): TokenResponse => {
    const t = token();
    return { ...t, sellable: { ...t.sellable, status: 'unknown', detail: 'No test sale' } };
  };

  test('verdict unverified — не Safe, и сумму безопасной не называем', () => {
    expect(level(render({ amountUsd: 100 }))).toMatch(/^Safe\./);
    expect(text(render({ amountUsd: 100 }))).toContain('ice holds up to $928');
    expect(text(render({ amountUsd: 100 }))).toContain('Buy safely');
    for (const part of [{ token: { data: unverified() } }, { clusters: {} }, { clusters: down }, { token: down }]) {
      const markup = render({ amountUsd: 100, ...part });
      expect(level(markup)).toMatch(/^Thin ice\./);
      // «Safe amount not checked» на линейке безопасного не обещает.
      expect(text(markup).replace('Safe amount not checked', '')).not.toMatch(/Safe|Buy safely|ice holds up to/);
      expect(markup).not.toContain('ti-hatch-wide');
    }
    // Ещё считаем — пусто, проверить не удалось — «Safe amount not checked».
    const limit = (part: Partial<ScreenState>) => text(render({ amountUsd: 100, ...part }).match(/class="ti-ruler-ends">.*?<\/div>/)![0].replace(/^[^>]*>/, ''));
    expect(limit({ clusters: {} })).toBe('$100 $20,000');
    for (const part of [{ token: { data: unverified() } }, { clusters: down }, { token: down }]) expect(limit(part)).toBe('$100 Safe amount not checked $20,000');
  });

  test('«Safe» — только при solid; непришедшая проверка названа', () => {
    const clean = { clusters: { data: NONE } };
    expect(level(render({ ...clean, amountUsd: 100 }))).toMatch(/^Safe\./);
    for (const [part, why] of [
      [{ clusters: {}, amountUsd: 100 }, 'still checking linked wallets'],
      [{ ...clean, amountUsd: 2_000 }, 'Your sale'],       // своя потеря выше порога: сумма уже во фразе
    ] as const) {
      expect(model(state(part)).verdict!.level).toBe('cracking');
      expect(level(render(part))).toMatch(/^Thin ice\./);
      expect(level(render(part))).toContain(why);
    }
    // Кривой нет: на экране вердикта нет, а в модели он не зелёный.
    expect(model(state({ ...clean, curve: down, amountUsd: 100 })).verdict).toMatchObject({ level: 'cracking', reason: { checkId: 'exit', lossUsd: null } });
  });

  test('у «Safe.» есть причина, а с крупной долей создателя — и она; уровень от неё не меняется', () => {
    expect(level(render({ clusters: { data: NONE }, amountUsd: 100 }))).toMatch(/^Safe\. Your sale lowers the price by [\d.]+%, and the pool fee is 0\.25%\.$/);
    for (const [supplyPct, said] of [[54.435, '54.44%'], [CRACKING_CLUSTER_SUPPLY_PCT, '5%']] as const) {
      const part = safeDeep(supplyPct);
      expect(model(state(part)).verdict!.level).toBe('solid');
      // Условие — от доли создателя, а не от того, чей исход во фразе.
      for (const outcome of ['you', 'all', 1] as const) {
        expect(level(render({ ...part, outcome }))).toBe(`Safe if you sell first. The creator holds ${said} of supply.`);
      }
      expect(text(render(part))).toContain('Buy with limits');
      expect(text(render(part))).not.toContain('Buy safely');
    }
    const small = safeDeep(4.99);
    expect(model(state(small)).verdict!.level).toBe('solid');
    expect(level(render({ ...small, outcome: 'you' }))).toMatch(/^Safe\. Your sale lowers the price by [\d.]+%, and the pool fee is [\d.]+%\.$/);
    // Во фразе другой исход — причина всё равно есть.
    expect(level(render({ ...small, outcome: 1 }))).toMatch(/^Safe\. If price returns .*\.$/);
    expect(text(render(small))).toContain('Buy safely');
    // Вердикт не solid — причина прежняя, без доли создателя.
    expect(level(render({ clusters: { data: { ...report(coins(1_000_000), 'creator'), clusters: [{ ...report(coins(1_000_000), 'creator').clusters[0]!, supplyPct: 40 }] } } }))).not.toContain('The creator holds');
  });

  test('продажа создателя видна в исходах: он один — назван он, продавцов несколько — «All big sellers», проверка неполная — «Big sellers»', () => {
    const rows = (part: Partial<ScreenState>) => ways(render(part)).map(({ name, sum }) => `${name}: ${sum}`);
    expect(rows(safeDeep())).toContain('The creator sells 54.44%: under $33');
    expect(rows(safeDeep()).join()).not.toContain('All big sellers');
    expect(rows(safeDeep(4.99)).join()).not.toMatch(/creator sells|All big sellers/);
    // Сумма есть: то же имя во фразе и в «Worst case», а о непроверенной продаже вердикт молчит.
    const { clusters: [creator], ...rest } = report(coins(100_000), 'creator');
    const known = { amountUsd: 100, clusters: { data: { ...rest, clusters: [{ ...creator!, supplyPct: 40 }] } } };
    expect(rows(known)).toContain(`The creator sells 40%: ${usd(sumOf(model(state(known)), 'all')!)}`);
    expect(answer({ ...known, outcome: 'all' })).toContain(' and the creator sells their 40% of supply first.');
    expect(answer({ ...known, ...scarce(), outcome: 'you' })).toMatch(/Worst case \$\d+ if the creator sells their 40% of supply first/);
    expect(level(render(known))).toBe('Safe if you sell first. The creator holds 40% of supply.');
    // Рядом есть другой продавец.
    const holder = { address: '0xbig', tokens: coins(1_000), supplyPct: 0.4 };
    expect(rows({ ...known, clusters: { data: { ...known.clusters.data, largestHolder: holder } } }).join()).toMatch(/All big sellers sell 40\.4%/);
    expect(rows(deep)).toContain('Big sellers sell: under $33');
  });

  test('продать нельзя или нет рынка — No way out и что делать; купить не предлагаем', () => {
    for (const part of [trap(), { curve: noMarket }]) {
      const markup = render(part);
      expect(level(markup)).toMatch(/^No way out\./);
      expect(text(markup)).toContain('What to do Don’t buy it.');
      expect(text(markup)).not.toMatch(/ice holds up to|Fix this trade|Buy safely/);
      expect(ways(markup)).toEqual([]);
    }
    expect(text(render(trap()))).toContain('no amount is safe here');
  });

  test('продать нельзя — главная сумма $0, как на карточке; сумм выхода на экране нет', () => {
    expect(answer(trap())).toContain('$0 back −100% because sales are blocked.');
    expect(answer(trap())).not.toMatch(/worst case|sells? first|break even/i);
    // Причину назвала фраза: у вердикта остаётся слово.
    expect(level(render(trap()))).toBe('No way out.');
    const m = model(state(trap()));
    expect(m.answer).toMatchObject({ sumUsd: 0, shown: undefined });
    const seen = text(render(trap()));
    for (const o of model(state()).outcomes) expect(seen).not.toContain(usd(o.usd!));
    expect(seen).toContain('you can’t sell');
    // Покупку того, что не продать, не предлагаем — и панель, открытую до ответа о продаваемости, убираем.
    expect(text(render())).toContain('Fix this trade');
    const opened = text(render({ ...trap(), fixUsd: 1000 }));
    expect(opened).not.toMatch(/Fix this trade|If it goes wrong|\$[\d,.]+ at risk|Connect wallet/);
    expect(text(render({ fixUsd: 1000 }))).toContain('If it goes wrong');
  });

  test('главная сумма — за linked, worst case назван; выбран худший — так и написано', () => {
    const m = model(state());
    expect(m.answer.shown).toBe('linked');
    expect(m.answer.sumUsd).toBe(sumOf(m, 'linked'));
    expect(answer(scarce())).toContain('This is the worst case');
    const you = answer({ ...scarce(), outcome: 'you' });
    expect(model(state({ outcome: 'you' })).answer.sumUsd).toBe(sumOf(m, 'you'));
    expect(you).toContain(`Worst case ${usd(sumOf(m, 'linked')!)} if linked wallets sell their 0.8% of supply first`);
    // Выбор исхода уровень не меняет; без группы исход один.
    expect(model(state({ outcome: 'you' })).verdict).toEqual(m.verdict);
    expect(model(state({ clusters: { data: NONE }, outcome: 'linked' })).answer.shown).toBe('you');
    // Пока кластеры считаются, «worst case» не пишем.
    expect(answer({ clusters: {} })).not.toMatch(/worst case/i);
  });

  test('суммы после округления равны — второй раз ту же сумму худшей не называем', () => {
    const x = { source: 'cluster', clusterId: 'g1' } as const;
    const quoted = (returnedUsd: number, queueUsd: number) =>
      answer({ ...scarce(), outcome: 'you', base: { amountUsd: 1_000, x, data: { returnedUsd, queueUsd, stamp: curve.stamp } } });
    expect(quoted(900.3, 899.8)).toContain('This is the worst case');
    expect(quoted(900.3, 899.8)).not.toContain('Worst case $');
    expect(quoted(704, 264)).toContain('Worst case $264');
  });

  test('опасные права — причина вердикта и зачёркнутая строка, а не только цвет', () => {
    const markup = render({ token: { data: token('danger') } });
    expect(level(markup)).toMatch(/^Danger\. Mint rights: /);
    expect(text(fact(markup, 'Contract'))).toContain('can mint more');
    expect(fact(markup, 'Contract')).not.toContain('ti-tick');
    expect(text(markup)).toContain('no amount is safe here');
    // Выпуск — событие этой монеты; у монеты без прав его нет.
    expect(ways(markup).map((o) => o.name)).toContain('The creator mints 1%');
    expect(ways(render()).map((o) => o.name)).not.toContain('The creator mints 1%');
  });

  test('предел линейки: 0 — такой суммы нет, null — не проверено', () => {
    const limit = (part: Partial<ScreenState>) => model(state(part)).safeUpTo;
    expect(limit({ amountUsd: 100, clusters: { data: NONE } })).toBe(curve.iceHoldsUsd);
    // Очередь за группой ломает лёд внутри предела: предел — только при продаже первым.
    const queued = { amountUsd: 300, clusters: { data: report(coins(16_000_000)) }, wider: { data: curve } };
    expect(model(state(queued)).verdict!.level).not.toBe('solid');
    expect(limit(queued)).toBe(curve.iceHoldsUsd);
    // Вход у 24h high — не очередь: продажа первым не спасает, и с очередью за группой тоже.
    const t = token();
    t.liquidity.entry.check = { ...t.liquidity.entry.check, status: 'warn' };
    for (const part of [{ amountUsd: 100, clusters: { data: NONE } }, queued, { amountUsd: 2_000 }]) {
      expect(limit({ ...part, token: { data: t } })).toBe(0);
      expect(text(render({ ...part, token: { data: t } }))).toContain('no amount is safe here');
    }
    // Точная котировка отказала: это не «безопасной суммы нет».
    const x = { source: 'cluster', clusterId: 'g1' } as const;
    expect(limit({ amountUsd: 300, stress: { amountUsd: 300, x, data: { returnedUsd: null, queueUsd: null, stamp: curve.stamp } } })).toBe(curve.iceHoldsUsd);
    expect(limit({ curve: { data: { ...curve, iceHoldsUsd: null } } })).toBe(0);
    expect(limit({ curve: {} })).toBeUndefined();
    expect(limit({ curve: down })).toBeNull();
    expect(limit(trap())).toBe(0);
  });
});

describe('события мира в списке исходов', () => {
  /** Нажать строку исхода: свой выбор живёт внутри экрана, поэтому берём обработчик из дерева. */
  const press = (part: Partial<ScreenState>, id: OutcomeId | string) => {
    const onOutcome = vi.fn();
    const list = elements(() => TokenView({ ...handlers, state: state(part), onOutcome })).find((e) => e.type === ScenarioList)!;
    (list.props.onChange as unknown as (id: OutcomeId | string) => void)(id);
    return onOutcome;
  };

  test('готовый исход уходит наружу, событие мира — нет: ему не нужны ни котировка, ни запрос', () => {
    expect(press({}, 'you')).toHaveBeenCalledExactlyOnceWith('you');
    expect(press({}, 1)).toHaveBeenCalledExactlyOnceWith(1);
  });

  test('SUI падает — та же продажа, но выручка меньше на долю падения', () => {
    const list = ways(render());
    const you = model(state()).ownUsd!;
    expect(list.at(-1)).toEqual({ name: 'SUI falls 10%', sum: usd(you * 0.9), on: false });
  });

  test('готовый исход — набор событий; события делят время до твоей продажи поровну', () => {
    const data = { ...report(coins(1_000_000)), largestHolder: { address: '0xa', tokens: coins(500_000), supplyPct: 0.05 } };
    const m = model(state({ clusters: { data } }));
    const all = screenEvents(token(), m);
    expect(all.map((e) => e.id)).toEqual(['g1', 'holder', 'sui', 'supply-0.2', 'supply-0.5', 'supply-1', 'blocked']);
    const of = (id: OutcomeId) => eventsOf(id, all, m.base);
    expect([of('you'), of('linked'), of('holder'), of('all'), of(1)]).toEqual([[], ['g1'], ['holder'], ['g1', 'holder'], ['supply-1']]);
    expect(inTurn([], lastStep)).toEqual({});
    expect(Object.values(inTurn(['a'], lastStep))).toEqual([6]);
    const steps = Object.values(inTurn(['a', 'b', 'c'], lastStep));
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(Math.max(...steps)).toBeLessThan(lastStep);
  });
});

describe('полоса «Checked … ago»', () => {
  test('цены старше десяти минут — возраст и «Check again» вместо покупки', () => {
    expect(text(render())).not.toContain('Check again');
    const seen = text(render({}, { ageMs: 12.5 * 60_000 }));
    expect(seen).toContain('Checked 12 minutes ago.');
    expect(seen).toContain('Check again');
    expect(seen).not.toContain('Fix this trade');
    // Цифры остаются на месте: устарели, но не исчезли.
    expect(seen).toContain('$934 back');
  });
});

describe('режим «Holding»', () => {
  const Q = 500_000;
  /** Выбор «Buying or holding» из фразы: он передан ей заголовком. */
  const pick = (part: Partial<ScreenState>, onHolding: (tokens: number | undefined) => void) => {
    const phrase = elements(() => TokenView({ ...handlers, state: state(part), onHolding })).find((e) => e.type === Verdict)!;
    return elements(() => phrase.props.title as ReactNode).find((e) => e.type === Pick)?.props.onChange as unknown as ((id: string) => void) | undefined;
  };
  const quote = { returnedUsd: 1, queueUsd: 1, stamp: { source: 'router', at } };
  const asked = { amountUsd: 1_000, x: { source: 'cluster', clusterId: 'g1' } as QueueSource, data: quote as never };

  test('сумма — sell(c, Q), очередь — S(X + Q) − S(X); котировки покупки не берём и не просим', () => {
    const part = { holding: Q, settled: 1_000, base: asked, stress: asked };
    const m = model(state(part));
    expect(sumOf(m, 'you')).toBe(sell(curve, Q));
    expect(sumOf(m, 'linked')).toBe(sell(curve, 1_000_000 + Q)! - sell(curve, 1_000_000)!);
    expect(m.answer.sumUsd).toBe(sumOf(m, 'linked'));
    expect(dueQuote(state({ holding: Q, settled: 1_000 }))).toBeUndefined();
    expect(reopened(state(part), 1_000).holding).toBeUndefined();
  });

  test('тонкий пул: потеря от середины между ценой покупки и продажи, а не от цены первой продажи (A-46)', () => {
    // x·y=k, по $300 с каждой стороны, без комиссии; цена середины — $1 за монету.
    const thin = {
      ...curve, feePct: 0,
      buy: [50, 300, 2_000].map((usd) => ({ usd, tokens: (300 * usd) / (300 + usd) })),
      sell: [50, 150, 300, 2_000].map((tokens) => ({ tokens, usd: (300 * tokens) / (300 + tokens) })),
    };
    const part = { curve: { data: thin }, clusters: { data: NONE } };
    const held = model(state({ ...part, holding: 50 }));
    expect(held.amountUsd).toBeCloseTo(50);
    expect(1 - held.answer.sumUsd! / held.amountUsd!).toBeCloseTo(1 / 7); // около 13–14%
    expect(held.verdict!.level).not.toBe('solid');
    // «Buying»: сумма и возврат — прежние.
    const bought = model(state({ ...part, amountUsd: 300 }));
    expect(bought.amountUsd).toBe(300);
    expect(bought.answer.sumUsd).toBeCloseTo(100);                  // купил 150 монет и продал их же: S(150)
    expect(held.verdict!.reason.text).toContain('If you sell now, you lose $7 of your $50');
    // Меньше доллара — с центами и в причине, и во фразе: «$0 of your $0» читалось бы как «терять нечего».
    const dust = { ...part, holding: 0.5 };
    expect(model(state(dust)).verdict!.reason.text).toBe('If you sell now, you lose $0.07 of your $0.50');
    expect(main(render(dust))).toContain('LOFI worth $0.50');
    // Ответа ещё нет: сумму пишет не вердикт, а поле, где её правят.
    expect(main(render({ ...dust, token: {} }))).toContain('LOFI worth $0.50 reading the pool');
  });

  test('на экране нет покупки: ни шага You buy, ни плана, ни ползунка', () => {
    const markup = render({ holding: Q });
    expect(main(markup)).toContain('LOFI worth $');
    expect(main(markup)).toContain('if linked wallets sell their 0.8% of supply first.');
    expect(markup).toContain('selected="">Holding<');
    for (const gone of ['you buy', 'price returns', 'Fix this trade', 'type="range"', 'before you bought', '>Share<',
      'break even', '>Simulation<', 'aria-label="Explanation"', 'aria-label="Order"']) expect(markup).not.toContain(gone);
  });

  test('цены нет: «Check again» ещё в пути, отказ, нет рынка — «$0» на экране не бывает', () => {
    const noMarket = { error: { code: 'NO_MARKET', message: 'No market for this coin' } } as const;
    const phrase = (part: Partial<ScreenState>) => {
      const markup = render({ holding: Q, ...part });
      expect(markup).not.toMatch(/NaN|Infinity/);
      return { said: main(markup), all: text(markup) };
    };
    const zero = /\$0(?![\d.])/;
    // Сразу после «Check again» пусто всё; потом права пришли, а кривая ещё едет.
    for (const [part, waiting] of [[{ curve: {}, token: {}, clusters: {} }, 'reading the pool'], [{ curve: {} }, 'selling it on paper']] as const) {
      const { said, all } = phrase(part);
      expect(said).toContain(`LOFI ${waiting}`);
      expect(said).not.toMatch(/worth|Not checked/);
      expect(all).not.toMatch(zero);
    }
    const failed = phrase({ curve: down });
    expect(failed.said).toMatch(/LOFI worth Not checked the pool didn’t answer .*Try again/);
    expect(failed.all).not.toMatch(zero);
    const gone = phrase({ curve: noMarket });
    expect(gone.said).toContain('LOFI no exit market No market for this coin');
    expect(gone.all).not.toMatch(zero);
    // Продажи закрыты: ноль — это сколько вернётся, а цена монет всё равно неизвестна.
    const t = token();
    const blocked = phrase({ curve: down, token: { data: { ...t, sellable: { ...t.sellable, status: 'danger' } } } });
    expect(blocked.said).toContain('LOFI worth Not checked $0 back Sales are blocked.');
    // Цена вернулась — сумма снова на месте.
    expect(phrase({}).said).toMatch(/LOFI worth \$[1-9]/);
  });

  test('цены нет: раскрытая строка Holders тоже без «$0»', () => {
    const s = state({ holding: Q, curve: down });
    const seen = text(html(<Holders coinType={LOFI} state={s} m={model(s)} shown={[]} onToggle={noop} />));
    expect(seen).toContain('Out of your coins, if only this one sells first.');
    expect(seen).not.toContain('$0');
  });

  test('монет меньше чем на доллар: Holders и имя суммы для чтения с экрана — с центами, как фраза', () => {
    const s = state({ holding: 0.3 / model(state()).paperUsd(1)! });
    expect(text(html(<Holders coinType={LOFI} state={s} m={model(s)} shown={[]} onToggle={noop} />))).toContain('Out of your $0.30, if only this one sells first.');
    expect(render({ holding: s.holding })).toContain('aria-label="Amount, $0.30. Change"');
  });

  test('сумма на руках правится: другая цена — другое число монет', () => {
    const onHolding = vi.fn();
    const m = model(state({ holding: Q }));
    const phrase = elements(() => TokenView({ ...handlers, state: state({ holding: Q }), onHolding })).find((e) => e.type === Verdict)!;
    (phrase.props as unknown as { onAmount: (amountUsd: number) => void }).onAmount(m.amountUsd! * 2);
    expect(onHolding.mock.calls[0]![0]).toBeCloseTo(Q * 2);
  });

  test('переключение на $20,000: монеты на руках не выходят за верх сетки', () => {
    // Та же кривая в другом масштабе монет: округление buy($20,000) вверх уводит сумму за сетку.
    const k = 1.2783527;
    const scaled = { ...curve, buy: curve.buy.map((p) => ({ ...p, tokens: p.tokens * k })), sell: curve.sell.map((p) => ({ ...p, tokens: p.tokens * k })) };
    const group = Math.floor(scaled.sell.at(-1)!.tokens - scaled.buy.at(-1)!.tokens); // самая большая группа, под которую снята сетка
    const part = { curve: { data: scaled }, clusters: { data: report(coins(group)) }, amountUsd: 20_000 };
    const onHolding = vi.fn();
    pick(part, onHolding)!('holding');
    const m = model(state({ ...part, holding: onHolding.mock.calls[0]![0] as number }));
    expect(sumOf(m, 'you')).not.toBeNull();
    expect(sumOf(m, 'linked')).not.toBeNull();
  });

  test('Buying ↔ Holding — выбор в самой фразе; без цен — просто слово', () => {
    expect(render()).toMatch(/<select aria-label="Buying or holding">/);
    expect(render({ curve: down })).not.toContain('aria-label="Buying or holding"');
    expect(main(render({ curve: down }))).toMatch(/^Buying LOFI/);
    // Место под треугольник занято до выбора: ответ не переносит заголовок на вторую строку.
    const printed = (part: Partial<ScreenState>) => render({ ...deep, ...part }).match(/<h1.*?<br\/>/)![0]
      .replace(/ style="[^"]*"|<select.*?<\/select>|<\/?span[^>]*>/g, '').replace(/^<h1[^>]*>/, '');
    expect(printed({ curve: {}, wider: undefined })).toBe(printed({}));
    expect(printed({}).match(/<svg/g)).toHaveLength(2);
    const onHolding = vi.fn();
    pick({ holding: Q }, onHolding)!('buying');
    expect(onHolding).toHaveBeenCalledExactlyOnceWith(undefined);
  });
});

describe('приговор — вместе с фразой', () => {
  const VERDICT = /What to do|Don’t buy it|No way out|no amount is safe here/;

  test('кривая ещё едет: справа то же, что при любой загрузке, приговора нет нигде', () => {
    for (const part of [{ ...trap(), curve: {} }, { token: { data: token('danger') }, curve: {} }]) {
      const markup = render(part);
      expect(main(markup)).toContain('selling it on paper');
      expect(text(markup)).not.toMatch(VERDICT);
      expect(markup).not.toContain(', No way out"');       // и линейка вслух — тоже
      expect(ways(markup).slice(0, 4)).toEqual(ways(render({ curve: {} })));
    }
  });

  test('продать нельзя, а фразы ещё нет: свой сценарий не открыть; фраза готова — «What to do» вместо исходов', () => {
    const own = (markup: string) => markup.match(/<button[^>]*own-open[^>]*>/)?.[0];
    expect(own(render({ ...trap(), curve: {} }))).toContain('disabled=""');
    expect(own(render())).not.toContain('disabled=""');
    const ready = render(trap());
    expect(own(ready)).toBeUndefined();
    for (const said of ['No way out.', 'What to do Don’t buy it. Sales don’t go through', 'no amount is safe here']) expect(text(ready)).toContain(said);
  });
});

describe('«почему» рядом с главной суммой', () => {
  const why = (part: Partial<ScreenState>) => level(render({ ...lofi, ...part }));

  test('LOFI на $2,000: доля, цена этих монет и сколько продаж пул выдерживает — на настоящих данных', () => {
    expect(main(render(lofi))).toContain('$19 back');
    expect(why({})).toBe('Danger. 390 linked wallets hold 6.69% of supply, $328K on paper. Selling about $7.1K drops the price 20%.');
    // «On paper» — монеты по цене пула, как у кошелька, а глубина — та же, что в строке Pool.
    const { token: { data: t }, curve: { data: c }, clusters: { data: found } } = lofi as Required<ScreenState>;
    const mid = Math.sqrt((c!.sell[0]!.usd / c!.sell[0]!.tokens) * (c!.buy[0]!.usd / c!.buy[0]!.tokens));
    expect(model(state(lofi)).groupPaperUsd).toBeCloseTo(mid * Number(found!.clusters[0]!.tokens) / 10 ** t!.rights.token.decimals!, 0);
    expect(text(fact(render(lofi), 'Pool'))).toContain('about $7.1K sold drops it 20%');
  });

  test('нет одной из цифр — нет её фразы: ни нуля, ни прочерка', () => {
    const only = (data: CurveResponse) => ({ curve: { data }, wider: { data } });
    // Цены покупки нет — нет и середины, по которой монеты стоят на бумаге.
    const oneSided = { ...lofi, ...only({ ...lofi.curve!.data!, buy: [] }), holding: 400_000 };
    expect(model(state(oneSided)).groupPaperUsd).toBeNull();
    expect(text(render(oneSided))).not.toMatch(/on paper|\$0/);
    // Падение на 20% глубже измеренного: сколько для него продать — неизвестно.
    const x = { source: 'cluster', clusterId: 'g1' } as const;
    const shallow = { ...only({ ...curve, sell: curve.sell.filter((p) => p.usd < 3_000) }), stress: { amountUsd: 1_000, x, data: { returnedUsd: 960, queueUsd: 400, stamp: curve.stamp } } };
    expect(level(render(shallow))).toMatch(/^Danger\. 3 linked wallets hold 0\.8% of supply, \$[\d.]+K on paper\.$/);
  });
});

describe('под исходами — почему «Not checked»', () => {
  const under = (part: Partial<ScreenState>) => text(render(part).split('aria-label="Outcomes"')[1]!.match(/<p class="fine outs-why">.*?<\/p>/)?.[0] ?? '');

  test('DEEP: без суммы одна группа, которую не нашли; причина названа один раз, и «Try again»; ниже и во фразе её нет', () => {
    expect(ways(render(deep)).filter((o) => o.sum === 'Not checked').map((o) => o.name)).toEqual(['Linked wallets sell first']);
    expect(under(deep)).toBe('Not all wallets were checked. Try again');
    expect(text(render(deep)).split('Not all wallets were checked')).toHaveLength(2);
    expect(render(deep).match(/>Try again</g)).toHaveLength(1);
  });

  test('блок той же высоты до ответа и после: место внизу — под шесть исходов, любые две причины с кнопкой и обе ссылки, и лишней строки нет; трёх причин не перечисляем', () => {
    const css = readFileSync('components/ink/screens.css', 'utf8');
    const rules = [...css.matchAll(/^(?:@media (.*?) \{ )?main > \.check > \.outs:has\(\.ti-scenarios\) \{ min-height: calc\(6 \* var\(--row\) \+ (\d+)px \+ (\d)lh\);/gm)].map(([, media = '', px, count]) => ({
      px: Number(px),
      count: Number(count) - 2,   // по строке — у двух ссылок
      on: (screen: number) => onScreen(media, screen),
    }));
    expect(rules).toHaveLength(2);
    // Отступы причин (`.fine`, --space-2) и двух ссылок — ровно те, что в запасе; своей высоты у списка и причин нет, иначе дыра вернётся между ними.
    const margin = (rule: string) => Number(css.match(new RegExp(`^${rule} \\{[^}]*margin-top: (\\d+)px`, 'm'))![1]);
    for (const { px } of rules) expect(px).toBe(Number(readFileSync('components/ink/tokens.css', 'utf8').match(/--space-2: (\d+)px/)![1]) + margin('\\.own-open') + margin('\\.own-open \\+ \\.map-open'));
    expect(css).not.toMatch(/(\.ti-scenarios|\.outs-why) \{[^}]*min-height/);
    // Кнопка — одно слово: внутри неё строка не рвётся.
    const button = (line: string) => print(line.replace('_', ' '));
    const holder = { address: '0xbig', tokens: coins(500_000), supplyPct: 0.4 };
    const group = report(coins(1_000_000)), unknown = { ...group.check, status: 'unknown' as const };
    const found = [group, { ...group, largestHolder: holder }, { ...group, check: unknown }, { ...report('0'), check: unknown, largestHolder: holder }, { ...NONE, largestHolder: holder }].map((data) => ({ data }));
    const t = token();
    const noSupply = { ...t, rights: { ...t.rights, token: { ...t.rights.token, supply: null } } };
    const seen = new Set([deep, ...[...found, down].flatMap((clusters) => [{ data: t }, { data: noDecimals() }, { data: noSupply }, down].flatMap((token) =>
      [curve, { ...curve, sell: curve.sell.filter((p) => p.usd < 3_000) }].flatMap((data) => [undefined, null].flatMap((queueUsd) => {
        const part = { clusters, token, curve: { data }, wider: { data }, outcome: 'you' as const };
        const { base: x } = model(state(part));
        return { ...part, ...(queueUsd === null && { base: { amountUsd: 1_000, x, data: { returnedUsd: 960, queueUsd, stamp: curve.stamp } } }) };
      }))))].map(under));
    const three = 'Not enough data for these. Try again';
    expect([...seen]).toEqual(expect.arrayContaining([three, '', 'Not all wallets were checked. The exact quote could not price this sale. Try again']));
    for (let screen = 320; screen <= 1440; screen++) {
      const width = screen > 1100 ? 340 : screen > 860 ? 300 : screen - 40;
      const tallest = Math.max(...[...seen].map((said) => lines(said.replace('Try again', 'Try_again'), 16, width, button)));
      const held = rules.filter(({ on }) => on(screen)).at(-1)!.count;
      expect([screen, tallest <= held, screen > 600 && screen <= 860 ? true : tallest === held]).toEqual([screen, true, true]);
    }
  });

  test('причина общая — она и названа; «Try again» — только когда повтор может помочь', () => {
    expect(under({ clusters: down })).toBe('Wallets were not checked. Try again');
    expect(under({ token: down, outcome: 'you' })).toBe('The coin was not checked. Try again');
    expect(under({ token: { data: noDecimals() }, outcome: 'you' })).toBe('Token decimals are unknown.');
    // Продажа крупнее сетки причины не требует: у неё есть сумма сверху.
    expect(under({ clusters: { data: report(coins(90_000_000)) }, wider: down, outcome: 'you' })).toBe('');
    // Каждая причина с кнопкой — в одну строку и на телефоне в 360 px.
    const { clusters: [group], ...all } = report(coins(1_000_000));
    const partial = { ...all, check: { ...all.check, status: 'unknown' as const }, clusters: [group!] };
    const seen = [{ clusters: down }, { token: down }, { token: { data: noDecimals() }, outcome: 'you' as const }, { clusters: { data: { ...partial, clusters: [] } }, outcome: 'you' as const }].map(under);
    expect(seen.at(-1)).toBe('Not all wallets were checked. Try again');
    for (const said of seen) expect([said, lines(said, 16, 320)]).toEqual([said, 1]);
    // Не посчитан сам выбранный исход: почему — уже во фразе, второй раз не пишем.
    const unsold = { holding: 1_000, curve: { data: { ...curve, sell: [] } } };
    expect(main(render(unsold))).toContain('outside the measured range');
  });

  test('всё посчитано, ещё считается или пул не ответил — ни слов, ни пустой строки под них', () => {
    for (const part of [{}, { curve: {} }, { curve: down }]) {
      expect(under(part)).toBe('');
      expect(render(part)).not.toContain('outs-why');
    }
  });

  test('ссылки под исходами: до ответа их не видно, строки над ними ещё придут; ответ есть или его не будет — видны', () => {
    const links = (part: Partial<ScreenState>) => [...render(part).matchAll(/<(?:a|button)[^>]*(?:own|map)-open"[^>]*>/g)].map(([tag]) => tag.includes('visibility:hidden'));
    for (const part of [{ token: {} }, { clusters: {} }, { curve: {} }]) expect([part, new Set(links(part))]).toEqual([part, new Set([true])]);
    expect(links({ curve: {} })).toHaveLength(2);
    expect([links({}), links(deep), links({ clusters: down })]).toEqual([[false, false], [false, false], [false]]);
  });

  test('«Try again» спрашивает источники заново', () => {
    const onRetry = vi.fn();
    elements(() => TokenView({ ...handlers, state: state(deep), onRetry })).find((e) => (e.props.children as unknown) === 'Try again')!.props.onClick!({} as never);
    expect(onRetry).toHaveBeenCalledOnce();
  });
});

test('на графике и у «Worst case» группа — linked wallets', () => {
  const markup = render(lofi);
  expect(text(markup)).toContain('Show the 390 linked wallets');
  // Без «linked» группу не называет ни одно место, и кнопка на карту тоже.
  expect(text(markup)).not.toMatch(/390 (?!linked)\w+/);
});

test('отступы: «Explanation» не прижат к фактам, ссылки под исходами не перекрывают зоны нажатия', () => {
  const css = readFileSync('components/ink/screens.css', 'utf8');
  expect(css).toMatch(/\.explained \{[^}]*margin-top: var\(--space-4\)/);
  expect(css).toMatch(/\.own-open \+ \.map-open \{[^}]*margin-top: 24px/);
  // Под «Share» и под «Explanation» отступ не складывается со вторым таким же: там уже пустая строка карточки и отступ низа страницы.
  expect(css).toMatch(/^ {2}\.wide:not\(\[hidden\]\):has\(> \.tools\) \+ \.facts \{ margin-top: var\(--space-3\); \}$/m);
  expect(css).toMatch(/\.explained \{[^}]*padding-bottom: 0;/);
  // Последней строкой фразы не остаётся одно слово.
  expect(readFileSync('components/ink/tokens.css', 'utf8')).toMatch(/^\.print-lead \{.*text-wrap: pretty;/m);
});
