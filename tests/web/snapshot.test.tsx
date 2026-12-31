import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import Image from '../../app/v/[id]/opengraph-image';
import Loading from '../../app/v/[id]/loading';
import { condition, figures, Snapshot, summary } from '../../components/snapshot';
import { CardImage, cardPicture, type Drawing, tokenDrawing, walletDrawing } from '../../components/snapshot/image';
import { memoryStore, type Store } from '../../lib/cache';
import { GRID_MAX_USD } from '../../lib/thresholds';
import type { CardSnapshot, WalletReport } from '../../src/contracts';
import { fontWidth } from './font';
import { text } from './text';

// next/headers does not work outside a request, and the image takes the site address from it.
vi.mock('next/headers', () => ({ headers: async () => new Headers({ host: 'thinice.example' }) }));
// The search field in the top bar calls the router.
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => '/v/x' }));

const CARD: CardSnapshot = {
  id: '3f0e8a52-6f0f-4c39-9d0e-0c9a3f1f7a11',
  coinType: '0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI',
  symbol: 'LOFI', amountUsd: 1000,
  verdict: {
    level: 'cracking', preliminary: false,
    reason: { checkId: 'queue', text: 'If linked wallets sell first, you lose $188 of your $1,000', lossUsd: 188 },
  },
  iceHoldsUsd: 928, safe: 'none', returnedUsd: 967.74, queueUsd: 812, checkpoint: 123456789,
  createdAt: '2026-12-22T14:32:05Z', pricesAt: '2026-12-22T09:10:00Z',
};
const NO_FIGURES: CardSnapshot = { ...CARD, safe: undefined, iceHoldsUsd: null, queueUsd: null };
const url = `https://thinice.example/v/${CARD.id}`;
const page = (card: CardSnapshot | null = CARD, error?: string) => html(<Snapshot card={card} error={error} url={url} />);
/** The text of the image: the same markup that goes to next/og. */
const drawn = (card: CardSnapshot) => text(html(<CardImage drawing={tokenDrawing(card)} colors={{}} site="thinice.example" />));
const hrefOf = (markup: string, label: string) =>
  markup.match(new RegExp(`<a [^>]*href="([^"]+)"[^>]*>${label}</a>`))?.[1]?.replaceAll('&amp;', '&') ?? '';

