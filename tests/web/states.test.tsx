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
import { COIN, curve, LOFI, token, WALLET } from '../../e2e/mocks';
import type { ErrorCode } from '../../src/contracts';
import { browser, click, type El } from './dom.ts';
import { gluedText, text } from './text';

const page = vi.hoisted(() => ({ params: {} as Record<string, string> }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));   // it does not work outside a request
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ push: () => {} }), usePathname: () => '/', useParams: () => page.params, useSearchParams: () => new URLSearchParams(),
}));

const tab = browser();
const realImmediate = setImmediate;   // browser() replaces the timers in the tests, while React and fetch wait for the real loop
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
async function open(part: Partial<typeof routes> = {}, amountUsd = 1_000, coinType = COIN) {
  Object.assign(routes, part);
  const box = tab.doc.createElement('div');
  const root = createRoot(box as unknown as Element);
  flushSync(() => root.render(<HTTPAccessFallbackBoundary notFound={<NotFound />}><TokenScreen coinType={coinType} initialAmountUsd={amountUsd} /></HTTPAccessFallbackBoundary>));
  unmount = () => flushSync(() => root.unmount());
  await settle();
  const buttons = (name: string) => all(box, 'BUTTON').filter((b) => b.textContent === name && visible(b));
  return {
    buttons,
    says: () => box.textContent,
    part: (name: string) => box.querySelectorAll(`.${name}`)[0]!.textContent,
    /** What is checked one after another: the values that are written and the box with the line of the pen. */
    boxes: () => (box.querySelector('.ti-boxes')?.childNodes ?? []).map((one) => ({ name: one.childNodes[0]!.textContent, value: one.childNodes[1]!.textContent,
      line: one.querySelectorAll('.ti-progress').some((el) => !('data-got' in el.attrs)) })),
    /** What a screen reader hears. */
    heard(name: string) {
      const words = (el: El): string => (el.attrs['aria-hidden'] === 'true' ? '' : `${el.data}${el.childNodes.map(words).join(' ')}`);
      return words(box.querySelector(`.${name}`)!).replace(/\s+/g, ' ');
    },
    row: (name: string) => box.querySelectorAll('.ti-fact').find((r) => r.textContent.startsWith(name))!.textContent,
    /** Buttons of a single fact row: the outcomes may have the same one under them. */
    inRow: (row: string, name: string) => all(box.querySelectorAll('.ti-fact').find((r) => r.textContent.startsWith(row))!, 'BUTTON').filter((b) => buttons(name).includes(b)),
    async press(name: string, button = buttons(name)[0]!) {
      click(box, button);
      await settle();
    },
    /** The slider of the amount ruler. */
    drag(stop: number) {
      const { onChange } = Object.entries(box.querySelector('.ti-range')!).find(([key]) => key.startsWith('__reactProps'))![1] as { onChange: (event: object) => void };
      flushSync(() => onChange({ target: { value: String(stop) } }));
    },
    /** The button of the fact row itself: it expands the row. */
    head: (name: string) => box.querySelectorAll('.ti-fact').find((r) => r.textContent.startsWith(name))!.querySelector('[aria-expanded]')!,
    async unfold(name: string) {
      click(box, this.head(name));
      await settle();
    },
    empty: () => box.querySelectorAll('.is-empty').map((el) => el.textContent),
  };
}
const pass = async (ms: number) => { vi.advanceTimersByTime(ms); await settle(); };

test('LOFI opens on the middle outcome, any other coin on linked wallets; the verdict is the same', async () => {
  const main = async (coinType: string) => {
    const screen = await open({}, 1_000, coinType);
    const said = [screen.part('main'), screen.part('level').split('.')[0]];
    unmount();
    return said;
  };
  const [[lofi, level], [other, same]] = [await main(LOFI), await main(COIN)];
  expect(lofi).toContain('bought and 1% of supply sells first.');
  expect(other).toContain('bought and linked wallets sell their 0.4% of supply first.');
  expect(level).toBe(same);
});

