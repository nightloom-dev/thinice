import { readFileSync } from 'node:fs';
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { SwapState } from '../../components/swap/send';
import { DEFAULT_LIMITS, SwapStep } from '../../components/swap/view';
import { TokenView } from '../../components/token-screen/view';
import { Wallet } from '../../components/wallet';
import { WalletTabs } from '../../components/wallet/tabs';
import { News, Since, Watch, Watching, WatchingList } from '../../components/watch';
import { addPurchase, checkCoins, compare, inWords, newsOf, remember, type Reports, snapshot } from '../../components/watch/checks';
import { addCheck, closeNews, type Coin, forget, put, readCoins, type Snapshot, unwatch, watch } from '../../components/watch/store';
import { returnedUsd, sell } from '../../lib/curve';
import { RATE_CHECKS_PER_MIN, SCREEN_STALE_MS } from '../../lib/thresholds';
import { curve, LOFI, token } from '../../e2e/mocks';
import type { ClusterReport, CurveResponse, Status } from '../../src/contracts';
import { browser, type El } from './dom.ts';
import { fontWidth } from './font';
import { text } from './text';

const place = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => place.path }));

const START = '2026-12-22T12:00:00.000Z';
const page = browser();
let kept: Map<string, string>;
const opened: (() => void)[] = [];
beforeEach(() => {
  vi.setSystemTime(START);
  place.path = '/';
  kept = new Map();
  vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
  vi.stubGlobal('self', globalThis);                             // the Next link waits for the browser to be idle through self
});
afterEach(() => { for (const close of opened.splice(0)) close(); });

function mount(ui: ReactNode) {
  const box = page.doc.createElement('div');
  const root = createRoot(box as unknown as Element);
  flushSync(() => root.render(ui));
  opened.push(() => flushSync(() => root.unmount()));
  return box;
}
const all = (el: El): El[] => [el, ...el.childNodes.flatMap(all)];
/**
 * React listens on the root and EventTarget in Node has no bubbling: the event goes to the root, its target is the
 * button.
 */
const press = (box: El, name: string) => {
  const target = all(box).find((el) => el.tagName === 'BUTTON' && el.textContent === name)!;
  flushSync(() => box.dispatchEvent(Object.defineProperty(new Event('click'), 'target', { value: target })));
};