describe('page', () => {
  test('token, amount, verdict, three figures; no source or time under them', () => {
    const markup = page();
    const seen = text(markup);
    expect(seen).toContain(CARD.coinType);
    expect(seen).toMatch(/^Buying LOFI for \$1,000 \$812 back/);
    expect(seen).toContain('$812 back −19% if price returns to where it was before you bought and linked wallets sell first.');
    expect(seen).toContain('Thin ice. If linked wallets sell first, you lose $188 of your $1,000.');
    expect(seen).not.toContain('Exit queue');
    expect(seen).toContain('Ice holds up to No amount is safe You keep if price returns $968 To where it was before you bought You keep if linked wallets sell first $812 Snapshot from');
    expect(seen).not.toContain('Preliminary');
  });

  test("'Ice holds up to' is rounded down on the page and in the image", () => {
    const card: CardSnapshot = { ...CARD, safe: undefined, iceHoldsUsd: 149.6, verdict: { ...CARD.verdict, level: 'solid' } };
    expect(text(page(card))).toContain('Ice holds up to $149 ');
    expect(drawn(card)).toContain('Ice holds up to $149 ');
    expect(drawn(card)).not.toContain('$150');
  });

  test("less than a dollar has cents on the page, in the image and in the post: '$0 back' would be untrue", () => {
    const card: CardSnapshot = { ...CARD, amountUsd: 1, returnedUsd: 0.97, queueUsd: 0.4 };
    expect(text(page(card))).toMatch(/for \$1 \$0\.40 back .* \$0\.97 To where .* sell first \$0\.40 Snapshot from/);
    expect(drawn(card)).toMatch(/for \$1 \$0\.40 back .*If price returns \$0\.97 back If linked wallets sell first \$0\.40 back/);
    expect(summary(card)).toContain('$0.40 comes back if');
    expect(drawn({ ...card, queueUsd: 0.001 })).toContain('If linked wallets sell first under $0.01 22 Dec 2026');
  });

  test("a queue printed with the same amount as selling first is 'you sell first'; a dollar less is linked wallets", () => {
    const same: CardSnapshot = { ...CARD, queueUsd: CARD.returnedUsd };
    expect(condition(same)).toContain('you sell first');
    expect(summary(same)).toContain('you sell first');
    expect(summary(same)).not.toContain('linked wallets');
    expect(text(page(same))).toContain('You keep if linked wallets sell first $968');
    expect(condition({ ...CARD, queueUsd: CARD.returnedUsd - 1 })).toContain('linked wallets sell first');
  });

  const MOST = 'The most you can put in and lose 3% or less if you sell first';
  // "Can’t be sold", when selling is impossible, has its own test below.
  test.each([
    ['none', 'cracking', 928, 'No amount is safe', 'No amount is safe'],
    ['none', 'broken', null, 'No amount is safe', 'No amount is safe'],
    ['unknown', 'cracking', 928, 'Not checked', 'Not checked'],
    ['unknown', 'broken', null, 'Not checked', 'Not checked'],
    [undefined, 'broken', null, 'Ice doesn’t hold Even the smallest entry loses too much if price returns.', 'Ice doesn’t hold'],
    [undefined, 'solid', 928, `$928 ${MOST}`, '$928'],
    // The verdict is not solid: the condition is next to the amount in the image too.
    [undefined, 'cracking', 928, `$928 ${MOST}`, '$928 if you sell first'],
    [undefined, 'broken', 928, `$928 ${MOST}`, '$928 if you sell first'],
  ] as const)('the entry limit follows the safe field, not the verdict: safe %s, %s, threshold %s', (safe, level, iceHoldsUsd, shown, brief) => {
    const card: CardSnapshot = { ...CARD, safe, iceHoldsUsd, verdict: { ...CARD.verdict, level } };
    // The next figure follows both on the page and in the image: there is no extra footnote between them.
    expect(text(page(card))).toContain(`Ice holds up to ${shown} You keep if price returns`);
    expect(drawn(card)).toContain(`Ice holds up to ${brief} If price returns`);
  });

  test('the bottom has only the day of the snapshot: no time, source or checkpoint; the coin address is below', () => {
    // Without <time> the day breaks when it wraps: the rule against it is on that tag (screens.css).
    expect(page()).toContain(`Snapshot from <time dateTime="${CARD.createdAt}">22 Dec 2026</time>. The numbers do not update.<br/><code>`);
    expect(text(page())).not.toMatch(/UTC|checkpoint|Cetus Aggregator/);
  });

  test('the full coin type wraps: at 375 px the page does not scroll sideways', () => {
    expect(page()).toMatch(/<p class="fine lost-name">(?:(?!<\/p>)[^])*<code>0xf22da9a24ad0/);
    expect(readFileSync('components/ink/screens.css', 'utf8')).toMatch(/\.lost-name \{ overflow-wrap: anywhere; \}/);
  });

  test('with the amount after 1% of supply the card leads with it and still names linked wallets', () => {
    const card = { ...CARD, supplyUsd: 900 };
    const seen = text(page(card));
    expect(seen).toMatch(/^Buying LOFI for \$1,000 \$900 back .*bought and 1% of supply sells first\./);
    expect(seen).toContain('If linked wallets sell first, you lose $188 of your $1,000.');
    const image = drawn(card);
    for (const part of ['$900 back', '1% of supply sells first', 'you lose $188', 'If linked wallets sell first $812 back']) expect(image).toContain(part);
    expect(summary(card)).toContain('$900 comes back if price returns to where it was before you bought and 1% of supply sells first.');
  });

  test('Post on X, Save image, Check again', () => {
    const markup = page();
    const post = new URL(hrefOf(markup, 'Post on X'));
    expect(post.origin + post.pathname).toBe('https://x.com/intent/post');
    expect(post.searchParams.get('url')).toBe(url);
    expect(post.searchParams.get('text')).toBe(
      'LOFI, $1,000 in: Thin ice. $812 comes back if price returns to where it was before you bought and linked wallets sell first.',
    );
    expect(hrefOf(markup, 'Save image')).toBe(`/v/${CARD.id}/opengraph-image`);
    expect(markup).toContain(`download="thinice-${CARD.id}.png"`);
    expect(hrefOf(markup, 'Check again')).toBe(`/t/${encodeURIComponent(CARD.coinType)}?amount=1000`);
  });

  test('null instead of a figure: the ice does not hold, the queue is unknown with a reason', () => {
    const seen = text(page(NO_FIGURES));
    expect(seen).toContain('Ice doesn’t hold Even the smallest entry');
    expect(seen).toContain('You keep if linked wallets sell first Not checked Linked wallets were not found or could not be checked, or the price curve does not cover them.');
    expect(seen).not.toContain('$0');
  });

  test('clusters did not finish in time: the verdict is preliminary and the queue has another reason', () => {
    const seen = text(page({ ...NO_FIGURES, verdict: { ...CARD.verdict, preliminary: true } }));
    expect(seen).toContain('Preliminary verdict: linked wallets were not checked.');
    expect(seen).toContain('Not checked Linked wallets were not checked.');
  });

  test('while the card is read, its headline and what is under the figures have their place: a long name moves nothing either', () => {
    const [waiting, long] = [html(<Loading />), page({ ...CARD, symbol: 'SUPERCALIFRAGILISTIC' })];
    // Two lines in both: the name is never on a line of its own.
    for (const markup of [waiting, long]) expect(markup).toMatch(/<h1 class="print-headline">(?:Buying|<span class="one-line"[^>]*>Buying)(?:(?!<br\/>).)*<br\/>for (?:(?!<br\/>).)*<\/h1>/);
    const [, held] = waiting.match(/<div class="held" aria-hidden="true">(.*?)<\/div><\/div>/)!, end = long.slice(long.indexOf('</dl>'));
    const shape = (markup: string) => text(markup).replace(/0x\w{64}/, '0x…').replace(/::\w+::\w+/, '::type').replace(/\d+ \w{3} \d{4}/, 'day');
    expect(shape(held!)).toBe(shape(end));
    expect(held).not.toContain('href');
    // With no note under the first figure the row is not lower.
    expect(readFileSync('components/ink/screens.css', 'utf8')).toMatch(/^@media \(min-width: 680px\) \{ \.figures \{ grid-auto-rows: minmax\(115px, auto\); \} \}$/m);
  });

  test('not found, storage failure and loading are different states without figures', () => {
    expect(text(page(null))).toBe('This card not found Cards are kept for 90 days. The link may also be incomplete. Check a token');
    expect(page(null)).toMatch(/<a [^>]*href="\/check"[^>]*>Check a token<\/a>/);
    expect(text(page(null, 'Redis is down'))).toBe('This card no answer Redis is down');
    const waiting = text(html(<Loading />));
    expect(waiting).toContain('Buying for … reading the card if price returns to where it was before you bought.');
    // The page of a card with empty lines instead of the figures.
    const numbers = figures({ ...CARD, safe: undefined });
    expect(waiting).toContain(numbers.map(({ label, note = '' }) => `${label} ${note}`).join(' ').trim());
    expect(waiting).not.toMatch(/\$|Not checked/);
  });

  test('a symbol with markup is text and is encoded in the post link; an empty one is replaced with a word', () => {
    const evil = '"><script>alert(1)</script>&url=https://evil.example';
    const markup = page({ ...CARD, symbol: evil });
    expect(markup).not.toContain('<script');
    expect(new URL(hrefOf(markup, 'Post on X')).searchParams.getAll('url')).toEqual([url]);
    expect(summary({ ...CARD, symbol: '' })).toMatch(/^Token, /);
    expect(summary({ ...CARD, symbol: 'W'.repeat(9_000) })).toMatch(/^W{40}…, /);
  });

  test('a post with a link fits in the 280 characters of X with the longest symbol and amount', () => {
    // X counts CJK characters, emoji and "…" as two characters and any link as 23.
    const weight = (post: string) => [...post].reduce((sum, c) => sum + (c.codePointAt(0)! <= 0x10ff ? 1 : 2), 0);
    const longest = { ...CARD, symbol: '冰'.repeat(300), amountUsd: GRID_MAX_USD, queueUsd: GRID_MAX_USD };
    expect(summary(longest)).toContain('$20,000 comes back if price returns to where it was before you bought and linked wallets sell first.');
    expect(weight(summary(longest)) + ' '.length + 23).toBeLessThanOrEqual(280);
  });
});

