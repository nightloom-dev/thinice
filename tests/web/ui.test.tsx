import { readdirSync, readFileSync } from 'node:fs';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, describe, expect, test, vi } from 'vitest';
import CheckPage from '../../app/check/page';
import RootLayout from '../../app/layout';
import HomePage from '../../app/page';
import PostPage from '../../app/post/page';
import WalletHomePage from '../../app/w/page';
import PrivacyPage from '../../app/privacy/page';
import { cardColors, CardImage, tokenDrawing } from '../../components/snapshot/image';
import { TopBar } from '../../components/top-bar';
import { Purse } from '../../components/top-bar/purse';
import { CoinType, DOT, Footer, StampLabel, typeParts } from '../../components/ui';
import type { CardSnapshot, Stamp } from '../../src/contracts';
import { fontWidth } from './font';
import { gluedText as text } from './text';

// Только роутер: вне приложения Next его нет, а проверяем разметку.
const at = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => at.path }));

const STAMP: Stamp = { source: 'Sui GraphQL', at: '2026-12-22T14:32:05Z', checkpoint: 1 };

test('метка источника: время в UTC, чужое имя источника — текстом', () => {
  const label = html(<StampLabel stamp={{ ...STAMP, source: '<img src=x onerror=alert(1)>' }} />);
  expect(text(label)).toContain('· 2026-12-22 14:32 UTC');
  expect(label).toContain('dateTime="2026-12-22T14:32:05Z"');
  expect(label).not.toContain('<img');
  // Дата и время не рвутся: они в одном <time>, а перенос в нём запрещён.
  expect(label).toMatch(/class="[^"]*\bstamp\b[^"]*"[^]*<time [^>]*>2026-12-22 14:32 UTC<\/time>/);
  expect(readFileSync('components/ink/screens.css', 'utf8')).toMatch(/^time \{ white-space: nowrap; \}/m);
});

