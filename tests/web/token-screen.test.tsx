import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import { load, loadClusters } from '../../components/load';
import { dueQuote, model, reopened, type ScreenState } from '../../components/token-screen/model';
import { TokenView } from '../../components/token-screen/view';
import { curve, LOFI, simulation, token } from '../../e2e/mocks';
import type { ClusterReport, QueueSource, TokenResponse } from '../../src/contracts';
import { text } from './text';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));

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
const render = (part: Partial<ScreenState> = {}) =>
  html(<TokenView coinType={LOFI} state={state(part)} onAmount={() => {}} onSettled={() => {}} onSource={() => {}} onCheck={() => {}} onFix={() => {}} onShare={() => {}} onExplain={() => {}} />);
const down = { error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Data source is unavailable' } } as const;
const noDecimals = (): TokenResponse => {
  const t = token();
  return { ...t, rights: { ...t.rights, token: { ...t.rights.token, decimals: null, supply: null } } };
};

test('порядок блоков §12', () => {
  const markup = render();
  const order = ['aria-label="Verdict"', 'aria-label="Your exit"', 'aria-label="Your amount"',
    'Fix this trade', '>Share<', 'aria-label="Live simulation"', 'aria-label="Wallet graph"', 'aria-label="Linked wallets"', 'aria-label="Token rights"',
    'aria-label="Pools"', 'aria-label="Entry timing"', 'aria-label="Explanation"'].map((part) => markup.indexOf(part));
  expect(order).not.toContain(-1);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  // Строка поиска — в верхней панели страницы, не на самом экране.
  expect(markup).not.toContain('role="search"');
  // Открыт по ссылке: обещаний нет.
  expect(markup).not.toContain('Claims in the post');
});

describe('«Fix this trade»', () => {
  const block = (markup: string) => text(markup.match(/<section[^>]*aria-label="Fix this trade">.*?<\/section>/)?.[0] ?? '');

  test('кнопка открывает блок; сумма — та, на которой открыли или остановили', () => {
    expect(block(render())).toBe('');
    expect(render()).toMatch(/aria-expanded="false"[^>]*>Fix this trade</);
    const seen = block(render({ fixUsd: 500, amountUsd: 3_000 }));
    expect(seen).toContain('Your $500 fits');
    expect(seen).toContain('Connect wallet');
  });

  test('отказ маршрута показан причиной; нет рынка — unknown; пока грузится — скелет', () => {
    expect(block(render({ fixUsd: 500, curve: down }))).toContain('Source error Data source is unavailable');
    const noMarket = { error: { code: 'NO_MARKET', message: 'No market for this coin' } } as const;
    expect(block(render({ fixUsd: 500, curve: noMarket }))).toContain('Unknown No market for this coin');
    expect(block(render({ fixUsd: 500, curve: {} }))).toContain('Loading trade plan');
  });
});

test('пост с суммой открытия возвращает на неё ползунок, план и объяснение', () => {
  const moved = state({ amountUsd: 900, settled: 900, fixUsd: 900, explainUsd: 900, explain: { amountUsd: 500 } });
  const back = reopened(moved, 500);
  expect(back).toMatchObject({ amountUsd: 500, fixUsd: 500 });
  expect(back.explainUsd).toBeUndefined();
  expect(back.settled).toBeUndefined();
  expect(text(render(back))).not.toContain('Explain this amount');
  // Ползунок не двигали: ждущая котировка остаётся; закрытый план не открывается.
  const same = reopened(state({ amountUsd: 500, settled: 500 }), 500);
  expect(same.settled).toBe(500);
  expect(same.fixUsd).toBeUndefined();
});

test('кластеры ещё грузятся: цифры и предварительный вердикт уже есть', () => {
  const seen = text(render({ clusters: {} }));
  expect(seen).toContain('Ice holds up to $928');
  expect(seen).toContain('You keep if price returns $967');
  expect(seen).toContain('Preliminary verdict: still checking linked wallets.');
  expect(seen).toContain('Loading exit queue');
});

describe('отказ одного маршрута не ломает остальные', () => {
  test('token', () => {
    const seen = text(render({ token: down, amountUsd: 100 }));
    expect(seen).toContain('Ice holds up to $928');
    expect(seen).toContain('Could not verify mint rights');
    expect(seen).toContain('Linked group 1');
  });
  test('curve', () => {
    const seen = text(render({ curve: down }));
    expect(seen).toContain('Source error Data source is unavailable');
    expect(seen).toContain('No one can mint more');
    expect(seen).toContain('Linked group 1');
  });
  test('clusters: вердикт не «ещё считаем»', () => {
    const seen = text(render({ clusters: down, amountUsd: 100 }));
    expect(seen).toContain('Ice holds up to $928');
    expect(seen).toContain('Could not check linked wallets');
    expect(seen).not.toContain('still checking');
  });
  test('рынка нет — unknown, а не ошибка источника', () => {
    const seen = text(render({ curve: { error: { code: 'NO_MARKET', message: 'No market for this coin' } } }));
    expect(seen).toContain('Unknown No market for this coin');
    expect(seen).not.toContain('Source error');
  });
});

test('симуляция рядом с кривой того же пула, чекпоинт, источник и время', () => {
  const x = { source: 'cluster', clusterId: 'g1' } as const;
  const markup = render({ proof: { amountUsd: 1_000, x, data: { ...simulation, at } } });
  const seen = text(markup.match(/aria-label="Live simulation">.*?<\/section>/)?.[0] ?? '');
  expect(seen).toContain('Simulation: $967.70');
  expect(seen).toContain('Curve of the same pool: $967.74');
  expect(seen).toContain('Checkpoint 191,234,567');
  expect(seen).toContain('Sui GraphQL simulation · 2026-12-22 12:00 UTC');
  // Для другой суммы старый результат не показываем.
  expect(render({ amountUsd: 2_000, proof: { amountUsd: 1_000, x, data: { ...simulation, at } } })).not.toContain('$967.70');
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
    const seen = text(render(big));
    expect(seen).toContain('Value: loading…');
    expect(seen).toContain('Loading exit queue');
    expect(seen).not.toContain('outside the measured range');

    const wider = { ...curve, sell: [...curve.sell, { tokens: top * 4, usd: 55_000 }] };
    const after = model(state({ ...big, wider: { data: wider } }));
    expect(after.report!.clusters[0]!.valueUsd).not.toBeNull();
    expect(after.exit!.queueUsd).not.toBeNull();
  });

  test('и после повторной за сеткой, или повтор отказал — unknown', () => {
    const big = { clusters: { data: report(coins(Math.ceil(top) * 2)) }, wider: down };
    expect(text(render(big))).toContain('Value: unknown');
  });

  test('decimals === null: ничего не делим', () => {
    const m = model(state({ token: { data: noDecimals() } }));
    expect(m.report!.clusters[0]!.valueUsd).toBeNull();
    expect(m.exit!.queueUsd).toBeNull();
    expect(text(render({ token: { data: noDecimals() } }))).toContain('Token decimals are unknown');
  });
});