/** Painted pixels of a PNG from next/og: 8-bit RGBA without interlacing. */
async function inked(drawing: Drawing) {
  const png = Buffer.from(await (await cardPicture(drawing)).arrayBuffer());
  expect([...png.subarray(24, 29)]).toEqual([8, 6, 0, 0, 0]);
  const parts: Buffer[] = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) {
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  }
  const raw = inflateSync(Buffer.concat(parts));
  const line = 1200 * 4;
  const out = Buffer.alloc(line * 675);
  for (let y = 0; y < 675; y++) {
    const filter = raw[y * (line + 1)]!;
    for (let x = 0; x < line; x++) {
      const [a, b, c] = [x > 3 ? out[y * line + x - 4]! : 0, y ? out[(y - 1) * line + x]! : 0, x > 3 && y ? out[(y - 1) * line + x - 4]! : 0];
      const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
      const guess = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter]!;
      out[y * line + x] = raw[y * (line + 1) + 1 + x]! + guess;
    }
  }
  /** Whether a rectangle has any paint: the paper is white. */
  return (left: number, top: number, right: number, bottom: number) => {
    for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) if (out[y * line + x * 4]! < 250) return true;
    return false;
  };
}

/** The margins of the image are clean and there is a gap between the heading and the text under it. */
async function fits(drawing: Drawing) {
  const all = await inked(drawing);
  expect([all(0, 0, 1200, 16), all(0, 655, 1200, 675), all(0, 0, 30, 675), all(1150, 0, 1200, 675)]).toEqual([false, false, false, false]);
  // The same heading without text: spaces of the same length keep its font size.
  const blank = (line: string) => ' '.repeat(line.length);
  const title = await inked({
    ...drawing, says: blank(drawing.says), why: drawing.why && blank(drawing.why), foot: drawing.foot?.map(blank), stamps: [],
    figures: drawing.figures?.map(({ label, value, note }) => ({ label: blank(label), value: blank(value), note: note && blank(note) })),
  });
  let end = 540;
  while (!title(0, end - 1, 1200, end)) end--;
  expect(end).toBeGreaterThan(100);
  expect(all(0, end, 1200, end + 12)).toBe(false);
}

