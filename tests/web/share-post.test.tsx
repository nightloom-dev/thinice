import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { onPost, readPost, savePost } from '../../components/post-memo';
import { remember, rememberChoice } from '../../components/smart-input';
import { model, type ScreenState } from '../../components/token-screen/model';
import { TokenView } from '../../components/token-screen/view';
import { CLAIMS, curve, LOFI, token } from '../../e2e/mocks';
import type { ExplainResponse } from '../../src/contracts';
import { SOURCE_LABEL, text } from './text';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => '/' }));
afterEach(() => vi.unstubAllGlobals());

const claims = [...CLAIMS];
function storage() {
  const items = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  });
}

describe('a post leads to the screen with its claims', () => {
  test('a post and a choice from a post store the claims, a ticker erases them', () => {
    storage();
    remember({ kind: 'post', coinType: LOFI, amountUsd: 500, claims, truncated: true });
    expect(readPost(LOFI)).toEqual({ claims, truncated: true });
    remember({ kind: 'token', coinType: LOFI, amountUsd: 500 });
    expect(readPost(LOFI)).toBeUndefined();

    const choose = { kind: 'choose' as const, options: [], amountUsd: 500, stamp: { source: 'GeckoTerminal', at: '' } };
    rememberChoice({ ...choose, claims, truncated: false }, LOFI);
    expect(readPost(LOFI)).toEqual({ claims, truncated: false });
    rememberChoice(choose, LOFI);
    expect(readPost(LOFI)).toBeUndefined();
  });

  test('the post text goes together with the claims, also when the coin is chosen from the list', () => {
    storage();
    remember({ kind: 'post', coinType: LOFI, amountUsd: 500, claims, truncated: false }, 'ape $LOFI');
    expect(readPost(LOFI)?.text).toBe('ape $LOFI');
    rememberChoice({ kind: 'choose', options: [], amountUsd: 500, stamp: { source: 'GeckoTerminal', at: '' }, claims, truncated: false }, LOFI, 'ape it');
    expect(readPost(LOFI)?.text).toBe('ape it');
  });

  test('the same screen learns about a new record: a post after a ticker and a ticker after a post', () => {
    storage();
    const seen: unknown[] = [];
    const off = onPost((coinType, amountUsd) => seen.push([coinType, amountUsd, readPost(coinType)]));
    remember({ kind: 'post', coinType: LOFI, amountUsd: 500, claims, truncated: false });
    remember({ kind: 'token', coinType: LOFI, amountUsd: 500 });
    off();
    remember({ kind: 'token', coinType: LOFI, amountUsd: 500 });
    expect(seen).toEqual([[LOFI, 500, { claims, truncated: false }], [LOFI, 500, undefined]]);
  });

  test('closed storage and garbage in it: no claims, not an exception', () => {
    expect(() => savePost(LOFI, { claims })).not.toThrow();
    expect(readPost(LOFI)).toBeUndefined();
    storage();
    sessionStorage.setItem(`post:${LOFI}`, '{');
    expect(readPost(LOFI)).toBeUndefined();
  });
});

const data: ExplainResponse = { text: 'Selling moves this pool a lot.', by: 'ai', level: 'cracking', pricesAt: '2026-12-22T11:58:00Z', claims: [{ quote: claims[1]!.quote, status: 'supported' }] };
const base: ScreenState = { token: { data: token() }, curve: { data: curve }, clusters: {}, amountUsd: 500 };
const render = (part: Partial<ScreenState>) => html(
  <TokenView coinType={LOFI} state={{ ...base, ...part }}
    onAmount={() => {}} onSettled={() => {}} onOutcome={() => {}} onHolding={() => {}} onCheck={() => {}} onFix={() => {}} onClose={() => {}} onExplain={() => {}} onRetry={() => {}} onOwn={() => {}} />);

describe('explanation and claims on the token screen', () => {
  test('from a post: the statuses and a note about the cut, no price time', () => {
    const seen = text(render({ explain: { amountUsd: 500, post: { claims, truncated: true }, data } }));
    expect(seen).not.toMatch(SOURCE_LABEL);
    expect(seen).not.toContain('Checks on this screen');
    expect(seen).toContain('no one can mint more supported');
    expect(seen).toContain('longer than 4,000 characters');
  });

  test('the verdict in the text differs from the screen verdict: a line says so; they match: no line', () => {
    const level = model(base).verdict!.level;
    const other = level === 'broken' ? 'cracking' as const : 'broken' as const;
    const note = (said: ExplainResponse['level']) => render({ explain: { amountUsd: 500, data: { ...data, level: said } } });
    expect(note(other)).toContain('they were calculated separately');
    expect(note(level)).not.toContain('they were calculated separately');
  });

  test('a post without claims: the quote is there, the claims block is not', () => {
    const markup = render({ explain: { amountUsd: 500, post: { claims: [], text: 'just ape' } } });
    expect(text(markup)).toContain('just ape');
    expect(markup).not.toContain('Claims in the post');
  });

  test('without a post there are no claims; a text about another amount is not shown, a request is offered', () => {
    const seen = text(render({ amountUsd: 900, explain: { amountUsd: 500, data } }));
    expect(seen).toContain('Explain this amount');
    expect(seen).not.toContain(data.text);
    expect(seen).not.toContain('Claims in the post');
  });
});