describe('waiting', () => {
  test.each<[string, string[], number, Partial<Record<Route, () => Promise<Response>>>]>([
    ['nothing has arrived', ['', '', ''], 0, { token: waits, curve: waits, clusters: waits }],
    ['the wallets came first, they are counted with the coin', ['', '', ''], 0, { token: waits, curve: waits }],
    ['the pool is read', ['$120K', '', ''], 1, { curve: waits, clusters: waits }],
    ['only the exit is awaited', ['$120K', '', '2'], 1, { curve: waits }],
    ['the wallets failed', ['$120K', '', 'Not checked'], 1, { curve: waits, clusters: down }],
  ])('one phrase for the whole check; the boxes show what has arrived and where the pen is now: %s', async (_, values, now, part) => {
    const screen = await open(part);
    const seen = () => ({ said: screen.part('ti-busy'), values: screen.boxes().map((box) => box.value), now: screen.boxes().findIndex((box) => box.line) });
    expect(seen()).toEqual({ said: 'reading the pool', values, now });
    // The page of the answer, with empty lines in place of the numbers.
    expect(screen.part('main')).toMatch(/Buying (COIN|LOFI).*for \$1,000.*if price returns to where it was before you bought.*To break even, the price has to rise/);
    expect(screen.part('main')).not.toMatch(/[\d,]+ back|−\d|rise \d/);
    // Time changes nothing here, only a response does.
    await pass(60_000);
    expect(seen()).toEqual({ said: 'reading the pool', values, now });
  });

  test('a screen reader hears what is awaited, without the lines that are still empty', async () => {
    const screen = await open({ token: waits, curve: waits, clusters: waits });
    expect(screen.heard('main')).toMatch(/for \$1,000 reading the pool Pool depth first, then the wallets\./);
    expect(screen.heard('main')).not.toMatch(/break even|if price returns/);
  });
});