/** The font size of every line of the markup. */
const sizes = (markup: string) => {
  const stack: number[] = [];
  const found: { size: number; line: string }[] = [];
  for (const [, close, attributes = '', line] of markup.matchAll(/<(\/?)\w+([^>]*)>([^<]*)/g)) {
    if (close) stack.pop();
    else stack.push(Number(/font-size:([\d.]+)px/.exec(attributes)?.[1] ?? stack.at(-1)));
    if (line!.trim()) found.push({ size: stack.at(-1)!, line: line! });
  }
  return found;
};
/**
 * In a phone feed the image is 3.5 times smaller: only the coin type and the day are below 30 px, and they are at
 * least 20. Everything that must be on one line fits: figures in their column, the site and the type to the left
 * of the mark.
 */
function readable(drawing: Drawing) {
  const markup = html(<CardImage drawing={drawing} colors={{}} site="thinice-one.vercel.app" />);
  const lines = sizes(markup);
  expect(lines.length).toBeGreaterThan(5);
  for (const { size, line } of lines) expect(size, line).toBeGreaterThanOrEqual(/^(0x|\d+ \w{3} \d{4}$)/.test(line) ? 20 : 30);
  const [regular, bold] = [fontWidth('public/fonts/besley-400.ttf'), fontWidth('public/fonts/besley-800.ttf')];
  const columns = [...markup.matchAll(/width:(\d+)px"><div>([^<]+)<\/div><div style="[^"]*font-size:(\d+)px[^"]*">([^<]+)<\/div>(?:<div>([^<]+)<\/div>)?/g)];
  expect(columns).toHaveLength(drawing.figures?.length ?? 0);
  for (const [, width, label, size, value, note = ''] of columns) {
    expect(Math.max(regular(label!) * 30, bold(value!) * Number(size), regular(note) * 30), `${label} ${value} ${note}`).toBeLessThanOrEqual(Number(width));
  }
  expect(columns.reduce((sum, [, width]) => sum + Number(width) + 28, -28)).toBeLessThanOrEqual(1084);
  for (const { size, line } of lines) {
    if (/^0x|Not financial advice$/.test(line)) expect(regular(line) * size, line).toBeLessThanOrEqual(810);
  }
}

describe('image', () => {
  const shared = globalThis as { thiniceStore?: Store };
  beforeEach(() => { shared.thiniceStore = memoryStore(); });
  afterEach(() => { delete shared.thiniceStore; });

  const image = async (card: CardSnapshot) => {
    await shared.thiniceStore!.set(`card:${card.id}`, JSON.stringify(card), 60);
    return Image({ params: Promise.resolve({ id: card.id }) });
  };

  test.each([
    ['regular', CARD],
    ['no figures', { ...NO_FIGURES, verdict: { ...CARD.verdict, preliminary: true } }],
    ['long names', { ...CARD, symbol: 'W'.repeat(300), coinType: `0x1::${'m'.repeat(200)}::T` }],
  ] as const)('renders to a 1200×675 PNG: %s', async (_name, card) => {
    const response = await image(card);
    expect(response.headers.get('content-type')).toBe('image/png');
    const png = Buffer.from(await response.arrayBuffer());
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 675]);
  });

  test('emoji in the symbol: the image renders offline, the symbol has no emoji', async () => {
    // On the first render next/og loads its own wasm through fetch('data:…'), which is not the network.
    const real = globalThis.fetch;
    const network: string[] = [];
    const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const target = input instanceof Request ? input.url : String(input);
      if (!/^https?:/i.test(target)) return real(input, init);
      network.push(target);
      return Promise.reject(new Error('offline'));
    });
    try {
      const response = await image({ ...CARD, symbol: '🐶 LOFI1️⃣ 👨‍👩‍👧🇺🇸❤️👍🏽' });
      expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(0);
      expect(network).toEqual([]);
    } finally {
      fetched.mockRestore();
    }
    expect(drawn({ ...CARD, symbol: '🐶 LOFI1️⃣ 👍🏽' })).toMatch(/^Buying LOFI1 for /);
    expect(drawn({ ...CARD, symbol: '🐶' })).toMatch(/^Buying Token for /);
  });

  test('the image has everything it should', () => {
    const seen = drawn(CARD);
    for (const part of ['Buying LOFI for $1,000 $812 back', 'Thin ice. −19% if price returns to where it was before you bought and linked wallets sell first.',
      'Ice holds up to No amount is safe If price returns $968 back If linked wallets sell first $812 back 22 Dec 2026 0xf22d…7503::LOFI::LOFI']) {
      expect(seen).toContain(part);
    }
    expect(seen).not.toMatch(/UTC|checkpoint|prices from/);
    const none = drawn(NO_FIGURES);
    expect(none).toContain('Ice doesn’t hold If price returns');
    // There may have been no wallets, so a plain "Not checked" would be untrue. If the check failed, the verdict has
    // already said so.
    expect(none).toContain('If linked wallets sell first Not checked or none were found 22 Dec 2026');
    expect(drawn({ ...NO_FIGURES, verdict: { ...CARD.verdict, preliminary: true } })).toContain('If linked wallets sell first Not checked 22 Dec 2026');
  });

  const because = (checkId: CardSnapshot['verdict']['reason']['checkId'], reason: string, change: Partial<CardSnapshot> = {}, preliminary = false): CardSnapshot =>
    ({ ...CARD, ...change, verdict: { level: 'cracking', preliminary, reason: { checkId, text: reason, lossUsd: null } } });
  const EXIT = 'If price returns to where it was before you bought, you lose $32 of your $1,000';

  test('the reason for the verdict is large, the loss is under it; a reason about the same outcome does not repeat the loss', () => {
    const wallets = drawn(because('clusters', 'Linked wallets hold 6.66% of supply and can sell before your $1,000'));
    expect(wallets).toContain('back Thin ice. Linked wallets hold 6.66% of supply and can sell before your $1,000. −19% if price returns to where it was before you bought and linked wallets sell first. Ice');
    expect(drawn(CARD)).not.toContain('you lose');
    expect(drawn(because('exit', EXIT, { queueUsd: null }))).not.toContain('you lose');
    expect(drawn(because('exit', EXIT))).toContain(`Thin ice. ${EXIT}. −19% if price returns and linked wallets sell first. Ice holds up to`);
    expect(drawn(because('mint', 'The supply can be increased: your $1,000 is at risk'))).toContain('Thin ice. The supply can be increased: your $1,000 is at risk. −19% if');
    const unknown = 'Could not estimate what your $1,000 would return if linked wallets sell first';
    expect(drawn(because('queue', unknown, { queueUsd: null }))).toContain(`Thin ice. ${unknown}. −3% if price returns to where it was before you bought and you sell first. Ice holds up to`);
    // The repetition is gone, the caveat about wallets stays.
    expect(drawn(because('exit', EXIT, { queueUsd: null }, true))).toContain('you sell first. Preliminary verdict: linked wallets were not checked. Ice');
  });

  test.each([
    ['the reason is wallets', because('clusters', 'Linked wallets hold 6.66% of supply and can sell before your $1,000')],
    ['the reason is the same loss', CARD],
    ['the reason is the exit, the main amount is behind the wallets', because('exit', EXIT)],
    ['the reason is the exit, there are no wallets', because('exit', EXIT, { queueUsd: null }, true)],
  ])('where the price returns to is said once in the image: %s', (_name, card) => {
    expect(drawn(card).match(/if price returns to where it was before you bought/gi)).toHaveLength(1);
    expect(drawn(card).match(/where it was before/g)).toHaveLength(1);
  });

  test('the reason and the verdict are the largest line under the amounts', () => {
    const lines = sizes(html(<CardImage drawing={tokenDrawing(because('mint', 'The supply can be increased'))} colors={{}} site="thinice.example" />));
    const at = lines.findIndex(({ line }) => line === 'Thin ice. The supply can be increased.');
    // A third of that in a feed is still at least 12 px.
    expect(lines[at]!.size).toBeGreaterThanOrEqual(38);
    expect(lines.slice(at + 1).filter(({ line }) => !/^(thin|ICE)$/.test(line)).every(({ size }) => size < lines[at]!.size)).toBe(true);
  });

  test('all text is readable in a phone feed, lines of figures and stamps are not wider than their place', () => {
    readable(tokenDrawing(CARD));
    readable(tokenDrawing(NO_FIGURES));
    for (const queueUsd of [0.4, 0.001]) readable(tokenDrawing({ ...CARD, amountUsd: 1, returnedUsd: queueUsd, queueUsd }));
    readable(tokenDrawing(because('mint', 'The supply can be increased', NO_FIGURES, true)));
    readable(tokenDrawing({ ...CARD, symbol: 'W'.repeat(300), safe: undefined, amountUsd: GRID_MAX_USD, iceHoldsUsd: GRID_MAX_USD, returnedUsd: GRID_MAX_USD, queueUsd: GRID_MAX_USD }));
    readable(tokenDrawing({ ...CARD, verdict: { level: 'broken', preliminary: false, reason: { checkId: 'sellable', text: 'Selling this token failed', lossUsd: 1000 } } }));
  });

  test('a long symbol fits in full and does not make the amounts smaller', () => {
    const bold = fontWidth('public/fonts/besley-800.ttf');   // no letter spacing: in the heading it is −0.025em per character
    const at = (symbol: string) => sizes(html(<CardImage drawing={tokenDrawing({ ...CARD, symbol })} colors={{}} site="thinice.example" />));
    const [short, long] = [at('LOFI'), at('THE LONGEST COIN NAME ON SUI')];
    expect(long[0]!.line).toBe('Buying THE LONGEST COIN NAME ON SUI');
    expect((bold(long[0]!.line) - 0.025 * long[0]!.line.length) * long[0]!.size).toBeLessThanOrEqual(1060);
    const sum = (lines: typeof short) => lines.find(({ line }) => line === '$1,000')!.size;
    expect(sum(long)).toBe(sum(short));
  });

  test("the pen has the queue behind linked wallets, without it 'you sell first'; the site address is at the bottom", () => {
    expect(drawn({ ...CARD, queueUsd: null })).toContain('for $1,000 $968 back');
    expect(drawn(CARD)).toMatch(/thinice\.example · Not financial advice thin ICE$/);
  });

  test("selling is impossible: 'No way out' in the image, on the page and in the post", () => {
    const card: CardSnapshot = { ...CARD, verdict: { level: 'broken', preliminary: false, reason: { checkId: 'sellable', text: 'Selling this token failed', lossUsd: 1000 } } };
    expect(drawn(card)).toContain('$1,000 $0 back No way out. −100% because sales are blocked. Ice holds up to');
    expect(text(page(card))).toMatch(/^Buying LOFI for \$1,000 \$0 back −100% because sales are blocked\./);
    expect(text(page(card))).toContain('No way out. Selling: Selling this token failed');
    expect(summary(card)).toBe('LOFI, $1,000 in: No way out. $0 comes back.');
    // There are no exit amounts or entry limit on the page or in the image: a note takes their place.
    for (const seen of [text(page(card)), drawn(card)]) {
      for (const sum of ['$968', '$812', '$928']) expect(seen).not.toContain(sum);
      expect(seen.match(/Can’t be sold/g)).toHaveLength(3);
    }
  });

  test("without a wallet group it is 'if price returns' on the page, in the image and in the post", () => {
    // No wallets: the main reason can only be your own exit, not the queue.
    const card = because('exit', EXIT, { queueUsd: null });
    expect(text(page(card))).toContain('$1,000 $968 back −3% if price returns to where it was before you bought and you sell first');
    expect(drawn(card)).toContain('$968 back Thin ice. −3% if price returns to where it was before you bought and you sell first.');
    expect(summary(card)).toBe('LOFI, $1,000 in: Thin ice. $968 comes back if price returns to where it was before you bought and you sell first.');
  });

  test.each([
    ['solid', 'Safe'],
    ['cracking', 'Thin ice'],
    ['broken', 'Danger'],
  ] as const)('level %s: the word on the page and in the image', (level, word) => {
    const card = { ...CARD, verdict: { ...CARD.verdict, level } };
    expect(page(card)).toMatch(new RegExp(`<p class="level[^>]*><b>${word}\\.</b>`));
    expect(drawn(card)).toContain(` back ${word}. −19%`);
  });

  test.each([
    ['the longest symbol, type and amounts', { ...CARD, symbol: 'W'.repeat(300), coinType: `0x1::${'m'.repeat(200)}::T`, amountUsd: GRID_MAX_USD, returnedUsd: GRID_MAX_USD, queueUsd: GRID_MAX_USD }],
    ['a $20,000 amount, a reason about another outcome', because('exit', EXIT.replace('$32', '$4,000').replace('$1,000', '$20,000'), { amountUsd: GRID_MAX_USD, queueUsd: 15_000 })],
    ['long name, $20,000, the longest reason and all footnotes', because('exit', EXIT.replace('$32', '$14,000').replace('$1,000', '$20,000'), { symbol: 'W'.repeat(300), safe: undefined, amountUsd: GRID_MAX_USD, queueUsd: 5_000 }, true)],
    ['large heading, entry limit and no wallets', because('exit', EXIT, { safe: undefined, queueUsd: null })],
    ['large heading, reason and all footnotes', because('entry', 'Your $200 would buy near the 24h high after a sharp rise', { ...NO_FIGURES, amountUsd: 200, returnedUsd: 190 })],
    ['large heading, preliminary verdict', because('clusters', 'Checking linked wallets for your $200', { ...NO_FIGURES, amountUsd: 200, returnedUsd: 190 }, true)],
    ['large heading without a reason, all footnotes', because('exit', EXIT, { ...NO_FIGURES, amountUsd: 200, returnedUsd: 190 })],
    ['the longest reason and loss, $20,000 and all footnotes', because('queue', 'Could not estimate what your $20,000 would return if linked wallets sell first', { ...NO_FIGURES, iceHoldsUsd: 928, amountUsd: GRID_MAX_USD, returnedUsd: 19_000 })],
  ])('nothing goes past the edge or overlaps: %s', async (_name, card) => fits(tokenDrawing(card)));

  test("no card is a 404; a storage failure is an error, not 'not found'", async () => {
    expect((await Image({ params: Promise.resolve({ id: 'none' }) })).status).toBe(404);
    shared.thiniceStore = { ...memoryStore(), get: () => Promise.reject(new Error('down')) };
    await expect(Image({ params: Promise.resolve({ id: CARD.id }) })).rejects.toThrow('down');
  });
});

