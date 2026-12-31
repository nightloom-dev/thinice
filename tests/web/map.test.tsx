import { readFileSync } from 'node:fs';
import type { ComponentProps, ReactElement } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { MapView } from '../../components/map';
import { ScenarioList } from '../../components/ink/lists.tsx';
import { LINK_NOTE } from '../../components/facts/links.ts';
import { short } from '../../components/facts/parts.tsx';
import { usd, usdSmall } from '../../components/ink/pen.ts';
import { WalletMap } from '../../components/ink/wallets.tsx';
import { exitOf } from '../../components/safe.ts';
import { model, type ScreenState, toTokens } from '../../components/token-screen/model';
import { events } from '../../components/token-screen/scenario.ts';
import { queueUsd, sell } from '../../lib/curve.ts';
import { curve, LOFI, token } from '../../e2e/mocks';
import type { Check, Cluster, ClusterReport } from '../../src/contracts';
import { elements } from './elements';
import { fontWidth } from './font';
import { SOURCE_LABEL, text } from './text.ts';

const network = vi.fn();
beforeEach(() => {
  vi.stubGlobal('fetch', network);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  expect(network).not.toHaveBeenCalled();             // the map computes by itself
  expect(console.error).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const wallet = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => wallet(from + i));
const coins = (n: number) => `${n}000000000`;         // decimals = 9
const status = (is: Check['status'], detail: string): Check => ({ id: 'clusters', status: is, title: 'Linked wallets', detail, source: 'Sui GraphQL' });
const LINKED: Cluster = {
  id: 'linked-1', kind: 'linked', wallets: range(1, 4), tokens: coins(4_000_000), supplyPct: 6.7, netChange24h: `-${coins(1_500)}`, valueUsd: null,
  links: [2, 3, 4].map((n) => ({ from: wallet(1), to: wallet(n), type: n === 4 ? 'transfer' as const : 'funding' as const })),
};
const CREATOR: Cluster = { ...LINKED, id: 'creator-2', kind: 'creator', wallets: range(20, 2), tokens: coins(1_000_000), supplyPct: 1.7, netChange24h: '0', links: [{ from: wallet(20), to: wallet(21), type: 'transfer' }] };
const OUTSIDE = { address: wallet(9), tokens: coins(2_000_000), supplyPct: 2 };
const report = (part: Partial<ClusterReport> = {}): ClusterReport => ({
  check: status('warn', 'One group holds 6.7% of supply'), clusters: [LINKED], largestHolder: null, analysedWallets: 100,
  stamp: { source: 'Sui GraphQL', at: '2026-12-22T12:00:00Z' }, ...part,
});
const three = report({ clusters: [LINKED, CREATOR], largestHolder: OUTSIDE });

/**
 * A screen with presses: `onSold` changes what the next render uses. It starts with "Nobody"; `null` means the map
 * has just opened.
 */
function screen(clusters: ClusterReport | ScreenState['clusters'] = report(), part: Partial<ScreenState> = {}, sold: ReadonlySet<string> | null = new Set()) {
  const state: ScreenState = {
    // wider is the same response: the fixture grid does not cover all sellers at once, and the screen would wait for
    // a second curve.
    token: { data: token() }, curve: { data: curve }, wider: { data: curve }, clusters: 'check' in clusters ? { data: clusters } : clusters, amountUsd: 1_000, ...part,
  };
  const onRetry = vi.fn();
  const props = () => ({ coinType: LOFI, state, sold, onSold: (next: ReadonlySet<string>) => { sold = next; }, onRetry });
  const find = <P,>(type: unknown) => elements(() => MapView(props())).filter((node) => node.type === type) as unknown as ReactElement<P>[];
  const markup = () => html(<MapView {...props()} />);
  return {
    state, onRetry, markup,
    seen: () => text(markup().replaceAll('\u00a0', ' ')),
    phrase: () => text(markup().match(/<div class="ti-verdict">.*?<\/h1>/)![0]),
    tap: (address: string) => find<ComponentProps<typeof WalletMap>>(WalletMap)[0]!.props.onPress!(address),
    row: (id: string) => find<ComponentProps<typeof ScenarioList>>(ScenarioList)[0]!.props.onChange(id),
    button: (name: string) => elements(() => MapView(props())).find(({ props: p }) => p.children === name && p.onClick)!.props.onClick!({} as never),
  };
}
const opened = (clusters?: ClusterReport | ScreenState['clusters'], part?: Partial<ScreenState>) => screen(clusters, part, null);
const after = (tokens: number) => `${usd(queueUsd(curve, 1_000, tokens)!)} back`;

describe('the map opened', () => {
  test('on the narrowest phones "wallets sell first," is one line: the headline is as high as while the wallets are looked for', () => {
    const [screens, system, tokens] = ['screens', 'system', 'tokens'].map((file) => readFileSync(`components/ink/${file}.css`, 'utf8')) as [string, string, string];
    const [, upTo, share] = screens.match(/^@container \(max-width: (\d+)px\) \{ :is\(\.in-hand, \.holders\) \.ti-long\.print-headline \{ --h: ([\d.]+)cqw; \} \}$/m)!.map(Number) as [number, number, number];
    const [, least, usual] = system.match(/^\.ti-long\.print-headline \{ --h: clamp\((\d+)px, ([\d.]+)cqw, \d+px\); \}$/m)!.map(Number) as [number, number, number];
    const line = 'wallets sell first,', tight = Number(tokens.match(/^\.print-headline \{.* letter-spacing: -([\d.]+)em;/m)![1]);
    const ems = fontWidth('public/fonts/besley-800.ttf')(line) - tight * line.length;
    for (let width = 240; width <= 420; width++) expect((ems * (width <= upTo ? share * width : Math.max(least * 100, usual * width))) / 100, `${width}px`).toBeLessThanOrEqual(width);
  });

  test('the largest linked group is crossed out: the amount and the row are the same as for the outcome the token screen opens with', () => {
    const map = opened(report({ clusters: [LINKED, { ...LINKED, id: 'linked-3', wallets: range(30, 3), tokens: coins(1_000_000), supplyPct: 1.7 }, CREATOR] }));
    const outcome = model(map.state).outcomes.find(({ id }) => id === 'linked')!;
    expect(map.phrase()).toBe(`4 linked wallets sell first, ${usd(outcome.usd!)} back`);
    expect(map.markup()).toMatch(/aria-pressed="true"><span>4 linked wallets</);
    expect(map.markup().match(/aria-pressed="true"/g)).toHaveLength(1 + LINKED.wallets.length);
    expect(map.markup().match(/data-ink="strike"/g)).toHaveLength(LINKED.wallets.length);
  });

  test("presses start from it: put one wallet back, 'Nobody', press the row again", () => {
    const map = opened(three);
    map.tap(wallet(4));
    expect(map.phrase()).toBe(`3 of 4 linked wallets sell first, ${after(3_000_000)}`);
    const none = opened(three);
    none.button('Nobody');
    expect(none.phrase()).toBe(`You sell first, ${after(0)}`);
    expect(none.markup()).not.toMatch(/aria-pressed="true"|data-ink="strike"/);
    const again = opened(three);
    again.row('linked-1');
    expect(again.phrase()).toBe(`You sell first, ${after(0)}`);
  });

  test("the check failed, the group's coins are sold, there is no linked group, or selling is impossible: nobody is crossed out", () => {
    const failed = { error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Data source is unavailable' } } as const;
    const t = token();
    const stuck = { token: { data: { ...t, sellable: { ...t.sellable, status: 'danger' as const, detail: 'A test sale failed' } } } };
    for (const map of [
      opened(failed), opened(report({ check: status('unknown', 'Started on a launchpad'), clusters: [] })),
      opened(report({ clusters: [{ ...LINKED, tokens: '0', supplyPct: 0 }], largestHolder: OUTSIDE })),
      opened(report({ clusters: [CREATOR] })), opened(three, stuck),
    ]) {
      expect(map.markup()).not.toMatch(/aria-pressed="true"|data-ink="strike"/);
      expect(map.phrase()).not.toMatch(/linked wallets sell/);
    }
  });

  test('not everyone was checked but a group was found: it is crossed out, as on the token screen', () => {
    // The texts are the ones lib/clusters.ts writes.
    const scope = 'Checked 62 early buyers; transfers are searched in each wallet&#x27;s first 20 transactions.';
    const why = '2 wallets could not be checked, and we could not read 1 transaction, so some links may be missing.';
    const partial = (start: string, clusters: Cluster[]) => opened(report({ check: status('unknown', `${start}${why} ${scope.replace('&#x27;', "'")}`), clusters }));
    const map = partial('At least 6.7% is held by linked wallets. ', [LINKED]);
    expect(map.phrase()).toBe(`4 linked wallets sell first, ${after(4_000_000)}`);
    // The reason is open, the share from an incomplete check is not repeated, and the heading is followed only by how
    // the search was done.
    expect(map.seen()).toContain(`The check is not complete. ${why} How we link wallets ${scope} LOFI:`);
    expect(map.seen()).not.toMatch(/Not checked|At least/);
    // The found ones already sold everything: the same words, once; no linked ones found: "Not checked".
    const start = 'The check is not complete: ';
    expect(partial(start, [{ ...LINKED, tokens: '0', supplyPct: 0 }, CREATOR]).seen()).toContain(`nothing now. The check is not complete. ${why} How we link wallets ${scope}`);
    expect(partial(start, [CREATOR]).seen()).toContain(`Not checked. ${start}${why} How we link wallets ${scope}`);
  });
});

describe('pressing a wallet', () => {
  test('changes the amount offline: a part of the group is split equally, the whole group equals the ready outcome', () => {
    const map = screen();
    expect(map.phrase()).toBe(`You sell first, ${after(0)}`);
    map.tap(wallet(2));
    expect(map.phrase()).toBe(`1 of 4 linked wallets sells first, ${after(1_000_000)}`);
    expect(map.markup()).toContain('aria-pressed="true" aria-label="0x0000…0002, one of 4 wallets that hold 6.7% together. Sells before you"');
    for (const address of [wallet(1), wallet(3)]) map.tap(address);
    expect(map.phrase()).toBe(`3 of 4 linked wallets sell first, ${after(3_000_000)}`);
    map.tap(wallet(4));
    const ready = model(map.state).outcomes.find((o) => o.id === 'linked')!;
    expect(map.phrase()).toBe(`4 linked wallets sell first, ${usd(ready.usd!)} back`);
    expect(ready.usd).toBe(queueUsd(curve, 1_000, toTokens(LINKED.tokens, 9)));
    map.tap(wallet(4));
    expect(map.phrase()).toContain('3 of 4');
  });

  test('the share of the largest one is known: it sells its own coins, the others split the remainder equally', () => {
    const map = screen(report({ largestHolder: { address: wallet(3), tokens: coins(2_500_000), supplyPct: 4.2 } }));
    map.tap(wallet(3));
    expect(map.phrase()).toContain(after(2_500_000));
    map.tap(wallet(1));
    expect(map.phrase()).toContain(after(3_000_000));
    map.tap(wallet(3));
    expect(map.phrase()).toContain(after(500_000));
    expect(map.seen()).toContain('Largest among analysed wallets: 0x0000…0003 holds 4.2% of supply.');
  });

  test("the list, 'All linked wallets' and 'Nobody'", () => {
    const map = screen(three);
    map.button('All linked wallets');
    expect(map.phrase()).toBe(`4 linked wallets sell first, ${after(4_000_000)}`);
    map.row('all');
    expect(map.phrase()).toBe(`7 wallets sell first, ${usd(model(map.state).outcomes.find((o) => o.id === 'all')!.usd!)} back`);
    expect(map.markup()).toMatch(/aria-pressed="true"><span>All big sellers</);
    map.row('all');
    expect(map.phrase()).toContain('You sell first');
    map.row('creator-2');
    expect(map.phrase()).toBe(`The creator’s 2 wallets sell first, ${after(1_000_000)}`);
    map.row('holder');
    expect(map.phrase()).toBe(`1 wallet sells first, ${after(2_000_000)}`);
    const scanned = screen(report({ largestHolder: { ...OUTSIDE, scannedAt: '2026-12-22T11:00:00Z' } }));
    scanned.row('holder');
    expect(scanned.phrase()).toBe(`The largest holder sells first, ${after(2_000_000)}`);
    expect(scanned.seen()).toContain('Largest holder: 0x0000…0009 holds 2% of supply. Addresses (1)');
    expect(scanned.seen()).not.toMatch(SOURCE_LABEL);
    map.button('Nobody');
    expect(map.phrase()).toBe(`You sell first, ${after(0)}`);
    expect(map.markup()).not.toContain('aria-pressed="true"');
  });

  test('creator group: whose it is and how many wallets it has, in the same words as on the token screen', () => {
    const named = (wallets: string[]) => {
      const data = report({ clusters: [LINKED, { ...CREATOR, wallets }] });
      const { title, pen } = events({ report: data }).find(({ id }) => id === CREATOR.id)!;
      const map = screen(data);
      return { title, pen, map, markup: map.markup() };
    };
    const ten = named(range(20, 10));
    expect(ten).toMatchObject({ title: 'The creator’s 10 wallets sell', pen: 'the creator’s 10 wallets' });
    expect(ten.markup).toContain('<span>The creator’s 10 wallets</span>');
    expect(ten.markup).toContain('aria-label="The creator’s 10 wallets"');
    expect(text(ten.markup)).toContain('the creator’s 10 wallets 1.7% of supply');
    expect(text(ten.markup)).toContain('What links the creator’s 10 wallets They sent this coin to each other');
    ten.map.tap(wallet(20));
    expect(ten.map.phrase()).toMatch(/^1 of the creator’s 10 wallets sells first, /);
    ten.map.tap(wallet(21));
    expect(ten.map.phrase()).toMatch(/^2 of the creator’s 10 wallets sell first, /);

    const one = named([wallet(20)]);
    expect(one).toMatchObject({ title: 'The creator sells', pen: 'the creator' });
    expect(one.markup).toContain('<span>The creator</span>');
    one.map.tap(wallet(20));
    expect(one.map.phrase()).toMatch(/^The creator sells first, /);
  });

  test('the buttons above the map are labelled and the group has the same name; when there is nobody to sell there are none', () => {
    expect(screen(three).markup()).toMatch(
      /role="group" aria-labelledby="cross-out"><p id="cross-out"[^>]*>Cross out:<\/p><button[^>]*>All linked wallets<\/button><button[^>]*>Nobody<\/button><\/div>/);
    expect(screen(report({ clusters: [CREATOR] })).seen()).toMatch(/Cross out: Nobody/);
    expect(screen(report({ clusters: [] })).seen()).not.toContain('Cross out');
  });

  test('under the amount: the loss, the condition and break-even', () => {
    const map = screen();
    map.button('All linked wallets');
    const back = queueUsd(curve, 1_000, 4_000_000)!;
    expect(map.seen()).toContain(`−${Math.round(100 - back / 10)}% of your $1,000 in LOFI if price returns to where it was before you bought and they sell before you. To break even, the price has to rise ${Math.round((1_000 / back - 1) * 100)}%`);
  });
});

describe('bound beyond the curve grid', () => {
  /**
   * 17.4M together with the buy is still on the grid, beyond that it is "under $637". More sold means no more
   * comes back.
   */
  const EDGE = 17_400_000;
  const edge = queueUsd(curve, 1_000, EDGE)!;
  const limit = Math.ceil(edge);
  const rows = (map: ReturnType<typeof screen>) => Object.fromEntries(
    [...map.markup().matchAll(/<button[^>]*aria-pressed="(?:true|false)"[^>]*><span>(.*?)<\/span>(.*?)<\/button>/g)].map(([, name, rest]) => [name, text(rest!)]));

  test('linked ones give an exact amount, all give a bound not above it: both in the row and in the phrase', () => {
    const map = opened(report({ clusters: [{ ...LINKED, tokens: coins(EDGE) }, CREATOR], largestHolder: OUTSIDE }));
    expect(exitOf(curve, 1_000, EDGE + 3_000_000, 120_000)).toMatchObject({ usd: 637, atMost: true });
    expect(limit).toBeLessThan(637);
    expect(map.phrase()).toBe(`4 linked wallets sell first, ${usd(edge)} back`);
    expect(rows(map)).toMatchObject({ '4 linked wallets': usd(edge), 'All big sellers': `under ${usd(limit)}` });
    map.row('all');
    expect(map.phrase()).toBe(`7 wallets sell first, under ${usd(limit)} back`);
    expect(rows(map)).toMatchObject({ '4 linked wallets': usd(edge), 'All big sellers': `under ${usd(limit)}` });
  });

  test('the creator holds more than the linked ones: the bound is not above the amount behind the creator', () => {
    const map = opened(report({ clusters: [{ ...CREATOR, tokens: coins(EDGE) }, LINKED] }));
    expect(rows(map)).toMatchObject({ 'The creator’s 2 wallets': usd(edge), 'All big sellers': `under ${usd(limit)}` });
    map.row('all');
    expect(map.phrase()).toBe(`6 wallets sell first, under ${usd(limit)} back`);
  });

  test('a part of the group is crossed out: the bound behind the whole group is not above the amount in the phrase', () => {
    const map = opened(report({ clusters: [{ ...LINKED, tokens: coins((EDGE * 4) / 3) }] }));
    expect(map.phrase()).toBe('4 linked wallets sell first, under $637 back');
    map.tap(wallet(4));
    expect(map.phrase()).toBe(`3 of 4 linked wallets sell first, ${usd(edge)} back`);
    expect(rows(map)).toEqual({ '4 linked wallets': `under ${usd(limit)}` });
  });

  test('a smaller sale gets no bound: the exact amounts stay the same', () => {
    const map = opened(report({ clusters: [{ ...LINKED, tokens: coins(EDGE) }, CREATOR], largestHolder: OUTSIDE }));
    const exact = (tokens: number) => usd(queueUsd(curve, 1_000, tokens)!);
    expect(rows(map)).toMatchObject({ 'The creator’s 2 wallets': exact(1_000_000), 'Largest among analysed': exact(2_000_000) });
  });
});

test('the coin name is unknown: the reason simply does not have it', () => {
  const t = token();
  const seen = screen(report(), { token: { data: { ...t, rights: { ...t.rights, token: { ...t.rights.token, symbol: '' } } } } }).seen();
  expect(seen).toMatch(/of your \$1,000 if price returns/);
});

test("'Check the trade' appears once, right under the map and before the lists", () => {
  const markup = screen(three).markup();
  expect(markup.split('Check the trade')).toHaveLength(2);
  const order = ['class="map-foot"', 'Check the trade', 'What links 4 wallets'].map((part) => markup.indexOf(part));
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(order[0]).toBeGreaterThan(0);
});

describe('why, and what now', () => {
  test('what links them is shown for any links; the owner is not named, and it says once that a link does not prove one', () => {
    const seen = screen(three).seen();
    expect(seen).toContain('What links 4 wallets Funded from the same source They sent this coin to each other');
    expect(seen).toContain('What links the creator’s 2 wallets They sent this coin to each other');
    expect(seen).toContain('What we know about the largest among analysed wallets Not in any linked group we found');
    const weak = { ...LINKED, links: [{ from: wallet(1), to: wallet(2), type: 'size' as const }] };
    expect(screen(report({ clusters: [weak] })).seen()).toContain('What links 4 wallets Bought almost equal amounts');
    for (const one of [three, report(), report({ clusters: [weak] }), report({ clusters: [CREATOR] })]) {
      expect(screen(one).seen().split(LINK_NOTE)).toHaveLength(2);
      expect(screen(one).seen().replace(LINK_NOTE, '')).not.toMatch(/owner/i);
    }
  });

  test('what they are doing: the share, both values with captions and the daily change', () => {
    expect(screen().seen()).toMatch(/What 4 linked wallets are doing now Still hold 6\.7% of supply On paper \$[\d.]+[KM]? If sold at once \$[\d,]+ Change Hold 1\.5K fewer tokens than a day ago \(under 0\.01% of supply\)/);
  });

  test("the heading says whose table it is: the same name as the seller's, a different one for each", () => {
    const heads = (one: ClusterReport) => [...screen(one).markup().matchAll(/<h3[^>]*>(What [^<]* doing now)<\/h3>/g)].map(([, head]) => head);
    expect(heads(three)).toEqual(['What 4 linked wallets are doing now', 'What the creator’s 2 wallets are doing now', 'What the largest among analysed wallets is doing now']);
    const twin = { ...LINKED, id: 'linked-3', wallets: range(30, 4) };
    const alone = { ...CREATOR, wallets: CREATOR.wallets.slice(0, 1), links: [] };
    expect(heads(report({ clusters: [LINKED, twin, alone], largestHolder: { ...OUTSIDE, scannedAt: '2026-12-22T11:00:00Z' } }))).toEqual([
      'What 4 linked wallets (group 1) are doing now', 'What 4 linked wallets (group 2) are doing now', 'What the creator is doing now', 'What the largest holder is doing now',
    ]);
  });

  test("on paper it is the same amount as on the token screen, all at once it follows the curve; no price: 'Not checked'", () => {
    const map = screen(three);
    const sums = (markup: string) => [...markup.matchAll(/<span>(?:On paper|If sold at once)<\/span><b>(.*?)<\/b>/g)].map((m) => m[1]);
    const { groupPaperUsd, paperUsd } = model(map.state);
    const tokens = [4_000_000, 1_000_000, 2_000_000];
    expect(groupPaperUsd).toBe(paperUsd(tokens[0]!));
    expect(sums(map.markup())).toEqual(tokens.flatMap((n) => [short(paperUsd(n)!), usdSmall(sell(curve, n)!)]));
    const t = token();
    const blind = screen(three, { token: { data: { ...t, rights: { ...t.rights, token: { ...t.rights.token, decimals: null } } } } });
    expect(sums(blind.markup())).toEqual(Array(6).fill('Not checked'));
  });

  test("how links are searched is under 'How we link wallets'; why something was not checked is visible at once; while waiting there is nothing to expand", () => {
    const method = 'Same funding source. Coins sent to each other';
    const parts = (is: Check['status'], detail: string) => {
      const [open, folded] = screen(report({ check: status(is, detail) })).markup().split('<summary>How we link wallets</summary>');
      return [text(open!), folded && text(folded.split('</details>')[0]!)];
    };
    const [open, folded] = parts('warn', method);
    expect(open).not.toContain('funding');
    expect(folded).toBe(`${method}.`);
    const [why, rest] = parts('unknown', `Some wallets were not checked. ${method}`);
    expect(why).toContain('The check is not complete. Some wallets were not checked.');
    expect(rest).toBe(`${method}.`);
    expect(parts('unknown', 'Some wallets were not checked')[1]).toBeUndefined();
    expect(screen({}).markup()).not.toContain('How we link wallets');
  });

  test("the caveat about the day appears once, under the last group; under 'How we link wallets' there is only the method, without shares", () => {
    const scope = "Checked 62 early buyers; transfers are searched in each wallet's first 20 transactions.";
    const day = 'The 24-hour change may be incomplete for 3 wallets';
    const seen = (is: Check['status'], detail: string, part: Partial<ClusterReport> = {}) => screen(report({ check: status(is, detail), ...part })).seen().replaceAll('&#x27;', "'");
    const held = '6.7% of the supply is held by linked wallets.';
    const one = seen('warn', `${held} ${scope} ${day}.`);
    expect(one).toContain(`under 0.01% of supply) ${day}. ${LINK_NOTE} How we link wallets ${scope} LOFI:`);
    expect(one).not.toContain('is held by linked wallets');
    // The phrase is in the middle with the creator's share next to it: only what the groups do not say remains.
    const creator = 'The creator is not identified, so there is no creator group.';
    const many = seen('ok', `${held} ${scope} The creator and the wallets it sent coins to hold 1.7%. ${day}. ${creator}`, { clusters: three.clusters, largestHolder: OUTSIDE });
    expect(many.split('24-hour')).toHaveLength(2);
    // A holder outside the groups is below: it has no daily change.
    expect(many).toMatch(new RegExp(`What the creator’s 2 wallets are doing now .*${day} across all groups\\. ${LINK_NOTE} What we know about the largest among analysed wallets`));
    expect(many).toContain(`How we link wallets ${scope} ${creator} LOFI:`);
    // The check is not finished: the caveat is in the same place and the reason is still open.
    const partial = seen('unknown', `The check is not complete: 2 wallets could not be checked. ${scope} The creator and the wallets it sent coins to hold 1.7%. ${day}.`);
    expect(partial).toContain(`under 0.01% of supply) ${day}. ${LINK_NOTE} The check is not complete. 2 wallets could not be checked. How we link wallets ${scope} LOFI:`);
    expect(seen('warn', `${held} ${scope}`)).not.toContain('24-hour');
  });

  test('the daily change is in coins and as a share of supply; what is unknown is not written', () => {
    const change = (netChange24h: string, rights: object = {}, wallets = LINKED.wallets) => {
      const t = token();
      const data = { ...t, rights: { ...t.rights, token: { ...t.rights.token, ...rights } } };
      return screen(report({ clusters: [{ ...LINKED, wallets, netChange24h }] }), { token: { data } }).markup().match(/<span>Change<\/span><b>(.*?)<\/b>/)![1];
    };
    const sold = `-${coins(300_000)}`;
    expect(change(sold)).toBe('Hold 300K fewer tokens than a day ago (0.03% of supply)');
    expect(change(sold, {}, [wallet(1)])).toBe('Holds 300K fewer tokens than a day ago (0.03% of supply)');
    expect(change(coins(20_000_000))).toBe('Hold 20M more tokens than a day ago (2% of supply)');
    expect(change('0')).toBe('Hold as many as a day ago');
    expect(change(sold, { supply: null })).toBe('Hold 300K fewer tokens than a day ago');
    expect(change(sold, { supply: '0' })).toBe('Hold 300K fewer tokens than a day ago');
    expect(change(sold, { decimals: null })).toBe('Hold fewer than a day ago (0.03% of supply)');
    expect(change(sold, { decimals: null, supply: null })).toBe('Hold fewer than a day ago, amount unknown');
    expect(screen(report({ clusters: [], largestHolder: OUTSIDE })).seen()).toContain(' Change Not checked ');
  });

  test('the group share is the same in the caption and below, and is not repeated from the check text', () => {
    const detail = '0.01% of the supply is held by linked wallets. 5 wallets checked';
    const map = screen(report({ check: status('warn', detail), clusters: [{ ...LINKED, supplyPct: 0.0131 }] }));
    expect(map.seen()).toContain('How we link wallets 5 wallets checked.');
    expect(map.seen()).not.toContain('is held by linked wallets');
    expect(map.seen()).toContain('Still hold 0.01% of supply');
    expect(map.markup()).toContain('circled as one group, 0.01% of supply');
    expect(map.markup()).not.toContain('0.0131');
  });

  test('the explorer only for real addresses', () => {
    const fake = 'javascript:alert(1)';
    const markup = screen(report({ clusters: [{ ...LINKED, wallets: [wallet(1), wallet(2), fake] }] })).markup();
    expect([...markup.matchAll(/href="([^"]*account[^"]*)"/g)].map((m) => m[1])).toEqual([1, 2].map((n) => `https://suiscan.xyz/mainnet/account/${wallet(n)}`));
    expect(markup).not.toContain('href="javascript');
    expect(text(markup)).toContain('Addresses (3)');
  });

  test('the map is described in words, the way back keeps the same amount', () => {
    const markup = screen(three).markup();
    expect(markup).toContain('role="toolbar" aria-label="4 linked wallets circled as one group, 6.7% of supply"');
    expect(markup).toContain('role="toolbar" aria-label="1 wallet, 2% of supply"');
    expect(text(markup)).toContain('the creator’s 2 wallets 1.7% of supply');
    expect(markup).toContain(`href="/t/${encodeURIComponent(LOFI)}?amount=1000"`);
    // The coin type is short, as everywhere; the full one is in the tooltip and in the link.
    expect(text(markup)).toMatch(/LOFI: 0x\w{4}…\w{4}::LOFI::LOFI/);
    expect(text(markup)).not.toContain(LOFI);
    expect(markup).toContain(`title="${LOFI}"`);
  });
});

describe('no data or little of it', () => {
  const NONE = report({ check: status('ok', 'No groups'), clusters: [] });

  test("no groups: 'no links found' with the number checked and the amount, the holder can be pressed", () => {
    const map = screen(NONE);
    expect(map.phrase()).toBe('100 wallets checked, no links found');
    expect(map.seen()).toContain(`${after(0).replace(' back', '')} comes back, −`);
    expect(map.seen()).toContain('No groups');           // what exactly was checked
    expect(map.seen()).not.toMatch(/If they sell before you|All linked wallets/);
    const holder = screen({ ...NONE, largestHolder: OUTSIDE });
    expect(holder.phrase()).toBe('100 wallets checked, no links found');
    holder.tap(OUTSIDE.address);
    expect(holder.phrase()).toContain(after(2_000_000));
  });

  test('a group that sold everything is not a seller but is named', () => {
    const map = screen(report({ clusters: [LINKED, { ...LINKED, id: 'linked-3', wallets: range(30, 3), tokens: '0', supplyPct: 0 }] }));
    expect(map.seen()).toContain('1 group holds nothing now.');
    expect(map.seen()).not.toContain('All big sellers');
  });

  test("the source failed or the check did not pass: 'not checked', a reason and a retry", () => {
    const failed = { error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Data source is unavailable' } } as const;
    const unknown = report({ check: status('unknown', 'Started on a launchpad'), clusters: [], analysedWallets: 0 });
    for (const [map, why] of [[screen(failed), failed.error.message], [screen(unknown), 'Started on a launchpad'], [screen(three, { curve: failed, wider: undefined }), failed.error.message]] as const) {
      expect(map.phrase()).toContain('not checked');
      expect(map.seen()).toContain(why);
      expect(map.seen()).not.toMatch(/no links found|\$[\d,]+ back/);
      map.button('Try again');
      expect(map.onRetry).toHaveBeenCalledOnce();
    }
  });

  test("waiting is not an answer: no amounts and no 'no links found'", () => {
    for (const map of [screen({}), screen(three, { curve: {}, wider: undefined }), screen(three, { wider: undefined }), screen(three, { token: {} })]) {
      expect(map.markup()).toContain('ti-busy');
      expect(map.seen()).not.toMatch(/no links found|not checked|\d back/i);
      expect(map.markup().match(/class="[^"]*ti-progress/g)).toHaveLength(1);
    }
  });

  test('the wallets are on their way: the list has its place and empty rows, and nothing is there that the map would push down', () => {
    const rows = (map: ReturnType<typeof screen>) => map.markup().match(/<button[^>]*class="ti-scenario.*?<\/button>|<div class="ti-scenario.*?<\/div>/g) ?? [];
    const waiting = screen({});
    expect(waiting.phrase()).toBe('Checking the wallets, looking for links between them');
    expect(waiting.seen()).toContain('If they sell before you');
    expect(waiting.markup()).toContain('class="outs" aria-busy="true"');
    expect(rows(waiting)).toHaveLength(3);
    for (const row of rows(waiting)) expect(text(row.replaceAll('\u00a0', ' '))).toBe('');
    expect(waiting.seen()).not.toMatch(/Check the trade|Cross out|LOFI:/);
    // The wallets are known, the amounts are not: their names and the place of each amount.
    const counting = screen(three, { curve: {}, wider: undefined });
    expect(counting.phrase()).toBe('You sell first, counting what comes back');
    expect(rows(counting)).toHaveLength(4);
    expect(counting.markup()).not.toContain('aria-busy');
    expect(counting.seen()).toContain('Check the trade');
    // The source failed: the empty rows go away with the line.
    const failed = screen({ error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Data source is unavailable' } });
    expect([rows(failed), failed.markup().includes('class="outs"')]).toEqual([[], false]);
  });

  test('selling is impossible: no amounts anywhere, who holds is visible', () => {
    const t = token();
    const map = screen(three, { token: { data: { ...t, sellable: { ...t.sellable, status: 'danger', detail: 'A test sale failed' } } } });
    expect(map.phrase()).toBe('Whoever sells first, no way out');
    expect(map.seen()).toContain('A test sale failed');
    expect(map.seen()).toContain('What links 4 wallets');
    expect(map.seen()).not.toMatch(/\$\d|If they sell before you|Press a wallet/);
    expect(map.markup()).toContain('role="img" aria-label="4 linked wallets circled as one group, 6.7% of supply"');
    expect(map.markup()).not.toContain('w-dot');
  });

  test('without decimals pressed coins cannot be computed, without presses there is an amount', () => {
    const t = token();
    const map = screen(three, { token: { data: { ...t, rights: { ...t.rights, token: { ...t.rights.token, decimals: null } } } } });
    expect(map.phrase()).toContain(after(0));
    map.tap(wallet(1));
    expect(map.phrase()).toContain('not checked');
    expect(map.seen()).toContain('Token decimals are unknown');
  });
});
