import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { lastStep } from '../../components/ink/chart.tsx';
import { TokenScreen } from '../../components/token-screen';
import { Find } from '../../components/top-bar/find';
import { type Plan, planText, readPlan, toggled } from '../../components/token-screen/scenario.ts';
import { inPen, usd } from '../../components/ink/pen.ts';
import { savePost } from '../../components/post-memo';
import { buy, queueUsd, returnedUsd, sell } from '../../lib/curve.ts';
import { EXACT_QUOTE_DELAY_MS, SUI_DROP_PCT } from '../../lib/thresholds.ts';
import { COIN, curve, token } from '../../e2e/mocks';
import type { ClusterReport, ResolveResult, Status } from '../../src/contracts';
import { browser, type El } from './dom.ts';

/** The real one: timers are fake in the tests, but response parsing and the React scheduler are not. */
const turn = setImmediate;
/** The address known to the router: a step or two behind window.location. */
let search = '';
const push = vi.hoisted(() => vi.fn<(href: string) => void>());
vi.mock('next/navigation', () => ({
  usePathname: () => '/', useSearchParams: () => new URLSearchParams(search), useRouter: () => ({ push }),
}));

// Next link prefetching needs a real browser.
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
/** Amounts for which an explanation was requested. */
let explained: number[];
/** What the search in the bar found. */
let found: ResolveResult;
/** The response that is held back; the others arrive at once. */
let held: Promise<unknown> | undefined;
beforeEach(() => {
  search = '';
  asked = [];
  explained = [];
  held = undefined;
  push.mockReset();
});

/**
 * `served` is the amount the server built the page with: after "Back" it stays the same while the address is
 * already new. `down` is the route that failed.
 */