const SNAPSHOT: Snapshot = {
  backUsd: 400, linkedPct: 30, rights: { sellable: 'ok', mint: 'ok', freeze: 'ok', upgrade: 'warn' }, stamp: { source: 'Cetus aggregator', at: START },
};
/** The full coin type does not fit in a row: the text has the short one, the full one is in `title`. */
const SHORT = '0xf22d…7503::LOFI::LOFI';
/** The caption under an amount: seen and heard only in the narrow list, always present in the markup. */
const BACK = 'comes back if you sell first';
const COIN = { coinType: LOFI, symbol: 'LOFI', amountUsd: 500, was: SNAPSHOT };
const coin = (now?: Partial<Snapshot>, rest: Partial<Coin> = {}): Coin => ({ ...COIN, on: true, ...(now && { now: { ...SNAPSHOT, ...now } }), ...rest });
const clusters = (supplyPct: number, status: 'ok' | 'unknown' = 'ok'): ClusterReport => ({
  check: { id: 'clusters', status, title: 'Linked wallets', detail: status === 'ok' ? 'Analysed' : 'Holders were not read', source: 'Sui GraphQL' },
  clusters: [
    { id: 'g1', kind: 'linked', wallets: ['0xd1', '0xd2'], links: [], tokens: '1', supplyPct, netChange24h: '0', valueUsd: null },
    { id: 'g2', kind: 'creator', wallets: ['0xd3'], links: [], tokens: '1', supplyPct: 9, netChange24h: '0', valueUsd: null },
  ],
  largestHolder: null, analysedWallets: 100, stamp: { source: 'Sui GraphQL', at: START },
});
const reports = (part: Partial<Reports> = {}): Reports => ({ token: { data: token() }, curve: { data: curve }, clusters: { data: clusters(30) }, ...part });
const down = { error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Data source is unavailable' } } as const;
/** The same coin with a pool half as deep: the same coins give half as much. */
const thinner: CurveResponse = { ...curve, sell: curve.sell.map((point) => ({ ...point, usd: point.usd / 2 })) };
/** Constant-product pool with this many dollars and coins. */
const pool = (usd: number, tokens: number, at: string): CurveResponse =>
  ({ ...curve, sell: curve.sell.map((point) => ({ ...point, usd: (usd * point.tokens) / (tokens + point.tokens) })), stamp: { ...curve.stamp, at } });
const [LATER, LATEST] = ['2026-12-22T12:30:00.000Z', '2026-12-22T13:00:00.000Z'];
const at = (time: string, data = curve) => reports({ curve: { data: { ...data, stamp: { ...data.stamp, at: time } } } });
const COUNTED = 'Only buys made on this site. Sales are not subtracted.';
/** A server without a network: it answers the routes with ready reports. */
const server = (answers = reports()) => vi.fn(async (url: RequestInfo | URL) => {
  const { data, error } = answers[/api\/(token|curve|clusters)/.exec(String(url))![1] as keyof Reports];
  return Response.json(data ?? { error }, { status: data ? 200 : 503 });
});

describe('list in the browser', () => {
  test("add and remove; the same coin is not added a second time and does not lose its 'was'", () => {
    expect(readCoins()).toEqual([]);
    expect(watch(COIN)).toBe(true);
    watch({ ...COIN, coinType: '0x2::b::B' });
    watch({ ...COIN, amountUsd: 9_000, was: { ...SNAPSHOT, backUsd: 1 } });
    expect(readCoins()).toEqual([coin(), { ...coin(), coinType: '0x2::b::B' }]);
    unwatch(LOFI);
    expect(readCoins().map(({ coinType }) => coinType)).toEqual(['0x2::b::B']);
  });

  test('a corrupted record: whole coins stay, the rest is dropped, the screen does not crash', () => {
    const broken = [
      null, 7, 'x', {}, { ...coin(), amountUsd: '500' }, { ...coin(), was: undefined }, { ...coin(), was: { ...SNAPSHOT, rights: {} } },
      { ...coin(), was: { ...SNAPSHOT, stamp: { source: 'x', at: 'yesterday' } } }, { ...coin(), now: { backUsd: 1 } }, { ...coin(), tokens: -1 }, { ...coin(), lookedUsd: '500' },
      { ...coin(), was: { ...SNAPSHOT, rights: { ...SNAPSHOT.rights, mint: 'fine' } } },
    ];
    kept.set('watch', JSON.stringify([...broken, coin()]));
    expect(readCoins()).toEqual([coin()]);
    for (const raw of ['{', '', 'null', '{"a":1}', '"text"', '5']) {
      kept.set('watch', raw);
      expect(readCoins()).toEqual([]);
      expect(mount(<Watching />).textContent).toContain('nothing yet');
    }
    expect(watch(COIN)).toBe(true);
    expect(readCoins()).toEqual([coin()]);
  });

  test("storage is closed: the list is empty and 'Watch' says that it cannot be remembered", () => {
    const closed = () => { throw new DOMException('denied', 'SecurityError'); };
    vi.stubGlobal('localStorage', { getItem: closed, setItem: closed });
    expect(mount(<Watching />).textContent).toContain('This browser is not watching any coins.');
    const box = mount(<Watch coinType={LOFI} symbol="LOFI" amountUsd={500} reports={reports()} />);
    press(box, 'Watch');
    expect(box.textContent).toBe('WatchThis browser does not let us keep the list.');
  });

  test("button: waits for all reports, then 'Watch' and 'Stop watching'", () => {
    const button = (part: Partial<Reports>) => html(<Watch coinType={LOFI} symbol="LOFI" amountUsd={500} reports={reports(part)} />);
    expect(button({ clusters: {} })).toContain('disabled');
    expect(button({ clusters: down })).not.toContain('disabled');
    const box = mount(<Watch coinType={LOFI} symbol="LOFI" amountUsd={500} reports={reports()} />);
    press(box, 'Watch');
    expect(readCoins()).toMatchObject([{ coinType: LOFI, amountUsd: 500, on: true, was: { backUsd: returnedUsd(curve, 500), linkedPct: 30 } }]);
    press(box, 'Stop watching');
    expect(readCoins()).toEqual([]);
    expect(box.textContent).toBe('Watch');
  });
});

describe('before and after', () => {
  test('a snapshot from the reports: the amount from the curve, the share of linked wallets without the creator, the rights', () => {
    const { rights, sellable } = token();
    const status = (id: string) => rights.checks.find((check) => check.id === id)!.status;
    expect(snapshot(reports(), { amountUsd: 500 })).toEqual({
      backUsd: returnedUsd(curve, 500), linkedPct: 30, stamp: curve.stamp, why: undefined,
      rights: { sellable: sellable.status, mint: status('mint'), freeze: status('freeze'), upgrade: status('upgrade') },
    });
    const tokens = curve.buy[5]!.tokens;
    expect(snapshot(reports(), { amountUsd: 500, tokens }).backUsd).toBe(sell(curve, tokens));
  });

  test('selling is impossible or there is no market: it is $0; the source did not respond: it is not zero', () => {
    const blocked = token();
    blocked.sellable = { ...blocked.sellable, status: 'danger' };
    expect(snapshot(reports({ token: { data: blocked } }), COIN).backUsd).toBe(0);
    expect(snapshot(reports({ curve: { error: { code: 'NO_MARKET', message: 'No pool' } } }), COIN).backUsd).toBe(0);
    expect(snapshot(reports({ curve: down }), COIN)).toMatchObject({ backUsd: null, why: 'Data source is unavailable' });
    expect(snapshot(reports({ clusters: { data: clusters(30, 'unknown') } }), COIN)).toMatchObject({ linkedPct: null, why: 'Linked wallets were not fully checked.' });
    // Bought, but the network did not say how much: the amount of a new buy does not stand in for the old one.
    expect(snapshot(reports(), { amountUsd: 500, boughtAt: START })).toMatchObject({ backUsd: null, why: 'The network did not say how many coins you got.' });
  });

  test("what changed is named: the group, the rights, the amount; jitter within 'holds' is not news", () => {
    const now = { ...SNAPSHOT, backUsd: 103, linkedPct: 12, rights: { ...SNAPSHOT.rights, sellable: 'danger' as const } };
    const found = compare(SNAPSHOT, now);
    expect(inWords(found)).toBe('Linked wallets now hold 12% of supply, not 30%. Selling got worse. Less comes back.');
    expect(found.sum).toEqual({ amount: 400, back: 103 });
    expect(compare(SNAPSHOT, { ...SNAPSHOT, backUsd: 600 }).changes).toEqual(['More comes back.']);
    expect(inWords(compare(SNAPSHOT, { ...SNAPSHOT, backUsd: 392, linkedPct: 30.5 }))).toBe('Nothing changed.');
  });

  test('a right changed: a phrase without status words; the direction follows the order ok, warn, danger', () => {
    const said = (id: 'mint' | 'sellable', before: Status, after: Status) => {
      const [was, now] = [before, after].map((status) => ({ ...SNAPSHOT, rights: { ...SNAPSHOT.rights, [id]: status } })) as [Snapshot, Snapshot];
      const { rights, worse } = compare(was, now);
      return [...rights, worse];
    };
    for (const [low, high] of [['ok', 'warn'], ['ok', 'danger'], ['warn', 'danger']] as const) {
      expect(said('mint', low, high)).toEqual(['Mint rights got worse.', true]);
      expect(said('mint', high, low)).toEqual(['Mint rights look better.', false]);
      expect(said('sellable', high, low)).toEqual(['Selling looks better.', false]);
    }
  });

  test('a small share: the same number on the screen is not news, another one is', () => {
    const linked = (before: number, after: number) => inWords(compare({ ...SNAPSHOT, linkedPct: before }, { ...SNAPSHOT, linkedPct: after }));
    expect([linked(0.0131, 0.0105), linked(0.0105, 0.0131), linked(0.004, 0.002)]).toEqual(Array(3).fill('Nothing changed.'));
    expect(linked(0.002, 0.05)).toBe('Linked wallets now hold 0.05% of supply, not under 0.01%.');
    expect(linked(0.05, 0.002)).toBe('Linked wallets now hold under 0.01% of supply, not 0.05%.');
  });

  test("not checked: 'Could not compare', not 'Nothing changed'", () => {
    const found = compare(SNAPSHOT, { ...SNAPSHOT, backUsd: null, rights: { ...SNAPSHOT.rights, mint: 'unknown' } });
    expect(found.changes).toEqual([]);
    expect(inWords(found, 'Data source is unavailable')).toBe('Could not compare: mint rights, what comes back. Data source is unavailable');
    const why = 'Linked wallets were not fully checked.';
    const both = { ...SNAPSHOT, linkedPct: null, rights: { ...SNAPSHOT.rights, mint: 'unknown' as const } };
    expect(inWords(compare(SNAPSHOT, both), why)).toBe(`Could not compare: mint rights. ${why}`);
    expect(inWords(compare({ ...SNAPSHOT, linkedPct: null }, SNAPSHOT))).toBe('Could not compare: linked wallets.');
  });

  test('what was unknown the first time is compared with the next check', () => {
    watch({ ...COIN, was: { ...SNAPSHOT, linkedPct: null } });
    addCheck(LOFI, SNAPSHOT);
    expect(readCoins()[0]!.was!.linkedPct).toBeNull();
    addCheck(LOFI, { ...SNAPSHOT, linkedPct: 10 });
    expect(newsOf(readCoins()[0]!)?.changes).toEqual(['Linked wallets now hold 10% of supply, not 30%.']);
  });
});

describe('Watching tab', () => {
  const list = (...coins: Coin[]) => html(<WatchingList coins={coins} />);
  test('changed: the old amount is crossed out, the new one is in pen, and it says what', () => {
    const markup = list(coin({ backUsd: 103 }), coin({}, { coinType: '0x2::b::B', symbol: 'B' }));
    expect(text(markup)).toContain('Watching 2 coins, less comes back from 1 $297 less comes back than at first.');
    expect(text(markup)).toContain(`If you buy for $500. Less comes back. ${SHORT} was $400 $103 ${BACK} Stop watching`);
    // "was" is small print and the line does not touch it.
    expect(markup).toMatch(/<span class="ti-nowrap"><span class="print-base">was <\/span><span class="ti-struck">\$400<svg/);
    expect(text(markup)).toContain(`If you buy for $500. Nothing changed. 0x2::b::B $400 ${BACK} Stop watching`);
  });

  test('the heading says what changed: less, more, and when the amount is the same, how many coins', () => {
    const say = (...backs: number[]) => text(list(...backs.map((backUsd, i) => coin({ backUsd }, { coinType: `0x${i}::a::A` }))));
    expect(say(103, 200, 400)).toContain('Watching 3 coins, less comes back from 2 $497 less comes back than at first.');
    expect(say(600, 400)).toContain('Watching 2 coins, more comes back from 1 $200 more comes back than at first.');
    // Both kinds: the loss is named, the total for all does not contradict it.
    expect(say(300, 900)).toContain('Watching 2 coins, less comes back from 1 $400 more comes back in total than at first.');
    expect(text(list(coin({ linkedPct: 12 }), coin({}, { coinType: '0x2::b::B' })))).toContain('Watching 2 coins, 1 changed 1 coin changed. Check now');
  });

  test('less than a dollar has cents: the previous amount, the new one and the difference', () => {
    const cheap = coin({ backUsd: 0.4 }, { amountUsd: 1, was: { ...SNAPSHOT, backUsd: 0.97 } });
    expect(text(list(cheap))).toContain('$0.57 less comes back than at first.');
    expect(text(list(cheap))).toContain(`${SHORT} was $0.97 $0.40 ${BACK}`);
    put(cheap);
    expect(mount(<News />).textContent).toContain('LOFI: Less comes back. $0.97 $0.40 back for $1, if you sell first.');
    // Coins in hand are being watched: their price is the same as on the coin screen.
    const held = coin({}, { amountUsd: 0.3, tokens: 5 });
    expect(text(list(held))).toContain('You hold $0.30.');
    expect(text(html(<Since coin={held} />))).toContain('You looked at $0.30');
  });

  test('a right got worse: the heading is about it, the money is in the phrase; in the row the right is separate and in print, not grey', () => {
    const rights = (part: Partial<Snapshot['rights']>) => ({ rights: { ...SNAPSHOT.rights, ...part } });
    const markup = list(coin({ backUsd: 103 }), coin(rights({ mint: 'warn' }), { coinType: '0x2::b::B' }));
    expect(text(markup)).toContain('Watching 2 coins, rights got worse on 1 $297 less comes back than at first.');
    expect(markup).toContain('<span class="print-row">Mint rights got worse.</span>');
    expect(text(markup)).toContain(`Mint rights got worse. If you buy for $500. 0x2::b::B $400 ${BACK} Stop watching`);
    expect(readFileSync('components/ink/screens.css', 'utf8')).toContain('.watching .ti-log th .print-row { color: var(--ink); }');
    expect(text(list(coin(rights({ upgrade: 'danger' }))))).toContain('rights got worse on 1');
    // It got better: not an alarm, but the row names it the same way.
    const better = list(coin({ ...rights({ upgrade: 'ok' }), backUsd: 103 }));
    expect(text(better)).toContain('Watching 1 coin, less comes back from 1');
    expect(better).toContain('<span class="print-row">Upgrade rights look better.</span>');
  });

  test("news is one phrase: the rights, then the amount; one is closed: 'New' and only what is left; all are closed: words about the list", () => {
    const mint = { rights: { ...SNAPSHOT.rights, mint: 'warn' as const } };
    put(coin({ backUsd: 103 }));
    put(coin(mint, { coinType: '0x2::b::B' }));
    const said = () => [mount(<WalletTabs value="watching" own base="/w" />).textContent, text(list(...readCoins()))];
    let [tab, phrase] = said();
    expect(tab).toContain('Watching 2 new');
    expect(phrase).toContain('$297 less comes back than at first. Rights got worse on 1, less comes back from 1. Check now');
    closeNews('0x2::b::B');
    [tab, phrase] = said();
    expect(tab).toContain('Watching 1 new');
    expect(phrase).toContain('$297 less comes back than at first. New: less comes back from 1. Check now');
    closeNews(LOFI);
    [tab, phrase] = said();
    expect(tab).not.toContain('new');
    expect(phrase).toContain('$297 less comes back than at first. The list is kept only in this browser.');
  });

  test("the phrase does not repeat the pen; the coin count only when neither a right nor 'less' is named", () => {
    const mint = { rights: { ...SNAPSHOT.rights, mint: 'warn' as const } };
    // The words in pen, then the phrase under them.
    const said = (...coins: Coin[]) => text(list(...coins)).match(/Watching \d+ coins?, (.*?) Check now/)![1];
    expect(said(coin({ ...mint, backUsd: 103 }))).toBe('rights got worse on 1 $297 less comes back than at first. Rights got worse on 1, less comes back from 1.');
    expect(said(coin(mint))).toBe('rights got worse on 1 The list is kept only in this browser.');
    expect(said(coin({ backUsd: 103 }))).toBe('less comes back from 1 $297 less comes back than at first. The list is kept only in this browser.');
    expect(said(coin({ backUsd: 600 }), coin({ linkedPct: 12 }, { coinType: '0x2::b::B' }))).toBe('more comes back from 1 $200 more comes back than at first. 2 coins changed.');
    // The news about one is closed: the pen counts from the first check, the phrase has only what is new.
    const seen = { ...SNAPSHOT, ...mint };
    expect(said(coin(mint, { seen }), coin(mint, { coinType: '0x2::b::B' }))).toBe('rights got worse on 2 New: rights got worse on 1.');
  });

  test('the space for the longest phrase is reserved in advance, and compressed words in pen do not shorten the heading: the button under them does not jump', () => {
    const sheet = readFileSync('components/ink/screens.css', 'utf8');
    const places = [...sheet.matchAll(/^@container \(max-width: (\d+)px\) \{ \.watching \.print-lead \{ min-height: (\d)lh; \} \}$/gm)].map(([, to, lines]) => [Number(to), Number(lines)] as const);
    const reserved = (width: number) => places.findLast(([to]) => width <= to)?.[1] ?? 1;
    // Eleven coins: nine have less, two have more than the first time but less than in the closed news.
    const mint = { rights: { ...SNAPSHOT.rights, mint: 'warn' as const } };
    const coins = Array.from({ length: 11 }, (_, i) => coin({ ...mint, backUsd: i < 9 ? 10 : 13_000 },
      { coinType: `0x${i}::a::A`, was: { ...SNAPSHOT, backUsd: 12_345 }, seen: { ...SNAPSHOT, backUsd: 90_000 } }));
    const phrase = text(list(...coins)).match(/on 11 (.*?) Check now/)![1]!;
    expect(phrase).toBe('$109,705 less comes back in total than at first. New: rights got worse on 11, less comes back from 11.');
    const print = fontWidth('public/fonts/besley-400.ttf');
    for (let width = 280; width <= 1400; width++) {
      const size = Math.min(22, Math.max(18, width * 0.023));
      let [lines, line] = [1, ''];
      for (const word of phrase.split(' ')) {
        if (line && print(`${line} ${word}`) * size > width) [lines, line] = [lines + 1, word];
        else line = line ? `${line} ${word}` : word;
      }
      expect(reserved(width), `${width}px`).toBeGreaterThanOrEqual(lines);
    }
    // Words of the pen that are shrunk to one line leave it as high as the big ones.
    expect(readFileSync('components/ink/system.css', 'utf8').match(/^ {2}\.ti-verdict \.ti-pen-tilt \{.* height: calc\([\d.]+ \* var\(--h\) - \.\d+em\);/gm)).toHaveLength(2);
  });

  test('the actions of a coin are one wrapping row on the left; in a wide list they have their own row under the coin', () => {
    const sheet = readFileSync('components/ink/screens.css', 'utf8');
    expect(sheet).toContain('.watching .ti-log-do { display: flex; flex-wrap: wrap; gap: 24px var(--space-3); text-align: left; }');
    expect(sheet).toContain('.watching .ti-log .ti-log-do { grid-column: 2 / -1; width: auto; padding-top: 0; }');
    const cell = list(coin({ backUsd: 103 }, { boughtAt: START })).match(/<td class="ti-log-do">.*?<\/td>/s)![0];
    expect([...cell.matchAll(/<button[^>]*>([^<]*)</g)].map(([, name]) => name)).toEqual(['Stop watching', 'Close news', 'Forget this purchase']);
  });

  test("news after 'Close': 'less' in the phrase is counted from the closed news, as in the row under the header", () => {
    const said = () => [mount(<News />).textContent, text(list(...readCoins()))];
    put(coin({ backUsd: 103 }));
    closeNews(LOFI);
    addCheck(LOFI, { ...SNAPSHOT, backUsd: 200 });
    let [line, phrase] = said();
    expect(line).toContain('LOFI: More comes back.');
    expect(phrase).toContain('$200 less comes back than at first. 1 coin changed. Check now');
    // And the other way round: more than the first time but less than in the closed news.
    addCheck(LOFI, { ...SNAPSHOT, backUsd: 900 });
    closeNews(LOFI);
    addCheck(LOFI, { ...SNAPSHOT, backUsd: 600 });
    [line, phrase] = said();
    expect(line).toContain('LOFI: Less comes back.');
    expect(phrase).toContain('$200 more comes back than at first. New: less comes back from 1. Check now');
  });

  test("'Close news' in a row: only for a coin with news; once closed, the counter, the phrase and the row under the header do not mention it", () => {
    const fresh = { ...SNAPSHOT, stamp: { ...SNAPSHOT.stamp, at: new Date().toISOString() } };
    put(coin(fresh, { coinType: '0x3::c::C', symbol: 'C' }));
    put(coin({ ...fresh, backUsd: 200 }, { coinType: '0x2::b::B', symbol: 'B' }));
    put(coin({ ...fresh, backUsd: 103 }));
    const box = mount(<><WalletTabs value="watching" own base="/w" /><Watching /></>);
    const buttons = () => all(box).filter((el) => el.tagName === 'BUTTON' && el.textContent === 'Close news').map((el) => el.attrs['aria-label']);
    expect(buttons()).toEqual(['Close news about LOFI', 'Close news about B']);
    expect(box.textContent).toContain('Watching 2 new');
    press(box, 'Close news');
    expect(buttons()).toEqual(['Close news about B']);
    expect(page.doc.activeElement?.attrs['aria-label']).toBe('Watching');
    expect(box.textContent).toContain('Watching 1 new');
    expect(box.textContent).toContain('New: less comes back from 1.');
    // What happened since the first check stays in the list: the news is closed, not the comparison.
    expect(box.textContent).toContain('$400$103');
    press(box, 'Close news');
    expect(buttons()).toEqual([]);
    expect(box.textContent).not.toMatch(/\d new/);
    expect(box.textContent).toContain('The list is kept only in this browser.');
    for (const close of opened.splice(0)) close();
    expect(mount(<News />).textContent).toBe('');
  });

  test('a row has a short type and a short reason: neither the full address nor the internal text of the check', () => {
    const now = snapshot(reports({ clusters: { data: clusters(30, 'unknown') } }), COIN);
    const markup = list(coin(now));
    // The reason itself names the linked wallets, so they are not repeated right after it.
    expect(text(markup)).toContain(`If you buy for $500. More comes back. Linked wallets were not fully checked. ${SHORT} `);
    expect(text(markup)).not.toContain('Holders were not read');
    expect(text(markup)).not.toContain(LOFI);
    expect(markup).toContain(`<code title="${LOFI}">`);
  });

  test('a narrow screen has no column headings: an amount has its own caption, a tab has a number', () => {
    const [screens, system] = ['screens', 'system'].map((name) => readFileSync(`components/ink/${name}.css`, 'utf8')) as [string, string];
    expect(system).toMatch(/@container \(max-width: 820px\) \{\s*\.ti-log thead \{ display: none; \}/);
    // There is one caption and it is in the markup (`unit` in Log), not in CSS: otherwise it would be heard twice.
    expect(screens).not.toContain('comes back if you sell first');
    expect(system).not.toMatch(/\.ti-tabs-line \.pen-small[^{]*\{ display: none/);
    put(coin({ backUsd: 103 }));
    expect(mount(<WalletTabs value="hand" own base="/w" />).textContent).toContain('Watching 1 new');
  });

  test("at 375 px 'was', the previous amount and the new one are on one line", () => {
    const system = readFileSync('components/ink/system.css', 'utf8');
    expect(system).toContain('.ti-log tbody .ti-log-print { grid-column: 1; width: auto; margin-top: 4px; font-size: 22px; } .ti-pair { gap: 14px; } .ti-pair > .ti-pen { font-size: 38px; }');
    const [print, pen] = [fontWidth('public/fonts/besley-400.ttf'), fontWidth('public/fonts/nanum-pen.ttf')];
    // Page margins are 20 px each. The curve ends at $20,000, the reserve is one more digit.
    expect(print('was ') * 16 + print('$200,000') * 22 + 14 + pen('$200,000') * 38).toBeLessThanOrEqual(375 - 2 * 20);
  });

  test("'all quiet' only when everything was compared and nothing changed", () => {
    expect(text(list(coin({}), coin({ backUsd: 401 })))).toContain('Watching 2 coins, all quiet');
    expect(text(list(coin()))).toContain('Watching 1 coin, no new check yet');
    for (const part of [list(coin({}), coin()), list(coin({ backUsd: null, why: 'Data source is unavailable' }))]) {
      expect(text(part)).toContain('not fully checked');
      expect(text(part)).not.toContain('all quiet');
    }
    expect(text(list(coin({ backUsd: null })))).toContain(`Not checked ${BACK} Stop watching`);
  });

  test('empty, not read yet, checking', () => {
    expect(text(list())).toBe('Watching nothing yet This browser is not watching any coins. Open a coin and press Watch. Check a coin');
    expect(list()).toMatch(/<a [^>]*href="\/check"[^>]*>Check a coin<\/a>/);
    expect(text(html(<WatchingList />))).toBe('Watching reading the list The list is kept only in this browser.');
    const busy = html(<WatchingList coins={[coin()]} progress={{ done: 0, all: 1 }} />);
    expect(text(busy)).toContain('Watching 1 coin, checking them now The list is kept only in this browser. Check now Checking 1 of 1.');
    expect(busy).toMatch(/<button[^>]*disabled=""[^>]*>Check now/);
    for (const waiting of [html(<WatchingList />), busy]) expect(waiting).toContain('ti-progress');
    expect(text(list(coin()))).toContain('We check when you open this page.');
  });

  test("the tab was opened: what is stale is checked; 'Check now' checks everything, 'Stop watching' removes", async () => {
    watch(COIN);
    vi.setSystemTime(Date.parse(START) + SCREEN_STALE_MS);
    watch({ ...COIN, coinType: '0x2::b::B', symbol: 'B', was: { ...SNAPSHOT, stamp: { source: 'x', at: new Date().toISOString() } } });
    vi.setSystemTime(Date.now() + 1);
    const request = server(reports({ curve: { data: { ...thinner, stamp: { ...curve.stamp, at: new Date().toISOString() } } } }));
    vi.stubGlobal('fetch', request);
    const asked = () => request.mock.calls.filter(([url]) => String(url).includes('/api/curve')).map(([url]) => decodeURIComponent(String(url).split('type=')[1]!));
    const box = mount(<Watching />);
    await flushSync(() => vi.advanceTimersByTimeAsync(1));
    expect(asked()).toEqual([LOFI]);
    press(box, 'Check now');
    await flushSync(() => vi.advanceTimersByTimeAsync(1));
    expect(asked()).toEqual([LOFI, '0x2::b::B', LOFI]);
    press(box, 'Stop watching');
    expect(readCoins().map(({ symbol }) => symbol)).toEqual(['LOFI']);
    expect(page.doc.activeElement?.attrs['aria-label']).toBe('Watching');
  });

  test('checks go one at a time and at most the server limit per minute', async () => {
    const coins = Array.from({ length: 25 }, (_, i) => ({ ...COIN, coinType: `0x${i}::a::A` }));
    vi.setSystemTime(Date.parse(START) + 3_600_000);              // requests of previous tests no longer count
    const sent: { at: number; coin: string }[] = [];
    let [open, most] = [0, 0];
    const answer = server();
    const request: typeof fetch = async (url) => {
      const { searchParams } = new URL(String(url), 'http://x');
      sent.push({ at: Date.now(), coin: searchParams.get('type')! });
      most = Math.max(most, ++open);
      await new Promise((done) => setTimeout(done, 100));
      open--;
      return answer(url);
    };
    const steps: number[] = [];
    const done = checkCoins(coins, { signal: new AbortController().signal, onStep: (index) => steps.push(index), request });
    await vi.advanceTimersByTimeAsync(600_000);
    await done;
    expect(steps).toEqual(coins.map((_, i) => i));
    expect(most).toBe(3);                                         // three reports of one coin
    expect(sent.map(({ coin: type }) => type)).toEqual(coins.flatMap(({ coinType }) => [coinType, coinType, coinType]));
    for (const { at } of sent) expect(sent.filter((other) => other.at >= at && other.at < at + 60_000).length).toBeLessThanOrEqual(RATE_CHECKS_PER_MIN);
  });

  test('left the page: the next coin is not requested', async () => {
    const stop = new AbortController();
    const request = server();
    vi.setSystemTime(Date.parse(START) + 7_200_000);
    await checkCoins([COIN, { ...COIN, coinType: '0x2::b::B' }], { signal: stop.signal, onStep: () => stop.abort(), request });
    expect(request).not.toHaveBeenCalled();
  });
});

describe('news under the header', () => {
  test('what happened, both amounts, a link; closed: it is gone, changed again: it is back', () => {
    watch({ ...COIN, was: snapshot(reports(), COIN) });
    const box = mount(<News />);
    remember(LOFI, reports());
    flushSync(() => {});
    expect(box.textContent).toBe('');
    flushSync(() => remember(LOFI, reports({ curve: { data: thinner }, clusters: { data: clusters(12) } })));
    expect(box.textContent).toContain('LOFI: Linked wallets now hold 12% of supply, not 30%. Less comes back.');
    const sums = box.querySelector('.ti-nowrap')!;
    expect(sums.querySelector('.ti-struck')).not.toBeNull();
    expect(all(box).find((el) => el.tagName === 'A')!.attrs.href).toContain('/t/');
    press(box, 'Close');
    expect(box.textContent).toBe('');
    flushSync(() => remember(LOFI, reports({ curve: { data: thinner }, clusters: { data: clusters(12) } })));
    expect(box.textContent).toBe('');
    flushSync(() => remember(LOFI, reports({ curve: { data: thinner }, clusters: { data: clusters(5) } })));
    expect(box.textContent).toContain('LOFI: Linked wallets now hold 5% of supply, not 12%.');
  });

  test("the amounts say what they are for and have the condition 'if you sell first'; without amounts there is no condition", () => {
    put(coin({ backUsd: 103 }));
    expect(mount(<News />).textContent).toContain('LOFI: Less comes back. $400 $103 back for $500, if you sell first.');
    // Bought here or viewed in "Holding": the amount is for the coins in hand, not for a new buy as in "You sell
    // first" on the coin screen.
    for (const held of [{ boughtAt: START }, { tokens: 1_000 }]) {
      put(coin({ backUsd: 103 }, held));
      expect(mount(<News />).textContent).toContain('LOFI: Less comes back. $400 $103 back for the tokens you hold, if you sell first.');
    }
    put(coin({ linkedPct: 12 }));
    expect(mount(<News />).textContent).not.toContain('sell first');
  });

  test("on a phone the news buttons are as wide as their words: a full-width 'Close' would look like the main one", () => {
    const phone = readFileSync('components/ink/system.css', 'utf8').match(/@media \(max-width: 720px\) \{ \.ti-notice .*/)![0];
    expect(phone).toBe('@media (max-width: 720px) { .ti-notice .ti-row { width: 100%; } }');
  });

  test.each([
    [`/t/${encodeURIComponent(LOFI)}`, false], [`/t/${LOFI}`, false], [`/t/${encodeURIComponent('0x2::b::B')}`, true],
    [`/t/${encodeURIComponent(LOFI)}/map`, true], ['/w', true],
  ])("%s: 'See it' is there: %s; 'Close' is always there", (path, shown) => {
    place.path = path;
    put(coin({ backUsd: 103 }));
    const names = all(mount(<News />)).filter((el) => ['A', 'BUTTON'].includes(el.tagName)).map((el) => el.textContent);
    expect(names).toEqual(shown ? ['See it', 'Close'] : ['Close']);
  });

  test('the Watching tab has no row because it would repeat the list; the other tabs have it', () => {
    put(coin({ backUsd: 103 }));
    const line = 'LOFI: Less comes back.';
    const box = page.doc.createElement('div');
    const root = createRoot(box as unknown as Element);
    opened.push(() => flushSync(() => root.unmount()));
    const open = (tab: string, own = true) => {
      flushSync(() => root.render(<><News /><Wallet address={`0x${'a1'.repeat(32)}`} own={own} tab={tab} /></>));
      return box.textContent;
    };
    expect(open('hand')).toContain(line);
    expect(open('watching')).not.toContain(line);
    expect(box.textContent).toContain('less comes back from 1');
    expect(open('trades')).toContain(line);
    // Someone else's wallet with the same page address opens "In hand now": the list is not on the screen, so the row
    // is needed.
    expect(open('watching', false)).toContain(line);
  });

  /** A page event: pointer or focus. `to` is where focus went. */
  const act = (type: string, to: El | null = null) => flushSync(() => {
    if (type.startsWith('focus')) page.doc.activeElement = to;
    page.doc.dispatchEvent(Object.assign(new Event(type), { relatedTarget: to }));
  });
  const field = (tag: string, type?: string) => Object.assign(page.doc.createElement(tag), { type });
  const writing = (box: El) => box.querySelector('[data-writing]');
  const fresh = (rest: Partial<Coin>) => flushSync(() => put(coin({ backUsd: 103 }, rest)));

  test.each(['pointerup', 'pointercancel'])('while the pointer is down the row waits; on %s it slides out', (end) => {
    const box = mount(<News />);
    act('pointerdown');
    fresh({ symbol: end });
    expect(box.textContent).toBe('');
    vi.advanceTimersByTime(60_000);
    expect(box.textContent).toBe('');
    act(end);
    expect(box.textContent).toContain(`${end}: Less comes back.`);
    expect(writing(box)).not.toBeNull();
  });

  test('while focus is in an input field the row waits, and also on the way to the next field; once focus leaves it slides out', () => {
    const [input, area] = [field('input', 'text'), field('textarea')];
    page.doc.activeElement = input;                               // the field has focus before the news and before the row
    const box = mount(<News />);
    fresh({ symbol: 'TYPED' });
    expect(box.textContent).toBe('');
    page.doc.activeElement = null;
    flushSync(() => page.doc.dispatchEvent(Object.assign(new Event('focusout'), { relatedTarget: area })));
    expect(box.textContent).toBe('');
    act('focusin', area);
    expect(box.textContent).toBe('');
    act('focusout');
    expect(box.textContent).toContain('TYPED: Less comes back.');
  });

  test('a slider keeps focus after dragging, and that is not input', () => {
    const box = mount(<News />);
    page.doc.activeElement = field('input', 'range');
    act('pointerdown');
    fresh({ symbol: 'RANGE' });
    expect(box.textContent).toBe('');
    act('pointerup');
    expect(box.textContent).toContain('RANGE: Less comes back.');
  });

  test('the row is already on the screen: dragging has started, it stays and does not change until the end', () => {
    const box = mount(<News />);
    fresh({ symbol: 'FIRST' });
    act('pointerdown');
    fresh({ symbol: 'SECOND' });
    expect(box.textContent).toContain('FIRST: Less comes back.');
    act('pointerup');
    expect(box.textContent).toContain('SECOND: Less comes back.');
  });

  test('0.9 s: it slides out, then the old amount is crossed out and the new one is written; on another page it is in place at once', () => {
    fresh({ symbol: 'ORDER' });
    const box = mount(<News />);
    const marks = writing(box)!.querySelectorAll('[data-ink]');
    expect(marks.map((el) => el.dataset.ink)).toEqual(['slide', 'strike', 'word']);
    const at = (el: El, name: string) => parseInt(el.vars[name]!, 10);
    marks.forEach((el, i) => i && expect(at(el, '--ink-at')).toBeGreaterThanOrEqual(at(marks[i - 1]!, '--ink-at') + at(marks[i - 1]!, '--ink-for')));
    expect(at(marks[2]!, '--ink-at') + at(marks[2]!, '--ink-for')).toBeLessThanOrEqual(900);
    vi.advanceTimersByTime(1_000);
    expect(writing(box)).toBeNull();
    expect(writing(mount(<News />))).toBeNull();
  });

  test('reduced motion: the row is in place at once', () => {
    page.reduced = true;
    fresh({ symbol: 'REDUCED' });
    const box = mount(<News />);
    expect(box.textContent).toContain('REDUCED: Less comes back.');
    expect(writing(box)).toBeNull();
  });

  test('the news of an incomplete check was closed: the next change is not lost', () => {
    const news = () => newsOf(readCoins()[0]!)?.changes;
    const blocked = token();
    blocked.sellable = { ...blocked.sellable, status: 'danger' };
    const was = snapshot(reports(), COIN);
    watch({ ...COIN, was });
    remember(LOFI, reports({ token: down, curve: down, clusters: { data: clusters(12) } }));
    expect(news()).toEqual(['Linked wallets now hold 12% of supply, not 30%.']);
    closeNews(LOFI);
    expect(news()).toBeUndefined();
    remember(LOFI, reports({ token: { data: blocked }, clusters: { data: clusters(12) } }));
    expect(news()).toEqual(['Selling got worse.', 'Less comes back.']);
    // This one is closed, then one more incomplete one: the comparison is with the last thing seen, not with the
    // first snapshot.
    closeNews(LOFI);
    remember(LOFI, reports({ token: down, curve: down, clusters: { data: clusters(5) } }));
    expect(news()).toEqual(['Linked wallets now hold 5% of supply, not 12%.']);
    closeNews(LOFI);
    remember(LOFI, reports({ token: { data: blocked }, clusters: { data: clusters(5) } }));
    expect(news()).toBeUndefined();
  });

  test('what was unknown both the first time and at closing is compared with the next check', () => {
    watch({ ...COIN, was: { ...SNAPSHOT, linkedPct: null } });
    addCheck(LOFI, { ...SNAPSHOT, linkedPct: null, backUsd: 103 });
    closeNews(LOFI);
    addCheck(LOFI, { ...SNAPSHOT, backUsd: 103 });
    expect(newsOf(readCoins()[0]!)).toBeUndefined();
    addCheck(LOFI, { ...SNAPSHOT, backUsd: 103, linkedPct: 10 });
    expect(newsOf(readCoins()[0]!)?.changes).toEqual(['Linked wallets now hold 10% of supply, not 30%.']);
  });

  test('the coin is not in the list or the check failed: no news', () => {
    remember(LOFI, reports());
    expect(readCoins()).toEqual([]);
    expect(newsOf(coin({ backUsd: 103 }, { on: false }))).toBeUndefined();
    expect(newsOf(coin({ backUsd: null }))).toBeUndefined();
    closeNews(LOFI);
    expect(readCoins()).toEqual([]);
  });
});

describe('after a buy', () => {
  test("bought more: the amounts add up; it does not join the list by itself, and 'Stop watching' does not forget the buy", () => {
    const paid = { coinType: LOFI, symbol: 'LOFI', amountUsd: 500, tokens: 1_000 };
    addPurchase(paid);
    remember(LOFI, at('2026-12-22T12:00:30.000Z'));
    vi.setSystemTime(Date.parse(START) + 60_000);
    addPurchase({ ...paid, amountUsd: 200, tokens: 300 });
    expect(readCoins()).toMatchObject([{ amountUsd: 700, tokens: 1_300, on: false, boughtAt: '2026-12-22T12:01:00.000Z', was: null }]);
    watch(COIN);
    expect(readCoins()).toMatchObject([{ amountUsd: 700, on: true }]);
    unwatch(LOFI);
    expect(readCoins()).toMatchObject([{ amountUsd: 700, on: false }]);
    // The network did not say how much arrived: the total number of coins is unknown.
    addPurchase({ ...paid, tokens: undefined });
    expect(readCoins()[0]!.tokens).toBeUndefined();
  });

  test('the market stands still and the buy itself moved the price by 5%: no news; the market fell: news', () => {
    const move = Math.sqrt(1.05);
    const paid = { coinType: LOFI, symbol: 'LOFI', amountUsd: 60_000 * (move - 1), tokens: 60e6 * (1 - 1 / move) };
    const check = (data: CurveResponse) => remember(LOFI, reports({ curve: { data } }));
    const was = snapshot(reports({ curve: { data: pool(60_000, 60e6, START) } }), paid);
    // That very false news: by the curve before the buy the coins are worth less than by the pool after it.
    expect(compare(was, snapshot(reports({ curve: { data: pool(60_000 * move, 60e6 / move, LATER) } }), paid)).changes).toEqual(['More comes back.']);
    watch({ ...paid, was });
    addPurchase(paid);
    check(pool(60_000, 60e6, START));                             // from the server cache: the pool before the buy
    expect(readCoins()).toMatchObject([{ on: true, was: null }]);
    check(pool(60_000 * move, 60e6 / move, LATER));
    expect(readCoins()[0]!.was!.backUsd).toBeCloseTo(paid.amountUsd, -1);
    expect(newsOf(readCoins()[0]!)).toBeUndefined();
    check(pool(60_000 * move, 60e6 / move, LATEST));
    expect(newsOf(readCoins()[0]!)).toBeUndefined();
    expect(text(html(<Since coin={readCoins()[0]!} />))).toContain('2026-12-22 13:00 UTC Nothing changed.');
    check(pool(30_000, 120e6, LATEST));
    expect(newsOf(readCoins()[0]!)?.changes).toEqual(['Less comes back.']);
  });

  test("bought but not checked yet: 'Not checked since you bought', and the open tab makes the check", async () => {
    watch(COIN);
    addPurchase({ ...COIN, tokens: 100_000 });
    const markup = text(html(<Since coin={readCoins()[0]!} />));
    expect(markup).toContain(`2026-12-22 12:00 UTC You paid $500 ${COUNTED} Not checked since you bought`);
    expect(markup).not.toContain('No new check yet');
    const list = text(html(<WatchingList coins={readCoins()} />));
    expect(list).toContain('Watching 1 coin, no new check yet');
    expect(list).toContain(`LOFI You paid $500. Not checked since you bought. ${COUNTED} ${SHORT} Not checked ${BACK} Stop watching`);
    vi.setSystemTime(LATER);
    vi.stubGlobal('fetch', server(at(LATER)));
    const box = mount(<Watching />);
    await flushSync(() => vi.advanceTimersByTimeAsync(1));
    expect(readCoins()).toMatchObject([{ was: { backUsd: sell(curve, 100_000), stamp: { at: LATER } } }]);
    expect(box.textContent).toContain('You paid $500. No new check yet.');
  });

  test("'Forget this purchase': a coin from the list stays with a new starting point, one not from the list goes away, the next buy starts from zero", () => {
    const paid = { coinType: LOFI, symbol: 'LOFI', amountUsd: 500, tokens: 1_000 };
    vi.stubGlobal('fetch', server(at(START)));
    watch(COIN);
    watch({ ...COIN, coinType: '0x2::b::B', symbol: 'B' });
    addPurchase(paid);
    remember(LOFI, at(LATER));
    remember(LOFI, at(LATEST, thinner));
    const box = mount(<Watching />);
    expect(all(box).filter((el) => el.tagName === 'BUTTON' && el.textContent === 'Forget this purchase')).toHaveLength(1);
    press(box, 'Forget this purchase');
    expect(readCoins()[0]).toEqual({ coinType: LOFI, symbol: 'LOFI', amountUsd: 500, on: true, was: null });
    expect(page.doc.activeElement?.attrs['aria-label']).toBe('Watching');
    expect(box.textContent).toContain('If you buy for $500. Not checked yet.');
    expect(box.textContent).not.toMatch(/You paid|Forget/);
    expect(text(html(<Since coin={readCoins()[0]!} />))).toMatch(/Since you started watching .*You looked at \$500 Not checked yet/);
    remember(LOFI, at(LATEST));
    expect(readCoins()[0]).toMatchObject({ was: { backUsd: returnedUsd(curve, 500) } });
    addPurchase({ ...paid, amountUsd: 200, tokens: 300 });
    expect(readCoins()[0]).toMatchObject({ amountUsd: 200, tokens: 300, on: true });
    unwatch(LOFI);
    forget(LOFI);
    expect(readCoins().map(({ symbol }) => symbol)).toEqual(['B']);
  });

  test('two buys were forgotten: the amount with which the coin was added to the list stays, not everything that was paid', () => {
    const paid = { coinType: LOFI, symbol: 'LOFI', tokens: 1_000 };
    const buyTwice = () => [500, 200].forEach((amountUsd) => addPurchase({ ...paid, amountUsd }));
    const forgotten = () => {
      expect(readCoins()).toMatchObject([{ amountUsd: 700, on: true }]);
      forget(LOFI);
      const [left] = readCoins();
      return [html(<Since coin={left!} />), html(<WatchingList coins={[left!]} />)].map(text).join(' ');
    };
    // Added to the list, then bought.
    watch({ ...COIN, amountUsd: 300 });
    buyTwice();
    expect(forgotten()).toMatch(/You looked at \$300 .*If you buy for \$300\./);
    unwatch(LOFI);
    // Bought, then added to the list; removed and added again: the last time counts.
    buyTwice();
    watch({ ...COIN, amountUsd: 250 });
    unwatch(LOFI);
    watch({ ...COIN, amountUsd: 350 });
    expect(forgotten()).toMatch(/You looked at \$350 .*If you buy for \$350\./);
  });

  test("the buy went through: 'Watch' is next to the result; not sent to the network or not confirmed: it is not", () => {
    const step = (state: SwapState) => text(html(<SwapStep state={state} token={{ symbol: 'LOFI', decimals: 9 }} amountUsd={500}
      limits={DEFAULT_LIMITS} after={<Watch coinType={LOFI} symbol="LOFI" amountUsd={500} reports={reports()} />} onSign={() => {}} onRetry={() => {}} />));
    expect(step({ status: 'sent', digest: '9xYz', got: '1000000000' })).toMatch(/You got.*Watch Back to the order/);
    expect(step({ status: 'failed', reason: 'expired' })).not.toContain('Watch');
    expect(step({ status: 'unknown', digest: '9xYz', reason: 'timeout' })).not.toContain('Watch');
  });

  test('a new check arrived: the previous amount is crossed out and the new one is written in a ring, in 0.6 s and once', () => {
    const since = (now?: Partial<Snapshot>) => mount(<Since coin={coin(now, { boughtAt: START })} />);
    expect(since().querySelector('[data-writing]')).toBeNull();
    const box = since({ backUsd: 103 });
    const marks = box.querySelector('[data-writing]')!.querySelectorAll('[data-ink]');
    // The previous amount was already on the screen, so it is not written again.
    expect(marks.map((el) => [el.dataset.ink, el.textContent])).toEqual([['ring', ''], ['word', '$103'], ['ring', '']]);
    expect(Math.max(...marks.map((el) => parseInt(el.vars['--ink-at']!) + parseInt(el.vars['--ink-for']!)))).toBeLessThanOrEqual(601);
    vi.advanceTimersByTime(700);
    expect(box.querySelector('[data-writing]')).toBeNull();
    expect(since({ backUsd: 103 }).querySelector('[data-writing]')).toBeNull();
    page.reduced = true;
    expect(since({ backUsd: 90 }).querySelector('[data-writing]')).toBeNull();
  });

  test("on the token screen in Holding: 'You paid' and what changed", () => {
    const open = (holding?: number) => {
      const noop = () => {};
      return mount(<TokenView coinType={LOFI} state={{ ...reports(), amountUsd: 500, holding }} onOwn={noop} onAmount={noop} onSettled={noop} onOutcome={noop}
        onHolding={noop} onCheck={noop} onFix={noop} onClose={noop} onExplain={noop} onRetry={noop} />);
    };
    const view = (holding?: number) => open(holding).textContent;
    const tokens = curve.buy[5]!.tokens;
    expect(view(tokens)).not.toContain('You paid');
    expect(view(tokens)).not.toContain('Forget this purchase');
    addPurchase({ coinType: LOFI, symbol: 'LOFI', amountUsd: 500, tokens });
    expect(view(tokens)).toMatch(/You paid \$500.*Not checked since you bought/);
    remember(LOFI, at(LATER));
    remember(LOFI, at(LATEST, thinner));
    expect(view(tokens)).toMatch(/Since you bought.*2026-12-22 12:00 UTCYou paid \$500.*Less comes back\./);
    expect(view()).not.toContain('You paid');
    const box = open(tokens);
    press(box, 'Forget this purchase');
    expect(readCoins()).toEqual([]);
    expect(box.textContent).not.toMatch(/You paid|Forget this purchase/);
    expect(page.doc.activeElement?.attrs.class).toBe('wide after');
  });

  test('the amount became known later than the first snapshot: its own time is next to it, not the snapshot time', () => {
    const later = { ...SNAPSHOT, stamp: { ...SNAPSHOT.stamp, at: '2026-12-22T15:30:00.000Z' } };
    const shown = (rest: Partial<Coin>) => {
      kept.clear();
      watch({ ...COIN, ...rest, was: { ...SNAPSHOT, backUsd: null } });
      addCheck(LOFI, later);
      addCheck(LOFI, later);
      return html(<Since coin={readCoins()[0]!} />);
    };
    expect(text(shown({}))).toMatch(/2026-12-22 15:30 UTC You looked at \$500 \$400/);
    const bought = shown({ boughtAt: START });
    expect(text(bought)).toMatch(/2026-12-22 12:00 UTC You paid \$500 Only buys made on this site\. Sales are not subtracted\. What comes back was first checked 2026-12-22 15:30 UTC ?\. \$400/);
    // Without <time> the date and the time break apart when wrapping: the rule against it is on that tag
    // (screens.css).
    expect(bought).toContain('first checked <time dateTime="2026-12-22T15:30:00.000Z">2026-12-22 15:30 UTC</time>.');
    expect(text(html(<Since coin={coin({}, { boughtAt: START })} />))).not.toContain('first checked');
  });

  test('no new check yet, the check failed, watching without a buy', () => {
    const since = (one: Coin) => text(html(<Since coin={one} />));
    expect(since(coin(undefined, { boughtAt: START }))).toContain(`You paid $500 ${COUNTED} $400 ${BACK} No new check yet`);
    expect(since(coin({ backUsd: null, why: 'Data source is unavailable' }, { boughtAt: START })))
      .toContain(`Could not compare: what comes back. Data source is unavailable Not checked ${BACK}`);
    expect(since(coin({}))).toMatch(/Since you started watching .*You looked at \$500 \$400 comes back if you sell first .*Nothing changed\. \$400 comes back if you sell first/);
    expect(since(coin({}))).toContain('We check when you open this page.');
  });
});
