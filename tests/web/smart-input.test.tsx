import { readFileSync } from 'node:fs';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import CheckPage from '../../app/check/page';
import { ask, hrefFor, ResolveAnswer } from '../../components/smart-input';
import type { ErrorCode, ResolveResult } from '../../src/contracts';
import { SOURCE_LABEL, gluedText as text } from './text';

// Only the router: it does not exist outside a Next app, and the markup is what is tested.
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => '/' }));

const COIN = '0xabc::lofi::LOFI';
const stamp = { source: 'GeckoTerminal', at: '2026-12-22T12:00:00.000Z' };
const done = (result: ResolveResult) => html(<ResolveAnswer answer={{ status: 'done', result }} />);
const hit = (i: number) => ({ coinType: `0x${i}::lofi::LOFI`, symbol: 'LOFI', liquidityUsd: 120_000.4, createdAt: '2026-11-01T00:00:00Z' });
const post = { kind: 'post' as const, amountUsd: 500, claims: [], truncated: false };

test('/check: one input field with examples under it', () => {
  const page = html(<CheckPage />);
  expect(page.match(/<(input|textarea)\b/g)).toEqual(['<textarea']);
  expect(page).toMatch(/<h1[^>]*>How much comes back if you buy now\?<\/h1>/);
  expect(page).toContain('class="find big"');
  expect(page.indexOf('$HIPPO 500')).toBeGreaterThan(page.indexOf('<textarea'));
});

test("a trade is mentioned in the placeholder, the aria-label and the 'not understood' answer", () => {
  const page = html(<CheckPage />);
  expect(page).toMatch(/aria-label="[^"]*trade/);
  expect(page).toMatch(/placeholder="[^"]*trade/);
  expect(text(done({ kind: 'unclear' }))).toContain('a transaction digest');
});

describe('kinds of answers', () => {
  test.each([
    [{ kind: 'token', coinType: COIN, amountUsd: 500 }, `/t/${encodeURIComponent(COIN)}?amount=500`, COIN],
    [{ ...post, coinType: COIN }, `/t/${encodeURIComponent(COIN)}?amount=500`, COIN],
    [{ kind: 'wallet', address: '0xa1' }, '/w/0xa1', '0xa1'],
    [{ kind: 'trade', digest: '9xYz' }, '/w/tx/9xYz', '9xYz'],
  ] as const)('%o is a transition, the address is visible', (result, href, address) => {
    expect(hrefFor(result)).toBe(href);
    expect(done(result)).toContain(`href="${href}"`);
    expect(text(done(result))).toContain(address);
  });

  test('choose: at most five, each with an address, liquidity and age; no source or time', () => {
    const result: ResolveResult = { kind: 'choose', amountUsd: 500, stamp, options: [1, 2, 3, 4, 5, 6].map(hit) };
    const markup = done(result);
    expect(hrefFor(result)).toBeNull();
    expect(markup.match(/<li>/g)).toHaveLength(5);
    expect(markup).toContain(`href="/t/${encodeURIComponent(hit(1).coinType)}?amount=500"`);
    expect(text(markup)).toContain(hit(5).coinType);
    expect(text(markup)).toContain('Liquidity $120,000\u00a0· created 2026-11-01');
    expect(text(markup)).not.toMatch(SOURCE_LABEL);
  });

  test('an address in the list wraps and uses the page font both under the /check field and in the top bar', () => {
    const rule = /^:is\(\.hint, \.ti-topbar \.drop\) code \{([^}]*)\}/m.exec(readFileSync('components/ink/screens.css', 'utf8'))?.[1];
    expect(rule).toContain('font: inherit;');
    expect(rule).toContain('overflow-wrap: anywhere;');
  });

  test('choose without options is unknown with a reason', () => {
    expect(text(done({ kind: 'choose', amountUsd: 1, stamp, options: [] }))).toBe('Nothing to check No token with a market matches this ticker.');
  });

  test.each([
    [{ kind: 'paste_text' }, 'Paste the text of the post'],
    [{ kind: 'unclear' }, 'could not tell what this is'],
    [{ ...post, coinType: null }, 'no token in this post'],
  ] as const)('%o is a hint without a transition', (result, words) => {
    expect(hrefFor(result)).toBeNull();
    expect(text(done(result))).toContain(words);
  });

  test('a cut post without a token: it says that only the start was read', () => {
    expect(text(done({ ...post, coinType: null, truncated: true }))).toContain('Only its beginning was read');
    expect(text(done({ ...post, coinType: null }))).not.toContain('Only its beginning was read');
  });

  test('loading', () => {
    expect(text(html(<ResolveAnswer answer={{ status: 'loading' }} />))).toBe('Loading answer…');
  });

  test.each([
    ['TOKEN_NOT_FOUND', 'Nothing to check'],
    ['NO_MARKET', 'Nothing to check'],
    ['INVALID_INPUT', 'Nothing to check'],
    ['UPSTREAM_UNAVAILABLE', 'Not checked'],
    ['RATE_LIMITED', 'Not checked'],
  ] as [ErrorCode, string][])("%s: '%s' and a reason", (code, word) => {
    const markup = html(<ResolveAnswer answer={{ status: 'failed', error: { code, message: 'why' } }} />);
    expect(text(markup)).toBe(`${word} why`);
  });

  test('a retry is offered only when the source did not respond', () => {
    const failed = (code: ErrorCode) => text(html(<ResolveAnswer answer={{ status: 'failed', error: { code, message: 'why' } }} onRetry={() => {}} />));
    expect(failed('UPSTREAM_UNAVAILABLE')).toContain('Try again');
    expect(failed('TOKEN_NOT_FOUND')).not.toContain('Try again');
  });

  test('a token name with HTML is shown as text', () => {
    const markup = done({ kind: 'choose', amountUsd: 1, stamp, options: [{ ...hit(1), symbol: '<img src=x onerror=alert(1)>' }] });
    expect(markup).not.toContain('<img');
    expect(markup).toContain('&lt;img');
  });
});

describe('/api/resolve request', () => {
  const reply = (body: string, status = 200): typeof fetch => async () => new Response(body, { status });

  test('sends the text and returns the response as is', async () => {
    const calls: unknown[] = [];
    const answer = await ask('lofi 2k', async (url, init) => {
      calls.push([url, init?.method, init?.body]);
      return new Response('{"kind":"unclear"}');
    });
    expect(calls).toEqual([['/api/resolve', 'POST', '{"text":"lofi 2k"}']]);
    expect(answer).toEqual({ status: 'done', result: { kind: 'unclear' } });
  });

  test('a route error arrives with its code', async () => {
    const error = { code: 'NO_MARKET', message: 'No pool' };
    expect(await ask('x', reply(JSON.stringify({ error }), 404))).toEqual({ status: 'failed', error });
  });

  test.each([
    ['no connection', (async () => { throw new TypeError('offline'); }) as typeof fetch],
    ['not JSON', reply('<html>', 502)],
  ])('%s: source error', async (_, request) => {
    expect(await ask('x', request)).toMatchObject({ status: 'failed', error: { code: 'UPSTREAM_UNAVAILABLE' } });
  });
});
