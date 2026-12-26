// Состояния экранов (DESIGN.md «Состояния»): ждём, пул не ответил, проверка устарела, ничего не нашли, страница не открылась.
import { readFileSync } from 'node:fs';
import { HTTPAccessFallbackBoundary } from 'next/dist/client/components/http-access-fallback/error-boundary';
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import ErrorPage from '../../app/error';
import NotFound from '../../app/not-found';
import { tokenRequest } from '../../app/t/[coinType]/request';
import WalletPage from '../../app/w/[address]/page';
import { STOPS } from '../../components/ink/ruler.tsx';
import { FixTrade } from '../../components/swap';
import { DEFAULT_LIMITS } from '../../components/swap/view';
import { TokenScreen } from '../../components/token-screen';
import { EXACT_QUOTE_DELAY_MS, SCREEN_STALE_MS } from '../../lib/thresholds';
import { curve, LOFI, token, WALLET } from '../../e2e/mocks';
import type { ErrorCode } from '../../src/contracts';
import { browser, click, type El } from './dom.ts';
import { gluedText, text } from './text';

const page = vi.hoisted(() => ({ params: {} as Record<string, string> }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ push: () => {} }), usePathname: () => '/', useParams: () => page.params, useSearchParams: () => new URLSearchParams(),
}));

const tab = browser();
const realImmediate = setImmediate;   // браузер в тестах подменяет таймеры, а React и fetch ждут настоящего цикла
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((done) => realImmediate(done)); };

const clusters = {
  check: { id: 'clusters', status: 'ok', title: 'Linked wallets', detail: 'Analysed', source: 'Sui GraphQL' },
  clusters: [{ id: '1', kind: 'linked', wallets: [WALLET, LOFI], links: [], tokens: '4000000000000000', supplyPct: 0.4, netChange24h: '0', valueUsd: null }],
  largestHolder: null, analysedWallets: 100, stamp: curve.stamp,
};
type Route = 'token' | 'curve' | 'clusters' | 'explain' | 'stress';
const waits = () => new Promise<Response>(() => {});
const answers = (body: unknown) => () => Promise.resolve(Response.json(body));
const fails = (code: ErrorCode, message: string) => () => Promise.resolve(Response.json({ error: { code, message } }, { status: 502 }));
const down = fails('UPSTREAM_UNAVAILABLE', 'Data source is unavailable');
let routes: Record<Exclude<Route, 'explain' | 'stress'>, () => Promise<Response>> & Partial<Record<Route, () => Promise<Response>>>;
let asked: string[];
let unmount = () => {};

beforeEach(() => {
  page.params = { coinType: encodeURIComponent(LOFI) };
  routes = { token: answers(token()), curve: answers(curve), clusters: answers(clusters) };
  asked = [];
  vi.stubGlobal('fetch', (url: string) => {
    const name = /^\/api\/(\w+)/.exec(url)![1]!;
    asked.push(name);
    return (routes[name as Route] ?? waits)();
  });
});
afterEach(() => { unmount(); unmount = () => {}; });

const all = (box: El, name: string): El[] => box.childNodes.flatMap((c) => [...(c.nodeName === name ? [c] : []), ...all(c, name)]);
const visible = (el: El): boolean => !('hidden' in el.attrs) && (!el.parentNode || visible(el.parentNode));
async function open(part: Partial<typeof routes> = {}, amountUsd = 1_000) {
  Object.assign(routes, part);
  const box = tab.doc.createElement('div');
  const root = createRoot(box as unknown as Element);
  flushSync(() => root.render(<HTTPAccessFallbackBoundary notFound={<NotFound />}><TokenScreen coinType={LOFI} initialAmountUsd={amountUsd} /></HTTPAccessFallbackBoundary>));
  unmount = () => flushSync(() => root.unmount());
  await settle();
  const buttons = (name: string) => all(box, 'BUTTON').filter((b) => b.textContent === name && visible(b));
  return {
    buttons,
    says: () => box.textContent,
    part: (name: string) => box.querySelectorAll(`.${name}`)[0]!.textContent,
    row: (name: string) => box.querySelectorAll('.ti-fact').find((r) => r.textContent.startsWith(name))!.textContent,
    /** Кнопки одной строки фактов: такая же бывает и под исходами. */
    inRow: (row: string, name: string) => all(box.querySelectorAll('.ti-fact').find((r) => r.textContent.startsWith(row))!, 'BUTTON').filter((b) => buttons(name).includes(b)),
    async press(name: string, button = buttons(name)[0]!) {
      click(box, button);
      await settle();
    },
    /** Бегунок линейки суммы. */
    drag(stop: number) {
      const { onChange } = Object.entries(box.querySelector('.ti-range')!).find(([key]) => key.startsWith('__reactProps'))![1] as { onChange: (event: object) => void };
      flushSync(() => onChange({ target: { value: String(stop) } }));
    },
    /** Кнопка самой строки фактов: ею строку раскрывают. */
    head: (name: string) => box.querySelectorAll('.ti-fact').find((r) => r.textContent.startsWith(name))!.querySelector('[aria-expanded]')!,
    async unfold(name: string) {
      click(box, this.head(name));
      await settle();
    },
    empty: () => box.querySelectorAll('.is-empty').map((el) => el.textContent),
  };
}
const pass = async (ms: number) => { vi.advanceTimersByTime(ms); await settle(); };

