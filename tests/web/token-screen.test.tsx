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
import { printed, Verdict } from '../../components/ink/text.tsx';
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
/**
 * Parts of the screen: the phrase with the verdict, the verdict line, the outcomes (name, amount, selected or
 * not), the Order panel, a fact row.
 */
const main = (markup: string) => text(markup.match(/<div class="main">.*?(?=<(?:div|section) class="outs")/)![0]);
const level = (markup: string) => text(markup.match(/<p class="level.*?<\/p>/)![0]);
/** The reason and the break-even under the amount. */
const lead = (markup: string) => markup.match(/<div class="print-lead"[^>]*>(?:<div data-room.*?<\/div><\/div>)?.*?<\/div>/)![0];
const ways = (markup: string) => [...markup.matchAll(/<(div|button)[^>]*class="ti-scenario print-row"([^>]*)><span>(.*?)<\/span>(.*?)<\/\1>/g)]
  .map(([, , attrs, name, sum]) => ({ name: name!, sum: text(sum!), on: attrs!.includes('aria-pressed="true"') }));
/** The rows about sellers. An amount or "Not checked"; a note in print when there is no such seller. */
const sellersOf = (markup: string) => ways(markup).filter((o) => /wallets|sellers|holder|creator sells/.test(o.name));
const NOTES = ['None found', 'Already sold', 'No others', 'Not in this pool', 'See above', 'The creator'];
/** The rows that have an amount or wait for one. */
const sums = (markup: string) => ways(markup).filter((o) => !NOTES.includes(o.sum));
const boxes = (markup: string) => [...markup.matchAll(/<dt>(.*?)<\/dt><dd>(.*?)<\/dd>/g)].map(([, name, value]) => ({ name: name!, value: text(value!), line: value!.includes('ti-progress') && !value!.includes('data-got') }));
const fact = (markup: string, name: string) => markup.split('<div class="ti-fact">').find((row) => row.includes(`>${name}</span>`))!;
const down = { error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Data source is unavailable' } } as const;
const noMarket = { error: { code: 'NO_MARKET', message: 'No market for this coin' } } as const;
const trap = () => {
  const t = token();
  return { token: { data: { ...t, sellable: { ...t.sellable, status: 'danger' as const } } } };
};
/**
 * Real LOFI and DEEP recorded on 2026-12-24: the landing snapshot gets overwritten, while exact numbers are
 * expected here.
 */
const real = (i: number): Partial<ScreenState> => {
  const { token, curve, clusters } = recorded[i] as unknown as { token: TokenResponse; curve: CurveResponse; clusters: ClusterReport };
  return { token: { data: token }, curve: { data: curve }, wider: { data: curve }, clusters: { data: clusters }, amountUsd: 2_000 };
};
const deep = real(1), lofi = real(0);
// The recording kept only one address of the 390 in the LOFI group.
lofi.clusters!.data!.clusters[0]!.wallets = Array.from({ length: 390 }, (_, n) => `0xb${n}`);
/** DEEP with every check completed: the verdict is solid. */
const safeDeep = (supplyPct = 54.435): Partial<ScreenState> => {
  const { check, clusters: [creator], ...rest } = deep.clusters!.data!;
  return { ...deep, clusters: { data: { ...rest, check: { ...check, status: 'ok' }, clusters: [{ ...creator!, supplyPct }] } } };
};
const sumOf = (m: ReturnType<typeof model>, id: OutcomeId) => m.outcomes.find((o) => o.id === id)!.usd;
const noDecimals = (): TokenResponse => {
  const t = token();
  return { ...t, rights: { ...t.rights, token: { ...t.rights.token, decimals: null, supply: null } } };
};
/**
 * The pair is not with SUI and 1% of supply is only 10 thousand coins, so the worst case in the list is one of the
 * sellers.
 */
const scarce = (): { token: { data: TokenResponse } } => {
  const { rights, liquidity, ...rest } = token();
  return { token: { data: { ...rest, rights: { ...rights, token: { ...rights.token, supply: coins(1_000_000) } }, liquidity: { ...liquidity, pools: [{ ...liquidity.pools[0]!, pair: 'LOFI / USDC' }] } } } };
};
const freezable = (): { token: { data: TokenResponse } } => {
  const { rights, ...rest } = token(), [mint, freeze, upgrade] = rights.checks;
  return { token: { data: { ...rest, rights: { ...rights, checks: [mint, { ...freeze, status: 'warn' }, upgrade] } } } };
};
/** "Worst case $706 if 1% of supply sells first" or "This is the worst case"; undefined when there is no line. */
const worst = (markup: string) => main(markup).match(/Worst case .*$|This is the worst case/)?.[0];

test('order of the layout blocks', () => {
  const markup = render();
  const order = ['aria-label="Buying or holding"', 'aria-label="Amount, $1,000. Change"', 'aria-label="Verdict"', 'aria-label="Outcomes"', 'class="ti-chart',
    'aria-label="How much you buy"', '>Fix this trade<', '>Share<', '>Holders<', '>Pool<', '>Contract<', '>Simulation<', 'aria-label="Explanation"'].map((part) => markup.indexOf(part));
  expect(order).not.toContain(-1);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  // The search field is in the top bar of the page, not on the screen itself.
  expect(markup).not.toContain('role="search"');
  // Opened from a link, so there are no claims.
  expect(markup).not.toContain('Claims in the post');
});

describe('the form: the page of the answer before the answer', () => {
  /** What is written in the boxes, "line": the pen is there now. */
  const form = (part: Partial<ScreenState>) => boxes(render(part)).map(({ value, line }) => (line ? 'line' : value));
  const mine = usd(curve.sell.length ? model(state()).ownUsd! : NaN);

  test('what has come is written, the line of the pen is in the first empty box only', () => {
    expect(boxes(render({ token: {}, curve: {}, clusters: {} })).map(({ name }) => name)).toEqual(['Pool', 'Your exit', 'Linked wallets']);
    expect(form({ token: {}, curve: {}, clusters: {} })).toEqual(['line', '', '']);
    expect(form({ curve: {}, clusters: {} })).toEqual(['$120K', 'line', '']);
    expect(form({ clusters: {} })).toEqual(['$120K', mine, 'line']);
    // As many wallets as the verdict will name: the largest group.
    expect(form({ curve: {} })).toEqual(['$120K', 'line', '3']);
    const { clusters: [group], ...others } = report(coins(1_000_000));
    expect(form({ curve: {}, clusters: { data: { ...others, clusters: [group!, { ...group!, id: 'g2', wallets: ['0xe1', '0xe2'], supplyPct: 0.1 }] } } })).toEqual(['$120K', 'line', '3']);
    expect(form({ curve: {}, clusters: { data: NONE } })).toEqual(['$120K', 'line', 'none']);
    // How deep the pool is comes with the coin, so the exit waits for it.
    expect(form({ token: {}, clusters: {} })).toEqual(['line', '', '']);
    // The last answer: the form becomes the page of the answer.
    expect(form({})).toEqual([]);
  });

  test("what failed is 'Not checked', the pen goes on to the next box", () => {
    expect(form({ token: down, curve: {}, clusters: {} })).toEqual(['Not checked', 'line', '']);
    expect(form({ curve: {}, clusters: down })).toEqual(['$120K', 'line', 'Not checked']);
    const { check, ...rest } = NONE;
    expect(form({ curve: {}, clusters: { data: { ...rest, check: { ...check, status: 'unknown' } } } })).toEqual(['$120K', 'line', 'Not checked']);
  });

  test('something can be said before the wallets: the amount is there, above the boxes the word of the verdict and that it is preliminary', () => {
    const markup = render({ clusters: {} });
    expect(main(markup)).toMatch(/\$\d+ back −\d+% if price returns to where it was before you bought and you sell first\. To break even, the price has to rise \d+%/);
    expect(level(markup)).toMatch(/^(Danger|Thin ice)\. Preliminary: still checking linked wallets\.$/);
    expect(level(render())).not.toContain('Preliminary');
  });

  test('the word of the verdict has its place from the start, an empty line; the boxes are under it, where the verdict goes on in the end', () => {
    const line = (part: Partial<ScreenState>) => render(part).match(/<p class="level[^>]*>.*?<\/p>(<dl class="ti-boxes)?/)![0];
    const nothing = { token: {}, curve: {}, clusters: {} };
    expect(line(nothing)).toMatch(/^<p class="level print-text" role="status" aria-label="Verdict" data-room="Thin ice\. Preliminary: still checking linked wallets\."><span aria-hidden="true"><span class="ti-blank/);
    expect(level(render(nothing))).toBe('Preliminary: still checking linked wallets.');
    // The wallets are known, their number is in the box: nothing is said about them any more.
    expect(level(render({ curve: {} }))).toBe('');
    expect(line({ clusters: {} })).toMatch(/^<p [^>]*data-room="[^"]*"><span><b>(Danger|Thin ice)\.<\/b> Preliminary: /);
    for (const part of [nothing, { curve: {} }, { clusters: {} }]) expect(line(part)).toMatch(/<dl class="ti-boxes$/);
    expect(line({})).toMatch(/^<p class="level print-text" role="status" aria-label="Verdict"><b>.*<\/p>$/);
  });

  test('the answer does not depend on what is still awaited: no form', () => {
    for (const part of [trap(), { curve: noMarket }, { curve: down }]) expect(form({ ...part, clusters: {} })).toEqual([]);
  });

  test('the numbers that are missing have an empty line in their place, and no screen reader reads them out', () => {
    const markup = render({ token: {}, curve: {}, clusters: {} }), said = lead(markup);
    expect(said).toContain('aria-hidden="true"');
    expect(said.match(/class="ti-blank/g)).toHaveLength(2);
    expect(text(said)).toMatch(/^\s*if price returns to where it was before you bought and you sell first\. To break even, the price has to rise\s*$/);
    const silent = (part: Partial<ScreenState>) => [...render(part).matchAll(/<div( aria-hidden="true")?><dt>/g)].map(([, hidden]) => !!hidden);
    expect(silent({ token: {}, curve: {}, clusters: {} })).toEqual([true, true, true]);
    expect(silent({ token: down, curve: {}, clusters: {} })).toEqual([false, true, true]);
    expect(silent({ clusters: {} })).toEqual([false, false, true]);
    // Every number is there with the answer.
    expect(render()).not.toContain('ti-blank');
  });

  test('a value never leaves its box: it gets smaller there', () => {
    const css = readFileSync('components/ink/system.css', 'utf8'), pen = fontWidth('public/fonts/nanum-pen.ttf');
    expect(css).toMatch(/^\.ti-found \.ti-pen \{ font-size: min\(40px, calc\(100cqw \/ var\(--n\)\)\);/m);
    const wide = render({ clusters: {}, amountUsd: 20_000 }).match(/<span class="ti-found"><span class="ti-pen pen-value" [^>]*style="--n:([\d.]+)">(.*?)<\/span>/g)!;
    expect(wide).toHaveLength(2);
    for (const box of wide) expect(Number(box.match(/--n:([\d.]+)/)![1])).toBeGreaterThanOrEqual(pen(text(box).trim()));
  });

  test('the names of the boxes fit next to each other on the narrowest phone', () => {
    const css = readFileSync('components/ink/system.css', 'utf8');
    const [, gap, size, tight] = css.match(/^@media \(max-width: 640px\) \{ \.ti-boxes \{ gap: 0 (\d+)px; font-size: (\d+)px; letter-spacing: -(\.\d+)em; \} \}/m)!;
    const names = boxes(render({ clusters: {} })).map(({ name }) => (print(name) - name.length * Number(tight)) * Number(size));
    expect(names.reduce((sum, width) => sum + width, 2 * Number(gap))).toBeLessThanOrEqual(280);
  });
});

describe('the scale of the chart', () => {
  // The amount ruler below has strokes of the same colour.
  const candles = (markup: string) => [...markup.match(/class="ti-chart print-base".*?<\/svg>/)![0].matchAll(/class="ti-candle[^"]*" d="(.*?)"/g)].map(([, d]) => d);

  const { liquidity, ...rest } = lofi.token!.data!;
  const priced = { ...lofi, token: { data: { ...rest, liquidity: { ...liquidity, candles: [1, 1.1, 0.9, 1].map((close, i) => ({ at: `2026-12-24T0${i}:00:00Z`, open: 1, high: 1.1, low: 0.9, close })) } } } };

  test('nothing is drawn while the prices of the outcomes are unknown: it would move with the answer', () => {
    expect(candles(render({ ...priced, curve: {}, wider: undefined })).join('')).toBe('');
    expect(candles(render(priced)).join('')).not.toBe('');
  });

  test('there is room for every outcome at once: another one does not move the candles', () => {
    const before = candles(render(priced));
    for (const outcome of ['you', 'linked', 'all', 1] as const) expect(candles(render({ ...priced, outcome }))).toEqual(before);
  });
});

describe('fact rows', () => {
  test('all are closed, the explanation is visible at once', () => {
    const markup = render();
    expect(markup.match(/class="ti-fact-row" aria-expanded="false"/g)).toHaveLength(4);
    expect(markup).not.toContain('Check against live network state');
    expect(markup).toContain('aria-label="Explanation"');
  });

  test('failure of one source: the other rows are in place, the failed one is not green', () => {
    for (const [part, failed] of [[{ token: down }, 'Contract'], [{ curve: down }, 'Pool'], [{ clusters: down }, 'Holders']] as const) {
      const markup = render(part);
      expect(markup.match(/class="ti-fact-row"/g)).toHaveLength(4);
      expect(text(fact(markup, failed))).toContain('Not checked');
      expect(fact(markup, failed)).not.toContain('ti-tick');
      expect(fact(render(), failed)).not.toContain('Not checked');
    }
  });
});

describe('amounts and ticks of the rows', () => {
  const two = (): ClusterReport => {
    const base = report(coins(4_000_000));
    const big = { ...base.clusters[0]!, supplyPct: 4 };
    return { ...base, clusters: [big, { ...big, id: 'g2', tokens: coins(3_000_000), supplyPct: 3 }] };
  };
  const back = (n: number) => queueUsd(curve, 1_000, n)!;
  const volume = { id: 'volume', status: 'danger', title: 'Volume', detail: 'One wallet makes most trades', source: 'Sui GraphQL' } as const;

  test("two linked groups: the 'Linked wallets' outcome is about the largest one", () => {
    const m = model(state({ clusters: { data: two() }, wider: { data: curve } }));
    expect(sumOf(m, 'linked')).toBe(back(4_000_000));
  });

  test("every seller has its own 'if first' amount, and so does the largest holder; without decimals there are no amounts", () => {
    const data = { ...two(), largestHolder: { address: '0xbig', tokens: coins(2_000_000), supplyPct: 2 } };
    const { sellers } = model(state({ clusters: { data }, wider: { data: curve } }));
    expect(sellers).toMatchObject({ groups: { g1: { usd: back(4_000_000) }, g2: { usd: back(3_000_000) } }, holder: { usd: back(2_000_000) } });
    expect(ways(render({ clusters: { data }, token: { data: noDecimals() } })).filter((o) => !/^(You|SUI)/.test(o.name)).map((o) => o.sum)).toEqual(Array(4).fill('Not checked'));
  });

  test('Pool: the depth is fine but the volume is dangerous: no tick', () => {
    expect(model(state()).rows.money.tone).toBe('ok');
    const part = { token: { data: { ...token(), volume } } };
    expect(model(state(part)).rows.money.tone).toBe('bad');
    expect(fact(render(part), 'Pool')).not.toContain('ti-tick');
  });

  test('/api/token failed but the curve is there: LP and volume are not checked, so it is not green', () => {
    expect(model(state({ token: down })).rows.money.tone).toBe('unknown');
    expect(fact(render({ token: down }), 'Pool')).not.toContain('ti-tick');
  });

  test('no curve yet, or it failed: Pool is never green, a danger is visible at once', () => {
    for (const part of [{ curve: {} }, { curve: down }]) {
      expect(model(state(part)).rows.money.tone).toBe('unknown');
      expect(model(state({ ...part, token: { data: { ...token(), volume } } })).rows.money.tone).toBe('bad');
    }
  });
});

describe('«Fix this trade»', () => {
  const block = (markup: string) => text(markup.match(/<aside[^>]*aria-label="Order".*?<\/aside>/)?.[0] ?? '');

  test('the button opens the block; the amount is the one at which it was opened or stopped', () => {
    expect(block(render())).toBe('');
    expect(render()).toMatch(/aria-expanded="false"[^>]*>Fix this trade</);
    const seen = block(render({ fixUsd: 500, amountUsd: 3_000 }));
    expect(seen).toContain('Your $500 fits');
    expect(seen).toContain('Connect wallet');
  });

  test("the exact quote arrived: 'At risk' of the full amount is from the amount in the phrase, not from the curve", () => {
    const base = { amountUsd: 1_000, x: { source: 'cluster', clusterId: 'g1' }, data: { returnedUsd: 960, queueUsd: 700, stamp: curve.stamp } } as const;
    expect(main(render({ base }))).toContain('$700 back');
    expect(block(render({ base, fixUsd: 1_000 }))).toContain('Your size $1,000 $300 at risk');
    // A plan for another amount: the quote is not about it.
    expect(block(render({ base, fixUsd: 950 }))).toContain(`Your size $950 ${usd(950 - queueUsd(curve, 950, 1_000_000)!)} at risk`);
  });

  test('an open panel does not change the phrase: break-even stays in its place', () => {
    expect(text(lead(render()))).toMatch(/To break even, the price has to rise [\d.]+%$/);
    expect(text(lead(render({ fixUsd: 500 })))).toBe(text(lead(render())));
  });

  test('a closed panel is hidden but not unmounted, and does not follow the amount', () => {
    const closed = { fixUsd: 500, fixClosed: true, amountUsd: 500 };
    expect(render(closed)).toMatch(/<aside[^>]*aria-label="Order"[^>]*hidden=""/);
    expect(render(closed)).toMatch(/aria-expanded="false"[^>]*>Buy safely</);   // the ice holds $500
    expect(reopened(state(closed), 1_000).fixUsd).toBe(500);
    // While the panel is open, the slider and the buttons are hidden, not removed: focus has somewhere to return.
    expect(render({ ...closed, fixClosed: false })).toContain('<div class="wide" hidden=""><div class="tools">');
    expect(render(closed)).toContain('<div class="wide"><div class="tools">');
  });

  test('a route failure is shown as a reason; no market is unknown; while loading there is a skeleton', () => {
    expect(block(render({ fixUsd: 500, curve: down }))).toContain('Source error: Data source is unavailable');
    expect(block(render({ fixUsd: 500, curve: noMarket }))).toContain('No market for this coin');
    expect(block(render({ fixUsd: 500, curve: noMarket }))).not.toContain('Source error');
    expect(block(render({ fixUsd: 500, curve: {} }))).toContain('Loading trade plan');
  });
});

test('a post with the opening amount returns the slider, the plan and the explanation to it', () => {
  const moved = state({ amountUsd: 900, settled: 900, fixUsd: 900, explainUsd: 900, explain: { amountUsd: 500, post: { claims: [], text: 'old post' } } });
  const back = reopened(moved, 500);
  expect(back).toMatchObject({ amountUsd: 500, fixUsd: 500 });
  expect(back.explainUsd).toBeUndefined();
  expect(back.explain).toBeUndefined();
  expect(back.settled).toBeUndefined();
  expect(text(render(back))).not.toContain('Explain this amount');
  // The slider was not moved: the pending quote stays; a closed plan does not open.
  const same = reopened(state({ amountUsd: 500, settled: 500 }), 500);
  expect(same.settled).toBe(500);
  expect(same.fixUsd).toBeUndefined();
});

test('claims from the post: explanations follow the token response, as on /post, and Pool is below on this same screen; statuses wait until the response', () => {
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
  // A failure is an answer too: the statuses are there, the explanation is general.
  expect(claims({ token: down })).toContain('supported The mint, freeze, upgrade and sell checks found no problem.');
});

test('clusters are still loading: the amount and a preliminary verdict are already there', () => {
  const markup = render({ clusters: {} });
  expect(main(markup)).toContain('$967 back');
  expect(level(markup)).toBe('Thin ice. Preliminary: still checking linked wallets.');
  // The seller rows are there before the response, empty and not "Not checked".
  expect(ways(markup).map((o) => [o.name, o.sum.replace(/^\$\d+$/, '$'), o.on])).toEqual([
    ['You sell first', '$', true], ['Linked wallets sell first', '', false], ['All big sellers sell first', '', false],
    ['1% of supply sells', '$', false], ['SUI falls 10%', '$', false], ['Largest holder sells first', '', false],
  ]);
  expect(model(state({ clusters: {} })).outcomes.map((o) => o.id)).toEqual(['you']);
});

describe('failure of one route does not break the others', () => {
  test('token', () => {
    const markup = render({ token: down, amountUsd: 100, outcome: 'you' });
    expect(main(markup)).toContain('$100 back');
    expect(level(markup)).toContain('Could not verify mint rights');
    expect(text(fact(markup, 'Holders'))).toContain('3 linked wallets');
  });
  test("chart: empty while waiting, 'Not checked' only after a failure", () => {
    const chart = (part: Partial<ScreenState>) => render(part).match(/<div class="c-day[^"]*".*?role="img" aria-label="([^"]*)"/)![1]!;
    expect(chart({ token: {}, curve: {}, clusters: {} })).toBe('What if');
    expect(chart({ curve: {} })).not.toContain('The next 24 hours');
    expect(chart({ token: down })).toContain('Price history: Not checked');
    expect(chart({ ...trap(), curve: down })).toContain('The next 24 hours: Not checked');
  });
  test('the curve failed: no verdict, chart, ruler or own scenario; it came back or selling is impossible: everything is in place', () => {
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
  test("a request limit is not 'the pool did not respond': the reason, when to retry, and a button", () => {
    const markup = render({ curve: { error: { code: 'RATE_LIMITED', message: 'Too many requests, try again in a minute' } } });
    expect(main(markup)).toMatch(/too many checks Too many requests came at once\. Try again in a minute\. Try again$/);
    expect(main(markup)).not.toContain('the pool didn’t answer');
    expect(main(render({ curve: down }))).not.toContain('too many checks');
  });
  test('curve: no amount, there is a retry', () => {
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
  test("clusters: the verdict is not 'still checking'", () => {
    const markup = render({ clusters: down, amountUsd: 100 });
    expect(main(markup)).toContain('$100 back');
    expect(level(markup)).toContain('Linked wallets are not fully checked');
    expect(level(markup)).not.toContain('still checking');
    expect(sellersOf(markup).map((o) => o.sum)).toEqual(Array(3).fill('Not checked'));
  });
  test('no market: it says so, and this is not a source failure', () => {
    const markup = render({ curve: { error: { code: 'NO_MARKET', message: 'No market for this coin' } } });
    expect(main(markup)).toContain('no exit market No market for this coin');
    expect(text(markup)).not.toMatch(/didn’t answer|Try again/);
  });
  test('no market: neither a chart nor a ruler, there is nothing to compute; the verdict, the reason and the facts are in place', () => {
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

test('simulation next to the curve of the same pool only for its own amount', () => {
  const x = { source: 'cluster', clusterId: 'g1' } as const;
  const proof = { amountUsd: 1_000, x, data: { ...simulation, at } };
  const seen = text(fact(render({ proof }), 'Simulation'));
  expect(seen).toContain('If linked wallets sell first, our formula says $967.74');
  expect(seen).toContain('the network says $967.70');
  // The old result is not shown for another amount.
  expect(render({ amountUsd: 2_000, proof })).not.toContain('$967.70');
});

describe('group value from the curve', () => {
  const top = curve.sell.at(-1)!.tokens;

  test('the group is inside the grid: sell(curve), no repeated curve is needed', () => {
    const m = model(state());
    expect(m.recurve).toBe(false);
    expect(m.report!.clusters[0]!.valueUsd).toBeGreaterThan(900);
  });

  test('the group is above the grid: a repeated curve, and until it responds it is loading, not an error', () => {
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

  test('still beyond the grid after the repeated curve, or the repeat failed: the amount is an upper bound and the group has no value', () => {
    const big = { clusters: { data: report(coins(Math.ceil(top) * 2)) }, wider: down };
    expect(model(state(big))).toMatchObject({ valueLoading: false, report: { clusters: [{ valueUsd: null }] } });
    expect(ways(render(big))[1]!.sum).toMatch(/^under \$\d+$/);
    expect(main(render(big))).toMatch(/under \$\d+ back −\d+% or worse .* rise at least \d+%/);
    // In the model the amount stays a bound too: nobody will call it exact.
    expect(model(state(big)).outcomes.map((o) => !!o.atMost)).toEqual([false, true]);
  });

  test('decimals === null: nothing is divided', () => {
    const m = model(state({ token: { data: noDecimals() } }));
    expect(m.report!.clusters[0]!.valueUsd).toBeNull();
    expect(sumOf(m, 'linked')).toBeNull();
    expect(text(render({ token: { data: noDecimals() } }))).toContain('Token decimals are unknown');
  });
});

describe('four outcomes', () => {
  const holder = { address: '0xa', tokens: coins(500_000), supplyPct: 0.05 };
  const ids = (report: ClusterReport) => model(state({ clusters: { data: report } })).outcomes.map((o) => o.id);
  const both = { ...report(coins(1_000_000)), largestHolder: holder };

  test("a group and a holder outside it: four outcomes, 'All' is their shared queue", () => {
    const m = model(state({ clusters: { data: both }, outcome: 'all' }));
    expect(m.outcomes.map((o) => o.id)).toEqual(['you', 'linked', 'holder', 'all']);
    expect(m.outcomes.find((o) => o.id === 'all')!.tokens).toBe(1_500_000);
    expect(m.answer.estimate).toBe(true);
    expect(main(render({ ...scarce(), clusters: { data: both }, outcome: 'all' }))).toMatch(/and all big sellers sell their 0\.85% of supply first\..*Estimate · This is the worst case/);
  });

  test("no group: no outcome for it; the holder is inside the group: no outcome for the holder; a single seller: no 'All'", () => {
    expect(ids(NONE)).toEqual(['you']);
    expect(ids({ ...NONE, largestHolder: holder })).toEqual(['you', 'holder']);
    expect(ids({ ...report(coins(1)), largestHolder: { ...holder, address: '0xd1' } })).toEqual(['you', 'linked']);
    // The creator group is not linked but is a seller: together with the holder there is "All".
    expect(ids({ ...report(coins(1), 'creator'), largestHolder: holder })).toEqual(['you', 'holder', 'all']);
    expect(model(state({ clusters: { data: NONE }, outcome: 'holder' })).answer.shown).toBe('you');
  });

  test('the largest holder has nothing of its own to calculate: "See above" only when it is one of the sellers above', () => {
    // The row stays only when there are rows of the rights under it.
    const says = (report: ClusterReport) => sellersOf(render({ token: { data: token('danger') }, clusters: { data: report } })).find(({ name }) => name.startsWith('Largest holder'))!.sum;
    const inside = { ...holder, address: '0xd1' };
    expect(says({ ...report(coins(1)), largestHolder: inside })).toBe('See above');
    // A creator with a small share has no row.
    expect(says({ ...report(coins(1), 'creator'), largestHolder: inside })).toBe('The creator');
    expect(says(NONE)).toBe('None found');
  });

  test('changing the outcome changes the amount and the chart but not the word of the verdict', () => {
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

  test('share of supply is one more outcome; without sellers the curve computes it', () => {
    const m = model(state({ clusters: { data: NONE }, outcome: 1 }));
    expect(m.x).toEqual({ source: 'preset', supplyPct: 1 });
    expect(m.outcomes.map((o) => o.id)).toEqual(['you', 1]);
    const markup = render({ clusters: { data: NONE }, outcome: 1 });
    expect(sums(markup).map((o) => o.name)).toEqual(['You sell first', '1% of supply sells', 'SUI falls 10%']);
    expect(sums(markup)[1]).toMatchObject({ on: true, sum: usd(sumOf(m, 1)!) });
    expect(main(markup)).toContain('and 1% of supply sells first');
    expect(text(fact(markup, 'Holders'))).toContain('no links found');
  });

  test('without a group the verdict follows the quote of the base source, the selected scenario does not change it', () => {
    const clusters = { data: { ...NONE, largestHolder: holder } };
    const stamp = { source: 'Cetus Aggregator', at };
    const base = { amountUsd: 1_000, x: { source: 'holder' } as const, data: { returnedUsd: 700, queueUsd: 600, stamp } };
    const stress = { amountUsd: 1_000, x: { source: 'preset', supplyPct: 0.2 } as const, data: { returnedUsd: 990, queueUsd: 980, stamp } };
    expect(model(state({ clusters, base, stress, outcome: 0.2 })).verdict).toEqual(model(state({ clusters, base })).verdict);
    expect(dueQuote(state({ clusters, settled: 1_000 }))!.x).toEqual({ source: 'holder' });
  });

  test("the curve is still on its way: empty rows, not 'Not checked'; a curve error is a reason, not waiting", () => {
    // The curve before the token: how deep the pool is comes with the token, so these numbers wait too.
    for (const part of [{ curve: {} }, { curve: {}, token: {} }, { token: {} }]) {
      const markup = render(part);
      expect(main(markup)).toContain('reading the pool');
      expect(sums(markup).map((o) => o.sum).join('')).toBe('');
    }
    const failed = sums(render({ curve: down }));
    expect(failed.length).toBeGreaterThan(1);
    expect(new Set(failed.map((o) => o.sum))).toEqual(new Set(['Not checked']));
  });

  test('how many coins the sellers have is unknown: the pool money on the chart is not eaten', () => {
    const supplyless = token();
    supplyless.rights.token.supply = null;
    // The pool lines are at the right edge, and so are the strokes over them.
    const eaten = (part: Partial<ScreenState>) => /ti-stroke-hatch" d="M1[23]\d\d /.test(render(part));
    expect(eaten({})).toBe(true);
    for (const part of [{ token: { data: noDecimals() } }, { token: down }, { token: { data: supplyless }, outcome: 1 as const }]) expect(eaten(part)).toBe(false);
  });

  test('gesture: one scale: a smaller loss is not heavier than a larger one and not lighter than your own exit', () => {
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

  test('the quoted outcome takes its amount from the quote, the others from the curve', () => {
    const x = { source: 'cluster', clusterId: 'g1' } as const;
    const base = { amountUsd: 1_000, x, data: { returnedUsd: 960, queueUsd: 400, stamp: curve.stamp } };
    const seen = (outcome: OutcomeId, part: Partial<ScreenState> = { base }) => {
      const m = model(state({ clusters: { data: both }, outcome, ...part }));
      return [m.answer.sumUsd, m.outcomes.find((o) => o.id === outcome)!.quoted];
    };
    expect([seen('you'), seen('linked')]).toEqual([[960, true], [400, true]]);
    for (const outcome of ['holder', 'all'] as const) expect(seen(outcome)).toEqual([seen(outcome, {})[0], false]);
  });

  test("a holder without a full scan: 'among analysed wallets' in the phrase, on the chart and in the list of sellers", () => {
    const seen = (scannedAt?: string) => render({ clusters: { data: { ...both, largestHolder: { ...holder, scannedAt } } }, outcome: 'holder' });
    expect(main(seen())).toContain('the largest holder among analysed wallets sells their 0.05% of supply first');
    expect(text(seen())).toContain('The largest among analysed wallets sells');
    const scanned = seen('2026-12-21T09:15:40Z');
    expect(main(scanned)).toContain('and the largest holder sells their 0.05% of supply first');
    expect(text(scanned)).toContain('The largest holder sells');
    expect(text(scanned)).not.toContain('among analysed wallets');
  });

  test('/api/curve is repeated for the sum of all sellers, not for the largest group', () => {
    const room = curve.sell.at(-1)!.tokens - curve.buy.at(-1)!.tokens;
    const part = coins(Math.ceil(room * 0.6));
    const one = report(part);
    const two = { ...one, clusters: [...one.clusters, { ...one.clusters[0]!, id: 'g2', wallets: ['0xe1'] }] };
    expect(model(state({ clusters: { data: one } })).recurve).toBe(false);
    expect(model(state({ clusters: { data: two } })).recurve).toBe(true);
    expect(model(state({ clusters: { data: { ...one, largestHolder: { ...holder, tokens: part } } } })).recurve).toBe(true);
  });

  test("no seller: the row keeps its place and says so, it has no amount; the check did not pass: 'none found' is not said", () => {
    const names = (clusters: ClusterReport) => ways(render({ clusters: { data: clusters } })).map((o) => o.name);
    expect(names(NONE)).toEqual(['You sell first', 'Linked wallets sell first', 'All big sellers sell first', '1% of supply sells', 'SUI falls 10%']);
    expect(names(both)).toEqual(['You sell first', 'Linked wallets sell 0.8%', 'All big sellers sell 0.85%', '1% of supply sells', 'SUI falls 10%', 'Largest holder sells 0.05%']);
    const failed = { ...NONE, check: { ...NONE.check, status: 'unknown' as const } };
    expect(sellersOf(render({ clusters: { data: failed } })).map((o) => o.sum)).toEqual(['Not checked', 'Not checked']);
    expect(text(render({ clusters: { data: failed } }))).not.toMatch(/no links found|none found/i);
    expect(text(fact(render({ clusters: { data: failed } }), 'Holders'))).toContain('Not checked');
  });
});

test('the exact queue from /api/stress goes into the amount only for its own amount and group', () => {
  const x = { source: 'cluster', clusterId: 'g1' } as const;
  const stress = { amountUsd: 1_000, x, data: { returnedUsd: 960, queueUsd: 400, stamp: { source: 'Cetus Aggregator', at } } };
  const m = model(state({ stress }));
  expect(m).toMatchObject({ answer: { sumUsd: 400 }, ownUsd: 960 });
  expect(main(render({ stress }))).toContain('$400 back');
  // The verdict takes the same exact amount as the figure.
  const calm = { ...stress, data: { ...stress.data, queueUsd: 955 } };
  expect(model(state({ stress: calm })).verdict!.reason.lossUsd).toBe(40);
  expect(level(render({ stress: calm }))).toContain('you lose $40 of');
  expect(m.outcomes.slice(0, 2)).toMatchObject([{ usd: 960 }, { usd: 400 }]);
  expect(m.verdict!.level).toBe('broken');
  for (const other of [{ amountUsd: 2_000 }, { outcome: 1 }] as const) expect(model(state({ stress, ...other })).answer.sumUsd).toBe(model(state(other)).answer.sumUsd);
});

test('the word at the slider matches the verdict for any choice of queue', () => {
  const stamp = { source: 'Cetus Aggregator', at };
  const tiny = { ...report(coins(1)), largestHolder: { address: '0xa', tokens: coins(500_000), supplyPct: 0.05 } };
  const group = { source: 'cluster', clusterId: 'g1' } as const;
  const linked = { amountUsd: 1_000, x: group, data: { returnedUsd: 990, queueUsd: 985, stamp } };
  const words = (choice: QueueSource, part: Partial<ScreenState>) => {
    const outcome = choice.source === 'preset' ? choice.supplyPct : choice.source === 'holder' ? 'holder' : 'linked';
    // The quote of the selected source differs from the quote of the group.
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

describe('the exact answer is not mixed with the curve', () => {
  const x = { source: 'cluster', clusterId: 'g1' } as const;
  const answered = (returnedUsd: number | null, queueUsd: number | null) =>
    ({ stress: { amountUsd: 1_000, x, data: { returnedUsd, queueUsd, stamp: curve.stamp } } });

  test('an exact answer without a sell route is unknown, not the curve number', () => {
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

  test('returnedUsd is exact, queueUsd is null: the queue is unknown', () => {
    const m = model(state(answered(960, null)));
    expect(m.outcomes.slice(0, 2)).toMatchObject([{ usd: 960, quoted: true }, { usd: null, quoted: true }]);
    expect(m.verdict!.level).not.toBe('solid');
    const markup = render(answered(960, null));
    expect(main(markup)).toContain('The exact quote could not price this sale.');
    // Your own exit is computed: the amount is there, and next to it is said that the queue is not computed.
    const answer = main(render({ ...answered(960, null), outcome: 'you' }));
    expect(answer).toContain('$960 back');
    expect(text(render({ ...answered(960, null), outcome: 'you' })).split('The exact quote could not price this sale.')).toHaveLength(2);
    expect(m.verdict!.reason.lossUsd).toBe(40);
    expect(answer).toMatch(/Thin ice\. Your sale lowers [^$]*\.(?! Your)/);   // the loss is the same amount as in the phrase, so it does not appear a second time
  });

  test('/api/stress error: the curve numbers', () => {
    const plain = model(state());
    const m = model(state({ stress: { amountUsd: 1_000, x, ...down } }));
    expect(m.outcomes).toEqual(plain.outcomes);
    expect(sumOf(m, 'you')).not.toBeNull();
    expect(m.answer.sumUsd).toBe(plain.answer.sumUsd);
  });
});

describe('while clusters are loading, the cluster queue is not requested', () => {
  const button = (part: Partial<ScreenState>) => {
    const s = state(part);
    return html(<Simulation state={s} m={model(s)} onCheck={noop} />).match(/<button[^>]*>Check against live network state/)![0];
  };
  const loading = { clusters: {} };

  test('simulation: the button waits; after the clusters arrive the result is visible', () => {
    expect(button(loading)).toContain('disabled');
    expect(button({})).not.toContain('disabled');
    const proof = { amountUsd: 1_000, x: model(state()).x, data: { ...simulation, at } };
    expect(text(fact(render({ proof }), 'Simulation'))).toContain('$967.70');
    // A preset does not depend on clusters, and a cluster failure ends the waiting.
    expect(button({ ...loading, outcome: 1 })).not.toContain('disabled');
    expect(button({ clusters: down })).not.toContain('disabled');
  });

  test('a stopped amount waits for the clusters and is requested once', () => {
    expect(dueQuote(state({ ...loading, settled: 1_000 }))).toBeUndefined();
    const due = dueQuote(state({ settled: 1_000 }))!;
    expect(due).toEqual({ amountUsd: 1_000, x: { source: 'cluster', clusterId: 'g1' } });
    expect(dueQuote(state({ settled: 1_000, stress: due }))).toBeUndefined();
    // The slider is still moving, so there is no request.
    expect(dueQuote(state({ settled: 1_000, amountUsd: 2_000 }))).toBeUndefined();
    expect(dueQuote(state())).toBeUndefined();
  });
});

describe('the amount is not on the curve', () => {
  const amountUsd = 50_000;
  const group = { source: 'cluster', clusterId: 'g1' } as const, preset = { source: 'preset', supplyPct: 0.5 } as const;
  const quote = (x: QueueSource, returnedUsd = 9_000, queueUsd = 7_000) => ({ amountUsd, x, data: { returnedUsd, queueUsd, stamp: curve.stamp } });
  /** The router did not compute the large buy: the grid ends before the ruler. */
  const short = { data: { ...curve, buy: curve.buy.slice(0, -2) } };

  test('the quote is requested at once: the selected source, then the base one, then nothing', () => {
    const open = { amountUsd, outcome: 0.5 as const };
    const first = dueQuote(state(open))!;
    expect(first).toEqual({ amountUsd, x: preset });
    const second = dueQuote(state({ ...open, stress: first }))!;
    expect(second).toEqual({ amountUsd, x: group });
    expect(dueQuote(state({ ...open, stress: first, base: second }))).toBeUndefined();
    // A failure is not repeated by itself.
    expect(dueQuote(state({ ...open, stress: { ...first, ...down }, base: { ...second, ...down } }))).toBeUndefined();
    // One source means one request.
    expect(dueQuote(state({ amountUsd }))).toEqual({ amountUsd, x: group });
    expect(dueQuote(state({ amountUsd, base: { amountUsd, x: group } }))).toBeUndefined();
  });

  test("without the curve and the clusters, on the curve and in 'Holding': nothing", () => {
    for (const part of [{ curve: {} }, { curve: down }, { clusters: {} }, { holding: 1_000 }, { amountUsd: 20_000 }, { amountUsd: 50 }]) {
      expect(dueQuote(state({ amountUsd, ...part }))).toBeUndefined();
    }
  });

  test('the slider is dragged past the edge of a short grid: a request only after the stop', () => {
    const at20k = { curve: short, amountUsd: 20_000 };
    expect(dueQuote(state(at20k))).toBeDefined();
    expect(dueQuote(state({ ...at20k, moving: true }))).toBeUndefined();
    expect(dueQuote(state({ ...at20k, settled: 20_000 }))).toBeDefined();
    // The amount was opened again in the middle of a movement.
    expect(dueQuote(reopened(state({ ...at20k, moving: true }), 20_000))).toBeDefined();
  });

  test("before the response it is regular waiting: no 'we can’t tell', no 'Not checked' and no verdict", () => {
    for (const part of [{}, { base: { amountUsd, x: group } }, { curve: short, amountUsd: 20_000, moving: true }]) {
      const markup = render({ amountUsd, ...part });
      expect(main(markup)).toContain('reading the pool');
      expect(main(markup)).not.toMatch(/can’t tell|exact quote/);
      expect(level(markup).trim()).toBe('');
      expect(sums(markup).map((o) => o.sum.trim())).toEqual(sums(markup).map(() => ''));
      // The wallets are known, and the line runs under what the quote is for.
      expect(boxes(markup)).toEqual([{ name: 'Pool', value: '$120K', line: false }, { name: 'Your exit', value: '', line: true }, { name: 'Linked wallets', value: '3', line: false }]);
    }
  });

  test("the response arrived: the amount and the verdict; a failure: 'we can’t tell' with a reason", () => {
    const answered = render({ amountUsd, base: quote(group) });
    expect(main(answered)).toContain('$7,000 back');
    expect(level(answered)).toContain('Danger');
    const refused = render({ amountUsd, base: { amountUsd, x: group, ...down } });
    expect(main(refused)).toContain('we can’t tell What you keep if linked wallets sell first is outside the measured range. It needs an exact quote.');
    expect(main(refused)).toContain(down.error.message);
  });

  test("failure: curve numbers are not promised, a single 'Try again' under the outcomes and only when a retry can help", () => {
    const invalid = { error: { code: 'INVALID_INPUT', message: 'Clusters are not analysed yet' } } as const;
    const refused = (error: typeof down | typeof noMarket | typeof invalid, part: Partial<ScreenState> = {}) => render({ amountUsd, base: { amountUsd, x: group, ...error }, ...part });
    const why = (markup: string) => text(markup.match(/<p class="fine outs-why">.*?<\/p>/)?.[0] ?? '');
    expect(main(refused(down))).toContain('No exact quote. Data source is unavailable');
    expect(text(refused(down))).not.toContain('price curve');
    // The server cache has no clusters: the retry will request them too.
    for (const error of [down, invalid]) expect([why(refused(error)), refused(error).match(/>Try again</g)]).toEqual(['Try again', ['>Try again<']]);
    expect(refused(noMarket)).not.toContain('Try again');
    // One of the two sources failed: the selected one or the one the verdict uses.
    const chosen = { outcome: 0.5 as const, stress: { amountUsd, x: preset, ...down } };
    expect(why(refused(down, { ...chosen, base: quote(group) }))).toBe('Try again');
    expect(why(refused(down, { ...chosen, stress: quote(preset) }))).toBe('We have no quote for a sale this big. Try again');
    // On the curve the numbers come from it anyway: the words are the same, there is nothing to retry.
    const on = refused(down, { amountUsd: 1_000, base: { amountUsd: 1_000, x: group, ...down } });
    expect(main(on)).toContain('No exact quote, the numbers come from the price curve. Data source is unavailable');
    expect(on).not.toContain('Try again');
  });

  test('another outcome was selected: only its amount waits, with the line under the phrase; the verdict stays, there is nothing left for the boxes', () => {
    const markup = render({ amountUsd, outcome: 0.5, base: quote(group) });
    expect(main(markup)).toContain('reading the pool');
    expect([boxes(markup), markup.match(/ti-progress/g)]).toEqual([[], ['ti-progress']]);
    expect(level(markup)).toMatch(/^Danger\. .*\.$/);
    expect(level(markup)).toBe(level(render({ amountUsd, base: quote(group), outcome: 'you' })));
    expect(ways(markup)[0]!.sum).toBe('$9,000');
  });

  test('sales are blocked: there is an answer without a quote too', () => {
    expect(main(render({ amountUsd, ...trap() }))).toContain('$0 back');
  });
});

test('the source and the time are in the fact rows, the main phrase and the space under the chart do not have them', () => {
  for (const amountUsd of [1_000, 1e9]) {
    const [above, facts] = render({ curve: { data: { ...curve, stamp: { source: 'Curve source', at: '2026-12-22T11:00:00Z' } } }, amountUsd }).split('ti-fact');
    expect(text(above!)).not.toMatch(/Curve source|UTC/);
    expect(facts).toBeDefined();
  }
});

describe('reason for the verdict and the phrase', () => {
  const quoted = (returnedUsd: number, backUsd: number, amountUsd = 1_000): Partial<ScreenState> => ({
    amountUsd, stress: { amountUsd, x: { source: 'cluster', clusterId: 'g1' }, data: { returnedUsd, queueUsd: backUsd, stamp: curve.stamp } },
  });
  test('the same outcome: a fact instead of the amount; another outcome or another reason: in full', () => {
    expect(level(render(quoted(960, 400)))).toMatch(/^Danger\. 3 linked wallets hold 0\.8% of supply, \$[\d.]+K on paper\. Selling about \$6\.4K drops the price 20%\.$/);
    expect(level(render({ ...quoted(960, 400), outcome: 'you' }))).toBe('Danger. If linked wallets sell first, you lose $600 of your $1,000.');
    expect(level(render({ ...quoted(960, 955), outcome: 'you' }))).toBe('Thin ice. Your sale lowers the price by 3.15%, and the pool fee is 0.25%.');
    expect(level(render(quoted(960, 955)))).toContain('you lose $40 of');
    expect(level(render({ ...quoted(960, 400), token: { data: token('danger') } }))).toMatch(/^Danger\. Mint rights: ./);
    // A check name comes only before "The supply can be increased": the other phrases say themselves what they are
    // about.
    expect(level(render({ amountUsd: 100, token: { data: token('unknown') } }))).toBe('Thin ice. Could not verify mint rights for your $100.');
    const frozen = token();
    frozen.rights.checks[1] = { ...frozen.rights.checks[1], status: 'danger' };
    expect(level(render({ amountUsd: 100, token: { data: frozen } }))).toBe('Danger. Your tokens can be frozen: your $100 is at risk.');
    // The wallets are still being checked: what is awaited is said once.
    expect(level(render({ clusters: {}, amountUsd: 100 }))).toBe('Thin ice. Preliminary: still checking linked wallets.');
    // "Danger." and "Thin ice." are always followed by a reason, whatever outcome is selected.
    for (const outcome of ['you', 'linked', 1] as const) {
      for (const part of [quoted(960, 400), quoted(960, 955), quoted(700, 400), { clusters: { data: NONE } }, { amountUsd: 20_000 }, { holding: 10_000_000 }]) {
        expect(level(render({ ...part, outcome }))).toMatch(/^(Danger|Thin ice)\. \S/);
      }
    }
  });
});

describe('the main thing is the share of supply, not the number of wallets', () => {
  const notes = (markup: string) => [...markup.matchAll(/ti-chart-note"[^>]*>(.*?)<\/p>/gs)].map(([, words]) => words!.replace(/<[^>]+>/g, '').replaceAll('\n', ' '));

  test("LOFI at $2,000: the same share on the chart, in the phrase, in 'Worst case' and in the list", () => {
    const markup = render(lofi);
    expect(notes(markup)).toContainEqual(expect.stringMatching(/^6\.69% of supply sells price -9\d%$/));
    expect(main(markup)).toContain('and linked wallets sell their 6.69% of supply first.');
    expect(ways(markup).map((o) => o.name).slice(0, 2)).toEqual(['You sell first', 'Linked wallets sell 6.69%']);
    expect(main(render({ ...lofi, outcome: 'you' }))).not.toContain('6.69% of supply first.');
    // The number of wallets is in the verdict and at the map link.
    expect(level(markup)).toContain('390 linked wallets hold 6.69% of supply');
    expect(markup).toContain('>Show the 390 linked wallets</a>');
  });

  test('no report, it did not arrive, or it has no shares: neither a share nor a zero', () => {
    const empty = report(coins(1_000_000));
    for (const clusters of [{}, down, { data: { ...empty, clusters: [{ ...empty.clusters[0]!, supplyPct: 0 }] } }]) for (const outcome of ['you', 'linked', 'all'] as const) {
      const markup = render({ clusters, outcome });
      const names = ways(markup).map((o) => o.name).filter((name) => name !== '1% of supply sells');
      expect([...notes(markup), main(markup).replace('if 1% of supply sells first', ''), ...names].join()).not.toMatch(/% of supply (first|sells)|sells? [\d.]+%|we found|NaN/);
    }
  });

  test("the linked group holds 0%: the phrase ends with 'before you bought'; at 6.66% it has the wallets", () => {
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

  /** Like HIPPO: three groups of three wallets and the creator, each with 0.2 of a coin. */
  const dusty = (supplyPct: number, status: 'ok' | 'unknown' = 'ok', creatorPct = 0) => {
    const data = report('228853261'), [group] = data.clusters;
    return { clusters: { data: { ...data, check: { ...data.check, status }, clusters: [
      ...['g1', 'g2', 'g3'].map((id) => ({ ...group!, id, supplyPct })), { ...group!, id: 'c', kind: 'creator' as const, wallets: ['0xc'], supplyPct: creatorPct },
    ] } } };
  };
  const sold = (markup: string) => notes(markup).filter((words) => /\bsells?\b/.test(words) && !words.startsWith('you sell'));

  test('the group holds 0%: the ready outcome does not draw its sale, the amount and the source are the same', () => {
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
    // There is a share, although below a hundredth of a percent: the sale is in place, only the groups remain dust.
    expect(sold(render({ ...dusty(0, 'ok', 0.01), outcome: 'all' }))).toEqual([expect.stringMatching(/^0\.01% of supply sells/)]);
    expect(sold(render(dusty(6.66)))).toEqual([expect.stringMatching(/^6\.66% of supply sells/)]);
  });

  test('a person added a group with 0%, or the check is not finished: its sale is on the chart', () => {
    expect(sold(render(dusty(0), { own: { at: { g1: 5 }, sellAt: lastStep } }))).toEqual([expect.stringMatching(/^group 1 sells/)]);
    expect(sold(render({ ...dusty(0, 'unknown'), outcome: 'linked' }))).toEqual([expect.stringMatching(/^group 1 sells/)]);
    expect(sold(render({ ...dusty(6.66, 'unknown'), outcome: 'linked' }))).toEqual([expect.stringMatching(/^found group 1 sells 6\.66%/)]);
  });

  test('several sellers on the chart: each has its own name and its own share', () => {
    const holder = { address: '0xbig', tokens: coins(500_000), supplyPct: 0.4 };
    const said = notes(render({ clusters: { data: { ...report(coins(1_000_000)), largestHolder: holder } }, outcome: 'all' })).join();
    expect(said).toMatch(/linked wallets sell 0\.8%/);
    expect(said).toMatch(/largest among analysed sells 0\.4%/);
    expect(said).not.toContain('of supply sells');
  });
});

describe('wallets are not fully checked', () => {
  /** Like DEEP: the check did not finish, a part of the group is found, the largest holder is outside it. */
  const partial = (tokens = coins(1_000_000)): ClusterReport => {
    const found = report(tokens);
    return { ...found, check: { ...found.check, status: 'unknown', detail: 'At least 0.8% is held together' }, largestHolder: { address: '0xbig', tokens: coins(500_000), supplyPct: 0.4 } };
  };

  test("the outcome is 'You sell first'; the found part of the group and 'All big sellers' have an upper bound, it is not presented as exact for all", () => {
    for (const data of [partial(), partial('0'), { ...partial(), clusters: [] }]) {
      const found = data.clusters.some((c) => c.tokens !== '0');
      const quote = { amountUsd: 1_000, x: model(state({ clusters: { data } })).base, data: { returnedUsd: 960, queueUsd: 2, stamp: curve.stamp } };
      for (const part of [{}, { base: quote }, { outcome: 'linked' as const }, { outcome: 'all' as const }]) {
        const markup = render({ clusters: { data }, ...part });
        const [you, linked, all, , sui, holder] = ways(markup);
        // The share covers only the found ones: the phrase says it, the row does not have it.
        expect([you, linked, holder, all].map((o) => o!.name)).toEqual(['You sell first', found ? 'Linked wallets sell' : 'Linked wallets sell first',
          'Largest holder sells 0.4%', 'Big sellers sell']);
        // Nobody was found, so there is nothing to base a bound on.
        expect(linked!.sum).toMatch(found ? /^under \$\d+$/ : /^Not checked$/);
        expect(holder!.sum).toMatch(/^\$\d+$/);
        expect(all!.sum).toMatch(/^under \$\d+$/);
        if (!found) expect(markup.split('Linked wallets sell first</span>')[1]!.split('</div>')[0]).not.toContain('<svg');
        // Only what has an amount can be selected; "SUI falls 10%" does not depend on the selection.
        const on = 'outcome' in part && (part.outcome === 'all' || found) ? part.outcome! : 'you';
        expect(ways(markup).filter((o) => o.on)).toEqual([{ you, linked, all }[on]]);
        expect(main(markup)).toContain({ you: 'and you sell first.', linked: 'and linked wallets we found sell their 0.8% of supply first.', all: `and all big sellers we found sell their ${found ? 1.2 : 0.4}% of supply first.` }[on]);
        expect([sui!.name, sui!.sum]).toEqual(['SUI falls 10%', expect.stringMatching(/^\$8\d\d$/)]);
        // The worst outcome is named only when all of them have an amount.
        expect(/worst case/i.test(main(markup))).toBe(found);
      }
    }
  });

  test('on a phone every row of the list is one line: the report arrived and nothing below shifted', () => {
    const css = ['tokens', 'system'].map((name) => readFileSync(`components/ink/${name}.css`, 'utf8')).join('\n');
    const [, gap, size, tight] = css.match(/^@container \(max-width: \d+px\) \{ \.ti-scenario \{ gap: var\(--space-(\d)\); font-size: (\d+)px; letter-spacing: -(\.\d+)em; \} \}/m)!;
    const space = Number(css.match(new RegExp(`--space-${gap}: (\\d+)px`))![1]), pens = Number(css.match(/^\.pen-value \{.*font-size: (\d+)px/m)![1]);
    const pen = fontWidth('public/fonts/nanum-pen.ttf');
    const seen = new Set<string>();
    // The group has as many coins as its share means: 0.8% is a million. The mint right is live, so the row "The
    // creator mints 1%" is there too.
    for (const pct of [0.002, 0.8, 6.66, 16.69, 54.44]) for (const amountUsd of [100, 1_000, 2_000, 9_999, 20_000]) {
      const found = partial(coins(pct * 1_250_000)), clusters = { data: { ...found, clusters: [{ ...found.clusters[0]!, supplyPct: pct }] } };
      const rows = ways(render({ clusters, amountUsd, wider: { data: curve }, token: { data: token('danger') } }));
      expect(rows.map(({ name }) => name)).toContain('The creator mints 1%');
      // The minting row arrives with the token, before the wallet report: its height does not depend on the report.
      for (const { name, sum } of rows.filter((row) => row.name !== 'The creator mints 1%')) {
        seen.add(name);
        const wide = (print(name) - name.length * Number(tight)) * Number(size) + space + pen(sum) * pens;
        expect([name, sum, wide <= 335]).toEqual([name, sum, true]);   // the list on a 375 px screen
      }
    }
    // The names do not depend on the share: they have neither "0.8%+" nor "under 0.01%".
    expect([...seen]).toEqual(['You sell first', 'Linked wallets sell', 'Big sellers sell', '1% of supply sells', 'SUI falls 10%', 'Largest holder sells 0.4%']);
  });

  test('a bound does not soften the verdict and does not add a tick', () => {
    for (const outcome of ['you', 'linked', 'all'] as const) {
      const markup = render({ clusters: { data: partial() }, amountUsd: 100, outcome });
      expect(level(markup)).not.toMatch(/^Safe/);
    }
    // Everything is checked, only the creator sells and has only a bound: "Safe" relies on your own exit, and the
    // bound itself has no tick.
    const picked = ways(render({ ...safeDeep(), outcome: 'all' })).find((o) => o.on)!;
    expect(picked).toEqual({ name: 'The creator sells 54.44%', sum: 'under $33', on: true });
  });

  test('the found part does not soften the verdict, but its amount is not presented as the whole group; the map link stays', () => {
    const quote = { amountUsd: 1_000, x: { source: 'cluster', clusterId: 'g1' }, data: { returnedUsd: 960, queueUsd: 2, stamp: curve.stamp } } as const;
    const markup = render({ clusters: { data: partial() }, base: quote });
    expect(level(markup)).toBe('Danger. At least 3 linked wallets hold 0.8% of supply, and not every wallet was checked.');
    expect(text(markup)).not.toContain('$998');
    expect(markup).toContain('>Show the 3 linked wallets we found</a>');
    // The group sold everything, like DEEP: there are no amounts behind it at all, the link is the same.
    const sold = render({ clusters: { data: partial('0') }, amountUsd: 100 });
    expect(level(sold)).toBe('Thin ice. Linked wallets are not fully checked for your $100.');
    expect(sold).toContain('>Show the 3 linked wallets we found</a>');
  });

  test('two linked groups: the verdict and the link count the wallets of both, like the Holders row; when the check is complete, those of the largest', () => {
    const base = { amountUsd: 1_000, x: { source: 'cluster', clusterId: 'g1' }, data: { returnedUsd: 960, queueUsd: 2, stamp: curve.stamp } } as const;
    const two = (tokens: [string, string], check = partial().check) => {
      const { clusters: [first], ...rest } = partial(tokens[0]);
      const clusters = [first!, { ...first!, id: 'g2', wallets: ['0xe1', '0xe2'], supplyPct: 0.3, tokens: tokens[1] }, { ...first!, id: 'g3', kind: 'creator' as const, wallets: ['0xf1'] }];
      return render({ clusters: { data: { ...rest, clusters, check } }, base });
    };
    const [some, more] = [coins(400_000), coins(1_000_000)];
    // The second group sold everything: it is neither in the Holders row nor on the map. Both sold: the link is about
    // all found ones.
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

  test('the found part cannot be computed: the reason is in the check, not in the quote', () => {
    const m = model(state({ clusters: { data: partial() }, base: { amountUsd: 1_000, x: { source: 'cluster', clusterId: 'g1' }, data: { returnedUsd: 990, queueUsd: null, stamp: curve.stamp } } }));
    expect(m.answer.queueGap).toBeUndefined();
    expect(m.verdict!.reason).toMatchObject({ checkId: 'clusters', lossUsd: null });
  });
});

test("the linked group sold everything, like US: the row says so, the outcome is 'You sell first', the holder makes the queue", () => {
  const holder = { address: '0xbig', tokens: coins(500_000), supplyPct: 0.4 };
  const sold = { data: { ...report('0'), largestHolder: holder } };
  const markup = render({ clusters: sold, outcome: 'linked' });
  expect(sums(markup).map((o) => [o.name, o.on])).toEqual([['You sell first', true], ['1% of supply sells', false], ['SUI falls 10%', false], ['Largest holder sells 0.4%', false]]);
  expect(sellersOf(markup).slice(0, 2)).toEqual([{ name: 'Linked wallets sell first', sum: 'Already sold', on: false }, { name: 'All big sellers sell first', sum: 'No others', on: false }]);
  expect(model(state({ clusters: sold })).base).toEqual({ source: 'holder' });
  expect(model(state({ clusters: { data: report('0') } })).base).toEqual({ source: 'preset', supplyPct: 1 });
});

describe("'Worst case' is the smallest amount of the list on the right", () => {
  const holder = { address: '0xbig', tokens: coins(500_000), supplyPct: 0.4 };
  const group = report(coins(1_000_000)), both = { ...group, largestHolder: holder };
  const lowest = (markup: string) => Math.min(...sums(markup).map(({ sum }) => Number(sum.replace(/\D/g, ''))));
  const sumIn = (markup: string, name: string) => ways(markup).find((o) => o.name === name)!.sum;

  test('the condition is in the words of the row: who sells earlier', () => {
    const who = (data: ClusterReport) => worst(render({ ...scarce(), clusters: { data }, outcome: 'you' }))!.replace(/^Worst case \$[\d,]+ /, '');
    expect(who(both)).toBe('if all big sellers sell their 1.2% of supply first');
    expect(who(group)).toBe('if linked wallets sell their 0.8% of supply first');
    expect(who({ ...NONE, largestHolder: holder })).toBe('if the largest holder sells their 0.4% of supply first');
  });

  test('the share of supply is worse than all sellers: it is named, whatever outcome is in the phrase', () => {
    for (const data of [both, group, NONE]) for (const outcome of ['you', 'linked', 'all'] as const) {
      const markup = render({ clusters: { data }, outcome });
      expect(worst(markup)).toBe(`Worst case ${sumIn(markup, '1% of supply sells')} if 1% of supply sells first`);
      expect(sumIn(markup, '1% of supply sells')).toBe(usd(lowest(markup)));
    }
  });

  test("the creator can block sales: $0, also next to an 'under $…' bound", () => {
    for (const part of [{}, { clusters: { data: report(coins(400_000_000)) }, wider: { data: curve } }]) {
      expect(worst(render({ ...freezable(), ...part }))).toBe('Worst case $0 if the creator blocks sales');
    }
    expect(sumIn(render({ ...freezable(), clusters: { data: report(coins(400_000_000)) }, wider: { data: curve } }), 'Linked wallets sell 0.8%')).toMatch(/^under \$/);
  });

  test('a fall of SUI is worse than all sellers: it is named', () => {
    const { rights } = scarce().token.data;
    const markup = render({ token: { data: { ...token(), rights } }, clusters: { data: NONE }, outcome: 'you' });
    expect(worst(markup)).toBe(`Worst case ${sumIn(markup, 'SUI falls 10%')} if SUI falls 10%`);
    expect(sumIn(markup, 'SUI falls 10%')).toBe(usd(lowest(markup)));
  });

  test('the selected row is the worst: it says so; of equal amounts the top one is named', () => {
    expect(worst(render({ outcome: 1 }))).toBe('This is the worst case');
    // Minting 1% and selling 1% cost the same.
    const markup = render({ token: { data: token('danger') }, outcome: 'you' });
    expect(sumIn(markup, 'The creator mints 1%')).toBe(sumIn(markup, '1% of supply sells'));
    expect(worst(markup)).toMatch(/ if 1% of supply sells first$/);
  });

  test('under a dollar the worst is the smallest in cents, not the top row', () => {
    const cheap: CurveResponse = { ...curve, sell: curve.sell.map((point) => ({ ...point, usd: point.usd / 2_000 })) };
    const markup = render({ curve: { data: cheap }, outcome: 'you' }), rows = sums(markup);
    for (const { sum } of rows) expect(sum).toMatch(/^\$0\.\d\d$/);
    const least = rows.reduce((min, row) => (row.sum < min.sum ? row : min));
    expect(least.sum).not.toBe(rows[0]!.sum);
    expect(worst(markup)).toContain(`Worst case ${least.sum} if `);
  });

  test("at least one row is still computed or 'Not checked': the worst case is not named, even next to $0", () => {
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

  test("an 'under $…' bound is worse than an exact amount only while it is not above it", () => {
    const partial = (tokens: number) => {
      const data = report(coins(tokens));
      return render({ clusters: { data: { ...data, check: { ...data.check, status: 'unknown' } } }, wider: { data: curve }, outcome: 'you' });
    };
    const small = partial(1_000_000), equal = partial(10_000_000);
    expect(sumIn(small, 'Linked wallets sell')).toMatch(/^under \$9/);
    expect(worst(small)).toMatch(/^Worst case \$7\d\d if 1% of supply sells first$/);
    // The group and the share of supply are equal: the bound is the same amount rounded up, and more is sold behind
    // it.
    expect(worst(equal)).toBe(`Worst case ${sumIn(equal, 'Linked wallets sell')} if linked wallets we found sell their 0.8% of supply first`);
  });

  test('recorded coins: the list has nothing smaller than the named amount; a bound is rounded up, so it exceeds the exact one by at most a dollar', () => {
    for (const coin of [lofi, deep, safeDeep()]) for (const amountUsd of [100, 2_000, 20_000]) {
      const markup = render({ ...coin, amountUsd, outcome: 'you' }), said = worst(markup);
      if (ways(markup).some((o) => o.sum === 'Not checked')) expect(said).toBeUndefined();
      else expect(Number(said!.match(/\$([\d,]+)/)![1]!.replace(',', '')) - lowest(markup)).toBeLessThanOrEqual(said!.includes('under $') ? 1 : 0);
    }
  });
});

describe('a bound is not above the amount behind a smaller sale', () => {
  /** LOFI on 2026-12-26: the holder outside the group is large, and all together are already beyond the curve grid. */
  const wide = (heldPct = 4.75): ClusterReport => {
    const { largestHolder, ...rest } = lofi.clusters!.data!;
    return { ...rest, largestHolder: { ...largestHolder!, tokens: coins(heldPct * 10_000_000), supplyPct: heldPct } };
  };
  /** The exact quote: how much comes back behind the linked wallets. */
  const quoted = (queueUsd: number | null, part: Partial<ScreenState> = {}): Partial<ScreenState> => ({
    ...lofi, clusters: { data: wide() }, ...part,
    base: { amountUsd: 2_000, x: { source: 'cluster', clusterId: 'linked-1' }, data: { returnedUsd: 1_850, queueUsd, stamp: curve.stamp } },
  });
  const outcomeOf = (part: Partial<ScreenState>, id: OutcomeId) => model(state(part)).outcomes.find((o) => o.id === id)!;
  const rows = (part: Partial<ScreenState>) => Object.fromEntries(ways(render(part)).map(({ name, sum }) => [name, sum]));
  /** The bound behind everyone while nothing is known about the linked wallets: the quote failed. */
  const alone = outcomeOf(quoted(null), 'all');

  test('LOFI: linked ones sell 6.69%, exactly $19; all sell 11.45%, beyond the grid: not more', () => {
    expect(alone).toMatchObject({ atMost: true });
    expect(alone.usd).toBeGreaterThan(20);
    const part = quoted(19.3);
    expect(outcomeOf(part, 'linked')).toMatchObject({ usd: 19.3, quoted: true });
    expect(outcomeOf(part, 'linked').atMost).toBeFalsy();
    expect(outcomeOf(part, 'all')).toMatchObject({ usd: 19.3, atMost: true, quoted: false });
    expect(rows(part)).toMatchObject({ 'Linked wallets sell 6.69%': '$19', 'All big sellers sell 11.45%': 'under $20' });
  });

  test("the selected outcome, the verdict and 'This is the worst case' for LOFI are the same", () => {
    const part = quoted(19.3), before = model(state({ ...part, clusters: lofi.clusters! })), m = model(state(part));
    expect(m.answer).toMatchObject({ shown: 'linked', sumUsd: 19.3 });
    expect(m.verdict).toEqual(before.verdict);
    expect(ways(render(part)).filter((o) => o.on)).toEqual([{ name: 'Linked wallets sell 6.69%', sum: '$19', on: true }]);
    expect(worst(render(part))).toBe('This is the worst case');
    expect(worst(render({ ...part, outcome: 'you' }))).toBe('Worst case $19 if linked wallets sell their 6.69% of supply first');
    // All are selected: the amount is the same and the list has nothing worse.
    const all = render({ ...part, outcome: 'all' });
    expect(main(all)).toContain('under $20 back');
    expect(worst(all)).toBe('This is the worst case');
  });

  test('the creator holds more than the linked ones: the bound behind everyone is not above the amount behind the creator in the Holders row', () => {
    const { clusters: [group], ...rest } = wide();
    const creator = { ...group!, id: 'creator-1', kind: 'creator' as const, wallets: ['0xc'], tokens: coins(80_000_000), supplyPct: 8 };
    const both = quoted(25, { clusters: { data: { ...rest, clusters: [creator, group!] } } });
    const stress = { amountUsd: 2_000, x: { source: 'cluster', clusterId: 'creator-1' } as const, data: { returnedUsd: 1_850, queueUsd: 15, stamp: curve.stamp } };
    expect(outcomeOf(both, 'all')).toMatchObject({ usd: 25, atMost: true });
    expect(outcomeOf({ ...both, stress }, 'all')).toMatchObject({ usd: 15, atMost: true });
    expect(outcomeOf({ ...both, stress }, 'linked').usd).toBe(25);
  });

  test('a sale smaller than the quoted one: its bound is not lowered', () => {
    // The grid is cut: both the holder with 4.75% and the group with 6.69% are beyond it.
    const cut = { data: { ...lofi.curve!.data!, sell: lofi.curve!.data!.sell.filter((p) => p.tokens < 40_000_000) } };
    const held = (queueUsd: number | null) => outcomeOf(quoted(queueUsd, { curve: cut, wider: cut }), 'holder');
    expect(held(null)).toMatchObject({ atMost: true });
    expect(held(null).usd).toBeGreaterThan(20);
    expect(held(19.3)).toEqual(held(null));
  });

  test('an outcome without an amount is not a reference point and gets no bound', () => {
    expect(outcomeOf(quoted(null), 'linked')).toMatchObject({ usd: null });
    expect(outcomeOf(quoted(null), 'linked').atMost).toBeFalsy();
    expect(Number.isFinite(alone.usd)).toBe(true);
    // No sellers were found: how many coins will be sold is unknown.
    expect(outcomeOf(deep, 'linked')).toMatchObject({ usd: null, tokens: NaN });
    expect(outcomeOf(deep, 'all')).toMatchObject({ usd: 33, atMost: true });
  });

  test.each([[30_000, 182.4, 'under $183'], [1, 0.0102, 'under $0.02']])(
    'the curve has no amount behind everyone ($%s): the bound follows the smaller sale',
    (amountUsd, queueUsd, said) => {
      const stamp = curve.stamp, x = { source: 'cluster', clusterId: 'linked-1' } as const;
      // The grid is cut: it computes nothing behind all sellers, and even the full one has no $30,000 buy.
      const cut = amountUsd === 1 ? { data: { ...lofi.curve!.data!, sell: lofi.curve!.data!.sell.filter((p) => p.tokens < 40_000_000) } } : lofi.curve!;
      const answered = (queue: number | null) => ({
        ...quoted(null, { amountUsd, curve: cut, wider: cut }), base: { amountUsd, x, data: { returnedUsd: 0.5 * amountUsd, queueUsd: queue, stamp } },
      });
      const part = answered(queueUsd);
      expect(outcomeOf(part, 'all')).toMatchObject({ usd: queueUsd, atMost: true });
      expect(rows(part)['All big sellers sell 11.45%']).toBe(said);
      // There is no smaller sale with an amount: as it was.
      expect(outcomeOf(answered(null), 'all').usd).toBe(model(state(answered(null))).sellers!.holder!.usd);
    },
  );

  test('the selected outcome with a failed quote beyond the grid: the bound follows the smaller sale; while the quote is on its way it is empty', () => {
    const amountUsd = 30_000, x = { source: 'cluster', clusterId: 'linked-1' } as const;
    // The holder sells less than the group and has a quote.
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

  test("already $0 behind the linked ones: $0 behind everyone too, not 'under $0'", () => {
    expect(rows(quoted(0))).toMatchObject({ 'Linked wallets sell 6.69%': '$0', 'All big sellers sell 11.45%': '$0' });
  });

  test("'1% of supply sells' is a regular row of the list: it lowers the bound behind a larger sale and is lowered itself", () => {
    const x = { source: 'preset', supplyPct: 1 } as const;
    const stress = { amountUsd: 2_000, x, data: { returnedUsd: 1_990, queueUsd: 20.5, stamp: curve.stamp } };
    // DEEP: both 1% of supply and the creator with 54% are beyond the grid.
    expect(rows(deep)).toMatchObject({ 'Big sellers sell': 'under $33' });
    expect(rows({ ...deep, stress })).toMatchObject({ '1% of supply sells': '$21', 'Big sellers sell': 'under $21' });
    const held = { ...deep.clusters!.data!, largestHolder: { address: '0xbig', tokens: '50000000000000', supplyPct: 0.5 } };
    const base = { ...stress, x: { source: 'holder' } as const };
    expect(rows({ ...deep, clusters: { data: held }, base })).toMatchObject({ 'Largest holder sells 0.5%': '$21', '1% of supply sells': 'under $21' });
  });

  test('an own scenario with the same sellers and the Holders row have the same amount as the outcome', () => {
    const part = quoted(19.3, { outcome: 'all' }), m = model(state(part));
    const ids = eventsOf('all', screenEvents(lofi.token!.data, m), m.base);
    const mine = render(part, { own: { at: inTurn(ids, lastStep), sellAt: lastStep } });
    expect(ids).toHaveLength(3);
    expect(main(mine)).toContain('under $20 back');
    expect(ways(mine).filter((o) => o.on).map((o) => o.sum)).toEqual(['under $20']);
    // The holder sells more than the group: its bound is lowered both in the list and in the Holders row.
    const big = model(state(quoted(19.3, { clusters: { data: wide(9) } })));
    expect(sumOf(big, 'holder')).toBe(19.3);
    expect(big.sellers!.holder).toEqual({ usd: 19.3, atMost: true });
  });
});

const besley = fontWidth('public/fonts/besley-400.ttf'), widths = new Map<string, number>();
const print = (words: string) => widths.get(words) ?? widths.set(words, besley(words)).get(words)!;
/** Whether a rule with this `@media` applies on a screen of this width; without a condition it always does. */
const onScreen = (media: string, screen: number) => media.split(', ').some((part) => [...part.matchAll(/(min|max)-width: (\d+)px/g)]
  .every(([, side, px]) => (side === 'min' ? screen >= Number(px) : screen <= Number(px))));
/** How many lines a text takes; `measure` is the line width at size 1. */
const lines = (words: string, size: number, width: number, measure = print) => words.split(' ').reduce(([n, line], word) => {
  const next = line ? `${line} ${word}` : word;
  return measure(next) * size > Math.min(width, 62 * print('0') * size) ? [n + 1, word] as const : [n, next] as const;
}, [1, ''] as readonly [number, string])[0];

test('the space under the phrase fits the longest text exactly: an answer shifts nothing, and there is no more than one empty line', () => {
  // The `.under` rules in order: the last one that matches wins.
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
  // The live curve covers all sellers, so "Worst case" is named.
  const whole = { ...lofi.curve!.data!, sell: [...lofi.curve!.data!.sell, { tokens: 100_000_000, usd: 39_600 }] };
  const group390 = (['you', 'linked', 'holder', 'all', 1] as const).map((outcome) => under(render({ ...lofi, wider: { data: whole }, outcome })));
  expect(group390[1]!.fine).toMatch(/^Worst case /);
  // An incomplete check with two large groups: the verdict line has the wallets and the share of both.
  const crowd = (n: number, supplyPct: number) => ({ ...group.clusters[0]!, id: `g${n}`, wallets: Array.from({ length: n }, (_, i) => `0x${n}${i}`), supplyPct });
  const two = under(render({ clusters: { data: { ...group, clusters: [crowd(1_390, 16.69), crowd(120, 11.24)], check: { ...group.check, status: 'unknown' } } },
    base: { amountUsd: 1_000, x: { source: 'cluster', clusterId: 'g1390' }, data: { returnedUsd: 960, queueUsd: 2, stamp: curve.stamp } } }));
  expect(two.level).toBe('Danger. At least 1510 linked wallets hold 27.93% of supply, and not every wallet was checked.');
  // The longest answer about a group: many wallets, a share with decimals and the price of their coins.
  const known = (['linked', 'you', 'all'] as const).map((outcome) => under(render({ ...lofi, clusters: { data: { ...lofi.clusters!.data!, clusters: [{ ...lofi.clusters!.data!.clusters[0]!, wallets: Array.from({ length: 1_390 }, (_, n) => `0xb${n}`), supplyPct: 16.69 }] } }, wider: { data: whole }, outcome })));
  expect(known[0]!.level).toBe('Danger. 1390 linked wallets hold 16.69% of supply, $328K on paper. Selling about $7.1K drops the price 20%.');
  // "Safe." with the creator's share: DEEP with all checks, at any amount and with any outcome.
  const safe = (['you', 'holder', 'all', 1] as const).flatMap((outcome) => [100, 1_000, 20_000].map((amountUsd) => under(render({ ...safeDeep(), outcome, amountUsd }))));
  for (const s of safe) expect(s.level).toBe('Safe if you sell first. The creator holds 54.44% of supply.');
  // A holder of 5% of supply beyond the grid: a bound and the longest condition together.
  const whale = { ...NONE, largestHolder: { ...holder, tokens: coins(50_000_000), supplyPct: 5 } };
  const seen = [undefined, group, NONE, whale, { ...group, largestHolder: holder }, { ...NONE, largestHolder: holder }, { ...group, check: { ...group.check, status: 'unknown' as const } }]
    .flatMap((data) => tokens.flatMap((data2) => (['you', 'linked', 'holder', 'all', 1] as const).flatMap((outcome) => [100, 1_000, 20_000].map((amountUsd) => {
      const markup = render({ clusters: { data }, wider: { data: curve }, token: { data: data2 }, outcome, amountUsd });
      return under(markup);
    })))).concat(group390, two, safe, known);
  expect(Math.max(...seen.map((s) => lines(s.fine, 16, 280)))).toBeLessThanOrEqual(3);
  // The column is the screen without 20 px margins; from 861 px the outcomes are next to it and the margins are 3.33%
  // of the screen. Besides phones, these are the edges of every rule.
  for (const [screen, width] of [[320, 280], [328, 288], [344, 304], [345, 305], [360, 320], [375, 335], [390, 350], [395, 355], [396, 356], [430, 390], [445, 405], [460, 420], [500, 460], [519, 479], [545, 505], [546, 506], [551, 511], [861, 467.6], [874, 479.8], [900, 504.1], [901, 505]] as const) {
    const held = rules.filter(({ on }) => on(screen)).at(-1)!.px;
    // The verdict is 18 px and at least two lines, the worst case is 16 px with 12 px above it, both with line-height
    // 1.35.
    const height = (s: typeof seen[number]) => Math.max(2, lines(s.level, 18, width)) * 24.3 + (s.fine ? 12 + lines(s.fine, 16, width) * 21.6 : 0);
    const tallest = Math.max(...seen.map(height));
    expect([screen, tallest <= held, held - tallest < 24.3]).toEqual([screen, true, true]);
  }
});

test('the space under the claims of a post fits the longest answer at any width: the statuses do not shift the facts', () => {
  const statuses = ['supported', 'contradicted', 'not checkable'] as const;
  const lp = { ...token(), lp: { id: 'lp' as const, status: 'ok' as const, title: 'Liquidity', detail: '', source: 'Sui GraphQL' } };
  const whys = [...new Set((['safety', 'holders', 'liquidity', 'price_target', 'other'] as const).flatMap((type) => statuses.flatMap((status) =>
    ['Mint is renounced', 'liquidity is locked', 'liquidity is $5M deep', 'safe'].flatMap((quote) =>
      [token('danger'), token('unknown'), lp, undefined, ...rightsAnswers()].map((data) => whyOf({ quote, type }, status, data, 'below'))))))];
  // The answer has at most 50 claims (/api/explain).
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
  // A scrollbar on a computer takes up to 17 px, and @media counts it too.
  for (const bar of [0, 17]) for (let screen = bar ? 400 : 320; screen <= 1440; screen++) {
    const all = screen - bar - 2 * Math.max(20, Math.min(screen * 0.0333, 48)), limit = 60 * print('0') * 16;   // `.detail p` — 60ch
    // From 861 px the explanation is a third column: next to it are 190 px and two gaps of 20.
    const why = rows(whys, 16, Math.min(limit, screen > 860 ? (all - 230) / 2 : all));
    expect([screen, why <= held('.from-post .rights p', screen)]).toEqual([screen, true]);
    expect([screen, rows(heads, 19, all) <= held('.from-post h2', screen)]).toEqual([screen, true]);
    expect([screen, rows([source], 16, Math.min(limit, all)) <= held('.from-post .rights + .fine', screen)]).toEqual([screen, true]);
  }
  // There is no spare space: one number of lines does not fit all screens.
  for (const [screen, why, head, fine] of [[320, 3, 3, 2], [400, 2, 2, 2], [860, 2, 1, 1], [861, 3, 1, 1], [1440, 2, 1, 1]] as const) {
    expect([screen, held('.from-post .rights p', screen), held('.from-post h2', screen), held('.from-post .rights + .fine', screen)]).toEqual([screen, why, head, fine]);
  }
  // The status column is as wide as the longest word from the start, so on a phone the quote next to it does not wrap
  // again. 14 px on the left, 4 more for the ring, 1.3em for the tick. The answer is in 30 px pen (`.pen-small`),
  // "Not checked" is in print because there is no answer.
  const column = Number(css.match(/^\.from-post \.ans \{ min-width: (\d+)px/m)![1]), pen = fontWidth('public/fonts/nanum-pen.ttf');
  const words = [pen('supported') * 30 + 1.3 * 16, pen('contradicted') * 30 + 4, pen('not checkable') * 30, print('Not checked') * 16];
  for (const width of words) expect(width + 14).toBeLessThanOrEqual(column);
  // The word is taller than a printed line but does not make the line taller: before the answer the line is empty.
  expect(css).toMatch(/^\.from-post \.ans \.ti-pen \{ line-height: 0;/m);
});

test('space under the loss and break-even: any outcome fits at any loss', () => {
  const bold = fontWidth('public/fonts/besley-800.ttf'), pen = fontWidth('public/fonts/nanum-pen.ttf');
  const css = readFileSync('components/ink/screens.css', 'utf8');
  const rules = [...css.matchAll(/^(?:@container \(max-width: (\d+)px\) \{ )?main > \.check > \.main \.print-lead \{ min-height: calc\((\d) \* 1\.35em \+ 8px\)/gm)]
    .map(([, max, rows]) => ({ max: Number(max ?? Infinity), rows: Number(rows) }));
  const own = Number(readFileSync('components/ink/system.css', 'utf8').match(/^@container \(max-width: (\d+)px\) \{ \.ti-verdict \.ti-even \.ti-nowrap \{ display: block; \} \}$/m)![1]);
  // The longest phrase is a holder without a full scan: "among analysed wallets".
  const stories = [...(['you', 'linked', 'holder', 'all', 1] as const).map((id) => outcomeText(id)), outcomeText('holder', true)]
    .flatMap((story) => [story, withTheirs(story, { pct: 16.67 }), ...(/linked|all big/.test(story) ? [withTheirs(story, { pct: 16.67, found: true })] : [])]);
  const short = stories.flatMap((story) => [950, 570, 90, 10, 1].flatMap((back) => {
    const lead = html(<Verdict token="LOFI" amount={1_000} back={back} breakEven={(1_000 / back - 1) * 100} reason={`${story.replace(/^If/, 'if')}.`} />);
    const [, loss, reason, even, rise, up] = lead.match(/<b>(.*?)<\/b> (.*?)<span class="ti-even">(.*?) <span class="ti-nowrap">(.*?) <span[^>]*>(.*?)<\/span>/)!;
    // The loss is bold, the rise is in pen at 1.75 of the size and on the same line as the word "rise".
    const first = (line: string) => print(line) + (line.startsWith(loss!) ? bold(loss!) - print(loss!) : 0);
    const last = (line: string) => (line.endsWith('#') ? print(line.slice(0, -1) + `${rise} `) + pen(text(up!)) * 1.75 : print(line));
    // On a phone the number has a line of its own.
    const under = (width: number) => (width <= own ? lines(even!, 18, width) + lines('#', 18, width, last) : lines(`${even} #`, 18, width, last));
    return Array.from({ length: 621 }, (_, i) => 280 + i)
      .filter((width) => lines(`${loss} ${reason}`, 18, width, first) + under(width) > rules.filter(({ max }) => width <= max).at(-1)!.rows)
      .map((width) => `${story} ${loss} ${width}`);
  }));
  expect(rules).toHaveLength(4);
  expect(short).toEqual([]);
});

test('the break-even does not move when the wallets come: the sentence above it has space for them from the start', () => {
  const bold = fontWidth('public/fonts/besley-800.ttf'), group = report(coins(1_000_000));
  const crowd = { ...group, clusters: [{ ...group.clusters[0]!, supplyPct: 16.69 }] };
  const checks = [render({ token: {}, curve: {}, clusters: {} }), render({ clusters: {} }), render({ clusters: { data: NONE } }), render({ clusters: { data: crowd } }), render({ ...lofi, outcome: 1 })].map((markup) => {
    const [, room, said, even] = /data-room="(.*?)"><div>(.*?)<\/div><\/div>(.*)/.exec(lead(markup))!;
    expect(text(even!)).toMatch(/^To break even, the price has to rise/);
    return { room, said: text(said!) };
  });
  expect(checks.map(({ said }) => said.replace(/^.* before you bought and /, ''))).toEqual([
    'you sell first.', 'you sell first.', 'you sell first.', 'linked wallets sell their 16.69% of supply first.', '1% of supply sells first.']);
  expect(new Set(checks.map(({ room }) => room))).toEqual(new Set(['−50% if price returns to where it was before you bought and linked wallets sell their 16.67% of supply first.']));
  const width = (line: string) => { const [loss = ''] = line.match(/^−\d+%/) ?? []; return bold(loss) + print(line.slice(loss.length)); };
  for (const { room, said } of checks) {
    for (let box = 280; box <= 1_000; box++) expect([box, lines(said, 18, box, width) <= lines(room!, 18, box, width)]).toEqual([box, true]);
  }
  expect(text(lead(render(trap())))).toContain('A higher price changes nothing.');
});

test("'Fix this trade' and 'Share' wait for the amount, like 'Watch'", () => {
  const off = (part: Partial<ScreenState>) => [...render(part).matchAll(/<button[^>]*>(Fix this trade|Buy safely|Share|Watch)</g)]
    .filter(([tag]) => tag.includes('disabled=""')).map(([, name]) => name!);
  expect(off({ curve: {} })).toEqual(['Fix this trade', 'Watch', 'Share']);
  expect(off({ token: {}, curve: {}, clusters: {} })).toEqual(['Fix this trade', 'Watch', 'Share']);
  // There is an amount but the wallets are still on their way: only "Watch" waits.
  expect(off({ clusters: {} })).toEqual(['Watch']);
  expect(off({})).toEqual([]);
});

describe('map link and another coin', () => {
  test("'Show the N linked wallets' is about the largest group and leads to the map with the same amount; no group, no link", () => {
    const link = (part: Partial<ScreenState> = {}) => render(part).match(/<a class="ti-text[^>]*href="([^"]*)"[^>]*>(Show the [^<]*)<\/a>/)?.slice(1);
    const { clusters: [group], ...rest } = report(coins(1_000_000));
    const second = { ...group!, id: 'g2', wallets: ['0xe1', '0xe2'], supplyPct: 0.1 };
    expect(link({ amountUsd: 500, clusters: { data: { ...rest, clusters: [{ ...group!, id: 'c', kind: 'creator' }, group!, second] } }, wider: { data: curve } }))
      .toEqual([`/t/${encodeURIComponent(LOFI)}/map?amount=500`, 'Show the 3 linked wallets']);
    for (const clusters of [{ data: NONE }, { data: report(coins(1), 'creator') }, {}, down]) expect(link({ clusters })).toBeUndefined();
    // The group sold everything: there is no amount for it, and the link says why. On a phone it takes two lines:
    // the link wraps instead of being wider than the screen.
    expect(link({ clusters: { data: report('0') } })![1]).toBe('Show the 3 linked wallets, they hold nothing now');
    expect(sellersOf(render({ clusters: { data: report('0') } })).map((o) => o.sum)).toEqual(['Already sold', 'None found']);
    expect(readFileSync('components/ink/screens.css', 'utf8')).toMatch(/\.own-open \+ \.map-open \{[^}]*width: fit-content/);
  });

  test('the triangle at the coin moves focus to the search field in the header', () => {
    // Of its own page: the old one can still be under it.
    const focus = vi.fn();
    const page = { querySelector: (path: string) => (path === '.ti-topbar input' ? { focus } : null) };
    const phrase = elements(() => TokenView({ ...handlers, state: state() })).find((e) => e.type === Verdict)!;
    const button = elements(() => phrase.props.title as ReactNode).find((e) => e.props['aria-label'] === 'Check another token')!;
    button.props.onClick!({ currentTarget: { closest: (path: string) => (path === '.ti-page' ? page : null) } } as never);
    expect(focus).toHaveBeenCalledOnce();
  });
});

test('load: contract code and connection failure', async () => {
  const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
  expect(await load('/x', undefined, reply(200, { a: 1 }))).toEqual({ data: { a: 1 } });
  expect(await load('/x', {}, reply(422, { error: { code: 'NO_MARKET', message: 'm' } }))).toEqual({ error: { code: 'NO_MARKET', message: 'm' } });
  expect(await load('/x', {}, reply(500, {}))).toMatchObject({ error: { code: 'UPSTREAM_UNAVAILABLE' } });
  expect(await load('/x', undefined, (async () => { throw new Error('offline'); }) as typeof fetch)).toMatchObject({ error: { code: 'UPSTREAM_UNAVAILABLE' } });
});

describe('one retry of /api/clusters after /api/token', () => {
  const unknown: ClusterReport = { ...NONE, check: { ...NONE.check, status: 'unknown', detail: 'first pool is unknown' } };
  const good = report(coins(1_000_000));
  const server = (...bodies: unknown[]) => vi.fn(async () => {
    const body = bodies.shift() as object;
    return new Response(JSON.stringify(body), { status: 'error' in body ? 502 : 200 });
  });
  const arrived = Promise.resolve({ data: token() });

  test.each([['unknown', unknown], ['error', down]])('first response is %s: wait for token, then one retry', async (_, first) => {
    const request = server(first, good);
    let arrive!: (value: { data: TokenResponse }) => void;
    const answer = loadClusters('/c', new Promise((resolve) => { arrive = resolve; }), request);
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    arrive({ data: token() });
    const clusters = await answer;
    expect(request).toHaveBeenCalledTimes(2);
    expect(text(fact(render({ clusters }), 'Holders'))).toContain('3 linked wallets');
  });

  test('the second one is unknown too: it is shown, there is no third request', async () => {
    const request = server(unknown, unknown, good);
    const clusters = await loadClusters('/c', arrived, request);
    expect(request).toHaveBeenCalledTimes(2);
    expect(clusters).toEqual({ data: unknown });
    expect(text(fact(render({ clusters }), 'Holders'))).toContain('Not checked');
  });

  test('the retry returned an error: the report of the first response stays', async () => {
    const request = server(unknown, down);
    expect(await loadClusters('/c', arrived, request)).toEqual({ data: unknown });
    expect(request).toHaveBeenCalledTimes(2);
  });

  test('the first response is good or token failed: no retry', async () => {
    const request = server(good);
    expect(await loadClusters('/c', arrived, request)).toEqual({ data: good });
    const failed = server(unknown);
    expect(await loadClusters('/c', Promise.resolve(down), failed)).toEqual({ data: unknown });
    expect([request.mock.calls.length, failed.mock.calls.length]).toEqual([1, 1]);
  });
});

describe("the verdict does not depend on the 'who sells first' switch", () => {
  const clusters = { data: { ...report(coins(1_000_000)), largestHolder: { address: '0xd9', tokens: coins(2_000_000), supplyPct: 0.2 } } };
  const x = { source: 'cluster', clusterId: 'g1' } as const;
  const choices = [['linked', x], ['holder', { source: 'holder' }], [0.2, { source: 'preset', supplyPct: 0.2 }]] as const;
  const answer = { returnedUsd: 960, queueUsd: 400, stamp: { source: 'Cetus Aggregator', at } };
  const base = { amountUsd: 1_000, x, data: answer };

  test('the responses arrived: the verdict and the reason are the same, the figures are those of the selected source', () => {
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

  test('no response for the group: the verdict is the same as before the stop; NaN does not give solid', () => {
    const [outcome, source] = choices[2];
    const stress = { amountUsd: 1_000, x: source, data: { ...answer, returnedUsd: 500 } };
    const before = model(state({ clusters, outcome })).verdict;
    expect(model(state({ clusters, outcome, stress })).verdict).toEqual(before);
    expect(model(state({ clusters, outcome, stress, base: { amountUsd: 1_000, x, ...down } })).verdict).toEqual(before);
    const blank = { ...base, data: { ...answer, queueUsd: null } };
    expect(model(state({ clusters, outcome, base: blank })).verdict!.level).not.toBe('solid');
  });

  test('one extra request per amount and group', () => {
    const at1000 = { clusters, outcome: 0.2 as const, settled: 1_000 };
    const first = dueQuote(state(at1000))!;
    expect(first.x).toEqual(choices[2][1]);
    const second = dueQuote(state({ ...at1000, stress: first }))!;
    expect(second).toEqual({ amountUsd: 1_000, x });
    expect(dueQuote(state({ ...at1000, stress: first, base: second }))).toBeUndefined();
    // Switched to the group: its response is already there or on its way.
    expect(dueQuote(state({ ...at1000, outcome: 'linked', stress: first, base: second }))).toBeUndefined();
    // "You sell first" and "All" add no requests of their own.
    expect(dueQuote(state({ ...at1000, outcome: 'all', base: second }))).toBeUndefined();
  });
});

describe('answer and reasons', () => {
  const answer = (part: Partial<ScreenState> = {}) => main(render(part));
  const unverified = (): TokenResponse => {
    const t = token();
    return { ...t, sellable: { ...t.sellable, status: 'unknown', detail: 'No test sale' } };
  };

  test('verdict unverified: not Safe, and the amount is not called safe', () => {
    expect(level(render({ amountUsd: 100 }))).toMatch(/^Safe\./);
    expect(text(render({ amountUsd: 100 }))).toContain('ice holds up to $928');
    expect(text(render({ amountUsd: 100 }))).toContain('Buy safely');
    for (const part of [{ token: { data: unverified() } }, { clusters: {} }, { clusters: down }, { token: down }]) {
      const markup = render({ amountUsd: 100, ...part });
      expect(level(markup)).toMatch(/^Thin ice\./);
      // "Safe amount not checked" on the ruler does not promise anything safe.
      expect(text(markup).replace('Safe amount not checked', '')).not.toMatch(/Safe|Buy safely|ice holds up to/);
      expect(markup).not.toContain('ti-hatch-wide');
    }
    // Still computing: empty; could not check: "Safe amount not checked".
    const limit = (part: Partial<ScreenState>) => text(render({ amountUsd: 100, ...part }).match(/class="ti-ruler-ends">.*?<\/div>/)![0].replace(/^[^>]*>/, ''));
    expect(limit({ clusters: {} })).toBe('$100 $20,000');
    for (const part of [{ token: { data: unverified() } }, { clusters: down }, { token: down }]) expect(limit(part)).toBe('$100 Safe amount not checked $20,000');
  });

  test("'Safe' only for solid; a check that did not arrive is named", () => {
    const clean = { clusters: { data: NONE } };
    expect(level(render({ ...clean, amountUsd: 100 }))).toMatch(/^Safe\./);
    for (const [part, why] of [
      [{ clusters: {}, amountUsd: 100 }, 'still checking linked wallets'],
      [{ ...clean, amountUsd: 2_000 }, 'Your sale'],       // your own loss is above the threshold: the amount is already in the phrase
    ] as const) {
      expect(model(state(part)).verdict!.level).toBe('cracking');
      expect(level(render(part))).toMatch(/^Thin ice\./);
      expect(level(render(part))).toContain(why);
    }
    // There is no curve: the screen has no verdict, and in the model it is not green.
    expect(model(state({ ...clean, curve: down, amountUsd: 100 })).verdict).toMatchObject({ level: 'cracking', reason: { checkId: 'exit', lossUsd: null } });
  });

  test("'Safe.' has a reason, and with a large creator share that share too; the level does not change because of it", () => {
    expect(level(render({ clusters: { data: NONE }, amountUsd: 100 }))).toMatch(/^Safe\. Your sale lowers the price by [\d.]+%, and the pool fee is 0\.25%\.$/);
    for (const [supplyPct, said] of [[54.435, '54.44%'], [CRACKING_CLUSTER_SUPPLY_PCT, '5%']] as const) {
      const part = safeDeep(supplyPct);
      expect(model(state(part)).verdict!.level).toBe('solid');
      // The condition follows the creator's share, not whose outcome is in the phrase.
      for (const outcome of ['you', 'all', 1] as const) {
        expect(level(render({ ...part, outcome }))).toBe(`Safe if you sell first. The creator holds ${said} of supply.`);
      }
      expect(text(render(part))).toContain('Buy with limits');
      expect(text(render(part))).not.toContain('Buy safely');
    }
    const small = safeDeep(4.99);
    expect(model(state(small)).verdict!.level).toBe('solid');
    expect(level(render({ ...small, outcome: 'you' }))).toMatch(/^Safe\. Your sale lowers the price by [\d.]+%, and the pool fee is [\d.]+%\.$/);
    // Another outcome is in the phrase: the reason is still there.
    expect(level(render({ ...small, outcome: 1 }))).toMatch(/^Safe\. If price returns .*\.$/);
    expect(text(render(small))).toContain('Buy safely');
    // The verdict is not solid: the reason is the same, without the creator's share.
    expect(level(render({ clusters: { data: { ...report(coins(1_000_000), 'creator'), clusters: [{ ...report(coins(1_000_000), 'creator').clusters[0]!, supplyPct: 40 }] } } }))).not.toContain('The creator holds');
  });

  test("the creator's sale is visible in the outcomes: alone, the creator is named; with several sellers it is 'All big sellers', with an incomplete check 'Big sellers'", () => {
    const rows = (part: Partial<ScreenState>) => ways(render(part)).map(({ name, sum }) => `${name}: ${sum}`);
    expect(rows(safeDeep())).toContain('The creator sells 54.44%: under $33');
    expect(rows(safeDeep()).join()).not.toContain('All big sellers');
    // A small share of the creator is no big seller.
    expect(rows(safeDeep(4.99))).toContain('All big sellers sell first: None found');
    expect(rows(safeDeep(4.99)).join()).not.toContain('creator sells');
    // There is an amount: the same name in the phrase and in "Worst case", and the verdict does not mention an
    // unchecked sale.
    const { clusters: [creator], ...rest } = report(coins(100_000), 'creator');
    const known = { amountUsd: 100, clusters: { data: { ...rest, clusters: [{ ...creator!, supplyPct: 40 }] } } };
    expect(rows(known)).toContain(`The creator sells 40%: ${usd(sumOf(model(state(known)), 'all')!)}`);
    expect(answer({ ...known, outcome: 'all' })).toContain(' and the creator sells their 40% of supply first.');
    expect(answer({ ...known, ...scarce(), outcome: 'you' })).toMatch(/Worst case \$\d+ if the creator sells their 40% of supply first/);
    expect(level(render(known))).toBe('Safe if you sell first. The creator holds 40% of supply.');
    // There is another seller next to it.
    const holder = { address: '0xbig', tokens: coins(1_000), supplyPct: 0.4 };
    expect(rows({ ...known, clusters: { data: { ...known.clusters.data, largestHolder: holder } } }).join()).toMatch(/All big sellers sell 40\.4%/);
    expect(rows(deep)).toContain('Big sellers sell: under $33');
  });

  test('selling is impossible or there is no market: No way out and what to do; buying is not offered', () => {
    for (const part of [trap(), { curve: noMarket }]) {
      const markup = render(part);
      expect(level(markup)).toMatch(/^No way out\./);
      expect(text(markup)).toContain('What to do Don’t buy it.');
      expect(text(markup)).not.toMatch(/ice holds up to|Fix this trade|Buy safely/);
      expect(ways(markup)).toEqual([]);
    }
    expect(text(render(trap()))).toContain('no amount is safe here');
  });

  test('selling is impossible: the main amount is $0, as on the card; the screen has no exit amounts', () => {
    expect(answer(trap())).toContain('$0 back −100% because sales are blocked.');
    expect(answer(trap())).not.toMatch(/worst case|sells? first|break even/i);
    // The phrase named the reason, so only the word is left to the verdict.
    expect(level(render(trap()))).toBe('No way out.');
    const m = model(state(trap()));
    expect(m.answer).toMatchObject({ sumUsd: 0, shown: undefined });
    const seen = text(render(trap()));
    for (const o of model(state()).outcomes) expect(seen).not.toContain(usd(o.usd!));
    expect(seen).toContain('you can’t sell');
    // Buying what cannot be sold is not offered, and a panel opened before the sellability response is removed.
    expect(text(render())).toContain('Fix this trade');
    const opened = text(render({ ...trap(), fixUsd: 1000 }));
    expect(opened).not.toMatch(/Fix this trade|If it goes wrong|\$[\d,.]+ at risk|Connect wallet/);
    expect(text(render({ fixUsd: 1000 }))).toContain('If it goes wrong');
  });

  test('the main amount is behind linked, the worst case is named; the worst is selected: it says so', () => {
    const m = model(state());
    expect(m.answer.shown).toBe('linked');
    expect(m.answer.sumUsd).toBe(sumOf(m, 'linked'));
    expect(answer(scarce())).toContain('This is the worst case');
    const you = answer({ ...scarce(), outcome: 'you' });
    expect(model(state({ outcome: 'you' })).answer.sumUsd).toBe(sumOf(m, 'you'));
    expect(you).toContain(`Worst case ${usd(sumOf(m, 'linked')!)} if linked wallets sell their 0.8% of supply first`);
    // Selecting an outcome does not change the level; without a group there is one outcome.
    expect(model(state({ outcome: 'you' })).verdict).toEqual(m.verdict);
    expect(model(state({ clusters: { data: NONE }, outcome: 'linked' })).answer.shown).toBe('you');
    // While clusters are being computed "worst case" is not written.
    expect(answer({ clusters: {} })).not.toMatch(/worst case/i);
  });

  test('the amounts are equal after rounding: the same amount is not called the worst a second time', () => {
    const x = { source: 'cluster', clusterId: 'g1' } as const;
    const quoted = (returnedUsd: number, queueUsd: number) =>
      answer({ ...scarce(), outcome: 'you', base: { amountUsd: 1_000, x, data: { returnedUsd, queueUsd, stamp: curve.stamp } } });
    expect(quoted(900.3, 899.8)).toContain('This is the worst case');
    expect(quoted(900.3, 899.8)).not.toContain('Worst case $');
    expect(quoted(704, 264)).toContain('Worst case $264');
  });

  test('dangerous rights are the reason for the verdict and a crossed-out row, not only a colour', () => {
    const markup = render({ token: { data: token('danger') } });
    expect(level(markup)).toMatch(/^Danger\. Mint rights: /);
    expect(text(fact(markup, 'Contract'))).toContain('can mint more');
    expect(fact(markup, 'Contract')).not.toContain('ti-tick');
    expect(text(markup)).toContain('no amount is safe here');
    // Minting is an event of this coin; a coin without rights does not have it.
    expect(ways(markup).map((o) => o.name)).toContain('The creator mints 1%');
    expect(ways(render()).map((o) => o.name)).not.toContain('The creator mints 1%');
  });

  test('ruler limit: 0 means there is no such amount, null means not checked', () => {
    const limit = (part: Partial<ScreenState>) => model(state(part)).safeUpTo;
    expect(limit({ amountUsd: 100, clusters: { data: NONE } })).toBe(curve.iceHoldsUsd);
    // The queue behind the group breaks the ice inside the limit: the limit is only for selling first.
    const queued = { amountUsd: 300, clusters: { data: report(coins(16_000_000)) }, wider: { data: curve } };
    expect(model(state(queued)).verdict!.level).not.toBe('solid');
    expect(limit(queued)).toBe(curve.iceHoldsUsd);
    // Entry near the 24h high is not a queue: selling first does not help, with a queue behind the group either.
    const t = token();
    t.liquidity.entry.check = { ...t.liquidity.entry.check, status: 'warn' };
    for (const part of [{ amountUsd: 100, clusters: { data: NONE } }, queued, { amountUsd: 2_000 }]) {
      expect(limit({ ...part, token: { data: t } })).toBe(0);
      expect(text(render({ ...part, token: { data: t } }))).toContain('no amount is safe here');
    }
    // The exact quote failed, which is not "there is no safe amount".
    const x = { source: 'cluster', clusterId: 'g1' } as const;
    expect(limit({ amountUsd: 300, stress: { amountUsd: 300, x, data: { returnedUsd: null, queueUsd: null, stamp: curve.stamp } } })).toBe(curve.iceHoldsUsd);
    expect(limit({ curve: { data: { ...curve, iceHoldsUsd: null } } })).toBe(0);
    expect(limit({ curve: {} })).toBeUndefined();
    expect(limit({ curve: down })).toBeNull();
    expect(limit(trap())).toBe(0);
  });
});

describe('world events in the list of outcomes', () => {
  /** Press an outcome row: the own choice lives inside the screen, so the handler is taken from the tree. */
  const press = (part: Partial<ScreenState>, id: OutcomeId | string) => {
    const onOutcome = vi.fn();
    const list = elements(() => TokenView({ ...handlers, state: state(part), onOutcome })).find((e) => e.type === ScenarioList)!;
    (list.props.onChange as unknown as (id: OutcomeId | string) => void)(id);
    return onOutcome;
  };

  test('a ready outcome goes outside, a world event does not: it needs neither a quote nor a request', () => {
    expect(press({}, 'you')).toHaveBeenCalledExactlyOnceWith('you');
    expect(press({}, 1)).toHaveBeenCalledExactlyOnceWith(1);
  });

  test('SUI falls: the same sale, but the proceeds are smaller by the share of the fall', () => {
    const list = ways(render());
    const you = model(state()).ownUsd!;
    expect(list.at(-1)).toEqual({ name: 'SUI falls 10%', sum: usd(you * 0.9), on: false });
  });

  test('a ready outcome is a set of events; the events split the time before your sale evenly', () => {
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

describe("the 'Checked … ago' bar", () => {
  test("prices older than ten minutes: the age and 'Check again' instead of buying", () => {
    expect(text(render())).not.toContain('Check again');
    const seen = text(render({}, { ageMs: 12.5 * 60_000 }));
    expect(seen).toContain('Checked 12 minutes ago.');
    expect(seen).toContain('Check again');
    expect(seen).not.toContain('Fix this trade');
    // The figures stay in place: they are stale, not gone.
    expect(seen).toContain('$934 back');
  });
});

describe("'Holding' mode", () => {
  const Q = 500_000;
  /** The "Buying or holding" choice from the phrase: it is passed to it as the heading. */
  const pick = (part: Partial<ScreenState>, onHolding: (tokens: number | undefined) => void) => {
    const phrase = elements(() => TokenView({ ...handlers, state: state(part), onHolding })).find((e) => e.type === Verdict)!;
    return elements(() => phrase.props.title as ReactNode).find((e) => e.type === Pick)?.props.onChange as unknown as ((id: string) => void) | undefined;
  };
  const quote = { returnedUsd: 1, queueUsd: 1, stamp: { source: 'router', at } };
  const asked = { amountUsd: 1_000, x: { source: 'cluster', clusterId: 'g1' } as QueueSource, data: quote as never };

  test('the amount is sell(c, Q), the queue is S(X + Q) − S(X); buy quotes are neither used nor requested', () => {
    const part = { holding: Q, settled: 1_000, base: asked, stress: asked };
    const m = model(state(part));
    expect(sumOf(m, 'you')).toBe(sell(curve, Q));
    expect(sumOf(m, 'linked')).toBe(sell(curve, 1_000_000 + Q)! - sell(curve, 1_000_000)!);
    expect(m.answer.sumUsd).toBe(sumOf(m, 'linked'));
    expect(dueQuote(state({ holding: Q, settled: 1_000 }))).toBeUndefined();
    expect(reopened(state(part), 1_000).holding).toBeUndefined();
  });

  test('thin pool: the loss is from the midpoint between the buy and the sell price, not from the price of the first sale', () => {
    // x·y=k with $300 on each side and no fee; the mid price is $1 per coin.
    const thin = {
      ...curve, feePct: 0,
      buy: [50, 300, 2_000].map((usd) => ({ usd, tokens: (300 * usd) / (300 + usd) })),
      sell: [50, 150, 300, 2_000].map((tokens) => ({ tokens, usd: (300 * tokens) / (300 + tokens) })),
    };
    const part = { curve: { data: thin }, clusters: { data: NONE } };
    const held = model(state({ ...part, holding: 50 }));
    expect(held.amountUsd).toBeCloseTo(50);
    expect(1 - held.answer.sumUsd! / held.amountUsd!).toBeCloseTo(1 / 7); // about 13–14%
    expect(held.verdict!.level).not.toBe('solid');
    // "Buying": the amount and what comes back are the same.
    const bought = model(state({ ...part, amountUsd: 300 }));
    expect(bought.amountUsd).toBe(300);
    expect(bought.answer.sumUsd).toBeCloseTo(100);                  // bought 150 coins and sold the same ones: S(150)
    expect(held.verdict!.reason.text).toContain('If you sell now, you lose $7 of your $50');
    // Less than a dollar has cents both in the reason and in the phrase: "$0 of your $0" would read as "nothing to
    // lose".
    const dust = { ...part, holding: 0.5 };
    expect(model(state(dust)).verdict!.reason.text).toBe('If you sell now, you lose $0.07 of your $0.50');
    expect(main(render(dust))).toContain('LOFI worth $0.50');
    // There is no response yet: the field where the amount is edited writes it, not the verdict.
    expect(main(render({ ...dust, token: {} }))).toContain('LOFI worth $0.50 reading the pool');
  });

  test('the screen has no buying: no You buy step, no plan, no slider', () => {
    const markup = render({ holding: Q });
    expect(main(markup)).toContain('LOFI worth $');
    expect(main(markup)).toContain('if linked wallets sell their 0.8% of supply first.');
    expect(markup).toContain('selected="">Holding<');
    for (const gone of ['you buy', 'price returns', 'Fix this trade', 'type="range"', 'before you bought', '>Share<',
      'break even', '>Simulation<', 'aria-label="Explanation"', 'aria-label="Order"']) expect(markup).not.toContain(gone);
  });

  test("no price: 'Check again' is still on its way, a failure, no market: the screen never has '$0'", () => {
    const noMarket = { error: { code: 'NO_MARKET', message: 'No market for this coin' } } as const;
    const phrase = (part: Partial<ScreenState>) => {
      const markup = render({ holding: Q, ...part });
      expect(markup).not.toMatch(/NaN|Infinity/);
      return { said: main(markup), all: text(markup) };
    };
    const zero = /\$0(?![\d.])/;
    // Right after "Check again" everything is empty; then the rights arrived while the curve is still on its way.
    for (const part of [{ curve: {}, token: {}, clusters: {} }, { curve: {} }]) {
      const { said, all } = phrase(part);
      // An empty line in place of the amount, a pause for a screen reader.
      expect(said).toMatch(/LOFI worth … reading the pool/);
      expect(said).not.toContain('Not checked');
      expect(all).not.toMatch(zero);
    }
    const failed = phrase({ curve: down });
    expect(failed.said).toMatch(/LOFI worth Not checked the pool didn’t answer .*Try again/);
    expect(failed.all).not.toMatch(zero);
    const gone = phrase({ curve: noMarket });
    expect(gone.said).toContain('LOFI no exit market No market for this coin');
    expect(gone.all).not.toMatch(zero);
    // Sales are blocked: zero is how much comes back, while the price of the coins is still unknown.
    const t = token();
    const blocked = phrase({ curve: down, token: { data: { ...t, sellable: { ...t.sellable, status: 'danger' } } } });
    expect(blocked.said).toContain('LOFI worth Not checked $0 back Sales are blocked.');
    // The price came back, so the amount is in place again.
    expect(phrase({}).said).toMatch(/LOFI worth \$[1-9]/);
  });

  test("no price: the expanded Holders row has no '$0' either", () => {
    const s = state({ holding: Q, curve: down });
    const seen = text(html(<Holders coinType={LOFI} state={s} m={model(s)} shown={[]} onToggle={noop} />));
    expect(seen).toContain('Out of your coins, if only this one sells first.');
    expect(seen).not.toContain('$0');
  });

  test('coins worth less than a dollar: Holders and the screen reader name of the amount have cents, like the phrase', () => {
    const s = state({ holding: 0.3 / model(state()).paperUsd(1)! });
    expect(text(html(<Holders coinType={LOFI} state={s} m={model(s)} shown={[]} onToggle={noop} />))).toContain('Out of your $0.30, if only this one sells first.');
    expect(render({ holding: s.holding })).toContain('aria-label="Amount, $0.30. Change"');
  });

  test('the amount in hand is editable: another price means another number of coins', () => {
    const onHolding = vi.fn();
    const m = model(state({ holding: Q }));
    const phrase = elements(() => TokenView({ ...handlers, state: state({ holding: Q }), onHolding })).find((e) => e.type === Verdict)!;
    (phrase.props as unknown as { onAmount: (amountUsd: number) => void }).onAmount(m.amountUsd! * 2);
    expect(onHolding.mock.calls[0]![0]).toBeCloseTo(Q * 2);
  });

  test('switching to $20,000: the coins in hand do not go past the top of the grid', () => {
    // The same curve in another coin scale: rounding buy($20,000) up takes the amount past the grid.
    const k = 1.2783527;
    const scaled = { ...curve, buy: curve.buy.map((p) => ({ ...p, tokens: p.tokens * k })), sell: curve.sell.map((p) => ({ ...p, tokens: p.tokens * k })) };
    const group = Math.floor(scaled.sell.at(-1)!.tokens - scaled.buy.at(-1)!.tokens); // the largest group that the grid was recorded for
    const part = { curve: { data: scaled }, clusters: { data: report(coins(group)) }, amountUsd: 20_000 };
    const onHolding = vi.fn();
    pick(part, onHolding)!('holding');
    const m = model(state({ ...part, holding: onHolding.mock.calls[0]![0] as number }));
    expect(sumOf(m, 'you')).not.toBeNull();
    expect(sumOf(m, 'linked')).not.toBeNull();
  });

  test('Buying ↔ Holding is a choice in the phrase itself; without prices it is just a word', () => {
    expect(render()).toMatch(/<select aria-label="Buying or holding">/);
    expect(render({ curve: down })).not.toContain('aria-label="Buying or holding"');
    expect(main(render({ curve: down }))).toMatch(/^Buying LOFI/);
    // The space for the triangle is reserved before the choice: the answer does not move the heading to a second
    // line.
    const printed = (part: Partial<ScreenState>) => render({ ...deep, ...part }).match(/<h1.*?<br\/>/)![0]
      .replace(/ style="[^"]*"|<select.*?<\/select>|<\/?span[^>]*>/g, '').replace(/^<h1[^>]*>/, '');
    expect(printed({ curve: {}, wider: undefined })).toBe(printed({}));
    expect(printed({}).match(/<svg/g)).toHaveLength(2);
    const onHolding = vi.fn();
    pick({ holding: Q }, onHolding)!('buying');
    expect(onHolding).toHaveBeenCalledExactlyOnceWith(undefined);
  });
});

test('the real name of a coin is not the one in its address: it takes the same line, and the headline stays as large', () => {
  const headline = (symbol?: string) => {
    const known = token(), data = symbol === undefined ? undefined : { ...known, rights: { ...known.rights, token: { ...known.rights.token, symbol } } };
    return render({ token: { data }, curve: {}, wider: undefined }, { coinType: '0x8b::spring_sui::SPRING_SUI' }).match(/<h1.*?<br\/>/)![0];
  };
  const shape = (markup: string, name: string) => markup.replace(name, 'NAME').replace(`--n:${printed(`Buying ${name}`).toFixed(2)}`, '--n');
  expect(shape(headline(), 'SPRING_SUI')).toContain('<h1 class="print-headline"><span class="one-line" style="--n">');
  for (const symbol of ['sSUI', 'A NAME OF ALL THE LETTERS']) expect(shape(headline(symbol), symbol)).toBe(shape(headline(), 'SPRING_SUI'));
});

describe('the final word comes together with the phrase', () => {
  const VERDICT = /What to do|Don’t buy it|No way out|no amount is safe here/;

  test('the curve is still on its way: the right side is the same as during any loading, the final word is nowhere', () => {
    for (const part of [{ ...trap(), curve: {} }, { token: { data: token('danger') }, curve: {} }]) {
      const markup = render(part);
      expect(main(markup)).toContain('reading the pool');
      expect(text(markup)).not.toMatch(VERDICT);
      expect(markup).not.toContain(', No way out"');       // nor in what the ruler says aloud
      expect(ways(markup).slice(0, 5)).toEqual(ways(render({ curve: {} })));
    }
  });

  test("selling is impossible but there is no phrase yet: an own scenario cannot be opened; the phrase is ready: 'What to do' instead of the outcomes", () => {
    const own = (markup: string) => markup.match(/<button[^>]*own-open[^>]*>/)?.[0];
    expect(own(render({ ...trap(), curve: {} }))).toContain('disabled=""');
    expect(own(render())).not.toContain('disabled=""');
    const ready = render(trap());
    expect(own(ready)).toBeUndefined();
    for (const said of ['No way out.', 'What to do Don’t buy it. Sales don’t go through', 'no amount is safe here']) expect(text(ready)).toContain(said);
  });
});

describe("'why' next to the main amount", () => {
  const why = (part: Partial<ScreenState>) => level(render({ ...lofi, ...part }));

  test('LOFI at $2,000: the share, the price of these coins and how many sales the pool can take, on real data', () => {
    expect(main(render(lofi))).toContain('$19 back');
    expect(why({})).toBe('Danger. 390 linked wallets hold 6.69% of supply, $328K on paper. Selling about $7.1K drops the price 20%.');
    // "On paper" is the coins at the pool price, as for a wallet, and the depth is the same as in the Pool row.
    const { token: { data: t }, curve: { data: c }, clusters: { data: found } } = lofi as Required<ScreenState>;
    const mid = Math.sqrt((c!.sell[0]!.usd / c!.sell[0]!.tokens) * (c!.buy[0]!.usd / c!.buy[0]!.tokens));
    expect(model(state(lofi)).groupPaperUsd).toBeCloseTo(mid * Number(found!.clusters[0]!.tokens) / 10 ** t!.rights.token.decimals!, 0);
    expect(text(fact(render(lofi), 'Pool'))).toContain('about $7.1K sold drops it 20%');
  });

  test('one of the figures is missing: its phrase is missing too, with neither a zero nor a dash', () => {
    const only = (data: CurveResponse) => ({ curve: { data }, wider: { data } });
    // There is no buy price, so there is no midpoint to value the coins on paper either.
    const oneSided = { ...lofi, ...only({ ...lofi.curve!.data!, buy: [] }), holding: 400_000 };
    expect(model(state(oneSided)).groupPaperUsd).toBeNull();
    expect(text(render(oneSided))).not.toMatch(/on paper|\$0/);
    // A 20% fall is deeper than what was measured: how much has to be sold for it is unknown.
    const x = { source: 'cluster', clusterId: 'g1' } as const;
    const shallow = { ...only({ ...curve, sell: curve.sell.filter((p) => p.usd < 3_000) }), stress: { amountUsd: 1_000, x, data: { returnedUsd: 960, queueUsd: 400, stamp: curve.stamp } } };
    expect(level(render(shallow))).toMatch(/^Danger\. 3 linked wallets hold 0\.8% of supply, \$[\d.]+K on paper\.$/);
  });
});

describe("under the outcomes: why 'Not checked'", () => {
  const under = (part: Partial<ScreenState>) => text(render(part).split('aria-label="Outcomes"')[1]!.match(/<p class="fine outs-why">.*?<\/p>/)?.[0] ?? '');

  test("DEEP: only one group has no amount, the one that was not found; the reason is named once, with 'Try again'; it is not below or in the phrase", () => {
    expect(ways(render(deep)).filter((o) => o.sum === 'Not checked').map((o) => o.name)).toEqual(['Linked wallets sell first']);
    expect(under(deep)).toBe('Not all wallets were checked. Try again');
    expect(text(render(deep)).split('Not all wallets were checked')).toHaveLength(2);
    expect(render(deep).match(/>Try again</g)).toHaveLength(1);
  });

  test('the block has the same height before and after the answer: the space at the bottom fits six outcomes, any two reasons with a button and both links, without a spare line; three reasons are not listed', () => {
    const css = readFileSync('components/ink/screens.css', 'utf8');
    const rules = [...css.matchAll(/^(?:@media (.*?) \{ )?main > \.check > \.outs:has\(\.ti-scenarios\) \{ min-height: calc\(6 \* var\(--row\) \+ (\d+)px \+ (\d)lh\);/gm)].map(([, media = '', px, count]) => ({
      px: Number(px),
      count: Number(count) - 2,   // the two links take one line each
      on: (screen: number) => onScreen(media, screen),
    }));
    expect(rules).toHaveLength(2);
    // The margins of the reasons (`.fine`, --space-2) and of the two links are exactly those in the reserve; the list
    // and the reasons have no height of their own, otherwise the gap would come back between them.
    const margin = (rule: string) => Number(css.match(new RegExp(`^${rule} \\{[^}]*margin-top: (\\d+)px`, 'm'))![1]);
    for (const { px } of rules) expect(px).toBe(Number(readFileSync('components/ink/tokens.css', 'utf8').match(/--space-2: (\d+)px/)![1]) + margin('\\.own-open') + margin('\\.own-open \\+ \\.map-open'));
    expect(css).not.toMatch(/(\.ti-scenarios|\.outs-why) \{[^}]*min-height/);
    // The button is one word: the line does not break inside it.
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

  test("a shared reason is the one that is named; 'Try again' only when a retry can help", () => {
    expect(under({ clusters: down })).toBe('Wallets were not checked. Try again');
    expect(under({ token: down, outcome: 'you' })).toBe('The coin was not checked. Try again');
    expect(under({ token: { data: noDecimals() }, outcome: 'you' })).toBe('Token decimals are unknown.');
    // A sale larger than the grid needs no reason: it has an upper bound.
    expect(under({ clusters: { data: report(coins(90_000_000)) }, wider: down, outcome: 'you' })).toBe('');
    // Every reason with the button is one line even on a 360 px phone.
    const { clusters: [group], ...all } = report(coins(1_000_000));
    const partial = { ...all, check: { ...all.check, status: 'unknown' as const }, clusters: [group!] };
    const seen = [{ clusters: down }, { token: down }, { token: { data: noDecimals() }, outcome: 'you' as const }, { clusters: { data: { ...partial, clusters: [] } }, outcome: 'you' as const }].map(under);
    expect(seen.at(-1)).toBe('Not all wallets were checked. Try again');
    for (const said of seen) expect([said, lines(said, 16, 320)]).toEqual([said, 1]);
    // The selected outcome itself is not computed: the phrase already says why, so it is not written twice.
    const unsold = { holding: 1_000, curve: { data: { ...curve, sell: [] } } };
    expect(main(render(unsold))).toContain('outside the measured range');
  });

  test('everything is computed, still being computed, or the pool did not respond: no words and no empty line for them', () => {
    for (const part of [{}, { curve: {} }, { curve: down }]) {
      expect(under(part)).toBe('');
      expect(render(part)).not.toContain('outs-why');
    }
  });

  test('links under the outcomes: invisible before the answer because rows above them are still to come; visible once there is an answer or there will be none', () => {
    const links = (part: Partial<ScreenState>) => [...render(part).matchAll(/<(?:a|button)[^>]*(?:own|map)-open"[^>]*>/g)].map(([tag]) => tag.includes('visibility:hidden'));
    for (const part of [{ token: {} }, { clusters: {} }, { curve: {} }]) expect([part, new Set(links(part))]).toEqual([part, new Set([true])]);
    expect(links({ curve: {} })).toHaveLength(2);
    expect([links({}), links(deep), links({ clusters: down })]).toEqual([[false, false], [false, false], [false]]);
  });

  test("'Try again' asks the sources again", () => {
    const onRetry = vi.fn();
    elements(() => TokenView({ ...handlers, state: state(deep), onRetry })).find((e) => (e.props.children as unknown) === 'Try again')!.props.onClick!({} as never);
    expect(onRetry).toHaveBeenCalledOnce();
  });
});

test("on the chart and in 'Worst case' the group is linked wallets", () => {
  const markup = render(lofi);
  expect(text(markup)).toContain('Show the 390 linked wallets');
  // No place names the group without "linked", and neither does the map button.
  expect(text(markup)).not.toMatch(/390 (?!linked)\w+/);
});

test("spacing: 'Explanation' is not pressed against the facts, the links under the outcomes do not overlap tap targets", () => {
  const css = readFileSync('components/ink/screens.css', 'utf8');
  expect(css).toMatch(/\.explained \{[^}]*margin-top: var\(--space-4\)/);
  expect(css).toMatch(/\.own-open \+ \.map-open \{[^}]*margin-top: 24px/);
  // Under "Share" and under "Explanation" the margin does not add up with another one like it: the empty line of the
  // card and the bottom margin of the page are already there.
  expect(css).toMatch(/^ {2}\.wide:not\(\[hidden\]\):has\(> \.tools\) \+ \.facts \{ margin-top: var\(--space-3\); \}$/m);
  expect(css).toMatch(/\.explained \{[^}]*padding-bottom: 0;/);
  // The last line of a phrase is never a single word.
  expect(readFileSync('components/ink/tokens.css', 'utf8')).toMatch(/^\.print-lead \{.*text-wrap: pretty;/m);
});
