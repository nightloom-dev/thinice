// Карточка /v/[id] и её картинка (SPEC §11.3, ADR-0023, ADR-0031).
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import Image from '../../app/v/[id]/opengraph-image';
import Loading from '../../app/v/[id]/loading';
import { Snapshot, summary, condition } from '../../components/snapshot';
import { CardImage, cardPicture, type Drawing, tokenDrawing, walletDrawing } from '../../components/snapshot/image';
import { memoryStore, type Store } from '../../lib/cache';
import { GRID_MAX_USD } from '../../lib/thresholds';
import type { CardSnapshot, WalletReport } from '../../src/contracts';
import { fontWidth } from './font';
import { text } from './text';

// Вне запроса next/headers не отвечает; адрес сайта картинка берёт из него.
vi.mock('next/headers', () => ({ headers: async () => new Headers({ host: 'thinice.example' }) }));
// Строка поиска в верхней панели зовёт роутер.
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
/** Текст картинки: та же разметка, что уходит в next/og. */
const drawn = (card: CardSnapshot) => text(html(<CardImage drawing={tokenDrawing(card)} colors={{}} site="thinice.example" />));
const hrefOf = (markup: string, label: string) =>
  markup.match(new RegExp(`<a [^>]*href="([^"]+)"[^>]*>${label}</a>`))?.[1]?.replaceAll('&amp;', '&') ?? '';