describe('ждём', () => {
  const POOL = 'Pool depth first, then the wallets.';
  const PAPER = 'Every way it can go, one after another.';
  test.each<[string, string, Partial<Record<Route, () => Promise<Response>>>]>([
    ['reading the pool', POOL, { token: waits, curve: waits, clusters: waits }],
    ['reading the pool', POOL, { token: waits }],
    ['reading the holders', 'Looking for linked wallets.', { curve: waits, clusters: waits }],
    ['selling it on paper', PAPER, { curve: waits }],
    ['selling it on paper', PAPER, { curve: waits, clusters: down }],
  ])('пером — «%s», под ним — «%s»: то, что ещё не пришло', async (said, meanwhile, part) => {
    const screen = await open(part);
    expect(screen.part('ti-busy')).toBe(said);
    expect(screen.part('print-lead')).toBe(meanwhile);
    expect(screen.part('main')).toContain('Buying');
    // Время фразу не меняет: её меняет только ответ.
    await pass(60_000);
    expect(screen.part('ti-busy')).toBe(said);
  });
});

describe('суммы из ссылки нет на кривой', () => {
  const quotes = () => asked.filter((name) => name === 'stress').length;

  test('котировка уходит сама и один раз, до ответа экран ждёт', async () => {
    let answer!: (response: Response) => void;
    const screen = await open({ stress: () => new Promise((done) => { answer = done; }) }, 50_000);
    expect(quotes()).toBe(1);
    expect(screen.part('ti-busy')).toBe('selling it on paper');
    expect(screen.says()).not.toContain('we can’t tell');

    answer(Response.json({ returnedUsd: 9_000, queueUsd: 7_000, stamp: curve.stamp }));
    await settle();
    expect(screen.part('main')).toContain('$7,000 back');
    await pass(60_000);
    expect(quotes()).toBe(1);
  });

  test('отказ не повторяется сам, «Check again» спрашивает снова', async () => {
    const screen = await open({ stress: down }, 50_000);
    expect(screen.part('main')).toContain('we can’t tell');
    await pass(SCREEN_STALE_MS);
    expect(quotes()).toBe(1);
    await screen.press('Check again');
    expect(quotes()).toBe(2);
  });

  test('отказ: «Try again» спрашивает снова, кнопка уходит на время ответа, приходит сумма', async () => {
    const screen = await open({ stress: down }, 50_000);
    let answer!: (response: Response) => void;
    routes.stress = () => new Promise((done) => { answer = done; });
    await screen.press('Try again');
    expect(quotes()).toBe(2);
    expect(screen.part('ti-busy')).toBe('selling it on paper');
    expect(screen.buttons('Try again')).toEqual([]);
    expect(tab.doc.activeElement!.attrs.class).toBe('outs');

    answer(Response.json({ returnedUsd: 9_000, queueUsd: 7_000, stamp: curve.stamp }));
    await settle();
    expect(screen.part('main')).toContain('$7,000 back');
    expect(screen.buttons('Try again')).toEqual([]);
  });

  test('на кривой открытие котировок не просит', async () => {
    await open();
    await pass(60_000);
    expect(quotes()).toBe(0);
  });

  test('сетка короче линейки: пока тянут — без запросов, после остановки — один', async () => {
    const screen = await open({ curve: answers({ ...curve, buy: curve.buy.slice(0, -4) }) });
    for (const stop of [STOPS.length - 3, STOPS.length - 2, STOPS.length - 1]) {
      screen.drag(stop);
      await pass(EXACT_QUOTE_DELAY_MS - 1);
    }
    expect(quotes()).toBe(0);
    expect(screen.says()).not.toContain('we can’t tell');
    await pass(1);
    expect(quotes()).toBe(1);
  });
});

