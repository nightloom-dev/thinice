import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { whyOf } from '../../components/claims';
import { PostScreen } from '../../components/post';
import { type Checked, PostTitle, PostView, splitPost } from '../../components/post/view';
import { POST_EXAMPLE, ResolveAnswer } from '../../components/smart-input';
import { CLAIMS, curve, LOFI, token } from '../../e2e/mocks';
import { AI_MAX_CHARS } from '../../lib/thresholds.ts';
import type { ApiError, Check, ClusterReport, ExplainResponse, ResolveResult } from '../../src/contracts';
import { fontWidth } from './font.ts';
import { SOURCE_LABEL, gluedText, rightsAnswers, text } from './text';

// The tests have no DOM: React hooks are kept in an array, and calling the component re-renders the screen.
const hooks = vi.hoisted(() => ({ on: false, cells: [] as { current: unknown }[], next: 0, push: vi.fn(), leave: undefined as (() => void) | undefined }));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  const cell = (initial: unknown) => (hooks.cells[hooks.next++] ??= { current: initial });
  return {
    ...react,
    useRef: (initial: unknown) => (hooks.on ? cell(initial) : react.useRef(initial)),
    useEffect: (effect: () => () => void, deps: unknown[]) => { if (hooks.on) hooks.leave ??= effect(); else react.useEffect(effect, deps); },
    useState: (initial: unknown) => {
      if (!hooks.on) return react.useState(initial);
      const state = cell(initial);
      return [state.current, (value: unknown) => { state.current = typeof value === 'function' ? (value as (now: unknown) => unknown)(state.current) : value; }];
    },
  };
});
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: hooks.push }), usePathname: () => '/post' }));

const post = `$LOFI ${CLAIMS[0].quote}, ${CLAIMS[1].quote}. Also ${CLAIMS[2].quote}! LFG`;
const claims = [...CLAIMS];
const coin = { coinType: LOFI, amountUsd: 500 };
const clusters: ClusterReport = {
  check: { id: 'clusters', status: 'ok', title: 'Linked wallets', detail: 'None', source: 'Sui GraphQL' },
  clusters: [], largestHolder: null, analysedWallets: 100, stamp: curve.stamp,
};
const state: Checked['state'] = { token: { data: token() }, curve: { data: curve }, clusters: { data: clusters }, amountUsd: 500 };
const statuses = ['not checkable', 'supported', 'contradicted'] as const;
const explained: ExplainResponse = {
  text: '', by: 'ai', level: 'solid', pricesAt: curve.stamp.at, claims: claims.map(({ quote }, i) => ({ quote, status: statuses[i]! })),
};
const error: ApiError['error'] = { code: 'UPSTREAM_UNAVAILABLE', message: 'The server did not answer. Try again.' };

const drawn = (part: Partial<Checked> = {}) =>
  html(<PostView checked={{ text: post, coin, claims, explain: { data: explained }, state, ...part }} onRetry={() => {}} />);
