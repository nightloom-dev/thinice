import { readFileSync } from 'node:fs';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { expect, test } from 'vitest';
import HomePage from '../../app/page';
import { coins, putUsd, rows } from '../../components/landing/model';
import { model } from '../../components/token-screen/model';
import { day, tokenHref, usd } from '../../components/ui';
import { gluedText as text } from './text';

const page = html(<HomePage />);
const { token, curve, clusters, coinType } = coins[0]!;

test('заголовок — одна фраза для диктора, сумма — посчитанная по снимку', () => {
  const answer = model({ token: { data: token }, curve: { data: curve }, wider: { data: curve }, clusters: { data: clusters }, amountUsd: putUsd }).answer!;
  // Без суммы страница и тест одинаково посчитали бы 2000 − null: «bye $2,000».
  expect(answer.sumUsd).not.toBeNull();
  const lost = usd(putUsd - answer.sumUsd!);
  expect(lost).toMatch(/^\$[\d,]+$/);
  const [, spoken, drawn] = page.match(/<h1><span class="ti-sr">(.*?)<\/span>(<span class="bye" aria-hidden="true">.*?)<\/h1>/)!;
  expect(spoken).toBe(`Buy now, bye ${lost}`);
  expect(text(drawn!)).toBe(`Buynowbye${lost}`);
  // Отсюда начинается линия падения: точка стоит внутри суммы.
  expect(drawn).toContain('<i class="tip-dollar"></i></span></span>');
});

test('группа продаёт больше, чем покрывает кривая: известен предел, и потеря в заголовке — «over», а не точная', () => {
  const limited = { ...coins[0]!, curve: { ...curve, sell: curve.sell.slice(0, -4) } };
  const [first] = coins;
  const { sumUsd, atMost } = rows([limited], putUsd)[0]!;
  expect(atMost).toBe(true);
  coins[0] = limited;
  try {
    const [, spoken, drawn] = html(<HomePage />).match(/<h1><span class="ti-sr">(.*?)<\/span>(<span class="bye" aria-hidden="true">.*?)<\/h1>/)!;
    const lost = usd(putUsd - sumUsd!);
    expect(spoken).toBe(`Buy now, bye over ${lost}`);
    expect(text(drawn!)).toBe(`Buynowbyeover ${lost}`);
    // Предел посчитали мы: слово того же цвета, что и сумма. Общее правило small красит его в серый.
    expect(readFileSync('components/landing/landing.css', 'utf8')).toMatch(/^ {2}\.bye small \{[^}]* color: inherit; \}$/m);
  } finally {
    coins[0] = first!;
  }
});

test('ссылки: проверка, пример с LOFI, код и четыре монеты', () => {
  const links = [...page.matchAll(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map(([, href, inner]) => [text(inner!), href]);
  const demo = tokenHref(coinType, putUsd);
  expect(demo).toMatch(/::LOFI|%3A%3ALOFI/);
  expect(links).toEqual([
    ['Code', 'https://github.com/nightloom-dev/thinice'], ['Check a trade', '/check'],
    ...coins.map((coin) => [coin.token.rights.token.symbol, tokenHref(coin.coinType, putUsd)]),
    [`Real sums from ${day(curve.stamp.at)}: LOFI, ${usd(putUsd)}`, demo], ['Check a trade', '/check'],
  ]);
});

test('шапку и первый экран пишет сам HTML; в конце — «Who’s building it?» и строка с суммой', () => {
  expect(page.match(/<\w+ [^>]*data-writing="on"/g)).toEqual(['<header class="top" data-writing="on"', '<section class="hero" data-writing="on"']);
  expect(page).toMatch(/<section class="who">.*Who’s building it\?.*we did.*<\/section><div class="last">.*Real sums from .*<\/div><\/main>/s);
});