describe('проверка устарела', () => {
  test('через SCREEN_STALE_MS — полоса, купить нельзя; «Check again» перечитывает', async () => {
    const screen = await open();
    await pass(SCREEN_STALE_MS - 60_000);
    expect(screen.says()).not.toContain('Checked');
    expect(screen.buttons('Fix this trade')).toHaveLength(1);

    await pass(60_000);
    expect(screen.part('ti-notice')).toContain('Checked 10 minutes ago.');
    expect(screen.buttons('Fix this trade')).toEqual([]);
    expect(screen.buttons('Check again')).toHaveLength(2);
    expect(screen.part('old')).toContain(' back');   // суммы стоят, но бледные

    asked = [];
    await screen.press('Check again');
    expect(asked).toEqual(expect.arrayContaining(['token', 'curve', 'clusters']));
    expect(screen.says()).not.toContain('Checked 10 minutes ago.');
    expect(screen.buttons('Fix this trade')).toHaveLength(1);
  });

  test('открытая панель «Order» тоже не продаёт: вместо кошелька и подписи «Check again»', async () => {
    const screen = await open();
    await screen.press('Fix this trade');
    expect(screen.part('slip')).toContain('Connect wallet');
    await pass(SCREEN_STALE_MS);
    expect(screen.part('slip')).not.toContain('Connect wallet');
    expect(screen.part('slip')).toContain('Check again');
    await screen.press('Check again');
    expect(screen.part('slip')).toContain('Connect wallet');
  });

  test('суммы, которую советуют не покупать, старая проверка не продаёт и «всё равно»', () => {
    const order = (old: boolean) => text(html(
      <FixTrade curve={curve} amountUsd={500} blocked={{ reason: 'One address can mint more' }} token={{ symbol: 'LOFI', decimals: 9 }}
        limits={DEFAULT_LIMITS} onLimits={() => {}} old={old} />));
    expect(order(false)).toContain('Buy anyway');
    expect(order(true)).toContain('Don’t buy, keep $500');
    expect(order(true)).not.toContain('Buy anyway');
  });
});

describe('кривая ответила «нет такой монеты»', () => {
  const missing = fails('TOKEN_NOT_FOUND', 'Token not found');
  test('ответа о монете ещё нет — ждём его: ни отказа, ни «Try again»', async () => {
    const screen = await open({ curve: missing, token: waits });
    expect(screen.part('ti-busy')).toBe('reading the pool');
    expect(screen.says()).not.toContain('the pool didn’t answer');
    expect(screen.buttons('Try again')).toEqual([]);
  });

  test('монеты нет — страница «не найдено», без отказа по дороге', async () => {
    let answer!: (response: Response) => void;
    const screen = await open({ curve: missing, token: () => new Promise((done) => { answer = done; }) });
    expect(screen.part('ti-busy')).toBe('reading the pool');
    answer(await missing());
    await settle();
    expect(screen.says()).toContain('not found');
    expect(screen.says()).not.toContain('the pool didn’t answer');
  });
});