/** An invisible copy of the longest answer under the breakdown: it only reserves the space. */
const spare = /<div class="held" aria-hidden="true">(.*?)<\/div>(?=<\/div><div><div class="btns">)/;
/** What a person sees: without this copy. */
const render = (part: Partial<Checked> = {}) => drawn(part).replace(spare, '');
/** The screen heading: the page has only one. */
const title = (part: Partial<Checked> = {}) => {
  const found = [...html(<PostTitle checked={{ text: post, coin, claims, explain: { data: explained }, state, ...part }} />).matchAll(/<h1[^>]*>(.*?)<\/h1>/g)];
  expect(found).toHaveLength(1);
  return text(found[0]![1]!);
};
const question = 'Is what the post says true?';
/** Consecutive words with a stroke through them: the amount under the breakdown is not included. */
const struck = (markup: string) => [...markup.split('What comes back')[0]!.matchAll(/ti-struck">([^<]*)</g)].map(([, word]) => word).join('');
const rows = (markup: string) => [...markup.matchAll(/<li class="tw">.*?<\/li>/g)].map(([row]) => row);
const print = fontWidth('public/fonts/besley-400.ttf');
/** How many lines printed text of size `size` takes in a column of `box`. */
const lines = (words: string, box: number, size = 16, width = print) => words.split(' ').reduce(({ count, at }, word) => {
  const wide = width(word) * size, space = print(' ') * size;
  return at && at + space + wide > box ? { count: count + 1, at: wide } : { count, at: at + (at ? space : 0) + wide };
}, { count: 1, at: 0 }).count;
/**
 * The page column on a screen of width `screen`: the margins come from `.ti-page` and are verified by the test of
 * the explanation space.
 */
const column = (screen: number) => screen - 2 * Math.max(20, Math.min(screen * 0.0333, 48));
const screens = Array.from({ length: 1440 - 320 + 1 }, (_, i) => 320 + i);
/**
 * The rules that change `rule` on a screen up to `until` px: values in file order, the last one that matches
 * applies.
 */
const until = (css: string, rule: string) =>
  [...css.matchAll(/^@media \(max-width: (\d+)px\) \{ (\S+) \{ min-height: (.*?); \} \}$/gm)].filter(([, , name]) => name === rule).map(([, px, , value]) => ({ px: Number(px), value: value! }));

describe('text by lines', () => {
  test('every quote is on its own line and in its place, the whole text is kept', () => {
    const { lines, rest, lost } = splitPost(post, claims.map(({ quote }) => quote));
    expect(lines).toEqual([
      { claim: 0, before: '$LOFI ', after: ',' },
      { claim: 1, before: '', after: '.' },
      { claim: 2, before: 'Also ', after: '!' },
    ]);
    expect(rest).toBe('LFG');
    expect(lost).toEqual([]);
  });

  test('line order follows the text, not the list; a repeated quote takes the next place', () => {
    const { lines, lost } = splitPost('safe and burned, safe', ['burned', 'safe', 'safe']);
    expect(lines.map(({ claim }) => claim)).toEqual([1, 0, 2]);
    expect(lost).toEqual([]);
  });

  test('a quote inside another one and a quote that is not in the text get no place', () => {
    expect(splitPost('no one can mint more', ['mint', 'no one can mint more', 'No one can mint'])).toEqual({
      lines: [{ claim: 1, before: '', after: '' }], rest: '', lost: [0, 2],
    });
  });

  test('a quote that ends in the middle of a word does not split it, an adjacent quote stays whole', () => {
    expect(splitPost('safe/liquid', ['safe', 'liquid']).lines.map(({ after }) => after)).toEqual(['/', '']);
    expect(splitPost('unmintable token', ['unmint'])).toMatchObject({ lines: [{ after: 'able token' }], rest: '' });
  });

  const hype = 'Hidden gem $LOFI while nobody is watching. LP is locked, team can not mint. Aped $3k, 10x soon';
  const hypeQuotes = ['LP is locked', 'team can not mint', '10x soon'];
  /** Lines as the reader sees them: a quote or an amount between its start and its end. */
  const read = (text: string, quotes: string[], amountUsd?: number) => {
    const { lines, rest } = splitPost(text, quotes, amountUsd);
    return [...lines.map(({ claim, sum, before, after }) => before + (claim === undefined ? sum ?? '' : quotes[claim]) + after), ...(rest ? [rest] : [])];
  };

  test('a run of identical characters as long as the post limit is parsed at once, without backtracking', () => {
    // With backtracking "!!!…a" takes more than a minute, so the test would time out.
    for (const run of ['!', '. ', '1.', '$1,', ', ']) {
      const long = `${run.repeat(AI_MAX_CHARS / run.length)}a`;
      expect(read(long, [], 3_000).join('').replace(/\s/g, '') === long.replace(/\s/g, ''), run).toBe(true);
    }
  });

  test('a phrase without a claim and a phrase with an amount get their own lines, the joined text equals the source', () => {
    expect(splitPost(hype, hypeQuotes, 3_000)).toEqual({
      lines: [
        { before: 'Hidden gem $LOFI while nobody is watching.', after: '' },
        { claim: 0, before: '', after: ',' },
        { claim: 1, before: '', after: '.' },
        { sum: '$3k', before: 'Aped ', after: ',' },
        { claim: 2, before: '', after: '' },
      ],
      rest: '', lost: [],
    });
    expect(read(hype, hypeQuotes, 3_000).join(' ')).toBe(hype);
  });

  test('the text has no amount or it is inside a quote: no amount line', () => {
    const sums = (text: string, quotes: string[], amountUsd = 3_000) => splitPost(text, quotes, amountUsd).lines.flatMap(({ sum }) => sum ?? []);
    expect(sums(hype, hypeQuotes, 1_000)).toEqual([]);
    expect(sums('Aped $3k, 10x soon', ['Aped $3k, 10x soon'])).toEqual([]);
    expect(read(hype, hypeQuotes, 1_000)).toEqual(read(hype, hypeQuotes, 3_000));
    for (const same of ['$3k', '$3K', '$3,000', '$3000', '3000$', '3k$', '$3,000.00']) expect(sums(`Aped ${same}. LFG`, []), same).toEqual([same]);
    for (const other of ['$3m', '$3.5k', '$30k', '13000$', '$3kk', '$LOFI3000']) expect(sums(`Aped ${other}. LFG`, []), other).toEqual([]);
  });

  test("a number without '$' is an amount only when it equals the parsed amount and counts dollars", () => {
    const sums = (text: string, quotes: string[] = [], amountUsd = 5_000) => splitPost(text, quotes, amountUsd).lines.flatMap(({ sum }) => sum ?? []);
    for (const same of ['5k', '5K', '5,000', '5000']) {
      for (const end of ['', '.', ', you should too', ' into it', ' USDC', '!🚀', '\nHolders are up']) expect(sums(`I just put in ${same}${end}`), same + end).toEqual([same]);
      expect(sums(`I just put in ${same}, you should too`, [], 1_000), same).toEqual([]);
    }
    // A multiplier, people, coins, a share, a limit and an ordinal are not money, even when the number matches.
    for (const other of ['5kx', '5000x', '5k holders', '5,000 wallets', '5k on-chain wallets', '5k investors', '5k LOFI', '5k $LOFI', '5000%', '5k+', '5k-10k', '1-5k', '#5000', '€5k', '0.5k']) {
      expect(sums(`LFG ${other}`), other).toEqual([]);
    }
    expect(sums('easy 20x from here', [], 20)).toEqual([]);
    expect(sums('I put in 5k, easy 20x', ['I put in 5k'])).toEqual([]);
    // Of two identical ones the one that is certainly money is used.
    expect(sums('Already 5k holders. I put in 5k')).toEqual(['5k']);
    expect(splitPost('Already 5k holders. I put in 5k', [], 5_000).lines.at(-1)).toMatchObject({ before: 'I put in ', sum: '5k' });
    expect(sums('Day 5000. Aped $5k')).toEqual(['$5k']);
  });

  test.each<[string, string[], string[]]>([
    // A part of a sentence without a boundary stays with the quote, on both sides.
    ['I checked: LP is locked and safe. Buy now! Also no mint here', ['LP is locked', 'no mint'], ['I checked: LP is locked and safe.', 'Buy now!', 'Also no mint here']],
    ['LP is locked and no mint', ['LP is locked', 'no mint'], ['LP is locked', 'and no mint']],
    // A line break ends a phrase, a dot in a number, an address or an item number does not.
    ['gm\n1. LP is locked\n2. no mint', ['LP is locked', 'no mint'], ['gm', '1. LP is locked', '2. no mint']],
    ['See x.com at 1.5 LP is locked', ['LP is locked'], ['See x.com at 1.5 LP is locked']],
    // A dot inside the quote itself and an emoji after an exclamation mark.
    ['LP is locked. LFG!🚀 no mint', ['LP is locked.', 'no mint'], ['LP is locked.', 'LFG!🚀', 'no mint']],
    // The phrase with the amount is separate from its neighbours and from a quote in the same sentence.
    ['LP is locked so I aped $3k because no mint', ['LP is locked', 'no mint'], ['LP is locked', 'so I aped $3k because', 'no mint']],
    ['LP is locked. gm. Aped $3k into it. LFG', ['LP is locked'], ['LP is locked.', 'gm.', 'Aped $3k into it.', 'LFG']],
  ])('%j', (post, quotes, expected) => {
    expect(read(post, quotes, 3_000)).toEqual(expected);
    expect(expected.join('').replace(/\s/g, '')).toBe(post.replace(/\s/g, ''));
  });
});

describe('post breakdown', () => {
  test('three statuses in words, only the wrong one is crossed out, the supported one has an underline and a tick', () => {
    const markup = render();
    const [forecast, safety, liquidity] = rows(markup);
    expect(text(forecast!)).toContain('not checkable A price forecast.');
    expect(struck(forecast!)).toBe('');
    expect(forecast).toMatch(/ti-pen[^>]*>not checkable</);
    expect(text(safety!)).toContain('supported No one can mint more.');
    expect(safety).toContain('ti-tick');
    expect(struck(liquidity!)).toBe(CLAIMS[2].quote);
    expect(liquidity!.match(/ti-struck/g)).toHaveLength(CLAIMS[2].quote.split(' ').length); // one stroke per word
    expect(text(liquidity!)).toContain('contradicted');
    expect(liquidity).not.toContain('ti-tick');
    // The stroke does not change the quote: the post reads continuously.
    expect(gluedText(liquidity!)).toMatch(/^Also liquidity is \$5M deep!contradicted/);
  });

  test('a quote that was not found gets a separate line without a stroke', () => {
    const markup = render({ text: 'Aping $LOFI', claims: [claims[2]!], explain: { data: { ...explained, claims: [explained.claims[2]!] } } });
    expect(struck(markup)).toBe('');
    expect(rows(markup)).toHaveLength(1);
    expect(text(markup)).toMatch(/Aping \$LOFI liquidity is \$5M deep These exact words are not in the post\. contradicted/);
  });

  test('HTML in the post stays text', () => {
    const quote = '<b>can’t rug</b>';
    const markup = render({
      text: `<script>alert(1)</script> ${quote}`, claims: [{ quote, type: 'safety' }],
      explain: { data: { ...explained, claims: [{ quote, status: 'contradicted' }] } },
    });
    expect(markup).not.toMatch(/<script|<b>can/);
    expect(markup).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(struck(markup)).toBe('&lt;b&gt;can’t rug&lt;/b&gt;');
  });

  test.each<[string, Partial<Checked>]>([
    ['the explanation did not arrive', { explain: { error } }],
    ['the claims were not read', { claims: undefined, explain: undefined }],
  ])("%s: 'Not checked' and 'Try again', no status and no stroke", (_, part) => {
    const markup = render(part);
    expect(text(markup)).toContain('Not checked');
    expect(text(markup)).toContain('Try again');
    expect(text(markup)).toContain(CLAIMS[2].quote);
    expect(text(markup)).not.toMatch(/supported|contradicted|not checkable|match the chain/);
    expect(struck(markup)).toBe('');
  });

  test('the status of another quote is not used', () => {
    const markup = render({ explain: { data: { ...explained, claims: [{ quote: 'other', status: 'supported' }, ...explained.claims.slice(1)] } } });
    expect(text(rows(markup)[0]!)).toMatch(/Not checked/);
  });

  test('waiting: the text is already there with the same number of lines, no statuses', () => {
    const waiting = render({ explain: undefined, state: undefined });
    expect(rows(waiting)).toHaveLength(rows(render()).length);
    expect(text(waiting)).not.toMatch(/Not checked|supported|contradicted|back/);
    expect(text(html(<PostView checked={{ text: post }} onRetry={() => {}} />))).toBe(`checking the post ${post}`);
  });

  test('one phrase and one line for the whole check: every part of the answer takes the line further', () => {
    const line = (part: Partial<Checked>) => {
      const markup = render({ explain: undefined, state: undefined, ...part });
      expect(markup.match(/checking the post/g) ?? []).toHaveLength(markup.match(/ti-progress/g)?.length ?? 0);
      return /--from:([\d.]+)%;--to:([\d.]+)%/.exec(markup)?.slice(1).map(Number);
    };
    expect([line({ coin: undefined, claims: undefined }), line({}), line({ state }), line({ state, explain: { data: explained } })]).toEqual([[0, 30], [30, 85], [85, 100], undefined]);
    // Nobody to compare the claims: only the pool and the wallets are awaited.
    expect([line({ claims: [] }), line({ claims: [], state })]).toEqual([[30, 85], undefined]);
    expect(line({ explain: { error } })).toBeUndefined();
  });

  test('nothing shifts when the coin and the claims are found: the space for the phrases about them is taken before that', () => {
    const places = (part: Partial<Checked>) => [...drawn({ explain: undefined, state: undefined, ...part }).matchAll(/<p class="(?:fine )?held" aria-hidden="true">(.*?)<\/p>/g)].map(([, words]) => text(words!));
    const alone = (words: string) => places({ text: words, coin: undefined, claims: undefined });
    const aped = `${post}. Aped $500`, line = 'Statuses come from the checks we ran for this post.';
    expect(alone(aped)).toHaveLength(2);
    expect(places({ text: aped })).toEqual([...alone(aped), line]);
    // The liquidity and a price are not what the post puts in.
    for (const words of [post, `${post} It is at $0.0004 now`]) expect(alone(words)).toEqual([]);
    expect(places({})).toEqual([line]);
    expect(places({ claims: [] })).toEqual([]);
    expect(text(render())).toContain(line);
    expect(places({ explain: { data: explained }, state })).toEqual([]);
    // Then the text falls into claims, and its first line stays.
    const css = readFileSync('components/ink/screens.css', 'utf8');
    const [, above] = /^\.tw \{[^}]*padding: (\d+px) 0 16px;/m.exec(css)!;
    expect(css).toContain(`.post ul:empty + .tw-line { padding-top: ${above}; }`);
    expect(drawn({ coin: undefined, claims: undefined, explain: undefined, state: undefined })).toContain('<ul></ul><p class="tw-line">');
  });

  test('with the answer "Check" is no longer the main button: it stays as wide, so the field next to it does not grow', () => {
    const css = (file: string) => readFileSync(`components/ink/${file}.css`, 'utf8');
    const least = Number(/^\.post-ask > \.ti-btn \{ min-width: (\d+)px; \}$/m.exec(css('screens'))![1]);
    const sides = ['', '-primary'].map((name) => 2 * Number(new RegExp(`^\\.ti-btn${name} \\{[^}]*padding: 0 (\\d+)px;`, 'm').exec(css('system'))![1]) + 2);
    // The main one is 600: halfway between the two files.
    const [thin, bold] = [print, fontWidth('public/fonts/besley-800.ttf')].map((width) => 19 * width('Check')) as [number, number];
    expect(sides[0]! + thin).toBeLessThanOrEqual(least);
    expect(sides[1]! + (thin + bold) / 2).toBeLessThanOrEqual(least);
  });

  test('the claims have failed, the pool is still being read: the line is where the amount will be', () => {
    const markup = render({ claims: undefined, explain: undefined, state: undefined });
    const [above, below] = markup.split('What comes back').map(text);
    expect(above).toContain('Not checked We could not read the claims in this text. Try again');
    expect(below).toMatch(/^"> reading the pool Check this trade/);
    expect(markup.match(/ti-progress/g)).toHaveLength(1);
    expect(render({ claims: undefined, explain: undefined })).not.toContain('ti-progress');
  });

  test("the answer is in pen, 'Not checked' is in print and not lower than while waiting: the lines below do not shift", () => {
    // The answer is second in the row while waiting, in pen and in print: the rule `.tw > :nth-child(2)` reaches each
    // of them.
    const second = (markup: string) => rows(markup).map((row) => /^<li class="tw"><p[^>]*>.*?<\/p><p class="([^"]*)/.exec(row)![1]);
    expect(second(render({ explain: undefined }))).toEqual(Array(3).fill('ti-pen pen-note tw-pen'));
    expect(second(render())).toEqual(Array(3).fill('ti-pen pen-note tw-pen'));
    expect(second(render({ explain: { error } }))).toEqual(Array(3).fill('print-lead'));
    // The height of a word in pen is the size times the line height; both rules share one size, and the phone changes
    // it, not `.tw-pen`.
    const css = readFileSync('components/ink/screens.css', 'utf8');
    const [, leading] = /^\.tw-pen \{ font-size: var\(--tw-pen\); line-height: ([\d.]+);/m.exec(css)!;
    expect(css).toContain(`.tw > :nth-child(2) { min-height: calc(${leading} * var(--tw-pen));`);
    expect(css.match(/\.tw-pen \{[^}]*font-size/g)).toHaveLength(1);
  });

  test('a post without claims and a too long post are named', () => {
    expect(title({ claims: [] })).toBe('We found no claims in this post.');
    expect(text(render({ text: 'a '.repeat(3_000), claims: [] }))).toContain('longer than 4,000 characters');
    expect(text(render())).not.toContain('longer than');
  });
});

describe('first line', () => {
  const aped = `${post}. Aped $500`;
  /** What is visible in it: without the line that reserves the space. */
  const first = (part: Partial<Checked> = {}) => text(/<div class="post-from.*?(?=<p class="held"|<ul>)/.exec(render({ text: aped, ...part }))![0]);
  const head = (part: Partial<Checked> = {}) => title({ text: aped, ...part });
  const calm: ExplainResponse = { ...explained, claims: explained.claims.map((claim, i) => ({ ...claim, status: i === 1 ? 'supported' : 'not checkable' })) };
  const alone = 'If price returns to where it was before you bought and you sell first.';
  /** The same coin with a linked group: the group sells first. */
  const group = (wallets: number): NonNullable<Checked['state']> => ({ ...state!, clusters: { data: { ...clusters, clusters: [{
    id: '1', kind: 'linked', wallets: Array.from({ length: wallets }, (_, i) => `0x${i}`), links: [], tokens: String(4e15), supplyPct: 0.4, netChange24h: '0', valueUsd: null,
  }] } } });
  /** The line under the heading as it is seen: the question and the space for the answer do not count. */
  const lead = (part: Partial<Checked> = {}) => {
    const markup = html(<PostTitle checked={{ text: aped, coin, claims, explain: { data: calm }, state, ...part }} />);
    return /<\/h1><p class="print-lead">([^<]*)<\/p><\/div><div class="held"/.exec(markup)?.[1];
  };
  const all = (status: 'supported' | 'not checkable') => ({ explain: { data: { ...calm, claims: calm.claims.map((claim) => ({ ...claim, status })) } } });

  test('the answer is in the screen heading: what was contradicted, or the money if there is no such claim; the rest is in the paragraph; the amount is the same as below', () => {
    const [, back] = /(\$\d+) back/.exec(text(render().split('What comes back')[1]!))!;
    const money = `Follow it with $500 and ${back} comes back.`;
    // The money in the paragraph is followed by its condition.
    expect([head(), first()]).toEqual(['1 of 3 claims doesn’t match the chain.', `${money} ${alone}`]);
    expect([head({ claims: [] }), first({ claims: [] })]).toEqual(['We found no claims in this post.', `${money} ${alone}`]);
    // "Checked, it matches" in the heading would read as approval.
    const calmly = { explain: { data: calm } };
    expect([head(calmly), first(calmly)]).toEqual([money, 'Only 1 of 3 claims could be checked, and it matches the chain.']);
    expect([head(all('supported')), first(all('supported'))]).toEqual([money, '3 of 3 claims could be checked, and they match the chain.']);
    expect([head(all('not checkable')), first(all('not checkable'))]).toEqual([money, 'We could check 0 of 3 claims.']);
    // The amount is already at the top, so there is no large pen below.
    const markup = render({ text: aped });
    expect(markup.split('<ul>')[0]).toContain(`and <span class="ti-pen pen-value" data-ink="word">${back}</span> comes back`);
    expect(markup).not.toContain('pen-amount');
    expect(render().match(/pen-amount/g)).toHaveLength(1);
  });

  test('the money cannot be named: the heading says how many were checked, the paragraph says whether they match', () => {
    // There is no amount in the answer or in the post: the first is also a reason to say that the match is not about
    // the price.
    for (const [part, tail] of [[{ state: { ...state!, curve: { error } } }, ' It says nothing about the price.'], [{ text: post }, '']] as const) {
      const said = (more: Partial<Checked>) => [head({ ...part, ...more }), first({ ...part, ...more })];
      expect(said({})).toEqual(['1 of 3 claims doesn’t match the chain.', '']);
      expect(said({ explain: { data: calm } })).toEqual(['Only 1 of 3 claims could be checked.', `It matches the chain.${tail}`]);
      expect(said(all('supported'))).toEqual(['3 of 3 claims could be checked.', `They match the chain.${tail}`]);
      expect(said(all('not checkable'))).toEqual(['We could check 0 of 3 claims.', '']);
    }
  });

  test("a bad exit while the claims match: 'It says nothing about the price.'; in other cases this phrase is absent", () => {
    const tail = 'It says nothing about the price.';
    const calmly = { explain: { data: calm } };
    // 99% is lost: level `broken`.
    const drained = { state: { ...state!, curve: { data: { ...curve, sell: curve.sell.map((p) => ({ ...p, usd: p.usd / 100 })) } } } };
    expect([head({ ...calmly, ...drained }), first({ ...calmly, ...drained })])
      .toEqual(['Follow it with $500 and $5 comes back.', `Only 1 of 3 claims could be checked, and it matches the chain. ${tail}`]);
    expect(first({ ...all('supported'), ...drained })).toBe(`3 of 3 claims could be checked, and they match the chain. ${tail}`);
    // The post has no amount: the exit is below, and it is the same.
    expect(first({ text: post, ...calmly, ...drained })).toBe(`It matches the chain. ${tail}`);
    const blocked = { ...token(), sellable: { ...token().sellable, status: 'danger' as const, detail: 'A test sale failed' } };
    expect(first({ text: post, ...calmly, state: { ...state!, token: { data: blocked } } })).toBe(`It matches the chain. ${tail}`);
    // The exit holds, there is no token response yet, nothing could be checked, or something was contradicted.
    for (const part of [calmly, { text: post, ...calmly }, { text: post, ...calmly, state: undefined }, { ...drained, ...all('not checkable') }, drained, { ...drained, text: post }]) {
      expect(first(part)).not.toContain(tail);
    }
    // The space for the phrase is reserved before the answer on every screen: a line is 29.7 px.
    const css = readFileSync('components/ink/screens.css', 'utf8');
    expect(css).toMatch(/^\.post-from \{ display: grid; [^}]*min-height: 48px; \}/m);
    const kept = until(css, '.post-from');
    for (const screen of screens) {
      const place = parseFloat(kept.findLast(({ px }) => screen <= px)?.value ?? '48');
      expect(lines(`They match the chain. ${tail}`, column(screen), 22) * 29.7, `${screen} px`).toBeLessThanOrEqual(place);
    }
  });

  test('no answer: the heading has a question; the space for the question and the answer is reserved from the opening of the page', () => {
    const waiting: Partial<Checked>[] = [{ state: undefined }, { explain: undefined }, { coin: undefined, claims: undefined, explain: undefined }, { explain: { error } }, { claims: undefined, explain: undefined }];
    for (const part of waiting) expect(head(part)).toBe(question);
    const cells = (checked: Checked | null) => text(html(<PostTitle checked={checked} />));
    const place = 'We check each claim against the chain. Follow it with $10,000 and $10,000 comes back. If price returns to where it was before you bought and 1000 linked wallets sell first.';
    expect(cells(null)).toBe(`${question} ${place}`);
    // When the answer arrives the question does not disappear but becomes invisible, so there are no fewer lines.
    const answered = html(<PostTitle checked={{ text: aped, coin, claims, explain: { data: explained }, state }} />);
    expect(text(answered)).toBe(`1 of 3 claims doesn’t match the chain. ${question} ${place}`);
    expect(answered).toContain('<div class="held" aria-hidden="true"><p class="print-title">Is what');
    expect(answered).toMatch(/<div class="held" aria-hidden="true"><p class="print-title"><span>Follow it with .*<\/p><p class="print-lead">If price returns [^<]*<\/p><\/div><\/div>$/);
    expect(answered).toMatch(/^<div class="post-title" aria-live="polite">/);
  });

  test('under a heading with an amount is its condition: with a group, how many wallets it has; $0 and no amount have no condition', () => {
    expect(lead()).toBe(alone);
    expect(lead({ state: group(390) })).toBe('If price returns to where it was before you bought and 390 linked wallets sell first.');
    // The group holds 0%: the phrase does not mention wallets.
    const dust = group(3);
    const zero = dust.clusters.data!.clusters.map((c) => ({ ...c, supplyPct: 0 }));
    expect(lead({ state: { ...dust, clusters: { data: { ...dust.clusters.data!, clusters: zero } } } })).toBe('If price returns to where it was before you bought.');
    // The wallets are not fully checked: the amount is behind your own sale, and so is its condition.
    const some = group(390);
    expect(lead({ state: { ...some, clusters: { data: { ...some.clusters.data!, check: { ...clusters.check, status: 'unknown' } } } } })).toBe(alone);
    const blocked = { ...token(), sellable: { ...token().sellable, status: 'danger' as const, detail: 'A test sale failed' } };
    for (const part of [{ text: post }, { state: { ...state!, curve: { error } } }, { state: { ...state!, token: { data: blocked } } }, { explain: { data: explained } }]) expect(lead(part)).toBeUndefined();
  });

  test("the condition 'if price returns…' appears once on the screen: next to the amount at the top, or at the amount below when the post has none", () => {
    const condition = /If price returns to where it was before you bought and (?:you|3 linked wallets) sell first/g;
    const seen = (part: Partial<Checked>) => {
      const markup = html(<PostTitle checked={{ text: aped, coin, claims, explain: { data: explained }, state, ...part }} />) + render({ text: aped, ...part });
      return markup.split('What comes back').map((half) => text(half).match(condition)?.length ?? 0);
    };
    for (const state of [group(3), undefined]) {
      for (const part of [{}, { explain: { data: calm } }, { explain: { error } }, { claims: undefined, explain: undefined }, { claims: [] }]) {
        expect(seen({ ...part, ...(state && { state }) })).toEqual([1, 0]);
        expect(seen({ ...part, ...(state && { state }), text: post })).toEqual([0, 1]);
      }
    }
  });

  test('statuses are still awaited: no amount and no chart below, because they do not stand without a condition; a reason and $0 do not wait for one', () => {
    const end = (part: Partial<Checked>) => text(render({ text: aped, explain: undefined, ...part }).split('What comes back')[1]!);
    const form = 'of your $500 To break even, the price has to rise 0xf22d…7503::LOFI::LOFI Check this trade';
    for (const part of [{}, { state: undefined }]) expect(end(part)).toMatch(new RegExp(`^"> ${form.replaceAll('$', '\\$')}`));
    expect(end({ state: undefined, text: post })).toContain(`Buying LOFI. $500 ${form}`);
    // A screen reader does not get a sentence with empty lines.
    expect(render({ text: aped, state: undefined }).split('What comes back')[1]).toMatch(/<p aria-hidden="true"><b><span class="ti-blank"/);
    expect(end({ state: { ...state!, curve: { error } } })).toContain('Not checked The server did not answer.');
    const blocked = { ...token(), sellable: { ...token().sellable, status: 'danger' as const, detail: 'A test sale failed' } };
    // $0 is already in the heading, here are the coin and the full reason.
    expect(end({ state: { ...state!, token: { data: blocked } } })).toMatch(/^"> Buying LOFI\. A test sale failed Check this trade/);
    // The post has no amount: the condition is its own and there is nothing to wait for.
    expect(end({ text: post })).toMatch(/you sell first: \$500 \$\d+ back/);
  });

  test('a foreign status does not count as checked', () => {
    const claims = [{ quote: 'other', status: 'supported' as const }, ...calm.claims.slice(1)];
    expect(first({ explain: { data: { ...calm, claims } } })).toContain('Only 1 of 3 claims could be checked');
    expect(head({ explain: { data: { ...calm, claims } }, text: post })).toBe('Only 1 of 3 claims could be checked.');
  });

  test('selling is impossible: $0 and a reason; no price, no amount in the post or no coin: no phrase', () => {
    const blocked = { ...token(), sellable: { ...token().sellable, status: 'danger' as const, detail: 'A test sale failed' } };
    expect(first({ state: { ...state, token: { data: blocked } } })).toContain('Follow it with $500 and $0 comes back. A test sale failed.');
    // Nothing is contradicted: $0 is in the heading, the reason is in the paragraph before the result of the check.
    const stuck = { state: { ...state, token: { data: blocked } }, explain: { data: calm } };
    expect([head(stuck), first(stuck)]).toEqual(['Follow it with $500 and $0 comes back.', 'A test sale failed. Only 1 of 3 claims could be checked, and it matches the chain. It says nothing about the price.']);
    for (const part of [{ text: post }, { coin: { ...coin, amountUsd: 700 } }, { coin: undefined }, { state: { ...state, curve: { error } } }]) {
      expect(first(part)).not.toContain('Follow it');
      expect(head({ ...part, explain: { data: calm } })).not.toContain('Follow it');
    }
  });

  test('the network blocks selling: short everywhere, its error text of any length is collapsed under the breakdown', () => {
    const blockedBy = (detail: string, words = aped) => {
      const data = { ...token(), sellable: { ...token().sellable, status: 'danger' as const, detail } };
      const part = { state: { ...state, token: { data } } };
      const markup = render({ text: words, ...part });
      return { said: first(part), row: text(rows(markup).at(-1)!), held: text(/<p class="held".*?<\/p>/.exec(markup)?.[0] ?? ''), end: markup.split('What comes back')[1]! };
    };
    const detail = `The network rejects a buy and an immediate sale: ${'MoveAbort in 0x2::coin::split, '.repeat(9)}code 7`;
    const { said, row, held, end } = blockedBy(detail);
    expect(said).toBe('Follow it with $500 and $0 comes back. The network blocks selling it.');
    expect(said.length).toBeLessThan(held.length);
    expect(row).toBe('Aped $500 $0 back The network blocks selling it.');
    for (const [markup, shown] of [[end, 'Buying LOFI. The network blocks selling it'], [blockedBy(detail, post).end, 'Buying LOFI. The network blocks selling it $500 $0 back']] as const) {
      expect(markup).toContain(`<details><summary>What the network answered</summary><p>${detail}</p></details>`);
      expect(text(markup.replace(/<details>.*?<\/details>/, ''))).toMatch(new RegExp(`^"> ${shown.replaceAll('$', '\\$')} Check this trade`));
    }
    // The check writes the start of this phrase: if it changes there, the long text returns to the first line.
    expect(readFileSync('lib/simulate/sellable.ts', 'utf8')).toContain('`The network rejects ');
    // No market: the network has nothing to do with it.
    const { said: none, end: market } = blockedBy('No market to sell this coin');
    expect(none).toContain('$0 comes back. No market to sell this coin.');
    expect(market).not.toContain('<details>');
  });

  test('while there is no amount, the space for the phrase is taken by a line that is neither seen nor heard', () => {
    const held = (part: Partial<Checked> = {}) => /<p class="held" aria-hidden="true">.*?<\/p>/.exec(render({ text: aped, ...part }))?.[0];
    for (const part of [{ state: undefined }, { explain: undefined }]) {
      expect(first(part)).toBe('checking the post');
      expect(held(part)).toBe(held());
    }
    // The longest outcome: no answer adds lines.
    expect(text(held()!)).toBe('Follow it with $500 and $500 comes back. If price returns to where it was before you bought and 1000 linked wallets sell first.');
    const places = [...render({ text: aped }).matchAll(/<p class="held" aria-hidden="true">.*?<\/p>/g)].map(([place]) => text(place));
    // A network refusal with a check result of the same length wraps differently, so it has its own space.
    expect(places.slice(1)).toEqual(['The network blocks selling it. Only 10 of 11 claims could be checked, and they match the chain. It says nothing about the price.']);
    const blocked = { ...token(), sellable: { ...token().sellable, status: 'danger' as const, detail: 'The network rejects a sale' } };
    for (const state of [group(999), { ...group(999), token: { data: blocked } }]) {
      for (const explain of [{ data: explained }, { data: calm }, all('supported').explain]) {
        const said = first({ state, explain });
        expect(said.length).toBeLessThanOrEqual(text(held()!).length);
        for (const screen of screens) {
          const place = Math.max(...places.map((words) => lines(words, column(screen), 22)));
          expect(lines(said, column(screen), 22), `${screen} px: ${said}`).toBeLessThanOrEqual(place);
        }
      }
    }
    expect(held({ text: post })).toBeUndefined();
    const css = readFileSync('components/ink/screens.css', 'utf8');
    expect(css).toContain(':is(.post-from, .post-title, .post-sum) > * { grid-area: 1 / 1; }');
    expect(css).toContain('.held { visibility: hidden; }');
  });

  test("'5k' without a dollar sign is the same phrase and has its own line with the amount back", () => {
    const markup = render({ text: `${post}. I just put in 5k, you should too`, coin: { ...coin, amountUsd: 5_000 }, state: { ...state, amountUsd: 5_000 } });
    expect(text(markup)).toMatch(/Follow it with \$5,000 and \$[\d,]+ comes back\./);
    expect(text(rows(markup).at(-1)!)).toMatch(/^I just put in 5k , you should too \$[\d,]+ back$/);
    // "5k" is unreadable under a full flourish, "5,000" is visible.
    const strokes = (typed: string) => /ti-struck">[^<]*<svg[^>]* data-how="([^"]*)"/.exec(rows(render({
      text: `LFG. Aped ${typed}`, coin: { ...coin, amountUsd: 5_000 }, claims: [], state: { ...state, amountUsd: 5_000, curve: { data: { ...curve, sell: curve.sell.map((p) => ({ ...p, usd: p.usd / 3 })) } } },
    })).at(-1)!)![1];
    expect(['5k', '$5k', '5000', '5,000'].map(strokes)).toEqual(['throughSmall', 'throughSmall', 'throughSmall', 'through']);
  });

  test('the card button is named as on the token screen', () => {
    expect(render()).toMatch(/<button[^>]*>Share<\/button>/);
    expect(render()).not.toContain('Card for X');
  });
});

describe('amount from the post', () => {
  const aped = `${post}. Aped $500`;
  const row = (part: Partial<Checked> = {}) => rows(render({ text: aped, ...part })).at(-1)!;

  test('it is crossed out, on the right the pen has the same amount back that would be below without it, without its condition', () => {
    const [, back] = /(\$\d+) back/.exec(text(render().split('What comes back')[1]!))!;
    expect(rows(render({ text: aped }))).toHaveLength(4);
    expect(struck(row())).toBe('$500');
    expect(text(row())).toBe(`Aped $500 ${back} back`);
    // The space for the reason stays: the lines below are where they were while waiting.
    expect(row()).toContain('<p class="tw-why fine">\u00a0</p>');
    expect(row()).toContain('ti-pen pen-note tw-pen');
    // A phrase without a claim has no status and no space for one.
    expect(render({ text: `gm. ${aped}` })).toContain('<li class="tw-plain"><p class="tw-line">gm.</p></li>');
  });

  test('selling is impossible: $0; no market and no price: words instead of an amount, without a stroke', () => {
    const blocked = { ...token(), sellable: { ...token().sellable, status: 'danger' as const, detail: 'A test sale failed' } };
    expect(text(row({ state: { ...state, token: { data: blocked } } }))).toBe('Aped $500 $0 back A test sale failed.');
    const noPrice = (code: ApiError['error']['code']) => row({ state: { ...state, curve: { error: { code, message: 'No price' } } } });
    expect(text(noPrice('UPSTREAM_UNAVAILABLE'))).toBe('Aped $500 Not checked No price.');
    expect(text(noPrice('NO_MARKET'))).toBe('Aped $500 no exit market No price.');
    expect(struck(noPrice('NO_MARKET'))).toBe('');
  });

  test('statuses and the amount wait for each other; when nobody parsed the claims, there is nothing to wait for', () => {
    for (const part of [{ state: undefined }, { explain: undefined }]) {
      expect(rows(render({ text: aped, ...part }))).toHaveLength(4);
      expect(rows(render({ text: aped, ...part })).join('')).not.toMatch(/back|supported|contradicted|not checkable|Not checked/);
    }
    expect(text(row({ claims: undefined, explain: undefined }))).toMatch(/Aped \$500 \$\d+ back/);
  });
});

describe('explanation of a status', () => {
  type Data = NonNullable<NonNullable<Checked['state']>['token']['data']>;
  type Said = ExplainResponse['claims'][number]['status'];
  /**
   * A line with one quote: the status word and the explanation. `data` is the token response, `null` means there
   * is none.
   */
  const why = (quote: string, type: (typeof claims)[number]['type'] | 'other', status: Said, data: Data | null = token()) => text(rows(render({
    text: quote, claims: [{ quote, type }], explain: { data: { ...explained, claims: [{ quote, status }] } },
    state: { ...state!, token: data ? { data } : { error } },
  }))[0]!).slice(quote.length + 1);
  const lp = (status: 'ok' | 'unknown') => ({ ...token(), lp: { id: 'lp' as const, status, title: 'Liquidity concentration', detail: '', source: 'Sui GraphQL' } });

  test('a liquidity lock cannot be confirmed: it says where to see who holds it; without the check only the first part', () => {
    const lock = 'not checkable We can’t confirm a lock.';
    for (const quote of ['liquidity is locked forever', 'LP burned', 'burnt the LP', '$5M liquidity locked', 'LPs locked']) {
      expect(why(quote, 'other', 'not checkable', lp('ok')), quote).toBe(`${lock} Who holds the liquidity is under Pool in the full check.`);
      for (const data of [token(), lp('unknown'), null]) expect(why(quote, 'other', 'not checkable', data), quote).toBe(lock);
    }
    for (const quote of ['the team is doxxed', 'they will help you', 'whirlpool of gains', 'the supply is locked']) {
      expect(why(quote, 'other', 'not checkable', lp('ok')), quote).toBe('not checkable We have no check for this kind of claim.');
    }
    // Another topic has the explanation of its own topic.
    expect(why('liquidity is $5M deep', 'liquidity', 'not checkable', lp('ok'))).toBe('not checkable The sell check could not run.');
  });

  test('pool size is not a lock: the number is not compared, the depth is visible in Pool; without pools or a response only the first part', () => {
    const size = 'not checkable We don’t check this number.';
    const { liquidity } = token();
    for (const quote of ['liquidity is $5M deep', '500k in the pool', '2 million in liquidity', 'LP of 5,000,000 USDC']) {
      expect(why(quote, 'other', 'not checkable'), quote).toBe(`${size} The pool’s real depth is under Pool in the full check.`);
      for (const data of [{ ...token(), liquidity: { ...liquidity, pools: [] } }, null]) expect(why(quote, 'other', 'not checkable', data), quote).toBe(size);
    }
    // Neither a lock nor an amount gives the general phrase; so does an amount that is not about the pool.
    for (const quote of ['The pool is safe', 'deep liquidity', '100% of LP is ours', '2 pools', '$5M market cap']) {
      expect(why(quote, 'other', 'not checkable', lp('ok')), quote).toBe('not checkable We have no check for this kind of claim.');
    }
  });

  const common = 'The mint, freeze, upgrade and sell checks found no problem.';
  const flagged = 'At least one of the mint, freeze, upgrade or sell checks raised a flag.';
  const upgrade = (part: Partial<Check>): Data => {
    const { rights, ...rest } = token(), [mint, freeze, was] = rights.checks;
    return { ...rest, rights: { ...rights, checks: [mint, freeze, { ...was, ...part }] } };
  };
  const unsellable = (): Data => ({ ...token(), sellable: { ...token().sellable, status: 'danger', detail: 'The network rejects a sale' } });

  test('one right is named: it says what its check found; not exactly one or no token response: the general phrase', () => {
    const destroyed = 'The UpgradeCap is destroyed: the package cannot be upgraded';
    for (const [quote, found] of [['Mint is renounced', 'No one can mint more'], ['no one can freeze you', 'No deny list'], ['can’t be frozen', 'No deny list'], ['not upgradeable', destroyed]] as const) {
      expect(why(quote, 'safety', 'supported', upgrade({ detail: destroyed })), quote).toBe(`supported ${found}.`);
      expect(why(quote, 'safety', 'supported', null), quote).toBe(`supported ${common}`);
    }
    for (const quote of ['no mint, no freeze', 'not a honeypot']) expect(why(quote, 'safety', 'supported'), quote).toBe(`supported ${common}`);
  });

  test('the post claims the code cannot be updated, but the UpgradeCap is live and there are no flags: it says an update is possible; with a flag, the general phrase', () => {
    for (const quote of ['not upgradeable', 'Immutable contract', 'the code can’t be changed']) {
      expect(why(quote, 'safety', 'contradicted'), quote).toBe('contradicted The package can be upgraded, but an upgrade cannot change the supply.');
      for (const data of [token('danger'), unsellable(), upgrade({ status: 'unknown', detail: 'Could not look up the UpgradeCap' }), null]) {
        expect(why(quote, 'safety', 'contradicted', data), quote).toBe(`contradicted ${flagged}`);
      }
    }
    // The upgrade check itself has the flag: its finding is named.
    const held = 'The UpgradeCap is held by the creator: the package can be changed';
    expect(why('not upgradeable', 'safety', 'contradicted', upgrade({ status: 'warn', detail: held }))).toBe(`contradicted ${held}.`);
    expect(why('Immutable contract', 'safety', 'contradicted', upgrade({ status: 'warn', detail: held }))).toBe(`contradicted ${flagged}`);
  });

  test('the finding is the first phrase of the check, with a single final period', () => {
    const said = (detail: string) => {
      const { rights, ...rest } = token(), [mint, freeze, upgrade] = rights.checks;
      return why('can’t be frozen', 'safety', 'supported', { ...rest, rights: { ...rights, checks: [mint, { ...freeze, detail }, upgrade] } });
    };
    for (const detail of ['No deny list', 'No deny list.', 'No deny list. Whether transfers can be paused was not checked', 'No deny list. One. Two.']) expect(said(detail), detail).toBe('supported No deny list.');
    expect(said('Fee 0.25% of x.y')).toBe('supported Fee 0.25% of x.y.');
  });

  test('no token response yet but the statuses arrived: the explanation space is empty, ready text does not change before the eyes', () => {
    const quotes = [{ quote: 'Mint is renounced', type: 'safety' as const }, { quote: 'liquidity is locked', type: 'other' as const }];
    const part = {
      text: 'Mint is renounced, liquidity is locked', claims: quotes,
      explain: { data: { ...explained, claims: [{ quote: quotes[0]!.quote, status: 'supported' as const }, { quote: quotes[1]!.quote, status: 'not checkable' as const }] } },
    };
    const whys = (state: Checked['state']) => [...render({ ...part, state }).matchAll(/<p class="tw-why fine">([^<]*)<\/p>/g)].map(([, why]) => why);
    expect(rows(render({ ...part, state: undefined })).map(text)).toEqual(['Mint is renounced , supported', 'liquidity is locked not checkable']);
    expect(whys(undefined)).toEqual(['\u00a0', '\u00a0']);
    expect(whys({ ...state!, token: { data: lp('ok') } })).toEqual([
      'No one can mint more.', 'We can’t confirm a lock. Who holds the liquidity is under Pool in the full check.',
    ]);
    // A failure is an answer too: the explanation is general but it is there.
    expect(whys({ ...state!, token: { error } })).toEqual([common, 'We can’t confirm a lock.']);
  });

  test('the explanation space is not smaller than the longest one at any width: the lines below do not shift', () => {
    const types = ['safety', 'holders', 'liquidity', 'price_target', 'other'] as const;
    const says = new Set(types.flatMap((type) => (['supported', 'contradicted', 'not checkable'] as const).flatMap((status) =>
      ['Mint is renounced', 'liquidity is locked', 'liquidity is $5M deep', 'safe'].flatMap((quote) =>
        [token('danger'), token('unknown'), lp('ok'), undefined, ...rightsAnswers()].map((data) => whyOf({ quote, type }, status, data))))));
    const css = readFileSync('components/ink/screens.css', 'utf8');
    // The width limit of `.fine` is 62ch: with it a long phrase would wrap even on a wide screen.
    expect(css).toMatch(/^\.tw-why \{[^}]*max-width: none;/m);
    const kept = until(css, '.tw-why');
    expect(kept).toHaveLength(2);
    expect(readFileSync('components/ink/system.css', 'utf8')).toContain('.ti-page { padding-inline: max(var(--space-3), min(3.33vw, var(--space-5))); }');
    for (const screen of screens) {
      const place = parseFloat(kept.findLast(({ px }) => screen <= px)?.value ?? '1lh');
      expect(Math.max(...[...says].map((words) => lines(words, column(screen)))), `${screen} px`).toBeLessThanOrEqual(place);
    }
  });

  test('another check decided the status: the one named in the quote is not blamed', () => {
    expect(why('Mint is renounced', 'safety', 'contradicted', token('danger'))).toBe('contradicted One address can mint more.');
    expect(why('Mint is renounced', 'safety', 'not checkable', token('unknown'))).toBe('not checkable One address can mint more.');
    expect(why('Mint is renounced', 'safety', 'contradicted', unsellable())).toBe(`contradicted ${flagged}`);
    expect(why('Mint is renounced', 'safety', 'not checkable')).toBe('not checkable Not all of the mint, freeze, upgrade and sell checks could run.');
  });
});

describe('amount under the breakdown', () => {
  const money = (part: Partial<NonNullable<Checked['state']>>) => text(render({ state: { ...state, ...part } }).split('What comes back')[1]!);

  test('amount back, break-even, coin address and a link to the token screen; no source or time', () => {
    const markup = render();
    // S(B(500)) on the mock curve.
    expect(money({})).toMatch(/Buying LOFI\. If price returns to where it was before you bought and you sell first: \$500 \$49\d back/);
    expect(money({})).toMatch(/ back −[\d.]+% of your \$500 To break even, the price has to rise [\d.]+%/);
    // The post has an amount: it is at the top with its condition, and the share, break-even and the coin address
    // stay here.
    expect(text(render({ text: `${post}. Aped $500` }).split('What comes back')[1]!)).toMatch(/^"> −[\d.]+% of your \$500 To break even, the price has to rise [\d.]+% 0xf22d…7503::LOFI::LOFI Check this trade/);
    expect(money({})).not.toMatch(SOURCE_LABEL);
    // The coin address is short, the full one is in the tooltip.
    expect(money({})).toContain('0xf22d…7503::LOFI::LOFI');
    expect(markup).toContain(`<code title="${LOFI}">`);
    expect(markup).toContain(`href="/t/${encodeURIComponent(LOFI)}?amount=500"`);
  });

  test('no price: a reason instead of an amount; selling is impossible: $0 back', () => {
    expect(money({ curve: { error } })).toMatch(/Not checked The server did not answer\. Try again\./);
    expect(money({ curve: { error: { code: 'NO_MARKET', message: 'No market for this coin' } } })).toMatch(/No market for this coin/);
    const blocked = { ...token(), sellable: { ...token().sellable, status: 'danger' as const, detail: 'A test sale failed' } };
    expect(money({ token: { data: blocked } })).toMatch(/A test sale failed \$500 \$0 back/);
    for (const part of [{ curve: { error } }, { curve: { error: { code: 'NO_MARKET' as const, message: '' } } }]) expect(money(part)).not.toContain('back');
  });

  test('the space for the answer is reserved at once: the buttons below do not shift on any screen, with a long and a short coin name, with and without an amount in the post', () => {
    const css = readFileSync('components/ink/screens.css', 'utf8');
    // The buttons are under the text on the left, not beside it.
    expect(css).toMatch(/^\.post-end \{ display: grid; grid-template-columns: minmax\(0, 1fr\);/m);
    // The answer and the copy that reserves the space share one cell; the height is not set by a number.
    expect(css).toContain(':is(.post-title, .post-sum) { display: grid; grid-template-columns: minmax(0, 1fr); }');
    expect(css).not.toMatch(/\.post-sum[^{}]*\{[^}]*height/);
    const pen = fontWidth('public/fonts/nanum-pen.ttf'), row = 19 * 1.35;
    // "rise 18%" does not wrap: a printed word and a number in pen, 1.75 times larger.
    const even = (word: string) => { const [said, ...rise] = word.split('\u00a0'); return print(said!) + (rise.length ? print(' ') + pen(rise.join(' ')) * 1.75 : 0); };
    /**
     * The height of the answer on a screen of width `screen`; margins: 8 px at break-even, 12 px at the coin
     * address, 22 px at the disclosure.
     */
    const tall = (block: string, screen: number) => {
      const box = column(screen);
      const [amount = ''] = /<div class="ti-amount">.*?<\/div>/.exec(block) ?? [];
      const [label, room] = [text(/<p class="print-text">.*?<\/p>/.exec(amount)?.[0] ?? ''), /data-room="(.*?)"/.exec(amount)?.[1] ?? ''];
      // The amount is under the space of the longest condition, so it stands where the form has it.
      expect(lines(label, box, 18), `${screen} px: ${label}`).toBeLessThanOrEqual(lines(room, box, 18));
      let height = amount && lines(room, box, 18) * 18 * 1.35 + 14 + Math.min(86, screen * 0.21) * 1.2 + 14 + 0.7 * (screen > 860 ? 120 : screen > 420 ? 90 : screen * 0.21);
      const rest = block.replace(amount, '').replace(/<details><summary>(.*?)<\/summary>.*?<\/details>/, (_, words: string) => { height = Number(height) + 22 + row * lines(words, box, 19); return ''; });
      height = Number(height) + (rest.includes('<button') ? row : 0);
      for (const [p, name = ''] of rest.matchAll(/<p(?: class="([^"]*)")?[^>]*>.*?<\/p>/g)) {
        const [, rise] = /<span class="ti-nowrap">(.*?)<\/p>/.exec(p) ?? [];
        if (rise) height += row + 8 + row * lines(`To break even, the price has to ${text(rise).replaceAll(' ', '\u00a0')}`, box, 19, even);
        else if (name.includes('ti-pen')) height += 36 * 0.8;
        else if (name === 'fine') height += 12 + row * lines(text(p), Math.min(box, 62 * print('0') * 19), 19);
        else height += row * lines(text(p), box, 19);
      }
      return height;
    };
    /** `less` times less comes back: break-even may be "18%" and may be "about 1,000×". */
    const poorer = (less: number) => ({ ...state!, clusters: { error }, curve: { data: { ...curve, sell: curve.sell.map((p) => ({ ...p, usd: p.usd / less })) } } });
    const blocked = { ...token(), sellable: { ...token().sellable, status: 'danger' as const, detail: `The network rejects a buy and an immediate sale: ${'MoveAbort '.repeat(99)}` } };
    const answers: Partial<Checked>[] = [
      { state: undefined }, { explain: undefined }, ...[1, 3, 1_000].map((less) => ({ state: poorer(less) })),
      { state: { ...state!, token: { data: blocked } } }, { state: { ...state!, curve: { error } } }, { state: { ...state!, curve: { error: { code: 'NO_MARKET', message: 'No market for this coin' } } } },
    ];
    const [short, long] = [LOFI, `0x${'8'.repeat(64)}::fartcoin::FARTCOIN`];
    const kept = (coinType: string, words: string) => spare.exec(drawn({ text: words, coin: { ...coin, coinType } }))![1]!;
    for (const words of [post, `${post}. Aped $500`]) {
      for (const coinType of [short, long]) {
        const place = kept(coinType, words);
        // The copy does not depend on what has already arrived: the space is the same from the first second.
        const seen = answers.map((part) => {
          const markup = drawn({ text: words, coin: { ...coin, coinType }, ...part });
          expect(spare.exec(markup)![1]).toBe(place);
          return /<div class="post-sum print-row" role="status"><div>(.*?)<\/div><div class="held"/.exec(markup)![1]!;
        });
        expect(seen[2]).toMatch(/To break even.*Linked wallets were not checked\..*<code /);
        for (const screen of screens) {
          for (const answer of seen) expect(tall(answer, screen), `${screen} px, ${coinType}: ${text(answer)}`).toBeLessThanOrEqual(tall(place, screen));
        }
      }
      // The address is short: even with a long coin name it takes one line on a wide screen.
      expect(tall(kept(long, words), 1_200)).toBeCloseTo(tall(kept(short, words), 1_200));
    }
  });

  test('clusters are not checked: it says so, and the amount has no tick', () => {
    const markup = render({ state: { ...state!, clusters: { error } } }).split('What comes back')[1]!;
    expect(text(markup)).toContain('Linked wallets were not checked.');
    expect(markup).not.toContain('ti-tick');
  });
});

describe('chart under the amount', () => {
  const { liquidity } = token();
  const candles = Array.from({ length: 168 }, (_, i) => ({
    at: new Date(Date.UTC(2026, 11, 15, i)).toISOString(), open: 1, high: 1.1, low: 0.9, close: i % 2 ? 1 : 1.05, volumeUsd: 100,
  }));
  const linked: ClusterReport = {
    ...clusters, clusters: [{ id: '1', kind: 'linked', wallets: ['0x1', '0x2', '0x3'], links: [], tokens: String(4e15), supplyPct: 0.4, netChange24h: '0', valueUsd: null }],
  };
  const under = (part: Partial<NonNullable<Checked['state']>> = {}, prices = candles) =>
    render({ state: { ...state!, token: { data: { ...token(), liquidity: { ...liquidity, candles: prices } } }, ...part } }).split('What comes back')[1]!;

  test('the candles and the line are in the same outcome with the same amount; no tabs, tags or pool column', () => {
    const alone = under();
    const [, back] = /(\$\d+) back/.exec(text(alone))!;
    expect(alone).toMatch(/ti-candle[^>]* d="M/);
    expect(alone).toMatch(/ti-stroke-pen" d="M/);
    expect(text(alone)).toContain(`you sell, ${back}`);
    expect(alone).not.toMatch(/Money in the pool|role="tab|ti-chart-tools|Slide the black tags/);
    // There is a linked group, so the outcome is the group's, and it sells earlier on the chart.
    const group = under({ clusters: { data: linked } });
    expect(text(group)).toContain('and 3 linked wallets sell first:');
    expect(text(group)).toContain('3 linked wallets sell');
    expect(text(group)).toContain(`you sell, ${/(\$\d+) back/.exec(text(group))![1]}`);
    expect(text(alone)).not.toContain('3 linked wallets sell');
  });

  test('the groups hold 0% of supply: the chart does not have their sales, the amount is the same as without them', () => {
    const [group] = linked.clusters;
    const dust = text(under({ clusters: { data: { ...linked, clusters: ['1', '2', '3'].map((id) => ({ ...group!, id, tokens: '228853261', supplyPct: 0 })) } } }));
    const back = (words: string) => /(\$\d+) back/.exec(words)![1]!;
    expect(dust).not.toMatch(/group \d|linked wallets/);
    expect(dust).toContain(`you sell, ${back(dust)}`);
    expect(back(dust)).toBe(back(text(under())));
  });

  test('the amount back is on the screen at most three times: in the answer, at the post phrase and on the chart; it is not under the breakdown', () => {
    const data = { ...token(), liquidity: { ...liquidity, candles } };
    for (const { explain, clusters } of [{ explain: explained, clusters: linked }, { explain: { ...explained, claims: explained.claims.map(({ quote }) => ({ quote, status: 'supported' as const })) }, clusters: state!.clusters.data! }]) {
      const checked: Checked = { text: `${post}. Aped $500`, coin, claims, explain: { data: explain }, state: { ...state!, token: { data }, clusters: { data: clusters } } };
      // What the eyes see: without the copies that reserve space and without the chart table for screen readers.
      const seen = (html(<PostTitle checked={checked} />) + html(<PostView checked={checked} onRetry={() => {}} />))
        .replace(/<(div|p) class="held".*?<\/\1>/g, '').replace(/<div class="ti-sr">.*?<\/table>/g, '');
      const back = /and (\$\d+) comes back/.exec(text(seen))![1]!;
      expect(text(seen).split(back)).toHaveLength(4);
      expect(text(/<div class="post-sum.*?<div class="btns">/.exec(seen)![0]).replace(' of your $500 ', ' ')).not.toContain('$');
    }
  });

  test('no candles or no curve: no chart, and no space is reserved for it', () => {
    for (const markup of [under({ token: { data: token() } }), under({}, []), under({ curve: { error } }), render({ state: undefined })]) expect(markup).not.toContain('c-day');
  });
});

describe('screen', () => {
  type Props = { children: ReactElement<Props>[]; value: string; checked: Checked; onChange(e: unknown): void; onClick(): void; onKeyDown(e: unknown): void; onRetry(): void; onPick(coinType: string): void };
  const screen = () => {
    hooks.next = 0;
    const [heading, form, view, example] = (PostScreen() as ReactElement<Props>).props.children;
    const [field, , hint] = form!.props.children;
    return { heading: text(/<h1.*?<\/h1>/.exec(html(heading!))![0]), field: field!.props, view: view?.props, example: example ? example.props.children as unknown as ReactElement<Props> : undefined, hint: hint ? (hint.props.children as unknown as ReactElement<Props>) : undefined };
  };
  const enter = (value: string) => {
    screen().field.onChange({ target: { value } });
    screen().field.onKeyDown({ key: 'Enter', nativeEvent: {}, preventDefault() {} });
  };
  const settle = () => new Promise((done) => setImmediate(done));

  let calls: { url: string; body?: { text?: string; claims?: unknown }; signal: AbortSignal }[];
  let resolve: (text: string) => ResolveResult | Promise<ResolveResult>;
  let explain: () => Response;
  beforeEach(() => {
    Object.assign(hooks, { on: true, cells: [], leave: undefined });
    hooks.push.mockClear();
    calls = [];
    resolve = () => ({ kind: 'post', ...coin, claims, truncated: false });
    explain = () => Response.json(explained);
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const body = init.body === undefined ? undefined : JSON.parse(init.body as string) as { text: string };
      calls.push({ url, body, signal: init.signal! });
      if (url === '/api/resolve') return Response.json(await resolve(body!.text));
      if (url === '/api/explain') return explain();
      return Response.json(url.startsWith('/api/token') ? token() : url.startsWith('/api/curve') ? curve : clusters);
    });
  });
  afterEach(() => { hooks.on = false; vi.unstubAllGlobals(); });

  test("'Try an example' is only on an empty page: it puts a ready post in the field and sends nothing", async () => {
    expect(text(html(screen().example!))).toBe('Try an example');
    screen().example!.props.onClick();
    await settle();
    expect(screen().field.value).toBe(POST_EXAMPLE);
    expect(calls).toEqual([]);
    expect(screen().view).toBeFalsy();
    // The field already has text, and nothing may overwrite it.
    expect(screen().example).toBeUndefined();
    screen().field.onKeyDown({ key: 'Enter', nativeEvent: {}, preventDefault() {} });
    await vi.waitFor(() => expect(screen().view!.checked).toMatchObject({ text: POST_EXAMPLE, coin }));
    expect(calls[0]!.body!.text).toBe(POST_EXAMPLE);
    // The breakdown is on the screen and the field was cleared: the page is not empty.
    screen().field.onChange({ target: { value: '' } });
    expect(screen().example).toBeUndefined();
  });

  test('post: the statuses and the amount are there, the explanation is requested after the clusters', async () => {
    enter(post);
    expect(screen().heading).toBe(question);
    expect(screen().view!.checked).toEqual({ text: post });
    await vi.waitFor(() => expect(screen().view!.checked).toMatchObject({ coin, explain: { data: explained }, state: { amountUsd: 500 } }));
    expect(screen().heading).toBe('1 of 3 claims doesn’t match the chain.');
    const order = calls.map(({ url }) => url.split('?')[0]);
    expect(order.indexOf('/api/explain')).toBeGreaterThan(order.indexOf('/api/clusters'));
    expect(calls.find(({ url }) => url === '/api/explain')!.body!.claims).toEqual(claims);
    expect(hooks.push).not.toHaveBeenCalled();
  });

  test('the AI did not respond: there is a coin but no claims, so statuses are not requested', async () => {
    resolve = () => ({ kind: 'token', ...coin });
    enter(post);
    await vi.waitFor(() => expect(screen().view!.checked.state).toBeTruthy());
    expect(screen().view!.checked.claims).toBeUndefined();
    expect(calls.map(({ url }) => url)).not.toContain('/api/explain');
  });

  test("explanation failure: 'Try again' repeats the check, not the parsing of the text", async () => {
    explain = () => Response.json({ error }, { status: 502 });
    enter(post);
    await vi.waitFor(() => expect(screen().view!.checked.explain).toEqual({ error }));
    explain = () => Response.json(explained);
    screen().view!.onRetry();
    expect(screen().view!.checked.explain).toBeUndefined();
    await vi.waitFor(() => expect(screen().view!.checked.explain).toEqual({ data: explained }));
    expect(calls.filter(({ url }) => url === '/api/resolve')).toHaveLength(1);
  });

  test('several coins: the choice is under the field, the breakdown stays on this page', async () => {
    resolve = () => ({ kind: 'choose', options: [], amountUsd: 500, stamp: curve.stamp, claims, truncated: false });
    enter(post);
    await vi.waitFor(() => expect(screen().hint?.type).toBe(ResolveAnswer));
    expect(screen().view).toBeUndefined();
    screen().hint!.props.onPick(LOFI);
    await vi.waitFor(() => expect(screen().view!.checked).toMatchObject({ text: post, coin, explain: { data: explained } }));
    expect(screen().hint).toBeUndefined();
    expect(hooks.push).not.toHaveBeenCalled();
  });

  test('the field grows with the text from three lines to ten, the answer is below it in the flow, not on top of the page', () => {
    const css = readFileSync('components/ink/screens.css', 'utf8');
    const field = /^\.post-ask\.find \.ti-input \{([^}]*)\}/m.exec(css)![1]!;
    for (const rule of ['height: auto', 'field-sizing: content', 'min-height: calc(3lh + 20px)', 'max-height: calc(10lh + 20px)', 'overflow-y: auto']) expect(field).toContain(rule);
    // 20px are the padding and the border of the field itself.
    expect(/^\.big \.ti-input \{[^}]*padding-block: (\d+)px/m.exec(css)![1]).toBe('9');
    const answer = /^\.post-ask > \.hint \{([^}]*)\}/m.exec(css)![1]!;
    for (const rule of ['position: static', 'grid-column: 1 / -1', 'max-height: none', 'overflow: visible']) expect(answer).toContain(rule);
    expect(css).toMatch(/^\.hint \{ position: absolute;/m);      // in the header and at the start it is still a list on top of the page
  });

  test('a link to X gives a hint under the field, a wallet opens its screen', async () => {
    resolve = () => ({ kind: 'paste_text' });
    enter('https://x.com/a/status/1');
    await vi.waitFor(() => expect(screen().hint).toBeTruthy());
    expect(text(html(screen().hint!))).toContain('Paste the text of the post instead.');
    resolve = () => ({ kind: 'wallet', address: '0xa1' });
    enter('0xa1');
    await vi.waitFor(() => expect(hooks.push).toHaveBeenCalledExactlyOnceWith('/w/0xa1'));
  });

  test('the text was changed or the page was left: a late response is not applied', async () => {
    let reply!: (result: ResolveResult) => void;
    resolve = () => new Promise((done) => { reply = done; });
    enter('0xa1');
    await settle();
    screen().field.onChange({ target: { value: '0xa1b' } });
    expect(calls[0]!.signal.aborted).toBe(true);
    reply({ kind: 'wallet', address: '0xa1' });
    await settle();
    expect(hooks.push).not.toHaveBeenCalled();
    expect(screen().view).toBeFalsy();
    expect(screen().field.value).toBe('0xa1b');

    enter('0xa1b');
    hooks.leave!();
    expect(calls.at(-1)!.signal.aborted).toBe(true);
  });
});
