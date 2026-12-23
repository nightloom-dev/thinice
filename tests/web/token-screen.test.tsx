import { Risks } from '../../components/answer';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import { load, loadClusters } from '../../components/load';
import { dueQuote, model, reopened, type ScreenState } from '../../components/token-screen/model';
import { TokenView } from '../../components/token-screen/view';
import { queueUsd } from '../../lib/curve.ts';
import { curve, LOFI, simulation, token } from '../../e2e/mocks';
import type { ClusterReport, QueueSource, TokenResponse } from '../../src/contracts';
import { text } from './text';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => '/' }));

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
  html(<TokenView coinType={LOFI} state={state(part)} onAmount={() => {}} onSettled={() => {}} onSource={() => {}} onOutcome={() => {}} onCheck={() => {}} onFix={() => {}} onClose={() => {}} onShare={() => {}} onExplain={() => {}} />);
const down = { error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Data source is unavailable' } } as const;
const noDecimals = (): TokenResponse => {
  const t = token();
  return { ...t, rights: { ...t.rights, token: { ...t.rights.token, decimals: null, supply: null } } };
};

test('порядок блоков макета', () => {
  const markup = render();
  const order = ['aria-label="Amount in dollars"', '>Share<', 'aria-label="Verdict"', 'Fix this trade', 'How it’s calculated',
    'class="risks"', 'aria-label="Your exit"', 'type="range"', 'aria-label="Linked wallets"', 'aria-label="Wallet graph"',
    'aria-label="Pools"', 'aria-label="Entry timing"', 'aria-label="Token rights"', 'aria-label="Live simulation"', 'aria-label="Explanation"'].map((part) => markup.indexOf(part));
  expect(order).not.toContain(-1);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  // Строка поиска — в верхней панели страницы, не на самом экране.
  expect(markup).not.toContain('role="search"');
  // Открыт по ссылке: обещаний нет.
  expect(markup).not.toContain('Claims in the post');
});

describe('строки доказательств', () => {
  const asks = (markup: string) => [...markup.matchAll(/<button[^>]*class="ask"[^>]*>.*?<\/button>/g)].map(([b]) => text(b));

  test('все закрыты и скрыты и от скринридера', () => {
    const markup = render();
    expect(markup.match(/class="ask" aria-expanded="false"/g)).toHaveLength(5);
    expect(markup.match(/<div class="body" id="p-\w+" hidden="">/g)).toHaveLength(5);
    // Причина ведёт к видимой строке, а не к скрытому телу.
    expect(markup).toContain('href="#row-holders"');
    expect(asks(markup)[0]).toMatch(/Who can sell before you Linked wallets hold 0\.8%\. If they sell first, \$[\d,]+ of your \$1,000 comes back/);
  });

  test('отказ одного источника: остальные строки на месте, отказавшая не зелёная', () => {
    for (const [part, row] of [[{ token: down }, 2], [{ curve: down }, 1], [{ clusters: down }, 0]] as const) {
      const seen = asks(render(part));
      expect(seen).toHaveLength(5);
      expect(seen[row]).toContain('Source error: Data source is unavailable');
      expect(seen[row]).not.toMatch(/ OK$/);
    }
  });
});

describe('суммы в строках', () => {
  const two = (): ClusterReport => {
    const base = report(coins(4_000_000));
    const big = { ...base.clusters[0]!, supplyPct: 4 };
    return { ...base, clusters: [big, { ...big, id: 'g2', tokens: coins(3_000_000), supplyPct: 3 }] };
  };
  const back = (n: number) => `$${Math.round(queueUsd(curve, 1_000, n)!).toLocaleString('en-US')}`;

  test('две linked-группы: процент и сумма — про крупнейшую', () => {
    const { rows } = model(state({ clusters: { data: two() } }));
    expect(rows.holders.answer).toBe(`The largest linked group holds 4.0%. If it sells first, ${back(4_000_000)} of your $1,000 comes back`);
  });

  test('в списке продавцов у каждого сумма «если первыми», у крупнейшего держателя тоже', () => {
    const data = { ...two(), largestHolder: { address: '0xbig', tokens: coins(2_000_000), supplyPct: 2 } };
    const shown = text(render({ clusters: { data } }));
    for (const n of [4_000_000, 3_000_000]) expect(shown).toContain(`If they sell first, ${back(n)} of your $1,000 comes back`);
    expect(shown).toContain(`If this holder sells first, ${back(2_000_000)} of your $1,000 comes back`);
    expect(text(render({ clusters: { data }, token: { data: noDecimals() } }))).toContain('If they sell first: unknown');
  });

  test('значок денег не по глубине — причина названа в ответе', () => {
    const volume = { id: 'volume', status: 'danger', title: 'Volume', detail: 'One wallet makes most trades', source: 'Sui GraphQL' } as const;
    const { rows } = model(state({ token: { data: { ...token(), volume } } }));
    expect(rows.money.tone).toBe('bad');
    expect(rows.money.answer).toMatch(/holds a 10% drop\. Volume: One wallet makes most trades$/);
  });

  test('/api/token отказал, кривая есть: значок unknown и названо, что не проверено', () => {
    const { rows } = model(state({ token: down }));
    expect(rows.money.tone).toBe('unknown');
    expect(rows.money.answer).toMatch(/holds a 10% drop\. LP and volume were not checked$/);
  });

  test('причина после «…» или точки приклеивается без лишней точки', () => {
    const volume = { id: 'volume', status: 'danger', title: 'Volume', detail: 'One wallet makes most trades', source: 'Sui GraphQL' } as const;
    const data = { ...token(), volume };
    const loading = model(state({ token: { data }, curve: {} }));
    expect(loading.rows.money.answer).toBe('Measuring the pools… Volume: One wallet makes most trades');
    const failed = model(state({ token: { data }, curve: { error: { code: 'UPSTREAM_UNAVAILABLE', message: 'No answer.' } } }));
    expect(failed.rows.money.answer).toBe('Source error: No answer. Volume: One wallet makes most trades');
  });
});

describe('«Fix this trade»', () => {
  const block = (markup: string) => text(markup.match(/<aside[^>]*aria-label="Buy plan".*?<\/aside>/)?.[0] ?? '');

  test('кнопка открывает блок; сумма — та, на которой открыли или остановили', () => {
    expect(block(render())).toBe('');
    expect(render()).toMatch(/aria-expanded="false"[^>]*>Fix this trade</);
    const seen = block(render({ fixUsd: 500, amountUsd: 3_000 }));
    expect(seen).toContain('Your $500 fits');
    expect(seen).toContain('Connect wallet');
  });

  test('закрытая панель скрыта, но не размонтирована, и за суммой не идёт', () => {
    const closed = { fixUsd: 500, fixClosed: true, amountUsd: 500 };
    expect(render(closed)).toMatch(/<aside[^>]*aria-label="Buy plan"[^>]*hidden=""/);
    expect(render(closed)).toMatch(/aria-expanded="false"[^>]*>Fix this trade</);
    expect(reopened(state(closed), 1_000).fixUsd).toBe(500);
  });

  test('отказ маршрута показан причиной; нет рынка — unknown; пока грузится — скелет', () => {
    expect(block(render({ fixUsd: 500, curve: down }))).toContain('Source error Data source is unavailable');
    const noMarket = { error: { code: 'NO_MARKET', message: 'No market for this coin' } } as const;
    expect(block(render({ fixUsd: 500, curve: noMarket }))).toContain('Unknown No market for this coin');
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
  expect(m).toMatchObject({ quoted: true, answer: { stamp: stress.data.stamp }, slider: { returnedUsd: 960, verdict: m.verdict } });
  // Ползунок и вердикт берут ту же точную сумму, что и цифра (A-38).
  const calm = { ...stress, data: { ...stress.data, queueUsd: 955 } };
  expect(model(state({ stress: calm })).verdict!.reason.lossUsd).toBe(40);
  expect(text(render({ stress: calm }))).toContain('you lose $40 of');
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
    // Сверху — блок Verdict, снизу — aria-valuetext ползунка.
    return [text(markup.match(/aria-label="Verdict".*?(?=class="do")/)![0]), markup.match(/aria-valuetext="([^"]*)"/)![1]!]
      .map((part) => part.match(/Safe|Thin ice|Danger/)?.[0]);
  };
  for (const choice of [group, { source: 'holder' }, { source: 'preset', supplyPct: 0.2 }] as const) {
    expect(badges(choice, { linked })).toEqual(['Safe', 'Safe']);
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
    expect(seen).not.toContain('you lose $');
    expect(seen).toContain('The exact quote found no sell route for this amount.');
    expect(seen).not.toContain('price curve does not cover');
  });

  test('returnedUsd точный, queueUsd null — очередь unknown, время от котировки', () => {
    const m = model(state(answered(960, null)));
    expect(m.exit).toEqual({ returnedUsd: 960, queueUsd: null, stamp });
    expect(m.verdict!.level).not.toBe('solid');
    const markup = render(answered(960, null));
    expect(text(markup)).toContain('The exact quote could not price this sale.');
    const answer = text(markup.match(/aria-label="Verdict".*?(?=class="do")/)![0]);
    expect(answer).toContain('you lose $40 of');
    expect(answer).toContain('Cetus Aggregator');
    expect(answer).not.toContain('Curve source');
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

describe('ответ и причины', () => {
  const answer = (part: Partial<ScreenState> = {}) => text(render(part).match(/aria-label="Verdict".*?(?=class="do")/)![0]);
  const unverified = (): TokenResponse => {
    const t = token();
    return { ...t, sellable: { ...t.sellable, status: 'unknown', detail: 'No test sale' } };
  };

  test('verdict unverified — не Safe, и сумму безопасной не называем', () => {
    expect(answer({ amountUsd: 100 })).toContain('Safe');
    for (const part of [{ token: { data: unverified() } }, { clusters: {} }, { clusters: down }, { token: down }]) {
      const markup = render({ amountUsd: 100, ...part });
      expect(answer({ amountUsd: 100, ...part })).toContain('Thin ice');
      expect(answer({ amountUsd: 100, ...part })).not.toContain('Safe');
      expect(markup).not.toContain('Safe up to');
      expect(markup).not.toContain('class="notch"');
    }
    expect(text(render({ token: { data: unverified() } }))).toContain('Not checked');
  });

  test('«Why it looks safe» — только при solid; непришедшая проверка — своя строка', () => {
    const risks = (part: Partial<ScreenState>) => text(render(part).match(/class="risks">.*?<\/ul>/)![0]);
    const clean = { clusters: { data: NONE } };
    expect(risks({ ...clean, amountUsd: 100 })).toContain('Why it looks safe');
    for (const [part, row] of [
      [{ clusters: {}, amountUsd: 100 }, 'Linked wallets are still being checked'],
      [{ ...clean, curve: down, amountUsd: 100 }, 'Exit price Data source is unavailable'],
      [{ ...clean, amountUsd: 2_000 }, 'No linked wallets found'],          // своя потеря выше порога
    ] as const) {
      expect(model(state(part)).verdict!.level).toBe('cracking');
      expect(risks(part)).toContain('What to watch');
      expect(risks(part)).toContain(row);
    }
  });

  test('продать нельзя или нет рынка — No way out', () => {
    const t = token();
    const trap = { token: { data: { ...t, sellable: { ...t.sellable, status: 'danger' as const } } } };
    const noMarket = { curve: { error: { code: 'NO_MARKET' as const, message: 'No market for this coin' } } };
    for (const part of [trap, noMarket]) {
      expect(answer(part)).toContain('No way out');
      const seen = text(render(part));
      expect(seen).toContain('Why it’s a trap');
      expect(seen).toContain('Can’t be sold');
      expect(seen).not.toContain('Safe up to');
    }
  });

  test('главная сумма — за linked, worst case выбирается; выбран худший — так и написано', () => {
    const m = model(state());
    expect(m.answer.shown).toBe('linked');
    expect(m.answer.sumUsd).toBe(m.exit!.queueUsd);
    expect(answer()).toContain('this is the worst case');
    const you = answer({ outcome: 'you' });
    expect(model(state({ outcome: 'you' })).answer.sumUsd).toBe(m.exit!.returnedUsd);
    expect(you).toContain('worst case $');
    // Выбор исхода уровень не меняет; без группы исход один.
    expect(model(state({ outcome: 'you' })).verdict).toEqual(m.verdict);
    expect(model(state({ clusters: { data: NONE }, outcome: 'linked' })).answer.shown).toBe('you');
    // Исход один — сравнивать не с чем, «worst case» не пишем.
    expect(answer({ clusters: { data: NONE } })).not.toContain('worst case');
    // Пока кластеры считаются, худший случай не называем.
    expect(answer({ clusters: {} })).not.toContain('worst case');
  });

  test('не больше пяти причин, сначала худшие; заголовок по самой тяжёлой', () => {
    expect(model(state()).risks.length).toBeLessThanOrEqual(5);
    expect(text(render({ amountUsd: 100 }))).toContain('What to watch');
    expect(text(html(<Risks dead={false} level="solid" risks={[{ tone: 'ok', row: 'rights', title: 'Clean', detail: 'ok' }]} />))).toContain('Why it looks safe');
    const m = model(state({ token: { data: token('danger') } }));
    expect(m.risks[0]).toMatchObject({ tone: 'bad', row: 'rights' });
    expect(text(render({ token: { data: token('danger') } }))).toContain('Why it’s risky');
  });

  test('засечка и «Safe up to»', () => {
    expect(text(render({ amountUsd: 100, clusters: { data: NONE } }))).toContain('Safe up to $928 , and yours is within it.');
    // Очередь за группой ломает лёд внутри предела: предел — только при продаже первым.
    const queued = { amountUsd: 300, clusters: { data: report(coins(16_000_000)) } };
    expect(model(state(queued)).verdict!.level).not.toBe('solid');
    const seen = text(render(queued));
    expect(seen).toContain('Safe up to $928 if you sell first.');
    expect(seen).not.toContain('within it');
    // Вход у 24h high — не очередь: продажа первым не спасает, и с очередью за группой тоже.
    const t = token();
    t.liquidity.entry.check = { ...t.liquidity.entry.check, status: 'warn' };
    for (const part of [{ amountUsd: 100, clusters: { data: NONE } }, queued, { amountUsd: 2_000 }]) {
      const late = text(render({ ...part, token: { data: t } }));
      expect(late).toContain(`No amount is safe here. Your $${part.amountUsd.toLocaleString('en-US')} would buy near the 24h high after a sharp rise.`);
      expect(late).not.toContain('Safe up to');
      expect(render({ ...part, token: { data: t } })).not.toContain('class="notch"');
    }
    expect(text(render({ amountUsd: 2_000 }))).toContain('Safe up to $928 , and yours is 2.2× that.');
    // Точная котировка отказала: это не «безопасной суммы нет» и не «продай первым».
    const x = { source: 'cluster', clusterId: 'g1' } as const;
    const refused = { amountUsd: 300, x, data: { returnedUsd: null, queueUsd: null, stamp: curve.stamp } };
    const gap = text(render({ amountUsd: 300, stress: refused }));
    expect(gap).toContain('Safe up to $928 . Could not estimate what your $300 would return.');
    expect(gap).not.toContain('No amount is safe here');
    expect(render()).toContain('class="notch"');
    expect(text(render({ curve: { data: { ...curve, iceHoldsUsd: null } } }))).toContain('No amount is safe here.');
  });
});

test('отказ Share виден рядом с кнопкой', () => {
  const markup = render({ share: down });
  const side = markup.slice(markup.indexOf('>Share<'), markup.indexOf('class="canvas"'));
  expect(text(side)).toContain('Data source is unavailable');
});