describe('источник очереди (A-26)', () => {
  test('linked-групп нет: крупнейший держатель, без него — 0.2%', () => {
    const holder = { ...NONE, largestHolder: { address: '0xa', tokens: coins(500_000), supplyPct: 0.05 } };
    expect(model(state({ clusters: { data: holder } })).source).toEqual({ source: 'holder' });
    expect(model(state({ clusters: { data: NONE } })).source).toEqual({ source: 'preset', supplyPct: 0.2 });
    const seen = text(render({ clusters: { data: NONE } }));
    expect(seen).toContain('No linked wallets found. Hypothetical: assumes 0.2% of supply');
  });

  test('группа создателя — не linked; выбор пользователя сохраняется', () => {
    expect(model(state({ clusters: { data: report(coins(1), 'creator') } })).source.source).toBe('preset');
    const choice = { source: 'preset', supplyPct: 1 } as const;
    expect(model(state({ choice })).source).toEqual(choice);
  });
});

test('точная очередь из /api/stress идёт в ползунок только для своей суммы и группы', () => {
  const x = { source: 'cluster', clusterId: 'g1' } as const;
  const stress = { amountUsd: 1_000, x, data: { returnedUsd: 960, queueUsd: 400, stamp: { source: 'Cetus Aggregator', at } } };
  const m = model(state({ stress }));
  expect(m.slider).toMatchObject({ quoted: true, returnedUsd: 960, stamp: stress.data.stamp, verdict: m.verdict });
  // Ползунок и вердикт берут ту же точную сумму, что и цифра (A-38).
  const calm = { ...stress, data: { ...stress.data, queueUsd: 955 } };
  expect(model(state({ stress: calm })).verdict!.reason.lossUsd).toBe(40);
  expect(text(render({ stress: calm }))).toContain('you lose about $40');
  expect(m.exit).toMatchObject({ returnedUsd: 960, queueUsd: 400 });
  expect(m.verdict!.level).toBe('broken');
  expect(model(state({ stress, amountUsd: 2_000 })).quoted).toBe(false);
  expect(model(state({ stress, choice: { source: 'preset', supplyPct: 1 } })).quoted).toBe(false);
});

