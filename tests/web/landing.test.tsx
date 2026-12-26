import { readFileSync } from 'node:fs';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { expect, test } from 'vitest';
import HomePage from '../../app/page';
import { coins, putUsd, rows } from '../../components/landing/model';
import { model } from '../../components/token-screen/model';
import { tokenHref, usd } from '../../components/ui';
import { gluedText as text } from './text';

const page = html(<HomePage />);
const { token, curve, clusters } = coins[0]!;

test('the heading is one phrase for a screen reader, the amount is computed from the snapshot', () => {
  const answer = model({ token: { data: token }, curve: { data: curve }, wider: { data: curve }, clusters: { data: clusters }, amountUsd: putUsd }).answer!;
  // Without an amount the page and the test would both compute 2000 − null: "bye $2,000".
  expect(answer.sumUsd).not.toBeNull();
  const lost = usd(putUsd - answer.sumUsd!);
  expect(lost).toMatch(/^\$[\d,]+$/);
  const [, spoken, drawn] = page.match(/<h1><span class="ti-sr">(.*?)<\/span>(<span class="bye" aria-hidden="true">.*?)<\/h1>/)!;
  expect(spoken).toBe(`Buy now, bye ${lost}`);
  expect(text(drawn!)).toBe(`Buynowbye${lost}`);
  // The fall line starts here: the dot is inside the amount.
  expect(drawn).toContain('<i class="tip-dollar"></i></span></span>');
});

test("the group sells more than the curve covers: only a bound is known, so the loss in the heading is 'over', not exact", () => {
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
    // We computed the bound, so the word has the same colour as the amount. The general small rule makes it grey.
    expect(readFileSync('components/landing/landing.css', 'utf8')).toMatch(/^ {2}\.bye small \{[^}]* color: inherit; \}$/m);
  } finally {
    coins[0] = first!;
  }
});

test('links: the check, the code and four coins', () => {
  const links = [...page.matchAll(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map(([, href, inner]) => [text(inner!), href]);
  expect(links).toEqual([
    ['Code', 'https://github.com/nightloom-dev/thinice'], ['Check a trade', '/check'],
    ...coins.map((coin) => [coin.token.rights.token.symbol, tokenHref(coin.coinType, putUsd)]),
    ['Check a trade', '/check'],
  ]);
});

test("the HTML itself writes the header and the first screen; 'Who’s building it?' and the check button are at the end", () => {
  expect(page.match(/<\w+ [^>]*data-writing="on"/g)).toEqual(['<header class="top" data-writing="on"', '<section class="hero" data-writing="on"']);
  expect(page).toMatch(/<section class="who">.*Who’s building it\?.*we did.*<\/section><div class="last">.*Check a trade.*<\/div><\/main>/s);
});