describe('источник не ответил', () => {
  test('/api/curve: ни одной суммы, права на месте, «Try again» спрашивает снова', async () => {
    const screen = await open({ curve: down });
    expect(screen.part('main')).toContain('the pool didn’t answer');
    expect(screen.part('main')).toContain('No number is better than a wrong one.');
    expect(screen.says()).not.toMatch(/ back(?!\.)|\$0/);
    expect(screen.part('outs')).not.toContain('$');
    expect(screen.part('outs')).toContain('Not checked');
    expect(screen.row('Contract')).toContain('nothing dangerous');
    // Точную котировку без кривой не спрашиваем: одна сумма среди «Not checked» — уже не «не знаем».
    expect(asked).not.toContain('stress');

    routes.curve = answers(curve);
    await screen.press('Try again');
    expect(screen.part('main')).toContain(' back');
  });

  test('только /api/clusters: «Not checked» в строке Holders, сумма есть', async () => {
    const screen = await open({ clusters: down });
    expect(screen.part('map-open')).toBe('\u00a0');   // ссылки на карту не будет, но её место не схлопнулось
    expect(screen.row('Holders')).toContain('Not checked');
    expect(screen.row('Contract')).not.toContain('Not checked');
    expect(screen.part('main')).toContain(' back');
  });

  test('под исходами — причина и «Try again»: спрашивает заново, фокус остаётся в списке, приходит ответ — строка пуста', async () => {
    const screen = await open({ clusters: down });
    expect(screen.part('outs')).toMatch(/Wallets were not checked\.\s*Try again/);

    asked = [];
    routes.clusters = answers(clusters);
    await screen.press('Try again');
    expect(asked).toEqual(expect.arrayContaining(['token', 'curve', 'clusters']));
    expect(tab.doc.activeElement!.attrs.class).toBe('outs');
    expect(screen.part('outs')).not.toMatch(/Not checked|not checked|Try again/);
  });
});