test('значок ползунка совпадает с верхним вердиктом при любом выборе очереди', () => {
  const stamp = { source: 'Cetus Aggregator', at };
  const tiny = { ...report(coins(1)), largestHolder: { address: '0xa', tokens: coins(500_000), supplyPct: 0.05 } };
  const group = { source: 'cluster', clusterId: 'g1' } as const;
  const linked = { amountUsd: 1_000, x: group, data: { returnedUsd: 990, queueUsd: 985, stamp } };
  const badges = (choice: QueueSource, part: Partial<ScreenState>) => {
    // Котировка выбранного источника расходится с котировкой группы.
    const stress = choice.source === 'cluster' ? undefined : { amountUsd: 1_000, x: choice, data: { returnedUsd: 400, queueUsd: 300, stamp } };
    const markup = render({ clusters: { data: tiny }, choice, stress, ...part });
    // Сверху — от блока Verdict до цифр, снизу — блок ползунка.
    return [/aria-label="Verdict".*?(?=aria-label="Your exit")/, /aria-label="Your amount".*?<\/section>/].map((block) =>
      text(markup.match(block)![0]).match(/Solid ice|Cracking ice|Broken ice/)?.[0]);
  };
  for (const choice of [group, { source: 'holder' }, { source: 'preset', supplyPct: 0.2 }] as const) {
    expect(badges(choice, { linked })).toEqual(['Solid ice', 'Solid ice']);
    const [top, slider] = badges(choice, {});
    expect(top).toBeDefined();
    expect(slider).toBe(top);
  }
});

describe('число и время — одного источника', () => {
  const x = { source: 'cluster', clusterId: 'g1' } as const;
  const stamp = { source: 'Cetus Aggregator', at: '2026-12-22T19:00:00Z' };
  const curveData = { ...curve, stamp: { source: 'Curve source', at: '2026-12-21T10:00:00Z' } };
  const answered = (returnedUsd: number | null, queueUsd: number | null) =>
    ({ curve: { data: curveData }, stress: { amountUsd: 1_000, x, data: { returnedUsd, queueUsd, stamp } } });

  test('точный ответ без маршрута продажи — unknown, а не число кривой', () => {
    const m = model(state(answered(null, null)));
    expect(m.exit).toEqual({ returnedUsd: null, queueUsd: null, stamp });
    expect(m.verdict!.level).not.toBe('solid');
    expect(m.verdict!.reason.lossUsd).toBeNull();
    const seen = text(render(answered(null, null)));
    expect(seen).not.toContain('You keep if price returns $');
    expect(seen).not.toContain('you lose about');
    expect(seen).toContain('The exact quote found no sell route for this amount.');
    expect(seen).not.toContain('price curve does not cover');
  });

  test('returnedUsd точный, queueUsd null — очередь unknown, время от котировки', () => {
    const m = model(state(answered(960, null)));
    expect(m.exit).toEqual({ returnedUsd: 960, queueUsd: null, stamp });
    expect(m.verdict!.level).not.toBe('solid');
    const markup = render(answered(960, null));
    expect(text(markup)).toContain('The exact quote could not price this sale.');
    const slider = markup.match(/<section[^>]*aria-label="Your amount">.*?<\/section>/)![0];
    expect(text(slider)).toContain('you lose about $40');
    expect(text(slider)).toContain('Cetus Aggregator');
    expect(text(slider)).not.toContain('Curve source');
  });

  test('ошибка /api/stress — числа и время кривой', () => {
    const plain = model(state({ curve: { data: curveData } }));
    const m = model(state({ curve: { data: curveData }, stress: { amountUsd: 1_000, x, ...down } }));
    expect(m.exit).toEqual(plain.exit);
    expect(m.exit!.returnedUsd).not.toBeNull();
    expect(m.exit!.stamp).toEqual(curveData.stamp);
    expect(m.quoted).toBe(false);
  });
});