describe('wallet image', () => {
  const address = `0x${'ab12'.repeat(16)}`;
  const report: WalletReport = {
    address, paperUsd: 5_300, handUsd: 3_378,
    positions: [{ coinType: '0x1::lofi::LOFI', symbol: 'LOFI', amount: '4', paperUsd: 5_300, handUsd: 3_378, note: null }],
    unpriced: [{ coinType: '0x3::who::WHO', symbol: 'WHO', amount: '7' }],
    diagnoses: [], mistakesUsd: 0, thinIceNotMeasured: 0, pricesMissing: 0,
    stamp: { source: 'Sui GraphQL', at: '2026-12-22T14:32:05Z' },
  };
  const seen = (hide: boolean) => text(html(<CardImage drawing={walletDrawing(report, hide)} colors={{}} site="thinice.example" />));

  test('both amounts, the condition, the day and the caveats; the address is short, and a hidden one is neither in the image nor in the text', () => {
    expect(seen(false)).toContain('This wallet shows $5,300 $3,378 back −36% if everything is sold right now. 1 coin not checked and not in these sums.');
    expect(seen(false)).toContain('Wallet 0xab12…ab12 Each coin is priced as if sold on its own. LP positions, staking and lending are not counted. 22 Dec 2026');
    expect(seen(false)).not.toMatch(/UTC|Sui GraphQL/);
    expect(seen(true)).toContain('Address hidden.');
    expect(seen(true) + walletDrawing(report, true).reply).not.toContain('ab12');
    expect(walletDrawing(report, true).reply)
      .toBe('This wallet shows $5,300. What it can take out right now: $3,378. 1 coin not checked and not in these sums.');
  });

  test('the text is readable in a phone feed, nothing goes past the edge or overlaps', async () => {
    const long = walletDrawing({ ...report, paperUsd: 1_234_567, handUsd: 1_034_567, unpriced: Array(12).fill(report.unpriced[0]) }, false);
    readable(long);
    await fits(long);
  });
});