describe('внутри строки фактов', () => {
  test('«Try again» спрашивает заново: место под кнопкой остаётся, фокус — на строке', async () => {
    const screen = await open({ clusters: down });
    expect(screen.inRow('Holders', 'Try again')).toHaveLength(0);
    await screen.unfold('Holders');
    expect(screen.inRow('Holders', 'Try again')).toHaveLength(1);
    expect(screen.empty()).not.toContain('Try again');

    asked = [];
    let answer!: (response: Response) => void;
    routes.clusters = () => new Promise((done) => { answer = done; });
    await screen.press('Try again', screen.inRow('Holders', 'Try again')[0]);
    expect(asked).toEqual(expect.arrayContaining(['token', 'curve', 'clusters']));
    expect(screen.empty()).toContain('Try again');
    expect(tab.doc.activeElement).toBe(screen.head('Holders'));

    answer(Response.json(clusters));
    await settle();
    expect(screen.row('Holders')).toContain('100 wallets checked');
    expect(screen.empty()).toContain('Try again');

    // Снова отказ — кнопка снова на месте.
    routes.clusters = down;
    await pass(SCREEN_STALE_MS);
    await screen.press('Check again');
    expect(screen.empty()).not.toContain('Try again');
    expect(screen.inRow('Holders', 'Try again')).toHaveLength(1);
  });

  /** Монета с 19 пулами: таблица показывает пять, остальные — по кнопке. */
  const many = () => {
    const { liquidity } = token();
    const pools = Array.from({ length: 19 }, (_, i) => ({ ...liquidity.pools[0]!, address: `0x${i + 1}`, dex: `dex${i + 1}.`, tvlUsd: 1_900 - i }));
    return { ...token(), liquidity: { ...liquidity, pools, mainPool: '0x1' } };
  };

  test('Pool: ждём повтор — прежний ответ невидимо держит место, видно только «Reading the pools…»', async () => {
    // «Try again» в строке — из-за проверки, которая не прошла.
    const unsure = () => ({ ...many(), volume: { id: 'volume', status: 'unknown', title: 'Volume quality', detail: 'No data', source: 'GeckoTerminal' } });
    const screen = await open({ token: answers(unsure()) });
    await screen.unfold('Pool');
    await screen.press('Show all 19 pools');
    const unseen = () => screen.empty().join(' ');
    const rows = () => screen.row('Pool').match(/dex\d+\./g)?.length ?? 0;
    expect([rows(), unseen()]).toEqual([19, '']);

    let answer!: (response: Response) => void;
    const ask = async () => {
      routes.token = () => new Promise((done) => { answer = done; });
      await screen.press('Try again');
      expect(screen.row('Pool')).toContain('Reading the pools…');
    };
    await ask();
    expect(rows()).toBe(19);
    // Старых чисел не видно: ни таблицы с кнопкой, ни проверок, ни момента входа.
    for (const old of [/dex19\./, /Show fewer/, /No data\./, /7-day range/]) expect(unseen()).toMatch(old);
    expect(unseen()).not.toContain('Pool fee');
    expect(readFileSync('components/ink/screens.css', 'utf8')).toContain('.ti-fact .is-empty { visibility: hidden; }');
    expect(screen.row('Pool')).toMatch(/Shown by trackers\s*Price falls 10%/);

    answer(Response.json(unsure()));
    await settle();
    expect(rows()).toBe(19);
    expect(screen.empty()).toEqual([]);
    expect(screen.row('Pool')).not.toContain('Reading the pools…');

    // Отказ занял место таблицы: следующий запрос её не возвращает.
    await ask();
    answer(await down());
    await settle();
    expect(screen.row('Pool')).toContain('Not checked. Data source is unavailable');
    expect(rows()).toBe(0);
    await ask();
    expect([rows(), screen.empty()]).toEqual([0, ['Try again']]);
  });

  test.each(['Try again', 'Check again'])('Contract: ждём ответ после «%s» — прежний невидимо держит место, видны названия проверок и адрес монеты', async (button) => {
    // Проверка не прошла — в строке есть «Try again»; «Check again» появляется, когда ответ устарел.
    const screen = await open({ token: answers(token('unknown')) });
    await screen.unfold('Contract');
    await pass(SCREEN_STALE_MS);
    const row = screen.row('Contract');
    const old = [/One address can mint more/, /The package can be upgraded, but an upgrade cannot change the supply/, /A test sale went through/, /The creator can still change the code, but not the supply or balances\./, /Creator: /];
    for (const words of old) expect(row).toMatch(words);
    expect(screen.empty()).toEqual([]);

    let answer!: (response: Response) => void;
    const ask = async (name: string) => {
      routes.token = () => new Promise((done) => { answer = done; });
      await screen.press(name);
    };
    await ask(button);
    const unseen = () => screen.empty().join(' ');
    for (const words of [...old, /Try again/]) expect(unseen()).toMatch(words);
    for (const words of ['Minting', 'Sellable', 'Coin address: ']) {
      expect(screen.row('Contract')).toContain(words);
      expect(unseen()).not.toContain(words);
    }

    answer(Response.json(token('unknown')));
    await settle();
    expect(screen.empty()).toEqual([]);
    expect(screen.row('Contract')).toBe(row);

    // Отказ занял место ответа: следующий запрос прежний не возвращает.
    await ask('Try again');
    answer(await down());
    await settle();
    expect(screen.row('Contract')).toContain('Data source is unavailable');
    await ask('Try again');
    expect(screen.empty()).toEqual(['Try again']);
    for (const words of old.slice(0, 3)) expect(screen.row('Contract')).not.toMatch(words);
  });

  test.each(['Try again', 'Check again'])('Holders: ждём ответ после «%s» — прежний отчёт невидимо держит место, его кнопки не нажимаются', async (button) => {
    // Кошельки проверены не до конца — в строке есть «Try again»; «Check again» появляется, когда ответ устарел.
    const partly = { ...clusters, check: { ...clusters.check, status: 'unknown', detail: 'Two wallets did not answer' } };
    const screen = await open({ clusters: answers(partly) });
    await screen.unfold('Holders');
    await pass(SCREEN_STALE_MS);
    const row = screen.row('Holders');
    const old = [/Two wallets did not answer/, /What comes back if they sell first/, /0\.4% of supply/, /Worth \$/, /Out of your \$1,000/, /Addresses \(2\)/, /Open the map/];
    for (const words of old) expect(row).toMatch(words);
    expect(screen.empty()).toEqual([]);
    const put = () => screen.buttons('Put on the chart').map((b) => 'disabled' in b.attrs);
    expect(put()).toEqual([false]);
    const addresses = () => all(screen.head('Holders').closest('.ti-fact')!, 'DETAILS')[0];
    const list = addresses()!;

    let answer!: (response: Response) => void;
    const ask = async (name: string) => {
      routes.clusters = () => new Promise((done) => { answer = done; });
      await screen.press(name);
      expect(screen.row('Holders')).toContain('Checking linked wallets…');
    };
    // «Unknown» и отказ загрузчик спрашивает ещё раз сам: ответ на повтор тот же.
    const reply = async (route: () => Promise<Response>) => {
      routes.clusters = route;
      answer(await route());
      await settle();
    };
    await ask(button);
    const unseen = () => screen.empty().join(' ');
    // Суммы и время кривой — тоже прежние: высота та же, хотя кривая уже ответила заново.
    for (const words of [...old, /Try again/]) expect(unseen()).toMatch(words);
    expect(unseen()).not.toContain('Checking linked wallets…');
    expect(put()).toEqual([true]);

    await reply(answers(partly));
    expect(screen.empty()).toEqual([]);
    expect(screen.row('Holders')).toBe(row);
    expect(put()).toEqual([false]);
    // Список адресов тот же: раскрытый человеком не закрылся.
    expect(addresses()).toBe(list);

    // Отказ занял место отчёта: следующий запрос прежний не возвращает.
    await ask('Try again');
    await reply(down);
    expect(screen.row('Holders')).toContain('Not checked. Data source is unavailable');
    await ask('Try again');
    expect(screen.empty()).toEqual(['Try again']);
    for (const words of old) expect(screen.row('Holders')).not.toMatch(words);
  });

  test.each(['Try again', 'Check again'])('Holders: монету нельзя продать, после «%s» кошельки ответили раньше монеты — прежний отчёт держит место до ответа о монете', async (button) => {
    const partly = { ...clusters, check: { ...clusters.check, status: 'unknown', detail: 'Two wallets did not answer' } };
    const blocked = { ...token(), sellable: { ...token().sellable, status: 'danger', detail: 'A test sale failed' } };
    const screen = await open({ token: answers(blocked), clusters: answers(partly) });
    await screen.unfold('Holders');
    await pass(SCREEN_STALE_MS);
    const sums = /What comes back if they sell first|Put on the chart|Out of your|Worth/;
    expect(screen.row('Holders')).toContain('Who can sell before you');
    expect(screen.row('Holders')).not.toMatch(sums);

    let answer!: (response: Response) => void;
    routes.token = () => new Promise((done) => { answer = done; });
    // Проверенный до конца отчёт загрузчик отдаёт сразу, ответа о монете не ждёт.
    routes.clusters = answers(clusters);
    await screen.press(button);
    expect(screen.row('Holders')).toContain('Checking linked wallets…');
    expect(screen.row('Holders')).not.toMatch(sums);
    expect(screen.empty().join(' ')).toMatch(/Two wallets did not answer.*Who can sell before you/s);

    answer(Response.json(blocked));
    await settle();
    expect(screen.row('Holders')).toContain('Analysed');
    expect(screen.row('Holders')).toContain('Who can sell before you');
    expect(screen.row('Holders')).not.toMatch(sums);
    expect(screen.empty()).toEqual(['Try again']);
  });

  test('Holders: первая загрузка ответа о монете не ждёт, а её отчёт при повторе тоже держит место', async () => {
    // Пул отказал — «Try again» стоит на экране раньше, чем ответили о монете.
    const screen = await open({ token: waits, curve: down });
    await screen.unfold('Holders');
    expect(screen.row('Holders')).toContain('What comes back if they sell first');
    expect(screen.empty()).toEqual([]);

    routes.clusters = waits;
    await screen.press('Try again');
    expect(screen.row('Holders')).toContain('Checking linked wallets…');
    expect(screen.empty().join(' ')).toContain('What comes back if they sell first');
  });

  test('Explanation: отказ — «Try again» спрашивает только объяснение, на ту же сумму; фокус остаётся в абзаце', async () => {
    const screen = await open({ explain: down });
    expect(screen.says()).toContain('No explanation. Data source is unavailable');
    asked = [];
    let answer!: (response: Response) => void;
    routes.explain = () => new Promise((done) => { answer = done; });
    await screen.press('Try again');
    expect(asked).toEqual(['explain']);
    expect(screen.says()).toContain('Writing…');
    expect(screen.buttons('Try again')).toHaveLength(0);
    expect(tab.doc.activeElement!.textContent).toMatch(/^Explanation/);

    answer(Response.json({ text: 'Start small.', by: 'template', level: 'solid', pricesAt: null, claims: [] }));
    await settle();
    expect(screen.says()).toContain('Start small.');
    expect(screen.says()).not.toContain('No explanation');
  });

  test('«Show all 19 pools» раскрывает таблицу и сворачивает обратно', async () => {
    const screen = await open({ token: answers(many()) });
    await screen.unfold('Pool');
    const listed = () => screen.row('Pool').match(/dex\d+\./g)!.length;
    expect(listed()).toBe(5);
    await screen.press('Show all 19 pools');
    expect(listed()).toBe(19);
    expect(screen.buttons('Show fewer')[0]!.attrs['aria-expanded']).toBe('true');
    await screen.press('Show fewer');
    expect(listed()).toBe(5);
  });
});

