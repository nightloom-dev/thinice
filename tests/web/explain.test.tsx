import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { Claims, Tweet } from '../../components/claims';
import { Explanation } from '../../components/facts/explanation.tsx';
import { STROKE } from '../../components/ink/pen.ts';
import { model, type ScreenState } from '../../components/token-screen/model';
import { curve, token } from '../../e2e/mocks';
import type { ExplainResponse, Verdict } from '../../src/contracts';
import { text } from './text';

const sample = (by: ExplainResponse['by'], quote = 'going to 10x'): ExplainResponse => ({
  text: 'Cracking: read the risks.\nYou keep: $954.64.',
  by,
  level: 'cracking',
  pricesAt: '2026-12-22T11:58:00Z',
  claims: [
    { quote, status: 'not checkable' },
    { quote: 'no one can mint more', status: 'supported' },
    { quote: 'liquidity is deep', status: 'contradicted' },
  ],
});

/** The explanation on the screen; `level` is the screen verdict, without it there is no curve yet. */
const render = (explain: Omit<NonNullable<ScreenState['explain']>, 'amountUsd'> = {}, level?: Verdict['level']) => {
  const state: ScreenState = { token: { data: token() }, curve: {}, clusters: {}, amountUsd: 500, explain: { amountUsd: 500, ...explain } };
  const m = model({ ...state, curve: { data: curve } });
  return html(<Explanation state={state} m={{ ...m, verdict: level && { ...m.verdict!, level } }} onExplain={() => {}} />);
};

describe('explanation', () => {
  test.each([
    ['ai', 'written by AI'],
    ['template', 'written by rules'],
  ] as const)('author %s is marked, lines', (by, label) => {
    const markup = render({ data: sample(by) }, 'cracking');
    expect(markup).toContain('aria-label="Explanation"');
    expect(text(markup)).toBe(
      `Explanation ${label} Cracking: read the risks. You keep: $955.`,
    );
  });

  test('amounts look as on the screen: no cents, under a dollar with cents; percentages and words are untouched', () => {
    const said = 'You pay $2,000.00 and keep $1,851.89, or $0.40 if linked wallets (0.45% of supply) sell first. Ice holds up to $149.00.';
    expect(text(render({ data: { ...sample('ai'), text: said } }))).toContain(
      'You pay $2,000 and keep $1,852, or $0.40 if linked wallets (0.45% of supply) sell first. Ice holds up to $149.',
    );
  });

  test('the verdict in the text differs from the screen, and the text says so', () => {
    const note = 'The text says “Thin ice”, the screen says “Safe”';
    expect(text(render({ data: sample('ai') }, 'solid'))).toContain(note);
    expect(render({ data: sample('ai') })).not.toContain('role="note"');
  });

  test('the screen has no price time: the paragraph is the same with and without it in the response', () => {
    expect(sample('ai').pricesAt).not.toBeNull();
    expect(render({ data: sample('ai') })).toBe(render({ data: { ...sample('ai'), pricesAt: null } }));
  });

  test('loading and source error', () => {
    expect(text(render()).replace(/\s+/g, ' ')).toBe('Explanation Writing…');
    expect(text(render({ error: { code: 'UPSTREAM_UNAVAILABLE', message: 'The server did not answer' } })).replace(/\s+/g, ' ')).toBe(
      'Explanation No explanation. The server did not answer Try again',
    );
  });
});