describe('пока кластеры грузятся, очередь по кластеру не запрашиваем', () => {
  const button = (markup: string) => markup.match(/<button[^>]*>Check against live network state/)![0];
  const loading = { clusters: {} };

  test('симуляция: кнопка ждёт; после прихода кластеров результат виден', () => {
    expect(button(render(loading))).toContain('disabled');
    expect(text(render(loading))).toContain('Checking linked wallets…');
    expect(button(render())).not.toContain('disabled');
    const proof = { amountUsd: 1_000, x: model(state()).x, data: { ...simulation, at } };
    expect(text(render({ proof }))).toContain('Simulation: $967.70');
    // preset от кластеров не зависит, отказ кластеров ожидание снимает.
    expect(button(render({ ...loading, choice: { source: 'preset', supplyPct: 1 } }))).not.toContain('disabled');
    expect(button(render({ clusters: down }))).not.toContain('disabled');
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

test('стоимость группы подписана источником и временем кривой', () => {
  const stamp = { source: 'Curve source', at: '2026-12-22T11:00:00Z' };
  const seen = text(render({ curve: { data: { ...curve, stamp } } }));
  expect(seen).toMatch(/Value: \$[\d,]+ Curve source · 2026-12-22 11:00 UTC/);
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
    expect(text(render({ clusters }))).toContain('Linked group 1');
  });

  test('и второй unknown — показываем его, третьего запроса нет', async () => {
    const request = server(unknown, unknown, good);
    const clusters = await loadClusters('/c', arrived, request);
    expect(request).toHaveBeenCalledTimes(2);
    expect(text(render({ clusters }))).toContain('first pool is unknown');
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
  const choices = [x, { source: 'holder' }, { source: 'preset', supplyPct: 0.2 }] as const;
  const answer = { returnedUsd: 960, queueUsd: 400, stamp: { source: 'Cetus Aggregator', at } };
  const linked = { amountUsd: 1_000, x, data: answer };

  test('ответы получены: вердикт и причина одинаковы, цифры — выбранного источника', () => {
    const seen = choices.map((choice) => {
      const stress = choice.source === 'cluster' ? undefined : { amountUsd: 1_000, x: choice, data: { ...answer, queueUsd: 955 } };
      const m = model(state({ clusters, choice, linked, stress }));
      expect(m.exit!.queueUsd).toBe(stress ? 955 : 400);
      return m.verdict;
    });
    expect(seen[1]).toEqual(seen[0]);
    expect(seen[2]).toEqual(seen[0]);
    expect(seen[0]).not.toEqual(model(state({ clusters })).verdict);
  });

  test('ответа по группе нет — вердикт как до остановки; NaN не даёт solid', () => {
    const choice = choices[2];
    const stress = { amountUsd: 1_000, x: choice, data: { ...answer, returnedUsd: 500 } };
    const before = model(state({ clusters, choice })).verdict;
    expect(model(state({ clusters, choice, stress })).verdict).toEqual(before);
    expect(model(state({ clusters, choice, stress, linked: { amountUsd: 1_000, x, ...down } })).verdict).toEqual(before);
    const blank = { ...linked, data: { ...answer, queueUsd: null } };
    expect(model(state({ clusters, choice, linked: blank })).verdict!.level).not.toBe('solid');
  });

  test('на сумму и группу — один лишний запрос', () => {
    const choice = choices[2];
    const at1000 = { clusters, choice, settled: 1_000 };
    const first = dueQuote(state(at1000))!;
    expect(first.x).toEqual(choice);
    const second = dueQuote(state({ ...at1000, stress: first }))!;
    expect(second).toEqual({ amountUsd: 1_000, x });
    expect(dueQuote(state({ ...at1000, stress: first, linked: second }))).toBeUndefined();
    // Переключились на группу: её ответ уже есть или в пути.
    expect(dueQuote(state({ ...at1000, choice: x, stress: first, linked: second }))).toBeUndefined();
    // Групп нет — лишнего запроса нет.
    expect(dueQuote(state({ ...at1000, clusters: { data: NONE }, stress: first }))).toBeUndefined();
  });
});
