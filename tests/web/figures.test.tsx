import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { toQueueSource, VerdictFigures } from '../../components/figures';
import type { ClusterReport, Stamp, Verdict } from '../../src/contracts';

const text = (markup: string) => markup.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const STAMP: Stamp = { source: 'Sui GraphQL', at: '2026-12-22T14:32:05Z' };
const VERDICT: Verdict = {
  level: 'solid', preliminary: false,
  reason: { checkId: 'exit', text: 'you lose $20 of your $1,000', lossUsd: 20 },
};
const CLUSTERS: ClusterReport = {
  check: { id: 'clusters', status: 'ok', title: 'Linked wallets', detail: 'No groups', source: 'Sui GraphQL' },
  clusters: [], largestHolder: null, analysedWallets: 60, stamp: STAMP,
};
type Props = Parameters<typeof VerdictFigures>[0];
const render = (props: Partial<Props> = {}) =>
  html(
    <VerdictFigures
      verdict={VERDICT}
      curve={{ iceHoldsUsd: 928, stamp: STAMP }}
      exit={{ returnedUsd: 967.74, queueUsd: 760, stamp: STAMP }}
      source={{ source: 'cluster' }}
      onSourceChange={() => {}}
      {...props}
    />,
  );
// Кусок разметки от начала группы до её метки времени.
const figure = (markup: string, label: string) =>
  text(markup.match(new RegExp(`<div class="figure" role="group" aria-label="${label}">.*?</time>`))?.[0] ?? '');

test.each([
  ['solid', 'Solid ice'],
  ['cracking', 'Cracking ice'],
  ['broken', 'Broken ice'],
] as const)('уровень %s: слово, иконка, главная причина', (level, word) => {
  const markup = render({ verdict: { ...VERDICT, level, reason: { checkId: 'mint', text: 'Supply can grow', lossUsd: 1000 } } });
  const verdict = markup.match(/role="status" aria-label="Verdict">.*?<\/p><\/div>/)?.[0] ?? '';
  expect(text(verdict)).toContain(`${word} Mint rights: Supply can grow`);
  expect(verdict).toContain(`tone-${level}`);
  expect(verdict).toContain('<svg');
});

test('три цифры, у каждой источник и время; подпись главной', () => {
  const markup = render();
  expect(figure(markup, 'Ice holds up to')).toContain('$928 Sui GraphQL · 2026-12-22 14:32 UTC');
  expect(figure(markup, 'You keep if price returns')).toContain('$968 If price returns to where it was before you bought Sui GraphQL');
  expect(figure(markup, 'You keep if linked wallets exit first')).toContain('$760 Sui GraphQL');
  expect(markup).not.toContain('Immediate exit');
});

describe('null вместо цифры', () => {
  const none = { returnedUsd: null, queueUsd: null, stamp: STAMP };

  test('лёд не держит и unknown с причиной', () => {
    const markup = render({ curve: { iceHoldsUsd: null, stamp: STAMP }, exit: none, clusters: CLUSTERS });
    expect(figure(markup, 'Ice holds up to')).toContain('Ice doesn&#x27;t hold Even the smallest entry');
    expect(figure(markup, 'You keep if price returns')).toContain('Unknown The price curve does not cover this amount.');
    expect(figure(markup, 'You keep if linked wallets exit first')).toContain('Unknown No linked wallet group found.');
    expect(markup).not.toContain('$0');
  });

  test.each([
    [{}, 'Still checking linked wallets.'],
    [{ clustersError: 'GraphQL timed out' }, 'GraphQL timed out'],
    [{ clusters: { ...CLUSTERS, check: { ...CLUSTERS.check, status: 'unknown', detail: 'Launchpad token' } } }, 'Launchpad token'],
    [{ clusters: CLUSTERS, source: { source: 'holder' } }, 'No largest holder is known.'],
    [{ source: { source: 'preset', supplyPct: 1 } }, 'The price curve does not cover this amount.'],
  ] as const)('причина пустой очереди: %j', (props, reason) => {
    expect(figure(render({ ...props, exit: none }), 'You keep if linked wallets exit first')).toContain(reason);
  });
});

test('предварительный вердикт помечен, а причина пометки не врёт при ошибке кластеров', () => {
  const verdict: Verdict = { ...VERDICT, level: 'cracking', preliminary: true };
  expect(text(render({ verdict }))).toContain('Preliminary verdict: still checking linked wallets.');
  expect(text(render({ verdict, clustersError: 'timeout' }))).toContain('Preliminary verdict: linked wallets were not checked.');
  expect(render()).not.toContain('Preliminary');
});

describe('переключатель источника', () => {
  test('пять вариантов, выбран переданный', () => {
    const markup = render({ source: { source: 'preset', supplyPct: 0.5 } });
    expect([...markup.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1])).toEqual(['cluster', 'holder', '0.2', '0.5', '1']);
    expect(markup).toContain('<option value="0.5" selected="">0.5% of supply</option>');
  });

  test('без группы и держателя их варианты выключены', () => {
    const markup = render({ clusters: CLUSTERS });
    expect(markup).toMatch(/<option value="cluster" disabled=""/);
    expect(markup).toMatch(/<option value="holder" disabled=""/);
    expect(render()).not.toContain('disabled');
  });

  test('значение превращается в QueueSource', () => {
    expect(['cluster', 'holder', '0.2', '1'].map(toQueueSource)).toEqual([
      { source: 'cluster' },
      { source: 'holder' },
      { source: 'preset', supplyPct: 0.2 },
      { source: 'preset', supplyPct: 1 },
    ]);
  });
});

test('загрузка и ошибка источника', () => {
  const loading = text(render({ verdict: undefined, curve: undefined, exit: undefined }));
  for (const what of ['verdict', 'ice limit', 'your exit value', 'exit queue']) expect(loading).toContain(`Loading ${what}…`);
  const failed = text(render({ verdict: undefined, error: 'Cetus timed out' }));
  expect(failed).toContain('Source error Cetus timed out');
  expect(failed).not.toMatch(/Loading|\$/);
});
