// Свой сценарий на экране токена (ADR-0031): «Before you sell», чёрные метки, адрес страницы.
// Экран монтирует настоящий react-dom, запросы считаем на fetch.
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { lastStep } from '../../components/ink/chart.tsx';
import { TokenScreen } from '../../components/token-screen';
import { type Plan, planText, readPlan, toggled } from '../../components/token-screen/scenario.ts';
import { inPen, usd } from '../../components/ink/pen.ts';
import { savePost } from '../../components/post-memo';
import { buy, queueUsd, returnedUsd, sell } from '../../lib/curve.ts';
import { SUI_DROP_PCT } from '../../lib/thresholds.ts';
import { curve, LOFI, token } from '../../e2e/mocks';
import type { ClusterReport, Status } from '../../src/contracts';
import { browser, type El } from './dom.ts';

/** Настоящий: в тестах таймеры фейковые, а разбор ответа и планировщик React — нет. */
const turn = setImmediate;
/** Адрес, который знает роутер: на шаг-другой позади window.location. */
let search = '';
vi.mock('next/navigation', () => ({
  usePathname: () => '/', useSearchParams: () => new URLSearchParams(search),
}));

// Предзагрузке ссылок Next нужен настоящий браузер.
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));

const coins = (n: number) => `${n}000000000`;                      // decimals = 9
const GROUP = 1_000_000, HOLDER = 500_000;
const report: ClusterReport = {
  check: { id: 'clusters', status: 'ok', title: 'Linked wallets', detail: 'Analysed', source: 'Sui GraphQL' },
  clusters: [{ id: 'linked-1', kind: 'linked', wallets: ['0xd1', '0xd2', '0xd3'], links: [], tokens: coins(GROUP), supplyPct: 0.8, netChange24h: '0', valueUsd: null }],
  largestHolder: { address: '0xbig', tokens: coins(HOLDER), supplyPct: 0.4 }, analysedWallets: 100, stamp: curve.stamp,
};
const back = (sold: number, amountUsd = 1_000) => inPen(queueUsd(curve, amountUsd, sold)!);

const tab = browser();
const opened: (() => void)[] = [];
afterEach(() => opened.splice(0).forEach((unmount) => unmount()));

let asked: string[];
/** Суммы, для которых просили объяснение. */
let explained: number[];
/** Ответ, который держим; остальные приходят сразу. */
let held: Promise<unknown> | undefined;
beforeEach(() => {
  search = '';
  asked = [];
  explained = [];
  held = undefined;
});