async function open(own = '', { mint, amountUsd = 1_000, served = amountUsd, down = '' }: { mint?: Status; amountUsd?: number; served?: number; down?: string } = {}) {
  const url = new URL(`https://thinice.test/t/${encodeURIComponent(COIN)}?amount=${amountUsd}${own && `&own=${own}`}`);
  search = url.search;
  const location = { href: url.href, origin: url.origin };
  // As in Next: window.location changes at once, useSearchParams later (transition), and the server does not rebuild
  // the page.
  const history = { replaceState: (_: unknown, __: string, to: URL) => { location.href = to.href; } };
  Object.assign(window, { location, history });
  vi.stubGlobal('sessionStorage', { getItem: () => null });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  const answers: Record<string, unknown> = { '/api/token': token(mint), '/api/curve': curve, '/api/clusters': report };
  vi.stubGlobal('fetch', async (to: string, init?: RequestInit) => {
    const path = to.split('?')[0]!;
    asked.push(path);
    if (path === '/api/explain') explained.push((JSON.parse(String(init!.body)) as { amountUsd: number }).amountUsd);
    if (path === '/api/clusters') await held;
    const body = path === '/api/resolve' ? found : path === down ? undefined : answers[path];
    return new Response(JSON.stringify(body ?? { error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Data source is unavailable' } }), { status: body ? 200 : 502 });
  });
  const box = tab.doc.createElement('div');
  const root = createRoot(box as unknown as Element);
  const render = () => flushSync(() => root.render(<><Find /><TokenScreen coinType={COIN} initialAmountUsd={served} /></>));
  render();
  opened.push(() => flushSync(() => root.unmount()));
  const settle = async (ms = 0) => {
    await vi.advanceTimersByTimeAsync(ms);
    for (let i = 0; i < 20; i++) await new Promise(turn);
  };
  await settle();

  const all = (cls: string) => box.querySelectorAll(`.${cls}`);
  /** The router reached this address. */
  const routed = async (href: string) => {
    search = new URL(href).search;
    render();
    await settle();
  };
  const named = (el: El) => el.attrs['aria-label'] ?? el.textContent;
  const find = (cls: string, words: string) => {
    const el = all(cls).find((e) => named(e).startsWith(words));
    if (!el) throw new Error(`No "${words}" among: ${all(cls).map(named).join(' | ')}`);
    return el;
  };
  /** The React root listens for the event, so the target is set by hand: this DOM has no bubbling. */
  const fire = (type: string, el: El, part: object = {}) =>
    flushSync(() => { box.dispatchEvent(Object.defineProperty(Object.assign(new Event(type), part), 'target', { value: el })); });
  /** The handler of an element: React needs a real browser for an input field, so the handler itself is called. */
  const on = (el: El, name: string, event: object) => {
    const props = Object.entries(el).find(([key]) => key.startsWith('__reactProps'))![1] as Record<string, (event: object) => void>;
    flushSync(() => props[name]!(event));
  };
  return {
    settle, all, find, location, history, routed,
    /** Search in the bar: typed, pressed Enter, the response arrived. */
    seek: async (result: ResolveResult) => {
      found = result;
      const field = all('q')[0]!.childNodes.find((el) => el.nodeName === 'INPUT')!;
      on(field, 'onFocus', {});
      on(field, 'onChange', { target: { value: 'x' } });
      on(all('find')[0]!, 'onSubmit', { preventDefault() {} });
      await settle();
    },
    /** The amount ruler. */
    drag: (value: string) => on(all('ti-range')[0]!, 'onChange', { target: { value } }),
    /**
     * A transition after which the page is the same (key did not change): a link to the opening amount, then
     * "Back".
     */
    go: async (to: string) => {
      history.replaceState(null, '', new URL(to, location.href));
      await routed(location.href);
    },
    click: (cls: string, words: string) => fire('click', find(cls, words)),
    key: (words: string, key: string, times = 1) => { for (let i = 0; i < times; i++) fire('keydown', find('ti-tag', words), { key }); },
    said: () => all('main')[0]!.textContent,
    own: () => new URL(location.href).searchParams.get('own'),
    /** Marked rows: events in the list or an outcome among the ready ones. */
    ticked: () => all('ti-event').filter((e) => e.attrs['aria-checked'] === 'true').map((e) => e.childNodes[1]!.textContent),
    marked: () => all('ti-scenario').filter((e) => e.attrs['aria-pressed'] === 'true').map((e) => e.childNodes[0]!.textContent),
    tags: () => all('ti-tag').map((e) => `${named(e)} ${e.attrs['aria-valuetext']}`),
  };
}
const BUYING = 'if price returns to where it was before you bought';

test("'Worst case' is at every row of the list, including a world event; an own scenario does not have it", async () => {
  const page = await open();
  page.click('ti-scenario', 'SUI falls');
  expect(page.said()).toContain(`Worst case ${back(10_000_000)} if 1% of supply sells first`);
  page.click('ti-scenario', '1% of supply');
  expect(page.said()).toContain('This is the worst case');
  page.click('own-open', 'Make your own');
  expect(page.said()).not.toMatch(/worst case/i);
});

describe("the 'Before you sell' list", () => {
  test('a tick changes the amount, the text, the tags and the address without a single request', async () => {
    const page = await open();
    const before = asked.length;
    expect(page.said()).toContain(`${back(GROUP)} back`);
    expect(page.tags()).toEqual([]);                     // a ready outcome is only for viewing

    page.click('own-open', 'Make your own');
    expect(page.ticked()).toEqual(['3 linked wallets sell']);
    expect(page.said()).toContain(`${back(GROUP)} back`);
    expect(tab.doc.activeElement).toBe(page.all('outs')[0]);   // the pressed button is gone

    page.click('ti-event', 'SUI falls');
    expect(page.said()).toContain(`${inPen(queueUsd(curve, 1_000, GROUP)! * (1 - SUI_DROP_PCT / 100))} back`);
    expect(page.said()).toContain(`${BUYING}, 3 linked wallets sell their 0.8% of supply first, and SUI falls 10%.`);
    page.click('ti-event', 'The largest among');
    page.click('ti-event', 'SUI falls');
    expect(page.said()).toContain(`${back(GROUP + HOLDER)} back`);
    expect(page.said()).toContain(`${BUYING}, 3 linked wallets sell their 0.8% of supply first, and the largest among analysed wallets sells their 0.4% of supply first.`);
    expect(page.tags().map((tag) => tag.replace(/ \d+ h$/, ''))).toEqual(['When: 3 linked wallets sell', 'When: The largest among analysed wallets sells', 'When you sell']);

    // The hour in the list is the same as at the tag.
    for (const row of page.all('ti-event').filter((e) => e.attrs['aria-checked'] === 'true')) {
      expect(page.tags()).toContain(`When: ${row.childNodes[1]!.textContent} ${row.childNodes[2]!.textContent}`);
    }
    await page.settle(5_000);
    expect(asked).toHaveLength(before);
  });

  test("only events of this coin: without rights there is no minting, 'sales are blocked' is neither offered nor taken from the address", async () => {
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

  test('share of supply: 0.2% is the same amount as queueUsd; one is marked; the ice level does not depend on shares', async () => {
    const page = await open('sell.11');
    const supply = Number(token().rights.token.supply) / 1e9;
    // The row names the reason only while the phrase does not have it, so the word is compared.
    const level = () => page.find('level', 'Verdict').textContent.split('.')[0];
    const ice = level();
    page.click('own-open', 'Make your own');
    for (const pct of [0.2, 0.5, 1]) {
      page.click('ti-event', `${pct}%`);
      expect(page.ticked()).toEqual([`${pct}% of supply sells`]);
      expect(page.said()).toContain(`${back((supply * pct) / 100)} back`);
      expect(level()).toBe(ice);
    }
    // 1% is among the ready outcomes, so it is marked.
    page.click('ti-text', 'Done');
    expect(page.marked()).toEqual(['1% of supply sells']);
  });
});

describe('black tags', () => {
  test('the order does not change the amount while the set before you is the same; selling before everyone does change it', async () => {
    const page = await open('linked-1.4_holder.7_sell.10');
    const sum = `${back(GROUP + HOLDER)} back`;
    expect(page.said()).toContain(sum);
    page.key('When: 3 linked', 'ArrowRight', 5);         // now the group is after the holder
    await page.settle(EXACT_QUOTE_DELAY_MS);
    expect(page.own()).toBe('linked-1.9_holder.7_sell.10');
    expect(page.said()).toContain(sum);
    page.key('When: The largest', 'Home');
    expect(page.said()).toContain(sum);
    page.key('When you sell', 'ArrowLeft', 2);           // the group now sells after you
    expect(page.said()).toContain(`${back(HOLDER)} back`);
    expect(page.marked()).toEqual(['Largest holder sells 0.4%']);
    expect(page.tags()).toContain('When: 3 linked wallets sell 20 h');
  });

  test('a removed tag brings the ready outcome back: it is marked and the amount is its own', async () => {
    const page = await open('linked-1.3_sui.6_sell.11');
    expect(page.marked()).toEqual([]);
    page.key('When: SUI', 'Delete');
    expect(page.marked()).toEqual(['Linked wallets sell 0.8%']);
    expect(page.said()).toContain(`${back(GROUP)} back`);
    expect(page.find('ti-scenario', 'Linked wallets').textContent).toContain(back(GROUP));
    expect(tab.doc.activeElement?.attrs['aria-label']).toBe('When: 3 linked wallets sell');   // focus is not lost
    page.click('ti-tag-drop', 'Remove 3 linked');
    expect(page.marked()).toEqual(['You sell first']);
    page.key('When you sell', 'Delete');                 // your own sale is always there
    expect(page.tags()).toEqual(['When you sell 24 h']);
    // A ready outcome is no longer an own scenario: no tags and nothing in the address.
    page.click('ti-scenario', 'All big sellers');
    expect(page.marked()).toEqual(['All big sellers sell 1.2%']);
    expect(page.tags()).toEqual([]);
    await page.settle(EXACT_QUOTE_DELAY_MS);
    expect(page.own()).toBeNull();
  });

  test("'Put on the chart' in the Holders row adds the same seller, 'Take off' removes it", async () => {
    const page = await open();
    const before = asked.length;
    page.click('ti-fact-row', 'Holders');
    page.click('ti-btn', 'Put on the chart');            // the group is already on the chart, so the button is at the holder
    expect(page.marked()).toEqual(['All big sellers sell 1.2%']);
    expect(page.said()).toContain(`${back(GROUP + HOLDER)} back`);
    page.click('ti-btn', 'Take off the chart');          // the first one is at the group
    expect(page.marked()).toEqual(['Largest holder sells 0.4%']);
    page.click('own-open', 'Make your own');
    expect(page.ticked()).toEqual(['The largest among analysed wallets sells']);
    expect(asked).toHaveLength(before);
  });
});

describe("the 'Order' panel computes from the scenario in the phrase", () => {
  const PAID = 3_000;                                    // the ice holds $928: the plan is four parts of $750
  const order = async (mint?: Status) => {
    const page = await open('', { mint, amountUsd: PAID });
    page.click('ti-btn', 'Fix this trade');
    page.click('ti-fact-row', 'Holders');
    const before = asked.length;
    return { ...page, slip: () => page.all('slip')[0]!.textContent, quiet: () => expect(asked).toHaveLength(before) };
  };

  test("'don’t buy it': 'Comes back' is the amount in the phrase and changes together with it", async () => {
    const page = await order('danger');
    expect(page.said()).toContain(`${back(GROUP, PAID)} back`);
    expect(page.slip()).toContain(`Comes back${back(GROUP, PAID)}don’t buy it`);
    expect(page.slip()).toContain(`${BUYING} and linked wallets sell their 0.8% of supply first.`);
    page.click('ti-btn', 'Put on the chart');            // the holder as well
    expect(page.said()).toContain(`${back(GROUP + HOLDER, PAID)} back`);
    expect(page.slip()).toContain(`Comes back${back(GROUP + HOLDER, PAID)}don’t buy it`);
    page.quiet();
  });

  test("plan: 'At risk' of every size is after the sellers; without them the previous numbers are back, with no request", async () => {
    const page = await order();
    const risk = (own: number, split: number) => [`Your size $3,000 ${usd(PAID - own)} at risk`, `Four buys of $750 ${usd(PAID - split)} at risk`];
    const all = 4 * buy(curve, 750)!;
    for (const words of risk(queueUsd(curve, PAID, GROUP)!, sell(curve, GROUP + all)! - sell(curve, GROUP)!)) expect(page.slip()).toContain(words);
    expect(page.slip()).toContain(`${BUYING} and linked wallets sell their 0.8% of supply first.`);

    page.click('ti-btn', 'Take off the chart');
    expect(page.said()).toContain(`${back(0, PAID)} back`);
    for (const words of risk(returnedUsd(curve, PAID)!, 4 * returnedUsd(curve, 750)!)) expect(page.slip()).toContain(words);
    expect(page.slip()).toContain(`${BUYING}.`);
    expect(page.slip()).toContain('if price recovers between steps');
    page.quiet();
  });

  test('the wallet report is on its way: the phrase waits, and the panel has no numbers either', async () => {
    held = new Promise(() => {});
    // The panel was opened before the link: while the phrase waits, the button itself cannot be pressed.
    const page = await open('', { amountUsd: PAID });
    page.click('ti-btn', 'Fix this trade');
    await page.go(`?amount=${PAID}&own=linked-1.3_sell.9`);
    expect(page.said()).toContain('reading the holders');
    expect(page.find('ti-btn', 'Fix this trade').attrs).toHaveProperty('disabled');
    expect(page.all('slip')[0]!.textContent).not.toMatch(/\$[\d,]+ at risk/);
  });

  test("the wallet report failed: the sellers from the link cannot be verified, so it says 'Not checked' instead of an endless '…'", async () => {
    const page = await open('linked-1.3_sell.9', { amountUsd: PAID, down: '/api/clusters' });
    page.click('ti-btn', 'Fix this trade');
    const slip = page.all('slip')[0]!.textContent;
    expect(slip).toContain('Your size $3,000 Not checked');
    expect(slip).not.toContain('…');
    expect(slip).not.toMatch(/\$[\d,]+ at risk/);
  });
});

describe('scenario in the address', () => {
  test('the link opens the same phrase, the same tags and the same amount', async () => {
    const page = await open();
    page.click('own-open', 'Make your own');
    page.click('ti-event', 'SUI falls');
    page.click('ti-event', '0.5%');
    page.key('When you sell', 'ArrowLeft', 2);
    const [said, tags] = [page.said(), page.tags()];
    await page.settle(EXACT_QUOTE_DELAY_MS);
    const again = await open(page.own()!);
    expect(again.said()).toBe(said);
    expect(again.tags()).toEqual(tags);
    again.click('own-open', 'Make your own');
    expect(again.ticked()).toEqual(page.ticked());
  });

  test('the wallet report is on its way: amounts without these sellers are not shown', async () => {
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

  test('the report failed: the scenario from the link cannot be computed, so there is no amount and no marked outcome', async () => {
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
      // A ready outcome is computed without the report too.
      page.click('ti-scenario', 'You sell first');
      expect(page.said()).toContain(`${back(0)} back`);
    }
    // What the failure does not affect is computed: SUI is known without the wallet report.
    const known = await open('sui.3_sell.9', { down: '/api/clusters' });
    expect(known.said()).toContain(`${inPen(queueUsd(curve, 1_000, 0)! * (1 - SUI_DROP_PCT / 100))} back`);
  });

  test('another amount stays in the link, there is one quote and it comes after the stop', async () => {
    const page = await open('sui.3_sell.9');
    await page.settle(1_000);
    asked = [];
    page.drag('10');
    expect(asked).toEqual([]);
    await page.settle(300);
    expect(asked).toEqual(['/api/stress']);
    await page.settle(EXACT_QUOTE_DELAY_MS);
    const url = new URL(page.location.href);
    expect(Number(url.searchParams.get('amount'))).not.toBe(1_000);
    expect(url.searchParams.get('own')).toBe('sui.3_sell.9');
    expect(asked).toEqual(['/api/stress']);
  });
});

describe('transitions inside the app', () => {
  const OWN = 'linked-1.4_sui.6_sell.9';
  const fall = 1 - SUI_DROP_PCT / 100;

  test("'Back' from another page: the server remembers the previous amount, the screen opens the one in the address", async () => {
    const page = await open(OWN, { amountUsd: 200, served: 1_000 });
    expect(page.said()).toContain(`${inPen(queueUsd(curve, 200, GROUP)! * fall)} back`);
    expect(page.tags()).toHaveLength(3);
    expect(explained).toEqual([200]);
  });

  test("a link to the same coin and amount removes the own scenario, 'Back' restores it with the amount", async () => {
    const page = await open(OWN, { amountUsd: 200, served: 1_000 });
    const [said, tags, before] = [page.said(), page.tags(), page.location.href];
    asked = [];
    await page.go('?amount=1000');
    expect(page.said()).toContain(`${back(GROUP)} back`);
    expect(page.marked()).toEqual(['Linked wallets sell 0.8%']);
    expect(page.tags()).toEqual([]);

    await page.go(before);
    expect(page.said()).toBe(said);
    expect(page.tags()).toEqual(tags);
    expect(explained).toEqual([200, 1_000, 200]);
    expect(new Set(asked)).toEqual(new Set(['/api/explain']));     // the coin reports are the same
  });

  test('a ticker from the bar field: the screen is opened again once, with one explanation', async () => {
    const page = await open(OWN);
    flushSync(() => savePost(COIN, undefined, 1_000));
    await page.go('?amount=1000');
    expect(page.said()).toContain(`${back(GROUP)} back`);
    expect(page.tags()).toEqual([]);
    expect(explained).toEqual([1_000, 1_000]);
  });

  test('its own write to the address is not a transition: the scenario, the amount and the explanation stay', async () => {
    const page = await open(OWN);
    page.key('When: SUI', 'ArrowRight');
    const [said, tags] = [page.said(), page.tags()];
    await page.settle(EXACT_QUOTE_DELAY_MS);
    expect(page.own()).toBe('linked-1.4_sui.7_sell.9');
    await page.go(page.location.href);
    expect(page.said()).toBe(said);
    expect(page.tags()).toEqual(tags);
    expect(explained).toEqual([1_000]);
  });

  test.each([['before the pause', 0], ['after the second write', EXACT_QUOTE_DELAY_MS]])('the router fell a step behind its own writes and caught up %s: the tag does not jump back, there is one explanation', async (_, ms) => {
    const page = await open(OWN);
    page.key('When: SUI', 'ArrowRight');
    await page.settle(EXACT_QUOTE_DELAY_MS);
    const late = page.location.href;
    expect(page.own()).toBe('linked-1.4_sui.7_sell.9');
    page.key('When: SUI', 'ArrowRight');
    const [said, tags] = [page.said(), page.tags()];
    await page.settle(ms);
    expect(page.own()).toBe(`linked-1.4_sui.${ms ? 8 : 7}_sell.9`);
    const same = () => {
      expect(page.said()).toBe(said);
      expect(page.tags()).toEqual(tags);
      expect(explained).toEqual([1_000]);
    };
    await page.routed(late);
    same();
    await page.settle(EXACT_QUOTE_DELAY_MS);
    expect(page.own()).toBe('linked-1.4_sui.8_sell.9');
    await page.routed(page.location.href);
    same();
  });

  test('the browser refused to change the address: the outcome is selected anyway', async () => {
    const page = await open(OWN);
    const refuse = vi.fn(() => { throw new DOMException('Attempt to use history.replaceState() more than 100 times', 'SecurityError'); });
    page.history.replaceState = refuse;
    page.click('ti-scenario', 'All big sellers');
    await page.settle(EXACT_QUOTE_DELAY_MS);
    expect(refuse).toHaveBeenCalledOnce();
    expect(page.marked()).toEqual(['All big sellers sell 1.2%']);
    expect(page.said()).toContain(`${back(GROUP + HOLDER)} back`);
    expect(page.tags()).toEqual([]);
  });
});

// Safari rejects more than a hundred address writes in 30 seconds, and Next itself repeats each of ours.
describe('the address is written after a stop', () => {
  const OWN = 'linked-1.0_sell.9';
  const moved = async () => {
    const page = await open(OWN);
    const write = vi.spyOn(page.history, 'replaceState');
    page.key('When: 3 linked', 'ArrowRight', 3);
    return { page, write };
  };
  /** The document listens for the click: this DOM has no bubbling, so the event is sent to it directly. */
  const clickOn = (target: El, keys: object = {}) => flushSync(() => { tab.doc.dispatchEvent(Object.defineProperty(Object.assign(new Event('click'), keys), 'target', { value: target })); });
  const link = (href = 'https://thinice.test/w', attrs: { target?: string; download?: string } = {}) =>
    Object.assign(tab.doc.createElement('a'), { attrs: { href, ...attrs }, href, origin: new URL(href).origin, target: attrs.target ?? '' });

  test('however many tags are moved in a row, there is one write, with the last scenario', async () => {
    const { page, write } = await moved();
    for (let i = 0; i < 60; i++) {
      page.key('When: 3 linked', i % 2 ? 'ArrowRight' : 'ArrowLeft');
      await page.settle(EXACT_QUOTE_DELAY_MS - 1);
    }
    expect(write).not.toHaveBeenCalled();
    await page.settle(1);
    expect(write).toHaveBeenCalledOnce();
    expect(page.own()).toBe('linked-1.3_sell.9');
    await page.settle(5_000);
    expect(write).toHaveBeenCalledOnce();
  });

  test('left by a link before the pause: the scenario is written before the transition, nothing after it', async () => {
    const { page, write } = await moved();
    clickOn(tab.doc.createElement('button'));
    expect(write).not.toHaveBeenCalled();
    clickOn(link());
    expect(write).toHaveBeenCalledOnce();
    expect(page.own()).toBe('linked-1.3_sell.9');
    clickOn(link());
    await page.settle(5_000);
    expect(write).toHaveBeenCalledOnce();
  });

  test('a link was clicked and the page is on its way: neither a tag move nor a ruler released before the click cancels the transition', async () => {
    const { page, write } = await moved();
    clickOn(link());
    expect(write).toHaveBeenCalledOnce();
    page.key('When: 3 linked', 'ArrowRight');
    await page.settle(5_000);
    expect(write).toHaveBeenCalledOnce();

    const again = await open(OWN);
    const late = vi.spyOn(again.history, 'replaceState');
    again.drag('10');
    clickOn(link());
    await again.settle(5_000);
    expect(late).not.toHaveBeenCalled();
  });

  test('a link from the coin list: the choice is stored after the click and the screen is opened again, the transition is still not cancelled', async () => {
    const { page, write } = await moved();
    clickOn(link(page.location.href.replace(/&own=.*/, '')));
    flushSync(() => savePost(COIN, undefined, 1_000));
    expect(page.tags()).toEqual([]);
    write.mockClear();
    page.click('own-open', 'Make your own');
    page.click('ti-event', 'SUI falls');
    await page.settle(5_000);
    expect(write).not.toHaveBeenCalled();
  });

  test.each([
    ['in a new tab', 'https://thinice.test/w', { target: '_blank' }],
    ['to a file', 'https://thinice.test/v/1/opengraph-image', { download: 'thinice.png' }],
    ['to another site', 'https://www.geckoterminal.com', {}],
  ])('a link %s is not a router transition: the scenario is still written', async (_, href, attrs) => {
    const { page } = await moved();
    clickOn(link(href, attrs));
    expect(page.own()).toBe('linked-1.3_sell.9');
    page.key('When: 3 linked', 'ArrowRight');
    await page.settle(EXACT_QUOTE_DELAY_MS);
    expect(page.own()).toBe('linked-1.4_sell.9');
  });

  test('the write before leaving itself led to the link address, which will not change any more: the scenario is written again', async () => {
    const page = await open(OWN);
    const to = page.location.href.replace(/&own=.*/, '');
    page.click('ti-scenario', 'All big sellers');
    clickOn(link(to));
    expect(page.location.href).toBe(to);
    page.click('own-open', 'Make your own');
    page.click('ti-event', 'SUI falls');
    await page.settle(EXACT_QUOTE_DELAY_MS);
    expect(page.own()).toContain('sui.');
  });

  test.each(['link', 'search'])("%s to an address that reads the same, then 'Back': the scenario is written again", async (way) => {
    const page = await open();
    await page.go('?amount=1000&from=x');
    const before = page.location.href;
    const to = before.replace('&from=x', '');
    if (way === 'search') await page.seek({ kind: 'token', coinType: COIN, amountUsd: 1_000 });
    else clickOn(link(to));
    await page.go(to);
    await page.go(before);
    page.click('own-open', 'Make your own');
    page.click('ti-event', 'SUI falls');
    await page.settle(EXACT_QUOTE_DELAY_MS);
    expect(page.own()).toContain('sui.');
  });

  test('a link to the still previous address before the pause: it is opened and the move is not written; in a new tab the screen is left alone', async () => {
    const { page, write } = await moved();
    const [here, tags] = [page.location.href, page.tags()];
    clickOn(link(here), { ctrlKey: true });
    expect(write).toHaveBeenCalledOnce();
    expect(page.tags()).toEqual(tags);

    const again = await moved();
    clickOn(link(again.page.location.href));
    await again.page.settle(5_000);
    expect(again.write).not.toHaveBeenCalled();
    expect(again.page.own()).toBe(OWN);
    expect(again.page.tags()).not.toEqual(tags);
  });

  test('a transition changed the address during the pause: it is left alone', async () => {
    const { page, write } = await moved();
    page.location.href = 'https://thinice.test/w/0x1';
    await page.settle(5_000);
    expect(write).not.toHaveBeenCalled();
  });

  test('a ticker from the bar field before the pause: the old scenario is no longer written to the address', async () => {
    const { page, write } = await moved();
    flushSync(() => savePost(COIN, undefined, 1_000));
    await page.settle(5_000);
    expect(write).not.toHaveBeenCalled();
    expect(page.tags()).toEqual([]);
  });

  // A write after router.push cancels the transition: Next drops an unfinished one (ACTION_RESTORE).
  describe('search in the bar', () => {
    const wallet: ResolveResult = { kind: 'wallet', address: '0xa1' };

    test('left before the pause: the scenario is written before the transition, nothing after it while the page is the same', async () => {
      const { page, write } = await moved();
      await page.seek(wallet);
      expect(push).toHaveBeenCalledExactlyOnceWith('/w/0xa1');
      expect(write).toHaveBeenCalledOnce();
      expect(write.mock.invocationCallOrder[0]).toBeLessThan(push.mock.invocationCallOrder[0]!);
      expect(page.own()).toBe('linked-1.3_sell.9');
      // The new page is still on its way and the tag was moved again.
      page.key('When: 3 linked', 'ArrowRight');
      await page.settle(5_000);
      expect(write).toHaveBeenCalledOnce();
    });

    test('the ruler was released but its write has not started waiting yet: there is no write after the transition', async () => {
      const page = await open(OWN);
      const write = vi.spyOn(page.history, 'replaceState');
      page.drag('10');
      await page.seek(wallet);
      expect(push).toHaveBeenCalledOnce();
      await page.settle(5_000);
      expect(write).not.toHaveBeenCalled();
    });

    test("the same coin and amount: the scenario is removed, there is one explanation; after the transition and 'Back' the address is written again", async () => {
      const { page, write } = await moved();
      const before = page.location.href;
      await page.seek({ kind: 'token', coinType: COIN, amountUsd: 1_000 });
      expect(push).toHaveBeenCalledOnce();
      expect(write).not.toHaveBeenCalled();
      await page.go(push.mock.calls[0]![0]);
      expect(page.tags()).toEqual([]);
      expect(explained).toEqual([1_000, 1_000]);
      page.click('ti-scenario', 'All big sellers');
      page.click('own-open', 'Make your own');
      page.click('ti-event', 'SUI falls');
      await page.settle(EXACT_QUOTE_DELAY_MS);
      expect(page.own()).toContain('sui.');

      await page.go(before);
      expect(page.tags()).toHaveLength(2);
      page.key('When: 3 linked', 'ArrowRight');
      await page.settle(EXACT_QUOTE_DELAY_MS);
      expect(page.own()).toBe('linked-1.1_sell.9');
    });

    test('the found address has not changed yet, so there will be no transition: the scenario is removed, the next one is written', async () => {
      // The server remembers another amount: a note about the post does not open the screen again.
      const page = await open('', { served: 500 });
      const write = vi.spyOn(page.history, 'replaceState');
      page.click('own-open', 'Make your own');
      page.click('ti-event', 'SUI falls');
      expect(page.tags()).not.toEqual([]);
      await page.seek({ kind: 'token', coinType: COIN, amountUsd: 1_000 });
      expect(new URL(push.mock.calls[0]![0], page.location.href).href).toBe(page.location.href);
      expect(page.tags()).toEqual([]);
      await page.settle(5_000);
      expect(write).not.toHaveBeenCalled();
      page.click('ti-event', 'SUI falls');
      await page.settle(EXACT_QUOTE_DELAY_MS);
      expect(page.own()).toContain('sui.');
    });

    test('a transition started and the same page was found right away, so we stayed: the address is written again', async () => {
      const page = await open('', { served: 500 });
      await page.seek(wallet);
      await page.seek({ kind: 'token', coinType: COIN, amountUsd: 1_000 });
      expect(push).toHaveBeenCalledTimes(2);
      page.click('own-open', 'Make your own');
      page.click('ti-event', 'SUI falls');
      await page.settle(EXACT_QUOTE_DELAY_MS);
      expect(page.own()).toContain('sui.');
    });
  });

  test('the screen was closed before the pause: no write', async () => {
    const { page, write } = await moved();
    opened.pop()!();
    await page.settle(5_000);
    clickOn(link());
    expect(write).not.toHaveBeenCalled();
  });
});

describe('Plan', () => {
  const plan: Plan = { at: { 'linked-1': 6, 'supply-0.2': 2 }, sellAt: 11 };

  test('to the address and back; foreign steps, garbage and a second share are skipped', () => {
    expect(planText(plan)).toBe('linked-1.6_supply-0.2.2_sell.11');
    expect(readPlan(planText(plan), lastStep)).toEqual(plan);
    expect(readPlan('sui.12_holder.-1_x_.4_mint.3_sell.11', lastStep)).toEqual({ at: { mint: 3 }, sellAt: 11 });
    expect(readPlan('supply-0.2.1_supply-1.3_sell.5', lastStep)).toEqual({ at: { 'supply-1': 3 }, sellAt: 5 });
    for (const text of [null, '', 'sui.3', 'sell.12', '__proto__']) expect(readPlan(text, lastStep)).toBeUndefined();
  });

  test('a new event goes before your sale and not into a taken hour while there is room', () => {
    let now: Plan = { at: {}, sellAt: 6 };
    for (const id of ['a', 'b', 'c', 'd']) now = toggled(now, id);
    const steps = Object.values(now.at);
    expect(new Set(steps).size).toBe(4);
    expect(Math.max(...steps)).toBeLessThan(6);
    expect(toggled(now, 'b').at).not.toHaveProperty('b');
    // You sell at once: there is only one place, but the event is still before you.
    expect(toggled({ at: {}, sellAt: 0 }, 'a')).toEqual({ at: { a: 0 }, sellAt: 0 });
  });
});