test('строка не начинается с «·»: перед точкой неразрывный пробел, и на экранах разделитель один — DOT', () => {
  expect(DOT).toBe('\u00a0· ');
  expect(html(<StampLabel stamp={STAMP} />)).toContain('Sui GraphQL\u00a0· <time');
  // Картинка для X не переносится по ширине экрана: у неё свои строки.
  const screens = readdirSync('components', { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.tsx') && !file.endsWith('snapshot/image.tsx'));
  expect(screens.length).toBeGreaterThan(20);
  const code = screens.flatMap((file) => readFileSync(`components/${file}`, 'utf8').split('\n').filter((line) => !/^\s*(\/|\*|\{\/\*)/.test(line)));
  expect(code.filter((line) => line.includes(' · '))).toEqual([]);
});

test('у примеров под полем черта одинакова у всех четырёх', () => {
  const css = readFileSync('components/ink/screens.css', 'utf8');
  expect(css).toContain(':is(.hint, .tries, .connect .examples) button { display: block;');
  expect(css).not.toMatch(/\.tries[^{]*:last-child/);
});

test('тип монеты переносится только перед «::»: имя не остаётся без своих двоеточий', () => {
  const address = `0xf22d${'0'.repeat(56)}7503`;
  expect(html(<CoinType>{`${address}::LOFI::LOFI`}</CoinType>)).toBe(`<code title="${address}::LOFI::LOFI">0xf22d…7503<wbr/>::LOFI<wbr/>::LOFI</code>`);
  expect(html(<>{typeParts(`${address}::LOFI::LOFI`)}</>)).toBe(`${address}<wbr/>::LOFI<wbr/>::LOFI`);
  expect(html(<>{typeParts('LOFI')}</>)).toBe('LOFI');
});

describe('подвал', () => {
  afterEach(() => { at.path = '/'; });
  const css = readFileSync('components/ui/footer.css', 'utf8');
  const links = (markup: string) => [...markup.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map(([, href, name]) => [name, href]);

  test.each(['/', '/privacy', '/v/x'])('на %s стоит после страницы', (path) => {
    at.path = path;
    const footer = html(<Footer />);
    expect(footer).toMatch(/^<footer /);
    expect(html(<RootLayout>page</RootLayout>)).toContain(`page${footer}</body>`);
    // Края — как у страницы над ним: у лендинга рамки нет.
    expect(footer.includes('class="foot ti-page frame"')).toBe(path !== '/');
  });

  // Последние три — «не найдено».
  test.each(['/check', '/t/x', '/t/x/map', '/w', '/w/0xa1', '/w/tx/x', '/post', '/agents', '/v', '/v/x/y', '/_not-found'])('на %s его нет', (path) => {
    at.path = path;
    expect(html(<RootLayout>page</RootLayout>)).toContain('<body>page</body>');
  });

  test('слова и ссылки: только те, у которых есть адрес', () => {
    const footer = html(<Footer />);
    expect(footer).toContain('Print is what they tell you. <span class="ti-pen pen-value" data-ink="word">pen is what is true</span>');
    expect(links(footer)).toEqual([
      ['Check a trade', '/check'], ['Trade', '/check'], ['Wallet', '/w'], ['X posts', '/post'],
      ['API and MCP', '/agents'], ['Source code', 'https://github.com/nightloom-dev/thinice'],
      ['Privacy', '/privacy'], ['CLAY Hackathon III', 'https://hackathon.lofitheyeti.com'], ['GeckoTerminal', 'https://www.geckoterminal.com'], ['Back to top', '#top'],
    ]);
    expect([...footer.matchAll(/<p[^>]*>(.*?)<\/p>/g)].map(([, line]) => text(line!)).slice(1)).toEqual([
      '© 2026 THINICE', 'Privacy', 'Made for CLAY Hackathon III', 'Not an official Lofi product. Not financial advice.', 'Market data by GeckoTerminal', 'Back to top',
    ]);
    expect(text(footer)).not.toMatch(/demo/i);
  });

  test('«Back to top» — настоящая ссылка: Enter и прыжок без движения даёт браузер, своего id="top" на страницах нет', () => {
    expect(html(<Footer />)).toContain('<a href="#top">Back to top</a>');
    for (const page of [<HomePage key="home" />, <PrivacyPage key="privacy" />]) expect(html(page)).not.toContain('id="top"');
  });

  test('нажать можно на 44 px, на 320 px ничего не шире страницы, строка пером не переносится', () => {
    expect(readFileSync('components/ink/tokens.css', 'utf8')).toMatch(/--space-2: 12px;[^]*--control: 44px;/);
    for (const rule of ['li a { display: block;', '.foot-bar a { display: inline-block;']) expect(css).toMatch(new RegExp(`${rule.replaceAll('.', '\\.')}[^}]*line-height: var\\(--control\\);`));
    const print = fontWidth('public/fonts/besley-400.ttf'), pen = fontWidth('public/fonts/nanum-pen.ttf');
    const page = 320 - 2 * 20, column = (page - 12) / 2;
    expect(css).toContain('nav { display: grid; grid-template-columns: 1fr 1fr; gap: 0 var(--space-2); }');
    for (const name of ['Trade', 'Wallet', 'X posts', 'API and MCP', 'Source code']) expect(print(name) * 19, name).toBeLessThanOrEqual(column);
    for (const line of ['Made for CLAY Hackathon III', 'Market data by GeckoTerminal']) expect(print(line) * 16, line).toBeLessThanOrEqual(page);
    expect(pen('pen is what is true') * 38).toBeLessThanOrEqual(page);
    // Две колонки — от этой ширины; 16 px берёт полоса прокрутки.
    const two = Number(css.match(/@media \(max-width: (\d+)px\)/)![1]) + 1 - 16;
    expect(pen('pen is what is true') * 38).toBeLessThanOrEqual((two * (1 - 2 * 0.0333) - 48) * 5 / 12);
  });

  test('без подвала последнее на экране не прилипает к краю', () => {
    expect(readFileSync('components/ink/screens.css', 'utf8')).toMatch(/^main \{ padding-block: var\(--space-4\) calc\(var\(--space-5\) \* 1\.6\); \}$/m);
  });
});

test('политика приватности называет сроки хранения', () => {
  const page = text(html(<PrivacyPage />));
  expect(page).toContain('sent to Anthropic');
  expect(page).toContain('30 days');
  expect(page).toContain('90 days');
  expect(page).toContain('60 seconds');
  expect(page).toContain('Slush sees your IP address');
});

describe('верхняя панель', () => {
  afterEach(() => { at.path = '/'; });

  test('логотип ведёт домой, поиск, а страницы и кошелёк — в меню', () => {
    const bar = html(<TopBar />);
    expect(bar).toMatch(/<a [^>]*aria-label="THINICE"[^>]*href="\/"/);
    expect(bar).toContain('role="search"');
    expect(bar.match(/<input/g)).toHaveLength(1);
    expect(bar).toMatch(/^<header class="ti-topbar .*<input/s);   // сюда ставит фокус «Check another token»
    expect([...bar.matchAll(/<a [^>]*href="([^"]*)"/g)].map(([, href]) => href)).toEqual(['/', '/post', '/agents']);   // свой кошелёк — после подключения
    expect(text(bar)).toContain('Connect wallet');
  });

  test.each([
    ['/check', undefined], ['/t/0xabc%3A%3Alofi%3A%3ALOFI', undefined], ['/v/k3', undefined], ['/w', 'In hand now'], ['/w/0xa1', undefined],
    ['/w/tx/9xYz', undefined], ['/post', 'X post'], ['/agents', 'For agents'], ['/privacy', undefined],
  ])('%s — в меню отмечено: %s', (path, row) => {
    at.path = path;
    const menu = html(<Purse address={`0x${'a1'.repeat(32)}`} />);
    expect([...menu.matchAll(/aria-current="page"[^>]*><span>([^<]*)</g)].map((m) => m[1])).toEqual(row ? [row] : []);
  });

  test.each([
    ['/w', () => WalletHomePage({ searchParams: Promise.resolve({}) }), 2],   // поиск и поле адреса кошелька
    ['/post', PostPage, 1],
  ])('%s: заголовок и поиск', async (path, make, inputs) => {
    at.path = path;
    const page = html(await make());
    expect(page.match(/<h1/g)).toHaveLength(1);
    expect(page.match(/role="search"/g)).toHaveLength(1);
    expect(page.match(/<input/g)).toHaveLength(inputs);
  });

  test('на /check строки в панели нет: поле на странице одно', () => {
    expect(html(<TopBar search={false} />)).not.toContain('<input');
    expect(html(<CheckPage />).match(/<(input|textarea)\b/g)).toHaveLength(1);
  });
});

describe('цвета', () => {
  const tokens = readFileSync('components/ink/tokens.css', 'utf8');
  const colors = cardColors(tokens);

  // WCAG 2.2, relative luminance.
  const luminance = (hex: string) => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [dark = 0, light = 0] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (light + 0.05) / (dark + 0.05);
  };

  test('формула: чёрный на белом — 21', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
  });

  test.each(['--ink', '--pen', '--ink-soft'])('контраст %s на бумаге ≥ 4.5', (name) => {
    expect(contrast(colors[name]!, colors['--paper']!)).toBeGreaterThanOrEqual(4.5);
  });

  test.each(['system', 'screens', 'motion', 'scroll'])('%s.css берёт цвета только из tokens.css', (name) => {
    const css = readFileSync(`components/ink/${name}.css`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).not.toMatch(/#[\da-f]{3,8}\b(?=[^{}]*[;}])|\b(rgb|hsl|oklch)a?\(/i);
  });

  test('картинка карточки берёт цвета из components/ink/tokens.css', () => {
    expect(colors['--paper']).toBe('#ffffff');
    expect(colors['--pen']).toMatch(/^#[\da-f]{6}$/);
    const card: CardSnapshot = {
      id: 'x', coinType: '0x1::a::A', symbol: 'A', amountUsd: 1, checkpoint: 1, createdAt: STAMP.at, pricesAt: STAMP.at,
      verdict: { level: 'broken', preliminary: false, reason: { checkId: 'queue', text: 't', lossUsd: 1 } },
      iceHoldsUsd: null, returnedUsd: 1, queueUsd: null,
    };
    for (const level of ['solid', 'cracking', 'broken'] as const) {
      const image = html(<CardImage drawing={tokenDrawing({ ...card, verdict: { ...card.verdict, level } })} colors={colors} site="thinice.example" />);
      const used = [...image.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]!);
      expect(used.length).toBeGreaterThan(0);
      expect(used.filter((token) => !colors[token])).toEqual([]);
    }
  });
});