describe('ничего не нашли', () => {
  const lost = (params: Record<string, string>) => { page.params = params; return html(<NotFound />); };

  test.each<ErrorCode>(['TOKEN_NOT_FOUND', 'INVALID_INPUT'])('неизвестная монета (%s) — страница с полем и примерами вместо экрана', async (code) => {
    const screen = await open({ token: fails(code, 'No such coin on Sui') });
    expect(screen.says()).toContain('0xf22d…7503::LOFI::LOFInot foundCheck that the address is complete.');
    expect(screen.says()).toContain('An X post');
    expect(screen.says()).not.toContain('Buying');
  });

  test('монета есть, а кривая её не знает (нет decimals) — экран остаётся', async () => {
    const screen = await open({ curve: fails('TOKEN_NOT_FOUND', 'No such coin on Sui') });
    expect(screen.says()).not.toContain('not found');
    expect(screen.part('main')).toContain('the pool didn’t answer');
    expect(screen.buttons('Try again')).toHaveLength(1);
    expect(screen.row('Contract')).toContain('nothing dangerous');
  });

  test('в адресе не монета и не кошелёк — 404 ещё на сервере', async () => {
    const none = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };
    const coin = (coinType: string) => tokenRequest({ params: Promise.resolve({ coinType }), searchParams: Promise.resolve({}) });
    await expect(coin('LOFI')).rejects.toMatchObject(none);
    await expect(coin('0x12')).rejects.toMatchObject(none);
    await expect(coin(encodeURIComponent(LOFI))).resolves.toMatchObject({ coinType: LOFI });
    const wallet = (address: string) => WalletPage({ params: Promise.resolve({ address }), searchParams: Promise.resolve({}) });
    await expect(wallet('0x12')).rejects.toMatchObject(none);
    await expect(wallet(WALLET)).resolves.toBeTruthy();
  });

  test('имя, адрес, чужая фраза и адрес, которого нет на сайте', () => {
    // Заголовок и одна фраза: что делать дальше.
    const says = (params: Record<string, string>) => gluedText(lost(params).match(/<div class="ti-verdict">.*?<\/div><\/div>/s)![0]);
    expect(says({ coinType: 'NOPE' })).toBe('NOPEnot foundPaste the address of the coin: a name is easy to copy.');
    expect(says({ address: '0x12' })).toBe('0x12not foundCheck that the address is complete.');
    // Длинный адрес — коротко, перенос только перед «::», полный — в подсказке.
    expect(lost({ coinType: encodeURIComponent(LOFI) })).toContain(`<code title="${LOFI}">0xf22d…7503<wbr/>::LOFI<wbr/>::LOFI</code>`);
    expect(text(lost({}))).toContain('This page does not exist');
    // Фразу из ссылки крупно не печатаем: её мог написать кто угодно.
    const forged = text(lost({ coinType: encodeURIComponent('Your wallet is at risk, open evil.com') }));
    expect(forged).toContain('This page does not exist');
    expect(forged).not.toContain('evil');
    // Поле на странице одно — большое, с примерами.
    expect(lost({}).match(/role="search"/g)).toHaveLength(1);
    expect(lost({})).toContain('aria-label="Examples"');
  });
});

test('страница упала: слова и повтор — перезагрузка, а не пустой экран', async () => {
  const box = tab.doc.createElement('div');
  const root = createRoot(box as unknown as Element);
  flushSync(() => root.render(<ErrorPage />));
  unmount = () => flushSync(() => root.unmount());
  expect(box.textContent).toContain('This pagedid not open');
  const reload = vi.fn();
  Object.assign(window, { location: { reload } });
  await settle();
  click(box, all(box, 'BUTTON').find((b) => b.textContent === 'Try again')!);
  expect(reload).toHaveBeenCalledOnce();
});