describe('страница', () => {
  test('токен, сумма, вердикт, три цифры; источника и времени под ними нет', () => {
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

  test('«Ice holds up to» на странице и картинке округляется вниз', () => {
    const card: CardSnapshot = { ...CARD, safe: undefined, iceHoldsUsd: 149.6, verdict: { ...CARD.verdict, level: 'solid' } };
    expect(text(page(card))).toContain('Ice holds up to $149 ');
    expect(drawn(card)).toContain('Ice holds up to $149 ');
    expect(drawn(card)).not.toContain('$150');
  });

  test('меньше доллара — с центами на странице, картинке и в посте: «$0 back» было бы неправдой', () => {
    const card: CardSnapshot = { ...CARD, amountUsd: 1, returnedUsd: 0.97, queueUsd: 0.4 };
    expect(text(page(card))).toMatch(/for \$1 \$0\.40 back .* \$0\.97 To where .* sell first \$0\.40 Snapshot from/);
    expect(drawn(card)).toMatch(/for \$1 \$0\.40 back .*If price returns \$0\.97 back If linked wallets sell first \$0\.40 back/);
    expect(summary(card)).toContain('$0.40 comes back if');
    expect(drawn({ ...card, queueUsd: 0.001 })).toContain('If linked wallets sell first under $0.01 22 Dec 2026');
  });

  test('очередь напечатана той же суммой, что и выход первым, — «you sell first»; на доллар меньше — linked wallets', () => {
    const same: CardSnapshot = { ...CARD, queueUsd: CARD.returnedUsd };
    expect(condition(same)).toContain('you sell first');
    expect(summary(same)).toContain('you sell first');
    expect(summary(same)).not.toContain('linked wallets');
    expect(text(page(same))).toContain('You keep if linked wallets sell first $968');
    expect(condition({ ...CARD, queueUsd: CARD.returnedUsd - 1 })).toContain('linked wallets sell first');
  });

  const MOST = 'The most you can put in and lose 3% or less if you sell first';
  // Продать нельзя — «Can’t be sold»: тест «продать нельзя» ниже.
  test.each([
    ['none', 'cracking', 928, 'No amount is safe', 'No amount is safe'],
    ['none', 'broken', null, 'No amount is safe', 'No amount is safe'],
    ['unknown', 'cracking', 928, 'Not checked', 'Not checked'],
    ['unknown', 'broken', null, 'Not checked', 'Not checked'],
    [undefined, 'broken', null, 'Ice doesn’t hold Even the smallest entry loses too much if price returns.', 'Ice doesn’t hold'],
    [undefined, 'solid', 928, `$928 ${MOST}`, '$928'],
    // Вердикт не solid — условие рядом с суммой и на картинке (ADR-0035).
    [undefined, 'cracking', 928, `$928 ${MOST}`, '$928 if you sell first'],
    [undefined, 'broken', 928, `$928 ${MOST}`, '$928 if you sell first'],
  ] as const)('предел входа — по полю safe, а не по вердикту: safe %s, %s, порог %s', (safe, level, iceHoldsUsd, shown, brief) => {
    const card: CardSnapshot = { ...CARD, safe, iceHoldsUsd, verdict: { ...CARD.verdict, level } };
    // Дальше и на странице, и на картинке — следующая цифра: лишней сноски между ними нет.
    expect(text(page(card))).toContain(`Ice holds up to ${shown} You keep if price returns`);
    expect(drawn(card)).toContain(`Ice holds up to ${brief} If price returns`);
  });

  test('внизу — только день снимка: ни времени, ни источника, ни чекпоинта; ниже адрес монеты', () => {
    // Без <time> день рвётся при переносе: запрет стоит на нём (screens.css).
    expect(page()).toContain(`Snapshot from <time dateTime="${CARD.createdAt}">22 Dec 2026</time>. The numbers do not update.<br/><code>`);
    expect(text(page())).not.toMatch(/UTC|checkpoint|Cetus Aggregator/);
  });

  test('полный тип монеты переносится: на 375 px страница не едет вбок', () => {
    expect(page()).toMatch(/<p class="fine lost-name">(?:(?!<\/p>)[^])*<code>0xf22da9a24ad0/);
    expect(readFileSync('components/ink/screens.css', 'utf8')).toMatch(/\.lost-name \{ overflow-wrap: anywhere; \}/);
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

  test('null вместо цифры: лёд не держит, очередь unknown с причиной', () => {
    const seen = text(page(NO_FIGURES));
    expect(seen).toContain('Ice doesn’t hold Even the smallest entry');
    expect(seen).toContain('You keep if linked wallets sell first Not checked Linked wallets were not found or could not be checked, or the price curve does not cover them.');
    expect(seen).not.toContain('$0');
  });

  test('кластеры не успели: вердикт предварительный, причина очереди другая', () => {
    const seen = text(page({ ...NO_FIGURES, verdict: { ...CARD.verdict, preliminary: true } }));
    expect(seen).toContain('Preliminary verdict: linked wallets were not checked.');
    expect(seen).toContain('Not checked Linked wallets were not checked.');
  });

  test('не найдена, отказ хранилища и загрузка — разные состояния без цифр', () => {
    expect(text(page(null))).toBe('This card not found Cards are kept for 90 days. The link may also be incomplete. Check a token');
    expect(page(null)).toMatch(/<a [^>]*href="\/check"[^>]*>Check a token<\/a>/);
    expect(text(page(null, 'Redis is down'))).toBe('This card no answer Redis is down');
    const waiting = text(html(<Loading />));
    expect(waiting).toContain('Loading card…');
    expect(waiting).not.toContain('$');
  });

  test('символ с разметкой — текст, в ссылке поста закодирован; пустой заменён словом', () => {
    const evil = '"><script>alert(1)</script>&url=https://evil.example';
    const markup = page({ ...CARD, symbol: evil });
    expect(markup).not.toContain('<script');
    expect(new URL(hrefOf(markup, 'Post on X')).searchParams.getAll('url')).toEqual([url]);
    expect(summary({ ...CARD, symbol: '' })).toMatch(/^Token, /);
    expect(summary({ ...CARD, symbol: 'W'.repeat(9_000) })).toMatch(/^W{40}…, /);
  });

  test('пост со ссылкой — не длиннее 280 знаков X при самом длинном символе и сумме', () => {
    // X считает иероглифы, эмодзи и «…» за два знака, любую ссылку — за 23.
    const weight = (post: string) => [...post].reduce((sum, c) => sum + (c.codePointAt(0)! <= 0x10ff ? 1 : 2), 0);
    const longest = { ...CARD, symbol: '冰'.repeat(300), amountUsd: GRID_MAX_USD, queueUsd: GRID_MAX_USD };
    expect(summary(longest)).toContain('$20,000 comes back if price returns to where it was before you bought and linked wallets sell first.');
    expect(weight(summary(longest)) + ' '.length + 23).toBeLessThanOrEqual(280);
  });
});

/** Закрашенные точки PNG от next/og: 8 бит RGBA без чересстрочности. */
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
  /** Есть ли краска в прямоугольнике: бумага белая. */
  return (left: number, top: number, right: number, bottom: number) => {
    for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) if (out[y * line + x * 4]! < 250) return true;
    return false;
  };
}

/** Поля картинки чистые, а между заголовком и текстом под ним есть просвет. */
async function fits(drawing: Drawing) {
  const all = await inked(drawing);
  expect([all(0, 0, 1200, 16), all(0, 655, 1200, 675), all(0, 0, 30, 675), all(1150, 0, 1200, 675)]).toEqual([false, false, false, false]);
  // Тот же заголовок без текста: пробелы той же длины оставляют его кегль прежним.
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

/** Кегль каждой строки разметки. */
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
 * В ленте телефона картинка в 3.5 раза меньше: мельче 30 px — только тип монеты и день, и те не мельче 20.
 * Всё, что должно стоять в одну строку, в неё влезает: цифры — в свою колонку, сайт и тип — слева от знака.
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

describe('картинка', () => {
  const shared = globalThis as { thiniceStore?: Store };
  beforeEach(() => { shared.thiniceStore = memoryStore(); });
  afterEach(() => { delete shared.thiniceStore; });

  const image = async (card: CardSnapshot) => {
    await shared.thiniceStore!.set(`card:${card.id}`, JSON.stringify(card), 60);
    return Image({ params: Promise.resolve({ id: card.id }) });
  };

  test.each([
    ['обычная', CARD],
    ['без цифр', { ...NO_FIGURES, verdict: { ...CARD.verdict, preliminary: true } }],
    ['длинные имена', { ...CARD, symbol: 'W'.repeat(300), coinType: `0x1::${'m'.repeat(200)}::T` }],
  ] as const)('собирается в PNG 1200×675: %s', async (_name, card) => {
    const response = await image(card);
    expect(response.headers.get('content-type')).toBe('image/png');
    const png = Buffer.from(await response.arrayBuffer());
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 675]);
  });

  test('эмодзи в символе: картинка собирается без сети, символ — без эмодзи', async () => {
    // next/og грузит свой wasm через fetch('data:…') при первой отрисовке — это не сеть.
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

  test('на картинке всё из §11.3', () => {
    const seen = drawn(CARD);
    // Обе суммы, условие, вердикт, три цифры, день и тип монеты.
    for (const part of ['Buying LOFI for $1,000 $812 back', 'Thin ice. −19% if price returns to where it was before you bought and linked wallets sell first.',
      'Ice holds up to No amount is safe If price returns $968 back If linked wallets sell first $812 back 22 Dec 2026 0xf22d…7503::LOFI::LOFI']) {
      expect(seen).toContain(part);
    }
    expect(seen).not.toMatch(/UTC|checkpoint|prices from/);
    const none = drawn(NO_FIGURES);
    expect(none).toContain('Ice doesn’t hold If price returns');
    // Кошельков могло и не быть: одно «Not checked» было бы неправдой. Проверка не удалась — о ней уже сказал вердикт.
    expect(none).toContain('If linked wallets sell first Not checked or none were found 22 Dec 2026');
    expect(drawn({ ...NO_FIGURES, verdict: { ...CARD.verdict, preliminary: true } })).toContain('If linked wallets sell first Not checked 22 Dec 2026');
  });

  const because = (checkId: CardSnapshot['verdict']['reason']['checkId'], reason: string, change: Partial<CardSnapshot> = {}, preliminary = false): CardSnapshot =>
    ({ ...CARD, ...change, verdict: { level: 'cracking', preliminary, reason: { checkId, text: reason, lossUsd: null } } });
  const EXIT = 'If price returns to where it was before you bought, you lose $32 of your $1,000';

  test('крупно — причина вердикта, под ней потеря; причина о том же исходе её не повторяет', () => {
    const wallets = drawn(because('clusters', 'Linked wallets hold 6.66% of supply and can sell before your $1,000'));
    expect(wallets).toContain('back Thin ice. Linked wallets hold 6.66% of supply and can sell before your $1,000. −19% if price returns to where it was before you bought and linked wallets sell first. Ice');
    expect(drawn(CARD)).not.toContain('you lose');
    expect(drawn(because('exit', EXIT, { queueUsd: null }))).not.toContain('you lose');
    expect(drawn(because('exit', EXIT))).toContain(`Thin ice. ${EXIT}. −19% if price returns and linked wallets sell first. Ice holds up to`);
    expect(drawn(because('mint', 'The supply can be increased: your $1,000 is at risk'))).toContain('Thin ice. The supply can be increased: your $1,000 is at risk. −19% if');
    const unknown = 'Could not estimate what your $1,000 would return if linked wallets sell first';
    expect(drawn(because('queue', unknown, { queueUsd: null }))).toContain(`Thin ice. ${unknown}. −3% if price returns to where it was before you bought and you sell first. Ice holds up to`);
    // Повтор ушёл, оговорка про кошельки остаётся.
    expect(drawn(because('exit', EXIT, { queueUsd: null }, true))).toContain('you sell first. Preliminary verdict: linked wallets were not checked. Ice');
  });

  test.each([
    ['причина — кошельки', because('clusters', 'Linked wallets hold 6.66% of supply and can sell before your $1,000')],
    ['причина — та же потеря', CARD],
    ['причина — выход, главная сумма — за кошельками', because('exit', EXIT)],
    ['причина — выход, кошельков нет', because('exit', EXIT, { queueUsd: null }, true)],
  ])('куда вернётся цена, на картинке сказано один раз: %s', (_name, card) => {
    expect(drawn(card).match(/if price returns to where it was before you bought/gi)).toHaveLength(1);
    expect(drawn(card).match(/where it was before/g)).toHaveLength(1);
  });

  test('причина и вердикт — самая крупная строка под суммами', () => {
    const lines = sizes(html(<CardImage drawing={tokenDrawing(because('mint', 'The supply can be increased'))} colors={{}} site="thinice.example" />));
    const at = lines.findIndex(({ line }) => line === 'Thin ice. The supply can be increased.');
    // Втрое мельче в ленте — всё ещё не меньше 12 px.
    expect(lines[at]!.size).toBeGreaterThanOrEqual(38);
    expect(lines.slice(at + 1).filter(({ line }) => !/^(thin|ICE)$/.test(line)).every(({ size }) => size < lines[at]!.size)).toBe(true);
  });

  test('весь текст читается в ленте телефона, строки цифр и штампов не шире своего места', () => {
    readable(tokenDrawing(CARD));
    readable(tokenDrawing(NO_FIGURES));
    for (const queueUsd of [0.4, 0.001]) readable(tokenDrawing({ ...CARD, amountUsd: 1, returnedUsd: queueUsd, queueUsd }));
    readable(tokenDrawing(because('mint', 'The supply can be increased', NO_FIGURES, true)));
    readable(tokenDrawing({ ...CARD, symbol: 'W'.repeat(300), safe: undefined, amountUsd: GRID_MAX_USD, iceHoldsUsd: GRID_MAX_USD, returnedUsd: GRID_MAX_USD, queueUsd: GRID_MAX_USD }));
    readable(tokenDrawing({ ...CARD, verdict: { level: 'broken', preliminary: false, reason: { checkId: 'sellable', text: 'Selling this token failed', lossUsd: 1000 } } }));
  });

  test('длинный символ влезает целиком и не мельчит суммы', () => {
    const bold = fontWidth('public/fonts/besley-800.ttf');   // без разрядки: в заголовке она −0.025em на знак
    const at = (symbol: string) => sizes(html(<CardImage drawing={tokenDrawing({ ...CARD, symbol })} colors={{}} site="thinice.example" />));
    const [short, long] = [at('LOFI'), at('THE LONGEST COIN NAME ON SUI')];
    expect(long[0]!.line).toBe('Buying THE LONGEST COIN NAME ON SUI');
    expect((bold(long[0]!.line) - 0.025 * long[0]!.line.length) * long[0]!.size).toBeLessThanOrEqual(1060);
    const sum = (lines: typeof short) => lines.find(({ line }) => line === '$1,000')!.size;
    expect(sum(long)).toBe(sum(short));
  });

  test('пером — очередь за связанными кошельками, без неё — «продаёшь первым»; внизу адрес сайта', () => {
    expect(drawn({ ...CARD, queueUsd: null })).toContain('for $1,000 $968 back');
    expect(drawn(CARD)).toMatch(/thinice\.example · Not financial advice thin ICE$/);
  });

  test('продать нельзя — «No way out» на картинке, странице и в посте', () => {
    const card: CardSnapshot = { ...CARD, verdict: { level: 'broken', preliminary: false, reason: { checkId: 'sellable', text: 'Selling this token failed', lossUsd: 1000 } } };
    expect(drawn(card)).toContain('$1,000 $0 back No way out. −100% because sales are blocked. Ice holds up to');
    expect(text(page(card))).toMatch(/^Buying LOFI for \$1,000 \$0 back −100% because sales are blocked\./);
    expect(text(page(card))).toContain('No way out. Selling: Selling this token failed');
    expect(summary(card)).toBe('LOFI, $1,000 in: No way out. $0 comes back.');
    // Сумм выхода и предела входа нет ни на странице, ни на картинке: вместо них пометка.
    for (const seen of [text(page(card)), drawn(card)]) {
      for (const sum of ['$968', '$812', '$928']) expect(seen).not.toContain(sum);
      expect(seen.match(/Can’t be sold/g)).toHaveLength(3);
    }
  });

  test('без группы кошельков — «если цена вернётся» на странице, картинке и в посте', () => {
    // Кошельков нет — главной причиной бывает только свой выход, а не очередь.
    const card = because('exit', EXIT, { queueUsd: null });
    expect(text(page(card))).toContain('$1,000 $968 back −3% if price returns to where it was before you bought and you sell first');
    expect(drawn(card)).toContain('$968 back Thin ice. −3% if price returns to where it was before you bought and you sell first.');
    expect(summary(card)).toBe('LOFI, $1,000 in: Thin ice. $968 comes back if price returns to where it was before you bought and you sell first.');
  });

  test.each([
    ['solid', 'Safe'],
    ['cracking', 'Thin ice'],
    ['broken', 'Danger'],
  ] as const)('уровень %s: слово на странице и картинке', (level, word) => {
    const card = { ...CARD, verdict: { ...CARD.verdict, level } };
    expect(page(card)).toMatch(new RegExp(`<p class="level[^>]*><b>${word}\\.</b>`));
    expect(drawn(card)).toContain(` back ${word}. −19%`);
  });

  test.each([
    ['самые длинные символ, тип и суммы', { ...CARD, symbol: 'W'.repeat(300), coinType: `0x1::${'m'.repeat(200)}::T`, amountUsd: GRID_MAX_USD, returnedUsd: GRID_MAX_USD, queueUsd: GRID_MAX_USD }],
    ['сумма $20,000, причина о другом исходе', because('exit', EXIT.replace('$32', '$4,000').replace('$1,000', '$20,000'), { amountUsd: GRID_MAX_USD, queueUsd: 15_000 })],
    ['длинное имя, $20,000, самая длинная причина и все сноски', because('exit', EXIT.replace('$32', '$14,000').replace('$1,000', '$20,000'), { symbol: 'W'.repeat(300), safe: undefined, amountUsd: GRID_MAX_USD, queueUsd: 5_000 }, true)],
    ['крупный заголовок, предел входа и нет кошельков', because('exit', EXIT, { safe: undefined, queueUsd: null })],
    ['крупный заголовок, причина и все сноски', because('entry', 'Your $200 would buy near the 24h high after a sharp rise', { ...NO_FIGURES, amountUsd: 200, returnedUsd: 190 })],
    ['крупный заголовок, предварительный вердикт', because('clusters', 'Checking linked wallets for your $200', { ...NO_FIGURES, amountUsd: 200, returnedUsd: 190 }, true)],
    ['крупный заголовок без причины, все сноски', because('exit', EXIT, { ...NO_FIGURES, amountUsd: 200, returnedUsd: 190 })],
    ['самые длинные причина и потеря, $20,000 и все сноски', because('queue', 'Could not estimate what your $20,000 would return if linked wallets sell first', { ...NO_FIGURES, iceHoldsUsd: 928, amountUsd: GRID_MAX_USD, returnedUsd: 19_000 })],
  ])('ничего не выходит за край и не наезжает: %s', async (_name, card) => fits(tokenDrawing(card)));

  test('карточки нет — 404; отказ хранилища — ошибка, а не «не найдена»', async () => {
    expect((await Image({ params: Promise.resolve({ id: 'none' }) })).status).toBe(404);
    shared.thiniceStore = { ...memoryStore(), get: () => Promise.reject(new Error('down')) };
    await expect(Image({ params: Promise.resolve({ id: CARD.id }) })).rejects.toThrow('down');
  });
});

describe('картинка кошелька', () => {
  const address = `0x${'ab12'.repeat(16)}`;
  const report: WalletReport = {
    address, paperUsd: 5_300, handUsd: 3_378,
    positions: [{ coinType: '0x1::lofi::LOFI', symbol: 'LOFI', amount: '4', paperUsd: 5_300, handUsd: 3_378, note: null }],
    unpriced: [{ coinType: '0x3::who::WHO', symbol: 'WHO', amount: '7' }],
    diagnoses: [], mistakesUsd: 0, thinIceNotMeasured: 0, pricesMissing: 0,
    stamp: { source: 'Sui GraphQL', at: '2026-12-22T14:32:05Z' },
  };
  const seen = (hide: boolean) => text(html(<CardImage drawing={walletDrawing(report, hide)} colors={{}} site="thinice.example" />));

  test('обе суммы, условие, день и оговорки; адрес короткий, а спрятанного нет ни на картинке, ни в тексте', () => {
    expect(seen(false)).toContain('This wallet shows $5,300 $3,378 back −36% if everything is sold right now. 1 coin not checked and not in these sums.');
    expect(seen(false)).toContain('Wallet 0xab12…ab12 Each coin is priced as if sold on its own. LP positions, staking and lending are not counted. 22 Dec 2026');
    expect(seen(false)).not.toMatch(/UTC|Sui GraphQL/);
    expect(seen(true)).toContain('Address hidden.');
    expect(seen(true) + walletDrawing(report, true).reply).not.toContain('ab12');
    expect(walletDrawing(report, true).reply)
      .toBe('This wallet shows $5,300. What it can take out right now: $3,378. 1 coin not checked and not in these sums.');
  });

  test('текст читается в ленте телефона, ничего не выходит за край и не наезжает', async () => {
    const long = walletDrawing({ ...report, paperUsd: 1_234_567, handUsd: 1_034_567, unpriced: Array(12).fill(report.unpriced[0]) }, false);
    readable(long);
    await fits(long);
  });
});