describe('the amount from the link is not on the curve', () => {
  const quotes = () => asked.filter((name) => name === 'stress').length;

  test('the quote is requested by itself and once, the screen waits for the response', async () => {
    let answer!: (response: Response) => void;
    const screen = await open({ stress: () => new Promise((done) => { answer = done; }) }, 50_000);
    expect(quotes()).toBe(1);
    expect(screen.part('ti-busy')).toBe('reading the pool');
    expect(screen.says()).not.toContain('we can’t tell');

    answer(Response.json({ returnedUsd: 9_000, queueUsd: 7_000, stamp: curve.stamp }));
    await settle();
    expect(screen.part('main')).toContain('$7,000 back');
    await pass(60_000);
    expect(quotes()).toBe(1);
  });

  test("a failure is not repeated by itself, 'Check again' asks again", async () => {
    const screen = await open({ stress: down }, 50_000);
    expect(screen.part('main')).toContain('we can’t tell');
    await pass(SCREEN_STALE_MS);
    expect(quotes()).toBe(1);
    await screen.press('Check again');
    expect(quotes()).toBe(2);
  });

  test("failure: 'Try again' asks again, the button goes away while waiting, the amount arrives", async () => {
    const screen = await open({ stress: down }, 50_000);
    let answer!: (response: Response) => void;
    routes.stress = () => new Promise((done) => { answer = done; });
    await screen.press('Try again');
    expect(quotes()).toBe(2);
    expect(screen.part('ti-busy')).toBe('reading the pool');
    expect(screen.buttons('Try again')).toEqual([]);
    expect(tab.doc.activeElement!.attrs.class).toBe('outs');

    answer(Response.json({ returnedUsd: 9_000, queueUsd: 7_000, stamp: curve.stamp }));
    await settle();
    expect(screen.part('main')).toContain('$7,000 back');
    expect(screen.buttons('Try again')).toEqual([]);
  });

  test('on the curve, opening requests no quotes', async () => {
    await open();
    await pass(60_000);
    expect(quotes()).toBe(0);
  });

  test('the grid is shorter than the ruler: no requests while dragging, one after the stop', async () => {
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

describe('the check is stale', () => {
  test("after SCREEN_STALE_MS there is a bar and buying is not possible; 'Check again' reads everything again", async () => {
    const screen = await open();
    await pass(SCREEN_STALE_MS - 60_000);
    expect(screen.says()).not.toContain('Checked');
    expect(screen.buttons('Fix this trade')).toHaveLength(1);

    await pass(60_000);
    expect(screen.part('ti-notice')).toContain('Checked 10 minutes ago.');
    expect(screen.buttons('Fix this trade')).toEqual([]);
    expect(screen.buttons('Check again')).toHaveLength(2);
    expect(screen.part('old')).toContain(' back');   // the amounts are there but pale

    asked = [];
    await screen.press('Check again');
    expect(asked).toEqual(expect.arrayContaining(['token', 'curve', 'clusters']));
    expect(screen.says()).not.toContain('Checked 10 minutes ago.');
    expect(screen.buttons('Fix this trade')).toHaveLength(1);
  });

  test("an open 'Order' panel does not sell either: 'Check again' instead of the wallet and the signature", async () => {
    const screen = await open();
    await screen.press('Fix this trade');
    expect(screen.part('slip')).toContain('Connect wallet');
    await pass(SCREEN_STALE_MS);
    expect(screen.part('slip')).not.toContain('Connect wallet');
    expect(screen.part('slip')).toContain('Check again');
    await screen.press('Check again');
    expect(screen.part('slip')).toContain('Connect wallet');
  });

  test("a stale check does not sell an amount that it advises against, not even 'anyway'", () => {
    const order = (old: boolean) => text(html(
      <FixTrade curve={curve} amountUsd={500} blocked={{ reason: 'One address can mint more' }} token={{ symbol: 'LOFI', decimals: 9 }}
        limits={DEFAULT_LIMITS} onLimits={() => {}} old={old} />));
    expect(order(false)).toContain('Buy anyway');
    expect(order(true)).toContain('Don’t buy, keep $500');
    expect(order(true)).not.toContain('Buy anyway');
  });
});

describe("the curve answered 'no such coin'", () => {
  const missing = fails('TOKEN_NOT_FOUND', 'Token not found');
  test("there is no token response yet, so it is awaited: no failure and no 'Try again'", async () => {
    const screen = await open({ curve: missing, token: waits });
    expect(screen.part('ti-busy')).toBe('reading the pool');
    expect(screen.says()).not.toContain('the pool didn’t answer');
    expect(screen.buttons('Try again')).toEqual([]);
  });

  test("no such coin: the 'not found' page, without a failure on the way", async () => {
    let answer!: (response: Response) => void;
    const screen = await open({ curve: missing, token: () => new Promise((done) => { answer = done; }) });
    expect(screen.part('ti-busy')).toBe('reading the pool');
    answer(await missing());
    await settle();
    expect(screen.says()).toContain('not found');
    expect(screen.says()).not.toContain('the pool didn’t answer');
  });
});

describe('the source did not respond', () => {
  test("/api/curve: no amounts at all, the rights are there, 'Try again' asks again", async () => {
    const screen = await open({ curve: down });
    expect(screen.part('main')).toContain('the pool didn’t answer');
    expect(screen.part('main')).toContain('No number is better than a wrong one.');
    expect(screen.says()).not.toMatch(/ back(?!\.)|\$0/);
    expect(screen.part('outs')).not.toContain('$');
    expect(screen.part('outs')).toContain('Not checked');
    expect(screen.row('Contract')).toContain('nothing dangerous');
    // The exact quote is not requested without the curve: one amount among "Not checked" is no longer "we don’t
    // know".
    expect(asked).not.toContain('stress');

    routes.curve = answers(curve);
    await screen.press('Try again');
    expect(screen.part('main')).toContain(' back');
  });

  test("only /api/clusters: 'Not checked' in the Holders row, the amount is there", async () => {
    const screen = await open({ clusters: down });
    expect(screen.part('map-open')).toBe('\u00a0');   // there will be no map link, but its space did not collapse
    expect(screen.row('Holders')).toContain('Not checked');
    expect(screen.row('Contract')).not.toContain('Not checked');
    expect(screen.part('main')).toContain(' back');
  });

  test("under the outcomes there is a reason and 'Try again': it asks again, focus stays in the list, and once the response arrives the line is empty", async () => {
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

describe('inside a fact row', () => {
  test("'Try again' asks again: the space under the button stays, focus is on the row", async () => {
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

    // Another failure: the button is back in place.
    routes.clusters = down;
    await pass(SCREEN_STALE_MS);
    await screen.press('Check again');
    expect(screen.empty()).not.toContain('Try again');
    expect(screen.inRow('Holders', 'Try again')).toHaveLength(1);
  });

  /** A coin with 19 pools: the table shows five, the others are behind a button. */
  const many = () => {
    const { liquidity } = token();
    const pools = Array.from({ length: 19 }, (_, i) => ({ ...liquidity.pools[0]!, address: `0x${i + 1}`, dex: `dex${i + 1}.`, tvlUsd: 1_900 - i }));
    return { ...token(), liquidity: { ...liquidity, pools, mainPool: '0x1' } };
  };

  test("Pool: while the retry is awaited the previous answer invisibly holds the space, only 'Reading the pools…' is visible", async () => {
    // "Try again" is in the row because of a check that did not pass.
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
    // The old numbers are not visible: neither the table with its button nor the checks nor entry timing.
    for (const old of [/dex19\./, /Show fewer/, /No data\./, /7-day range/]) expect(unseen()).toMatch(old);
    expect(unseen()).not.toContain('Pool fee');
    expect(readFileSync('components/ink/screens.css', 'utf8')).toContain('.ti-fact .is-empty { visibility: hidden; }');
    expect(screen.row('Pool')).toMatch(/Shown by trackers\s*Price falls 10%/);

    answer(Response.json(unsure()));
    await settle();
    expect(rows()).toBe(19);
    expect(screen.empty()).toEqual([]);
    expect(screen.row('Pool')).not.toContain('Reading the pools…');

    // A failure took the place of the table: the next request does not bring it back.
    await ask();
    answer(await down());
    await settle();
    expect(screen.row('Pool')).toContain('Not checked. Data source is unavailable');
    expect(rows()).toBe(0);
    await ask();
    expect([rows(), screen.empty()]).toEqual([0, ['Try again']]);
  });

  test.each(['Try again', 'Check again'])("Contract: while the response after '%s' is awaited the previous one invisibly holds the space, the check names and the coin address are visible", async (button) => {
    // A check did not pass, so the row has "Try again"; "Check again" appears when the answer is stale.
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

    // A failure took the place of the answer: the next request does not bring the previous one back.
    await ask('Try again');
    answer(await down());
    await settle();
    expect(screen.row('Contract')).toContain('Data source is unavailable');
    await ask('Try again');
    expect(screen.empty()).toEqual(['Try again']);
    for (const words of old.slice(0, 3)) expect(screen.row('Contract')).not.toMatch(words);
  });

  test.each(['Try again', 'Check again'])("Holders: while the response after '%s' is awaited the previous report invisibly holds the space and its buttons cannot be pressed", async (button) => {
    // The wallets are not fully checked, so the row has "Try again"; "Check again" appears when the answer is stale.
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
    // The loader itself asks once more after "Unknown" and after a failure: the answer to the retry is the same.
    const reply = async (route: () => Promise<Response>) => {
      routes.clusters = route;
      answer(await route());
      await settle();
    };
    await ask(button);
    const unseen = () => screen.empty().join(' ');
    // The amounts and the curve time are the previous ones too: the height is the same although the curve has already
    // answered again.
    for (const words of [...old, /Try again/]) expect(unseen()).toMatch(words);
    expect(unseen()).not.toContain('Checking linked wallets…');
    expect(put()).toEqual([true]);

    await reply(answers(partly));
    expect(screen.empty()).toEqual([]);
    expect(screen.row('Holders')).toBe(row);
    expect(put()).toEqual([false]);
    // The list of addresses is the same: one that a person expanded did not close.
    expect(addresses()).toBe(list);

    // A failure took the place of the report: the next request does not bring the previous one back.
    await ask('Try again');
    await reply(down);
    expect(screen.row('Holders')).toContain('Not checked. Data source is unavailable');
    await ask('Try again');
    expect(screen.empty()).toEqual(['Try again']);
    for (const words of old) expect(screen.row('Holders')).not.toMatch(words);
  });

  test.each(['Try again', 'Check again'])("Holders: the coin cannot be sold and after '%s' the wallets answered before the token: the previous report holds the space until the token response", async (button) => {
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
    // The loader returns a fully checked report at once and does not wait for the token response.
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

  test('Holders: the first load does not wait for the token response, and its report holds the space on a retry too', async () => {
    // The pool failed: "Try again" is on the screen before the token response.
    const screen = await open({ token: waits, curve: down });
    await screen.unfold('Holders');
    expect(screen.row('Holders')).toContain('What comes back if they sell first');
    expect(screen.empty()).toEqual([]);

    routes.clusters = waits;
    await screen.press('Try again');
    expect(screen.row('Holders')).toContain('Checking linked wallets…');
    expect(screen.empty().join(' ')).toContain('What comes back if they sell first');
  });

  test("Explanation: failure: 'Try again' requests only the explanation, for the same amount; focus stays in the paragraph", async () => {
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

  test("'Show all 19 pools' expands the table and collapses it back", async () => {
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

describe('nothing found', () => {
  const lost = (params: Record<string, string>) => { page.params = params; return html(<NotFound />); };

  test.each<ErrorCode>(['TOKEN_NOT_FOUND', 'INVALID_INPUT'])('unknown coin (%s): a page with a field and examples instead of the screen', async (code) => {
    const screen = await open({ token: fails(code, 'No such coin on Sui') });
    expect(screen.says()).toContain('0xf22d…7503::LOFI::LOFInot foundCheck that the address is complete.');
    expect(screen.says()).toContain('An X post');
    expect(screen.says()).not.toContain('Buying');
  });

  test('the coin exists but the curve does not know it (no decimals): the screen stays', async () => {
    const screen = await open({ curve: fails('TOKEN_NOT_FOUND', 'No such coin on Sui') });
    expect(screen.says()).not.toContain('not found');
    expect(screen.part('main')).toContain('the pool didn’t answer');
    expect(screen.buttons('Try again')).toHaveLength(1);
    expect(screen.row('Contract')).toContain('nothing dangerous');
  });

  test('the address is neither a coin nor a wallet: a 404 already on the server', async () => {
    const none = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };
    const coin = (coinType: string) => tokenRequest({ params: Promise.resolve({ coinType }), searchParams: Promise.resolve({}) });
    await expect(coin('LOFI')).rejects.toMatchObject(none);
    await expect(coin('0x12')).rejects.toMatchObject(none);
    await expect(coin(encodeURIComponent(LOFI))).resolves.toMatchObject({ coinType: LOFI });
    const wallet = (address: string) => WalletPage({ params: Promise.resolve({ address }) });
    await expect(wallet('0x12')).rejects.toMatchObject(none);
    await expect(wallet(WALLET)).resolves.toBeTruthy();
  });

  test('a name, an address, a foreign phrase and an address that the site does not have', () => {
    // The heading and one phrase: what to do next.
    const says = (params: Record<string, string>) => gluedText(lost(params).match(/<div class="ti-verdict">.*?<\/div><\/div>/s)![0]);
    expect(says({ coinType: 'NOPE' })).toBe('NOPEnot foundPaste the address of the coin: a name is easy to copy.');
    expect(says({ address: '0x12' })).toBe('0x12not foundCheck that the address is complete.');
    // A long address is short, wraps only before "::", the full one is in the tooltip.
    expect(lost({ coinType: encodeURIComponent(LOFI) })).toContain(`<code title="${LOFI}">0xf22d…7503<wbr/>::LOFI<wbr/>::LOFI</code>`);
    expect(text(lost({}))).toContain('This page does not exist');
    // A phrase from a link is not printed large: anyone could have written it.
    const forged = text(lost({ coinType: encodeURIComponent('Your wallet is at risk, open evil.com') }));
    expect(forged).toContain('This page does not exist');
    expect(forged).not.toContain('evil');
    // The page has a single field, a large one with examples.
    expect(lost({}).match(/role="search"/g)).toHaveLength(1);
    expect(lost({})).toContain('aria-label="Examples"');
  });
});

test('the page crashed: words and a retry that reloads, not an empty screen', async () => {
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
