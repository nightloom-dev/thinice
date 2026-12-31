import { readFileSync } from 'node:fs';
import { toBase58 } from '@mysten/sui/utils';
import type { ComponentProps, ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import type { Tabs } from '../../components/ink/forms';
import { Wallet, WalletHome, WalletScreen } from '../../components/wallet';
import { MEANS } from '../../components/wallet/diagnoses';
import { Habits } from '../../components/wallet/habits';
import { Hand } from '../../components/wallet/hand';
import { type Answer, loadWallet } from '../../components/wallet/report';
import { mistakesUsd } from '../../lib/wallet/diagnose';
import type { PaperPosition, WalletHand, WalletLine, WalletReport } from '../../src/contracts';
import { elements } from './elements';
import { fontWidth } from './font';
import { SOURCE_LABEL, text } from './text';

// There is no router outside Next, and a browser extension provides the connected wallet: only these are replaced.
const wallet = vi.hoisted((): { account?: string; waiting: boolean; served: boolean } => ({ waiting: false, served: false }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock('../../components/swap', () => ({ useAccount: () => wallet, Connect: () => <button>Connect wallet</button> }));

const ADDRESS = `0x${'a1'.repeat(32)}`;
/** A digest of a real shape: 32 bytes in base58. */
const digest = (byte: number) => toBase58(new Uint8Array(32).fill(byte));
const REPORT: WalletReport = {
  address: ADDRESS,
  paperUsd: 5_300,
  handUsd: 3_378,
  positions: [
    { coinType: '0x1::lofi::LOFI', symbol: 'LOFI', amount: '4000000', paperUsd: 4_000, handUsd: 3_100, note: 'This wallet is the market' },
    { coinType: '0x5::ok::OK', symbol: 'OK', amount: '9', paperUsd: 200, handUsd: 198, note: null },
    { coinType: '0x6::thin::THIN', symbol: 'THIN', amount: '9', paperUsd: 100, handUsd: 80, note: null },
    { coinType: '0x2::dead::DEAD', symbol: 'DEAD', amount: '1', paperUsd: 1_000, handUsd: 0, note: 'no exit market' },
  ],
  unpriced: [{ coinType: '0x3::who::WHO', symbol: 'WHO', amount: '7' }],
  diagnoses: [
    { kind: 'fomo', digest: digest(1), at: '2026-12-01T10:00:00Z', symbol: 'LOFI', costUsd: 420, estimate: false },
    { kind: 'overpaid_pool', digest: digest(2), at: '2026-12-02T10:00:00Z', symbol: 'DEAD', costUsd: 12, estimate: true },
  ],
  mistakesUsd: 432,
  thinIceNotMeasured: 3,
  pricesMissing: 0,
  stamp: { source: 'Sui GraphQL', at: '2026-12-22T14:32:05Z' },
};
const MARKET = 'This wallet is the market: its own sale drops the price by more than 50%';
const CLOSE = 'Sells close to its paper price';
const TWO = [...REPORT.unpriced, { coinType: `0x${'7'.repeat(64)}::x::X`, symbol: 'X', amount: '1' }];
const view = (report: WalletReport, rest: Partial<ComponentProps<typeof Wallet>> = {}) =>
  html(<Wallet address={report.address} own={false} report={report} {...rest} />);
/** Rows of the coin table: cells without markup. */
const rows = (out: string) => [...out.matchAll(/<tr>(.*?)<\/tr>/gs)].slice(1)
  .map(([, row]) => [...row!.matchAll(/<(th|td)[^>]*>(.*?)<\/\1>/gs)].map((cell) => text(cell[2]!)));
const habits = (report: WalletReport, days: number) => html(<Habits report={report} days={days} own={false} />);
/** Mistakes in screen order: the words above the log and the rows of its trades. */
const mistakes = (out: string) => [...out.matchAll(/<li>(.*?)<\/li>/g)].map(([, item]) => ({
  says: text(item!.split('<table')[0]!), trades: rows(item!).map((cells) => cells.join(' ')),
}));
/**
 * What was not found or not checked: the answer is the heading of a group, with its names under it. The
 * explanations of the names are separate, in `means`.
 */
const others = (out: string) => [...out.matchAll(/<div><dt>(.*?)<\/dt>((?:<dd>.*?<\/dd>)+)<\/div>/g)]
  .map(([, says, names]) => text(`${says} ${[...names!.matchAll(/<dd><b>(.*?)\.<\/b>/g)].map(([, name]) => name).join(', ')}`));
const means = (out: string) => [...out.matchAll(/<dd><b>(.*?)\.<\/b> (.*?)<\/dd>/g)].map(([, name, says]) => `${name}: ${says}`);
/** The phrase under the heading. */
const reason = (out: string) => text(/<div class="print-lead"[^>]*>(.*?)<\/div>/.exec(out)![1]!);
const NEXT = '<div class="btns"><a class="ti-btn print-row ti-btn-primary" href="/check">Check a trade</a></div>';
/** Everything under the list of trades and the "Check a trade" button: the footnote and the source. */
const footnote = (out: string) => text(out.split(NEXT)[1]!);
/** The log of all trades: the rows and which of them have a tick. */
const journal = (out: string) => {
  const table = out.split('aria-label="All trades"')[1] ?? '';
  return {
    rows: rows(table).map((cells) => cells.join(' ')),
    ticks: [...table.matchAll(/<tr>(.*?)<\/tr>/g)].slice(1).map(([row]) => row.includes('ti-tick')),
  };
};
type Trade = NonNullable<WalletReport['trades']>[number];
const trade = (byte: number, at: string, part: Partial<Trade> = {}): Trade =>
  ({ digest: digest(byte), at: `${at}:00Z`, symbol: 'LOFI', side: 'buy', usd: 100, checked: true, ...part });
/** Everything is checked; the mistakes in REPORT belong to trades 1 and 2. */
const TRADED: WalletReport = {
  ...REPORT,
  thinIceNotMeasured: 0,
  trades: [
    trade(5, '2026-12-20T10:00', { side: 'sell', usd: 1_250 }), trade(4, '2026-12-16T10:00', { usd: null }),
    trade(2, '2026-12-02T10:00', { symbol: 'DEAD', usd: 900 }), trade(1, '2026-12-01T10:00', { usd: 5_000 }),
    trade(3, '2026-10-01T10:00'),
  ],
};
const EMPTY: WalletReport = {
  ...REPORT, paperUsd: 0, handUsd: 0, positions: [], unpriced: [], diagnoses: [], mistakesUsd: 0, thinIceNotMeasured: 0,
};

describe('wallet', () => {
  test('your own wallet: how much is on the screen and how much comes back, with a caveat, without a source or time', () => {
    const out = view({ ...REPORT, unpriced: [] }, { own: true });
    expect(out.match(/<h1/g)).toHaveLength(1);
    expect(text(out)).toContain('Your wallet shows $5,300 $3,378 back −36% if you sell everything now. The rest only exists on the screen.');
    expect(text(out)).toContain('LP positions, staking and lending are not counted.');
    expect(text(out)).not.toMatch(SOURCE_LABEL);
    expect(text(out)).toContain('Your wallet is the market: your own sale drops the price by more than 50%');
    expect(text(out)).toMatch(/In hand now How it trades Watching Wallet 0xa1a1…a1a1/);
  });

  test("someone else's wallet is not called yours and has no Watching", () => {
    for (const tab of ['hand', 'trades', 'watching']) {
      const out = view(REPORT, { tab });
      expect(text(out)).not.toMatch(/\byou(r)?\b|Watching/i);
    }
    expect(text(view(REPORT))).toContain('This wallet shows $5,300 $3,378 back −36% if it sells everything now.');
    expect(text(view(REPORT))).toContain(MARKET);
    const fresh = { ...REPORT, stamp: { ...REPORT.stamp, at: '2026-12-03T00:00:00Z' } };
    expect(text(view(fresh, { tab: 'trades' }))).toMatch(/Its last 30 days .* It bought near the top/);
    expect(text(view(fresh, { tab: 'trades' }))).not.toMatch(/\byou(r)?\b/i);
    expect(text(view(fresh, { tab: 'trades', own: true }))).toMatch(/Your last 30 days .* You bought near the top/);
  });

  test("table: the 'In hand' sum equals handUsd, the coin address is visible, every loss has a reason", () => {
    const out = view(REPORT);
    expect(rows(out)).toEqual([
      ['LOFI 0x1::lofi::LOFI', '$4,000', '$3,100', MARKET],
      ['OK 0x5::ok::OK', '$200', '$198', CLOSE],
      ['THIN 0x6::thin::THIN', '$100', '$80', 'Sells for 20% less than on paper'],
      ['DEAD 0x2::dead::DEAD', '$1,000', '$0', 'no exit market'],
      ['WHO 0x3::who::WHO', 'Not checked', 'Not checked', 'No price or no exit quote right now'],
    ]);
    const sum = (cell: number) => rows(out).reduce((all, row) => all + (Number(row[cell]!.replace(/[$,]/g, '')) || 0), 0);
    expect(sum(1)).toBe(REPORT.paperUsd);
    expect(sum(2)).toBe(REPORT.handUsd);
    expect(out).toContain('href="/t/0x1%3A%3Alofi%3A%3ALOFI?amount=1000"');
  });

  test('the time to sell comes from the daily turnover: one day and an unknown turnover are not named', () => {
    const [market, ok, , dead] = REPORT.positions;
    const why = (part: Partial<WalletReport['positions'][number]>, position = ok!) =>
      view({ ...REPORT, positions: [{ ...position, ...part }], unpriced: [] }).match(/<td[^>]*>([^<]*)<\/td><\/tr><\/tbody>/)?.[1];
    // 5% of $1,000 is $50 a day: $200 take 4 days to sell, $201 already 5.
    expect(why({ volume24hUsd: 1_000 })).toBe(`${CLOSE}\nTakes 4 days to sell`);
    expect(why({ volume24hUsd: 1_000, paperUsd: 201, handUsd: 200 })).toBe(`${CLOSE}\nTakes 5 days to sell`);
    expect(why({ volume24hUsd: 3_999 })).toBe(`${CLOSE}\nTakes 2 days to sell`);
    for (const volume24hUsd of [4_000, 1_000_000, 0, null, undefined]) expect(why({ volume24hUsd })).toBe(CLOSE);
    // Under $50 no time is written: the loss itself stays.
    expect(why({ volume24hUsd: 100, paperUsd: 50, handUsd: 50 })).toBe(`${CLOSE}\nTakes 10 days to sell`);
    for (const paperUsd of [49.9, 1.2]) expect(why({ volume24hUsd: 2, paperUsd, handUsd: paperUsd })).toBe(CLOSE);
    // Without an exit there is no time: there is nowhere to sell, not even in a year.
    expect(why({ volume24hUsd: 1 }, dead)).toBe('no exit market');

    expect(why({ supplyPct: 3.2 })).toBe(`${CLOSE}\nHolds 3.2% of supply`);
    expect(why({ supplyPct: 1 })).toBe(`${CLOSE}\nHolds 1% of supply`);
    for (const supplyPct of [0.99, 0, null]) expect(why({ supplyPct })).toBe(CLOSE);
    expect(why({ supplyPct: 3.2, volume24hUsd: 1_000 }, market))
      .toBe(`${MARKET}\nTakes 80 days to sell\nHolds 3.2% of supply`);
  });

  test('the rule for the time to sell appears once under the table, and only when at least one coin has a time', () => {
    const rule = 'Days to sell: at 5% of the coin’s daily volume a day.';
    const slow = { ...REPORT, positions: REPORT.positions.map((position) => ({ ...position, volume24hUsd: 1_000 })) };
    for (const own of [true, false]) {
      const [table, below] = view(slow, { own }).split('</table>');
      expect(table!.match(/Takes \d+ days to sell/g)).toHaveLength(3);
      expect(table).not.toMatch(/daily volume/i);
      expect(below).toMatch(new RegExp(`^</div><p class="fine">${rule}</p>`));
      expect(below!.match(/daily volume/g)).toHaveLength(1);
    }
    expect(text(view(REPORT))).not.toMatch(/daily volume/i);
    expect(text(html(<Wallet address={ADDRESS} own={false} />))).not.toMatch(/daily volume/i);
  });

  test('a coin loses almost nothing: Why has words, it is not empty', () => {
    const kept = { ...REPORT, paperUsd: 200, handUsd: 198, positions: [REPORT.positions[1]!], unpriced: [] };
    expect(rows(view(kept))).toEqual([['OK 0x5::ok::OK', '$200', '$198', CLOSE]]);
    // 3% is still almost nothing, more is a named loss.
    const lost = (handUsd: number) => rows(view({ ...kept, positions: [{ ...REPORT.positions[1]!, handUsd }] }))[0]![3];
    expect(lost(194)).toBe(CLOSE);
    expect(lost(192)).toBe('Sells for 4% less than on paper');
  });

  test("noticeably more in hand than on paper: the difference upwards is named, it is not 'close'", () => {
    const why = (handUsd: number) => rows(view({ ...REPORT, positions: [{ ...REPORT.positions[1]!, handUsd }], unpriced: [] }))[0]![3];
    // $200 on paper: 3% upwards is still close, more is a named difference.
    for (const handUsd of [200, 206]) expect(why(handUsd)).toBe(CLOSE);
    expect(why(208)).toBe('Sells for 4% more than on paper');
    expect(why(300)).toBe('Sells for 50% more than on paper');
    expect(why(4_200)).toBe('Sells for 2,000% more than on paper');
  });

  test('an unchecked coin: it is said in words, and the total has no tick', () => {
    const kept = { ...REPORT, paperUsd: 200, handUsd: 198, positions: [REPORT.positions[1]!] };
    const heading = (report: WalletReport) => view(report).match(/<h1.*?<\/h1>/)![0];
    expect(heading({ ...kept, unpriced: [] })).toContain('ti-tick');
    expect(text(view({ ...kept, unpriced: [] }))).not.toMatch(/not checked|only exists on the screen/i);
    expect(heading(kept)).not.toContain('ti-tick');
    expect(text(view(kept))).toContain('everything now. 1 coin not checked is not in these sums.');
    expect(text(view({ ...kept, unpriced: TWO }))).toContain('everything now. 2 coins not checked are not in these sums.');
  });

  test('unchecked coins: one is a regular row, from two on they are one expandable row with the reason once', () => {
    const why = 'No price or no exit quote right now';
    expect(view(REPORT)).not.toContain('<details');
    expect(rows(view(REPORT)).at(-1)).toEqual(['WHO 0x3::who::WHO', 'Not checked', 'Not checked', why]);

    for (const report of [{ ...REPORT, unpriced: TWO }, { ...EMPTY, unpriced: TWO }]) {
      const out = view(report);
      expect(rows(out)).toHaveLength(report.positions.length + 1);
      expect(rows(out).at(-1)).toEqual([`2 coins not checked. ${why} WHO 0x3::who::WHO X 0x7777…7777::x::X`]);
      expect(out.split('<table')[1]!.split(why)).toHaveLength(2);
      const [, summary, inside] = out.match(/<details><summary>(.*?)<\/summary>(.*?)<\/details>/)!;
      expect(text(summary!)).toBe(`2 coins not checked. ${why}`);
      expect([...inside!.matchAll(/href="([^"]*)"/g)].map(([, href]) => href))
        .toEqual(TWO.map(({ coinType }) => `/t/${encodeURIComponent(coinType)}?amount=1000`));
    }
  });

  test('the coin type is short, the full one is in the tooltip and in the link', () => {
    const [sonic, quote] = [`0x555f${'0'.repeat(56)}5010::sonic::SONIC`, `0x${'ab'.repeat(32)}::usd::USD`];
    const cell = (coinType: string) => view({ ...REPORT, positions: [{ ...REPORT.positions[1]!, coinType }], unpriced: [] });
    expect(cell(sonic)).toContain(`<code title="${sonic}">0x555f…5010<wbr/>::sonic<wbr/>::SONIC</code>`);
    expect(cell(sonic)).toContain(`href="/t/${encodeURIComponent(sonic)}?amount=1000"`);
    // Addresses inside the type are shortened too, and a short one stays as is.
    expect(text(cell(`${quote.replace('usd::USD', 'lp::LP')}<${quote}, 0x2::sui::SUI>`)))
      .toContain('0xabab…abab::lp::LP&lt;0xabab…abab::usd::USD, 0x2::sui::SUI&gt;');
  });

  test('more in hand than on paper: it holds, there is no reason for a loss', () => {
    const out = view({ ...REPORT, paperUsd: 4_000, handUsd: 4_200, positions: [{ ...REPORT.positions[1]!, paperUsd: 4_000, handUsd: 4_200 }], unpriced: [] });
    expect(text(out)).toContain('$4,000 $4,200 back +5% if it sells everything now.');
    expect(text(out)).not.toMatch(/less than on paper|only exists/);
  });

  test('tabs: each has an address, an unknown one is the first', () => {
    const at = (out: string) => [...out.matchAll(/<a ([^>]*)>(In hand now|How it trades|Watching)</g)]
      .map(([, attrs, label]) => `${label}${attrs!.includes('aria-current="page"') ? '*' : ''} ${attrs!.match(/href="([^"]*)"/)![1]}`);
    expect(at(view(REPORT))).toEqual([`In hand now* /w/${ADDRESS}`, `How it trades /w/${ADDRESS}?tab=trades`]);
    expect(at(view(REPORT, { own: true, home: true, tab: 'trades' }))).toEqual(['In hand now /w', 'How it trades* /w?tab=trades', 'Watching /w?tab=watching']);
    for (const tab of ['nope', 'watching', ['trades', 'hand']]) expect(at(view(REPORT, { tab }))[0]).toContain('In hand now*');
    expect(text(view(REPORT, { own: true, tab: 'watching' }))).toMatch(/Watching Wallet 0xa1a1…a1a1 Watching reading the list The list is kept only in this browser\.$/);
    expect(view(REPORT)).not.toContain('aria-label="Mistakes"');
    expect(view(REPORT, { tab: 'trades' })).toContain('aria-label="Mistakes"');
  });

  test('period by trade date: 30 → 7 days removes old trades and changes the sum', () => {
    const recent = { kind: 'fomo' as const, digest: digest(3), at: '2026-12-20T10:00:00Z', symbol: 'NEW', costUsd: 50, estimate: false };
    const report = { ...REPORT, diagnoses: [...REPORT.diagnoses, recent] };
    const month = habits(report, 30);
    expect(text(month)).toContain('Its last 30 days $482 lost to mistakes 3 mistakes in 3 trades.');
    expect(mistakes(month)[0]!.trades).toEqual(['2026-12-20 NEW $50 lost', '2026-12-01 LOFI $420 lost']);
    const week = habits(report, 7);
    expect(text(week)).toContain('Its last 7 days $50 lost to mistakes 1 mistake in 1 trade.');
    expect(mistakes(week).flatMap(({ trades }) => trades)).toEqual(['2026-12-20 NEW $50 lost']);
    expect(text(week)).not.toMatch(/LOFI|DEAD|estimate/);
  });

  test('log: the trades of the period, newest first, their number is in the heading; a mistake has a cost, a clean one has a tick', () => {
    const month = habits(TRADED, 30);
    const list = month.split('aria-label="All trades"')[1]!;
    expect(text(month)).toContain('4 trades, $432 lost to mistakes In the last 30 days: 2 mistakes in 2 trades.');
    expect(journal(month)).toEqual({
      rows: [
        '2026-12-20 Sold LOFI $1,250 Clean trade', '2026-12-16 Bought LOFI Amount not checked Clean trade',
        '2026-12-02 Bought DEAD Overpaid pool, estimate $900 $12 lost', '2026-12-01 Bought LOFI FOMO $5,000 $420 lost',
      ],
      ticks: [true, true, false, false],
    });
    expect([...list.split(NEXT)[0]!.matchAll(/href="([^"]*)"/g)].map(([, href]) => href)).toEqual([5, 4, 2, 1].map((n) => `/w/tx/${digest(n)}`));
    const week = habits(TRADED, 7);
    expect(text(week)).toContain('2 trades, no mistakes found');
    expect(journal(week).rows).toEqual(['2026-12-20 Sold LOFI $1,250 Clean trade', '2026-12-16 Bought LOFI Amount not checked Clean trade']);
    expect(text(habits({ ...TRADED, trades: TRADED.trades!.slice(0, 1) }, 7))).toContain('1 trade, no mistakes found');
    expect(habits({ ...TRADED, trades: [trade(5, '2026-12-20T10:00', { digest: '../../t/0x2' })] }, 7)).not.toMatch(/<a (?!class="ti-btn)/);
  });

  test('every trade has its own tick: what is unchecked in others does not remove it', () => {
    const [sold, bought, ...wrong] = TRADED.trades!;
    for (const gap of [{ pricesMissing: 1 }, { thinIceNotMeasured: 1 }]) {
      const out = habits({ ...TRADED, ...gap, trades: [sold!, { ...bought!, checked: false }, ...wrong] }, 30);
      // The last two are fully checked but have a mistake: its cost instead of a tick.
      expect(journal(out).ticks).toEqual([true, false, false, false]);
      expect(journal(out).rows.at(-1)).toContain('$420 lost');
      expect(text(out)).toContain('A tick is a clean trade, even if it lost. A trade with no tick or ring may not be fully checked.');
    }
  });

  test('not everything is checked or there is no checked field (old cache): no tick, even when the counters are zero', () => {
    for (const checked of [false, undefined]) {
      const out = habits({ ...TRADED, trades: TRADED.trades!.map((one) => ({ ...one, checked })) }, 30);
      expect(journal(out).ticks).toEqual([false, false, false, false]);
      // Two mistakes have rings, so trades without a mark are explained.
      expect(text(out)).toContain('A trade with no tick or ring may not be fully checked.');
      expect(text(out)).not.toContain('A tick is');
      // Neither a tick nor a ring, so there are no words about them.
      const plain = habits({ ...TRADED, diagnoses: [], trades: TRADED.trades!.map((one) => ({ ...one, checked })) }, 30);
      expect(journal(plain).rows).toHaveLength(4);
      expect(text(plain)).not.toMatch(/\btick\b|\bring\b/);
    }
  });

  test('a trade with two mistakes is one row with the higher cost; tilt without a cost is in words', () => {
    const trades = [trade(1, '2026-12-01T10:00')];
    const both = REPORT.diagnoses.map((diagnosis) => ({ ...diagnosis, digest: digest(1) }));
    expect(journal(habits({ ...TRADED, diagnoses: both, trades }, 30)).rows)
      .toEqual(['2026-12-01 Bought LOFI Overpaid pool, FOMO $100 $420 lost']);
    const tilt = { ...both[0]!, kind: 'tilt' as const, costUsd: null };
    expect(journal(habits({ ...TRADED, diagnoses: [tilt], trades }, 30)).rows)
      .toEqual(['2026-12-01 Bought LOFI Tilt $100 cost not checked']);
  });

  test('no trades in the period: it says so; an old report has no list: the screen is the same', () => {
    const none = habits({ ...TRADED, trades: TRADED.trades!.slice(2) }, 7);
    expect(text(none)).toContain('Its last 7 days no trades found Nothing to correct. Check a trade');
    expect(none).toContain('href="/check"');
    expect(text(none)).not.toMatch(/no mistakes|0 trades|\byou(r)?\b/i);
    const old = habits(REPORT, 30);
    expect(text(old)).toContain('Its last 30 days $432 lost to mistakes 2 mistakes in 2 trades.');
    expect(old).not.toContain('All trades');
    expect(text(old)).not.toContain('We read up to');
  });

  test('the period switch changes the days; it is absent on an error and on other tabs', () => {
    const trades = view(REPORT, { tab: 'trades' });
    expect(trades).toMatch(/aria-label="Period"><button type="button" aria-pressed="false">7 days<\/button><button type="button" aria-pressed="true">30 days</);
    expect(text(trades)).toContain('Its last 30 days $432 lost to mistakes');
    // Pressing "7 days" right during a render: React renders the screen again with the new state, no DOM is needed.
    const period = (node: ReactNode): ComponentProps<typeof Tabs> | undefined => {
      if (Array.isArray(node)) return node.map(period).find(Boolean);
      const props = (node as ReactElement<ComponentProps<typeof Tabs>> | null)?.props;
      return props?.label === 'Period' ? props : props && period(props.children);
    };
    let pressed = false;
    const Pressed = () => {
      const tree = Wallet({ address: ADDRESS, own: false, report: REPORT, tab: 'trades' });
      if (!pressed) period(tree)!.onChange!('7');
      pressed = true;
      return tree;
    };
    const week = html(<Pressed />);
    expect(week).toContain('aria-pressed="true">7 days');
    expect(text(week)).toContain('Its last 7 days no mistakes found');

    expect(view(REPORT)).not.toContain('aria-label="Period"');
    const error = { code: 'UPSTREAM_UNAVAILABLE' as const, message: 'Sui timed out' };
    expect(html(<Wallet address={ADDRESS} own={false} tab="trades" error={error} />)).not.toContain('aria-label="Period"');
  });

  test('only found mistakes are large and have a drawing, the most expensive first, each with its trades below; the others are a printed line', () => {
    const out = habits({ ...REPORT, thinIceNotMeasured: 0 }, 30);
    expect(mistakes(out)).toEqual([
      { says: 'FOMO 1 trade. It bought near the top of the day’s range, right after a fast price rise. Next time, look at the day’s range before buying. $420 lost', trades: ['2026-12-01 LOFI $420 lost'] },
      { says: 'Overpaid pool 1 trade. A pool of the same pair charges a lower fee (compared with today’s fees). Next time, set a lower pool fee limit in the order. $12 lost', trades: ['2026-12-02 DEAD estimate $12 lost'] },
    ]);
    expect(others(out)).toEqual(['None found: Too big, Tilt']);
    expect(out.match(/class="ti-mistake/g)).toHaveLength(2);
    // Nothing was found: no drawings and no empty list for them.
    for (const pricesMissing of [0, 3]) {
      const none = habits({ ...REPORT, diagnoses: [], pricesMissing }, 30);
      // One answer has one heading: only "Too big" has its own, because it was not measured for all.
      expect(others(none)).toEqual(pricesMissing ? ['We could not fully check for: Too big, FOMO, Tilt, Overpaid pool']
        : ['We could not fully check for: Too big', 'None found: FOMO, Tilt, Overpaid pool']);
      expect(none).not.toMatch(/ti-mistake|class="mistakes"/);
    }
    // All four were found: no printed lines.
    const kinds = ['thin_ice', 'fomo', 'tilt', 'overpaid_pool'] as const;
    const all = habits({ ...REPORT, diagnoses: kinds.map((kind) => ({ ...REPORT.diagnoses[0]!, kind })) }, 30);
    expect(mistakes(all)).toHaveLength(4);
    expect(all).not.toContain('<dl');
    expect(text(out)).toContain('Some of the cost is an estimate.');
  });

  test("the 'Next time' advice is printed at every found mistake; mistakes not found or not checked do not have it", () => {
    const kinds = ['thin_ice', 'fomo', 'tilt', 'overpaid_pool'] as const;
    const diagnoses = kinds.map((kind, i) => ({ ...REPORT.diagnoses[0]!, kind, digest: digest(i + 1), costUsd: 40 - i }));
    const show = (report: Partial<WalletReport>, own: boolean) => html(<Habits report={{ ...REPORT, ...report }} days={30} own={own} />);
    const advice = (out: string) => mistakes(out).map(({ says }) => says.match(/Next time, [^.]*\./g));
    const [buyLess, lowerFee] = ['Next time, buy less or split the buy.', 'Next time, set a lower pool fee limit in the order.'];
    expect(advice(show({ diagnoses }, true))).toEqual([
      [buyLess], ['Next time, look at the day’s range before you buy.'], ['Next time, wait before you buy again.'], [lowerFee],
    ]);
    const other = show({ diagnoses }, false);
    expect(advice(other)).toEqual([
      [buyLess], ['Next time, look at the day’s range before buying.'], ['Next time, wait before buying again.'], [lowerFee],
    ]);
    expect(text(other)).not.toMatch(/\byou(r)?\b/i);
    expect(other).not.toMatch(/<(\w+)[^>]*class="[^"]*pen[^"]*"[^>]*>[^<]*Next time/);

    // One is found: the other three, "None found" and "We could not fully check for", have no advice.
    for (const pricesMissing of [0, 3]) {
      const one = show({ diagnoses: [diagnoses[1]!], pricesMissing }, true);
      expect(advice(one).map((found) => found?.length ?? 0)).toEqual([1]);
      expect(text(one).match(/Next time/g)).toHaveLength(1);
      expect(text(show({ diagnoses: [], pricesMissing }, true))).not.toContain('Next time');
    }
    expect(text(html(<Habits days={30} own />))).not.toContain('Next time');
  });

  test('the link to the breakdown only with a real digest', () => {
    const found = (value: string) => habits({ ...REPORT, diagnoses: [{ ...REPORT.diagnoses[0]!, digest: value }] }, 30);
    expect(found(digest(1))).toContain(`<a href="/w/tx/${digest(1)}">LOFI</a>`);
    for (const wrong of ['9xYz', '', '../../t/0x2', `${digest(1)}?x`]) {
      expect(found(wrong)).not.toMatch(/<a (?!class="ti-btn)/);
      expect(mistakes(found(wrong))[0]!.trades).toEqual(['2026-12-01 LOFI $420 lost']);
    }
  });

  test('a trade with two diagnoses is counted once, by the more expensive one, and it says so', () => {
    const diagnoses = REPORT.diagnoses.map((diagnosis) => ({ ...diagnosis, digest: digest(1) }));
    expect(text(habits({ ...REPORT, diagnoses }, 30)))
      .toContain('$420 lost to mistakes 2 mistakes in 1 trade. A trade with more than one mistake counts once, by the costliest.');
    // The period covers everything: the sum is the same as in the report, whatever the order of the diagnoses of one
    // trade.
    const other = diagnoses.map((diagnosis, i) => ({ ...diagnosis, digest: digest(2), costUsd: [30, 50][i]! }));
    const all = [...diagnoses, ...other];
    expect(text(habits({ ...REPORT, diagnoses: all }, 30))).toContain(`$${mistakesUsd(all)} lost to mistakes 4 mistakes in 2 trades.`);
    expect(text(habits(REPORT, 30))).not.toContain('counts once');
  });

  test("'Too big' was not measured for all: 'We could not fully check for', not $0; for how many trades is in the footnote, not in the mistakes", () => {
    const missed = 'Across all 90 days: 3 trades were outside Cetus pools, where “Too big” is not measured.';
    expect(others(habits(REPORT, 30))).toEqual(['We could not fully check for: Too big', 'None found: Tilt']);
    const thin = { ...REPORT.diagnoses[0]!, kind: 'thin_ice' as const };
    expect(mistakes(habits({ ...REPORT, diagnoses: [thin] }, 30))[0]!.says)
      .toBe('Too big 1 trade. The buy was large for this pool and pushed its own price up. Next time, buy less or split the buy. $420 lost');
    const none = habits({ ...REPORT, diagnoses: [] }, 30);
    expect(footnote(none)).toContain(missed);
    expect(text(none)).not.toContain('$');
  });

  test('tilt without a cost among the mistakes: it says that it is not computed, $0 is not named', () => {
    const tilted = { kind: 'tilt' as const, digest: digest(4), at: '2026-12-22T10:00:00Z', symbol: 'LOFI', costUsd: null, estimate: false };
    const out = habits({ ...REPORT, diagnoses: [tilted] }, 7);
    expect(text(out)).toContain('cost not checked 1 mistake in 1 trade. The cost of tilt is not counted');
    expect(mistakes(out)[0]!.says).toMatch(/^Tilt .*Cost not checked$/);
    expect(mistakes(out)[0]!.trades).toEqual(['2026-12-22 LOFI Not checked']);
    expect(text(out)).not.toContain('$');
    expect(text(habits({ ...REPORT, diagnoses: [...REPORT.diagnoses, tilted] }, 30))).toContain('$432 lost to mistakes');
    expect(text(habits(REPORT, 30))).not.toContain('cost of tilt');
  });

  test('pricesMissing: the number of trades and a lower bound; at 0 there is no line', () => {
    // The counter covers the whole history that was read, whatever the period: the footnote says so.
    for (const days of [7, 30]) {
      expect(footnote(habits({ ...REPORT, thinIceNotMeasured: 0, pricesMissing: 3 }, days)))
        .toMatch(/^Across all 90 days: 3 trades were only partly checked because price data was missing\.$/);
    }
    expect(footnote(habits({ ...REPORT, thinIceNotMeasured: 1, pricesMissing: 1 }, 30)))
      .toContain('Across all 90 days: 1 trade was only partly checked because price data was missing. And 1 trade was outside Cetus pools, where');
    const out = habits({ ...REPORT, pricesMissing: 3 }, 30);
    expect(text(out)).toContain('Some trades are not fully checked, so the real total may be higher.');
    expect(others(out)).toEqual(['We could not fully check for: Too big, Tilt']);
    expect(text(habits(REPORT, 30))).not.toMatch(/only partly checked|real total/);
  });

  test('the heading and the mistakes are only for the selected period, the 90 days have one footnote under the list of trades', () => {
    // One trade was not fully checked, on December 16: it is in both periods.
    const trades = TRADED.trades!.map((one) => ({ ...one, checked: one.digest !== digest(4) }));
    const report = { ...TRADED, trades, pricesMissing: 21, diagnoses: [REPORT.diagnoses[0]!] };
    const [month, week] = [habits(report, 30), habits(report, 7)];
    expect(reason(month)).toBe('In the last 30 days: 1 mistake in 1 trade. Some trades are not fully checked, so the real total may be higher.');
    expect(text(week)).toContain('2 trades, not fully checked In the last 7 days there may be mistakes we did not see.');
    expect(others(week)).toEqual(['We could not fully check for: Too big, FOMO, Tilt, Overpaid pool']);
    for (const out of [month, week]) {
      expect(text(out.split('aria-label="All trades"')[0]!)).not.toMatch(/90|21/);
      expect(text(out).match(/only partly checked/g)).toHaveLength(1);
    }
    // First about the trades on the screen, then about the whole history.
    const all = 'Across all 90 days: 21 trades were only partly checked because price data was missing.';
    expect(footnote(month)).toContain(`In the last 30 days: 1 of 4 trades was not fully checked. ${all} We read up to`);
    expect(footnote(week)).toContain(`In the last 7 days: 1 of 2 trades was not fully checked. ${all} We read up to`);
    const none = { ...report, trades: trades.map((one) => ({ ...one, checked: false })) };
    expect(footnote(habits(none, 30))).toMatch(/^In the last 30 days: 4 of 4 trades were not fully checked\. Across/);
    // All trades of the period are checked: the answer for the period is complete, whatever was missing earlier.
    const clean = habits({ ...TRADED, pricesMissing: 21 }, 7);
    expect(text(clean)).toContain('2 trades, no mistakes found In the analysed trades of the last 7 days.');
    expect(others(clean)).toEqual(['None found: Too big, FOMO, Tilt, Overpaid pool']);
    expect(footnote(clean)).toContain(`In the last 7 days: every trade was fully checked. ${all}`);
    // Everything in the whole history is checked: there is no footnote at all.
    expect(footnote(habits(TRADED, 7))).toMatch(/^We read up to/);
    // There are no trades in the period, so they are not mentioned.
    expect(footnote(habits({ ...report, trades: [] }, 7))).toMatch(/^Across all 90 days: 21 trades were/);
    // The counters are zero but a trade of the period is not checked: "None found" would be untrue.
    expect(text(habits({ ...report, pricesMissing: 0 }, 7))).not.toMatch(/None found|no mistakes/);
    expect(footnote(habits({ ...report, pricesMissing: 0 }, 7))).toMatch(/^In the last 7 days: 1 of 2 trades was not fully checked\. We read/);
  });

  test("three trades have no amounts: one phrase above the list, small 'No amount' in the rows, 'Amount not checked' when read aloud", () => {
    const blind = (missing: number) => habits({ ...TRADED, trades: TRADED.trades!.map((one, i) => ({ ...one, usd: i < missing ? null : 100 })) }, 30);
    const phrase = 'Dollar amounts are missing: no price data came.';
    const out = blind(3);
    expect(text(out).split(phrase)).toHaveLength(2);
    expect(out.indexOf(phrase)).toBeLessThan(out.indexOf('<table', out.indexOf('All trades')));
    const quiet = '<span class="print-base"><span aria-hidden="true">No amount</span><span class="ti-sr">Amount not checked</span></span>';
    expect(out.split(quiet)).toHaveLength(4);
    expect(out.match(/Amount not checked/g)).toHaveLength(3);
    // The tick and the cost of a mistake stay without an amount too.
    expect(journal(out).ticks).toEqual([true, true, false, false]);
    expect(journal(out).rows[2]).toMatch(/\$12 lost$/);
    expect(text(blind(2))).not.toMatch(/No amount|Dollar amounts are missing/);
    expect(blind(2).match(/Amount not checked/g)).toHaveLength(2);
  });

  test("no trade has an amount: prices are mentioned once above the list, followed by 'Try again'; the rows and the footnote do not mention them", () => {
    const onRetry = vi.fn();
    const blind = (part: Partial<WalletReport> = {}, count = 5) => view(
      { ...TRADED, pricesMissing: 21, ...part, trades: (part.trades ?? TRADED.trades!).slice(0, count).map((one) => ({ ...one, usd: null })) },
      { tab: 'trades', onRetry },
    );
    // One trade or four, it is the same: there are no amounts at all.
    for (const count of [1, 5]) {
      const out = blind({}, count);
      expect(out).toMatch(/Dollar amounts are missing: no price data came\.<\/p><div class="btns after"><button[^>]*>Try again<\/button><\/div><div class="ti-log-box">/);
      expect(text(out)).not.toMatch(/No amount|Amount not checked/);
      expect(text(out).match(/price data/g)).toHaveLength(1);
      expect(text(out).match(/Try again/g)).toHaveLength(1);
      expect(footnote(out)).toContain('Across all 90 days: 21 trades were only partly checked. We read up to');
    }
    // The tick and the cost of a mistake stay, and there is nothing to ring.
    expect(journal(blind())).toEqual({
      rows: ['2026-12-20 Sold LOFI Clean trade', '2026-12-16 Bought LOFI Clean trade', '2026-12-02 Bought DEAD Overpaid pool, estimate $12 lost', '2026-12-01 Bought LOFI FOMO $420 lost'],
      ticks: [true, true, false, false],
    });
    expect(blind().split('aria-label="All trades"')[1]).not.toContain('ti-struck');
    // By ear a clean trade differs by the words at its tick: an unchecked one has none. There are no rings without
    // amounts, so the phrase does not mention them.
    const mixed = blind({ diagnoses: [], trades: TRADED.trades!.map((one, i) => ({ ...one, checked: i === 0 })) });
    expect(journal(mixed).rows).toEqual(['2026-12-20 Sold LOFI Clean trade', '2026-12-16 Bought LOFI ', '2026-12-02 Bought DEAD ', '2026-12-01 Bought LOFI ']);
    expect(text(mixed)).toContain('A trade with no tick may not be fully checked.');
    expect(text(mixed)).not.toMatch(/\bring\b/);
    // Not everything is checked and no mistakes were found: no marks and no words about them.
    const bare = blind({ diagnoses: [], trades: TRADED.trades!.map((one) => ({ ...one, checked: false })) });
    expect(bare).toContain('<p class="fine">Dollar amounts are missing: no price data came.</p>');
    // A retry will not help: no button. No trades in the period: amounts are not mentioned.
    expect(text(blind({ pricesMissing: 0 }))).not.toContain('Try again');
    expect(text(blind({}, 0))).not.toContain('Dollar amounts');
    expect(footnote(blind({}, 0))).toContain('because price data was missing');
  });

  test("prices are partly there: 'Try again' follows the phrase above the list, there is no second one under the footnote", () => {
    const trades = TRADED.trades!.map((one, i) => ({ ...one, usd: i < 3 ? null : 100 }));
    const out = view({ ...TRADED, trades, pricesMissing: 3 }, { tab: 'trades', onRetry: () => {} });
    expect(out).toMatch(/no price data came\.<\/p><div class="btns after"><button[^>]*>Try again</);
    expect(text(out).match(/Try again/g)).toHaveLength(1);
    expect(footnote(out)).toContain('3 trades were only partly checked because price data was missing.');
  });

  test('a found mistake is named larger than unchecked ones: its name is print-event, theirs are print-base, regular text', () => {
    const out = habits({ ...TRADED, trades: TRADED.trades!.map((one) => ({ ...one, checked: false })) }, 30);
    expect(out).toContain('<b class="print-event">FOMO</b>');
    expect(out).toContain('<dl class="unseen print-base"><div><dt>We could not fully check for:</dt>');
  });

  test("under the list of trades there is a single 'Check a trade' to /check; it is absent while the report is on its way", () => {
    const out = habits(TRADED, 30);
    expect(out.split(NEXT)).toHaveLength(2);
    expect(out).toContain(`</section>${NEXT}`);
    expect(out.indexOf(NEXT)).toBeGreaterThan(out.indexOf('aria-label="All trades"'));
    expect(habits({ ...TRADED, trades: [] }, 30).split(NEXT)).toHaveLength(2);
    expect(html(<Habits days={30} own />)).not.toContain('Check a trade');
  });

  test("prices are mentioned only in the footnote: 'Try again' is right under it and 'nothing found' is not said. Everything is checked: no button", () => {
    const tried = vi.fn();
    const retry = (part: Partial<WalletReport>) => elements(() => Habits({ report: { ...TRADED, ...part }, days: 30, own: false, onRetry: tried }))
      .filter(({ props }) => props.children === 'Try again');
    for (const diagnoses of [[], REPORT.diagnoses]) {
      const out = view({ ...TRADED, diagnoses, pricesMissing: 2 }, { tab: 'trades', onRetry: tried });
      expect(text(out)).not.toMatch(/nothing found/i);
      expect(text(out).match(/Try again/g)).toHaveLength(1);
      expect(out.indexOf('Try again')).toBeGreaterThan(out.indexOf('All trades'));
      expect(out).toMatch(/<p class="fine">In the last 30 days: every trade was fully checked\. Across all 90 days: 2 trades [^<]* price data was missing\.<\/p><div class="btns after"><button[^>]*>Try again</);
      const [button, ...more] = retry({ diagnoses, pricesMissing: 2 });
      expect(more).toEqual([]);
      tried.mockClear();
      button!.props.onClick!({} as never);
      expect(tried).toHaveBeenCalledOnce();
      expect(retry({ diagnoses })).toEqual([]);
    }
  });

  test('every name has its own explanation; while the report is on its way they are one sentence, so a found mistake pushes nothing down', () => {
    const all = ['Too big: A buy too large for its pool.', 'FOMO: A buy right after a fast price rise.',
      'Tilt: Buying again soon after selling at a loss.', 'Overpaid pool: Another pool of the pair charges less.'];
    const waiting = html(<Habits days={30} own />);
    expect(reason(waiting)).toBe('Your trades of the last 90 days, up to 300 transactions. We look for four mistakes: a buy too large for its pool, '
      + 'a buy right after a fast price rise, buying again soon after a loss, and a pool that charges more than another one.');
    expect(waiting).toMatch(/<\/h1><div class="print-lead" role="status">.*<\/div><\/div><\/div><\/section>$/);
    expect(means(habits({ ...TRADED, diagnoses: [] }, 30))).toEqual(all);
    // The drawing explains the found one, so it is not needed twice.
    expect(means(habits(TRADED, 30))).toEqual([all[0], all[2]]);
    for (const says of Object.values(MEANS)) expect(says.split(' ').length, says).toBeLessThanOrEqual(8);
  });

  test('the total is the sum of the same rounded amounts as in the rows', () => {
    const costs = (...all: number[]) => habits({
      ...TRADED, diagnoses: all.map((costUsd, i) => ({ ...REPORT.diagnoses[0]!, kind: 'thin_ice' as const, digest: digest(i + 1), costUsd })),
    }, 30);
    const out = costs(11.4, 7.4);   // without rounding it is 18.8, that is "$19"
    expect(mistakes(out)[0]!.trades.map((line) => line.match(/\$\d+/)![0])).toEqual(['$7', '$11']);
    expect(mistakes(out)[0]!.says).toMatch(/ \$18 lost$/);
    expect(text(out)).toContain('4 trades, $18 lost to mistakes');
    // Under a dollar the sum goes to the cent: the rows have "$0.40" and "$0.40".
    expect(text(costs(0.6, 0.6))).toContain('$1 lost to mistakes');
    expect(text(costs(0.404, 0.404))).toContain('$0.80 lost to mistakes');
    expect(text(costs(0.001, 0.001))).toContain('under $0.01 lost to mistakes');
    // A cost with cents is still an estimate, and the log says so.
    const estimate = { ...REPORT.diagnoses[1]!, costUsd: 12.4 };
    expect(journal(habits({ ...TRADED, diagnoses: [estimate] }, 30)).rows).toContain('2026-12-02 Bought DEAD Overpaid pool, estimate $900 $12 lost');
  });

  test('0 mistakes but prices were not found: it neither says no mistakes nor names $0', () => {
    const out = text(view({ ...EMPTY, pricesMissing: 3 }, { tab: 'trades' }));
    expect(out).toContain('Across all 90 days: 3 trades were only partly checked');
    expect(out).toContain('Its last 30 days not fully checked');
    expect(out).not.toMatch(/no mistakes|none found|mistakes cost|\$/i);
  });

  test('empty wallet: words instead of $0 and NaN', () => {
    const out = text(view(EMPTY));
    expect(out).toContain('This wallet nothing to sell No positions worth more than $1 found.');
    expect(out).toContain('LP positions, staking and lending are not counted.');
    expect(out).not.toMatch(/\$0|NaN|not checked|On paper/i);
    const trades = text(view(EMPTY, { tab: 'trades' }));
    expect(trades).toMatch(/no mistakes found in the analysed trades of the last 30 days\./i);
    expect(trades).not.toMatch(/not measured|\$/i);
  });

  test("only coins without a price: 'not checked', not 'nothing to sell'", () => {
    const out = view({ ...EMPTY, unpriced: REPORT.unpriced });
    expect(text(out)).toContain('This wallet not checked 1 coin not checked: no price or no exit quote right now.');
    expect(rows(out)).toEqual([['WHO 0x3::who::WHO', 'Not checked', 'Not checked', 'No price or no exit quote right now']]);
    expect(text(out)).not.toMatch(/\$0|NaN|nothing to sell/);
  });

  test("loading: the whole page is printed with empty lines for the answer, there are no amounts and no 'Not checked' yet", () => {
    const out = html(<Wallet address={ADDRESS} own={false} />);
    expect(text(out)).toContain('This wallet shows … reading the coins if it sells everything now. The rest only exists on the screen. not checked are not in these sums.');
    expect(rows(out)).toEqual(Array(5).fill(['', '', '', '']));
    expect(out).toContain('role="status"');
    expect(text(out)).not.toMatch(/\$|%|Not checked/);
    // Room for the longest sentence, so the table below stays where it is.
    expect(out).toContain('data-room="−50% if it sells everything now. The rest only exists on the screen. 100 coins not checked are not in these sums."');
    const trades = html(<Wallet address={ADDRESS} own tab="trades" />);
    expect(text(trades)).toContain('Your last 30 days reading the trades Your trades of the last 90 days, up to 300 transactions.');
    expect(trades).not.toMatch(/ti-mistake|"unseen/);
    expect(trades).toContain('aria-busy="true"');
    expect(text(trades)).not.toMatch(/\$|no mistakes|none found/i);
  });

  test('on a laptop the longest sentence is one line: another font that comes late does not move the table', () => {
    const room = html(<Wallet address={ADDRESS} own={false} />).match(/data-room="([^"]+)"/)![1]!;
    const [, from, share] = readFileSync('components/ink/screens.css', 'utf8').match(/^@container \(min-width: (\d+)px\) \{ \.in-hand \.print-lead \{ font-size: min\(22px, ([\d.]+)cqw\); \} \}$/m)!.map(Number) as [number, number, number];
    const ems = fontWidth('public/fonts/besley-400.ttf')(room) + 0.3;
    for (const width of [from, 1_195, 1_400]) expect(ems * Math.min(22, (share * width) / 100), `${width}px`).toBeLessThanOrEqual(width);
  });

  test('the source did not respond: no amounts and a retry', () => {
    const down = html(<Wallet address={ADDRESS} own={false} error={{ code: 'UPSTREAM_UNAVAILABLE', message: 'Sui timed out' }} />);
    expect(text(down)).toContain('This wallet not checked Sui timed out So we can’t say how much of it comes back.');
    expect(text(down)).toContain('Try again');
    expect(text(down)).not.toContain('$');
  });

  test('the trades fail after the sums: these stay, and in place of "Share" it says why there is no card, with a retry', () => {
    const error = { code: 'UPSTREAM_UNAVAILABLE' as const, message: 'Sui timed out' }, onRetry = vi.fn();
    const part = { address: ADDRESS, own: false, hand: REPORT, onRetry };
    const out = text(html(<Wallet {...part} error={error} />));
    expect(out).toContain('This wallet shows $5,300 $3,378 back');
    expect(out).toMatch(/The trades were not read, and the card to share needs them\. Sui timed out Try again$/);
    expect(out).not.toContain('Share');
    elements(() => Hand({ ...part, error })).find(({ props }) => props.children === 'Try again')!.props.onClick!({} as never);
    expect(onRetry).toHaveBeenCalledOnce();
    // The trades are still on their way: neither.
    expect(text(html(<Wallet {...part} />))).not.toMatch(/Share|Try again/);
    expect(text(html(<Wallet {...part} report={REPORT} />))).toMatch(/Share$/);
  });

  test("'Try again' reads the wallet again", () => {
    const onRetry = vi.fn();
    const error = { code: 'UPSTREAM_UNAVAILABLE' as const, message: 'Sui timed out' };
    elements(() => Wallet({ address: ADDRESS, own: false, error, onRetry })).find(({ props }) => props.children === 'Try again')!.props.onClick!({} as never);
    expect(onRetry).toHaveBeenCalledOnce();
  });

  test('/w: without a wallet there is a button and a field, while the connection is being restored it is loading, with a wallet it is shown at once', () => {
    Object.assign(wallet, { account: undefined, waiting: false });
    const none = html(<WalletHome />);
    expect(text(none)).toContain('In hand now needs your wallet Connect it to see how much of your money comes back, and what your mistakes cost.');
    expect(text(none)).toContain('Connect wallet Or paste a wallet address Check');
    // The Watching list is in the browser: it needs no wallet.
    expect(text(html(<WalletHome tab="watching" />))).toContain('Watching reading the list The list is kept only in this browser.');
    expect(text(html(<WalletHome tab="trades" />))).toContain('How it trades needs your wallet');
    const pattern = new RegExp(`^(?:${none.match(/pattern="([^"]*)"/)![1]})$`);
    expect([ADDRESS, ` ${ADDRESS} `, '0xa1', 'LOFI', `${ADDRESS}::a::A`].map((value) => pattern.test(value))).toEqual([true, true, false, false, false]);

    Object.assign(wallet, { waiting: true });
    expect(text(html(<WalletHome />))).toContain('Your wallet shows … reading the coins');
    expect(text(html(<WalletHome />))).not.toContain('needs your wallet');

    Object.assign(wallet, { account: ADDRESS, waiting: false });
    const mine = html(<WalletHome />);
    expect(text(mine)).toContain('Wallet 0xa1a1…a1a1 Your wallet shows … reading the coins');
    expect(mine).toContain('href="/w?tab=trades"');
  });

  test('/w from the server has both pages and CSS shows one of them; the list of watched coins needs no wallet, so there is one', () => {
    Object.assign(wallet, { account: undefined, waiting: false, served: true });
    for (const [tab, form] of [[undefined, 'Your wallet shows'], ['trades', 'Your last 30 days']] as const) {
      const [, none, own] = /^<div class="if-none">(.*)<\/div><div class="if-wallet">(.*)<\/div>$/s.exec(html(<WalletHome tab={tab} />))!;
      expect([text(none!).includes('needs your wallet'), text(none!).includes(form)]).toEqual([true, false]);
      expect([text(own!).includes('needs your wallet'), text(own!).includes(form)]).toEqual([false, true]);
    }
    const list = html(<WalletHome tab="watching" />);
    expect(list.match(/<h1/g)).toHaveLength(1);
    expect(list).not.toContain('if-none');
    wallet.served = false;
    expect(html(<WalletHome />)).not.toMatch(/if-none|<div class="if-wallet"/);
  });

  test('/w/<address>: yours only when exactly this one is connected', () => {
    const says = (account: string | undefined) => {
      Object.assign(wallet, { account, waiting: false });
      return text(html(<WalletScreen address={ADDRESS} />));
    };
    expect(says(undefined)).toContain('This wallet shows');
    expect(says(`0x${'b2'.repeat(32)}`)).toContain('This wallet shows');
    expect(says(ADDRESS.toUpperCase().replace('0X', '0x'))).toContain('Your wallet shows');
  });

  test('a symbol with markup is text', () => {
    const unpriced = [{ coinType: '0x4', symbol: '<img src=x>', amount: '1' }];
    expect(view({ ...EMPTY, unpriced })).not.toContain('<img');
  });
  test('a cost under a dollar has cents, not $0', () => {
    const priced = (costUsd: number) => habits({ ...REPORT, diagnoses: [{ ...REPORT.diagnoses[0]!, costUsd }] }, 30);
    expect(text(priced(0.375))).toContain('$0.38 lost to mistakes');
    expect(mistakes(priced(0.375))[0]!.says).toMatch(/ \$0\.38 lost$/);
    expect(mistakes(priced(0.375))[0]!.trades).toEqual(['2026-12-01 LOFI $0.38 lost']);
    expect(text(priced(0))).toContain('mistakes cost nothing');
    expect(mistakes(priced(0))[0]!.trades).toEqual(['2026-12-01 LOFI cost nothing']);
    expect(text(priced(0))).not.toContain('$');
  });
});

describe('an answer in parts', () => {
  const { positions, unpriced } = REPORT;
  const coins = positions.map(({ coinType, symbol, amount, paperUsd }) => ({ coinType, symbol, amount, paperUsd, volume24hUsd: 1_000 }));
  const sold = positions.map((position) => ({ ...position, volume24hUsd: 1_000 }));
  const hand: WalletHand = { address: ADDRESS, paperUsd: 5_300, handUsd: 3_378, positions: sold, unpriced, stamp: REPORT.stamp };
  const page = (answer: Answer, rest: Partial<ComponentProps<typeof Wallet>> = {}) => html(<Wallet address={ADDRESS} own={false} {...answer} {...rest} />);

  test('the coins: their names and both sums on paper are printed, what comes back is still awaited', () => {
    const out = page({ coins, unpriced });
    expect(text(out)).toContain('This wallet shows $5,300 reading the coins if it sells everything now. The rest only exists on the screen. 1 coin not checked is not in these sums.');
    expect(rows(out)).toEqual([
      ['LOFI 0x1::lofi::LOFI', '$4,000', '', ''], ['OK 0x5::ok::OK', '$200', '', ''], ['THIN 0x6::thin::THIN', '$100', '', ''], ['DEAD 0x2::dead::DEAD', '$1,000', '', ''],
      ['WHO 0x3::who::WHO', 'Not checked', 'Not checked', 'No price or no exit quote right now'],
    ]);
    expect(out).not.toMatch(/data-ink="strike"|Share/);
  });

  test('every quote fills in its own row, in any order', () => {
    const out = page({ coins, unpriced, positions: [sold[3]!, sold[1]!] });
    expect(rows(out).slice(0, 4).map((cells) => cells.slice(1))).toEqual([
      ['$4,000', '', ''], ['$200', '$198', `${CLOSE} Takes 4 days to sell`], ['$100', '', ''], ['$1,000', '$0', 'no exit market'],
    ]);
    expect(text(out)).not.toContain('back');
  });

  test('both sums do not wait for the trades; a coin without a quote keeps its row', () => {
    const out = page({ coins, unpriced, positions: sold, hand });
    expect(text(out)).toContain('This wallet shows $5,300 $3,378 back −36% if it sells everything now.');
    expect(text(out)).not.toContain('reading');
    expect(text(page({ coins, unpriced, hand }, { tab: 'trades' }))).toContain('reading the trades');

    const failed = page({ coins, unpriced, hand: { ...hand, paperUsd: 1_300, handUsd: 278, positions: sold.slice(1), unpriced: [...unpriced, coins[0]!] } });
    expect(text(failed)).toContain('This wallet shows $1,300 $278 back');
    expect(text(failed)).toContain('2 coins not checked are not in these sums.');
    expect(rows(failed)).toHaveLength(5);
    // Neither sum: the column adds up to $1,300, and the same report in one piece says the same.
    expect(rows(failed)[0]).toEqual(['LOFI 0x1::lofi::LOFI', 'Not checked', 'Not checked', 'No price or no exit quote right now']);
  });

  test('the trades failed: the amounts stay, and only the tab with the trades says that it was not checked', () => {
    const error = { code: 'UPSTREAM_UNAVAILABLE' as const, message: 'Sui timed out' };
    expect(text(page({ coins, unpriced, hand, error }))).toContain('This wallet shows $5,300 $3,378 back');
    expect(text(page({ coins, unpriced, hand, error }, { tab: 'trades' }))).toContain('This wallet not checked Sui timed out');
    expect(text(page({ coins, unpriced, positions: sold, error }))).toContain('This wallet not checked Sui timed out');
  });

  test('an older report in place of a failed one does not replace fresh amounts, unless it has more coins', () => {
    const old = { ...REPORT, handUsd: 3_000 };
    expect(text(page({ coins, unpriced, hand, report: old }))).toContain('$3,378 back');
    expect(text(page({ coins, unpriced, hand: { ...hand, handUsd: 278, positions: sold.slice(1) }, report: old }))).toContain('$3,000 back');
  });

  test('a row has room for the longest reason it can get, so the rows below do not move', () => {
    const room = (coin: Partial<PaperPosition>, own = false) =>
      /<td data-room="([^"]*)"/.exec(page({ coins: [{ ...coins[1]!, ...coin }] }, { own }))![1]!.split('\n');
    expect(room({})).toEqual(['Sells for 99% more than on paper', 'Takes 4 days to sell']);
    expect(room({ volume24hUsd: 1_000_000 })).toEqual(['Sells for 99% more than on paper']);
    expect(room({ supplyPct: 3.2 })).toEqual([MARKET, 'Takes 4 days to sell', 'Holds 3.2% of supply']);
    expect(room({ volume24hUsd: 100 }, true)).toEqual(['Your wallet is the market: your own sale drops the price by more than 50%', 'Takes 40 days to sell']);
  });

  const lines: WalletLine[] = [{ coins, unpriced }, { position: sold[1]! }, { position: sold[0]! }, { hand }, { report: REPORT }];
  /** Cut anywhere: in the middle of a line, and of a letter. */
  const stream = (said: WalletLine[], size = 7) => {
    const bytes = new TextEncoder().encode(said.map((line) => `${JSON.stringify(line)}\n`).join(''));
    return new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        for (let at = 0; at < bytes.length; at += size) controller.enqueue(bytes.slice(at, at + size));
        controller.close();
      },
    }), { headers: { 'content-type': 'application/x-ndjson' } });
  };
  /** What the screen has after every part. */
  const read = async (request: typeof fetch, address = '0xa1') => {
    const seen: Answer[] = [];
    await loadWallet(address, (next) => seen.push(next(seen.at(-1) ?? {})), request);
    return seen;
  };

  test('loadWallet: the address in the request, a report in one piece, an API error and a network failure', async () => {
    let url = '';
    const answer = (status: number, body: unknown): typeof fetch => async (input) => {
      url = String(input);
      return Response.json(body, { status });
    };
    expect(await read(answer(200, REPORT), '0xa1&x')).toEqual([{ report: REPORT }]);
    expect(url).toBe('/api/wallet?address=0xa1%26x&live=1');
    const error = { code: 'RATE_LIMITED', message: 'Slow down' };
    expect(await read(answer(429, { error }))).toEqual([{ error }]);
    const down: typeof fetch = async () => { throw new Error('offline'); };
    expect((await read(down))[0]!.error?.code).toBe('UPSTREAM_UNAVAILABLE');
  });

  test('loadWallet: lines are read as they come, wherever the network cuts them', async () => {
    const named: WalletLine[] = [{ coins: [{ ...coins[0]!, symbol: 'ЁЖ🦔' }], unpriced }, ...lines.slice(1)];
    for (const size of [1, 7, 100_000]) {
      const seen = await read(async () => stream(named, size));
      expect(seen.map((sofar) => Object.keys(sofar).at(-1))).toEqual(['unpriced', 'positions', 'positions', 'hand', 'report']);
      expect(seen[2]).toEqual({ coins: [{ ...coins[0], symbol: 'ЁЖ🦔' }], unpriced, positions: [sold[1], sold[0]] });
      expect(seen.at(-1)).toMatchObject({ hand, report: REPORT });
    }
  });

  test('loadWallet: a failure midway keeps the parts, whether the server names it or the connection breaks', async () => {
    const error = { code: 'UPSTREAM_UNAVAILABLE' as const, message: 'Data source is unavailable' };
    expect((await read(async () => stream([...lines.slice(0, 4), { error }]))).at(-1)).toMatchObject({ hand, error });
    const cut = (await read(async () => stream(lines.slice(0, 2)))).at(-1)!;
    expect(cut).toMatchObject({ coins, positions: [sold[1]], error: { code: 'UPSTREAM_UNAVAILABLE' } });
    expect(cut.report).toBeUndefined();
  });
});