/** `served` — сумма, с которой страницу собрал сервер: после «Назад» она прежняя, а адрес уже новый. `down` — маршрут, который отказал. */
async function open(own = '', { mint, amountUsd = 1_000, served = amountUsd, down = '' }: { mint?: Status; amountUsd?: number; served?: number; down?: string } = {}) {
  const url = new URL(`https://thinice.test/t/${encodeURIComponent(LOFI)}?amount=${amountUsd}${own && `&own=${own}`}`);
  search = url.search;
  const location = { href: url.href };
  // Как в Next: window.location меняется сразу, useSearchParams — позже (transition), а страницу сервер не пересобирает.
  const history = { replaceState: (_: unknown, __: string, to: URL) => { location.href = to.href; } };
  Object.assign(window, { location, history });
  vi.stubGlobal('sessionStorage', { getItem: () => null });
  const answers: Record<string, unknown> = { '/api/token': token(mint), '/api/curve': curve, '/api/clusters': report };
  vi.stubGlobal('fetch', async (to: string, init?: RequestInit) => {
    const path = to.split('?')[0]!;
    asked.push(path);
    if (path === '/api/explain') explained.push((JSON.parse(String(init!.body)) as { amountUsd: number }).amountUsd);
    if (path === '/api/clusters') await held;
    const body = path === down ? undefined : answers[path];
    return new Response(JSON.stringify(body ?? { error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Data source is unavailable' } }), { status: body ? 200 : 502 });
  });
  const box = tab.doc.createElement('div');
  const root = createRoot(box as unknown as Element);
  const render = () => flushSync(() => root.render(<TokenScreen coinType={LOFI} initialAmountUsd={served} />));
  render();
  opened.push(() => flushSync(() => root.unmount()));
  const settle = async (ms = 0) => {
    await vi.advanceTimersByTimeAsync(ms);
    for (let i = 0; i < 20; i++) await new Promise(turn);
  };
  await settle();

  const all = (cls: string) => box.querySelectorAll(`.${cls}`);
  /** Роутер дошёл до этого адреса. */
  const routed = async (href: string) => {
    search = new URL(href).search;
    render();
    await settle();
  };
  const named = (el: El) => el.attrs['aria-label'] ?? el.textContent;
  const find = (cls: string, words: string) => {
    const el = all(cls).find((e) => named(e).startsWith(words));
    if (!el) throw new Error(`Нет «${words}» среди: ${all(cls).map(named).join(' | ')}`);
    return el;
  };
  /** Событие слушает корень React: цель называем сами — всплытия в этом DOM нет. */
  const fire = (type: string, el: El, part: object = {}) =>
    flushSync(() => { box.dispatchEvent(Object.defineProperty(Object.assign(new Event(type), part), 'target', { value: el })); });
  return {
    settle, all, find, location, history, routed,
    /** Переход, после которого страница та же (key не сменился): ссылка на сумму открытия, «Назад» после неё. */
    go: async (to: string) => {
      history.replaceState(null, '', new URL(to, location.href));
      await routed(location.href);
    },
    click: (cls: string, words: string) => fire('click', find(cls, words)),
    key: (words: string, key: string, times = 1) => { for (let i = 0; i < times; i++) fire('keydown', find('ti-tag', words), { key }); },
    said: () => all('main')[0]!.textContent,
    own: () => new URL(location.href).searchParams.get('own'),
    /** Отмеченные строки: события в списке или исход среди готовых. */
    ticked: () => all('ti-event').filter((e) => e.attrs['aria-checked'] === 'true').map((e) => e.childNodes[1]!.textContent),
    marked: () => all('ti-scenario').filter((e) => e.attrs['aria-pressed'] === 'true').map((e) => e.childNodes[0]!.textContent),
    tags: () => all('ti-tag').map((e) => `${named(e)} ${e.attrs['aria-valuetext']}`),
  };
}
const BUYING = 'if price returns to where it was before you bought';

describe('список «Before you sell»', () => {
  test('галочка меняет сумму, текст, метки и адрес без единого запроса', async () => {
    const page = await open();
    const before = asked.length;
    expect(page.said()).toContain(`${back(GROUP)} back`);
    expect(page.tags()).toEqual([]);                     // готовый исход только смотрят

    page.click('own-open', 'Make your own');
    expect(page.ticked()).toEqual(['3 linked wallets sell']);
    expect(page.said()).toContain(`${back(GROUP)} back`);
    expect(tab.doc.activeElement).toBe(page.all('outs')[0]);   // нажатой кнопки больше нет

    page.click('ti-event', 'SUI falls');
    expect(page.said()).toContain(`${inPen(queueUsd(curve, 1_000, GROUP)! * (1 - SUI_DROP_PCT / 100))} back`);
    expect(page.said()).toContain(`${BUYING}, 3 linked wallets sell first, and SUI falls 10%.`);
    page.click('ti-event', 'The largest among');
    page.click('ti-event', 'SUI falls');
    expect(page.said()).toContain(`${back(GROUP + HOLDER)} back`);
    expect(page.said()).toContain(`${BUYING}, 3 linked wallets sell first, and the largest among analysed wallets sells first.`);
    expect(page.tags().map((tag) => tag.replace(/ \d+ h$/, ''))).toEqual(['When: 3 linked wallets sell', 'When: The largest among analysed wallets sells', 'When you sell']);

    // Час в списке — тот же, что у метки.
    for (const row of page.all('ti-event').filter((e) => e.attrs['aria-checked'] === 'true')) {
      expect(page.tags()).toContain(`When: ${row.childNodes[1]!.textContent} ${row.childNodes[2]!.textContent}`);
    }
    await page.settle(5_000);
    expect(asked).toHaveLength(before);
  });

  test('только события этой монеты: без прав нет выпуска, «sales are blocked» не предлагаем и из адреса не берём', async () => {
    const page = await open('blocked.1_mint.2_nobody.3_sell.9');
    expect(page.said()).toContain(`${back(0)} back`);
    expect(page.said()).toContain(`${BUYING} and you sell first.`);
    expect(page.marked()).toEqual(['You sell first']);
    page.click('own-open', 'Make your own');
    const rows = () => page.all('ti-event').map((e) => e.childNodes[1]!.textContent);
    const clean = ['3 linked wallets sell', 'The largest among analysed wallets sells', 'SUI falls 10%', '0.2% of supply sells', '0.5% of supply sells', '1% of supply sells'];
    expect(rows()).toEqual(clean);
    expect(page.ticked()).toEqual([]);

    const risky = await open('mint.2_sell.9', { mint: 'danger' });
    expect(risky.said()).toContain('and the creator mints 1%.');
    risky.click('own-open', 'Make your own');
    expect(risky.ticked()).toEqual(['The creator mints 1%']);
  });

  test('доля выпуска: 0.2% — та же сумма, что у queueUsd; отмечена одна; уровень льда от долей не зависит', async () => {
    const page = await open('sell.11');
    const supply = Number(token().rights.token.supply) / 1e9;
    // Причину строка называет, пока её нет во фразе: сравниваем слово.
    const level = () => page.find('level', 'Verdict').textContent.split('.')[0];
    const ice = level();
    page.click('own-open', 'Make your own');
    for (const pct of [0.2, 0.5, 1]) {
      page.click('ti-event', `${pct}%`);
      expect(page.ticked()).toEqual([`${pct}% of supply sells`]);
      expect(page.said()).toContain(`${back((supply * pct) / 100)} back`);
      expect(level()).toBe(ice);
    }
    // 1% есть среди готовых исходов — отмечен он.
    page.click('ti-text', 'Done');
    expect(page.marked()).toEqual(['1% of supply dumps first']);
  });
});

describe('чёрные метки', () => {
  test('порядок не меняет сумму, пока набор до тебя тот же; своя продажа раньше всех — меняет', async () => {
    const page = await open('linked-1.4_holder.7_sell.10');
    const sum = `${back(GROUP + HOLDER)} back`;
    expect(page.said()).toContain(sum);
    page.key('When: 3 linked', 'ArrowRight', 5);         // теперь группа после держателя
    expect(page.own()).toBe('linked-1.9_holder.7_sell.10');
    expect(page.said()).toContain(sum);
    page.key('When: The largest', 'Home');
    expect(page.said()).toContain(sum);
    page.key('When you sell', 'ArrowLeft', 2);           // группа продаёт уже после тебя
    expect(page.said()).toContain(`${back(HOLDER)} back`);
    expect(page.marked()).toEqual(['Largest holder dumps first']);
    expect(page.tags()).toContain('When: 3 linked wallets sell 20 h');
  });

  test('снятая метка возвращает готовый исход: он отмечен, сумма его', async () => {
    const page = await open('linked-1.3_sui.6_sell.11');
    expect(page.marked()).toEqual([]);
    page.key('When: SUI', 'Delete');
    expect(page.marked()).toEqual(['Linked wallets dump first']);
    expect(page.said()).toContain(`${back(GROUP)} back`);
    expect(page.find('ti-scenario', 'Linked wallets').textContent).toContain(back(GROUP));
    expect(tab.doc.activeElement?.attrs['aria-label']).toBe('When: 3 linked wallets sell');   // фокус не потерян
    page.click('ti-tag-drop', 'Remove 3 linked');
    expect(page.marked()).toEqual(['You sell first']);
    page.key('When you sell', 'Delete');                 // своя продажа есть всегда
    expect(page.tags()).toEqual(['When you sell 24 h']);
    // Готовый исход — уже не свой сценарий: меток и строки в адресе нет.
    page.click('ti-scenario', 'All of them');
    expect(page.marked()).toEqual(['All of them dump first']);
    expect(page.tags()).toEqual([]);
    expect(page.own()).toBeNull();
  });

  test('«Put on the chart» в строке Holders ставит того же продавца, «Take off» снимает', async () => {
    const page = await open();
    const before = asked.length;
    page.click('ti-fact-row', 'Holders');
    page.click('ti-btn', 'Put on the chart');            // группа уже на графике: кнопка — у держателя
    expect(page.marked()).toEqual(['All of them dump first']);
    expect(page.said()).toContain(`${back(GROUP + HOLDER)} back`);
    page.click('ti-btn', 'Take off the chart');          // первая — у группы
    expect(page.marked()).toEqual(['Largest holder dumps first']);
    page.click('own-open', 'Make your own');
    expect(page.ticked()).toEqual(['The largest among analysed wallets sells']);
    expect(asked).toHaveLength(before);
  });
});

describe('панель «Order» считает по сценарию фразы', () => {
  const PAID = 3_000;                                    // лёд держит $928: план — четыре части по $750
  const order = async (mint?: Status) => {
    const page = await open('', { mint, amountUsd: PAID });
    page.click('ti-btn', 'Fix this trade');
    page.click('ti-fact-row', 'Holders');
    const before = asked.length;
    return { ...page, slip: () => page.all('slip')[0]!.textContent, quiet: () => expect(asked).toHaveLength(before) };
  };

  test('«don’t buy it»: «Comes back» — сумма фразы, и меняется вместе с ней', async () => {
    const page = await order('danger');
    expect(page.said()).toContain(`${back(GROUP, PAID)} back`);
    expect(page.slip()).toContain(`Comes back${back(GROUP, PAID)}don’t buy it`);
    expect(page.slip()).toContain(`${BUYING} and linked wallets sell first.`);
    page.click('ti-btn', 'Put on the chart');            // ещё и держатель
    expect(page.said()).toContain(`${back(GROUP + HOLDER, PAID)} back`);
    expect(page.slip()).toContain(`Comes back${back(GROUP + HOLDER, PAID)}don’t buy it`);
    page.quiet();
  });

  test('план: «At risk» у каждого размера — после продавцов; сняли их — прежние числа, без запроса', async () => {
    const page = await order();
    const risk = (own: number, split: number) => [`Your size $3,000 ${usd(PAID - own)} at risk`, `Four buys of $750 ${usd(PAID - split)} at risk`];
    const all = 4 * buy(curve, 750)!;
    for (const words of risk(queueUsd(curve, PAID, GROUP)!, sell(curve, GROUP + all)! - sell(curve, GROUP)!)) expect(page.slip()).toContain(words);
    expect(page.slip()).toContain(`${BUYING} and linked wallets sell first.`);

    page.click('ti-btn', 'Take off the chart');
    expect(page.said()).toContain(`${back(0, PAID)} back`);
    for (const words of risk(returnedUsd(curve, PAID)!, 4 * returnedUsd(curve, 750)!)) expect(page.slip()).toContain(words);
    expect(page.slip()).toContain(`${BUYING}. `);
    expect(page.slip()).toContain('if price recovers between steps');
    page.quiet();
  });

  test('отчёт о кошельках в пути: фраза ждёт — чисел нет и в панели', async () => {
    held = new Promise(() => {});
    const page = await open('linked-1.3_sell.9', { amountUsd: PAID });
    page.click('ti-btn', 'Fix this trade');
    expect(page.said()).toContain('reading the holders');
    expect(page.all('slip')[0]!.textContent).not.toMatch(/\$[\d,]+ at risk/);
  });

  test('отчёт о кошельках отказал: продавцов из ссылки не проверить — «Not checked», а не вечное «…»', async () => {
    const page = await open('linked-1.3_sell.9', { amountUsd: PAID, down: '/api/clusters' });
    page.click('ti-btn', 'Fix this trade');
    const slip = page.all('slip')[0]!.textContent;
    expect(slip).toContain('Your size $3,000 Not checked');
    expect(slip).not.toContain('…');
    expect(slip).not.toMatch(/\$[\d,]+ at risk/);
  });
});

describe('сценарий в адресе', () => {
  test('ссылка открывает ту же фразу, те же метки и сумму', async () => {
    const page = await open();
    page.click('own-open', 'Make your own');
    page.click('ti-event', 'SUI falls');
    page.click('ti-event', '0.5%');
    page.key('When you sell', 'ArrowLeft', 2);
    const [said, tags] = [page.said(), page.tags()];
    const again = await open(page.own()!);
    expect(again.said()).toBe(said);
    expect(again.tags()).toEqual(tags);
    again.click('own-open', 'Make your own');
    expect(again.ticked()).toEqual(page.ticked());
  });

  test('отчёт о кошельках в пути: суммы без этих продавцов не показываем', async () => {
    let answer = () => {};
    held = new Promise<void>((done) => { answer = done; });
    const page = await open('linked-1.3_sell.9');
    expect(page.said()).toContain('reading the holders');
    expect(page.said()).not.toMatch(/\$[\d,]+ back/);
    answer();
    await page.settle();
    expect(page.said()).toContain(`${back(GROUP)} back`);
    expect(page.tags()).toEqual(['When: 3 linked wallets sell 8 h', 'When you sell 20 h']);
  });

  test('отчёт отказал — сценария из ссылки не посчитать: ни суммы, ни отмеченного исхода', async () => {
    for (const [own, down, why] of [
      ['linked-1.3_sell.9', '/api/clusters', 'Linked wallets from this link were not checked.'],
      ['sui.2_linked-1.3_sell.9', '/api/clusters', 'Linked wallets from this link were not checked.'],
      ['sui.3_sell.9', '/api/token', 'Events from this link were not checked.'],
    ] as const) {
      const page = await open(own, { down });
      expect(page.said()).toContain(`we can’t tell${why}`);
      expect(page.said()).not.toMatch(/\$[\d,]+ back/);
      expect(page.marked()).toEqual([]);
      expect(page.own()).toBe(own);
      expect(page.find('fine', 'After').textContent).not.toContain('you sell');
      // Готовый исход считается и без отчёта.
      page.click('ti-scenario', 'You sell first');
      expect(page.said()).toContain(`${back(0)} back`);
    }
    // Чего отказ не касается, считаем: SUI известна без отчёта о кошельках.
    const known = await open('sui.3_sell.9', { down: '/api/clusters' });
    expect(known.said()).toContain(`${inPen(queueUsd(curve, 1_000, 0)! * (1 - SUI_DROP_PCT / 100))} back`);
  });

  test('другая сумма остаётся в ссылке, котировка — одна и после остановки', async () => {
    const page = await open('sui.3_sell.9');
    await page.settle(1_000);
    asked = [];
    const range = page.all('ti-range')[0]! as unknown as Record<string, { onChange: (event: unknown) => void }>;
    const { onChange } = range[Object.keys(range).find((key) => key.startsWith('__reactProps'))!]!;
    flushSync(() => onChange({ target: { value: '10' } }));
    expect(asked).toEqual([]);
    await page.settle(300);
    const url = new URL(page.location.href);
    expect(Number(url.searchParams.get('amount'))).not.toBe(1_000);
    expect(url.searchParams.get('own')).toBe('sui.3_sell.9');
    expect(asked).toEqual(['/api/stress']);
  });
});

describe('переходы внутри приложения', () => {
  const OWN = 'linked-1.4_sui.6_sell.9';
  const fall = 1 - SUI_DROP_PCT / 100;

  test('«Назад» с другой страницы: сервер помнит прежнюю сумму, экран открывает ту, что в адресе', async () => {
    const page = await open(OWN, { amountUsd: 200, served: 1_000 });
    expect(page.said()).toContain(`${inPen(queueUsd(curve, 200, GROUP)! * fall)} back`);
    expect(page.tags()).toHaveLength(3);
    expect(explained).toEqual([200]);
  });

  test('ссылка на ту же монету и сумму снимает свой сценарий, «Назад» возвращает его вместе с суммой', async () => {
    const page = await open(OWN, { amountUsd: 200, served: 1_000 });
    const [said, tags, before] = [page.said(), page.tags(), page.location.href];
    asked = [];
    await page.go('?amount=1000');
    expect(page.said()).toContain(`${back(GROUP)} back`);
    expect(page.marked()).toEqual(['Linked wallets dump first']);
    expect(page.tags()).toEqual([]);

    await page.go(before);
    expect(page.said()).toBe(said);
    expect(page.tags()).toEqual(tags);
    expect(explained).toEqual([200, 1_000, 200]);
    expect(new Set(asked)).toEqual(new Set(['/api/explain']));     // отчёты о монете прежние
  });

  test('тикер из поля панели: экран открыт заново один раз, объяснение — одно', async () => {
    const page = await open(OWN);
    flushSync(() => savePost(LOFI, undefined, 1_000));
    await page.go('?amount=1000');
    expect(page.said()).toContain(`${back(GROUP)} back`);
    expect(page.tags()).toEqual([]);
    expect(explained).toEqual([1_000, 1_000]);
  });

  test('своя запись в адрес — не переход: сценарий, сумма и объяснение на месте', async () => {
    const page = await open(OWN);
    page.key('When: SUI', 'ArrowRight');
    const [said, tags] = [page.said(), page.tags()];
    await page.go(page.location.href);
    expect(page.said()).toBe(said);
    expect(page.tags()).toEqual(tags);
    expect(explained).toEqual([1_000]);
  });

  test('роутер отстал от своих записей на шаг — метка не отскакивает, объяснение одно', async () => {
    const page = await open(OWN);
    page.key('When: SUI', 'ArrowRight');
    const late = page.location.href;
    page.key('When: SUI', 'ArrowRight');
    const [said, tags] = [page.said(), page.tags()];
    expect(page.own()).toBe('linked-1.4_sui.8_sell.9');
    for (const href of [late, page.location.href]) {
      await page.routed(href);
      expect(page.said()).toBe(said);
      expect(page.tags()).toEqual(tags);
      expect(explained).toEqual([1_000]);
    }
  });

  test('браузер отказал в смене адреса — исход всё равно выбран', async () => {
    const page = await open(OWN);
    page.history.replaceState = () => { throw new DOMException('Attempt to use history.replaceState() more than 100 times', 'SecurityError'); };
    page.click('ti-scenario', 'All of them');
    expect(page.marked()).toEqual(['All of them dump first']);
    expect(page.said()).toContain(`${back(GROUP + HOLDER)} back`);
    expect(page.tags()).toEqual([]);
  });
});

describe('Plan', () => {
  const plan: Plan = { at: { 'linked-1': 6, 'supply-0.2': 2 }, sellAt: 11 };

  test('в адрес и обратно; чужие шаги, мусор и вторая доля пропускаются', () => {
    expect(planText(plan)).toBe('linked-1.6_supply-0.2.2_sell.11');
    expect(readPlan(planText(plan), lastStep)).toEqual(plan);
    expect(readPlan('sui.12_holder.-1_x_.4_mint.3_sell.11', lastStep)).toEqual({ at: { mint: 3 }, sellAt: 11 });
    expect(readPlan('supply-0.2.1_supply-1.3_sell.5', lastStep)).toEqual({ at: { 'supply-1': 3 }, sellAt: 5 });
    for (const text of [null, '', 'sui.3', 'sell.12', '__proto__']) expect(readPlan(text, lastStep)).toBeUndefined();
  });

  test('новое событие встаёт до твоей продажи и не на занятый час, пока есть место', () => {
    let now: Plan = { at: {}, sellAt: 6 };
    for (const id of ['a', 'b', 'c', 'd']) now = toggled(now, id);
    const steps = Object.values(now.at);
    expect(new Set(steps).size).toBe(4);
    expect(Math.max(...steps)).toBeLessThan(6);
    expect(toggled(now, 'b').at).not.toHaveProperty('b');
    // Продаёшь сразу: место одно, но событие всё равно до тебя.
    expect(toggled({ at: {}, sellAt: 0 }, 'a')).toEqual({ at: { a: 0 }, sellAt: 0 });
  });
});