describe('claims', () => {
  test('each one is a list item with a quote, a status word and a gesture', () => {
    const markup = html(<Claims data={sample('ai').claims} />);
    expect(markup).toContain('aria-label="Claims in the post"');
    const items = [...markup.matchAll(/<li.*?<\/li>/g)].map(([item]) => item);
    expect(items.map((item) => text(item).trim())).toEqual([
      'going to 10x not checkable',
      'no one can mint more supported',
      'liquidity is deep contradicted',
    ]);
    // A tick means supported, a ring means it contradicts the network, "not checkable" has no gesture.
    expect(items.map((item) => (item.includes('ti-tick') ? 'tick' : item.includes(`d="${STROKE.ring}"`) ? 'ring' : null))).toEqual([null, 'tick', 'ring']);
    // The word is in pen: it is our answer.
    expect(items.map((item) => item.match(/<span class="ti-pen pen-small"[^>]*>(.*?)<\/span>/)?.[1])).toEqual(['not checkable', 'supported', 'contradicted']);
    expect(text(markup)).toContain('1 of 3 claims doesn’t match the chain');
    expect(text(markup)).toContain('Statuses come from the checks run for the explanation of this post.');
    expect(markup).not.toContain('<time');
  });

  test('heading: two contradictions and none; the explanation follows the topic of the claim in the post', () => {
    const [first, second, third] = sample('ai').claims;
    expect(text(html(<Claims data={[third!, third!, second!]} />))).toContain('2 of 3 claims don’t match the chain');
    const calm = html(<Claims data={[first!, second!]} claims={[{ quote: first!.quote, type: 'price_target' }, { quote: second!.quote, type: 'safety' }]} />);
    // "Not contradicted" is not "true": it says how many could be checked.
    expect(text(calm)).toContain('Only 1 of 2 claims could be checked, and it matches the chain.');
    expect(text(html(<Claims data={[second!, second!, first!]} />))).toContain('Only 2 of 3 claims could be checked, and they match the chain.');
    // All are checked, so "Only" would be untrue.
    expect(text(html(<Claims data={[second!, second!]} />))).toMatch(/^2 of 2 claims could be checked, and they match the chain\./);
    expect(text(html(<Claims data={[second!]} />))).toMatch(/^1 of 1 claim could be checked, and it matches the chain\./);
    expect(text(html(<Claims data={[first!]} />))).toMatch(/^We could check 0 of 1 claim\. going to 10x/);
    expect(text(calm)).toContain('going to 10x not checkable A price forecast.');
    expect(text(calm)).toContain('supported The mint, freeze, upgrade and sell checks found no problem.');
    const lock = { quote: 'LP is locked', type: 'other' as const };
    expect(text(html(<Claims data={[{ quote: lock.quote, status: 'not checkable' }]} claims={[lock]} />))).toContain('LP is locked not checkable We can’t confirm a lock. Statuses');
  });

  test('post: the quotes are underlined, special characters and HTML stay text; without a text there is no block', () => {
    const post = { claims: [{ quote: '$5M (deep)', type: 'liquidity' as const }], text: '<img src=x> pool is $5M (deep), ape' };
    const markup = html(<Tweet post={post} />);
    expect(markup).toContain('<mark>$5M (deep)</mark>');
    expect(markup).not.toContain('<img');
    expect(text(html(<Tweet post={{ claims: [], text: 'just ape' }} />))).toBe('just ape The post you pasted.');
    expect(html(<Tweet post={{ claims: post.claims }} />)).toBe('');
  });

  test('one quote is the start of another: the long one is also underlined as a whole', () => {
    const claims = ['no one can mint', 'no one can mint more'].map((quote) => ({ quote, type: 'safety' as const }));
    const markup = html(<Tweet post={{ claims, text: 'no one can mint more, no one can mint' }} />);
    expect(markup).toContain('<mark>no one can mint more</mark>, <mark>no one can mint</mark>');
  });

  test('a quote and a text with HTML are shown as text', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const markup = html(<Claims data={sample('ai', evil).claims} />) + render({ data: { ...sample('ai'), text: evil } });
    expect(markup).not.toContain('<img');
    expect(markup.match(/&lt;img/g)).toHaveLength(2);
  });

  test('loading and source error', () => {
    expect(text(html(<Claims />))).toBe('Claims in the post Checking the claims…');
    expect(text(html(<Claims error="The server did not answer" />))).toBe(
      'Claims in the post The server did not answer',
    );
    // The quotes from the post are shown without an answer too, but nobody gave them a status.
    const quoted = [{ quote: 'going to 10x', type: 'price_target' as const }];
    const failed = html(<Claims claims={quoted} error="The server did not answer" />);
    expect(text(failed)).toContain('going to 10x Not checked');
    expect(failed).not.toContain('ti-pen');   // no answer, so it is in print
  });
});
